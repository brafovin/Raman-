import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* =====================================================================
   MVP ARENA – Turnier mit Tribüne, Kill-Anzeige, Schwert & goldenen Äpfeln
   ===================================================================== */
const $ = id => document.getElementById(id);
const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- Spielregeln ----------
const KILLS_TO_WIN = 3;       // "es soll nur bis 3 gehen"
const MAX_HP = 20;
const SWORD_DMG = 3, SHOVEL_DMG = 12;     // Schwert: wenig Schaden – nur der Schaufel-Flug macht richtig Schaden
const APPLES = 3;
const EAT_TIME = 1.6;

// ---------- Geometrie der Map ----------
const R_ARENA = 22, R0 = 23, TIER_W = 2, TIERS = 9, R_OUT = R0 + TIER_W * TIERS;
const SPAWN_X = 13, FIGHT_R = R_ARENA - 0.8;       // große Arena
const SECTOR = 0.72;                                  // Kämpfer-Block um Winkel 0
// Blockraster: jede 1x1-Zelle hat eine Höhe (ganze Blöcke), wie in Minecraft
function groundAt(x, z) {
  const r = Math.hypot(Math.floor(x) + 0.5, Math.floor(z) + 0.5);
  if (r < R0) return 0;
  return Math.min(TIERS, Math.floor((r - R0) / TIER_W) + 1);
}
const SEAT_TIER = 3, SEAT_R = R0 + TIER_W * (SEAT_TIER + 0.5);
let SEAT_N = 8;
function seatInfo(k) {
  const a = (k - (SEAT_N - 1) / 2) * Math.min(0.14, 1.3 / SEAT_N);
  const x = Math.cos(a) * SEAT_R, z = Math.sin(a) * SEAT_R;
  return { x, z, y: groundAt(x, z), yaw: Math.atan2(x, z) };
}

// ---------- Renderer / Szene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let curPR = Math.min(window.devicePixelRatio, 1.0); let MAXPR = Math.min(window.devicePixelRatio, 2);
renderer.setPixelRatio(curPR);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.setClearColor(0xcfe3f5);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe3f5, 60, 190);
const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 240);
scene.add(camera);
// Nachbearbeitung: 4x MSAA, Bloom (Gold, Sonne, Anzeige), Tonemapping
const rt = new THREE.WebGLRenderTarget(innerWidth * curPR, innerHeight * curPR, { samples: 2, type: THREE.HalfFloatType });
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(curPR);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.22, 0.55, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

// Himmel (umfärbbar für Tag/Nacht)
const skyGeo = new THREE.SphereGeometry(450, 32, 24);
skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(skyGeo.attributes.position.count * 3), 3));
function paintSky(topHex, horHex) {
  const top = new THREE.Color(topHex), hor = new THREE.Color(horHex), c = new THREE.Color(), pos = skyGeo.attributes.position, col = skyGeo.attributes.color;
  for (let i = 0; i < pos.count; i++) { const t = clamp(pos.getY(i) / 450, 0, 1); c.copy(hor).lerp(top, Math.pow(t, 0.55)); col.setXYZ(i, c.r, c.g, c.b); }
  col.needsUpdate = true;
}
paintSky(0x3f7fd6, 0xd8e9f8);
scene.add(new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
let sunMesh = null;

// Licht
const hemi = new THREE.HemisphereLight(0xdcecff, 0x7a8f5a, 1.25); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4dc, 1.9);
sun.position.set(38, 62, 24);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 62, bottom: -62, near: 10, far: 220 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.04;
scene.add(sun);

// ---------- Texturen (prozedural, Pixel-Look) ----------
function canvasTex(w, h, paint, { rep = null, pixel = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  if (pixel) t.magFilter = THREE.NearestFilter;
  if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); }
  return t;
}
const cl = v => Math.max(0, Math.min(255, Math.round(v)));
function noiseTex(rgb, v, size = 16, rep = 1) {
  return canvasTex(size, size, (g, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = (Math.random() - 0.5) * v;
      g.fillStyle = `rgb(${cl(rgb[0] + n)},${cl(rgb[1] + n)},${cl(rgb[2] + n)})`;
      g.fillRect(x, y, 1, 1);
    }
  }, { rep });
}
function brickTex(rgb, rep) {
  return canvasTex(32, 32, (g, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = (Math.random() - 0.5) * 26;
      g.fillStyle = `rgb(${cl(rgb[0] + n)},${cl(rgb[1] + n)},${cl(rgb[2] + n)})`;
      g.fillRect(x, y, 1, 1);
    }
    g.fillStyle = 'rgba(0,0,0,.28)';
    for (let r = 0; r < 4; r++) {
      g.fillRect(0, r * 8, s, 1);
      const off = (r % 2) * 8;
      g.fillRect(off, r * 8, 1, 8); g.fillRect(off + 16, r * 8, 1, 8);
    }
  }, { rep });
}

// ---------- Minecraft-Blocktexturen (16x16) ----------
const mcTex = (paint, opts = {}) => canvasTex(16, 16, (g, w, h) => paint(g, w, h), opts);
const px = (g, x, y, c) => { g.fillStyle = c; g.fillRect(x, y, 1, 1); };
const rgbn = (r, gg, b, v) => { const n = (Math.random() - 0.5) * v; return `rgb(${cl(r + n)},${cl(gg + n)},${cl(b + n)})`; };
const fillNoise = (g, rgb, v, x0 = 0, y0 = 0, w = 16, h = 16) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) px(g, x, y, rgbn(rgb[0], rgb[1], rgb[2], v)); };
const T = {};
T.grassTop = mcTex(g => fillNoise(g, [96, 148, 56], 40));
T.dirt = mcTex(g => { fillNoise(g, [134, 96, 67], 34); for (let i = 0; i < 14; i++) px(g, Math.random() * 16 | 0, Math.random() * 16 | 0, 'rgb(100,70,48)'); });
T.grassSide = mcTex(g => { fillNoise(g, [134, 96, 67], 34); for (let x = 0; x < 16; x++) { const d = 3 + (Math.random() * 3 | 0); for (let y = 0; y < d; y++) px(g, x, y, rgbn(96, 148, 56, 40)); } });
T.stone = mcTex(g => { fillNoise(g, [126, 126, 126], 30); for (let i = 0; i < 10; i++) px(g, Math.random() * 16 | 0, Math.random() * 16 | 0, 'rgb(98,98,98)'); });
T.stonebrick = mcTex(g => {
  fillNoise(g, [130, 130, 130], 22); g.fillStyle = 'rgba(55,55,55,.75)';
  for (let r = 0; r < 4; r++) { g.fillRect(0, r * 4 + 3, 16, 1); const o = (r % 2) * 4 + 3; g.fillRect(o, r * 4, 1, 3); g.fillRect(o + 8, r * 4, 1, 3); }
});
T.sand = mcTex(g => { fillNoise(g, [221, 207, 160], 22); for (let i = 0; i < 8; i++) px(g, Math.random() * 16 | 0, Math.random() * 16 | 0, 'rgb(196,182,138)'); });
T.sandstone = mcTex(g => { fillNoise(g, [216, 203, 154], 16); g.fillStyle = 'rgba(170,150,100,.6)'; g.fillRect(0, 4, 16, 1); g.fillRect(0, 11, 16, 1); });
T.planks = mcTex(g => { fillNoise(g, [168, 134, 82], 18); g.fillStyle = 'rgba(80,58,30,.7)'; for (let r = 0; r < 4; r++) g.fillRect(0, r * 4 + 3, 16, 1); g.fillRect(5, 0, 1, 3); g.fillRect(11, 4, 1, 3); g.fillRect(3, 8, 1, 3); g.fillRect(9, 12, 1, 3); });
T.logSide = mcTex(g => { fillNoise(g, [104, 82, 50], 20); g.fillStyle = 'rgba(52,38,20,.55)'; for (let x = 1; x < 16; x += 3) g.fillRect(x, 0, 1, 16); });
T.logTop = mcTex(g => { fillNoise(g, [170, 140, 86], 16); g.strokeStyle = 'rgb(112,86,48)'; g.lineWidth = 1; g.strokeRect(1.5, 1.5, 13, 13); g.strokeRect(4.5, 4.5, 7, 7); });
T.leaves = mcTex(g => { for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { if (Math.random() < 0.12) continue; px(g, x, y, rgbn(70, 140, 44, 60)); } });
T.glass = mcTex(g => { g.clearRect(0, 0, 16, 16); g.fillStyle = 'rgba(190,225,240,.28)'; g.fillRect(0, 0, 16, 16); g.fillStyle = 'rgba(235,250,255,.95)'; g.fillRect(0, 0, 16, 1); g.fillRect(0, 15, 16, 1); g.fillRect(0, 0, 1, 16); g.fillRect(15, 0, 1, 16); px(g, 3, 3, '#fff'); px(g, 4, 4, '#fff'); px(g, 10, 9, '#fff'); });
T.gold = mcTex(g => { fillNoise(g, [250, 214, 70], 26); g.strokeStyle = 'rgba(255,255,200,.85)'; g.strokeRect(0.5, 0.5, 15, 15); g.fillStyle = 'rgba(190,140,20,.6)'; g.fillRect(7, 7, 2, 2); });
T.glow = mcTex(g => { fillNoise(g, [230, 190, 90], 50); for (let i = 0; i < 20; i++) px(g, Math.random() * 16 | 0, Math.random() * 16 | 0, 'rgb(255,240,170)'); });
T.wool = mcTex(g => fillNoise(g, [236, 236, 236], 24));
const grassTex = T.grassTop.clone(); grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping; grassTex.repeat.set(600, 600); grassTex.needsUpdate = true;
const clothTex = noiseTex([238, 238, 238], 36, 8, 1);
const M = (map, extra = {}) => new THREE.MeshStandardMaterial({ map, roughness: 1, ...extra });
const mat = { stonebrick: M(T.stonebrick), wool: M(T.wool), gold: M(T.gold, { metalness: 0.2, roughness: 0.5 }), sand: M(T.sand), sandstone: M(T.sandstone), planks: M(T.planks), dirt: M(T.dirt), leaves: M(T.leaves, { alphaTest: 0.5, side: THREE.DoubleSide }),
  glass: M(T.glass, { transparent: true, alphaTest: 0.01, roughness: 0.1, depthWrite: false }), log: [M(T.logSide), M(T.logSide), M(T.logTop), M(T.logTop), M(T.logSide), M(T.logSide)],
  grassBlock: [M(T.grassSide), M(T.grassSide), M(T.grassTop), M(T.dirt), M(T.grassSide), M(T.grassSide)] };
const UNIT = new THREE.BoxGeometry(1, 1, 1);
function blocks(material, list, { cast = true, recv = true } = {}) {
  if (!list.length) return null;
  const im = new THREE.InstancedMesh(UNIT, material, list.length), d = new THREE.Object3D(), c = new THREE.Color();
  list.forEach((b, i) => {
    d.position.set(b.x, b.y, b.z); d.scale.set(b.sx || 1, b.sy || 1, b.sz || 1); d.updateMatrix(); im.setMatrixAt(i, d.matrix);
    if (b.c !== undefined) { c.set(b.c); im.setColorAt(i, c); }
  });
  im.castShadow = cast; im.receiveShadow = recv; scene.add(im); return im;
}

