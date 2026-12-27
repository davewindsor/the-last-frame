// The Last Frame — browser front end: three.js scene, controls, game flow.
// Physics and rules live in physics.js / rules.js / ai.js and are shared
// with the Node test-suite. This file is presentation and input only.

import * as THREE from 'three';
import { Sim, rackBalls, rackUS8, rack9, TABLE, PHYS, getPockets } from './physics.js';
import { Match, RULES_TEXT, nameOf } from './rules.js';
import { US8Match, NineBallMatch, US8_RULES_TEXT, NINE_RULES_TEXT } from './rules-us.js';
import { AI, AI_LEVELS } from './ai.js';
import { SoundBank } from './audio.js';

const R = TABLE.BALL_R;
const BED_Y = 0.80;                 // height of the playing surface
const $ = (id) => document.getElementById(id);

/* ---------------- settings & stats (localStorage) ---------------- */
const _hadSettings = !!localStorage.getItem('tlf_settings');
const settings = Object.assign({
  // Battery-friendly first run: phones start on Medium (still pretty,
  // noticeably cheaper); anything else starts on High. Saved choices are
  // never overridden.
  quality: (_hadSettings || !(navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 500)) ? 'high' : 'medium',
  guide: true,
  sound: true,
  handed: 'right',          // control panel side
  cloth: '#0a5c2e',
  cueTint: '#8a5a2b',
  sensitivity: 1.0,
  camera: 'over',           // default camera mode
  aiLevel: 'intermediate',
  venue: 'pub',
  ballDesign: 'classic',
  onlineUrl: 'ws://localhost:8977',
  playerName: 'Dave',
}, JSON.parse(localStorage.getItem('tlf_settings') || '{}'));
const stats = Object.assign({
  frames: 0, framesWon: 0, framesVsComputer: 0, framesVsComputerWon: 0,
  pots: 0, fouls: 0, breaks: 0, venuesPlayed: [], gamesPlayed: [],
}, JSON.parse(localStorage.getItem('tlf_stats') || '{}'));
function saveSettings() { localStorage.setItem('tlf_settings', JSON.stringify(settings)); }
function saveStats() { localStorage.setItem('tlf_stats', JSON.stringify(stats)); }

/* ---------------- achievements (light-touch, nothing locked) ---------------- */
const ACHIEVEMENTS = [
  { id: 'first-pot', name: 'First Pot', desc: 'Pot your first ball.' },
  { id: 'break-pot', name: 'Off the Break', desc: 'Pot a ball on a break shot.' },
  { id: 'first-frame', name: 'Frame Winner', desc: 'Win a frame.' },
  { id: 'sharpshooter', name: 'Sharpshooter', desc: 'Pot 4 or more balls in a single frame.' },
  { id: 'giant-killer', name: 'Giant Killer', desc: 'Beat the computer on Expert.' },
  { id: 'all-codes', name: 'All Three Codes', desc: 'Play British 8-ball, American 8-ball and 9-ball.' },
  { id: 'globetrotter', name: 'Venue Hopper', desc: 'Play in three different venues.' },
  { id: 'century', name: 'Century Break… of Pots', desc: 'Pot 100 balls across your career.' },
];
const ach = Object.assign({}, JSON.parse(localStorage.getItem('tlf_ach') || '{}'));
function unlock(id) {
  if (ach[id]) return;
  ach[id] = Date.now();
  localStorage.setItem('tlf_ach', JSON.stringify(ach));
  const a = ACHIEVEMENTS.find(x => x.id === id);
  if (a) toast(`Achievement unlocked: ${a.name}`);
}

const sound = new SoundBank(settings.sound);
document.addEventListener('visibilitychange', () => {
  // Don't burn battery (or CPU) in a background tab.
  if (document.hidden && sound.ctx) sound.ctx.suspend();
  else if (!document.hidden && sound.enabled) sound.ensure();
});

/* ---------------- procedural textures ---------------- */
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const woodTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#4a3220'; g.fillRect(0, 0, w, h);
  const rows = 6;
  for (let r = 0; r < rows; r++) {
    const y = (h / rows) * r;
    const shade = 0.85 + Math.random() * 0.35;
    g.fillStyle = `rgb(${74 * shade | 0},${50 * shade | 0},${32 * shade | 0})`;
    g.fillRect(0, y + 1, w, h / rows - 2);
    g.strokeStyle = 'rgba(30,18,8,0.35)';
    for (let i = 0; i < 26; i++) {
      g.beginPath();
      const gy = y + Math.random() * h / rows;
      g.moveTo(0, gy);
      g.bezierCurveTo(w * 0.3, gy + 2, w * 0.7, gy - 2, w, gy);
      g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(0, y, w, 2);
    g.fillRect(Math.random() * w, y, 2, h / rows);
  }
}, [4, 4]);

const brickTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#8d8578'; g.fillRect(0, 0, w, h);
  const bh = 32, bw = 104;
  for (let row = 0; row < h / bh; row++) {
    const off = (row % 2) * bw / 2;
    for (let col = -1; col < w / bw + 1; col++) {
      const x = col * bw + off, y = row * bh;
      const s = 0.8 + Math.random() * 0.45;
      g.fillStyle = `rgb(${122 * s | 0},${66 * s | 0},${48 * s | 0})`;
      g.fillRect(x + 3, y + 3, bw - 6, bh - 6);
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.fillRect(x + 3, y + 3, bw - 6, 5);
      g.fillStyle = 'rgba(0,0,0,0.13)';
      g.fillRect(x + 3, y + bh - 11, bw - 6, 5);
    }
  }
}, [3, 1.6]);

const clothTex = canvasTex(512, 256, (g, w, h) => {
  g.fillStyle = '#cfcfcf'; g.fillRect(0, 0, w, h);
  const img = g.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = 196 + Math.random() * 42;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = n;
  }
  g.putImageData(img, 0, 0);
  g.strokeStyle = 'rgba(120,120,120,0.25)';
  for (let i = 0; i < 380; i++) {
    const x = Math.random() * w, y = Math.random() * h;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + 6 + Math.random() * 10, y); g.stroke();
  }
}, [2, 1]);

const darkWoodTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#2e1d10'; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(12,6,2,0.5)';
  for (let i = 0; i < 60; i++) {
    g.beginPath();
    const y = Math.random() * h;
    g.moveTo(0, y); g.bezierCurveTo(w * 0.3, y + 3, w * 0.7, y - 3, w, y); g.stroke();
  }
  g.strokeStyle = 'rgba(140,100,60,0.16)';
  for (let i = 0; i < 30; i++) {
    g.beginPath();
    const y = Math.random() * h;
    g.moveTo(0, y); g.lineTo(w, y + 2); g.stroke();
  }
}, [1, 1]);

