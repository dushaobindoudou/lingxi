import * as THREE from 'three';

/**
 * 1:1 Port of StockingHemDrag.cs (Assets/Scripts/Stockings/StockingHemDrag.cs):
 * Authentic friction-based stocking roll-down & full take-off simulation!
 *   - Works on BOTH full-length stockings AND thigh-highs (dragging vertically down on the thigh
 *     gathers the top cuff downward with real knee/calf/heel static+kinetic friction Breakaway!).
 *   - Sideways pull switches cleanly to 120Hz fabric stretch/tear (gesture disambiguation).
 *   - Pulling the rolled cuff past the ankle & off the toe sets `clearedToe = true`, smoothly
 *     detaching the stocking into a held 3D folded cloth bundle that throws/drops onto the floor!
 */

export interface HemDragState {
  held: boolean;
  side: -1 | 1;
  gripU: number;
  band: number;          // current stocking cuff height (metres)
  localOffset: number;   // elastic lead of gripped side ahead of far cuff
  tension: number;       // 0..1 breakaway tension (drives audio + leg reaction)
  slipSpeed: number;
  clearedToe: boolean;
  settled: boolean;
  legTravel: THREE.Vector3;
}

export class StockingHemDrag {
  private held = false;
  private side: -1 | 1 = 1;
  private gripU = 0.5;
  private band = 0.92;
  private rawTop = 0.92;
  private origTop = 0.92;
  private lowerLimit = 0.0;
  private localOffset = 0;
  private velocity = 0;
  private slipDir = 0;
  private slipSpeed = 0;
  private tension = 0;
  private toeTime = 0;
  private clearingToe = false;
  private settling = false;
  private startPixel = new THREE.Vector2();
  private lastPixel = new THREE.Vector2();
  private startBand = 0.92;
  private pixelsPerMeter = 420;
  private sliding = false;
  private switchedToStretch = false;
  private autoMode = false;
  private autoTarget = -0.04;
  private autoUnshoeFlag = false;
  private legTravel = new THREE.Vector3();

  get isHeld(): boolean {
    return this.held;
  }

  get isActive(): boolean {
    return this.held || this.settling || this.autoMode;
  }

  get didClearToe(): boolean {
    return (this.held || this.autoMode) && this.toeTime > 0 && (this.rawTop < -0.015 || this.toeTime >= 0.09);
  }

  /** True if user dragged downward past the ankle while wearing a shoe -> engine should auto-slip that shoe off! */
  consumeAutoUnshoeRequest(): boolean {
    if (!this.autoUnshoeFlag) return false;
    this.autoUnshoeFlag = false;
    this.lowerLimit = -0.03;
    return true;
  }

  get didSwitchToStretch(): boolean {
    return this.switchedToStretch;
  }

  getState(): HemDragState {
    return {
      held: this.held,
      side: this.side,
      gripU: this.gripU,
      band: this.band,
      localOffset: this.localOffset,
      tension: this.tension,
      slipSpeed: this.held ? this.slipSpeed : 0,
      clearedToe: this.didClearToe,
      settled: !this.held && !this.settling,
      legTravel: this.legTravel,
    };
  }

