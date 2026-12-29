// Pure headless animation & expression director for the real 3D WebGPU cat.
// Replaces the legacy voxel Three.js WebGLRenderer driver inside kitten-renderer.ts so the
// desktop companion allocates ZERO hidden WebGL contexts, ZERO voxel meshes, and ZERO face atlases
// while preserving 100% of the 61-action library, 30-expression library, priority queue,
// behavior profile, custom assets loader, and capability reporting.
import type { BehaviorProfile } from '../../../packages/desktop-host-contract/index.d.ts';
import skeletonData from './data/skeleton.json' with { type: 'json' };
import { KITTEN_COATS } from './data/kitten-catalogue.ts';
import { CAMERA_PRESETS } from './rig/cameras.ts';
import { expressions, resetExpressions, setExpressions } from './rig/art.ts';
import { loadCustomAssets, type CustomAssetPayload } from './rig/custom-assets.ts';
import type { BubbleStyle } from './fx/stage-fx.ts';
import { POSES } from './anim/poses.ts';
import { createDirector, type DirectorFrame, type PetState } from './anim/director.ts';
import { resolveActionAlias, resolveExpressionAlias } from './anim/action-aliases.ts';

const NODE_IDS: readonly string[] = (skeletonData as { nodes: { id: string }[] }).nodes.map((n) => n.id);

export interface KittenDirectorDriver {
  update(dt: number, state: PetState, moving: boolean): DirectorFrame;
  playAction(id: string): boolean;
  cancelAction(): void;
  readonly playingAction: { id: string; remainingMs: number; legFree: boolean; priority: 'ambient' | 'idle' | 'reaction' | 'command' } | null;
  playExpression(name: string, holdMs?: number): boolean;
  readonly currentExpression: { name: string; held: boolean };
  setBehaviorProfile(profile: BehaviorProfile): void;
  applyCustomAssets(payload: unknown): string[];
  readonly customBubbleStyle: Partial<BubbleStyle> | null;
  describeCapabilities(): Record<string, unknown>;
  dispose(): void;
}

export function createKittenDirectorDriver(): KittenDirectorDriver {
  let director = createDirector(NODE_IDS);
  let behaviorProfile: BehaviorProfile = {};
  let customBubbleStyle: Partial<BubbleStyle> | null = null;
  let lastAssetLoadAt: number | null = null;
  let lastAssetErrors: string[] = [];
  let lastUpgradedActions: string[] = [];
  let assetSources = {
    actions: 'builtin',
    expressions: 'builtin',
    skins: 'builtin',
    bubble: 'builtin',
    face: 'builtin',
  };

  const builtInActionIds = new Set(director.actions.map((a) => a.id));
  const builtInExpressionNames = new Set(director.expressionNames);

  return {
    update(dt: number, state: PetState, moving: boolean): DirectorFrame {
      return director.update(dt, state, moving);
    },

    playAction(id: string): boolean {
      const resolved = resolveActionAlias(id);
      return director.play(resolved);
    },

    cancelAction() {
      director.cancel();
    },

    get playingAction() {
      return director.playing;
    },

    playExpression(name: string, holdMs = 5000): boolean {
      const resolved = resolveExpressionAlias(name, director.expressionNames);
      return director.playExpression(resolved, holdMs);
    },

    get currentExpression() {
      return director.currentExpression;
    },

    setBehaviorProfile(profile: BehaviorProfile) {
      behaviorProfile = {
        preset: profile.preset ?? behaviorProfile.preset,
        personality: profile.personality
          ? { ...behaviorProfile.personality, ...profile.personality }
          : behaviorProfile.personality,
      };
      director.setBehaviorProfile(behaviorProfile);
    },

    applyCustomAssets(payload: unknown): string[] {
      const safePayload = (payload && typeof payload === 'object'
        ? payload
        : { dir: '', available: false }) as CustomAssetPayload;
      const loaded = loadCustomAssets(safePayload, {
        nodeIds: NODE_IDS,
        poseNames: Object.keys(POSES),
        rigId: 'kitten-3d',
      });
      const previousExpressions = { ...expressions };
      if (loaded.expressions) setExpressions(loaded.expressions);
      else resetExpressions();
      try {
        director = createDirector(NODE_IDS, loaded.actions);
        director.setBehaviorProfile(behaviorProfile);
      } catch (error) {
        setExpressions(previousExpressions);
        const message = error instanceof Error ? error.message : String(error);
        loaded.errors.push(`actions.json：${message}`);
        lastAssetErrors = [...loaded.errors];
        lastAssetLoadAt = Date.now();
        return loaded.errors;
      }
      customBubbleStyle = loaded.bubble ?? null;
      assetSources = {
        actions: loaded.actions ? 'custom' : 'builtin',
        expressions: loaded.expressions ? 'custom' : 'builtin',
        skins: 'builtin',
        bubble: loaded.bubble ? 'custom' : 'builtin',
        face: 'builtin',
      };
      lastAssetErrors = [...loaded.errors];
      lastUpgradedActions = [...(loaded.upgradedActions ?? [])];
      lastAssetLoadAt = Date.now();
      return loaded.errors;
    },

    get customBubbleStyle() {
      return customBubbleStyle;
    },

    describeCapabilities() {
      return {
        actions: director.actions.map((action) => ({
          id: action.id,
          name: action.name,
          category: action.category ?? '',
          duration: action.duration,
          expression: action.expression,
          description: action.description ?? '',
          source: builtInActionIds.has(action.id) ? 'builtin' : 'custom',
        })),
        expressions: director.expressionNames.map((name) => ({
          name,
          source: builtInExpressionNames.has(name) ? 'builtin' : 'custom',
        })),
        skins: KITTEN_COATS.map((coat) => ({
          id: coat.id,
          name: coat.name,
          description: coat.description,
          source: 'builtin',
        })),
        accessories: [],
        cameras: CAMERA_PRESETS.map((preset) => ({
          id: preset.id,
          name: preset.name,
          description: preset.description,
          elevationDeg: preset.elevationDeg,
          fixed: true,
        })),
        assets: {
          active: { ...assetSources },
          lastLoadedAt: lastAssetLoadAt,
          lastErrors: [...lastAssetErrors],
          upgradedActions: [...lastUpgradedActions],
        },
      };
    },

    dispose() {
      // Pure JS — nothing to release!
    },
  };
}
