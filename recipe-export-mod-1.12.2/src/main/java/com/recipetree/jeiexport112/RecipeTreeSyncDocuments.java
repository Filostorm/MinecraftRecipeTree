package com.recipetree.jeiexport112;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Converts between saved history entries and the portable tree documents an account stores.
 * Deliberately free of game classes: a synced tree becomes a history entry without touching the
 * recipe viewer, and is only resolved against real recipes when the player opens it.
 *
 * <p>Java 8 port of the 1.20.1 converter. The documents and fingerprints are identical; the one
 * local difference is that a 1.12.2 history entry names its starting item by its full
 * {@code item|…} ingredient identity, which is what the 1.12.2 planner restores from.
 */
final class RecipeTreeSyncDocuments {
    static final String FORMAT = "minecraft-recipe-tree";
    static final int VERSION = 1;
    static final int MAX_SELECTIONS = 2048;
    static final int MAX_DEPTH = RecipeTreeModel.MAX_DEPTH;
    static final int MAX_ROOTS = 16;
    private static final String ITEM_PREFIX = "item|";
    private static final Pattern REGISTRY_ID = Pattern.compile("[a-z0-9_.-]+:[a-z0-9_./-]+");
    private static final Comparator<List<Integer>> PATH_ORDER = new Comparator<List<Integer>>() {
        @Override
        public int compare(List<Integer> left, List<Integer> right) {
            if (left.size() != right.size()) return Integer.compare(left.size(), right.size());
            for (int index = 0; index < left.size(); index++) {
                int order = Integer.compare(left.get(index), right.get(index));
                if (order != 0) return order;
            }
            return 0;
        }
    };

    private RecipeTreeSyncDocuments() {
    }

    /**
     * The portable document for a history entry, or null when the entry holds no chosen recipe or
     * starts from something other than an item, which no other viewer could open.
     */
    static JsonObject toPortable(
            RecipeTreeProgress.RecipeHistoryEntry entry,
            JsonObject pack,
            String createdAt) {
        if (entry == null || pack == null) return null;
        List<RecipeTreeProgress.RecipeHistoryRoot> roots = entry.getRoots();
        List<RecipeTreeProgress.RecipeHistorySelection> all = entry.getSelections();
        String rootKey = null;
        if (!roots.isEmpty()) {
            rootKey = roots.get(0).getIngredientIdentity();
        } else {
            for (RecipeTreeProgress.RecipeHistorySelection selection : all) {
                if (selection != null && selection.getRootIndex() == 0 && selection.getPath().isEmpty()) {
                    rootKey = selection.getIngredientIdentity();
                    break;
                }
            }
        }
        if (rootKey == null || !rootKey.startsWith(ITEM_PREFIX)) return null;
        boolean built = false;
        for (RecipeTreeProgress.RecipeHistorySelection selection : all) {
            if (selection != null && !blank(selection.getRecipeIdentity())) {
                built = true;
                break;
            }
        }
        if (!built) return null;

        JsonObject document = new JsonObject();
        document.addProperty("format", FORMAT);
        document.addProperty("version", VERSION);
        document.addProperty("createdAt", createdAt);
        document.add("pack", RecipeTreeSync.copy(pack));
        document.addProperty("rootKey", rootKey);
        document.addProperty("direction", "inputs");
        document.add("productionPlan", productionPlan(roots.isEmpty() ? entry.getAmount() : roots.get(0).getAmount()));
        document.add("selections", selections(all, 0));
        document.add("reusableInputs", reusableInputs(all, 0));
        if (roots.size() > 1) {
            JsonArray portableRoots = new JsonArray();
            for (int rootIndex = 0; rootIndex < roots.size() && rootIndex < MAX_ROOTS; rootIndex++) {
                RecipeTreeProgress.RecipeHistoryRoot root = roots.get(rootIndex);
                if (root.getIngredientIdentity() == null || !root.getIngredientIdentity().startsWith(ITEM_PREFIX)) {
                    continue;
                }
                JsonObject portableRoot = new JsonObject();
                portableRoot.addProperty("rootKey", root.getIngredientIdentity());
                portableRoot.add("productionPlan", productionPlan(root.getAmount()));
                portableRoot.add("selections", selections(all, rootIndex));
                portableRoot.add("reusableInputs", reusableInputs(all, rootIndex));
                portableRoots.add(portableRoot);
            }
            document.add("roots", portableRoots);
        }
        return document;
    }

