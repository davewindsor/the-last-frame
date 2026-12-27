// Online validation: two headless WebSocket clients play a full frame
// against the real server, with cheat attempts, a disconnect/reconnect
// and a rematch. Run: node test-online.mjs   (from the server/ folder)
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { createBall } from '../src/physics.js';
import { Match } from '../src/rules.js';
import { AI } from '../src/ai.js';
import { mulberry32 } from '../src/physics.js';

const PORT = 8979;
const URL = `ws://localhost:${PORT}`;
let failures = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`ok - ${name}`);
  else { failures++; console.log(`FAIL - ${name} ${extra}`); }
}

class Client {
  constructor(name) {
    this.name = name;
    this.ws = null;
    this.state = null;
    this.waiters = [];
    this.messages = [];
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(URL);
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
      this.ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        this.messages.push(m);
        if (m.t === 'state') this.state = m;
        this.waiters = this.waiters.filter(w => !w(m));
      });
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  waitFor(pred, timeoutMs = 15000, label = 'message') {
    // Only messages arriving after this call count — history is full of
    // old errors/states that would false-match.
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error(`timeout waiting for ${label}`)), timeoutMs);
      this.waiters.push((m) => {
        if (pred(m)) { clearTimeout(to); resolve(m); return true; }
        return false;
      });
    });
  }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

// Build a local replica (balls + UK match) from a server snapshot so the
// AI can plan exactly as it does in the single-player game.
function replicaFrom(snap) {
  const balls = snap.balls.map(b => {
    const ball = createBall({ kind: b.kind, num: b.num, x: b.x, z: b.z });
    ball.active = b.active;
    return ball;
  });
  const match = new Match('local');
  match.current = snap.current;
  match.visits = snap.visits;
  match.groups = snap.groups;
  match.ballInHand = snap.ballInHand;
  match.isBreak = snap.isBreak;
  return { balls, match };
}

const rand = mulberry32(2027);
const ai = new AI(rand, 'professional');

async function takeTurn(client, snap) {
  const { balls, match } = replicaFrom(snap);
  const plan = ai.plan(match, balls);
  if (snap.awaitingPlace) {
    const place = plan.place || { x: -0.65, z: 0 };
    client.send({ t: 'place', x: place.x, z: place.z });
    // Poll the live snapshot: the server answers instantly, so a waiter
    // registered after sending can miss the broadcast entirely.
    for (let i = 0; i < 80 && client.state && client.state.awaitingPlace; i++) {
      await new Promise(r => setTimeout(r, 100));
    }
    if (client.state && client.state.awaitingPlace) throw new Error('timeout waiting for placement state');
  }
  client.send({ t: 'shot', angle: plan.angle, power: plan.power, spin: plan.spin });
}

