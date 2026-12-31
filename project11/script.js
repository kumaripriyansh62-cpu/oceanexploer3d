/* =========================================================
   OCEAN EXPLORER 3D — Complete Three.js Underwater Game
   ========================================================= */

// --- Global State ---
const WORLD_RADIUS = 190;
const SURFACE_Y = 38;
const FLOOR_BASE = -24;

let scene, camera, renderer, clock;
let diverGroup, leftArm, rightArm, leftLeg, rightLeg, tankMesh;
let isPlaying = false, isPaused = false, isGameOver = false;
let pointerLocked = false;
let audioEnabled = true;
let audioCtx = null, ambientGain = null;

// Player Stats
const player = {
  pos: new THREE.Vector3(0, 8, 28),
  vel: new THREE.Vector3(),
  yaw: Math.PI,      // Facing -Z initially
  pitch: -0.15,
  health: 100,
  oxygen: 100,
  treasures: 0,
  inventory: {
    'Gold Chest': { icon: '🧰', count: 0 },
    'Ancient Relic': { icon: '🏺', count: 0 },
    'Pearl Shell': { icon: '🦪', count: 0 },
    'Sunken Coin': { icon: '🪙', count: 0 },
    'Deep Crystal': { icon: '💎', count: 0 },
    'Air Tank': { icon: '🫧', count: 0 }
  },
  discoveredZones: new Set(),
  currentZone: 'CORAL REEF'
};

// Camera Follow Settings
const camYawPitch = { yaw: Math.PI, pitch: 0.18 };
const camCurrentPos = new THREE.Vector3(0, 12, 42);
const camLookTarget = new THREE.Vector3();

// Input State
const keys = {};

// World Collections
const colliders = [];          // { x, y, z, r }
const treasures = [];          // { mesh, type, value, collected, pos }
const airBubbles = [];         // { mesh, pos, collected, respawn }
const creatures = [];          // Fish, Sharks, Turtles, Dolphins, Whales
const kelpBlades = [];
const particleSystems = {};
const zoneMarkers = [
  { name: 'CORAL REEF', x: 0, z: 0, r: 58, color: '#14b8a6' },
  { name: 'SUNKEN SHIPWRECK', x: 68, z: -48, r: 42, color: '#f59e0b' },
  { name: 'MYSTERIOUS CAVE', x: -75, z: -55, r: 45, color: '#a855f7' },
  { name: 'WHALE ABYSS', x: 0, z: -115, r: 55, color: '#38bdf8' }
];

const missions = [
  { id: 'zones', text: 'Discover Ocean Zones', progress: 0, target: 4, done: false },
  { id: 'treasures', text: 'Collect Treasures', progress: 0, target: 5, done: false },
  { id: 'ship', text: 'Explore Sunken Ship', progress: 0, target: 1, done: false },
  { id: 'cave', text: 'Enter Mysterious Cave', progress: 0, target: 1, done: false }
];

let nearestInteractable = null;
let toastTimer = null;

// --- DOM References ---
const container = document.getElementById('game-container');
const mainMenu = document.getElementById('main-menu');
const pauseMenu = document.getElementById('pause-menu');
const gameoverMenu = document.getElementById('gameover-menu');
const hud = document.getElementById('hud');
const depthOverlay = document.getElementById('depth-overlay');
const healthBar = document.getElementById('health-bar');
const healthVal = document.getElementById('health-val');
const oxygenBar = document.getElementById('oxygen-bar');
const oxygenVal = document.getElementById('oxygen-val');
const depthVal = document.getElementById('depth-val');
const treasureVal = document.getElementById('treasure-val');
const zoneBanner = document.getElementById('zone-banner');
const compassStrip = document.getElementById('compass-strip');
const missionList = document.getElementById('mission-list');
const interactPrompt = document.getElementById('interact-prompt');
const interactText = document.getElementById('interact-text');
const toastEl = document.getElementById('toast-notification');
const invPanel = document.getElementById('inventory-panel');
const invGrid = document.getElementById('inventory-grid');
const minimapCanvas = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvas.getContext('2d');
const pointerHint = document.getElementById('pointer-hint');

// --- Terrain Height Function ---
function getFloorHeight(x, z) {
  const ridge = Math.sin(x * 0.04) * Math.cos(z * 0.04) * 5.5;
  const hills = Math.sin(x * 0.015 + 1.2) * 7.5 + Math.cos(z * 0.018) * 6.5;
  const distCenter = Math.hypot(x, z);
  const basin = distCenter > 90 ? -((distCenter - 90) * 0.14) : 0;
  return FLOOR_BASE + ridge + hills * 0.55 + basin;
}

// --- Web Audio API Synthesizer ---
function initAudio() {
  if (audioCtx) return;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  audioCtx = new AudioContext();

  // Underwater Ambient Drone (filtered pink-ish noise)
  const bufferSize = audioCtx.sampleRate * 2;
  const noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
  const output = noiseBuffer.getChannelData(0);
  let lastOut = 0;
  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    output[i] = (lastOut + 0.02 * white) / 1.02;
    lastOut = output[i];
    output[i] *= 2.5;
  }
  const noise = audioCtx.createBufferSource();
  noise.buffer = noiseBuffer;
  noise.loop = true;

  const filter = audioCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 180;

  ambientGain = audioCtx.createGain();
  ambientGain.gain.value = audioEnabled ? 0.22 : 0;

  noise.connect(filter);
  filter.connect(ambientGain);
  ambientGain.connect(audioCtx.destination);
  noise.start();
}

