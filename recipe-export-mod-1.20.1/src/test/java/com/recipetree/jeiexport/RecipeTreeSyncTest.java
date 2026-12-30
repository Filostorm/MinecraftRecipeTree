package com.recipetree.jeiexport;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;

class RecipeTreeSyncTest {
    @TempDir Path directory;
    private final AtomicInteger ids = new AtomicInteger();
    private final AtomicLong clock = new AtomicLong(1_000_000);

    /** The account API as the Worker implements it: ordered revisions and stale-write refusal. */
    private static final class Account implements RecipeTreeSync.Transport {
        private record Row(long revision, JsonObject document) {
        }

        private final Map<String, Row> trees = new LinkedHashMap<>();
        private final List<String> requests = new ArrayList<>();
        private final Map<String, String> worldNames = new LinkedHashMap<String, String>();
        private long revision;
        private boolean online = true;
        private String token = "mrtd_valid";
        private int limit = 200;
        /** Recipe choices by pack and item, sharing the account's revision counter with trees. */
        private final Map<String, JsonObject> records = new LinkedHashMap<>();
        private boolean recordsAvailable = true;

        @Override
        public RecipeTreeSync.Reply send(String method, String path, String bearer, String body) throws IOException {
            if (!online) throw new IOException("offline");
            requests.add(method + " " + path);
            if (!token.equals(bearer)) return reply(401, "{\"error\":\"expired\"}");
            if (path.startsWith("/api/sync/records")) return records(method, path, body);
            if (method.equals("GET")) {
                long since = Long.parseLong(path.substring(path.indexOf("since=") + 6));
                JsonArray page = new JsonArray();
                long cursor = since;
                for (Map.Entry<String, Row> entry : trees.entrySet()) {
                    if (entry.getValue().revision() <= since) continue;
                    page.add(record(entry.getKey(), entry.getValue()));
                    cursor = Math.max(cursor, entry.getValue().revision());
                }
                JsonObject response = new JsonObject();
                response.addProperty("cursor", cursor);
                response.addProperty("more", false);
                response.add("trees", page);
                return reply(200, response.toString());
            }
            JsonArray results = new JsonArray();
            for (JsonElement element : JsonParser.parseString(body).getAsJsonObject().getAsJsonArray("changes")) {
                JsonObject change = element.getAsJsonObject();
                String id = change.get("id").getAsString();
                Row current = trees.get(id);
                JsonObject result = new JsonObject();
                result.addProperty("id", id);
                long base = change.get("baseRevision").getAsLong();
                if (current == null && base == 0 && trees.size() >= limit) {
                    result.addProperty("status", "limit");
                } else if ((current == null ? 0 : current.revision()) == base) {
                    trees.put(id, new Row(++revision, change.getAsJsonObject("document")));
                    if (change.has("worldName")) {
                        worldNames.putIfAbsent(id, change.get("worldName").getAsString());
                    }
                    result.addProperty("status", "saved");
                    result.addProperty("revision", revision);
                } else {
                    result.addProperty("status", "conflict");
                    result.add("current", current == null ? null : record(id, current));
                }
                results.add(result);
            }
            JsonObject response = new JsonObject();
            response.add("results", results);
            return reply(200, response.toString());
        }

        private RecipeTreeSync.Reply records(String method, String path, String body) {
            if (!recordsAvailable) return reply(404, "{\"error\":\"Not found.\"}");
            if (method.equals("GET")) {
                long since = Long.parseLong(path.substring(path.indexOf("since=") + 6));
                JsonArray page = new JsonArray();
                long cursor = since;
                for (JsonObject record : records.values()) {
                    long at = record.get("revision").getAsLong();
                    if (at <= since) continue;
                    page.add(record.deepCopy());
                    cursor = Math.max(cursor, at);
                }
                JsonObject response = new JsonObject();
                response.addProperty("cursor", cursor);
                response.addProperty("more", false);
                response.add("records", page);
                return reply(200, response.toString());
            }
            JsonArray results = new JsonArray();
            for (JsonElement element : JsonParser.parseString(body).getAsJsonObject().getAsJsonArray("changes")) {
                JsonObject change = element.getAsJsonObject();
                assertEquals("choice", change.get("kind").getAsString());
                JsonObject pack = change.getAsJsonObject("pack");
                choose(pack.get("minecraftVersion").getAsString(), pack.get("name").getAsString(),
                        change.get("itemKey").getAsString(), change.get("value"));
                JsonObject result = new JsonObject();
                result.addProperty("status", "saved");
                result.addProperty("revision", revision);
                results.add(result);
            }
            JsonObject response = new JsonObject();
            response.add("results", results);
            return reply(200, response.toString());
        }

