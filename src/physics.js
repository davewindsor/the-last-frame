// The Last Frame — pool physics core.
// Pure ES module: no DOM, no three.js. Importable from Node for unit tests
// and from the browser for the game. Fixed-timestep simulation; outcomes are
// never scripted — everything below is one consistent simulation.
//
// Coordinates: metres, on the table plane. x = table length axis, z = width
// axis (matches three.js ground plane; y is up and unused here).
// Angular velocity is a full 3-vector (wx, wy, wz); wy is side spin
// ("english"), wx/wz encode follow/draw through the slip model.

export const TABLE = {
  // Playing area, cushion-nose to cushion-nose (7ft UK table ≈ 72" x 36").
  W: 1.829,
  H: 0.914,
  BALL_R: 0.026,          // 52mm ball (UK balls are 51mm; 52 plays better)
  BAULK_X: -0.457,        // baulk line x (D end is -x)
  FOOT_SPOT_X: 0.457,     // black spot x
};

export const PHYS = {
  DT: 1 / 1440,           // fixed timestep (s) — a break-speed ball moves
                          // ~8mm per substep, well under a ball radius
  G: 9.81,
  MU_SLIDE: 0.20,         // sliding friction ball/cloth
  ROLL_DECEL: 0.30,       // rolling resistance (m/s^2) — lively pub cloth
  REST_BALL: 0.95,        // ball-ball restitution
  REST_CUSH: 0.76,        // cushion restitution
  MU_CUSH: 0.22,          // cushion tangential friction
  CUSH_SPIN_GRIP: 0.45,   // how much side spin kicks along the cushion
  THROW: 0.035,           // ball-ball tangential friction (throw) — measured
                          // effect ~1 degree on a firm cut, as on a real table
  STOP_SPEED: 0.012,      // below this a rolling ball is stopped
  MAX_SHOT_SPEED: 11.5,   // full-power break speed (m/s)
};

const POCKETS = buildPockets();
function buildPockets() {
  const { W, H } = TABLE;
  const hw = W / 2, hh = H / 2;
  const list = [];
  // Corners: centres nudged just outside the cushion corner.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    list.push({ x: sx * (hw + 0.014), z: sz * (hh + 0.014), r: 0.046, corner: true });
  }
  // Middles: tighter, as on UK tables.
  for (const sz of [-1, 1]) {
    list.push({ x: 0, z: sz * (hh + 0.018), r: 0.041, corner: false });
  }
  return list;
}
export function getPockets() { return POCKETS; }

// Jaw points: small fixed pegs at each pocket mouth. Balls collide with them
// like tiny cushions, which is what produces a rattle instead of a teleport.
function buildJaws() {
  const { W, H } = TABLE;
  const hw = W / 2, hh = H / 2;
  const jaws = [];
  const jr = 0.006;
  const cg = 0.052;  // corner mouth: cushion ends this far from the corner
  const mg = 0.050;  // middle mouth half-width
  const rec = 0.013; // jaws are recessed off the cushion face, like real
                     // pocket leathers curving away from the playing area
  for (const sz of [-1, 1]) {
    const cornerPocket = (sx) => ({ px: sx * (hw + 0.014), pz: sz * (hh + 0.014) });
    // top/bottom cushions: ends near corners and middles
    for (const sx of [-1, 1]) {
      const cp = cornerPocket(sx);
      jaws.push({ x: sx * (hw - cg), z: sz * (hh + rec), r: jr, px: cp.px, pz: cp.pz });
    }
    const mp = { px: 0, pz: sz * (hh + 0.018) };
    jaws.push({ x: -mg, z: sz * (hh + rec), r: jr, px: mp.px, pz: mp.pz });
    jaws.push({ x: mg, z: sz * (hh + rec), r: jr, px: mp.px, pz: mp.pz });
    // side cushions: ends near corners
    for (const sx of [-1, 1]) {
      const cp = cornerPocket(sx);
      jaws.push({ x: sx * (hw + rec), z: sz * (hh - cg), r: jr, px: cp.px, pz: cp.pz });
    }
  }
  return jaws;
}
const JAWS = buildJaws();
export function getJaws() { return JAWS; }