const BALL_BASE = { cue: '#f4f1e8', red: '#b01e28', yellow: '#e9a90c', black: '#17181c' };
const US_SOLID = { 1: '#e9a90c', 2: '#1c4f9c', 3: '#c0272d', 4: '#5b2a82', 5: '#e06c1f', 6: '#1e6b34', 7: '#7a2e22', 8: '#17181c' };
function ballTexture(ball) {
  const design = settings.ballDesign;
  return canvasTex(128, 64, (g, w, h) => {
    let base = BALL_BASE[ball.kind];
    if (design === 'contrast') {
      if (ball.kind === 'red') base = '#d92b36';
      if (ball.kind === 'yellow') base = '#ffc21f';
    }
    let num = null, stripe = false;
    if (ball.kind.startsWith('us')) {
      num = ball.num;
      base = US_SOLID[((num - 1) % 8) + 1];
      stripe = num > 8;
    } else if (ball.kind === 'black') {
      num = 8;
    }
    if (stripe) {
      g.fillStyle = '#f4f1e8'; g.fillRect(0, 0, w, h);
      g.fillStyle = base; g.fillRect(0, h * 0.28, w, h * 0.44);
    } else {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
    }
    if (num !== null && (ball.kind !== 'black' || design !== 'classic')) {
      g.fillStyle = '#f4f1e8';
      g.beginPath(); g.arc(w / 2, h / 2, 13, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#17181c';
      g.font = 'bold 17px Georgia';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(num), w / 2, h / 2 + 1);
    }
    if (ball.kind === 'black' && design === 'classic') {
      g.fillStyle = '#f4f1e8';
      g.beginPath(); g.arc(w / 2, h / 2, 13, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#17181c';
      g.font = 'bold 19px Georgia';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('8', w / 2, h / 2 + 1);
    }
    if (ball.kind === 'cue') {
      g.fillStyle = 'rgba(176,30,40,0.85)';
      g.beginPath(); g.arc(w / 2, h / 2, 3.4, 0, Math.PI * 2); g.fill();
    }
    if (design === 'marble') {
      g.strokeStyle = 'rgba(255,255,255,0.13)';
      for (let i = 0; i < 7; i++) {
        g.beginPath();
        const y = Math.random() * h;
        g.moveTo(0, y); g.bezierCurveTo(w * 0.3, y + 4, w * 0.6, y - 4, w, y); g.stroke();
      }
    }
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(255,255,255,0.20)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.20)');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  });
}

const envTex = canvasTex(512, 256, (g, w, h) => {
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#2a2016');
  grad.addColorStop(0.55, '#171310');
  grad.addColorStop(1, '#0a0908');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  for (const fx of [0.3, 0.5, 0.7]) {
    const rg = g.createRadialGradient(w * fx, h * 0.16, 2, w * fx, h * 0.16, 46);
    rg.addColorStop(0, 'rgba(255,214,150,0.95)');
    rg.addColorStop(1, 'rgba(255,214,150,0)');
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
  }
  const rg = g.createRadialGradient(w * 0.08, h * 0.45, 4, w * 0.08, h * 0.45, 70);
  rg.addColorStop(0, 'rgba(190,205,230,0.5)');
  rg.addColorStop(1, 'rgba(190,205,230,0)');
  g.fillStyle = rg; g.fillRect(0, 0, w, h);
});
envTex.mapping = THREE.EquirectangularReflectionMapping;

/* ---------------- renderer / scene ---------------- */
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0a09);
scene.environment = envTex;
scene.fog = new THREE.Fog(0x0b0a09, 7.5, 14);

const camera = new THREE.PerspectiveCamera(46, 1, 0.05, 60);

const QUALITY = {
  low: { pr: 1, shadow: 512, ballSeg: 20, lamps: 1 },
  medium: { pr: Math.min(devicePixelRatio || 1, 1.6), shadow: 1024, ballSeg: 28, lamps: 2 },
  high: { pr: Math.min(devicePixelRatio || 1, 2), shadow: 2048, ballSeg: 40, lamps: 3 },
};
let Q = QUALITY[settings.quality] || QUALITY.high;

function applySize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  renderer.setPixelRatio(Q.pr);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', applySize);

/* ---------------- lights ---------------- */
scene.add(new THREE.HemisphereLight(0xffe6c0, 0x1a120a, 0.35));
const amb = new THREE.AmbientLight(0xffd9a0, 0.14);
scene.add(amb);

const spot = new THREE.SpotLight(0xffd9a3, 260, 9, 0.62, 0.45, 1.6);
spot.position.set(0, 2.55, 0);
spot.target.position.set(0, BED_Y, 0);
spot.castShadow = true;
spot.shadow.mapSize.set(Q.shadow, Q.shadow);
spot.shadow.bias = -0.0004;
spot.shadow.camera.near = 0.4; spot.shadow.camera.far = 5;
scene.add(spot, spot.target);

const lampLights = [];
for (let i = 0; i < 3; i++) {
  const p = new THREE.PointLight(0xffc98a, 14, 4.6, 1.8);
  p.position.set((i - 1) * 0.62, 1.78, 0);
  scene.add(p);
  lampLights.push(p);
}
const barLight = new THREE.PointLight(0xffb066, 20, 7, 1.9);
barLight.position.set(0, 2.2, -3.1);
scene.add(barLight);

function applyQuality() {
  Q = QUALITY[settings.quality] || QUALITY.high;
  renderer.setPixelRatio(Q.pr);
  spot.shadow.mapSize.set(Q.shadow, Q.shadow);
  if (spot.shadow.map) { spot.shadow.map.dispose(); spot.shadow.map = null; }
  lampLights.forEach((l, i) => { l.visible = i < Q.lamps; });
}

/* ---------------- venues ----------------
   One room system, six genuinely distinct venues: geometry is shared, but
   wall/floor finishes, lighting colour and intensity, furniture sets and
   dressing differ per venue (see VENUES). The flagship is the British pub. */
const VENUES = {
  pub: {
    label: 'The Local — British pub', wall: 'brick', wallTint: 0xffffff, floorTint: 0xffffff,
    hemi: 0.35, amb: 0.14, spotColor: 0xffd9a3, spotI: 260, lampColor: 0xffc98a,
    bar: true, stools: 4, sideTables: 6, pictures: true, fireplace: false,
    screens: 0, stage: false, extraTables: 0, shade: 0x14401f, fog: 0x0b0a09,
  },
  countryside: {
    label: 'Countryside pub', wall: 'brick', wallTint: 0xf2e2c8, floorTint: 0xd8c2a2,
    hemi: 0.42, amb: 0.18, spotColor: 0xffe2b0, spotI: 250, lampColor: 0xffcf92,
    bar: true, stools: 3, sideTables: 4, pictures: true, fireplace: true,
    screens: 0, stage: false, extraTables: 0, shade: 0x3a2410, fog: 0x0d0a07,
  },
  club: {
    label: "Working men's club", wall: 'plain', wallTint: 0xcfd4c2, floorTint: 0x9a8f7a,
    hemi: 0.5, amb: 0.22, spotColor: 0xfff3d0, spotI: 240, lampColor: 0xffe9bb,
    bar: true, stools: 5, sideTables: 8, pictures: false, fireplace: false,
    screens: 0, stage: true, extraTables: 0, shade: 0x5d1616, fog: 0x0c0c0a,
  },
  sportsbar: {
    label: 'Modern sports bar', wall: 'plain', wallTint: 0x8fa3bd, floorTint: 0x6a7078,
    hemi: 0.55, amb: 0.26, spotColor: 0xeaf2ff, spotI: 280, lampColor: 0xdceaff,
    bar: true, stools: 6, sideTables: 5, pictures: false, fireplace: false,
    screens: 3, stage: false, extraTables: 0, shade: 0x14202e, fog: 0x08090c,
  },
  tournament: {
    label: 'Tournament venue', wall: 'plain', wallTint: 0x3c4148, floorTint: 0x4a4d52,
    hemi: 0.3, amb: 0.1, spotColor: 0xffffff, spotI: 320, lampColor: 0xf4f6ff,
    bar: false, stools: 0, sideTables: 0, pictures: false, fireplace: false,
    screens: 0, stage: false, extraTables: 2, shade: 0x101418, fog: 0x060607,
  },
  poolhall: {
    label: 'Underground pool hall', wall: 'brick', wallTint: 0x7a7268, floorTint: 0x5c5148,
    hemi: 0.22, amb: 0.08, spotColor: 0xffd9a3, spotI: 290, lampColor: 0xffc98a,
    bar: true, stools: 3, sideTables: 3, pictures: true, fireplace: false,
    screens: 0, stage: false, extraTables: 2, shade: 0x14401f, fog: 0x070605,
  },
};
let venueGroup = null;
const hemi = scene.children.find(c => c.isHemisphereLight);

function buildVenue(id) {
  const V = VENUES[id] || VENUES.pub;
  if (venueGroup) {
    scene.remove(venueGroup);
    venueGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  }
  const room = new THREE.Group();
  venueGroup = room;
  scene.add(room);

  // Lighting mood.
  if (hemi) { hemi.intensity = V.hemi; }
  amb.intensity = V.amb;
  spot.color.set(V.spotColor); spot.intensity = V.spotI;
  lampLights.forEach(l => l.color.set(V.lampColor));
  barLight.intensity = V.bar ? 20 : 0;
  scene.fog.color.set(V.fog);
  scene.background.set(V.fog);

  const floorMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.62, metalness: 0.05, color: new THREE.Color(V.floorTint) });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(13, 10), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  room.add(floor);

  const wallMat = V.wall === 'brick'
    ? new THREE.MeshStandardMaterial({ map: brickTex, roughness: 0.94, color: new THREE.Color(V.wallTint) })
    : new THREE.MeshStandardMaterial({ color: new THREE.Color(V.wallTint).multiplyScalar(0.55), roughness: 0.92 });
  const mkWall = (wdt, x, z, ry) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(wdt, 3.1), wallMat);
    m.position.set(x, 1.55, z); m.rotation.y = ry; m.receiveShadow = true;
    room.add(m);
  };
  mkWall(13, 0, -3.6, 0);
  mkWall(13, 0, 3.9, Math.PI);
  mkWall(10, -4.6, 0, Math.PI / 2);
  mkWall(10, 4.6, 0, -Math.PI / 2);

  const ceil = new THREE.Mesh(
    new THREE.PlaneGeometry(13, 10),
    new THREE.MeshStandardMaterial({ color: 0x171310, roughness: 1 })
  );
  ceil.rotation.x = Math.PI / 2; ceil.position.y = 3.1;
  room.add(ceil);

  const woodMat = new THREE.MeshStandardMaterial({ map: darkWoodTex, roughness: 0.55 });

  if (V.bar) {
    const bar = new THREE.Group();
    const counter = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.08, 0.62), woodMat);
    counter.position.set(0, 0.54, -3.15); counter.castShadow = counter.receiveShadow = true;
    bar.add(counter);
    const counterTop = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 0.05, 0.78),
      new THREE.MeshStandardMaterial({ map: darkWoodTex, roughness: 0.28, metalness: 0.08 })
    );
    counterTop.position.set(0, 1.1, -3.15); counterTop.castShadow = true;
    bar.add(counterTop);
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.06, 0.3), woodMat);
    shelf.position.set(0, 1.95, -3.48); bar.add(shelf);
    const shelf2 = shelf.clone(); shelf2.position.y = 1.5; bar.add(shelf2);
    const bottleCols = [0x7a4a12, 0x2e5d23, 0x6d1f1f, 0x274b6d, 0x8a6d1f, 0x3d2b52];
    const bottleGeo = new THREE.CylinderGeometry(0.032, 0.036, 0.26, 10);
    const neckGeo = new THREE.CylinderGeometry(0.011, 0.02, 0.09, 8);
    for (let i = 0; i < 34; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: bottleCols[i % bottleCols.length], roughness: 0.15, metalness: 0.1,
        emissive: bottleCols[i % bottleCols.length], emissiveIntensity: 0.08,
      });
      const b = new THREE.Mesh(bottleGeo, mat);
      const y = i % 2 === 0 ? 2.11 : 1.66;
      b.position.set(-2.15 + (i * 0.131) % 4.3, y, -3.48);
      const n = new THREE.Mesh(neckGeo, mat);
      n.position.set(b.position.x, y + 0.17, -3.48);
      bar.add(b, n);
    }
    const mirror = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 1.15),
      new THREE.MeshStandardMaterial({ color: 0x9db3c4, roughness: 0.08, metalness: 1.0, envMapIntensity: 0.7 })
    );
    mirror.position.set(0, 1.85, -3.56);
    bar.add(mirror);
    const stoolTopGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.05, 18);
    const stoolLegGeo = new THREE.CylinderGeometry(0.025, 0.03, 0.72, 8);
    const stoolMat = new THREE.MeshStandardMaterial({ color: 0x5d1616, roughness: 0.5 });
    for (let i = 0; i < V.stools; i++) {
      const s = new THREE.Group();
      const top = new THREE.Mesh(stoolTopGeo, stoolMat); top.position.y = 0.76; top.castShadow = true;
      const leg = new THREE.Mesh(stoolLegGeo, woodMat); leg.position.y = 0.37;
      s.add(top, leg);
      s.position.set(-1.9 + i * (3.8 / Math.max(1, V.stools - 1 || 1)), 0, -2.62);
      bar.add(s);
    }
    room.add(bar);
  }

  if (V.fireplace) {
    const fp = new THREE.Group();
    const surround = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.15, 0.25),
      new THREE.MeshStandardMaterial({ map: brickTex, roughness: 0.95 }));
    surround.position.set(-4.45, 0.58, 1.4); surround.rotation.y = Math.PI / 2;
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.55),
      new THREE.MeshStandardMaterial({ color: 0x1a0d04, emissive: 0xff6a1f, emissiveIntensity: 1.4 }));
    glow.position.set(-4.31, 0.42, 1.4); glow.rotation.y = Math.PI / 2;
    const fireLight = new THREE.PointLight(0xff7a2a, 9, 4.5, 2);
    fireLight.position.set(-4.1, 0.6, 1.4);
    fp.add(surround, glow, fireLight);
    room.add(fp);
  }

  if (V.stage) {
    const stage = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 1.6),
      new THREE.MeshStandardMaterial({ map: darkWoodTex, roughness: 0.7 }));
    stage.position.set(3.2, 0.11, -2.7); stage.castShadow = stage.receiveShadow = true;
    room.add(stage);
    const board = new THREE.Mesh(new THREE.CircleGeometry(0.26, 24),
      new THREE.MeshStandardMaterial({ color: 0x1d3a1d, roughness: 0.6 }));
    board.position.set(-4.55, 1.8, -1.2); board.rotation.y = Math.PI / 2;
    room.add(board); // the darts board
  }

  for (let i = 0; i < V.screens; i++) {
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.7),
      new THREE.MeshStandardMaterial({ color: 0x0c1420, emissive: 0x2a4a7d, emissiveIntensity: 0.9, roughness: 0.3 }));
    scr.position.set(-2.4 + i * 2.4, 2.0, -3.57);
    room.add(scr);
  }

  // Extra pool tables as dark silhouettes (tournament venue / pool hall).
  for (let i = 0; i < V.extraTables; i++) {
    const t = new THREE.Group();
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.09, 1.25),
      new THREE.MeshStandardMaterial({ color: 0x0d3820, roughness: 0.9 }));
    top.position.y = 0.78; top.castShadow = true;
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.72, 1.0),
      new THREE.MeshStandardMaterial({ map: darkWoodTex, roughness: 0.8 }));
    base.position.y = 0.38;
    t.add(top, base);
    t.position.set(i === 0 ? -3.4 : 3.4, 0, 2.6);
    t.rotation.y = i === 0 ? 0.35 : -0.3;
    room.add(t);
  }

  const tableGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.04, 20);
  const legGeo = new THREE.CylinderGeometry(0.035, 0.05, 0.72, 8);
  const chairGeo = new THREE.BoxGeometry(0.42, 0.85, 0.42);
  const spots = [[-3.3, -1.7, 0.4], [3.4, -1.5, -0.5], [-3.5, 1.6, 1.2], [3.5, 1.8, 2.6], [-2.2, 2.9, 0.9], [2.4, 3.0, -0.7], [-3.8, 0.2, 2.0], [3.9, 0.4, 1.1]];
  for (let i = 0; i < Math.min(V.sideTables, spots.length); i++) {
    const [x, z, ry] = spots[i];
    const g = new THREE.Group();
    const t = new THREE.Mesh(tableGeo, woodMat); t.position.y = 0.74; t.castShadow = true;
    const l = new THREE.Mesh(legGeo, woodMat); l.position.y = 0.37;
    g.add(t, l);
    for (let k = 0; k < 2; k++) {
      const ch = new THREE.Mesh(chairGeo, woodMat);
      const a = ry + k * 2.4;
      ch.position.set(Math.cos(a) * 0.55, 0.43, Math.sin(a) * 0.55);
      ch.rotation.y = -a + Math.PI / 2;
      ch.castShadow = true;
      g.add(ch);
    }
    g.position.set(x, 0, z);
    room.add(g);
  }

  if (V.pictures) {
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x6d5322, roughness: 0.4, metalness: 0.55 });
    const artMat = new THREE.MeshStandardMaterial({ color: 0x232a20, roughness: 0.9 });
    for (const [x, z, ry] of [[-2.6, -3.57, 0], [2.7, -3.57, 0], [-4.57, 0.4, Math.PI / 2], [4.57, -0.6, -Math.PI / 2]]) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.55, 0.04), frameMat);
      f.position.set(x, 1.95, z); f.rotation.y = ry;
      const a = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.43), artMat);
      a.position.set(0, 0, 0.025); f.add(a);
      room.add(f);
    }
  }

  // Hanging lamps over the table, shade colour per venue.
  const shadeMat = new THREE.MeshStandardMaterial({ color: V.shade, roughness: 0.35, metalness: 0.35, side: THREE.DoubleSide });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0x8a6a30, roughness: 0.35, metalness: 0.8 });
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 0.62;
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.16, 26, 1, true), shadeMat);
    shade.position.set(x, 1.86, 0);
    room.add(shade);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.028, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xffdca8, emissive: 0xffc27a, emissiveIntensity: 2.6 })
    );
    bulb.position.set(x, 1.79, 0);
    room.add(bulb);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1.15, 6), brassMat);
    rod.position.set(x, 2.5, 0);
    room.add(rod);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.035, 0.05), brassMat);
  beam.position.set(0, 3.02, 0);
  room.add(beam);
}
buildVenue(settings.venue);

