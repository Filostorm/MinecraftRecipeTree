package com.recipetree.jeiexport;

import net.minecraft.Util;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/** Links this install to a Recipe Tree account and shows how its tree sync is doing. */
final class RecipeTreeSyncScreen extends Screen {
    private final Screen parent;
    private final RecipeTreeSync sync = RecipeTreeSyncClient.get();
    private RecipeTreeSync.Status shown;
    private boolean confirmUnlink;
    private String notice = "";
    private int left;
    private int top;
    private int panelWidth;
    private int panelHeight;

    RecipeTreeSyncScreen(Screen parent) {
        super(Component.literal("Account sync"));
        this.parent = parent;
    }

    @Override
    protected void init() {
        shown = sync.status();
        panelWidth = Math.min(430, Math.max(220, width - 24));
        panelHeight = Math.min(220, Math.max(150, height - 24));
        left = (width - panelWidth) / 2;
        top = (height - panelHeight) / 2;
        int y = top + panelHeight - 28;
        int action = Math.min(130, (panelWidth - 40) / 3);
        int x = left + 14;
        if (shown.linking()) {
            if (shown.link() != null) {
                addRenderableWidget(Button.builder(Component.literal("Open link page"), button -> openLinkPage())
                        .bounds(x, y, action, 20).build());
                x += action + 6;
                addRenderableWidget(Button.builder(Component.literal("Copy address"), button -> {
                    minecraft.keyboardHandler.setClipboard(shown.link().verificationUrl());
                    notice = "Address copied. Open it in a browser where you are signed in.";
                }).bounds(x, y, action, 20).build());
                x += action + 6;
            }
            addRenderableWidget(Button.builder(Component.literal("Cancel"), button -> {
                sync.cancelLink();
                rebuildWidgets();
            }).bounds(x, y, 60, 20).build());
        } else if (sync.linked()) {
            addRenderableWidget(Button.builder(Component.literal("Sync now"), button -> {
                sync.requestSync();
                notice = "";
            }).bounds(x, y, action, 20).build());
            x += action + 6;
            addRenderableWidget(Button.builder(
                    Component.literal(confirmUnlink ? "Confirm unlink" : "Unlink this install"), button -> {
                        if (!confirmUnlink) {
                            confirmUnlink = true;
                            notice = "Unlinking keeps your trees here and on the account. Press again to confirm.";
                        } else {
                            confirmUnlink = false;
                            sync.unlink();
                            notice = "Unlinked. You can also remove this install under Account on the website.";
                        }
                        rebuildWidgets();
                    }).bounds(x, y, action, 20).build());
        } else {
            addRenderableWidget(Button.builder(Component.literal("Link account"), button -> {
                notice = "";
                sync.startLink(RecipeTreeSyncClient.deviceName());
                rebuildWidgets();
            }).bounds(x, y, action, 20).build());
        }
        addRenderableWidget(Button.builder(Component.literal("Done"), button -> onClose())
                .bounds(left + panelWidth - 74, y, 60, 20).build());
    }

    private void openLinkPage() {
        try {
            Util.getPlatform().openUri(shown.link().verificationUrl());
            notice = "Approve the code in your browser. This screen updates by itself.";
        } catch (RuntimeException error) {
            JeiExportMod.LOGGER.warn("Could not open the Recipe Tree link page", error);
            notice = "Could not open a browser. Use Copy address instead.";
        }
    }

    @Override
    public void tick() {
        super.tick();
        RecipeTreeSync.Status current = sync.status();
        boolean layoutChanged = current.linking() != shown.linking()
                || (current.link() == null) != (shown.link() == null)
                || (current.phase() == RecipeTreeSync.Phase.UNLINKED) != (shown.phase() == RecipeTreeSync.Phase.UNLINKED);
        shown = current;
        if (layoutChanged) rebuildWidgets();
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        renderTransparentBackground(graphics);
        graphics.fill(left, top, left + panelWidth, top + panelHeight, 0xf0181a1b);
        graphics.fill(left, top, left + panelWidth, top + 2, 0xff69a847);
        graphics.drawString(font, title, left + 14, top + 12, 0xffffffff, false);
        int textWidth = panelWidth - 28;
        int y = top + 32;
        if (shown.linking() && shown.link() != null) {
            graphics.drawString(font, "Your link code", left + 14, y, 0xffc5d0c1, false);
            graphics.pose().pushPose();
            graphics.pose().translate(left + 14, y + 14, 0);
            graphics.pose().scale(2.0f, 2.0f, 1.0f);
            graphics.drawString(font, shown.link().userCode(), 0, 0, 0xffffffff, false);
            graphics.pose().popPose();
            graphics.drawWordWrap(font, Component.literal(
                    "Open the link page, sign in to your Recipe Tree account and confirm this code. "
                            + "Only approve a code you started yourself. " + shown.linkMessage()),
                    left + 14, y + 40, textWidth, 0xffc5d0c1);
        } else if (shown.phase() == RecipeTreeSync.Phase.UNLINKED) {
            graphics.drawWordWrap(font, Component.literal(
                    "Link this install to your Recipe Tree account and the trees you build here appear on "
                            + "the website and the mobile app, and trees you build there appear in History here. "
                            + "No password is typed in game: you approve a short code on the website."),
                    left + 14, y, textWidth, 0xffc5d0c1);
            if (shown.linkMessage() != null) {
                graphics.drawWordWrap(font, Component.literal(shown.linkMessage()),
                        left + 14, y + 62, textWidth, 0xffe0b36a);
            }
        } else {
            String account = shown.accountName() == null ? "your account" : shown.accountName();
            graphics.drawString(font, font.plainSubstrByWidth("Linked to " + account, textWidth),
                    left + 14, y, 0xffffffff, false);
            graphics.drawString(font, font.plainSubstrByWidth(statusLine(), textWidth),
                    left + 14, y + 14, 0xffb8d7aa, false);
            if (shown.message() != null) {
                graphics.drawWordWrap(font, Component.literal(shown.message()),
                        left + 14, y + 30, textWidth, 0xffe0b36a);
            }
            graphics.drawWordWrap(font, Component.literal(
                    "Trees from your account are added to History in every world of this pack. "
                            + "Edit the same tree on two devices at once and both versions are kept."),
                    left + 14, y + 62, textWidth, 0xffc5d0c1);
        }
        if (!notice.isEmpty()) {
            graphics.drawWordWrap(font, Component.literal(notice),
                    left + 14, top + panelHeight - 54, textWidth, 0xffb8d7aa);
        }
        for (var widget : renderables) widget.render(graphics, mouseX, mouseY, partialTick);
    }

    private String statusLine() {
        String trees = shown.accountTrees() + (shown.accountTrees() == 1 ? " tree" : " trees") + " for this pack";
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
        // A link in progress keeps waiting in the background, so the player can leave this screen
        // for the browser and come back.
        minecraft.setScreen(parent);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
