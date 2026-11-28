import * as THREE from './three.module.js';

/* ================================================================== */
/*  SKYBLOCK GRAVITY — a floating voxel island with a dusk glitch      */
/* ================================================================== */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function hash3(x, y, z, seed = 0) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1440662683) + Math.imul(seed | 0, 1013904223);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 2D value noise ---------- */
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash3(xi, 0, zi, 1);
  const b = hash3(xi + 1, 0, zi, 1);
  const c = hash3(xi, 0, zi + 1, 1);
  const d = hash3(xi + 1, 0, zi + 1, 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
function fbm(x, z) {
  return vnoise(x, z) * 0.62 + vnoise(x * 2.17 + 13.7, z * 2.17 - 8.1) * 0.26 + vnoise(x * 4.3 - 5.2, z * 4.3 + 2.8) * 0.12;
}

/* ================================================================== */
/*  RENDERER / SCENE                                                   */
/* ================================================================== */
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xbcd8f2, 0.0028);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 900);
camera.rotation.order = 'YXZ';

/* ================================================================== */
/*  BLOCK REGISTRY + TEXTURE ATLAS                                     */
/* ================================================================== */
const AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, WOOD = 4, LEAVES = 5, SAND = 6, WATER = 7, COAL = 8, IRON = 9, GOLD = 10, GLOW = 11;

const BLOCKS = {
  [GRASS]: { name: 'Grass Block', top: 0, side: 1, bottom: 2, color: 0x6da84b, hardness: 0.3 },
  [DIRT]: { name: 'Dirt', top: 2, side: 2, bottom: 2, color: 0x8a5a3b, hardness: 0.3 },
  [STONE]: { name: 'Stone', top: 3, side: 3, bottom: 3, color: 0x8d939c, hardness: 0.6 },
  [WOOD]: { name: 'Oak Log', top: 5, side: 4, bottom: 5, color: 0x7a5433, hardness: 0.4 },
  [LEAVES]: { name: 'Leaves', top: 6, side: 6, bottom: 6, color: 0x3f7d3c, hardness: 0.2 },
  [SAND]: { name: 'Sand', top: 7, side: 7, bottom: 7, color: 0xe0d199, hardness: 0.25 },
  [WATER]: { name: 'Water', top: 8, side: 8, bottom: 8, color: 0x3a7bd5, liquid: true },
  [COAL]: { name: 'Coal Ore', top: 9, side: 9, bottom: 9, color: 0x50565e, hardness: 0.7 },
  [IRON]: { name: 'Iron Ore', top: 10, side: 10, bottom: 10, color: 0xa89684, hardness: 0.8 },
  [GOLD]: { name: 'Gold Ore', top: 11, side: 11, bottom: 11, color: 0xd4ad55, hardness: 0.9 },
  [GLOW]: { name: 'Glowstone', top: 12, side: 12, bottom: 12, color: 0xf0c75e, hardness: 0.3, glow: true },
};

const HOTBAR = [GRASS, DIRT, STONE, WOOD, LEAVES, SAND, COAL, IRON, GLOW];

/* ---------- procedural pixel-art atlas ---------- */
const ATLAS_COLS = 4, TILE = 16, ATLAS_PX = ATLAS_COLS * TILE;
const atlasCanvas = document.createElement('canvas');
atlasCanvas.width = atlasCanvas.height = ATLAS_PX;
const actx = atlasCanvas.getContext('2d');
actx.imageSmoothingEnabled = false;

const tileRandom = makeRng(1337);
const noisePx = (base, vary) => {
  const c = new THREE.Color(base);
  const n = (tileRandom() - 0.5) * vary;
  c.offsetHSL(0, 0, n);
  return '#' + c.getHexString();
};
function fillTile(tile, fn) {
  const col = tile % ATLAS_COLS, row = Math.floor(tile / ATLAS_COLS);
  const ox = col * TILE, oy = row * TILE;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const c = fn(x, y);
      if (c) { actx.fillStyle = c; actx.fillRect(ox + x, oy + y, 1, 1); }
    }
  }
}
const rndColor = (base, vary) => {
  const c = new THREE.Color(base);
  const n = (tileRandom() - 0.5) * vary;
  c.offsetHSL(0, 0, n);
  return '#' + c.getHexString();
};

// 0 grass top
fillTile(0, () => {
  const r = tileRandom();
  return rndColor(r < 0.25 ? 0x5d9a3e : r > 0.85 ? 0x83bd58 : 0x6da84b, 0.06);
});
// 1 grass side
fillTile(1, (x, y) => {
  if (y < 5) {
    if (y === 4 && tileRandom() < 0.55) return null;
    return rndColor(y === 0 ? 0x7fb955 : 0x5f9c41, 0.07);
  }
  return rndColor(tileRandom() < 0.18 ? 0x74482f : 0x8a5a3b, 0.07);
});
// 2 dirt
fillTile(2, () => rndColor(tileRandom() < 0.16 ? 0x6f4630 : 0x8a5a3b, 0.06));
// 3 stone
fillTile(3, () => {
  const r = tileRandom();
  if (r < 0.09) return '#6e747d';
  if (r < 0.14) return '#a4aab2';
  return rndColor(0x8d939c, 0.045);
});
// 4 wood side
fillTile(4, (x, y) => {
  const stripe = Math.sin(x * 1.7) > 0.55 ? 0.09 : 0;
  return rndColor(tileRandom() < 0.1 ? 0x5f4028 : 0x7a5433, 0.05 + stripe);
});
// 5 wood top
fillTile(5, (x, y) => {
  const d = Math.hypot(x - 7.5, y - 7.5);
  const ring = Math.sin(d * 2.4) > 0.35 ? 0x6a4729 : 0x8a6039;
  if (d > 7.1) return '#5b3d25';
  return rndColor(ring, 0.05);
});
// 6 leaves
fillTile(6, () => {
  const r = tileRandom();
  if (r < 0.14) return null;
  if (r < 0.24) return '#2d5c2c';
  if (r < 0.32) return '#529445';
  return rndColor(0x3f7d3c, 0.07);
});
// 7 sand
fillTile(7, () => rndColor(tileRandom() < 0.12 ? 0xcfc08a : 0xe3d59b, 0.045));
// 8 water
fillTile(8, (x, y) => {
  const wave = Math.sin(x * 0.9 + y * 0.55) > 0.72;
  return rndColor(wave ? 0x5fa4e8 : 0x3a7bd5, 0.05);
});
// 9 coal ore
fillTile(9, () => {
  const r = tileRandom();
  if (r < 0.22) return rndColor(0x23262b, 0.05);
  return rndColor(0x8d939c, 0.045);
});
// 10 iron ore
fillTile(10, () => {
  const r = tileRandom();
  if (r < 0.2) return rndColor(0xc8a887, 0.08);
  return rndColor(0x8d939c, 0.045);
});
// 11 gold ore
fillTile(11, () => {
  const r = tileRandom();
  if (r < 0.2) return rndColor(0xf1c95c, 0.09);
  return rndColor(0x8d939c, 0.045);
});
// 12 glowstone
fillTile(12, () => {
  const r = tileRandom();
  if (r < 0.3) return rndColor(0xffe08a, 0.08);
  if (r < 0.55) return rndColor(0xf2b64e, 0.07);
  return rndColor(0xc98f3a, 0.08);
});