function playBubbleSound() {
  if (!audioEnabled || !audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  const startF = 260 + Math.random() * 200;
  osc.frequency.setValueAtTime(startF, audioCtx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(startF * 2.2, audioCtx.currentTime + 0.12);
  gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.14);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + 0.15);
}

function playCollectSound() {
  if (!audioEnabled || !audioCtx) return;
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, i) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    const t = audioCtx.currentTime + i * 0.06;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.11, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.24);
  });
}

function playWhaleSound() {
  if (!audioEnabled || !audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  const t = audioCtx.currentTime;
  osc.frequency.setValueAtTime(140, t);
  osc.frequency.exponentialRampToValueAtTime(220, t + 0.6);
  osc.frequency.exponentialRampToValueAtTime(110, t + 1.8);
  gain.gain.setValueAtTime(0.001, t);
  gain.gain.linearRampToValueAtTime(0.055, t + 0.4);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 2.0);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + 2.1);
}

// --- Three.js Scene Setup ---
function initScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x042b49);
  scene.fog = new THREE.FogExp2(0x042b49, 0.0115);

  camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.2, 420);
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  clock = new THREE.Clock();

  // Lighting
  const hemiLight = new THREE.HemisphereLight(0x67e8f9, 0x082f49, 1.1);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xe0f2fe, 1.25);
  sunLight.position.set(45, 95, 35);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 260;
  const d = 120;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  scene.add(sunLight);

  buildWaterSurface();
  buildSunRays();
  buildOceanFloor();
  buildDiver();
  buildCoralReefs();
  buildKelpForest();
  buildSunkenShip(68, -48);
  buildUnderwaterCave(-75, -55);
  buildTreasuresAndAir();
  buildCreatures();
  buildParticles();

  window.addEventListener('resize', onWindowResize);
}

// --- Water Surface & Sunlight Rays ---
function buildWaterSurface() {
  const geo = new THREE.PlaneGeometry(WORLD_RADIUS * 2.5, WORLD_RADIUS * 2.5, 24, 24);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide
  });
  const surface = new THREE.Mesh(geo, mat);
  surface.rotation.x = Math.PI / 2;
  surface.position.y = SURFACE_Y;
  scene.add(surface);
}

function buildSunRays() {
  const rayMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.075,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  for (let i = 0; i < 18; i++) {
    const h = 65 + Math.random() * 25;
    const rTop = 2.5 + Math.random() * 3;
    const rBot = 10 + Math.random() * 12;
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, 8, 1, true);
    const ray = new THREE.Mesh(geo, rayMat);
    ray.position.set(
      (Math.random() - 0.5) * 200,
      SURFACE_Y - h / 2 + 2,
      (Math.random() - 0.5) * 200 - 20
    );
    ray.rotation.z = (Math.random() - 0.5) * 0.22;
    ray.rotation.x = (Math.random() - 0.5) * 0.15;
    scene.add(ray);
  }
}

// --- Ocean Floor & Underwater Mountains ---
function buildOceanFloor() {
  const size = WORLD_RADIUS * 2.3;
  const segments = 72;
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.attributes.position;
  const colors = [];
  const color = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = getFloorHeight(x, z);
    posAttr.setY(i, y);

    // Sandy reef to dark deep sea floor coloring
    const t = THREE.MathUtils.clamp((y + 34) / 28, 0, 1);
    color.setRGB(0.08 + t * 0.28, 0.22 + t * 0.24, 0.26 + t * 0.12);
    colors.push(color.r, color.g, color.b);
  }

  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.05
  });
  const floor = new THREE.Mesh(geo, mat);
  floor.receiveShadow = true;
  scene.add(floor);

  // Outer underwater rock pillars / mountains
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9 });
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const dist = 140 + Math.random() * 40;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    const h = 28 + Math.random() * 34;
    const r = 14 + Math.random() * 14;
    const rock = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), rockMat);
    rock.position.set(x, getFloorHeight(x, z) + h / 2 - 4, z);
    rock.rotation.y = Math.random() * Math.PI;
    scene.add(rock);
    colliders.push({ x, y: rock.position.y, z, r: r * 0.72 });
  }
}

