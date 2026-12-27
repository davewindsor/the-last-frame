// The Last Frame — computer opponent.
// The AI never touches physics outcomes: it picks an aim angle, power and
// spin, then strikes through the exact same Sim.strike() a human uses.
// It aims with ghost-ball geometry, checks both ball paths for obstructions,
// prefers easier pots, plays position toward the table centre, and falls
// back to a safety when no pot is on. Errors are aiming noise, scaled by
// shot difficulty — believable misses, not scripted ones.
//
// Five named difficulties (stage 2). They differ in shot selection, aim
// error, positional play and safety judgement — never in physics access.

import { TABLE, getPockets } from './physics.js';

export const AI_LEVELS = {
  beginner:     { label: 'Beginner',     skillDeg: 1.10, pick: 0.20, safety: 0.10, position: 0.0,  breakPower: 0.78, howler: 0.10 },
  casual:       { label: 'Casual',       skillDeg: 0.60, pick: 0.45, safety: 0.30, position: 0.30, breakPower: 0.86, howler: 0.05 },
  intermediate: { label: 'Intermediate', skillDeg: 0.32, pick: 0.72, safety: 0.50, position: 0.60, breakPower: 0.92, howler: 0.02 },
  professional: { label: 'Professional', skillDeg: 0.16, pick: 0.90, safety: 0.70, position: 0.85, breakPower: 0.96, howler: 0.0 },
  expert:       { label: 'Expert',       skillDeg: 0.06, pick: 1.0,  safety: 0.85, position: 1.0,  breakPower: 1.0,  howler: 0.0 },
};

const R = TABLE.BALL_R;