// ---------- Welt aus Blöcken: Boden, Arena, Tribüne ----------
const groundGeo = new THREE.PlaneGeometry(700, 700);
const ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.1; ground.receiveShadow = true;
scene.add(ground);
const RANGE = 58, AISLES = 16, ROOF_Y = TIERS + 5.5;
const cellR = (cx, cz) => Math.hypot(cx + 0.5, cz + 0.5);
const sectorOf = a => { a = ((a + Math.PI) % TAU + TAU) % TAU - Math.PI; return Math.abs(a) < SECTOR; };
const hExposure = (cx, cz) => { const r = cellR(cx, cz); return (r < R0 || r >= R_OUT) ? 0 : Math.min(TIERS, Math.floor((r - R0) / TIER_W) + 1); };
const aisleDist = (ang, r) => { const k = (((ang % TAU) + TAU) % TAU) / (TAU / AISLES); return Math.abs(k - Math.round(k)) * (TAU / AISLES) * r; };
const WOOL_RED = 0xd6403a, WOOL_BLUE = 0x3a62d6;
const crowdCells = [];
T.quartz = mcTex(g => { fillNoise(g, [236, 232, 224], 12); g.fillStyle = 'rgba(190,186,176,.8)'; g.fillRect(0, 7, 16, 1); g.fillRect(0, 15, 16, 1); g.fillRect(7, 0, 1, 7); g.fillRect(3, 8, 1, 7); g.fillRect(11, 8, 1, 7); });
T.lantern = mcTex(g => { fillNoise(g, [170, 230, 230], 22); g.strokeStyle = 'rgba(255,255,255,.9)'; g.strokeRect(1.5, 1.5, 13, 13); });
mat.quartz = M(T.quartz); 
{
  const floor = [], stands = [], wool = [], vip = [], glass = [], rim = [], quartz = [];
  for (let cx = -RANGE; cx < RANGE; cx++) for (let cz = -RANGE; cz < RANGE; cz++) {
    const r = cellR(cx, cz), x = cx + 0.5, z = cz + 0.5, ang = Math.atan2(z, x);
    if (r < R0) {
      if (r >= R_ARENA) { glass.push({ x, y: 0.5, z }, { x, y: 1.5, z }); rim.push({ x, y: 2.2, z, sy: 0.4 }); }
      let c = 0xffffff;
      if (r >= 6 && r < 7.2) c = 0xe58a6a; else if (r < 1.6) c = 0xffd24a;
      else if (Math.abs(x) < 0.6 && r < 7.2) c = 0xe58a6a;
      else if (Math.abs(x) >= SPAWN_X - 1 && Math.abs(x) < SPAWN_X + 1.2 && Math.abs(z) < 5) c = x < 0 ? 0x86a6ff : 0xff8a82;
      else if (r >= R_ARENA - 1.2 && r < R_ARENA) c = ((cx + cz) & 1) ? 0xe8e0c0 : 0xf4efe0;   // Schachbrett-Rand
      floor.push({ x, y: -0.5, z, c });
    } else if (r < R_OUT) {
      const i = Math.floor((r - R0) / TIER_W), h = i + 1, vsec = sectorOf(ang), aisle = aisleDist(ang, r) < 0.55;
      for (let L = 0; L < h; L++) {
        const exposed = L === h - 1 || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => hExposure(cx + dx, cz + dz) <= L);
        if (!exposed) continue;
        const b = { x, y: L + 0.5, z };
        if (L === h - 1) {
          if (aisle) quartz.push(b);
          else if (vsec) vip.push(b);
          else { const sh = i % 2 ? 1 : 0.8, col = ((Math.floor(((ang % TAU + TAU) % TAU) / (TAU / 8)) + 0) % 2) ? WOOL_RED : WOOL_BLUE; b.c = new THREE.Color(col).multiplyScalar(sh).getHex(); wool.push(b); }
        } else if (aisle) quartz.push(b);
        else stands.push({ ...b, c: i % 2 ? 0xffffff : 0xcfcfcf });
      }
      if (r >= R_OUT - 1) { stands.push({ x, y: h + 0.5, z, c: 0x8a8a8a }); glass.push({ x, y: h + 1.5, z }); }
      if (Math.floor(r - R0) % 2 === 1 && !vsec && !aisle) crowdCells.push({ x, z, y: h });
    }
  }
  blocks(mat.sand, floor);
  blocks(mat.stonebrick, stands, { cast: false });
  blocks(mat.wool, wool, { cast: false });
  blocks(mat.gold, vip, { cast: false });
  blocks(mat.quartz, quartz, { cast: false });
  blocks(mat.glass, glass, { cast: false, recv: false });
  blocks(mat.gold, rim, { cast: false });
  // Pfeiler, Dach, Lampen
  const pill = [], roof = [], glow = [], lant = [];
  for (let k = 0; k < 24; k++) {
    const a = (k + 0.5) / 24 * TAU, cx = Math.floor(Math.cos(a) * (R_OUT - 0.6)), cz = Math.floor(Math.sin(a) * (R_OUT - 0.6));
    const top = Math.min(TIERS, Math.floor((cellR(cx, cz) - R0) / TIER_W) + 1);
    for (let L = top; L < ROOF_Y; L++) pill.push({ x: cx + 0.5, y: L + 0.5, z: cz + 0.5, c: L % 4 === 3 ? 0xe8b923 : 0xffffff });
  }
  for (let cx = -RANGE; cx < RANGE; cx++) for (let cz = -RANGE; cz < RANGE; cz++) {
    const r = cellR(cx, cz), x = cx + 0.5, z = cz + 0.5;
    if (r >= R0 + 8 && r < R_OUT + 2) roof.push({ x, y: ROOF_Y + 0.5, z, c: r < R0 + 9 ? 0xe8b923 : 0x8a6a4a });
    if (r >= R0 + 8 && r < R0 + 9 && ((cx + cz) & 1) === 0) lant.push({ x, y: ROOF_Y - 0.5, z });
  }
  // Laternenmasten an den Gängen
  for (let k = 0; k < AISLES; k++) {
    const a = k / AISLES * TAU, rr = R0 + 12.5, cx = Math.floor(Math.cos(a) * rr), cz = Math.floor(Math.sin(a) * rr), top = Math.min(TIERS, Math.floor((cellR(cx, cz) - R0) / TIER_W) + 1);
    for (let L = top; L < top + 4; L++) pill.push({ x: cx + 0.5, y: L + 0.5, z: cz + 0.5, c: 0xf2efe6 });
    glow.push({ x: cx + 0.5, y: top + 4.5, z: cz + 0.5 });
  }
  rim.forEach((b, i) => { if (i % 5 === 0) glow.push({ x: b.x, y: 2.75, z: b.z }); });
  blocks(mat.stonebrick, pill, { cast: true });
  blocks(mat.planks, roof);
  blocks(new THREE.MeshBasicMaterial({ map: T.glow, color: 0xffe9a0, toneMapped: false }), glow, { cast: false });
  blocks(new THREE.MeshBasicMaterial({ map: T.lantern, color: 0xc8ffff, toneMapped: false }), lant, { cast: false });
  // Banner unter dem Dach
  const bt = canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#b3141b'; g.fillRect(0, 0, w, h); g.fillStyle = '#e8b923'; g.fillRect(0, 0, w, 10); g.fillRect(0, h - 10, w, 10);
    g.font = 'bold 64px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffd84a';
    g.fillText('M', w / 2, 70); g.fillText('V', w / 2, 128); g.fillText('P', w / 2, 186);
  }, { pixel: true });
  const bm = new THREE.MeshStandardMaterial({ map: bt, side: THREE.DoubleSide, roughness: 1 });
  for (let i = 0; i < 24; i++) {
    const a = (i + 0.5) / 24 * TAU, b = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 4.4), bm);
    b.position.set(Math.cos(a) * (R0 + 7.7), ROOF_Y - 2.4, Math.sin(a) * (R0 + 7.7)); b.rotation.y = -a + Math.PI / 2; scene.add(b);
  }
}

// ---------- Publikum: stehende Minecraft-Spieler mit Armen ----------
const crowd = [];
const crowdPoses = { idle: 0, wave: 1, cheer: 2, clap: 3 };
{
  const people = crowdCells.filter(() => Math.random() < 0.75);
  const headTex = canvasTex(64, 64, g => { g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#5a5a5a'; g.fillRect(8, 0, 16, 8); g.fillRect(0, 8, 32, 3); g.fillRect(24, 8, 8, 8); g.fillRect(8, 8, 8, 2); g.fillStyle = '#222'; g.fillRect(9, 12, 2, 1); g.fillRect(13, 12, 2, 1); g.fillStyle = '#b9b9b9'; g.fillRect(11, 14, 2, 1); });
  const mk = (geo, map = clothTex) => { const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ map, roughness: 0.9 }), people.length); m.castShadow = false; m.frustumCulled = false; scene.add(m); return m; };
  const limb = () => { const g = new THREE.BoxGeometry(0.225, 0.675, 0.225); g.translate(0, -0.3375, 0); return g; };
  const meshes = { tors: mk(new THREE.BoxGeometry(0.45, 0.675, 0.225)), head: mk(mcBox(0.45, 0.45, 0.45, 0, 0, 8, 8, 8), headTex), legL: mk(limb()), legR: mk(limb()), armL: mk(limb()), armR: mk(limb()) };
  const shirts = [0xc2231f, 0x2458c7, 0xffffff, 0xe8b923, 0x2f9e44, 0x222222, 0x8e44ad, 0xf08c00, 0x00a8e8, 0xd6336c, 0x6b8e23], pants = [0x3b4aa8, 0x2a2f3a, 0x5a4632, 0x777777, 0x1f3d2b, 0x8a2f2f], skins = [0xf6d3b3, 0xedbf9b, 0xe0a97c, 0xc98a5c, 0xa86b42, 0x7a4a2e], col = new THREE.Color();
  const pick = a => a[(Math.random() * a.length) | 0];
  people.forEach((b, n) => {
    const shirt = pick(shirts), skin = pick(skins);
    col.set(shirt); meshes.tors.setColorAt(n, col); col.set(skin); meshes.head.setColorAt(n, col);
    col.set(pick(pants)); meshes.legL.setColorAt(n, col); meshes.legR.setColorAt(n, col);
    col.set(Math.random() < 0.5 ? shirt : skin); meshes.armL.setColorAt(n, col); meshes.armR.setColorAt(n, col);
    const x = b.x + rand(-0.15, 0.15), z = b.z + rand(-0.15, 0.15), r = Math.random();
    crowd.push({ x, z, y: b.y, yaw: Math.atan2(x, z) + rand(-0.3, 0.3), s: rand(0.92, 1.06), pose: r < 0.5 ? 0 : r < 0.72 ? 1 : r < 0.84 ? 2 : 3, ph: Math.random() * TAU });
  });
  crowd.meshes = meshes;
}
let crowdDirty = true;
{
  const Bm = new THREE.Matrix4(), tmp = new THREE.Matrix4(), rm = new THREE.Matrix4(), out = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), sc = new THREE.Vector3();
  const part = (mesh, n, tx, ty, ax = 0, az = 0) => { tmp.makeTranslation(tx, ty, 0); out.multiplyMatrices(Bm, tmp); if (ax) { rm.makeRotationX(ax); out.multiply(rm); } if (az) { rm.makeRotationZ(az); out.multiply(rm); } mesh.setMatrixAt(n, out); };
  window.__updateCrowd = function (t, cheer) {
    const { tors, head, legL, legR, armL, armR } = crowd.meshes;
    crowd.forEach((c, n) => {
      const hype = cheer > 0 ? Math.min(1, cheer) : 0, bob = hype > 0 ? Math.max(0, Math.sin(t * 9 + c.ph)) * 0.25 : Math.sin(t * 1.6 + c.ph) * 0.012;
      q.setFromAxisAngle(up, c.yaw); pos.set(c.x, c.y + bob, c.z); sc.set(c.s, c.s, c.s); Bm.compose(pos, q, sc);
      let aL = 0.06, aR = 0.06, zL = 0.05, zR = -0.05;
      const pose = hype > 0 && c.pose !== 2 ? 2 : c.pose, w = Math.sin(t * 9 + c.ph);
      if (pose === 1) { aR = Math.PI * 0.86 + w * 0.35; zR = -0.25; }
      else if (pose === 2) { aL = Math.PI * 0.92 + w * 0.25; aR = Math.PI * 0.92 - w * 0.25; zL = 0.3; zR = -0.3; }
      else if (pose === 3) { aL = aR = Math.PI * 0.42 + Math.max(0, Math.sin(t * 7 + c.ph)) * 0.25; zL = 0.12; zR = -0.12; }
      part(tors, n, 0, 1.0125); part(head, n, 0, 1.575); part(legL, n, -0.1125, 0.675); part(legR, n, 0.1125, 0.675);
      part(armL, n, -0.3375, 1.35, aL, zL); part(armR, n, 0.3375, 1.35, aR, zR);
    });
    [tors, head, legL, legR, armL, armR].forEach(m => m.instanceMatrix.needsUpdate = true);
  };
}
function updateCrowd(t, cheer) { window.__updateCrowd(t, cheer); }

// ---------- Umgebung: Hügel, Bäume, Sonne, Wolken ----------
const vh = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
const vnoise = (x, z) => { const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz); return lerp(lerp(vh(ix, iz), vh(ix + 1, iz), sx), lerp(vh(ix, iz + 1), vh(ix + 1, iz + 1), sx), sz); };
const hillH = (cx, cz) => { const r = Math.hypot(cx + 0.5, cz + 0.5); if (r < 70) return 0; const n = vnoise(cx * 0.05 + 7, cz * 0.05 + 3) * 0.7 + vnoise(cx * 0.13, cz * 0.13) * 0.3, fade = Math.min(1, (r - 70) / 18); return Math.max(0, Math.floor((n - 0.48) * 18 * fade)); };
{
  const tops = [], dirt = [], H = 104;
  const hh = (x, z) => hillH(x, z);
  for (let cx = -H; cx < H; cx++) for (let cz = -H; cz < H; cz++) {
    const h = hh(cx, cz); if (h <= 0) continue;
    tops.push({ x: cx + 0.5, y: h - 0.5, z: cz + 0.5 });
    const m = Math.min(hh(cx + 1, cz), hh(cx - 1, cz), hh(cx, cz + 1), hh(cx, cz - 1));
    for (let L = Math.max(0, m); L < h - 1; L++) dirt.push({ x: cx + 0.5, y: L + 0.5, z: cz + 0.5 });
  }
  blocks(mat.grassBlock, tops, { cast: false, recv: false }); blocks(mat.dirt, dirt, { cast: false, recv: false });
  const logs = [], leaves = [];
  for (let n = 0; n < 70; n++) {
    const a = Math.random() * TAU, r = rand(66, 98), cx = Math.floor(Math.cos(a) * r), cz = Math.floor(Math.sin(a) * r), base = hh(cx, cz), th = 4 + (Math.random() * 2 | 0);
    for (let L = 0; L < th; L++) logs.push({ x: cx + 0.5, y: base + L + 0.5, z: cz + 0.5 });
    for (let dy = th - 2; dy <= th + 1; dy++) {
      const rad = dy <= th - 1 ? 2 : dy === th ? 1 : 1;
      for (let dx = -rad; dx <= rad; dx++) for (let dz = -rad; dz <= rad; dz++) {
        if (dx === 0 && dz === 0 && dy < th) continue;
        if (rad === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2 && Math.random() < 0.6) continue;
        if (dy === th + 1 && Math.abs(dx) + Math.abs(dz) > 1) continue;
        leaves.push({ x: cx + dx + 0.5, y: base + dy + 0.5, z: cz + dz + 0.5, c: Math.random() < 0.5 ? 0xffffff : 0xcfe8c0 });
      }
    }
  }
  blocks(mat.log, logs, { cast: false, recv: false }); blocks(mat.leaves, leaves, { cast: false, recv: false });
  // viereckige Sonne wie in Minecraft
  const sunQ = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshBasicMaterial({ color: 0xfff6c8, fog: false, toneMapped: false }));
  sunQ.position.copy(sun.position).normalize().multiplyScalar(380); sunQ.lookAt(0, 0, 0); scene.add(sunQ); sunMesh = sunQ;
  // Wolken (flache Blöcke)
  const cm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, fog: false });
  for (let i = 0; i < 20; i++) {
    const g = new THREE.Group();
    for (let k = 0; k < 6; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(Math.round(rand(2, 5)) * 4, 4, Math.round(rand(2, 3)) * 4), cm); b.position.set(Math.round(rand(-3, 3)) * 4, 0, Math.round(rand(-2, 2)) * 4); g.add(b); }
    const a = Math.random() * TAU, r = rand(60, 280); g.position.set(Math.cos(a) * r, 100, Math.sin(a) * r); scene.add(g);
  }
}