const atlas = new THREE.CanvasTexture(atlasCanvas);
atlas.colorSpace = THREE.SRGBColorSpace;
atlas.magFilter = THREE.NearestFilter;
atlas.minFilter = THREE.NearestFilter;
atlas.generateMipmaps = false;
atlas.needsUpdate = true;

const blockMaterial = new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, emissive: 0x0a0f16 });
const waterMaterial = new THREE.MeshLambertMaterial({
  map: atlas, vertexColors: true, transparent: true, opacity: 0.74,
  depthWrite: false, side: THREE.DoubleSide,
});

/* tile helpers */
const TILE_S = 1 / ATLAS_COLS;
function tileUV(tile, u, v, inset = 0.008) {
  const col = tile % ATLAS_COLS, row = Math.floor(tile / ATLAS_COLS);
  const uu = inset + u * (1 - inset * 2);
  const vv = inset + v * (1 - inset * 2);
  return [(col + uu) * TILE_S, 1 - (row + (1 - vv)) * TILE_S];
}
function tileFor(type, face) {
  const b = BLOCKS[type];
  if (!b) return 3;
  if (face === 2) return b.top;
  if (face === 3) return b.bottom;
  return b.side;
}

/* ================================================================== */
/*  VOXEL WORLD                                                        */
/* ================================================================== */
const R = 25;
const SIZE = R * 2 + 5;
const ORIGIN = R + 2;
const H = 48;
const SEA = 11;
const CHUNK = 8;
const NC = Math.ceil(SIZE / CHUNK);
const blocks = new Uint8Array(SIZE * SIZE * H);

const wIndex = (x, y, z) => (y * SIZE + (z + ORIGIN)) * SIZE + (x + ORIGIN);

function getBlock(x, y, z) {
  if (y < 0 || y >= H) return AIR;
  const xi = x + ORIGIN, zi = z + ORIGIN;
  if (xi < 0 || xi >= SIZE || zi < 0 || zi >= SIZE) return AIR;
  return blocks[(y * SIZE + zi) * SIZE + xi];
}
function setBlockRaw(x, y, z, t) {
  if (y < 0 || y >= H) return;
  const xi = x + ORIGIN, zi = z + ORIGIN;
  if (xi < 0 || xi >= SIZE || zi < 0 || zi >= SIZE) return;
  blocks[(y * SIZE + zi) * SIZE + xi] = t;
}
function isSolid(type) { return type !== AIR && type !== WATER; }

function surfaceAt(x, z) {
  for (let y = H - 1; y >= 0; y--) {
    const t = getBlock(x, y, z);
    if (isSolid(t)) return y;
  }
  return -1;
}

/* ---------- terrain generation ---------- */
function heightAt(x, z) {
  const d = Math.hypot(x, z);
  if (d > R) return null;
  const edge = 1 - smoothstep(R - 8, R - 1, d);
  const n = fbm(x * 0.085 + 7.3, z * 0.085 - 3.1);
  let h = 12.5 + (n - 0.5) * 1.6 + edge * (5.2 + (n - 0.5) * 6.5);
  h += 2.4 * Math.exp(-(((x + 8) ** 2) + ((z + 4) ** 2)) / 68);
  const pd = Math.hypot(x - 15, z - 9);
  if (pd < 6) h -= 8.6 * (1 - pd / 6);
  return Math.floor(h);
}

function generateIsland() {
  for (let x = -R; x <= R; x++) {
    for (let z = -R; z <= R; z++) {
      const h = heightAt(x, z);
      if (h === null) continue;
      const d = Math.hypot(x, z);
      const taper = Math.pow(1 - clamp(d / R, 0, 1), 1.55);
      const bottom = Math.max(1, h - Math.floor(4 + 15 * taper + vnoise(x * 0.17 + 2, z * 0.17 - 4) * 3));
      const beach = h <= SEA + 1;
      for (let y = bottom; y <= h; y++) {
        let t = STONE;
        if (y === h) t = beach ? SAND : GRASS;
        else if (y >= h - 3) t = beach ? SAND : DIRT;
        else {
          const r = hash3(x, y, z, 7);
          if (r < 0.017) t = COAL;
          else if (r < 0.026) t = IRON;
          else if (r < 0.0305) t = GOLD;
        }
        setBlockRaw(x, y, z, t);
      }
      // fill pond water
      if (h < SEA) {
        for (let y = h + 1; y <= SEA; y++) setBlockRaw(x, y, z, WATER);
      }
      // a few boulders on the surface
      if (!beach && hash3(x, 99, z, 22) < 0.006 && y2Free(x, z, h)) {
        setBlockRaw(x, h, z, STONE);
        if (hash3(x, 98, z, 3) < 0.5) setBlockRaw(x, h + 1, z, STONE);
      }
    }
  }
}
function y2Free(x, z, h) { return h + 1 < H && getBlock(x, h + 1, z) === AIR; }

/* ---------- trees ---------- */
function plantTree(x, z, height) {
  const ground = surfaceAt(x, z);
  if (ground < SEA + 1) return;
  if (getBlock(x, ground, z) !== GRASS) return;
  const base = ground + 1;
  if (!y2Free(x, z, ground)) return;
  for (let i = 0; i < height; i++) setBlockRaw(x, base + i, z, WOOD);
  const cy = base + height - 1;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const dist = dx * dx + dy * dy * 1.35 + dz * dz;
        if (dist > 6.2) continue;
        if (dist > 3.1 && hash3(x + dx, cy + dy, z + dz, 31) < 0.22) continue;
        if (dx === 0 && dz === 0 && dy < height - 1) continue;
        if (getBlock(x + dx, cy + dy, z + dz) === AIR) setBlockRaw(x + dx, cy + dy, z + dz, LEAVES);
      }
    }
  }
}

/* ---------- exposed ore crag ---------- */
function buildCrag() {
  const cx = 8, cz = 8;
  const base = surfaceAt(cx, cz) + 1;
  for (let dy = 0; dy <= 5; dy++) {
    const rad = 2.7 - dy * 0.44;
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        if (Math.hypot(dx, dz) > rad) continue;
        if (hash3(cx + dx, base + dy, cz + dz, 51) < 0.14) continue;
        setBlockRaw(cx + dx, base + dy, cz + dz, STONE);
      }
    }
  }
  // stud ore through every air-facing side so the camera can see it
  let n = 0;
  for (let y = base; y <= base + 5; y++) {
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        const x = cx + dx, z = cz + dz;
        if (getBlock(x, y, z) !== STONE) continue;
        const exposed = getBlock(x + 1, y, z) === AIR || getBlock(x, y, z + 1) === AIR ||
          getBlock(x - 1, y, z) === AIR || getBlock(x, y, z - 1) === AIR || getBlock(x, y + 1, z) === AIR;
        if (!exposed) continue;
        n++;
        if (n % 3 === 1) setBlockRaw(x, y, z, COAL);
        else if (n % 3 === 2) setBlockRaw(x, y, z, IRON);
        else if (n % 5 === 0) setBlockRaw(x, y, z, GOLD);
      }
    }
  }
}

