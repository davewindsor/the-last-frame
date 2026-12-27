// The Last Frame — authoritative online game server.
//
// Design: the server owns the balls, the physics simulation and the rules
// for every room. Clients only ever send INTENTIONS — a cue-ball placement
// or shot parameters (angle, power, spin). The server simulates the shot
// itself with the same physics/rules modules the single-player game uses,
// then broadcasts the shot parameters (so clients can animate the identical
// shot locally) followed by the authoritative resulting state. A client
// cannot move a ball, claim a pot or fake a score: there is simply no
// message that carries client-side state, and anything unrecognised is
// ignored. Shots from the wrong player, shots while balls are moving,
// shots before a required placement, and out-of-range parameters are all
// rejected with an error message.
//
// Run: node server.mjs [port]   (default 8977)

import { WebSocketServer } from 'ws';
import { randomUUID } from 'node:crypto';
import { Sim, rackBalls, rackUS8, rack9, TABLE } from '../src/physics.js';
import { Match } from '../src/rules.js';
import { US8Match, NineBallMatch } from '../src/rules-us.js';

const PORT = parseInt(process.argv[2] || '8977', 10);
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const GAMES = {
  uk8: { rack: rackBalls, MatchClass: Match },
  us8: { rack: rackUS8, MatchClass: US8Match },
  us9: { rack: rack9, MatchClass: NineBallMatch },
};

const rooms = new Map();       // code -> room
const queue = [];              // public matchmaking: [{ws, name, game, frames, timer}]

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(room, obj) {
  for (const p of room.players) if (p) send(p.ws, obj);
}

class Room {
  constructor(code, game, frames, timer) {
    this.code = code;
    this.game = game;
    this.framesTarget = frames;               // best-of N
    this.winsNeeded = Math.floor(frames / 2) + 1;
    this.shotTimerSec = timer || 0;
    this.players = [null, null];              // {ws, name, token, connected}
    this.scores = [0, 0];
    this.frameNo = 0;
    this.phase = 'lobby';                     // lobby | play | between | over
    this.breaker = 0;
    this.rematchVotes = new Set();
    this.timerHandle = null;
    this.lastMessages = [];
    this.newFrame();
  }

  newFrame() {
    const G = GAMES[this.game];
    this.balls = G.rack();
    this.sim = new Sim(this.balls);
    this.match = new G.MatchClass('local');
    this.match.reset(this.breaker);
    this.match.ballInHand = true;             // break is played from baulk
    this.awaitingPlace = true;
    this.frameNo++;
  }

  snapshot(forPlayer) {
    return {
      t: 'state',
      code: this.code,
      game: this.game,
      you: forPlayer,
      phase: this.phase,
      frameNo: this.frameNo,
      framesTarget: this.framesTarget,
      scores: this.scores,
      names: this.players.map(p => p ? p.name : null),
      connected: this.players.map(p => !!(p && p.connected)),
      current: this.match.current,
      visits: this.match.visits,
      groups: this.match.groups,
      ballInHand: this.match.ballInHand,
      awaitingPlace: this.awaitingPlace,
      isBreak: this.match.isBreak,
      frameOver: this.match.frameOver,
      winner: this.match.winner,
      balls: this.balls.map(b => ({
        x: +b.x.toFixed(4), z: +b.z.toFixed(4),
        kind: b.kind, num: b.num, active: b.active,
      })),
      messages: this.lastMessages,
    };
  }

  sendState() {
    this.players.forEach((p, i) => { if (p) send(p.ws, this.snapshot(i)); });
  }

  startTimer() {
    this.clearTimer();
    if (!this.shotTimerSec || this.phase !== 'play' || this.match.frameOver) return;
    this.timerHandle = setTimeout(() => {
      // Shot clock expired: a no-contact foul, resolved by the rules.
      const note = 'Shot clock expired — foul, no shot played.';
      const result = this.match.resolveShot([], this.balls);
      this.afterResolve(result, [], [note]);
    }, this.shotTimerSec * 1000);
  }
  clearTimer() {
    if (this.timerHandle) { clearTimeout(this.timerHandle); this.timerHandle = null; }
  }

