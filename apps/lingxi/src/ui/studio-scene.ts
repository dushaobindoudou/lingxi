// Shared by the management and transparent desktop windows. No DOM access on import.
export const sceneKey = 'lingxi.studio.scene';
export type StudioSceneId = 'atelier' | 'mist' | 'dusk' | 'night' | 'guofeng';
export type StudioScenePreference = StudioSceneId | 'system';

export interface SceneGroundProfile {
  /** Image vertical focal anchor (0..1) so background cover keeps the floor plane in frame. */
  bgPosYRatio: number;
  /** Architectural wall/step horizon line (0 top .. 1 bottom) inside the 16:9 backdrop image. */
  horizonRatio: number;
  /** Desired floor contact point (0..1) within the image's visible floor band below horizonRatio. */
  floorDepthRatio: number;
  /** Minimum bottom margin (px) to clear the bottom Dock cleanly. */
  minBottomPx: number;
}

export const STUDIO_SCENE_GROUND: Record<StudioSceneId, SceneGroundProfile> = {
  atelier: { bgPosYRatio: 0.68, horizonRatio: 0.76, floorDepthRatio: 0.54, minBottomPx: 52 },
  mist: { bgPosYRatio: 0.68, horizonRatio: 0.76, floorDepthRatio: 0.54, minBottomPx: 52 },
  dusk: { bgPosYRatio: 0.68, horizonRatio: 0.76, floorDepthRatio: 0.54, minBottomPx: 52 },
  night: { bgPosYRatio: 0.68, horizonRatio: 0.76, floorDepthRatio: 0.54, minBottomPx: 52 },
  // guofeng.jpg (1344x756): stone terrace step ends at y=0.752, flagstone courtyard runs 0.752..1.0.
  guofeng: { bgPosYRatio: 0.76, horizonRatio: 0.752, floorDepthRatio: 0.54, minBottomPx: 52 },
};

/**
 * Compute exact on-screen floor anchor coordinates from the scene image's real 16:9 perspective
 * floor plane and current viewport dimensions, so neither the 3D cat nor humanoid companion
 * ever floats above the wall/step line across tall or ultrawide window ratios.
 */
export function computeSceneGroundMetrics(
  scene: StudioSceneId,
  viewportW: number,
  viewportH: number,
): { bgPosY: string; catGround: string; humanBottomPx: number; floorYRatio: number; horizonScreenY: number; floorScreenY: number } {
  const profile = STUDIO_SCENE_GROUND[scene] ?? STUDIO_SCENE_GROUND.atelier;
  const w = Math.max(320, Number.isFinite(viewportW) ? viewportW : 1100);
  const h = Math.max(320, Number.isFinite(viewportH) ? viewportH : 720);
  const imgAspect = 1344 / 756;
  const renderedH = Math.max(w / imgAspect, h);
  // On ultrawide viewports where the cover image is cropped vertically, bias the focal anchor
  // slightly lower so the stone/floor plane never gets cropped off the bottom edge.
  const cropRatio = renderedH > h ? Math.min(1, (renderedH - h) / h) : 0;
  const effectiveBgPosY = Math.min(0.92, profile.bgPosYRatio + cropRatio * 0.16);
  const offsetY = (h - renderedH) * effectiveBgPosY;
  const horizonScreenY = offsetY + profile.horizonRatio * renderedH;
  const targetImageY = profile.horizonRatio + (1 - profile.horizonRatio) * profile.floorDepthRatio;
  const rawFloorScreenY = offsetY + targetImageY * renderedH;
  const minFloorY = horizonScreenY + Math.max(18, 0.045 * renderedH);
  const maxFloorY = h - Math.max(profile.minBottomPx, 52);
  const clampedFloorY = Math.max(Math.min(minFloorY, maxFloorY), Math.min(maxFloorY, rawFloorScreenY));
  const floorYRatio = Math.max(0.75, Math.min(0.93, clampedFloorY / h));
  // #home-portrait-stage leaves ~4.5% transparent foot padding inside its WebGL frustum;
  // compensate slightly downward so actual 3D shoe soles touch clampedFloorY directly.
  const stageH = Math.max(240, h - 80);
  const footPadPx = Math.round(stageH * 0.025);
  const humanBottomPx = Math.max(profile.minBottomPx, Math.min(116, Math.round(h - clampedFloorY - footPadPx)));
  // #pet-expand-preview has top: 44px, bottom: 72px
  const petBoxH = Math.max(120, h - 116);
  const catGroundPct = Math.max(80, Math.min(96, ((clampedFloorY - 44) / petBoxH) * 100));
  return {
    bgPosY: `${Math.round(effectiveBgPosY * 100)}%`,
    catGround: `${catGroundPct.toFixed(1)}%`,
    humanBottomPx,
    floorYRatio,
    horizonScreenY,
    floorScreenY: clampedFloorY,
  };
}

export function hasSystemColorScheme(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
  } catch {
    return false;
  }
}

export function systemPrefersDark(): boolean {
  try {
    return hasSystemColorScheme()
      && window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

/**
 * Desktop overlay surfaces (speech bubbles, right-click quick menu) float directly over
 * the OS desktop rather than a Studio scene photo, so they follow macOS Dark / Light Mode
 * directly whenever matchMedia is available (falling back to the Studio scene otherwise).
 */
export function desktopAppearance(scene?: StudioSceneId): 'light' | 'dark' {
  if (hasSystemColorScheme()) {
    return systemPrefersDark() ? 'dark' : 'light';
  }
  return (scene ?? currentScene()) === 'night' ? 'dark' : 'light';
}

export function resolveScene(value: string | null): StudioSceneId {
  switch (value) {
    case 'lake': return 'mist';
    case 'mist': case 'dusk': case 'night': case 'atelier': case 'guofeng': return value;
    case 'system':
    case null:
    case '':
    default:
      return systemPrefersDark() ? 'night' : 'atelier';
  }
}

export function currentScenePreference(): StudioScenePreference {
  try {
    const raw = localStorage.getItem(sceneKey);
    if (raw === 'atelier' || raw === 'mist' || raw === 'dusk' || raw === 'night' || raw === 'guofeng') return raw;
    if (raw === 'lake') return 'mist';
    return 'system';
  } catch {
    return 'system';
  }
}

export function currentScene(): StudioSceneId {
  return resolveScene(currentScenePreference());
}