// Cushion segments: {axis:'x'|'z', at, from, to} — the ball bounces off the
// line coord=at while its other coordinate is within [from,to].
function buildCushions() {
  const { W, H } = TABLE;
  const hw = W / 2, hh = H / 2;
  const cg = 0.052, mg = 0.050;
  const segs = [];
  for (const sz of [-1, 1]) {
    segs.push({ axis: 'z', at: sz * hh, from: -hw + cg, to: -mg });
    segs.push({ axis: 'z', at: sz * hh, from: mg, to: hw - cg });
  }
  for (const sx of [-1, 1]) {
    segs.push({ axis: 'x', at: sx * hw, from: -hh + cg, to: hh - cg });
  }
  return segs;
}
const CUSHIONS = buildCushions();

const DUMMY_EVENTS = { push() {} };
let nextId = 1;
export function createBall(opts = {}) {
  return {
    id: opts.id ?? nextId++,
    kind: opts.kind ?? 'red',      // 'cue' | 'red' | 'yellow' | 'black' | 'us'
    num: opts.num ?? null,         // 1..15 for American balls
    x: opts.x ?? 0, z: opts.z ?? 0,
    vx: 0, vz: 0,
    wx: 0, wy: 0, wz: 0,
    active: true,                  // false once potted / off table
    potted: false,
    offTable: false,
  };
}

const R = TABLE.BALL_R;

export class Sim {
  constructor(balls) {
    this.balls = balls;
    this.events = [];
    this.time = 0;
  }

  cueBall() { return this.balls.find(b => b.kind === 'cue'); }

  // Strike the cue ball. dirAngle in radians (0 = +x). power 0..1.
  // spin: {x: -1..1 side, y: -1..1 follow(+)/draw(-)} contact point on the
  // cue ball face, as a fraction of the ball radius (clamped to miscue limit).
  // elevation: radians of cue elevation (0 = level); high elevation + side
  // spin produces masse curve through the slip model.
  strike(dirAngle, power, spin = { x: 0, y: 0 }, elevation = 0) {
    const cue = this.cueBall();
    if (!cue || !cue.active) return;
    const speed = 0.6 + power * (PHYS.MAX_SHOT_SPEED - 0.6);
    const dx = Math.cos(dirAngle), dz = Math.sin(dirAngle);
    const vh = speed * Math.cos(elevation);
    cue.vx = dx * vh; cue.vz = dz * vh;
    let sx = Math.max(-1, Math.min(1, spin.x));
    let sy = Math.max(-1, Math.min(1, spin.y));
    const mag = Math.hypot(sx, sy);
    if (mag > 1) { sx /= mag; sy /= mag; }
    // A cue strike imparts spin from rest (no pre-existing roll): the tip
    // offset is at most ~half the ball radius before a miscue, and the
    // impulse gives omega = (5/2)(v/R)(offset/R). A centre strike therefore
    // leaves the ball sliding with no spin, exactly as on a real table;
    // striking low enough overcomes the roll direction entirely and the
    // ball travels with genuine backspin.
    const OFF = 0.5;                          // max tip offset, fraction of R
    const rate = 2.5 * (vh / R) * OFF;        // rad/s at full offset
    cue.wx = dz * sy * rate;
    cue.wz = -dx * sy * rate;
    cue.wy = sx * rate * 0.9;
    // Elevation throws the spin axis: a raised cue with side spin curves.
    if (elevation > 0.02 && sx !== 0) {
      const curve = Math.sin(elevation) * sx * rate * 0.55;
      cue.wx += dx * curve; cue.wz += dz * curve;
    }
    this.events.push({ type: 'strike', speed });
  }

  settled() {
    for (const b of this.balls) {
      if (!b.active) continue;
      if (Math.abs(b.vx) > 0.001 || Math.abs(b.vz) > 0.001) return false;
      const u = slip(b);
      if (Math.hypot(u.x, u.z) > 0.01) return false;
    }
    return true;
  }

  // Advance by dt seconds (sub-stepped internally at PHYS.DT).
  step(dt) {
    let remaining = dt;
    while (remaining > 1e-9) {
      const h = Math.min(PHYS.DT, remaining);
      this.substep(h);
      remaining -= h;
      this.time += h;
    }
  }