/* ---------------- the pool table ---------------- */
const tableGroup = new THREE.Group();
scene.add(tableGroup);
let clothMat, cushionMat;
{
  const W = TABLE.W, H = TABLE.H;
  const woodMat = new THREE.MeshStandardMaterial({ map: darkWoodTex, roughness: 0.42, metalness: 0.05 });
  clothMat = new THREE.MeshStandardMaterial({ map: clothTex, color: new THREE.Color(settings.cloth), roughness: 0.96 });
  cushionMat = new THREE.MeshStandardMaterial({ map: clothTex, color: new THREE.Color(settings.cloth).multiplyScalar(0.82), roughness: 0.96 });

  const bed = new THREE.Mesh(new THREE.BoxGeometry(W + 0.055, 0.045, H + 0.055), clothMat);
  bed.position.y = BED_Y - 0.023;
  bed.receiveShadow = true;
  tableGroup.add(bed);

  const body = new THREE.Mesh(new THREE.BoxGeometry(W + 0.30, 0.16, H + 0.30), woodMat);
  body.position.y = BED_Y - 0.125;
  body.castShadow = body.receiveShadow = true;
  tableGroup.add(body);
  const apron = new THREE.Mesh(new THREE.BoxGeometry(W + 0.22, 0.17, H + 0.22), woodMat);
  apron.position.y = BED_Y - 0.30; apron.castShadow = true;
  tableGroup.add(apron);
  const legGeo = new THREE.BoxGeometry(0.13, BED_Y - 0.36, 0.13);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const leg = new THREE.Mesh(legGeo, woodMat);
    leg.position.set(sx * (W / 2 - 0.08), (BED_Y - 0.36) / 2, sz * (H / 2 - 0.08));
    leg.castShadow = true;
    tableGroup.add(leg);
  }

  const cg = 0.052, mg = 0.050;
  const railH = 0.045, cushD = 0.038;
  const segsZ = [
    { from: -W / 2 + cg, to: -mg }, { from: mg, to: W / 2 - cg },
  ];
  for (const sz of [-1, 1]) {
    for (const s of segsZ) {
      const len = s.to - s.from;
      const mid = (s.from + s.to) / 2;
      const c = new THREE.Mesh(new THREE.BoxGeometry(len, railH, cushD), cushionMat);
      c.position.set(mid, BED_Y + railH / 2 - 0.006, sz * (H / 2 + cushD / 2 - 0.004));
      c.castShadow = c.receiveShadow = true;
      tableGroup.add(c);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len + 0.01, railH + 0.012, 0.075), woodMat);
      rail.position.set(mid, BED_Y + railH / 2 - 0.004, sz * (H / 2 + cushD + 0.032));
      rail.castShadow = rail.receiveShadow = true;
      tableGroup.add(rail);
    }
  }
  for (const sx of [-1, 1]) {
    const len = H - 2 * cg;
    const c = new THREE.Mesh(new THREE.BoxGeometry(cushD, railH, len), cushionMat);
    c.position.set(sx * (W / 2 + cushD / 2 - 0.004), BED_Y + railH / 2 - 0.006, 0);
    c.castShadow = c.receiveShadow = true;
    tableGroup.add(c);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.075, railH + 0.012, len + 0.01), woodMat);
    rail.position.set(sx * (W / 2 + cushD + 0.032), BED_Y + railH / 2 - 0.004, 0);
    rail.castShadow = rail.receiveShadow = true;
    tableGroup.add(rail);
  }
  const capGeo = new THREE.BoxGeometry(0.11, railH + 0.012, 0.11);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cap = new THREE.Mesh(capGeo, woodMat);
    cap.position.set(sx * (W / 2 + 0.028), BED_Y + railH / 2 - 0.004, sz * (H / 2 + 0.028));
    tableGroup.add(cap);
  }
  const wellGeo = new THREE.CylinderGeometry(0.047, 0.040, 0.05, 20);
  const wellMat = new THREE.MeshStandardMaterial({ color: 0x060606, roughness: 1 });
  const rimGeo = new THREE.TorusGeometry(0.046, 0.0075, 10, 24);
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x201409, roughness: 0.55 });
  for (const p of getPockets()) {
    const well = new THREE.Mesh(wellGeo, wellMat);
    well.position.set(p.x, BED_Y - 0.012, p.z);
    tableGroup.add(well);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(p.x, BED_Y + 0.004, p.z);
    tableGroup.add(rim);
  }
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.13 });
  const line = new THREE.Mesh(new THREE.PlaneGeometry(0.004, H), lineMat);
  line.rotation.x = -Math.PI / 2;
  line.position.set(TABLE.BAULK_X, BED_Y + 0.0012, 0);
  tableGroup.add(line);
  const spotM = new THREE.Mesh(new THREE.CircleGeometry(0.006, 12), lineMat);
  spotM.rotation.x = -Math.PI / 2;
  spotM.position.set(TABLE.FOOT_SPOT_X, BED_Y + 0.0012, 0);
  tableGroup.add(spotM);
}

/* ---------------- balls & cue ---------------- */
const ballMeshes = new Map();
function makeBallMesh(ball) {
  const geo = new THREE.SphereGeometry(R, Q.ballSeg, Math.round(Q.ballSeg * 0.7));
  const mat = new THREE.MeshPhysicalMaterial({
    map: ballTexture(ball), roughness: 0.07, metalness: 0,
    clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.15,
  });
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true; m.receiveShadow = false;
  scene.add(m);
  ballMeshes.set(ball.id, m);
  return m;
}