// ---------- Kill-Anzeige über der Arena (Scoreboard) ----------
const BOARD_Y = 27;
const boardCanvas = document.createElement('canvas'); boardCanvas.width = 1024; boardCanvas.height = 512;
const boardTex = new THREE.CanvasTexture(boardCanvas); boardTex.colorSpace = THREE.SRGBColorSpace;
boardTex.anisotropy = 8;
const boardMat = new THREE.MeshBasicMaterial({ map: boardTex, toneMapped: false });
const metal = new THREE.MeshStandardMaterial({ color: 0x20242e, metalness: 0.8, roughness: 0.35 });
{
  const cube = new THREE.Mesh(new THREE.BoxGeometry(12, 6.1, 12), [boardMat, boardMat, metal, metal, boardMat, boardMat]);
  cube.position.y = BOARD_Y; cube.castShadow = true; scene.add(cube);
  const gold = new THREE.MeshStandardMaterial({ color: 0xe8b923, metalness: 0.8, roughness: 0.3 });
  const cap = new THREE.Mesh(new THREE.BoxGeometry(12.4, 0.3, 12.4), gold); cap.position.y = BOARD_Y + 3.2; scene.add(cap);
  const cap2 = cap.clone(); cap2.position.y = BOARD_Y - 3.2; scene.add(cap2);
  // Masten + Seile
  const cable = (a, b) => {
    const dir = new THREE.Vector3().subVectors(b, a), len = dir.length();
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.12, len, 0.12), metal);
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()); scene.add(m);
  };
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2, mx = Math.cos(a) * 60, mz = Math.sin(a) * 60;
    const mast = new THREE.Mesh(new THREE.BoxGeometry(1, 60, 1), metal);
    mast.position.set(mx, 30, mz); mast.castShadow = true; scene.add(mast);
    const top = new THREE.Vector3(mx, 59.5, mz);
    cable(top, new THREE.Vector3(Math.cos(a) * 6, BOARD_Y + 3.1, Math.sin(a) * 6));
    cable(top, new THREE.Vector3(Math.cos(a) * 6, BOARD_Y - 3.1, Math.sin(a) * 6));
  }
}
let boardDirty = true;
// ---------- Figuren ----------
function faceTex() {
  return canvasTex(16, 16, g => {
    g.fillStyle = '#e0ac84'; g.fillRect(0, 0, 16, 16);
    g.fillStyle = '#5a3a22'; g.fillRect(0, 0, 16, 4);
    g.fillStyle = '#fff'; g.fillRect(3, 7, 3, 2); g.fillRect(10, 7, 3, 2);
    g.fillStyle = '#3b5bdb'; g.fillRect(4, 7, 2, 2); g.fillRect(10, 7, 2, 2);
    g.fillStyle = '#9b5a44'; g.fillRect(6, 11, 4, 1);
  });
}
const FACE = faceTex();
function makeSword(sc = 1) {
  const g = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.95, 0.16), new THREE.MeshStandardMaterial({ color: 0xe6edf5, metalness: 0.35, roughness: 0.3 }));
  blade.position.y = 0.62;
  const tip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.09), blade.material); tip.position.y = 1.16;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.42), new THREE.MeshStandardMaterial({ color: 0xe8b923, metalness: 0.8, roughness: 0.3 }));
  guard.position.y = 0.12;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.3, 0.08), new THREE.MeshStandardMaterial({ color: 0x5b3a1e, roughness: 1 }));
  grip.position.y = -0.06;
  const pom = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.1, 0.13), guard.material); pom.position.y = -0.24;
  g.add(blade, tip, guard, grip, pom); g.scale.setScalar(sc);
  g.traverse(o => { o.castShadow = true; });
  return g;
}
function makeApple(sc = 1) {
  const g = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({ color: 0xffcf33, metalness: 0.85, roughness: 0.25, emissive: 0x7a4a00, emissiveIntensity: 0.55 });
  const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13, 2), gold);
  const stem = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.08, 0.02), new THREE.MeshStandardMaterial({ color: 0x5b3a1e })); stem.position.y = 0.15;
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.01, 0.05), new THREE.MeshStandardMaterial({ color: 0x3fae3f })); leaf.position.set(0.06, 0.17, 0);
  g.add(body, stem, leaf); g.scale.setScalar(sc);
  return g;
}
function labelSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 320; c.height = 64;
  const g = c.getContext('2d'); g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 8, 320, 48);
  g.fillStyle = color; g.fillText(text, 160, 33);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
  s.scale.set(2.2, 0.44, 1); return s;
}
// ---------- Minecraft-Skin (64x64) & Figur ----------
const PXM = 0.05625;                                   // 1 Skin-Pixel in Metern (32 px = 1,8 m)
function mcBox(w, h, d, u, v, px, py, pz) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  const rect = (f, x0, y0, x1, y1) => { const U0 = x0 / 64, U1 = x1 / 64, V0 = 1 - y1 / 64, V1 = 1 - y0 / 64, i = f * 4; uv.setXY(i, U0, V1); uv.setXY(i + 1, U1, V1); uv.setXY(i + 2, U0, V0); uv.setXY(i + 3, U1, V0); };
  rect(0, u, v + pz, u + pz, v + pz + py);                 // +x (rechte Seite)
  rect(1, u + pz + px, v + pz, u + 2 * pz + px, v + pz + py); // -x
  rect(2, u + pz, v, u + pz + px, v + pz);                 // oben
  rect(3, u + pz + px, v, u + pz + 2 * px, v + pz);        // unten
  rect(4, u + 2 * pz + px, v + pz, u + 2 * pz + 2 * px, v + pz + py); // hinten
  rect(5, u + pz, v + pz, u + pz + px, v + pz + py);       // vorne
  return g;
}
const SKIN_TONES = [0xf6d3b3, 0xedbf9b, 0xe0a97c, 0xc98a5c, 0xa86b42, 0x7a4a2e, 0x5a3622];
const HAIR_COLS = [0x1c120b, 0x3a2414, 0x5c3b20, 0x7a5330, 0xb58a3c, 0xd9b45b, 0x8b2d0f, 0x1a1a1a, 0x8a8a8a];
const IRIS_COLS = ['#5a3a1c', '#3b6fb5', '#3f8f55', '#7a5a2a', '#4a4f57'];
const MALE = ['Lukas', 'Max', 'Jonas', 'Leon', 'Felix', 'Paul', 'Ben', 'Noah', 'Tim', 'Elias', 'Jan', 'Tom'];
const FEMALE = ['Anna', 'Mia', 'Emma', 'Lena', 'Sophie', 'Lea', 'Hannah', 'Laura', 'Nina', 'Clara'];
function randomLook() {
  const f = Math.random() < 0.4, pick = a => a[(Math.random() * a.length) | 0];
  const hair = pick(HAIR_COLS);
  return { female: f, skin: pick(SKIN_TONES), hair, iris: pick(IRIS_COLS), style: f ? (Math.random() < 0.85 ? 'long' : 'short') : pick(['short', 'short', 'buzz', 'fringe']),
    beard: !f && Math.random() < 0.35, shoes: pick([0xf2f2f2, 0x222222, 0x8a5a2b, 0xd0d0d0]), jeans: pick([0x3b4aa8, 0x2f3d86, 0x2a2f3a, 0x4a5c9a]) };
}
function makeSkin(shirt, look) {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const hex = n => '#' + n.toString(16).padStart(6, '0');
  const shade = (n, k) => ((cl(((n >> 16) & 255) * k) << 16) | (cl(((n >> 8) & 255) * k) << 8) | cl((n & 255) * k));
  const fill = (x, y, w, h, col, v = 14) => { const r = (col >> 16) & 255, gg = (col >> 8) & 255, b = col & 255; for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) { const n = (Math.random() - 0.5) * v; g.fillStyle = `rgb(${cl(r + n)},${cl(gg + n)},${cl(b + n)})`; g.fillRect(x + i, y + j, 1, 1); } };
  const px = (x, y, col) => { g.fillStyle = col; g.fillRect(x, y, 1, 1); };
  const { skin, hair, style } = look, sk = hex(skin), skd = hex(shade(skin, 0.82)), hr = hex(hair), hrd = hex(shade(hair, 0.7));
  // --- Kopf ---
  fill(0, 8, 32, 8, skin, 8);                       // Haut rundum
  fill(8, 0, 16, 8, hair, 18);                      // Oberseite = Haare
  const hairRows = style === 'buzz' ? 1 : style === 'long' ? 3 : 2;
  fill(8, 8, 8, hairRows, hair, 16);                // Stirn/Pony
  if (style === 'fringe') { px(8, 10, hr); px(9, 10, hr); px(14, 10, hr); px(15, 10, hr); }
  if (style === 'long') { for (let y = 10; y < 16; y++) { px(8, y, hr); px(15, y, hr); } }
  px(8, 10, hr); px(15, 10, hr);
  const sideRows = style === 'buzz' ? 2 : style === 'long' ? 8 : 4;
  fill(0, 8, 8, sideRows, hair, 16); fill(16, 8, 8, sideRows, hair, 16);   // Seiten
  px(3, 12, skd); px(4, 12, skd); px(19, 12, skd); px(20, 12, skd);        // Ohr
  fill(24, 8, 8, style === 'long' ? 8 : style === 'buzz' ? 4 : 6, hair, 16); // Hinterkopf
  // Gesicht (8..16 x 8..16)
  px(9, 11, hrd); px(10, 11, hrd); px(13, 11, hrd); px(14, 11, hrd);        // Augenbrauen
  px(9, 12, '#ffffff'); px(10, 12, look.iris); px(13, 12, look.iris); px(14, 12, '#ffffff');
  px(10, 12, look.iris); px(13, 12, look.iris);
  px(9, 12, '#f4f4f4'); px(14, 12, '#f4f4f4');
  px(10, 13, skd); px(13, 13, skd); px(11, 13, hex(shade(skin, 0.9))); px(12, 13, hex(shade(skin, 0.9)));   // Nase/Wangen
  px(9, 13, hex(shade(skin, 0.97))); px(14, 13, hex(shade(skin, 0.97)));
  px(11, 14, look.female ? '#c2564f' : '#a65a4c'); px(12, 14, look.female ? '#c2564f' : '#a65a4c');         // Mund
  px(11, 15, skd); px(12, 15, skd);
  if (look.beard) { for (let x = 9; x <= 14; x++) { px(x, 15, hrd); if (x < 11 || x > 12) px(x, 14, hrd); } px(10, 13, hrd); px(13, 13, hrd); px(11, 13, hrd); px(12, 13, hrd); px(8, 13, hrd); px(15, 13, hrd); }
  // --- Körper (T-Shirt mit Kragen) ---
  fill(16, 16, 24, 16, shirt, 12);
  fill(20, 30, 8, 2, look.jeans, 10);                                     // Hosenbund
  px(23, 20, sk); px(24, 20, sk); px(23, 21, sk); px(24, 21, sk); px(22, 20, hex(shade(shirt, 0.8))); px(25, 20, hex(shade(shirt, 0.8))); px(22, 21, hex(shade(shirt, 0.8))); px(25, 21, hex(shade(shirt, 0.8)));
  for (let y = 24; y < 30; y += 1) if (y % 3 === 0) fill(20, y, 8, 1, shade(shirt, 1.06), 6);
  px(21, 23, hex(shade(shirt, 0.75))); px(22, 23, hex(shade(shirt, 0.75)));  // Brusttasche
  // --- Arme: Ärmel + Haut ---
  fill(40, 16, 16, 16, skin, 8); fill(40, 16, 16, 8, shirt, 10); fill(40, 24, 16, 1, shade(shirt, 0.85), 4);
  px(44, 29, skd); px(45, 29, skd);
  // --- Beine: Jeans + Schuhe ---
  fill(0, 16, 16, 16, look.jeans, 16);
  for (let x = 0; x < 16; x += 1) { px(x, 22 + (x % 3), hex(shade(look.jeans, 1.15))); }
  fill(0, 28, 16, 3, look.shoes, 10); fill(0, 31, 16, 1, 0x555555, 6);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  return t;
}
function makeShovel(sc = 1) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 1 }), iron = new THREE.MeshStandardMaterial({ color: 0xd8dde4, metalness: 0.35, roughness: 0.35 });
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.95, 0.07), wood); shaft.position.y = 0.4;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.07), wood); grip.position.y = -0.08;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.34, 0.05), iron); blade.position.y = 1.0;
  const tipb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.05), iron); tipb.position.y = 1.22;
  g.add(shaft, grip, blade, tipb); g.scale.setScalar(sc); g.traverse(o => o.castShadow = true); return g;
}
function makeHuman(shirt, look) {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ map: makeSkin(shirt, look), roughness: 0.95 });
  const part = (geo, parent, x, y, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const body = part(mcBox(0.45, 0.675, 0.225, 16, 16, 8, 12, 4), root, 0, 1.0125);
  const head = part(mcBox(0.45, 0.45, 0.45, 0, 0, 8, 8, 8), root, 0, 1.575);
  if (look.style === 'long') {                         // lange Haare als Zusatzblöcke
    const hm = new THREE.MeshStandardMaterial({ map: noiseTex([(look.hair >> 16) & 255, (look.hair >> 8) & 255, look.hair & 255], 22, 8, 1), roughness: 1 });
    const hp = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), hm); m.position.set(x, y, z); m.castShadow = true; head.add(m); };
    hp(0.47, 0.62, 0.07, 0, -0.17, 0.26); hp(0.06, 0.5, 0.4, -0.255, -0.12, 0.04); hp(0.06, 0.5, 0.4, 0.255, -0.12, 0.04);
  }
  const limb = (x, y, u, v) => { const g = new THREE.Group(); g.position.set(x, y, 0); part(mcBox(0.225, 0.675, 0.225, u, v, 4, 12, 4), g, 0, -0.3375); root.add(g); return g; };
  const legL = limb(-0.1125, 0.675, 0, 16), legR = limb(0.1125, 0.675, 0, 16);
  const armL = limb(-0.3375, 1.35, 40, 16), armR = limb(0.3375, 1.35, 40, 16);
  // Eiserne Rüstung
  const iron = new THREE.MeshStandardMaterial({ color: 0xd3d9e2, metalness: 0.35, roughness: 0.4 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xe8b923, metalness: 0.7, roughness: 0.3 });
  const add = (parent, w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o; };
  add(head, 0.5, 0.15, 0.5, iron, 0, 0.19, 0); add(head, 0.5, 0.3, 0.06, iron, 0, -0.04, 0.23);
  add(head, 0.06, 0.3, 0.48, iron, -0.24, -0.04, 0); add(head, 0.06, 0.3, 0.48, iron, 0.24, -0.04, 0);
  add(head, 0.06, 0.1, 0.44, gold, 0, 0.29, 0); add(head, 0.05, 0.2, 0.05, iron, 0, 0.05, -0.245);
  add(body, 0.5, 0.7, 0.29, iron, 0, 0, 0); add(body, 0.52, 0.06, 0.3, gold, 0, -0.29, 0); add(body, 0.12, 0.12, 0.02, gold, 0, 0.17, -0.155);
  [legL, legR].forEach(l => { add(l, 0.26, 0.3, 0.26, iron, 0, -0.2, 0); add(l, 0.27, 0.15, 0.3, iron, 0, -0.6, -0.02); });
  [armL, armR].forEach(a => add(a, 0.27, 0.17, 0.27, iron, 0, -0.06, 0));
  const sword = makeSword(0.9); sword.position.set(0, -0.62, -0.06); sword.rotation.x = -Math.PI / 2; armR.add(sword);
  const apple = makeApple(1.1); apple.position.set(0, -0.64, -0.14); apple.visible = false; armL.add(apple);
  return { root, body, head, legL, legR, armL, armR, sword, apple, mat };
}

