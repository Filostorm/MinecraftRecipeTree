package com.recipetree.jeiexport112;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class RecipeTreeSyncWorldsTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private Path directory;

    @Before
    public void openDirectory() {
        directory = folder.getRoot().toPath();
    }

    /** The code endpoints as the server answers them. */
    private static final class Server implements RecipeTreeSync.Transport {
        private final List<String> requests = new ArrayList<>();
        private int made;
        private boolean online = true;
        private RecipeTreeSync.Reply refusal;

        @Override
        public RecipeTreeSync.Reply send(String method, String path, String bearer, String body) throws IOException {
            if (!online) throw new IOException("offline");
            requests.add(method + " " + path + (bearer == null ? "" : " " + bearer));
            if (refusal != null) return refusal;
            if (method.equals("DELETE")) return new RecipeTreeSync.Reply(200, "{\"ok\":true}");
            JsonObject request = new JsonParser().parse(body).getAsJsonObject();
            assertEquals("Example Pack", request.get("packName").getAsString());
            assertEquals("Test game", request.get("deviceName").getAsString());
            boolean join = path.endsWith("/join");
            if (join) assertEquals("minecraft", request.get("client").getAsString());
            made++;
            JsonObject world = new JsonObject();
            world.addProperty("id", join ? request.get("code").getAsString() : "world-" + made);
            world.addProperty("code", join ? request.get("code").getAsString() : "CODE" + made);
            // Codes that start with W belong to one world.
            if (join) {
                if (request.get("code").getAsString().startsWith("W")) world.addProperty("worldName", "Skyblock");
            } else {
                world.add("worldName", request.get("worldName"));
            }
            JsonObject response = new JsonObject();
            response.add("world", world);
            response.addProperty("token", "token-" + made);
            return new RecipeTreeSync.Reply(201, response.toString());
        }
    }

    private RecipeTreeSyncWorlds install(Server server) {
        return new RecipeTreeSyncWorlds(
                directory.resolve("recipe-tree-sync.json"), "1.20.1", "Example Pack", server, Runnable::run,
                file -> new RecipeTreeSync(file, "https://recipes.example", "1.20.1", "Example Pack",
                        server, null, () -> 1_000_000L, () -> "kept"));
    }

    private static String code(RecipeTreeSyncWorlds worlds) {
        return worlds.active().status().code();
    }

    @Test
    public void oneCodeServesEveryWorldUntilAWorldGetsItsOwn() {
        Server server = new Server();
        RecipeTreeSyncWorlds worlds = install(server);
        worlds.setWorld("save:one");
        assertFalse(worlds.active().attached());
        worlds.create(null, "Test game");
        assertEquals("CODE1", code(worlds));
        worlds.setWorld("save:two");
        assertEquals("CODE1", code(worlds));

        worlds.create("Two", "Test game");
        assertEquals("CODE2", code(worlds));
        assertTrue(worlds.worldHasOwnCode());
        assertEquals("Two", worlds.active().status().worldName());
        worlds.setWorld("save:one");
        assertEquals("CODE1", code(worlds));
        assertFalse(worlds.worldHasOwnCode());

        RecipeTreeSyncWorlds restarted = install(server);
        restarted.setWorld("save:two");
        assertEquals("CODE2", code(restarted));
        restarted.setWorld("save:one");
        assertEquals("CODE1", code(restarted));
    }

    @Test
    public void aJoinedCodeDecidesWhetherItIsForEveryWorld() {
        Server server = new Server();
        RecipeTreeSyncWorlds worlds = install(server);
        worlds.setWorld("save:one");
        worlds.join(" wbcdf-23456 ", "Test game");
        assertEquals("WBCDF23456", code(worlds));
        assertTrue(worlds.worldHasOwnCode());
        worlds.setWorld("save:two");
        assertNull(code(worlds));

        worlds.setWorld("save:one");
        worlds.join("BBCDF-23456", "Test game");
        assertEquals("BBCDF23456", code(worlds));
        assertFalse(worlds.worldHasOwnCode());
        assertTrue(server.requests.contains("DELETE /api/sync/worlds/current token-1"));
        worlds.setWorld("save:two");
        assertEquals("BBCDF23456", code(worlds));
    }

    @Test
    public void disconnectingAWorldGoesBackToTheCodeForEveryWorld() {
        Server server = new Server();
        RecipeTreeSyncWorlds worlds = install(server);
        worlds.setWorld("save:one");
        worlds.create(null, "Test game");
        worlds.create("One", "Test game");
        worlds.disconnect();
        assertEquals("CODE1", code(worlds));
        assertTrue(server.requests.contains("DELETE /api/sync/worlds/current token-2"));
        worlds.disconnect();
        assertNull(code(worlds));
        assertFalse(worlds.active().attached());
        assertNull(code(install(server)));
    }

    @Test
    public void aNewCodeForEveryWorldLeavesTheOldOneBehind() {
        Server server = new Server();
        RecipeTreeSyncWorlds worlds = install(server);
        worlds.setWorld("save:one");
        worlds.create(null, "Test game");
        worlds.create(null, "Test game");
        assertEquals("CODE2", code(worlds));
        assertTrue(server.requests.contains("DELETE /api/sync/worlds/current token-1"));
    }

    @Test
    public void failuresAreExplainedAndKeepTheCurrentCode() {
        Server server = new Server();
        RecipeTreeSyncWorlds worlds = install(server);
        worlds.create("Nowhere", "Test game");
        assertEquals("Open a world first.", worlds.message());
        worlds.setWorld("save:one");
        worlds.create(null, "Test game");
        worlds.join("BCD", "Test game");
        assertTrue(worlds.message().startsWith("Type the whole code"));
        server.refusal = new RecipeTreeSync.Reply(404, "{\"error\":\"No world has that code.\"}");
        worlds.join("BCDFG-23456", "Test game");
        assertEquals("No world has that code.", worlds.message());
        server.refusal = new RecipeTreeSync.Reply(502, "<html>");
        worlds.join("BCDFG-23456", "Test game");
        assertTrue(worlds.message().contains("502"));
        server.online = false;
        worlds.join("BCDFG-23456", "Test game");
        assertTrue(worlds.message().contains("can't be reached"));
        assertFalse(worlds.connecting());
        assertEquals("CODE1", code(worlds));
    }

    @Test
    public void anInstallLinkedToAnAccountEarlierKeepsSyncing() throws IOException {
        Files.write(directory.resolve("recipe-tree-sync.json"),
                "{\"origin\":\"https://recipes.example\",\"token\":\"mrtd_old\",\"accountName\":\"Alex\"}"
                        .getBytes(StandardCharsets.UTF_8));
        RecipeTreeSyncWorlds worlds = install(new Server());
        worlds.setWorld("save:one");
        assertTrue(worlds.active().linked());
        assertEquals("Alex", worlds.active().status().accountName());
        assertNull(code(worlds));
    }

    @Test
    public void aServerAddressIsNeverPartOfAWorldName() {
        assertEquals("Skyblock", RecipeTreeSyncWorlds.displayName("\u00a7aSkyblock", "play.example.net:25570"));
        assertEquals("Multiplayer world", RecipeTreeSyncWorlds.displayName("PLAY.example.net", "play.example.net:25570"));
        assertEquals("Multiplayer world", RecipeTreeSyncWorlds.displayName(null, ""));
        assertEquals("New World", RecipeTreeSyncWorlds.displayName(" New World ", null));
        assertEquals("This world", RecipeTreeSyncWorlds.displayName(" ", null));
    }
}
