package com.recipetree.jeiexport;

import net.minecraft.ChatFormatting;
import net.minecraft.Util;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/** Creates, enters and shows the code that keeps trees here in step with the website and the app. */
final class RecipeTreeSyncScreen extends Screen {
    private static final int TEXT = 0xffc5d0c1;
    private static final int GOOD = 0xffb8d7aa;
    private static final int WARNING = 0xffe0b36a;

    private final Screen parent;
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
    private int left;
    private int top;
    private int panelWidth;
    private int panelHeight;

    RecipeTreeSyncScreen(Screen parent, Runnable reportTrees) {
        super(Component.literal("Sync world"));
        this.parent = parent;
        this.reportTrees = reportTrees;
    }

    @Override
    protected void init() {
        shown = worlds.active().status();
        layout = layoutKey();
        panelWidth = Math.min(430, Math.max(220, width - 24));
        panelHeight = Math.min(210, Math.max(150, height - 24));
        left = (width - panelWidth) / 2;
        top = (height - panelHeight) / 2;
        if (picking()) addPickingButtons(); else addConnectedButtons();
        button("Done", left + panelWidth - 74, top + panelHeight - 26, 60, this::onClose);
    }

    private boolean picking() {
        return choosing || !worlds.active().attached();
    }

    private Button button(String label, int x, int y, int buttonWidth, Runnable action) {
        return addRenderableWidget(Button.builder(Component.literal(label), pressed -> action.run())
                .bounds(x, y, buttonWidth, 20).build());
    }

    private void addPickingButtons() {
        boolean ready = !worlds.connecting();
        int half = (panelWidth - 34) / 2;
        int y = top + panelHeight - 78;
        if (returnsToEveryWorldCode()) {
            button("Use the every-world code", left + 14, y, half, () -> {
                worlds.disconnect();
                finishChoosing();
            }).active = ready;
        } else {
            button("New code: every world", left + 14, y, half, () -> start(null)).active = ready;
        }
        button("New code: this world only", left + 20 + half, y, half,
                () -> start(RecipeTreeSyncClient.worldName())).active = ready;
        EditBox code = new EditBox(font, left + 15, y + 27, half - 2, 18, Component.literal("Sync code"));
        code.setMaxLength(16);
        code.setHint(Component.literal("Or type a code").withStyle(ChatFormatting.DARK_GRAY));
        code.setValue(typedCode);
        code.setResponder(value -> typedCode = value);
        addRenderableWidget(code);
        button("Connect", left + 20 + half, y + 26, 80, () -> {
            begin();
            worlds.join(typedCode, RecipeTreeSyncClient.deviceName());
            rebuildWidgets();
        }).active = ready;
        if (worlds.active().attached()) button("Back", left + 14, y + 52, 60, this::finishChoosing);
    }

    /** This world has its own code and the install also has one for every world to go back to. */
    private boolean returnsToEveryWorldCode() {
        return worlds.worldHasOwnCode() && worlds.hasCodeForEveryWorld();
    }

    private void addConnectedButtons() {
        int third = (panelWidth - 40) / 3;
        int y = top + panelHeight - 50;
        int x = left + 14;
        if (shown.code() != null) {
            button("Copy code", x, y, third, () -> {
                minecraft.keyboardHandler.setClipboard(shown.code());
                notice = "Code copied.";
            });
            button("Open website", x + third + 6, y, third, this::openWebsite);
        }
        if (worlds.active().linked()) {
            button("Sync now", x + (third + 6) * 2, y, third, () -> {
                worlds.active().requestSync();
                notice = "";
            });
        } else {
            button("Reconnect", x + (third + 6) * 2, y, third, () -> {
                begin();
                worlds.join(shown.code(), RecipeTreeSyncClient.deviceName());
                rebuildWidgets();
            }).active = !worlds.connecting();
        }
        button("Change code", x, y + 24, third, () -> {
            choosing = true;
            confirmDisconnect = false;
            notice = "";
            rebuildWidgets();
        });
        button(confirmDisconnect ? "Confirm" : "Disconnect", x + third + 6, y + 24, third, this::disconnect);
    }