  // Run until every ball stops (or maxSeconds). Returns collected events.
  runUntilSettled(maxSeconds = 30) {
    const start = this.events.length;
    let t = 0;
    while (!this.settled() && t < maxSeconds) {
      this.substep(PHYS.DT);
      t += PHYS.DT;
    }
    // Snap stragglers to a full stop.
    for (const b of this.balls) {
      if (b.active) { b.vx = 0; b.vz = 0; }
    }
    return this.events.slice(start);
  }

  substep(h) {
    for (const b of this.balls) {
      if (!b.active) continue;
      integrateBall(b, h);
      b.x += b.vx * h;
      b.z += b.vz * h;
    }
    // Ball-ball collisions: a few relaxation passes so a dense rack resolves
    // within the substep instead of carrying overlap into the next one.
    const bs = this.balls;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < bs.length; i++) {
        const a = bs[i]; if (!a.active) continue;
        for (let j = i + 1; j < bs.length; j++) {
          const c = bs[j]; if (!c.active) continue;
          collideBalls(a, c, pass === 0 ? this.events : DUMMY_EVENTS);
        }
      }
    }
    // Pockets, jaws, cushions.
    for (const b of bs) {
      if (!b.active) continue;
      if (checkPocket(b, this.events)) continue;
      for (const jaw of JAWS) collideJaw(b, jaw, this.events);
      collideCushions(b, this.events);
      // Safety net: a ball that somehow escapes the table area is off table.
      if (Math.abs(b.x) > TABLE.W / 2 + 0.09 || Math.abs(b.z) > TABLE.H / 2 + 0.09) {
        b.active = false; b.offTable = true; b.vx = 0; b.vz = 0;
        this.events.push({ type: 'offtable', ball: b.id });
      }
    }
  }
}

// Slip velocity of the contact point (0 = pure rolling).
function slip(b) {
  return { x: b.vx + R * b.wz, z: b.vz - R * b.wx };
}

function integrateBall(b, h) {
  const u = slip(b);
  const uMag = Math.hypot(u.x, u.z);
  const speed = Math.hypot(b.vx, b.vz);
  const muG = PHYS.MU_SLIDE * PHYS.G;
  if (uMag > 1e-5) {
    // Sliding: friction opposes slip; slip magnitude decays at 3.5*mu*g.
    const ux = u.x / uMag, uz = u.z / uMag;
    b.vx -= muG * ux * h;
    b.vz -= muG * uz * h;
    const alpha = (5 * muG / (2 * R));
    b.wx += alpha * uz * h;
    b.wz += alpha * (-ux) * h;
    // Side spin bleeds off while sliding.
    b.wy *= Math.exp(-2.2 * h);
    // If slip would cross zero this step, snap to rolling.
    if (uMag <= 3.5 * muG * h) {
      b.wx = b.vz / R; b.wz = -b.vx / R;
    }
  } else if (speed > 0) {
    // Rolling: rolling resistance + keep spin locked to roll.
    const dec = PHYS.ROLL_DECEL * h;
    if (speed <= dec || speed < PHYS.STOP_SPEED) {
      b.vx = 0; b.vz = 0;
    } else {
      b.vx -= (b.vx / speed) * dec;
      b.vz -= (b.vz / speed) * dec;
    }
    b.wx = b.vz / R; b.wz = -b.vx / R;
    b.wy *= Math.exp(-0.5 * h);
    // Residual side spin on a rolling ball gives a gentle swerve.
    if (Math.abs(b.wy) > 0.5 && speed > 0.05) {
      const lat = b.wy * R * 0.10 * h;
      const px = -b.vz / speed, pz = b.vx / speed;
      b.vx += px * lat; b.vz += pz * lat;
    }
  } else {
    b.wy *= Math.exp(-1.5 * h);
    if (Math.abs(b.wy) < 0.05) b.wy = 0;
  }
}