generateIsland();
plantTree(-6, 4, 5);
plantTree(-9, -6, 6);
plantTree(3, -12, 4);
plantTree(13, -8, 5);
plantTree(-15, 6, 4);
buildCrag();

/* ================================================================== */
/*  CHUNK MESHING                                                      */
/* ================================================================== */
const FACES = [
  { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.82 },
  { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.72 },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.0 },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.45 },
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.9 },
  { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.78 },
];
const QUAD_UV = [[0, 0], [1, 0], [1, 1], [0, 1]];

const worldGroup = new THREE.Group();
scene.add(worldGroup);
const chunkMeshes = new Map();
const dirtyChunks = new Map();

function buildChunkGeometry(cx, cz) {
  const positions = [], uvs = [], colors = [], waterPos = [], waterUv = [], waterCol = [];
  const x0 = cx * CHUNK, x1 = Math.min(SIZE, x0 + CHUNK);
  const z0 = cz * CHUNK, z1 = Math.min(SIZE, z0 + CHUNK);
  const tmpColor = new THREE.Color();

  for (let zi = z0; zi < z1; zi++) {
    for (let xi = x0; xi < x1; xi++) {
      const wx = xi - ORIGIN, wz = zi - ORIGIN;
      for (let y = 0; y < H; y++) {
        const type = blocks[(y * SIZE + zi) * SIZE + xi];
        if (type === AIR) continue;
        const liquid = type === WATER;
        const P = liquid ? waterPos : positions;
        const U = liquid ? waterUv : uvs;
        const C = liquid ? waterCol : colors;
        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nb = getBlock(wx + face.n[0], y + face.n[1], wz + face.n[2]);
          if (liquid) {
            if (nb !== AIR) continue;
          } else if (!(nb === AIR || nb === WATER) && nb !== LEAVES) {
            if (!(nb === LEAVES && type !== LEAVES)) continue;
          }
          if (!liquid && type === LEAVES && (nb === LEAVES)) continue;
          const tile = tileFor(type, f);
          const shade = face.shade * (liquid ? 0.95 : (0.94 + hash3(wx, y, wz, 4) * 0.08));
          tmpColor.setHex(BLOCKS[type].color).multiplyScalar(shade);
          if (liquid) tmpColor.setHex(0x5aa0e6).multiplyScalar(shade);
          const v = [];
          for (let k = 0; k < 4; k++) {
            const c = face.c[k];
            v.push([wx + c[0], y + c[1], wz + c[2]]);
          }
          const order = [0, 1, 2, 0, 2, 3];
          for (const oi of order) {
            P.push(v[oi][0], v[oi][1], v[oi][2]);
            const uv = tileUV(tile, QUAD_UV[oi][0], QUAD_UV[oi][1]);
            U.push(uv[0], uv[1]);
            C.push(tmpColor.r, tmpColor.g, tmpColor.b);
          }
        }
      }
    }
  }
  return { positions, uvs, colors, waterPos, waterUv, waterCol };
}

function rebuildChunk(cx, cz) {
  const key = cx + ',' + cz;
  const old = chunkMeshes.get(key);
  if (old) {
    if (old.solid) { worldGroup.remove(old.solid); old.solid.geometry.dispose(); }
    if (old.water) { worldGroup.remove(old.water); old.water.geometry.dispose(); }
    chunkMeshes.delete(key);
  }
  const g = buildChunkGeometry(cx, cz);
  const entry = { solid: null, water: null };
  if (g.positions.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(g.colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, blockMaterial);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    worldGroup.add(mesh);
    entry.solid = mesh;
  }
  if (g.waterPos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.waterPos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.waterUv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(g.waterCol, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, waterMaterial);
    mesh.renderOrder = 2;
    mesh.receiveShadow = true;
    worldGroup.add(mesh);
    entry.water = mesh;
  }
  chunkMeshes.set(key, entry);
}

function markChunkDirty(cx, cz) {
  if (cx < 0 || cz < 0 || cx >= NC || cz >= NC) return;
  dirtyChunks.set(cx + ',' + cz, [cx, cz]);
}
function flushDirty() {
  for (const [cx, cz] of dirtyChunks.values()) rebuildChunk(cx, cz);
  dirtyChunks.clear();
}
function markDirty(x, z) {
  const xi = x + ORIGIN, zi = z + ORIGIN;
  const cx = Math.floor(xi / CHUNK), cz = Math.floor(zi / CHUNK);
  markChunkDirty(cx, cz);
  const lx = xi % CHUNK, lz = zi % CHUNK;
  if (lx === 0) markChunkDirty(cx - 1, cz);
  if (lx === CHUNK - 1) markChunkDirty(cx + 1, cz);
  if (lz === 0) markChunkDirty(cx, cz - 1);
  if (lz === CHUNK - 1) markChunkDirty(cx, cz + 1);
}

for (let cz = 0; cz < NC; cz++) for (let cx = 0; cx < NC; cx++) rebuildChunk(cx, cz);

/* ================================================================== */
/*  CLOUDS                                                             */
/* ================================================================== */
const clouds = [];
const cloudMat = new THREE.MeshLambertMaterial({ color: 0xf4f8ff, transparent: true, opacity: 0.86, emissive: 0x1a2438 });
const cloudGroup = new THREE.Group();
scene.add(cloudGroup);
{
  const rng = makeRng(77);
  const geo = new THREE.BoxGeometry(1, 1, 1);
  for (let i = 0; i < 18; i++) {
    const cloud = new THREE.Group();
    const puffs = 3 + Math.floor(rng() * 3);
    const baseW = 5 + rng() * 7;
    for (let p = 0; p < puffs; p++) {
      const m = new THREE.Mesh(geo, cloudMat);
      const w = baseW * (0.5 + rng() * 0.7);
      m.scale.set(w, 1.4 + rng() * 1.7, 3 + rng() * 5);
      m.position.set((rng() - 0.5) * baseW * 1.2, (rng() - 0.5) * 1.2, (rng() - 0.5) * 5);
      cloud.add(m);
    }
    const ang = rng() * Math.PI * 2;
    const rad = 38 + rng() * 80;
    cloud.position.set(Math.cos(ang) * rad, 33 + rng() * 14, Math.sin(ang) * rad);
    cloud.userData.speed = 0.6 + rng() * 1.5;
    cloudGroup.add(cloud);
    clouds.push(cloud);
  }
}

/* ================================================================== */
/*  SKY, SUN, MOON, STARS, LIGHTS                                      */
/* ================================================================== */
const skyGroup = new THREE.Group();
scene.add(skyGroup);

