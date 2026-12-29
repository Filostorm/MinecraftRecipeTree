package com.recipetree.jeiexport;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/**
 * Keeps this install's recipe trees in step with a Recipe Tree account.
 *
 * <p>The game thread only records what changed ({@link #noteLocal}) and collects what arrived
 * ({@link #takeIncoming}); every network request runs on the executor. Edits wait in an outbox
 * that survives restarts, each upload names the revision it was based on, and an upload the
 * account refuses as stale is kept as a second tree instead of overwriting either version.
 *
 * <p>A local mirror of the account's trees for this pack lets every world of the pack receive
 * each tree once, including worlds created after the tree was downloaded.
 *
 * <p>Favorite recipes travel the same way as the website's per-item recipe choices for this pack:
 * a change made here is uploaded ({@link #noteFavorite}) and choices made elsewhere are handed to
 * the game thread ({@link #exchangeFavorites}). For each item the last change to reach the
 * account wins; an unsent change here is never replaced by an older one from the account.
 */
final class RecipeTreeSync {
    private static final Logger LOGGER = LogManager.getLogger("RecipeTreeSync");
    private static final Gson GSON = new GsonBuilder().create();
    static final int PUSH_BATCH = 8;
    static final long PUSH_DEBOUNCE_MS = 3_000;
    private static final long OFFLINE_CHECK_MILLIS = 60_000;
    private static final long CHOICE_CHECK_MILLIS = 60_000;
    static final int CHOICE_BATCH = 40;
    static final long CHOICE_DEBOUNCE_MS = 1_500;
    private static final int MAX_RECIPE_KEY = 1024;
    private static final int MAX_ITEM_KEY = 512;
    private static final Pattern REGISTRY_ID = Pattern.compile("[a-z0-9_.-]+:[a-z0-9_./-]+");
    private static final long[] RETRY_DELAYS_MS = {15_000, 60_000, 300_000};
    private static final long TOMBSTONE_RETENTION_MS = 180L * 24 * 60 * 60 * 1000;
    private static final int MAX_ROUNDS = 64;

    interface Transport {
        Reply send(String method, String path, String bearerToken, String jsonBody) throws IOException;
    }

    record Reply(int status, String body) {
    }

    enum Phase { UNLINKED, IDLE, SYNCING, OFFLINE, ERROR }

    /** What the player has to do to finish linking: open the address and confirm the code. */
    record LinkPrompt(String userCode, String verificationUrl, long expiresAtMillis) {
    }

    record Status(
            Phase phase,
            String accountName,
            String message,
            int pending,
            int accountTrees,
            long lastSyncedAtMillis,
            boolean linking,
            LinkPrompt link,
            String linkMessage) {
    }

    /**
     * A favorite recipe chosen on another device, keyed as the game keys favorites (a registry id
     * for an item). A null recipe key means the choice was cleared there.
     */
    record FavoriteChange(String key, String recipeKey) {
    }

    /** A tree another device changed. A null document means it was deleted there. */
    record Incoming(String id, long revision, JsonObject document) {
    }

    private static final class Pending {
        JsonObject document;
        String fingerprint;
        String world;
        long baseRevision;
    }

    /** The account's choice for one item of this pack. */
    private static final class Choice {
        long revision;
        /** Null when cleared, or when the choice is not a recipe (a mob or block source). */
        String recipeKey;
        boolean deleted;
    }

    private static final class PendingChoice {
        /** Null clears the choice. */
        String recipeKey;
    }

    private static final class Mirrored {
        long revision;
        long updatedAt;
        JsonObject document;
    }

    private static final class Stored {
        String origin;
        String token;
        String accountName;
        long cursor;
        /** World, then tree ID, to the fingerprint of that world's copy when it last matched the account. */
        Map<String, Map<String, String>> baselines = new LinkedHashMap<>();
        Map<String, Pending> outbox = new LinkedHashMap<>();
        /** World, then old tree ID, to the ID its local version moved to when both were kept. */
        Map<String, Map<String, String>> renames = new LinkedHashMap<>();
        Map<String, Map<String, Long>> seen = new LinkedHashMap<>();
        long choicesCursor;
        /** True once this link has downloaded the account's choices at least once. */
        boolean choicesReady;
        /** True once favorites made before linking were offered to the account. */
        boolean choicesSeeded;
        /** Account item key to the account's choice for that item, for this pack only. */
        Map<String, Choice> choices = new LinkedHashMap<>();
        Map<String, PendingChoice> choiceOutbox = new LinkedHashMap<>();
        /** Account item key to the choice revision the game was last given or produced. */
        Map<String, Long> choicesApplied = new LinkedHashMap<>();
    }

    private static final class MirrorFile {
        long cursor;
        Map<String, Mirrored> trees = new LinkedHashMap<>();
    }

    private static final class Unauthorized extends IOException {
        Unauthorized() {
            super("The sync token was refused");
        }
    }

    private final Path stateFile;
    private final Path mirrorFile;
    private final String origin;
    private final String minecraftVersion;
    private final String packName;
    private final Transport transport;
    private final ScheduledExecutorService executor;
    private final LongSupplier clock;
    private final Supplier<String> newId;

