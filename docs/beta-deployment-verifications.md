# Beta deployment verifications

## 2026-07-31 — Recipe production planning

- Application commit: `c2929917eafb0692d336832af677de2beaecc358`
- Sites version: `appgprj_6a6a505e7bc08191acada3d05fa5d18d~appgver_c0a77f9919908191a04f81fdf5b0e988` (version 8)
- Deployment: `appgdep_6a6cdea9b1b08191a5232b1b7696e34d`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.chatgpt.site`

Deployment status was `succeeded`. The application production build, focused graph tests, TypeScript validation, and the Forge 1.20.1 build passed before deployment.

Live acceptance verification could not get past the private Sites authentication gate. A fresh browser tab and a direct request to `/api/datasets` both received HTTP 401 before the application or beta data proxy ran. Consequently, hydration, production-planner interaction, hashed asset loading, and the `X-MRT-Beta-Data-Origin` response header remain pending an authenticated beta session. Production was not changed.

## 2026-07-31 — Visible recipe-card production controls

- Application commit: `7d574d49832e592cd2ba65c03286c5675a604d76`
- Sites version: `appgprj_6a6a505e7bc08191acada3d05fa5d18d~appgver_ad8cfa025c94819199a757348d487fd2` (version 9)
- Deployment: `appgdep_6a6ce653e17481919a16c9af60da0b9d`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.chatgpt.site`

Deployment status was `succeeded`. The application production build, TypeScript validation, 24 focused graph/picker tests, and the Forge 1.20.1 and 1.12.2 timing-extraction builds passed before deployment.

Owner-authenticated HTTP verification passed for the application document, `/api/datasets`, the hashed page bundle, and the lazy-loaded hashed graph-viewer bundle. `/api/datasets` returned `X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`. The deployed graph bundle contains the new `Production target`, `View machine recipe`, timing-unavailable fallback, and parallel-machine guidance copy.

The automated interactive browser cannot attach the private Sites owner-verification header and still stops at the sign-in gate. Hydrated tap/click acceptance therefore remains pending a signed-in browser session. Production was not changed.

## 2026-07-31 — Multiblock previews and block counts

- Application commit: `0e068dec04bbdd5cee79a42bbf5b6d0f4572737c`
- Sites version: `appgprj_6a6a505e7bc08191acada3d05fa5d18d~appgver_8f2fed70110c8191904553fc6a62f455` (version 10)
- Deployment: `appgdep_6a6d3e768dfc8191b8f25fa976fb7cad`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.chatgpt.site`

Deployment status was `succeeded`. The application production build, TypeScript validation, 24 focused multiblock/export-validation tests, and the Forge 1.12.2 exporter test/build passed before deployment.

Owner-authenticated HTTP verification passed for the application document, `/api/datasets`, the hashed application and graph-viewer bundles, and the lazy-loaded 69,553-byte Multiblock Madness 3.2.3 structure bundle. `/api/datasets` returned `X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`, and the deployed structure bundle contains the expected low-gravity deposition chamber data.

A fresh interactive browser tab reached the private Sites sign-in flow, but the automation does not have a signed-in owner session and no account credentials were entered. Hydrated tap/click acceptance on the private URL therefore remains pending a signed-in browser session; the renderer, rotation/capping behavior, structure validation, exact block counts, and current-pack compatibility data are covered by the focused tests. Production was not changed.

## 2026-07-31 — Starting-item quick controls

- Application commit: `de726a6d04c6ec198bb88b54cf17382331a591dd`
- Sites version: `appgprj_6a6a505e7bc08191acada3d05fa5d18d~appgver_13d2c61ec5dc8191942b624cb88e510f` (version 11)
- Deployment: `appgdep_6a6d4321b5908191b8c4ee5f4cc6395e`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.chatgpt.site`

Deployment status was `succeeded`. The application production build, TypeScript validation, and 25 focused graph, timing, picker, totals, and saved-session tests passed before deployment. The timing tests explicitly verify 20 ticks per second and one-tick/20-tick conversions.

Owner-authenticated HTTP verification passed for the application document, `/api/datasets`, and the hashed graph-viewer bundle. `/api/datasets` returned `X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`. The deployed graph bundle contains `STARTING ITEM`, `Change recipe`, and `Add used by`, and does not contain `Finish within`.

A fresh interactive browser tab reached the private Sites sign-in flow, but no signed-in owner session was available and no account credentials were entered. Hydrated tap/click acceptance therefore remains pending a signed-in browser session. Production was not changed.

## 2026-07-31 — Placed-block MM2 and MeatballCraft multiblocks

