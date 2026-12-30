package com.recipetree.jeiexport112;

import org.junit.Test;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class CompressorAmountsTest {
    /** The same shape as Avaritia's recipe and wrapper. */
    public interface Cost {
        int getCost();
    }

    private static final class HiddenCost implements Cost {
        @Override
        public int getCost() {
            return 23850;
        }
    }

    private static class AvaritiaWrapper {
        public final Cost recipe = new HiddenCost();
    }

    public static class QuantumRecipe {
        public int getInputCount() {
            return 5056;
        }
    }

    private static class QuantumWrapper {
        protected final QuantumRecipe recipe = new QuantumRecipe();
    }

    private static final class QuantumWrapperOfAnotherVersion extends QuantumWrapper {
    }

    @Test
    public void readsTheAmountFromTheRecipeBehindTheWrapper() {
        assertEquals(23850, CompressorAmounts.amountOf(
                CompressorAmounts.NEUTRONIUM_COMPRESSOR, new AvaritiaWrapper()));
        assertEquals(5056, CompressorAmounts.amountOf(
                CompressorAmounts.QUANTUM_COMPRESSOR, new QuantumWrapper()));
        assertEquals(5056, CompressorAmounts.amountOf(
                CompressorAmounts.QUANTUM_COMPRESSOR, new QuantumWrapperOfAnotherVersion()));
        assertFalse(CompressorAmounts.isCompressor("minecraft.crafting"));
    }

    @Test(expected = IllegalStateException.class)
    public void saysSoWhenTheModKeepsTheAmountElsewhere() {
        CompressorAmounts.amountOf(CompressorAmounts.QUANTUM_COMPRESSOR, new Object());
    }

    @Test
    public void onlyWhatIsNotCompressedIsACatalyst() {
        List<String> compressed = Collections.singletonList("item|minecraft:coal:0");
        assertTrue(CompressorAmounts.isCatalyst(CompressorAmounts.QUANTUM_COMPRESSOR, compressed,
                "item|extendedcrafting:material:11"));
        assertFalse(CompressorAmounts.isCatalyst(CompressorAmounts.QUANTUM_COMPRESSOR, compressed,
                "item|minecraft:coal:0"));
        assertFalse(CompressorAmounts.isCatalyst("minecraft.crafting", compressed,
                "item|extendedcrafting:material:11"));
    }

    @Test
    public void exportsTheAmountAndKeepsTheCatalyst() {
        RecipePhase.RecipeData data = new RecipePhase.RecipeData();
        data.inputs.add(slot("item|minecraft:coal:0", "item|minecraft:coal:1"));
        data.inputs.add(slot("item|extendedcrafting:material:11"));
        RecipePhase.applyCompressorAmount(data, 5056);
        assertEquals(1, data.inputs.size());
        for (RecipePhase.IngredientPair pair : data.inputs.get(0).pairs) {
            assertEquals(new BigDecimal(5056), pair.amount);
        }
        assertEquals(1, data.catalysts.size());
        assertEquals(BigDecimal.ONE, data.catalysts.get(0).pairs.get(0).amount);
        assertTrue(data.retained.containsKey("item|extendedcrafting:material:11"));
    }

    @Test
    public void theInGameTreeTakesTheAmountOfTheFirstInputOnly() {
        List<RecipeTreeViewerBridge.Slot> inputs = RecipeTreeViewerBridge.withCompressorAmount(
                Arrays.asList(viewerSlot("item|minecraft:coal:0"),
                        viewerSlot("item|extendedcrafting:material:11")), 5056);
        assertEquals(new BigDecimal(5056), inputs.get(0).getAlternatives().get(0).getAmount());
        assertEquals(BigDecimal.ONE, inputs.get(1).getAlternatives().get(0).getAmount());
    }

    private static RecipeTreeViewerBridge.Slot viewerSlot(String key) {
        return new RecipeTreeViewerBridge.Slot(Collections.singletonList(
                new RecipeTreeViewerBridge.Ingredient(null, key, key, key, BigDecimal.ONE)));
    }

    private static RecipePhase.SlotData slot(String... keys) {
        RecipePhase.SlotData slot = new RecipePhase.SlotData();
        for (String key : keys) {
            slot.pairs.add(new RecipePhase.IngredientPair(key, BigDecimal.ONE));
        }
        return slot;
    }
}
