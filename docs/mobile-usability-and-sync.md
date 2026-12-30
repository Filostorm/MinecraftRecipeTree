# Mobile usability and sync

## Confirmed scope

- Browse ranking uses community-wide views, scoped to a pack, not personal history.
- Sync favorites, trees, history and preferences. Keep downloaded packs and display sizing local.
- Preserve the existing Recipe Tree visual style and mobile 44-point controls.

## Implemented in the mobile-usability branch

- Compact graph settings; collapsed UI settings; non-interactive previews do not capture scrolling.
- Email/password account creation and sign-in using the existing Supabase session.
- History deletion scoped to the exact pack publication and recipe direction.
- Shared outline navigation/gear icons, matching account-button height, floating graph info.
- A starter crafting-table tree only when no saved tree exists (legacy workbench/furnace if present).
- Persistent, bounded viewed recipe documents and preview artwork on native. Full packs remain opt-in.
- Pack icons in Downloads and an optional pack-selection download that survives pack navigation.
- Community browse ranking: indexed per-pack totals, five-minute edge/browser cache, batches of at most
  20 keys, once-per-device-per-day deduplication, and a six-batches/minute edge IP limiter.
  Counts begin when released; no historical popularity is fabricated from favorite counts.

Deployment must apply `drizzle/0011_item_views.sql` to beta before feature verification. Production
needs separate approval. Ranking failure is visible; unconfigured rate limiting refuses writes.
Popularity is approximate anonymous analytics, not a tamper-proof leaderboard. No account IDs or
raw IP addresses are saved in the popularity table. Client deduplication is not fraud prevention.

## Automatic tree sync

A sync code keeps recipe trees together across the web viewer, the mobile app and the three
Minecraft mods, without an account. Signing in adds the trees and codes of a person's other devices.
Recipe choices and viewer settings sync separately (see below);
the per-publication recipe favorites keep their existing authenticated storage.

- **Records.** One row per tree in `account_trees` (migration `0012_account_sync`; the Worker also
  creates the tables on first use), holding the portable
  `minecraft-recipe-tree` document, its pack identity, the client that wrote it and a revision from a
  per-account counter. Deleting a tree leaves a tombstone so an offline device cannot bring it back.
- **Protocol.** `GET /api/sync/trees?since=<revision>` lists changes; `POST /api/sync/trees` sends up
  to eight changes, each carrying the revision it was based on. A stale base is answered with
  `conflict` and the current record; the client then keeps its own version under a new tree ID, so
  both versions survive. Accounts hold at most 200 trees.
- **Web and mobile.** `src/sync/treeSyncEngine.ts` keeps an account-scoped outbox and baselines in
  device storage; queued changes are never sent for a different user. It pulls on sign-in, on
  foreground/focus and after local edits (debounced). See **Live updates** below. A tree that was
  only restored, and the starter tree a new device opens by itself, are not uploaded until edited.
  The newest unopened tree for the selected pack opens by itself; open trees reload when another
  device changes them, unless this device has unsent edits (then the conflict path keeps both).
- **Live updates.** While the site or app is on screen it checks the account every 10 seconds, and
  every 60 seconds after 10 minutes without a change or while offline; a hidden tab or backgrounded
  app does not check. The three mods check every 10 seconds while the recipe tree screen is open, and
  once a minute while the account cannot be reached. An open tree redraws when a change arrives.
  Recipe choices and settings are checked at most once a minute.
- **Pack names.** Trees and recipe choices belong to a Minecraft version and a pack name, compared by
  lowercase letters and digits only (`src/data/packName.ts`, `RecipeTreeSyncDocuments.packKey`). A
  CurseForge install uses the pack manifest's name when the launcher title starts with it word by
  word, so "MeatballCraft Dimensional Ascension" syncs with the site's "MeatballCraft".
- **Account.** The Account dialog shows sync state with **Sync now** / **Retry**, the account's trees
  from every pack, grouped by pack (`src/sync/treePacks.ts`), with **Open** and **Delete**. Opening
  another pack's tree switches to that pack first; a tree whose pack the site does not publish can
  only be opened in Minecraft. The dialog also has the kept-both notice, and the linked
  Minecraft installs with **Unlink**. Deleting the account deletes its trees and device tokens.
- **Minecraft.** See **Sync codes**. Installs linked by an earlier mod version keep their account
  link, and `POST /api/sync/link/start` and `/poll` still serve those versions.

## Sync codes

A code stands for one shared set of trees and recipe choices of one pack, called a world on the
server (`worker/syncWorlds.ts`, tables in migration `0013_sync_worlds`).