        /** A choice saved by any device; a null or JSON null value clears it. */
        private void choose(String minecraftVersion, String name, String itemKey, JsonElement value) {
            JsonObject record = new JsonObject();
            record.addProperty("kind", "choice");
            record.addProperty("revision", ++revision);
            boolean deleted = value == null || value.isJsonNull();
            record.addProperty("deleted", deleted);
            JsonObject pack = new JsonObject();
            pack.addProperty("minecraftVersion", minecraftVersion);
            pack.addProperty("name", name);
            record.add("pack", pack);
            record.addProperty("itemKey", itemKey);
            record.add("value", deleted ? com.google.gson.JsonNull.INSTANCE : value);
            records.put(minecraftVersion + '\u001f' + name + '\u001f' + itemKey, record);
        }

        private void chooseRecipe(String itemKey, String recipeKey) {
            choose("1.20.1", "Example Pack", itemKey, recipeValue(recipeKey));
        }

        private JsonElement choice(String itemKey) {
            JsonObject record = records.get("1.20.1\u001fExample Pack\u001f" + itemKey);
            return record == null ? null : record.get("value");
        }

        private void write(String id, JsonObject document) {
            trees.put(id, new Row(++revision, document));
        }

        private JsonObject record(String id, Row row) {
            JsonObject record = new JsonObject();
            record.addProperty("id", id);
            record.addProperty("revision", row.revision());
            record.addProperty("deleted", row.document() == null);
            record.addProperty("updatedAt", 1_000_000L);
            record.add("document", row.document());
            if (worldNames.containsKey(id)) record.addProperty("worldName", worldNames.get(id));
            return record;
        }

        private static RecipeTreeSync.Reply reply(int status, String body) {
            return new RecipeTreeSync.Reply(status, body);
        }
    }

