package com.recipetree.jeiexport;

import net.minecraft.Util;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

import static com.recipetree.text.RecipeTreeText.counted;
import static com.recipetree.text.RecipeTreeText.text;

/** Shows the code that keeps this pack's trees in step with the website and the app. */
final class RecipeTreeSyncScreen extends Screen {
    private static final int TEXT = 0xffc5d0c1;
    private static final int GOOD = 0xffb8d7aa;
    private static final int WARNING = 0xffe0b36a;

    private final Screen parent;
    /** Reports every tree in History to the code now in use. */
    private final Runnable reportTrees;
    private final RecipeTreeSyncCode code = RecipeTreeSyncClient.code();
    private final RecipeTreeSync sync = code.sync();
    /** The {@link RecipeTreeSync#linkId} whose trees were last reported. */
    private long reportedLink = sync.linkId();
    private RecipeTreeSync.Status shown;
    private String layout = "";
    /** Typing a code from another device instead of looking at this one's. */
    private boolean typing;
    private boolean asked;
    private boolean confirmDisconnect;
    private String notice = "";
    private String typedCode = "";
    private int left;
    private int top;
    private int panelWidth;
    private int panelHeight;
    private int codeTop;

    RecipeTreeSyncScreen(Screen parent, Runnable reportTrees) {
        super(Component.literal(text("sync.title")));
        this.parent = parent;
        this.reportTrees = reportTrees;
    }

    @Override
    protected void init() {
        if (!asked && !sync.attached() && !code.left()) code.create(RecipeTreeSyncClient.deviceName());
        asked = true;
        shown = sync.status();
        layout = layoutKey();
        panelWidth = Math.min(430, Math.max(220, width - 24));
        panelHeight = Math.min(200, Math.max(150, height - 24));
        left = (width - panelWidth) / 2;
        top = (height - panelHeight) / 2;
        codeTop = top + 38 + font.split(Component.literal(intro()), panelWidth - 28).size() * font.lineHeight;
        if (typing) addTypingWidgets(); else addCodeWidgets();
        button(text("common.done"), left + panelWidth - 74, top + panelHeight - 26, 60, this::onClose);
    }

    private String intro() {
        return text(typing ? "sync.code_intro" : "sync.intro");
    }

    private Button button(String label, int x, int y, int buttonWidth, Runnable action) {
        return addRenderableWidget(Button.builder(Component.literal(label), pressed -> action.run())
                .bounds(x, y, buttonWidth, 20).build());
    }

    private void addTypingWidgets() {
        EditBox field = new EditBox(font, left + 15, codeTop + 1, 140, 18, Component.literal(text("sync.code_name")));
        field.setMaxLength(16);
        field.setValue(typedCode);
        field.setResponder(value -> typedCode = value);
        addRenderableWidget(field);
        setInitialFocus(field);
        button(text("sync.connect"), left + 162, codeTop, 80, () -> join(typedCode)).active = !code.connecting();
        button(text("common.back"), left + 14, top + panelHeight - 26, 60, () -> showTyping(false));
    }

    private void addCodeWidgets() {
        boolean ready = !code.connecting();
        int half = (panelWidth - 34) / 2;
        if (shown.code() != null) {
            button(shown.code(), left + 14, codeTop, half, () -> {
                copyCode();
                notice = text("sync.copied");
            });
            button(text("sync.website"), left + 20 + half, codeTop, half, this::openWebsite);
        } else if (ready) {
            button(text("sync.get_code"), left + 14, codeTop, half, () -> {
                begin();
                code.create(RecipeTreeSyncClient.deviceName());
                rebuildWidgets();
            });
        }
        int third = (panelWidth - 40) / 3;
        int y = top + panelHeight - 50;
        button(text("sync.have_code"), left + 14, y, third, () -> showTyping(true)).active = ready;
        if (sync.attached()) {
            button(text(confirmDisconnect ? "sync.disconnect_confirm" : "sync.disconnect"),
                    left + 20 + third, y, third, this::disconnect);
        }
        if (shown.code() != null && !sync.linked()) {
            button(text("sync.reconnect"), left + 26 + third * 2, y, third, () -> join(shown.code())).active = ready;
        }
    }

    private void join(String typed) {
        begin();
        code.join(typed, RecipeTreeSyncClient.deviceName());
        rebuildWidgets();
    }

