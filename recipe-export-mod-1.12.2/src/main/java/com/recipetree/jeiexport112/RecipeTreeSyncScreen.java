package com.recipetree.jeiexport112;

import net.minecraft.client.gui.Gui;
import net.minecraft.client.gui.GuiButton;
import net.minecraft.client.gui.GuiScreen;
import net.minecraft.client.gui.GuiTextField;
import net.minecraft.client.renderer.GlStateManager;
import org.lwjgl.Sys;
import org.lwjgl.input.Keyboard;

import java.awt.Desktop;
import java.io.IOException;
import java.net.URI;

/** Creates, enters and shows the code that keeps trees here in step with the website and the app. */
final class RecipeTreeSyncScreen extends GuiScreen {
    private static final int BUTTON_EVERY_WORLD = 801;
    private static final int BUTTON_THIS_WORLD = 802;
    private static final int BUTTON_CONNECT = 803;
    private static final int BUTTON_BACK = 804;
    private static final int BUTTON_COPY = 805;
    private static final int BUTTON_WEBSITE = 806;
    private static final int BUTTON_SYNC = 807;
    private static final int BUTTON_CHANGE = 808;
    private static final int BUTTON_DISCONNECT = 809;
    private static final int BUTTON_DONE = 810;
    private static final int TEXT = 0xffc5d0c1;
    private static final int GOOD = 0xffb8d7aa;
    private static final int WARNING = 0xffe0b36a;

    private final GuiScreen parent;
    /** Reports every tree in History to the code now in use. */
    private final Runnable reportTrees;
    /** The {@link RecipeTreeSync#linkId} whose trees were last reported. */
    private long reportedLink = RecipeTreeSyncClient.get().linkId();
    private final RecipeTreeSyncWorlds worlds = RecipeTreeSyncClient.worlds();
    private RecipeTreeSync.Status shown;
    private String layout = "";
    /** Picking a code, either because there is none yet or to change the current one. */
    private boolean choosing;
    private boolean confirmDisconnect;
    private String notice = "";
    private String typedCode = "";
    /** Present only while picking a code. */
    private GuiTextField codeField;
    private int left;
    private int top;
    private int panelWidth;
    private int panelHeight;

    RecipeTreeSyncScreen(GuiScreen parent, Runnable reportTrees) {
        this.parent = parent;
        this.reportTrees = reportTrees;
    }

    @Override
    public void initGui() {
        Keyboard.enableRepeatEvents(true);
        buttonList.clear();
        shown = worlds.active().status();
        layout = layoutKey();
        panelWidth = Math.min(430, Math.max(220, width - 24));
        panelHeight = Math.min(210, Math.max(150, height - 24));
        left = (width - panelWidth) / 2;
        top = (height - panelHeight) / 2;
        codeField = null;
        if (picking()) addPickingButtons(); else addConnectedButtons();
        button(BUTTON_DONE, "Done", left + panelWidth - 74, top + panelHeight - 26, 60);
    }

    @Override
    public void onGuiClosed() {
        Keyboard.enableRepeatEvents(false);
    }

    private boolean picking() {
        return choosing || !worlds.active().attached();
    }

    private GuiButton button(int id, String label, int x, int y, int buttonWidth) {
        GuiButton button = new GuiButton(id, x, y, buttonWidth, 20, label);
        buttonList.add(button);
        return button;
    }

    private void addPickingButtons() {
        boolean ready = !worlds.connecting();
        int half = (panelWidth - 34) / 2;
        int y = top + panelHeight - 78;
        button(BUTTON_EVERY_WORLD, returnsToEveryWorldCode() ? "Use the every-world code" : "New code: every world",
                left + 14, y, half).enabled = ready;
        button(BUTTON_THIS_WORLD, "New code: this world only", left + 20 + half, y, half).enabled = ready;
        codeField = new GuiTextField(820, fontRenderer, left + 15, y + 27, half - 2, 18);
        codeField.setMaxStringLength(16);
        codeField.setText(typedCode);
        button(BUTTON_CONNECT, "Connect", left + 20 + half, y + 26, 80).enabled = ready;
        if (worlds.active().attached()) button(BUTTON_BACK, "Back", left + 14, y + 52, 60);
    }

