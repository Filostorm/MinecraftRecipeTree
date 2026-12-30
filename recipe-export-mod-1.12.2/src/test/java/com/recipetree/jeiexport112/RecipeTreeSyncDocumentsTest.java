package com.recipetree.jeiexport112;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** Java 8 / JUnit 4 port of the 1.20.1 {@code RecipeTreeSyncDocumentsTest}. */
public class RecipeTreeSyncDocumentsTest {
    private static JsonObject pack() {
        return new JsonParser().parse("{\"minecraftVersion\":\"1.12.2\",\"name\":\"Example Pack\",\"version\":\"2\"}")
                .getAsJsonObject();
    }

    private static List<Integer> path(Integer... segments) {
        return Arrays.asList(segments);
    }

    private static RecipeTreeProgress.RecipeHistorySelection node(
            int root, List<Integer> path, String item, String recipe, boolean reusable) {
        return new RecipeTreeProgress.RecipeHistorySelection(root, path, item, "name", recipe, null, reusable);
    }

    private static RecipeTreeProgress.RecipeHistoryEntry piston() {
        return new RecipeTreeProgress.RecipeHistoryEntry(
                "item|minecraft:piston", "crafting|piston", 4, true, 3,
                Collections.singletonList(new RecipeTreeProgress.RecipeHistoryRoot(
                        "item|minecraft:piston", "Piston", "crafting|piston", 4)),
                Arrays.asList(
                        node(0, path(), "item|minecraft:piston", "crafting|piston", false),
                        node(0, path(0), "item|minecraft:planks", "crafting|planks", false),
                        node(0, path(1), "item|minecraft:cobblestone", null, false),
                        node(0, path(2), "item|minecraft:iron_ingot", null, true)),
                false);
    }

    private static void assertRefused(JsonObject document) {
        try {
            RecipeTreeSyncDocuments.fromPortable("t", document);
            fail("expected the document to be refused");
        } catch (IllegalArgumentException expected) {
            // refused
        }
    }

