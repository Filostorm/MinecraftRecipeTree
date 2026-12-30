package com.recipetree.jeiexport;

import static com.recipetree.text.RecipeTreeText.duration;
import static com.recipetree.text.RecipeTreeText.text;

import mezz.jei.api.runtime.IJeiRuntime;
import net.minecraft.ChatFormatting;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.HoverEvent;
import net.minecraft.network.chat.MutableComponent;
import org.jetbrains.annotations.Nullable;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.EnumSet;
import java.util.Locale;

/**
 * Tick-driven export state machine. All rendering happens on the render thread in
 * time-budgeted slices each client tick, so the game stays responsive even when a
 * modpack has six figures of recipes. PNG encoding happens on the IO pool.
 */
public final class ExportJob {
    public enum Phase {ITEMS, RECIPES, EMC, MOBS, BLOCK_DROPS, TRADES}

    /**
     * Cooperative render-thread budget. Volatile so /jeiexport speed takes effect
     * on the next tick even while an export is running.
     */
    private static volatile int speed = initialSpeed();

    @Nullable
    private static ExportJob current;
    private static boolean lastFinished;

    private final ExportContext ctx;
    private final Deque<Phase> remaining;
    @Nullable
    private final IJeiRuntime runtime;
    @Nullable
    private PhaseRunner runner;
    private boolean cancelled;
    private boolean cancellationPrepared;
    private boolean contextClosed;
    private final long startedAtMillis = System.currentTimeMillis();

    public interface PhaseRunner {
        /** Performs one unit of work. @return true when the phase is finished. */
        boolean step() throws Exception;

        String label();

        int done();

        int total();

        default void close() throws IOException {
        }
    }

    private ExportJob(@Nullable IJeiRuntime runtime, EnumSet<Phase> phases, ExportContext ctx) {
        this.runtime = runtime;
        this.ctx = ctx;
        // EnumSet iterates in declaration order: ITEMS, RECIPES, MOBS.
        this.remaining = new ArrayDeque<>(phases);
    }

    public static synchronized void start(@Nullable IJeiRuntime runtime, EnumSet<Phase> phases, int iconScale) throws IOException {
        start(runtime, phases, iconScale, false);
    }

    public static synchronized void start(
            @Nullable IJeiRuntime runtime,
            EnumSet<Phase> phases,
            int iconScale,
            boolean forceRebuild) throws IOException {
        if (current != null) {
            throw new IllegalStateException("An export is already running");
        }
        if (phases.isEmpty()) {
            throw new IllegalArgumentException("At least one export phase is required");
        }
        if (iconScale < 1 || iconScale > 16) {
            throw new IllegalArgumentException("iconScale must be between 1 and 16");
        }
        var gameDirectory = Minecraft.getInstance().gameDirectory.toPath();
        PackIdentity packIdentity = PackIdentityResolver.resolve(gameDirectory);
        ExportContext ctx = new ExportContext(
                gameDirectory.resolve("jei-exports"), iconScale, packIdentity, forceRebuild);
        current = new ExportJob(runtime, phases, ctx);
        lastFinished = false;
    }

    @Nullable
    public static ExportJob current() {
        return current;
    }

    /** True when the last export this session was saved in full. */
    static boolean lastFinished() {
        return lastFinished;
    }

    public static boolean cancel() {
        ExportJob job = current;
        if (job == null) {
            return false;
        }
        job.cancelled = true;
        return true;
    }

    /** Immediate cleanup (e.g. when leaving the world). Must run on the render thread. */
    public static synchronized void abortNow() {
        ExportJob job = current;
        if (job != null) {
            try {
                job.finish(true);
            } catch (Exception e) {
                JeiExportMod.LOGGER.error("Failed to clean up export", e);
                current = null;
            }
        }
    }

    public String statusLine() {
        PhaseRunner r = this.runner;
        if (r == null) {
            return text("export.getting_ready", "n", speed, "label", ExportPacing.label(speed));
        }
        return text("export.progress",
                "section", friendlyProgressLabel(r.label()),
                "done", number(r.done()),
                "total", number(r.total()),
                "n", speed,
                "reuse", ctx.incrementalStatus());
    }

    public static int speed() {
        return speed;
    }