// ---------- Modus, Teams, Kämpfer ----------
const MODE = clamp(parseInt(new URLSearchParams(location.search).get('m')) || 1, 1, 3);   // Teamgröße
const NUM_TEAMS = MODE === 1 ? 8 : 4;
SEAT_N = NUM_TEAMS * MODE;
const TEAM_DEF = [['Rot', '#ff6b6f', 0xc2231f], ['Blau', '#6fa8ff', 0x2458c7], ['Grün', '#58d37a', 0x2f9e44], ['Gelb', '#ffd24a', 0xd9a400],
  ['Lila', '#c08bff', 0x8e44ad], ['Orange', '#ffab5e', 0xf08c00], ['Türkis', '#46e0d4', 0x16a3a3], ['Pink', '#ff8dbb', 0xd6336c]];
const BOT_NAMES = ['Steve', 'Alex', 'Creeper', 'Luna', 'Blitz', 'Nova', 'Kai', 'Rex', 'Mika', 'Tom', 'Zoe', 'Finn', 'Ida', 'Leo'];
const SKINS = [0xf1c39b, 0xe0a97c, 0xc68642, 0x8d5524, 0xffdbb0];
const HAIRS = [0x4a2f1a, 0x1b1b1b, 0xb58a3c, 0x8b2d0f, 0x6e6e6e];
const ARMOR_PTS = 20;          // 10 Schutz-Symbole wie in Minecraft
const fighters = [], teams = [];
let P = null;
{
  let n = 0;
  for (let t = 0; t < NUM_TEAMS; t++) {
    const td = TEAM_DEF[t], team = { idx: t, members: [], color: td[1], hex: td[2], name: '' };
    for (let j = 0; j < MODE; j++) {
      const isPlayer = t === 0 && j === 0;
      const look = randomLook(), name = isPlayer ? 'DU' : (look.female ? FEMALE : MALE)[n++ % (look.female ? FEMALE.length : MALE.length)];
      const idx = t * MODE + j;
      const mesh = makeHuman(td[2], look);
      const f = {
        name, idx, isPlayer, mesh, team, seatK: idx, pos: new THREE.Vector3(), yaw: 0, pitch: 0, vy: 0, kx: 0, kz: 0, onGround: true,
        hp: MAX_HP, abs: 0, armor: ARMOR_PTS, apples: APPLES, eatT: 0, cd: 0, inv: 0, swing: 1, walk: 0, speedNow: 0,
        sit: false, dead: false, deadT: 0, state: 'wait', total: 0, out: false, hurtT: 0, sel: 1, shovelCd: 0, totem: 1,
        skill: rand(0.55, 0.8), spd: rand(4.0, 4.9), aiT: 0, strafe: 1, padT: 0,
      };
      scene.add(mesh.root);
      if (!isPlayer) { const l = labelSprite(name, team.color); l.position.y = 2.3; mesh.root.add(l); f.label = l; } else P = f;
      fighters.push(f); team.members.push(f);
    }
    team.name = MODE === 1 ? team.members[0].name : `Team ${td[0]}`;
    teams.push(team);
  }
}
const seatPos = f => seatInfo(f.seatK);
function sitFighter(f) { const s = seatPos(f); f.sit = true; f.dead = false; f.state = 'wait'; f.pos.set(s.x, s.y, s.z); f.yaw = s.yaw; }
fighters.forEach(f => sitFighter(f));
P.sit = false; P.pitch = -0.12;

// ---------- Turnierbaum ----------
const matches = [];
let totalRounds = 1;
{
  let prev = [];
  for (let i = 0; i < NUM_TEAMS / 2; i++) { matches.push({ a: teams[i * 2], b: teams[i * 2 + 1], sa: 0, sb: 0, winner: null, round: 0 }); prev.push(matches.length - 1); }
  let round = 1;
  while (prev.length > 1) {
    const nx = [];
    for (let i = 0; i < prev.length; i += 2) { matches.push({ a: null, b: null, sa: 0, sb: 0, winner: null, round, from: [prev[i], prev[i + 1]] }); nx.push(matches.length - 1); }
    prev = nx; round++;
  }
  totalRounds = round;
}
const roundName = m => ['FINALE', 'HALBFINALE', 'VIERTELFINALE'][totalRounds - 1 - m.round];
const inMatch = (f, m) => !!m && (f.team === m.a || f.team === m.b);
const modeName = `${MODE} vs ${MODE}`;

// ---------- Spielzustand ----------
const G = { phase: 'lobby', t: 0, mi: -1, match: null, started: false, paused: true, cheer: 0, time: 0, roundNo: 1, placed: false };
let VIEW = null;                       // gerade beobachteter Kämpfer (POV)
const viewed = () => {
  if (P.state === 'fight') {
    if (P.dead && P.deadT > 1.2 && G.match && G.phase === 'fight') {            // tot: Mitspielern zuschauen
      const alive = matchFighters(G.match).filter(f => f.state === 'fight' && !f.dead), mate = alive.find(f => f.team === P.team) || alive[0];
      if (mate) return mate;
    }
    return P;
  }
  return VIEW && VIEW.state === 'fight' ? VIEW : null;
};
window.__scene = scene; window.__damage = (d, a, n) => damage(d, a, n); window.__R = renderer; window.__startMatch = i => startMatch(i); window.__G = G; window.__P = P; window.__fighters = fighters; window.__matches = matches;
window.__setView = f => { VIEW = f; };

// ---------- Scoreboard (Würfel über der Arena) ----------
function drawBoard() {
  const g = boardCanvas.getContext('2d'), W = 1024, H = 512;
  const grd = g.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, '#141a2c'); grd.addColorStop(1, '#090c16');
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#e8b923'; g.lineWidth = 10; g.strokeRect(8, 8, W - 16, H - 16);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#ffd84a'; g.font = 'bold 44px sans-serif'; g.fillText(`★  MVP ARENA · ${modeName}  ★`, W / 2, 50);
  const m = G.match;
  if (m && G.phase !== 'done' && G.phase !== 'pre') {
    g.fillStyle = '#9fb3d9'; g.font = '30px sans-serif';
    g.fillText(`${roundName(m)}  ·  Kampf ${G.mi + 1} von ${matches.length}`, W / 2, 98);
    const side = (tm, score, x) => {
      g.fillStyle = tm.color; g.font = 'bold 50px sans-serif'; g.fillText(tm.name.toUpperCase(), x, 165);
      if (MODE > 1) { g.fillStyle = '#c9d4ee'; g.font = '24px sans-serif'; g.fillText(tm.members.map(f => f.name).join(' · '), x, 205); }
      g.font = 'bold 40px sans-serif'; g.fillStyle = '#ffd84a';
      let pips = ''; for (let i = 0; i < KILLS_TO_WIN; i++) pips += i < score ? '⚔ ' : '· ';
      g.fillText(pips.trim(), x, 245);
    };
    side(m.a, m.sa, 262); side(m.b, m.sb, 762);
    g.fillStyle = '#fff'; g.font = 'bold 180px sans-serif'; g.fillText(`${m.sa}`, 262, 372); g.fillText(`${m.sb}`, 762, 372);
    g.fillStyle = '#ffd84a'; g.font = 'bold 120px sans-serif'; g.fillText(':', W / 2, 360);
    g.fillStyle = '#9fb3d9'; g.font = '26px sans-serif'; g.fillText(`KILLS  ·  ERSTER MIT ${KILLS_TO_WIN} GEWINNT`, W / 2, 452);
  } else {
    g.fillStyle = '#fff'; g.font = 'bold 60px sans-serif'; g.fillText(G.phase === 'done' ? 'TURNIER BEENDET' : 'GLEICH GEHT ES LOS', W / 2, 190);
  }
  const top = fighters.slice().sort((a, b) => b.total - a.total).slice(0, 3).filter(f => f.total > 0);
  if (top.length) {
    g.fillStyle = '#e8b923'; g.font = 'bold 22px sans-serif'; g.textAlign = 'left';
    g.fillText('MVP-RENNEN: ' + top.map((f, i) => `${i + 1}. ${f.name} (${f.total})`).join('   '), 40, 488);
    g.textAlign = 'center';
  }
  boardTex.needsUpdate = true; boardDirty = false;
}

// ---------- Sprungplatten ----------
const PADS = [];
const PAD_VY = 15.2;                    // Schaufel-Sprung: ca. 4,5 m Höhe
const padRings = [];
{
  const arrow = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#1fa83a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#7dff95';
    for (let i = 0; i < 3; i++) { const y = 98 - i * 32; g.beginPath(); g.moveTo(64, y - 28); g.lineTo(104, y); g.lineTo(88, y); g.lineTo(64, y - 18); g.lineTo(40, y); g.lineTo(24, y); g.closePath(); g.fill(); }
  }, { pixel: false });
  const topM = new THREE.MeshStandardMaterial({ map: arrow, emissive: 0x1fff55, emissiveMap: arrow, emissiveIntensity: 0.55, roughness: 0.5 });
  const sideM = new THREE.MeshStandardMaterial({ color: 0x2b2f3a, metalness: 0.6, roughness: 0.4 });
  PADS.forEach(p => {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.3, 0.22, 32), [sideM, topM, sideM]);
    pad.position.set(p.x, 0.11, p.z); pad.castShadow = pad.receiveShadow = true; scene.add(pad);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.06, 8, 40), new THREE.MeshBasicMaterial({ color: 0x7dff95, transparent: true, opacity: 0.8 }));
    ring.rotation.x = Math.PI / 2; ring.position.set(p.x, 0.3, p.z); scene.add(ring); padRings.push(ring);
  });
}
function padHit(f) {
  if (f.dead || !f.onGround || f.pos.y > 0.4) return false;
  for (const p of PADS) if (Math.hypot(f.pos.x - p.x, f.pos.z - p.z) < 1.15) { f.vy = PAD_VY; f.onGround = false; return true; }
  return false;
}

// ---------- Audio ----------
let AC = null;
let master = null;
function initAudio() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = S.vol; master.connect(AC.destination); } catch (e) { } } }
function tone(freq, dur, type = 'square', vol = 0.12, slide = 0, delay = 0) {
  if (!AC) return;
  const t0 = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t0 + dur);
  g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(master || AC.destination); o.start(t0); o.stop(t0 + dur + 0.02);
}
const sfx = {
  hit: () => { tone(200, 0.14, 'sawtooth', 0.16, -140); tone(90, 0.1, 'square', 0.12); },
  swing: () => tone(500, 0.1, 'triangle', 0.05, -300),
  done: () => { tone(660, 0.12, 'sine', 0.14); tone(880, 0.2, 'sine', 0.14, 0, 0.1); },
  kill: () => { [523, 659, 784].forEach((f, i) => tone(f, 0.18, 'square', 0.1, 0, i * 0.09)); },
  horn: () => tone(200, 0.6, 'sawtooth', 0.14, 40),
  beep: () => tone(660, 0.12, 'square', 0.09),
  boing: () => tone(180, 0.35, 'sine', 0.18, 500),
  totem: () => { [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.25, 'triangle', 0.14, 0, i * 0.07)); },
  win: () => { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.14, 0, i * 0.14)); },
};

