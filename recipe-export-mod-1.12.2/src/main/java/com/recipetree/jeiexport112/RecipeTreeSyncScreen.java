package com.recipetree.jeiexport112;

import net.minecraft.client.gui.Gui;
import net.minecraft.client.gui.GuiButton;
import net.minecraft.client.gui.GuiScreen;
import net.minecraft.client.renderer.GlStateManager;
import org.lwjgl.Sys;
import org.lwjgl.input.Keyboard;

import java.awt.Desktop;
import java.io.IOException;
import java.net.URI;

/** Links this install to a Recipe Tree account and shows how its tree sync is doing. */
final class RecipeTreeSyncScreen extends GuiScreen {
    private static final int BUTTON_OPEN_LINK = 801;
    private static final int BUTTON_COPY_ADDRESS = 802;
    private static final int BUTTON_CANCEL = 803;
    private static final int BUTTON_SYNC_NOW = 804;
    private static final int BUTTON_UNLINK = 805;
    private static final int BUTTON_LINK = 806;
    private static final int BUTTON_DONE = 807;

    private final GuiScreen parent;
    private final RecipeTreeSync sync = RecipeTreeSyncClient.get();
    private RecipeTreeSync.Status shown;
    private boolean confirmUnlink;
    private String notice = "";
    private int left;
    private int top;
    private int panelWidth;
    private int panelHeight;

    RecipeTreeSyncScreen(GuiScreen parent) {
        this.parent = parent;
    }

