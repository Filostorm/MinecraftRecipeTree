package com.recipetree.jeiexport;

import com.google.gson.JsonObject;
import com.recipetree.share.TreeLinks;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraftforge.fml.ModList;
import net.minecraftforge.fml.loading.FMLPaths;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;

/** The game's sync: where it stores its state, how it reaches the server and what it is called there. */
final class RecipeTreeSyncClient {
    static final String DEFAULT_ORIGIN = "https://minecraftrecipetree.craftsmannsoftware.com";
    /** Overrides the account server, e.g. {@code -Drecipetree.syncOrigin=https://…} to test a beta. */
    static final String ORIGIN_PROPERTY = "recipetree.syncOrigin";
    private static RecipeTreeSyncCode instance;
    private static ScheduledExecutorService executor;
    private static HttpTransport transport;
    private static JsonObject pack;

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
            executor = Executors.newSingleThreadScheduledExecutor(task -> {
                Thread thread = new Thread(task, "Recipe Tree sync");
                thread.setDaemon(true);
                return thread;
            });
            String origin = origin();
            JsonObject identity = currentPack();
            String minecraftVersion = identity.get("minecraftVersion").getAsString();
            String packName = identity.get("name").getAsString();
            transport = new HttpTransport(origin, userAgent());
            RecipeTreeSync sync = new RecipeTreeSync(
                    FMLPaths.CONFIGDIR.get().resolve("recipe-tree-sync.json"),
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
            resolved.addProperty("minecraftVersion", SharedConstants.getCurrentVersion().getName());
            try {
                PackIdentity identity = PackIdentityResolver.resolve(FMLPaths.GAMEDIR.get());
                resolved.addProperty("name", "curseforge".equals(identity.identitySource())
                        ? RecipeTreeSyncDocuments.publishedPackName(identity.name(),
                                PackIdentityResolver.curseForgeManifestName(FMLPaths.GAMEDIR.get()))
                        : identity.name());
                if (identity.version() != null) resolved.addProperty("version", identity.version());
            } catch (Exception error) {
                JeiExportMod.LOGGER.warn("Could not resolve the installed pack identity for account sync", error);
                resolved.addProperty("name", "In-game recipe viewer");
            }
            pack = resolved;
        }
        return pack.deepCopy();
    }

    /** Tells sync which world's History is live; joining a world also checks the account. */
    static void worldChanged(String world) {
        try {
            get().setActiveWorld(world, world == null ? null : worldName());
            if (world != null) get().requestSync();
        } catch (RuntimeException error) {
            JeiExportMod.LOGGER.warn("Recipe Tree account sync could not follow the world change", error);
        }
    }

    /** What this world is called on other devices. */
    static String worldName() {
        Minecraft minecraft = Minecraft.getInstance();
        if (minecraft.getSingleplayerServer() != null) {
            return RecipeTreeSyncCode.displayName(
                    minecraft.getSingleplayerServer().getWorldData().getLevelName(), null);
        }
        ServerData server = minecraft.getCurrentServer();
        return RecipeTreeSyncCode.displayName(server == null ? null : server.name, server == null ? "" : server.ip);
    }

    /** How this install is listed under Account on the website. */
    static String deviceName() {
        JsonObject identity = currentPack();
        String name = "Minecraft " + identity.get("minecraftVersion").getAsString()
                + " · " + identity.get("name").getAsString();
        return name.length() <= 80 ? name : name.substring(0, 80);
    }

    static String origin() {
        return normalizeOrigin(System.getProperty(ORIGIN_PROPERTY));
    }

    /** Only HTTPS, or plain HTTP to this machine, may carry a sync token. */
    static String normalizeOrigin(String configured) {
        if (configured == null || configured.isBlank()) return DEFAULT_ORIGIN;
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
            JeiExportMod.LOGGER.warn("Ignoring invalid {} value; using {}", ORIGIN_PROPERTY, DEFAULT_ORIGIN);
            return DEFAULT_ORIGIN;
        }
    }

    private static String userAgent() {
        String version = ModList.get().getModContainerById(JeiExportMod.MOD_ID)
                .map(container -> container.getModInfo().getVersion().toString())
                .orElse("unknown");
        return "RecipeTreeMod/" + version + " (Minecraft " + SharedConstants.getCurrentVersion().getName() + ")";
    }

    private static final class HttpTransport implements RecipeTreeSync.Transport {
        private final String origin;
        private final String userAgent;
        private final HttpClient client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();

        private HttpTransport(String origin, String userAgent) {
            this.origin = origin;
            this.userAgent = userAgent;
        }

        @Override
        public RecipeTreeSync.Reply send(String method, String path, String bearerToken, String jsonBody)
                throws IOException {
            HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(origin + path))
                    .timeout(Duration.ofSeconds(20))
                    .header("Accept", "application/json")
                    .header("User-Agent", userAgent);
            if (bearerToken != null) request.header("Authorization", "Bearer " + bearerToken);
            if (jsonBody == null) {
                request.method(method, HttpRequest.BodyPublishers.noBody());
            } else {
                request.header("Content-Type", "application/json")
                        .method(method, HttpRequest.BodyPublishers.ofString(jsonBody, StandardCharsets.UTF_8));
            }
            try {
                HttpResponse<String> response = client.send(
                        request.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                return new RecipeTreeSync.Reply(response.statusCode(), response.body());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IOException("Recipe Tree sync was interrupted", interrupted);
            }
        }
    }
}
