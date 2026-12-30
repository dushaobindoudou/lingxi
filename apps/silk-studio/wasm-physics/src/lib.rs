//! Silk Studio Pure Rust -> WASM Unified Physics Kernel
//! ====================================================
//! Four zero-GC, high-frequency solvers ported from LcL-SilkAndShade:
//!   1. SkirtXpbdSolver    (60 Hz XPBD distance/bending + 5 leg/hip capsules + up to 4 pins)
//!   2. OutfitChainSolver  (60 Hz hair/ribbon/sleeve/bow spring chains + body capsules + wind)
//!   3. StockingPatchSolver(120 Hz local subdivided knit mass-spring + strain/tear limit)
//!   4. LooseClothSolver   (60 Hz 2x folded stocking sheets on floor + throw/pickup/leg push)
//!
//! ABI: Raw C exports over shared linear memory (zero wasm-bindgen glue needed).

#![allow(static_mut_refs)]

#[derive(Copy, Clone, Default)]
#[repr(C)]
struct Vec3 {
    x: f32,
    y: f32,
    z: f32,
}

impl Vec3 {
    #[inline]
    const fn new(x: f32, y: f32, z: f32) -> Self {
        Self { x, y, z }
    }
    #[inline]
    fn add(self, o: Self) -> Self {
        Self::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }
    #[inline]
    fn sub(self, o: Self) -> Self {
        Self::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }
    #[inline]
    fn scale(self, s: f32) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }
    #[inline]
    fn dot(self, o: Self) -> f32 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }
    #[inline]
    fn len_sq(self) -> f32 {
        self.dot(self)
    }
    #[inline]
    fn len(self) -> f32 {
        self.len_sq().sqrt()
    }
    #[inline]
    fn norm(self) -> Self {
        let l = self.len();
        if l > 1e-7 {
            self.scale(1.0 / l)
        } else {
            Self::new(0.0, 1.0, 0.0)
        }
    }
}

#[derive(Copy, Clone, Default)]
#[repr(C)]
struct Capsule {
    ax: f32,
    ay: f32,
    az: f32,
    bx: f32,
    by: f32,
    bz: f32,
    r0: f32,
    r1: f32,
}

impl Capsule {
    #[inline]
    fn project(&self, p: &mut Vec3) -> bool {
        let sx = self.bx - self.ax;
        let sy = self.by - self.ay;
        let sz = self.bz - self.az;
        let len_sq = sx * sx + sy * sy + sz * sz;
        let inv = if len_sq > 1e-7 { 1.0 / len_sq } else { 0.0 };
        let px = p.x - self.ax;
        let py = p.y - self.ay;
        let pz = p.z - self.az;
        let t = ((px * sx + py * sy + pz * sz) * inv).clamp(0.0, 1.0);
        let r = self.r0 + (self.r1 - self.r0) * t;
        let dx = px - sx * t;
        let dy = py - sy * t;
        let dz = pz - sz * t;
        let d2 = dx * dx + dy * dy + dz * dz;
        if d2 >= r * r || d2 < 1e-12 {
            return false;
        }
        let push = r / d2.sqrt() - 1.0;
        p.x += dx * push;
        p.y += dy * push;
        p.z += dz * push;
        true
    }
}

// ============================================================================
// 1. SKIRT XPBD SOLVER (ported from SkirtSimulation.cs)
// ============================================================================

const MAX_SKIRT_NODES: usize = 256;
const MAX_SKIRT_LINKS: usize = 2048;
const MAX_CAPSULES: usize = 12;
const MAX_PINS: usize = 4;

#[derive(Copy, Clone, Default)]
struct Quat {
    x: f32,
    y: f32,
    z: f32,
    w: f32,
}

impl Quat {
    const IDENTITY: Self = Self { x: 0.0, y: 0.0, z: 0.0, w: 1.0 };

    #[inline]
    fn from_to(a: Vec3, b: Vec3) -> Self {
        let u = a.norm();
        let v = b.norm();
        let d = u.dot(v).clamp(-1.0, 1.0);
        if d > 0.99999 {
            return Self::IDENTITY;
        }
        if d < -0.99999 {
            let mut axis = Vec3::new(1.0, 0.0, 0.0).cross(u);
            if axis.len_sq() < 1e-6 {
                axis = Vec3::new(0.0, 1.0, 0.0).cross(u);
            }
            let ax = axis.norm();
            return Self { x: ax.x, y: ax.y, z: ax.z, w: 0.0 };
        }
        let c = u.cross(v);
        let q = Self { x: c.x, y: c.y, z: c.z, w: 1.0 + d };
        let l = (q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w).sqrt().max(1e-7);
        Self { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l }
    }

    #[inline]
    fn scale_angle(self, t: f32) -> Self {
        let w = self.w.clamp(-1.0, 1.0);
        let sin_half = (1.0 - w * w).max(0.0).sqrt();
        if sin_half < 1e-5 {
            return Self::IDENTITY;
        }
        let half_ang = sin_half.atan2(w) * t;
        let s = half_ang.sin() / sin_half;
        Self { x: self.x * s, y: self.y * s, z: self.z * s, w: half_ang.cos() }
    }

    #[inline]
    fn rotate(self, v: Vec3) -> Vec3 {
        let qv = Vec3::new(self.x, self.y, self.z);
        let t = qv.cross(v).scale(2.0);
        v.add(t.scale(self.w)).add(qv.cross(t))
    }
}

