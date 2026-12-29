// Action director: the layer that decides WHAT the cat does, as opposed to idle.ts (which
// only ever runs the involuntary baseline) and body-controller.ts (which only applies a set
// of channel offsets it is handed).
//
// Features:
// - 4-tier priority model (`ambient < idle < reaction < command`) with clean preemption
// - Multi-step choreography queue (`enqueue`) with calm breathing pauses between steps
// - Post-arrival settle grace so a cat that just sat down breathes calmly before acting
// - Curated seated/cozy idle sequences so the cat never pops back up right after sitting
import { sampleMotion, parseMotions, leavesFloor, type Motion } from './motion.ts';
import { expressions, layers, type FaceState } from '../rig/art.ts';
import { POSES } from './poses.ts';
import actionData from '../data/actions.json' with { type: 'json' };

export type PetState = 'idle' | 'dragged' | 'ai_directed' | 'wander' | 'play_toy';

export type ActionPriority = 'ambient' | 'idle' | 'reaction' | 'command';

export interface DirectorBehaviorProfile {
  preset?: 'quiet' | 'balanced' | 'lively' | string;
  personality?: {
    independence?: number;
    curiosity?: number;
    gentleness?: number;
    playfulness?: number;
    sleepiness?: number;
  };
}

const PRIORITY_RANK: Record<ActionPriority, number> = {
  ambient: 0,
  idle: 1,
  reaction: 2,
  command: 3,
};

export interface ActionQueueStep {
  id: string;
  /** Calm breathing gap (seconds) after this step finishes before the next queued step begins. */
  pauseAfterSec?: number;
}

/**
 * Which action categories suit which life-engine state. Walking states only pick leg-free
 * subtle clips (`尾巴`, `互动`), never fighting the gait.
 */
const STATE_CATEGORIES: Record<PetState, readonly string[]> = {
  idle: ['休息', '清洁', '伸展', '尾巴', '互动', '探索', '玩耍'],
  ai_directed: ['互动', '尾巴'],
  wander: ['尾巴', '互动'],
  dragged: [],
  play_toy: [],
};

/**
 * Relative pick weight per category for single fallback clips.
 */
const CATEGORY_WEIGHT: Record<string, number> = {
  尾巴: 2.8,
  互动: 2.2,
  清洁: 2.4,
  休息: 2.2,
  探索: 1.3,
  伸展: 0.7,
  玩耍: 0.7,
};

/**
 * Clips that force the 3D kitten back onto all four paws or rock/roll across the floor from a seated rest.
 * Never picked randomly right after sitting down so the cat doesn't sit-then-pop-up or wobble sideways!
 */
const EARLY_IDLE_DISRUPTIVE = new Set([
  'stand-alert', 'spin', 'bow', 'play-bow', 'stretch-front', 'stretch-back',
  'sniff-floor', 'shake-fur', 'stalk-crouch', 'tail-greeting', 'tail-alert',
  'potty-pee', 'potty-dig', 'potty-squat', 'potty-poop',
  'roll-left', 'roll-right', 'rear-up', 'paw-reach',
]);

/**
 * Curated multi-step calm idle routines: cohesive feline mini-stories with breathing room
 * between steps, all grounded/seated so the cat stays peacefully settled instead of jumping up.
 */
