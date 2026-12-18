# Lantern Plus

The paid side of Lantern, kept private. It's an **add-on** to the free Lantern core
([lantern-vtt](https://github.com/maxspencercheasepriest/lantern-vtt), pinned here as the `core/` git submodule):

- **Logins**: accounts, invite links, Your games, people and admins.
- **Lantern Server**: the always-on Windows/Linux package (installer, service, nightly backups, self-updating, a temporary Cloudflare address).
- **Marketplace and library**, **character vault**, **looking for group**.

The core runs on its own (the desktop app, `npm start`) and knows nothing about any of this: it has a few hooks
(`opts.addon` in `core/server.js`, and `addExt()` buttons in the browser) and this add-on plugs into them.

| | |
|---|---|
| `addon/index.js` | the add-on: `lanternPlus(opts)` → `setup`, `join`, `socket`, `playTime`, `stop`, `clientScripts` |
| `addon/routes.js` | the HTTP side: logins, Your games, invites, people, the server's admin page, bringing campaigns in, marketplace, vault, LFG |
| `addon/accounts.js`, `community.js`, `serveredition.js` | accounts; modules, vault and LFG stores; backups, updates, the temporary address |
| `addon/storage.js` | disk space: how much each account uses, and how full the drive is (People ▸ Disk space, Account page) |
| `addon/hall.js` | the Hall of Heroes: fallen characters, the anonymous memorial vote, tributes (`public/js/hall-view.js`, `public/css/hall.css` draw it) |
| `addon/infamy.js` | the Hall of Infamy: villains defeated, the same anonymous vote, Returned!, grudges (drawn by `hall-view.js` too) |
| `public/` | `/home.html` (Your games and the other pages), `/lfg.html` (public), `/plus/js/plus.js` (on the table page) |
| `server-edition/`, `scripts/build-server.js` | the Lantern Server package |
| `start-dev.js` | the core with the add-on, for development and the tests |

## Lantern Server: always on, with logins

Run Lantern on a home server that's always on, and use it the way you'd use Roll20: everyone goes to one address in their browser, logs in, and sees their own games and characters. Nobody needs to "host".

![Your games: the dashboard after logging in to Lantern Server](docs/screenshots/server-dashboard.jpg)

### Lantern Server (the easy way, Windows or Linux)

Each release of this repo has a **Lantern Server** download: `Lantern-Server-<version>-windows-x64.zip` (or `-linux-x64` / `-linux-arm64`). It brings its own Node, so nothing else needs installing.

1. Unzip it somewhere permanent, e.g. `C:\Lantern Server`.
2. Double-click **Install.cmd** (Linux: `sudo ./install.sh`). It asks for a GM password and a port, installs the **Lantern Server** service (starts with Windows, restarts itself if it stops), opens the firewall for your home network, and can connect your own address through a Cloudflare Tunnel.
3. Open it, type the GM password once, and make your own account: you're the admin.

**Your own address** (e.g. `https://lanternrpg.party`): with the domain on your Cloudflare account, go to *Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared*, name it, copy the long token from the install command, and add a *Public hostname*: your domain, service **HTTP**, URL **localhost:3000**. Paste the token when the installer asks (run Install.cmd again any time; your settings are kept). No router changes, your home address stays private, and it's HTTPS.

**No domain yet?** Press Enter at the token question and say yes to a **temporary address**: a free `https://something-random.trycloudflare.com` that the server keeps running. It changes whenever the server restarts (an update, a reboot), so send players the new one; the current one is always under *People → This server*, with a Copy button. Open Lantern at that address before making invite links, so the links use it. When your domain's ready, run Install.cmd again and paste the token: the temporary address is switched off.

**What everyone sees** at that address: a login page, then **Your games**, laid out like Roll20's: a card for each game they're in, with its picture, name, system, next game (scheduled ones first) and **Launch game**. **Create new game** asks for a name and the game system, and makes you its GM. **Join a game** takes an invite link. A panel on the right shows **member since** and **time played** (counted while you're at a table), and where that time went.

**For the admin** (*People*):
- every account, with when they joined, how long they've played and when they last played
- **Let anyone make an account**: off, people need an invite link (or you add them); on, the login page has **Make an account** and anyone with your address can sign up and start games
- **Bring campaigns in**: in the desktop app choose *Open campaign folder*, zip that whole folder, upload it here. Campaigns, maps, pictures, handouts and PDFs come across, and you're GM of each. One whose name is taken gets "-2".
- **This server**: the version, **Check for updates** and **Update** (it backs up, downloads the new release from this private repo (using the read-only GitHub token that Install asks for), restarts in about a minute, and puts the old version back by itself if the new one won't start), **Back up now**, and the backups list. Campaigns, accounts and settings are copied to `data\backups\<date>` every day; the last 14 are kept. Uploaded pictures and PDFs aren't in those: copy `data\uploads` and `data\library` now and then.
- **Other campaigns on this server** (under your games): everyone's, with **Run as GM**.

Updates come from this repository's GitHub **Releases**, so a version only reaches the server once it's been released (`git tag vX.Y.Z && git push origin vX.Y.Z`).

### By hand (for development)

```
git clone --recurse-submodules https://github.com/maxspencercheasepriest/Lantern-Plus
cd Lantern-Plus
(cd core && npm ci) && npm ci
GM_PASSWORD=pick-something DATA_DIR=./data npm start
```

### Profile photos

On **Your games**, click the round picture by your name (or **Change photo**) and choose a photo. Lantern crops it to a square and shrinks it in your browser before it's sent, which also drops any hidden details a phone adds, like where the photo was taken. Your photo shows on your profile, in each game's **Players & invites**, in the admin's **People** list, and at the table: in the row of who's here and beside your chat messages. **Remove** goes back to your initial.

### Finding a date, and events

**Date polls.** On a game's card the GM presses **📅 Find a date**, offers two to eight dates and times, and the players answer yes, maybe or no to each (**Vote on dates** on their card, and in Notifications). The best date is highlighted; the GM presses **Choose this** and it becomes the game's next session (on the campaign page and everyone's Your games).

**Events.** **Events** in the top menu is the server's calendar of one-offs: a one-shot, a games night, a convention slot. Anyone can post one with a date, a number of seats, the game system, how long it'll be and what to expect. Others **Take a seat**; once it's full they join a waiting list, and move up if someone drops out. People who like that game system (on their Account page) hear about new events in Notifications, and everyone signed up is reminded as it gets close. When you're ready, **Make it a game** creates the game with you as GM, everyone with a seat as a player, and the event's date as its first session.

### Themes

On a wide screen, **Account → Theme** fills the space either side of Your games with artwork: **Fantasy** (a castle tower at night, a banner and a flickering torch), **1920s** (art deco gold), **Sci-fi** (a starship hull with blinking lights and a ringed planet), **Eldritch altar** (candles on an old stone altar, glowing sigils, things rising from below), **Cyberpunk** (neon towers in the rain), **Second World War** (searchlights over a bombed street, sandbags and planes), **Wild West** (a saloon at sunset, a turning windmill, tumbleweed), **High seas** (a ship's sails under the moon, rolling waves), **Gothic** (a graveyard by gaslight, bats and fog), **Wasteland** (ruined towers, a rusted car, a burning barrel) or **1980s countryside** (fields, pylons, a cooling tower and strange machines at dusk). It goes with your login. Anyone who has asked their device for less motion gets it standing still.

### Dice and token designers on your account

Your photo menu has **🎲 Dice designer** and **🪙 Token designer**: the same designers as at the table, saved to your account. The dice you design there are your dice in every game where you haven't picked others at the table. Saved dice sets and tokens go with your login, so they're in the Dice tab and the Token designer at any table too. Only materials you've unlocked can be used.

### Following, streaks, and dice for GMs and seasons

**Follow** someone from their profile and you'll hear (in Notifications) when they publish or update a module, post an event or open a game to new players. They hear that you've followed them. Profiles show followers and following.

**Play streaks.** Every week with at least half an hour at a table keeps your streak going (weeks run Monday to Sunday, so you have until Sunday night). Your profile card shows 🔥 the weeks in a row; 4, 12 and 52 weeks are achievements.

**Game master dice.** Running sessions earns three materials of their own: **Lantern** (your first session as GM), **Ink and quill** (10) and **Keeper’s seal** (25). Time spent running a game also counts half as much again towards the hours on the dice ladder.

**Seasonal dice.** **Frost** (winter, December to February), **Blossom** (spring), **Sunburst** (summer) and **Harvest** (autumn, a pumpkin with glowing numbers): play for an hour during the season and it's yours for good. Miss it and it comes round again next year. Earn all four for the *All seasons* achievement.

### End of session: kudos and awards

At the end of a game the GM presses **End session…** on the campaign page. Everyone at the table gets a short wrap-up:

- **Kudos:** thank one other player with a tag: Great roleplay, Rules guru, Made me laugh, Brave choice, Team player, Great ideas or Kept us going. Kudos are positive only.
- **MVP of the night**, **best moment** and **best death** (if there was one).
- **Tonight's dice:** the luckiest and the cursed roller (by average d20 over the last six hours, three or more rolls).

It closes when everyone has voted, when the GM presses **Close voting**, or after 15 minutes. The results pop up for everyone and go into the campaign log as *Session awards*. Kudos and MVP wins show on profiles, and earn the **MVP**, **Appreciated** (10 kudos) and **Generous** (give 10) achievements.

### Forum

**Forum** in the top menu, for talking between sessions:

- **Your games:** each game has its own board that only its players (and admins) can see, for in-character letters, theories and "who's bringing snacks". Get there from **Board** on a game's card, or **Discussion board** on the campaign page at the table.
- **Everyone:** General, Looking for players, Show your module, Help and ideas.
- **Game systems:** a board for each one Lantern knows.

Threads have replies, reactions (👍 ❤️ 😂 🎲 😱 🐙), Markdown (**bold**, *italic*, lists) and **@Name** mentions. A mention, or a reply in a thread you've posted in, shows up in Notifications. You can edit or delete your own posts; admins (and a game's GM on its board) can delete anything and pin or lock threads.

### Profiles and achievements

Everyone has a profile: click a name or photo anywhere (Players & invites, People, join requests, reviews, a module's author, or the names at the top of the table) or **Your profile** in the menu under your photo. It shows their photo, about-me, the games they like, time at the table, sessions played and run, dice stats (rolls, natural 20s and 1s, average d20), their achievements, their dice collection and the modules they've published.

There are 25 achievements, earned as you go and announced at the table the moment you get one (they're in Notifications too):

- **Rolling:** First roll, Natural 20, Twenty twenties, Critical fumble, Cursed (three natural 1s in a row), Against the odds (01 on percentile dice), Doom (100), A thousand rolls
- **Playing:** Pull up a chair, Regular (10 sessions of one game), Old hands (25), Tourist (3 systems), Polyglot (5), Marathon (100 hours)
- **Running games:** Storyteller (5 sessions as GM), Maestro (25), Full table (5 or more players)
- **At the table:** MVP, Appreciated (10 kudos), Generous (give 10 kudos)
- **Making:** Author (publish a module), Acclaimed (a module rated 4★ by 3 or more people), Critic (review 3 modules)
- **Collecting:** Collector (10 dice materials), Completionist (all of them)

Pick one as your title on the **Account** page; it shows under your name on your profile. A d20 dropped by advantage or disadvantage doesn't count towards the dice stats.

### Your account

Your photo sits in the top right of every page; click it for a menu: **Notifications** (with how many are new), **Account**, **Change photo**, **Change password**, **People** (admins) and **Log out**. Clicking the photo on your profile card opens the same menu.

**Account** is where you keep your details: a short *About you*, a contact (Discord, say), your time zone and the games you like. GMs see these, with your photo, when you ask to join their game. It's also where you choose which notifications you get, see how many devices you're logged in on (and log the others out), change your password, and delete your account (with your password; the only admin has to make someone else an admin first). Your login name can't be changed yet.

### Notifications

Open **Notifications** from the menu under your photo (the red number on your photo is how many are new) for what's happened:

- **Coming up:** your games with a session in the next two weeks, with **Launch**.
- **Updates:** a new version of a module in your library.
- **Dice unlocked:** each material as you earn it.
- **Reviews:** someone reviewed one of your modules.
- **Asking to join:** someone wants a seat in a game you run (**Answer** opens Players & invites), and answers to your own requests.

Opening the list marks everything as seen.

### Earned dice

Everyone has the everyday dice finishes (gloss, matte, metal, glass, pearl). The fifteen materials are earned by playing on this server, counted from your account:

| | Material | Unlocks |
|---|---|---|
| 1 | Iron | when you join your first game |
| 2 | Oak | when you're in 3 games |
| 3 | Copper | when you're in 5 games |
| 4 | Bone | after 5 hours at the table |
| 5 | Garnet | 10 hours |
| 6 | Jade | 15 hours |
| 7 | Silver | 20 hours |
| 8 | Obsidian | 30 hours |
| 9 | Arcane | 40 hours |
| 10 | Dragonbone | 50 hours |
| 11 | Celestial | 75 hours |
| 12 | Eldritch | 100 hours |
| 13 | Royal | 150 hours |
| 14 | Void | 200 hours |
| 15 | The First Dice | 300 hours |

And seven creator materials, for making modules:

| Material | Unlocks |
|---|---|
| Wood | add someone's module to your library |
| Stone | publish a module |
| Gold leaf | publish an update to one of your modules |
| Ivory | get your first review |
| Galaxy | publish 3 modules |
| Molten | get 5 reviews of your modules |
| Runes | have your modules in 10 people's libraries |

You get a "New dice unlocked!" message at the table the moment you earn one (or next time you join, if it happened elsewhere). Locked materials show in **Dice → Your dice** with how far you've got, and your profile on **Your games** shows the next one. The ladder is `LADDER` in `addon/diceunlocks.js`. In the free desktop app, every material is unlocked.

### Marketplace and library

Lantern Server has a **Marketplace** of campaigns and scenarios published by the GMs on it, and everyone has their own **Library** of the ones they've added.

![The marketplace on Lantern Server](docs/screenshots/marketplace.jpg)

- **Publishing:** in a game you run, open the campaign page and press **Publish…**. Pick what goes in (scenes with their maps, walls and doors; your notes; handouts; NPC sheets; music; any PDFs from the library), a cover picture, and **Private** or **Public**. Chat, players' characters, write-ups, uncovered fog, found secret doors and who's played are always left out.
- **Private** modules stay on this server: for something you own a copy of but can't hand out, like a published adventure you've prepped. **Public** ones can also be exported, so only publish your own material, or things you have permission for, as public: Lantern asks you to tick a box saying so.
- **Adding and starting:** press **Add to library**, then **Start a game** (or pick it in **Create new game**). You get a fresh copy with you as its GM.
- **Updates:** publishing again makes a new version. Anyone with it in their library sees **Updated**; games already started from it stay as they were.
- **Reviews:** one review per person, 1 to 5 stars with a few words. You can't review your own.
- **Export and import:** a public module exports as one `.lantern` file (up to 2 GB) with its pictures, music and PDFs. **Import a .lantern file** on another Lantern Server puts it in that marketplace and your library. A `.lantern` file is Lantern's own format (not a zip), so browsers like Safari leave it alone; older zip-style `.lantern` files, and a module folder someone zipped up again, still import.
- **Withdraw** takes it out of the marketplace (anyone who added it keeps it). Admins can **Take down** anything, which also removes it from everyone's library.

### Character cards

**🃏 Character cards** in your photo menu makes a trading card for any character in your vault (the core's card designer). **Show on my profile** puts it on your profile and next to your requests to join games; **Keep with the character** saves it with the character. A vault character's **🃏 Card** button opens it there.

### Game plugins in the marketplace

At a table, a GM's game plugins (Library ▸ Plugins) have **Publish…**, which puts one in the marketplace, private or public. Publishing the same plugin again makes a new version. In the marketplace and your library a plugin shows 🧩: **Turn on in a game…** picks one of the games you run and turns it on there (then choose it as the game in the Scene tab), and public ones can be downloaded as a `.zip` for any Lantern.

### Server plugins (Discord and your own)

In **People** (admins), **Server plugins** connect this Lantern to other things. **Discord** is built in: paste a channel's webhook (channel settings ▸ Integrations ▸ Webhooks) and pick what it posts — a table opening, the next session set by a date poll, session awards, new events, modules and forum threads, and if you like big rolls and achievements. **Send a test** checks it. Admins can install their own: a zip with a `plugin.json` (`"kind": "server"`, `settings`) and a `server.mjs` that listens for events (`join`, `roll`, `achievement`, `dice`, `wrapup`, `nextSession`, `event`, `module`, `thread`). They run on the server with full access to it, so only install ones you trust.

### Character vault

**Characters** on My games is your vault: characters kept with your account. In a game, open your character and press **Save to my vault** (saving the same character again updates it). In another game, **Sheets → From my vault** adds a copy.

### Looking for group

GMs can list a game from its card's **Players & invites**: when you play, how many seats, how you play (Lantern video, Discord…), whether new players are welcome, and a few words about it. Listings show on **Looking for group** on My games and on a public page, `/lfg.html`, that anyone can see without logging in.

![A listing on the public Looking for group page](docs/screenshots/looking-for-group.jpg)

Someone asks to join with a short message. If they don't have an account yet, asking makes one, even when sign-up is otherwise closed (only for games that are listed). The GM sees the requests in **Players & invites** (the card says how many are waiting) and presses **Accept**, which adds them to the game, or **Decline**.

---

