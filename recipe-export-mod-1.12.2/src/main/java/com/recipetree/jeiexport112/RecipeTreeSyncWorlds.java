package com.recipetree.jeiexport112;

import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executor;

/**
 * Chooses what the world being played syncs with: its own code when it has one, otherwise the code
 * shared by every world of this install. Also creates new codes and joins existing ones.
 */
final class RecipeTreeSyncWorlds {
    private static final Logger LOGGER = LogManager.getLogger("RecipeTreeSync");
    private static final int MAX_NAME = 80;
    /** Codes have ten characters; an earlier version of the mod showed eight. */
    private static final int MIN_CODE = 8;
    private static final int MAX_CODE = 10;

    /** Opens the sync state kept in one file. */
    interface Opener {
        RecipeTreeSync open(Path stateFile);
    }

    private final Path worldsDirectory;
    private final Opener opener;
    private final RecipeTreeSync.Transport transport;
    private final Executor executor;
    private final String minecraftVersion;
    private final String packName;
    private final RecipeTreeSync shared;
    /** World to its own sync, kept open so a world left and rejoined never has two writers. */
    private final Map<String, RecipeTreeSync> own = new HashMap<>();
    private String world;
    private boolean connecting;
    private String message;

    RecipeTreeSyncWorlds(
            Path sharedFile,
            String minecraftVersion,
            String packName,
            RecipeTreeSync.Transport transport,
            Executor executor,
            Opener opener) {
        this.worldsDirectory = sharedFile.resolveSibling("recipe-tree-sync-worlds");
        this.minecraftVersion = minecraftVersion;
        this.packName = packName;
        this.transport = transport;
        this.executor = executor;
        this.opener = opener;
        this.shared = opener.open(sharedFile);
    }

    synchronized RecipeTreeSync active() {
        RecipeTreeSync mine = world == null ? null : own.get(world);
        return mine != null && mine.attached() ? mine : shared;
    }

    /** True when the world being played has a code of its own. */
    synchronized boolean worldHasOwnCode() {
        return active() != shared;
    }

    synchronized boolean hasCodeForEveryWorld() {
        return shared.attached();
    }

    synchronized boolean connecting() {
        return connecting;
    }

    /** Why the last code could not be created or used, or null. */
    synchronized String message() {
        return message;
    }

    synchronized void setWorld(String scope) {
        world = scope;
        message = null;
        shared.setActiveWorld(scope);
        if (scope != null && Files.isRegularFile(fileFor(scope))) ownSync(scope);
    }

    /** Makes a new code; a null name makes one for every world of the pack. */
    void create(String worldName, String deviceName) {
        JsonObject body = request(deviceName);
        body.add("worldName", JsonNull.INSTANCE);
        if (worldName != null) body.addProperty("worldName", worldName);
        connect("/api/sync/worlds", body, worldName != null);
    }

    /** Uses a code made on another install. The code itself says whether it is for every world. */
    void join(String typed, String deviceName) {
        String code = tidyCode(typed);
        if (code.length() < MIN_CODE) {
            synchronized (this) {
                message = "Type the whole code, for example BCDFG-23456.";
            }
            return;
        }
        JsonObject body = request(deviceName);
        body.addProperty("code", code);
        body.addProperty("client", "minecraft");
        connect("/api/sync/worlds/join", body, false);
    }

    /** Stops using the active code. A world that had its own goes back to the one for every world. */
    synchronized void disconnect() {
        message = null;
        release(active());
        active().requestSync();
    }

    private JsonObject request(String deviceName) {
        JsonObject body = new JsonObject();
        body.addProperty("deviceName", deviceName);
        body.addProperty("minecraftVersion", minecraftVersion);
        body.addProperty("packName", packName);
        return body;
    }

    private void connect(final String path, final JsonObject body, boolean needsWorld) {
        final String scope;
        synchronized (this) {
            if (connecting) return;
            if (needsWorld && world == null) {
                message = "Open a world first.";
                return;
            }
            connecting = true;
            message = null;
            scope = world;
        }
        executor.execute(new Runnable() {
            @Override
            public void run() {
                String failure = exchange(path, body, scope);
                synchronized (RecipeTreeSyncWorlds.this) {
                    connecting = false;
                    message = failure;
                }
            }
        });
    }

