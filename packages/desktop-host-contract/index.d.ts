// Desktop Shell <-> Animation Director contract (docs/05-technical-architecture.md,
// docs/decisions/001-realtime-desktop.md). Types only, zero runtime, zero dependencies -
// implementations live per-host (e.g. apps/lingxi's Tauri-backed host) and are
// swapped in behind this interface so the renderer/life-engine never import a host SDK
// directly. A future Windows/Linux host, or a plain-browser host for local dev/preview,
// implements the same shape.

export interface WorkArea {
  /** Top-left of the usable desktop area, in OS screen pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
}

export interface CursorPoint {
  /** OS screen pixels, same coordinate space as WorkArea. */
  x: number;
  y: number;
}

/** Geometry only: no text, selected text or key events leave the OS sampler. */
export interface FocusedInput {
  field: { x: number; y: number; width: number; height: number };
  caret: { x: number; y: number; width: number; height: number } | null;
}

/**
 * The desktop shell's job, and only its job: own the OS window and report a
 * normalized view of the environment. It does not know about behavior states,
 * 3D models, or animation - see docs/05's module boundary table.
 */
export interface DesktopHost {
  /** Resolve once the host has determined the monitor to render onto. */
  ready(): Promise<WorkArea>;

  /** Fires whenever the work area changes (resolution/scale change, monitor add/remove). */
  onWorkAreaChange(handler: (area: WorkArea) => void): () => void;

  /**
   * Fires with the OS-level cursor position, polled independently of DOM hit-testing.
   * Required because a click-through window stops receiving ordinary mouse events -
   * see the Rust-side comment in apps/lingxi/src-tauri/src/lib.rs.
   */
  onGlobalCursorMove(handler: (point: CursorPoint) => void): () => void;

  /** Optional on hosts without a native text-focus API. Coordinates match WorkArea. */
  onFocusedInputChange?(handler: (input: FocusedInput | null) => void): () => void;

  /**
   * Toggle whether the window accepts input. `false` while the pointer is over the
   * character's hit region, `true` (click-through) everywhere else. Callers should
   * only invoke this on state change, not every frame - it is an IPC call.
   */
  setClickThrough(ignore: boolean): Promise<void>;

  /** Start an OS-level window drag from the current pointer-down (for "pick up the cat"). */
  beginWindowDrag(): Promise<void>;

  /** Hide the companion window (e.g. fullscreen app / screen recording / user toggle). */
  hide(): Promise<void>;
  show(): Promise<void>;

  /** Quit the whole application (tray menu "Quit"). */
  quit(): Promise<void>;
}

/**
 * What a renderer is capable of. The life engine / animation director must check
 * this before requesting a behavior a given renderer/asset can't perform - see
 * docs/05: "行为层不能请求不存在的能力" (the behavior layer must not request
 * capabilities that do not exist).
 */
export interface RendererCapabilities {
  /** Can move its root position (walk/wander), vs. being a fixed-position sprite. */
  locomotion: boolean;
  /** Can rotate to face a direction independent of locomotion. */
  facing: boolean;
  /** Supports an idle/ambient loop distinct from locomotion. */
  idleAnimation: boolean;
  /** Reports true hit-testing (e.g. raycast against real geometry) vs. a bounding box. */
  preciseHitTest: boolean;
}

/** Logical-pixel inputs; the renderer alone knows the posed model and projection. */
export interface ToyInteractionRequest {
  kind: 'yarn' | 'feather' | 'laser' | 'pet';
  position: { x: number; y: number };
  previousPosition: { x: number; y: number };
  petPosition: { x: number; y: number };
  previousPetPosition: { x: number; y: number };
}
export interface ToyInteraction {
  /** Root destination that brings a front paw to the actual interactive part. */
  target: { x: number; y: number };
  touching: boolean;
  /** First swept contact, preventing a fast ball/cat from tunnelling through. */
  contactPosition?: { x: number; y: number };
  petContactPosition?: { x: number; y: number };
}

export type PettingRegion = 'head' | 'body' | 'belly';

export interface BehaviorProfile {
  preset?: 'quiet' | 'balanced' | 'lively' | string;
  personality?: {
    independence?: number;
    curiosity?: number;
    gentleness?: number;
    playfulness?: number;
    sleepiness?: number;
  };
}