    private Stored stored;
    private Map<String, Mirrored> mirror;
    private String activeWorld;
    private Phase phase;
    private String message;
    private long lastSyncedAt;
    private long lastAttemptAt;
    private long choicesCheckedAt;
    private boolean treesOnly;
    private boolean running;
    private boolean rerun;
    private int failures;
    private ScheduledFuture<?> scheduled;
    private boolean linking;
    private int linkGeneration;
    private LinkPrompt link;
    private String linkMessage;
    private volatile long updatesVersion;
    private boolean choicesDirty = true;

    RecipeTreeSync(
            Path stateFile,
            String origin,
            String minecraftVersion,
            String packName,
            Transport transport,
            ScheduledExecutorService executor,
            LongSupplier clock,
            Supplier<String> newId) {
        this.stateFile = stateFile;
        this.mirrorFile = stateFile.resolveSibling(
                stateFile.getFileName().toString().replaceFirst("\\.json$", "") + "-cache.json");
        this.origin = origin;
        this.minecraftVersion = minecraftVersion;
        this.packName = packName;
        this.transport = transport;
        this.executor = executor;
        this.clock = clock;
        this.newId = newId;
        load();
    }

    // ---------------------------------------------------------------- game thread

    synchronized boolean linked() {
        return stored.token != null;
    }

    synchronized void setActiveWorld(String world) {
        activeWorld = world;
    }

    /** Changes whenever {@link #takeIncoming} or {@link #takeRenames} may have something new. */
    long updatesVersion() {
        return updatesVersion;
    }

    synchronized Status status() {
        int live = 0;
        for (Mirrored tree : mirror.values()) if (tree.document != null) live++;
        return new Status(
                stored.token == null && phase != Phase.ERROR ? Phase.UNLINKED : phase,
                stored.accountName,
                message,
                stored.outbox.size() + stored.choiceOutbox.size(),
                live,
                lastSyncedAt,
                linking,
                link,
                linkMessage);
    }

    /** The pack label a tree arrived with, reused on upload so its other viewers still match it. */
    synchronized JsonObject packFor(String id) {
        Mirrored tree = mirror.get(id);
        if (tree == null || tree.document == null || !tree.document.has("pack")
                || !tree.document.get("pack").isJsonObject()) return null;
        return tree.document.getAsJsonObject("pack").deepCopy();
    }

    /**
     * Records the current content of a tree in the active world. It is uploaded only when it
     * differs from what this world last uploaded or was given, so a world still showing an older
     * copy never overwrites a newer one, while a real edit of that older copy is uploaded against
     * the revision it was made from and ends up kept beside the newer version.
     */
    synchronized void noteLocal(String id, JsonObject document) {
        if (stored.token == null || activeWorld == null || id == null || document == null) return;
        String fingerprint = RecipeTreeSyncDocuments.fingerprint(document);
        Pending pending = stored.outbox.get(id);
        if (pending != null && fingerprint.equals(pending.fingerprint)) return;
        if (fingerprint.equals(baseline(activeWorld, id))) {
            // Edited and then edited back before the upload went out.
            if (pending != null) {
                stored.outbox.remove(id);
                saveState();
            }
            return;
        }
        Pending next = new Pending();
        next.document = document;
        next.fingerprint = fingerprint;
        next.world = activeWorld;
        next.baseRevision = pending != null ? pending.baseRevision : seenRevision(activeWorld, id);
        stored.outbox.put(id, next);
        saveState();
        schedule(PUSH_DEBOUNCE_MS);
    }

    /**
     * Records a tree's content right after it was rebuilt from its saved form. Rebuilding can
     * produce less than was saved (a recipe may be missing here), so this becomes the comparison
     * point for later edits and is never uploaded over the account's copy.
     */
    synchronized void noteRestored(String id, JsonObject document) {
        if (stored.token == null || activeWorld == null || id == null || document == null) return;
        if (stored.outbox.containsKey(id)) return;
        String known = baseline(activeWorld, id);
        if (known == null) {
            noteLocal(id, document);
            return;
        }
        String fingerprint = RecipeTreeSyncDocuments.fingerprint(document);
        if (fingerprint.equals(known)) return;
        setBaseline(activeWorld, id, fingerprint);
        saveState();
    }

    /** Remembers a tree without uploading it; it reaches the account once it is edited. */
    synchronized void noteUntouched(String id, JsonObject document) {
        if (stored.token == null || activeWorld == null || id == null || document == null) return;
        setBaseline(activeWorld, id, RecipeTreeSyncDocuments.fingerprint(document));
        saveState();
    }

    /** Records that an incoming tree is now shown here as {@code localDocument}. */
    synchronized void noteApplied(String id, JsonObject localDocument) {
        if (stored.token == null || activeWorld == null || id == null || localDocument == null) return;
        setBaseline(activeWorld, id, RecipeTreeSyncDocuments.fingerprint(localDocument));
        saveState();
    }