const skyUniforms = {
  uTop: { value: new THREE.Color(0x2f7fd8) },
  uHorizon: { value: new THREE.Color(0xc4e6ff) },
  uSunColor: { value: new THREE.Color(0xffdca8) },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uGlow: { value: 1 },
};
const skyMat = new THREE.ShaderMaterial({
  uniforms: skyUniforms,
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  vertexShader: /* glsl */`
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform vec3 uTop;
    uniform vec3 uHorizon;
    uniform vec3 uSunColor;
    uniform vec3 uSunDir;
    uniform float uGlow;
    varying vec3 vDir;
    void main() {
      vec3 dir = normalize(vDir);
      float h = clamp(dir.y, -1.0, 1.0);
      float t = pow(clamp(h, 0.0, 1.0), 0.52);
      vec3 col = mix(uHorizon, uTop, t);
      col = mix(col, uHorizon * 0.55, clamp(-h * 2.2, 0.0, 0.7));
      float sun = max(dot(dir, normalize(uSunDir)), 0.0);
      col += uSunColor * pow(sun, 36.0) * 0.7 * uGlow;
      col += uSunColor * pow(sun, 5.0) * 0.10 * uGlow;
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
});
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(500, 40, 24), skyMat);
skyDome.renderOrder = -10;
skyGroup.add(skyDome);

function makeGlowTexture(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.28, outer);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const sunGlowTex = makeGlowTexture('rgba(255,255,240,1)', 'rgba(255,190,110,0.55)');
const moonGlowTex = makeGlowTexture('rgba(240,248,255,0.95)', 'rgba(150,190,255,0.35)');

const sunMesh = new THREE.Mesh(
  new THREE.SphereGeometry(13, 20, 14),
  new THREE.MeshBasicMaterial({ color: 0xfff2c0, fog: false, toneMapped: false })
);
const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: sunGlowTex, color: 0xffd9a0, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
}));
sunGlow.scale.setScalar(130);
sunMesh.add(sunGlow);
skyGroup.add(sunMesh);

const moonMesh = new THREE.Mesh(
  new THREE.SphereGeometry(10, 20, 14),
  new THREE.MeshBasicMaterial({ color: 0xdde8ff, fog: false, toneMapped: false })
);
const moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: moonGlowTex, color: 0xaec8ff, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
}));
moonGlow.scale.setScalar(95);
moonMesh.add(moonGlow);
skyGroup.add(moonMesh);

const starCount = 1500;
const starGeo = new THREE.BufferGeometry();
{
  const pos = new Float32Array(starCount * 3);
  const rng = makeRng(9001);
  for (let i = 0; i < starCount; i++) {
    const u = rng() * Math.PI * 2;
    const v = Math.acos(rng() * 0.97 + 0.03);
    const r = 455;
    pos[i * 3] = Math.sin(v) * Math.cos(u) * r;
    pos[i * 3 + 1] = Math.cos(v) * r;
    pos[i * 3 + 2] = Math.sin(v) * Math.sin(u) * r;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
}
const starMat = new THREE.PointsMaterial({
  color: 0xf2f7ff, size: 2.2, sizeAttenuation: false,
  transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false,
});
const stars = new THREE.Points(starGeo, starMat);
skyGroup.add(stars);

const hemi = new THREE.HemisphereLight(0xbcd8f2, 0x33402c, 0.85);
scene.add(hemi);

const sunLight = new THREE.DirectionalLight(0xfff4dd, 2.3);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.left = -52;
sunLight.shadow.camera.right = 52;
sunLight.shadow.camera.top = 52;
sunLight.shadow.camera.bottom = -52;
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 260;
sunLight.shadow.bias = -0.0006;
sunLight.target.position.set(0, 12, 0);
scene.add(sunLight, sunLight.target);

const moonLight = new THREE.DirectionalLight(0x9fbcff, 0.0);
moonLight.castShadow = false;
scene.add(moonLight);

const nightFill = new THREE.AmbientLight(0x6d86b5, 0.0);
scene.add(nightFill);

/* ================================================================== */
/*  PLAYER / INPUT                                                     */
/* ================================================================== */
const player = {
  pos: new THREE.Vector3(0.5, 22, 12.5),
  vel: new THREE.Vector3(),
  onGround: false,
  height: 1.78,
  radius: 0.3,
  eye: 1.63,
};
let yaw = 0.08, pitch = -0.06;
let selected = 0;
let placedCount = 0;
let mode = 'title';
let paused = false;
let frozen = false;
let mouseLocked = false;
let started = false;
let mouseLeft = false, mouseRight = false;
let breakTimer = 0, placeTimer = 0;
let toastTimer = 0;

const keys = new Set();

function collidesAt(px, py, pz) {
  const r = player.radius;
  const x0 = Math.floor(px - r), x1 = Math.floor(px + r);
  const z0 = Math.floor(pz - r), z1 = Math.floor(pz + r);
  const y0 = Math.floor(py + 0.001), y1 = Math.floor(py + player.height - 0.001);
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (isSolid(getBlock(x, y, z))) return true;
      }
    }
  }
  return false;
}

function resetPlayer() {
  const sy = surfaceAt(0, 12);
  player.pos.set(0.5, sy + 1.02, 12.5);
  player.vel.set(0, 0, 0);
  player.onGround = true;
  yaw = 0.12;
  pitch = -0.08;
  camera.position.copy(player.pos).add(new THREE.Vector3(0, player.eye, 0));
  camera.rotation.set(pitch, yaw, 0);
}

function respawn() {
  resetPlayer();
  const flash = document.getElementById('void-flash');
  flash.style.opacity = '1';
  setTimeout(() => { flash.style.opacity = '0'; }, 520);
  toast('You fell into the void — respawned on the island');
}

function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function beep(freq, dur, type = 'sine', vol = 0.025) {
  try {
    if (!window.__skyAudio) window.__skyAudio = new (window.AudioContext || window.webkitAudioContext)();
    const ac = window.__skyAudio;
    if (ac.state === 'suspended') ac.resume();
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
    o.connect(g); g.connect(ac.destination);
    o.start(); o.stop(ac.currentTime + dur);
  } catch (e) { /* audio is optional */ }
}

/* ---------- particles ---------- */
const particles = [];
const particleGeo = new THREE.BoxGeometry(1, 1, 1);
const particleMats = {};
function particleMat(type) {
  if (!particleMats[type]) {
    particleMats[type] = new THREE.MeshBasicMaterial({ color: BLOCKS[type].color, toneMapped: false });
  }
  return particleMats[type];
}
function spawnParticles(x, y, z, type) {
  for (let i = 0; i < 9; i++) {
    const m = new THREE.Mesh(particleGeo, particleMat(type));
    const s = 0.07 + Math.random() * 0.1;
    m.scale.setScalar(s);
    m.position.set(x + 0.5 + (Math.random() - 0.5) * 0.7, y + 0.5 + (Math.random() - 0.5) * 0.7, z + 0.5 + (Math.random() - 0.5) * 0.7);
    scene.add(m);
    particles.push({
      mesh: m,
      vel: new THREE.Vector3((Math.random() - 0.5) * 2.6, 1.5 + Math.random() * 2.4, (Math.random() - 0.5) * 2.6),
      life: 0.65 + Math.random() * 0.45,
    });
  }
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.vel.y -= 16 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += dt * 6;
    p.mesh.rotation.y += dt * 4;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      particles.splice(i, 1);
    }
  }
}

/* ---------- block interaction ---------- */
const highlight = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.005, 1.005, 1.005)),
  new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, toneMapped: false })
);
highlight.visible = false;
scene.add(highlight);

function raycast(origin, dir, maxDist = 6) {
  let x = Math.floor(origin.x), y = Math.floor(origin.y), z = Math.floor(origin.z);
  const stepX = Math.sign(dir.x), stepY = Math.sign(dir.y), stepZ = Math.sign(dir.z);
  const tDeltaX = stepX !== 0 ? Math.abs(1 / dir.x) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(1 / dir.y) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dir.z) : Infinity;
  let tMaxX = stepX > 0 ? (x + 1 - origin.x) * tDeltaX : stepX < 0 ? (origin.x - x) * tDeltaX : Infinity;
  let tMaxY = stepY > 0 ? (y + 1 - origin.y) * tDeltaY : stepY < 0 ? (origin.y - y) * tDeltaY : Infinity;
  let tMaxZ = stepZ > 0 ? (z + 1 - origin.z) * tDeltaZ : stepZ < 0 ? (origin.z - z) * tDeltaZ : Infinity;
  const normal = [0, 0, 0];
  let guard = 0;
  while (guard++ < 64) {
    const type = getBlock(x, y, z);
    if (isSolid(type)) return { x, y, z, type, nx: normal[0], ny: normal[1], nz: normal[2] };
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      if (tMaxX > maxDist) break;
      x += stepX; tMaxX += tDeltaX; normal[0] = -stepX; normal[1] = 0; normal[2] = 0;
    } else if (tMaxY < tMaxZ) {
      if (tMaxY > maxDist) break;
      y += stepY; tMaxY += tDeltaY; normal[0] = 0; normal[1] = -stepY; normal[2] = 0;
    } else {
      if (tMaxZ > maxDist) break;
      z += stepZ; tMaxZ += tDeltaZ; normal[0] = 0; normal[1] = 0; normal[2] = -stepZ;
    }
    if (y < -4 || y > H + 4) break;
  }
  return null;
}

let target = null;
function updateTarget() {
  if (mode !== 'game' || paused) { highlight.visible = false; target = null; return; }
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  target = raycast(camera.position, dir, 6);
  if (target) {
    highlight.visible = true;
    highlight.position.set(target.x + 0.5, target.y + 0.5, target.z + 0.5);
  } else {
    highlight.visible = false;
  }
}

function breakBlock() {
  if (!target) return;
  const { x, y, z, type } = target;
  if (type === WATER) return;
  setBlockRaw(x, y, z, AIR);
  spawnParticles(x, y, z, type);
  markDirty(x, z);
  flushDirty();
  beep(type === STONE ? 190 : 320, 0.09, 'square', 0.018);
}

function placeBlock() {
  if (!target) return;
  const bx = target.x + target.nx, by = target.y + target.ny, bz = target.z + target.nz;
  if (by < 1 || by >= H - 1) return;
  const cur = getBlock(bx, by, bz);
  if (cur !== AIR && cur !== WATER) return;
  const type = HOTBAR[selected];
  const r = player.radius;
  const overlaps =
    bx + 1 > player.pos.x - r && bx < player.pos.x + r &&
    bz + 1 > player.pos.z - r && bz < player.pos.z + r &&
    by + 1 > player.pos.y && by < player.pos.y + player.height;
  if (overlaps) return;
  setBlockRaw(bx, by, bz, type);
  placedCount++;
  document.getElementById('placed-count').textContent = String(placedCount);
  markDirty(bx, bz);
  flushDirty();
  beep(520, 0.08, 'triangle', 0.02);
}

/* ================================================================== */
/*  GRAVITY GLITCH                                                     */
/* ================================================================== */
let timeOfDay = 0.30;
let dayCount = 1;
let glitchActive = false;
let glitchWarned = false;
let glitchTime = 0;
let shake = 0;
const floaters = [];
const floaterGeoCache = {};
const floaterMatCache = {};

function floaterGeometry(type) {
  if (floaterGeoCache[type]) return floaterGeoCache[type];
  const geo = new THREE.BoxGeometry(0.9, 0.9, 0.9);
  const uv = geo.attributes.uv;
  const faces = [BLOCKS[type].side, BLOCKS[type].side, BLOCKS[type].top, BLOCKS[type].bottom, BLOCKS[type].side, BLOCKS[type].side];
  for (let f = 0; f < 6; f++) {
    const tile = faces[f];
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      const u = uv.getX(i), v = uv.getY(i);
      const texU = (tile % ATLAS_COLS + u) / ATLAS_COLS;
      const texV = 1 - (Math.floor(tile / ATLAS_COLS) + (1 - v)) / ATLAS_COLS;
      uv.setXY(i, texU, texV);
    }
  }
  uv.needsUpdate = true;
  floaterGeoCache[type] = geo;
  return geo;
}
function floaterMaterial(type) {
  if (!floaterMatCache[type]) {
    floaterMatCache[type] = new THREE.MeshLambertMaterial({
      map: atlas, color: 0xffffff,
      emissive: BLOCKS[type].glow ? 0x4a3208 : 0x18202f,
    });
  }
  return floaterMatCache[type];
}

function startGlitch(centerX, centerZ, cap = 82) {
  const rng = makeRng(4242 + dayCount * 17);
  const candidates = [];
  const range = 22;
  for (let x = Math.floor(centerX) - range; x <= centerX + range; x++) {
    for (let z = Math.floor(centerZ) - range; z <= centerZ + range; z++) {
      if (Math.hypot(x - centerX, z - centerZ) > range) continue;
      let y = -1;
      for (let yy = H - 1; yy >= 1; yy--) {
        const t = getBlock(x, yy, z);
        if (isSolid(t)) { y = yy; break; }
      }
      if (y < 5) continue;
      const type = getBlock(x, y, z);
      if (![GRASS, DIRT, STONE, SAND].includes(type)) continue;
      if (getBlock(x, y + 1, z) !== AIR) continue;
      if (rng() < 0.26) candidates.push([x, y, z, type]);
    }
  }
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const chosen = candidates.slice(0, cap);
  for (const [x, y, z, type] of chosen) {
    setBlockRaw(x, y, z, AIR);
    markDirty(x, z);
    const mesh = new THREE.Mesh(floaterGeometry(type), floaterMaterial(type));
    mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    const home = new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5);
    floaters.push({
      mesh, home, x, y, z, type,
      speed: 0.7 + rng() * 1.5,
      phase: rng() * Math.PI * 2,
      spinX: (rng() - 0.5) * 1.4,
      spinZ: (rng() - 0.5) * 1.4,
      drift: (rng() - 0.5) * 0.7,
    });
  }
  flushDirty();
  glitchTime = 0;
}

function endGlitch() {
  for (const f of floaters) {
    scene.remove(f.mesh);
    f.mesh.geometry = null;
    if (getBlock(f.x, f.y, f.z) === AIR) {
      setBlockRaw(f.x, f.y, f.z, f.type);
      markDirty(f.x, f.z);
    }
  }
  floaters.length = 0;
  flushDirty();
}

function updateFloaters(dt) {
  glitchTime += dt;
  for (const f of floaters) {
    f.mesh.position.y += f.speed * dt;
    const wobble = Math.sin(glitchTime * 1.8 + f.phase);
    f.mesh.position.x = f.home.x + wobble * 0.4 + f.drift * glitchTime * 0.12;
    f.mesh.position.z = f.home.z + Math.cos(glitchTime * 1.4 + f.phase) * 0.4;
    f.mesh.rotation.x += f.spinX * dt;
    f.mesh.rotation.z += f.spinZ * dt;
  }
}

function setGlitchWarning(show, subText) {
  const el = document.getElementById('glitch-warning');
  if (show) {
    el.classList.remove('hidden');
    if (subText) document.getElementById('glitch-sub').textContent = subText;
  } else {
    el.classList.add('hidden');
  }
}

/* ================================================================== */
/*  HUD                                                                */
/* ================================================================== */
const hud = document.getElementById('hud');
const titleScreen = document.getElementById('title-screen');
const pauseScreen = document.getElementById('pause-screen');
const hotbarEl = document.getElementById('hotbar');
const itemLabel = document.getElementById('item-label');
const gravityFill = document.getElementById('gravity-fill');
const gravityState = document.getElementById('gravity-state');
const gravityHint = document.getElementById('gravity-hint');
const gravityPanel = document.getElementById('gravity-panel');

function blockIcon(type) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  const tile = type === GRASS ? BLOCKS[GRASS].side : BLOCKS[type].side;
  const sx = (tile % ATLAS_COLS) * TILE;
  const sy = Math.floor(tile / ATLAS_COLS) * TILE;
  g.drawImage(atlasCanvas, sx, sy, TILE, TILE, 0, 0, 64, 64);
  g.fillStyle = 'rgba(0,0,0,0.16)';
  g.fillRect(0, 48, 64, 16);
  return c;
}

function buildHotbar() {
  hotbarEl.innerHTML = '';
  HOTBAR.forEach((type, i) => {
    const slot = document.createElement('div');
    slot.className = 'slot' + (i === selected ? ' selected' : '');
    slot.dataset.index = String(i);
    slot.title = BLOCKS[type].name;
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(i + 1);
    slot.appendChild(num);
    slot.appendChild(blockIcon(type));
    hotbarEl.appendChild(slot);
  });
}
buildHotbar();

let labelTimer = 0;
function selectSlot(i) {
  selected = (i + HOTBAR.length) % HOTBAR.length;
  [...hotbarEl.children].forEach((el, idx) => el.classList.toggle('selected', idx === selected));
  itemLabel.textContent = BLOCKS[HOTBAR[selected]].name;
  itemLabel.classList.add('show');
  clearTimeout(labelTimer);
  labelTimer = setTimeout(() => itemLabel.classList.remove('show'), 1500);
}

function clockString(t) {
  const hours = (t * 24 + 6) % 24;
  const h = Math.floor(hours);
  const m = Math.floor((hours - h) * 60);
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

/* ================================================================== */
/*  TIME OF DAY / SKY UPDATE                                           */
/* ================================================================== */
const C = {
  dayTop: new THREE.Color(0x2f7fd8),
  dayHor: new THREE.Color(0xc9e7ff),
  nightTop: new THREE.Color(0x03060f),
  nightHor: new THREE.Color(0x121e36),
  duskTop: new THREE.Color(0x2b2150),
  duskHor: new THREE.Color(0xff8a5c),
  tmp1: new THREE.Color(),
  tmp2: new THREE.Color(),
};
const sunDir = new THREE.Vector3(0, 1, 0);
const moonDir = new THREE.Vector3(0, -1, 0);
const skyTop = new THREE.Color();
const skyHor = new THREE.Color();
const sunColor = new THREE.Color();

function updateSky(dt) {
  const theta = timeOfDay * Math.PI * 2;
  sunDir.set(Math.cos(theta), Math.sin(theta), Math.cos(theta) * 0.26).normalize();
  moonDir.copy(sunDir).multiplyScalar(-1);

  const sunY = sunDir.y;
  const day = smoothstep(-0.06, 0.28, sunY);
  const dusk = Math.exp(-Math.pow(sunY / 0.13, 2));

  skyTop.copy(C.nightTop).lerp(C.dayTop, day).lerp(C.duskTop, dusk * 0.82);
  skyHor.copy(C.nightHor).lerp(C.dayHor, day).lerp(C.duskHor, dusk * 0.85);
  sunColor.setHex(0xffd6a0).lerp(new THREE.Color(0xfff6e0), smoothstep(0.0, 0.4, sunY));

  skyUniforms.uTop.value.copy(skyTop);
  skyUniforms.uHorizon.value.copy(skyHor);
  skyUniforms.uSunColor.value.copy(sunColor);
  skyUniforms.uSunDir.value.copy(sunDir);
  skyUniforms.uGlow.value = clamp(day * 0.85 + dusk, 0, 1);

  if (scene.fog) scene.fog.color.copy(skyHor);
  renderer.setClearColor(skyHor, 1);

  sunMesh.position.copy(sunDir).multiplyScalar(430);
  moonMesh.position.copy(moonDir).multiplyScalar(430);
  sunMesh.visible = sunY > -0.12;
  moonMesh.visible = moonDir.y > -0.08;
  const sunGlowScale = 105 + dusk * 120;
  sunGlow.scale.setScalar(sunGlowScale);
  sunGlow.material.opacity = 0.55 + dusk * 0.45;
  moonGlow.material.opacity = 0.55;

  starMat.opacity = clamp((1 - day) * 1.1, 0, 1) * 0.95;
  stars.rotation.y += dt * 0.004;

  sunLight.position.copy(sunDir).multiplyScalar(120).add(sunLight.target.position);
  sunLight.intensity = Math.max(0, sunY + 0.03) * 2.5 * (0.72 + 0.28 * Math.max(0, sunY)) + dusk * 0.55;
  sunLight.color.copy(sunColor);
  sunLight.castShadow = sunY > 0.02;

  moonLight.position.copy(moonDir).multiplyScalar(120);
  moonLight.intensity = (1 - day) * 5.2 * smoothstep(-0.08, 0.28, moonDir.y);
  moonLight.color.setHex(0x9fbcff);
  nightFill.intensity = (1 - day) * 1.6;

  hemi.intensity = 0.3 + day * 0.95 + dusk * 0.55 + (1 - day) * (1 - dusk) * 0.4;
  hemi.color.copy(skyHor);
  hemi.groundColor.setHex(0x2b3326).lerp(new THREE.Color(0x121a2e), 1 - day);

  cloudMat.color.setHex(0xf4f8ff).lerp(new THREE.Color(0x30384f), 1 - day);
  cloudMat.emissive.setHex(0x1a2438).lerp(new THREE.Color(0x0a0e18), 1 - day);

  renderer.toneMappingExposure = 0.92 + day * 0.28 + dusk * 0.05 + (1 - day) * 0.38;
}

/* ================================================================== */
/*  GAME FLOW                                                          */
/* ================================================================== */
function startGame() {
  mode = 'game';
  frozen = false;
  paused = false;
  started = true;
  dayCount = 1;
  timeOfDay = 0.30;
  placedCount = 0;
  document.getElementById('placed-count').textContent = '0';
  glitchActive = false;
  glitchWarned = false;
  setGlitchWarning(false);
  titleScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  resetPlayer();
  buildHotbar();
  selectSlot(0);
  itemLabel.classList.remove('show');
  try { beep(660, 0.12, 'triangle', 0.03); } catch (e) {}
  if (canvas.requestPointerLock) {
    const p = canvas.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  }
}

function pauseGame() {
  if (mode !== 'game') return;
  paused = true;
  mouseLeft = mouseRight = false;
  pauseScreen.classList.remove('hidden');
  document.getElementById('pause-day').textContent = String(dayCount);
  document.getElementById('pause-placed').textContent = String(placedCount);
  document.getElementById('pause-clock').textContent = clockString(timeOfDay);
  if (document.pointerLockElement) document.exitPointerLock();
}

function resumeGame() {
  paused = false;
  pauseScreen.classList.add('hidden');
  if (canvas.requestPointerLock) {
    const p = canvas.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  }
}

function quitToTitle() {
  mode = 'title';
  paused = false;
  frozen = true;
  hud.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  titleScreen.classList.remove('hidden');
  setGlitchWarning(false);
  if (glitchActive) { endGlitch(); glitchActive = false; }
  highlight.visible = false;
  if (document.pointerLockElement) document.exitPointerLock();
}

/* ---------- input ---------- */
addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (mode === 'game' && !paused) pauseGame();
    return;
  }
  if (mode !== 'game' || paused) return;
  keys.add(e.code);
  if (e.code === 'Space') e.preventDefault();
  if (e.code.startsWith('Digit')) {
    const n = parseInt(e.code.slice(5), 10);
    if (n >= 1 && n <= HOTBAR.length) selectSlot(n - 1);
  }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

canvas.addEventListener('click', () => {
  if (mode === 'game' && !paused && !mouseLocked && canvas.requestPointerLock) {
    const p = canvas.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  }
});

document.addEventListener('pointerlockchange', () => {
  mouseLocked = document.pointerLockElement === canvas;
  if (mouseLocked) {
    paused = false;
    pauseScreen.classList.add('hidden');
  } else if (mode === 'game' && !paused && !frozen) {
    pauseGame();
  }
});

document.addEventListener('mousemove', (e) => {
  if (mode !== 'game' || paused) return;
  if (!mouseLocked) return;
  yaw -= e.movementX * 0.0022;
  pitch -= e.movementY * 0.0022;
  pitch = clamp(pitch, -1.52, 1.52);
});

document.addEventListener('mousedown', (e) => {
  if (mode !== 'game' || paused) return;
  if (e.button === 0) mouseLeft = true;
  if (e.button === 2) mouseRight = true;
});
document.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseLeft = false;
  if (e.button === 2) mouseRight = false;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('wheel', (e) => {
  if (mode !== 'game' || paused) return;
  e.preventDefault();
  selectSlot(selected + (e.deltaY > 0 ? 1 : -1));
}, { passive: false });

document.getElementById('play-btn').addEventListener('click', startGame);
document.getElementById('resume-btn').addEventListener('click', resumeGame);
document.getElementById('quit-btn').addEventListener('click', quitToTitle);

/* ================================================================== */
/*  PHYSICS                                                            */
/* ================================================================== */
const tmpDir = new THREE.Vector3();
const wish = new THREE.Vector3();

function updatePlayer(dt) {
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const speed = sprint ? 7.8 : 5.0;
  const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const r = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  wish.set(0, 0, 0);
  if (f || r) {
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    wish.x = -sin * f + cos * r;
    wish.z = -cos * f - sin * r;
    wish.normalize().multiplyScalar(speed);
  }
  const control = player.onGround ? 14 : glitchActive ? 3.5 : 4.2;
  const k = 1 - Math.exp(-control * dt);
  player.vel.x = lerp(player.vel.x, wish.x, k);
  player.vel.z = lerp(player.vel.z, wish.z, k);

  if (keys.has('Space') && player.onGround && !glitchActive) {
    player.vel.y = 8.4;
    player.onGround = false;
    beep(340, 0.06, 'sine', 0.012);
  }

  if (glitchActive) {
    player.vel.y -= 7.2 * dt; // negative gravity: drift upward
    player.vel.y = Math.min(player.vel.y, 5.2);
    player.vel.x += Math.sin(performance.now() * 0.0013) * 1.6 * dt;
  } else {
    player.vel.y -= 26 * dt;
  }
  player.vel.y = Math.max(player.vel.y, -42);

  let dx = player.vel.x * dt, dy = player.vel.y * dt, dz = player.vel.z * dt;
  const steps = Math.max(1, Math.ceil((Math.abs(dx) + Math.abs(dy) + Math.abs(dz)) / 0.14));
  const sx = dx / steps, sy = dy / steps, sz = dz / steps;
  player.onGround = false;
  const p = player.pos;

  for (let i = 0; i < steps; i++) {
    if (sx !== 0) {
      p.x += sx;
      if (collidesAt(p.x, p.y, p.z)) { p.x -= sx; player.vel.x = 0; }
    }
    if (sz !== 0) {
      p.z += sz;
      if (collidesAt(p.x, p.y, p.z)) { p.z -= sz; player.vel.z = 0; }
    }
    if (sy !== 0) {
      p.y += sy;
      if (collidesAt(p.x, p.y, p.z)) {
        p.y -= sy;
        if (sy < 0) player.onGround = true;
        player.vel.y = 0;
      }
    }
  }
  if (!player.onGround && collidesAt(p.x, p.y - 0.07, p.z)) player.onGround = true;

  if (p.y < -8) respawn();

  camera.position.set(p.x, p.y + player.eye, p.z);
  if (glitchActive) {
    shake = Math.max(shake, 0.02);
    camera.position.x += Math.sin(performance.now() * 0.021) * shake;
    camera.position.y += Math.sin(performance.now() * 0.017) * shake;
  }
  camera.rotation.set(pitch, yaw, 0);
}

/* ================================================================== */
/*  TIME / GLITCH LOGIC                                                */
/* ================================================================== */
const DAY_LENGTH = 210;

function updateClockAndGlitch(dt) {
  if (!frozen && !paused) {
    timeOfDay += dt / DAY_LENGTH;
    if (timeOfDay >= 1) {
      timeOfDay -= 1;
      dayCount++;
      document.getElementById('day-count').textContent = String(dayCount);
      toast('Day ' + dayCount + ' — the island drifts on');
    }
  }

  let charge = 0;
  let state = 'STABLE';
  let hint = 'Glitch expected at dusk';

  const t = timeOfDay;
  if (t > 0.44 && t < 0.5) {
    charge = smoothstep(0.38, 0.5, t);
    state = 'CHARGING';
    hint = 'Gravity unstable — dusk approaching';
    if (!glitchWarned && !frozen && mode === 'game') {
      glitchWarned = true;
      setGlitchWarning(true, 'GRAVITY SHIFT IMMINENT — HOLD ON TO SOMETHING');
    }
  } else if (t >= 0.5 && t < 0.565) {
    charge = 1;
    state = 'GLITCHING';
    hint = 'LOOSE BLOCKS FALLING UPWARD';
    if (!glitchActive && mode === 'game') {
      glitchActive = true;
      setGlitchWarning(true, 'LOOSE BLOCKS ARE RISING — MIND THE VOID');
      startGlitch(player.pos.x, player.pos.z, 82);
      toast('Gravity glitch! The island is shedding blocks');
      beep(120, 0.6, 'sawtooth', 0.03);
    }
  } else if (t >= 0.565 && t < 0.64) {
    charge = Math.max(0, 1 - (t - 0.565) / 0.075) * 0.7;
    state = 'DECAYING';
    hint = 'Gravity is settling';
  } else if (t >= 0.64) {
    charge = Math.max(0, 1 - (t - 0.64) / 0.1) * 0.4;
  } else {
    charge = Math.max(0, (t / 0.44)) * 0.12;
  }
  if (t < 0.4 && glitchWarned) glitchWarned = false;
  if (!(t >= 0.5 && t < 0.565) && glitchActive) {
    glitchActive = false;
    endGlitch();
    setGlitchWarning(false);
    toast('Gravity restored — for now');
  }

  gravityFill.style.width = Math.round(charge * 100) + '%';
  if (gravityState.textContent !== state) {
    gravityState.textContent = state;
    gravityState.className = state === 'GLITCHING' ? 'glitching' : state === 'CHARGING' ? 'charging' : '';
    gravityPanel.classList.toggle('glitching', state === 'GLITCHING');
  }
  gravityHint.textContent = hint;

  document.getElementById('clock').textContent = clockString(timeOfDay);
  if (mode === 'game' && !frozen) {
    const clockEl = document.getElementById('clock');
    clockEl.textContent = clockString(timeOfDay);
  }
}

/* ================================================================== */
/*  SCENE URL MODES                                                    */
/* ================================================================== */
const params = new URLSearchParams(location.search);
const sceneName = params.get('scene');

function setShotCamera(pos, look, fov = 58) {
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.position.set(pos[0], pos[1], pos[2]);
  camera.lookAt(look[0], look[1], look[2]);
}

function setupShot(which) {
  mode = 'shot';
  frozen = true;
  paused = false;
  hintShotBadge(which);
  titleScreen.classList.add('hidden');
  hud.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  highlight.visible = false;

  if (which === 'game') {
    timeOfDay = 0.225;
    setShotCamera([35, 33, 41], [0, 15, 0], 56);
    document.getElementById('glitch-warning').classList.add('hidden');
  } else if (which === 'dusk') {
    timeOfDay = 0.503;
    glitchActive = true;
    startGlitch(2, 2, 120);
    glitchTime = 0;
    updateFloaters(3.6);
    setShotCamera([31, 26, 37], [0, 19, 0], 58);
    setGlitchWarning(true, 'LOOSE BLOCKS ARE RISING — MIND THE VOID');
  } else if (which === 'night') {
    timeOfDay = 0.962;
    setShotCamera([34, 14, 43], [0, 23, 0], 60);
    document.getElementById('glitch-warning').classList.add('hidden');
  }
  updateSky(0);
}

function hintShotBadge(which) {
  const badge = document.createElement('div');
  badge.className = 'scene-badge';
  badge.textContent = which === 'game' ? 'Skyblock Gravity · midday' : which === 'dusk' ? 'Skyblock Gravity · gravity glitch' : 'Skyblock Gravity · nightfall';
  document.body.appendChild(badge);
}

/* ================================================================== */
/*  MAIN LOOP                                                          */
/* ================================================================== */
let last = performance.now();
let titleAngle = 0.7;
let hudClock = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  if (mode === 'title') {
    titleAngle += dt * 0.075;
    updateSky(dt);
    const rad = 48;
    camera.fov = 58;
    camera.updateProjectionMatrix();
    camera.position.set(Math.cos(titleAngle) * rad, 27 + Math.sin(titleAngle * 0.8) * 2.4, Math.sin(titleAngle) * rad);
    camera.lookAt(0, 14.5, 0);
    cloudGroup.children.forEach((c) => {
      c.position.x += c.userData.speed * dt;
      if (c.position.x > 130) c.position.x = -130;
    });
    updateParticles(dt);
    skyGroup.position.copy(camera.position);
    renderer.render(scene, camera);
    return;
  }

  if (mode === 'game') {
    if (!paused) {
      updatePlayer(dt);
      updateClockAndGlitch(dt);
      if (glitchActive) updateFloaters(dt);
      updateParticles(dt);
      updateTarget();
      breakTimer -= dt;
      placeTimer -= dt;
      if (mouseLeft && breakTimer <= 0) { breakBlock(); breakTimer = 0.2; }
      if (mouseRight && placeTimer <= 0) { placeBlock(); placeTimer = 0.22; }
      cloudGroup.children.forEach((c) => {
        c.position.x += c.userData.speed * dt;
        if (c.position.x > 130) c.position.x = -130;
      });
    }
    updateSky(0);
    skyGroup.position.copy(camera.position);
    renderer.render(scene, camera);
    return;
  }

  // screenshot modes: everything frozen, but keep stars twinkling subtle
  updateSky(0);
  skyGroup.position.copy(camera.position);
  renderer.render(scene, camera);
}

/* ================================================================== */
/*  BOOT                                                               */
/* ================================================================== */
addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

resetPlayer();
updateSky(0);
document.getElementById('placed-count').textContent = '0';
selectSlot(0);
itemLabel.classList.remove('show');

if (sceneName === 'game' || sceneName === 'dusk' || sceneName === 'night') {
  setupShot(sceneName);
} else {
  mode = 'title';
  hud.classList.add('hidden');
  titleScreen.classList.remove('hidden');
  if (sceneName === 'title') {
    // keep the live title backdrop; nothing else to do
  }
}

requestAnimationFrame(frame);
