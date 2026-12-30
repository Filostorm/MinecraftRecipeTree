package com.recipetree.share;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.recipetree.text.RecipeTreeText.text;

/** Makes and opens links to a single tree. The website and the app follow the same rules. */
public final class TreeLinks {
    /** What the website's {@code sharedTreeLink.ts} accepts: {@code …/t/CODE} or {@code …?tree=CODE}. */
    private static final Pattern LINK =
            Pattern.compile("(?:/t/|[?&]tree=)([A-Za-z0-9]{10})(?![A-Za-z0-9])");
    private static final int MAX_LINK_TEXT = 300;

    /** Sends one request to Recipe Tree. */
    public interface Sender {
        Answer send(String method, String path, String json) throws IOException;
    }

    public static final class Answer {
        private final int status;
        private final String body;

        public Answer(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    /** Recipe Tree answered, but not with what was asked for. The message is for the player. */
    public static final class Refused extends IOException {
        private static final long serialVersionUID = 1L;

        private Refused(String message) {
            super(message);
        }
    }

    private TreeLinks() {
    }

    /** The code of the tree link in some copied text, or null when there is none. */
    public static String codeIn(String copied) {
        if (copied == null) return null;
        String tidy = copied.trim();
        if (tidy.length() > MAX_LINK_TEXT || tidy.startsWith("{")) return null;
        Matcher link = LINK.matcher(tidy);
        return link.find() ? link.group(1).toUpperCase(Locale.ROOT) : null;
    }

    /** Stores a tree and returns the address that opens it. */
    public static String create(Sender sender, String treeJson) throws IOException {
        JsonObject body = new JsonObject();
        body.add("document", parse(treeJson));
        JsonObject answer = exchange(sender, "POST", "/api/shared-trees", body.toString());
        if (!answer.has("url") || !answer.get("url").isJsonPrimitive()) throw new Refused(text("sync.unreadable"));
        return answer.get("url").getAsString();
    }

    /** The tree behind a link's code, as JSON. */
    public static String open(Sender sender, String code) throws IOException {
        JsonObject answer = exchange(sender, "GET", "/api/shared-trees/" + code, null);
        if (!answer.has("document") || !answer.get("document").isJsonObject()) {
            throw new Refused(text("sync.unreadable"));
        }
        return answer.get("document").toString();
    }

    private static JsonObject exchange(Sender sender, String method, String path, String json) throws IOException {
        Answer answer = sender.send(method, path, json);
        if (answer.status == 404 && json == null) throw new Refused(text("transfer.link_missing"));
        JsonElement parsed = answer.body == null ? null : parse(answer.body);
        JsonObject object = parsed != null && parsed.isJsonObject() ? parsed.getAsJsonObject() : null;
        if (answer.status < 200 || answer.status >= 300) {
            throw new Refused(object != null && object.has("error") && object.get("error").isJsonPrimitive()
                    ? object.get("error").getAsString()
                    : text("sync.server_error", "status", answer.status));
        }
        if (object == null) throw new Refused(text("sync.unreadable"));
        return object;
    }

    /** Null when the text is not JSON. The old parser call is the one every Minecraft version has. */
    private static JsonElement parse(String json) {
        try {
            return new JsonParser().parse(json);
        } catch (RuntimeException invalid) {
            return null;
        }
    }
}