    private void start(String worldName) {
        begin();
        worlds.create(worldName, RecipeTreeSyncClient.deviceName());
        rebuildWidgets();
    }

    private void begin() {
        notice = "";
        confirmDisconnect = false;
    }

    private void finishChoosing() {
        choosing = false;
        typedCode = "";
        notice = "";
        rebuildWidgets();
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
        rebuildWidgets();
    }

    private void openWebsite() {
        try {
            Util.getPlatform().openUri(RecipeTreeSyncClient.origin() + "/link?code=" + shown.code());
            notice = "Press Connect on the page that opens.";
        } catch (RuntimeException error) {
            JeiExportMod.LOGGER.warn("Could not open the Recipe Tree website", error);
            notice = "Could not open a browser. Copy the code instead.";
        }
    }

    /** Everything the choice of buttons depends on. */
    private String layoutKey() {
        RecipeTreeSync sync = worlds.active();
        return worlds.connecting() + "|" + sync.attached() + "|" + sync.linked() + "|" + sync.status().code();
    }

    @Override
    public void tick() {
        super.tick();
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
        else rebuildWidgets();
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        renderTransparentBackground(graphics);
        graphics.fill(left, top, left + panelWidth, top + panelHeight, 0xf0181a1b);
        graphics.fill(left, top, left + panelWidth, top + 2, 0xff69a847);
        graphics.drawString(font, title, left + 14, top + 12, 0xffffffff, false);
        if (picking()) renderPicking(graphics); else renderConnected(graphics);
        for (var widget : renderables) widget.render(graphics, mouseX, mouseY, partialTick);
    }

    private void renderPicking(GuiGraphics graphics) {
        paragraph(graphics, "Trees you build here appear on the website and in the app, and trees from there "
                + "appear in History here. Make a code, then type it under Sync world on the other device. "
                + "No account needed.", top + 30, TEXT);
        String problem = worlds.connecting() ? "Connecting…" : worlds.message();
        if (problem == null) problem = notice;
        paragraph(graphics, problem, top + panelHeight - 104, worlds.connecting() ? GOOD : WARNING);
    }

    private void renderConnected(GuiGraphics graphics) {
        line(graphics, heading(), top + 30, 0xffffffff);
        int y = top + 42;
        if (shown.code() != null) {
            graphics.pose().pushPose();
            graphics.pose().translate(left + 14, y + 2, 0);
            graphics.pose().scale(2.0f, 2.0f, 1.0f);
            graphics.drawString(font, shown.code(), 0, 0, 0xffffffff, false);
            graphics.pose().popPose();
            y += 24;
        }
        line(graphics, worlds.connecting() ? "Connecting…" : statusLine(), y, GOOD);
        String problem = worlds.message() != null ? worlds.message() : shown.message();
        if (!notice.isEmpty()) paragraph(graphics, notice, y + 14, GOOD);
        else if (problem != null) paragraph(graphics, problem, y + 14, WARNING);
        if (shown.code() != null && panelHeight >= 190) {
            paragraph(graphics, "Type this code under Sync world on the website or in the app. "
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

    private void line(GuiGraphics graphics, String text, int y, int color) {
        graphics.drawString(font, font.plainSubstrByWidth(text, panelWidth - 28), left + 14, y, color, false);
    }

    private void paragraph(GuiGraphics graphics, String text, int y, int color) {
        graphics.drawWordWrap(font, Component.literal(text), left + 14, y, panelWidth - 28, color);
    }

    private String statusLine() {
        String trees = shown.accountTrees() + (shown.accountTrees() == 1 ? " tree" : " trees");
        return switch (shown.phase()) {
            case SYNCING -> "Syncing… · " + trees;
            case OFFLINE -> "Offline · " + shown.pending() + " waiting to upload";
            case ERROR -> "Sync needs attention";
            default -> shown.pending() > 0
                    ? shown.pending() + " waiting to upload · " + trees
                    : shown.lastSyncedAtMillis() == 0 ? trees : "Up to date · " + trees;
        };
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