    /**
     * Trees the active world has not been given yet, oldest change first. Each is handed out once
     * per world. A tree with an unsent local edit is held back: uploading the edit settles which
     * version wins, or keeps both.
     */
    synchronized List<Incoming> takeIncoming() {
        if (stored.token == null || activeWorld == null) return List.of();
        Map<String, Long> seen = stored.seen.computeIfAbsent(activeWorld, world -> new LinkedHashMap<>());
        List<Incoming> incoming = new ArrayList<>();
        boolean changed = false;
        for (Map.Entry<String, Mirrored> entry : mirror.entrySet()) {
            String id = entry.getKey();
            Mirrored tree = entry.getValue();
            long have = seen.getOrDefault(id, 0L);
            if (tree.revision <= have || stored.outbox.containsKey(id)) continue;
            seen.put(id, tree.revision);
            changed = true;
            // A deletion only matters to a world that was given the tree.
            if (tree.document == null && have == 0) continue;
            incoming.add(new Incoming(id, tree.revision, tree.document == null ? null : tree.document.deepCopy()));
        }
        if (changed) saveState();
        incoming.sort(Comparator.comparingLong(Incoming::revision));
        return incoming;
    }

    /**
     * Old tree ID to new tree ID for the active world's versions that were kept beside a
     * conflicting one. Call before {@link #takeIncoming}, which then delivers the other version.
     */
    synchronized Map<String, String> takeRenames() {
        if (activeWorld == null) return Map.of();
        Map<String, String> renames = stored.renames.remove(activeWorld);
        if (renames == null || renames.isEmpty()) return Map.of();
        saveState();
        return renames;
    }

    /**
     * Records a favorite recipe chosen (or cleared, with a null recipe key) in this game. Keys are
     * as the game stores favorites: an item's registry id, or {@code type|id} for other ingredients.
     */
    synchronized void noteFavorite(String key, String recipeKey) {
        if (stored.token == null || key == null || key.isBlank()) return;
        String itemKey = accountItemKey(key);
        String wanted = recipeKey == null || recipeKey.isBlank() ? null : recipeKey;
        if (itemKey.length() > MAX_ITEM_KEY || itemKey.indexOf('\u001f') >= 0
                || (wanted != null && wanted.length() > MAX_RECIPE_KEY)) {
            LOGGER.debug("Favorite for {} is too long to sync and stays on this install", key);
            return;
        }
        PendingChoice pending = stored.choiceOutbox.get(itemKey);
        if (pending != null && Objects.equals(pending.recipeKey, wanted)) return;
        if (accountHolds(itemKey, wanted)) {
            // Chosen and then changed back before the upload went out.
            if (pending != null) {
                stored.choiceOutbox.remove(itemKey);
                saveState();
            }
            return;
        }
        PendingChoice next = new PendingChoice();
        next.recipeKey = wanted;
        stored.choiceOutbox.put(itemKey, next);
        saveState();
        schedule(CHOICE_DEBOUNCE_MS);
    }

    /**
     * Favorites chosen on other devices that this game has not been given yet. The first time a
     * link has downloaded the account's choices, favorites made here that the account has no
     * choice for are uploaded. {@code localFavorites} is read only when there is something new.
     */
    synchronized List<FavoriteChange> exchangeFavorites(Supplier<Map<String, String>> localFavorites) {
        if (stored.token == null || !stored.choicesReady || !choicesDirty) return List.of();
        choicesDirty = false;
        Map<String, String> local = localFavorites.get();
        boolean changed = false;
        if (!stored.choicesSeeded) {
            boolean queued = false;
            for (Map.Entry<String, String> favorite : local.entrySet()) {
                String itemKey = accountItemKey(favorite.getKey());
                if (stored.choices.containsKey(itemKey) || stored.choiceOutbox.containsKey(itemKey)) continue;
                if (itemKey.length() > MAX_ITEM_KEY || itemKey.indexOf('\u001f') >= 0
                        || favorite.getValue() == null || favorite.getValue().isBlank()
                        || favorite.getValue().length() > MAX_RECIPE_KEY) continue;
                PendingChoice pending = new PendingChoice();
                pending.recipeKey = favorite.getValue();
                stored.choiceOutbox.put(itemKey, pending);
                queued = true;
            }
            stored.choicesSeeded = true;
            changed = true;
            if (queued) schedule(CHOICE_DEBOUNCE_MS);
        }
        List<FavoriteChange> changes = new ArrayList<>();
        for (Map.Entry<String, Choice> entry : stored.choices.entrySet()) {
            String itemKey = entry.getKey();
            Choice choice = entry.getValue();
            if (choice.revision <= stored.choicesApplied.getOrDefault(itemKey, 0L)
                    || stored.choiceOutbox.containsKey(itemKey)) continue;
            stored.choicesApplied.put(itemKey, choice.revision);
            changed = true;
            // A mob or block source has no in-game form; this install keeps its own favorite.
            if (!choice.deleted && choice.recipeKey == null) continue;
            String key = favoriteKey(itemKey);
            String wanted = choice.deleted ? null : choice.recipeKey;
            if (!Objects.equals(local.get(key), wanted)) changes.add(new FavoriteChange(key, wanted));
        }
        if (changed) saveState();
        return changes;
    }

    /** The account's name for a favorite key: items gain the {@code item|} prefix the website uses. */
    static String accountItemKey(String favoriteKey) {
        return favoriteKey.indexOf('|') >= 0 ? favoriteKey : "item|" + favoriteKey;
    }

    /** The game's name for an account item key; the inverse of {@link #accountItemKey}. */
    static String favoriteKey(String itemKey) {
        if (itemKey.startsWith("item|")) {
            String id = itemKey.substring("item|".length());
            if (REGISTRY_ID.matcher(id).matches()) return id;
        }
        return itemKey;
    }