// --- 3D Diver Character ---
function buildDiver() {
  diverGroup = new THREE.Group();

  const suitMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x007799, emissiveIntensity: 0.35 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c27d });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.35, metalness: 0.3 });

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.35, 0.55), suitMat);
  torso.castShadow = true;
  diverGroup.add(torso);

  // Chest Stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.22, 0.58), accentMat);
  stripe.position.y = 0.2;
  diverGroup.add(stripe);

  // Head & Mask
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 16), skinMat);
  head.position.y = 0.98;
  diverGroup.add(head);

  const mask = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.28, 0.28), accentMat);
  mask.position.set(0, 1.0, -0.26);
  diverGroup.add(mask);

  // Oxygen Tank
  tankMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.95, 12), yellowMat);
  tankMesh.position.set(0, 0.15, 0.4);
  diverGroup.add(tankMesh);

  // Flashlight glow on diver's mask
  const headlamp = new THREE.SpotLight(0xbae6fd, 0.95, 45, Math.PI / 5, 0.6);
  headlamp.position.set(0, 1.0, -0.3);
  headlamp.target.position.set(0, 0.4, -14);
  diverGroup.add(headlamp);
  diverGroup.add(headlamp.target);

  // Arms
  const armGeo = new THREE.BoxGeometry(0.28, 0.9, 0.28);
  leftArm = new THREE.Mesh(armGeo, suitMat);
  leftArm.position.set(-0.66, 0.15, 0);
  rightArm = new THREE.Mesh(armGeo, suitMat);
  rightArm.position.set(0.66, 0.15, 0);
  diverGroup.add(leftArm, rightArm);

  // Legs + Flippers
  const legGeo = new THREE.BoxGeometry(0.34, 0.95, 0.34);
  leftLeg = new THREE.Mesh(legGeo, suitMat);
  leftLeg.position.set(-0.26, -1.05, 0);
  rightLeg = new THREE.Mesh(legGeo, suitMat);
  rightLeg.position.set(0.26, -1.05, 0);

  const flipperGeo = new THREE.BoxGeometry(0.36, 0.1, 0.72);
  const finL = new THREE.Mesh(flipperGeo, yellowMat);
  finL.position.set(0, -0.48, 0.18);
  const finR = new THREE.Mesh(flipperGeo, yellowMat);
  finR.position.set(0, -0.48, 0.18);
  leftLeg.add(finL);
  rightLeg.add(finR);
  diverGroup.add(leftLeg, rightLeg);

  diverGroup.position.copy(player.pos);
  scene.add(diverGroup);
}

// --- Coral Reefs ---
function buildCoralReefs() {
  const palette = [0xf43f5e, 0xfb923c, 0xfacc15, 0xa855f7, 0xec4899, 0x2dd4bf];
  for (let i = 0; i < 65; i++) {
    const x = (Math.random() - 0.5) * 140;
    const z = (Math.random() - 0.5) * 140;
    if (Math.hypot(x - 68, z + 48) < 22 || Math.hypot(x + 75, z + 55) < 24) continue;
    const y = getFloorHeight(x, z);
    const col = palette[Math.floor(Math.random() * palette.length)];
    const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.7 });

    const group = new THREE.Group();
    const branches = 3 + Math.floor(Math.random() * 4);
    for (let b = 0; b < branches; b++) {
      const h = 1.6 + Math.random() * 3.4;
      const r = 0.25 + Math.random() * 0.45;
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r, h, 7), mat);
      branch.position.set((Math.random() - 0.5) * 1.4, h / 2, (Math.random() - 0.5) * 1.4);
      branch.rotation.z = (Math.random() - 0.5) * 0.5;
      branch.castShadow = true;
      group.add(branch);
    }
    group.position.set(x, y - 0.3, z);
    scene.add(group);
  }
}

// --- Kelp Forest ---
function buildKelpForest() {
  const mat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85, side: THREE.DoubleSide });
  for (let i = 0; i < 70; i++) {
    const x = (Math.random() - 0.5) * 190;
    const z = (Math.random() - 0.5) * 190 - 15;
    const y = getFloorHeight(x, z);
    const h = 6 + Math.random() * 14;
    const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.9, h), mat);
    blade.position.set(x, y + h / 2, z);
    blade.rotation.y = Math.random() * Math.PI;
    scene.add(blade);
    kelpBlades.push({ mesh: blade, phase: Math.random() * Math.PI * 2 });
  }
}

// --- Sunken Shipwreck ---
function buildSunkenShip(x, z) {
  const y = getFloorHeight(x, z);
  const ship = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.9 });
  const darkWood = new THREE.MeshStandardMaterial({ color: 0x3b2314, roughness: 0.95 });

  // Hull
  const hull = new THREE.Mesh(new THREE.BoxGeometry(10, 6.5, 28), woodMat);
  hull.position.y = 3.2;
  hull.castShadow = true;
  hull.receiveShadow = true;
  ship.add(hull);

  // Bow
  const bow = new THREE.Mesh(new THREE.ConeGeometry(6.5, 11, 4), woodMat);
  bow.rotation.x = -Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 3.8, -17.5);
  ship.add(bow);

  // Cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(9.2, 5.2, 9), darkWood);
  cabin.position.set(0, 8.2, 8.5);
  ship.add(cabin);

  // Broken Mast
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 22, 8), darkWood);
  mast.position.set(0, 14, -2);
  mast.rotation.z = 0.22;
  ship.add(mast);

  const crossBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 12, 8), darkWood);
  crossBeam.rotation.z = Math.PI / 2;
  crossBeam.position.set(-1.6, 17, -2);
  ship.add(crossBeam);

  ship.position.set(x, y - 0.8, z);
  ship.rotation.y = -0.55;
  ship.rotation.z = 0.14;
  scene.add(ship);

  colliders.push({ x, y: y + 4, z, r: 9 });
}