    private RecipeTreeSync install(Account account, String name) {
        return new RecipeTreeSync(
                directory.resolve(name + ".json"), "https://recipes.example", "1.20.1", "Example Pack",
                account, null, clock::get, () -> "kept-" + ids.incrementAndGet());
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
        JsonObject document = JsonParser.parseString("{\"format\":\"minecraft-recipe-tree\",\"version\":1,"
                + "\"createdAt\":\"now\",\"pack\":{\"minecraftVersion\":\"1.20.1\",\"name\":\"Example Pack\"},"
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

    @Test void aCodeStartsSyncingAtOnceAndSurvivesARestart() {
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

    @Test void anotherCodeReceivesEveryTreeWhileReconnectingKeepsWhatWasLearned() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        JsonObject piston = tree("item|minecraft:piston", "crafting|piston");
        sync.noteLocal("tree-1", piston);
        sync.sync();
        long before = sync.linkId();
        link(sync);
        assertEquals(before, sync.linkId(), "the same code follows the same trees");
        sync.noteLocal("tree-1", piston);
        assertEquals(0, sync.status().pending());
        sync.connect(new RecipeTreeSync.World("world-2", "CDFGH-34567"), account.token);
        assertTrue(before != sync.linkId());
        sync.noteLocal("tree-1", piston);
        assertEquals(1, sync.status().pending(), "another code has none of these trees yet");
    }

    @Test void aTreeBuiltInOneInstallArrivesOnceInEachWorldOfAnother() {
        Account account = new Account();
        RecipeTreeSync desktop = linked(account, "desktop", "save:one");
        desktop.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        assertEquals(1, desktop.status().pending());
        desktop.sync();
        assertEquals(0, desktop.status().pending());
        assertTrue(desktop.takeIncoming().isEmpty(), "the world that built it is not handed its own tree");

        RecipeTreeSync laptop = linked(account, "laptop", "save:alpha");
        long before = laptop.updatesVersion();
        laptop.sync();
        assertNotEquals(before, laptop.updatesVersion());
        List<RecipeTreeSync.Incoming> incoming = laptop.takeIncoming();
        assertEquals(1, incoming.size());
        assertEquals("tree-1", incoming.get(0).id());
        assertTrue(laptop.takeIncoming().isEmpty());
        laptop.setActiveWorld("save:beta", "Name of save:beta");
        assertEquals(1, laptop.takeIncoming().size(), "a second world of the pack receives it too");
        desktop.setActiveWorld("save:two", "Name of save:two");
        assertEquals(1, desktop.takeIncoming().size(), "so does another world on the install that built it");
    }

    @Test void reloadingATreeIsNotAnEditButChangingItIs() {
        Account account = new Account();
        account.write("tree-1", tree("item|minecraft:piston", "crafting|piston", "crafting|planks"));
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.sync();
        RecipeTreeSync.Incoming incoming = sync.takeIncoming().get(0);
        sync.noteApplied(incoming.id(), incoming.document());
        // Rebuilt in game with a recipe this pack version no longer has: loaded, not edited.
        sync.noteRestored("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        assertEquals(0, sync.status().pending());
        sync.sync();
        assertEquals(2, account.trees.get("tree-1").document().getAsJsonArray("selections").size());

        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston", "crafting|other"));
        assertEquals(1, sync.status().pending());
        sync.sync();
        assertEquals(2, account.trees.get("tree-1").revision());
        assertEquals("crafting|other", account.trees.get("tree-1").document().getAsJsonArray("selections")
                .get(1).getAsJsonObject().getAsJsonObject("source").get("recipeKey").getAsString());
    }

    @Test void editsOnTwoDevicesKeepBothVersions() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        // The website edits the tree, then this install edits its older copy before syncing.
        account.write("tree-1", tree("item|minecraft:piston", "crafting|web"));
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|game"));
        sync.sync();
        assertEquals(Map.of("tree-1", "kept-1"), sync.takeRenames());
        assertEquals("crafting|web", recipe(account, "tree-1"));
        assertEquals("crafting|game", recipe(account, "kept-1"));
        List<RecipeTreeSync.Incoming> incoming = sync.takeIncoming();
        assertEquals(1, incoming.size(), "the other device's version arrives as its own tree");
        assertEquals("tree-1", incoming.get(0).id());
        assertEquals(0, sync.status().pending());
    }

    @Test void anEditMadeWhileANewerVersionWaitsIsHeldBackAndThenKept() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        account.write("tree-1", tree("item|minecraft:piston", "crafting|web"));
        sync.sync();
        // The newer version is downloaded but not yet shown when the player changes the old one.
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|game"));
        assertTrue(sync.takeIncoming().isEmpty(), "a tree with an unsent edit is not replaced under the player");
        sync.sync();
        assertEquals(Map.of("tree-1", "kept-1"), sync.takeRenames());
        assertEquals("crafting|web", recipe(account, "tree-1"));
        assertEquals("crafting|game", recipe(account, "kept-1"));
        assertEquals(1, sync.takeIncoming().size());
    }

    @Test void aWorldShowingAnOlderCopyNeverOverwritesANewerOne() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        JsonObject first = tree("item|minecraft:piston", "crafting|piston");
        sync.noteLocal("tree-1", first);
        sync.sync();
        sync.setActiveWorld("save:two", "Name of save:two");
        RecipeTreeSync.Incoming copy = sync.takeIncoming().get(0);
        sync.noteApplied(copy.id(), copy.document());
        sync.setActiveWorld("save:one", "Name of save:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|better"));
        sync.sync();
        // World two still holds revision 1. Reporting it unchanged must not send it anywhere.
        sync.setActiveWorld("save:two", "Name of save:two");
        sync.noteLocal("tree-1", first);
        assertEquals(0, sync.status().pending());
        assertEquals("crafting|better", recipe(account, "tree-1"));
        assertEquals(1, sync.takeIncoming().size(), "and world two is then given the newer version");
    }

    @Test void offlineEditsWaitAndSurviveARestart() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        account.online = false;
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        assertEquals(RecipeTreeSync.Phase.OFFLINE, sync.status().phase());
        assertEquals(1, sync.status().pending());

        RecipeTreeSync restarted = install(account, "a");
        restarted.setActiveWorld("save:one", "Name of save:one");
        assertEquals(1, restarted.status().pending());
        account.online = true;
        restarted.sync();
        assertEquals(RecipeTreeSync.Phase.IDLE, restarted.status().phase());
        assertEquals("crafting|piston", recipe(account, "tree-1"));
    }

    @Test void treesForOtherPacksAndDeletionsOfUnknownTreesAreIgnored() {
        Account account = new Account();
        JsonObject other = tree("item|minecraft:piston", "crafting|piston");
        other.getAsJsonObject("pack").addProperty("name", "Other Pack");
        account.write("other", other);
        JsonObject outputs = tree("item|minecraft:piston", "crafting|piston");
        outputs.addProperty("direction", "outputs");
        account.write("outputs", outputs);
        account.write("gone", null);
        account.write("mine", tree("item|minecraft:hopper", "crafting|hopper"));
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.sync();
        List<RecipeTreeSync.Incoming> incoming = sync.takeIncoming();
        assertEquals(1, incoming.size());
        assertEquals("mine", incoming.get(0).id());
        assertEquals(1, sync.status().accountTrees());

        account.write("mine", null);
        sync.sync();
        List<RecipeTreeSync.Incoming> deleted = sync.takeIncoming();
        assertEquals(1, deleted.size());
        assertNull(deleted.get(0).document(), "a tree this world holds is reported as deleted");
    }

    @Test void aRefusedTokenStopsSyncWithoutLosingEdits() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        account.token = "mrtd_rotated";
        sync.sync();
        assertFalse(sync.linked());
        assertEquals(RecipeTreeSync.Phase.ERROR, sync.status().phase());
        assertEquals(1, sync.status().pending());
        // Linking again uploads what was waiting.
        account.token = "mrtd_valid";
        link(sync);
        sync.setActiveWorld("save:one", "Name of save:one");
        sync.sync();
        assertEquals("crafting|piston", recipe(account, "tree-1"));
    }

    @Test void aFullAccountIsReportedAndUntouchedTreesStayLocal() {
        Account account = new Account();
        account.limit = 0;
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.noteUntouched("starter", tree("item|minecraft:stick", "crafting|stick"));
        sync.noteLocal("starter", tree("item|minecraft:stick", "crafting|stick"));
        assertEquals(0, sync.status().pending());
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        assertTrue(sync.status().message().startsWith("Sync storage is full"));
        assertEquals(1, sync.status().pending());
        long posts = account.requests.stream().filter(request -> request.startsWith("POST /api/sync/trees")).count();
        assertEquals(1, posts, "a refused upload is not retried in a loop");
    }

    @Test void aTokenIsNeverSentToADifferentServer() {
        Account account = new Account();
        linked(account, "a", "save:one");
        RecipeTreeSync moved = new RecipeTreeSync(
                directory.resolve("a.json"), "https://beta.example", "1.20.1", "Example Pack",
                account, null, clock::get, () -> "x");
        assertFalse(moved.linked());
    }

    @Test void unlinkingForgetsTheAccount() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.sync();
        sync.unlink();
        assertFalse(sync.linked());
        assertEquals(0, sync.status().accountTrees());
        assertFalse(install(account, "a").linked());
        assertFalse(java.nio.file.Files.exists(directory.resolve("a.json")));
    }

    // ---------------------------------------------------------------- favorite recipes

    private static JsonObject recipeValue(String recipeKey) {
        JsonObject value = new JsonObject();
        value.addProperty("kind", "recipe");
        value.addProperty("recipeKey", recipeKey);
        return value;
    }

    private static Map<String, String> favorites(String... keysAndRecipes) {
        Map<String, String> favorites = new LinkedHashMap<>();
        for (int index = 0; index < keysAndRecipes.length; index += 2) {
            favorites.put(keysAndRecipes[index], keysAndRecipes[index + 1]);
        }
        return favorites;
    }

    @Test void favoriteKeysUseTheWebsitesItemNames() {
        assertEquals("item|minecraft:piston", RecipeTreeSync.accountItemKey("minecraft:piston"));
        assertEquals("fluid|minecraft:water", RecipeTreeSync.accountItemKey("fluid|minecraft:water"));
        assertEquals("minecraft:piston", RecipeTreeSync.favoriteKey("item|minecraft:piston"));
        assertEquals("fluid|minecraft:water", RecipeTreeSync.favoriteKey("fluid|minecraft:water"));
        // An item named with its subtype data cannot be keyed by registry id alone.
        assertEquals("item|minecraft:potion{Potion:\"minecraft:swiftness\"}",
                RecipeTreeSync.favoriteKey("item|minecraft:potion{Potion:\"minecraft:swiftness\"}"));
    }

    @Test void aFavoriteChosenInGameReachesTheAccountAndClearingItIsSyncedToo() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.sync();
        assertEquals(List.of(), sync.exchangeFavorites(Map::of));
        sync.noteFavorite("minecraft:piston", "minecraft:crafting|piston");
        assertEquals(1, sync.status().pending());
        sync.sync();
        assertEquals(0, sync.status().pending());
        assertEquals(recipeValue("minecraft:crafting|piston"), account.choice("item|minecraft:piston"));
        assertEquals(List.of(), sync.exchangeFavorites(() -> favorites("minecraft:piston", "minecraft:crafting|piston")),
                "the install that chose it has nothing to apply");

        sync.noteFavorite("minecraft:piston", null);
        sync.sync();
        assertTrue(account.choice("item|minecraft:piston").isJsonNull());
        sync.noteFavorite("minecraft:piston", null);
        assertEquals(0, sync.status().pending(), "clearing what the account already cleared sends nothing");
    }

    @Test void choicesMadeOnOtherDevicesAreAppliedOnce() {
        Account account = new Account();
        account.chooseRecipe("item|minecraft:piston", "minecraft:crafting|piston");
        account.chooseRecipe("fluid|minecraft:lava", "create:mixing|lava");
        JsonObject mob = new JsonObject();
        mob.addProperty("kind", "mob");
        mob.addProperty("mobId", "minecraft:zombie");
        account.choose("1.20.1", "Example Pack", "item|minecraft:rotten_flesh", mob);
        account.choose("1.12.2", "Example Pack", "item|minecraft:hopper", recipeValue("minecraft:crafting|hopper"));
        account.choose("1.20.1", "Other Pack", "item|minecraft:chest", recipeValue("minecraft:crafting|chest"));

        RecipeTreeSync sync = linked(account, "a", "save:one");
        assertEquals(List.of(), sync.exchangeFavorites(Map::of), "nothing is applied before the first download");
        sync.sync();
        Map<String, String> local = favorites("minecraft:rotten_flesh", "minecraft:smelting|flesh");
        List<RecipeTreeSync.FavoriteChange> changes = sync.exchangeFavorites(() -> local);
        assertEquals(List.of(
                new RecipeTreeSync.FavoriteChange("minecraft:piston", "minecraft:crafting|piston"),
                new RecipeTreeSync.FavoriteChange("fluid|minecraft:lava", "create:mixing|lava")), changes,
                "a mob source has no in-game form, and other packs are left alone");
        assertEquals(List.of(), sync.exchangeFavorites(() -> local));

        account.choose("1.20.1", "Example Pack", "item|minecraft:piston", null);
        sync.sync();
        assertEquals(List.of(new RecipeTreeSync.FavoriteChange("minecraft:piston", null)),
                sync.exchangeFavorites(() -> favorites("minecraft:piston", "minecraft:crafting|piston")));
        assertNotNull(account.choice("item|minecraft:rotten_flesh").getAsJsonObject().get("mobId"),
                "an item this install keeps its own favorite for is not uploaded over the account");
    }

    @Test void favoritesFromBeforeLinkingAreUploadedWhereTheAccountHasNoChoice() {
        Account account = new Account();
        account.chooseRecipe("item|minecraft:piston", "minecraft:crafting|piston");
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.sync();
        Map<String, String> local = favorites(
                "minecraft:piston", "minecraft:crafting|sticky_piston",
                "example:gear", "example:press|gear");
        assertEquals(List.of(new RecipeTreeSync.FavoriteChange("minecraft:piston", "minecraft:crafting|piston")),
                sync.exchangeFavorites(() -> local), "the account's choice wins where both have one");
        assertEquals(1, sync.status().pending());
        sync.sync();
        assertEquals(recipeValue("example:press|gear"), account.choice("item|example:gear"));
        assertEquals(recipeValue("minecraft:crafting|piston"), account.choice("item|minecraft:piston"));
    }

    @Test void aFavoriteChangedOfflineIsKeptAndWinsOnceItReachesTheAccount() {
        Account account = new Account();
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.sync();
        sync.exchangeFavorites(Map::of);
        account.online = false;
        sync.noteFavorite("minecraft:piston", "minecraft:crafting|offline");
        sync.sync();
        assertEquals(RecipeTreeSync.Phase.OFFLINE, sync.status().phase());
        account.chooseRecipe("item|minecraft:piston", "minecraft:crafting|elsewhere");
        account.online = true;

        RecipeTreeSync restarted = install(account, "a");
        restarted.setActiveWorld("save:one", "Name of save:one");
        assertEquals(1, restarted.status().pending(), "the unsent favorite survives a restart");
        restarted.sync();
        assertEquals(recipeValue("minecraft:crafting|offline"), account.choice("item|minecraft:piston"));
        assertEquals(List.of(), restarted.exchangeFavorites(
                () -> favorites("minecraft:piston", "minecraft:crafting|offline")));
    }

    @Test void anAccountServerWithoutRecipeChoicesStillSyncsTrees() {
        Account account = new Account();
        account.recordsAvailable = false;
        RecipeTreeSync sync = linked(account, "a", "save:one");
        sync.noteLocal("tree-1", tree("item|minecraft:piston", "crafting|piston"));
        sync.noteFavorite("minecraft:piston", "minecraft:crafting|piston");
        sync.sync();
        assertEquals(RecipeTreeSync.Phase.IDLE, sync.status().phase());
        assertTrue(account.trees.containsKey("tree-1"));
        assertTrue(sync.status().message().startsWith("Recipe choices could not sync"));
        account.recordsAvailable = true;
        sync.sync();
        assertNull(sync.status().message());
        assertEquals(recipeValue("minecraft:crafting|piston"), account.choice("item|minecraft:piston"));
    }

    private static String recipe(Account account, String id) {
        return account.trees.get(id).document().getAsJsonArray("selections").get(0).getAsJsonObject()
                .getAsJsonObject("source").get("recipeKey").getAsString();
    }

    @Test void everyTreeCarriesTheNameOfTheWorldItWasMadeIn() {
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
        assertEquals("Name of save:one", laptop.worldOf("tree-1"), "an edit elsewhere does not move the tree");
        assertNull(laptop.worldOf("tree-2"));
        assertNull(laptop.worldOf(null));
    }
}