function collideBalls(a, b, events) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const d2 = dx * dx + dz * dz;
  const minD = 2 * R;
  if (d2 >= minD * minD || d2 === 0) return;
  const d = Math.sqrt(d2);
  const nx = dx / d, nz = dz / d;
  // Separate overlap equally.
  const overlap = (minD - d) / 2 + 1e-6;
  a.x -= nx * overlap; a.z -= nz * overlap;
  b.x += nx * overlap; b.z += nz * overlap;
  // Relative velocity along the normal.
  const rvx = b.vx - a.vx, rvz = b.vz - a.vz;
  const vn = rvx * nx + rvz * nz;
  if (vn >= 0) return; // already separating
  const e = PHYS.REST_BALL;
  const jn = -(1 + e) * vn / 2; // equal masses: impulse per unit mass
  a.vx -= jn * nx; a.vz -= jn * nz;
  b.vx += jn * nx; b.vz += jn * nz;
  // Tangential friction ("throw"): drags the object ball slightly sideways
  // and scrubs a little of the cue ball's path.
  const tx = -nz, tz = nx;
  const vt = rvx * tx + rvz * tz;
  const jt = -vt * PHYS.THROW;
  a.vx -= jt * tx; a.vz -= jt * tz;
  b.vx += jt * tx; b.vz += jt * tz;
  // A cut shot picks up a whisper of spin on the object ball.
  b.wy += vt * 0.35;
  events.push({ type: 'ballball', a: a.id, b: b.id, impulse: Math.abs(jn) });
}

function collideJaw(b, jaw, events) {
  const dx = b.x - jaw.x, dz = b.z - jaw.z;
  const minD = R + jaw.r;
  const d2 = dx * dx + dz * dz;
  if (d2 >= minD * minD || d2 === 0) return;
  const d = Math.sqrt(d2);
  const nx = dx / d, nz = dz / d;
  b.x = jaw.x + nx * minD; b.z = jaw.z + nz * minD;
  // Real jaw faces are angled to spit the ball back into play: bias the
  // reflection normal away from the pocket centre.
  let ox = b.x - jaw.px, oz = b.z - jaw.pz;
  const ol = Math.hypot(ox, oz) || 1;
  ox /= ol; oz /= ol;
  let rx = nx + ox * 0.55, rz = nz + oz * 0.55;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl; rz /= rl;
  const vn = b.vx * rx + b.vz * rz;
  if (vn < 0) {
    const e = 0.5;
    b.vx -= (1 + e) * vn * rx;
    b.vz -= (1 + e) * vn * rz;
    events.push({ type: 'jaw', ball: b.id, impulse: Math.abs(vn) });
  }
}

function checkPocket(b, events) {
  for (const p of POCKETS) {
    const dx = p.x - b.x, dz = p.z - b.z;
    const d = Math.hypot(dx, dz);
    if (d > p.r + R * 0.4) continue;
    const speed = Math.hypot(b.vx, b.vz);
    // Alignment: 1 = travelling straight at the pocket centre.
    let align = 1;
    if (speed > 1e-4) align = (b.vx * dx + b.vz * dz) / (speed * Math.max(d, 1e-4));
    // Capture envelope: slow balls drop from anywhere over the hole; fast
    // balls only drop when well aligned, otherwise the jaws get them.
    const maxSpeed = 0.55 + 7.5 * Math.pow(Math.max(0, align), 3);
    if (d < p.r * 0.72 || (d < p.r && speed < maxSpeed)) {
      b.active = false; b.potted = true; b.vx = 0; b.vz = 0;
      events.push({ type: 'pocket', ball: b.id, speed });
      return true;
    }
  }
  return false;
}

function collideCushions(b, events) {
  for (const s of CUSHIONS) {
    if (s.axis === 'z') {
      const pen = s.at > 0 ? (b.z + R) - s.at : s.at - (b.z - R);
      if (pen <= 0) continue;
      if (b.x < s.from || b.x > s.to) continue;
      const n = s.at > 0 ? 1 : -1;
      if (b.vz * n <= 0) continue;
      b.z = s.at - n * R;
      const vn = b.vz;
      b.vz = -vn * PHYS.REST_CUSH;
      // Tangential friction + side-spin kick along the cushion.
      b.vx = b.vx * (1 - PHYS.MU_CUSH) + (-b.wy * R) * PHYS.CUSH_SPIN_GRIP * n;
      b.wy *= 0.55;
      events.push({ type: 'cushion', ball: b.id, impulse: Math.abs(vn) });
    } else {
      const pen = s.at > 0 ? (b.x + R) - s.at : s.at - (b.x - R);
      if (pen <= 0) continue;
      if (b.z < s.from || b.z > s.to) continue;
      const n = s.at > 0 ? 1 : -1;
      if (b.vx * n <= 0) continue;
      b.x = s.at - n * R;
      const vn = b.vx;
      b.vx = -vn * PHYS.REST_CUSH;
      b.vz = b.vz * (1 - PHYS.MU_CUSH) + (b.wy * R) * PHYS.CUSH_SPIN_GRIP * n;
      b.wy *= 0.55;
      events.push({ type: 'cushion', ball: b.id, impulse: Math.abs(vn) });
    }
  }
}

