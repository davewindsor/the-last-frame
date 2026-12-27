# The Last Frame — 3D Pub Pool

A premium 3D pool game built as an installable web app (PWA). British eight-ball is the primary mode, with American eight-ball and nine-ball included. No ads, no microtransactions, no subscriptions — single-player and practice work fully offline.

## Play it

Once GitHub Pages is switched on for this repo (Settings → Pages → deploy from the `main` branch, root folder), the game is live at:

**https://davewindsor.github.io/the-last-frame/**

Open that on an Android phone and choose **Install app / Add to Home screen** — it then runs standalone and offline like a native app.

Run it locally instead: `python3 -m http.server 8077` in this folder, then open `http://localhost:8077`.

## What's here

- `index.html`, `src/`, `vendor/`, `style.css`, `sw.js`, `manifest.webmanifest`, `icons/` — the game client (three.js vendored locally; no CDN, no build step).
- `server/` — the authoritative online-multiplayer server (Node + WebSocket): private matches by code, public queue, best-of frames, shot clock, reconnect/resync. Run it with `node server.mjs` in `server/` (default port 8977). Online play needs this hosted somewhere reachable — see the hosting section of `NOTES.md`.
- `test/` — headless test suites. Run with Node: physics, AI matches, rules, and the online protocol suite in `server/test-online.mjs`.
- `NOTES.md` — the full build record: what was built stage by stage, what is tested, what is not, and known simplifications.

## Status (27 Dec 2026)

- Physics, rules, AI and the online protocol are tested headlessly and passing (physics 7/7, online suite 18/18, full AI-vs-AI frames in all three game types).
- The browser front end has not yet been click-tested on a real phone — first real-device run is the remaining verification.
- There is no native APK: the game is a PWA by design in this build.

## Working on it

The game code is plain ES modules — no bundler, no build step. Edit files in place, keep everything CDN-free so offline play keeps working, and re-run the suites in `test/` after touching `src/physics.js`, `src/rules*.js` or `src/ai.js`. Please keep `NOTES.md` updated with what changed and what was re-tested.
