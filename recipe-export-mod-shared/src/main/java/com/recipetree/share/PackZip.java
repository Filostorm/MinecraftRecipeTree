package com.recipetree.share;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Locale;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Packs a finished pack export into the one file the website and the app open. */
public final class PackZip {
    /** Holds nothing but the ZIP, so the folder that opens shows the player only what to drag. */
    private static final String FOLDER = "jei-exports-zip";
    private static final String MANIFEST = "manifest.json";

    private PackZip() {
    }

    /** True when {@code export} holds a finished export. */
    public static boolean ready(Path export) {
        return Files.isRegularFile(export.resolve(MANIFEST));
    }

    /** The ZIP of a finished export. An earlier one is kept while the export has not changed. */
    public static Path create(Path export, String packName) throws IOException {
        Path folder = export.resolveSibling(FOLDER);
        Files.createDirectories(folder);
        Path zip = folder.resolve(fileName(packName));
        if (Files.isRegularFile(zip) && Files.getLastModifiedTime(zip)
                .compareTo(Files.getLastModifiedTime(export.resolve(MANIFEST))) > 0) return zip;
        Path unfinished = folder.resolve(zip.getFileName() + ".part");
        try {
            write(export, unfinished);
            Files.move(unfinished, zip, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(unfinished);
        }
        return zip;
    }

    static String fileName(String packName) {
        String tidy = packName == null ? "" : packName.replaceAll("[^\\p{L}\\p{N}._ -]+", " ")
                .replaceAll("\\s+", " ").trim();
        if (tidy.length() > 60) tidy = tidy.substring(0, 60).trim();
        return (tidy.isEmpty() || tidy.startsWith(".") ? "Recipe Tree export" : tidy) + ".zip";
    }

    private static void write(final Path export, Path destination) throws IOException {
        try (OutputStream file = Files.newOutputStream(destination);
             final ZipOutputStream zip = new ZipOutputStream(file)) {
            Files.walkFileTree(export, new SimpleFileVisitor<Path>() {
                @Override
                public FileVisitResult visitFile(Path path, BasicFileAttributes attributes) throws IOException {
                    if (!attributes.isRegularFile()) return FileVisitResult.CONTINUE;
                    // Pictures are compressed already; trying again only costs time.
                    zip.setLevel(isPicture(path) ? Deflater.NO_COMPRESSION : Deflater.BEST_SPEED);
                    ZipEntry entry = new ZipEntry(export.relativize(path).toString().replace('\\', '/'));
                    entry.setTime(attributes.lastModifiedTime().toMillis());
                    zip.putNextEntry(entry);
                    Files.copy(path, zip);
                    zip.closeEntry();
                    return FileVisitResult.CONTINUE;
                }
            });
        }
    }

    private static boolean isPicture(Path path) {
        String name = path.getFileName().toString().toLowerCase(Locale.ROOT);
        return name.endsWith(".png") || name.endsWith(".webp") || name.endsWith(".jpg") || name.endsWith(".gif");
    }
}