    private void addConnectedButtons() {
        int third = (panelWidth - 40) / 3;
        int y = top + panelHeight - 50;
        int x = left + 14;
        if (shown.code() != null) {
            button(BUTTON_COPY, "Copy code", x, y, third);
            button(BUTTON_WEBSITE, "Open website", x + third + 6, y, third);
        }
        button(BUTTON_SYNC, worlds.active().linked() ? "Sync now" : "Reconnect", x + (third + 6) * 2, y, third)
                .enabled = !worlds.connecting();
        button(BUTTON_CHANGE, "Change code", x, y + 24, third);
        button(BUTTON_DISCONNECT, confirmDisconnect ? "Confirm" : "Disconnect", x + third + 6, y + 24, third);
    }

    /** This world has its own code and the install also has one for every world to go back to. */
    private boolean returnsToEveryWorldCode() {
        return worlds.worldHasOwnCode() && worlds.hasCodeForEveryWorld();
    }

    @Override
    protected void actionPerformed(GuiButton button) throws IOException {
        switch (button.id) {
            case BUTTON_EVERY_WORLD:
                if (returnsToEveryWorldCode()) {
                    worlds.disconnect();
                    finishChoosing();
                } else {
                    start(null);
                }
                break;
            case BUTTON_THIS_WORLD:
                start(RecipeTreeSyncClient.worldName());
                break;
            case BUTTON_CONNECT:
                join(typedCode);
                break;
            case BUTTON_BACK:
                finishChoosing();
                break;
            case BUTTON_COPY:
                setClipboardString(shown.code());
                notice = "Code copied.";
                break;
            case BUTTON_WEBSITE:
                openWebsite();
                break;
            case BUTTON_SYNC:
                if (worlds.active().linked()) {
                    worlds.active().requestSync();
                    notice = "";
                } else {
                    join(shown.code());
                }
                break;
            case BUTTON_CHANGE:
                choosing = true;
                begin();
                initGui();
                break;
            case BUTTON_DISCONNECT:
                disconnect();
                break;
            case BUTTON_DONE:
                mc.displayGuiScreen(parent);
                break;
            default:
                break;
        }
    }

    private void start(String worldName) {
        begin();
        worlds.create(worldName, RecipeTreeSyncClient.deviceName());
        initGui();
    }

    private void join(String code) {
        begin();
        worlds.join(code, RecipeTreeSyncClient.deviceName());
        initGui();
    }

    private void begin() {
        notice = "";
        confirmDisconnect = false;
    }

    private void finishChoosing() {
        choosing = false;
        typedCode = "";
        notice = "";
        initGui();
    }

    private void disconnect() {
        if (!confirmDisconnect) {
            confirmDisconnect = true;
            notice = returnsToEveryWorldCode()
                    ? "This world will sync with your every-world code instead. Press Confirm."
                    : "Your trees stay here and on other devices. Press Confirm.";
        } else {
            boolean fallsBack = returnsToEveryWorldCode();
            confirmDisconnect = false;
            worlds.disconnect();
            notice = fallsBack ? "This world now uses your every-world code." : "Disconnected.";
        }
        initGui();
    }

