# The Last Frame — project notes

A 3D pub pool game for Android, delivered as an installable PWA (Dave's
brief allowed a PWA fallback if a native APK wasn't achievable in this
environment — there is no Android SDK here, so the PWA is the deliverable;
it installs to the home screen, runs fullscreen landscape, and plays fully
offline once loaded).

Run it locally:

```
cd ~/workspace/the-last-frame
python3 -m http.server 8077
# open http://localhost:8077/  (or serve over HTTPS/LAN for a phone)
```

Tests:

```
node test/physics.test.mjs   # physics unit tests
node test/match.test.mjs     # headless AI-vs-AI British 8-ball frames
```

---

## STAGE 1 — playable core (DONE)

### What's in
- **Physics** (`src/physics.js`, pure ES module, no DOM): fixed-timestep
  simulation at 1/1440s with 3 relaxation passes for ball-ball contacts.
  Elastic ball collisions with restitution + tangential "throw", cushion
  rebounds with restitution, tangential friction and side-spin kick,
  sliding→rolling slip model (so follow, draw, stun and masse-curve come out
  of the simulation rather than being scripted), cloth rolling resistance,
  pocket capture with jaw pegs — slow balls drop, fast balls across the jaws
  rattle out. Cue strike takes aim angle, power, tip offset (side/follow/
  draw) and elevation.
- **British 8-ball** (`src/rules.js`): reds & yellows, break, open table,
  colours assigned by first legal pot after the break, black last (early
  black loses; black on the break re-racks). Fouls: cue ball potted, no
  contact, wrong colour first, opponent's ball potted, ball off the table
  (re-spotted). Foul = two visits to the opponent; cue ball potted/off table
  also gives ball-in-hand in the baulk. Ruleset is stated in-game.
  Simplifications vs full EPA rules: no free-ball after a foul snooker, no
  stalemate/deliberate-foul provisions.
- **Modes**: Practice (drag any ball to place it, pot anything, re-rack),
  Play Computer (one AI level), Local Two Player (pass-and-play).
- **AI** (`src/ai.js`): ghost-ball aiming, path-clearance checks, cut-angle
  and distance scoring, simple positional intent (follow/draw choice by
  tangent direction), safety play when no pot is on, gaussian aim error. It
  strikes through the same `Sim.strike()` as the player — no physics
  manipulation.
- **Controls**: drag to aim, Fine Aim toggle, power slider, spin pad (tap
  the strike point on a cue-ball graphic), aiming guideline with ghost ball
  and object-ball direction, left/right-handed control layout. Shots fire
  only from the STRIKE button — camera movement can never shoot.
- **Cameras**: overhead tactical and behind-the-cue, smooth transitions.
- **Presentation**: one British pub — procedural wood floor and brick
  walls, bar with counter, shelves, bottles and mirror, stools, side tables
  and chairs, gilt picture frames, three hanging lamps over the table, warm
  spotlight with soft shadows, equirect environment reflections on
  clearcoat balls. Table has cloth texture, cushion segments and pocket
  wells that mirror the physics layout. Graphics quality setting (pixel
  ratio, shadow size, lamp count).
- **Sound**: WebAudio-synthesised cue strike, ball clicks scaled by impact,
  cushion thuds, pocket drops. No audio files. (Pub ambience loop left out
  of stage 1 as briefed — bad synth murmur is worse than none.)
- **PWA**: manifest (fullscreen, landscape, icons generated in-repo),
  service worker precaching every asset — no CDN anywhere; three.js is
  vendored in `vendor/`. Settings and stats in localStorage. No ads, no
  IAP, nothing locked.

### Tested
- `node test/physics.test.mjs` — 7 tests, all passing: momentum conserved
  across a head-on collision; cushion rebound reflects and loses energy; a
  full-power break simulated substep-by-substep with worst ball overlap
  0.21mm (no tunnelling); slow ball into a pocket centre drops; fast ball
  across the jaws rattles out; draw pulls the cue ball back after contact;
  follow carries it through.
- `node test/match.test.mjs` — AI vs AI plays complete British 8-ball
  frames to a result on 3 seeds (54–102 shots per frame), asserting no
  stuck balls, no overlaps at shot starts, no errors.
- All source files pass `node --check`. Icons verified as valid PNGs.

### NOT tested (honest list)
- Real-device touch feel, and actual frame rate on Dave's phone — no
  device available to this environment. The scene is built to a phone
  budget (one shadow-casting light, quality scaling) but 60fps is a
  target, not a measurement.
- The browser front end has been syntax-checked but not click-tested in a
  real browser session.

### Not yet done at end of stage 1
- Five AI difficulties, full camera set, shot replay → stage 2.
- American 8-ball & 9-ball → stage 3.
- Extra venues, more customisation, achievements → stage 4.
- Online multiplayer → stage 5.
- Final performance/packaging pass → stage 6.