const cueGroup = new THREE.Group();
{
  const cueMat = new THREE.MeshStandardMaterial({ map: darkWoodTex, color: new THREE.Color(settings.cueTint).lerp(new THREE.Color(0xffffff), 0.35), roughness: 0.4 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0135, 1.45, 12), cueMat);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.z = -0.725;
  shaft.castShadow = true;
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.0058, 0.0058, 0.012, 10),
    new THREE.MeshStandardMaterial({ color: 0x2b4d8f, roughness: 0.8 }));
  tip.rotation.x = Math.PI / 2; tip.position.z = -0.004;
  const butt = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0155, 0.3, 12),
    new THREE.MeshStandardMaterial({ color: 0x14100c, roughness: 0.35 }));
  butt.rotation.x = Math.PI / 2; butt.position.z = -1.58;
  cueGroup.add(shaft, tip, butt);
  cueGroup.visible = false;
  scene.add(cueGroup);
}

/* ---------------- aim guide ---------------- */
const guideMat = new THREE.LineBasicMaterial({ color: 0xfff2cf, transparent: true, opacity: 0.85 });
const guideGeo = new THREE.BufferGeometry();
guideGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 4), 3));
const guideLine = new THREE.Line(guideGeo, guideMat);
guideLine.visible = false;
scene.add(guideLine);
const ghostRing = new THREE.Mesh(
  new THREE.RingGeometry(R * 0.92, R * 1.05, 26),
  new THREE.MeshBasicMaterial({ color: 0xfff2cf, transparent: true, opacity: 0.8, side: THREE.DoubleSide })
);
ghostRing.rotation.x = -Math.PI / 2;
ghostRing.visible = false;
scene.add(ghostRing);

/* ---------------- game state ---------------- */
let balls = null;
let sim = null;
let match = null;
let mode = 'computer';
let gameType = 'uk8';          // uk8 | us8 | us9
const GAME_TYPES = {
  uk8: { label: 'British 8-Ball', blurb: 'Reds & yellows, two visits for a foul — the pub game.' },
  us8: { label: 'American 8-Ball', blurb: 'Solids & stripes, ball in hand on a foul.' },
  us9: { label: '9-Ball', blurb: 'Lowest ball first; the 9 wins whenever it drops legally.' },
};
let state = 'menu';            // menu | placing | aim | striking | rolling | over
let aimAngle = Math.PI;        // start facing the rack from baulk
let spin = { x: 0, y: 0 };
let cameraMode = 'over';       // over | cue
let fineAim = false;
let breaker = 0;
let eventCursor = 0;
let settleTimer = 0;
let aiTimer = 0;
let strikeAnim = 0;            // >0 while the cue pull-back plays
let pendingShot = null;
let replayFrames = [];         // snapshots of the last shot, for the replay
let replayClock = 0;
let replay = null;             // {t, returnState} while a replay plays
const falling = new Map();     // ballId -> anim t
let ai = new AI(Math.random, settings.aiLevel);

const camTargetPos = new THREE.Vector3(0, 2.75, 1.05);
const camPos = new THREE.Vector3(0, 3.4, 2.2);
const lookTarget = new THREE.Vector3(0, BED_Y, 0);
camera.position.copy(camPos);

function cueBall() { return balls?.find(b => b.kind === 'cue'); }

function clearBallMeshes() {
  for (const m of ballMeshes.values()) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
  ballMeshes.clear();
}

function newFrame() {
  clearBallMeshes();
  const mm = mode === 'practice' ? 'local' : mode;
  if (gameType === 'us8') { balls = rackUS8(); match = new US8Match(mm); }
  else if (gameType === 'us9') { balls = rack9(); match = new NineBallMatch(mm); }
  else { balls = rackBalls(); match = new Match(mm); }
  sim = new Sim(balls);
  match.reset(breaker);
  for (const b of balls) makeBallMesh(b);
  falling.clear();
  eventCursor = 0;
  spin = { x: 0, y: 0 };
  aimAngle = Math.PI;
  if (mode === 'practice') {
    match.ballInHand = false;
    state = 'aim';
    showCallout('Practice — drag any ball to move it. No fouls, no turns.');
  } else {
    match.ballInHand = true; // break is played from the baulk end
    state = 'placing';
    showCallout(`${nameOf(breaker, mode)} to break — place the cue ball in the baulk.`);
  }
  syncMeshes();
  updateHUD();
}

function startMode(m, level, game) {
  mode = m;
  $('btnAgain').textContent = "Rack 'Em Again";
  if (game) gameType = game;
  if (level) { settings.aiLevel = level; saveSettings(); }
  ai = new AI(Math.random, settings.aiLevel);
  cameraMode = settings.camera || 'over';
  updateCameraButton();
  if (!stats.venuesPlayed.includes(settings.venue)) stats.venuesPlayed.push(settings.venue);
  if (!stats.gamesPlayed.includes(gameType)) stats.gamesPlayed.push(gameType);
  saveStats();
  if (stats.venuesPlayed.length >= 3) unlock('globetrotter');
  if (stats.gamesPlayed.length >= 3) unlock('all-codes');
  breaker = 0;
  $('menu').classList.add('hidden');
  $('page').classList.add('hidden');
  $('gameover').classList.add('hidden');
  $('hud').classList.remove('hidden');
  newFrame();
}

function syncMeshes() {
  if (!balls || state === 'replay') return;
  for (const b of balls) {
    const m = ballMeshes.get(b.id);
    if (!m) continue;
    if (falling.has(b.id)) continue;
    m.visible = b.active;
    if (b.active) {
      m.position.set(b.x, BED_Y + R, b.z);
      // Roll the ball texture with its spin state.
      const sp = Math.hypot(b.vx, b.vz);
      if (sp > 0.001) {
        const axis = new THREE.Vector3(b.vz / sp, 0, -b.vx / sp);
        m.rotateOnWorldAxis(axis, (sp / R) * lastDt);
      }
    }
  }
}

/* ---------------- HUD / messages ---------------- */
let calloutTimer = 0;
function showCallout(text, ms = 2100) {
  const el = $('callout');
  el.textContent = text;
  el.classList.remove('hidden');
  calloutTimer = ms / 1000;
}
let toastTimer = 0;
function toast(text, ms = 1800) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  toastTimer = ms / 1000;
}

function updateHUD() {
  const dot = $('turnDot');
  const txt = $('turnText');
  const grp = $('groupInfo');
  if (!match || mode === 'practice') {
    dot.style.background = '#f4f1e8';
    txt.textContent = mode === 'practice' ? 'Practice' : '';
    grp.textContent = mode === 'practice' ? 'Free table — pot anything, drag balls to set up shots' : '';
    return;
  }
  if (online && online.snap) {
    const s = online.snap;
    dot.style.background = typeof match.dotColor === 'function' ? match.dotColor(balls) : '#f4f1e8';
    const mine = s.current === online.you;
    txt.textContent =
      s.phase === 'lobby' ? `Room ${s.code} — waiting for your opponent` :
      s.phase === 'over' ? 'Match over' :
      s.phase === 'between' ? 'Frame over' :
      `${s.names[s.current]}${mine ? ' (you)' : ''} to play${s.isBreak ? ' · break shot' : ''}${s.visits === 2 ? ' · two visits' : ''}${s.awaitingPlace && mine ? ' · place the cue ball' : ''}`;
    grp.textContent = `Frame ${s.frameNo} · Best of ${s.framesTarget} · ${s.names[0]} ${s.scores[0]} – ${s.scores[1]} ${s.names[1]} · Room ${s.code}` +
      (typeof match.statusLine === 'function' ? ` · ${match.statusLine(balls)}` : '');
    $('btnShoot').disabled = !(state === 'aim');
    $('btnReplay').classList.toggle('hidden',
      !(replayFrames.length > 12 && (state === 'aim' || state === 'placing' || state === 'over')));
    $('btnPlace').classList.toggle('hidden', state !== 'placing');
    $('btnPlace').textContent = 'Place ball';
    return;
  }
  const cur = match.current;
  const g = match.groups ? match.groups[cur] : null;
  dot.style.background = typeof match.dotColor === 'function'
    ? match.dotColor(balls)
    : g === 'red' ? '#b01e28' : g === 'yellow' ? '#e9a90c' : '#f4f1e8';
  let t = `${nameOf(cur, mode)} to play`;
  if (match.isBreak) t = `${nameOf(cur, mode)} to break`;
  if (match.visits === 2) t += ' · two visits';
  if (match.ballInHand && state === 'placing') t += ' · ball in hand';
  txt.textContent = t;
  if (typeof match.statusLine === 'function') {
    grp.textContent = match.statusLine(balls);
  } else if (match.groups) {
    const other = match.opponent(cur);
    grp.textContent = `${nameOf(cur, mode)}: ${match.groups[cur]}s · ${nameOf(other, mode)}: ${match.groups[other]}s` +
      (match.onBlack(balls, cur) ? ' · on the black' : '');
  } else {
    grp.textContent = 'Open table — first colour potted after the break decides';
  }
  $('btnShoot').disabled = !(state === 'aim');
  $('btnReplay').classList.toggle('hidden',
    !(replayFrames.length > 12 && (state === 'aim' || state === 'placing' || state === 'over')));
  $('btnPlace').classList.toggle('hidden', state !== 'placing');
  $('btnPlace').textContent = mode === 'practice' ? 'Re-rack' : 'Place ball';
}

/* ---------------- shooting ---------------- */
function currentPower() { return parseInt($('power').value, 10) / 100; }

function doStrike(angle, power, spn) {
  state = 'striking';
  strikeAnim = 0.0001;
  pendingShot = { angle, power, spn };
  sound.cueStrike(power);
  cueGroup.visible = true;
  updateHUD();
}

function finishStrike() {
  const s = pendingShot;
  pendingShot = null;
  replayFrames = [];
  replayClock = 0;
  sim.strike(s.angle, s.power, s.spn);
  eventCursor = sim.events.length - 1; // the strike event itself
  state = 'rolling';
  settleTimer = 0;
  cueGroup.visible = false;
  guideLine.visible = false;
  ghostRing.visible = false;
  if (mode !== 'practice' && match.isBreak) stats.breaks++;
}