// --- Mysterious Underwater Cave ---
function buildUnderwaterCave(x, z) {
  const y = getFloorHeight(x, z);
  const caveMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.95 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xc084fc });

  const arch = new THREE.Mesh(new THREE.TorusGeometry(15, 6.2, 10, 20, Math.PI), caveMat);
  arch.position.set(x, y - 1, z);
  arch.rotation.y = 0.6;
  scene.add(arch);

  const archBack = new THREE.Mesh(new THREE.TorusGeometry(12, 5.5, 10, 18, Math.PI), caveMat);
  archBack.position.set(x - 7, y - 1, z - 10);
  archBack.rotation.y = 0.6;
  scene.add(archBack);

  // Glowing Crystals inside Cave
  for (let i = 0; i < 10; i++) {
    const crys = new THREE.Mesh(new THREE.OctahedronGeometry(1.1 + Math.random() * 0.9), glowMat);
    crys.position.set(
      x - 3 + (Math.random() - 0.5) * 14,
      y + 1.5 + Math.random() * 4,
      z - 5 + (Math.random() - 0.5) * 14
    );
    scene.add(crys);
  }
}

// --- Treasures & Oxygen Bubbles ---
function buildTreasuresAndAir() {
  const items = [
    { name: 'Gold Chest', x: 18, z: -12, val: 250, color: 0xfbbf24 },
    { name: 'Ancient Relic', x: -26, z: 14, val: 300, color: 0x2dd4bf },
    { name: 'Pearl Shell', x: 34, z: 18, val: 150, color: 0xf472b6 },
    { name: 'Sunken Coin', x: 64, z: -42, val: 200, color: 0xfacc15 },
    { name: 'Gold Chest', x: 75, z: -56, val: 500, color: 0xf59e0b },
    { name: 'Deep Crystal', x: -75, z: -58, val: 600, color: 0xc084fc },
    { name: 'Ancient Relic', x: -65, z: -46, val: 350, color: 0x38bdf8 },
    { name: 'Deep Crystal', x: 4, z: -110, val: 750, color: 0xa855f7 },
    { name: 'Pearl Shell', x: -18, z: -72, val: 200, color: 0xf472b6 }
  ];

  items.forEach(it => {
    const y = getFloorHeight(it.x, it.z) + 1.4;
    const mat = new THREE.MeshStandardMaterial({
      color: it.color,
      emissive: it.color,
      emissiveIntensity: 0.45,
      metalness: 0.6,
      roughness: 0.25
    });
    const mesh = new THREE.Mesh(
      it.name === 'Gold Chest' ? new THREE.BoxGeometry(2.2, 1.5, 1.4) : new THREE.OctahedronGeometry(1.15),
      mat
    );
    mesh.position.set(it.x, y, it.z);
    scene.add(mesh);

    treasures.push({ mesh, name: it.name, value: it.val, collected: false, pos: mesh.position });
  });

  // Air Bubble Refill Clusters
  const bubbleMat = new THREE.MeshBasicMaterial({
    color: 0x67e8f9,
    transparent: true,
    opacity: 0.6
  });
  for (let i = 0; i < 16; i++) {
    const x = (Math.random() - 0.5) * 165;
    const z = (Math.random() - 0.5) * 165 - 20;
    const y = getFloorHeight(x, z) + 3.5 + Math.random() * 14;
    const b = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 12), bubbleMat);
    b.position.set(x, y, z);
    scene.add(b);
    airBubbles.push({ mesh: b, pos: b.position, collected: false, respawn: 0 });
  }
}

// --- Sea Creatures (Fish, Sharks, Turtles, Dolphins, Whales) ---
function createCreatureMesh(type, color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });

  if (type === 'whale') {
    const body = new THREE.Mesh(new THREE.SphereGeometry(4.5, 14, 12), mat);
    body.scale.set(1, 0.75, 2.8);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(9, 0.6, 3.5), mat);
    tail.position.z = -12.5;
    g.add(body, tail);
  } else if (type === 'shark') {
    const body = new THREE.Mesh(new THREE.ConeGeometry(1.1, 6.2, 8), mat);
    body.rotation.x = Math.PI / 2;
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.8, 4), mat);
    fin.position.set(0, 1.1, 0);
    g.add(body, fin);
  } else if (type === 'dolphin') {
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.75, 4.4, 8), mat);
    body.rotation.x = Math.PI / 2;
    const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.35, 1.2, 6), mat);
    snout.rotation.x = Math.PI / 2;
    snout.position.z = 2.4;
    g.add(body, snout);
  } else if (type === 'turtle') {
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), mat);
    shell.scale.set(1, 0.45, 1.25);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 8), new THREE.MeshStandardMaterial({ color: 0x4d7c0f }));
    head.position.z = 1.4;
    g.add(shell, head);
  } else {
    // Tropical Fish
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), mat);
    body.scale.set(0.4, 0.9, 1.5);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.55, 4), mat);
    tail.rotation.x = -Math.PI / 2;
    tail.position.z = -0.7;
    g.add(body, tail);
  }
  return g;
}