impl Vec3 {
    #[inline]
    fn cross(self, o: Self) -> Self {
        Self::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }
}

#[inline]
fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = ((x - edge0) / (edge1 - edge0).max(1e-6)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[derive(Copy, Clone, Default)]
struct Link {
    a: u16,
    b: u16,
    rest_len: f32,
    compliance: f32,
    lambda: f32,
}

struct SkirtState {
    cols: usize,
    rows: usize,
    count: usize,
    link_count: usize,
    rest: [Vec3; MAX_SKIRT_NODES],
    target: [Vec3; MAX_SKIRT_NODES],
    guide: [Vec3; MAX_SKIRT_NODES],
    pos: [Vec3; MAX_SKIRT_NODES],
    prev: [Vec3; MAX_SKIRT_NODES],
    inv_mass: [f32; MAX_SKIRT_NODES],
    links: [Link; MAX_SKIRT_LINKS],
    capsules: [Capsule; MAX_CAPSULES],
    capsule_count: usize,
    grab_idx: i32,
    grab_goal: Vec3,
    pin_ids: [i32; MAX_PINS],
    pin_pos: [Vec3; MAX_PINS],
    pin_count: usize,
    wind: Vec3,
    clock: f32,
    penetration_count: u32,
}

static mut SKIRT: SkirtState = SkirtState {
    cols: 0,
    rows: 0,
    count: 0,
    link_count: 0,
    rest: [Vec3::new(0.0, 0.0, 0.0); MAX_SKIRT_NODES],
    target: [Vec3::new(0.0, 0.0, 0.0); MAX_SKIRT_NODES],
    guide: [Vec3::new(0.0, 0.0, 0.0); MAX_SKIRT_NODES],
    pos: [Vec3::new(0.0, 0.0, 0.0); MAX_SKIRT_NODES],
    prev: [Vec3::new(0.0, 0.0, 0.0); MAX_SKIRT_NODES],
    inv_mass: [1.0; MAX_SKIRT_NODES],
    links: [Link { a: 0, b: 0, rest_len: 0.0, compliance: 0.0, lambda: 0.0 }; MAX_SKIRT_LINKS],
    capsules: [Capsule { ax: 0.0, ay: 0.0, az: 0.0, bx: 0.0, by: 0.0, bz: 0.0, r0: 0.0, r1: 0.0 }; MAX_CAPSULES],
    capsule_count: 0,
    grab_idx: -1,
    grab_goal: Vec3::new(0.0, 0.0, 0.0),
    pin_ids: [-1; MAX_PINS],
    pin_pos: [Vec3::new(0.0, 0.0, 0.0); MAX_PINS],
    pin_count: 0,
    wind: Vec3::new(0.14, 0.0, 0.08),
    clock: 0.0,
    penetration_count: 0,
};

#[no_mangle]
pub extern "C" fn skirt_rest_ptr() -> *mut f32 {
    unsafe { SKIRT.rest.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn skirt_target_ptr() -> *mut f32 {
    unsafe { SKIRT.target.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn skirt_pos_ptr() -> *mut f32 {
    unsafe { SKIRT.pos.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn skirt_capsules_ptr() -> *mut f32 {
    unsafe { SKIRT.capsules.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn skirt_init(cols: u32, rows: u32) {
    unsafe {
        let c = (cols as usize).min(MAX_SKIRT_NODES);
        let r = (rows as usize).min(MAX_SKIRT_NODES / c.max(1));
        let n = c * r;
        SKIRT.cols = c;
        SKIRT.rows = r;
        SKIRT.count = n;
        SKIRT.link_count = 0;
        SKIRT.grab_idx = -1;
        SKIRT.pin_count = 0;
        SKIRT.clock = 0.0;

        for i in 0..n {
            SKIRT.pos[i] = SKIRT.rest[i];
            SKIRT.prev[i] = SKIRT.rest[i];
            SKIRT.target[i] = SKIRT.rest[i];
            SKIRT.inv_mass[i] = if i < c { 0.0 } else { 1.0 };
        }

        let step = 1.0_f32 / 60.0;
        let inv_dt2 = 1.0 / (step * step);

        let connect = |a: usize, b: usize, comp: f32| {
            if SKIRT.link_count >= MAX_SKIRT_LINKS || a >= n || b >= n {
                return;
            }
            let d = SKIRT.rest[a].sub(SKIRT.rest[b]).len();
            if d < 1e-5 {
                return;
            }
            SKIRT.links[SKIRT.link_count] = Link {
                a: a as u16,
                b: b as u16,
                rest_len: d,
                compliance: comp * inv_dt2,
                lambda: 0.0,
            };
            SKIRT.link_count += 1;
        };

        for j in 0..r {
            for i in 0..c {
                let k = j * c + i;
                let right = j * c + (i + 1) % c;
                connect(k, right, 0.000039);
                if j > 0 {
                    let up = (j - 1) * c + i;
                    let up_r = (j - 1) * c + (i + 1) % c;
                    let up_l = (j - 1) * c + (i + c - 1) % c;
                    connect(k, up, 0.000009);
                    connect(k, up_r, 0.00036);
                    connect(k, up_l, 0.00036);
                }
                if j > 1 {
                    connect(k, (j - 2) * c + i, 0.0026);
                }
                if c >= 4 {
                    connect(k, j * c + (i + 2) % c, 0.0032);
                }
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn skirt_set_capsule_count(count: u32) {
    unsafe {
        SKIRT.capsule_count = (count as usize).min(MAX_CAPSULES);
    }
}

#[no_mangle]
pub extern "C" fn skirt_set_wind(wx: f32, wy: f32, wz: f32) {
    unsafe {
        SKIRT.wind = Vec3::new(wx, wy, wz);
    }
}

#[no_mangle]
pub extern "C" fn skirt_grab(idx: i32, gx: f32, gy: f32, gz: f32) {
    unsafe {
        SKIRT.grab_idx = idx;
        SKIRT.grab_goal = Vec3::new(gx, gy, gz);
    }
}

#[no_mangle]
pub extern "C" fn skirt_pin_current() -> i32 {
    unsafe {
        if SKIRT.grab_idx < 0 || SKIRT.pin_count >= MAX_PINS {
            return -1;
        }
        let id = SKIRT.grab_idx;
        for p in 0..SKIRT.pin_count {
            if SKIRT.pin_ids[p] == id {
                SKIRT.pin_pos[p] = SKIRT.grab_goal;
                SKIRT.grab_idx = -1;
                return p as i32;
            }
        }
        let slot = SKIRT.pin_count;
        SKIRT.pin_ids[slot] = id;
        SKIRT.pin_pos[slot] = SKIRT.grab_goal;
        SKIRT.pin_count += 1;
        SKIRT.grab_idx = -1;
        slot as i32
    }
}

#[no_mangle]
pub extern "C" fn skirt_clear_pins() {
    unsafe {
        SKIRT.pin_count = 0;
        SKIRT.grab_idx = -1;
    }
}

#[no_mangle]
pub extern "C" fn skirt_pin_count() -> u32 {
    unsafe { SKIRT.pin_count as u32 }
}

#[no_mangle]
pub extern "C" fn skirt_last_penetrations() -> u32 {
    unsafe { SKIRT.penetration_count }
}

/// Ported 1:1 from SkirtSimulation.cs::Spread:
/// Pulls neighbouring pleats smoothly so pins and grabs lift graceful rounded folds instead of spikes.
unsafe fn skirt_spread(handle: usize, destination: Vec3) {
    let c = SKIRT.cols;
    let r = SKIRT.rows;
    if handle >= SKIRT.count || c == 0 || r <= 1 {
        return;
    }
    let row_at_grip = (handle / c).max(1);
    let col_at_grip = handle % c;
    let pivot = SKIRT.target[col_at_grip];
    let lift = Quat::from_to(SKIRT.target[handle].sub(pivot), destination.sub(pivot));
    let strength = (destination.sub(SKIRT.target[handle]).len() / 0.19).clamp(0.0, 1.0);
    let span = (c as f32) * 0.17;
    let reach = span.ceil() as i32;

    for offset in -reach..=reach {
        let column = ((col_at_grip as i32 + offset).rem_euclid(c as i32)) as usize;
        let distance = (offset.abs() as f32) / span.max(1.0);
        let influence = 1.0 - smoothstep(0.0, 1.0, distance);
        if influence <= 0.0 {
            continue;
        }
        let mut radial = SKIRT.target[(r - 1) * c + column].sub(SKIRT.target[column]);
        radial.y = 0.0;
        let radial = radial.norm();
        let mut point = SKIRT.target[column];
        let sqrt_inf = influence.sqrt();

        for row in 1..r {
            let k = row * c + column;
            let height = (((row as f32) - 0.5) / (row_at_grip as f32)).clamp(0.0, 1.0);
            let hanging = ((row as f32) - (row_at_grip as f32)).max(0.0);
            let bend = influence * (0.62 + 0.56 * height) / (1.0 + 0.65 * hanging);
            let seg = SKIRT.target[k].sub(SKIRT.target[k - c]);
            let rot_seg = lift.scale_angle(bend).rotate(seg);
            point = point.add(rot_seg);
            let fold = ((offset as f32) * 1.85 + height * 0.6).cos() * 0.014 * strength * height;
            let drape = Vec3::new(
                point.x + radial.x * fold,
                point.y + radial.y * fold - 0.022 * hanging * strength,
                point.z + radial.z * fold,
            );
            let delta = drape.sub(SKIRT.target[k]).scale(sqrt_inf);
            SKIRT.guide[k] = SKIRT.guide[k].add(delta);
        }
    }
}

#[no_mangle]
pub extern "C" fn skirt_step(dt: f32, substeps: u32) {
    unsafe {
        let n = SKIRT.count;
        let c = SKIRT.cols;
        let r = SKIRT.rows;
        if n == 0 || c == 0 {
            return;
        }
        let steps = substeps.clamp(1, 8);
        let h = dt.clamp(1.0 / 240.0, 1.0 / 20.0) / (steps as f32);
        let h2 = h * h;
        let mut pen: u32 = 0;
        let has_hold = SKIRT.grab_idx >= 0 || SKIRT.pin_count > 0;

        for _ in 0..steps {
            SKIRT.clock += h;
            let t = SKIRT.clock;

            // 0. Build smooth pleated guide field via SkirtSimulation.cs::Spread
            for k in 0..n {
                SKIRT.guide[k] = SKIRT.target[k];
            }
            if SKIRT.grab_idx >= 0 {
                skirt_spread(SKIRT.grab_idx as usize, SKIRT.grab_goal);
            }
            for p in 0..SKIRT.pin_count {
                if SKIRT.pin_ids[p] >= 0 {
                    skirt_spread(SKIRT.pin_ids[p] as usize, SKIRT.pin_pos[p]);
                }
            }

            // 1. Predict positions with exact SkirtSimulation.cs::Solve() damping & recovery
            for k in 0..n {
                let row = k / c;
                let mut pinned = false;
                let mut pin_target = SKIRT.target[k];

                if row == 0 {
                    pinned = true;
                } else if k as i32 == SKIRT.grab_idx {
                    pinned = true;
                    pin_target = SKIRT.grab_goal;
                } else {
                    for p in 0..SKIRT.pin_count {
                        if SKIRT.pin_ids[p] == k as i32 {
                            pinned = true;
                            pin_target = SKIRT.pin_pos[p];
                            break;
                        }
                    }
                }

                if pinned {
                    SKIRT.inv_mass[k] = 0.0;
                    SKIRT.prev[k] = SKIRT.pos[k];
                    SKIRT.pos[k] = pin_target;
                } else {
                    SKIRT.inv_mass[k] = 1.0;
                    let hem = (row as f32) / ((r - 1).max(1) as f32);
                    let cur = SKIRT.pos[k];
                    let vel = cur.sub(SKIRT.prev[k]).scale(0.909);
                    SKIRT.prev[k] = cur;

                    // Gentle breeze wave (outward biased so skirt never collapses inward into Lining!)
                    let phase = t * 2.1 + ((k % c) as f32) * (4.0 * core::f32::consts::PI / (c as f32));
                    let gust = 0.55 + 0.45 * phase.sin();
                    let wind_f = SKIRT.wind.scale(gust * hem * hem * 0.9);
                    let recovery = (if has_hold { 148.0 } else { 64.0 }) * (1.2 - 0.48 * hem);
                    let guide_f = SKIRT.guide[k].sub(cur).scale(recovery);
                    // Only apply downward gravity when pulled/in-motion; keep slight gravity at rest matching SkirtSimulation.cs
                    let grav = if has_hold { -(1.65 + 1.45 * hem) } else { -(0.55 + 0.45 * hem) };
                    let accel = Vec3::new(wind_f.x + guide_f.x, grav + wind_f.y + guide_f.y, wind_f.z + guide_f.z);

                    SKIRT.pos[k] = cur.add(vel).add(accel.scale(h2));
                }
            }

            // 2. XPBD distance & bending constraints (5 iterations matching SkirtSimulation.cs)
            for l in 0..SKIRT.link_count {
                SKIRT.links[l].lambda = 0.0;
            }
            for iter in 0..5 {
                for l in 0..SKIRT.link_count {
                    let link = &mut SKIRT.links[l];
                    let a = link.a as usize;
                    let b = link.b as usize;
                    let w1 = SKIRT.inv_mass[a];
                    let w2 = SKIRT.inv_mass[b];
                    let w_sum = w1 + w2;
                    if w_sum <= 0.0 {
                        continue;
                    }
                    let diff = SKIRT.pos[a].sub(SKIRT.pos[b]);
                    let d = diff.len();
                    if d < 1e-6 {
                        continue;
                    }
                    let c_err = d - link.rest_len;
                    let alpha = link.compliance * (1.0 / 3600.0) / h2;
                    let dl = (-c_err - alpha * link.lambda) / (w_sum + alpha);
                    link.lambda += dl;
                    let corr = diff.scale(dl / d);
                    if w1 > 0.0 {
                        SKIRT.pos[a] = SKIRT.pos[a].add(corr.scale(w1));
                    }
                    if w2 > 0.0 {
                        SKIRT.pos[b] = SKIRT.pos[b].sub(corr.scale(w2));
                    }
                }

                // Project capsules on alternate sweeps and always on final sweep (SkirtSimulation.cs)
                if (iter & 1) == 0 {
                    for k in c..n {
                        if SKIRT.inv_mass[k] <= 0.0 {
                            continue;
                        }
                        let mut p = SKIRT.pos[k];
                        for ci in 0..SKIRT.capsule_count {
                            if SKIRT.capsules[ci].project(&mut p) {
                                pen += 1;
                            }
                        }
                        if p.y < 0.02 {
                            p.y = 0.02;
                        }
                        SKIRT.pos[k] = p;
                    }
                }
            }
        }
        SKIRT.penetration_count = pen;
    }
}

// ============================================================================
// 2. OUTFIT SPRING-CHAIN SOLVER (ported from OutfitDynamics.cs)
// ============================================================================

const MAX_CHAINS: usize = 160;

#[derive(Copy, Clone, Default)]
#[repr(C)]
struct ChainParam {
    frequency: f32,
    damping: f32,
    max_travel: f32,
    breeze: f32,
    phase: f32,
    group: f32,
}

struct OutfitState {
    count: usize,
    params: [ChainParam; MAX_CHAINS],
    target: [Vec3; MAX_CHAINS],
    pos: [Vec3; MAX_CHAINS],
    vel: [Vec3; MAX_CHAINS],
    capsules: [Capsule; MAX_CAPSULES],
    capsule_count: usize,
    wind: Vec3,
    clock: f32,
    initialized: bool,
}

static mut OUTFIT: OutfitState = OutfitState {
    count: 0,
    params: [ChainParam { frequency: 14.0, damping: 0.55, max_travel: 0.12, breeze: 0.015, phase: 0.0, group: 0.0 }; MAX_CHAINS],
    target: [Vec3::new(0.0, 0.0, 0.0); MAX_CHAINS],
    pos: [Vec3::new(0.0, 0.0, 0.0); MAX_CHAINS],
    vel: [Vec3::new(0.0, 0.0, 0.0); MAX_CHAINS],
    capsules: [Capsule { ax: 0.0, ay: 0.0, az: 0.0, bx: 0.0, by: 0.0, bz: 0.0, r0: 0.0, r1: 0.0 }; MAX_CAPSULES],
    capsule_count: 0,
    wind: Vec3::new(0.25, 0.0, 0.15),
    clock: 0.0,
    initialized: false,
};

#[no_mangle]
pub extern "C" fn outfit_params_ptr() -> *mut f32 {
    unsafe { OUTFIT.params.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn outfit_target_ptr() -> *mut f32 {
    unsafe { OUTFIT.target.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn outfit_pos_ptr() -> *mut f32 {
    unsafe { OUTFIT.pos.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn outfit_capsules_ptr() -> *mut f32 {
    unsafe { OUTFIT.capsules.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn outfit_init(count: u32) {
    unsafe {
        OUTFIT.count = (count as usize).min(MAX_CHAINS);
        OUTFIT.initialized = false;
        OUTFIT.clock = 0.0;
        for i in 0..OUTFIT.count {
            OUTFIT.vel[i] = Vec3::new(0.0, 0.0, 0.0);
        }
    }
}

#[no_mangle]
pub extern "C" fn outfit_set_capsule_count(count: u32) {
    unsafe {
        OUTFIT.capsule_count = (count as usize).min(MAX_CAPSULES);
    }
}

#[no_mangle]
pub extern "C" fn outfit_set_wind(wx: f32, wy: f32, wz: f32) {
    unsafe {
        OUTFIT.wind = Vec3::new(wx, wy, wz);
    }
}

#[no_mangle]
pub extern "C" fn outfit_step(dt: f32) {
    unsafe {
        let n = OUTFIT.count;
        if n == 0 {
            return;
        }
        if !OUTFIT.initialized {
            for i in 0..n {
                OUTFIT.pos[i] = OUTFIT.target[i];
                OUTFIT.vel[i] = Vec3::new(0.0, 0.0, 0.0);
            }
            OUTFIT.initialized = true;
            return;
        }
        let h = dt.clamp(1.0 / 240.0, 1.0 / 30.0);
        OUTFIT.clock += h;
        let t = OUTFIT.clock;

        for i in 0..n {
            let pr = OUTFIT.params[i];
            let omega = pr.frequency.max(4.0);
            let damp = 2.0 * pr.damping.clamp(0.15, 1.2) * omega;
            let k_spring = omega * omega;

            let wave = (t * 2.1 + pr.phase).sin() + 0.45 * (t * 3.7 + pr.phase * 1.9).cos();
            let breeze_off = OUTFIT.wind.scale(pr.breeze * (0.6 + 0.4 * wave));
            let goal = OUTFIT.target[i].add(breeze_off);

            let diff = goal.sub(OUTFIT.pos[i]);
            let acc = diff.scale(k_spring).sub(OUTFIT.vel[i].scale(damp));
            // Semi-implicit Euler
            let mut v = OUTFIT.vel[i].add(acc.scale(h));
            let mut p = OUTFIT.pos[i].add(v.scale(h));

            // Clamp excursion from animated target
            let mut ex = p.sub(OUTFIT.target[i]);
            let d = ex.len();
            if d > pr.max_travel && d > 1e-6 {
                ex = ex.scale(pr.max_travel / d);
                p = OUTFIT.target[i].add(ex);
                v = v.scale(0.6);
            }

            // Collide against torso/head/arm capsules so hair & ribbons never clip into chest
            for ci in 0..OUTFIT.capsule_count {
                if OUTFIT.capsules[ci].project(&mut p) {
                    v = v.scale(0.45);
                }
            }
            OUTFIT.pos[i] = p;
            OUTFIT.vel[i] = v;
        }
    }
}

// ============================================================================
// 3. 120Hz STOCKING PATCH SOLVER (ported from StockingPatch.cs)
// ============================================================================

const MAX_PATCH_NODES: usize = 256;
const MAX_PATCH_EDGES: usize = 1024;

#[derive(Copy, Clone, Default)]
struct PatchEdge {
    a: u16,
    b: u16,
    rest_len: f32,
}

struct PatchState {
    count: usize,
    edge_count: usize,
    rest: [Vec3; MAX_PATCH_NODES],
    normal: [Vec3; MAX_PATCH_NODES],
    pos: [Vec3; MAX_PATCH_NODES],
    vel: [Vec3; MAX_PATCH_NODES],
    // Per-node output: [lift_mask, strain, pinned, radius_weight]
    meta: [f32; MAX_PATCH_NODES * 4],
    edges: [PatchEdge; MAX_PATCH_EDGES],
    pin_node: i32,
    pin_goal: Vec3,
    held: bool,
    elasticity: f32,
    max_strain: f32,
    torn: bool,
    leg_capsule: Capsule,
}

static mut PATCH: PatchState = PatchState {
    count: 0,
    edge_count: 0,
    rest: [Vec3::new(0.0, 0.0, 0.0); MAX_PATCH_NODES],
    normal: [Vec3::new(0.0, 0.0, 1.0); MAX_PATCH_NODES],
    pos: [Vec3::new(0.0, 0.0, 0.0); MAX_PATCH_NODES],
    vel: [Vec3::new(0.0, 0.0, 0.0); MAX_PATCH_NODES],
    meta: [0.0; MAX_PATCH_NODES * 4],
    edges: [PatchEdge { a: 0, b: 0, rest_len: 0.0 }; MAX_PATCH_EDGES],
    pin_node: -1,
    pin_goal: Vec3::new(0.0, 0.0, 0.0),
    held: false,
    elasticity: 0.65,
    max_strain: 0.0,
    torn: false,
    leg_capsule: Capsule { ax: 0.0, ay: 0.0, az: 0.0, bx: 0.0, by: 0.0, bz: 0.0, r0: 0.0, r1: 0.0 },
};

#[no_mangle]
pub extern "C" fn patch_rest_ptr() -> *mut f32 {
    unsafe { PATCH.rest.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn patch_normal_ptr() -> *mut f32 {
    unsafe { PATCH.normal.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn patch_pos_ptr() -> *mut f32 {
    unsafe { PATCH.pos.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn patch_meta_ptr() -> *mut f32 {
    unsafe { PATCH.meta.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn patch_init_grid(rings: u32, sectors: u32, radius: f32, elasticity: f32) {
    unsafe {
        let rr = (rings as usize).clamp(2, 10);
        let ss = (sectors as usize).clamp(8, 24);
        let total = (1 + rr * ss).min(MAX_PATCH_NODES);
        PATCH.count = total;
        PATCH.edge_count = 0;
        PATCH.pin_node = 0;
        PATCH.held = false;
        PATCH.torn = false;
        PATCH.max_strain = 0.0;
        PATCH.elasticity = elasticity.clamp(0.15, 1.0);

        // Node 0 = center grip; rings 1..=rr expand radially
        for i in 0..total {
            PATCH.pos[i] = PATCH.rest[i];
            PATCH.vel[i] = Vec3::new(0.0, 0.0, 0.0);
            let ring_idx = if i == 0 { 0 } else { 1 + (i - 1) / ss };
            let frac = (ring_idx as f32) / (rr as f32);
            let boundary = if ring_idx == rr { 1.0 } else { 0.0 };
            PATCH.meta[i * 4] = 0.0;
            PATCH.meta[i * 4 + 1] = 0.0;
            PATCH.meta[i * 4 + 2] = boundary;
            PATCH.meta[i * 4 + 3] = (1.0 - frac).max(0.0) * radius;
        }

        let add_edge = |a: usize, b: usize| {
            if PATCH.edge_count >= MAX_PATCH_EDGES || a >= total || b >= total {
                return;
            }
            let d = PATCH.rest[a].sub(PATCH.rest[b]).len().max(1e-4);
            PATCH.edges[PATCH.edge_count] = PatchEdge { a: a as u16, b: b as u16, rest_len: d };
            PATCH.edge_count += 1;
        };

        // Connect center to ring 1
        for s in 0..ss {
            add_edge(0, 1 + s);
        }
        for r in 0..rr {
            let base = 1 + r * ss;
            for s in 0..ss {
                let cur = base + s;
                let next = base + (s + 1) % ss;
                add_edge(cur, next);
                if r + 1 < rr {
                    let outer = 1 + (r + 1) * ss + s;
                    let outer_next = 1 + (r + 1) * ss + (s + 1) % ss;
                    add_edge(cur, outer);
                    add_edge(cur, outer_next);
                }
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn patch_set_leg_capsule(ax: f32, ay: f32, az: f32, bx: f32, by: f32, bz: f32, r0: f32, r1: f32) {
    unsafe {
        PATCH.leg_capsule = Capsule { ax, ay, az, bx, by, bz, r0, r1 };
    }
}

#[no_mangle]
pub extern "C" fn patch_set_grip(held: u32, gx: f32, gy: f32, gz: f32) {
    unsafe {
        PATCH.held = held != 0;
        PATCH.pin_goal = Vec3::new(gx, gy, gz);
    }
}

#[no_mangle]
pub extern "C" fn patch_max_strain() -> f32 {
    unsafe { PATCH.max_strain }
}

#[no_mangle]
pub extern "C" fn patch_is_torn() -> u32 {
    unsafe { if PATCH.torn { 1 } else { 0 } }
}

#[no_mangle]
pub extern "C" fn patch_step(dt: f32) {
    unsafe {
        let n = PATCH.count;
        if n == 0 {
            return;
        }
        // 120 Hz substepping (StockingPatch.cs Frequency = 120)
        let substeps = ((dt * 120.0).ceil() as u32).clamp(1, 6);
        let h = dt.clamp(1.0 / 240.0, 1.0 / 24.0) / (substeps as f32);
        let stiffness = 420.0 + 360.0 * (1.0 - PATCH.elasticity);
        let rest_pull = if PATCH.held { 65.0 } else { 210.0 };
        let tear_limit = 0.048 + 0.036 * PATCH.elasticity;
        let mut peak_strain: f32 = 0.0;

        for _ in 0..substeps {
            let mut forces = [Vec3::new(0.0, 0.0, 0.0); MAX_PATCH_NODES];

            // Spring forces along subdivided edges
            for e in 0..PATCH.edge_count {
                let edge = PATCH.edges[e];
                let a = edge.a as usize;
                let b = edge.b as usize;
                let diff = PATCH.pos[b].sub(PATCH.pos[a]);
                let d = diff.len();
                if d < 1e-6 {
                    continue;
                }
                let stretch = d - edge.rest_len;
                let f = diff.scale((stretch / d) * stiffness);
                forces[a] = forces[a].add(f);
                forces[b] = forces[b].sub(f);
            }

            for i in 0..n {
                let is_boundary = PATCH.meta[i * 4 + 2] > 0.5;
                if is_boundary {
                    PATCH.pos[i] = PATCH.rest[i];
                    PATCH.vel[i] = Vec3::new(0.0, 0.0, 0.0);
                    PATCH.meta[i * 4] = 0.0;
                    PATCH.meta[i * 4 + 1] = 0.0;
                    continue;
                }
                if PATCH.held && i as i32 == PATCH.pin_node {
                    // Limit maximum travel to tear_limit * 1.45
                    let mut delta = PATCH.pin_goal.sub(PATCH.rest[i]);
                    let d = delta.len();
                    let cap = tear_limit * 1.45;
                    if d > cap && d > 1e-6 {
                        delta = delta.scale(cap / d);
                    }
                    PATCH.pos[i] = PATCH.rest[i].add(delta);
                    PATCH.vel[i] = Vec3::new(0.0, 0.0, 0.0);
                } else {
                    let back = PATCH.rest[i].sub(PATCH.pos[i]).scale(rest_pull);
                    let acc = forces[i].add(back).sub(PATCH.vel[i].scale(28.0));
                    PATCH.vel[i] = PATCH.vel[i].add(acc.scale(h));
                    PATCH.pos[i] = PATCH.pos[i].add(PATCH.vel[i].scale(h));
                    if PATCH.leg_capsule.r0 > 0.0 {
                        PATCH.leg_capsule.project(&mut PATCH.pos[i]);
                    }
                }

                let disp = PATCH.pos[i].sub(PATCH.rest[i]);
                let lift_d = disp.dot(PATCH.normal[i]).max(0.0);
                let total_d = disp.len();
                let lift_mask = (total_d / 0.022).clamp(0.0, 1.0);
                let strain = (total_d / tear_limit).clamp(0.0, 1.5);
                if strain > peak_strain {
                    peak_strain = strain;
                }
                PATCH.meta[i * 4] = lift_mask.max((lift_d / 0.014).clamp(0.0, 1.0));
                PATCH.meta[i * 4 + 1] = strain.min(1.0);
            }
        }
        PATCH.max_strain = peak_strain;
        if PATCH.held && peak_strain >= 1.05 {
            PATCH.torn = true;
        }
    }
}

// ============================================================================
// 4. LOOSE FOLDED STOCKING FLOOR SOLVER (ported from YaeLooseCloth / YaeFloorPhysics)
// ============================================================================

const FOLD_COLS: usize = 9;
const FOLD_ROWS: usize = 5;
const FOLD_VERTS: usize = FOLD_COLS * FOLD_ROWS;

struct FoldedSheet {
    active: bool,
    held: bool,
    landed: bool,
    pos: [Vec3; FOLD_VERTS],
    prev: [Vec3; FOLD_VERTS],
    grab_goal: Vec3,
    floor_y: f32,
}

impl FoldedSheet {
    const fn empty() -> Self {
        Self {
            active: false,
            held: false,
            landed: false,
            pos: [Vec3::new(0.0, 0.0, 0.0); FOLD_VERTS],
            prev: [Vec3::new(0.0, 0.0, 0.0); FOLD_VERTS],
            grab_goal: Vec3::new(0.0, 0.0, 0.0),
            floor_y: 0.004,
        }
    }
}

static mut FOLDED: [FoldedSheet; 2] = [FoldedSheet::empty(), FoldedSheet::empty()];

#[no_mangle]
pub extern "C" fn folded_pos_ptr(side: u32) -> *mut f32 {
    unsafe { FOLDED[(side as usize) & 1].pos.as_mut_ptr() as *mut f32 }
}

#[no_mangle]
pub extern "C" fn folded_spawn(side: u32, ox: f32, oy: f32, oz: f32, vx: f32, vy: f32, vz: f32, floor_y: f32) {
    unsafe {
        let s = &mut FOLDED[(side as usize) & 1];
        s.active = true;
        s.held = false;
        s.landed = false;
        s.floor_y = floor_y;
        let sign = if (side & 1) == 0 { -1.0_f32 } else { 1.0_f32 };
        let dt_init = 1.0 / 60.0;
        for j in 0..FOLD_ROWS {
            for i in 0..FOLD_COLS {
                let k = j * FOLD_COLS + i;
                let u = (i as f32) / ((FOLD_COLS - 1) as f32) - 0.5;
                let v = (j as f32) / ((FOLD_ROWS - 1) as f32) - 0.5;
                // Natural S-folded stocking bundle profile
                let fold_z = 0.012 * (v * 3.14159 * 2.0).sin();
                let fold_y = 0.010 * (v * 3.14159 * 2.0).cos().abs();
                let p = Vec3::new(
                    ox + u * 0.095 + sign * 0.015 * v,
                    oy + 0.02 + fold_y + (j as f32) * 0.003,
                    oz + v * 0.145 + fold_z,
                );
                s.pos[k] = p;
                s.prev[k] = p.sub(Vec3::new(vx * dt_init, vy * dt_init, vz * dt_init));
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn folded_set_hold(side: u32, held: u32, gx: f32, gy: f32, gz: f32) {
    unsafe {
        let s = &mut FOLDED[(side as usize) & 1];
        if !s.active {
            return;
        }
        s.held = held != 0;
        s.grab_goal = Vec3::new(gx, gy, gz);
        if s.held {
            s.landed = false;
        }
    }
}

#[no_mangle]
pub extern "C" fn folded_release_with_vel(side: u32, vx: f32, vy: f32, vz: f32) {
    unsafe {
        let s = &mut FOLDED[(side as usize) & 1];
        if !s.active {
            return;
        }
        s.held = false;
        let dt_init = 1.0 / 60.0;
        let impulse = Vec3::new(vx * dt_init, vy * dt_init, vz * dt_init);
        for k in 0..FOLD_VERTS {
            s.prev[k] = s.pos[k].sub(impulse);
        }
    }
}

#[no_mangle]
pub extern "C" fn folded_hide(side: u32) {
    unsafe {
        FOLDED[(side as usize) & 1].active = false;
    }
}

#[no_mangle]
pub extern "C" fn folded_step(side: u32, dt: f32) {
    unsafe {
        let s = &mut FOLDED[(side as usize) & 1];
        if !s.active {
            return;
        }
        let h = dt.clamp(1.0 / 240.0, 1.0 / 30.0);
        let h2 = h * h;
        let center_k = (FOLD_ROWS / 2) * FOLD_COLS + (FOLD_COLS / 2);

        // Plush multi-layer 3D folded stocking bundle resting height per grid vertex
        // so the bundle retains natural pleated silk loft on the floor instead of flattening to paper.
        let mut on_floor = 0usize;
        for k in 0..FOLD_VERTS {
            let j = k / FOLD_COLS;
            let i = k % FOLD_COLS;
            let u = (i as f32) / ((FOLD_COLS - 1) as f32) - 0.5;
            let v = (j as f32) / ((FOLD_ROWS - 1) as f32) - 0.5;
            let ridge = ((u * 2.0 * core::f32::consts::PI).cos() * 0.5 + 0.5)
                * (1.0 - (v * 1.75).powi(2)).max(0.0);
            let lap = ((v * 3.0 * core::f32::consts::PI).cos().abs()) * (1.0 - (u * 1.6).powi(2)).max(0.0);
            let min_y = s.floor_y + 0.004 + 0.018 * ridge + 0.012 * lap;

            if s.held && k == center_k {
                s.prev[k] = s.pos[k];
                s.pos[k] = s.grab_goal;
                continue;
            }
            let cur = s.pos[k];
            let mut vel = cur.sub(s.prev[k]).scale(0.94);
            s.prev[k] = cur;
            let mut p = cur.add(vel).add(Vec3::new(0.0, -7.8 * h2, 0.0));
            if p.y <= min_y {
                p.y = min_y;
                // Floor friction
                let dx = p.x - s.prev[k].x;
                let dz = p.z - s.prev[k].z;
                p.x = s.prev[k].x + dx * 0.72;
                p.z = s.prev[k].z + dz * 0.72;
                on_floor += 1;
            }
            vel = p.sub(cur);
            if vel.len_sq() > 0.04 {
                p = cur.add(vel.norm().scale(0.2));
            }
            s.pos[k] = p;
        }

        // Distance constraints (3 passes)
        let rest_dx = 0.115 / ((FOLD_COLS - 1) as f32);
        let rest_dz = 0.165 / ((FOLD_ROWS - 1) as f32);
        for _ in 0..3 {
            for j in 0..FOLD_ROWS {
                for i in 0..FOLD_COLS {
                    let k = j * FOLD_COLS + i;
                    if i + 1 < FOLD_COLS {
                        let r = k + 1;
                        let diff = s.pos[r].sub(s.pos[k]);
                        let d = diff.len();
                        if d > 1e-5 {
                            let corr = diff.scale(0.45 * (d - rest_dx) / d);
                            if !(s.held && k == center_k) {
                                s.pos[k] = s.pos[k].add(corr);
                            }
                            if !(s.held && r == center_k) {
                                s.pos[r] = s.pos[r].sub(corr);
                            }
                        }
                    }
                    if j + 1 < FOLD_ROWS {
                        let d_idx = k + FOLD_COLS;
                        let diff = s.pos[d_idx].sub(s.pos[k]);
                        let d = diff.len();
                        if d > 1e-5 {
                            let corr = diff.scale(0.45 * (d - rest_dz) / d);
                            if !(s.held && k == center_k) {
                                s.pos[k] = s.pos[k].add(corr);
                            }
                            if !(s.held && d_idx == center_k) {
                                s.pos[d_idx] = s.pos[d_idx].sub(corr);
                            }
                        }
                    }
                }
            }
        }

        // Floor clamp after constraints (preserving 3D bundle loft)
        for k in 0..FOLD_VERTS {
            let j = k / FOLD_COLS;
            let i = k % FOLD_COLS;
            let u = (i as f32) / ((FOLD_COLS - 1) as f32) - 0.5;
            let v = (j as f32) / ((FOLD_ROWS - 1) as f32) - 0.5;
            let ridge = ((u * 2.0 * core::f32::consts::PI).cos() * 0.5 + 0.5)
                * (1.0 - (v * 1.75).powi(2)).max(0.0);
            let lap = ((v * 3.0 * core::f32::consts::PI).cos().abs()) * (1.0 - (u * 1.6).powi(2)).max(0.0);
            let min_y = s.floor_y + 0.004 + 0.018 * ridge + 0.012 * lap;
            if s.pos[k].y < min_y {
                s.pos[k].y = min_y;
            }
        }
        s.landed = !s.held && on_floor > FOLD_VERTS / 2;
    }
}