- **Scope.** The mod's **Import / Export → Sync** screen makes a code for *every world* of the pack or for
  *this world only*. A world with its own code uses that one; the others use the every-world code
  (`RecipeTreeSyncWorlds`, state in `config/recipe-tree-sync.json` and
  `config/recipe-tree-sync-worlds/`). Disconnecting a world's own code returns it to the every-world
  code. In-game favorites belong to the install, so they follow whichever code is active.
- **Entering one.** The site and the app open **Sync world** from the header or the ••• menu; the mod
  has **Or type a code** on its Sync screen. `<site>/link?code=<code>` opens the dialog with the code
  filled in and never connects by itself. No account is needed on any side.
- **What it grants.** Anyone with a code can read and change its trees. Codes have 10 characters from
  a 28-letter alphabet (about 48 bits); each device receives its own revocable token (`mrtd_…`
  Minecraft, `mrtv_…` viewer). Ten wrong codes or 20 new worlds per 15 minutes per client are refused.
- **With an account.** Signed-in devices remember their codes on the account, which carries them to
  the person's other devices. An every-world code also receives the account's trees and choices for
  that pack. Browsing history and settings stay with the account and are never shared by a code.
- **Limits.** 40 devices per code (the least recently used one is replaced), 60 codes per account,
  200 trees and 25 MiB per code. A code keeps working
  for 30 days after its last device disconnects; then it and its trees are removed. So is a code that
  never held a tree or a choice and went unused for 30 days.
- **Names sent.** Pack, Minecraft version and the world's display name. A server's address is never sent.

## Recipe choice and settings sync

The same account also carries the recipe chosen for each item and an allowlist of viewer settings.

- **Records.** One row per value in `account_records` (`kind`, `record_key`, value, source, revision
  from the same per-account counter as trees; deleting leaves a tombstone kept 180 days). Each key
  holds one value and the last write to reach the account wins. `GET /api/sync/records?since=` lists
  changes (500 per page); `POST /api/sync/records` sends up to 40 changes. An account holds at most
  20,000 live records. Code: `worker/accountRecords.ts`.
- **Recipe choices** are keyed by Minecraft version, pack name (see **Pack names**) and item key (`item|minecraft:piston`),
  so they follow the pack across publications. The value is a stable source:
  `{kind:'recipe', recipeKey, allowFluidTransfer?, ingredientSelections?}`, `{kind:'mob', mobId}` or
  `{kind:'block', blockKey}`. `recipeKey` is the portable tree recipe key, which is also the mods'
  favorite-recipe key. The website and app convert between it and the open publication's recipe
  index (`src/graph/recipeChoiceSync.ts`) and also update the per-publication favorite.
- **Settings** sync between the website and the app only: theme, font, compact/radial/byproducts/
  expand-once graph options, collapsed recipe categories and hidden recipe stages per pack
  (`src/sync/syncedSettings.ts`). Zoom, the open tab, viewport, low-detail drawing, caches,
  onboarding state and credentials stay on the device. A new device takes the account's values; a
  setting changed here but not yet sent is not replaced by the account's.
- **Engine.** `src/sync/recordSyncEngine.ts` runs beside the tree engine for the signed-in user:
  pull, then collect changed settings, then push; choices are sent 1.5 seconds after a change and
  retried after 15 seconds, 1 minute and 5 minutes while offline. The first time a publication is
  opened signed in, its local choices that the account lacks are uploaded.
- **Minecraft.** A linked 1.20.1 or 1.21.1 install exchanges its favorite recipes for the current
  pack through the same token, which can read and write only trees and recipe choices. A favorite set
  in game is uploaded 1.5 seconds later; choices from elsewhere are applied while the recipe tree
  screen is open. On the first sync after linking, in-game favorites the account has no choice for
  are uploaded, and the account's choice wins for items both have. An account server without
  `/api/sync/records` shows "Recipe choices could not sync" and tree sync carries on.

Still not synced: recipe history (it should be keyed by pack/publication, item, recipe and
direction with tombstones), animation preferences and the mods' own settings.

Known limits:

- A client that cannot represent part of a tree and then edits it uploads its reduced version. The
  in-game viewer keeps recipe selections and reusable inputs only, and ignores uses-directed trees.
- Closing a tab or removing an in-game history entry never deletes the account tree; delete from
  Account. There is no in-game delete.
- The native app always talks to the production API, so mobile sync cannot be exercised on beta.
- A pack whose install has a different name from the site's (beyond spelling, spacing and case, or
  extra words after the manifest name) does not match, so its trees stay separate.