    private void begin() {
        notice = "";
        confirmDisconnect = false;
    }

    private void showTyping(boolean show) {
        begin();
        typing = show;
        typedCode = "";
        rebuildWidgets();
    }

    private void disconnect() {
        if (!confirmDisconnect) {
            confirmDisconnect = true;
            notice = text("sync.disconnect_warning");
        } else {
            confirmDisconnect = false;
            code.disconnect();
            notice = text("sync.disconnected");
        }
        rebuildWidgets();
    }

    private void copyCode() {
        minecraft.keyboardHandler.setClipboard(shown.code());
    }

    private void openWebsite() {
        copyCode();
        try {
            Util.getPlatform().openUri(RecipeTreeSyncClient.origin() + "/link?code=" + shown.code());
            notice = text("sync.website_opened");
        } catch (RuntimeException error) {
            JeiExportMod.LOGGER.warn("Could not open the Recipe Tree website", error);
            notice = text("sync.no_browser");
        }
    }

    /** Everything the choice of buttons depends on. */
    private String layoutKey() {
        return code.connecting() + "|" + sync.attached() + "|" + sync.linked() + "|" + sync.status().code();
    }

    @Override
    public void tick() {
        super.tick();
        if (sync.linked() && reportedLink != sync.linkId()) {
            // Waiting until this screen closes would leave a device that types the code now empty.
            reportedLink = sync.linkId();
            reportTrees.run();
        }
        String before = shown.code();
        shown = sync.status();
        if (layout.equals(layoutKey())) return;
        if (shown.code() != null && !shown.code().equals(before)) showTyping(false);
        else rebuildWidgets();
    }

    @Override
    public boolean keyPressed(int keyCode, int scanCode, int modifiers) {
        boolean enter = keyCode == org.lwjgl.glfw.GLFW.GLFW_KEY_ENTER
                || keyCode == org.lwjgl.glfw.GLFW.GLFW_KEY_KP_ENTER;
        if (typing && enter && getFocused() instanceof EditBox && !code.connecting()) {
            join(typedCode);
            return true;
        }
        return super.keyPressed(keyCode, scanCode, modifiers);
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        renderTransparentBackground(graphics);
        graphics.fill(left, top, left + panelWidth, top + panelHeight, 0xf0181a1b);
        graphics.fill(left, top, left + panelWidth, top + 2, 0xff69a847);
        graphics.drawString(font, title, left + 14, top + 12, 0xffffffff, false);
        paragraph(graphics, intro(), top + 30, TEXT);
        int y = codeTop + 27;
        if (code.connecting()) {
            line(graphics, text(shown.code() == null && !typing ? "sync.making" : "sync.connecting"), y, GOOD);
        } else if (!typing && sync.attached()) {
            line(graphics, statusLine(), y, GOOD);
        }
        String problem = code.message() != null ? code.message() : typing ? null : shown.message();
        if (!notice.isEmpty()) paragraph(graphics, notice, y + 14, GOOD);
        else if (problem != null) paragraph(graphics, problem, y + 14, WARNING);
        for (var widget : renderables) widget.render(graphics, mouseX, mouseY, partialTick);
    }

    private void line(GuiGraphics graphics, String words, int y, int color) {
        graphics.drawString(font, font.plainSubstrByWidth(words, panelWidth - 28), left + 14, y, color, false);
    }

    private void paragraph(GuiGraphics graphics, String words, int y, int color) {
        graphics.drawWordWrap(font, Component.literal(words), left + 14, y, panelWidth - 28, color);
    }

    private String statusLine() {
        String trees = counted("sync.trees", shown.accountTrees());
        String status = switch (shown.phase()) {
            case SYNCING -> text("sync.syncing", "trees", trees);
            case OFFLINE -> text("sync.offline", "n", shown.pending());
            case ERROR -> text("sync.attention");
            default -> shown.pending() > 0
                    ? text("sync.waiting", "n", shown.pending(), "trees", trees)
                    : shown.lastSyncedAtMillis() == 0 ? trees : text("sync.up_to_date", "trees", trees);
        };
        if (shown.code() != null) return status;
        String account = shown.accountName() == null ? text("sync.your_account") : shown.accountName();
        return text("sync.linked_to", "account", account) + " · " + status;
    }

    @Override
    public void onClose() {
        minecraft.setScreen(parent);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