// ---------- HUD (Minecraft-Leiste) ----------
const HEART = ['.XX...XX.', 'XXXX.XXXX', 'XXXXXXXXX', 'XXXXXXXXX', '.XXXXXXX.', '..XXXXX..', '...XXX...', '....X....'];
const SHIELD = ['XX.....XX', 'XXX...XXX', 'XXXXXXXXX', '.XXXXXXX.', '.XXXXXXX.', '.XXXXXXX.', '.XXXXXXX.', '..XXXXX..'];
const icon = (rows, fill) => {
  let r = '';
  rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === 'X') r += `<rect x="${x}" y="${y}" width="1.03" height="1.03" fill="${fill(x, y)}"/>`; });
  return `<svg width="18" height="${18 * rows.length / 9}" viewBox="0 0 9 ${rows.length}" shape-rendering="crispEdges">${r}</svg>`;
};
const heartIcon = s => icon(HEART, s === 2 ? (x, y) => (x === 1 && y === 1) ? '#ffd0d0' : '#e11d1d' : s === 1 ? x => x <= 4 ? '#e11d1d' : '#3a0d0d' : () => '#3a0d0d');
const goldIcon = () => icon(HEART, () => '#ffc928');
const armorIcon = s => icon(SHIELD, s === 2 ? () => '#d4d9e0' : s === 1 ? x => x <= 4 ? '#d4d9e0' : '#3b4048' : () => '#3b4048');
function pixIcon(draw) { const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d'); draw((x, y, col) => { g.fillStyle = col; g.fillRect(x, y, 1, 1); }); return `<img src="${c.toDataURL()}" style="width:36px;height:36px;image-rendering:pixelated">`; }
const ICON_SWORD = pixIcon(p => { for (let i = 0; i < 10; i++) { p(13 - i, 2 + i, '#e8eef6'); p(12 - i, 2 + i, '#9db0c6'); p(14 - i, 2 + i, '#9db0c6'); } p(14, 1, '#e8eef6'); for (let i = -2; i <= 2; i++) p(5 + i, 10 + i * -1 + 0, '#7a4a1e'); p(3, 12, '#7a4a1e'); p(2, 13, '#5a3414'); p(1, 14, '#5a3414'); p(4, 11, '#e8b923'); p(6, 9, '#e8b923'); p(5, 10, '#e8b923'); });
const ICON_APPLE = pixIcon(p => { for (let y = 4; y < 14; y++) for (let x = 3; x < 13; x++) { const dx = x - 7.5, dy = y - 8.8; if (dx * dx + dy * dy < 22) p(x, y, (x < 6 && y < 8) ? '#fff4a0' : (x > 9 ? '#d9a100' : '#ffd23a')); } p(8, 3, '#6b4423'); p(8, 2, '#6b4423'); p(9, 2, '#3fae3f'); p(10, 2, '#3fae3f'); p(10, 3, '#3fae3f'); });
const ICON_TOTEM = pixIcon(p => { const G1 = '#e8c63a', G2 = '#b89418', GR = '#2f9a44'; for (let y = 1; y <= 6; y++) for (let x = 5; x <= 10; x++) p(x, y, y === 1 ? '#f6e27a' : G1); p(6, 3, GR); p(9, 3, GR); p(7, 5, GR); p(8, 5, GR); for (let y = 7; y <= 13; y++) for (let x = 5; x <= 10; x++) p(x, y, G2); for (let x = 5; x <= 10; x++) p(x, 9, GR); for (let y = 7; y <= 9; y++) { p(3, y, G1); p(4, y, G1); p(11, y, G1); p(12, y, G1); } for (let x = 6; x <= 9; x++) p(x, 14, '#8a6b12'); });
const ICON_SHOVEL = pixIcon(p => { for (let i = 0; i < 9; i++) { p(3 + i, 13 - i, '#8a5a2b'); p(4 + i, 13 - i, '#6b4423'); } p(1, 12, '#6b4423'); p(2, 12, '#6b4423'); p(2, 14, '#6b4423'); p(1, 14, '#6b4423'); for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) p(10 + x - 0, 1 + y, (x + y) % 5 === 0 ? '#9db0c6' : '#dfe6ee'); p(14, 5, '#9db0c6'); });
$('hot').innerHTML = Array.from({ length: 9 }, (_, i) => `<div class="slot" id="sl${i}"></div>`).join('');
function chat(t) { const c = $('chat'), d = document.createElement('div'); d.textContent = t; c.appendChild(d); while (c.children.length > 6) c.firstChild.remove(); setTimeout(() => d.remove(), 9000); }
const hud = {
  big(t, s = '', ms = 2200) {
    const m = $('msg'); m.querySelector('.t').textContent = t; m.querySelector('.s').textContent = s;
    m.classList.add('on'); clearTimeout(hud._to); hud._to = setTimeout(() => m.classList.remove('on'), ms);
  },
  totemPop() { const t = $('totempop'); t.innerHTML = ICON_TOTEM.replace('width:36px;height:36px', 'width:300px;height:300px'); t.style.animation = 'none'; void t.offsetWidth; t.style.animation = 'tpop 1s ease-out forwards'; },
  cd(n) { const c = $('cd'); c.textContent = n; c.style.opacity = n === '' ? 0 : 1; },
  flashHit() { const f = $('flash'); f.style.transition = 'none'; f.style.opacity = 0.9; requestAnimationFrame(() => { f.style.transition = 'opacity .45s'; f.style.opacity = 0; }); },
  white() { const f = $('white'); f.style.transition = 'none'; f.style.opacity = 1; requestAnimationFrame(() => { f.style.transition = 'opacity .5s'; f.style.opacity = 0; }); },
};
let lastBottomKey = '';
function updateBottom(v) {
  const sel = v.isPlayer ? v.sel : 1;
  const key = `${v.idx}|${Math.ceil(v.hp)}|${Math.ceil(v.abs)}|${v.armor}|${v.apples}|${sel}|${Math.ceil(Math.max(0, v.shovelCd) * 5)}|${v.totem}`;
  if (key === lastBottomKey) return; lastBottomKey = key;
  let h = '', a = '', ab = '';
  for (let i = 0; i < 10; i++) { const x = v.hp - i * 2; h += heartIcon(x >= 2 ? 2 : x >= 1 ? 1 : 0); }
  for (let i = 0; i < 10; i++) { const x = v.armor - i * 2; if (x > 0) a += armorIcon(x >= 2 ? 2 : 1); }
  for (let i = 0; i < Math.ceil(v.abs / 2); i++) ab += goldIcon();
  $('hearts').innerHTML = h; $('armor').innerHTML = a; $('abs').innerHTML = ab;
  $('off').innerHTML = v.totem > 0 ? ICON_TOTEM : '';
  for (let i = 0; i < 9; i++) {
    const el = $('sl' + i); el.className = 'slot' + (i + 1 === sel ? ' sel' : '');
    el.innerHTML = i === 0 ? ICON_SWORD : i === 1 ? `${ICON_APPLE}<b>${v.apples}</b>` : i === 2 ? `${ICON_SHOVEL}<div style="position:absolute;left:0;right:0;bottom:0;height:${v.shovelCd > 0 ? Math.min(100, v.shovelCd / 4.5 * 100) : 0}%;background:rgba(0,0,0,.55)"></div>` : '';
  }
}
function updateScoreHud() {
  const m = G.match, el = $('score');
  if (!m || !['intro', 'ready', 'fight', 'roundEnd', 'matchEnd'].includes(G.phase)) { el.style.display = 'none'; return; }
  el.style.display = 'flex';
  const key = `${m.sa}|${m.sb}|${G.mi}`;
  if (key === el._k) return; el._k = key;
  const pips = s => { let r = ''; for (let i = 0; i < KILLS_TO_WIN; i++) r += i < s ? '⚔' : '·'; return r; };
  const side = (tm, sc) => `<div class="side"><div class="nm" style="color:${tm.color}">${tm.name}</div>${MODE > 1 ? `<div class="mem">${tm.members.map(f => f.name).join(' · ')}</div>` : ''}<div class="pips">${pips(sc)}</div></div>`;
  el.innerHTML = `${side(m.a, m.sa)}<div><div class="rd">${roundName(m)}</div><div class="big">${m.sa} : ${m.sb}</div><div class="rd">KILLS · bis ${KILLS_TO_WIN}</div></div>${side(m.b, m.sb)}`;
}
function updateBracket() {
  let h = `<h4>TURNIERBAUM · ${modeName}</h4>`;
  matches.forEach((m, i) => {
    const rn = m.round === totalRounds - 1 ? 'FINALE' : (m.round === totalRounds - 2 ? 'HF' : 'VF') + (i - matches.findIndex(x => x.round === m.round) + 1);
    const nm = t => t ? (t === P.team ? `<span class="me">${t.name}</span>` : t.name) : '?';
    const cur = i === G.mi && G.phase !== 'done';
    const sc = m.winner || cur ? ` ${m.sa}:${m.sb}` : '';
    h += `<div class="${cur ? 'cur' : m.winner ? 'done' : ''}">${cur ? '▶ ' : ''}${rn}: ${nm(m.a)} – ${nm(m.b)}${sc}</div>`;
  });
  $('bracket').innerHTML = h;
}
const povAvailable = () => !!G.match && G.placed && ['ready', 'fight', 'roundEnd'].includes(G.phase) && P.state !== 'fight';
function updateInfo() {
  let t = '';
  const v = viewed();
  if (G.phase === 'done') t = 'Turnier beendet';
  else if (P.state === 'fight') t = 'Dein Kampf läuft!';
  else {
    if (P.out) t = 'Ausgeschieden – genieße die Show';
    else {
      let ahead = 0, found = false;
      for (let i = Math.max(G.mi, 0); i < matches.length; i++) {
        const m = matches[i];
        if (m.a === P.team || m.b === P.team) { found = true; break; }
        if (m.a && m.b) ahead++;
      }
      if (G.phase === 'intro' && inMatch(P, G.match)) t = 'Dein Kampf beginnt gleich!';
      else t = found ? (ahead <= 0 ? 'Du bist als Nächster dran' : `Dein Kampf: in ${ahead} Kämpfen`) : 'Wartet auf Gegner …';
    }
    t += povAvailable() ? '<br><small>Klick = POV der Kämpfer</small>' : '<br><small>Schau nach oben zur Kill-Anzeige</small>';
  }
  $('info').innerHTML = t;
  const pv = $('pov');
  if (v && v !== P) { pv.style.display = 'block'; pv.innerHTML = `👁 POV: <b style="color:${v.team.color}">${v.name}</b>${MODE > 1 ? ` · ${v.team.name}` : ''}<small>Klick = nächster POV · Rechtsklick/E = zurück</small>`; }
  else pv.style.display = 'none';
}

// ---------- Ablauf ----------
function resetFighterForRound(f, x, yaw, z = 0) {
  f.state = 'fight'; f.sit = false; f.dead = false; f.deadT = 0;
  f.hp = MAX_HP; f.abs = 0; f.apples = APPLES; f.eatT = 0; f.cd = 0.4; f.inv = 0; f.kx = f.kz = 0; f.vy = 0; f.padT = 0;
  f.pos.set(x, 0, z); f.yaw = yaw; f.pitch = 0; f.onGround = true; f.sel = 1; f.swing = 1; f.shovelCd = 2; f.totem = 1;
}
function spawnTeam(team, side) {
  const n = team.members.length;
  team.members.forEach((f, j) => resetFighterForRound(f, side * SPAWN_X, side < 0 ? -Math.PI / 2 : Math.PI / 2, (j - (n - 1) / 2) * 2.6));
}
function placeFighters(m) {
  spawnTeam(m.a, -1); spawnTeam(m.b, 1);
  if (inMatch(P, m)) hud.white();
  lastBottomKey = '';
}
function startMatch(i) {
  G.mi = i; const m = matches[i]; G.match = m; m.sa = m.sb = 0; G.roundNo = 1; VIEW = null;
  G.phase = 'intro'; G.t = 5; G.placed = false; G.lastCd = 99;
  const me = inMatch(P, m);
  hud.big(me ? 'DEIN KAMPF!' : roundName(m), `${m.a.name}  vs  ${m.b.name}`, 3000);
  if (me) sfx.horn();
  boardDirty = true; updateBracket(); updateScoreHud(); updateInfo();
}
function beginFight() { G.phase = 'fight'; hud.cd(''); hud.big('KÄMPFT!', MODE === 1 ? `Runde ${G.roundNo}` : '', 1000); sfx.horn(); }
function matchFighters(m) { return [...m.a.members, ...m.b.members]; }
function returnToSeats(m) {
  matchFighters(m).forEach(f => {
    const s = seatPos(f);
    f.state = 'wait'; f.dead = false; f.sit = !f.isPlayer; f.pos.set(s.x, s.y, s.z); f.yaw = s.yaw;
    f.hp = MAX_HP; f.abs = 0; f.vy = 0; f.kx = f.kz = 0; f.eatT = 0;
    if (f.isPlayer) { f.pitch = -0.12; f.onGround = true; }
  });
  VIEW = null;
  if (inMatch(P, m)) hud.white();
}
function popTotem(f) {
  f.totem = 0; f.hp = 2; f.abs = 8; f.inv = 1.6; f.eatT = 0; f.hurtT = 0; f.dead = false;
  chat(`${f.name} hat ein Totem der Unsterblichkeit benutzt!`); G.cheer = 1.5;
  if (f === viewed()) { hud.totemPop(); sfx.totem(); lastBottomKey = ''; }
}
function die(def, att, how) {
  chat(how === 'head' ? `${def.name} wurde von ${att.name} auf den Kopf getroffen` : `${def.name} wurde von ${att.name} erschlagen`);
  const m = G.match;
  def.dead = true; def.deadT = 0; def.hp = 0; def.eatT = 0;
  if (att.team === m.a) m.sa++; else m.sb++;
  att.total++;
  boardDirty = true; updateScoreHud(); updateBracket(); sfx.kill(); G.cheer = 2;
  hud.big(MODE === 1 ? `${att.name} +1 Kill` : `${att.name} besiegt ${def.name}`, `${m.sa} : ${m.sb}`, 1500);
  const wiped = def.team.members.every(f => f.dead);
  if (m.sa >= KILLS_TO_WIN || m.sb >= KILLS_TO_WIN || MODE === 1 || wiped) { G.phase = 'roundEnd'; G.t = 2.4; if (wiped && MODE > 1) chat(`${def.team.name} ist komplett ausgeschieden – neue Runde`); }
}
function respawn(f) {
  const m = G.match, side = f.team === m.a ? -1 : 1, n = f.team.members.length, j = f.team.members.indexOf(f);
  resetFighterForRound(f, side * SPAWN_X, side < 0 ? -Math.PI / 2 : Math.PI / 2, (j - (n - 1) / 2) * 2.6);
  f.inv = 1.5; if (f.isPlayer) hud.white();
}
function updateFlow(dt) {
  G.t -= dt;
  const m = G.match;
  if (G.phase === 'lobby') { if (G.started) { G.phase = 'pre'; G.t = 2.5; hud.big('MVP ARENA', `${modeName} · Das Turnier beginnt …`, 3500); boardDirty = true; } return; }
  if (G.phase === 'pre') { if (G.t <= 0) startMatch(0); return; }
  if (G.phase === 'intro') {
    if (!G.placed && G.t <= 3.4) { G.placed = true; placeFighters(m); }
    const n = Math.ceil(G.t);
    if (G.placed && n <= 3 && n >= 1 && n !== G.lastCd) { G.lastCd = n; hud.cd(String(n)); sfx.beep(); }
    if (G.t <= 0) beginFight();
  } else if (G.phase === 'ready') {
    const n = Math.ceil(G.t);
    if (n >= 1 && n !== G.lastCd) { G.lastCd = n; hud.cd(String(n)); sfx.beep(); }
    if (G.t <= 0) beginFight();
  } else if (G.phase === 'roundEnd') {
    if (G.t <= 0) {
      if (m.sa >= KILLS_TO_WIN || m.sb >= KILLS_TO_WIN) {
        m.winner = m.sa >= KILLS_TO_WIN ? m.a : m.b;
        const loser = m.winner === m.a ? m.b : m.a; loser.members.forEach(f => f.out = true);
        G.phase = 'matchEnd'; G.t = 4.5; boardDirty = true; G.cheer = 4.5; sfx.win();
        hud.big(`${m.winner.name} gewinnt!`, `${m.sa} : ${m.sb}`, 3500);
        if (loser === P.team) setTimeout(() => hud.big('Ausgeschieden', 'Du schaust jetzt von der Tribüne zu', 3000), 3600);
        updateBracket(); updateScoreHud(); updateInfo();
      } else { G.roundNo++; placeFighters(m); G.phase = 'ready'; G.t = 2.2; G.lastCd = 99; hud.big(`Runde ${G.roundNo}`, '', 1400); boardDirty = true; }
    }
  } else if (G.phase === 'matchEnd') {
    if (G.t <= 0) {
      returnToSeats(m); G.cheer = 0;
      for (let i = 0; i < matches.length; i++) {
        const nm = matches[i];
        if (nm.from) { const w0 = matches[nm.from[0]].winner, w1 = matches[nm.from[1]].winner; if (w0) nm.a = w0; if (w1) nm.b = w1; }
      }
      if (G.mi + 1 < matches.length) startMatch(G.mi + 1); else finishTournament();
    }
  }
}
function finishTournament() {
  G.phase = 'done'; G.match = matches[matches.length - 1]; boardDirty = true; G.cheer = 999; VIEW = null;
  const champ = matches[matches.length - 1].winner;
  const sorted = fighters.slice().sort((a, b) => b.total - a.total), mvp = sorted[0];
  sfx.win();
  const e = $('end');
  e.innerHTML = `<h1>🏆 ${champ === P.team ? 'DU BIST CHAMPION!' : champ.name + ' ist Champion'}</h1>
    <p>⭐ MVP: <b style="color:#ffd84a">${mvp.name}</b> mit ${mvp.total} Kills</p>
    <p style="font-size:16px;opacity:.8">${sorted.map(f => `${f.name}: ${f.total}`).join(' · ')}</p>
    <p style="font-size:18px">Drücke <b>R</b> für ein neues Turnier</p>`;
  e.style.display = 'flex';
  updateBracket(); updateScoreHud(); updateInfo();
  if (document.pointerLockElement) document.exitPointerLock();
}