function buildCreatures() {
  // Tropical Fish Schools
  const fishColors = [0xfacc15, 0xf97316, 0x38bdf8, 0xf43f5e, 0x4ade80];
  for (let i = 0; i < 42; i++) {
    const mesh = createCreatureMesh('fish', fishColors[i % fishColors.length]);
    const angle = Math.random() * Math.PI * 2;
    const r = 14 + Math.random() * 65;
    mesh.position.set(Math.cos(angle) * r, -6 + Math.random() * 28, Math.sin(angle) * r);
    scene.add(mesh);
    creatures.push({ type: 'fish', mesh, speed: 4.5 + Math.random() * 3, center: new THREE.Vector3(0, mesh.position.y, 0), radius: r, angle, dir: 1 });
  }

  // Turtles
  for (let i = 0; i < 6; i++) {
    const mesh = createCreatureMesh('turtle', 0x3f6212);
    const angle = (i / 6) * Math.PI * 2;
    const r = 28 + i * 8;
    mesh.position.set(Math.cos(angle) * r, -4 + Math.random() * 14, Math.sin(angle) * r);
    scene.add(mesh);
    creatures.push({ type: 'turtle', mesh, speed: 2.2, center: new THREE.Vector3(0, mesh.position.y, 0), radius: r, angle, dir: 1 });
  }

  // Dolphins
  for (let i = 0; i < 5; i++) {
    const mesh = createCreatureMesh('dolphin', 0x7dd3fc);
    const angle = (i / 5) * Math.PI * 2;
    const r = 55;
    mesh.position.set(Math.cos(angle) * r, 14 + Math.random() * 8, Math.sin(angle) * r - 20);
    scene.add(mesh);
    creatures.push({ type: 'dolphin', mesh, speed: 7.2, center: new THREE.Vector3(0, 16, -20), radius: r, angle, dir: -1 });
  }

  // Sharks (Patrol Wreck & Deep Zone - deal damage if too close)
  for (let i = 0; i < 4; i++) {
    const mesh = createCreatureMesh('shark', 0x64748b);
    const cx = i < 2 ? 68 : -10;
    const cz = i < 2 ? -48 : -105;
    const angle = i * Math.PI;
    const r = 28;
    mesh.position.set(cx + Math.cos(angle) * r, -2 + i * 2, cz + Math.sin(angle) * r);
    scene.add(mesh);
    creatures.push({ type: 'shark', mesh, speed: 6.5, center: new THREE.Vector3(cx, mesh.position.y, cz), radius: r, angle, dir: 1 });
  }

  // Giant Whale in Whale Abyss
  const whaleMesh = createCreatureMesh('whale', 0x1e3a8a);
  whaleMesh.position.set(0, 6, -115);
  scene.add(whaleMesh);
  creatures.push({ type: 'whale', mesh: whaleMesh, speed: 3.2, center: new THREE.Vector3(0, 6, -115), radius: 38, angle: 0, dir: 1 });
}

// --- Floating Particles & Bubbles ---
function buildParticles() {
  const count = 650;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 260;
    positions[i * 3 + 1] = -28 + Math.random() * 64;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 260 - 20;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xe0f2fe,
    size: 0.48,
    transparent: true,
    opacity: 0.55
  });
  const points = new THREE.Points(geo, mat);
  scene.add(points);
  particleSystems.bubbles = points;
}

// --- UI Helpers ---
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2800);
}

function updateMissionUI() {
  missionList.innerHTML = '';
  missions.forEach(m => {
    const li = document.createElement('li');
    li.className = m.done ? 'done' : '';
    li.innerHTML = `<span>${m.done ? '✓' : '○'} ${m.text}</span><strong>${m.progress}/${m.target}</strong>`;
    missionList.appendChild(li);
  });
}

function updateInventoryUI() {
  invGrid.innerHTML = '';
  Object.entries(player.inventory).forEach(([name, data]) => {
    const slot = document.createElement('div');
    slot.className = 'inv-slot';
    slot.innerHTML = `<div class="inv-icon">${data.icon}</div><div class="inv-name">${name}</div><div class="inv-count">x${data.count}</div>`;
    invGrid.appendChild(slot);
  });
}