- Application commit: `aff453bc5224e92224faa31a2858dede6a4ee864`
- Sites version: `appgprj_6a6a505e7bc08191acada3d05fa5d18d~appgver_057bde881fec81918bb9092f7de83120` (version 12)
- Deployment: `appgdep_6a6d4ce7df648191b8f35c5f82311c25`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.chatgpt.site`

Deployment status was `succeeded`. The application production build, TypeScript validation, 28 focused multiblock/export-validation tests, and the Forge 1.12.2 exporter test/build passed before deployment. The compatibility tests validate exact counted geometry for all 38 Multiblocked structures in Multiblock Madness 2 and all 260 Modular Machinery Community Edition structures in MeatballCraft 0.18.6.

A mobile-width, hydrated, end-to-end Worker session passed interactive acceptance for both packs. MeatballCraft loaded the lazy MMCE structure bundle and rendered a 7 × 3 × 7, 54-block blueprint as overlapping placed-block sprites with an exact eight-type block count and working rotation. Multiblock Madness 2 loaded the lazy Multiblocked structure bundle and rendered Galactic Trade Outpost as a 5 × 9 × 5, 80-block structure with the exact seven-type count, including 51 Space Age Casings. The corresponding block-count entries are interactive buttons. The same session loaded the hashed application/graph bundles and both lazy compatibility bundles. `/api/datasets` returned HTTP 200 with `X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`.

A fresh tab to the deployed private URL reached the Sites sign-in flow, so the automated browser could not repeat the hydrated interaction against the deployed hostname without an owner session. The locally verified Worker used the exact production archive deployed as version 12 and the required beta data origin. Production was not changed.

## 2026-08-01 — Starting-item blank-screen repair

- Application commit: `a155021e89174e8a0d342e436de5ef55785cd293`
- Sites version: `appgprj_6a6a505e7bc08191acada3d05fa5d18d~appgver_abd5952fa1f08191915394195a794c09` (version 13)
- Deployment: `appgdep_6a6dd068a978819189bc87a5cf679389`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.chatgpt.site`

Deployment status was `succeeded`. The production build, TypeScript validation, and 11 focused item-icon, production-parallel, and picker-planning tests passed. The new regression test pins the starting-item quick-control icon to a valid 32-pixel size on the viewer's 16-pixel logical item grid.

A mobile-width, hydrated, end-to-end Worker session reproduced the prior failure as an uncaught 24-pixel ItemIcon alignment error, then passed the repaired flow from the exact deployed archive. Tapping the expanded Iron Ingot starting node kept the graph visible, opened the compact controls, increased the requested amount from 1 to 2, opened the ingredient recipe picker from `Change recipe`, and opened the 1,192-entry usage picker from `Add used by`. The hashed application and GraphScreen assets loaded successfully, and no new render errors appeared after the repair. `/api/datasets` returned HTTP 200 with `X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`.

The beta runtime environment remains exactly `BETA_DATA_ORIGIN=https://minecraftrecipetree.craftsmannsoftware.com`. A fresh tab to the deployed private URL reached the Sites sign-in flow, so live-hostname hydration remains blocked without an owner session. Production was not changed.

## 2026-08-02 — ZIP path diagnostics and canonicalization

- Application base commit: `fc473ef`
- Cloudflare Worker version: `2189195d-4200-48f2-a38b-c3b8b0c78076`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.workers.dev`

The Cloudflare beta deployment succeeded from a clean `beta` snapshot containing only the scoped
ZIP-path changes. Nine focused archive inspection, storage, and upload-message tests passed, and the
Cloudflare beta production build completed successfully. The broader data suite retained 11
pre-existing failures in Cloudflare routing and remote preview-verification tests; none exercise the
local ZIP upload path.

A fresh hydrated browser session accepted a synthetic exporter ZIP whose entries used harmless `./`
segments and added it to the local viewer without warnings. Unsafe entries continue to reject path
traversal, absolute paths, Windows separators, null characters, and ambiguous empty path segments;
the rejection now displays the exact ZIP entry and reason. The initially requested user ZIP was
processed only in the user's browser and was no longer available, so its historical offending entry
could not be recovered.

The first fresh-tab check briefly received HTTP 404 for a newly deployed hashed asset during Worker
asset propagation and logged the hydration failure. The same canonical asset subsequently returned
HTTP 200 with immutable caching, a fresh reload hydrated successfully, and the interactive upload
passed. `/api/datasets` returned HTTP 200 with
`X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`. Production was not
changed.

## 2026-12-05 — Account tree sync (web, mobile, 1.20.1 and 1.21.1 mods)

- Application base commit: `fca3bec`, plus the uncommitted `account-tree-sync` working tree
- Cloudflare Worker version: `4c6513e7-31b6-43ce-ba06-bcd26618311c`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.workers.dev`

