// Physics unit tests — run with: node test/physics.test.mjs
import assert from 'node:assert';
import {
  Sim, createBall, rackBalls, mulberry32, TABLE, PHYS,
} from '../src/physics.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const R = TABLE.BALL_R;

// 1. Head-on collision conserves momentum (equal masses swap velocities,
//    modulo restitution).
test('head-on collision conserves momentum', () => {
  const a = createBall({ kind: 'cue', x: -0.2, z: 0 });
  const b = createBall({ kind: 'red', x: 0.2, z: 0 });
  a.vx = 2.0;
  const sim = new Sim([a, b]);
  // Step until the collision step, sampling momentum across it.
  let pBefore = null, pAfter = null;
  for (let t = 0; t < 2; t += PHYS.DT) {
    const prev = a.vx + b.vx;
    const evCount = sim.events.length;
    sim.step(PHYS.DT);
    if (sim.events.slice(evCount).some(e => e.type === 'ballball')) {
      pBefore = prev; pAfter = a.vx + b.vx;
      break;
    }
  }
  assert.ok(pBefore !== null, 'collision happened');
  assert.ok(Math.abs(pBefore - pAfter) < 0.01, `momentum ${pBefore} -> ${pAfter}`);
  assert.ok(b.vx > 1.5, `object ball took the velocity (${b.vx.toFixed(2)})`);
  assert.ok(Math.abs(a.vx) < 0.4, `cue ball nearly stopped (${a.vx.toFixed(2)})`);
});

// 2. Cushion rebound: angle out roughly mirrors angle in (with restitution
//    losses), no energy gain.
test('cushion rebound reflects angle and loses energy', () => {
  const a = createBall({ kind: 'cue', x: 0, z: 0 });
  a.vx = 1.0; a.vz = 1.4; // heading for the +z cushion at 45-ish degrees
  const sim = new Sim([a]);
  let bounced = null;
  for (let t = 0; t < 2 && !bounced; t += PHYS.DT) {
    sim.step(PHYS.DT);
    const ev = sim.events.find(e => e.type === 'cushion');
    if (ev) bounced = { vx: a.vx, vz: a.vz };
  }
  assert.ok(bounced, 'ball hit the cushion');
  assert.ok(bounced.vz < 0, 'z velocity reversed');
  const ratioIn = Math.abs(1.0 / 1.4);
  const ratioOut = Math.abs(bounced.vx / bounced.vz);
  assert.ok(ratioOut > ratioIn, 'tangential preserved better than normal (restitution on normal only)');
  const eIn = Math.hypot(1.0, 1.4), eOut = Math.hypot(bounced.vx, bounced.vz);
  assert.ok(eOut < eIn, 'energy lost, not gained');
});

// 3. Hard break shot: at every substep, no two balls overlap (beyond a hair)
//    and nothing tunnels through another ball.
test('break shot produces zero overlaps at every substep', () => {
  const balls = rackBalls(mulberry32(42));
  const sim = new Sim(balls);
  sim.strike(0, 1.0, { x: 0, y: 0.1 }); // full-power break toward +x
  let steps = 0;
  let worstOverlap = 0;
  while (!sim.settled() && steps * PHYS.DT < 20) {
    sim.step(PHYS.DT);
    steps++;
    const act = balls.filter(b => b.active);
    for (let i = 0; i < act.length; i++) {
      for (let j = i + 1; j < act.length; j++) {
        const d = Math.hypot(act[i].x - act[j].x, act[i].z - act[j].z);
        worstOverlap = Math.max(worstOverlap, 2 * R - d);
      }
    }
  }
  assert.ok(sim.settled(), 'break settles');
  assert.ok(worstOverlap < 0.0015, `worst overlap ${worstOverlap.toFixed(4)}m`);
  const potted = balls.filter(b => b.potted).length;
  console.log(`   break: settled after ${(steps * PHYS.DT).toFixed(2)}s, ${potted} potted, worst overlap ${(worstOverlap * 1000).toFixed(2)}mm`);
});

// 4a. Slow ball rolled straight at a pocket drops.
test('slow ball into pocket centre is captured', () => {
  const a = createBall({ kind: 'red', x: TABLE.W / 2 - 0.20, z: TABLE.H / 2 - 0.20 });
  const dir = Math.atan2(TABLE.H / 2 + 0.014 - a.z, TABLE.W / 2 + 0.014 - a.x);
  a.vx = Math.cos(dir) * 0.55; a.vz = Math.sin(dir) * 0.55;
  const sim = new Sim([a]);
  sim.runUntilSettled(6);
  assert.ok(a.potted, 'ball dropped');
});

// 4b. Fast ball fired across the jaws rattles out instead of dropping.
test('fast ball across the jaws rattles out', () => {
  // Aim at the jaw line just beside the corner pocket, fast: it should hit
  // the jaw/cushion area and stay on the table (not be swallowed).
  const a = createBall({ kind: 'red', x: TABLE.W / 2 - 0.55, z: TABLE.H / 2 - R - 0.004 });
  a.vx = 4.5; a.vz = 0.15;
  const sim = new Sim([a]);
  sim.runUntilSettled(8);
  assert.ok(!a.potted, `ball should rattle out, ended potted=${a.potted} at ${a.x.toFixed(2)},${a.z.toFixed(2)}`);
});

// Helper: cue ball's extreme x within the window after first contact,
// stopping if the object ball rebounds off a cushion and hits it again.
function postContactCueX(sy) {
  const cue = createBall({ kind: 'cue', x: -0.55, z: 0 });
  const obj = createBall({ kind: 'red', x: -0.05, z: 0 });
  const sim = new Sim([cue, obj]);
  sim.strike(0, 0.45, { x: 0, y: sy });
  let contactX = null, cueHits = 0, extreme = null;
  for (let t = 0; t < 6; t += PHYS.DT) {
    const before = sim.events.length;
    sim.step(PHYS.DT);
    for (const e of sim.events.slice(before)) {
      if (e.type === 'ballball' && (e.a === cue.id || e.b === cue.id)) {
        cueHits++;
        if (contactX === null) contactX = cue.x;
      }
    }
    if (contactX !== null) {
      extreme = extreme === null ? cue.x : (sy < 0 ? Math.min(extreme, cue.x) : Math.max(extreme, cue.x));
      if (cueHits >= 2 || t > 1.6) break;
    }
    if (sim.settled()) break;
  }
  assert.ok(contactX !== null, 'cue ball reached the object ball');
  return { cueX: extreme, contactX };
}

// 5. Draw shot: cue ball struck with backspin comes back after contact.
test('draw spin pulls the cue ball back after contact', () => {
  const { cueX, contactX } = postContactCueX(-0.8);
  assert.ok(cueX < contactX - 0.10, `cue ball drew back: contact ${contactX.toFixed(2)} -> ${cueX.toFixed(2)}`);
});

// 6. Follow shot: cue ball follows through after contact.
test('follow spin carries the cue ball forward after contact', () => {
  const { cueX, contactX } = postContactCueX(0.8);
  assert.ok(cueX > contactX + 0.04, `cue ball followed through: contact ${contactX.toFixed(2)} -> ${cueX.toFixed(2)}`);
});

console.log(`\n${passed} physics tests passed`);