function resolveAfterSettle() {
  // Consume any final events for sound.
  consumeEvents();
  if (online) {
    // Online: the server's authoritative state replaces any local result.
    const snap = online.pendingState;
    online.pendingState = null;
    if (snap) applyOnlineState(snap);
    else { state = 'spectate'; updateHUD(); }
    return;
  }
  if (mode === 'practice') {
    state = 'aim';
    const potted = sim.events.filter(e => e.type === 'pocket').length;
    if (potted) toast('Potted. Keep going — or drag balls to set up the next one.');
    updateHUD();
    return;
  }
  const events = sim.events.slice();
  sim.events.length = 0;
  eventCursor = 0;
  const wasBreakShot = match.isBreak;
  const result = match.resolveShot(events, balls);
  stats.pots += match.stats.pots[0] === stats.pots ? 0 : 0; // (frame-end accounting below)
  if (result.rerack) {
    breaker = match.current;
    newFrame();
    showCallout('Black off the break — re-rack.');
    return;
  }
  const msgs = result.messages.filter(Boolean);
  if (msgs.length) showCallout(msgs.join(' '), result.foul ? 2600 : 1900);
  if (result.pottedKinds && result.pottedKinds.length) {
    if (match.stats.pots[0] > 0) unlock('first-pot');
    if (wasBreakShot) unlock('break-pot');
  }
  syncMeshes();
  if (match.frameOver) {
    state = 'over';
    stats.frames++;
    if (mode === 'computer') {
      stats.framesVsComputer++;
      if (match.winner === 0) stats.framesVsComputerWon++;
    }
    if (match.winner === 0) stats.framesWon++;
    stats.pots += match.stats.pots[0];
    stats.fouls += match.stats.fouls[0];
    saveStats();
    if (match.winner === 0) {
      unlock('first-frame');
      if (mode === 'computer' && settings.aiLevel === 'expert') unlock('giant-killer');
      if (match.stats.pots[0] >= 4) unlock('sharpshooter');
    }
    if (stats.pots >= 100) unlock('century');
    $('winnerText').textContent = `${nameOf(match.winner, mode)} win the frame`;
    $('winnerSub').textContent = mode === 'computer'
      ? (match.winner === 0 ? 'Nicely played.' : 'The computer takes it. Rack them again?')
      : 'Good frame.';
    setTimeout(() => $('gameover').classList.remove('hidden'), 900);
    updateHUD();
    return;
  }
  if (match.ballInHand) {
    state = 'placing';
  } else {
    state = 'aim';
  }
  updateHUD();
  maybeAiTurn();
}

function maybeAiTurn() {
  if (mode !== 'computer' || !match || match.frameOver) return;
  if (match.current !== 1 || state === 'over') return;
  state = 'aiwait';
  updateHUD();
  aiTimer = 0.85;
}

/* ---------------- events -> sound & animation ---------------- */
function consumeEvents() {
  if (!sim) return;
  const evs = sim.events;
  for (let i = eventCursor; i < evs.length; i++) {
    const e = evs[i];
    if (e.type === 'ballball') {
      sound.click(Math.min(1, e.impulse / 2.6));
    } else if (e.type === 'cushion') {
      sound.cushion(Math.min(1, e.impulse / 2.2));
    } else if (e.type === 'jaw') {
      sound.click(0.3);
    } else if (e.type === 'pocket') {
      sound.pocket();
      falling.set(e.ball, 0);
    } else if (e.type === 'offtable') {
      sound.cushion(0.8);
    }
  }
  eventCursor = evs.length;
}

/* ---------------- input ---------------- */
const raycaster = new THREE.Raycaster();
const bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BED_Y);
function pointerToTable(ev) {
  const rect = canvas.getBoundingClientRect();
  const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  const ny = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera({ x: nx, y: ny }, camera);
  const pt = new THREE.Vector3();
  return raycaster.ray.intersectPlane(bedPlane, pt) ? pt : null;
}

let dragging = null;   // {kind:'aim'|'place'|'ball'|'orbit', ...}
const pointers = new Map();
let pinchDist = 0;
function currentPinch() {
  const [a, b] = [...pointers.values()];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}
canvas.addEventListener('pointerdown', (ev) => {
  sound.ensure();
  try { canvas.setPointerCapture(ev.pointerId); } catch { /* noop */ }
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (pointers.size === 2) { pinchDist = currentPinch(); dragging = null; return; }
  if (state === 'placing' && mode !== 'practice') {
    dragging = { kind: 'place' };
    movePlacement(ev);
  } else if (state === 'aim' && mode === 'practice') {
    const pt = pointerToTable(ev);
    if (pt) {
      let best = null, bd = 0.09;
      for (const b of balls) {
        if (!b.active) continue;
        const d = Math.hypot(b.x - pt.x, b.z - pt.z);
        if (d < bd) { bd = d; best = b; }
      }
      if (best) { dragging = { kind: 'ball', ball: best }; return; }
    }
    dragging = (cameraMode === 'orbit' || cameraMode === 'third')
      ? { kind: 'orbit', x: ev.clientX, y: ev.clientY }
      : { kind: 'aim', x: ev.clientX };
  } else if (state === 'aim') {
    dragging = (cameraMode === 'orbit' || cameraMode === 'third')
      ? { kind: 'orbit', x: ev.clientX, y: ev.clientY }
      : { kind: 'aim', x: ev.clientX };
  }
});
canvas.addEventListener('pointermove', (ev) => {
  if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (pointers.size === 2) {
    const d = currentPinch();
    if (d > 0 && pinchDist > 0) {
      orbit.dist = Math.max(0.6, Math.min(4.6, orbit.dist * (pinchDist / d)));
    }
    pinchDist = d;
    return;
  }
  if (!dragging) return;
  if (dragging.kind === 'aim') {
    const dx = ev.clientX - dragging.x;
    dragging.x = ev.clientX;
    const sens = 0.0042 * settings.sensitivity * (fineAim ? 0.12 : 1);
    aimAngle += dx * sens * (cameraMode === 'over' ? -1 : 1);
  } else if (dragging.kind === 'orbit') {
    const dx = ev.clientX - dragging.x, dy = ev.clientY - dragging.y;
    dragging.x = ev.clientX; dragging.y = ev.clientY;
    if (cameraMode === 'orbit') {
      orbit.az -= dx * 0.005;
      orbit.el = Math.max(0.12, Math.min(1.35, orbit.el + dy * 0.004));
    } else {
      orbit.azOff -= dx * 0.005;
      orbit.dist = Math.max(0.7, Math.min(3.2, orbit.dist + dy * 0.004));
    }
  } else if (dragging.kind === 'place') {
    movePlacement(ev);
  } else if (dragging.kind === 'ball') {
    const pt = pointerToTable(ev);
    if (pt) {
      const b = dragging.ball;
      b.x = Math.max(-TABLE.W / 2 + R, Math.min(TABLE.W / 2 - R, pt.x));
      b.z = Math.max(-TABLE.H / 2 + R, Math.min(TABLE.H / 2 - R, pt.z));
      syncMeshes();
    }
  }
});
function endPointer(ev) {
  pointers.delete(ev.pointerId);
  if (pointers.size === 0) dragging = null;
}
addEventListener('pointerup', endPointer);
addEventListener('pointercancel', endPointer);

let placePos = { x: TABLE.BAULK_X - 0.18, z: 0 };
function movePlacement(ev) {
  const pt = pointerToTable(ev);
  if (!pt) return;
  // Baulk-only on the break (every rule set) and under UK rules; American
  // ball-in-hand is anywhere on the table.
  const baulkOnly = !match || match.isBreak || match.handArea === 'baulk';
  const maxX = baulkOnly ? TABLE.BAULK_X - R : TABLE.W / 2 - R;
  placePos.x = Math.max(-TABLE.W / 2 + R, Math.min(maxX, pt.x));
  placePos.z = Math.max(-TABLE.H / 2 + R, Math.min(TABLE.H / 2 - R, pt.z));
  const cue = cueBall();
  if (cue) {
    cue.active = true;
    cue.x = placePos.x; cue.z = placePos.z;
    syncMeshes();
  }
}
function placementValid() {
  const cue = cueBall();
  if (!cue) return false;
  return !balls.some(b => b !== cue && b.active &&
    Math.hypot(b.x - cue.x, b.z - cue.z) < 2 * R + 0.002);
}

$('btnPlace').addEventListener('click', () => {
  sound.uiTap();
  if (online) {
    if (state !== 'placing') return;
    if (!placementValid()) { toast('Too close to another ball — move it a touch.'); return; }
    online.ws.send(JSON.stringify({ t: 'place', x: placePos.x, z: placePos.z }));
    state = 'onlinewait';
    updateHUD();
    return;
  }
  if (mode === 'practice') { newFrame(); return; }
  if (state !== 'placing') return;
  if (!placementValid()) { toast('Too close to another ball — move it a touch.'); return; }
  match.placeCueBall(balls, placePos.x, placePos.z);
  state = 'aim';
  aimAngle = 0;
  updateHUD();
});

$('btnShoot').addEventListener('click', () => {
  if (state !== 'aim') return;
  if (online) {
    if (online.snap && online.snap.current === online.you) {
      online.ws.send(JSON.stringify({ t: 'shot', angle: aimAngle, power: currentPower(), spin }));
    }
    return;
  }
  doStrike(aimAngle, currentPower(), spin);
});
$('btnReplay').addEventListener('click', () => {
  if (!replayFrames.length || state === 'replay') return;
  replay = { t: 0, returnState: state };
  state = 'replay';
  toast('Replay — cinematic view');
  updateHUD();
});
$('btnCamera').addEventListener('click', () => {
  const i = CAMS.findIndex(c => c.id === cameraMode);
  cameraMode = CAMS[(i + 1) % CAMS.length].id;
  updateCameraButton();
  sound.uiTap();
});
$('btnAimL').addEventListener('click', () => { aimAngle -= fineAim ? 0.0016 : 0.009; });
$('btnAimR').addEventListener('click', () => { aimAngle += fineAim ? 0.0016 : 0.009; });
$('btnFine').addEventListener('click', () => {
  fineAim = !fineAim;
  $('btnFine').classList.toggle('on', fineAim);
  sound.uiTap();
});
$('btnGuide').addEventListener('click', () => {
  settings.guide = !settings.guide;
  $('btnGuide').classList.toggle('on', settings.guide);
  saveSettings();
  sound.uiTap();
});
addEventListener('keydown', (e) => {
  if (state === 'aim') {
    if (e.key === 'ArrowLeft') aimAngle -= 0.02 * (fineAim ? 0.15 : 1);
    if (e.key === 'ArrowRight') aimAngle += 0.02 * (fineAim ? 0.15 : 1);
    if (e.key === ' ') { e.preventDefault(); doStrike(aimAngle, currentPower(), spin); }
  }
});