    private boolean accountHolds(String itemKey, String recipeKey) {
        Choice known = stored.choices.get(itemKey);
        if (known == null || known.deleted) return recipeKey == null;
        return known.recipeKey != null && known.recipeKey.equals(recipeKey);
    }

    synchronized void requestSync() {
        treesOnly = false;
        if (stored.token != null) schedule(0);
    }

    synchronized void requestSyncIfStale(long olderThanMillis) {
        long now = clock.getAsLong();
        if (stored.token == null || running || now - lastSyncedAt < olderThanMillis) return;
        // An unreachable account is tried again once a minute, not on every check.
        if (failures > 0 && now - lastAttemptAt < OFFLINE_CHECK_MILLIS) return;
        // Open trees are checked every few seconds; favorites chosen elsewhere are fetched each minute.
        treesOnly = now - choicesCheckedAt < CHOICE_CHECK_MILLIS;
        schedule(0);
    }

    /** Forgets the account on this install. Trees already in the world histories stay. */
    synchronized void unlink() {
        linkGeneration++;
        linking = false;
        link = null;
        linkMessage = null;
        stored = new Stored();
        mirror = new LinkedHashMap<>();
        phase = Phase.UNLINKED;
        message = null;
        lastSyncedAt = 0;
        saveState();
        saveMirror();
        updatesVersion++;
    }

    synchronized void startLink(String deviceName) {
        if (linking || executor == null) return;
        linking = true;
        link = null;
        linkMessage = "Requesting a link code…";
        int generation = ++linkGeneration;
        executor.execute(() -> beginLink(deviceName, generation));
    }

    synchronized void cancelLink() {
        if (!linking) return;
        linkGeneration++;
        linking = false;
        link = null;
        linkMessage = null;
    }

    // ---------------------------------------------------------------- linking

    void beginLink(String deviceName, int generation) {
        JsonObject body = new JsonObject();
        body.addProperty("deviceName", deviceName);
        try {
            Reply reply = transport.send("POST", "/api/sync/link/start", null, GSON.toJson(body));
            JsonObject response = object(reply.body());
            if (reply.status() != 200 || response == null) {
                failLink(generation, reply.status() == 429
                        ? "Too many link requests. Try again in a few minutes."
                        : errorText(response, "Recipe Tree could not start linking."));
                return;
            }
            String deviceCode = response.get("deviceCode").getAsString();
            String userCode = response.get("userCode").getAsString();
            long expiresIn = Math.max(30, response.get("expiresIn").getAsLong());
            long interval = Math.max(2, response.get("interval").getAsLong());
            synchronized (this) {
                if (generation != linkGeneration) return;
                testDeviceCode = deviceCode;
                link = new LinkPrompt(
                        userCode,
                        origin + "/link?code=" + URLEncoder.encode(userCode, StandardCharsets.UTF_8),
                        clock.getAsLong() + expiresIn * 1000);
                linkMessage = "Waiting for you to approve the code on the website…";
            }
            if (executor != null) {
                executor.schedule(() -> pollLink(deviceCode, interval, generation), interval, TimeUnit.SECONDS);
            }
        } catch (IOException | RuntimeException error) {
            LOGGER.warn("Recipe Tree account linking could not start", error);
            failLink(generation, "Recipe Tree could not be reached. Check your connection and try again.");
        }
    }

    /** One poll of a pending link. Returns true while the link is still waiting for approval. */
    boolean pollLink(String deviceCode, long intervalSeconds, int generation) {
        synchronized (this) {
            if (generation != linkGeneration || link == null) return false;
            if (clock.getAsLong() >= link.expiresAtMillis()) {
                linking = false;
                link = null;
                linkMessage = "That code expired. Start again for a new one.";
                return false;
            }
        }
        JsonObject body = new JsonObject();
        body.addProperty("deviceCode", deviceCode);
        boolean waiting = true;
        try {
            Reply reply = transport.send("POST", "/api/sync/link/poll", null, GSON.toJson(body));
            JsonObject response = object(reply.body());
            String status = response != null && response.has("status") ? response.get("status").getAsString() : "";
            if (reply.status() == 200 && "approved".equals(status)) {
                finishLink(generation, response.get("token").getAsString(),
                        response.has("displayName") ? response.get("displayName").getAsString() : null);
                return false;
            }
            if (reply.status() == 410 || "expired".equals(status)) {
                failLink(generation, "That code expired. Start again for a new one.");
                return false;
            }
        } catch (IOException | RuntimeException error) {
            // A dropped poll is retried until the code itself expires.
            LOGGER.debug("Recipe Tree link poll failed; retrying", error);
        }
        if (executor != null) {
            executor.schedule(() -> pollLink(deviceCode, intervalSeconds, generation), intervalSeconds, TimeUnit.SECONDS);
        }
        return waiting;
    }

    private synchronized void finishLink(int generation, String token, String accountName) {
        if (generation != linkGeneration) return;
        // A fresh link may be to a different account, so nothing learned from the last one is kept
        // except edits still waiting to upload, which become new trees on this account.
        Map<String, Pending> waiting = stored.outbox;
        stored = new Stored();
        stored.origin = origin;
        stored.token = token;
        stored.accountName = accountName;
        for (Pending pending : waiting.values()) pending.baseRevision = 0;
        stored.outbox = waiting;
        mirror = new LinkedHashMap<>();
        linking = false;
        link = null;
        linkMessage = null;
        phase = Phase.IDLE;
        message = null;
        failures = 0;
        choicesDirty = true;
        saveState();
        saveMirror();
        updatesVersion++;
        schedule(0);
    }

