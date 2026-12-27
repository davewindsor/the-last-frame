// Headless full-match test: AI vs AI through the real physics and rules.
// Run with: node test/match.test.mjs
import assert from 'node:assert';
import { Sim, rackBalls, mulberry32 } from '../src/physics.js';
import { Match } from '../src/rules.js';
import { AI } from '../src/ai.js';

function playMatch(seed) {
  const rand = mulberry32(seed);
  const balls = rackBalls(rand);
  const match = new Match('local');
  const sim = new Sim(balls);
  const ais = [new AI(rand, 'professional'), new AI(rand, 'professional')];
  let shots = 0;
  const MAX_SHOTS = 600;

  while (!match.frameOver && shots < MAX_SHOTS) {
    const ai = ais[match.current];
    const plan = ai.plan(match, balls);
    if (plan.place) match.placeCueBall(balls, plan.place.x, plan.place.z);
    else if (!balls.find(b => b.kind === 'cue').active) {
      match.placeCueBall(balls, -0.65, 0);
    }
    const cue = balls.find(b => b.kind === 'cue');
    assert.ok(cue.active, `shot ${shots}: cue ball in play`);
    // Sanity: no two balls overlap when a shot starts.
    const act = balls.filter(b => b.active);
    for (let i = 0; i < act.length; i++) {
      for (let j = i + 1; j < act.length; j++) {
        const d = Math.hypot(act[i].x - act[j].x, act[i].z - act[j].z);
        assert.ok(d > 0.050, `shot ${shots}: balls overlap (${d.toFixed(3)})`);
      }
    }
    sim.strike(plan.angle, plan.power, plan.spin);
    const events = sim.runUntilSettled(30);
    assert.ok(events.length > 0, `shot ${shots}: shot produced events`);
    const result = match.resolveShot(events, balls);
    if (result.rerack) {
      const fresh = rackBalls(rand);
      balls.length = 0; balls.push(...fresh);
      match.reset(match.current);
      // Sim holds a reference to the array — same array, new contents. OK.
    }
    shots++;
  }
  return { match, shots };
}

for (const seed of [7, 123, 2026]) {
  const { match, shots } = playMatch(seed);
  assert.ok(match.frameOver, `seed ${seed}: match finished (winner=${match.winner})`);
  assert.ok(match.winner === 0 || match.winner === 1, `seed ${seed}: valid winner`);
  console.log(`ok - seed ${seed}: frame finished in ${shots} shots, winner Player ${match.winner + 1}, ` +
    `pots ${match.stats.pots[0]}-${match.stats.pots[1]}, fouls ${match.stats.fouls[0]}-${match.stats.fouls[1]}`);
}
console.log('\nFull-match simulation test passed');
