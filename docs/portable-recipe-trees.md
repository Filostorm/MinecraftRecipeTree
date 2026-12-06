# Portable recipe trees

Minecraft Recipe Tree shares use the versioned `minecraft-recipe-tree` JSON format and the
`.mrtree.json` filename suffix. The format moves the same ingredient tree between the web viewer,
the mobile app, and the in-game JEI viewer.

Recipe selections carry two identities:

- `recipeKey`: JEI's stable `category-id|recipe-id` identity, used across platforms and dataset
  publications.
- `ref`: the optional `[categoryIndex, recipeIndex]` location used as a fast path when reopening
  the exact same web dataset publication.

The importer still verifies the stable identity before accepting a web reference. This prevents a
reference from silently selecting a different recipe after a pack publication changes.

## Web and mobile app

Open the graph controls and choose **Share**.

- **Share current tree** opens the native share sheet on mobile. On web it uses file sharing when
  supported, otherwise it downloads a `.mrtree.json` file and attempts to copy the JSON.
- Paste copied history JSON into **Open shared tree history**, or choose/drop the received
  `.mrtree.json` history file.

Histories are limited to 1 MiB, 2,048 selected sources, and 64 levels. The selected site publication
must match every pack identity field carried by the history, including its exact publication or pack
version when present. Recipes are also resolved by stable identity.

Signed-in accounts also sync trees automatically; see **Account sync** below. A synced tree is the
same portable document, re-based on the publication currently selected for its pack.

## Minecraft 1.20.1 and 1.21.1 mods

Choose **Import / Export** on the recipe-tree screen.

- **Export primary tree** copies the primary tree to the clipboard and saves a uniquely named
  `.mrtree.json` in `config/recipe-tree-shares/`. Other starting outputs remain in local history.
- Import explicitly from clipboard JSON or a listed file. Imports reject malformed paths,
  duplicate selections, invalid UTF-8, symbolic links, and documents larger than 1 MiB.
- **Save snapshot version** preserves an immutable baseline and selects a working version for edits.
- Modern mod-to-mod shares preserve reusable inputs in the optional `reusableInputs` path list.
  The web viewer uses the recipe selections; it does not apply that optional mod-only field.
- History and last-viewed trees are scoped to each world/server. Legacy unscoped history remains
  preserved in the local state file rather than appearing in unrelated worlds.

The in-game viewer currently imports ingredient-directed trees. Mob-drop and mining sources from a
web tree are left collapsed because the JEI planner does not represent those as recipe pages.

## Account sync

Trees sync through the Recipe Tree account on the web viewer, the mobile app and the 1.12.2, 1.20.1
and 1.21.1 mods. `docs/mobile-usability-and-sync.md` describes the server protocol and the web/mobile
behavior.

In game, choose **Import / Export**, then **Account sync**.

- **Link account** shows a short code and the address `<site>/link?code=<code>`. Open it in a browser
  where you are signed in and approve the install. The code expires after ten minutes. The mod stores
  its own sync token in `config/recipe-tree-sync.json`; unlink it in game or under Account on the site.
- Every history entry with a chosen recipe is saved to the account under the current pack (Minecraft
  version and pack name). Entries keep a `syncId`, so later edits update the same account tree.
- Trees from other devices appear as history entries in every world of that pack. They are resolved
  against JEI only when opened. A world takes at most the 16 newest unseen trees at a time, and the
  history keeps its usual 32-entry limit.
- The mod syncs when a world is joined, when the tree screen opens, about once a minute while it is
  open, three seconds after an edit, and on **Sync now**. Edits made offline are sent later.
- If the same tree changed on two devices, both versions are kept; the in-game copy continues under a
  new ID and the other device's version arrives as a separate entry.
- Multi-output trees are written with the optional top-level `roots` list (`key`, `amount`); the
  first root is also the document's `root`. Readers that do not know `roots` see the primary tree.
- In 1.20.1 and 1.21.1, favorite recipes also sync with the account for the current pack: a recipe
  chosen as the favorite for an item on the website or in the app becomes that item's favorite in
  game, and the other way round. Only recipe choices apply in game (not mob or block sources).
- For testing against another deployment, start the game with
  `-Drecipetree.syncOrigin=https://<host>`. Only HTTPS origins, or HTTP on localhost, are accepted,
  and a token stored for a different origin is discarded.

### Minecraft 1.12.2 mod

The 1.12.2 mod (Forge, JEI or HEI) syncs the same way and uses the same protocol, state files and
`-Drecipetree.syncOrigin` override. Choose **Import/Export**, then **Account sync**.

- Its trees are labeled Minecraft `1.12.2`, so they only reach 1.12.2 installs and the 1.12.2
  publications of the pack on the website. Item and recipe keys are the 1.12.2 viewer's own
  `item|…` and `category|recipe` identities, the same ones its `.mrtree.json` shares use.
- The pack name comes from the launcher metadata (CurseForge, Prism, Modrinth) or the instance
  folder name. A pack published under a different explicit name does not match the in-game trees.
- A tree opened from History and then left unedited is never uploaded, even when this pack lacks
  some of its recipes. The rebuilt tree becomes the comparison point when it is next saved (an
  edit, or switching Compact/Details), and only a real edit is uploaded, against the version it was
  opened from.
- The mod connects with Java 8's built-in HTTPS client. Very old Java 8 runtimes may not trust the
  site's certificate; the Account sync screen then reports the site as unreachable.
