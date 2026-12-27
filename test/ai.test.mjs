// AI difficulty sanity: on identical repeated pot scenarios, Expert must
// out-pot Beginner by a wide margin. Run: node test/ai.test.mjs
import assert from 'node:assert';
import { Sim, createBall, mulberry32, TABLE } from '../src/physics.js';
import { AI } from '../src/ai.js';

// A repeatable scenario: cue ball, one red, open table, medium cut to the
// corner. The AI plans; we execute through real physics and count pots.
function trialPot(level, seed) {
  const rand = mulberry32(seed);
  const cue = createBall({ kind: 'cue', x: -0.45, z: 0.12 });
  const red = createBall({ kind: 'red', x: 0.35, z: -0.05 });
  const black = createBall({ kind: 'black', x: 0.457, z: 0.3 });
  const balls = [cue, red, black];
  const fakeMatch = {
    ballInHand: false, isBreak: false,
    legalFirstKinds: () => ['red'],
  };
  const ai = new AI(rand, level);
  const plan = ai.plan(fakeMatch, balls);
  const sim = new Sim(balls);
  sim.strike(plan.angle, plan.power, plan.spin);
  sim.runUntilSettled(20);
  return red.potted;
}

function potRate(level, trials = 40) {
  let pots = 0;
  for (let i = 0; i < trials; i++) if (trialPot(level, 1000 + i * 17)) pots++;
  return pots / trials;
}

const expert = potRate('expert');
const pro = potRate('professional');
const beginner = potRate('beginner');
console.log(`pot rates over 40 identical scenarios: beginner ${(beginner * 100).toFixed(0)}%, professional ${(pro * 100).toFixed(0)}%, expert ${(expert * 100).toFixed(0)}%`);
assert.ok(expert >= 0.55, `expert should pot most of these (${expert})`);
assert.ok(beginner < expert - 0.25, `beginner (${beginner}) must be clearly worse than expert (${expert})`);
console.log('ok - AI difficulties are meaningfully separated');