- The mods key item favorites by registry id, so an item's subtypes share one favorite in game,
  while the website may choose per subtype; a subtype choice from the website is not applied in game.
- A mob or block choice has no in-game form; the install keeps its own favorite for that item.
- A choice whose recipe has no portable key (or is missing from the open publication) stays on that
  device, and that device keeps its own choice.
- Theme and font are only stored on the web build today, so they do not change in the native app.
- Settings and choices are last-write-wins per key; two devices changing the same one offline keep
  whichever reaches the account last.

Before release, exercise two devices and one Minecraft install: offline edits, simultaneous edits
of one tree, deletion then reconnection, sign-out/account switching during an upload, expired
sessions, an unlinked install, and a publication change. The automated suites (`npm run test:sync`
and the mods' `RecipeTreeSync*` tests) cover the protocol and both engines against an in-memory
account; they do not replace this run. Do not advertise tree sync until these checks pass, and do
not advertise recipe history as synced at all.

### Account-link verification status (2026-12-29, before sync codes)

Run against a local copy of the Worker's sync handler with one test account shared by every install,
not against beta or production.

- Pass, automated: `npm run test:sync` (50), `test:accounts` (44), `test:data` (589), `test:ios` (38),
  `test:mobile-usability` (24), `test:recipe-stages` (8), TypeScript, and the unit tests of the three
  mods.
- Pass, before live updates were added: linking by code, trees and favorites both ways, simultaneous
  edits kept as two trees, and removal of an install on the site (1.20.1 and 1.21.1); offline edits,
  recovery, restart and deletion on the site (1.20.1 only).
- Pass, with live updates: a site-side edit redrew the open tree within about 10 seconds in 1.12.2,
  1.20.1 and 1.21.1; an edit in 1.12.2 reached an open browser tab in about 6 seconds; a recipe choice
  made elsewhere reached 1.20.1 in 50 seconds. The 1.12.2 edits used the real site UI with MeatballCraft
  data and an install titled "MeatballCraft Dimensional Ascension"; the 1.20.1 and 1.21.1 edits were
  sent by a script using the site's sync engine.
- Pass, in the browser: trees from four packs listed by pack, and opening another pack's tree switched
  packs and loaded it.
- Deployed to beta and production on 2026-12-29 (see the deployment verification logs).
- Not yet run: signed-in sync in the phone app or on the deployed sites, two signed-in browsers,
  expired sessions, account switching during an upload, and a publication change.

### Recipe choice and settings sync verification status (2026-12-06)

- Pass: `npm run test:sync` (45), `test:accounts` (44), `test:recipe-stages` (8), `test:data` (582),
  `test:ios` (38), `test:mobile-usability` (24), TypeScript, and `./gradlew test build` for the
  1.20.1 and 1.21.1 mods.
- The mods' engine was run against the real Worker handler over HTTP for both versions (41 checks):
  an in-game favorite reaches the account, site choices reach the game (not mob sources or settings),
  clearing on the site clears in game, and a newly linked install uploads only what the account lacks.
- Not yet run: signed-in choices and settings across two browsers, the mobile app, and a running game.

### Tree sync verification status (2026-12-05)

- Pass: `npm run test:sync` (34), `test:accounts` (44), `test:ios` (38), `test:mobile-usability` (24),
  `worker/index.test.mjs` (26), the Cloudflare routing test, TypeScript, and `./gradlew build` for
  the 1.20.1 (102 tests) and 1.21.1 (103 tests) mods.
- The mods' sync engine was run against the real Worker handler over HTTP with an in-memory database:
  link, upload, site edit delivered in game, keep-both conflict, second install, deletion, unlink.
- Built Worker checked locally: `/link?code=` redirects, the signed-out site removes the code from
  the address and opens Sign in, `/api/sync/link/start` issues a code, unauthenticated reads get 401.
- Not yet run: the signed-in Account section and link approval in a browser, the mobile app, and the
  mod in a running game. Nothing is deployed to beta or production.

## Verification and release status

- TypeScript, 577 data regression tests, 38 iOS tests and 22 focused usability/ranking tests pass.
- Cloudflare beta build and iOS export complete successfully.
- Built Worker checked locally: fresh onboarding, starter Crafting Table, and floating graph guide.
- Native keyboard/scroll/download behavior still needs a physical-device run. No new account or
  confirmation email was created during testing.
- No beta or production deployment was made for this batch. Apply the popularity migration before
  beta verification. The local preview intentionally reports ranking unavailable without that table.
- The Vinext development server failed in its RSC runner before rendering; the built Worker preview
  worked. This development-only error remains unresolved.
