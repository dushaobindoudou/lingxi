/**
 * Zero-copy JS <-> Rust/WASM bridge for Silk Studio's unified physics kernel:
 *   - 60 Hz XPBD Skirt Solver (with 5 leg/hip capsules + up to 4 pins)
 *   - 60 Hz Outfit Spring-Chain Solver (hair / ribbons / sleeves / bows + body capsules)
 *   - 120 Hz Local Subdivided Stocking Patch Solver (tension / lift / tear threshold)
 *   - 60 Hz Folded Stocking Floor Solver (2x loose cloth bundles on floor)
 */

export interface PhysicsExports {
  memory: WebAssembly.Memory;
  // Skirt XPBD
  skirt_rest_ptr(): number;
  skirt_target_ptr(): number;
  skirt_pos_ptr(): number;
  skirt_capsules_ptr(): number;
  skirt_init(cols: number, rows: number): void;
  skirt_set_capsule_count(count: number): void;
  skirt_set_wind(wx: number, wy: number, wz: number): void;
  skirt_grab(idx: number, gx: number, gy: number, gz: number): void;
  skirt_pin_current(): number;
  skirt_clear_pins(): void;
  skirt_pin_count(): number;
  skirt_last_penetrations(): number;
  skirt_step(dt: number, substeps: number): void;
  // Outfit Spring Chains
  outfit_params_ptr(): number;
  outfit_target_ptr(): number;
  outfit_pos_ptr(): number;
  outfit_capsules_ptr(): number;
  outfit_init(count: number): void;
  outfit_set_capsule_count(count: number): void;
  outfit_set_wind(wx: number, wy: number, wz: number): void;
  outfit_step(dt: number): void;
  // 120 Hz Stocking Patch
  patch_rest_ptr(): number;
  patch_normal_ptr(): number;
  patch_pos_ptr(): number;
  patch_meta_ptr(): number;
  patch_init_grid(rings: number, sectors: number, radius: number, elasticity: number): void;
  patch_set_leg_capsule(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    r0: number, r1: number,
  ): void;
  patch_set_grip(held: number, gx: number, gy: number, gz: number): void;
  patch_max_strain(): number;
  patch_is_torn(): number;
  patch_step(dt: number): void;
  // Loose Folded Stocking Floor Sheets
  folded_pos_ptr(side: number): number;
  folded_spawn(
    side: number,
    ox: number, oy: number, oz: number,
    vx: number, vy: number, vz: number,
    floorY: number,
  ): void;
  folded_set_hold(side: number, held: number, gx: number, gy: number, gz: number): void;
  folded_release_with_vel(side: number, vx: number, vy: number, vz: number): void;
  folded_hide(side: number): void;
  folded_step(side: number, dt: number): void;
}

export interface CapsuleSpec {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  r0: number; r1: number;
}

export interface ChainParamSpec {
  frequency: number;
  damping: number;
  maxTravel: number;
  breeze: number;
  phase: number;
  group: number;
}

export class SilkWasmPhysics {
  readonly wasm: PhysicsExports;

  private constructor(exports: PhysicsExports) {
    this.wasm = exports;
  }

