// Headless full-rack tests for the American games: AI vs AI through real
// physics and the US rules. Run: node test/us.test.mjs
import assert from 'node:assert';
import { Sim, rackUS8, rack9, mulberry32 } from '../src/physics.js';
import { US8Match, NineBallMatch } from '../src/rules-us.js';
import { AI } from '../src/ai.js';

function playRack(seed, rackFn, MatchClass, label) {
  const rand = mulberry32(seed);
  const balls = rackFn(rand);
  const match = new MatchClass('local');
  const sim = new Sim(balls);
  const ais = [new AI(rand, 'professional'), new AI(rand, 'professional')];
  let shots = 0;
  const MAX = 700;
  while (!match.frameOver && shots < MAX) {
    const ai = ais[match.current];
    const plan = ai.plan(match, balls);
    if (plan.place) match.placeCueBall(balls, plan.place.x, plan.place.z);
    else if (!balls.find(b => b.kind === 'cue').active) match.placeCueBall(balls, -0.65, 0);
    const cue = balls.find(b => b.kind === 'cue');
    assert.ok(cue.active, `${label} shot ${shots}: cue ball in play`);
    const act = balls.filter(b => b.active);
    for (let i = 0; i < act.length; i++) {
      for (let j = i + 1; j < act.length; j++) {
        const d = Math.hypot(act[i].x - act[j].x, act[i].z - act[j].z);
        assert.ok(d > 0.050, `${label} shot ${shots}: overlap ${d.toFixed(3)}`);
      }
    }
    sim.strike(plan.angle, plan.power, plan.spin);
    const events = sim.runUntilSettled(30);
    const result = match.resolveShot(events, balls);
    if (result.rerack) { /* US games re-spot instead; no full re-rack path */ }
    shots++;
  }
  assert.ok(match.frameOver, `${label} seed ${seed}: rack finished in ${shots} shots (winner=${match.winner})`);
  console.log(`ok - ${label} seed ${seed}: rack finished in ${shots} shots, winner Player ${match.winner + 1}, pots ${match.stats.pots[0]}-${match.stats.pots[1]}, fouls ${match.stats.fouls[0]}-${match.stats.fouls[1]}`);
  return shots;
}

// Rack integrity checks.
{
  const b8 = rackUS8(mulberry32(3));
  const nums = b8.filter(b => b.kind === 'us').map(b => b.num).sort((a, b) => a - b);
  assert.deepEqual(nums, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 'US8 rack has 1-15');
  const eight = b8.find(b => b.num === 8);
  assert.ok(Math.abs(eight.x - 0.457) < 0.001 && Math.abs(eight.z) < 0.001, '8 on the spot');
  const b9 = rack9(mulberry32(3));
  const nums9 = b9.filter(b => b.kind === 'us').map(b => b.num).sort((a, b) => a - b);
  assert.deepEqual(nums9, [1, 2, 3, 4, 5, 6, 7, 8, 9], '9-ball rack has 1-9');
  const nine = b9.find(b => b.num === 9);
  const one = b9.find(b => b.num === 1);
  assert.ok(Math.abs(one.x - 0.457) < 0.001, '1 at the apex on the spot');
  assert.ok(nine.x > one.x, '9 behind the apex');
  console.log('ok - rack integrity (US8 1-15 with 8 on spot; 9-ball diamond with 1 apex, 9 centre)');
}

playRack(11, rackUS8, US8Match, 'US8');
playRack(99, rackUS8, US8Match, 'US8');
playRack(11, rack9, NineBallMatch, '9ball');
playRack(99, rack9, NineBallMatch, '9ball');
console.log('\nAmerican modes test passed');