const server = spawn('node', ['server.mjs', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

try {
  await new Promise(r => setTimeout(r, 900));
  check('server started', serverLog.includes('listening'), serverLog);

  const A = new Client('Alice'); await A.connect();
  const B = new Client('Bob'); await B.connect();

  A.send({ t: 'create', name: 'Alice', game: 'uk8', frames: 1, timer: 0 });
  const created = await A.waitFor(m => m.t === 'created', 5000, 'created');
  check('private room created with a code', /^[A-Z2-9]{4}$/.test(created.code), created.code);
  const code = created.code;

  B.send({ t: 'join', code, name: 'Bob' });
  const joined = await B.waitFor(m => m.t === 'joined', 5000, 'joined');
  check('second player joined by code', joined.you === 1);
  B.token = joined.token; A.token = created.token;
  for (let i = 0; i < 50 && !(A.state && A.state.phase === 'play'); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
  await new Promise(r => setTimeout(r, 250));
  check('match started for both players', !!(A.state && B.state && A.state.phase === 'play' && B.state.phase === 'play'));

  // --- cheat / desync attempts ---
  B.send({ t: 'shot', angle: 0, power: 0.5, spin: { x: 0, y: 0 } });
  const err1 = await B.waitFor(m => m.t === 'error', 5000, 'wrong-turn error');
  check('shot out of turn rejected', /Not your turn/.test(err1.message), err1.message);

  A.send({ t: 'shot', angle: 0, power: 42, spin: { x: 0, y: 0 } });
  const err2 = await A.waitFor(m => m.t === 'error', 5000, 'power error');
  check('out-of-range power rejected', /Power out of range/.test(err2.message), err2.message);

  A.send({ t: 'shot', angle: 0, power: 0.5, spin: { x: 0, y: 0 } });
  const err3 = await A.waitFor(m => m.t === 'error', 5000, 'placement error');
  check('shot before required placement rejected', /Place the cue ball/.test(err3.message), err3.message);

  A.send({ t: 'state', balls: [], scores: [99, 0], winner: 0 }); // spoof attempt
  await new Promise(r => setTimeout(r, 350));
  check('client state spoof ignored (server state intact)',
    A.state.balls.length === 16 && A.state.scores[0] === 0,
    `balls=${A.state.balls.length} scores=${A.state.scores}`);

  // --- play the frame, with a disconnect/reconnect in the middle ---
  let shots = 0;
  let reconnected = false;
  while (shots < 400) {
    const snapA = A.state;
    if (!snapA) break;
    if (snapA.phase === 'over') break;
    if (snapA.phase === 'between') { await new Promise(r => setTimeout(r, 300)); continue; }
    const turnClient = snapA.current === 0 ? A : B;
    const stateBefore = turnClient.state;
    await takeTurn(turnClient, snapA);
    shots++;
    // Poll for the shooter's state object to change (states can arrive
    // faster than a waiter can be registered).
    for (let i = 0; i < 100 && turnClient.state === stateBefore; i++) {
      await new Promise(r => setTimeout(r, 100));
    }
    await new Promise(r => setTimeout(r, 30));

    if (!reconnected && shots === 6) {
      // Bob drops mid-match and reconnects with his token.
      const scoresBefore = [...A.state.scores];
      const ballsBefore = A.state.balls.filter(b => b.active).length;
      B.close();
      await new Promise(r => setTimeout(r, 400));
      const B2 = new Client('Bob'); await B2.connect();
      B2.send({ t: 'resume', code, token: B.token });
      const resumed = await B2.waitFor(m => m.t === 'resumed', 5000, 'resumed');
      check('reconnect accepted with token', resumed.you === 1);
      for (let i = 0; i < 50 && !B2.state; i++) await new Promise(r => setTimeout(r, 100));
      check('resync restores scores and balls',
        B2.state.scores[0] === scoresBefore[0] && B2.state.scores[1] === scoresBefore[1] &&
        B2.state.balls.filter(b => b.active).length === ballsBefore,
        `scores ${B2.state.scores} vs ${scoresBefore}`);
      Object.assign(B, B2); // continue as the reconnected Bob
      B.token = B2.token || B.token;
      reconnected = true;
    }
  }
  check('frame played to completion online', A.state && A.state.phase === 'over', `phase=${A.state?.phase} after ${shots} shots`);
  check('match score recorded', A.state && (A.state.scores[0] + A.state.scores[1]) === 1, JSON.stringify(A.state?.scores));
  const mo = A.messages.find(m => m.t === 'matchover') ||
    await A.waitFor(m => m.t === 'matchover', 4000, 'matchover').catch(() => null);
  check('matchover broadcast received', !!mo);

  // --- rematch ---
  A.send({ t: 'rematch' });
  B.send({ t: 'rematch' });
  const rs = await A.waitFor(m => m.t === 'start' && m.rematch, 6000, 'rematch start').catch(() => null);
  check('rematch starts when both players agree', !!rs);
  // Poll the live state (waitFor can match stale messages from the first match).
  let rematchOk = false;
  for (let i = 0; i < 40 && !rematchOk; i++) {
    await new Promise(r => setTimeout(r, 150));
    rematchOk = A.state && A.state.phase === 'play' && A.state.scores[0] === 0 && A.state.scores[1] === 0 && A.state.frameNo === 1;
  }
  check('rematch resets scores', rematchOk, JSON.stringify(A.state && { scores: A.state.scores, frameNo: A.state.frameNo, phase: A.state.phase }));

  A.close(); B.close();

  // --- public matchmaking + shot timer, in a fresh pair ---
  const C = new Client('Carol'); await C.connect();
  const D = new Client('Dan'); await D.connect();
  C.send({ t: 'queue', name: 'Carol', game: 'uk8', frames: 1, timer: 2 });
  const q = await C.waitFor(m => m.t === 'queued', 5000, 'queued');
  check('public queue accepts a player', !!q);
  D.send({ t: 'queue', name: 'Dan', game: 'uk8', frames: 1, timer: 2 });
  await D.waitFor(m => m.t === 'joined', 5000, 'queue join');
  for (let i = 0; i < 50 && !(C.state && C.state.phase === 'play'); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
  check('matchmaking pairs two queued players', C.state && C.state.phase === 'play');
  // Nobody shoots: the 2-second shot clock should foul Carol and pass the turn.
  let timed = null;
  for (let i = 0; i < 90 && !timed; i++) {
    await new Promise(r => setTimeout(r, 100));
    if (C.state && C.state.messages && C.state.messages.some(x => /Shot clock/.test(x))) timed = C.state;
  }
  check('shot clock expires and fouls the idle player', !!timed);
  C.close(); D.close();
} catch (e) {
  failures++;
  console.log('FAIL - exception:', e.message);
} finally {
  server.kill();
}

console.log(failures === 0 ? '\nONLINE TESTS: ALL PASSED' : `\nONLINE TESTS: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