  /**
   * Begin a cuff/roll-down drag on either a thigh-high OR a full-length stocking!
   * @param side +1 left leg (+X), -1 right leg (-X)
   * @param currentHem current top height of this leg's stocking
   * @param origTop full rest height (e.g. 0.686 thigh-high, 0.92 full-length)
   * @param gripU cylindrical chart U around leg (0..1)
   * @param gripY vertical hit height on leg
   * @param pixel screen pixel at pointerdown
   * @param pixelsPerMeter projected screen pixels per metre at leg depth
   * @param unshod true if this foot has shoes removed (allows full take-off past toe!)
   * @param forceVerticalMode true if user grabbed directly near the visible cuff rim
   */
  begin(
    side: -1 | 1,
    currentHem: number,
    origTop: number,
    gripU: number,
    gripY: number,
    pixel: THREE.Vector2,
    pixelsPerMeter: number,
    unshod: boolean,
    forceVerticalMode: boolean,
  ): void {
    this.side = side;
    this.origTop = origTop;
    // When wearing shoes, cuff stops at ankle/shoe top (0.14m); when barefoot, slides all the way off toe (0.0m)!
    this.lowerLimit = unshod ? -0.03 : 0.14;
    this.gripU = gripU;
    this.band = currentHem;
    this.rawTop = currentHem;
    this.startBand = currentHem;
    this.startPixel.copy(pixel);
    this.lastPixel.copy(pixel);
    this.pixelsPerMeter = Math.max(120, pixelsPerMeter);
    this.velocity = 0;
    this.slipDir = 0;
    this.slipSpeed = 0;
    this.localOffset = 0;
    this.tension = 0;
    this.toeTime = 0;
    this.clearingToe = false;
    this.settling = false;
    this.sliding = forceVerticalMode;
    this.switchedToStretch = false;
    this.autoMode = false;
    this.autoUnshoeFlag = false;
    this.held = true;
    // If grabbing middle of full-length stocking and pulling downward, start bringing the hem smoothly down from gripY+0.08
    if (!forceVerticalMode && currentHem > gripY + 0.12) {
      this.startBand = Math.min(currentHem, gripY + 0.14);
    }
  }

  /** Smooth interactive animated stocking take-off (rolls cuff visibly past knee -> calf -> ankle -> off toe!) */
  beginAutoTakeOff(side: -1 | 1, currentHem: number, origTop: number): void {
    this.side = side;
    this.origTop = origTop;
    this.lowerLimit = -0.03;
    this.gripU = 0.5;
    this.band = Math.max(0.06, currentHem);
    this.rawTop = this.band;
    this.startBand = this.band;
    this.velocity = 0;
    this.slipDir = 0;
    this.slipSpeed = 0;
    this.localOffset = 0;
    this.tension = 0;
    this.toeTime = 0;
    this.clearingToe = false;
    this.settling = false;
    this.sliding = true;
    this.switchedToStretch = false;
    this.autoUnshoeFlag = false;
    this.autoMode = true;
    this.autoTarget = -0.04;
    this.held = true;
  }

  /**
   * Process pointer movement. Returns true if user dragged laterally (indicating
   * they want to stretch/tear the stocking fabric sideways rather than roll down the cuff!).
   */
  drag(pixel: THREE.Vector2): boolean {
    if (!this.held || this.autoMode) return false;
    this.lastPixel.copy(pixel);
    const dx = pixel.x - this.startPixel.x;
    const dy = pixel.y - this.startPixel.y; // +dy = downward on screen!

    if (!this.sliding) {
      const dist = Math.hypot(dx, dy);
      if (dist < 7) return false;
      // Generous downward cone (dy > |dx| * 0.62) locks into cuff roll-down / take-off!
      // Clear lateral / outward pull switches smoothly into 120Hz fabric stretch & tear!
      if (Math.abs(dx) > Math.max(0, dy) * 1.45 || (dy < -8 && this.band >= this.origTop - 0.01)) {
        this.switchedToStretch = true;
        this.held = false;
        return true;
      }
      this.sliding = true;
    }

    // Screen +Y is downward -> lowers cuff height!
    const deltaMeters = -dy / this.pixelsPerMeter;
    const desired = this.startBand + deltaMeters * 1.25;
    // If user keeps pulling downward past ankle while wearing a shoe, trigger smooth auto-unshoe so take-off never stalls!
    if (this.lowerLimit > 0 && desired < 0.085) {
      this.autoUnshoeFlag = true;
    }
    this.rawTop = THREE.MathUtils.clamp(desired, this.lowerLimit - 0.05, this.origTop + 0.03);
    this.legTravel.set(0, deltaMeters, 0.12 * Math.abs(deltaMeters));
    return false;
  }