// Rack for UK 8-ball: apex ball on the foot side of the black spot, black in
// the middle of the triangle (on the spot), one red and one yellow at the
// back corners. `rand` is injectable for deterministic tests.
export function rackBalls(rand = Math.random) {
  const balls = [];
  const cue = createBall({ kind: 'cue', x: TABLE.BAULK_X - 0.18, z: 0 });
  balls.push(cue);
  const kinds = [];
  for (let i = 0; i < 7; i++) kinds.push('red');
  for (let i = 0; i < 7; i++) kinds.push('yellow');
  // Shuffle the 14 colour balls.
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  // Triangle positions, apex pointing toward baulk (-x). Row r (0-based) has
  // r+1 balls. Black sits at row 2, middle — on the spot.
  const positions = [];
  const gap = 2 * R + 0.0004;
  const rowDx = gap * 0.8660254;
  for (let r = 0; r < 5; r++) {
    for (let k = 0; k <= r; k++) {
      positions.push({
        row: r, k,
        x: TABLE.FOOT_SPOT_X + (r - 2) * rowDx,
        z: (k - r / 2) * gap,
      });
    }
  }
  let ki = 0;
  for (const p of positions) {
    if (p.row === 2 && p.k === 1) {
      balls.push(createBall({ kind: 'black', x: p.x, z: p.z }));
    } else {
      balls.push(createBall({ kind: kinds[ki++], x: p.x, z: p.z }));
    }
  }
  return balls;
}

// American 8-ball rack: 15 numbered balls, 8 in the middle of the triangle
// (on the spot), one solid and one stripe at the back corners.
export function rackUS8(rand = Math.random) {
  const balls = [createBall({ kind: 'cue', x: TABLE.BAULK_X - 0.18, z: 0 })];
  const rest = [2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15];
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const gap = 2 * R + 0.0004;
  const rowDx = gap * 0.8660254;
  let ri = 0;
  for (let r = 0; r < 5; r++) {
    for (let k = 0; k <= r; k++) {
      const x = TABLE.FOOT_SPOT_X + (r - 2) * rowDx;
      const z = (k - r / 2) * gap;
      let num;
      if (r === 2 && k === 1) num = 8;             // 8 in the middle, on the spot
      else if (r === 4 && k === 0) num = 1;        // solid back corner
      else if (r === 4 && k === 4) num = 9;        // stripe back corner
      else num = rest[ri++];
      balls.push(createBall({ kind: 'us', num, x, z }));
    }
  }
  return balls;
}

// 9-ball rack: diamond, 1-ball at the apex on the spot, 9 in the centre.
export function rack9(rand = Math.random) {
  const balls = [createBall({ kind: 'cue', x: TABLE.BAULK_X - 0.18, z: 0 })];
  const others = [2, 3, 4, 5, 6, 7, 8];
  for (let i = others.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [others[i], others[j]] = [others[j], others[i]];
  }
  const gap = 2 * R + 0.0004;
  const rowDx = gap * 0.8660254;
  const counts = [1, 2, 3, 2, 1];
  let oi = 0;
  for (let r = 0; r < 5; r++) {
    for (let k = 0; k < counts[r]; k++) {
      const x = TABLE.FOOT_SPOT_X + r * rowDx;
      const z = (k - (counts[r] - 1) / 2) * gap;
      let num;
      if (r === 0) num = 1;
      else if (r === 2 && k === 1) num = 9;
      else num = others[oi++];
      balls.push(createBall({ kind: 'us', num, x, z }));
    }
  }
  return balls;
}

// Deterministic RNG for tests / repeatable racks.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
