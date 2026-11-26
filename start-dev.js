// Run the Lantern core (core/, a git submodule) with the Lantern Plus add-on: logins, Your games, the marketplace.
//   PORT=3000 GM_PASSWORD=pick-something DATA_DIR=./data npm start
// Lantern Server (the Windows/Linux package) does the same from server-edition/start.mjs.
import { startServer } from './core/server.js';
import { lanternPlus } from './addon/index.js';

startServer({ addon: lanternPlus() }).catch((e) => { console.error(e.message); process.exit(1); });