    /** Returns what went wrong, or null once the code is in use. */
    private String exchange(String path, JsonObject body, String scope) {
        try {
            RecipeTreeSync.Reply reply = transport.send("POST", path, null, body.toString());
            JsonObject response = RecipeTreeSync.object(reply.body());
            if (reply.status() < 200 || reply.status() >= 300 || response == null) {
                return RecipeTreeSync.errorText(response, "Recipe Tree answered " + reply.status() + ". Try again later.");
            }
            JsonObject described = response.getAsJsonObject("world");
            RecipeTreeSync.World target = new RecipeTreeSync.World(
                    described.get("id").getAsString(),
                    described.get("code").getAsString(),
                    described.has("worldName") && !described.get("worldName").isJsonNull()
                            ? described.get("worldName").getAsString() : null);
            use(target, response.get("token").getAsString(), scope);
            return null;
        } catch (IOException offline) {
            LOGGER.info("Recipe Tree could not be reached for a sync code: {}", offline.toString());
            return "Recipe Tree can't be reached. Check your connection and try again.";
        } catch (RuntimeException invalid) {
            LOGGER.warn("Recipe Tree sent an unusable answer for a sync code", invalid);
            return "Recipe Tree sent an answer this version can't read.";
        }
    }

    private synchronized void use(RecipeTreeSync.World target, String token, String scope) {
        boolean everyWorld = target.worldName() == null || scope == null;
        RecipeTreeSync mine = scope == null ? null : own.get(scope);
        // A code for every world was asked for from this world, so it must apply here as well.
        if (everyWorld && mine != null && mine.attached()) release(mine);
        RecipeTreeSync sync = everyWorld ? shared : ownSync(scope);
        String replaced = sync.replacedBy(target);
        sync.connect(target, token);
        forget(replaced);
    }

    private RecipeTreeSync ownSync(String scope) {
        RecipeTreeSync sync = own.get(scope);
        if (sync == null) {
            sync = opener.open(fileFor(scope));
            own.put(scope, sync);
        }
        sync.setActiveWorld(scope);
        return sync;
    }

    private void release(RecipeTreeSync sync) {
        forget(sync.unlink());
    }

    /** Tells the server this install left. Not reaching it is harmless: the token is gone here. */
    private void forget(final String token) {
        if (token == null) return;
        executor.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    transport.send("DELETE", "/api/sync/worlds/current", token, null);
                } catch (IOException offline) {
                    LOGGER.info("Recipe Tree was not told that this install disconnected: {}", offline.toString());
                }
            }
        });
    }

    private Path fileFor(String scope) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(scope.getBytes(StandardCharsets.UTF_8));
            StringBuilder name = new StringBuilder();
            for (int index = 0; index < 12; index++) name.append(String.format("%02x", digest[index] & 0xff));
            return worldsDirectory.resolve(name.append(".json").toString());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static String tidyCode(String typed) {
        String code = typed == null ? "" : typed.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]", "");
        return code.length() <= MAX_CODE ? code : code.substring(0, MAX_CODE);
    }

    /** The world's name as other devices see it. A server's address is never sent. */
    static String displayName(String name, String serverAddress) {
        String tidy = name == null ? "" : name.replaceAll("\u00a7.", "").replaceAll("\\p{Cntrl}", " ").trim();
        if (serverAddress != null) {
            String host = serverAddress.trim().replaceAll(":\\d+$", "").toLowerCase(Locale.ROOT);
            if (!host.isEmpty() && tidy.toLowerCase(Locale.ROOT).contains(host)) tidy = "";
        }
        if (tidy.isEmpty()) return serverAddress != null ? "Multiplayer world" : "This world";
        return tidy.length() <= MAX_NAME ? tidy : tidy.substring(0, MAX_NAME).trim();
    }
}
