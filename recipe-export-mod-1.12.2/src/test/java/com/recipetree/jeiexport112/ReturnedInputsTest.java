package com.recipetree.jeiexport112;

import org.junit.Test;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class ReturnedInputsTest {
    private static final RecipeTreeViewerBridge.Slot SEEDS = slot("item|example:seeds", 1);
    private static final RecipeTreeViewerBridge.Slot FERTILIZER = slot("item|example:fertilizer", 1);
    private static final RecipeTreeViewerBridge.Slot WATER = slot("fluid|fluid:water", 3600);
    private static final RecipeTreeViewerBridge.Slot ESSENCE = slot("item|example:essence", 2);

    @Test
    public void whatARecipeGivesBackComesLast() {
        assertEquals(Arrays.asList(FERTILIZER, WATER, SEEDS), ReturnedInputs.last(
                Arrays.asList(SEEDS, FERTILIZER, WATER), Arrays.asList(ESSENCE, SEEDS)));
    }

    @Test
    public void anInputThatMultipliesIsUsedUp() {
        List<RecipeTreeViewerBridge.Slot> inputs = Arrays.asList(SEEDS, FERTILIZER);
        assertEquals(inputs, ReturnedInputs.last(
                inputs, Collections.singletonList(slot("item|example:seeds", 2))));
    }

    /** The expected names were computed by portableRecipeKey in src/graph/portableTree.ts. */
    @Test
    public void recipesAreNamedAsTheWebsiteNamesThem() {
        assertEquals("example.machine|semantic-v1:"
                        + "e7d6c0107cd1bdaf516754884346dc33c2145795bfc50b73d277a202748346b4",
                ReturnedInputs.exportedRecipeKey("example.machine",
                        Arrays.asList(SEEDS, FERTILIZER, WATER), Arrays.asList(ESSENCE, SEEDS)));
    }

    @Test
    public void aRecipeThatOnlyGivesItsInputBackHasNoNameOnTheWebsite() {
        assertNull(ReturnedInputs.exportedRecipeKey("example.machine",
                Collections.singletonList(SEEDS), Collections.singletonList(SEEDS)));
    }

    private static RecipeTreeViewerBridge.Slot slot(String key, int amount) {
        return new RecipeTreeViewerBridge.Slot(Collections.singletonList(
                new RecipeTreeViewerBridge.Ingredient(
                        null, new Object(), key, key, BigDecimal.valueOf(amount))));
    }
}