    /**
     * A history entry for an account tree. Only recipe choices are kept; a viewer that knows about
     * mob drops or mined blocks keeps those in its own copy.
     *
     * @throws IllegalArgumentException when the in-game viewer cannot show the tree at all
     */
    static RecipeTreeProgress.RecipeHistoryEntry fromPortable(String treeId, JsonObject document) {
        if (document == null || !FORMAT.equals(text(document, "format", 64))
                || !document.has("version") || !document.get("version").isJsonPrimitive()
                || document.get("version").getAsInt() != VERSION) {
            throw new IllegalArgumentException("Unsupported recipe tree document");
        }
        if (!"inputs".equals(text(document, "direction", 16))) {
            throw new IllegalArgumentException("The in-game viewer shows ingredient trees only");
        }
        List<RecipeTreeProgress.RecipeHistoryRoot> roots = new ArrayList<RecipeTreeProgress.RecipeHistoryRoot>();
        List<RecipeTreeProgress.RecipeHistorySelection> selections =
                new ArrayList<RecipeTreeProgress.RecipeHistorySelection>();
        JsonArray portableRoots = document.has("roots") && document.get("roots").isJsonArray()
                ? document.getAsJsonArray("roots") : null;
        if (portableRoots != null && portableRoots.size() > 0) {
            if (portableRoots.size() > MAX_ROOTS) throw new IllegalArgumentException("Too many starting outputs");
            for (int rootIndex = 0; rootIndex < portableRoots.size(); rootIndex++) {
                if (!portableRoots.get(rootIndex).isJsonObject()) {
                    throw new IllegalArgumentException("Invalid starting output");
                }
                readRoot(portableRoots.get(rootIndex).getAsJsonObject(), rootIndex, roots, selections);
            }
        } else {
            readRoot(document, 0, roots, selections);
        }
        if (selections.size() > MAX_SELECTIONS) throw new IllegalArgumentException("Too many selections");
        int deepest = 0;
        for (RecipeTreeProgress.RecipeHistorySelection selection : selections) {
            deepest = Math.max(deepest, selection.getPath().size());
        }
        RecipeTreeProgress.RecipeHistoryRoot primary = roots.get(0);
        return new RecipeTreeProgress.RecipeHistoryEntry(
                primary.getIngredientIdentity(),
                primary.getRecipeIdentity(),
                primary.getAmount(),
                false,
                1 + deepest,
                roots,
                selections,
                false,
                treeId);
    }

    /** True when the document was built for this Minecraft version and names no other pack. */
    static boolean belongsToPack(JsonObject document, String minecraftVersion, String packName) {
        if (document == null || !document.has("pack") || !document.get("pack").isJsonObject()) return false;
        JsonObject pack = document.getAsJsonObject("pack");
        if (!minecraftVersion.equals(optionalText(pack, "minecraftVersion"))) return false;
        String name = optionalText(pack, "name");
        return name == null || samePack(name, packName);
    }

    /**
     * One pack is written several ways ("MeatballCraft", "Meatballcraft"); letters and digits
     * identify it. The website applies the same rule in src/data/packName.ts, so change both.
     */
    static String packKey(String name) {
        String key = name.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", "");
        return key.isEmpty() ? name.trim() : key;
    }

    static boolean samePack(String left, String right) {
        return left != null && right != null && packKey(left).equals(packKey(right));
    }

    /**
     * The name to sync a CurseForge install under. Launchers decorate the title ("MeatballCraft
     * Dimensional Ascension") while the pack's manifest holds its own name ("Meatballcraft"), which is
     * what the website lists. A manifest name the title does not start with is some internal label.
     */
    static String publishedPackName(String title, String manifestName) {
        if (manifestName == null) return title;
        String[] full = words(title);
        String[] name = words(manifestName);
        if (name.length == 0 || name.length > full.length) return title;
        for (int index = 0; index < name.length; index++) {
            if (!name[index].equals(full[index])) return title;
        }
        return manifestName.trim();
    }

    private static String[] words(String name) {
        String spaced = name.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
        return spaced.isEmpty() ? new String[0] : spaced.split(" ");
    }

    static boolean isIngredientTree(JsonObject document) {
        return document != null && "inputs".equals(optionalText(document, "direction"));
    }

    /**
     * Identifies what a tree contains as far as this viewer can represent it: the starting
     * outputs, their amounts, every chosen recipe and every reusable input. Timestamps, the pack
     * label and the order selections were written in do not count.
     */
    static String fingerprint(JsonObject document) {
        StringBuilder canonical = new StringBuilder();
        appendRoot(canonical, document, 0);
        if (document.has("roots") && document.get("roots").isJsonArray()) {
            JsonArray roots = document.getAsJsonArray("roots");
            for (int rootIndex = 1; rootIndex < roots.size(); rootIndex++) {
                if (roots.get(rootIndex).isJsonObject()) {
                    appendRoot(canonical, roots.get(rootIndex).getAsJsonObject(), rootIndex);
                }
            }
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(canonical.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte value : digest) hex.append(String.format("%02x", value));
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is required by every Java runtime", impossible);
        }
    }