/* spin pad */
const spinCtx = $('spinCanvas').getContext('2d');
function drawSpinPad() {
  const g = spinCtx, w = 180, c = w / 2;
  g.clearRect(0, 0, w, w);
  const grad = g.createRadialGradient(c - 22, c - 26, 8, c, c, 86);
  grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.75, '#efece2'); grad.addColorStop(1, '#cfcaba');
  g.fillStyle = grad;
  g.beginPath(); g.arc(c, c, 84, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.25)'; g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.15)';
  g.beginPath(); g.moveTo(c, 10); g.lineTo(c, w - 10); g.stroke();
  g.beginPath(); g.moveTo(10, c); g.lineTo(w - 10, c); g.stroke();
  const dx = spin.x * 42, dy = -spin.y * 42;
  g.fillStyle = '#b01e28';
  g.beginPath(); g.arc(c + dx, c + dy, 9, 0, Math.PI * 2); g.fill();
}
function spinPadPoint(ev) {
  const rect = $('spinCanvas').getBoundingClientRect();
  const x = (ev.clientX - rect.left) / rect.width * 180 - 90;
  const y = (ev.clientY - rect.top) / rect.height * 180 - 90;
  const d = Math.hypot(x, y), max = 62;
  const cl = d > max ? max / d : 1;
  spin.x = (x * cl) / 62;
  spin.y = -(y * cl) / 62;
  drawSpinPad();
}
$('spinCanvas').addEventListener('pointerdown', spinPadPoint);
$('spinCanvas').addEventListener('pointermove', (e) => { if (e.buttons) spinPadPoint(e); });
$('btnSpin').addEventListener('click', () => { $('spinPad').classList.remove('hidden'); drawSpinPad(); sound.uiTap(); });
$('btnSpinDone').addEventListener('click', () => { $('spinPad').classList.add('hidden'); sound.uiTap(); });
$('btnSpinReset').addEventListener('click', () => { spin = { x: 0, y: 0 }; drawSpinPad(); });

/* ---------------- menu & pages ---------------- */
function chooseGame(then) {
  const btns = Object.entries(GAME_TYPES).map(([key, G]) =>
    `<button class="menu-btn" data-game="${key}">${G.label}<span class="soon">${G.blurb}</span></button>`).join('');
  openPage('Choose your game', btns);
  $('pageBody').querySelectorAll('[data-game]').forEach(b =>
    b.addEventListener('click', () => then(b.dataset.game)));
}
function chooseDifficulty(then) {
  const btns = Object.entries(AI_LEVELS).map(([key, L]) =>
    `<button class="menu-btn" data-level="${key}">${L.label}${key === settings.aiLevel ? ' · current' : ''}</button>`).join('');
  openPage('Play Computer — difficulty', btns + '<p style="color:var(--ink-dim);font-size:13px">Every level plays by the same physics. Higher levels aim truer, pick better shots and play more safeties.</p>');
  $('pageBody').querySelectorAll('[data-level]').forEach(b =>
    b.addEventListener('click', () => then(b.dataset.level)));
}
$('mComputer').addEventListener('click', () => {
  sound.ensure();
  chooseGame((game) => chooseDifficulty((level) => startMode('computer', level, game)));
});
$('mLocal').addEventListener('click', () => { sound.ensure(); chooseGame((game) => startMode('local', null, game)); });
$('mPractice').addEventListener('click', () => { sound.ensure(); chooseGame((game) => startMode('practice', null, game)); });
$('mOnline').addEventListener('click', () => { sound.ensure(); openOnlinePage(); });
$('btnMenu').addEventListener('click', () => {
  if (online) leaveOnline();
  $('hud').classList.add('hidden');
  $('gameover').classList.add('hidden');
  $('menu').classList.remove('hidden');
  state = 'menu';
});
$('btnAgain').addEventListener('click', () => {
  $('gameover').classList.add('hidden');
  if (online) {
    online.ws.send(JSON.stringify({ t: 'rematch' }));
    toast('Rematch requested — waiting for your opponent to agree.');
    state = 'onlinewait';
    updateHUD();
    return;
  }
  breaker = match ? match.opponent(breaker) : 0;
  newFrame();
});
$('btnToMenu').addEventListener('click', () => {
  if (online) leaveOnline();
  $('gameover').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('menu').classList.remove('hidden');
  state = 'menu';
});

function openPage(title, html) {
  $('pageTitle').textContent = title;
  $('pageBody').innerHTML = html;
  $('menu').classList.add('hidden');
  $('page').classList.remove('hidden');
}
$('pageBack').addEventListener('click', () => {
  $('page').classList.add('hidden');
  $('menu').classList.remove('hidden');
});

$('mStats').addEventListener('click', () => {
  openPage('Statistics', `
    <div class="stat-row"><span>Frames played</span><b>${stats.frames}</b></div>
    <div class="stat-row"><span>Frames won</span><b>${stats.framesWon}</b></div>
    <div class="stat-row"><span>vs Computer — played</span><b>${stats.framesVsComputer}</b></div>
    <div class="stat-row"><span>vs Computer — won</span><b>${stats.framesVsComputerWon}</b></div>
    <div class="stat-row"><span>Balls potted (as Player 1 / You)</span><b>${stats.pots}</b></div>
    <div class="stat-row"><span>Fouls given away</span><b>${stats.fouls}</b></div>
    <div class="stat-row"><span>Breaks taken</span><b>${stats.breaks}</b></div>
    <p style="color:var(--ink-dim);font-size:13px">Stored on this device only.</p>`);
});

$('mRules').addEventListener('click', () => {
  openPage('How It Works', `<pre>${RULES_TEXT}</pre><pre>${US8_RULES_TEXT}</pre><pre>${NINE_RULES_TEXT}</pre>
    <p><b>Controls:</b> drag sideways on the table to aim (Fine Aim for delicate
    cuts), set power on the slider, pick a strike point with Spin, then STRIKE.
    The camera button cycles six views: overhead, behind the cue, close-up,
    third person, cinematic and free orbit. In third person and free orbit,
    dragging moves the camera and the ◀ ▶ buttons aim. Camera movement never
    takes a shot — only the STRIKE button does.</p>
    <p><b>Practice:</b> drag any ball to move it, pot anything, no fouls.
    The Place/Rack button re-racks.</p>`);
});

$('mAch').addEventListener('click', () => {
  const rows = ACHIEVEMENTS.map(a => {
    const got = !!ach[a.id];
    return `<div class="stat-row"><span>${got ? '★' : '☆'} ${a.name}<br><small style="color:var(--ink-dim)">${a.desc}</small></span><b>${got ? 'Unlocked' : '—'}</b></div>`;
  }).join('');
  openPage('Achievements', rows + '<p style="color:var(--ink-dim);font-size:13px">Just for the satisfaction. Nothing in the game is locked behind these.</p>');
});

$('mCustom').addEventListener('click', () => {
  openPage('Customisation', `
    <label>Venue</label>
    <select id="cVenue">
      ${Object.entries(VENUES).map(([id, V]) => `<option value="${id}">${V.label}</option>`).join('')}
    </select>
    <label>Table cloth</label>
    <select id="cCloth">
      <option value="#0a5c2e">Tournament green</option>
      <option value="#123f7b">Championship blue</option>
      <option value="#6d1420">Burgundy</option>
      <option value="#3a3f45">Slate grey</option>
      <option value="#4a2b63">Purple</option>
    </select>
    <label>Ball design</label>
    <select id="cBalls">
      <option value="classic">Classic</option>
      <option value="marble">Marble swirl</option>
      <option value="contrast">High contrast</option>
    </select>
    <label>Cue</label>
    <select id="cCue">
      <option value="#8a5a2b">Ash — club standard</option>
      <option value="#4a2c14">Dark walnut</option>
      <option value="#1c1c22">Ebony</option>
      <option value="#7d1f1f">Mahogany red</option>
      <option value="#2b4d8f">Midnight blue wrap</option>
      <option value="#b08d4f">Brass &amp; ash</option>
    </select>
    <p style="color:var(--ink-dim);font-size:13px">Nothing is locked — everything here is free, always.</p>`);
  $('cVenue').value = settings.venue;
  $('cCloth').value = settings.cloth;
  $('cCue').value = settings.cueTint;
  $('cBalls').value = settings.ballDesign;
  $('cVenue').addEventListener('change', (e) => {
    settings.venue = e.target.value; saveSettings();
    buildVenue(settings.venue);
    toast(`Venue: ${VENUES[settings.venue].label}`);
  });
  $('cCloth').addEventListener('change', (e) => {
    settings.cloth = e.target.value; saveSettings();
    clothMat.color.set(settings.cloth);
    cushionMat.color.set(settings.cloth).multiplyScalar(0.82);
  });
  $('cBalls').addEventListener('change', (e) => {
    settings.ballDesign = e.target.value; saveSettings();
    // Re-skin any balls currently on the table.
    if (balls) {
      for (const b of balls) {
        const m = ballMeshes.get(b.id);
        if (m) { m.material.map?.dispose(); m.material.map = ballTexture(b); m.material.needsUpdate = true; }
      }
    }
    toast('Ball design saved.');
  });
  $('cCue').addEventListener('change', (e) => {
    settings.cueTint = e.target.value; saveSettings();
    toast('Cue saved — applies to your next frame.');
  });
});

$('mSettings').addEventListener('click', () => {
  openPage('Settings', `
    <label>Graphics quality</label>
    <select id="sQuality">
      <option value="low">Low — older phones</option>
      <option value="medium">Medium</option>
      <option value="high">High</option>
    </select>
    <label>Control layout</label>
    <select id="sHanded">
      <option value="right">Right-handed (controls on the right)</option>
      <option value="left">Left-handed (controls on the left)</option>
    </select>
    <label>Sound</label>
    <select id="sSound">
      <option value="on">On</option>
      <option value="off">Off</option>
    </select>
    <label>Aim sensitivity</label>
    <select id="sSens">
      <option value="0.6">Slow</option>
      <option value="1">Normal</option>
      <option value="1.6">Fast</option>
    </select>
    <label>Aiming guideline</label>
    <select id="sGuide">
      <option value="on">On</option>
      <option value="off">Off</option>
    </select>
    <label>Default camera</label>
    <select id="sCamera">
      ${CAMS.map(c => `<option value="${c.id}">${c.label}</option>`).join('')}
    </select>`);
  $('sQuality').value = settings.quality;
  $('sHanded').value = settings.handed;
  $('sSound').value = settings.sound ? 'on' : 'off';
  $('sSens').value = String(settings.sensitivity);
  $('sGuide').value = settings.guide ? 'on' : 'off';
  $('sCamera').value = settings.camera;
  $('sCamera').addEventListener('change', (e) => {
    settings.camera = e.target.value; saveSettings();
    cameraMode = settings.camera; updateCameraButton();
  });
  $('sQuality').addEventListener('change', (e) => { settings.quality = e.target.value; saveSettings(); applyQuality(); });
  $('sHanded').addEventListener('change', (e) => {
    settings.handed = e.target.value; saveSettings();
    $('controls').className = settings.handed === 'left' ? 'hand-left' : 'hand-right';
  });
  $('sSound').addEventListener('change', (e) => {
    settings.sound = e.target.value === 'on'; saveSettings();
    sound.setEnabled(settings.sound);
  });
  $('sSens').addEventListener('change', (e) => { settings.sensitivity = parseFloat(e.target.value); saveSettings(); });
  $('sGuide').addEventListener('change', (e) => {
    settings.guide = e.target.value === 'on'; saveSettings();
    $('btnGuide').classList.toggle('on', settings.guide);
  });
});

