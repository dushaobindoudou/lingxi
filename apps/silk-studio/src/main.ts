import './style.css';
import {
  CHARACTERS,
  HOSIERY_STYLES,
  ULTIMATE_LIST,
  SilkStudioEngine,
  type UltimateFxId,
} from './engine/silk-studio.ts';
import type { CharacterId, StanceMode } from './engine/types.ts';

declare global {
  interface Window {
    __silkStudio?: SilkStudioEngine;
  }
}

const stageWrap = document.getElementById('stage-wrap')!;
const telemetryBar = document.getElementById('telemetry-bar')!;
const charGrid = document.getElementById('char-grid')!;
const furinaRow = document.getElementById('furina-row')!;
const chkWhite = document.getElementById('chk-white-outfit') as HTMLInputElement;
const gaitQuickGrid = document.getElementById('gait-quick-grid')!;
const selDance = document.getElementById('sel-dance') as HTMLSelectElement;
const btnDanceToggle = document.getElementById('btn-dance-toggle')!;
const rngSpeed = document.getElementById('rng-speed') as HTMLInputElement;
const valSpeed = document.getElementById('val-speed')!;
const fileDance = document.getElementById('file-dance') as HTMLInputElement;
const btnCamSide = document.getElementById('btn-cam-side')!;
const btnColliders = document.getElementById('btn-colliders')!;
const ultimateGrid = document.getElementById('ultimate-grid')!;
const tabHoseAll = document.getElementById('tab-hose-all')!;
const tabHoseThigh = document.getElementById('tab-hose-thigh')!;
const hosieryGrid = document.getElementById('hosiery-grid')!;
const rngGloss = document.getElementById('rng-gloss') as HTMLInputElement;
const valGloss = document.getElementById('val-gloss')!;
const btnTakeOffL = document.getElementById('btn-takeoff-l')!;
const btnTakeOffR = document.getElementById('btn-takeoff-r')!;
const btnWearBoth = document.getElementById('btn-wear-both')!;
const btnBareLegs = document.getElementById('btn-bare-legs')!;
const btnTear = document.getElementById('btn-tear')!;
const btnUndoTear = document.getElementById('btn-undo-tear')!;
const rngHemL = document.getElementById('rng-hem-l') as HTMLInputElement;
const rngHemR = document.getElementById('rng-hem-r') as HTMLInputElement;
const btnPinSkirt = document.getElementById('btn-pin-skirt')!;
const valPins = document.getElementById('val-pins')!;
const btnClearPins = document.getElementById('btn-clear-pins')!;
const btnFootwear = document.getElementById('btn-footwear')!;
const selStance = document.getElementById('sel-stance') as HTMLSelectElement;
const chkWind = document.getElementById('chk-wind') as HTMLInputElement;
const rngWindStrength = document.getElementById('rng-wind-strength') as HTMLInputElement;
const valWind = document.getElementById('val-wind')!;
const btnWindGust = document.getElementById('btn-wind-gust')!;
const rngWindYaw = document.getElementById('rng-wind-yaw') as HTMLInputElement;
const valWindYaw = document.getElementById('val-wind-yaw')!;
const rngTime = document.getElementById('rng-time') as HTMLInputElement;
const valTime = document.getElementById('val-time')!;
const rngYaw = document.getElementById('rng-yaw') as HTMLInputElement;
const valYaw = document.getElementById('val-yaw')!;
const chkRain = document.getElementById('chk-rain') as HTMLInputElement;
const rngRainAmt = document.getElementById('rng-rain-amt') as HTMLInputElement;
const btnQuality = document.getElementById('btn-quality')!;
const btnResetCam = document.getElementById('btn-reset-cam')!;

let thighHighOnly = false;
let sideProfileActive = false;

const QUICK_GAITS: { id: string; label: string }[] = [
  { id: 'gait-stand', label: '站立' },
  { id: 'gait-walk', label: '走路' },
  { id: 'gait-run', label: '跑步' },
  { id: 'gait-catwalk', label: '猫步' },
];