    @Override
    public void initGui() {
        buttonList.clear();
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
                buttonList.add(new GuiButton(BUTTON_OPEN_LINK, x, y, action, 20, "Open link page"));
                x += action + 6;
                buttonList.add(new GuiButton(BUTTON_COPY_ADDRESS, x, y, action, 20, "Copy address"));
                x += action + 6;
            }
            buttonList.add(new GuiButton(BUTTON_CANCEL, x, y, 60, 20, "Cancel"));
        } else if (sync.linked()) {
            buttonList.add(new GuiButton(BUTTON_SYNC_NOW, x, y, action, 20, "Sync now"));
            x += action + 6;
            buttonList.add(new GuiButton(BUTTON_UNLINK, x, y, action, 20,
                    confirmUnlink ? "Confirm unlink" : "Unlink this install"));
        } else {
            buttonList.add(new GuiButton(BUTTON_LINK, x, y, action, 20, "Link account"));
        }
        buttonList.add(new GuiButton(BUTTON_DONE, left + panelWidth - 74, y, 60, 20, "Done"));
    }

    @Override
    protected void actionPerformed(GuiButton button) throws IOException {
        switch (button.id) {
            case BUTTON_OPEN_LINK:
                openLinkPage();
                break;
            case BUTTON_COPY_ADDRESS:
                if (shown.link() != null) {
                    setClipboardString(shown.link().verificationUrl());
                    notice = "Address copied. Open it in a browser where you are signed in.";
                }
                break;
            case BUTTON_CANCEL:
                sync.cancelLink();
                initGui();
                break;
            case BUTTON_SYNC_NOW:
                sync.requestSync();
                notice = "";
                break;
            case BUTTON_UNLINK:
                if (!confirmUnlink) {
                    confirmUnlink = true;
                    notice = "Unlinking keeps your trees here and on the account. Press again to confirm.";
                } else {
                    confirmUnlink = false;
                    sync.unlink();
                    notice = "Unlinked. You can also remove this install under Account on the website.";
                }
                initGui();
                break;
            case BUTTON_LINK:
                notice = "";
                sync.startLink(RecipeTreeSyncClient.deviceName());
                initGui();
                break;
            case BUTTON_DONE:
                close();
                break;
            default:
                break;
        }
    }

    private void openLinkPage() {
        if (shown.link() == null) return;
        String address = shown.link().verificationUrl();
        try {
            // The same route Minecraft 1.12.2 uses for chat links, with LWJGL's opener as fallback.
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
                Desktop.getDesktop().browse(new URI(address));
            } else {
                Sys.openURL(address);
            }
            notice = "Approve the code in your browser. This screen updates by itself.";
        } catch (Exception error) {
            JeiExportMod.LOGGER.warn("[jeiexport] Could not open the Recipe Tree link page", error);
            notice = "Could not open a browser. Use Copy address instead.";
        }
    }

    @Override
    public void updateScreen() {
        RecipeTreeSync.Status current = sync.status();
        boolean layoutChanged = current.linking() != shown.linking()
                || (current.link() == null) != (shown.link() == null)
                || (current.phase() == RecipeTreeSync.Phase.UNLINKED)
                        != (shown.phase() == RecipeTreeSync.Phase.UNLINKED);
        shown = current;
        if (layoutChanged) initGui();
    }

    @Override
    public void drawScreen(int mouseX, int mouseY, float partialTicks) {
        drawDefaultBackground();
        Gui.drawRect(left, top, left + panelWidth, top + panelHeight, 0xf0181a1b);
        Gui.drawRect(left, top, left + panelWidth, top + 2, 0xff69a847);
        fontRenderer.drawString("Account sync", left + 14, top + 12, 0xffffffff);
        int textWidth = panelWidth - 28;
        int y = top + 32;
        if (shown.linking() && shown.link() != null) {
            fontRenderer.drawString("Your link code", left + 14, y, 0xffc5d0c1);
            GlStateManager.pushMatrix();
            GlStateManager.translate(left + 14, y + 14, 0);
            GlStateManager.scale(2.0F, 2.0F, 1.0F);
            fontRenderer.drawString(shown.link().userCode(), 0, 0, 0xffffffff);
            GlStateManager.popMatrix();
            fontRenderer.drawSplitString(
                    "Open the link page, sign in to your Recipe Tree account and confirm this code. "
                            + "Only approve a code you started yourself. " + shown.linkMessage(),
                    left + 14, y + 40, textWidth, 0xffc5d0c1);
        } else if (shown.phase() == RecipeTreeSync.Phase.UNLINKED) {
            fontRenderer.drawSplitString(
                    "Link this install to your Recipe Tree account and the trees you build here appear on "
                            + "the website and the mobile app, and trees you build there appear in History here. "
                            + "No password is typed in game: you approve a short code on the website.",
                    left + 14, y, textWidth, 0xffc5d0c1);
            if (shown.linkMessage() != null) {
                fontRenderer.drawSplitString(shown.linkMessage(), left + 14, y + 62, textWidth, 0xffe0b36a);
            }
        } else {
            String account = shown.accountName() == null ? "your account" : shown.accountName();
            fontRenderer.drawString(fontRenderer.trimStringToWidth("Linked to " + account, textWidth),
                    left + 14, y, 0xffffffff);
            fontRenderer.drawString(fontRenderer.trimStringToWidth(statusLine(), textWidth),
                    left + 14, y + 14, 0xffb8d7aa);
            if (shown.message() != null) {
                fontRenderer.drawSplitString(shown.message(), left + 14, y + 30, textWidth, 0xffe0b36a);
            }
            fontRenderer.drawSplitString(
                    "Trees from your account are added to History in every world of this pack. "
                            + "Edit the same tree on two devices at once and both versions are kept.",
                    left + 14, y + 62, textWidth, 0xffc5d0c1);
        }
        if (!notice.isEmpty()) {
            fontRenderer.drawSplitString(notice, left + 14, top + panelHeight - 54, textWidth, 0xffb8d7aa);
        }
        super.drawScreen(mouseX, mouseY, partialTicks);
    }

    private String statusLine() {
        String trees = shown.accountTrees() + (shown.accountTrees() == 1 ? " tree" : " trees") + " for this pack";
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
    protected void keyTyped(char typedChar, int keyCode) throws IOException {
        if (keyCode == Keyboard.KEY_ESCAPE) {
            close();
            return;
        }
        super.keyTyped(typedChar, keyCode);
    }

    /** A link in progress keeps waiting in the background, so the player can leave for the browser. */
    private void close() {
        mc.displayGuiScreen(parent);
    }

    @Override
    public boolean doesGuiPauseGame() {
        return false;
    }
}
