package com.recipetree.jeiexport112;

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
import java.io.UnsupportedEncodingException;
import java.io.Writer;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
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
 * <p>This is the Java 8 port of the 1.20.1 engine; its protocol and stored state are identical.
 * Minecraft 1.12.2 ships Gson 2.8.0, so documents are copied without {@code deepCopy()}.
 */
final class RecipeTreeSync {
    private static final Logger LOGGER = LogManager.getLogger("RecipeTreeSync");
    private static final Gson GSON = new GsonBuilder().create();
    static final int PUSH_BATCH = 8;
    static final long PUSH_DEBOUNCE_MS = 3_000;
    private static final long OFFLINE_CHECK_MILLIS = 60_000;
    private static final long[] RETRY_DELAYS_MS = {15_000, 60_000, 300_000};
    private static final long TOMBSTONE_RETENTION_MS = 180L * 24 * 60 * 60 * 1000;
    private static final int MAX_ROUNDS = 64;

    interface Transport {
        Reply send(String method, String path, String bearerToken, String jsonBody) throws IOException;
    }

    static final class Reply {
        private final int status;
        private final String body;

        Reply(int status, String body) {
            this.status = status;
            this.body = body;
        }

        int status() {
            return status;
        }

        String body() {
            return body;
        }
    }

    enum Phase { UNLINKED, IDLE, SYNCING, OFFLINE, ERROR }

    /** What the player has to do to finish linking: open the address and confirm the code. */
    static final class LinkPrompt {
        private final String userCode;
        private final String verificationUrl;
        private final long expiresAtMillis;

        LinkPrompt(String userCode, String verificationUrl, long expiresAtMillis) {
            this.userCode = userCode;
            this.verificationUrl = verificationUrl;
            this.expiresAtMillis = expiresAtMillis;
        }

        String userCode() {
            return userCode;
        }

        String verificationUrl() {
            return verificationUrl;
        }

        long expiresAtMillis() {
            return expiresAtMillis;
        }
    }

    static final class Status {
        private final Phase phase;
        private final String accountName;
        private final String message;
        private final int pending;
        private final int accountTrees;
        private final long lastSyncedAtMillis;
        private final boolean linking;
        private final LinkPrompt link;
        private final String linkMessage;

        Status(Phase phase, String accountName, String message, int pending, int accountTrees,
                long lastSyncedAtMillis, boolean linking, LinkPrompt link, String linkMessage) {
            this.phase = phase;
            this.accountName = accountName;
            this.message = message;
            this.pending = pending;
            this.accountTrees = accountTrees;
            this.lastSyncedAtMillis = lastSyncedAtMillis;
            this.linking = linking;
            this.link = link;
            this.linkMessage = linkMessage;
        }

        Phase phase() {
            return phase;
        }

        String accountName() {
            return accountName;
        }

        String message() {
            return message;
        }

        int pending() {
            return pending;
        }

        int accountTrees() {
            return accountTrees;
        }

        long lastSyncedAtMillis() {
            return lastSyncedAtMillis;
        }

        boolean linking() {
            return linking;
        }

        LinkPrompt link() {
            return link;
        }

        String linkMessage() {
            return linkMessage;
        }
    }

    /** A tree another device changed. A null document means it was deleted there. */
    static final class Incoming {
        private final String id;
        private final long revision;
        private final JsonObject document;

        Incoming(String id, long revision, JsonObject document) {
            this.id = id;
            this.revision = revision;
            this.document = document;
        }

        String id() {
            return id;
        }

        long revision() {
            return revision;
        }

        JsonObject document() {
            return document;
        }
    }

    private static final class Pending {
        JsonObject document;
        String fingerprint;
        String world;
        long baseRevision;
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
        Map<String, Map<String, String>> baselines = new LinkedHashMap<String, Map<String, String>>();
        Map<String, Pending> outbox = new LinkedHashMap<String, Pending>();
        /** World, then old tree ID, to the ID its local version moved to when both were kept. */
        Map<String, Map<String, String>> renames = new LinkedHashMap<String, Map<String, String>>();
        Map<String, Map<String, Long>> seen = new LinkedHashMap<String, Map<String, Long>>();
    }

    private static final class MirrorFile {
        long cursor;
        Map<String, Mirrored> trees = new LinkedHashMap<String, Mirrored>();
    }