function gauss(rand) {
  // Box-Muller
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function segClear(ax, az, bx, bz, balls, ignoreIds, clearance) {
  // Is the corridor from A to B free of other balls?
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return true;
  for (const b of balls) {
    if (!b.active || ignoreIds.has(b.id)) continue;
    let t = ((b.x - ax) * dx + (b.z - az) * dz) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t, pz = az + dz * t;
    if (Math.hypot(b.x - px, b.z - pz) < clearance) return false;
  }
  return true;
}

export class AI {
  // level: a key of AI_LEVELS, or a params object.
  constructor(rand = Math.random, level = 'professional') {
    this.rand = rand;
    this.params = typeof level === 'string' ? (AI_LEVELS[level] || AI_LEVELS.professional) : level;
    this.skill = this.params.skillDeg * Math.PI / 180;
  }

  // Decide a shot. Returns { place?: {x,z}, angle, power, spin:{x,y} }.
  plan(match, balls) {
    const cue = balls.find(b => b.kind === 'cue');
    const plan = {};

    if (match.ballInHand || !cue.active) {
      plan.place = this.choosePlacement(match, balls);
    }
    const cx = plan.place ? plan.place.x : cue.x;
    const cz = plan.place ? plan.place.z : cue.z;

    if (match.isBreak) {
      // Break: level-dependent power at the apex, a whisper of randomness.
      const apex = balls.filter(b => b.active && b.kind !== 'cue')
        .sort((a, b) => a.x - b.x)[0];
      const angle = Math.atan2(apex.z - cz + gauss(this.rand) * 0.01, apex.x - cx);
      return { ...plan, angle, power: this.params.breakPower, spin: { x: 0, y: 0.05 } };
    }

    const legalKinds = match.legalFirstKinds(balls);
    const targets = typeof match.legalBalls === 'function'
      ? match.legalBalls(balls)
      : balls.filter(b => b.active && legalKinds.includes(b.kind));
    const pockets = getPockets();

    const candidates = [];
    for (const t of targets) {
      for (const p of pockets) {
        // Ghost-ball aim point.
        const pbx = p.x - t.x, pbz = p.z - t.z;
        const pbLen = Math.hypot(pbx, pbz);
        if (pbLen < 1e-6) continue;
        const gx = t.x - (pbx / pbLen) * 2 * R;
        const gz = t.z - (pbz / pbLen) * 2 * R;
        const dCue = Math.hypot(gx - cx, gz - cz);
        const dPot = pbLen;
        // Cut angle between cue->ghost and ball->pocket lines.
        const cax = (gx - cx) / (dCue || 1), caz = (gz - cz) / (dCue || 1);
        const cut = Math.acos(Math.max(-1, Math.min(1, cax * (pbx / pbLen) + caz * (pbz / pbLen))));
        if (cut > 1.25) continue; // >~72 degrees: too thin to bother
        if (!segClear(cx, cz, gx, gz, balls, new Set([cue.id, t.id]), 2 * R * 0.92)) continue;
        if (!segClear(t.x, t.z, p.x, p.z, balls, new Set([cue.id, t.id]), 2 * R * 0.9)) continue;
        // Score: prefer small cuts and short total travel.
        const score = cut * 1.6 + dCue * 0.55 + dPot * 0.75;
        candidates.push({ score, t, p, gx, gz, dCue, dPot, cut });
      }
    }
    candidates.sort((a, b) => a.score - b.score);

    // Shot selection: stronger players reliably pick the best shot; weaker
    // players wander down the list. On a genuinely hard best shot, stronger
    // players are also more likely to duck it and play safe.
    let best = null;
    if (candidates.length) {
      if (this.rand() < this.params.pick || candidates.length === 1) {
        best = candidates[0];
      } else {
        const pool = candidates.slice(0, Math.min(4, candidates.length));
        best = pool[Math.floor(this.rand() * pool.length)];
      }
      // Duck only genuinely nasty shots: a thin cut or a very long one.
      if ((best.cut > 0.8 || best.score > 2.1) && this.rand() < this.params.safety) best = null;
    }

    if (best) {
      const angle = Math.atan2(best.gz - cz, best.gx - cx);
      // Error grows with cut and distance — thin, long pots are missed more.
      // Weaker levels also throw in the occasional complete howler.
      const errSigma = this.skill * (0.55 + best.cut * 0.9 + best.dCue * 0.35);
      let err = gauss(this.rand) * errSigma;
      if (this.rand() < this.params.howler) err += gauss(this.rand) * errSigma * 3.2;
      // Power from physics, not vibes: work backwards from a sensible
      // pocket-arrival speed (~2.1 m/s) through the object ball's roll and
      // the cut's energy transfer to the launch speed the shot needs.
      const vObj = Math.sqrt(1.8 * 1.8 + 2 * 0.30 * best.dPot);
      const vContact = vObj / Math.max(0.35, Math.cos(best.cut));
      const vLaunch = Math.sqrt(vContact * vContact + 2 * 0.85 * best.dCue);
      const power = Math.max(0.15, Math.min(0.85, (vLaunch - 0.6) / (11.5 - 0.6)));
      // Positional intent (only above the level's positional skill): after
      // contact the cue ball leaves along the tangent. Favour follow when
      // the natural tangent points away from the middle of the table, draw
      // when it points toward it — a rough but honest attempt to keep the
      // cue ball in the action.
      const tx = -(best.gz - cz), tz = (best.gx - cx);
      const tLen = Math.hypot(tx, tz) || 1;
      const toCentre = Math.hypot(0 - best.gx, 0 - best.gz);
      const tangentToCentre = ((0 - best.gx) * (tx / tLen) + (0 - best.gz) * (tz / tLen));
      let spinY = 0;
      if (this.rand() < this.params.position && toCentre > 0.25) {
        spinY = tangentToCentre > 0 ? 0.35 : -0.35;
      }
      return { ...plan, angle: angle + err, power, spin: { x: 0, y: spinY } };
    }

    // No pot on: safety. Roll our ball up to a cushion, keep the cue ball
    // honest — just play our ball gently toward the nearest cushion.
    let safe = null;
    for (const t of targets) {
      const d = Math.hypot(t.x - cx, t.z - cz);
      if (!segClear(cx, cz, t.x, t.z, balls, new Set([cue.id, t.id]), 2 * R * 0.92)) continue;
      if (!safe || d < safe.d) safe = { t, d };
    }
    if (safe) {
      // Aim a shade off-centre so the object ball drifts toward the top
      // cushion rather than sitting pretty for the opponent.
      const angle = Math.atan2(safe.t.z - cz, safe.t.x - cx) + gauss(this.rand) * this.skill * 0.7;
      return { ...plan, angle, power: Math.max(0.2, Math.min(0.42, safe.d * 0.35)), spin: { x: 0, y: 0 } };
    }
    // Snookered completely: hit and hope at the nearest legal ball.
    const any = targets[0];
    const angle = any ? Math.atan2(any.z - cz, any.x - cx) : 0;
    return { ...plan, angle, power: 0.5, spin: { x: 0, y: 0 } };
  }

  choosePlacement(match, balls) {
    // Ball in hand: find a spot with a clear, easy pot. Placement area is
    // the baulk on the break (all rule sets) and under UK rules; American
    // rules allow the whole table.
    const targets = typeof match.legalBalls === 'function'
      ? match.legalBalls(balls)
      : balls.filter(b => b.active && match.legalFirstKinds(balls).includes(b.kind));
    const maxX = (match.isBreak || match.handArea === 'baulk') ? TABLE.BAULK_X - R : TABLE.W / 2 - R;
    const pockets = getPockets();
    let best = null;
    for (const t of targets) {
      for (const p of pockets) {
        const pbx = p.x - t.x, pbz = p.z - t.z;
        const pbLen = Math.hypot(pbx, pbz);
        if (pbLen < 1e-6) continue;
        const gx = t.x - (pbx / pbLen) * 2 * R;
        const gz = t.z - (pbz / pbLen) * 2 * R;
        // Place the cue ball behind the ghost point, away from the pocket,
        // inside the baulk, ~0.35m back.
        const back = 0.35;
        const candX = gx - (pbx / pbLen) * back;
        const candZ = gz - (pbz / pbLen) * back;
        if (candX > maxX) continue;
        if (Math.abs(candZ) > TABLE.H / 2 - R) continue;
        const clash = balls.some(b => b.active && b.kind !== 'cue' &&
          Math.hypot(b.x - candX, b.z - candZ) < 2 * R + 0.005);
        if (clash) continue;
        if (!segClear(candX, candZ, gx, gz, balls, new Set([t.id]), 2 * R * 0.92)) continue;
        const score = pbLen;
        if (!best || score < best.score) best = { score, x: candX, z: candZ };
      }
    }
    if (best) return { x: best.x, z: best.z };
    return { x: TABLE.BAULK_X - 0.18, z: 0 };
  }
}