  place(playerIdx, x, z) {
    if (this.phase !== 'play') return 'The frame is not in play.';
    if (!this.awaitingPlace) return 'No placement is due.';
    if (this.match.current !== playerIdx) return 'Not your turn.';
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 'Bad placement.';
    this.match.placeCueBall(this.balls, x, z);
    this.awaitingPlace = false;
    this.lastMessages = [];
    this.sendState();
    this.startTimer();
    return null;
  }

  shoot(playerIdx, params) {
    if (this.phase !== 'play') return 'The frame is not in play.';
    if (this.match.current !== playerIdx) return 'Not your turn.';
    const { angle, power, spin } = params || {};
    if (!Number.isFinite(angle) || !Number.isFinite(power)) return 'Bad shot parameters.';
    if (power < 0 || power > 1) return 'Power out of range.';
    if (this.awaitingPlace) return 'Place the cue ball first.';
    const sx = Math.max(-1, Math.min(1, Number(spin?.x) || 0));
    const sy = Math.max(-1, Math.min(1, Number(spin?.y) || 0));
    const elevation = Math.max(0, Math.min(0.6, Number(params.elevation) || 0));
    this.clearTimer();
    const clean = { angle, power, spin: { x: sx, y: sy }, elevation };
    broadcast(this, { t: 'shot', by: playerIdx, ...clean });
    this.sim.strike(angle, power, { x: sx, y: sy }, elevation);
    const events = this.sim.runUntilSettled(30);
    const result = this.match.resolveShot(events, this.balls);
    this.afterResolve(result, events);
    return null;
  }

  afterResolve(result, events = [], prefixMessages = []) {
    this.lastMessages = [...prefixMessages, ...(result.messages || [])];
    if (result.rerack) {
      this.newFrame();
      this.lastMessages = ['Black off the break — re-rack.'];
      this.sendState();
      return;
    }
    if (this.match.frameOver) {
      this.scores[this.match.winner]++;
      this.phase = 'between';
      this.sendState();
      if (this.scores[this.match.winner] >= this.winsNeeded) {
        this.phase = 'over';
        broadcast(this, { t: 'matchover', scores: this.scores, winner: this.match.winner });
        this.sendState();
      } else {
        setTimeout(() => {
          if (this.phase !== 'between') return;
          this.breaker = this.match.opponent(this.breaker);
          this.newFrame();
          this.phase = 'play';
          this.sendState();
          this.startTimer();
        }, 4000);
      }
      return;
    }
    this.awaitingPlace = !!this.match.ballInHand;
    this.sendState();
    this.startTimer();
  }
}

function joinRoom(ws, room, name, playerIdx) {
  const token = randomUUID();
  room.players[playerIdx] = { ws, name: name || `Player ${playerIdx + 1}`, token, connected: true };
  ws._room = room;
  ws._player = playerIdx;
  ws._token = token;
  return token;
}

function startIfReady(room) {
  if (room.players[0] && room.players[1] && room.phase === 'lobby') {
    room.phase = 'play';
    broadcast(room, { t: 'start', code: room.code });
    room.sendState();
    room.startTimer();
  }
}

const wss = new WebSocketServer({ port: PORT });
console.log(`The Last Frame server listening on ws://localhost:${PORT}`);

