package com.recipetree.jeiexport112;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Collection;

/**
 * How much the compressors take. Their JEI wrappers list a single input and only write the real
 * amount on the recipe (Avaritia) or in a tooltip (Extended Crafting), so it is read from the
 * recipe behind the wrapper.
 */
final class CompressorAmounts {
    /** Avaritia's Neutronium Compressor, spelled the way Avaritia registers it. */
    static final String NEUTRONIUM_COMPRESSOR = "Avatitia.Compressor";
    /** Extended Crafting's Quantum Compressor, which gives the catalyst in its second slot back. */
    static final String QUANTUM_COMPRESSOR = "extendedcrafting:compressor";

    private CompressorAmounts() {
    }

    static boolean isCompressor(String categoryUid) {
        return amountGetter(categoryUid) != null;
    }

    /**
     * @return how many of its input the recipe takes
     * @throws IllegalStateException when the mod does not hold the amount where it is known to
     */
    static int amountOf(String categoryUid, Object wrapper) {
        String getter = amountGetter(categoryUid);
        if (getter == null) throw new IllegalArgumentException(categoryUid + " is not a compressor");
        try {
            Field field = recipeField(wrapper.getClass());
            field.setAccessible(true);
            Object recipe = field.get(wrapper);
            Method method = recipe.getClass().getMethod(getter);
            method.setAccessible(true);
            int amount = ((Number) method.invoke(recipe)).intValue();
            if (amount <= 0) throw new IllegalStateException("it takes " + amount);
            return amount;
        } catch (ReflectiveOperationException | RuntimeException exception) {
            throw new IllegalStateException("Could not tell how much a recipe of " + categoryUid
                    + " takes from " + wrapper.getClass().getName() + ": " + exception, exception);
        }
    }

    /** Whether an ingredient of a compressor recipe is its catalyst rather than what it compresses. */
    static boolean isCatalyst(String categoryUid, Collection<String> compressedKeys, String key) {
        return QUANTUM_COMPRESSOR.equals(categoryUid) && !compressedKeys.contains(key);
    }

    private static String amountGetter(String categoryUid) {
        if (NEUTRONIUM_COMPRESSOR.equals(categoryUid)) return "getCost";
        if (QUANTUM_COMPRESSOR.equals(categoryUid)) return "getInputCount";
        return null;
    }

    private static Field recipeField(Class<?> wrapperClass) throws NoSuchFieldException {
        for (Class<?> type = wrapperClass; type != null; type = type.getSuperclass()) {
            for (Field field : type.getDeclaredFields()) {
                if ("recipe".equals(field.getName())) return field;
            }
        }
        throw new NoSuchFieldException("recipe");
    }
}
