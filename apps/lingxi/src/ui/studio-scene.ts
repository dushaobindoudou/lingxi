// Shared by the management and transparent desktop windows. No DOM access on import.
export const sceneKey = 'lingxi.studio.scene';
export type StudioSceneId = 'atelier' | 'mist' | 'dusk' | 'night';

export function resolveScene(value: string | null): StudioSceneId {
  switch (value) {
    case 'lake': return 'mist';
    case 'mist': case 'dusk': case 'night': return value;
    default: return 'atelier';
  }
}

export function currentScene(): StudioSceneId {
  try { return resolveScene(localStorage.getItem(sceneKey)); }
  catch { return 'atelier'; }
}
