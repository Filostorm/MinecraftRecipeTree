# Uploading the mods to CurseForge

`npm run upload:mod` builds one mod, runs its tests and uploads it to
[Recipe Tree Viewer](https://www.curseforge.com/minecraft/mc-mods/recipe-tree-viewer) (project
1641203). It handles 1.12.2, 1.20.1 and 1.21.1.

## One-time setup

1. Create a token at <https://authors.curseforge.com/#/settings/api-tokens>.
2. Save it in the macOS keychain. The command asks for the token without showing it:

   ```bash
   security add-generic-password -U -a "$USER" -s mrt-curseforge-upload -w
   ```

`CURSEFORGE_API_TOKEN` overrides the keychain. Never commit the token or pass it as an argument.

## Each release

1. Raise the mod version, and the matching version in `scripts/package-exporter-releases.mjs` and
   its test. 1.20.1 and 1.21.1 keep it in `gradle.properties`; 1.12.2 keeps it in both
   `build.gradle.kts` and `JeiExportMod.java`.
2. Add its notes to `docs/exporter-changelog.md`, with the Minecraft version and `**version**` on
   the first bullet. The upload includes every entry since the version published on CurseForge.
3. Commit, then preview. This builds and prints the file, title, tags and notes, and uploads nothing:

   ```bash
   npm run upload:mod -- 1.20.1
   ```

4. Upload:

   ```bash
   npm run upload:mod -- 1.20.1 --publish
   ```

Options: `--type alpha|beta|release` (default `release`, like the existing files), `--name "..."` for
the title, and `--hold` to keep an approved file unlisted until it is released by hand on CurseForge.

An upload is recorded in `docs/curseforge-uploads.json`; commit that file. It stops a version from
being sent twice while CurseForge is still reviewing it. If an upload times out, check the project's
file list before trying again, because the file may have arrived.