// ---------- Kampf ----------
const _v = new THREE.Vector3(), _f = new THREE.Vector3();
function damage(def, att, dmg) {
  if (def.inv > 0 || def.dead || (def === P && ADMIN.god)) return false;
  def.inv = 0.45;
  dmg *= 1 - 0.02 * def.armor;                       // Rüstung
  const ab = Math.min(def.abs, dmg); def.abs -= ab; dmg -= ab; def.hp -= dmg;
  _v.subVectors(def.pos, att.pos); _v.y = 0; if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0); _v.normalize();
  def.kx += _v.x * 8; def.kz += _v.z * 8;
  if (def.isPlayer) { def.vy = 4; def.onGround = false; hud.flashHit(); }
  if (def === viewed() || att === viewed() || !def.isPlayer) sfx.hit();
  def.hurtT = 0.25;
  if (def.hp <= 0) { if (def.totem > 0) popTotem(def); else die(def, att); }
  return true;
}
function foesOf(f) {
  const m = G.match, t = f.team === m.a ? m.b : m.a;
  return t.members.filter(o => o.state === 'fight' && !o.dead);
}
function trySwing(att, def, auto) {
  if (att.cd > 0 || att.dead) return false;
  att.cd = att.isPlayer ? 0.55 : rand(0.6, 0.95); att.swing = 0; if (att === viewed()) sfx.swing();
  if (G.phase !== 'fight' || !def || def.dead) return false;
  _v.subVectors(def.pos, att.pos); const dy = Math.abs(_v.y); _v.y = 0; const dist = _v.length();
  // Kopftreffer: von oben (fallend) aufs Haupt = sofort K.O.
  const hy = att.pos.y - def.pos.y;
  if (hy > 1.3 && hy < 2.5 && dist < 0.5 && att.vy < 1 && !(def === P && ADMIN.god)) {
    def.inv = 0; sfx.hit(); if (def.isPlayer) hud.flashHit();
    if (def.totem > 0) { popTotem(def); hud.big('KOPFTREFFER!', `${def.name} wird vom Totem gerettet`, 1600); return true; }
    def.hp = 0; die(def, att, 'head'); hud.big('KOPFTREFFER!', `${att.name} ➜ ${def.name}`, 1600); return true;
  }
  if (dist > 3.2 || dy > 2.4) return false;
  if (dist > 0.6) { _v.normalize(); _f.set(-Math.sin(att.yaw), 0, -Math.cos(att.yaw)); if (_v.dot(_f) < 0.72) return false; }
  if (auto && Math.random() > att.skill) return false;
  const big = !!att.shovelAir;
  if (big) chat(`${att.name}: wuchtiger Schaufel-Schlag!`);
  return damage(def, att, big ? SHOVEL_DMG : SWORD_DMG);
}
function useShovel(f) {
  if ((f.shovelCd > 0 && !(f === P && ADMIN.nocd)) || !f.onGround || f.dead || G.phase !== 'fight') return false;
  f.vy = PAD_VY; f.onGround = false; f.shovelAir = true; f.shovelCd = 4.5; f.swing = 0; if (f === viewed()) sfx.boing(); return true;
}
function startEat(f) { if (f.eatT > 0 || f.apples <= 0 || f.dead) return; f.eatT = EAT_TIME; }
function finishEat(f) { f.apples--; f.hp = Math.min(MAX_HP, f.hp + 8); f.abs = 4; if (f === viewed()) sfx.done(); }

function botAI(b, dt) {
  if (b.dead || G.phase !== 'fight') { b.speedNow = 0; return; }
  const foes = foesOf(b); if (!foes.length) { b.speedNow = 0; return; }
  let o = foes[0], best = 1e9;
  foes.forEach(e => { const d = Math.hypot(e.pos.x - b.pos.x, e.pos.z - b.pos.z); if (d < best) { best = d; o = e; } });
  _v.subVectors(o.pos, b.pos); _v.y = 0; const dist = _v.length(); if (dist > 1e-3) _v.divideScalar(dist);
  // gelegentlich zur Sprungplatte
  let tx = _v.x, tz = _v.z, goPad = false;
  if (b.padT > 0) {
    b.padT -= dt;
    const pd = PADS.reduce((a, p) => Math.hypot(p.x - b.pos.x, p.z - b.pos.z) < Math.hypot(a.x - b.pos.x, a.z - b.pos.z) ? p : a);
    const dx = pd.x - b.pos.x, dz = pd.z - b.pos.z, dd = Math.hypot(dx, dz); if (dd > 0.3) { tx = dx / dd; tz = dz / dd; goPad = true; } else b.padT = 0;
  }
  const want = Math.atan2(-tx, -tz);
  let dy = want - b.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  b.yaw += dy * Math.min(1, dt * 10);
  const ty = o.pos.y + 1.2 - (b.pos.y + 1.62);
  b.pitch = lerp(b.pitch, clamp(Math.atan2(ty, Math.max(dist, 0.5)), -1.2, 1.2), Math.min(1, dt * 8));
  b.aiT -= dt; if (b.aiT <= 0) { b.aiT = rand(0.5, 1.4); b.strafe = Math.random() < 0.5 ? -1 : 1; b.backoff = Math.random() < 0.22 }
  if (b.onGround && Math.random() < dt * (dist < 7 ? 1.2 : 0.45)) b.vy = 8.4;   // Gegner springen
  let mv = 0;
  if (goPad) mv = 1; else if (!b.onGround && b.pos.y > 1.2) mv = dist > 0.5 ? 1 : 0; else if (dist > 2.3) mv = 1; else if (dist < 1.3 || b.backoff) mv = -0.6;
  const st = goPad ? 0 : b.strafe * (dist < 4 ? 0.7 : 0.2);
  const sp = b.spd * (b.eatT > 0 ? 0.45 : 1);
  const vx = tx * mv * sp + tz * st * sp * 0.6, vz = tz * mv * sp - tx * st * sp * 0.6;
  b.pos.x += vx * dt; b.pos.z += vz * dt;
  b.speedNow = Math.hypot(vx, vz);
  if (b.eatT <= 0 && b.apples > 0 && b.hp <= 8 && (dist > 3 || Math.random() < dt * 0.8)) startEat(b);
  // Schaufel: hochfliegen und von oben zuschlagen
  if (b.onGround && b.shovelCd <= 0 && dist > 2.5 && dist < 7 && b.eatT <= 0 && Math.random() < dt * 0.5) useShovel(b);
  if (!b.onGround && b.pos.y - o.pos.y > 1.3 && b.pos.y - o.pos.y < 2.5 && dist < 0.5 && b.vy < 1) { b.cd = 0; b.skill = Math.max(b.skill, 0.9); trySwing(b, o, true); }
  if (!goPad && b.cd <= 0 && dist < 2.9 && Math.random() < dt * 5) trySwing(b, o, true);
}
function separate(a, b) {
  _v.subVectors(b.pos, a.pos); _v.y = 0; const d = _v.length();
  if (d < 0.8 && d > 1e-4) { _v.multiplyScalar((0.8 - d) / d / 2); a.pos.sub(_v); b.pos.add(_v); }
}
function updateFighters(dt, t) {
  const m = G.match;
  fighters.forEach(f => {
    f.cd -= dt; f.inv -= dt; f.shovelCd -= dt; if (f.swing < 1) f.swing = Math.min(1, f.swing + dt / 0.28);
    if (f.hurtT > 0) f.hurtT -= dt;
    if (f.eatT > 0) { f.eatT -= dt; if (f.eatT <= 0) finishEat(f); }
    if (f.dead) f.deadT += dt;
  });
  if (m && ['fight', 'ready', 'roundEnd'].includes(G.phase)) {
    const all = matchFighters(m);
    all.forEach(f => {
      if (!f.isPlayer) {
        botAI(f, dt);
        f.vy -= 26 * dt; f.pos.y += f.vy * dt;
        if (f.pos.y <= 0) { f.pos.y = 0; if (f.vy < 0) f.vy = 0; f.onGround = true; f.shovelAir = false; } else f.onGround = false;
        if (G.phase === 'fight') { if (padHit(f) && f === viewed()) sfx.boing(); }
        f.pos.x += f.kx * dt; f.pos.z += f.kz * dt;
        const r = Math.hypot(f.pos.x, f.pos.z); if (r > FIGHT_R) { f.pos.x *= FIGHT_R / r; f.pos.z *= FIGHT_R / r; }
      }
      const k = Math.exp(-7 * dt); f.kx *= k; f.kz *= k;
    });
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (!all[i].dead && !all[j].dead && Math.abs(all[i].pos.y - all[j].pos.y) < 1.5) separate(all[i], all[j]);
  }
  const v = viewed();
  fighters.forEach(f => syncMesh(f, dt, t, v));
  padRings.forEach((r, i) => { const s = 1 + 0.06 * Math.sin(t * 5 + i); r.scale.set(s, s, 1); r.position.y = 0.3 + 0.03 * Math.sin(t * 4 + i); });
}
function syncMesh(f, dt, t, v) {
  const h = f.mesh, r = h.root;
  const self = f === P || f === v;
  r.visible = f !== P;
  h.mat.emissive.setHex(f.hurtT > 0 ? 0x9a1c1c : 0x000000);
  h.head.visible = !self; h.armL.visible = h.armR.visible = !self;
  if (f.label) f.label.visible = !self && S.names;
  if (f.sit && f.state !== 'fight') {
    const s = seatPos(f);
    r.position.set(s.x, s.y + 0.15 - 0.7, s.z); r.rotation.set(0, s.yaw, 0);
    h.legL.rotation.x = h.legR.rotation.x = Math.PI / 2;
    const up = G.cheer > 0, cheer = up ? Math.sin(t * 10 + f.idx) * 0.3 : 0;
    h.armL.rotation.x = up ? Math.PI * 0.92 + cheer : 0.45; h.armR.rotation.x = up ? Math.PI * 0.92 - cheer : 0.45;
    h.armL.rotation.z = up ? -0.25 : 0; h.armR.rotation.z = up ? 0.25 : 0;
    h.sword.visible = false; h.apple.visible = false;
    return;
  }
  h.sword.visible = true; h.armL.rotation.z = h.armR.rotation.z = 0;
  r.position.copy(f.pos); r.rotation.set(0, f.yaw, 0);
  f.walk += f.speedNow * dt * 1.7;
  const amp = Math.min(1, f.speedNow / 3) * 0.75;
  h.legL.rotation.x = Math.sin(f.walk) * amp; h.legR.rotation.x = -Math.sin(f.walk) * amp;
  h.armL.rotation.x = -Math.sin(f.walk) * amp * 0.6;
  if (f.swing < 1) { const e = 1 - Math.pow(1 - f.swing, 2); h.armR.rotation.x = lerp(2.5, 0.2, e); }
  else h.armR.rotation.x = 1.0 + Math.sin(f.walk) * amp * 0.25 + Math.sin(t * 2 + f.idx) * 0.03;
  h.apple.visible = f.eatT > 0 && !f.dead;
  if (f.eatT > 0) h.armL.rotation.x = 2.3 + Math.sin(t * 22) * 0.12;
  if (!f.onGround && f.pos.y > 0.5) { h.legL.rotation.x = 0.5; h.legR.rotation.x = -0.4; }
  if (f.dead) { const k = Math.min(1, f.deadT / 0.5); r.rotation.x = lerp(0, Math.PI / 2, k); r.position.y += 0.22 * k; }
}

