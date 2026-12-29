import './style.css';
import {
  CHARACTERS,
  HOSIERY_STYLES,
  SilkStudioEngine,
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
const selDance = document.getElementById('sel-dance') as HTMLSelectElement;
const btnDanceToggle = document.getElementById('btn-dance-toggle')!;
const rngSpeed = document.getElementById('rng-speed') as HTMLInputElement;
const valSpeed = document.getElementById('val-speed')!;
const fileDance = document.getElementById('file-dance') as HTMLInputElement;
const btnColliders = document.getElementById('btn-colliders')!;
const hosieryGrid = document.getElementById('hosiery-grid')!;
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
const rngTime = document.getElementById('rng-time') as HTMLInputElement;
const valTime = document.getElementById('val-time')!;
const rngYaw = document.getElementById('rng-yaw') as HTMLInputElement;
const valYaw = document.getElementById('val-yaw')!;
const chkRain = document.getElementById('chk-rain') as HTMLInputElement;
const rngRainAmt = document.getElementById('rng-rain-amt') as HTMLInputElement;
const btnQuality = document.getElementById('btn-quality')!;
const btnResetCam = document.getElementById('btn-reset-cam')!;

const engine = new SilkStudioEngine(stageWrap, (state, snap) => {
  furinaRow.classList.toggle('hidden', state.characterId !== 'furina');
  valPins.textContent = String(snap.skirtPinCount);
  btnFootwear.textContent = state.barefoot ? '穿回鞋履' : '脱鞋 (真足模 Barefoot)';
  btnDanceToggle.textContent = state.dancePlaying ? '暂停' : '继续';
  btnQuality.textContent =
    state.quality === 'studio-ultra' ? '模式：Studio HDR Ultra' : '模式：透明桌面浮窗';
  stageWrap.classList.toggle('transparent-mode', state.quality === 'desktop-transparent');
  btnColliders.classList.toggle('active', state.showColliders);

  for (const btn of charGrid.querySelectorAll<HTMLButtonElement>('button')) {
    btn.classList.toggle('active', btn.dataset.id === state.characterId);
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

// Populate character chips
for (const c of CHARACTERS) {
  const btn = document.createElement('button');
  btn.textContent = c.name;
  btn.dataset.id = c.id;
  btn.addEventListener('click', () => {
    engine.loadCharacter(c.id as CharacterId);
  });
  charGrid.appendChild(btn);
}

// Populate 17 authentic hosiery presets
for (const h of HOSIERY_STYLES) {
  const btn = document.createElement('button');
  btn.textContent = `${h.index}. ${h.label}`;
  btn.dataset.idx = String(h.index);
  btn.addEventListener('click', () => engine.setHosiery(h.index));
  hosieryGrid.appendChild(btn);
}

function refreshDanceOptions() {
  selDance.innerHTML = '';
  const noneOpt = document.createElement('option');
  noneOpt.value = '';
  noneOpt.textContent = '待机：原版默认姿态';
  selDance.appendChild(noneOpt);
  for (const d of engine.getAvailableDances()) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = `${d.label} (${d.bpm} BPM)`;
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

btnColliders.addEventListener('click', () => engine.setShowColliders(!engine.state.showColliders));
chkWhite.addEventListener('change', () => engine.setWhiteOutfit(chkWhite.checked));
btnBareLegs.addEventListener('click', () => engine.setHosiery(-1));
btnTear.addEventListener('click', () => engine.triggerSampleTear(1));
btnUndoTear.addEventListener('click', () => engine.undoTear());
rngHemL.addEventListener('input', () => engine.setHemHeights(Number(rngHemL.value), Number(rngHemR.value)));
rngHemR.addEventListener('input', () => engine.setHemHeights(Number(rngHemL.value), Number(rngHemR.value)));
btnPinSkirt.addEventListener('click', () => engine.pinSkirtHem());
btnClearPins.addEventListener('click', () => engine.clearSkirtPins());
btnFootwear.addEventListener('click', () => engine.setBarefoot(!engine.state.barefoot));
selStance.addEventListener('change', () => engine.setStance(selStance.value as StanceMode));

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
btnResetCam.addEventListener('click', () => engine.resetCamera());

// URL query parameter support for automated visual verification (?char=keqing&dance=idol-complex-showcase)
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
