package com.recipetree.jeiexport;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Locale;

/** The viewer's existing export-root-relative, byte-bounded JSON document format. */
final class ExportJsonShards {
    static final String FORMAT = "mrt-sharded-json-v1";
    static final int MAX_BYTES = 8 * 1024 * 1024;
    // Leave room for the publication optimizer to rewrite .png references to .webp.
    static final int RECIPE_PART_BYTES = 7 * 1024 * 1024;
    private static final int MAX_PARTS = 10_000;
    private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().serializeNulls().create();

    enum Kind {
        ARRAY("[", "]", "array"), OBJECT("{", "}", "object");

        final String open;
        final String close;
        final String label;

        Kind(String open, String close, String label) {
            this.open = open;
            this.close = close;
            this.label = label;
        }
    }

    private ExportJsonShards() {}

    private static String partPath(String directory, int index) {
        return directory + String.format(Locale.ROOT, "/part-%03d.json", index);
    }

    /**
     * Only oversized documents are rewritten. Read one entry at a time so a large
     * category or lookup does not require a second in-memory copy of the document.
     * The caller owns the staging directory and must not promote it on failure.
     */
    static int split(Path root, String documentPath, String partDirectory, Kind kind, int maxBytes)
            throws IOException {
        Path document = root.resolve(documentPath);
        if (Files.size(document) <= maxBytes) return 0;
        Files.createDirectories(root.resolve(partDirectory));
        try (Parts parts = new Parts(root, documentPath, partDirectory, kind, maxBytes)) {
            try (JsonReader reader = new JsonReader(Files.newBufferedReader(document))) {
                if (kind == Kind.ARRAY) reader.beginArray();
                else reader.beginObject();
                while (reader.hasNext()) {
                    String key = kind == Kind.OBJECT ? reader.nextName() : null;
                    JsonElement value = JsonParser.parseReader(reader);
                    if (!value.isJsonObject()) {
                        throw new IOException("Expected an object entry in " + documentPath);
                    }
                    String entry = (key == null ? "" : GSON.toJson(key) + ":") + GSON.toJson(value);
                    parts.add(entry.getBytes(StandardCharsets.UTF_8));
                }
                if (kind == Kind.ARRAY) reader.endArray();
                else reader.endObject();
                requireEnd(reader, document);
            }
            parts.finishPart();
            JsonObject descriptor = new JsonObject();
            descriptor.addProperty("format", FORMAT);
            descriptor.addProperty("kind", kind.label);
            descriptor.addProperty("count", parts.total);
            descriptor.add("parts", parts.entries);
            Files.writeString(document, GSON.toJson(descriptor) + "\n");
            return parts.entries.size();
        }
    }

    @FunctionalInterface
    interface RecipeConsumer {
        void accept(JsonElement recipe) throws IOException;
    }

    /** Read the previous snapshot's recipes in ordinal order without joining all shards. */
    static void readRecipes(Path root, String categoryDir, RecipeConsumer consume) throws IOException {
        Path document = root.resolve(categoryDir).resolve("recipes.json");
        try (JsonReader reader = new JsonReader(Files.newBufferedReader(document))) {
            if (reader.peek() == JsonToken.BEGIN_ARRAY) {
                readArray(reader, consume);
                requireEnd(reader, document);
                return;
            }
            JsonObject descriptor = JsonParser.parseReader(reader).getAsJsonObject();
            requireEnd(reader, document);
            if (!descriptor.has("format") && descriptor.has("recipes")) {
                for (JsonElement recipe : descriptor.getAsJsonArray("recipes")) consume.accept(recipe);
                return;
            }
            if (!FORMAT.equals(descriptor.get("format").getAsString())
                    || !"array".equals(descriptor.get("kind").getAsString())) {
                throw new IOException("Invalid recipe shard descriptor: " + document);
            }
            JsonArray parts = descriptor.getAsJsonArray("parts");
            if (parts.size() > MAX_PARTS) {
                throw new IOException("Invalid recipe shard part count: " + document);
            }
            long start = 0;
            for (int i = 0; i < parts.size(); i++) {
                JsonObject part = parts.get(i).getAsJsonObject();
                String expectedPath = partPath(categoryDir + "/parts", i);
                Path path = root.resolve(expectedPath);
                long bytes = part.get("bytes").getAsLong();
                int count = part.get("count").getAsInt();
                if (!expectedPath.equals(part.get("path").getAsString())
                        || part.get("start").getAsLong() != start || count <= 0
                        || bytes <= 0 || bytes > MAX_BYTES || Files.size(path) != bytes) {
                    throw new IOException("Invalid recipe shard metadata: " + path);
                }
                try (JsonReader shard = new JsonReader(Files.newBufferedReader(path))) {
                    if (readArray(shard, consume) != count) {
                        throw new IOException("Recipe shard count does not match: " + path);
                    }
                    requireEnd(shard, path);
                }
                start += count;
            }
            if (start != descriptor.get("count").getAsLong()) {
                throw new IOException("Recipe shard total does not match: " + document);
            }
        } catch (RuntimeException error) {
            throw new IOException("Could not read recipe document " + document, error);
        }
    }

    private static int readArray(JsonReader reader, RecipeConsumer consume) throws IOException {
        reader.beginArray();
        int count = 0;
        while (reader.hasNext()) {
            consume.accept(JsonParser.parseReader(reader));
            count++;
        }
        reader.endArray();
        return count;
    }

    private static void requireEnd(JsonReader reader, Path document) throws IOException {
        if (reader.peek() != JsonToken.END_DOCUMENT) {
            throw new IOException("Unexpected trailing JSON in " + document);
        }
    }

    private static final class Parts implements AutoCloseable {
        final Path root;
        final String document;
        final String directory;
        final Kind kind;
        final int maxBytes;
        final JsonArray entries = new JsonArray();
        OutputStream output;
        String path;
        int bytes;
        int count;
        long total;

        Parts(Path root, String document, String directory, Kind kind, int maxBytes) {
            this.root = root;
            this.document = document;
            this.directory = directory;
            this.kind = kind;
            this.maxBytes = maxBytes;
        }

        void add(byte[] entry) throws IOException {
            if (entry.length > maxBytes - 3) {
                throw new IOException(document + " entry " + total
                        + " exceeds the " + maxBytes + "-byte JSON shard limit");
            }
            if (output != null && bytes + 1 + entry.length + 2 > maxBytes) finishPart();
            if (output == null) {
                if (entries.size() >= MAX_PARTS) throw new IOException("Too many shards for " + document);
                path = partPath(directory, entries.size());
                output = new BufferedOutputStream(Files.newOutputStream(
                        root.resolve(path), StandardOpenOption.CREATE_NEW));
                output.write(kind.open.charAt(0));
                bytes = 1;
            } else {
                output.write(',');
                bytes++;
            }
            output.write(entry);
            bytes += entry.length;
            count++;
            total++;
        }

        void finishPart() throws IOException {
            if (output == null) return;
            output.write(kind.close.charAt(0));
            output.write('\n');
            close();
            JsonObject part = new JsonObject();
            part.addProperty("path", path);
            if (kind == Kind.ARRAY) part.addProperty("start", total - count);
            part.addProperty("count", count);
            part.addProperty("bytes", bytes + 2);
            entries.add(part);
            count = 0;
        }

        @Override
        public void close() throws IOException {
            if (output != null) {
                OutputStream closing = output;
                output = null;
                closing.close();
            }
        }
    }
}