// --- Input & Buttons ---
function bindEvents() {
  document.getElementById('btn-start').addEventListener('click', startGame);
  document.getElementById('btn-controls').addEventListener('click', () => {
    document.getElementById('controls-panel').classList.toggle('hidden');
  });
  document.getElementById('btn-resume').addEventListener('click', togglePause);
  document.getElementById('btn-restart').addEventListener('click', resetGame);
  document.getElementById('btn-retry').addEventListener('click', resetGame);
  document.getElementById('btn-main-menu').addEventListener('click', () => {
    isPlaying = false;
    isPaused = false;
    pauseMenu.classList.remove('active');
    hud.classList.add('hidden');
    mainMenu.classList.add('active');
    document.exitPointerLock?.();
  });
  document.getElementById('btn-toggle-audio').addEventListener('click', e => {
    audioEnabled = !audioEnabled;
    if (ambientGain) ambientGain.gain.value = audioEnabled ? 0.22 : 0;
    e.target.textContent = `SOUND: ${audioEnabled ? 'ON' : 'OFF'}`;
  });
  document.getElementById('btn-pause').addEventListener('click', togglePause);
  document.getElementById('btn-inventory').addEventListener('click', () => {
    invPanel.classList.toggle('hidden');
    updateInventoryUI();
  });
  document.getElementById('btn-close-inv').addEventListener('click', () => invPanel.classList.add('hidden'));

  window.addEventListener('keydown', e => {
    keys[e.code] = true;
    if (!isPlaying || isGameOver) return;
    if (e.code === 'Escape') togglePause();
    if (e.code === 'KeyI') {
      invPanel.classList.toggle('hidden');
      updateInventoryUI();
    }
    if (e.code === 'KeyE') tryInteract();
  });
  window.addEventListener('keyup', e => { keys[e.code] = false; });

  renderer.domElement.addEventListener('click', () => {
    if (isPlaying && !isPaused && !isGameOver && invPanel.classList.contains('hidden')) {
      renderer.domElement.requestPointerLock?.();
    }
  });

  document.addEventListener('pointerlockchange', () => {
    pointerLocked = (document.pointerLockElement === renderer.domElement);
    pointerHint.style.display = pointerLocked ? 'none' : 'block';
  });

  document.addEventListener('mousemove', e => {
    if (!isPlaying || isPaused || !pointerLocked) return;
    camYawPitch.yaw -= e.movementX * 0.0028;
    camYawPitch.pitch = THREE.MathUtils.clamp(camYawPitch.pitch + e.movementY * 0.0022, -0.55, 0.85);
  });
}

function startGame() {
  initAudio();
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  mainMenu.classList.remove('active');
  hud.classList.remove('hidden');
  isPlaying = true;
  isPaused = false;
  isGameOver = false;
  updateMissionUI();
  updateInventoryUI();
  showToast('Welcome to Ocean Explorer 3D!');
  setTimeout(playWhaleSound, 1800);
}

function togglePause() {
  if (!isPlaying || isGameOver) return;
  isPaused = !isPaused;
  pauseMenu.classList.toggle('active', isPaused);
  if (isPaused) document.exitPointerLock?.();
}

function resetGame() {
  player.pos.set(0, 8, 28);
  player.vel.set(0, 0, 0);
  player.health = 100;
  player.oxygen = 100;
  player.treasures = 0;
  player.discoveredZones.clear();
  Object.values(player.inventory).forEach(it => it.count = 0);

  treasures.forEach(t => { t.collected = false; t.mesh.visible = true; });
  airBubbles.forEach(b => { b.collected = false; b.mesh.visible = true; b.respawn = 0; });
  missions.forEach(m => { m.progress = 0; m.done = false; });

  isGameOver = false;
  isPaused = false;
  isPlaying = true;
  gameoverMenu.classList.remove('active');
  pauseMenu.classList.remove('active');
  hud.classList.remove('hidden');
  updateMissionUI();
  updateInventoryUI();
}

function triggerGameOver(title, msg) {
  isGameOver = true;
  document.exitPointerLock?.();
  document.getElementById('gameover-title').textContent = title;
  document.getElementById('gameover-msg').textContent = msg;
  document.getElementById('go-treasures').textContent = player.treasures;
  document.getElementById('go-zones').textContent = `${player.discoveredZones.size}/4`;
  document.getElementById('go-missions').textContent = `${missions.filter(m => m.done).length}/4`;
  gameoverMenu.classList.add('active');
}

function tryInteract() {
  if (!nearestInteractable) return;
  const item = nearestInteractable;
  item.collected = true;
  item.mesh.visible = false;
  player.treasures += item.value;
  if (player.inventory[item.name]) player.inventory[item.name].count++;
  playCollectSound();
  showToast(`Collected ${item.name} (+${item.value})`);

  const tm = missions.find(m => m.id === 'treasures');
  if (tm && !tm.done) {
    tm.progress = Math.min(tm.target, tm.progress + 1);
    if (tm.progress >= tm.target) {
      tm.done = true;
      showToast('Mission Complete: Collect Treasures!');
    }
  }
  updateMissionUI();
  updateInventoryUI();
}