---

## STAGE 2 — AI levels, full camera set, replay (DONE)

### What's in
- **Five AI difficulties** (`AI_LEVELS` in `src/ai.js`): Beginner, Casual,
  Intermediate, Professional, Expert. They differ in aim error (calibrated
  against the real geometry of the game — contact-point error at the object
  ball is what matters, so sigmas run 1.10° down to 0.06°), shot-selection
  quality (weaker levels wander down the candidate list), positional play
  (probability of playing the follow/draw positional choice), safety play
  (probability of ducking a genuinely nasty shot — thin cut or very long —
  for a safety), break power, and a "howler" rate for the weakest levels.
  All levels strike through the same physics; none can touch outcomes.
  Picked from a difficulty page when starting Play Computer.
- **Physics/AI tuning found by testing**: ball-ball "throw" was halved
  (0.09 → 0.035 impulse factor; measured object-ball deflection on a firm
  cut is now ~1°, as on a real table); pocket jaw pegs are recessed like
  real leathers and their reflection normal is biased to spit balls back
  into play; AI shot power is computed backwards from a target
  pocket-arrival speed (~1.8 m/s) instead of a distance guess.
- **Cameras**: Overhead, Behind cue (first-person), Close-up (tighter,
  narrower FOV for precision), Third person (follows the aim, drag to
  offset/zoom), Cinematic (low at cushion height; follows the action while
  balls roll), Free orbit (drag rotates/tilts around the table, pinch
  zooms). The camera button cycles; a default camera lives in Settings.
  In orbit/third-person, dragging moves the camera and the ◀ ▶ buttons aim
  — no camera gesture can fire a shot.
- **Replay**: the last shot is recorded at 30fps; a Replay button appears
  after any shot and plays it back from the cinematic view.

### Tested
- `node test/ai.test.mjs` — identical repeated pot scenario, 40 trials per
  level: Beginner 5%, Professional 28%, Expert 60% pot rates. Difficulties
  are meaningfully separated, and even Expert misses a hard cut sometimes.
- `node test/match.test.mjs` and `node test/physics.test.mjs` — still all
  passing after the throw/jaw changes (frames now finish in 33–47 shots
  at Professional level).
- Front end syntax-checked (`node --check`). Camera/replay code is
  untested in a live browser — same caveat as stage 1.

---

## STAGE 3 — American 8-ball & 9-ball (DONE)

### What's in
- **American 8-ball** (`US8Match` in `src/rules-us.js`): solids & stripes
  with correct numbered balls (stripes, spots, 8 in the middle of the rack
  on the spot, solid+stripe back corners). Open table until a legal pot
  after the break; fouls are scratch, cue off table, no contact, wrong ball
  first, and **no rail after contact** (checked from the event stream);
  any foul gives ball in hand anywhere. 8 early loses; 8 on the break is
  re-spotted; 8 on a foul loses.
- **9-ball** (`NineBallMatch`): diamond rack (1 at the apex on the spot, 9
  in the centre). Lowest ball first; any pot on a legal shot continues;
  the 9 wins whenever legally potted — break, combination, whenever. 9
  potted on a foul or off the table is re-spotted. Three consecutive
  fouls by one player loses the rack (with a warning on the second).
- Both plug into the same match interface as the UK game, so the AI, HUD,
  practice mode and (later) the online server drive them unchanged. The
  menu now offers a game picker (British 8-Ball / American 8-Ball /
  9-Ball) for every mode, and the How It Works page states all three
  rule sets. Ball-in-hand placement respects each game's area (baulk for
  UK and for all breaks; whole table for American fouls).
- **Bug found by testing**: US8 judged first-contact legality against the
  post-shot table, so a legally potted ball (no longer "active") read as
  "wrong ball first" and colours never assigned — a 700-shot stall.
  Legality is now judged on the table as it stood at the strike. The same
  class of fix covers the only-8-left endgame on an open table.

### Tested
- `node test/us.test.mjs` — rack integrity (US8 has 1–15 with the 8 on the
  spot; 9-ball diamond with 1 at apex, 9 in the centre) plus AI-vs-AI full
  racks on 2 seeds per game: US8 finished in 54 and 16 shots, 9-ball in 17
  and 65, all with valid winners and no overlaps or stuck balls.
- UK tests still pass (physics 7/7, AI separation, UK match).
- Front end syntax-checked only — same browser caveat as before.

---

## STAGE 4 — Venues, customisation, achievements (DONE)

### What's in
- **Six venues** on one room system (`buildVenue` in `src/main.js`): the
  flagship British pub, countryside pub (fireplace with a glowing fire and
  its own light, warmer palette), working men's club (stage, darts board,
  plainer walls, more tables), modern sports bar (wall screens, cooler
  light, more stools), tournament venue (no bar, bright neutral light,
  silhouette tables either side, dark surround), underground pool hall
  (dim, brick, extra tables). Each venue changes wall/floor finishes,
  lighting colour/intensity, lamp shade colour, furniture set and dressing
  — not a copy-paste tint. Chosen in Customisation and applied instantly.
