// The Last Frame — American pool rules: 8-ball and 9-ball.
// Same interface as the UK Match (rules.js) so the game, the AI and the
// online server can drive any of them. Pure module, no DOM.
//
// American 8-ball (standard casual/WPA-style, stated in-game):
//  - Solids & stripes; table open until a ball is legally potted after the
//    break. Pot on the break keeps the turn, table stays open.
//  - Fouls: scratch, cue ball off table, no contact, wrong group first,
//    no ball to a rail after contact. Any foul = ball in hand anywhere.
//  - 8-ball last: pot it early and you lose; 8 on the break is re-spotted;
//    8 potted on a foul loses. No "two visits" — that's a UK rule.
//
// 9-ball:
//  - Strike the lowest-numbered ball first; any ball potted on a legal
//    shot keeps the turn. The 9 wins whenever it's legally potted,
//    including on the break and on a combination.
//  - Same foul set; ball in hand anywhere. The 9 is re-spotted if potted
//    on a foul or knocked off the table. Three consecutive fouls loses.

import { TABLE } from './physics.js';
import { nameOf } from './rules.js';

export const US8_RULES_TEXT = [
  'American 8-ball: solids & stripes, open table until a ball drops after',
  'the break. Fouls (scratch, no contact, wrong ball first, no rail after',
  'contact) give ball in hand anywhere. The 8 is last — early loses, and',
  'the 8 on the break is re-spotted.',
].join('\n');

export const NINE_RULES_TEXT = [
  '9-ball: hit the lowest-numbered ball first; pot anything on a legal',
  'shot to keep shooting. The 9 wins the moment it drops legally — break,',
  'combination, whenever. Fouls give ball in hand anywhere; three fouls',
  'in a row loses the rack.',
].join('\n');

export function usGroup(num) {
  if (num === 8) return 'eight';
  return num < 8 ? 'solid' : 'stripe';
}

function firstContact(events, cueId, byId) {
  const idx = events.findIndex(e => e.type === 'ballball' && (e.a === cueId || e.b === cueId));
  if (idx === -1) return { kind: null, num: null, idx: -1 };
  const e = events[idx];
  const other = byId.get(e.a === cueId ? e.b : e.a);
  return { kind: other?.kind, num: other?.num, ball: other, idx };
}

function railAfter(events, idx) {
  if (idx === -1) return false;
  return events.slice(idx).some(e => e.type === 'cushion' || e.type === 'pocket');
}

function clampPlace(match, cue, x, z) {
  const maxX = match.isBreak ? TABLE.BAULK_X - TABLE.BALL_R : TABLE.W / 2 - TABLE.BALL_R;
  cue.x = Math.max(-TABLE.W / 2 + TABLE.BALL_R, Math.min(maxX, x));
  cue.z = Math.max(-TABLE.H / 2 + TABLE.BALL_R, Math.min(TABLE.H / 2 - TABLE.BALL_R, z));
}

function activateCue(cue) {
  cue.active = true; cue.potted = false; cue.offTable = false;
  cue.vx = 0; cue.vz = 0; cue.wx = 0; cue.wy = 0; cue.wz = 0;
}

export function respotUs(ball, balls) {
  const spots = [
    { x: TABLE.FOOT_SPOT_X, z: 0 },
    { x: TABLE.FOOT_SPOT_X, z: TABLE.BALL_R * 2.2 },
    { x: TABLE.FOOT_SPOT_X, z: -TABLE.BALL_R * 2.2 },
    { x: TABLE.FOOT_SPOT_X - TABLE.BALL_R * 2.2, z: 0 },
    { x: TABLE.FOOT_SPOT_X + TABLE.BALL_R * 2.2, z: 0 },
    { x: 0, z: 0 },
  ];
  for (const s of spots) {
    const clash = balls.some(b => b !== ball && b.active &&
      Math.hypot(b.x - s.x, b.z - s.z) < TABLE.BALL_R * 2.05);
    if (!clash) {
      ball.x = s.x; ball.z = s.z;
      ball.vx = 0; ball.vz = 0; ball.wx = 0; ball.wy = 0; ball.wz = 0;
      ball.active = true; ball.offTable = false; ball.potted = false;
      return;
    }
  }
}