// --- Main Update Loop ---
function update(dt) {
  const t = clock.elapsedTime;

  // Kelp sway animation
  kelpBlades.forEach(k => {
    k.mesh.rotation.z = Math.sin(t * 1.4 + k.phase) * 0.16;
  });

  // Floating particle drift
  if (particleSystems.bubbles) {
    const pos = particleSystems.bubbles.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) + dt * 1.1;
      if (y > SURFACE_Y) y = -26;
      pos.setY(i, y);
    }
    pos.needsUpdate = true;
  }

  // Creatures movement & shark collision
  creatures.forEach(c => {
    c.angle += (c.speed / c.radius) * dt * c.dir;
    const x = c.center.x + Math.cos(c.angle) * c.radius;
    const z = c.center.z + Math.sin(c.angle) * c.radius;
    const y = c.center.y + Math.sin(t * 1.2 + c.angle) * (c.type === 'whale' ? 1.5 : 0.8);
    const prevX = c.mesh.position.x, prevZ = c.mesh.position.z;
    c.mesh.position.set(x, y, z);
    c.mesh.lookAt(x + (x - prevX), y, z + (z - prevZ));

    if (isPlaying && !isPaused && !isGameOver && c.type === 'shark') {
      if (c.mesh.position.distanceTo(player.pos) < 4.5) {
        player.health = Math.max(0, player.health - 22 * dt);
        if (player.health <= 0) triggerGameOver('SHARK ATTACK', 'A shark got too close. Stay alert near the shipwreck and abyss!');
      }
    }
  });

  if (!isPlaying || isPaused || isGameOver) {
    // Gentle camera orbit on main menu
    camera.position.set(Math.sin(t * 0.14) * 45, 14, Math.cos(t * 0.14) * 45);
    camera.lookAt(0, 0, -25);
    return;
  }

  // --- Player Movement ---
  const forward = new THREE.Vector3(-Math.sin(camYawPitch.yaw), 0, -Math.cos(camYawPitch.yaw));
  const right = new THREE.Vector3(Math.cos(camYawPitch.yaw), 0, -Math.sin(camYawPitch.yaw));
  const moveDir = new THREE.Vector3();

  if (keys['KeyW']) moveDir.add(forward);
  if (keys['KeyS']) moveDir.sub(forward);
  if (keys['KeyD']) moveDir.add(right);
  if (keys['KeyA']) moveDir.sub(right);
  if (keys['Space']) moveDir.y += 1;
  if (keys['ControlLeft'] || keys['ControlRight']) moveDir.y -= 1;

  const isMoving = moveDir.lengthSq() > 0;
  const speed = (keys['ShiftLeft'] || keys['ShiftRight']) ? 20 : 12;

  if (isMoving) {
    moveDir.normalize();
    player.vel.lerp(moveDir.multiplyScalar(speed), dt * 5.2);
    // Smooth diver rotation toward horizontal move
    if (Math.hypot(moveDir.x, moveDir.z) > 0.1) {
      const targetYaw = Math.atan2(-moveDir.x, -moveDir.z);
      diverGroup.rotation.y = THREE.MathUtils.lerp(diverGroup.rotation.y, targetYaw, dt * 7);
    }
  } else {
    player.vel.lerp(new THREE.Vector3(0, 0, 0), dt * 4);
  }

  player.pos.addScaledVector(player.vel, dt);

  // World Bounds & Floor Collision
  const floorY = getFloorHeight(player.pos.x, player.pos.z) + 1.8;
  player.pos.y = THREE.MathUtils.clamp(player.pos.y, floorY, SURFACE_Y - 0.5);
  const distFromCenter = Math.hypot(player.pos.x, player.pos.z);
  if (distFromCenter > WORLD_RADIUS - 18) {
    const scale = (WORLD_RADIUS - 18) / distFromCenter;
    player.pos.x *= scale;
    player.pos.z *= scale;
  }

  // Object Collisions
  colliders.forEach(col => {
    const dx = player.pos.x - col.x;
    const dz = player.pos.z - col.z;
    const dist = Math.hypot(dx, dz);
    if (dist < col.r && player.pos.y < col.y + col.r) {
      const push = (col.r - dist) / (dist || 1);
      player.pos.x += dx * push;
      player.pos.z += dz * push;
    }
  });

  diverGroup.position.copy(player.pos);

  // Swimming limb animation
  const swimSpeed = isMoving ? 8 : 2.2;
  const amp = isMoving ? 0.65 : 0.16;
  leftLeg.rotation.x = Math.sin(t * swimSpeed) * amp;
  rightLeg.rotation.x = -Math.sin(t * swimSpeed) * amp;
  leftArm.rotation.x = -Math.sin(t * swimSpeed * 0.8) * (amp * 0.7);
  rightArm.rotation.x = Math.sin(t * swimSpeed * 0.8) * (amp * 0.7);
  diverGroup.rotation.x = isMoving ? 0.32 : 0.08;

  // Third-Person Camera Smooth Follow
  const camDist = 11;
  const desiredCam = new THREE.Vector3(
    player.pos.x + Math.sin(camYawPitch.yaw) * Math.cos(camYawPitch.pitch) * camDist,
    player.pos.y + Math.sin(camYawPitch.pitch) * camDist + 2.5,
    player.pos.z + Math.cos(camYawPitch.yaw) * Math.cos(camYawPitch.pitch) * camDist
  );
  camCurrentPos.lerp(desiredCam, dt * 8.5);
  camera.position.copy(camCurrentPos);
  camLookTarget.lerp(new THREE.Vector3(player.pos.x, player.pos.y + 0.8, player.pos.z), dt * 12);
  camera.lookAt(camLookTarget);

  // Oxygen & Depth Mechanics
  const depth = Math.max(0, Math.round(SURFACE_Y - player.pos.y));
  if (depth <= 2.5) {
    player.oxygen = Math.min(100, player.oxygen + 38 * dt);
  } else {
    const drain = 1.6 + depth * 0.03;
    player.oxygen = Math.max(0, player.oxygen - drain * dt);
    if (player.oxygen <= 0) {
      player.health = Math.max(0, player.health - 9 * dt);
      if (player.health <= 0) triggerGameOver('OUT OF OXYGEN', 'Remember to resurface or collect air bubbles to refill your O₂ tank!');
    }
  }

  // Dynamic Depth Fog Tint
  const depthRatio = THREE.MathUtils.clamp(depth / 65, 0, 1);
  scene.fog.color.setRGB(0.01 + (1 - depthRatio) * 0.02, 0.08 + (1 - depthRatio) * 0.16, 0.16 + (1 - depthRatio) * 0.22);
  scene.background.copy(scene.fog.color);
  depthOverlay.style.background = `radial-gradient(circle at center, transparent 42%, rgba(1, 10, 22, ${0.42 + depthRatio * 0.42}) 100%)`;

  // Air Bubbles Collection
  airBubbles.forEach(b => {
    if (b.collected) {
      b.respawn -= dt;
      if (b.respawn <= 0) { b.collected = false; b.mesh.visible = true; }
      return;
    }
    b.mesh.position.y += Math.sin(t * 2 + b.pos.x) * 0.01;
    if (b.mesh.position.distanceTo(player.pos) < 3.2) {
      b.collected = true;
      b.mesh.visible = false;
      b.respawn = 20;
      player.oxygen = Math.min(100, player.oxygen + 40);
      player.inventory['Air Tank'].count++;
      playBubbleSound();
      showToast('Oxygen Refilled (+40 O₂)');
    }
  });

  // Treasure Rotation & Proximity Check
  nearestInteractable = null;
  let closestDist = 6.5;
  treasures.forEach(tr => {
    if (tr.collected) return;
    tr.mesh.rotation.y += dt * 1.4;
    const d = tr.mesh.position.distanceTo(player.pos);
    if (d < closestDist) {
      closestDist = d;
      nearestInteractable = tr;
    }
  });
  if (nearestInteractable) {
    interactPrompt.classList.remove('hidden');
    interactText.textContent = `Collect ${nearestInteractable.name}`;
  } else {
    interactPrompt.classList.add('hidden');
  }

  // Zone Discovery Check
  zoneMarkers.forEach(z => {
    if (Math.hypot(player.pos.x - z.x, player.pos.z - z.z) < z.r) {
      player.currentZone = z.name;
      if (!player.discoveredZones.has(z.name)) {
        player.discoveredZones.add(z.name);
        showToast(`Discovered Zone: ${z.name}!`);
        playCollectSound();

        const zm = missions.find(m => m.id === 'zones');
        zm.progress = player.discoveredZones.size;
        if (zm.progress >= zm.target) zm.done = true;

        if (z.name === 'SUNKEN SHIPWRECK') {
          const sm = missions.find(m => m.id === 'ship');
          sm.progress = 1; sm.done = true;
        }
        if (z.name === 'MYSTERIOUS CAVE') {
          const cm = missions.find(m => m.id === 'cave');
          cm.progress = 1; cm.done = true;
        }
        updateMissionUI();
      }
    }
  });

  // Update HUD Readouts
  healthBar.style.width = `${player.health}%`;
  healthVal.textContent = Math.round(player.health);
  oxygenBar.style.width = `${player.oxygen}%`;
  oxygenVal.textContent = Math.round(player.oxygen);
  depthVal.textContent = `${depth}m`;
  treasureVal.textContent = player.treasures;
  zoneBanner.textContent = player.currentZone;

  drawMinimap();
}

