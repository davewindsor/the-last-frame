// The Last Frame — British (UK) 8-ball rules, EPA/pub style.
// Pure module: consumes physics events, owns match state. No DOM.
//
// Ruleset implemented (stated in-game too):
//  - Reds & yellows; table is "open" until a player legally pots a colour
//    after the break (balls potted on the break do not assign colours).
//  - Black only once your own colour is cleared; pot it early and you lose.
//    Black potted on the break = re-rack, same breaker.
//  - Fouls: cue ball potted, no ball contacted, wrong colour first, potting
//    the opponent's ball, any ball leaving the table.
//  - Foul penalty: opponent gets TWO visits. If the cue ball was potted or
//    left the table, the opponent also has ball-in-hand in the baulk end.
//  - An object ball that leaves the table is re-spotted on the black spot.
//  - Simplifications vs full EPA rules: no "free ball" after a foul snooker,
//    no deliberate-foul or stalemate provisions.

import { TABLE } from './physics.js';

export const RULES_TEXT = [
  'UK 8-ball, pub rules: reds & yellows, colours are decided by the first',
  'ball legally potted after the break. Black last — pot it early and you',
  'lose the frame. A foul gives your opponent two visits; pot the cue ball',
  'or knock it off the table and they also get ball-in-hand in the baulk.',
].join('\n');

export class Match {
  // mode: 'computer' | 'local' | 'practice'
  constructor(mode = 'local') {
    this.mode = mode;
    this.handArea = 'baulk';       // ball-in-hand is restricted to baulk (UK rules)
    this.reset(0);
  }

  reset(breaker = 0) {
    this.current = breaker;        // player to shoot: 0 or 1
    this.visits = 1;               // visits remaining for current player
    this.groups = null;            // null = open table; else {0:'red',1:'yellow'}
    this.cleared = { 0: false, 1: false };
    this.ballInHand = false;       // cue ball may be placed in baulk
    this.isBreak = true;
    this.winner = null;
    this.frameOver = false;
    this.shotCount = 0;
    this.stats = {
      pots: { 0: 0, 1: 0 },
      fouls: { 0: 0, 1: 0 },
    };
  }

  groupOf(player) { return this.groups ? this.groups[player] : null; }
  opponent(player) { return 1 - player; }

  remaining(balls, kind) {
    return balls.filter(b => b.active && b.kind === kind).length;
  }

  // Kinds the given player may legally contact first right now.
  legalFirstKinds(balls, player = this.current) {
    if (!this.groups) return ['red', 'yellow'];
    const g = this.groups[player];
    if (this.remaining(balls, g) === 0) return ['black'];
    return [g];
  }

  // Ball objects the given player may legally contact first.
  legalBalls(balls, player = this.current) {
    const kinds = this.legalFirstKinds(balls, player);
    return balls.filter(b => b.active && kinds.includes(b.kind));
  }

  onBlack(balls, player = this.current) {
    return !!this.groups && this.remaining(balls, this.groups[player]) === 0;
  }

  // Place the cue ball (ball-in-hand or break). Enforces baulk for
  // ball-in-hand; the break may also only be played from baulk.
  placeCueBall(balls, x, z) {
    const cue = balls.find(b => b.kind === 'cue');
    cue.active = true; cue.potted = false; cue.offTable = false;
    cue.vx = 0; cue.vz = 0; cue.wx = 0; cue.wy = 0; cue.wz = 0;
    cue.x = Math.min(x, TABLE.BAULK_X - TABLE.BALL_R);
    cue.z = Math.max(-TABLE.H / 2 + TABLE.BALL_R, Math.min(TABLE.H / 2 - TABLE.BALL_R, z));
    if (cue.x < -TABLE.W / 2 + TABLE.BALL_R) cue.x = -TABLE.W / 2 + TABLE.BALL_R;
    this.ballInHand = false;
    return cue;
  }