    private static void appendRoot(StringBuilder canonical, JsonObject root, int rootIndex) {
        canonical.append("root\u0000").append(rootIndex).append('\u0000')
                .append(optionalText(root, "rootKey")).append('\u0000')
                .append(amount(root)).append('\n');
        List<String> lines = new ArrayList<String>();
        for (JsonObject selection : objects(root, "selections")) {
            String recipeKey = recipeKey(selection);
            if (recipeKey == null) continue;
            lines.add("recipe\u0000" + rootIndex + '\u0000' + pathText(selection) + '\u0000'
                    + optionalText(selection, "itemKey") + '\u0000' + recipeKey);
        }
        for (JsonObject reusable : objects(root, "reusableInputs")) {
            lines.add("reusable\u0000" + rootIndex + '\u0000' + pathText(reusable) + '\u0000'
                    + optionalText(reusable, "itemKey"));
        }
        Collections.sort(lines);
        for (String line : lines) canonical.append(line).append('\n');
    }

    private static void readRoot(
            JsonObject root,
            int rootIndex,
            List<RecipeTreeProgress.RecipeHistoryRoot> roots,
            List<RecipeTreeProgress.RecipeHistorySelection> selections) {
        String rootKey = text(root, "rootKey", 512);
        if (!rootKey.startsWith(ITEM_PREFIX)) {
            throw new IllegalArgumentException("The in-game viewer starts trees from items only");
        }
        if (rootIndex == 0) registryId(rootKey);
        Set<List<Integer>> reusablePaths = new HashSet<List<Integer>>();
        for (JsonObject reusable : objects(root, "reusableInputs")) reusablePaths.add(path(reusable));
        Set<List<Integer>> chosen = new HashSet<List<Integer>>();
        List<RecipeTreeProgress.RecipeHistorySelection> rootSelections =
                new ArrayList<RecipeTreeProgress.RecipeHistorySelection>();
        String rootRecipe = null;
        for (JsonObject selection : objects(root, "selections")) {
            String recipeKey = recipeKey(selection);
            if (recipeKey == null) continue;
            List<Integer> path = path(selection);
            if (!chosen.add(path)) continue;
            String itemKey = text(selection, "itemKey", 512);
            if (path.isEmpty()) rootRecipe = recipeKey;
            rootSelections.add(new RecipeTreeProgress.RecipeHistorySelection(
                    rootIndex, path, itemKey, displayName(itemKey), recipeKey, null,
                    reusablePaths.contains(path)));
        }
        for (JsonObject reusable : objects(root, "reusableInputs")) {
            List<Integer> path = path(reusable);
            if (!chosen.add(path)) continue;
            String itemKey = text(reusable, "itemKey", 512);
            rootSelections.add(new RecipeTreeProgress.RecipeHistorySelection(
                    rootIndex, path, itemKey, displayName(itemKey), null, null, true));
        }
        // Parents first: a branch can only be restored once the recipe above it has been applied.
        Collections.sort(rootSelections, new Comparator<RecipeTreeProgress.RecipeHistorySelection>() {
            @Override
            public int compare(
                    RecipeTreeProgress.RecipeHistorySelection left,
                    RecipeTreeProgress.RecipeHistorySelection right) {
                return PATH_ORDER.compare(left.getPath(), right.getPath());
            }
        });
        selections.addAll(rootSelections);
        roots.add(new RecipeTreeProgress.RecipeHistoryRoot(
                rootKey, displayName(rootKey), rootRecipe, amount(root)));
    }

    private static JsonArray selections(List<RecipeTreeProgress.RecipeHistorySelection> all, int rootIndex) {
        JsonArray selections = new JsonArray();
        for (RecipeTreeProgress.RecipeHistorySelection selection : all) {
            if (selection == null || selection.getRootIndex() != rootIndex) continue;
            if (blank(selection.getRecipeIdentity())) continue;
            JsonObject portable = new JsonObject();
            portable.add("path", pathArray(selection.getPath()));
            portable.addProperty("itemKey", selection.getIngredientIdentity());
            JsonObject source = new JsonObject();
            source.addProperty("kind", "recipe");
            source.addProperty("recipeKey", selection.getRecipeIdentity());
            portable.add("source", source);
            selections.add(portable);
        }
        return selections;
    }

