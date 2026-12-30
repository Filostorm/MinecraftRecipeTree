package com.recipetree.jeiexport112;

import net.minecraft.client.gui.Gui;
import net.minecraft.client.gui.GuiButton;
import net.minecraft.client.gui.GuiScreen;
import net.minecraft.client.gui.GuiTextField;
import org.lwjgl.input.Keyboard;

import java.io.IOException;

import static com.recipetree.text.RecipeTreeText.counted;
import static com.recipetree.text.RecipeTreeText.text;

/** Shows the code that keeps this pack's trees in step with the website and the app. */
final class RecipeTreeSyncScreen extends GuiScreen {
    private static final int BUTTON_COPY = 801;
    private static final int BUTTON_WEBSITE = 802;
    private static final int BUTTON_GET = 803;
    private static final int BUTTON_HAVE = 804;
    private static final int BUTTON_DISCONNECT = 805;
    private static final int BUTTON_RECONNECT = 806;
    private static final int BUTTON_CONNECT = 807;
    private static final int BUTTON_BACK = 808;
    private static final int BUTTON_DONE = 809;
    private static final int TEXT = 0xffc5d0c1;
    private static final int GOOD = 0xffb8d7aa;
    private static final int WARNING = 0xffe0b36a;

    private final GuiScreen parent;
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
    /** Present only while typing a code. */
    private GuiTextField codeField;
    private int left;
    private int top;
    private int panelWidth;
    private int panelHeight;
    private int codeTop;

    RecipeTreeSyncScreen(GuiScreen parent, Runnable reportTrees) {
        this.parent = parent;
        this.reportTrees = reportTrees;
    }

    @Override
    public void initGui() {
        Keyboard.enableRepeatEvents(true);
        buttonList.clear();
        if (!asked && !sync.attached() && !code.left()) code.create(RecipeTreeSyncClient.deviceName());
        asked = true;
        shown = sync.status();
        layout = layoutKey();
        panelWidth = Math.min(430, Math.max(220, width - 24));
        panelHeight = Math.min(200, Math.max(150, height - 24));
        left = (width - panelWidth) / 2;
        top = (height - panelHeight) / 2;
        codeTop = top + 38 + fontRenderer.listFormattedStringToWidth(intro(), panelWidth - 28).size()
                * fontRenderer.FONT_HEIGHT;
        codeField = null;
        if (typing) addTypingWidgets(); else addCodeWidgets();
        button(BUTTON_DONE, text("common.done"), left + panelWidth - 74, top + panelHeight - 26, 60);
    }

    @Override
    public void onGuiClosed() {
        Keyboard.enableRepeatEvents(false);
    }

    private String intro() {
        return text(typing ? "sync.code_intro" : "sync.intro");
    }

    private GuiButton button(int id, String label, int x, int y, int buttonWidth) {
        GuiButton button = new GuiButton(id, x, y, buttonWidth, 20, label);
        buttonList.add(button);
        return button;
    }

    private void addTypingWidgets() {
        codeField = new GuiTextField(820, fontRenderer, left + 15, codeTop + 1, 140, 18);
        codeField.setMaxStringLength(16);
        codeField.setText(typedCode);
        codeField.setFocused(true);
        button(BUTTON_CONNECT, text("sync.connect"), left + 162, codeTop, 80).enabled = !code.connecting();
        button(BUTTON_BACK, text("common.back"), left + 14, top + panelHeight - 26, 60);
    }

    private void addCodeWidgets() {
        boolean ready = !code.connecting();
        int half = (panelWidth - 34) / 2;
        if (shown.code() != null) {
            button(BUTTON_COPY, shown.code(), left + 14, codeTop, half);
            button(BUTTON_WEBSITE, text("sync.website"), left + 20 + half, codeTop, half);
        } else if (ready) {
            button(BUTTON_GET, text("sync.get_code"), left + 14, codeTop, half);
        }
        int third = (panelWidth - 40) / 3;
        int y = top + panelHeight - 50;
        button(BUTTON_HAVE, text("sync.have_code"), left + 14, y, third).enabled = ready;
        if (sync.attached()) {
            button(BUTTON_DISCONNECT, text(confirmDisconnect ? "sync.disconnect_confirm" : "sync.disconnect"),
                    left + 20 + third, y, third);
        }
        if (shown.code() != null && !sync.linked()) {
            button(BUTTON_RECONNECT, text("sync.reconnect"), left + 26 + third * 2, y, third).enabled = ready;
        }
    }