  // Resolve a completed shot. `events` are the physics events from the shot;
  // `balls` is the live ball array (mutated: re-spots, cue ball state).
  // Returns { foul, foulReason, messages[], pottedKinds, gameOver }
  resolveShot(events, balls) {
    const me = this.current;
    const opp = this.opponent(me);
    const cue = balls.find(b => b.kind === 'cue');
    const byId = new Map(balls.map(b => [b.id, b]));
    const messages = [];
    const wasBreak = this.isBreak;
    this.isBreak = false;
    this.shotCount++;

    const firstHitEv = events.find(e => e.type === 'ballball' && (e.a === cue.id || e.b === cue.id));
    const firstHitId = firstHitEv ? (firstHitEv.a === cue.id ? firstHitEv.b : firstHitEv.a) : null;
    const firstHitKind = firstHitId !== null ? byId.get(firstHitId)?.kind : null;

    const potted = events.filter(e => e.type === 'pocket')
      .map(e => byId.get(e.ball)).filter(Boolean);
    const offTable = events.filter(e => e.type === 'offtable')
      .map(e => byId.get(e.ball)).filter(Boolean);
    const cuePotted = potted.some(b => b.kind === 'cue');
    const cueOff = offTable.some(b => b.kind === 'cue');
    const blackPotted = potted.some(b => b.kind === 'black');
    const pottedKinds = potted.filter(b => b.kind !== 'cue').map(b => b.kind);

    // Black on the break: re-rack (signalled to the caller).
    if (wasBreak && blackPotted) {
      return { foul: false, rerack: true, messages: ['Black off the break — re-rack, same breaker.'], pottedKinds, gameOver: false };
    }

    let foul = false;
    let foulReason = null;
    const foulSay = (reason) => { if (!foul) { foul = true; foulReason = reason; } };

    if (cuePotted) foulSay('Cue ball potted');
    if (cueOff) foulSay('Cue ball off the table');
    if (offTable.some(b => b.kind !== 'cue')) foulSay('Ball off the table');
    if (!firstHitKind) foulSay('No ball contacted');
    else {
      const legal = this.legalFirstKinds(balls, me);
      // On an open table the black may not be struck first.
      if (!legal.includes(firstHitKind)) {
        foulSay(firstHitKind === 'black' && !this.groups
          ? 'Black struck first on an open table'
          : 'Wrong colour first');
      }
    }
    // Potting the opponent's ball is a foul (it stays down).
    if (this.groups && potted.some(b => b.kind === this.groups[opp])) {
      foulSay("Opponent's ball potted");
    }

    for (const b of potted) if (b.kind !== 'cue') this.stats.pots[me]++;

    // Early black = loss; black with any foul = loss. "On the black" is
    // judged at the moment of the strike, so potting your last colour and
    // the black in one shot still loses.
    if (blackPotted) {
      const groupAtStrike = this.groups
        ? this.remaining(balls, this.groups[me]) + potted.filter(b => b.kind === this.groups[me]).length
        : 1;
      const wasOnBlack = groupAtStrike === 0;
      if (wasOnBlack && !foul) {
        this.winner = me;
        this.frameOver = true;
        messages.push(`Black down — ${nameOf(me, this.mode)} wins the frame!`);
      } else {
        this.winner = opp;
        this.frameOver = true;
        messages.push(foul ? 'Black potted on a foul shot — frame lost.' : 'Black potted too early — frame lost.');
      }
      return { foul, foulReason, messages, pottedKinds, gameOver: true };
    }

    // Re-spot object balls that left the table.
    for (const b of offTable) {
      if (b.kind === 'cue') continue;
      respot(b, balls);
    }

    // Colour assignment: first legally potted colour after the break.
    let assigned = false;
    if (!this.groups && !foul && !wasBreak) {
      const firstColour = pottedKinds.find(k => k === 'red' || k === 'yellow');
      if (firstColour) {
        this.groups = { [me]: firstColour, [opp]: firstColour === 'red' ? 'yellow' : 'red' };
        assigned = true;
        messages.push(`${nameOf(me, this.mode)} takes ${firstColour}s.`);
      }
    }

    const pottedOwn = this.groups
      ? potted.some(b => b.kind === this.groups[me])
      : pottedKinds.some(k => k === 'red' || k === 'yellow');
    const pottedAnyColour = pottedKinds.length > 0;

    if (foul) {
      this.stats.fouls[me]++;
      messages.push(`Foul — ${foulReason}. ${nameOf(opp, this.mode)} has two visits.`);
      this.current = opp;
      this.visits = 2;
      if (cuePotted || cueOff) {
        this.ballInHand = true;
        messages.push('Ball in hand in the baulk end.');
      }
    } else if (pottedAnyColour && (pottedOwn || !this.groups)) {
      // Legal pot: the visit continues.
      if (!assigned) messages.push(`${pottedKinds[0] === 'black' ? 'Black' : 'Ball'} potted — shoot again.`);
    } else {
      // Nothing (legally) potted: the visit ends.
      this.visits--;
      if (this.visits <= 0) {
        this.current = opp;
        this.visits = 1;
      } else {
        messages.push(`${nameOf(me, this.mode)} — second visit.`);
      }
    }

    if (cuePotted || cueOff) {
      cue.active = false; // caller places it via placeCueBall
    }
    return { foul, foulReason, messages, pottedKinds, gameOver: false };
  }
}

function respot(ball, balls) {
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
      ball.active = true; ball.offTable = false;
      return;
    }
  }
}

export function nameOf(player, mode) {
  if (mode === 'practice') return 'You';
  if (mode === 'computer') return player === 0 ? 'You' : 'Computer';
  return player === 0 ? 'Player 1' : 'Player 2';
}
