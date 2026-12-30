package com.recipetree.jeiexport112;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** Java 8 / JUnit 4 port of the 1.20.1 {@code RecipeTreeSyncTest}; the scenarios are the same. */
public class RecipeTreeSyncTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private final AtomicInteger ids = new AtomicInteger();
    private final AtomicLong clock = new AtomicLong(1_000_000);

    /** The account API as the Worker implements it: ordered revisions and stale-write refusal. */
    private static final class Account implements RecipeTreeSync.Transport {
        private static final class Row {
            final long revision;
            final JsonObject document;

            Row(long revision, JsonObject document) {
                this.revision = revision;
                this.document = document;
            }
        }

        private final Map<String, Row> trees = new LinkedHashMap<String, Row>();
        private final List<String> requests = new ArrayList<String>();
        private final Map<String, String> worldNames = new LinkedHashMap<String, String>();
        private long revision;
        private boolean online = true;
        private String token = "mrtd_valid";
        private int limit = 200;

        @Override
        public RecipeTreeSync.Reply send(String method, String path, String bearer, String body) throws IOException {
            if (!online) throw new IOException("offline");
            requests.add(method + " " + path);
            if (!token.equals(bearer)) return reply(401, "{\"error\":\"expired\"}");
            if (method.equals("GET")) {
                long since = Long.parseLong(path.substring(path.indexOf("since=") + 6));
                JsonArray page = new JsonArray();
                long cursor = since;
                for (Map.Entry<String, Row> entry : trees.entrySet()) {
                    if (entry.getValue().revision <= since) continue;
                    page.add(record(entry.getKey(), entry.getValue()));
                    cursor = Math.max(cursor, entry.getValue().revision);
                }
                JsonObject response = new JsonObject();
                response.addProperty("cursor", cursor);
                response.addProperty("more", false);
                response.add("trees", page);
                return reply(200, response.toString());
            }
            JsonArray results = new JsonArray();
            for (JsonElement element : new JsonParser().parse(body).getAsJsonObject().getAsJsonArray("changes")) {
                JsonObject change = element.getAsJsonObject();
                String id = change.get("id").getAsString();
                Row current = trees.get(id);
                JsonObject result = new JsonObject();
                result.addProperty("id", id);
                long base = change.get("baseRevision").getAsLong();
                if (current == null && base == 0 && trees.size() >= limit) {
                    result.addProperty("status", "limit");
                } else if ((current == null ? 0 : current.revision) == base) {
                    trees.put(id, new Row(++revision, change.getAsJsonObject("document")));
                    if (change.has("worldName")) {
                        worldNames.putIfAbsent(id, change.get("worldName").getAsString());
                    }
                    result.addProperty("status", "saved");
                    result.addProperty("revision", revision);
                } else {
                    result.addProperty("status", "conflict");
                    result.add("current", current == null ? JsonNull.INSTANCE : record(id, current));
                }
                results.add(result);
            }
            JsonObject response = new JsonObject();
            response.add("results", results);
            return reply(200, response.toString());
        }

        private void write(String id, JsonObject document) {
            trees.put(id, new Row(++revision, document));
        }

        private JsonObject record(String id, Row row) {
            JsonObject record = new JsonObject();
            record.addProperty("id", id);
            record.addProperty("revision", row.revision);
            record.addProperty("deleted", row.document == null);
            record.addProperty("updatedAt", 1_000_000L);
            record.add("document", row.document == null ? JsonNull.INSTANCE : row.document);
            if (worldNames.containsKey(id)) record.addProperty("worldName", worldNames.get(id));
            return record;
        }

        private static RecipeTreeSync.Reply reply(int status, String body) {
            return new RecipeTreeSync.Reply(status, body);
        }
    }

    private RecipeTreeSync install(Account account, String name) {
        return install(account, name, "https://recipes.example");
    }

    private RecipeTreeSync install(Account account, String name, String origin) {
        return new RecipeTreeSync(
                folder.getRoot().toPath().resolve(name + ".json"), origin, "1.12.2", "Example Pack",
                account, null,
                new LongSupplier() {
                    @Override
                    public long getAsLong() {
                        return clock.get();
                    }
                },
                new Supplier<String>() {
                    @Override
                    public String get() {
                        return "kept-" + ids.incrementAndGet();
                    }
                });
    }

    private RecipeTreeSync linked(Account account, String name, String world) {
        RecipeTreeSync sync = install(account, name);
        link(sync);
        sync.setActiveWorld(world, "Name of " + world);
        return sync;
    }

    private static final RecipeTreeSync.World WORLD =
            new RecipeTreeSync.World("world-1", "BCDFG-23456");

    private static void link(RecipeTreeSync sync) {
        sync.connect(WORLD, "mrtd_valid");
    }

    private static JsonObject tree(String root, String... recipes) {
        JsonObject document = new JsonParser().parse("{\"format\":\"minecraft-recipe-tree\",\"version\":1,"
                + "\"createdAt\":\"now\",\"pack\":{\"minecraftVersion\":\"1.12.2\",\"name\":\"Example Pack\"},"
                + "\"direction\":\"inputs\",\"selections\":[]}").getAsJsonObject();
        document.addProperty("rootKey", root);
        for (int index = 0; index < recipes.length; index++) {
            JsonObject selection = new JsonObject();
            JsonArray path = new JsonArray();
            if (index > 0) path.add(index - 1);
            selection.add("path", path);
            selection.addProperty("itemKey", index == 0 ? root : "item|example:part" + index);
            JsonObject source = new JsonObject();
            source.addProperty("kind", "recipe");
            source.addProperty("recipeKey", recipes[index]);
            selection.add("source", source);
            document.getAsJsonArray("selections").add(selection);
        }
        return document;
    }

    @Test
    public void aCodeStartsSyncingAtOnceAndSurvivesARestart() {
        Account account = new Account();
        RecipeTreeSync sync = install(account, "a");
        assertFalse(sync.linked());
        assertEquals(RecipeTreeSync.Phase.UNLINKED, sync.status().phase());
        link(sync);
        assertTrue(sync.linked());
        assertEquals("BCDFG-23456", sync.status().code());
        assertEquals("BCDFG-23456", install(account, "a").status().code());
        assertTrue(install(account, "a").linked());
    }

    @Test
    public void anotherCodeReceivesEveryTreeWhileReconnectingKeepsWhatWasLearned() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        JsonObject piston = tree("item|minecraft:piston", "crafting|piston");
        sync.noteLocal("tree-1", piston);
        sync.sync();
        long before = sync.linkId();
        link(sync);
        assertEquals("the same code follows the same trees", before, sync.linkId());
        sync.noteLocal("tree-1", piston);
        assertEquals(0, sync.status().pending());
        sync.connect(new RecipeTreeSync.World("world-2", "CDFGH-34567"), account.token);
        assertTrue(before != sync.linkId());
        sync.noteLocal("tree-1", piston);
        assertEquals("another code has none of these trees yet", 1, sync.status().pending());
    }

    @Test
    public void aTreeBuiltInOneInstallArrivesOnceInEachWorldOfAnother() {
        Account account = new Account();
        RecipeTreeSync desktop = linked(account, "desktop", "singleplayer:one");
        desktop.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        assertEquals(1, desktop.status().pending());
        desktop.sync();
        assertEquals(0, desktop.status().pending());
        assertTrue("the world that built it is not handed its own tree", desktop.takeIncoming().isEmpty());

        RecipeTreeSync laptop = linked(account, "laptop", "singleplayer:alpha");
        long before = laptop.updatesVersion();
        laptop.sync();
        assertNotEquals(before, laptop.updatesVersion());
        List<RecipeTreeSync.Incoming> incoming = laptop.takeIncoming();
        assertEquals(1, incoming.size());
        assertEquals("tree-1", incoming.get(0).id());
        assertTrue(laptop.takeIncoming().isEmpty());
        laptop.setActiveWorld("singleplayer:beta", "Name of singleplayer:beta");
        assertEquals("a second world of the pack receives it too", 1, laptop.takeIncoming().size());
        desktop.setActiveWorld("singleplayer:two", "Name of singleplayer:two");
        assertEquals("so does another world on the install that built it", 1, desktop.takeIncoming().size());
    }

    @Test
    public void reloadingATreeIsNotAnEditButChangingItIs() {
        Account account = new Account();
        account.write("tree-1", tree("item|minecraft:piston", "crafting|piston", "crafting|planks"));
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        sync.sync();
        RecipeTreeSync.Incoming incoming = sync.takeIncoming().get(0);
        sync.noteApplied(incoming.id(), incoming.document());
        // Rebuilt in game with a recipe this pack version no longer has: loaded, not edited.
        sync.noteRestored("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        assertEquals(0, sync.status().pending());
        sync.sync();
        assertEquals(2, account.trees.get("tree-1").document.getAsJsonArray("selections").size());

        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston", "crafting|other"));
        assertEquals(1, sync.status().pending());
        sync.sync();
        assertEquals(2, account.trees.get("tree-1").revision);
        assertEquals("crafting|other", account.trees.get("tree-1").document.getAsJsonArray("selections")
                .get(1).getAsJsonObject().getAsJsonObject("source").get("recipeKey").getAsString());
    }

    @Test
    public void editsOnTwoDevicesKeepBothVersions() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        // The website edits the tree, then this install edits its older copy before syncing.
        account.write("tree-1", tree("item|minecraft:piston", "crafting|web"));
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|game"));
        sync.sync();
        assertEquals(Collections.singletonMap("tree-1", "kept-1"), sync.takeRenames());
        assertEquals("crafting|web", recipe(account, "tree-1"));
        assertEquals("crafting|game", recipe(account, "kept-1"));
        List<RecipeTreeSync.Incoming> incoming = sync.takeIncoming();
        assertEquals("the other device's version arrives as its own tree", 1, incoming.size());
        assertEquals("tree-1", incoming.get(0).id());
        assertEquals(0, sync.status().pending());
    }

    @Test
    public void anEditMadeWhileANewerVersionWaitsIsHeldBackAndThenKept() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        account.write("tree-1", tree("item|minecraft:piston", "crafting|web"));
        sync.sync();
        // The newer version is downloaded but not yet shown when the player changes the old one.
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|game"));
        assertTrue("a tree with an unsent edit is not replaced under the player", sync.takeIncoming().isEmpty());
        sync.sync();
        assertEquals(Collections.singletonMap("tree-1", "kept-1"), sync.takeRenames());
        assertEquals("crafting|web", recipe(account, "tree-1"));
        assertEquals("crafting|game", recipe(account, "kept-1"));
        assertEquals(1, sync.takeIncoming().size());
    }

    @Test
    public void aWorldShowingAnOlderCopyNeverOverwritesANewerOne() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        JsonObject first = tree("item|minecraft:piston", "crafting|piston");
        sync.noteLocal("tree-1", first);
        sync.sync();
        sync.setActiveWorld("singleplayer:two", "Name of singleplayer:two");
        RecipeTreeSync.Incoming copy = sync.takeIncoming().get(0);
        sync.noteApplied(copy.id(), copy.document());
        sync.setActiveWorld("singleplayer:one", "Name of singleplayer:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|better"));
        sync.sync();
        // World two still holds revision 1. Reporting it unchanged must not send it anywhere.
        sync.setActiveWorld("singleplayer:two", "Name of singleplayer:two");
        sync.noteLocal("tree-1", first);
        assertEquals(0, sync.status().pending());
        assertEquals("crafting|better", recipe(account, "tree-1"));
        assertEquals("and world two is then given the newer version", 1, sync.takeIncoming().size());
    }

    @Test
    public void offlineEditsWaitAndSurviveARestart() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        account.online = false;
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        assertEquals(RecipeTreeSync.Phase.OFFLINE, sync.status().phase());
        assertEquals(1, sync.status().pending());

        RecipeTreeSync restarted = install(account, "a");
        restarted.setActiveWorld("singleplayer:one", "Name of singleplayer:one");
        assertEquals(1, restarted.status().pending());
        account.online = true;
        restarted.sync();
        assertEquals(RecipeTreeSync.Phase.IDLE, restarted.status().phase());
        assertEquals("crafting|piston", recipe(account, "tree-1"));
    }

    @Test
    public void treesForOtherPacksAndDeletionsOfUnknownTreesAreIgnored() {
        Account account = new Account();
        JsonObject other = tree("item|minecraft:piston", "crafting|piston");
        other.getAsJsonObject("pack").addProperty("name", "Other Pack");
        account.write("other", other);
        JsonObject modern = tree("item|minecraft:piston", "crafting|piston");
        modern.getAsJsonObject("pack").addProperty("minecraftVersion", "1.20.1");
        account.write("modern", modern);
        JsonObject outputs = tree("item|minecraft:piston", "crafting|piston");
        outputs.addProperty("direction", "outputs");
        account.write("outputs", outputs);
        account.write("gone", null);
        account.write("mine", tree("item|minecraft:hopper", "crafting|hopper"));
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        sync.sync();
        List<RecipeTreeSync.Incoming> incoming = sync.takeIncoming();
        assertEquals(1, incoming.size());
        assertEquals("mine", incoming.get(0).id());
        assertEquals(1, sync.status().accountTrees());

        account.write("mine", null);
        sync.sync();
        List<RecipeTreeSync.Incoming> deleted = sync.takeIncoming();
        assertEquals(1, deleted.size());
        assertNull("a tree this world holds is reported as deleted", deleted.get(0).document());
    }

    @Test
    public void aRefusedTokenStopsSyncWithoutLosingEdits() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        account.token = "mrtd_rotated";
        sync.sync();
        assertFalse(sync.linked());
        assertEquals(RecipeTreeSync.Phase.ERROR, sync.status().phase());
        assertEquals(1, sync.status().pending());
        // Linking again uploads what was waiting.
        account.token = "mrtd_valid";
        link(sync);
        sync.setActiveWorld("singleplayer:one", "Name of singleplayer:one");
        sync.sync();
        assertEquals("crafting|piston", recipe(account, "tree-1"));
    }

    @Test
    public void aFullAccountIsReportedAndUntouchedTreesStayLocal() {
        Account account = new Account();
        account.limit = 0;
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        sync.noteUntouched("starter", tree("item|minecraft:stick", "crafting|stick"));
        sync.noteLocal("starter", tree("item|minecraft:stick", "crafting|stick"));
        assertEquals(0, sync.status().pending());
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        assertTrue(sync.status().message().startsWith("Sync storage is full"));
        assertEquals(1, sync.status().pending());
        long posts = 0;
        for (String request : account.requests) if (request.startsWith("POST /api/sync/trees")) posts++;
        assertEquals("a refused upload is not retried in a loop", 1, posts);
    }

    @Test
    public void aTokenIsNeverSentToADifferentServer() {
        Account account = new Account();
        linked(account, "a", "singleplayer:one");
        RecipeTreeSync moved = install(account, "a", "https://beta.example");
        assertFalse(moved.linked());
    }

    @Test
    public void unlinkingForgetsTheAccount() throws IOException {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "singleplayer:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        sync.unlink();
        assertFalse(sync.linked());
        assertEquals(0, sync.status().accountTrees());
        assertFalse(install(account, "a").linked());
        assertFalse(Files.exists(folder.getRoot().toPath().resolve("a.json")));
    }

    @Test
    public void stateFilesUseTheSameNamesAsTheModernMods() {
        Account account = new Account();
        RecipeTreeSync sync = new RecipeTreeSync(
                folder.getRoot().toPath().resolve("recipe-tree-sync.json"), "https://recipes.example",
                "1.12.2", "Example Pack", account, null,
                new LongSupplier() {
                    @Override
                    public long getAsLong() {
                        return clock.get();
                    }
                },
                new Supplier<String>() {
                    @Override
                    public String get() {
                        return "x";
                    }
                });
        link(sync);
        assertTrue(Files.isRegularFile(folder.getRoot().toPath().resolve("recipe-tree-sync.json")));
        assertTrue(Files.isRegularFile(folder.getRoot().toPath().resolve("recipe-tree-sync-cache.json")));
    }

    @Test
    public void onlySecureOrLocalOriginsMayCarryAToken() {
        assertEquals(RecipeTreeSyncClient.DEFAULT_ORIGIN, RecipeTreeSyncClient.normalizeOrigin(null));
        assertEquals(RecipeTreeSyncClient.DEFAULT_ORIGIN, RecipeTreeSyncClient.normalizeOrigin("  "));
        assertEquals("https://beta.example", RecipeTreeSyncClient.normalizeOrigin("https://beta.example/some/path"));
        assertEquals("http://localhost:8787", RecipeTreeSyncClient.normalizeOrigin("http://localhost:8787"));
        assertEquals(RecipeTreeSyncClient.DEFAULT_ORIGIN, RecipeTreeSyncClient.normalizeOrigin("http://beta.example"));
        assertEquals(RecipeTreeSyncClient.DEFAULT_ORIGIN,
                RecipeTreeSyncClient.normalizeOrigin("https://user:secret@beta.example"));
    }

    private static String recipe(Account account, String id) {
        return account.trees.get(id).document.getAsJsonArray("selections").get(0).getAsJsonObject()
                .getAsJsonObject("source").get("recipeKey").getAsString();
    }

    @Test public void everyTreeCarriesTheNameOfTheWorldItWasMadeIn() {
        Account account = new Account();
        RecipeTreeSync desktop = linked(account, "desktop", "save:one");
        desktop.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        assertEquals("Name of save:one", desktop.worldOf("tree-1"));
        desktop.sync();
        assertEquals("Name of save:one", account.worldNames.get("tree-1"));

        RecipeTreeSync laptop = linked(account, "laptop", "save:two");
        laptop.sync();
        assertEquals("Name of save:one", laptop.worldOf("tree-1"));
        laptop.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|sticky"));
        laptop.sync();
        assertEquals("an edit elsewhere does not move the tree", "Name of save:one", laptop.worldOf("tree-1"));
        assertNull(laptop.worldOf("tree-2"));
        assertNull(laptop.worldOf(null));
    }
}
