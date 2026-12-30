package com.recipetree.jeiexport112;

import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

import java.io.IOException;
import java.util.Locale;
import java.util.concurrent.Executor;

import static com.recipetree.text.RecipeTreeText.text;

/**
 * Gets, joins and leaves the one code this pack syncs with. Every world of the pack uses it; each
 * tree carries its world's name instead, so other devices can tell the worlds apart.
 */
final class RecipeTreeSyncCode {
    private static final Logger LOGGER = LogManager.getLogger("RecipeTreeSync");
    private static final int MAX_NAME = 80;
    /** Codes have ten characters; an earlier version of the mod showed eight. */
    private static final int MIN_CODE = 8;
    private static final int MAX_CODE = 10;

    private final RecipeTreeSync sync;
    private final RecipeTreeSync.Transport transport;
    private final Executor executor;
    private final String minecraftVersion;
    private final String packName;
    private boolean connecting;
    private boolean left;
    private String message;

    RecipeTreeSyncCode(
            RecipeTreeSync sync,
            String minecraftVersion,
            String packName,
            RecipeTreeSync.Transport transport,
            Executor executor) {
        this.sync = sync;
        this.minecraftVersion = minecraftVersion;
        this.packName = packName;
        this.transport = transport;
        this.executor = executor;
    }

    RecipeTreeSync sync() {
        return sync;
    }

    synchronized boolean connecting() {
        return connecting;
    }

    /** Why the last code could not be made or used, or null. */
    synchronized String message() {
        return message;
    }

    /** True when the player chose to stop syncing, so no new code is made without being asked. */
    synchronized boolean left() {
        return left;
    }

    /** Gets a new code for this pack. */
    void create(String deviceName) {
        JsonObject body = request(deviceName);
        // The code is for the whole pack; servers from before that want to be told so.
        body.add("worldName", JsonNull.INSTANCE);
        connect("/api/sync/worlds", body);
    }

    /** Uses a code made on another device. */
    void join(String typed, String deviceName) {
        String code = tidyCode(typed);
        if (code.length() < MIN_CODE) {
            synchronized (this) {
                message = text("sync.incomplete_code");
            }
            return;
        }
        JsonObject body = request(deviceName);
        body.addProperty("code", code);
        body.addProperty("client", "minecraft");
        connect("/api/sync/worlds/join", body);
    }

    synchronized void disconnect() {
        message = null;
        left = true;
        forget(sync.unlink());
    }

    private JsonObject request(String deviceName) {
        JsonObject body = new JsonObject();
        body.addProperty("deviceName", deviceName);
        body.addProperty("minecraftVersion", minecraftVersion);
        body.addProperty("packName", packName);
        return body;
    }

    private void connect(final String path, final JsonObject body) {
        synchronized (this) {
            if (connecting) return;
            connecting = true;
            message = null;
        }
        executor.execute(new Runnable() {
            @Override
            public void run() {
                String failure = exchange(path, body);
                synchronized (RecipeTreeSyncCode.this) {
                    connecting = false;
                    message = failure;
                }
            }
        });
    }

    /** Returns what went wrong, or null once the code is in use. */
    private String exchange(String path, JsonObject body) {
        try {
            RecipeTreeSync.Reply reply = transport.send("POST", path, null, body.toString());
            JsonObject response = RecipeTreeSync.object(reply.body());
            if (reply.status() < 200 || reply.status() >= 300 || response == null) {
                return RecipeTreeSync.errorText(response, text("sync.server_error", "status", reply.status()));
            }
            JsonObject described = response.getAsJsonObject("world");
            use(new RecipeTreeSync.World(described.get("id").getAsString(), described.get("code").getAsString()),
                    response.get("token").getAsString());
            return null;
        } catch (IOException offline) {
            LOGGER.info("Recipe Tree could not be reached for a sync code: {}", offline.toString());
            return text("sync.unreachable");
        } catch (RuntimeException invalid) {
            LOGGER.warn("Recipe Tree sent an unusable answer for a sync code", invalid);
            return text("sync.unreadable");
        }
    }

    private synchronized void use(RecipeTreeSync.World target, String token) {
        String replaced = sync.replacedBy(target);
        left = false;
        sync.connect(target, token);
        forget(replaced);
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
        if (tidy.isEmpty()) return text(serverAddress != null ? "sync.unnamed_server" : "sync.unnamed_world");
        return tidy.length() <= MAX_NAME ? tidy : tidy.substring(0, MAX_NAME).trim();
    }
}
