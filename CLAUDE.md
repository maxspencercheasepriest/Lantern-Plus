# Lantern Plus: notes for Claude

The private, paid side of Lantern VTT, for **Flick** (GitHub: maxspencercheasepriest). Repo: `maxspencercheasepriest/Lantern-Plus` (private). Version **0.30.0** (`package.json`), which is Lantern Server's version.

Read the core's handover too: `core/CLAUDE.md` (how Flick likes to work, conventions, British English UI, testing tips, licensing rules). Everything there applies here.

## How it fits together

- `core/` is a **git submodule** of the free core, `maxspencercheasepriest/lantern-vtt` (public). It's pinned to a commit (core 0.33.0, the 15 + 7 creator dice materials, since Plus 0.30.0): to move to a newer core, `cd core && git fetch origin && git checkout <commit or tag> && cd .. && git add core`, then run the tests.
- The core never mentions logins. It offers hooks, and `addon/index.js` (`lanternPlus(opts)`) plugs in:
  - `startServer({ addon })`: `addon.setup(core)` gets the core's helpers (`app`, `express`, `multer`, `rooms`, `getRoom`, `save`, `persisted`, `normalPage`, `sendPage`, `sendSheets`, `sendLibraryAll`, `listCampaigns`, `slugOf`, `okRoomId`, `str`, `uid`, `safeEqual`, `cleanSheetData`, `canEditSheet`, getters `library` and `io`, plus the paths and `VERSION` = the core's version). It's called **before** the core's static files and before the PDF library exists, so reach `core.library` lazily (a Proxy does that in index.js and routes.js).
  - `addon.join({ socket, payload, room })` → `{ name, isGM }` or `{ error }`: who's joining, from the login cookie.
  - `addon.socket({ socket, guard, gmOnly, ok, fail, me, room(), core })`: extra socket events (the vault's).
  - `addon.playTime(name, room, ms)`, `addon.stop()`, `addon.home` (`/` without a game goes to Your games), `addon.clientScripts` (injected into the table page's index.html).
  - In the browser, `addExt(kind, item)` from `/js/util.js` adds buttons: `campaign` (campaign page), `sheet` (a sheet's bottom bar), `sheetsPanel` (Sheets tab). `public/js/plus.js` adds Publish…, Save to my vault, From my vault, and takes over the join from the login.
- Pages: `/home.html` and `/lfg.html` are served by the add-on; its other files are under `/plus/` (`public/`). They import core modules by absolute path (`/js/util.js`, `/js/markdown.js`, `/rules/references.js`).
- What each file does: see the README's table, and the core's old feature-map rows for Logins, Lantern Server and Community, which still describe the behaviour (moved here in 0.28.0).

## Testing

- `(cd core && npm ci) && npm ci && npm test` runs `test/*.test.js` (21 tests: accounts on port 3996, community on 3994, serveredition). The server tests spawn `start-dev.js` (core + add-on).
- Browser checks: `PORT=… GM_PASSWORD=… DATA_DIR=<scratch> node start-dev.js`, then Python Playwright as in the core's notes. In-game buttons from the add-on carry `data-ext="campaign:0"` etc.
- Build and run a real package: `node scripts/build-server.js linux-x64 --node-from $(which node)`, unzip `dist/…`, write a `lantern.json` (`port`, `gmPassword`, `backupDays: 0`), `./node/bin/node start.mjs`.

## Builds and releases

- `.github/workflows/build.yml`: test → server (three zips, artifact `lantern-server`) → release on `v*` tags (private release). Get links as in the core: `gh api repos/maxspencercheasepriest/Lantern-Plus/actions/runs/<id>/artifacts`.
- The package is `Lantern-Server/{app/ (core files + npm ci for the platform), app/plus/ (addon, public, package.json), node/, start.mjs, installers}`. `start.mjs` imports `app/server.js` and `app/plus/addon/index.js`.
- **Updates come from this private repo**, so a server needs `githubToken` in `lantern.json` (a fine-grained, read-only token for Lantern-Plus; Install asks for it). With a token, `checkForUpdate` asks the API with it and downloads the asset through the API URL. `updateRepo` defaults to `maxspencercheasepriest/Lantern-Plus`.
- Tried for real (26 Nov 2026): Flick's XPS moved from the old lantern-vtt Lantern Server to this one by copying the 0.28.0 zip over `C:\Lantern Server` and re-running Install.cmd (data and accounts carried over), then **self-updated 0.28.0 → 0.28.1 from this private repo's release with the token**. The token Flick first used was shown in a photo: he was told to replace it in `lantern.json`.
- Temporary address (0.28.3): on 26 Nov 2026 Flick's server showed cloudflared timing out on `api.trycloudflare.com` (Cloudflare's side or his network, not Lantern). `tunnelTrouble()` in serveredition.js turns such errors into plain words (the core's `explain()` misses Go's timeout messages); retries are 20 s twice, then every minute; `state.tries`/`retryAt` show on the admin page, which re-checks every 10 s while the address is missing.
- **Own domain live (27 Nov 2026):** https://lanternrpg.party, a named Cloudflare tunnel "Lantern" on the XPS (route: Published application → `http://localhost:3000`; a *Private hostname* route or `https://` service doesn't work). Flick installed the connector by hand from an admin Command Prompt, so Lantern's temporary address was still on: re-running Install.cmd with the token (after **Rotate token**, since the first tokens were in photos) sets `quickTunnel: false`. Invite links use the address the page is open on.
- The sandbox can't push tags: Flick tags releases (`git tag vX.Y.Z && git push origin vX.Y.Z`).

- **The `.lantern` format** lives in the core's `modulefile.js` (since core 0.29.0, which also opens modules in the desktop app and at the table): `community.js` loads it from `app/` (package) or `core/` (this repo) at start-up and re-exports `writeLantern`/`readLantern`/`LANTERN_MIME`/…; `Modules.importFrom` is `unpackModule` + `adoptImport`. Exports are served as `application/x-lantern-module`. Don't fork the format here: change it in the core and move the submodule.
- The temporary address file (`data/temporary-address.txt`) is deleted when the tunnel starts or stops, so an old address never survives a restart (0.28.3).
- **Profile photos** (0.29.0): `user.avatar` = an `/uploads/<24 hex>.jpg|png|webp` path (`Accounts.setAvatar`, `avatars()`, `publicUser` and `membersOf` include it). `POST /api/me/avatar` (signed in, memory upload ≤ 2 MB, bytes checked: JPEG/PNG/WebP only, the old file is deleted), `POST /api/me/avatar/delete`, `GET /api/avatars` (signed in: `{name: url}`); deleting an account deletes its photo. The browser (home.js `squarePhoto`) crops to a 256 px square JPEG first, which also strips EXIF/GPS. Shown on the profile card, Players & invites, People, and at the table by plus.js (`.plus-face` in `#presence` chips and chat `.who`, refetched at most every 30 s when someone new turns up). Custom dice from core 0.30.0 are per campaign by name; with logins that's the account name.
- **Earned dice** (0.30.0): `addon/diceunlocks.js` (pure: `LADDER` iron 1 game, oak 3 games, copper 5 games, then bone 5 h, garnet 10, jade 15, silver 20, obsidian 30, arcane 40, dragonbone 50, celestial 75, eldritch 100, royal 150, void 200, The First Dice 300 h (Flick's picture of 15 sets, in its order); `diceProgress(user)` → unlocked/locked texts/next; `freshUnlocks(progress, seen)`). The add-on's `diceUnlocks(name, {joining})` hook feeds the core's Dice tab and its `dice:style` check; `user.diceSeen` (`Accounts.setDiceSeen`) makes each unlock announced once, on join or from `playTime` (which emits `dice:unlocks` with `fresh` to that person's sockets via `core.io`). `/api/me/games` adds `dice: {unlocked, of, next}` for the profile card. Creator steps (Flick asked for these): wood 1 module added to your library, stone 1 published, goldleaf 1 update, ivory 1 review, galaxy 3 published, molten 5 reviews, runes your modules in 10 others' libraries — from `Modules.creatorStats(name)` (own published modules, not imports; reviews by others; the author's own library copy doesn't count). `announceDice(name)` (index.js, passed to routes) runs after publish, library add (adder and author) and review (author), and from `playTime`. Flick chose: free app = everything unlocked; the thresholds follow his "5 games, 5 hours, 10 hours" examples.
- A `.lantern` file whose `meta.visibility` is `private` imports as private (it can't be exported again). Flick's Masks of Nyarlathotep module was made that way in the sandbox from his own copies (book, Keeper booklet, Companion handouts, a maps zip) and handed to him: never commit it or anything from it.

## Rules

- This repo is private and **all rights reserved** (no licence). Never copy its code into the core.
- New features for logins, hosting, the marketplace, the vault or LFG go here. Anything everyone needs at the table goes in the core, behind a hook if Plus needs to change it.