export interface Renderer {
  /** Surface hit on the posed cat; no screen-box approximation. */
  pettingHitTest?(point: { x: number; y: number }, bellyExposed: boolean): PettingRegion | null;
  /** Optional playful tap reaction (e.g., nose boop or paw high-five). */
  boopAt?(point: { x: number; y: number }): 'nose' | 'paw' | 'body' | null;
  readonly capabilities: RendererCapabilities;
  /** Actual body/toy contact; optional for renderers with no physical geometry. */
  toyInteraction?(request: ToyInteractionRequest): ToyInteraction | null;
  /** Mount onto a canvas/container the host owns. */
  mount(container: HTMLElement): void;
  /** Resize the render surface to match the current work area (in CSS pixels). */
  resize(width: number, height: number): void;
  /** Scale the model's on-screen size (1 = default). Also scales the hit-test region. */
  setScale(scale: number): void;
  /**
   * Switch the visual theme ("主题"/皮肤) by id. Optional: a renderer with a single baked-in
   * look simply doesn't implement it, and callers must treat an unknown id as a no-op rather
   * than an error - a persisted theme id can outlive the asset it named.
   */
  setSkin?(id: string): void;
  /** Switch the 3D fluffy kitten model silhouette (lingxi / a / b / c). Optional. */
  setKittenModel?(model: string): void;
  /** Switch the 3D fluffy kitten procedural coat (lingxi / original / 0..35). Optional. */
  setKittenCoat?(coat: string): void;
  /** Switch the humanoid companion model (keqing / huangquan / jinliu / yaemiko / raiden / furina). Optional. */
  setHumanModel?(model: string): void;
  /** Apply humanoid look options (outfit, hair, hosiery, lighting). Optional. */
  setHumanLooks?(looks: Record<string, string>): void;
  /** Switch the wearable accessory ("配饰") by id. Optional: ignored by renderers without accessories. */
  setAccessory?(id: string): void;
  /**
   * Replace the renderer's clip library, expression set and theme catalogue with user-supplied
   * ones. Returns a list of per-file problems; anything that failed validation is NOT applied,
   * so a bad file leaves the built-in version running rather than breaking the character.
   * Optional: a renderer with fixed, baked-in assets simply doesn't offer it.
   */
  applyCustomAssets?(payload: unknown): string[];
  /**
   * Styling for host-drawn UI (the speech bubble) that came out of the last applyCustomAssets.
   * Handed back rather than applied by the renderer: the overlay belongs to the host, and a
   * renderer reaching into the host's DOM would invert the dependency this contract exists for.
   */
  readonly customBubbleStyle?: Record<string, unknown> | null;
  /**
   * Switch the viewing angle ("视角") by preset id. Optional for the same reason as setSkin:
   * a 2D sprite renderer has no camera to aim. Implementations are expected to ease into the
   * new angle rather than cut, since the camera also defines where on screen a given logical
   * position lands.
   */
  setCameraPreset?(id: string): void;
  /**
   * Multiply the model's size by `multiplier` over `seconds`, on top of whatever setScale set.
   * Exists so a scripted performance can sell approach and retreat ("从远处跑过来越来越大")
   * without touching the user's own size preference. Renderers that cannot scale omit it.
   */
  /**
   * Ease the model so its body fills `heightFraction` of the viewport height, or pass null to
   * hand the body back to whatever size the user has chosen.
   *
   * A fraction of the SCREEN rather than a multiple of any size: a set piece has to read the
   * same whether the pet is set to tiny or large (which a multiple of the user's size does not),
   * and it has to FIT (which a multiple of the default size does not - 2.7x default is 110% of
   * a 956px screen at eye level and 159% at the overhead angle, which puts the cat's face above
   * the top of the display). Solved against the body's measured extent at the live camera, so it
   * also survives a camera change and a custom skin with different proportions.
   */
  setPerformanceScale?(heightFraction: number | null, seconds?: number): void;
  /** Update the renderer's autonomous idle behavior profile from Main UI preset & personality sliders. */
  setBehaviorProfile?(profile: BehaviorProfile): void;
  /**
   * Play a named action clip right now, ahead of whatever the renderer's own scheduler would
   * have chosen. Returns false for an unknown id. Optional: a renderer with no clip library
   * has nothing to play.
   */
  playAction?(id: string): boolean;
  /** Immediately interrupt the current action clip (e.g. so the cat bolts after a moving laser or rolling yarn ball). */
  cancelAction?(): void;
  /** Hold a named expression for `holdMs` (renderer's choice of default). False if unknown. */
  playExpression?(name: string, holdMs?: number): boolean;
  /**
   * The action clip currently playing, if any, and how long is left of it. A host uses this to
   * keep the character still for the clip's duration - an action and locomotion both want the
   * body, and a cat that walks out from under its own grooming animation reads as broken.
   */
  readonly playingAction?: { id: string; remainingMs: number; legFree: boolean; priority?: string } | null;
  /** Ground the character covered by itself since last asked (logical px) - a pounce that has landed - for the host to
   *  move the simulation on by (life engine `lunge`); null when there is none. Asked once a frame, after render. */
  takeLunge?(): { x: number; y: number } | null;
  /** Live rendered screen anchor (logical CSS px) of the cat's feet when decoupled from engine.position. */
  visualPosition?(): { x: number; y: number } | null;
  /** Where the character's head currently is on screen, for anchoring overlays like a speech
   *  bubble. Same logical pixel space as resize/render. */
  headScreenPoint?(): { x: number; y: number };
  /** Where the cat's rump is on screen (logical px) - under the root of its tail - for what a set piece has come out of it. */
  /** Just under the root of the tail (CSS px); `onGround`: the floor straight below it. */
  rumpScreenPoint?(onGround?: boolean): { x: number; y: number };
  /**
   * How far the drawn character reaches from its anchor point, in logical screen pixels at the
   * current scale and camera. A host uses this to decide how close to each screen edge the
   * character may go - a single margin cannot be right for all four edges when the anchor is
   * not the centre of the body.
   */
  screenExtent?(): { above: number; below: number; halfWidth: number };
  /**
   * The expression showing right now, and whether it is explicitly held or implied by the clip
   * that happens to be playing. Needed so a driver can verify that the face it asked for is the
   * face on screen - without it, a misspelled expression name is indistinguishable from a
   * correct one at every layer above the renderer.
   */
  readonly currentExpression?: { name: string; held: boolean };
  /**
   * How far the head is turned relative to the body, radians. The body's heading and the head's
   * glance are independent - a character can be facing you squarely and still looking sideways -
   * so reading one tells you nothing about the other.
   */
  readonly headYaw?: number;
  /**
   * The fastest pace (logical px/s) this renderer can walk at, at its current size and camera, with
   * paws that still plant: a host scales its wandering down to it. Null or absent when any pace
   * works (procedural legs). Exists because a clip-driven character drawn small covers few pixels
   * per stride - at the voxel cat's pace the realistic cat's paws skated across the desktop.
   */
  locomotionPace?(): number | null;
  /**
   * The pace (logical px/s) this renderer's run reads right at - a sprint at a believable gallop cadence - for a host's
   * chases. Null or absent leaves the host's own chase pace (a multiple of the walk).
   */
  sprintPace?(): number | null;
  /**
   * True once the renderer cannot draw what it holds any more - its WebGL context came back after a loss, but textures
   * decoded to GPU-backed image bitmaps did not (a restarted GPU process: the cat's textured parts drew black). A host
   * builds it afresh.
   */
  readonly needsRebuild?: boolean;
  /** Dev probe only (see apps/lingxi/src/probe-unproject.ts); never called in production. */
  probeUnproject?(screenX: number, screenY: number): boolean;
  /**
   * Machine-readable description of everything this renderer supports - clips, expressions,
   * themes, camera angles. Exists so a control surface (debug console, external agent) can be
   * built from what the renderer actually has, rather than from a hand-maintained list that
   * drifts. Shape is renderer-defined; callers treat it as opaque data to display or forward.
   */
  describeCapabilities?(): unknown;
  /**
   * Apply one frame of life-engine state. `position` is in the same logical (CSS-pixel)
   * space as `resize` was called with. `cursor` (same space, null if unknown/off-desktop)
   * lets a 3D renderer draw contact responses. `pointer.engaged` is the rendered silhouette
   * hit when the host supports precise hit testing.
   */
  render(
    state: {
      state: string;
      position: { x: number; y: number };
      facing: 1 | -1;
      pointer?: { engaged: boolean; byUser: boolean };
      pettingContact?: boolean;
      toy?: { kind: string; position: { x: number; y: number }; charge?: number; aiming?: { x: number; y: number } | null } | null;
    },
    deltaSeconds: number,
    cursor: { x: number; y: number } | null,
  ): void;
  /** True if the given point (CSS pixels, same space as resize/render) hits the model. */
  hitTest(point: { x: number; y: number }, precise?: boolean): boolean;
  dispose(): void;
}
