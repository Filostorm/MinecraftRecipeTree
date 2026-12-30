package com.recipetree.jeiexport112;

import com.google.gson.JsonObject;
import com.recipetree.share.TreeLinks;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraftforge.fml.common.Loader;
import org.lwjgl.Sys;

import java.awt.Desktop;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;

/** The game's sync: where it stores its state, how it reaches the server and what it is called there. */
final class RecipeTreeSyncClient {
    static final String DEFAULT_ORIGIN = "https://minecraftrecipetree.craftsmannsoftware.com";
    /** Overrides the account server, e.g. {@code -Drecipetree.syncOrigin=https://…} to test a beta. */
    static final String ORIGIN_PROPERTY = "recipetree.syncOrigin";
    private static final int MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
    private static final int NOTED_CACHE_SIZE = 256;
    private static RecipeTreeSyncCode instance;
    private static ScheduledExecutorService executor;
    private static HttpTransport transport;
    private static JsonObject pack;
    /**
     * History content already reported in the active world, so reporting a whole History after an
     * edit only fingerprints the entries that changed. Cleared when the world or link changes.
     */
    private static final Map<RecipeTreeProgress.RecipeHistoryEntry, Boolean> NOTED =
            new LinkedHashMap<RecipeTreeProgress.RecipeHistoryEntry, Boolean>(64, 0.75F, true) {
                private static final long serialVersionUID = 1L;

                @Override
                protected boolean removeEldestEntry(Map.Entry<RecipeTreeProgress.RecipeHistoryEntry, Boolean> eldest) {
                    return size() > NOTED_CACHE_SIZE;
                }
            };
    /** The {@link RecipeTreeSync#linkId} that the noted content was reported to. */
    private static long notedLink;

    private RecipeTreeSyncClient() {
    }

    static RecipeTreeSync get() {
        return code().sync();
    }

    /** Runs a slow task, such as a request or packing a file, away from the game. */
    static void inBackground(Runnable task) {
        code();
        executor.execute(task);
    }

    /** Sends a request that belongs to no code or account. */
    static TreeLinks.Answer send(String method, String path, String json) throws IOException {
        code();
        RecipeTreeSync.Reply reply = transport.send(method, path, null, json);
        return new TreeLinks.Answer(reply.status(), reply.body());
    }

    static synchronized RecipeTreeSyncCode code() {
        if (instance == null) {
            executor = Executors.newSingleThreadScheduledExecutor(new ThreadFactory() {
                @Override
                public Thread newThread(Runnable task) {
                    Thread thread = new Thread(task, "Recipe Tree sync");
                    thread.setDaemon(true);
                    return thread;
                }
            });
            final String origin = origin();
            JsonObject identity = currentPack();
            final String minecraftVersion = identity.get("minecraftVersion").getAsString();
            final String packName = identity.get("name").getAsString();
            transport = new HttpTransport(origin, userAgent());
            RecipeTreeSync sync = new RecipeTreeSync(
                    Loader.instance().getConfigDir().toPath().resolve("recipe-tree-sync.json"),
                    origin, minecraftVersion, packName, transport, executor,
                    System::currentTimeMillis, () -> UUID.randomUUID().toString());
            instance = new RecipeTreeSyncCode(sync, minecraftVersion, packName, transport, executor);
        }
        return instance;
    }

    /** The pack label written into trees this install uploads. */
    static synchronized JsonObject currentPack() {
        if (pack == null) {
            JsonObject resolved = new JsonObject();
            resolved.addProperty("minecraftVersion", RecipeTreeProgress.MINECRAFT_VERSION);
            try {
                PackIdentity identity = PackIdentityResolver.resolve(
                        Minecraft.getMinecraft().gameDir.toPath(), null, null);
                resolved.addProperty("name", "curseforge".equals(identity.source)
                        ? RecipeTreeSyncDocuments.publishedPackName(identity.name,
                                PackIdentityResolver.curseForgeManifestName(Minecraft.getMinecraft().gameDir.toPath()))
                        : identity.name);
                if (identity.version != null) resolved.addProperty("version", identity.version);
            } catch (Exception error) {
                JeiExportMod.LOGGER.warn("[jeiexport] Could not resolve the installed pack identity for account sync",
                        error);
                resolved.addProperty("name", "In-game recipe viewer");
            }
            pack = resolved;
        }
        return RecipeTreeSync.copy(pack);
    }

    /** Tells sync which world's History is live; joining a world also checks the account. */
    static void worldChanged(String world) {
        try {
            get().setActiveWorld(world, world == null ? null : worldName());
            clearNoted();
            if (world != null) get().requestSync();
        } catch (RuntimeException error) {
            JeiExportMod.LOGGER.warn("[jeiexport] Recipe Tree account sync could not follow the world change", error);
        }
    }