function drawMinimap() {
  const ctx = minimapCtx;
  const w = minimapCanvas.width, h = minimapCanvas.height;
  const cx = w / 2, cy = h / 2;
  const scale = 0.55;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#021424';
  ctx.fillRect(0, 0, w, h);

  // Zone circles
  zoneMarkers.forEach(z => {
    const dx = (z.x - player.pos.x) * scale + cx;
    const dy = (z.z - player.pos.z) * scale + cy;
    ctx.strokeStyle = z.color;
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.arc(dx, dy, z.r * scale * 0.45, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.globalAlpha = 1;

  // Treasures dots
  treasures.forEach(tr => {
    if (tr.collected) return;
    const dx = (tr.pos.x - player.pos.x) * scale + cx;
    const dy = (tr.pos.z - player.pos.z) * scale + cy;
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(dx, dy, 3, 0, Math.PI * 2);
    ctx.fill();
  });

  // Sharks dots
  creatures.filter(c => c.type === 'shark').forEach(s => {
    const dx = (s.mesh.position.x - player.pos.x) * scale + cx;
    const dy = (s.mesh.position.z - player.pos.z) * scale + cy;
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    ctx.arc(dx, dy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // Player arrow
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-camYawPitch.yaw);
  ctx.fillStyle = '#00e5ff';
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(5, 5);
  ctx.lineTo(-5, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  update(dt);
  renderer.render(scene, camera);
}

// --- Boot ---
initScene();
bindEvents();
animate();