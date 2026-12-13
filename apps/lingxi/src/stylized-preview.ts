// Lightweight standalone visual harness for inspecting and capturing the cat renderers.
// Query params:
//   ?look=fluffy|stylized|voxel&pose=sit|loaf|wave&state=idle|sleep&pet=1&expression=安然&gazeX=180&gazeY=-40
import { createThreeRenderer } from './renderer.ts';
import { createFluffyLive2DRenderer, type FluffyExprId, type FluffyPoseId } from './fluffy-live2d-renderer.ts';

const params = new URLSearchParams(location.search);
const look = params.get('look') ?? 'fluffy';
const skin = params.get('skin') ?? (look === 'stylized' ? 'lingxi-tabby' : 'honey-mittens');
const accessory = params.get('accessory') ?? 'bell-collar';
const expression = params.get('expression') ?? '安然';
const camera = params.get('camera') ?? 'eye';
const pose = (params.get('pose') ?? 'sit') as FluffyPoseId;
const studioExpr = (params.get('expr') ?? '') as FluffyExprId | '';
const exprMixParam = params.get('mix');
const initialExprMix = exprMixParam != null ? Number(exprMixParam) : undefined;
const toyKind = params.get('toy') ?? '';
const simState = params.get('state') ?? 'idle';
const pet = params.get('pet') === '1';
const scale = Number(params.get('scale') ?? (look === 'fluffy' ? '1.35' : '1.55'));
const gazeX = Number(params.get('gazeX') ?? '0');
const gazeY = Number(params.get('gazeY') ?? '0');
const bg = params.get('bg') ?? 'warm';

if (params.get('clean') === '1') document.body.classList.add('clean');
if (bg === 'transparent') {
  document.body.classList.add('transparent');
} else if (bg === 'dark') {
  document.body.style.background = 'radial-gradient(circle at 50% 42%, #313847 0%, #1F2430 100%)';
} else {
  document.body.style.background = 'radial-gradient(circle at 50% 40%, #FFFBF5 0%, #F4E7D7 100%)';
}

const stage = document.getElementById('stage')!;
const hud = document.getElementById('hud')!;
hud.textContent = `${look} · ${pose} · ${expression}${pet ? ' · 撸猫中' : ''}`;

async function boot() {
  const pos = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.84 };
  if (look === 'fluffy') {
    const renderer = createFluffyLive2DRenderer({
      fitCanvasToCat: false,
      initialPose: pose,
      initialExpression: studioExpr || undefined,
      initialExprMix,
    });
    await renderer.allAssetsReady;
    renderer.mount(stage);
    renderer.resize(window.innerWidth, window.innerHeight);
    renderer.setScale(scale);
    if (!studioExpr) renderer.playExpression?.(expression, 60_000);

    const cursor = { x: pos.x + gazeX, y: pos.y - 160 + gazeY };
    const toy = toyKind
      ? { kind: toyKind as 'yarn' | 'feather' | 'laser', position: { x: pos.x + 125, y: pos.y - (toyKind === 'yarn' ? 18 : 170) } }
      : null;
    for (let i = 0; i < 45; i++) {
      renderer.render(
        { state: simState, position: pos, facing: 1, pointer: { engaged: true, byUser: true }, pettingContact: pet, toy },
        1 / 30,
        cursor,
      );
    }
    (window as unknown as { __PREVIEW_READY__?: boolean }).__PREVIEW_READY__ = true;
    let last = performance.now();
    function loop(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      renderer.render(
        { state: simState, position: pos, facing: 1, pointer: { engaged: true, byUser: true }, pettingContact: pet, toy },
        dt,
        cursor,
      );
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
    return;
  }

  const renderer = createThreeRenderer({ look: look === 'voxel' ? 'voxel' : 'stylized', fitCanvasToCat: false });
  renderer.mount(stage);
  renderer.resize(window.innerWidth, window.innerHeight);
  renderer.setScale(scale);
  renderer.setSkin?.(skin);
  renderer.setAccessory?.(accessory);
  renderer.setCameraPreset?.(camera);
  renderer.playExpression?.(expression, 60_000);
  const pos3d = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.66 };
  const cursor3d = { x: pos3d.x + gazeX, y: pos3d.y + 180 + gazeY };
  for (let i = 0; i < 45; i++) {
    renderer.render(
      { state: simState, position: pos3d, facing: 1, pointer: { engaged: true, byUser: true }, pettingContact: pet },
      1 / 30,
      cursor3d,
    );
  }
  (window as unknown as { __PREVIEW_READY__?: boolean }).__PREVIEW_READY__ = true;
}

void boot();