    private static final class Unauthorized extends IOException {
        private static final long serialVersionUID = 1L;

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
    private boolean running;
    private boolean rerun;
    private int failures;
    private ScheduledFuture<?> scheduled;
    private boolean linking;
    private int linkGeneration;
    private LinkPrompt link;
    private String linkMessage;
    private volatile long updatesVersion;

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
                stored.outbox.size(),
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
        return copy(tree.document.getAsJsonObject("pack"));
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
        if (stored.token == null || activeWorld == null) return Collections.emptyList();
        Map<String, Long> seen = stored.seen.get(activeWorld);
        if (seen == null) {
            seen = new LinkedHashMap<String, Long>();
            stored.seen.put(activeWorld, seen);
        }
        List<Incoming> incoming = new ArrayList<Incoming>();
        boolean changed = false;
        for (Map.Entry<String, Mirrored> entry : mirror.entrySet()) {
            String id = entry.getKey();
            Mirrored tree = entry.getValue();
            Long known = seen.get(id);
            long have = known == null ? 0L : known;
            if (tree.revision <= have || stored.outbox.containsKey(id)) continue;
            seen.put(id, tree.revision);
            changed = true;
            // A deletion only matters to a world that was given the tree.
            if (tree.document == null && have == 0) continue;
            incoming.add(new Incoming(id, tree.revision, tree.document == null ? null : copy(tree.document)));
        }
        if (changed) saveState();
        Collections.sort(incoming, new Comparator<Incoming>() {
            @Override
            public int compare(Incoming left, Incoming right) {
                return Long.compare(left.revision, right.revision);
            }
        });
        return incoming;
    }

    /**
     * Old tree ID to new tree ID for the active world's versions that were kept beside a
     * conflicting one. Call before {@link #takeIncoming}, which then delivers the other version.
     */
    synchronized Map<String, String> takeRenames() {
        if (activeWorld == null) return Collections.emptyMap();
        Map<String, String> renames = stored.renames.remove(activeWorld);
        if (renames == null || renames.isEmpty()) return Collections.emptyMap();
        saveState();
        return renames;
    }

    synchronized void requestSync() {
        if (stored.token != null) schedule(0);
    }

    synchronized void requestSyncIfStale(long olderThanMillis) {
        long now = clock.getAsLong();
        if (stored.token == null || running || now - lastSyncedAt < olderThanMillis) return;
        // An unreachable account is tried again once a minute, not on every check.
        if (failures > 0 && now - lastAttemptAt < OFFLINE_CHECK_MILLIS) return;
        schedule(0);
    }

    /** Forgets the account on this install. Trees already in the world histories stay. */
    synchronized void unlink() {
        linkGeneration++;
        linking = false;
        link = null;
        linkMessage = null;
        stored = new Stored();
        mirror = new LinkedHashMap<String, Mirrored>();
        phase = Phase.UNLINKED;
        message = null;
        lastSyncedAt = 0;
        saveState();
        saveMirror();
        updatesVersion++;
    }

    synchronized void startLink(final String deviceName) {
        if (linking || executor == null) return;
        linking = true;
        link = null;
        linkMessage = "Requesting a link code…";
        final int generation = ++linkGeneration;
        executor.execute(new Runnable() {
            @Override
            public void run() {
                beginLink(deviceName, generation);
            }
        });
    }

    synchronized void cancelLink() {
        if (!linking) return;
        linkGeneration++;
        linking = false;
        link = null;
        linkMessage = null;
    }

    // ---------------------------------------------------------------- linking