const engine = new SilkStudioEngine(stageWrap, (state, snap) => {
  furinaRow.classList.toggle('hidden', state.characterId !== 'furina');
  valPins.textContent = String(snap.skirtPinCount);
  rngHemL.value = snap.hemL.toFixed(2);
  rngHemR.value = snap.hemR.toFixed(2);
  rngGloss.value = state.hosieryGloss.toFixed(2);
  valGloss.textContent = `${Math.round(state.hosieryGloss * 100)}%`;
  chkWind.checked = state.wind.enabled;
  rngWindStrength.value = state.wind.strength.toFixed(2);
  valWind.textContent = state.wind.enabled ? `${Math.round(state.wind.strength * 100)}%` : '关';
  rngWindYaw.value = String(Math.round(state.wind.yawDeg));
  valWindYaw.textContent = `${Math.round(state.wind.yawDeg)}°`;
  btnFootwear.textContent = state.barefoot ? '穿回鞋履' : '脱鞋 (真足模 Barefoot)';
  btnDanceToggle.textContent = state.dancePlaying ? '暂停' : '继续';
  btnQuality.textContent =
    state.quality === 'studio-ultra' ? '模式：Studio HDR Ultra' : '模式：透明桌面浮窗';
  stageWrap.classList.toggle('transparent-mode', state.quality === 'desktop-transparent');
  btnColliders.classList.toggle('active', state.showColliders);
  if (selDance.options.length > 0) selDance.value = state.danceId ?? '';

  for (const btn of charGrid.querySelectorAll<HTMLButtonElement>('button')) {
    btn.classList.toggle('active', btn.dataset.id === state.characterId);
  }
  for (const btn of gaitQuickGrid.querySelectorAll<HTMLButtonElement>('button')) {
    btn.classList.toggle('active', btn.dataset.clip === state.danceId);
  }
  for (const btn of hosieryGrid.querySelectorAll<HTMLButtonElement>('button')) {
    btn.classList.toggle('active', Number(btn.dataset.idx) === state.hosieryIndex);
  }
});

window.__silkStudio = engine;

// Periodic telemetry HUD refresh
setInterval(() => {
  const t = engine.getTelemetry();
  if (!t.ready) return;
  telemetryBar.textContent =
    `${t.characterId.toUpperCase()} | Bones:${t.canonicalBoneCount} Hem:${t.skirtNodeCount} Dyn:${t.dynamicBoneCount}` +
    ` | ShoeV:${t.shoeVertexCount} | Pins:${t.skirtPinCount} Tears:${t.tearCount}` +
    ` | IKPen:${(t.footMaxPenetration * 1000).toFixed(1)}mm | ${t.fps}fps`;
}, 200);

// 1. Populate 6 character cards with authentic original portrait_*.png avatars!
for (const c of CHARACTERS) {
  const btn = document.createElement('button');
  btn.className = 'avatar-btn';
  btn.dataset.id = c.id;
  btn.title = `${c.name} (${c.latin})`;
  btn.innerHTML = `<img src="./assets/ui/portrait_${c.id}.png" alt="${c.name}" draggable="false" /><span>${c.name}</span>`;
  btn.addEventListener('click', () => {
    engine.loadCharacter(c.id as CharacterId);
  });
  charGrid.appendChild(btn);
}

// 2. Populate quick biomechanical human gait benchmark buttons
for (const g of QUICK_GAITS) {
  const btn = document.createElement('button');
  btn.textContent = g.label;
  btn.dataset.clip = g.id;
  btn.addEventListener('click', () => {
    const next = engine.state.danceId === g.id ? null : g.id;
    engine.setDance(next);
  });
  gaitQuickGrid.appendChild(btn);
}

// 3. Populate 4 Game-Ultimate HDR VFX buttons (aligned with Lingxi desktop cat set-pieces!)
for (const u of ULTIMATE_LIST) {
  const btn = document.createElement('button');
  btn.textContent = u.label;
  btn.title = `${u.subtitle} (对齐猫咪演出: ${u.catParallel})`;
  btn.dataset.fx = u.id;
  btn.style.borderColor = `${u.accent}66`;
  btn.addEventListener('click', () => engine.triggerUltimate(u.id as UltimateFxId));
  ultimateGrid.appendChild(btn);
}

// 4. Populate 17 authentic hosiery preview photo cards (original look0..look16.png!)
const thighCount = HOSIERY_STYLES.filter((h) => h.hasHem).length;
tabHoseAll.textContent = `全部 ${HOSIERY_STYLES.length}`;
tabHoseThigh.textContent = `过膝 ${thighCount}`;

function renderHosierySwatches() {
  hosieryGrid.innerHTML = '';
  for (const h of HOSIERY_STYLES) {
    if (thighHighOnly && !h.hasHem) continue;
    const btn = document.createElement('button');
    btn.className = 'swatch-card';
    if (engine.state.hosieryIndex === h.index) btn.classList.add('active');
    btn.dataset.idx = String(h.index);
    btn.title = `${h.index}. ${h.label}`;
    btn.innerHTML =
      `<img src="./assets/ui/look${h.index}.png" alt="${h.label}" loading="lazy" draggable="false" />` +
      `<span class="swatch-check">✓</span>` +
      `<span class="swatch-name">${h.label}</span>`;
    btn.addEventListener('click', () => engine.setHosiery(h.index));
    hosieryGrid.appendChild(btn);
  }
}
renderHosierySwatches();

tabHoseAll.addEventListener('click', () => {
  thighHighOnly = false;
  tabHoseAll.classList.add('active');
  tabHoseThigh.classList.remove('active');
  renderHosierySwatches();
});
tabHoseThigh.addEventListener('click', () => {
  thighHighOnly = true;
  tabHoseThigh.classList.add('active');
  tabHoseAll.classList.remove('active');
  renderHosierySwatches();
});