const IDLE_SEQUENCES: readonly { id: string; weight: number; steps: readonly ActionQueueStep[] }[] = [
  {
    id: 'groom-calm',
    weight: 2.4,
    steps: [
      { id: 'lick-paw', pauseAfterSec: 1.4 },
      { id: 'wash-face', pauseAfterSec: 1.8 },
      { id: 'slow-blink', pauseAfterSec: 2.4 },
    ],
  },
  {
    id: 'cozy-loaf',
    weight: 2.5,
    steps: [
      { id: 'yawn', pauseAfterSec: 1.3 },
      { id: 'loaf', pauseAfterSec: 2.2 },
      { id: 'purr-settle', pauseAfterSec: 2.8 },
    ],
  },
  {
    id: 'lazy-lounge',
    weight: 2.0,
    steps: [
      { id: 'tail-wrap', pauseAfterSec: 1.4 },
      { id: 'side-nap', pauseAfterSec: 2.4 },
      { id: 'slow-blink', pauseAfterSec: 2.2 },
    ],
  },
  {
    id: 'curious-watch',
    weight: 2.1,
    steps: [
      { id: 'ear-listen', pauseAfterSec: 1.3 },
      { id: 'curious-tilt', pauseAfterSec: 1.6 },
      { id: 'look-at-you', pauseAfterSec: 2.0 },
      { id: 'tail-sweep', pauseAfterSec: 2.0 },
    ],
  },
  {
    id: 'side-groom',
    weight: 1.7,
    steps: [
      { id: 'groom-chest', pauseAfterSec: 1.5 },
      { id: 'groom-side', pauseAfterSec: 1.8 },
      { id: 'tail-tip', pauseAfterSec: 2.0 },
    ],
  },
  {
    id: 'cinnamon-nap',
    weight: 1.8,
    steps: [
      { id: 'sleepy-nod', pauseAfterSec: 1.5 },
      { id: 'curled-sleep', pauseAfterSec: 2.8 },
    ],
  },
  {
    id: 'cozy-belly',
    weight: 0.9,
    steps: [
      { id: 'tail-sweep', pauseAfterSec: 1.2 },
      { id: 'belly-up', pauseAfterSec: 1.8 },
      { id: 'slow-blink', pauseAfterSec: 2.2 },
    ],
  },
  {
    id: 'playful-chat',
    weight: 1.4,
    steps: [
      { id: 'paw-wave', pauseAfterSec: 1.3 },
      { id: 'curious-tilt', pauseAfterSec: 1.5 },
      { id: 'tail-sweep', pauseAfterSec: 1.8 },
    ],
  },
];

/**
 * Joints the walk cycle owns. A clip touching any of them cannot play while the cat is moving.
 */
const LOCOMOTION_JOINTS = /^(thigh|shin|foot|paw|upper|lower|scap|hip)/;

/** Clips that perform a full-body grounded posture in 3D even if their voxel tracks only touch the spine/head. */
const NON_LEGFREE_ACTIONS = new Set([
  'bow', 'play-bow', 'stalk-crouch', 'loaf', 'curled-sleep', 'side-nap', 'purr-settle',
  'belly-up', 'roll-left', 'roll-right', 'sit', 'pounce', 'hop-catch',
  'potty-pee', 'potty-poop', 'potty-squat', 'potty-dig', 'stretch-front', 'stretch-back',
]);

/** True if this clip leaves the legs and the body's height alone. */
function isLegFree(motion: Motion): boolean {
  if (NON_LEGFREE_ACTIONS.has(motion.id)) return false;
  return motion.tracks.every((track) => {
    const [id, kind] = track.channel.split('.');
    if (id === 'pose') return false;
    if (id === 'root') return kind !== 'position';
    return !LOCOMOTION_JOINTS.test(id);
  });
}

/** Reactions that fire on a state transition rather than on the idle timer. */
const REACTION: Partial<Record<PetState, string>> = {
  dragged: 'startle',
};

/** Resting expression when no clip is driving the face. */
const DEFAULT_EXPRESSION = '安然';

// Unhurried feline pacing:
// - Wait at least 2.6s after stopping before firing an idle routine (let the cat finish sitting & breathe!).
// - Space idle routines / clips 5.5..11.5s apart; subtle leg-free walk flicks 6.5..13s apart.
const SETTLE_GRACE_SEC = 2.6;
const IDLE_GAP_MIN = 5.5;
const IDLE_GAP_MAX = 11.5;
const WALK_AMBIENT_GAP_MIN = 6.5;
const WALK_AMBIENT_GAP_MAX = 13.0;
/** Smooth crossfade length so posture changes melt naturally instead of snapping. */
const BLEND_SECONDS = 0.34;

export interface DirectorFrame {
  /** Channel offsets to hand to the body controller. */
  offsets: Record<string, number>;
  face: FaceState;
  /** Name of the expression currently in effect - a custom face sheet indexes its cells by it. */
  expressionName: string;
  blink: boolean;
  /** True only on frames where face/blink actually changed. */
  faceDirty: boolean;
}

