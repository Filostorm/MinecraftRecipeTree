package com.recipetree.jeiexport112;

import net.minecraft.item.ItemStack;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Names a recipe and orders its inputs as the website does, so that one tree fits both. The website
 * reads what {@link RecipePhase} exports: an input the recipe gives back comes after the ones it
 * uses up, and is not part of the name.
 */
final class ReturnedInputs {
    private ReturnedInputs() {
    }

    /** The inputs a recipe uses up, followed by those it gives back. */
    static List<RecipeTreeViewerBridge.Slot> last(
            List<RecipeTreeViewerBridge.Slot> inputs,
            List<RecipeTreeViewerBridge.Slot> outputs) {
        List<RecipeTreeViewerBridge.Slot> used = new ArrayList<RecipeTreeViewerBridge.Slot>();
        List<RecipeTreeViewerBridge.Slot> returned = new ArrayList<RecipeTreeViewerBridge.Slot>();
        for (RecipeTreeViewerBridge.Slot input : inputs) {
            (isKeptByCrafting(input) ? returned : used).add(input);
        }
        List<Collection<String>> unclaimedOutputs = new ArrayList<Collection<String>>();
        for (RecipeTreeViewerBridge.Slot output : outputs) unclaimedOutputs.add(identities(output));
        for (int index = used.size() - 1; index >= 0; index--) {
            if (unclaimedOutputs.remove(identities(used.get(index)))) returned.add(used.remove(index));
        }
        used.addAll(returned);
        return Collections.unmodifiableList(used);
    }

    /** Null for a recipe the website cannot name, because it has no output but what it gives back. */
    static String exportedRecipeKey(
            String categoryUid,
            List<RecipeTreeViewerBridge.Slot> inputs,
            List<RecipeTreeViewerBridge.Slot> outputs) {
        RecipePhase.RecipeData data = new RecipePhase.RecipeData();
        for (RecipeTreeViewerBridge.Slot input : inputs) {
            RecipePhase.SlotData slot = exported(input);
            slot.logicalIdentity = OreDictionarySlotIdentity.resolve(values(input)).identity;
            (isKeptByCrafting(input) ? data.catalysts : data.inputs).add(slot);
        }
        for (RecipeTreeViewerBridge.Slot output : outputs) data.outputs.add(exported(output));
        RecipePhase.coalesceFlattenedLogicalAlternatives(data.inputs, categoryUid);
        RecipePhase.promoteReturnedIngredients(data);
        return data.outputs.isEmpty() ? null : RecipeTreeViewerBridge.semanticRecipeKey(
                categoryUid, semanticSlots(data.inputs), semanticSlots(data.outputs));
    }

    /** Whether crafting leaves the stack in the grid whichever alternative is used. */
    static boolean isKeptByCrafting(RecipeTreeViewerBridge.Slot slot) {
        for (Object value : values(slot)) {
            if (!(value instanceof ItemStack) || RecipePhase.retentionOf((ItemStack) value) == null) {
                return false;
            }
        }
        return !slot.getAlternatives().isEmpty();
    }

    private static List<Object> values(RecipeTreeViewerBridge.Slot slot) {
        List<Object> values = new ArrayList<Object>();
        for (RecipeTreeViewerBridge.Ingredient ingredient : slot.getAlternatives()) {
            values.add(ingredient.getValue());
        }
        return values;
    }

    private static RecipePhase.SlotData exported(RecipeTreeViewerBridge.Slot slot) {
        Map<String, RecipePhase.IngredientPair> pairs =
                new LinkedHashMap<String, RecipePhase.IngredientPair>();
        for (RecipeTreeViewerBridge.Ingredient ingredient : slot.getAlternatives()) {
            RecipePhase.IngredientPair pair =
                    new RecipePhase.IngredientPair(ingredient.getKey(), ingredient.getAmount());
            pairs.put(pair.identity(), pair);
        }
        RecipePhase.SlotData result = new RecipePhase.SlotData();
        result.pairs.addAll(pairs.values());
        return result;
    }

    private static List<String> identities(RecipeTreeViewerBridge.Slot slot) {
        List<String> identities = semanticSlots(Collections.singletonList(exported(slot))).get(0);
        Collections.sort(identities);
        return identities;
    }

    private static List<List<String>> semanticSlots(List<RecipePhase.SlotData> slots) {
        List<List<String>> result = new ArrayList<List<String>>();
        for (RecipePhase.SlotData slot : slots) {
            List<String> alternatives = new ArrayList<String>();
            for (RecipePhase.IngredientPair pair : slot.pairs) {
                alternatives.add(pair.key + "\u0000" + RecipeTreeViewerBridge.decimal(pair.amount));
            }
            result.add(alternatives);
        }
        return result;
    }
}