function refreshDanceOptions() {
  selDance.innerHTML = '';
  const noneOpt = document.createElement('option');
  noneOpt.value = '';
  noneOpt.textContent = '待机：原版默认姿态';
  selDance.appendChild(noneOpt);
  for (const d of engine.getAvailableDances()) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = `${d.label}`;
    selDance.appendChild(opt);
  }
  selDance.value = engine.state.danceId ?? '';
}

selDance.addEventListener('change', () => engine.setDance(selDance.value || null));
btnDanceToggle.addEventListener('click', () => engine.setDancePlaying(!engine.state.dancePlaying));
rngSpeed.addEventListener('input', () => {
  const v = Number(rngSpeed.value);
  valSpeed.textContent = `${v.toFixed(2)}x`;
  engine.setDanceSpeed(v);
});
fileDance.addEventListener('change', async () => {
  const f = fileDance.files?.[0];
  if (!f) return;
  try {
    await engine.importDanceFile(f);
    refreshDanceOptions();
  } catch (err) {
    alert(String(err));
  }
});

// Drag & drop .vmd / .bvh files directly onto the stage!
stageWrap.addEventListener('dragover', (e) => e.preventDefault());
stageWrap.addEventListener('drop', async (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  await engine.importDanceFile(f);
  refreshDanceOptions();
});

btnCamSide.addEventListener('click', () => {
  sideProfileActive = !sideProfileActive;
  btnCamSide.classList.toggle('active', sideProfileActive);
  if (sideProfileActive) {
    engine.setCameraView(Math.PI * 0.48, 0.04, 3.15, 0.84);
  } else {
    engine.resetCamera();
  }
});
btnColliders.addEventListener('click', () => engine.setShowColliders(!engine.state.showColliders));
chkWhite.addEventListener('change', () => engine.setWhiteOutfit(chkWhite.checked));
rngGloss.addEventListener('input', () => engine.setHosieryGloss(Number(rngGloss.value)));
btnTakeOffL.addEventListener('click', () => engine.animateTakeOffStocking(1));
btnTakeOffR.addEventListener('click', () => engine.animateTakeOffStocking(-1));
btnWearBoth.addEventListener('click', () => engine.wearBothStockings());
btnBareLegs.addEventListener('click', () => engine.setHosiery(-1));
btnTear.addEventListener('click', () => engine.triggerSampleTear(1));
btnUndoTear.addEventListener('click', () => engine.undoTear());
rngHemL.addEventListener('input', () => engine.setHemHeights(Number(rngHemL.value), Number(rngHemR.value)));
rngHemR.addEventListener('input', () => engine.setHemHeights(Number(rngHemL.value), Number(rngHemR.value)));
btnPinSkirt.addEventListener('click', () => engine.pinSkirtHem());
btnClearPins.addEventListener('click', () => engine.clearSkirtPins());
btnFootwear.addEventListener('click', () => engine.setBarefoot(!engine.state.barefoot));
selStance.addEventListener('change', () => engine.setStance(selStance.value as StanceMode));

chkWind.addEventListener('change', () => engine.setWind({ enabled: chkWind.checked }));
rngWindStrength.addEventListener('input', () =>
  engine.setWind({ enabled: true, strength: Number(rngWindStrength.value) }),
);
rngWindYaw.addEventListener('input', () => engine.setWind({ yawDeg: Number(rngWindYaw.value) }));
btnWindGust.addEventListener('click', () => engine.triggerWindGust(1.65));

rngTime.addEventListener('input', () => {
  const v = Number(rngTime.value);
  const hour = Math.round(12 + v * 12) % 24;
  valTime.textContent = `${String(hour).padStart(2, '0')}:00`;
  engine.setLighting(v, Number(rngYaw.value));
});
rngYaw.addEventListener('input', () => {
  valYaw.textContent = `${rngYaw.value}°`;
  engine.setLighting(Number(rngTime.value), Number(rngYaw.value));
});
chkRain.addEventListener('change', () => engine.setRain({ enabled: chkRain.checked }));
rngRainAmt.addEventListener('input', () =>
  engine.setRain({ enabled: true, amount: Number(rngRainAmt.value) }),
);
btnQuality.addEventListener('click', () =>
  engine.setQuality(
    engine.state.quality === 'studio-ultra' ? 'desktop-transparent' : 'studio-ultra',
  ),
);
btnResetCam.addEventListener('click', () => {
  sideProfileActive = false;
  btnCamSide.classList.remove('active');
  engine.resetCamera();
});

// URL query parameter support for automated visual verification (?char=keqing&dance=gait-walk)
const params = new URLSearchParams(window.location.search);
const initChar = (params.get('char') as CharacterId) || 'keqing';

engine.init(initChar).then(() => {
  refreshDanceOptions();
  const initDance = params.get('dance');
  if (initDance) {
    engine.setDance(initDance);
    selDance.value = initDance;
  }
});