class USBase {
  constructor(mode) {
    this.mode = mode;
    this.handArea = 'table';
    this.reset(0);
  }
  opponent(p) { return 1 - p; }
  reset(breaker = 0) {
    this.current = breaker;
    this.visits = 1;
    this.groups = null;
    this.ballInHand = false;
    this.isBreak = true;
    this.winner = null;
    this.frameOver = false;
    this.shotCount = 0;
    this.stats = { pots: { 0: 0, 1: 0 }, fouls: { 0: 0, 1: 0 } };
  }
  placeCueBall(balls, x, z) {
    const cue = balls.find(b => b.kind === 'cue');
    activateCue(cue);
    clampPlace(this, cue, x, z);
    this.ballInHand = false;
    return cue;
  }
  remainingGroup(balls, group) {
    return balls.filter(b => b.active && b.kind === 'us' && usGroup(b.num) === group).length;
  }
  dotColor() { return '#f4f1e8'; }
}

export class US8Match extends USBase {
  groupOf(player) { return this.groups ? this.groups[player] : null; }
  legalFirstKinds(balls, player = this.current) {
    // Kinds are all 'us' here; legality is by group, resolved in
    // legalFirstBalls. This returns the ball-number groups for the AI.
    if (!this.groups) return ['us'];
    const g = this.groups[player];
    if (this.remainingGroup(balls, g) === 0) return ['us-eight'];
    return [`us-${g}`];
  }
  legalBalls(balls, player = this.current) {
    const act = balls.filter(b => b.active && b.kind === 'us');
    if (!this.groups) {
      const non8 = act.filter(b => b.num !== 8);
      // If the 8 is the only ball left on an open table, it is live.
      return non8.length ? non8 : act.filter(b => b.num === 8);
    }
    const g = this.groups[player];
    if (this.remainingGroup(balls, g) === 0) return act.filter(b => b.num === 8);
    return act.filter(b => usGroup(b.num) === g);
  }
  onBlack(balls, player = this.current) {
    return !!this.groups && this.remainingGroup(balls, this.groups[player]) === 0;
  }
  statusLine(balls) {
    if (!this.groups) return 'Open table — solids & stripes unclaimed';
    const cur = this.current, other = this.opponent(cur);
    return `${nameOf(cur, this.mode)}: ${this.groups[cur]}s · ${nameOf(other, this.mode)}: ${this.groups[other]}s` +
      (this.onBlack(balls, cur) ? ' · on the 8' : '');
  }
  dotColor(balls) {
    if (!this.groups) return '#f4f1e8';
    return this.groups[this.current] === 'solid' ? '#e9a90c' : '#f4f1e8';
  }