    public static void setSpeed(int newSpeed) {
        ExportPacing.requireValidSpeed(newSpeed);
        speed = newSpeed;
        JeiExportMod.LOGGER.info(
                "[jeiexport] Export speed set to {} ({}, {} ms render-thread slices)",
                newSpeed,
                ExportPacing.label(newSpeed),
                ExportPacing.sliceBudgetMillis(newSpeed));
    }

    private static int initialSpeed() {
        String configured = System.getProperty(ExportPacing.SPEED_PROPERTY);
        try {
            return ExportPacing.parseSpeed(configured);
        } catch (IllegalArgumentException error) {
            JeiExportMod.LOGGER.error(
                    "[jeiexport] Invalid -D{}={}; using the explicit default speed {} ({})",
                    ExportPacing.SPEED_PROPERTY,
                    configured,
                    ExportPacing.DEFAULT_SPEED,
                    ExportPacing.label(ExportPacing.DEFAULT_SPEED),
                    error);
            return ExportPacing.DEFAULT_SPEED;
        }
    }

    public void tick() {
        long start = System.nanoTime();
        long sliceBudgetNanos = ExportPacing.sliceBudgetNanos(speed);
        try {
            if (cancelled) {
                if (!cancellationPrepared) {
                    remaining.clear();
                    if (runner != null) {
                        runner.close();
                        runner = null;
                    }
                    cancellationPrepared = true;
                }
                if (ctx.pendingWrites.get() > 0) {
                    overlay(text("export.stopping_pictures", "n", ctx.pendingWrites.get()));
                    return;
                }
                finish(true);
                return;
            }
            while (System.nanoTime() - start < sliceBudgetNanos) {
                if (ctx.pendingWrites.get() >= ExportContext.MAX_PENDING_IMAGE_WRITES) {
                    overlay(text("export.saving_pictures", "n", ctx.pendingWrites.get()));
                    return;
                }
                if (runner == null) {
                    Phase next = remaining.poll();
                    if (next == null) {
                        // Let async PNG writes drain before declaring victory.
                        if (ctx.pendingWrites.get() > 0) {
                            overlay(text("export.finishing_pictures", "n", ctx.pendingWrites.get()));
                            return;
                        }
                        finish(false);
                        return;
                    }
                    runner = createRunner(next);
                }
                if (runner.step()) {
                    runner.close();
                    chat(text("export.section_done",
                            "section", friendlySectionName(runner.label()), "n", number(runner.done())), ChatFormatting.GREEN);
                    runner = null;
                }
            }
            overlay(statusLine());
        } catch (Throwable t) {
            JeiExportMod.LOGGER.error("JEI export failed", t);
            chat(text("export.failed"), ChatFormatting.RED);
            try {
                finish(true);
            } catch (Exception e) {
                JeiExportMod.LOGGER.error("Cleanup after failure also failed", e);
                current = null;
            }
        }
    }

    private PhaseRunner createRunner(Phase phase) throws IOException {
        return switch (phase) {
            case ITEMS -> new ItemExporter(ctx, requireRuntime());
            case RECIPES -> new RecipeExporter(ctx, requireRuntime());
            case EMC -> new ProjectEEmcExporter(ctx, requireRuntime());
            case MOBS -> new MobExporter(ctx);
            case BLOCK_DROPS -> new BlockDropsExporter(ctx);
            case TRADES -> new TradeExporter(ctx, requireRuntime());
        };
    }

    private IJeiRuntime requireRuntime() {
        if (runtime == null) {
            throw new IllegalStateException("JEI runtime is not available");
        }
        return runtime;
    }