- **Customisation**: venue, five cloth colours, six cues, three ball
  designs (Classic, Marble swirl, High contrast — re-skins the balls on
  the table immediately), plus the stage-2 camera preference. Everything
  free, nothing locked, all saved to localStorage.
- **Statistics page** now also tracks venues and game types played.
- **Achievements** (localStorage, purely cosmetic): First Pot, Off the
  Break, Frame Winner, Sharpshooter (4+ pots in a frame), Giant Killer
  (beat Expert), All Three Codes, Venue Hopper, Century of Pots. Unlocks
  toast in-game; an Achievements page lists them. Nothing is gated.

### Tested
- Front end syntax-checked. Venue switching and achievement hooks are
  browser-side and join the "not click-tested" list — the logic they call
  (physics/rules/AI) is the tested core. No new headless tests apply to
  this stage's UI work; the stage-5 server tests will exercise the shared
  modules further.

---

## STAGE 5 — Online multiplayer (DONE, validated locally)

### What's in
- **Server** (`server/server.mjs`, Node + `ws`, run with
  `node server.mjs [port]`, default 8977):
  - Private matches by 4-letter invitation code; public matchmaking queue
    (paired by game + match length); friends play via the code — there is
    no account system, by design.
  - Best-of 1/3/5/7/9 frames; optional shot clock (expiry = a no-contact
    foul, resolved by the rules like any other).
  - **Authoritative**: the server owns the balls, runs the same physics
    and rules modules as single player, and only accepts *intentions* —
    a placement or shot parameters (angle/power/spin). It validates turn,
    placement state and parameter ranges, simulates the shot itself, then
    broadcasts the shot (clients animate it locally) and the resulting
    authoritative state (clients snap to it). There is no message by
    which a client can submit ball positions or scores; unrecognised
    messages are ignored.
  - Reconnection: each player gets a token; a dropped client can resume
    within 2 minutes and receives a full state resync. Rematch by mutual
    agreement. Leaving/disconnect is broadcast to the opponent.
- **Client**: Play Online page with name + configurable server address
  (default `ws://localhost:8977`), create/join/queue flows, room code and
  match score in the HUD, your-turn gating, placement and shooting over
  the wire, automatic reconnect with resync, and a plain-English failure
  message when no server is reachable. Single player never touches the
  network.

### Tested — `server/test-online.mjs` (all 18 checks pass)
Two headless WebSocket clients against the real server:
- Room creation, join by code, match start.
- **Cheat/desync attempts**: shot out of turn → rejected; power=42 →
  rejected; shot before a required placement → rejected; a spoofed
  `{t:'state'}` message claiming a fake score → ignored, server state
  verified intact afterwards.
- A full UK 8-ball frame played shot-by-shot through the server to a
  result, with the score recorded and match-over broadcast.
- Mid-match disconnect + token reconnect: scores and ball count restored
  exactly.
- Rematch: starts only when both players agree, scores reset.
- Public queue pairs two strangers; a 2-second shot clock fouls the idle
  player and passes the turn.
- (Runtime ~3m50s, almost all of it real-time waits in the harness: shot
  cadence, the 4-second frame transition, reconnect sleeps. The server
  itself answers each shot in well under a second. One intermediate
  re-run failed a single check — a race in the *test harness*, whose
  message waiters could miss the server's instant placement reply; the
  harness now polls the live snapshot like the rematch check always did,
  and the suite passes cleanly. No server code changed for it.)

### Not tested
- The browser online UI has not been click-tested against the server in a
  live browser session (same environment limitation as the rest of the
  front end). The protocol it speaks is exactly what the headless test
  exercises.
- Opponent ball-in-hand placement is not streamed live — you see the
  placed position when the server confirms it, not while they drag.

### Hosting online play (for Dave vs Gary) — read before spending anything
Nothing here is set up or paid for; these are the options, with costs
marked as UNVERIFIED estimates to check before deciding:

1. **Same house / same Wi-Fi**: free, works today. Run
   `node server.mjs` on any computer on the network; the other player
   sets the server address to that machine's LAN IP (e.g.
   `ws://192.168.1.50:8977`). No internet needed.
2. **Dave's Legion over Tailscale**: both already use Tailscale. Run the
   server on the Legion; Gary joins the same tailnet (or the device is
   shared with him) and uses the Legion's Tailscale IP. Tailscale Funnel
   could expose it publicly instead — free tier exists but check its
   current terms. Cost: £0 beyond electricity, but the Legion must be on
   and awake for every match.