  resolveShot(events, balls) {
    const me = this.current, opp = this.opponent(me);
    const cue = balls.find(b => b.kind === 'cue');
    const byId = new Map(balls.map(b => [b.id, b]));
    const messages = [];
    const wasBreak = this.isBreak;
    this.isBreak = false;
    this.shotCount++;

    const fc = firstContact(events, cue.id, byId);
    const potted = events.filter(e => e.type === 'pocket').map(e => byId.get(e.ball)).filter(Boolean);
    const offTable = events.filter(e => e.type === 'offtable').map(e => byId.get(e.ball)).filter(Boolean);
    const cuePotted = potted.some(b => b.kind === 'cue');
    const cueOff = offTable.some(b => b.kind === 'cue');
    const eight = potted.find(b => b.kind === 'us' && b.num === 8);
    const pottedNums = potted.filter(b => b.kind === 'us').map(b => b.num);
    const pottedKinds = pottedNums.map(n => `us${n}`);

    for (const b of offTable) if (b.kind === 'us') respotUs(b, balls);

    // 8 on the break: re-spot it, no harm done.
    if (wasBreak && eight) {
      respotUs(eight, balls);
      messages.push('8 on the break — re-spotted.');
      const anyPot = pottedNums.length > 0;
      if (!cuePotted && anyPot) messages.push('Potted on the break — shoot again.');
      else if (cuePotted) {
        this.current = opp; this.ballInHand = true;
        messages.push(`Scratch on the break — ball in hand for ${nameOf(opp, this.mode)}.`);
        this.stats.fouls[me]++;
      }
      return { foul: cuePotted, foulReason: cuePotted ? 'Scratch' : null, messages, pottedKinds, gameOver: false };
    }

    let foul = false, foulReason = null;
    const foulSay = (r) => { if (!foul) { foul = true; foulReason = r; } };
    if (cuePotted) foulSay('Scratch — cue ball potted');
    if (cueOff) foulSay('Cue ball off the table');
    if (!fc.ball) foulSay('No ball contacted');
    else {
      // Legality is judged on the table as it stood at the strike — a ball
      // potted by this very shot is no longer "active" by now.
      const inPlay = balls.filter(b => b.active || potted.includes(b) || offTable.includes(b));
      let legalIds;
      if (!this.groups) {
        const non8 = inPlay.filter(b => b.kind === 'us' && b.num !== 8);
        const src = non8.length ? non8 : inPlay.filter(b => b.kind === 'us' && b.num === 8);
        legalIds = new Set(src.map(b => b.id));
      } else {
        const g = this.groups[me];
        const remAtStart = inPlay.filter(b => b.kind === 'us' && usGroup(b.num) === g).length;
        legalIds = remAtStart === 0
          ? new Set(inPlay.filter(b => b.kind === 'us' && b.num === 8).map(b => b.id))
          : new Set(inPlay.filter(b => b.kind === 'us' && usGroup(b.num) === g).map(b => b.id));
      }
      if (!legalIds.has(fc.ball.id)) {
        foulSay(!this.groups && fc.num === 8 ? '8 struck first on an open table' : 'Wrong ball first');
      } else if (!railAfter(events, fc.idx)) {
        foulSay('No rail after contact');
      }
    }

    for (const b of potted) if (b.kind === 'us') this.stats.pots[me]++;

    if (eight) {
      const inPlay = balls.filter(b => b.active || potted.includes(b) || offTable.includes(b));
      const onlyEight = !inPlay.some(b => b.kind === 'us' && b.num !== 8);
      const groupAtStrike = this.groups
        ? this.remainingGroup(balls, this.groups[me]) + potted.filter(b => b.kind === 'us' && usGroup(b.num) === this.groups[me]).length
        : (onlyEight ? 0 : 1);
      if (groupAtStrike === 0 && !foul) {
        this.winner = me; this.frameOver = true;
        messages.push(`8-ball down — ${nameOf(me, this.mode)} wins the rack!`);
      } else {
        this.winner = opp; this.frameOver = true;
        messages.push(foul ? '8 potted on a foul — rack lost.' : '8 potted too early — rack lost.');
      }
      return { foul, foulReason, messages, pottedKinds, gameOver: true };
    }

    // Assignment: first legally potted ball after the break.
    if (!this.groups && !foul && !wasBreak) {
      const first = potted.find(b => b.kind === 'us' && b.num !== 8);
      if (first) {
        const g = usGroup(first.num);
        this.groups = { [me]: g, [opp]: g === 'solid' ? 'stripe' : 'solid' };
        messages.push(`${nameOf(me, this.mode)} takes ${g}s.`);
      }
    }

    const pottedLegal = this.groups
      ? potted.some(b => b.kind === 'us' && usGroup(b.num) === this.groups[me])
      : pottedNums.length > 0;

    if (foul) {
      this.stats.fouls[me]++;
      messages.push(`Foul — ${foulReason}. Ball in hand for ${nameOf(opp, this.mode)}.`);
      this.current = opp;
      this.ballInHand = true;
    } else if (pottedLegal) {
      messages.push('Potted — shoot again.');
    } else {
      this.current = opp;
    }
    if (cuePotted || cueOff) cue.active = false;
    return { foul, foulReason, messages, pottedKinds, gameOver: false };
  }
}

export class NineBallMatch extends USBase {
  lowest(balls) {
    const act = balls.filter(b => b.active && b.kind === 'us');
    return act.length ? act.reduce((a, b) => (a.num < b.num ? a : b)) : null;
  }
  legalFirstKinds(balls) {
    const low = this.lowest(balls);
    return low ? [`us${low.num}`] : [];
  }
  legalBalls(balls) {
    const low = this.lowest(balls);
    return low ? [low] : [];
  }
  onBlack() { return false; }
  statusLine(balls) {
    const low = this.lowest(balls);
    return low ? `Target: the ${low.num} ball` : '';
  }
  dotColor(balls) {
    const low = this.lowest(balls);
    if (!low) return '#f4f1e8';
    const cols = { 1: '#e9a90c', 2: '#1c4f9c', 3: '#c0272d', 4: '#5b2a82', 5: '#e06c1f', 6: '#1e6b34', 7: '#7a2e22', 8: '#17181c', 9: '#e9a90c' };
    return cols[low.num] || '#f4f1e8';
  }
  reset(breaker = 0) {
    super.reset(breaker);
    this.consecFouls = { 0: 0, 1: 0 };
  }