    @Test
    public void historyEntryBecomesAPortableDocumentTheWebsiteAccepts() {
        JsonObject document = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "2026-12-05T00:00:00Z");
        assertEquals("minecraft-recipe-tree", document.get("format").getAsString());
        assertEquals(1, document.get("version").getAsInt());
        assertEquals("item|minecraft:piston", document.get("rootKey").getAsString());
        assertEquals("inputs", document.get("direction").getAsString());
        assertEquals("Example Pack", document.getAsJsonObject("pack").get("name").getAsString());
        assertEquals("1.12.2", document.getAsJsonObject("pack").get("minecraftVersion").getAsString());
        assertEquals(4, document.getAsJsonObject("productionPlan").get("amount").getAsLong());
        // Only branches with a chosen recipe are selections; collapsed leaves are implied.
        assertEquals(2, document.getAsJsonArray("selections").size());
        assertEquals(1, document.getAsJsonArray("reusableInputs").size());
        assertFalse(document.has("roots"));
    }

    @Test
    public void treesWithNothingBuiltOrNoItemRootAreNotSynced() {
        RecipeTreeProgress.RecipeHistoryEntry empty = new RecipeTreeProgress.RecipeHistoryEntry(
                "item|minecraft:stone", null, 1, false, 1,
                Collections.<RecipeTreeProgress.RecipeHistoryRoot>emptyList(),
                Collections.singletonList(node(0, path(), "item|minecraft:stone", null, false)), false);
        assertNull(RecipeTreeSyncDocuments.toPortable(empty, pack(), "now"));
        RecipeTreeProgress.RecipeHistoryEntry fluid = new RecipeTreeProgress.RecipeHistoryEntry(
                "fluid|water", "mixing|water", 1, false, 1,
                Collections.singletonList(new RecipeTreeProgress.RecipeHistoryRoot(
                        "fluid|water", "Water", "mixing|water", 1)),
                Collections.singletonList(node(0, path(), "fluid|water", "mixing|water", false)), false);
        assertNull(RecipeTreeSyncDocuments.toPortable(fluid, pack(), "now"));
    }

    @Test
    public void aSyncedDocumentRoundTripsThroughAHistoryEntry() {
        JsonObject sent = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "2026-12-05T00:00:00Z");
        RecipeTreeProgress.RecipeHistoryEntry received = RecipeTreeSyncDocuments.fromPortable("tree-1", sent);
        assertEquals("tree-1", received.getSyncId());
        // 1.12.2 restores a tree from its full ingredient identity, not the bare registry ID.
        assertEquals("item|minecraft:piston", received.getItemIdentity());
        assertEquals("crafting|piston", received.getRecipeIdentity());
        assertEquals(4, received.getAmount());
        assertEquals("counted once it is shown in History", 0, received.getNodeCount());
        assertEquals("item|minecraft:piston", received.getRoots().get(0).getIngredientIdentity());
        // Two recipe choices plus the reusable input that has no recipe of its own.
        assertEquals(3, received.getSelections().size());
        assertTrue("parents are restored before their branches",
                received.getSelections().get(0).getPath().isEmpty());
        JsonObject again = RecipeTreeSyncDocuments.toPortable(received, pack(), "2027-01-01T00:00:00Z");
        assertEquals(RecipeTreeSyncDocuments.fingerprint(sent), RecipeTreeSyncDocuments.fingerprint(again));
    }

    @Test
    public void subtypedItemIdentitiesFromThe112ViewerAreAccepted() {
        RecipeTreeProgress.RecipeHistoryEntry wool = new RecipeTreeProgress.RecipeHistoryEntry(
                "item|minecraft:wool:14", "crafting|red_wool", 1, false, 1,
                Collections.singletonList(new RecipeTreeProgress.RecipeHistoryRoot(
                        "item|minecraft:wool:14", "Red Wool", "crafting|red_wool", 1)),
                Collections.singletonList(node(0, path(), "item|minecraft:wool:14", "crafting|red_wool", false)),
                false);
        JsonObject document = RecipeTreeSyncDocuments.toPortable(wool, pack(), "now");
        RecipeTreeProgress.RecipeHistoryEntry received = RecipeTreeSyncDocuments.fromPortable("t", document);
        assertEquals("item|minecraft:wool:14", received.getItemIdentity());
    }

    @Test
    public void fingerprintsFollowContentNotTimestampsPackLabelsOrOrder() {
        JsonObject base = new JsonParser().parse(
                "{\"format\":\"minecraft-recipe-tree\",\"version\":1,\"createdAt\":\"a\","
                        + "\"pack\":{\"minecraftVersion\":\"1.12.2\",\"name\":\"Example Pack\",\"publicationId\":\"abc\"},"
                        + "\"rootKey\":\"item|minecraft:piston\",\"direction\":\"inputs\","
                        + "\"selections\":["
                        + "{\"path\":[],\"itemKey\":\"item|minecraft:piston\",\"source\":{\"kind\":\"recipe\",\"recipeKey\":\"crafting|piston\",\"ref\":[1,2]}},"
                        + "{\"path\":[0],\"itemKey\":\"item|minecraft:planks\",\"source\":{\"kind\":\"recipe\",\"recipeKey\":\"crafting|planks\"}},"
                        + "{\"path\":[3],\"itemKey\":\"item|minecraft:redstone\",\"source\":{\"kind\":\"block\",\"blockKey\":\"item|minecraft:redstone_ore\"}}]}")
                .getAsJsonObject();
        JsonObject reordered = new JsonParser().parse(
                "{\"format\":\"minecraft-recipe-tree\",\"version\":1,\"createdAt\":\"b\","
                        + "\"pack\":{\"minecraftVersion\":\"1.12.2\",\"name\":\"Example Pack\"},"
                        + "\"rootKey\":\"item|minecraft:piston\",\"direction\":\"inputs\","
                        + "\"selections\":["
                        + "{\"path\":[0],\"itemKey\":\"item|minecraft:planks\",\"source\":{\"kind\":\"recipe\",\"recipeKey\":\"crafting|planks\"}},"
                        + "{\"path\":[],\"itemKey\":\"item|minecraft:piston\",\"source\":{\"kind\":\"recipe\",\"recipeKey\":\"crafting|piston\"}}]}")
                .getAsJsonObject();
        assertEquals(RecipeTreeSyncDocuments.fingerprint(base), RecipeTreeSyncDocuments.fingerprint(reordered));
        reordered.getAsJsonArray("selections").get(0).getAsJsonObject().getAsJsonObject("source")
                .addProperty("recipeKey", "crafting|other_planks");
        assertNotEquals(RecipeTreeSyncDocuments.fingerprint(base), RecipeTreeSyncDocuments.fingerprint(reordered));
        // The website's block source is not something this viewer shows, and is dropped on the way in.
        assertEquals(2, RecipeTreeSyncDocuments.fromPortable("t", base).getSelections().size());
    }

    @Test
    public void fingerprintsMatchTheModernModsForTheSameContent() {
        // Pinned from the 1.20.1 implementation: the same document must fingerprint identically on
        // every client, or a tree synced between them would look edited.
        JsonObject document = new JsonParser().parse(
                "{\"rootKey\":\"item|minecraft:piston\",\"productionPlan\":{\"amount\":2},"
                        + "\"selections\":[{\"path\":[],\"itemKey\":\"item|minecraft:piston\","
                        + "\"source\":{\"kind\":\"recipe\",\"recipeKey\":\"crafting|piston\"}}],"
                        + "\"reusableInputs\":[{\"path\":[1],\"itemKey\":\"item|minecraft:iron_ingot\"}]}")
                .getAsJsonObject();
        String canonical = "root\u00000\u0000item|minecraft:piston\u00002\n"
                + "recipe\u00000\u0000\u0000item|minecraft:piston\u0000crafting|piston\n"
                + "reusable\u00000\u00001.\u0000item|minecraft:iron_ingot\n";
        assertEquals(sha256(canonical), RecipeTreeSyncDocuments.fingerprint(document));
        // The value the compiled 1.20.1 RecipeTreeSyncDocuments returns for this document.
        assertEquals("2b4f533a6835496ddd4ccb9e77317dcdf6802f211812edb6021079aa3361084e",
                RecipeTreeSyncDocuments.fingerprint(document));
    }

    @Test
    public void everyStartingOutputOfAGraphIsCarried() {
        RecipeTreeProgress.RecipeHistoryEntry graph = new RecipeTreeProgress.RecipeHistoryEntry(
                "item|minecraft:piston", "crafting|piston", 1, false, 2,
                Arrays.asList(
                        new RecipeTreeProgress.RecipeHistoryRoot("item|minecraft:piston", "Piston", "crafting|piston", 1),
                        new RecipeTreeProgress.RecipeHistoryRoot("item|minecraft:hopper", "Hopper", "crafting|hopper", 6)),
                Arrays.asList(
                        node(0, path(), "item|minecraft:piston", "crafting|piston", false),
                        node(1, path(), "item|minecraft:hopper", "crafting|hopper", false),
                        node(1, path(0), "item|minecraft:chest", "crafting|chest", false)),
                false);
        JsonObject document = RecipeTreeSyncDocuments.toPortable(graph, pack(), "now");
        assertEquals(2, document.getAsJsonArray("roots").size());
        assertEquals("other viewers read the primary tree", 1, document.getAsJsonArray("selections").size());
        RecipeTreeProgress.RecipeHistoryEntry received = RecipeTreeSyncDocuments.fromPortable("t", document);
        assertEquals(2, received.getRoots().size());
        assertEquals(6, received.getRoots().get(1).getAmount());
        int second = 0;
        for (RecipeTreeProgress.RecipeHistorySelection selection : received.getSelections()) {
            if (selection.getRootIndex() == 1) second++;
        }
        assertEquals(2, second);
    }

    @Test
    public void documentsThisViewerCannotShowAreRefused() {
        JsonObject outputs = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "now");
        outputs.addProperty("direction", "outputs");
        assertRefused(outputs);
        assertFalse(RecipeTreeSyncDocuments.isIngredientTree(outputs));
        JsonObject version = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "now");
        version.addProperty("version", 2);
        assertRefused(version);
        JsonObject deep = withBranchAtDepth(RecipeTreeSyncDocuments.MAX_DEPTH + 1);
        assertRefused(deep);
    }

    @Test
    public void treesAsDeepAsTheWebsiteKeepsThemOpenInTheGame() {
        int deepest = 0;
        for (RecipeTreeProgress.RecipeHistorySelection selection
                : RecipeTreeSyncDocuments.fromPortable("t", withBranchAtDepth(64)).getSelections()) {
            deepest = Math.max(deepest, selection.getPath().size());
        }
        assertEquals(64, deepest);
    }

    private static JsonObject withBranchAtDepth(int depth) {
        JsonObject document = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "now");
        document.getAsJsonArray("selections").get(1).getAsJsonObject()
                .add("path", new JsonParser().parse(Collections.nCopies(depth, 0).toString()));
        return document;
    }

    @Test
    public void aTreeBelongsToThePackItNamesOnTheSameMinecraftVersion() {
        JsonObject document = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "now");
        assertTrue(RecipeTreeSyncDocuments.belongsToPack(document, "1.12.2", "Example Pack"));
        assertFalse(RecipeTreeSyncDocuments.belongsToPack(document, "1.20.1", "Example Pack"));
        assertFalse(RecipeTreeSyncDocuments.belongsToPack(document, "1.12.2", "Other Pack"));
        document.getAsJsonObject("pack").remove("name");
        assertTrue(RecipeTreeSyncDocuments.belongsToPack(document, "1.12.2", "Other Pack"));
    }

    @Test
    public void syncIdentityIsNotPartOfATreesContent() {
        RecipeTreeProgress.RecipeHistoryEntry plain = piston();
        RecipeTreeProgress.RecipeHistoryEntry synced = plain.withSyncId("tree-1");
        assertNotEquals(plain, synced);
        assertTrue(plain.sameContent(synced));
        assertEquals("tree-1", synced.withSnapshot(true).getSyncId());
        assertSame(synced, synced.withSyncId("tree-1"));
    }

    @Test
    public void historySavedBeforeSyncLoadsWithoutAnAccountIdAndKeepsOneAfterwards() throws Exception {
        RecipeTreeProgress.StateData state = new RecipeTreeProgress.StateData(
                null, null, null, Collections.singletonList(piston().withSyncId("tree-1")), null, false, null, null);
        String json = RecipeTreeProgress.serialize(state);
        assertTrue(json.contains("\"syncId\":\"tree-1\""));
        assertEquals("tree-1", RecipeTreeProgress.deserialize(json).recipeHistory().get(0).getSyncId());
        String legacy = RecipeTreeProgress.serialize(new RecipeTreeProgress.StateData(
                null, null, null, Collections.singletonList(piston()), null, false, null, null));
        assertFalse(legacy.contains("syncId"));
        assertNull(RecipeTreeProgress.deserialize(legacy).recipeHistory().get(0).getSyncId());
    }

    private static String sha256(String text) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte value : digest) hex.append(String.format("%02x", value));
            return hex.toString();
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    @Test
    public void packNamesMatchHoweverTheyAreWritten() {
        assertTrue(RecipeTreeSyncDocuments.samePack("MeatballCraft", "Meatballcraft"));
        assertTrue(RecipeTreeSyncDocuments.samePack("Epoch: Genesis", "EpochGenesis"));
        assertFalse(RecipeTreeSyncDocuments.samePack("Multiblock Madness", "Multiblock Madness 2"));
        assertFalse(RecipeTreeSyncDocuments.samePack("All the Mods 10", "All the Mods 10 - To the Sky"));
    }

    @Test
    public void decoratedLauncherTitlesSyncUnderThePacksOwnName() {
        assertEquals("Meatballcraft", RecipeTreeSyncDocuments.publishedPackName(
                "MeatballCraft Dimensional Ascension", "Meatballcraft"));
        assertEquals("All the Mods 9", RecipeTreeSyncDocuments.publishedPackName(
                "All the Mods 9 - ATM9", "All the Mods 9"));
        assertEquals("Multiblock Madness 2", RecipeTreeSyncDocuments.publishedPackName(
                "Multiblock Madness 2", "MBM18"));
        assertEquals("All the Mods 10", RecipeTreeSyncDocuments.publishedPackName("All the Mods 10", "All the Mods 1"));
        assertEquals("My Pack", RecipeTreeSyncDocuments.publishedPackName("My Pack", null));
    }
}