export interface Director {
  update(dt: number, petState: string, moving: boolean): DirectorFrame;
  /** The clip playing right now (or active sequence hold) and how much is left. */
  readonly playing: { id: string; remainingMs: number; legFree: boolean; priority: ActionPriority } | null;
  /** Play a single clip with priority (defaults to 'command' for explicit caller/user/agent actions). */
  play(id: string, priority?: ActionPriority): boolean;
  /** Immediately cancel the currently playing action clip (e.g. when a chased toy moves away). */
  cancel(): void;
  /** Queue a multi-step choreography sequence with priority and inter-step breathing pauses. */
  enqueue(steps: readonly ActionQueueStep[], priority?: ActionPriority): boolean;
  /** Clear pending queued steps at or below `maxPriority` (defaults to 'idle'). */
  clearQueue(maxPriority?: ActionPriority): void;
  /** Number of pending steps waiting in the choreography queue. */
  readonly queueLength: number;
  /** Priority of the currently playing clip, if any. */
  readonly activePriority: ActionPriority | null;
  /** Sync autonomous idle pacing and action weights with Main UI behavior preset & personality sliders. */
  setBehaviorProfile(profile: DirectorBehaviorProfile): void;
  playExpression(name: string, holdMs?: number): boolean;
  readonly actions: readonly Motion[];
  readonly expressionNames: readonly string[];
  readonly currentAction: Motion | null;
  readonly currentExpression: { name: string; held: boolean };
}

function isPetState(value: string): value is PetState {
  return value in STATE_CATEGORIES;
}

interface ActiveClip {
  motion: Motion;
  elapsed: number;
  priority: ActionPriority;
  legFree: boolean;
  pauseAfterSec: number;
}

interface QueuedStep {
  motion: Motion;
  priority: ActionPriority;
  pauseAfterSec: number;
}