  static async load(url = './assets/silk_physics_wasm.wasm'): Promise<SilkWasmPhysics> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to fetch WASM physics kernel (${resp.status}): ${url}`);
    const bytes = await resp.arrayBuffer();
    return SilkWasmPhysics.fromBytes(bytes);
  }

  static async fromBytes(bytes: BufferSource): Promise<SilkWasmPhysics> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new SilkWasmPhysics(instance.exports as unknown as PhysicsExports);
  }

  private f32(ptr: number, count: number): Float32Array {
    return new Float32Array(this.wasm.memory.buffer, ptr, count);
  }

  // ── 1. Skirt XPBD ────────────────────────────────────────────────────────
  initSkirt(cols: number, rows: number, restPositions: Float32Array): void {
    const n = cols * rows;
    this.f32(this.wasm.skirt_rest_ptr(), n * 3).set(restPositions.subarray(0, n * 3));
    this.wasm.skirt_init(cols, rows);
  }

  setSkirtTargets(targets: Float32Array, count: number): void {
    this.f32(this.wasm.skirt_target_ptr(), count * 3).set(targets.subarray(0, count * 3));
  }

  setSkirtCapsules(capsules: readonly CapsuleSpec[]): void {
    const buf = this.f32(this.wasm.skirt_capsules_ptr(), capsules.length * 8);
    for (let i = 0; i < capsules.length; i++) {
      const c = capsules[i];
      const o = i * 8;
      buf[o] = c.ax; buf[o + 1] = c.ay; buf[o + 2] = c.az;
      buf[o + 3] = c.bx; buf[o + 4] = c.by; buf[o + 5] = c.bz;
      buf[o + 6] = c.r0; buf[o + 7] = c.r1;
    }
    this.wasm.skirt_set_capsule_count(capsules.length);
  }

  stepSkirt(dt: number, substeps = 2): void {
    this.wasm.skirt_step(dt, substeps);
  }

  readSkirtPositions(count: number): Float32Array {
    return this.f32(this.wasm.skirt_pos_ptr(), count * 3);
  }

  grabSkirt(idx: number, x: number, y: number, z: number): void {
    this.wasm.skirt_grab(idx, x, y, z);
  }

  releaseSkirtGrab(): void {
    this.wasm.skirt_grab(-1, 0, 0, 0);
  }

  pinCurrentSkirt(): number {
    return this.wasm.skirt_pin_current();
  }

  clearSkirtPins(): void {
    this.wasm.skirt_clear_pins();
  }

  getSkirtPinCount(): number {
    return this.wasm.skirt_pin_count();
  }

  getSkirtLastPenetrations(): number {
    return this.wasm.skirt_last_penetrations();
  }

  // ── 2. Outfit Spring Chains ──────────────────────────────────────────────
  initOutfit(params: readonly ChainParamSpec[]): void {
    const n = params.length;
    const buf = this.f32(this.wasm.outfit_params_ptr(), n * 6);
    for (let i = 0; i < n; i++) {
      const p = params[i];
      const o = i * 6;
      buf[o] = p.frequency;
      buf[o + 1] = p.damping;
      buf[o + 2] = p.maxTravel;
      buf[o + 3] = p.breeze;
      buf[o + 4] = p.phase;
      buf[o + 5] = p.group;
    }
    this.wasm.outfit_init(n);
  }

  setOutfitTargets(targets: Float32Array, count: number): void {
    this.f32(this.wasm.outfit_target_ptr(), count * 3).set(targets.subarray(0, count * 3));
  }

  setOutfitCapsules(capsules: readonly CapsuleSpec[]): void {
    const buf = this.f32(this.wasm.outfit_capsules_ptr(), capsules.length * 8);
    for (let i = 0; i < capsules.length; i++) {
      const c = capsules[i];
      const o = i * 8;
      buf[o] = c.ax; buf[o + 1] = c.ay; buf[o + 2] = c.az;
      buf[o + 3] = c.bx; buf[o + 4] = c.by; buf[o + 5] = c.bz;
      buf[o + 6] = c.r0; buf[o + 7] = c.r1;
    }
    this.wasm.outfit_set_capsule_count(capsules.length);
  }

  stepOutfit(dt: number): void {
    this.wasm.outfit_step(dt);
  }

  readOutfitPositions(count: number): Float32Array {
    return this.f32(this.wasm.outfit_pos_ptr(), count * 3);
  }

  // ── 3. 120 Hz Stocking Patch ─────────────────────────────────────────────
  initPatch(
    rings: number,
    sectors: number,
    radius: number,
    elasticity: number,
    restPos: Float32Array,
    normals: Float32Array,
  ): void {
    const count = 1 + rings * sectors;
    this.f32(this.wasm.patch_rest_ptr(), count * 3).set(restPos.subarray(0, count * 3));
    this.f32(this.wasm.patch_normal_ptr(), count * 3).set(normals.subarray(0, count * 3));
    this.wasm.patch_init_grid(rings, sectors, radius, elasticity);
  }

  setPatchLegCapsule(c: CapsuleSpec): void {
    this.wasm.patch_set_leg_capsule(c.ax, c.ay, c.az, c.bx, c.by, c.bz, c.r0, c.r1);
  }

  setPatchGrip(held: boolean, gx: number, gy: number, gz: number): void {
    this.wasm.patch_set_grip(held ? 1 : 0, gx, gy, gz);
  }

  stepPatch(dt: number): { maxStrain: number; torn: boolean } {
    this.wasm.patch_step(dt);
    return {
      maxStrain: this.wasm.patch_max_strain(),
      torn: this.wasm.patch_is_torn() !== 0,
    };
  }

  readPatchPositions(count: number): Float32Array {
    return this.f32(this.wasm.patch_pos_ptr(), count * 3);
  }

  readPatchMeta(count: number): Float32Array {
    return this.f32(this.wasm.patch_meta_ptr(), count * 4);
  }

  // ── 4. Folded Stocking Floor Cloth ───────────────────────────────────────
  spawnFolded(
    side: 0 | 1,
    origin: [number, number, number],
    vel: [number, number, number] = [0, 0.25, 0.35],
    floorY = 0.004,
  ): void {
    this.wasm.folded_spawn(side, origin[0], origin[1], origin[2], vel[0], vel[1], vel[2], floorY);
  }

  setFoldedHold(side: 0 | 1, held: boolean, gx: number, gy: number, gz: number): void {
    this.wasm.folded_set_hold(side, held ? 1 : 0, gx, gy, gz);
  }

  releaseFolded(side: 0 | 1, vx: number, vy: number, vz: number): void {
    this.wasm.folded_release_with_vel(side, vx, vy, vz);
  }

  hideFolded(side: 0 | 1): void {
    this.wasm.folded_hide(side);
  }

  stepFolded(side: 0 | 1, dt: number): Float32Array {
    this.wasm.folded_step(side, dt);
    return this.f32(this.wasm.folded_pos_ptr(side), 45 * 3);
  }
}