/* ---------------- aim guide & cue visuals ---------------- */
function updateAimVisuals() {
  const cue = cueBall();
  const showCue = (state === 'aim' || state === 'striking') && cue && cue.active;
  cueGroup.visible = !!showCue;
  const showGuide = settings.guide && state === 'aim' && cue && cue.active;
  guideLine.visible = !!showGuide;
  ghostRing.visible = !!showGuide;
  if (!cue || !cue.active) return;
  const dx = Math.cos(aimAngle), dz = Math.sin(aimAngle);
  // Cue stick: behind the ball, along -dir, tip toward the ball.
  const pull = state === 'striking' ? Math.sin(Math.min(1, strikeAnim / 0.16) * Math.PI) * (0.05 + pendingShot.power * 0.16) : 0.035;
  cueGroup.position.set(cue.x - dx * (R + 0.012 + pull), BED_Y + R + 0.004, cue.z - dz * (R + 0.012 + pull));
  cueGroup.rotation.y = -aimAngle;
  cueGroup.rotation.x = 0;
  cueGroup.rotateY(0); // orientation: shaft extends toward -z of group
  cueGroup.lookAt(cue.x + dx * 2, BED_Y + R + 0.004, cue.z + dz * 2);
  cueGroup.rotateX(0.035); // slight elevation of the butt

  if (showGuide) {
    // Ray from cue ball: first ball hit, then ghost + object direction.
    let tHit = 3, hitBall = null;
    for (const b of balls) {
      if (b === cue || !b.active) continue;
      const ox = b.x - cue.x, oz = b.z - cue.z;
      const proj = ox * dx + oz * dz;
      if (proj <= 0) continue;
      const perp2 = ox * ox + oz * oz - proj * proj;
      const rr = 2 * R;
      if (perp2 < rr * rr) {
        const t = proj - Math.sqrt(rr * rr - perp2);
        if (t < tHit) { tHit = t; hitBall = b; }
      }
    }
    // Cushion limit if no ball.
    if (!hitBall) {
      const tx = dx > 0 ? (TABLE.W / 2 - R - cue.x) / dx : dx < 0 ? (-TABLE.W / 2 + R - cue.x) / dx : 1e9;
      const tz = dz > 0 ? (TABLE.H / 2 - R - cue.z) / dz : dz < 0 ? (-TABLE.H / 2 + R - cue.z) / dz : 1e9;
      tHit = Math.min(tx, tz);
    }
    const pos = guideGeo.attributes.position.array;
    const hx = cue.x + dx * tHit, hz = cue.z + dz * tHit;
    const y = BED_Y + R;
    pos[0] = cue.x; pos[1] = y; pos[2] = cue.z;
    pos[3] = hx; pos[4] = y; pos[5] = hz;
    if (hitBall) {
      // Ghost position + object ball direction (short).
      ghostRing.position.set(hx, BED_Y + 0.004, hz);
      const odx = hitBall.x - hx, odz = hitBall.z - hz;
      const ol = Math.hypot(odx, odz) || 1;
      pos[6] = hitBall.x; pos[7] = y; pos[8] = hitBall.z;
      pos[9] = hitBall.x + (odx / ol) * 0.22; pos[10] = y; pos[11] = hitBall.z + (odz / ol) * 0.22;
    } else {
      ghostRing.position.set(hx, BED_Y + 0.004, hz);
      pos[6] = hx; pos[7] = y; pos[8] = hz;
      pos[9] = hx; pos[10] = y; pos[11] = hz;
    }
    guideGeo.attributes.position.needsUpdate = true;
    guideGeo.setDrawRange(0, 4);
  }
}

/* ---------------- cameras ----------------
   Six views. Dragging aims in over/cue/close/low; in third-person and
   free-orbit the drag moves the CAMERA (aim with the ◀ ▶ buttons or the
   guideline) — and no camera gesture can ever fire a shot: only the
   STRIKE button shoots. Pinch zooms in third/orbit. */
const CAMS = [
  { id: 'over', label: 'Overhead' },
  { id: 'cue', label: 'Behind cue' },
  { id: 'close', label: 'Close-up' },
  { id: 'third', label: 'Third person' },
  { id: 'low', label: 'Cinematic' },
  { id: 'orbit', label: 'Free orbit' },
];
const orbit = { az: 0.7, el: 0.65, dist: 2.7, azOff: 0 };
let fovTarget = 46;
function updateCameraButton() {
  const c = CAMS.find(c => c.id === cameraMode) || CAMS[0];
  $('btnCamera').textContent = c.label;
}
function ballsCentroid() {
  if (!balls) return { x: 0, z: 0 };
  let x = 0, z = 0, n = 0;
  for (const b of balls) if (b.active) { x += b.x; z += b.z; n++; }
  return n ? { x: x / n, z: z / n } : { x: 0, z: 0 };
}
function orbitPos() {
  const ce = Math.cos(orbit.el), se = Math.sin(orbit.el);
  return new THREE.Vector3(
    Math.cos(orbit.az) * orbit.dist * ce,
    BED_Y + orbit.dist * se,
    Math.sin(orbit.az) * orbit.dist * ce
  );
}
function updateCamera(dt) {
  const cue = cueBall();
  const centroid = ballsCentroid();
  const aiming = (state === 'aim' || state === 'placing') && cue && cue.active;
  let dp, lt;
  fovTarget = 46;
  const c3 = new THREE.Vector3(centroid.x, BED_Y + R, centroid.z);
  if (state === 'rolling' || state === 'replay' || state === 'striking') {
    if (cameraMode === 'over') {
      dp = new THREE.Vector3(centroid.x * 0.22, 2.8, 1.12); lt = c3;
    } else if (cameraMode === 'orbit' || cameraMode === 'third') {
      dp = orbitPos(); lt = c3;
    } else {
      dp = new THREE.Vector3(centroid.x + 0.95, BED_Y + 0.40, centroid.z + 0.95);
      lt = c3;
    }
  } else if (aiming) {
    const dx = Math.cos(aimAngle), dz = Math.sin(aimAngle);
    const behind = (dist, hgt) => new THREE.Vector3(cue.x - dx * dist, BED_Y + R + hgt, cue.z - dz * dist);
    const ahead = (dist, dy = 0) => new THREE.Vector3(cue.x + dx * dist, BED_Y + R + dy, cue.z + dz * dist);
    switch (cameraMode) {
      case 'cue': dp = behind(0.98, 0.40); lt = ahead(1.1); break;
      case 'close': dp = behind(0.52, 0.17); lt = ahead(0.8); fovTarget = 30; break;
      case 'low': dp = behind(1.35, 0.07); lt = ahead(1.4, -0.03); break;
      case 'third': {
        const az = aimAngle + Math.PI + orbit.azOff;
        dp = new THREE.Vector3(
          cue.x + Math.cos(az) * orbit.dist * 0.6,
          BED_Y + orbit.dist * 0.52,
          cue.z + Math.sin(az) * orbit.dist * 0.6);
        lt = ahead(0.5);
        break;
      }
      case 'orbit': dp = orbitPos(); lt = new THREE.Vector3(0, BED_Y, 0); break;
      default: dp = new THREE.Vector3(cue.x * 0.22, 2.8, 1.12); lt = new THREE.Vector3(cue.x * 0.13, BED_Y, -0.05);
    }
  } else {
    dp = new THREE.Vector3(centroid.x * 0.22, 2.8, 1.12);
    lt = c3;
  }
  const k = 1 - Math.exp(-dt * 3.6);
  camPos.lerp(dp, k);
  lookTarget.lerp(lt, k);
  camera.position.copy(camPos);
  camera.lookAt(lookTarget);
  if (Math.abs(camera.fov - fovTarget) > 0.05) {
    camera.fov += (fovTarget - camera.fov) * k;
    camera.updateProjectionMatrix();
  }
}

/* ---------------- main loop ---------------- */
let lastT = performance.now();
let lastDt = 0.016;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastDt = dt;
  lastT = now;

  if (calloutTimer > 0) { calloutTimer -= dt; if (calloutTimer <= 0) $('callout').classList.add('hidden'); }
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) $('toast').classList.add('hidden'); }

  if (state === 'striking') {
    strikeAnim += dt;
    if (strikeAnim > 0.17) { strikeAnim = 0; finishStrike(); }
  }

  if (state === 'rolling' && sim) {
    sim.step(dt);
    consumeEvents();
    replayClock += dt;
    if (replayClock >= 1 / 30 && replayFrames.length < 1500) {
      replayClock = 0;
      replayFrames.push(balls.map(b => [b.x, b.z, b.active ? 1 : 0]));
    }
    if (sim.settled()) {
      settleTimer += dt;
      if (settleTimer > 0.35) { settleTimer = 0; resolveAfterSettle(); }
    } else {
      settleTimer = 0;
    }
  }

  if (state === 'aiwait') {
    aiTimer -= dt;
    if (aiTimer <= 0) {
      const plan = ai.plan(match, balls);
      if (plan.place) match.placeCueBall(balls, plan.place.x, plan.place.z);
      aimAngle = plan.angle;
      state = 'aim';
      updateHUD();
      setTimeout(() => {
        if (state === 'aim' && mode === 'computer' && match.current === 1) {
          doStrike(plan.angle, plan.power, plan.spin);
        }
      }, 450);
    }
  }

  if (state === 'replay' && replay) {
    replay.t += dt;
    const idx = Math.min(replayFrames.length - 1, Math.floor(replay.t * 30));
    const frame = replayFrames[idx];
    if (frame) {
      balls.forEach((b, i) => {
        const m = ballMeshes.get(b.id);
        if (!m || !frame[i]) return;
        m.visible = !!frame[i][2];
        m.position.set(frame[i][0], BED_Y + R, frame[i][1]);
      });
    }
    if (idx >= replayFrames.length - 1) {
      state = replay.returnState;
      replay = null;
      syncMeshes();
      updateHUD();
    }
  }

  // Potted-ball drop animation.
  for (const [id, t] of falling) {
    const m = ballMeshes.get(id);
    const nt = t + dt * 3.2;
    if (m) {
      m.position.y = BED_Y + R - Math.min(0.09, nt * 0.09);
      const s = Math.max(0.3, 1 - nt * 0.5);
      m.scale.setScalar(s);
      if (nt >= 1) { m.visible = false; m.scale.setScalar(1); falling.delete(id); }
      else falling.set(id, nt);
    } else falling.delete(id);
  }

  syncMeshes();
  updateAimVisuals();
  updateCamera(dt);
  renderer.render(scene, camera);
}

