// Level coverage: complete UK frames at the two extreme AI difficulties.
// Run: node test/levels.test.mjs
import assert from 'node:assert';
import { Sim, rackBalls, mulberry32 } from '../src/physics.js';
import { Match } from '../src/rules.js';
import { AI } from '../src/ai.js';

function playFrame(seed, level, maxShots) {
  const rand = mulberry32(seed);
  const balls = rackBalls(rand);
  const match = new Match('local');
  const sim = new Sim(balls);
  const ais = [new AI(rand, level), new AI(rand, level)];
  let shots = 0;
  while (!match.frameOver && shots < maxShots) {
    const plan = ais[match.current].plan(match, balls);
    if (plan.place) match.placeCueBall(balls, plan.place.x, plan.place.z);
    else if (!balls.find(b => b.kind === 'cue').active) match.placeCueBall(balls, -0.65, 0);
    sim.strike(plan.angle, plan.power, plan.spin);
    const events = sim.runUntilSettled(30);
    const result = match.resolveShot(events, balls);
    if (result.rerack) {
      const fresh = rackBalls(rand);
      balls.length = 0; balls.push(...fresh);
      match.reset(match.current);
    }
    shots++;
  }
  return { match, shots };
}

for (const [level, seed, cap] of [['beginner', 5, 900], ['expert', 6, 400]]) {
  const { match, shots } = playFrame(seed, level, cap);
  assert.ok(match.frameOver, `${level}: frame finished within ${cap} shots (took ${shots})`);
  console.log(`ok - ${level} vs ${level}: frame finished in ${shots} shots, winner Player ${match.winner + 1}`);
}
console.log('\nLevel coverage test passed');