    @Override
    protected void actionPerformed(GuiButton button) throws IOException {
        switch (button.id) {
            case BUTTON_COPY:
                setClipboardString(shown.code());
                notice = text("sync.copied");
                break;
            case BUTTON_WEBSITE:
                setClipboardString(shown.code());
                notice = text(RecipeTreeSyncClient.openWebsite("/link?code=" + shown.code())
                        ? "sync.website_opened" : "sync.no_browser");
                break;
            case BUTTON_GET:
                begin();
                code.create(RecipeTreeSyncClient.deviceName());
                initGui();
                break;
            case BUTTON_HAVE:
                showTyping(true);
                break;
            case BUTTON_DISCONNECT:
                disconnect();
                break;
            case BUTTON_RECONNECT:
                join(shown.code());
                break;
            case BUTTON_CONNECT:
                join(typedCode);
                break;
            case BUTTON_BACK:
                showTyping(false);
                break;
            case BUTTON_DONE:
                mc.displayGuiScreen(parent);
                break;
            default:
                break;
        }
    }

    private void join(String typed) {
        begin();
        code.join(typed, RecipeTreeSyncClient.deviceName());
        initGui();
    }

    private void begin() {
        notice = "";
        confirmDisconnect = false;
    }

    private void showTyping(boolean show) {
        begin();
        typing = show;
        typedCode = "";
        initGui();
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
        initGui();
    }

    /** Everything the choice of buttons depends on. */
    private String layoutKey() {
        return code.connecting() + "|" + sync.attached() + "|" + sync.linked() + "|" + sync.status().code();
    }

    @Override
    public void updateScreen() {
        if (codeField != null) codeField.updateCursorCounter();
        if (sync.linked() && reportedLink != sync.linkId()) {
            // Waiting until this screen closes would leave a device that types the code now empty.
            reportedLink = sync.linkId();
            reportTrees.run();
        }
        String before = shown.code();
        shown = sync.status();
        if (layout.equals(layoutKey())) return;
        if (shown.code() != null && !shown.code().equals(before)) showTyping(false);
        else initGui();
    }

    @Override
    public void drawScreen(int mouseX, int mouseY, float partialTicks) {
        drawDefaultBackground();
        Gui.drawRect(left, top, left + panelWidth, top + panelHeight, 0xf0181a1b);
        Gui.drawRect(left, top, left + panelWidth, top + 2, 0xff69a847);
        fontRenderer.drawString(text("sync.title"), left + 14, top + 12, 0xffffffff);
        paragraph(intro(), top + 30, TEXT);
        int y = codeTop + 27;
        if (code.connecting()) {
            line(text(shown.code() == null && !typing ? "sync.making" : "sync.connecting"), y, GOOD);
        } else if (!typing && sync.attached()) {
            line(statusLine(), y, GOOD);
        }
        String problem = code.message() != null ? code.message() : typing ? null : shown.message();
        if (!notice.isEmpty()) paragraph(notice, y + 14, GOOD);
        else if (problem != null) paragraph(problem, y + 14, WARNING);
        if (codeField != null) codeField.drawTextBox();
        super.drawScreen(mouseX, mouseY, partialTicks);
    }

    private void line(String words, int y, int color) {
        fontRenderer.drawString(fontRenderer.trimStringToWidth(words, panelWidth - 28), left + 14, y, color);
    }

    private void paragraph(String words, int y, int color) {
        fontRenderer.drawSplitString(words, left + 14, y, panelWidth - 28, color);
    }

    private String statusLine() {
        String trees = counted("sync.trees", shown.accountTrees());
        String status;
        switch (shown.phase()) {
            case SYNCING:
                status = text("sync.syncing", "trees", trees);
                break;
            case OFFLINE:
                status = text("sync.offline", "n", shown.pending());
                break;
            case ERROR:
                status = text("sync.attention");
                break;
            default:
                status = shown.pending() > 0
                        ? text("sync.waiting", "n", shown.pending(), "trees", trees)
                        : shown.lastSyncedAtMillis() == 0 ? trees : text("sync.up_to_date", "trees", trees);
        }
        if (shown.code() != null) return status;
        String account = shown.accountName() == null ? text("sync.your_account") : shown.accountName();
        return text("sync.linked_to", "account", account) + " · " + status;
    }

    @Override
    protected void mouseClicked(int mouseX, int mouseY, int mouseButton) throws IOException {
        if (codeField != null) codeField.mouseClicked(mouseX, mouseY, mouseButton);
        super.mouseClicked(mouseX, mouseY, mouseButton);
    }

    @Override
    protected void keyTyped(char typedChar, int keyCode) throws IOException {
        if (keyCode == Keyboard.KEY_ESCAPE) {
            mc.displayGuiScreen(parent);
            return;
        }
        if (codeField != null && codeField.isFocused()) {
            if (keyCode == Keyboard.KEY_RETURN && !code.connecting()) {
                join(typedCode);
                return;
            }
            if (codeField.textboxKeyTyped(typedChar, keyCode)) {
                typedCode = codeField.getText();
                return;
            }
        }
        super.keyTyped(typedChar, keyCode);
    }

    @Override
    public boolean doesGuiPauseGame() {
        return false;
    }
}
