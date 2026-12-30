package com.recipetree.jeiexport112;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.recipetree.text.RecipeTreeText;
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

public class RecipeTreeSyncCodeTest {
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
            // The server refuses to make a code when this is left out rather than empty.
            assertTrue(join || request.has("worldName") && request.get("worldName").isJsonNull());
            if (join) assertEquals("minecraft", request.get("client").getAsString());
            made++;
            JsonObject world = new JsonObject();
            world.addProperty("id", join ? request.get("code").getAsString() : "world-" + made);
            world.addProperty("code", join ? request.get("code").getAsString() : "CODE" + made);
            JsonObject response = new JsonObject();
            response.add("world", world);
            response.addProperty("token", "token-" + made);
            return new RecipeTreeSync.Reply(201, response.toString());
        }
    }

    private RecipeTreeSyncCode install(Server server) {
        RecipeTreeSync sync = new RecipeTreeSync(
                directory.resolve("recipe-tree-sync.json"), "https://recipes.example", "1.20.1", "Example Pack",
                server, null, () -> 1_000_000L, () -> "kept");
        return new RecipeTreeSyncCode(sync, "1.20.1", "Example Pack", server, Runnable::run);
    }

    private static String shown(RecipeTreeSyncCode code) {
        return code.sync().status().code();
    }

    @Test public void oneCodeServesEveryWorldAndSurvivesARestart() {
        Server server = new Server();
        RecipeTreeSyncCode code = install(server);
        assertFalse(code.sync().attached());
        code.create("Test game");
        assertEquals("CODE1", shown(code));
        code.sync().setActiveWorld("save:two", "Two");
        assertEquals("CODE1", shown(code));
        assertEquals("CODE1", shown(install(server)));
    }

    @Test public void joiningAnotherCodeLeavesTheOldOne() {
        Server server = new Server();
        RecipeTreeSyncCode code = install(server);
        code.create("Test game");
        code.join(" bbcdf-23456 ", "Test game");
        assertEquals("BBCDF23456", shown(code));
        assertTrue(server.requests.contains("DELETE /api/sync/worlds/current token-1"));
    }

    @Test public void disconnectingIsRememberedUntilACodeIsUsedAgain() {
        Server server = new Server();
        RecipeTreeSyncCode code = install(server);
        assertFalse(code.left());
        code.create("Test game");
        code.disconnect();
        assertNull(shown(code));
        assertTrue(code.left());
        assertTrue(server.requests.contains("DELETE /api/sync/worlds/current token-1"));
        assertFalse(install(server).sync().attached());
        code.create("Test game");
        assertFalse(code.left());
    }

    @Test public void failuresAreExplainedAndKeepTheCurrentCode() {
        Server server = new Server();
        RecipeTreeSyncCode code = install(server);
        code.create("Test game");
        code.join("BCD", "Test game");
        assertEquals(RecipeTreeText.text("sync.incomplete_code"), code.message());
        server.refusal = new RecipeTreeSync.Reply(404, "{\"error\":\"No world has that code.\"}");
        code.join("BCDFG-23456", "Test game");
        assertEquals("No world has that code.", code.message());
        server.refusal = new RecipeTreeSync.Reply(502, "<html>");
        code.join("BCDFG-23456", "Test game");
        assertTrue(code.message().contains("502"));
        server.online = false;
        code.join("BCDFG-23456", "Test game");
        assertEquals(RecipeTreeText.text("sync.unreachable"), code.message());
        assertFalse(code.connecting());
        assertEquals("CODE1", shown(code));
    }

    @Test public void anInstallLinkedToAnAccountEarlierKeepsSyncing() throws IOException {
        Files.write(directory.resolve("recipe-tree-sync.json"),
                "{\"origin\":\"https://recipes.example\",\"token\":\"mrtd_old\",\"accountName\":\"Alex\"}"
                        .getBytes(StandardCharsets.UTF_8));
        RecipeTreeSyncCode code = install(new Server());
        assertTrue(code.sync().linked());
        assertEquals("Alex", code.sync().status().accountName());
        assertNull(shown(code));
    }

    @Test public void aServerAddressIsNeverPartOfAWorldName() {
        assertEquals("Skyblock", RecipeTreeSyncCode.displayName("\u00a7aSkyblock", "play.example.net:25570"));
        assertEquals("Multiplayer world", RecipeTreeSyncCode.displayName("PLAY.example.net", "play.example.net:25570"));
        assertEquals("Multiplayer world", RecipeTreeSyncCode.displayName(null, ""));
        assertEquals("New World", RecipeTreeSyncCode.displayName(" New World ", null));
        assertEquals("This world", RecipeTreeSyncCode.displayName(" ", null));
    }
}