  resolveShot(events, balls) {
    const me = this.current, opp = this.opponent(me);
    const cue = balls.find(b => b.kind === 'cue');
    const byId = new Map(balls.map(b => [b.id, b]));
    const messages = [];
    const wasBreak = this.isBreak;
    this.isBreak = false;
    this.shotCount++;

    const fc = firstContact(events, cue.id, byId);
    const potted = events.filter(e => e.type === 'pocket').map(e => byId.get(e.ball)).filter(Boolean);
    const offTable = events.filter(e => e.type === 'offtable').map(e => byId.get(e.ball)).filter(Boolean);
    const cuePotted = potted.some(b => b.kind === 'cue');
    const cueOff = offTable.some(b => b.kind === 'cue');
    const nine = potted.find(b => b.kind === 'us' && b.num === 9);
    const nineOff = offTable.find(b => b.kind === 'us' && b.num === 9);
    const pottedKinds = potted.filter(b => b.kind === 'us').map(b => `us${b.num}`);
    // The lowest ball is judged as the table stood BEFORE this shot's pots:
    // reconstruct by adding back balls potted or knocked off this shot.
    const preShotNums = balls.filter(b => b.kind === 'us' && (b.active || potted.includes(b) || offTable.includes(b))).map(b => b.num);
    const lowestNum = preShotNums.length ? Math.min(...preShotNums) : null;

    let foul = false, foulReason = null;
    const foulSay = (r) => { if (!foul) { foul = true; foulReason = r; } };
    if (cuePotted) foulSay('Scratch — cue ball potted');
    if (cueOff) foulSay('Cue ball off the table');
    if (offTable.some(b => b.kind === 'us')) foulSay('Ball off the table');
    if (!fc.ball) foulSay('No ball contacted');
    else if (fc.num !== lowestNum) foulSay(`Wrong ball first — the ${lowestNum} was the target`);
    else if (!railAfter(events, fc.idx)) foulSay('No rail after contact');

    for (const b of potted) if (b.kind === 'us' && b.num !== 9) this.stats.pots[me]++;

    // The 9: re-spotted if the shot was a foul or it left the table.
    if ((nine && foul) || nineOff) {
      respotUs(nine || nineOff, balls);
      messages.push('9-ball re-spotted.');
    } else if (nine) {
      this.winner = me; this.frameOver = true;
      messages.push(wasBreak ? `9 on the break! ${nameOf(me, this.mode)} wins the rack!`
        : `9-ball down — ${nameOf(me, this.mode)} wins the rack!`);
      return { foul, foulReason, messages, pottedKinds, gameOver: true };
    }
    for (const b of offTable) {
      if (b.kind === 'us' && b.num !== 9) { /* stays down in 9-ball */ b.potted = false; }
    }

    if (foul) {
      this.stats.fouls[me]++;
      this.consecFouls[me]++;
      if (this.consecFouls[me] >= 3) {
        this.winner = opp; this.frameOver = true;
        messages.push(`Three consecutive fouls — ${nameOf(me, this.mode)} loses the rack.`);
        return { foul, foulReason, messages, pottedKinds, gameOver: true };
      }
      messages.push(`Foul — ${foulReason}. Ball in hand for ${nameOf(opp, this.mode)}.` +
        (this.consecFouls[me] === 2 ? ` ${nameOf(me, this.mode)} is on two fouls — one more loses it.` : ''));
      this.current = opp;
      this.ballInHand = true;
    } else {
      this.consecFouls[me] = 0;
      if (pottedKinds.length > 0) messages.push('Potted — shoot again.');
      else this.current = opp;
    }
    if (cuePotted || cueOff) cue.active = false;
    return { foul, foulReason, messages, pottedKinds, gameOver: false };
  }
}
