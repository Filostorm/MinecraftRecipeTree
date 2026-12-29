package com.recipetree.jeiexport;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;

class ExportJsonShardsTest {
    private static final String CATEGORY = "recipes/minecraft_crafting";
    private static final String RECIPES = CATEGORY + "/recipes.json";
    @TempDir Path root;

    @Test
    void preservesSmallLegacyDocuments() throws IOException {
        Path file = recipeFile();
        String original = "[{\"id\":\"stone\"}]\n";
        Files.writeString(file, original);
        assertEquals(0, ExportJsonShards.split(root, RECIPES, CATEGORY + "/parts",
                ExportJsonShards.Kind.ARRAY, 64));
        assertEquals(original, Files.readString(file));
        assertFalse(Files.exists(file.getParent().resolve("parts")));
        List<JsonElement> loaded = new ArrayList<>();
        ExportJsonShards.readRecipes(root, CATEGORY, loaded::add);
        assertEquals(JsonParser.parseString(original).getAsJsonArray().asList(), loaded);
    }

    @Test
    void preservesRecipeOrderNullableSlotsAndExactUtf8PartSizes() throws IOException {
        String original = """
                [{"id":"éclair","in":[["résine",1,null,0.5]]},{"id":"⛏ stone"},{"id":"🪨 obsidian"}]
                """;
        Path file = recipeFile();
        Files.writeString(file, original);
        assertTrue(ExportJsonShards.split(root, RECIPES, CATEGORY + "/parts",
                ExportJsonShards.Kind.ARRAY, 72) > 1);
        JsonObject descriptor = read(file);
        assertEquals("mrt-sharded-json-v1", descriptor.get("format").getAsString());
        assertEquals("array", descriptor.get("kind").getAsString());
        int offset = 0;
        for (JsonElement element : descriptor.getAsJsonArray("parts")) {
            JsonObject part = element.getAsJsonObject();
            assertEquals(offset, part.get("start").getAsInt());
            offset += part.get("count").getAsInt();
            Path path = root.resolve(part.get("path").getAsString());
            assertEquals(Files.size(path), part.get("bytes").getAsLong());
            assertTrue(Files.size(path) <= 72);
        }
        assertEquals(3, offset);
        List<JsonElement> loaded = new ArrayList<>();
        ExportJsonShards.readRecipes(root, CATEGORY, loaded::add);
        assertEquals(JsonParser.parseString(original).getAsJsonArray().asList(), loaded);
        Files.writeString(root.resolve(CATEGORY + "/parts/part-000.json"), "[]");
        assertThrows(IOException.class, () -> ExportJsonShards.readRecipes(root, CATEGORY, ignored -> {}));
    }

    @Test
    void partitionsIndexWithoutChangingLookupReferences() throws IOException {
        String original = """
                {"item|test:a":{"p":[[0,0],[0,2]],"u":[[1,0]]},"item|test:b":{"p":[[0,1]]}}
                """;
        Path index = root.resolve("index.json");
        Files.writeString(index, original);
        assertEquals(2, ExportJsonShards.split(root, "index.json", "data/index",
                ExportJsonShards.Kind.OBJECT, 64));
        JsonObject descriptor = read(index);
        assertEquals("object", descriptor.get("kind").getAsString());
        assertEquals(2, descriptor.get("count").getAsInt());
        JsonObject rebuilt = new JsonObject();
        for (JsonElement element : descriptor.getAsJsonArray("parts")) {
            JsonObject part = element.getAsJsonObject();
            assertFalse(part.has("start"));
            read(root.resolve(part.get("path").getAsString())).entrySet()
                    .forEach(entry -> rebuilt.add(entry.getKey(), entry.getValue()));
        }
        assertEquals(JsonParser.parseString(original), rebuilt);
    }

    @Test
    void oversizedIndividualRecordDoesNotReplaceSourceWithPartialDescriptor() throws IOException {
        String original = "[{\"id\":\"small\"},{\"id\":\"" + "x".repeat(100) + "\"}]";
        Path file = recipeFile();
        Files.writeString(file, original);
        IOException failure = assertThrows(IOException.class,
                () -> ExportJsonShards.split(root, RECIPES, CATEGORY + "/parts",
                        ExportJsonShards.Kind.ARRAY, 64));
        assertTrue(failure.getMessage().contains(RECIPES + " entry 1"));
        assertEquals(original, Files.readString(file));
    }

    @Test
    void craftingCategoryAboveTheBrowserImportCapProducesBoundedZipEntries() throws IOException {
        Path file = recipeFile();
        String payload = "x".repeat(96 * 1024);
        int recipes = 1_400;
        try (var writer = Files.newBufferedWriter(file)) {
            writer.write("[");
            for (int i = 0; i < recipes; i++) {
                if (i > 0) writer.write(",");
                writer.write("{\"id\":\"" + i + "\",\"payload\":\"" + payload + "\"}");
            }
            writer.write("]");
        }
        assertTrue(Files.size(file) > 128L * 1024 * 1024);
        int parts = ExportJsonShards.split(root, RECIPES, CATEGORY + "/parts",
                ExportJsonShards.Kind.ARRAY, ExportJsonShards.RECIPE_PART_BYTES);
        assertTrue(parts > 16);
        Path zip = root.resolve("export.zip");
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(zip));
             var files = Files.walk(file.getParent())) {
            for (Path source : files.filter(Files::isRegularFile).toList()) {
                output.putNextEntry(new ZipEntry(root.relativize(source).toString().replace('\\', '/')));
                Files.copy(source, output);
                output.closeEntry();
            }
        }
        try (ZipFile archive = new ZipFile(zip.toFile())) {
            assertEquals(parts + 1, archive.size());
            assertTrue(archive.stream().allMatch(entry -> entry.getSize() <= ExportJsonShards.RECIPE_PART_BYTES));
            assertNotNull(archive.getEntry(RECIPES));
        }
        int[] next = {0};
        ExportJsonShards.readRecipes(root, CATEGORY,
                recipe -> assertEquals(next[0]++, recipe.getAsJsonObject().get("id").getAsInt()));
        assertEquals(recipes, next[0]);
    }

    private Path recipeFile() throws IOException {
        Path file = root.resolve(RECIPES);
        Files.createDirectories(file.getParent());
        return file;
    }

    private static JsonObject read(Path path) throws IOException {
        return JsonParser.parseString(Files.readString(path)).getAsJsonObject();
    }
}