  /** Ported from StockingHemDrag.cs::Breakaway (static friction spikes over knee, calf & heel) */
  private breakaway(height: number, direction: number): number {
    const knee = 0.48;
    const overKnee = THREE.MathUtils.clamp(1 - Math.abs(height - knee) / 0.083, 0, 1);
    const overCalf = THREE.MathUtils.clamp(1 - Math.abs(height - (knee - 0.14)) / 0.095, 0, 1);
    const rolled = THREE.MathUtils.clamp((this.origTop - height) / Math.max(0.2, this.origTop), 0, 1);
    if (height < 0.22) {
      const heel = 1 - THREE.MathUtils.smoothstep(Math.abs(height - 0.085) / 0.048, 0, 1);
      return THREE.MathUtils.lerp(0.008, 0.038, THREE.MathUtils.smoothstep(height / 0.22, 0, 1)) + 0.012 * heel;
    }
    return (
      0.026 +
      0.018 * THREE.MathUtils.smoothstep(overKnee, 0, 1) +
      (direction > 0 ? 0.012 : 0.006) * THREE.MathUtils.smoothstep(overCalf, 0, 1) +
      0.006 * rolled
    );
  }

  release(immediate = false): void {
    if (!this.held && !this.settling && !this.autoMode) return;
    this.held = false;
    this.autoMode = false;
    if (immediate) {
      this.settling = false;
      this.localOffset = 0;
      this.tension = 0;
      this.velocity = 0;
    } else {
      this.settling = true;
    }
  }

  tick(dt: number): number {
    const h = Math.min(0.05, Math.max(1 / 240, dt));
    if (this.autoMode) {
      // Advance rawTop downward at realistic human hand speed (~0.36 m/s) so user clearly enjoys cuff rolling down!
      this.rawTop = Math.max(this.autoTarget, this.rawTop - 0.36 * h);
      this.legTravel.set(0, -0.32, 0.06);
    }
    if (this.held) {
      const target = THREE.MathUtils.clamp(this.rawTop, this.lowerLimit - 0.04, this.origTop + 0.02);
      const stretch = target - this.band;
      const dir = Math.sign(stretch);
      const staticThresh = this.breakaway(this.band, dir);

      if (this.slipDir * stretch <= 0) {
        this.velocity = 0;
        if (Math.abs(stretch) >= staticThresh) {
          this.slipDir = dir;
        } else {
          this.slipDir = 0;
        }
      }

      if (this.slipDir !== 0) {
        // Running kinetic friction is lower than static breakaway -> satisfying slip!
        const kinetic = staticThresh * 0.45;
        const drive = stretch - this.slipDir * kinetic;
        const accel = drive * 165 - this.velocity * 18;
        this.velocity += accel * h;
        const prevBand = this.band;
        this.band = THREE.MathUtils.clamp(this.band + this.velocity * h, Math.max(0, this.lowerLimit), this.origTop);
        this.slipSpeed = Math.abs(this.band - prevBand) / h;
        if (Math.abs(this.band - target) < 0.003 && Math.abs(this.velocity) < 0.02) {
          this.slipDir = 0;
          this.velocity = 0;
        }
      } else {
        this.slipSpeed = 0;
      }

      this.localOffset = THREE.MathUtils.clamp(target - this.band, -0.055, 0.055);
      this.tension = THREE.MathUtils.clamp(Math.abs(this.localOffset) / Math.max(0.015, staticThresh), 0, 1);

      // Past toe clearance timer (triggers authentic full take-off into 3D folded stocking!)
      if (this.lowerLimit < 0 && this.band <= 0.045 && this.rawTop <= 0.02) {
        this.clearingToe = true;
        this.toeTime += h;
      } else {
        this.clearingToe = false;
        this.toeTime = Math.max(0, this.toeTime - h * 2);
      }
    } else if (this.settling) {
      const decay = Math.exp(-16 * h);
      this.localOffset *= decay;
      this.tension *= decay;
      this.velocity *= decay;
      if (Math.abs(this.localOffset) < 0.0005 && this.tension < 0.005) {
        this.localOffset = 0;
        this.tension = 0;
        this.settling = false;
      }
    }
    return this.band;
  }
}