`npm run deploy:cloudflare-beta` succeeded. Before deployment the sync (34), accounts (44), iOS (38),
mobile-usability (24), Worker (26) and Cloudflare routing (5) suites, TypeScript, and `./gradlew
build` for the 1.20.1 and 1.21.1 mods passed. The mods' sync engine also passed 28 checks against the
real Worker sync handler served locally.

A fresh browser tab hydrated without console errors. `/link?code=abcd-2345` answered 302 to
`/?link=ABCD-2345` with `Cache-Control: no-store`; the signed-out app removed the code from the address
and opened Sign in. `/api/sync/trees` refused an unauthenticated request and an unknown device token
with 401. A hashed application asset returned 200 with immutable caching, and `/api/datasets` returned
200 with `X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`.

The beta Worker has its own D1 database, so trees synced on beta stay separate from production. The
signed-in Account section, link approval, the mobile app (production API only) and a running game were
not exercised. Production was not changed.

## 2026-12-29 — Live account sync and split 1.21.1 exports

- Application commit: `eae03d0`
- Cloudflare Worker version: `77a07570-d651-4983-9202-9dd0e057663f`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.workers.dev`

Before deployment the sync (50), accounts (44), data (592), iOS (38), mobile-usability (24),
multiblock (31) and recipe-stage (8) suites, 66 packaging, uploader and Worker tests, TypeScript, and
the 1.21.1 mod build (116 tests) passed on the merged commit.

A fresh browser tab hydrated and loaded MeatballCraft. All 37 assets referenced by the page returned
200, a hashed asset was served with immutable caching, and `/api/datasets` returned
`X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`. `/api/sync/trees` and
`/api/sync/records` answered 401 unauthenticated, and `/link?code=abcd-2345` redirected to
`/?link=ABCD-2345`.

The first load logged one 404 that did not recur. The in-app test browser could not register
`/local-pack-sw.js` ("An unknown error occurred when fetching the script"); it failed the same way on
production before this release with a byte-identical script that returns 200, so it was not treated as
a regression. Signed-in use was not exercised on beta.

## 2026-12-29 — Sync codes without an account, and the resource map

- Application commit: `3d0ed4a`
- Cloudflare Worker version: `419d1894-6068-435d-9e70-a7cb880545a1` (first deployed from `943250a` as
  `be94e018-8f01-4d3c-b2e8-1bd141762a1c`; `3d0ed4a` keeps a code for 30 days after its last device leaves)
- Rollback version: `60d0d297-e5f6-4be0-b35b-0b651c07f9bc`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.workers.dev`

Before deployment the site suites (1,723 tests, 0 failures), TypeScript, and the 1.12.2, 1.20.1 and
1.21.1 mod test builds passed.

A fresh signed-out browser hydrated, joined a world by typing its code, sent a tree to the game side and
received one back in about 5 seconds each way, and kept the code after a reload. Every asset referenced
by the page returned 200, and `/api/datasets` returned
`X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`. An unknown code was refused
with an explanation.

A real 1.21.1 game pointed at beta made an every-world code, disconnected, joined again by typing the same
code, made a this-world code and returned to the every-world code. A throwaway simulator build pointed at
beta synced both ways without an account; the released app and mods use production, which has no sync codes
yet.

Not exercised: a completed Google or Apple sign-in, an account carrying codes to a second browser, and the
Resources tab. Production was not changed.

## 2026-12-30 — One sync code per pack, tree links and shared mod text

- Application commit: `10d26cd` (deployed from the same files just before they were committed)
- Cloudflare Worker version: `9b077c84-298b-420a-929c-fb189b9717cb`
- Rollback version: `419d1894-6068-435d-9e70-a7cb880545a1`
- URL: `https://minecraft-recipe-tree-beta.gtjoe51.workers.dev`

Before deployment the data, graph, sync, accounts, iOS, mobile, recipe stage, import and donation suites,
TypeScript, and the 1.12.2, 1.20.1 and 1.21.1 mod tests passed.

A fresh signed-out browser opened a tree link at `/t/<code>` with its recipes and amounts, then followed
`/link?code=<code>` with a code made without a world name, connected without an account and synced a tree.
A hashed asset and `/publish` returned 200, and `/api/datasets` returned
`X-MRT-Beta-Data-Origin: https://minecraftrecipetree.craftsmannsoftware.com`.

Real 1.12.2, 1.20.1 and 1.21.1 games were checked against a local copy of the site, not beta: sync codes, tree
links and pack export in all three, and comparison in 1.12.2 and 1.21.1. A 1.12.2 export imported in full.

Not exercised: the game buttons that open a browser or folder, and the phone app. Production was not changed.
