package com.recipetree.jeiexport;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.Collections;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class RecipeTreeSyncDocumentsTest {
    private static JsonObject pack() {
        return JsonParser.parseString("{\"minecraftVersion\":\"1.20.1\",\"name\":\"Example Pack\",\"version\":\"2\"}")
                .getAsJsonObject();
    }

    private static RecipeTreeProgress.RecipeHistorySelection node(
            int root, List<Integer> path, String item, String recipe, boolean reusable) {
        return new RecipeTreeProgress.RecipeHistorySelection(root, path, item, "name", recipe, "Crafting", reusable);
    }

    private static RecipeTreeProgress.RecipeHistoryEntry piston() {
        return new RecipeTreeProgress.RecipeHistoryEntry(
                "minecraft:piston", "crafting|piston", 4, true, 3,
                List.of(new RecipeTreeProgress.RecipeHistoryRoot("item|minecraft:piston", "Piston", "crafting|piston", 4)),
                List.of(
                        node(0, List.of(), "item|minecraft:piston", "crafting|piston", false),
                        node(0, List.of(0), "item|minecraft:oak_planks", "crafting|planks", false),
                        node(0, List.of(1), "item|minecraft:cobblestone", null, false),
                        node(0, List.of(2), "item|minecraft:iron_ingot", null, true)),
                false);
    }

    @Test void historyEntryBecomesAPortableDocumentTheWebsiteAccepts() {
        JsonObject document = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "2026-12-05T00:00:00Z");
        assertEquals("minecraft-recipe-tree", document.get("format").getAsString());
        assertEquals(1, document.get("version").getAsInt());
        assertEquals("item|minecraft:piston", document.get("rootKey").getAsString());
        assertEquals("inputs", document.get("direction").getAsString());
        assertEquals("Example Pack", document.getAsJsonObject("pack").get("name").getAsString());
        assertEquals(4, document.getAsJsonObject("productionPlan").get("amount").getAsLong());
        // Only branches with a chosen recipe are selections; collapsed leaves are implied.
        assertEquals(2, document.getAsJsonArray("selections").size());
        assertEquals(1, document.getAsJsonArray("reusableInputs").size());
        assertFalse(document.has("roots"));
    }

    @Test void treesWithNothingBuiltOrNoItemRootAreNotSynced() {
        RecipeTreeProgress.RecipeHistoryEntry empty = new RecipeTreeProgress.RecipeHistoryEntry(
                "minecraft:stone", null, 1, false, 1,
                List.of(node(0, List.of(), "item|minecraft:stone", null, false)), false);
        assertNull(RecipeTreeSyncDocuments.toPortable(empty, pack(), "now"));
        RecipeTreeProgress.RecipeHistoryEntry fluid = new RecipeTreeProgress.RecipeHistoryEntry(
                "minecraft:bucket", "mixing|water", 1, false, 1,
                List.of(new RecipeTreeProgress.RecipeHistoryRoot("fluid|minecraft:water", "Water", "mixing|water", 1)),
                List.of(node(0, List.of(), "fluid|minecraft:water", "mixing|water", false)), false);
        assertNull(RecipeTreeSyncDocuments.toPortable(fluid, pack(), "now"));
    }

    @Test void aSyncedDocumentRoundTripsThroughAHistoryEntry() {
        JsonObject sent = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "2026-12-05T00:00:00Z");
        RecipeTreeProgress.RecipeHistoryEntry received = RecipeTreeSyncDocuments.fromPortable("tree-1", sent);
        assertEquals("tree-1", received.syncId());
        assertEquals("minecraft:piston", received.itemKey());
        assertEquals("crafting|piston", received.recipeKey());
        assertEquals(4, received.amount());
        assertEquals(2, received.treeDepth());
        assertEquals("item|minecraft:piston", received.roots().get(0).ingredientKey());
        // Two recipe choices plus the reusable input that has no recipe of its own.
        assertEquals(3, received.selections().size());
        assertTrue(received.selections().get(0).path().isEmpty(), "parents are restored before their branches");
        JsonObject again = RecipeTreeSyncDocuments.toPortable(received, pack(), "2027-01-01T00:00:00Z");
        assertEquals(RecipeTreeSyncDocuments.fingerprint(sent), RecipeTreeSyncDocuments.fingerprint(again));
    }

    @Test void fingerprintsFollowContentNotTimestampsPackLabelsOrOrder() {
        JsonObject base = JsonParser.parseString("""
                {"format":"minecraft-recipe-tree","version":1,"createdAt":"a",
                 "pack":{"minecraftVersion":"1.20.1","name":"Example Pack","publicationId":"abc"},
                 "rootKey":"item|minecraft:piston","direction":"inputs",
                 "selections":[
                   {"path":[],"itemKey":"item|minecraft:piston","source":{"kind":"recipe","recipeKey":"crafting|piston","ref":[1,2]}},
                   {"path":[0],"itemKey":"item|minecraft:oak_planks","source":{"kind":"recipe","recipeKey":"crafting|planks"}},
                   {"path":[3],"itemKey":"item|minecraft:redstone","source":{"kind":"block","blockKey":"item|minecraft:redstone_ore"}}]}
                """).getAsJsonObject();
        JsonObject reordered = JsonParser.parseString("""
                {"format":"minecraft-recipe-tree","version":1,"createdAt":"b",
                 "pack":{"minecraftVersion":"1.20.1","name":"Example Pack"},
                 "rootKey":"item|minecraft:piston","direction":"inputs",
                 "selections":[
                   {"path":[0],"itemKey":"item|minecraft:oak_planks","source":{"kind":"recipe","recipeKey":"crafting|planks"}},
                   {"path":[],"itemKey":"item|minecraft:piston","source":{"kind":"recipe","recipeKey":"crafting|piston"}}]}
                """).getAsJsonObject();
        assertEquals(RecipeTreeSyncDocuments.fingerprint(base), RecipeTreeSyncDocuments.fingerprint(reordered));
        reordered.getAsJsonArray("selections").get(0).getAsJsonObject().getAsJsonObject("source")
                .addProperty("recipeKey", "crafting|other_planks");
        assertNotEquals(RecipeTreeSyncDocuments.fingerprint(base), RecipeTreeSyncDocuments.fingerprint(reordered));
        // The website's block source is not something this viewer shows, and is dropped on the way in.
        assertEquals(2, RecipeTreeSyncDocuments.fromPortable("t", base).selections().size());
    }

    @Test void everyStartingOutputOfAGraphIsCarried() {
        RecipeTreeProgress.RecipeHistoryEntry graph = new RecipeTreeProgress.RecipeHistoryEntry(
                "minecraft:piston", "crafting|piston", 1, false, 2,
                List.of(
                        new RecipeTreeProgress.RecipeHistoryRoot("item|minecraft:piston", "Piston", "crafting|piston", 1),
                        new RecipeTreeProgress.RecipeHistoryRoot("item|minecraft:hopper", "Hopper", "crafting|hopper", 6)),
                List.of(
                        node(0, List.of(), "item|minecraft:piston", "crafting|piston", false),
                        node(1, List.of(), "item|minecraft:hopper", "crafting|hopper", false),
                        node(1, List.of(0), "item|minecraft:chest", "crafting|chest", false)),
                false);
        JsonObject document = RecipeTreeSyncDocuments.toPortable(graph, pack(), "now");
        assertEquals(2, document.getAsJsonArray("roots").size());
        assertEquals(1, document.getAsJsonArray("selections").size(), "other viewers read the primary tree");
        RecipeTreeProgress.RecipeHistoryEntry received = RecipeTreeSyncDocuments.fromPortable("t", document);
        assertEquals(2, received.roots().size());
        assertEquals(6, received.roots().get(1).amount());
        assertEquals(2, received.selections().stream().filter(selection -> selection.rootIndex() == 1).count());
    }

    @Test void documentsThisViewerCannotShowAreRefused() {
        JsonObject outputs = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "now");
        outputs.addProperty("direction", "outputs");
        assertThrows(IllegalArgumentException.class, () -> RecipeTreeSyncDocuments.fromPortable("t", outputs));
        assertFalse(RecipeTreeSyncDocuments.isIngredientTree(outputs));
        JsonObject version = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "now");
        version.addProperty("version", 2);
        assertThrows(IllegalArgumentException.class, () -> RecipeTreeSyncDocuments.fromPortable("t", version));
        JsonObject deep = withBranchAtDepth(RecipeTreeSyncDocuments.MAX_DEPTH + 1);
        assertThrows(IllegalArgumentException.class, () -> RecipeTreeSyncDocuments.fromPortable("t", deep));
    }

    @Test void treesAsDeepAsTheWebsiteKeepsThemOpenInTheGame() {
        assertEquals(65, RecipeTreeSyncDocuments.fromPortable("t", withBranchAtDepth(64)).treeDepth());
    }

    private static JsonObject withBranchAtDepth(int depth) {
        JsonObject document = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "now");
        document.getAsJsonArray("selections").get(1).getAsJsonObject()
                .add("path", JsonParser.parseString(Collections.nCopies(depth, 0).toString()));
        return document;
    }

    @Test void aTreeBelongsToThePackItNamesOnTheSameMinecraftVersion() {
        JsonObject document = RecipeTreeSyncDocuments.toPortable(piston(), pack(), "now");
        assertTrue(RecipeTreeSyncDocuments.belongsToPack(document, "1.20.1", "Example Pack"));
        assertFalse(RecipeTreeSyncDocuments.belongsToPack(document, "1.21.1", "Example Pack"));
        assertFalse(RecipeTreeSyncDocuments.belongsToPack(document, "1.20.1", "Other Pack"));
        document.getAsJsonObject("pack").remove("name");
        assertTrue(RecipeTreeSyncDocuments.belongsToPack(document, "1.20.1", "Other Pack"));
    }

    @Test void syncIdentityIsNotPartOfATreesContent() {
        RecipeTreeProgress.RecipeHistoryEntry plain = piston();
        RecipeTreeProgress.RecipeHistoryEntry synced = plain.withSyncId("tree-1");
        assertNotEquals(plain, synced);
        assertTrue(plain.sameContent(synced));
        assertEquals("tree-1", synced.withSnapshot(true).syncId());
        assertSame(synced, synced.withSyncId("tree-1"));
    }

    @Test void packNamesMatchHoweverTheyAreWritten() {
        assertTrue(RecipeTreeSyncDocuments.samePack("MeatballCraft", "Meatballcraft"));
        assertTrue(RecipeTreeSyncDocuments.samePack("Epoch: Genesis", "EpochGenesis"));
        assertFalse(RecipeTreeSyncDocuments.samePack("Multiblock Madness", "Multiblock Madness 2"));
        assertFalse(RecipeTreeSyncDocuments.samePack("All the Mods 10", "All the Mods 10 - To the Sky"));
    }

    @Test void decoratedLauncherTitlesSyncUnderThePacksOwnName() {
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