    /** True when this exact entry content was already reported in the active world. */
    static synchronized boolean alreadyNoted(RecipeTreeSync sync, RecipeTreeProgress.RecipeHistoryEntry entry) {
        if (notedLink != sync.linkId()) {
            NOTED.clear();
            notedLink = sync.linkId();
        }
        return NOTED.containsKey(entry);
    }

    static synchronized void markNoted(RecipeTreeProgress.RecipeHistoryEntry entry) {
        if (entry != null) NOTED.put(entry, Boolean.TRUE);
    }

    static synchronized void clearNoted() {
        NOTED.clear();
    }

    /** What this world is called on other devices. */
    static String worldName() {
        Minecraft minecraft = Minecraft.getMinecraft();
        if (minecraft.isSingleplayer() && minecraft.getIntegratedServer() != null) {
            return RecipeTreeSyncCode.displayName(minecraft.getIntegratedServer().getWorldName(), null);
        }
        ServerData server = minecraft.getCurrentServerData();
        return RecipeTreeSyncCode.displayName(
                server == null ? null : server.serverName, server == null ? "" : server.serverIP);
    }

    /** How this install is listed under Account on the website. */
    static String deviceName() {
        JsonObject identity = currentPack();
        String name = "Minecraft " + identity.get("minecraftVersion").getAsString()
                + " · " + identity.get("name").getAsString();
        return name.length() <= 80 ? name : name.substring(0, 80);
    }

    /** Opens a page of the website in the player's browser. False when that is not possible. */
    static boolean openWebsite(String path) {
        return openAddress(origin() + path);
    }

    static boolean openAddress(String address) {
        try {
            // The same route Minecraft 1.12.2 uses for chat links, with LWJGL's opener as fallback.
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
                Desktop.getDesktop().browse(new URI(address));
                return true;
            }
            return Sys.openURL(address);
        } catch (Exception error) {
            JeiExportMod.LOGGER.warn("[jeiexport] Could not open the Recipe Tree website", error);
            return false;
        }
    }

    static String origin() {
        return normalizeOrigin(System.getProperty(ORIGIN_PROPERTY));
    }

    /** Only HTTPS, or plain HTTP to this machine, may carry a sync token. */
    static String normalizeOrigin(String configured) {
        if (configured == null || configured.trim().isEmpty()) return DEFAULT_ORIGIN;
        try {
            URI uri = URI.create(configured.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            boolean local = "localhost".equals(host) || "127.0.0.1".equals(host);
            if (host == null || uri.getUserInfo() != null
                    || !("https".equals(scheme) || ("http".equals(scheme) && local))) {
                throw new IllegalArgumentException("unsupported address");
            }
            return scheme + "://" + host + (uri.getPort() < 0 ? "" : ":" + uri.getPort());
        } catch (IllegalArgumentException invalid) {
            JeiExportMod.LOGGER.warn("[jeiexport] Ignoring invalid {} value; using {}", ORIGIN_PROPERTY, DEFAULT_ORIGIN);
            return DEFAULT_ORIGIN;
        }
    }

    private static String userAgent() {
        return "RecipeTreeMod/" + JeiExportMod.VERSION + " (Minecraft " + RecipeTreeProgress.MINECRAFT_VERSION + ")";
    }

    /** Java 8 has no {@code java.net.http}; this is the same request over {@link HttpURLConnection}. */
    static final class HttpTransport implements RecipeTreeSync.Transport {
        private final String origin;
        private final String userAgent;

        HttpTransport(String origin, String userAgent) {
            this.origin = origin;
            this.userAgent = userAgent;
        }

        @Override
        public RecipeTreeSync.Reply send(String method, String path, String bearerToken, String jsonBody)
                throws IOException {
            HttpURLConnection connection = (HttpURLConnection) new URL(origin + path).openConnection();
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setConnectTimeout(10_000);
                connection.setReadTimeout(20_000);
                connection.setRequestMethod(method);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("User-Agent", userAgent);
                if (bearerToken != null) connection.setRequestProperty("Authorization", "Bearer " + bearerToken);
                if (jsonBody != null) {
                    byte[] bytes = jsonBody.getBytes(StandardCharsets.UTF_8);
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json");
                    connection.setFixedLengthStreamingMode(bytes.length);
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(bytes);
                    }
                }
                int status = connection.getResponseCode();
                InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                return new RecipeTreeSync.Reply(status, stream == null ? "" : read(stream));
            } finally {
                connection.disconnect();
            }
        }

        private static String read(InputStream stream) throws IOException {
            try (InputStream input = stream) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int total = 0;
                int read;
                while ((read = input.read(buffer)) >= 0) {
                    total += read;
                    if (total > MAX_RESPONSE_BYTES) throw new IOException("Recipe Tree sent an oversized response");
                    bytes.write(buffer, 0, read);
                }
                return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
            }
        }
    }
}