3. **A small always-on VPS** (the "just works from anywhere" option):
   any £3–6/month-class Linux VPS (typical advertised prices for the
   smallest tier at the usual hosts — UNVERIFIED, prices change) running
   Node + this server behind `wss://` (TLS via a free Let's Encrypt
   certificate, e.g. through Caddy or nginx as a reverse proxy). A domain
   name is optional (raw IP works, TLS is easier with a domain; domains
   run roughly £8–15/year — UNVERIFIED). The server itself is tiny: one
   room's physics costs well under a second of CPU per shot.
4. **Port forwarding on a home router**: free, but exposes your home IP
   and needs the host machine on; Tailscale (option 2) is strictly nicer.

Recommendation: try option 2 first (no cost, no new accounts), and only
consider the VPS if you end up playing from outside each other's networks
often. **Do not sign up for anything on this basis alone — get Milo to
verify current prices/terms first.**

---

## STAGE 6 — Polish, packaging and final summary (DONE)

### Polish applied
- Battery-friendly first run: on a phone (touch + small screen) with no
  saved settings, graphics default to Medium instead of High; desktop and
  any saved choice are untouched.
- Audio context suspends when the tab/app is hidden; the render loop is
  rAF-driven so a backgrounded game costs nothing.
- Service worker cache bumped to `the-last-frame-v2` so existing installs
  pick up Stages 2–6; precache list verified to cover every client asset
  (all 13 files served HTTP 200 from a local static server in the final
  smoke test). Manifest: fullscreen, landscape, 192/512 icons (any +
  maskable), no external references anywhere in the client — a repo-wide
  scan for `http(s)://` in the game code comes back empty apart from the
  SVG XML namespace identifier, which is not a network fetch.

### Final test suite (all run 27 Dec 2026, all passing)
- `test/physics.test.mjs` — 7/7: momentum conservation, cushion rebound,
  full-power break with zero overlaps >0.21mm at every substep, slow
  pocket capture, fast jaw rattle-out, draw and follow.
- `test/match.test.mjs` — AI-vs-AI British 8-ball frames complete
  (33–47 shots at Professional).
- `test/us.test.mjs` — US 8-ball and 9-ball racks + AI-vs-AI frames
  complete with valid winners (16–65 shots).
- `test/ai.test.mjs` — difficulty separation over 40 identical pots:
  Beginner 5%, Professional 28%, Expert 60%.
- `test/levels.test.mjs` — full UK frames at the extremes: Beginner vs
  Beginner 79 shots, Expert vs Expert 62 shots.
- `server/test-online.mjs` — 18/18 (see Stage 5).

### DONE + TESTED (headless, in Node)
- Physics core: fixed-timestep (1/1440) simulation, elastic collisions,
  cushion restitution, sliding→rolling slip model (follow/draw/side),
  pocket capture with jaw tolerance and rattle-outs.
- Rules: British 8-ball (EPA-style fouls, two visits, ball-in-hand in
  baulk), American 8-ball (incl. no-rail-after-contact), 9-ball (lowest
  ball first, three-foul loss) — all three complete AI-vs-AI frames.
- Five AI difficulties on the same physics, measurably separated.
- Online server: authoritative validation, cheat/spoof rejection,
  code rooms, public queue, reconnect/resync, rematch, shot clock —
  18/18 checks with two real WebSocket clients.
- PWA packaging: offline precache, install manifest, generated icons.

### DONE + UNTESTED (built, syntax-checked, not exercised live)
- The entire browser front end (three.js rendering, all six cameras,
  replay, drag aim/fine aim/spin pad, menus, six venues, customisation,
  achievements, settings/stats pages, the Play Online UI): there is no
  browser in this environment to click-test with, and no real phone to
  measure frame rate or touch feel on. The logic it drives is the tested
  core; the online UI speaks exactly the protocol the headless test
  exercises. First run on a real device is the remaining verification.
- Install prompt behaviour and splash rendering on Dave's actual phone.

### NOT DONE (with reasons)
- **Native Android APK**: no Android SDK exists in this environment, so
  a packaged APK cannot be built here. The PWA is the installable
  deliverable ("Add to Home screen" gives a fullscreen app icon) and
  needs nothing from Muse or the internet once installed.
- **Public-internet hosting**: deliberately not set up — it needs an
  account/purchase decision by Dave. Options and UNVERIFIED costs are in
  the Stage 5 hosting section; the server itself is finished and needs
  only somewhere to run.
- Pub ambience loop: skipped by design (a bad synth murmur is worse than
  none; all foley — clicks, thuds, pocket drops — is synthesised).
- Known simplifications, stated in-game where relevant: no free ball
  after a foul snooker (UK), no stalemate/ re-rack negotiation rules,
  opponent's ball-in-hand placement is not streamed live online (you see
  the confirmed position), replay is single-shot and cinematic-angle only.