    private synchronized void failLink(int generation, String reason) {
        if (generation != linkGeneration) return;
        linking = false;
        link = null;
        linkMessage = reason;
    }

    /** Starts a link without an executor and returns what the player would be shown. */
    LinkPrompt beginLinkForTest(String deviceName) {
        int generation;
        synchronized (this) {
            linking = true;
            link = null;
            generation = ++linkGeneration;
        }
        testDeviceCode = null;
        beginLink(deviceName, generation);
        synchronized (this) {
            LinkPrompt prompt = link;
            if (prompt != null) pollLink(testDeviceCode, 5, generation);
            return prompt;
        }
    }

    /** Polls the link started by {@link #beginLinkForTest}; true while it is still waiting. */
    boolean pollLinkForTest() {
        return pollLink(testDeviceCode, 5, linkGeneration);
    }

    private String testDeviceCode;

    // ---------------------------------------------------------------- syncing

    private void schedule(long delayMillis) {
        if (executor == null) return;
        if (scheduled != null) scheduled.cancel(false);
        scheduled = executor.schedule(this::sync, delayMillis, TimeUnit.MILLISECONDS);
    }

    /** One upload-then-download pass. Runs on the executor; tests call it directly. */
    void sync() {
        String token;
        boolean choicesToo;
        synchronized (this) {
            if (stored.token == null) return;
            if (running) {
                rerun = true;
                return;
            }
            running = true;
            phase = Phase.SYNCING;
            lastAttemptAt = clock.getAsLong();
            choicesToo = !treesOnly || !stored.choiceOutbox.isEmpty();
            treesOnly = false;
            token = stored.token;
        }
        boolean again = false;
        try {
            push(token);
            pull(token);
            if (choicesToo) syncChoices(token);
            synchronized (this) {
                phase = Phase.IDLE;
                failures = 0;
                lastSyncedAt = clock.getAsLong();
                if (message != null && !message.startsWith("Your account is full")
                        && !message.startsWith("Recipe choices")) message = null;
            }
        } catch (Unauthorized refused) {
            synchronized (this) {
                stored.token = null;
                phase = Phase.ERROR;
                message = "This install is no longer linked. Link it again to keep syncing.";
                saveState();
            }
        } catch (IOException offline) {
            LOGGER.info("Recipe Tree sync could not reach the account: {}", offline.toString());
            synchronized (this) {
                phase = Phase.OFFLINE;
                message = "Recipe Tree can't be reached. Changes upload when the connection returns.";
                if (!stored.outbox.isEmpty() || !stored.choiceOutbox.isEmpty()) {
                    schedule(RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)]);
                }
                failures++;
            }
        } catch (RuntimeException broken) {
            LOGGER.error("Recipe Tree sync failed", broken);
            synchronized (this) {
                phase = Phase.ERROR;
                message = "Sync failed: " + broken.getMessage();
            }
        } finally {
            synchronized (this) {
                running = false;
                again = rerun && stored.token != null;
                rerun = false;
            }
        }
        if (again) sync();
    }

    private void push(String token) throws IOException {
        Set<String> held = new HashSet<>();
        for (int round = 0; round < MAX_ROUNDS; round++) {
            Map<String, Pending> batch = new LinkedHashMap<>();
            JsonArray changes = new JsonArray();
            synchronized (this) {
                for (Map.Entry<String, Pending> entry : stored.outbox.entrySet()) {
                    if (held.contains(entry.getKey())) continue;
                    Pending pending = entry.getValue();
                    JsonObject change = new JsonObject();
                    change.addProperty("id", entry.getKey());
                    change.addProperty("baseRevision", pending.baseRevision);
                    change.add("document", pending.document);
                    changes.add(change);
                    batch.put(entry.getKey(), pending);
                    if (batch.size() == PUSH_BATCH) break;
                }
            }
            if (batch.isEmpty()) return;
            JsonObject body = new JsonObject();
            body.add("changes", changes);
            JsonObject response = request("POST", "/api/sync/trees", token, GSON.toJson(body));
            JsonArray results = response.has("results") && response.get("results").isJsonArray()
                    ? response.getAsJsonArray("results") : new JsonArray();
            Set<String> answered = new HashSet<>();
            synchronized (this) {
                boolean mirrorChanged = false;
                for (JsonElement element : results) {
                    if (!element.isJsonObject()) continue;
                    JsonObject result = element.getAsJsonObject();
                    String id = result.has("id") ? result.get("id").getAsString() : null;
                    Pending sent = id == null ? null : batch.get(id);
                    if (sent == null) continue;
                    answered.add(id);
                    String status = result.has("status") ? result.get("status").getAsString() : "";
                    if ("saved".equals(status)) {
                        saved(id, sent, result.get("revision").getAsLong(), sent.document);
                        mirrorChanged = true;
                    } else if ("limit".equals(status)) {
                        held.add(id);
                        message = "Your account is full. Delete trees you no longer need on the website.";
                    } else if ("conflict".equals(status)) {
                        mirrorChanged |= conflict(id, sent, result.has("current") && result.get("current").isJsonObject()
                                ? result.getAsJsonObject("current") : null);
                    } else {
                        held.add(id);
                    }
                }
                // Anything the account did not answer for is not retried in a tight loop.
                for (String id : batch.keySet()) if (!answered.contains(id)) held.add(id);
                saveState();
                if (mirrorChanged) saveMirror();
            }
        }
    }

    private void saved(String id, Pending sent, long revision, JsonObject document) {
        Mirrored tree = new Mirrored();
        tree.revision = revision;
        tree.updatedAt = clock.getAsLong();
        tree.document = document;
        mirror.put(id, tree);
        if (sent.world != null) {
            setBaseline(sent.world, id, sent.fingerprint);
            stored.seen.computeIfAbsent(sent.world, world -> new LinkedHashMap<>()).put(id, revision);
        }
        Pending waiting = stored.outbox.get(id);
        if (waiting == sent) stored.outbox.remove(id);
        else if (waiting != null) waiting.baseRevision = revision;
    }

    /** Returns true when the mirror changed. */
    private boolean conflict(String id, Pending sent, JsonObject current) {
        boolean deleted = current == null
                || (current.has("deleted") && current.get("deleted").getAsBoolean())
                || !current.has("document") || !current.get("document").isJsonObject();
        if (current == null) {
            // The account has never held this tree (a relink, most likely): send it as new.
            mirror.remove(id);
            Pending waiting = stored.outbox.get(id);
            if (waiting != null) waiting.baseRevision = 0;
            return true;
        }
        long revision = current.get("revision").getAsLong();
        JsonObject document = deleted ? null : current.getAsJsonObject("document");
        if (!deleted && RecipeTreeSyncDocuments.fingerprint(document).equals(sent.fingerprint)) {
            // Another device already holds exactly this content; nothing is in dispute.
            saved(id, sent, revision, document);
            return true;
        }
        // Keep both: the local version becomes its own tree and the account's version stays put.
        Pending waiting = stored.outbox.remove(id);
        Pending moved = waiting != null ? waiting : sent;
        moved.baseRevision = 0;
        String replacement = newId.get();
        stored.outbox.put(replacement, moved);
        if (moved.world != null) {
            stored.renames.computeIfAbsent(moved.world, world -> new LinkedHashMap<>()).put(id, replacement);
            if (stored.baselines.containsKey(moved.world)) stored.baselines.get(moved.world).remove(id);
        }
        Mirrored tree = new Mirrored();
        tree.revision = revision;
        tree.updatedAt = clock.getAsLong();
        tree.document = document;
        mirror.put(id, tree);
        updatesVersion++;
        return true;
    }

    private void pull(String token) throws IOException {
        for (int round = 0; round < MAX_ROUNDS; round++) {
            long since;
            synchronized (this) {
                since = stored.cursor;
            }
            JsonObject response = request("GET", "/api/sync/trees?documents=1&since=" + since, token, null);
            JsonArray trees = response.has("trees") && response.get("trees").isJsonArray()
                    ? response.getAsJsonArray("trees") : new JsonArray();
            boolean more = response.has("more") && response.get("more").getAsBoolean();
            synchronized (this) {
                if (!token.equals(stored.token)) return;
                boolean offered = false;
                for (JsonElement element : trees) {
                    if (element.isJsonObject()) offered |= mirrorRemote(element.getAsJsonObject());
                }
                long cursor = response.has("cursor") ? response.get("cursor").getAsLong() : since;
                boolean advanced = cursor > stored.cursor;
                if (advanced) stored.cursor = cursor;
                long cutoff = clock.getAsLong() - TOMBSTONE_RETENTION_MS;
                boolean pruned = mirror.values().removeIf(tree -> tree.document == null && tree.updatedAt < cutoff);
                if (advanced || offered || pruned) {
                    saveState();
                    saveMirror();
                }
                if (offered) updatesVersion++;
                if (!more || !advanced) return;
            }
        }
    }

    /** Returns true when the mirror changed. */
    private boolean mirrorRemote(JsonObject remote) {
        if (!remote.has("id") || !remote.has("revision")) return false;
        String id = remote.get("id").getAsString();
        long revision = remote.get("revision").getAsLong();
        Mirrored known = mirror.get(id);
        if (known != null && known.revision >= revision) return false;
        boolean deleted = (remote.has("deleted") && remote.get("deleted").getAsBoolean())
                || !remote.has("document") || !remote.get("document").isJsonObject();
        JsonObject document = deleted ? null : remote.getAsJsonObject("document");
        if (deleted) {
            if (known == null) return false;
        } else if (!RecipeTreeSyncDocuments.belongsToPack(document, minecraftVersion, packName)
                || !RecipeTreeSyncDocuments.isIngredientTree(document)) {
            // Another pack's tree, or one this viewer cannot show. Its own viewers keep it.
            return false;
        }
        Mirrored tree = new Mirrored();
        tree.revision = revision;
        tree.updatedAt = remote.has("updatedAt") ? remote.get("updatedAt").getAsLong() : clock.getAsLong();
        tree.document = document;
        mirror.put(id, tree);
        return true;
    }

    /**
     * Uploads waiting favorites, then downloads choices made elsewhere. A refusal here (an account
     * server without recipe choices, say) is reported without stopping tree sync.
     */
    private void syncChoices(String token) throws IOException {
        try {
            pushChoices(token);
            pullChoices(token);
            synchronized (this) {
                choicesCheckedAt = clock.getAsLong();
                if (message != null && message.startsWith("Recipe choices")) message = null;
            }
        } catch (IllegalStateException refused) {
            LOGGER.warn("Recipe Tree could not sync favorite recipes: {}", refused.getMessage());
            synchronized (this) {
                if (message == null) message = "Recipe choices could not sync: " + refused.getMessage();
            }
        }
    }

    private void pushChoices(String token) throws IOException {
        Set<String> held = new HashSet<>();
        for (int round = 0; round < MAX_ROUNDS; round++) {
            Map<String, PendingChoice> batch = new LinkedHashMap<>();
            JsonArray changes = new JsonArray();
            synchronized (this) {
                for (Map.Entry<String, PendingChoice> entry : stored.choiceOutbox.entrySet()) {
                    if (held.contains(entry.getKey())) continue;
                    JsonObject change = new JsonObject();
                    change.addProperty("kind", "choice");
                    JsonObject pack = new JsonObject();
                    pack.addProperty("minecraftVersion", minecraftVersion);
                    pack.addProperty("name", packName);
                    change.add("pack", pack);
                    change.addProperty("itemKey", entry.getKey());
                    String recipeKey = entry.getValue().recipeKey;
                    if (recipeKey == null) {
                        change.add("value", com.google.gson.JsonNull.INSTANCE);
                    } else {
                        JsonObject value = new JsonObject();
                        value.addProperty("kind", "recipe");
                        value.addProperty("recipeKey", recipeKey);
                        change.add("value", value);
                    }
                    changes.add(change);
                    batch.put(entry.getKey(), entry.getValue());
                    if (batch.size() == CHOICE_BATCH) break;
                }
            }
            if (batch.isEmpty()) return;
            JsonObject body = new JsonObject();
            body.add("changes", changes);
            JsonObject response = request("POST", "/api/sync/records", token, GSON.toJson(body));
            JsonArray results = response.has("results") && response.get("results").isJsonArray()
                    ? response.getAsJsonArray("results") : new JsonArray();
            synchronized (this) {
                if (!token.equals(stored.token)) return;
                int position = 0;
                for (Map.Entry<String, PendingChoice> sent : batch.entrySet()) {
                    String itemKey = sent.getKey();
                    JsonElement element = position < results.size() ? results.get(position) : null;
                    position++;
                    JsonObject result = element != null && element.isJsonObject() ? element.getAsJsonObject() : null;
                    String status = result != null && result.has("status") ? result.get("status").getAsString() : "";
                    if ("saved".equals(status) && result.has("revision")) {
                        long revision = result.get("revision").getAsLong();
                        Choice known = stored.choices.get(itemKey);
                        if (known == null || known.revision < revision) {
                            Choice choice = new Choice();
                            choice.revision = revision;
                            choice.recipeKey = sent.getValue().recipeKey;
                            choice.deleted = sent.getValue().recipeKey == null;
                            stored.choices.put(itemKey, choice);
                        }
                        stored.choicesApplied.merge(itemKey, revision, Math::max);
                        if (stored.choiceOutbox.get(itemKey) == sent.getValue()) stored.choiceOutbox.remove(itemKey);
                    } else {
                        held.add(itemKey);
                        if ("limit".equals(status)) {
                            message = "Your account is full. Delete trees you no longer need on the website.";
                        }
                    }
                }
                saveState();
            }
        }
    }

    private void pullChoices(String token) throws IOException {
        for (int round = 0; round < MAX_ROUNDS; round++) {
            long since;
            synchronized (this) {
                since = stored.choicesCursor;
            }
            JsonObject response = request("GET", "/api/sync/records?since=" + since, token, null);
            JsonArray records = response.has("records") && response.get("records").isJsonArray()
                    ? response.getAsJsonArray("records") : new JsonArray();
            boolean more = response.has("more") && response.get("more").getAsBoolean();
            synchronized (this) {
                if (!token.equals(stored.token)) return;
                for (JsonElement element : records) {
                    if (element.isJsonObject()) choicesDirty |= mirrorChoice(element.getAsJsonObject());
                }
                long cursor = response.has("cursor") ? response.get("cursor").getAsLong() : since;
                boolean advanced = cursor > stored.choicesCursor;
                if (advanced) stored.choicesCursor = cursor;
                if (!more || !advanced) {
                    if (!stored.choicesReady) {
                        stored.choicesReady = true;
                        choicesDirty = true;
                    }
                    saveState();
                    return;
                }
                saveState();
            }
        }
    }

    /** Returns true when the account's choice for an item of this pack changed. */
    private boolean mirrorChoice(JsonObject remote) {
        if (!"choice".equals(optionalString(remote, "kind")) || !remote.has("revision")
                || !remote.has("pack") || !remote.get("pack").isJsonObject()) return false;
        JsonObject pack = remote.getAsJsonObject("pack");
        if (!minecraftVersion.equals(optionalString(pack, "minecraftVersion"))
                || !RecipeTreeSyncDocuments.samePack(packName, optionalString(pack, "name"))) return false;
        String itemKey = optionalString(remote, "itemKey");
        if (itemKey == null || itemKey.isEmpty()) return false;
        long revision = remote.get("revision").getAsLong();
        Choice known = stored.choices.get(itemKey);
        if (known != null && known.revision >= revision) return false;
        Choice choice = new Choice();
        choice.revision = revision;
        choice.deleted = (remote.has("deleted") && remote.get("deleted").getAsBoolean())
                || !remote.has("value") || !remote.get("value").isJsonObject();
        if (!choice.deleted) {
            JsonObject value = remote.getAsJsonObject("value");
            if ("recipe".equals(optionalString(value, "kind"))) choice.recipeKey = optionalString(value, "recipeKey");
        }
        stored.choices.put(itemKey, choice);
        return true;
    }

    private static String optionalString(JsonObject object, String name) {
        JsonElement value = object.get(name);
        return value != null && value.isJsonPrimitive() ? value.getAsString() : null;
    }

    private JsonObject request(String method, String path, String token, String body) throws IOException {
        Reply reply = transport.send(method, path, token, body);
        if (reply.status() == 401) throw new Unauthorized();
        JsonObject response = object(reply.body());
        if (reply.status() < 200 || reply.status() >= 300 || response == null) {
            if (reply.status() >= 500 || reply.status() == 429) {
                throw new IOException("Recipe Tree answered " + reply.status());
            }
            throw new IllegalStateException(errorText(response, "Recipe Tree answered " + reply.status()));
        }
        return response;
    }

    private String baseline(String world, String id) {
        Map<String, String> known = stored.baselines.get(world);
        return known == null ? null : known.get(id);
    }

    private void setBaseline(String world, String id, String fingerprint) {
        stored.baselines.computeIfAbsent(world, key -> new LinkedHashMap<>()).put(id, fingerprint);
    }

    /** The account revision the given world's copy of a tree is based on; 0 when it has none. */
    private long seenRevision(String world, String id) {
        Map<String, Long> seen = stored.seen.get(world);
        return seen == null ? 0L : seen.getOrDefault(id, 0L);
    }

    private static JsonObject object(String body) {
        if (body == null || body.isBlank()) return null;
        try {
            JsonElement parsed = JsonParser.parseString(body);
            return parsed.isJsonObject() ? parsed.getAsJsonObject() : null;
        } catch (RuntimeException invalid) {
            return null;
        }
    }

    private static String errorText(JsonObject response, String fallback) {
        return response != null && response.has("error") && response.get("error").isJsonPrimitive()
                ? response.get("error").getAsString() : fallback;
    }

    // ---------------------------------------------------------------- storage

    private void load() {
        stored = read(stateFile, Stored.class);
        MirrorFile cache = read(mirrorFile, MirrorFile.class);
        if (stored == null) stored = new Stored();
        if (stored.baselines == null) stored.baselines = new LinkedHashMap<>();
        if (stored.outbox == null) stored.outbox = new LinkedHashMap<>();
        if (stored.renames == null) stored.renames = new LinkedHashMap<>();
        if (stored.seen == null) stored.seen = new LinkedHashMap<>();
        if (stored.choices == null) stored.choices = new LinkedHashMap<>();
        if (stored.choiceOutbox == null) stored.choiceOutbox = new LinkedHashMap<>();
        if (stored.choicesApplied == null) stored.choicesApplied = new LinkedHashMap<>();
        stored.choices.values().removeIf(Objects::isNull);
        stored.choiceOutbox.values().removeIf(Objects::isNull);
        stored.outbox.values().removeIf(pending -> pending == null || pending.document == null
                || pending.fingerprint == null);
        if (stored.token != null && !origin.equals(stored.origin)) {
            // The token belongs to another server (a beta test, say) and must never be sent here.
            LOGGER.warn("Recipe Tree sync was linked to {}; link again to use {}", stored.origin, origin);
            stored = new Stored();
            cache = null;
        }
        if (cache == null || cache.trees == null || cache.cursor != stored.cursor) {
            // Without its mirror the cursor means nothing: download the account again from the start.
            mirror = new LinkedHashMap<>();
            stored.cursor = 0;
        } else {
            mirror = cache.trees;
            mirror.values().removeIf(java.util.Objects::isNull);
        }
        phase = stored.token == null ? Phase.UNLINKED : Phase.IDLE;
    }

    private static <T> T read(Path file, Class<T> type) {
        if (!Files.isRegularFile(file)) return null;
        try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            return GSON.fromJson(reader, type);
        } catch (IOException | RuntimeException error) {
            LOGGER.warn("Could not read {}; starting sync state fresh", file, error);
            return null;
        }
    }

    private void saveState() {
        write(stateFile, stored);
    }

    private void saveMirror() {
        MirrorFile cache = new MirrorFile();
        cache.cursor = stored.cursor;
        cache.trees = mirror;
        write(mirrorFile, cache);
    }

    private static void write(Path destination, Object value) {
        Path temporary = destination.resolveSibling(destination.getFileName() + ".tmp");
        try {
            if (destination.getParent() != null) Files.createDirectories(destination.getParent());
            try (Writer writer = Files.newBufferedWriter(temporary, StandardCharsets.UTF_8)) {
                GSON.toJson(value, writer);
            }
            try {
                Files.move(temporary, destination,
                        StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException unsupported) {
                Files.move(temporary, destination, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException error) {
            LOGGER.warn("Could not save Recipe Tree sync state to {}", destination, error);
        }
    }
}