    void beginLink(String deviceName, final int generation) {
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
            final String deviceCode = response.get("deviceCode").getAsString();
            String userCode = response.get("userCode").getAsString();
            long expiresIn = Math.max(30, response.get("expiresIn").getAsLong());
            final long interval = Math.max(2, response.get("interval").getAsLong());
            synchronized (this) {
                if (generation != linkGeneration) return;
                testDeviceCode = deviceCode;
                link = new LinkPrompt(
                        userCode,
                        origin + "/link?code=" + encode(userCode),
                        clock.getAsLong() + expiresIn * 1000);
                linkMessage = "Waiting for you to approve the code on the website…";
            }
            if (executor != null) {
                executor.schedule(new Runnable() {
                    @Override
                    public void run() {
                        pollLink(deviceCode, interval, generation);
                    }
                }, interval, TimeUnit.SECONDS);
            }
        } catch (IOException | RuntimeException error) {
            LOGGER.warn("Recipe Tree account linking could not start", error);
            failLink(generation, "Recipe Tree could not be reached. Check your connection and try again.");
        }
    }

    /** One poll of a pending link. Returns true while the link is still waiting for approval. */
    boolean pollLink(final String deviceCode, final long intervalSeconds, final int generation) {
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
            executor.schedule(new Runnable() {
                @Override
                public void run() {
                    pollLink(deviceCode, intervalSeconds, generation);
                }
            }, intervalSeconds, TimeUnit.SECONDS);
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
        mirror = new LinkedHashMap<String, Mirrored>();
        linking = false;
        link = null;
        linkMessage = null;
        phase = Phase.IDLE;
        message = null;
        failures = 0;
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
        scheduled = executor.schedule(new Runnable() {
            @Override
            public void run() {
                sync();
            }
        }, delayMillis, TimeUnit.MILLISECONDS);
    }

    /** One upload-then-download pass. Runs on the executor; tests call it directly. */
    void sync() {
        String token;
        synchronized (this) {
            if (stored.token == null) return;
            if (running) {
                rerun = true;
                return;
            }
            running = true;
            phase = Phase.SYNCING;
            lastAttemptAt = clock.getAsLong();
            token = stored.token;
        }
        boolean again = false;
        try {
            push(token);
            pull(token);
            synchronized (this) {
                phase = Phase.IDLE;
                failures = 0;
                lastSyncedAt = clock.getAsLong();
                if (message != null && !message.startsWith("Your account is full")) message = null;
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
                if (!stored.outbox.isEmpty()) {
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
        Set<String> held = new HashSet<String>();
        for (int round = 0; round < MAX_ROUNDS; round++) {
            Map<String, Pending> batch = new LinkedHashMap<String, Pending>();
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
            Set<String> answered = new HashSet<String>();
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
            seenFor(sent.world).put(id, revision);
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
            Map<String, String> renames = stored.renames.get(moved.world);
            if (renames == null) {
                renames = new LinkedHashMap<String, String>();
                stored.renames.put(moved.world, renames);
            }
            renames.put(id, replacement);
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
                boolean pruned = false;
                for (Iterator<Mirrored> mirrored = mirror.values().iterator(); mirrored.hasNext();) {
                    Mirrored tree = mirrored.next();
                    if (tree.document == null && tree.updatedAt < cutoff) {
                        mirrored.remove();
                        pruned = true;
                    }
                }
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
        Map<String, String> known = stored.baselines.get(world);
        if (known == null) {
            known = new LinkedHashMap<String, String>();
            stored.baselines.put(world, known);
        }
        known.put(id, fingerprint);
    }

    private Map<String, Long> seenFor(String world) {
        Map<String, Long> seen = stored.seen.get(world);
        if (seen == null) {
            seen = new LinkedHashMap<String, Long>();
            stored.seen.put(world, seen);
        }
        return seen;
    }

    /** The account revision the given world's copy of a tree is based on; 0 when it has none. */
    private long seenRevision(String world, String id) {
        Map<String, Long> seen = stored.seen.get(world);
        Long revision = seen == null ? null : seen.get(id);
        return revision == null ? 0L : revision;
    }

    /** A detached copy; Gson 2.8.0, which Minecraft 1.12.2 ships, has no public deepCopy(). */
    static JsonObject copy(JsonObject source) {
        return new JsonParser().parse(source.toString()).getAsJsonObject();
    }

    private static String encode(String value) {
        try {
            return URLEncoder.encode(value, "UTF-8");
        } catch (UnsupportedEncodingException impossible) {
            throw new IllegalStateException("UTF-8 is required by every Java runtime", impossible);
        }
    }

    private static JsonObject object(String body) {
        if (body == null || body.trim().isEmpty()) return null;
        try {
            JsonElement parsed = new JsonParser().parse(body);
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
        if (stored.baselines == null) stored.baselines = new LinkedHashMap<String, Map<String, String>>();
        if (stored.outbox == null) stored.outbox = new LinkedHashMap<String, Pending>();
        if (stored.renames == null) stored.renames = new LinkedHashMap<String, Map<String, String>>();
        if (stored.seen == null) stored.seen = new LinkedHashMap<String, Map<String, Long>>();
        for (Iterator<Pending> pending = stored.outbox.values().iterator(); pending.hasNext();) {
            Pending next = pending.next();
            if (next == null || next.document == null || next.fingerprint == null) pending.remove();
        }
        if (stored.token != null && !origin.equals(stored.origin)) {
            // The token belongs to another server (a beta test, say) and must never be sent here.
            LOGGER.warn("Recipe Tree sync was linked to {}; link again to use {}", stored.origin, origin);
            stored = new Stored();
            cache = null;
        }
        if (cache == null || cache.trees == null || cache.cursor != stored.cursor) {
            // Without its mirror the cursor means nothing: download the account again from the start.
            mirror = new LinkedHashMap<String, Mirrored>();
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
