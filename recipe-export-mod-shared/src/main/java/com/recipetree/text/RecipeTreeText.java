package com.recipetree.text;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.util.Properties;

/**
 * The words the mod shows, read from {@code recipe-tree-text.properties} beside this class. Every
 * Minecraft version builds from the same file.
 */
public final class RecipeTreeText {
    private static final String FILE = "recipe-tree-text.properties";
    private static final Properties TEXTS = load();

    private RecipeTreeText() {
    }

    /**
     * The text called {@code key}. {@code values} are pairs of a name and what replaces that
     * {name} in the text. An unknown key is shown as it is, so a mistake never stops the game.
     */
    public static String text(String key, Object... values) {
        String text = TEXTS.getProperty(key);
        if (text == null) return key;
        if (values.length == 0) return text;
        StringBuilder filled = new StringBuilder(text.length() + 32);
        int from = 0;
        while (from < text.length()) {
            int open = text.indexOf('{', from);
            int close = open < 0 ? -1 : text.indexOf('}', open);
            if (close < 0) break;
            filled.append(text, from, open);
            filled.append(value(text.substring(open + 1, close), values));
            from = close + 1;
        }
        return filled.append(text, from, text.length()).toString();
    }

    /** {@link #text} for an amount: {@code key.one} for exactly 1, otherwise {@code key.many}. */
    public static String counted(String key, long amount, Object... values) {
        Object[] all = new Object[values.length + 2];
        all[0] = "n";
        all[1] = amount;
        System.arraycopy(values, 0, all, 2, values.length);
        return text(key + (amount == 1 ? ".one" : ".many"), all);
    }

    /** "ON" or "OFF". */
    public static String onOff(boolean on) {
        return text(on ? "common.on" : "common.off");
    }

    /** A length of time in words, such as "1 minute 5 seconds". */
    public static String duration(long milliseconds) {
        long totalSeconds = Math.max(0, Math.round(milliseconds / 1000.0));
        long minutes = totalSeconds / 60;
        String rest = counted("export.seconds", totalSeconds % 60);
        return minutes == 0 ? rest : counted("export.minutes", minutes) + " " + rest;
    }

    private static String value(String name, Object[] values) {
        for (int index = 0; index + 1 < values.length; index += 2) {
            if (name.equals(values[index])) return String.valueOf(values[index + 1]);
        }
        return "{" + name + "}";
    }

    private static Properties load() {
        Properties texts = new Properties();
        try (InputStream file = RecipeTreeText.class.getResourceAsStream(FILE)) {
            if (file == null) throw new IOException(FILE + " is missing from the mod");
            try (Reader reader = new InputStreamReader(file, StandardCharsets.UTF_8)) {
                texts.load(reader);
            }
        } catch (IOException | IllegalArgumentException error) {
            throw new IllegalStateException("The mod's texts could not be read", error);
        }
        return texts;
    }
}