// ---------- Spieler-Steuerung ----------
const keys = {};
let mouseL = false, mouseR = false;
function cyclePov() {
  if (!povAvailable()) return;
  const list = matchFighters(G.match).filter(f => f.state === 'fight');
  const i = list.indexOf(VIEW);
  VIEW = i + 1 < list.length ? list[i + 1] : null;
  lastBottomKey = ''; updateInfo();
}
addEventListener('keydown', e => {
  if (typing) {
    const inp = document.activeElement && document.activeElement.tagName === 'INPUT' ? document.activeElement : $('cmd');
    if (e.code === 'Enter') { const v = inp.value; inp.value = ''; if (inp.id === 'cmd') closeCmd(); if (v.trim()) runCmd(v); }
    else if (e.code === 'Escape') { if (inp.id === 'cmd') closeCmd(); else inp.blur(); }
    return;
  }
  if ((e.code === 'Slash' || e.code === 'Enter') && G.started && !G.paused) { openCmd(e.code === 'Slash'); e.preventDefault(); return; }
  if (e.code === 'KeyH') { toggleAdmin(); return; }
  if (e.code === 'KeyL') { toggleSettings(); return; }
  keys[e.code] = true;
  if (e.code === 'Digit1' && P.state === 'fight') P.sel = 1;
  if (e.code === 'Digit2' && P.state === 'fight') P.sel = 2;
  if (e.code === 'Digit3' && P.state === 'fight') P.sel = 3;
  lastBottomKey = '';
  if (e.code === 'KeyF' && canFight(P)) startEat(P);
  if (e.code === 'KeyE' && VIEW) { VIEW = null; lastBottomKey = ''; updateInfo(); }
  if (e.code === 'KeyQ') { setQuality((quality + 1) % 3); chat('Grafik: ' + QNAMES[quality]); }
  if (['Digit7', 'Digit8', 'Digit9'].includes(e.code) && P.state !== 'fight') location.search = '?m=' + (+e.code.slice(5) - 6);
  if (e.code === 'KeyR' && G.phase === 'done') location.reload();
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => keys[e.code] = false);
addEventListener('wheel', e => { if (!G.paused && P.state === 'fight') { P.sel = ((P.sel - 1 + (e.deltaY > 0 ? 1 : 2)) % 3) + 1; lastBottomKey = ''; } });
addEventListener('mousedown', e => {
  if (G.paused || (e.target.closest && e.target.closest('#admin, #settings, #setbtn, #modebar, #cmd'))) return;
  if (P.state === 'fight') { if (e.button === 0) mouseL = true; if (e.button === 2) mouseR = true; return; }
  if (e.button === 0) cyclePov();
  if (e.button === 2 && VIEW) { VIEW = null; lastBottomKey = ''; updateInfo(); }
});
addEventListener('mouseup', e => { if (e.button === 0) mouseL = false; if (e.button === 2) mouseR = false; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('mousemove', e => {
  if (G.paused || (!document.pointerLockElement && !G.debugLook)) return;
  if (VIEW && P.state !== 'fight') return;
  P.yaw -= e.movementX * 0.0022 * S.sens;
  P.pitch = clamp(P.pitch - e.movementY * 0.0022 * S.sens, -1.5, 1.5);
});
const canFight = f => f.state === 'fight' && !f.dead && G.phase === 'fight';
function tryMove(p, dx, dz) {
  const nx = p.pos.x + dx, nz = p.pos.z + dz;
  if (groundAt(nx, nz) - p.pos.y > 1.05) return false;
  p.pos.x = nx; p.pos.z = nz; return true;
}
let pvx = 0, pvz = 0;
function updatePlayer(dt) {
  const p = P, inA = p.state === 'fight';
  const frozen = p.dead || (inA && G.phase !== 'fight') || (!!VIEW && !inA);
  let ix = 0, iz = 0;
  if (!frozen) {
    if (keys.KeyW || keys.ArrowUp) iz -= 1; if (keys.KeyS || keys.ArrowDown) iz += 1;
    if (keys.KeyA || keys.ArrowLeft) ix -= 1; if (keys.KeyD || keys.ArrowRight) ix += 1;
  }
  const sprint = keys.ShiftLeft || keys.ShiftRight;
  let sp = inA ? (sprint ? 5.6 : 4.4) : (sprint ? 9 : 5.2);
  if (p.eatT > 0) sp *= 0.5;
  sp *= ADMIN.speed; if (ADMIN.inf) p.apples = Math.max(p.apples, 3);
  const l = Math.hypot(ix, iz) || 1; ix /= l; iz /= l;
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
  const tx = (ix * c + iz * s) * sp, tz = (-ix * s + iz * c) * sp;
  const k = 1 - Math.exp(-12 * dt);
  pvx += (tx - pvx) * k; pvz += (tz - pvz) * k;
  if (!tryMove(p, (pvx + p.kx) * dt, 0)) pvx = 0;
  if (!tryMove(p, 0, (pvz + p.kz) * dt)) pvz = 0;
  const r = Math.hypot(p.pos.x, p.pos.z);
  const rmin = inA ? 0 : R0 + 0.45, rmax = inA ? FIGHT_R : R_OUT - 1.3;
  if (r > rmax || r < rmin) { const rr = clamp(r, rmin, rmax); const q = r < 1e-4 ? 1 : rr / r; p.pos.x *= q; p.pos.z *= q; if (r < 1e-4) p.pos.x = rmin; }
  p.speedNow = frozen ? 0 : Math.hypot(pvx, pvz);
  const g = groundAt(p.pos.x, p.pos.z);
  if (ADMIN.fly) {                                           // Admin: Fliegen
    p.vy = (keys.Space ? 8 : 0) - (keys.KeyC || keys.ControlLeft ? 8 : 0); p.pos.y = Math.max(g, p.pos.y + p.vy * dt); p.onGround = p.pos.y <= g + 0.01;
  } else {
    if (!frozen && keys.Space && p.onGround) { p.vy = 8.6; p.onGround = false; }
    p.vy -= 26 * dt; p.pos.y += p.vy * dt;
    if (p.pos.y <= g) { p.pos.y = g; if (p.vy < 0) p.vy = 0; p.onGround = true; p.shovelAir = false; } else p.onGround = false;
  }
  if (inA && G.phase === 'fight' && padHit(p)) sfx.boing();
  if (canFight(p)) {
    const foes = foesOf(p);
    let tgt = null, best = 1e9;
    foes.forEach(e => { const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z; const a = Math.atan2(-dx, -dz); let d = Math.abs(Math.atan2(Math.sin(a - p.yaw), Math.cos(a - p.yaw))); const dist = Math.hypot(dx, dz) + d * 3; if (dist < best) { best = dist; tgt = e; } });
    if (mouseL && p.sel === 3) useShovel(p);
    if (mouseR || (mouseL && p.sel === 2)) startEat(p);          // Essen und Schlagen gleichzeitig möglich
    if (mouseL && p.sel === 1) trySwing(p, tgt, false);
  }
}
function updateCamera() {
  const v = viewed(), src = v || P;
  camera.position.set(src.pos.x, src.pos.y + 1.62, src.pos.z);
  let roll = 0, drop = 0;
  if (src.dead) { const k = Math.min(1, src.deadT / 0.6); roll = k * 0.9; drop = k * 1.2; }
  camera.position.y -= drop;
  camera.rotation.set(src.pitch, src.yaw, roll, 'YXZ');
  const spr = src === P && (keys.ShiftLeft || keys.ShiftRight) && src.speedNow > 3;
  const fov = S.fov + (spr ? 6 : 0) + (src.hurtT > 0 ? -2 : 0);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = lerp(camera.fov, fov, 0.15); camera.updateProjectionMatrix(); }
}

// Ego-Waffen
const fp = new THREE.Group(); camera.add(fp);
const fpSword = makeSword(0.42); fpSword.traverse(o => o.castShadow = false);
const fpApple = makeApple(0.9); fpApple.visible = false;
const fpShovel = makeShovel(0.42); fpShovel.visible = false; fp.add(fpSword, fpApple, fpShovel);
const fpTotem = new THREE.Group();
{ const gm = new THREE.MeshStandardMaterial({ color: 0xe8c63a, metalness: 0.4, roughness: 0.4, emissive: 0x4a3a00 }), gr = new THREE.MeshStandardMaterial({ color: 0x2f9a44 });
  const bx = (w, h, d, m, x, y) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, 0); fpTotem.add(o); };
  bx(0.14, 0.14, 0.04, gm, 0, 0.12); bx(0.03, 0.03, 0.045, gr, -0.035, 0.13); bx(0.03, 0.03, 0.045, gr, 0.035, 0.13); bx(0.14, 0.16, 0.04, gm, 0, -0.04); bx(0.14, 0.03, 0.045, gr, 0, -0.04); bx(0.08, 0.04, 0.04, gm, -0.11, -0.01); bx(0.08, 0.04, 0.04, gm, 0.11, -0.01); fpTotem.position.set(-0.4, -0.38, -0.55); fpTotem.rotation.set(-0.15, 0.4, 0.1); fp.add(fpTotem); }
const fpArm = new THREE.Group(); const fpArmMesh = new THREE.Mesh(mcBox(0.2, 0.7, 0.2, 40, 16, 4, 12, 4), P.mesh.mat); fpArmMesh.position.y = 0.33; fpArm.add(fpArmMesh); fp.add(fpArm);
function updateFP(t) {
  const v = viewed(), show = !!v && G.started && !G.paused;
  $('bottom').style.display = show ? 'flex' : 'none';
  $('cross').style.display = show ? 'block' : 'none';
  if (!v) { fpSword.visible = fpApple.visible = fpShovel.visible = false; return; }
  updateBottom(v);
  fpTotem.visible = v.totem > 0 && !v.dead; fpTotem.rotation.y = 0.4 + Math.sin(t * 1.5) * 0.08;
  fpArmMesh.material = v.mesh.mat; fpArm.visible = !v.dead;
  { const e = v.swing < 1 ? Math.sin(v.swing * Math.PI) : 0, eat = v.eatT > 0 ? Math.sin(t * 24) * 0.01 : 0; fpArm.position.set(0.44, -0.78 + Math.sin(v.walk) * 0.012 - e * 0.1 + eat, -0.12 - e * 0.15); fpArm.rotation.set(-1.0 - e * 0.8, 0.15, -0.1); }
  const sel = v.isPlayer ? v.sel : 1;
  fpSword.visible = sel === 1 && !v.dead; fpApple.visible = (sel === 2 || v.eatT > 0) && !v.dead; fpShovel.visible = sel === 3 && !v.dead;
  if (fpShovel.visible) { const e = v.swing < 1 ? Math.sin(v.swing * Math.PI) : 0; fpShovel.position.set(0.36, -0.36 - e * 0.15, -0.55); fpShovel.rotation.set(-0.15 + e * 0.6, 0.5, -0.35); }
  const bob = Math.sin(v.walk) * 0.012 * Math.min(1, v.speedNow / 3);
  if (fpSword.visible) {
    const e = v.swing < 1 ? Math.sin(v.swing * Math.PI) : 0;
    fpSword.position.set(0.36, -0.36 + bob - e * 0.08, -0.55 - e * 0.15);
    fpSword.rotation.set(-0.15 - e * 1.4, 0.5, -0.35 + e * 0.4);
  }
  if (fpApple.visible) {
    const eat = v.eatT > 0 ? 1 - v.eatT / EAT_TIME : 0, k = Math.sin(clamp(eat * 1.2, 0, 1) * Math.PI);
    fpApple.position.set((sel === 2 ? 0.32 : -0.3) - k * (sel === 2 ? 0.3 : -0.25), -0.3 + k * 0.2 + bob + (v.eatT > 0 ? Math.sin(t * 24) * 0.012 : 0), -0.55 + k * 0.1);
    fpApple.rotation.y = t * 1.5; fpApple.rotation.z = 0.2;
    fpApple.scale.setScalar(v.eatT > 0 ? 0.9 * (1 - eat * 0.35) : 0.9);
  }
  $('eatbar').style.width = v.eatT > 0 ? `${(1 - v.eatT / EAT_TIME) * 100}%` : '0';
  $('bottom').style.opacity = v === P ? 1 : 0.9;
}

// ---------- Start / Pause ----------
const ov = $('ov');
function startGame() {
  initAudio();
  G.started = true; G.paused = false; G.settingsOpen = false; $('settings').style.display = 'none'; ov.style.display = 'none';
  if (!G.debugLook) renderer.domElement.requestPointerLock?.();
}
document.querySelectorAll('[data-m]').forEach(b => {
  if (+b.dataset.m === MODE) b.classList.add('on');
  b.addEventListener('click', e => { e.stopPropagation(); if (+b.dataset.m !== MODE) location.search = '?m=' + b.dataset.m; });
});
ov.addEventListener('click', startGame);
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && G.started && G.phase !== 'done' && !G.debugLook && !G.adminOpen && !G.settingsOpen) { G.paused = true; ov.style.display = 'flex'; ov.querySelector('.go').textContent = 'Pausiert – klicken zum Weiterspielen'; }
});
if (location.hash === '#debug') { G.debugLook = true; startGame(); }

updateBracket(); updateInfo();