export function createDirector(nodeIds: readonly string[], custom?: readonly Motion[]): Director {
  const actions = custom?.length
    ? (custom as Motion[])
    : parseMotions(actionData, nodeIds, Object.keys(expressions), Object.keys(POSES));
  const byId = new Map(actions.map((action) => [action.id, action]));
  const legFree = new Map(actions.map((action) => [action.id, isLegFree(action)]));

  let active: ActiveClip | null = null;
  let queue: QueuedStep[] = [];
  let interStepPauseRemaining = 0;
  let lastSequenceId: string | null = null;
  let blendFrom: Record<string, number> = {};
  let blendTime = 1;
  let lastOffsets: Record<string, number> = {};
  let gap = IDLE_GAP_MIN;
  let sinceAction = 0;
  let settledSeconds = 0;
  let previousState: string | null = null;

  let face: FaceState = { ...expressions[DEFAULT_EXPRESSION] };
  let expressionOverride: { name: string; until: number } | null = null;
  let blink = false;
  let expressionNameNow = DEFAULT_EXPRESSION;
  let blinkEnd = 0;
  let nextBlink = 2.4 + Math.random() * 3.8;
  let clock = 0;

  // Main UI behavior profile: defaults match neutral balanced behavior so unit tests stay deterministic.
  let preset: 'quiet' | 'balanced' | 'lively' = 'balanced';
  const traits = {
    independence: 0.5,
    curiosity: 0.5,
    gentleness: 0.5,
    playfulness: 0.5,
    sleepiness: 0.5,
  };

  function clamp01(value: number | undefined, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
  }

  function rollGap(movingNow: boolean) {
    let lo = movingNow ? WALK_AMBIENT_GAP_MIN : IDLE_GAP_MIN;
    let hi = movingNow ? WALK_AMBIENT_GAP_MAX : IDLE_GAP_MAX;
    if (preset === 'quiet') {
      lo = movingNow ? 11.5 : 12.0;
      hi = movingNow ? 20.0 : 23.0;
    } else if (preset === 'lively') {
      lo = movingNow ? 4.8 : 4.2;
      hi = movingNow ? 9.6 : 8.8;
    }
    // High curiosity/playfulness quickens small actions; high independence/sleepiness slows them down.
    const activeDrive = 1 - ((traits.curiosity + traits.playfulness) / 2 - 0.5) * 0.34;
    const calmDrive = 1 + ((traits.independence + traits.sleepiness) / 2 - 0.5) * 0.28;
    const scale = Math.max(0.65, Math.min(1.55, activeDrive * calmDrive));
    return (lo + Math.random() * (hi - lo)) * scale;
  }

  function sequenceWeight(id: string, baseWeight: number): number {
    let w = baseWeight;
    switch (id) {
      case 'cozy-loaf':
        w *= (0.45 + 1.15 * traits.sleepiness) * (preset === 'quiet' ? 1.45 : preset === 'lively' ? 0.72 : 1);
        break;
      case 'cinnamon-nap':
        w *= (traits.sleepiness < 0.35 ? 0.22 : 0.35 + 1.45 * traits.sleepiness)
          * (preset === 'quiet' ? 1.35 : preset === 'lively' ? 0.65 : 1);
        break;
      case 'lazy-lounge':
        w *= (0.55 + 0.9 * traits.sleepiness) * (0.7 + 0.6 * traits.gentleness);
        break;
      case 'groom-calm':
      case 'side-groom':
        w *= (0.65 + 0.75 * traits.independence) * (0.75 + 0.5 * traits.gentleness);
        break;
      case 'curious-watch':
        w *= (0.35 + 1.45 * traits.curiosity) * (preset === 'lively' ? 1.4 : preset === 'quiet' ? 0.55 : 1);
        break;
      case 'cozy-belly':
        if (preset === 'quiet' || traits.playfulness < 0.35) return 0;
        w *= (0.4 + 1.2 * traits.playfulness) * (0.65 + 0.7 * traits.gentleness);
        break;
      case 'playful-chat':
        if (preset === 'quiet' || (preset === 'balanced' && traits.playfulness < 0.55)) return 0;
        w *= (0.45 + 1.4 * traits.playfulness) * (1.25 - 0.55 * traits.independence) * (preset === 'lively' ? 1.35 : 0.85);
        break;
      default:
        break;
    }
    return Math.max(0, w);
  }

  function clipWeight(action: Motion): number {
    const cat = action.category ?? '';
    let w = CATEGORY_WEIGHT[cat] ?? 1;
    if (cat === '休息') w *= (0.45 + 1.2 * traits.sleepiness) * (preset === 'quiet' ? 1.4 : preset === 'lively' ? 0.72 : 1);
    else if (cat === '探索') w *= (0.4 + 1.4 * traits.curiosity) * (preset === 'lively' ? 1.35 : preset === 'quiet' ? 0.6 : 1);
    else if (cat === '玩耍') {
      if (preset === 'quiet') return 0;
      w *= (0.35 + 1.4 * traits.playfulness) * (preset === 'lively' ? 1.4 : 1);
    } else if (cat === '清洁') w *= 0.65 + 0.75 * traits.independence;
    else if (cat === '互动') w *= (0.65 + 0.75 * traits.gentleness) * (1.15 - 0.35 * traits.independence);
    return Math.max(0, w);
  }

  function start(motion: Motion, priority: ActionPriority, pauseAfterSec = 0) {
    blendFrom = { ...lastOffsets };
    blendTime = 0;
    active = {
      motion,
      elapsed: 0,
      priority,
      legFree: legFree.get(motion.id) ?? false,
      pauseAfterSec,
    };
    interStepPauseRemaining = 0;
    sinceAction = 0;
    gap = rollGap(false);
  }

  function canPreempt(incoming: ActionPriority): boolean {
    if (!active) return true;
    return PRIORITY_RANK[incoming] >= PRIORITY_RANK[active.priority];
  }

  function clearQueueAtOrBelow(maxPriority: ActionPriority) {
    const maxRank = PRIORITY_RANK[maxPriority];
    queue = queue.filter((step) => PRIORITY_RANK[step.priority] > maxRank);
    if (!queue.length) interStepPauseRemaining = 0;
  }

  function pickIdleSequence(): readonly ActionQueueStep[] | null {
    const valid = IDLE_SEQUENCES
      .map((seq) => ({ seq, w: sequenceWeight(seq.id, seq.weight) }))
      .filter(({ seq, w }) =>
        w > 0
        && seq.id !== lastSequenceId
        && seq.steps.length > 0
        && seq.steps.every((s) => {
          const m = byId.get(s.id);
          return Boolean(m && !leavesFloor(m));
        }),
      );
    if (!valid.length) return null;
    let total = 0;
    for (const item of valid) total += item.w;
    let roll = Math.random() * total;
    for (const item of valid) {
      roll -= item.w;
      if (roll <= 0) {
        lastSequenceId = item.seq.id;
        return item.seq.steps;
      }
    }
    const last = valid[valid.length - 1];
    lastSequenceId = last.seq.id;
    return last.seq.steps;
  }

  function pickSingle(petState: PetState, movingNow: boolean): Motion | null {
    const allowed = STATE_CATEGORIES[petState];
    if (!allowed.length) return null;
    let pool = actions.filter((action) => allowed.includes(action.category ?? '') && !leavesFloor(action));
    if (movingNow) {
      pool = pool.filter((action) => legFree.get(action.id));
    } else if (petState === 'idle') {
      // Keep autonomous seated idle calm: never pop up onto all four paws or roll across the floor unprompted!
      const calm = pool.filter((action) => !EARLY_IDLE_DISRUPTIVE.has(action.id));
      if (calm.length) pool = calm;
    }
    const weighted = pool.map((action) => ({ action, w: clipWeight(action) })).filter((item) => item.w > 0);
    if (!weighted.length) return null;
    let total = 0;
    for (const item of weighted) total += item.w;
    let roll = Math.random() * total;
    for (const item of weighted) {
      roll -= item.w;
      if (roll <= 0) return item.action;
    }
    return weighted[weighted.length - 1].action;
  }

  function startFromQueueIfReady(movingNow: boolean): boolean {
    if (active || !queue.length) return false;
    // Skip any pending non-legFree low-priority steps if the cat started walking
    if (movingNow) {
      queue = queue.filter((s) => PRIORITY_RANK[s.priority] >= PRIORITY_RANK.command || (legFree.get(s.motion.id) ?? false));
      if (!queue.length) {
        interStepPauseRemaining = 0;
        return false;
      }
    }
    if (interStepPauseRemaining > 0) return false;
    const next = queue.shift()!;
    start(next.motion, next.priority, next.pauseAfterSec);
    return true;
  }

  return {
    actions,
    expressionNames: Object.keys(expressions),
    get currentAction() {
      return active?.motion ?? null;
    },
    get activePriority() {
      return active?.priority ?? null;
    },
    get queueLength() {
      return queue.length;
    },

    get currentExpression() {
      const held = !!expressionOverride && clock < expressionOverride.until;
      return {
        name: held
          ? expressionOverride!.name
          : active && expressions[active.motion.expression]
            ? active.motion.expression
            : DEFAULT_EXPRESSION,
        held,
      };
    },

    get playing() {
      if (!active) return null;
      return {
        id: active.motion.id,
        remainingMs: Math.max(0, (active.motion.duration - active.elapsed) * 1000),
        legFree: active.legFree,
        priority: active.priority,
      };
    },

    playExpression(name: string, holdMs = 4000) {
      if (!(name in expressions)) return false;
      expressionOverride = { name, until: clock + Math.max(0, holdMs) / 1000 };
      return true;
    },

    play(id: string, priority: ActionPriority = 'command') {
      const motion = byId.get(id);
      if (!motion) return false;
      if (!canPreempt(priority)) return false;
      // Preempting clears any lower-priority pending choreography steps.
      const incomingRank = PRIORITY_RANK[priority];
      queue = queue.filter((step) => PRIORITY_RANK[step.priority] > incomingRank);
      start(motion, priority, 0);
      return true;
    },

    cancel() {
      active = null;
      interStepPauseRemaining = 0;
      queue = [];
    },

    enqueue(steps: readonly ActionQueueStep[], priority: ActionPriority = 'idle') {
      const resolved: QueuedStep[] = [];
      for (const s of steps) {
        const motion = byId.get(s.id);
        if (!motion) continue;
        resolved.push({
          motion,
          priority,
          pauseAfterSec: Math.max(0, s.pauseAfterSec ?? 1.2),
        });
      }
      if (!resolved.length) return false;
      const incomingRank = PRIORITY_RANK[priority];
      if (active && incomingRank < PRIORITY_RANK[active.priority]) {
        // Don't interrupt higher-priority active action; only queue if same/higher than ambient.
        if (incomingRank <= PRIORITY_RANK.ambient) return false;
      }
      if (active && incomingRank > PRIORITY_RANK[active.priority]) {
        // Higher-priority sequence preempts active lower-priority clip and replaces lower queue.
        queue = queue.filter((step) => PRIORITY_RANK[step.priority] >= incomingRank);
        const first = resolved.shift()!;
        queue.unshift(...resolved);
        start(first.motion, first.priority, first.pauseAfterSec);
        return true;
      }
      queue.push(...resolved);
      if (!active && interStepPauseRemaining <= 0) {
        const first = queue.shift()!;
        start(first.motion, first.priority, first.pauseAfterSec);
      }
      return true;
    },

    clearQueue(maxPriority: ActionPriority = 'idle') {
      clearQueueAtOrBelow(maxPriority);
    },

    setBehaviorProfile(profile: DirectorBehaviorProfile) {
      if (!profile) return;
      if (profile.preset === 'quiet' || profile.preset === 'balanced' || profile.preset === 'lively') {
        const changed = profile.preset !== preset;
        preset = profile.preset;
        if (changed) {
          if (preset === 'quiet') clearQueueAtOrBelow('idle');
          gap = rollGap(false);
        }
      }
      const p = profile.personality;
      if (p) {
        traits.independence = clamp01(p.independence, traits.independence);
        traits.curiosity = clamp01(p.curiosity, traits.curiosity);
        traits.gentleness = clamp01(p.gentleness, traits.gentleness);
        traits.playfulness = clamp01(p.playfulness, traits.playfulness);
        traits.sleepiness = clamp01(p.sleepiness, traits.sleepiness);
      }
    },

    update(dt, rawState, moving) {
      clock += dt;
      const petState: PetState = isPetState(rawState) ? rawState : 'idle';

      // Track how long the cat has been calmly settled (not walking).
      if (moving) {
        settledSeconds = 0;
      } else {
        settledSeconds += dt;
      }

      // --- state transitions fire reactions immediately, outranking idle/ambient ---
      if (rawState !== previousState) {
        const reaction = REACTION[petState];
        if (reaction && byId.has(reaction) && canPreempt('reaction')) {
          clearQueueAtOrBelow('idle');
          start(byId.get(reaction)!, 'reaction', 0);
        }
        // Entering play_toy or dragged clears pending idle sequences cleanly.
        if (petState === 'play_toy' || petState === 'dragged') {
          clearQueueAtOrBelow('idle');
        }
        previousState = rawState;
      }

      // --- walking owns the legs, EXCEPT for explicit 'command' clips ---
      if (moving) {
        queue = queue.filter((step) =>
          PRIORITY_RANK[step.priority] >= PRIORITY_RANK.command || (legFree.get(step.motion.id) ?? false),
        );
        if (active && PRIORITY_RANK[active.priority] < PRIORITY_RANK.command && !active.legFree) {
          blendFrom = { ...lastOffsets };
          blendTime = 0;
          active = null;
          interStepPauseRemaining = 0;
        }
      }

      // --- advance inter-step breathing pause & start next queued choreography step ---
      if (!active && queue.length > 0) {
        if (interStepPauseRemaining > 0) {
          interStepPauseRemaining = Math.max(0, interStepPauseRemaining - dt);
        }
        startFromQueueIfReady(moving);
      }

      // --- calm idle / walk-ambient scheduling ---
      if (!active && queue.length === 0) {
        if (moving) {
          // Subtle leg-free texture (tail flick / ear twitch) occasionally while patrolling
          sinceAction += dt;
          if (sinceAction >= gap) {
            const next = pickSingle(petState, true);
            if (next) {
              start(next, 'ambient', 0);
              gap = rollGap(true);
            }
          }
        } else if (petState === 'idle') {
          // Calm settle grace: NEVER fire an idle routine the instant the cat stops walking!
          if (settledSeconds >= SETTLE_GRACE_SEC) {
            sinceAction += dt;
            if (sinceAction >= gap) {
              // Quiet preset favors gentle single clips; balanced/lively favor curated mini-routines.
              const seqChance = preset === 'quiet' ? 0.35 : preset === 'lively' ? 0.65 : 0.68;
              const seq = Math.random() < seqChance ? pickIdleSequence() : null;
              if (seq) {
                // Keep autonomous routines compact (max 2 steps in quiet/lively) so lively cats
                // stay snappy and responsive to wandering instead of staying pinned for 20s.
                const steps = preset === 'balanced' ? seq : seq.slice(0, 2);
                const resolved: QueuedStep[] = steps
                  .map((s) => ({
                    motion: byId.get(s.id)!,
                    priority: 'idle' as const,
                    pauseAfterSec: (s.pauseAfterSec ?? 1.5) * (preset === 'quiet' ? 1.4 : 1),
                  }))
                  .filter((s) => Boolean(s.motion));
                if (resolved.length) {
                  const first = resolved.shift()!;
                  queue.push(...resolved);
                  start(first.motion, first.priority, first.pauseAfterSec);
                }
              } else {
                const next = pickSingle(petState, false);
                if (next) start(next, 'idle', 0);
              }
            }
          } else {
            // Keep timer poised with a short calm breath after settle grace completes
            sinceAction = Math.min(sinceAction, gap - 0.8);
          }
        } else {
          // ai_directed stopped: gentle ambient/idle check
          sinceAction += dt;
          if (sinceAction >= gap) {
            const next = pickSingle(petState, false);
            if (next) start(next, 'ambient', 0);
          }
        }
      }

      if (active) {
        active.elapsed = Math.min(active.motion.duration, active.elapsed + dt);
      }

      // --- crossfade between the previous offsets and the current clip's sample ---
      const target = active ? sampleMotion(active.motion, active.elapsed) : {};
      blendTime = Math.min(1, blendTime + dt / BLEND_SECONDS);
      const weight = blendTime * blendTime * (3 - 2 * blendTime); // smoothstep
      const offsets: Record<string, number> = {};
      for (const channel of new Set([...Object.keys(blendFrom), ...Object.keys(target)])) {
        offsets[channel] = (blendFrom[channel] ?? 0) * (1 - weight) + (target[channel] ?? 0) * weight;
      }
      if (!active && blendTime === 1) for (const channel of Object.keys(offsets)) delete offsets[channel];
      lastOffsets = offsets;

      if (active && active.elapsed >= active.motion.duration) {
        // Begin calm breathing pause before the next queued choreography step!
        interStepPauseRemaining = queue.length > 0 ? active.pauseAfterSec : 0;
        blendFrom = { ...lastOffsets };
        blendTime = 0;
        active = null;
      }

      // --- face: the clip's expression while it plays, resting expression otherwise ---
      if (expressionOverride && clock >= expressionOverride.until) expressionOverride = null;
      const wantedName = expressionOverride
        ? expressionOverride.name
        : active && expressions[active.motion.expression]
          ? active.motion.expression
          : DEFAULT_EXPRESSION;
      const wanted = expressions[wantedName] ?? expressions[DEFAULT_EXPRESSION] ?? Object.values(expressions)[0];
      const mouth: FaceState['mouth'] | undefined =
        offsets['face.tongue'] !== undefined ? (offsets['face.tongue'] > 0.55 ? 'tongue' : 'cat')
        : offsets['face.open'] !== undefined ? (offsets['face.open'] > 0.3 ? 'open' : 'cat')
        : undefined;
      const nextFace: FaceState = mouth && layers.mouth.includes(mouth) ? { ...wanted, mouth } : wanted;

      if (clock >= nextBlink) {
        blinkEnd = clock + 0.13;
        nextBlink = clock + 2.4 + Math.random() * 3.8;
      }
      const nextBlinkState = offsets['face.blink'] !== undefined ? offsets['face.blink'] > 0.5 : clock < blinkEnd;

      const faceDirty =
        wantedName !== expressionNameNow ||
        nextBlinkState !== blink ||
        nextFace.eye !== face.eye || nextFace.brow !== face.brow || nextFace.mouth !== face.mouth ||
        nextFace.ear !== face.ear || nextFace.symbol !== face.symbol;
      face = nextFace;
      expressionNameNow = wantedName;
      blink = nextBlinkState;

      return { offsets, face, expressionName: wantedName, blink, faceDirty };
    },
  };
}