/* ---------------- online multiplayer ----------------
   The server is authoritative: this client only sends intentions
   (placement / shot parameters) and renders what the server broadcasts.
   Shot broadcasts are animated with the local simulation, then the
   server's state snapshot is applied verbatim — the two can never drift
   apart for long, and a tampered client gains nothing. */
let online = null;   // { ws, code, token, you, snap, pendingState, leaving, retries }

function openOnlinePage() {
  openPage('Play Online', `
    <label>Your name</label>
    <input type="text" id="oName" maxlength="18" value="${settings.playerName.replace(/"/g, '&quot;')}">
    <label>Server address</label>
    <input type="text" id="oUrl" value="${settings.onlineUrl.replace(/"/g, '&quot;')}">
    <label>Game</label>
    <select id="oGame">
      ${Object.entries(GAME_TYPES).map(([k, G]) => `<option value="${k}">${G.label}</option>`).join('')}
    </select>
    <label>Match length</label>
    <select id="oFrames">
      <option value="1">Single frame</option>
      <option value="3" selected>Best of 3</option>
      <option value="5">Best of 5</option>
      <option value="7">Best of 7</option>
      <option value="9">Best of 9</option>
    </select>
    <label>Shot clock</label>
    <select id="oTimer">
      <option value="0" selected>Off</option>
      <option value="30">30 seconds</option>
      <option value="60">60 seconds</option>
      <option value="90">90 seconds</option>
    </select>
    <button class="menu-btn" id="oCreate">Create a private match</button>
    <label>Match code (from a friend)</label>
    <input type="text" id="oCode" maxlength="4" style="text-transform:uppercase" placeholder="e.g. K7QX">
    <button class="menu-btn" id="oJoin">Join with code</button>
    <button class="menu-btn" id="oQueue">Find a public match</button>
    <p id="oStatus" style="color:var(--ink-dim);font-size:13.5px;min-height:20px"></p>
    <p style="color:var(--ink-dim);font-size:12.5px">Private codes are the way to play friends &amp; family:
    one of you creates a match and shares the 4-letter code. The server is a small program
    (in the <i>server</i> folder) that one of you runs — see the project notes for hosting.</p>`);
  const status = (t) => { $('oStatus').textContent = t; };
  const collect = () => {
    settings.playerName = $('oName').value.trim() || 'Player';
    settings.onlineUrl = $('oUrl').value.trim() || 'ws://localhost:8977';
    saveSettings();
    return {
      name: settings.playerName,
      game: $('oGame').value,
      frames: parseInt($('oFrames').value, 10),
      timer: parseInt($('oTimer').value, 10),
    };
  };
  $('oCreate').addEventListener('click', () => {
    const c = collect();
    connectOnline(status, (ws) => ws.send(JSON.stringify({ t: 'create', ...c })));
  });
  $('oJoin').addEventListener('click', () => {
    const c = collect();
    const code = $('oCode').value.trim().toUpperCase();
    if (code.length !== 4) { status('Enter the 4-letter match code.'); return; }
    connectOnline(status, (ws) => ws.send(JSON.stringify({ t: 'join', code, name: c.name })));
  });
  $('oQueue').addEventListener('click', () => {
    const c = collect();
    connectOnline(status, (ws) => ws.send(JSON.stringify({ t: 'queue', ...c })));
  });
}

function connectOnline(status, onOpen) {
  status(`Connecting to ${settings.onlineUrl} …`);
  let ws;
  try { ws = new WebSocket(settings.onlineUrl); }
  catch { status('That server address does not look right.'); return; }
  online = { ws, code: null, token: null, you: 0, snap: null, pendingState: null, leaving: false, retries: 0 };
  const failTimer = setTimeout(() => {
    if (ws.readyState !== 1) {
      status('Could not reach the server. Online play needs the game server running — on this device/network it is usually started by whoever is hosting (see the project notes, "Hosting online play"). Single-player modes work without it.');
      try { ws.close(); } catch { /* noop */ }
      online = null;
    }
  }, 5000);
  ws.onopen = () => { clearTimeout(failTimer); status('Connected — setting up your match…'); onOpen(ws); };
  ws.onerror = () => { /* onclose follows */ };
  ws.onclose = () => {
    clearTimeout(failTimer);
    if (!online || online.leaving) return;
    if (online.code && online.token && online.retries < 5) {
      online.retries++;
      toast('Connection dropped — reconnecting…');
      setTimeout(() => { if (online && !online.leaving) resumeOnline(); }, 2500);
    } else if (online.code) {
      toast('Connection lost for good. Back to the menu.');
      leaveOnline();
      $('hud').classList.add('hidden');
      $('menu').classList.remove('hidden');
      state = 'menu';
    }
  };
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handleOnlineMessage(msg, status);
  };
}

function resumeOnline() {
  const { code, token } = online;
  let ws;
  try { ws = new WebSocket(settings.onlineUrl); } catch { return; }
  online.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'resume', code, token }));
  ws.onmessage = (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    handleOnlineMessage(msg, () => {});
  };
  ws.onclose = () => {
    if (!online || online.leaving) return;
    if (online.retries < 5) { online.retries++; setTimeout(resumeOnline, 2500); }
  };
}

function handleOnlineMessage(msg, status) {
  if (!online) return;
  switch (msg.t) {
    case 'created':
    case 'joined':
      online.code = msg.code; online.token = msg.token; online.you = msg.you;
      enterOnlineUI();
      if (msg.t === 'created') showCallout(`Room ${msg.code} — give this code to your opponent so they can join.`);
      break;
    case 'queued':
      status('In the public queue — waiting for another player…');
      break;
    case 'resumed':
      online.you = msg.you;
      enterOnlineUI();
      toast('Reconnected — match restored.');
      break;
    case 'start':
      toast(msg.rematch ? 'Rematch — good luck!' : 'Match started. Good luck!');
      break;
    case 'shot':
      // Animate the shot locally; the authoritative state follows at once
      // and is applied when the balls settle.
      aimAngle = msg.angle;
      doStrike(msg.angle, msg.power, msg.spin);
      break;
    case 'state':
      online.snap = msg;
      online.retries = 0;
      if (state === 'rolling' || state === 'striking') online.pendingState = msg;
      else applyOnlineState(msg);
      break;
    case 'error':
      toast(msg.message);
      if ($('oStatus')) status(msg.message);
      break;
    case 'info':
      toast(msg.message);
      break;
    case 'matchover':
      break; // the following state (phase 'over') drives the overlay
  }
}

function enterOnlineUI() {
  mode = 'online';
  $('menu').classList.add('hidden');
  $('page').classList.add('hidden');
  $('gameover').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (!online.snap) state = 'onlinewait';
}

function applyOnlineState(snap) {
  gameType = snap.game;
  clearBallMeshes();
  // Rebuild ball objects from the snapshot; ids are stable by index
  // because the server's ball order never changes within a match.
  balls = snap.balls.map((sb, i) => ({
    id: i + 1, kind: sb.kind, num: sb.num,
    x: sb.x, z: sb.z, vx: 0, vz: 0, wx: 0, wy: 0, wz: 0,
    active: sb.active, potted: !sb.active, offTable: false,
  }));
  sim = new Sim(balls);
  const Cls = snap.game === 'us8' ? US8Match : snap.game === 'us9' ? NineBallMatch : Match;
  match = new Cls('local');
  match.current = snap.current;
  match.visits = snap.visits;
  match.groups = snap.groups;
  match.ballInHand = snap.ballInHand;
  match.isBreak = snap.isBreak;
  match.frameOver = snap.frameOver;
  match.winner = snap.winner;
  for (const b of balls) makeBallMesh(b);
  falling.clear();
  eventCursor = 0;
  syncMeshes();

  if (snap.messages && snap.messages.length) showCallout(snap.messages.join(' '), 2200);

  if (snap.phase === 'lobby') {
    state = 'onlinewait';
  } else if (snap.phase === 'over') {
    state = 'over';
    $('winnerText').textContent = `${snap.names[snap.winner]} win the match`;
    $('winnerSub').textContent = `Final score ${snap.scores[0]} – ${snap.scores[1]} over ${snap.frameNo} frame(s). Rematch?`;
    $('btnAgain').textContent = 'Rematch';
    setTimeout(() => { if (state === 'over') $('gameover').classList.remove('hidden'); }, 700);
  } else if (snap.phase === 'between') {
    state = 'onlinewait';
    showCallout(`Frame to ${snap.names[snap.winner]} — next frame shortly…`, 2600);
  } else if (snap.awaitingPlace && snap.current === online.you) {
    state = 'placing';
    const cue = cueBall();
    if (cue) { placePos = { x: cue.x, z: cue.z }; }
  } else if (snap.current === online.you) {
    state = 'aim';
  } else {
    state = 'spectate';
  }
  updateHUD();
}

function leaveOnline() {
  if (!online) return;
  online.leaving = true;
  try {
    online.ws.send(JSON.stringify({ t: 'leave' }));
    online.ws.close();
  } catch { /* noop */ }
  online = null;
  $('btnAgain').textContent = "Rack 'Em Again";
}

/* ---------------- boot ---------------- */
$('controls').className = settings.handed === 'left' ? 'hand-left' : 'hand-right';
$('btnGuide').classList.toggle('on', settings.guide);
cameraMode = settings.camera || 'over';
updateCameraButton();
applyQuality();
applySize();
requestAnimationFrame(loop);