// ---------- Hauptschleife (mit automatischer Auflösungs-Anpassung) ----------
const QNAMES = ['Niedrig', 'Mittel', 'Hoch'];
let quality = 1, shadowEvery = 2;
function setQuality(q) {
  quality = q; const L = [{ sh: 1024, pr: 0.8, comp: false }, { sh: 1024, pr: 1.25, comp: false }, { sh: 2048, pr: 1.75, comp: true }][q];
  sun.shadow.mapSize.set(L.sh, L.sh); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  MAXPR = Math.min(window.devicePixelRatio, L.pr); curPR = Math.min(curPR, MAXPR);
  renderer.setPixelRatio(curPR); composer.setPixelRatio(curPR); composer.setSize(innerWidth, innerHeight);
  useComposer = L.comp; shadowEvery = q === 2 ? 2 : 3;
}
let frameNo = 0, useComposer = true, last = performance.now(), infoT = 0, ftAcc = 0, ftN = 0, crowdT = 0;
function adaptRes(dtRaw) {
  ftAcc += dtRaw; ftN++;
  if (ftN < 24) return;
  const avg = ftAcc / ftN; ftAcc = 0; ftN = 0;
  let n = curPR;
  if (avg > 0.019) n = Math.max(0.5, curPR - 0.2); else if (avg < 0.0125 && curPR < MAXPR) n = Math.min(MAXPR, curPR + 0.05);
  if (curPR <= 0.701 && avg > 0.03 && quality > 0 && !G.paused) { setQuality(quality - 1); chat('Grafik automatisch gesenkt: ' + QNAMES[quality]); return; }
  if (Math.abs(n - curPR) > 0.01) { curPR = n; renderer.setPixelRatio(n); composer.setPixelRatio(n); composer.setSize(innerWidth, innerHeight); }
}
function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000, dt = Math.min(0.05, raw); last = now;
  const t = now / 1000;
  adaptRes(raw);
  if (!G.paused) {
    const myMatch = inMatch(P, G.match) && ['intro', 'ready', 'fight', 'roundEnd'].includes(G.phase) && !P.out;
    const steps = ADMIN.fast || (keys.KeyT && !myMatch && G.phase !== 'done' && G.phase !== 'pre') ? 3 : 1;
    for (let i = 0; i < steps; i++) {
      G.time += dt; if (G.cheer > 0 && G.cheer < 900) G.cheer -= dt;
      updateFlow(dt); updatePlayer(dt); updateFighters(dt, t);
      if (G.cheer > 0) crowdDirty = true;
    }
    updateCamera();
    infoT -= dt; if (infoT <= 0) { infoT = 0.4; updateInfo(); }
    if (boardDirty) drawBoard();
    updateScoreHud(); updateFP(t);
  }
  crowdT -= raw; if (crowdT <= 0 || G.cheer <= 0) { if (crowdT <= 0) crowdT = 1 / 20; updateCrowd(t, G.cheer); }
  frameNo++; renderer.shadowMap.needsUpdate = frameNo % shadowEvery === 0;
  if (useComposer) composer.render(); else renderer.render(scene, camera);
}
// ---------- Einstellungen (oben links) ----------
const S = Object.assign({ sens: 1, fov: 75, vol: 0.7, dist: 190, shadows: true, names: true, chat: true }, (() => { try { return JSON.parse(localStorage.getItem('mvp_settings') || '{}'); } catch (e) { return {}; } })());
function applyS() {
  camera.far = S.dist + 60; camera.updateProjectionMatrix(); scene.fog.near = S.dist * 0.32; scene.fog.far = S.dist;
  sun.castShadow = S.shadows; if (master) master.gain.value = S.vol; $('chat').style.display = S.chat ? '' : 'none';
  try { localStorage.setItem('mvp_settings', JSON.stringify(S)); } catch (e) { }
}
const SLIDERS = [['sens', 'Mausempfindlichkeit', 0.3, 2.5, 0.05, v => v.toFixed(2) + 'x'], ['fov', 'Sichtfeld', 60, 110, 1, v => Math.round(v) + '°'],
  ['vol', 'Lautstärke', 0, 1, 0.05, v => Math.round(v * 100) + '%'], ['dist', 'Sichtweite', 80, 260, 10, v => Math.round(v / 16) + ' Chunks']];
function buildSettings() {
  const onoff = v => v ? 'AN' : 'AUS';
  $('settings').innerHTML = `<h3>Einstellungen</h3>` + SLIDERS.map(([k, n, mn, mx, st, f]) => `<label>${n}: <b id="v_${k}">${f(S[k])}</b><input type="range" id="r_${k}" min="${mn}" max="${mx}" step="${st}" value="${S[k]}"></label>`).join('') +
    `<div class="two"><button id="b_q">Grafik: ${QNAMES[quality]}</button><button id="b_sh">Schatten: ${onoff(S.shadows)}</button><button id="b_nm">Namensschilder: ${onoff(S.names)}</button><button id="b_ch">Chat: ${onoff(S.chat)}</button></div><button id="b_done" class="done">Fertig</button>`;
  SLIDERS.forEach(([k, , , , , f]) => $('r_' + k).addEventListener('input', e => { S[k] = +e.target.value; $('v_' + k).textContent = f(S[k]); applyS(); }));
  $('b_q').onclick = () => { setQuality((quality + 1) % 3); buildSettings(); };
  $('b_sh').onclick = () => { S.shadows = !S.shadows; applyS(); buildSettings(); };
  $('b_nm').onclick = () => { S.names = !S.names; applyS(); buildSettings(); };
  $('b_ch').onclick = () => { S.chat = !S.chat; applyS(); buildSettings(); };
  $('b_done').onclick = () => toggleSettings(false);
}
function toggleSettings(open = !G.settingsOpen) {
  G.settingsOpen = open; $('settings').style.display = open ? 'block' : 'none';
  if (open) { buildSettings(); G.paused = true; if (document.pointerLockElement) document.exitPointerLock(); ov.style.display = 'none'; }
  else if (G.started) startGame(); else { ov.style.display = 'flex'; }
}
$('setbtn').addEventListener('click', e => { e.stopPropagation(); toggleSettings(); });
$('settings').addEventListener('click', e => e.stopPropagation());

// ---------- Admin-Rechte (unten) ----------
const ADMIN = { god: false, fly: false, inf: false, nocd: false, fast: false, speed: 1 };
const TIMES = {
  day: { top: 0x3f7fd6, hor: 0xd8e9f8, fog: 0xcfe3f5, sun: 1.9, sunC: 0xfff4dc, hemi: 1.25, hs: 0xdcecff, hg: 0x7a8f5a, pos: [38, 62, 24] },
  sunset: { top: 0x2b4a8a, hor: 0xff9a5a, fog: 0xe8a070, sun: 1.5, sunC: 0xffa860, hemi: 0.9, hs: 0xffc9a0, hg: 0x6a5a4a, pos: [60, 18, 10] },
  night: { top: 0x04081c, hor: 0x16224a, fog: 0x101a3a, sun: 0.25, sunC: 0x8aa4ff, hemi: 0.45, hs: 0x6a80c0, hg: 0x1c2430, pos: [-30, 50, 20] },
};
function setTime(k) {
  const T = TIMES[k]; if (!T) return false;
  paintSky(T.top, T.hor); scene.fog.color.setHex(T.fog); renderer.setClearColor(T.fog);
  sun.intensity = T.sun; sun.color.setHex(T.sunC); hemi.intensity = T.hemi; hemi.color.setHex(T.hs); hemi.groundColor.setHex(T.hg); sun.position.set(...T.pos);
  if (sunMesh) { sunMesh.visible = k !== 'night'; sunMesh.position.copy(sun.position).normalize().multiplyScalar(380); sunMesh.lookAt(0, 0, 0); }
  return true;
}
const TOGGLES = [['god', 'Gott-Modus'], ['fly', 'Fliegen (Leertaste / C)'], ['inf', 'Unendlich Äpfel'], ['nocd', 'Schaufel ohne Cooldown'], ['fast', 'Zeitraffer x3']];
function toggleFlag(k) { ADMIN[k] = !ADMIN[k]; chat(`Admin: ${TOGGLES.find(t => t[0] === k)[1]} ${ADMIN[k] ? 'AN' : 'AUS'}`); buildAdmin(); }
function adminWin() {
  const m = G.match; if (!canFight(P)) { chat('Admin: nur im eigenen Kampf möglich'); return; }
  const mine = m.a === P.team; if (mine) m.sa = KILLS_TO_WIN - 1; else m.sb = KILLS_TO_WIN - 1;
  const foe = foesOf(P)[0]; if (foe) { foe.totem = 0; die(foe, P); }
}
function skipMatch() {
  const m = G.match;
  if (!m || !['intro', 'ready', 'fight', 'roundEnd'].includes(G.phase)) { chat('Admin: kein Kampf zum Überspringen'); return; }
  if (inMatch(P, m) && !P.out) { chat('Admin: eigener Kampf – nutze "Kampf gewinnen"'); return; }
  const w = Math.random() < 0.5 ? m.a : m.b; w.members[0].total += KILLS_TO_WIN;
  if (w === m.a) { m.sa = KILLS_TO_WIN; m.sb = (Math.random() * 3) | 0; } else { m.sb = KILLS_TO_WIN; m.sa = (Math.random() * 3) | 0; }
  G.phase = 'roundEnd'; G.t = 0.01; boardDirty = true; updateScoreHud();
}
function tpTo(x, z) { if (P.state === 'fight') { chat('Admin: im Kampf nicht möglich'); return; } P.pos.set(x, groundAt(x, z), z); P.vy = 0; }
const ACTIONS = [
  ['Heilen', () => { P.hp = MAX_HP; P.abs = 4; lastBottomKey = ''; chat('Admin: geheilt'); }],
  ['Totem geben', () => { P.totem = 1; lastBottomKey = ''; chat('Admin: Totem erhalten'); }],
  ['Äpfel +3', () => { P.apples += 3; lastBottomKey = ''; chat('Admin: +3 goldene Äpfel'); }],
  ['Volle Rüstung', () => { P.armor = 20; lastBottomKey = ''; chat('Admin: volle Rüstung'); }],
  ['Kampf gewinnen', adminWin], ['Kampf überspringen', skipMatch],
  ['Tag', () => setTime('day')], ['Sonnenuntergang', () => setTime('sunset')], ['Nacht', () => setTime('night')],
  ['Zur Tribüne', () => { const s = seatInfo(P.seatK); tpTo(s.x, s.z); }], ['Zur Tribünenspitze', () => tpTo(R_OUT - 2.5, 0)],
  ['Neustart', () => location.reload()], ['Befehle (/help)', () => runCmd('help')],
];
function buildAdmin() {
  const b = $('adminBtns'); b.innerHTML = '';
  TOGGLES.forEach(([k, n]) => { const e = document.createElement('button'); e.textContent = n; if (ADMIN[k]) e.className = 'on'; e.onclick = () => toggleFlag(k); b.appendChild(e); });
  ACTIONS.forEach(([n, f]) => { const e = document.createElement('button'); e.textContent = n; e.onclick = f; b.appendChild(e); });
}
function toggleAdmin(open = !G.adminOpen) {
  G.adminOpen = open; $('adminBtns').style.display = open ? 'grid' : 'none'; $('admincmd').style.display = open ? 'block' : 'none'; if (!open) $('admincmd').blur(); $('adminHead').textContent = `★ ADMIN-RECHTE (H) ${open ? '▼' : '▲'}`;
  if (open) { buildAdmin(); if (document.pointerLockElement) document.exitPointerLock(); }
  else if (G.started && !G.paused && !G.debugLook) renderer.domElement.requestPointerLock?.();
}
$('adminHead').addEventListener('click', () => toggleAdmin());
$('admincmd').addEventListener('focus', () => { typing = true; for (const k in keys) keys[k] = false; });
$('admincmd').addEventListener('blur', () => { typing = false; });
document.addEventListener('click', e => { if (G.adminOpen && e.target.isConnected && !e.target.closest('#admin') && !e.target.closest('#cmd')) toggleAdmin(false); });
// Befehle: /god /fly /heal /totem /give /armor /kill /win /skip /time /speed /tp /mode /restart /clear /help
function runCmd(line) {
  const a = line.trim().replace(/^\//, '').split(/\s+/), c = (a[0] || '').toLowerCase(), arg = (a[1] || '').toLowerCase();
  const flag = { god: 'god', fly: 'fly', inf: 'inf', nocd: 'nocd', fast: 'fast' };
  if (flag[c]) return toggleFlag(flag[c]);
  switch (c) {
    case 'help': chat('Befehle: /god /fly /inf /nocd /fast /heal /totem /give apple|totem|shovel|armor /kill /win /skip /time day|sunset|night /speed <zahl> /tp stands|top /mode 1|2|3 /restart /clear'); break;
    case 'heal': ACTIONS[0][1](); break;
    case 'totem': ACTIONS[1][1](); break;
    case 'armor': ACTIONS[3][1](); break;
    case 'give': if (arg === 'apple') ACTIONS[2][1](); else if (arg === 'totem') ACTIONS[1][1](); else if (arg === 'armor') ACTIONS[3][1](); else if (arg === 'shovel') { P.shovelCd = 0; chat('Admin: Schaufel bereit'); } else chat('Nutze /give apple|totem|shovel|armor'); break;
    case 'kill': case 'win': adminWin(); break;
    case 'skip': skipMatch(); break;
    case 'time': if (!setTime(arg)) chat('Nutze /time day|sunset|night'); else chat('Admin: Zeit ' + arg); break;
    case 'speed': { const v = parseFloat(arg); if (v > 0) { ADMIN.speed = clamp(v, 0.2, 5); chat('Admin: Geschwindigkeit x' + ADMIN.speed); } else chat('Nutze /speed 1.5'); break; }
    case 'tp': if (arg === 'top') ACTIONS[10][1](); else ACTIONS[9][1](); break;
    case 'mode': if (['1', '2', '3'].includes(arg)) location.search = '?m=' + arg; else chat('Nutze /mode 1|2|3'); break;
    case 'restart': location.reload(); break;
    case 'clear': $('chat').innerHTML = ''; break;
    default: chat('Unbekannter Befehl – /help');
  }
}
let typing = false;
function openCmd(slash) { const i = $('cmd'); i.style.display = 'block'; i.value = slash ? '/' : ''; i.focus(); typing = true; for (const k in keys) keys[k] = false; mouseL = mouseR = false; }
function closeCmd() { const i = $('cmd'); i.style.display = 'none'; i.blur(); typing = false; }
applyS();

setQuality(1);
drawBoard();
requestAnimationFrame(frame);