wss.on('connection', (ws) => {
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    switch (msg.t) {
      case 'create': {
        const game = GAMES[msg.game] ? msg.game : 'uk8';
        const frames = [1, 3, 5, 7, 9].includes(msg.frames) ? msg.frames : 3;
        const timer = Number.isInteger(msg.timer) && msg.timer >= 0 && msg.timer <= 300 ? msg.timer : 0;
        const room = new Room(makeCode(), game, frames, timer);
        rooms.set(room.code, room);
        const token = joinRoom(ws, room, msg.name, 0);
        send(ws, { t: 'created', code: room.code, token, you: 0 });
        room.sendState();
        break;
      }
      case 'join': {
        const room = rooms.get(String(msg.code || '').toUpperCase());
        if (!room) { send(ws, { t: 'error', message: 'No match with that code.' }); break; }
        if (room.players[1] && room.players[1].connected) { send(ws, { t: 'error', message: 'That match is full.' }); break; }
        const token = joinRoom(ws, room, msg.name, 1);
        send(ws, { t: 'joined', code: room.code, token, you: 1 });
        startIfReady(room);
        room.sendState();
        break;
      }
      case 'queue': {
        const game = GAMES[msg.game] ? msg.game : 'uk8';
        const frames = [1, 3, 5, 7, 9].includes(msg.frames) ? msg.frames : 3;
        const timer = Number.isInteger(msg.timer) && msg.timer >= 0 && msg.timer <= 300 ? msg.timer : 0;
        const idx = queue.findIndex(q => q.game === game && q.frames === frames && q.ws !== ws);
        if (idx === -1) {
          queue.push({ ws, name: msg.name, game, frames, timer });
          send(ws, { t: 'queued' });
        } else {
          const host = queue.splice(idx, 1)[0];
          const room = new Room(makeCode(), game, frames, timer);
          rooms.set(room.code, room);
          const t0 = joinRoom(host.ws, room, host.name, 0);
          send(host.ws, { t: 'created', code: room.code, token: t0, you: 0, viaQueue: true });
          const t1 = joinRoom(ws, room, msg.name, 1);
          send(ws, { t: 'joined', code: room.code, token: t1, you: 1, viaQueue: true });
          startIfReady(room);
          room.sendState();
        }
        break;
      }
      case 'place': {
        const room = ws._room;
        if (!room) { send(ws, { t: 'error', message: 'You are not in a match.' }); break; }
        const err = room.place(ws._player, msg.x, msg.z);
        if (err) send(ws, { t: 'error', message: err });
        break;
      }
      case 'shot': {
        const room = ws._room;
        if (!room) { send(ws, { t: 'error', message: 'You are not in a match.' }); break; }
        const err = room.shoot(ws._player, msg);
        if (err) send(ws, { t: 'error', message: err });
        break;
      }
      case 'rematch': {
        const room = ws._room;
        if (!room || room.phase !== 'over') break;
        room.rematchVotes.add(ws._player);
        broadcast(room, { t: 'info', message: `${room.players[ws._player]?.name || 'A player'} wants a rematch (${room.rematchVotes.size}/2).` });
        if (room.rematchVotes.size >= 2) {
          room.rematchVotes.clear();
          room.scores = [0, 0];
          room.frameNo = 0;
          room.breaker = 0;
          room.newFrame();
          room.phase = 'play';
          broadcast(room, { t: 'start', code: room.code, rematch: true });
          room.sendState();
          room.startTimer();
        }
        break;
      }
      case 'resume': {
        const room = rooms.get(String(msg.code || '').toUpperCase());
        if (!room) { send(ws, { t: 'error', message: 'That match has ended.' }); break; }
        const idx = room.players.findIndex(p => p && p.token === msg.token);
        if (idx === -1) { send(ws, { t: 'error', message: 'Reconnect token not recognised.' }); break; }
        room.players[idx].ws = ws;
        room.players[idx].connected = true;
        ws._room = room; ws._player = idx; ws._token = msg.token;
        send(ws, { t: 'resumed', code: room.code, you: idx });
        room.sendState();
        break;
      }
      case 'leave': {
        const room = ws._room;
        if (room) {
          broadcast(room, { t: 'info', message: `${room.players[ws._player]?.name || 'A player'} left the match.` });
          room.players[ws._player] = null;
          room.phase = 'lobby';
          room.clearTimer();
          if (!room.players[0] && !room.players[1]) rooms.delete(room.code);
        }
        ws._room = null;
        break;
      }
      default:
        // Anything else — including any attempt to push client-side state —
        // is ignored by design. The server is the only source of truth.
        break;
    }
  });

  ws.on('close', () => {
    const qi = queue.findIndex(q => q.ws === ws);
    if (qi !== -1) queue.splice(qi, 1);
    const room = ws._room;
    if (room && room.players[ws._player] && room.players[ws._player].ws === ws) {
      room.players[ws._player].connected = false;
      broadcast(room, { t: 'info', message: `${room.players[ws._player].name} disconnected — the match is held for reconnect.` });
      room.sendState();
      // Give them two minutes to come back before the room is recycled.
      setTimeout(() => {
        if (room.players[ws._player] && !room.players[ws._player].connected) {
          room.players[ws._player] = null;
          if (!room.players[0] && !room.players[1]) rooms.delete(room.code);
        }
      }, 120000);
    }
  });
});