    private void openWebsite() {
        String address = RecipeTreeSyncClient.origin() + "/link?code=" + shown.code();
        try {
            // The same route Minecraft 1.12.2 uses for chat links, with LWJGL's opener as fallback.
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
                Desktop.getDesktop().browse(new URI(address));
            } else {
                Sys.openURL(address);
            }
            notice = "Press Connect on the page that opens.";
        } catch (Exception error) {
            JeiExportMod.LOGGER.warn("[jeiexport] Could not open the Recipe Tree website", error);
            notice = "Could not open a browser. Copy the code instead.";
        }
    }

    /** Everything the choice of buttons depends on. */
    private String layoutKey() {
        RecipeTreeSync sync = worlds.active();
        return worlds.connecting() + "|" + sync.attached() + "|" + sync.linked() + "|" + sync.status().code();
    }

    @Override
    public void updateScreen() {
        if (codeField != null) codeField.updateCursorCounter();
        RecipeTreeSync active = worlds.active();
        if (active.linked() && reportedLink != active.linkId()) {
            // Waiting until this screen closes would leave a device that types the code now empty.
            reportedLink = active.linkId();
            reportTrees.run();
        }
        String code = shown.code();
        shown = worlds.active().status();
        if (layout.equals(layoutKey())) return;
        if (shown.code() != null && !shown.code().equals(code)) finishChoosing();
        else initGui();
    }

    @Override
    public void drawScreen(int mouseX, int mouseY, float partialTicks) {
        drawDefaultBackground();
        Gui.drawRect(left, top, left + panelWidth, top + panelHeight, 0xf0181a1b);
        Gui.drawRect(left, top, left + panelWidth, top + 2, 0xff69a847);
        fontRenderer.drawString("Sync world", left + 14, top + 12, 0xffffffff);
        if (picking()) drawPicking(); else drawConnected();
        super.drawScreen(mouseX, mouseY, partialTicks);
    }

    private void drawPicking() {
        paragraph("Trees you build here appear on the website and in the app, and trees from there "
                + "appear in History here. Make a code, then type it under Sync world on the other device. "
                + "No account needed.", top + 30, TEXT);
        String problem = worlds.connecting() ? "Connecting…" : worlds.message();
        if (problem == null) problem = notice;
        paragraph(problem, top + panelHeight - 104, worlds.connecting() ? GOOD : WARNING);
        if (codeField == null) return;
        codeField.drawTextBox();
        if (codeField.getText().isEmpty() && !codeField.isFocused()) {
            fontRenderer.drawString("Or type a code", codeField.x + 4, codeField.y + 5, 0xff808080);
        }
    }

    private void drawConnected() {
        line(heading(), top + 30, 0xffffffff);
        int y = top + 42;
        if (shown.code() != null) {
            GlStateManager.pushMatrix();
            GlStateManager.translate(left + 14, y + 2, 0);
            GlStateManager.scale(2.0F, 2.0F, 1.0F);
            fontRenderer.drawString(shown.code(), 0, 0, 0xffffffff);
            GlStateManager.popMatrix();
            y += 24;
        }
        line(worlds.connecting() ? "Connecting…" : statusLine(), y, GOOD);
        String problem = worlds.message() != null ? worlds.message() : shown.message();
        if (!notice.isEmpty()) paragraph(notice, y + 14, GOOD);
        else if (problem != null) paragraph(problem, y + 14, WARNING);
        if (shown.code() != null && panelHeight >= 190) {
            paragraph("Type this code under Sync world on the website or in the app. "
                    + "Anyone with it can see and change these trees.", y + 38, TEXT);
        }
    }

    private String heading() {
        if (shown.code() == null) {
            return "Linked to " + (shown.accountName() == null ? "your account" : shown.accountName());
        }
        return shown.worldName() == null ? "Code for every world of this pack"
                : "Code for this world only: " + shown.worldName();
    }

    private void line(String text, int y, int color) {
        fontRenderer.drawString(fontRenderer.trimStringToWidth(text, panelWidth - 28), left + 14, y, color);
    }

    private void paragraph(String text, int y, int color) {
        fontRenderer.drawSplitString(text, left + 14, y, panelWidth - 28, color);
    }

    private String statusLine() {
        String trees = shown.accountTrees() + (shown.accountTrees() == 1 ? " tree" : " trees");
        switch (shown.phase()) {
            case SYNCING:
                return "Syncing… · " + trees;
            case OFFLINE:
                return "Offline · " + shown.pending() + " waiting to upload";
            case ERROR:
                return "Sync needs attention";
            default:
                return shown.pending() > 0
                        ? shown.pending() + " waiting to upload · " + trees
                        : shown.lastSyncedAtMillis() == 0 ? trees : "Up to date · " + trees;
        }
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
            if (keyCode == Keyboard.KEY_RETURN && !worlds.connecting()) {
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