    private static JsonArray reusableInputs(List<RecipeTreeProgress.RecipeHistorySelection> all, int rootIndex) {
        JsonArray reusable = new JsonArray();
        for (RecipeTreeProgress.RecipeHistorySelection selection : all) {
            if (selection == null || selection.getRootIndex() != rootIndex) continue;
            if (!selection.isReusableInput()) continue;
            JsonObject portable = new JsonObject();
            portable.add("path", pathArray(selection.getPath()));
            portable.addProperty("itemKey", selection.getIngredientIdentity());
            reusable.add(portable);
        }
        return reusable;
    }

    private static JsonObject productionPlan(long amount) {
        JsonObject plan = new JsonObject();
        plan.addProperty("amount", Math.max(1, amount));
        plan.addProperty("windowSeconds", 1);
        return plan;
    }

    private static JsonArray pathArray(List<Integer> path) {
        JsonArray array = new JsonArray();
        for (Integer segment : path) array.add(segment);
        return array;
    }

    private static long amount(JsonObject root) {
        if (!root.has("productionPlan") || !root.get("productionPlan").isJsonObject()) return 1;
        JsonElement amount = root.getAsJsonObject("productionPlan").get("amount");
        if (amount == null || !amount.isJsonPrimitive() || !amount.getAsJsonPrimitive().isNumber()) return 1;
        double requested = amount.getAsDouble();
        if (!(requested >= 1)) return 1;
        return (long) Math.min(RecipeQuantityMath.MAX_REQUESTED_AMOUNT, Math.ceil(requested));
    }

    private static String recipeKey(JsonObject selection) {
        if (!selection.has("source") || !selection.get("source").isJsonObject()) return null;
        JsonObject source = selection.getAsJsonObject("source");
        if (!"recipe".equals(optionalText(source, "kind"))) return null;
        String recipeKey = optionalText(source, "recipeKey");
        return blank(recipeKey) || recipeKey.length() > 1024 ? null : recipeKey;
    }

    private static List<Integer> path(JsonObject selection) {
        if (!selection.has("path") || !selection.get("path").isJsonArray()) {
            throw new IllegalArgumentException("A tree branch has no path");
        }
        JsonArray array = selection.getAsJsonArray("path");
        if (array.size() > MAX_DEPTH) {
            throw new IllegalArgumentException("The tree is deeper than the in-game viewer supports");
        }
        List<Integer> path = new ArrayList<Integer>(array.size());
        for (JsonElement segment : array) {
            if (!segment.isJsonPrimitive() || !segment.getAsJsonPrimitive().isNumber()) {
                throw new IllegalArgumentException("A tree branch has an invalid path");
            }
            int index = segment.getAsInt();
            if (index < 0 || index > 4096) throw new IllegalArgumentException("A tree branch has an invalid path");
            path.add(index);
        }
        return Collections.unmodifiableList(path);
    }

    private static String pathText(JsonObject selection) {
        try {
            StringBuilder text = new StringBuilder();
            for (int segment : path(selection)) text.append(segment).append('.');
            return text.toString();
        } catch (IllegalArgumentException invalid) {
            return "?";
        }
    }

    private static List<JsonObject> objects(JsonObject parent, String key) {
        if (!parent.has(key) || !parent.get(key).isJsonArray()) return Collections.emptyList();
        List<JsonObject> objects = new ArrayList<JsonObject>();
        for (JsonElement element : parent.getAsJsonArray(key)) {
            if (element.isJsonObject()) objects.add(element.getAsJsonObject());
        }
        return objects;
    }

    /** The registry ID an item key starts with; JEI appends subtype detail after it. */
    private static String registryId(String itemKey) {
        String[] parts = itemKey.substring(ITEM_PREFIX.length()).split(":", 3);
        if (parts.length < 2) throw new IllegalArgumentException("The starting item has no registry ID");
        String id = parts[0] + ":" + parts[1];
        if (!REGISTRY_ID.matcher(id).matches()) {
            throw new IllegalArgumentException("The starting item has an invalid registry ID");
        }
        return id;
    }

    /** A readable stand-in until the tree is opened and the real item name is known. */
    private static String displayName(String ingredientKey) {
        int separator = ingredientKey.indexOf('|');
        return separator < 0 ? ingredientKey : ingredientKey.substring(separator + 1);
    }

    private static String text(JsonObject object, String key, int maximum) {
        String value = optionalText(object, key);
        if (blank(value) || value.length() > maximum) {
            throw new IllegalArgumentException("Missing or invalid " + key);
        }
        return value;
    }

    private static String optionalText(JsonObject object, String key) {
        JsonElement value = object.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
                ? value.getAsString() : null;
    }

    private static boolean blank(String value) {
        return value == null || value.trim().isEmpty();
    }
}