    private void finish(boolean aborted) throws IOException {
        if (runner != null) {
            try {
                runner.close();
            } catch (Exception e) {
                JeiExportMod.LOGGER.error("Failed to close phase runner", e);
            }
            runner = null;
        }
        int items = ctx.catalogCount();
        int recipes = ctx.recipeCount;
        int categories = ctx.categoryCount;
        int mobs = ctx.mobCount;
        int failures = ctx.failures.size();
        if (!contextClosed) {
            ctx.finishAndClose(aborted, System.currentTimeMillis() - startedAtMillis);
            contextClosed = true;
        }
        if (!aborted) {
            ctx.publishCompletedSnapshot();
        }
        current = null;
        lastFinished = !aborted;
        long elapsedMillis = System.currentTimeMillis() - startedAtMillis;
        String reuseSummary = ctx.previous == null
                ? text("export.fresh")
                : text("export.reused", "n", number(ctx.reusedTotal()));
        String summary = aborted
                ? text("export.stopped", "time", duration(elapsedMillis), "folder", "")
                : text("export.finished",
                "time", duration(elapsedMillis),
                "items", number(items),
                "recipes", number(recipes),
                "reuse", reuseSummary,
                "notes", failures > 0 ? text("export.notes", "n", number(failures)) : "",
                "folder", "");
        JeiExportMod.LOGGER.info(
                "[jeiexport] Export totals: aborted={} durationMs={} items={} recipes={} categories={} mobs={} failures={} reused={} deduplicatedRecipeImages={}",
                aborted,
                elapsedMillis,
                items,
                recipes,
                categories,
                mobs,
                failures,
                ctx.reusedTotal(),
                ctx.deduplicatedRecipeImages);
        chatWithOutputPath(
                summary,
                aborted ? ctx.root : ctx.finalRoot,
                aborted ? ChatFormatting.YELLOW : ChatFormatting.GREEN);
        if (!aborted && ctx.deltaArchive != null) {
            chatWithOutputPath(
                    text("export.update_zip",
                            "n", number(ctx.deltaArchive.changedFiles()), "folder", ""),
                    ctx.deltaArchive.path(),
                    ChatFormatting.AQUA);
        }
        if (!aborted) {
            try {
                if (AutomationOptions.exitOnCompleteEnabled()) {
                    JeiExportMod.LOGGER.info("[jeiexport] Export completed; closing Minecraft as requested");
                    Minecraft minecraft = Minecraft.getInstance();
                    minecraft.execute(minecraft::stop);
                }
            } catch (IllegalArgumentException e) {
                JeiExportMod.LOGGER.error("[jeiexport] Invalid automation option; Minecraft will remain open", e);
            }
        }
    }

    private static void overlay(String message) {
        Minecraft.getInstance().gui.setOverlayMessage(
                Component.literal(text("export.chat", "message", message)), false);
    }

    private static String friendlyProgressLabel(String label) {
        return switch (label) {
            case "items" -> text("export.checking_items");
            case "recipes" -> text("export.checking_recipes");
            case "EMC sources" -> text("export.checking_emc");
            case "mobs" -> text("export.checking_mobs");
            case "block drops" -> text("export.checking_drops");
            case "trades" -> text("export.checking_trades");
            default -> text("export.checking_other");
        };
    }

    private static String friendlySectionName(String label) {
        return switch (label) {
            case "items" -> text("export.section_items");
            case "recipes" -> text("export.section_recipes");
            case "EMC sources" -> text("export.section_emc");
            case "mobs" -> text("export.section_mobs");
            case "block drops" -> text("export.section_drops");
            case "trades" -> text("export.section_trades");
            default -> text("export.section_other");
        };
    }

    private static String number(long amount) {
        return String.format(Locale.ROOT, "%,d", amount);
    }

    static void chat(String message, ChatFormatting color) {
        var player = Minecraft.getInstance().player;
        if (player != null) {
            player.displayClientMessage(Component.literal(text("export.chat", "message", message)).withStyle(color), false);
        }
        JeiExportMod.LOGGER.info("[jeiexport] {}", message);
    }

    static MutableComponent outputPathComponent(String summary, Path outputPath, ChatFormatting color) {
        String absolutePath = outputPath.toAbsolutePath().normalize().toString();
        MutableComponent message = Component.literal(text("export.chat", "message", summary)).withStyle(color);
        return message.append(Component.literal(absolutePath).withStyle(style -> style
                .withColor(ChatFormatting.AQUA)
                .withUnderlined(true)
                .withClickEvent(new ClickEvent(ClickEvent.Action.OPEN_FILE, absolutePath))
                .withHoverEvent(new HoverEvent(
                        HoverEvent.Action.SHOW_TEXT,
                        Component.literal(text("export.open_folder"))))));
    }

    private static void chatWithOutputPath(String summary, Path outputPath, ChatFormatting color) {
        String absolutePath = outputPath.toAbsolutePath().normalize().toString();
        var player = Minecraft.getInstance().player;
        if (player != null) {
            player.displayClientMessage(outputPathComponent(summary, outputPath, color), false);
        }
        JeiExportMod.LOGGER.info("[jeiexport] {}{}", summary, absolutePath);
    }
}
