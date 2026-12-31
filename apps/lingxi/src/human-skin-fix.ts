// Runtime skinning purifier & hip-thigh smooth stitcher for imported Genshin / StarRail rigs.
// Ported 1:1 from the verified connected-island algorithm in export_assets_v3.py, running in exact
// mesh bind space (via skeleton.boneInverses) so it works identically regardless of showcase pose while
// preserving 100% of lingxiToon extras & bindPoseLocals:
//   1. Connected-Island Arm/Waist Decoupling (Case 1a + Case 1b) + Outer Arm Sleeve Re-binding (Pass 2)
//      -> Fixes HuangQuan waist coat triangles sticking to arms & JinLiu left sleeve tugging!
//   2. Runtime Hip-Thigh Smooth Skinning Stitcher (Pass 3)
//      -> Smooths Pelvis <-> Thigh weights on HuangQuan/JinLiu/Furina (zero thigh gap when running!).
import * as THREE from 'three';

const _vR = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _ab = new THREE.Vector3();
const _ap = new THREE.Vector3();
const _mat = new THREE.Matrix4();

function distSegT(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): [number, number] {
  _ab.subVectors(b, a);
  const lenSq = _ab.lengthSq();
  if (lenSq < 1e-10) return [p.distanceTo(a), 0];
  _ap.subVectors(p, a);
  const t = THREE.MathUtils.clamp(_ap.dot(_ab) / lenSq, 0, 1);
  return [_ap.addScaledVector(_ab, -t).length(), t];
}

/** Allocation-free distance-only variant of distSegT (hot per-vertex loops). */
function distSeg(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  _ab.subVectors(b, a);
  const lenSq = _ab.lengthSq();
  if (lenSq < 1e-10) return p.distanceTo(a);
  _ap.subVectors(p, a);
  const t = THREE.MathUtils.clamp(_ap.dot(_ab) / lenSq, 0, 1);
  return _ap.addScaledVector(_ab, -t).length();
}

function addWeightToVertex(
  si: THREE.BufferAttribute,
  sw: THREE.BufferAttribute,
  vi: number,
  targetBoneIdx: number,
  blendAmount: number,
): void {
  if (blendAmount <= 0.005 || targetBoneIdx < 0) return;
  const b = [si.getX(vi), si.getY(vi), si.getZ(vi), si.getW(vi)];
  const w = [sw.getX(vi), sw.getY(vi), sw.getZ(vi), sw.getW(vi)];
  const keepScale = 1 - blendAmount;
  for (let k = 0; k < 4; k++) w[k] *= keepScale;

  let slot = b.indexOf(targetBoneIdx);
  if (slot < 0) {
    slot = 0;
    for (let k = 1; k < 4; k++) if (w[k] < w[slot]) slot = k;
    b[slot] = targetBoneIdx;
    w[slot] = blendAmount;
  } else {
    w[slot] += blendAmount;
  }
  const sum = w[0] + w[1] + w[2] + w[3];
  if (sum > 1e-6) {
    for (let k = 0; k < 4; k++) w[k] /= sum;
  }
  si.setXYZW(vi, b[0], b[1], b[2], b[3]);
  sw.setXYZW(vi, w[0], w[1], w[2], w[3]);
}

/** Compute each bone's exact bind-space position in the mesh's local vertex coordinate space. */
function boneBindPosInMeshSpace(sm: THREE.SkinnedMesh, boneIdx: number): THREE.Vector3 {
  const invBind = sm.skeleton.boneInverses[boneIdx];
  if (!invBind) {
    return sm.skeleton.bones[boneIdx]?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3();
  }
  // bindMatrix * v_mesh = M_bone_bind_world * (boneInverse * bindMatrix * v_mesh)
  // Therefore bone bind origin in mesh space is (bindMatrix^-1 * boneInverse^-1) * (0,0,0)
  _mat.copy(invBind).invert().premultiply(sm.bindMatrixInverse);
  return new THREE.Vector3().setFromMatrixPosition(_mat);
}

/**
 * Purify heterogeneous character skinning directly on loaded Three.js SkinnedMeshes.
 */
export function repairHumanSkinning(root: THREE.Group, characterId: string): void {
  root.updateMatrixWorld(true);
  const mRootInv = root.matrixWorld.clone().invert();

  const allSkinned: THREE.SkinnedMesh[] = [];
  const bodyMeshes: THREE.SkinnedMesh[] = [];
  root.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh || !sm.skeleton) return;
    allSkinned.push(sm);
    if (!/^body/i.test(sm.name)) return;
    bodyMeshes.push(sm);
  });

  // ── Pass 0: Re-bake mismatched rest-vs-bind leg bone offsets into bind space ──
  // In huangquan.glb, Bip001 L Thigh has a (+6.0cm Y) rest-vs-bind translation delta and
  // Bip001 R Thigh has a (+15.8cm Y, +5.3cm Z) delta relative to Pelvis (0cm). Any smooth
  // Pelvis <-> Thigh weight blending (Pass 3) across a 15.8cm translation discontinuity rips
  // the thighs right off the hips! Baking the pure rest-pose skinning delta into vertex
  // positions and refreshing skeleton.boneInverses unifies Pelvis + both legs in one exact
  // assembled bind space (rest delta = identity) while keeping the visual pose bit-identical.
  {
    const updatedSkeletons = new Set<THREE.Skeleton>();
    const mDelta = new THREE.Matrix4();
    const mTmp = new THREE.Matrix4();
    const mBindInv = new THREE.Matrix4();
    const vPos = new THREE.Vector3();
    const vAcc = new THREE.Vector3();
    const vNrm = new THREE.Vector3();
    const vNAcc = new THREE.Vector3();
    const mNrm = new THREE.Matrix3();

    let needsRebake = false;
    for (const sm of bodyMeshes) {
      const bones = sm.skeleton.bones;
      for (let j = 0; j < bones.length; j++) {
        if (!/thigh|calf|foot/i.test(bones[j].name)) continue;
        const inv = sm.skeleton.boneInverses[j];
        if (!inv) continue;
        mDelta.multiplyMatrices(bones[j].matrixWorld, inv);
        const tx = mDelta.elements[12];
        const ty = mDelta.elements[13];
        const tz = mDelta.elements[14];
        if (Math.hypot(tx, ty, tz) > 0.015) {
          needsRebake = true;
          break;
        }
      }
      if (needsRebake) break;
    }

    if (needsRebake) {
      // Pre-compute per-skeleton bone delta matrices BEFORE mutating any boneInverses,
      // because multiple primitives/meshes often share the exact same THREE.Skeleton instance.
      const skeletonDeltas = new Map<THREE.Skeleton, THREE.Matrix4[]>();
      for (const sm of allSkinned) {
        if (skeletonDeltas.has(sm.skeleton)) continue;
        const mats = sm.skeleton.bones.map((bone, j) => {
          const inv = sm.skeleton.boneInverses[j];
          const d = new THREE.Matrix4();
          if (inv) d.multiplyMatrices(bone.matrixWorld, inv);
          return d;
        });
        skeletonDeltas.set(sm.skeleton, mats);
      }

      for (const sm of allSkinned) {
        const geo = sm.geometry;
        const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
        const nrm = geo.attributes.normal as THREE.BufferAttribute | undefined;
        const si = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
        const sw = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
        const deltas = skeletonDeltas.get(sm.skeleton);
        if (!pos || !si || !sw || !deltas) continue;

        mBindInv.copy(sm.bindMatrixInverse);
        const meshDeltas = deltas.map((d) =>
          new THREE.Matrix4().copy(mBindInv).multiply(d).multiply(sm.bindMatrix),
        );

        for (let i = 0; i < pos.count; i++) {
          vPos.fromBufferAttribute(pos, i);
          vAcc.set(0, 0, 0);
          let wSum = 0;
          for (let k = 0; k < 4; k++) {
            const w = sw.getComponent(i, k);
            if (w <= 1e-6) continue;
            const bi = si.getComponent(i, k);
            const md = meshDeltas[bi];
            if (!md) continue;
            vNAcc.copy(vPos).applyMatrix4(md);
            vAcc.addScaledVector(vNAcc, w);
            wSum += w;
          }
          if (wSum > 1e-5) {
            if (Math.abs(wSum - 1) > 1e-4) vAcc.divideScalar(wSum);
            pos.setXYZ(i, vAcc.x, vAcc.y, vAcc.z);
          }

          if (nrm) {
            vNrm.fromBufferAttribute(nrm, i);
            vAcc.set(0, 0, 0);
            for (let k = 0; k < 4; k++) {
              const w = sw.getComponent(i, k);
              if (w <= 1e-6) continue;
              const bi = si.getComponent(i, k);
              const md = meshDeltas[bi];
              if (!md) continue;
              mNrm.setFromMatrix4(md);
              vNAcc.copy(vNrm).applyMatrix3(mNrm);
              vAcc.addScaledVector(vNAcc, w);
            }
            if (vAcc.lengthSq() > 1e-8) {
              vAcc.normalize();
              nrm.setXYZ(i, vAcc.x, vAcc.y, vAcc.z);
            }
          }
        }
        pos.needsUpdate = true;
        if (nrm) nrm.needsUpdate = true;
        geo.computeBoundingBox();
        geo.computeBoundingSphere();

        if (!updatedSkeletons.has(sm.skeleton)) {
          updatedSkeletons.add(sm.skeleton);
          for (let j = 0; j < sm.skeleton.bones.length; j++) {
            mTmp.copy(sm.skeleton.bones[j].matrixWorld).invert();
            if (sm.skeleton.boneInverses[j]) {
              sm.skeleton.boneInverses[j].copy(mTmp);
            }
          }
        }
      }
    }
  }

  // ── Pass 1 & Pass 2: Connected-Island StarRail Arm/Waist & Sleeve Purification ──
  // Specifically fixes HuangQuan (arm-to-coat waist islands) and JinLiu (left arm sleeve stuck on Spine2 + waist islands).
  if (characterId === 'huangquan' || characterId === 'jinliu') {
    for (const sm of bodyMeshes) {
      const geo = sm.geometry;
      const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
      const si = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
      const sw = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
      const idxAttr = geo.index;
      if (!pos || !si || !sw) continue;

      const bones = sm.skeleton.bones;
      const jIdxByName = new Map<string, number>();
      bones.forEach((b, idx) => jIdxByName.set(b.name, idx));

      const isArm = bones.map((b) => /(UpperArm|Forearm|Hand|Sleeve|ArmLets)/i.test(b.name));
      const isLow = bones.map((b) => /(Pelvis|Skirt|Hem|Bowknot|Thigh|Calf|Waist)/i.test(b.name));
      const isSpine = bones.map((b) => /^(Bip001[\s_]*Spine1|Bip001[\s_]*Spine2)$/i.test(b.name));

      const findJoint = (re: RegExp) => bones.findIndex((b) => re.test(b.name));
      const armSegs: Record<'L' | 'R', { jU: number; jF: number; jH: number; pU: THREE.Vector3; pF: THREE.Vector3; pH: THREE.Vector3; sign: number } | null> = {
        L: null,
        R: null,
      };
      for (const side of ['L', 'R'] as const) {
        const jU = findJoint(new RegExp(`^Bip001[\\s_]*${side}[\\s_]*UpperArm$`, 'i'));
        const jF = findJoint(new RegExp(`^Bip001[\\s_]*${side}[\\s_]*Forearm$`, 'i'));
        const jH = findJoint(new RegExp(`^Bip001[\\s_]*${side}[\\s_]*Hand$`, 'i'));
        if (jU >= 0 && jF >= 0 && jH >= 0) {
          const pU = boneBindPosInMeshSpace(sm, jU);
          const pF = boneBindPosInMeshSpace(sm, jF);
          const pH = boneBindPosInMeshSpace(sm, jH);
          const sign = pF.x >= pU.x ? 1 : -1;
          armSegs[side] = { jU, jF, jH, pU, pF, pH, sign };
        }
      }
      if (!armSegs.L || !armSegs.R) continue;

      const jSpine2 = findJoint(/^Bip001[\s_]*Spine2$/i);
      const jPelvis = findJoint(/^Bip001[\s_]*Pelvis$/i);

      const assignArmWeights = (vi: number, side: 'L' | 'R', pt: THREE.Vector3, keepSpineFrac = 0) => {
        const seg = armSegs[side]!;
        const [d1, t1] = distSegT(pt, seg.pU, seg.pF);
        const [d2, t2] = distSegT(pt, seg.pF, seg.pH);
        const jS = jSpine2 >= 0 ? jSpine2 : seg.jU;
        if (d2 <= d1) {
          if (t2 > 0.88) {
            si.setXYZW(vi, seg.jH, seg.jF, 0, 0);
            sw.setXYZW(vi, 0.85, 0.15, 0, 0);
          } else if (t2 < 0.18) {
            const blend = t2 / 0.18;
            si.setXYZW(vi, seg.jF, seg.jU, 0, 0);
            sw.setXYZW(vi, 0.5 + 0.5 * blend, 0.5 - 0.5 * blend, 0, 0);
          } else {
            si.setXYZW(vi, seg.jF, 0, 0, 0);
            sw.setXYZW(vi, 1, 0, 0, 0);
          }
        } else {
          if (t1 > 0.85) {
            const blend = (t1 - 0.85) / 0.15;
            si.setXYZW(vi, seg.jU, seg.jF, 0, 0);
            sw.setXYZW(vi, 1 - 0.5 * blend, 0.5 * blend, 0, 0);
          } else if (keepSpineFrac > 0.01) {
            si.setXYZW(vi, seg.jU, jS, 0, 0);
            sw.setXYZW(vi, 1 - keepSpineFrac, keepSpineFrac, 0, 0);
          } else {
            si.setXYZW(vi, seg.jU, 0, 0, 0);
            sw.setXYZW(vi, 1, 0, 0, 0);
          }
        }
      };

      // Build triangle connected components (islands)
      const nV = pos.count;
      const uf = new Int32Array(nV);
      for (let i = 0; i < nV; i++) uf[i] = i;
      const find = (x: number): number => {
        while (uf[x] !== x) {
          uf[x] = uf[uf[x]];
          x = uf[x];
        }
        return x;
      };
      if (idxAttr) {
        for (let t = 0; t < idxAttr.count; t += 3) {
          const a = find(idxAttr.getX(t));
          uf[find(idxAttr.getX(t + 1))] = a;
          uf[find(idxAttr.getX(t + 2))] = a;
        }
      } else {
        for (let t = 0; t < nV; t += 3) {
          const a = find(t);
          if (t + 1 < nV) uf[find(t + 1)] = a;
          if (t + 2 < nV) uf[find(t + 2)] = a;
        }
      }

      const islands = new Map<number, number[]>();
      for (let i = 0; i < nV; i++) {
        const r = find(i);
        let list = islands.get(r);
        if (!list) {
          list = [];
          islands.set(r, list);
        }
        list.push(i);
      }

      const wArmAll = new Float32Array(nV);
      const wLowAll = new Float32Array(nV);
      const wSpAll = new Float32Array(nV);
      for (let i = 0; i < nV; i++) {
        let wa = 0, wl = 0, ws = 0;
        for (let k = 0; k < 4; k++) {
          const w = sw.getComponent(i, k);
          if (w <= 1e-5) continue;
          const j = si.getComponent(i, k);
          if (isArm[j]) wa += w;
          if (isLow[j]) wl += w;
          if (isSpine[j]) ws += w;
        }
        wArmAll[i] = wa;
        wLowAll[i] = wl;
        wSpAll[i] = ws;
      }

      let modified = false;
      const segL = armSegs.L!;
      const segR = armSegs.R!;

      // Pass 1: Connected-island arm/waist decoupling
      for (const vs of islands.values()) {
        let hasArm = false;
        let hasLow = false;
        let minY = Infinity;
        let maxDL = 0;
        let maxDR = 0;
        let sumDL = 0;
        let sumDR = 0;
        let minSignedL = Infinity;
        let minSignedR = Infinity;

        for (const vi of vs) {
          if (wArmAll[vi] > 0.15) hasArm = true;
          if (wLowAll[vi] > 0.15) hasLow = true;
          _vR.fromBufferAttribute(pos, vi);
          if (_vR.y < minY) minY = _vR.y;
          const dL = Math.min(distSeg(_vR, segL.pU, segL.pF), distSeg(_vR, segL.pF, segL.pH));
          const dR = Math.min(distSeg(_vR, segR.pU, segR.pF), distSeg(_vR, segR.pF, segR.pH));
          if (dL > maxDL) maxDL = dL;
          if (dR > maxDR) maxDR = dR;
          sumDL += dL;
          sumDR += dR;
          minSignedL = Math.min(minSignedL, _vR.x * segL.sign);
          minSignedR = Math.min(minSignedR, _vR.x * segR.sign);
        }

        // Case 1a: Isolated floating cuff/sleeve piece wholly wrapped on arm tube but owned by Pelvis/Skirt
        if (!hasArm && hasLow && vs.length <= 220 && minY >= 0.84) {
          if (maxDL < 0.085 && minSignedL > 0.15) {
            for (const vi of vs) {
              _vR.fromBufferAttribute(pos, vi);
              assignArmWeights(vi, 'L', _vR);
            }
            modified = true;
            continue;
          }
          if (maxDR < 0.085 && minSignedR > 0.15) {
            for (const vi of vs) {
              _vR.fromBufferAttribute(pos, vi);
              assignArmWeights(vi, 'R', _vR);
            }
            modified = true;
            continue;
          }
        }

        if (!(hasArm && hasLow)) continue;

        // Case 1b: Mixed ARM + LOWER/WAIST island!
        const meanDL = sumDL / vs.length;
        const meanDR = sumDR / vs.length;
        const meanArmD = Math.min(meanDL, meanDR);
        const isTrueArmIsland = minY >= 0.82 && meanArmD < 0.068;

        if (isTrueArmIsland) {
          const side: 'L' | 'R' = meanDL < meanDR ? 'L' : 'R';
          for (const vi of vs) {
            if (wLowAll[vi] > 0.01) {
              _vR.fromBufferAttribute(pos, vi);
              assignArmWeights(vi, side, _vR);
              modified = true;
            }
          }
        } else {
          // True waist/skirt/coat island: strip all contaminated arm weights and rebind to nearest clean waist vertex!
          const cleanLow = vs.filter((vi) => wLowAll[vi] > 0.5 && wArmAll[vi] < 0.05);
          const fallbackJ = cleanLow.length > 0 ? si.getX(cleanLow[0]) : Math.max(0, jPelvis);
          for (const vi of vs) {
            if (wArmAll[vi] <= 0.01) continue;
            const nj = [si.getX(vi), si.getY(vi), si.getZ(vi), si.getW(vi)];
            const nw = [sw.getX(vi), sw.getY(vi), sw.getZ(vi), sw.getW(vi)];
            let rem = 0;
            for (let k = 0; k < 4; k++) {
              if (isArm[nj[k]]) nw[k] = 0;
              else rem += nw[k];
            }
            if (rem > 0.05) {
              for (let k = 0; k < 4; k++) nw[k] /= rem;
              si.setXYZW(vi, nj[0], nj[1], nj[2], nj[3]);
              sw.setXYZW(vi, nw[0], nw[1], nw[2], nw[3]);
            } else if (cleanLow.length > 0) {
              _vA.fromBufferAttribute(pos, vi);
              let bestV = cleanLow[0];
              let bestD2 = Infinity;
              for (const cv of cleanLow) {
                _vB.fromBufferAttribute(pos, cv);
                const d2 = _vA.distanceToSquared(_vB);
                if (d2 < bestD2) {
                  bestD2 = d2;
                  bestV = cv;
                }
              }
              si.setXYZW(vi, si.getX(bestV), si.getY(bestV), si.getZ(bestV), si.getW(bestV));
              sw.setXYZW(vi, sw.getX(bestV), sw.getY(bestV), sw.getZ(bestV), sw.getW(bestV));
            } else {
              si.setXYZW(vi, fallbackJ, 0, 0, 0);
              sw.setXYZW(vi, 1, 0, 0, 0);
            }
            modified = true;
          }
        }
      }

      // Pass 2: Fix outer arm sleeve vertices mistakenly left on Spine2/Spine1 (e.g. JinLiu left upper arm!)
      for (const side of ['L', 'R'] as const) {
        const seg = armSegs[side]!;
        for (let vi = 0; vi < nV; vi++) {
          if (wSpAll[vi] <= 0.45 || wArmAll[vi] >= 0.35) continue;
          _vR.fromBufferAttribute(pos, vi);
          if (_vR.x * seg.sign <= 0.155) continue;
          const [d1, t1] = distSegT(_vR, seg.pU, seg.pF);
          const [d2, t2] = distSegT(_vR, seg.pF, seg.pH);
          const inSleeve = (d1 < 0.078 && t1 > 0.26) || (d2 < 0.082 && t2 < 0.98);
          if (!inSleeve) continue;
          const spKeep = d1 < d2 ? THREE.MathUtils.clamp(((0.44 - t1) / 0.18) * 0.45, 0, 0.45) : 0;
          assignArmWeights(vi, side, _vR, spKeep);
          modified = true;
        }
      }

      if (modified) {
        si.needsUpdate = true;
        sw.needsUpdate = true;
      }
    }
  }

  // ── Pass 3: Runtime Hip-Thigh Smooth Skinning Stitcher ─────────────────────
  // Prevents hard mesh seam gaps at top of thighs during running / high kicks on HuangQuan, JinLiu, Furina.
  let actorNeedsThighStitch = characterId === 'huangquan' || characterId === 'jinliu' || characterId === 'furina';
  let actorLegTopY = -1e9;
  let thighSocketY = 0.84;
  let hipRootY = 0.90;

  for (const sm of bodyMeshes) {
    const geo = sm.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
    const si = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
    const sw = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
    const sc = geo.attributes._stocking_coords as THREE.BufferAttribute | undefined;
    if (!pos || !si || !sw || !sc) continue;

    const skBones = sm.skeleton.bones;
    const pelvisIdx = skBones.findIndex((b) => /^(Hips|Pelvis|Bip001[\s_]*Pelvis)$/i.test(b.name));
    const lThighIdx = skBones.findIndex((b) => /thigh.*l|l.*thigh|leftupperleg/i.test(b.name));
    if (lThighIdx >= 0) {
      thighSocketY = boneBindPosInMeshSpace(sm, lThighIdx).y;
    }
    if (pelvisIdx >= 0) {
      hipRootY = boneBindPosInMeshSpace(sm, pelvisIdx).y;
    }
    if (pelvisIdx < 0) continue;

    const toRoot = mRootInv.clone().multiply(sm.matrixWorld);
    const e = toRoot.elements;
    const rootY = (i: number) =>
      e[1] * pos.getX(i) + e[5] * pos.getY(i) + e[9] * pos.getZ(i) + e[13];
    let maxY = -1e9;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(Math.abs(sc.getW(i)) - 1) > 0.15) continue;
      const y = rootY(i);
      if (y > maxY) maxY = y;
    }
    if (maxY <= 0.5) continue;
    if (maxY > actorLegTopY) actorLegTopY = maxY;

    // Once already known true (huangquan/jinliu/furina or an earlier mesh), this scan can
    // only confirm true again — skip its full-vertex pass.
    if (actorNeedsThighStitch) continue;
    let topCnt = 0;
    let pelCnt = 0;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(Math.abs(sc.getW(i)) - 1) > 0.15) continue;
      if (rootY(i) < maxY - 0.045) continue;
      topCnt++;
      for (let k = 0; k < 4; k++) {
        if (si.getComponent(i, k) === pelvisIdx && sw.getComponent(i, k) > 0.08) {
          pelCnt++;
          break;
        }
      }
    }
    if (topCnt > 20 && pelCnt / topCnt < 0.25) actorNeedsThighStitch = true;
  }

  if (!actorNeedsThighStitch) return;

  for (const sm of bodyMeshes) {
    const geo = sm.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
    const si = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
    const sw = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
    if (!pos || !si || !sw) continue;

    const skBones = sm.skeleton.bones;
    const pelvisIdx = skBones.findIndex((b) => /^(Hips|Pelvis|Bip001[\s_]*Pelvis)$/i.test(b.name));
    const thighIndices = skBones
      .map((b, idx) => ({ b, idx }))
      .filter(({ b }) => /thigh|upperleg/i.test(b.name));
    if (pelvisIdx < 0 || thighIndices.length < 2) continue;

    // Identify anatomical +X vs -X thigh bone directly from bind-space positions!
    let posXThighIdx = thighIndices[0].idx;
    let negXThighIdx = thighIndices[1].idx;
    const x0 = boneBindPosInMeshSpace(sm, thighIndices[0].idx).x;
    const x1 = boneBindPosInMeshSpace(sm, thighIndices[1].idx).x;
    if (x0 < x1) {
      posXThighIdx = thighIndices[1].idx;
      negXThighIdx = thighIndices[0].idx;
    }

    const sc = geo.attributes._stocking_coords as THREE.BufferAttribute | undefined;
    const toRoot = mRootInv.clone().multiply(sm.matrixWorld);
    const legTopY = actorLegTopY > 0.5 ? actorLegTopY : thighSocketY + 0.02;
    const bandBot = Math.min(legTopY - 0.115, thighSocketY - 0.10);
    const bandTop = legTopY;

    let modified = false;
    const e = toRoot.elements;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const lz = pos.getZ(i);
      const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
      const y = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
      const isLegVert = sc ? Math.abs(Math.abs(sc.getW(i)) - 1) <= 0.15 : false;

      if (isLegVert) {
        if (y > bandBot && y <= bandTop + 0.02) {
          const t = THREE.MathUtils.smoothstep(y, bandBot, bandTop - 0.004);
          if (t > 0.01) {
            addWeightToVertex(si, sw, i, pelvisIdx, t * 0.82);
            modified = true;
          }
        }
      } else if (y >= thighSocketY - 0.14 && y <= hipRootY + 0.02 && Math.abs(x) > 0.022 && Math.abs(x) < 0.175) {
        const domBone = si.getX(i);
        const domW = sw.getX(i);
        // Never contaminate HuangQuan's tall right boot (y < 0.815) with Pelvis/Thigh crossover here;
        // Pass 4 unifies Body_1 <-> Body_2 seam weights across hips, knees, and boot cuffs directly.
        if (domBone === pelvisIdx && domW > 0.60 && (characterId !== 'huangquan' || y >= 0.815)) {
          const tLow = 1 - THREE.MathUtils.smoothstep(y, thighSocketY - 0.09, thighSocketY + 0.035);
          if (tLow > 0.02) {
            addWeightToVertex(si, sw, i, x >= 0 ? posXThighIdx : negXThighIdx, tLow * 0.48);
            modified = true;
          }
        }
      }
    }

    if (modified) {
      si.needsUpdate = true;
      sw.needsUpdate = true;
    }
  }

  // ── Pass 4: HuangQuan leg-seam unification, boot-cuff purification & floating shard fix ──
  // Fixes three real defects in huangquan.glb:
  //   1. Body_1 right tall boot (y 0.54..0.81) had Pelvis=0.52 while Body_2 thigh underneath had
  //      R_Thigh=1.00, ripping an 8.8cm gap whenever the leg bent!
  //   2. Body_1 shorts hem (y 0.80..0.92) had Pelvis=1.00 while Body_2 upper thighs had mixed
  //      Thigh/Pelvis weights, tearing 2.4-3.2cm seams at both hips during walking & squats!
  //   3. Small bowknot tassel islands at (-0.20, 0.746, -0.13) were bound to Bip001_L_Hand,
  //      causing detached shards to float beneath her palm whenever she raised her left arm!
  if (characterId === 'huangquan') {
    const body1 = bodyMeshes.find((m) => /^body_1$/i.test(m.name));
    const body2 = bodyMeshes.find((m) => /^body_2$/i.test(m.name));

    if (body1 && body2) {
      const pos1 = body1.geometry.attributes.position as THREE.BufferAttribute | undefined;
      const si1 = body1.geometry.attributes.skinIndex as THREE.BufferAttribute | undefined;
      const sw1 = body1.geometry.attributes.skinWeight as THREE.BufferAttribute | undefined;
      const pos2 = body2.geometry.attributes.position as THREE.BufferAttribute | undefined;
      const si2 = body2.geometry.attributes.skinIndex as THREE.BufferAttribute | undefined;
      const sw2 = body2.geometry.attributes.skinWeight as THREE.BufferAttribute | undefined;

      if (pos1 && si1 && sw1 && pos2 && si2 && sw2) {
        const bones1 = body1.skeleton.bones;
        const bones2 = body2.skeleton.bones;
        const pelvisIdx = bones1.findIndex((b) => /^(Hips|Pelvis|Bip001[\s_]*Pelvis)$/i.test(b.name));
        const lThighIdx = bones1.findIndex((b) => /^Bip001[\s_]*L[\s_]*Thigh$/i.test(b.name));
        const lCalfIdx = bones1.findIndex((b) => /^Bip001[\s_]*L[\s_]*Calf$/i.test(b.name));
        const rThighIdx = bones1.findIndex((b) => /^Bip001[\s_]*R[\s_]*Thigh$/i.test(b.name));
        const rCalfIdx = bones1.findIndex((b) => /^Bip001[\s_]*R[\s_]*Calf$/i.test(b.name));
        const lHandIdx = bones1.findIndex((b) => /^Bip001[\s_]*L[\s_]*Hand$/i.test(b.name));
        const bowL2Idx = bones1.findIndex((b) => /^\+BowknotS[\s_]*L[\s_]*A2$/i.test(b.name));
        const bowL1Idx = bones1.findIndex((b) => /^\+BowknotS[\s_]*L[\s_]*A1$/i.test(b.name));

        // Map Body_2 bone indices into Body_1's skeleton index space by bone name.
        const b1ByName = new Map<string, number>();
        bones1.forEach((b, idx) => b1ByName.set(b.name, idx));
        const map2To1 = bones2.map((b) => b1ByName.get(b.name) ?? -1);

        const legCoreSet = new Set<number>(
          [pelvisIdx, lThighIdx, lCalfIdx, rThighIdx, rCalfIdx].filter((id) => id >= 0),
        );
        const toRoot1 = mRootInv.clone().multiply(body1.matrixWorld);
        const toRoot2 = mRootInv.clone().multiply(body2.matrixWorld);
        const e1 = toRoot1.elements;
        const e2 = toRoot2.elements;

        let mod1 = false;

        // 4a. Strip bogus Pelvis weight from right tall boot vertices in Body_1 (y < 0.808, x > 0.004)
        // so the upper boot stays locked to R_Thigh instead of tearing 8.8cm off the thigh.
        if (pelvisIdx >= 0 && rThighIdx >= 0) {
          for (let i = 0; i < pos1.count; i++) {
            const lx = pos1.getX(i);
            const ly = pos1.getY(i);
            const lz = pos1.getZ(i);
            const px = e1[0] * lx + e1[4] * ly + e1[8] * lz + e1[12];
            if (px <= 0.004) continue;
            const py = e1[1] * lx + e1[5] * ly + e1[9] * lz + e1[13];
            if (py < 0.54 || py > 0.808) continue;
            let hasRThigh = 0;
            let hasPelvis = 0;
            let hasOther = 0;
            for (let k = 0; k < 4; k++) {
              const w = sw1.getComponent(i, k);
              if (w <= 1e-4) continue;
              const j = si1.getComponent(i, k);
              if (j === rThighIdx) hasRThigh += w;
              else if (j === pelvisIdx) hasPelvis += w;
              else if (j !== rCalfIdx) hasOther += w;
            }
            if (hasRThigh > 0.15 && hasPelvis > 0.02 && hasOther < 0.05) {
              // Remove Pelvis contamination below y=0.795; smoothly transfer to R_Thigh.
              const keepPelvis = THREE.MathUtils.smoothstep(py, 0.792, 0.812) * hasPelvis;
              const addThigh = hasPelvis - keepPelvis;
              const nb = [si1.getX(i), si1.getY(i), si1.getZ(i), si1.getW(i)];
              const nw = [sw1.getX(i), sw1.getY(i), sw1.getZ(i), sw1.getW(i)];
              for (let k = 0; k < 4; k++) {
                if (nb[k] === pelvisIdx) nw[k] = keepPelvis;
                else if (nb[k] === rThighIdx) nw[k] += addThigh;
              }
              const sum = nw[0] + nw[1] + nw[2] + nw[3];
              if (sum > 1e-5) {
                for (let k = 0; k < 4; k++) nw[k] /= sum;
                si1.setXYZW(i, nb[0], nb[1], nb[2], nb[3]);
                sw1.setXYZW(i, nw[0], nw[1], nw[2], nw[3]);
                mod1 = true;
              }
            }
          }
        }

        // 4b. Cross-mesh seam weight unification: build spatial hash of Body_2 leg vertices and
        // synchronize every nearby Body_1 leg/hip/boot-cuff vertex to Body_2's exact smooth weights.
        const CELL = 0.018;
        const hash = new Map<number, Array<{ idx: number; x: number; y: number; z: number }>>();
        const keyOf = (gx: number, gy: number, gz: number) =>
          ((gx + 32768) * 65536 + (gy + 32768)) * 65536 + (gz + 32768);
        for (let i = 0; i < pos2.count; i++) {
          const lx = pos2.getX(i);
          const ly = pos2.getY(i);
          const lz = pos2.getZ(i);
          const px = e2[0] * lx + e2[4] * ly + e2[8] * lz + e2[12];
          const py = e2[1] * lx + e2[5] * ly + e2[9] * lz + e2[13];
          const pz = e2[2] * lx + e2[6] * ly + e2[10] * lz + e2[14];
          const gx = Math.floor(px / CELL);
          const gy = Math.floor(py / CELL);
          const gz = Math.floor(pz / CELL);
          const k = keyOf(gx, gy, gz);
          let bucket = hash.get(k);
          if (!bucket) {
            bucket = [];
            hash.set(k, bucket);
          }
          bucket.push({ idx: i, x: px, y: py, z: pz });
        }

        const MAX_SEAM_DIST = 0.030;
        const MAX_SEAM_DIST2 = MAX_SEAM_DIST * MAX_SEAM_DIST;
        for (let i = 0; i < pos1.count; i++) {
          const lx = pos1.getX(i);
          const ly = pos1.getY(i);
          const lz = pos1.getZ(i);
          const px = e1[0] * lx + e1[4] * ly + e1[8] * lz + e1[12];
          const py = e1[1] * lx + e1[5] * ly + e1[9] * lz + e1[13];
          const pz = e1[2] * lx + e1[6] * ly + e1[10] * lz + e1[14];
          if (py < 0.45 || py > 0.925 || Math.abs(px) > 0.175) continue;

          // Only unify vertices whose weights belong strictly to Pelvis / Thigh / Calf (never hands/bowknots/skirts).
          let coreSum = 0;
          for (let k = 0; k < 4; k++) {
            const w = sw1.getComponent(i, k);
            if (w <= 1e-4) continue;
            if (legCoreSet.has(si1.getComponent(i, k))) coreSum += w;
          }
          if (coreSum < 0.92) continue;

          const gx = Math.floor(px / CELL);
          const gy = Math.floor(py / CELL);
          const gz = Math.floor(pz / CELL);
          let bestIdx = -1;
          let bestD2 = MAX_SEAM_DIST2;
          for (let dx = -2; dx <= 2; dx++) {
            for (let dy = -2; dy <= 2; dy++) {
              for (let dz = -2; dz <= 2; dz++) {
                const bucket = hash.get(keyOf(gx + dx, gy + dy, gz + dz));
                if (!bucket) continue;
                for (const c of bucket) {
                  const ddx = c.x - px;
                  const ddy = c.y - py;
                  const ddz = c.z - pz;
                  const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
                  if (d2 < bestD2) {
                    bestD2 = d2;
                    bestIdx = c.idx;
                  }
                }
              }
            }
          }
          if (bestIdx < 0) continue;

          const dist = Math.sqrt(bestD2);
          // Exact 100% weight match within 15mm of Body_2, tapering smoothly out to 30mm so shorts
          // and boot cuffs flex continuously with the thighs with zero seam cracking.
          const blend = 1 - THREE.MathUtils.smoothstep(dist, 0.015, MAX_SEAM_DIST);
          if (blend <= 0.01) continue;

          const acc = new Map<number, number>();
          if (blend < 0.999) {
            for (let k = 0; k < 4; k++) {
              const w = sw1.getComponent(i, k);
              if (w <= 1e-5) continue;
              const j = si1.getComponent(i, k);
              acc.set(j, (acc.get(j) ?? 0) + w * (1 - blend));
            }
          }
          for (let k = 0; k < 4; k++) {
            const w = sw2.getComponent(bestIdx, k);
            if (w <= 1e-5) continue;
            const j1 = map2To1[si2.getComponent(bestIdx, k)];
            if (j1 < 0) continue;
            acc.set(j1, (acc.get(j1) ?? 0) + w * blend);
          }
          const sorted = [...acc.entries()]
            .filter(([, w]) => w > 1e-5)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4);
          const total = sorted.reduce((s, [, w]) => s + w, 0);
          if (total > 1e-5) {
            const nb = [0, 0, 0, 0];
            const nw = [0, 0, 0, 0];
            for (let k = 0; k < sorted.length; k++) {
              nb[k] = sorted[k][0];
              nw[k] = sorted[k][1] / total;
            }
            si1.setXYZW(i, nb[0], nb[1], nb[2], nb[3]);
            sw1.setXYZW(i, nw[0], nw[1], nw[2], nw[3]);
            mod1 = true;
          }
        }

        // 4c. Rebind detached waist-bowknot shards mistakenly weighted to Bip001_L_Hand
        // (~15cm below her left wrist at x in [-0.235, -0.17], y in [0.71, 0.77], z < -0.10).
        const bowFallback = bowL2Idx >= 0 ? bowL2Idx : (bowL1Idx >= 0 ? bowL1Idx : pelvisIdx);
        const idx1 = body1.geometry.index;
        if (lHandIdx >= 0 && bowFallback >= 0 && idx1) {
          const nV = pos1.count;
          const uf = new Int32Array(nV);
          for (let i = 0; i < nV; i++) uf[i] = i;
          const find = (x: number): number => {
            while (uf[x] !== x) {
              uf[x] = uf[uf[x]];
              x = uf[x];
            }
            return x;
          };
          for (let t = 0; t < idx1.count; t += 3) {
            const a = find(idx1.getX(t));
            uf[find(idx1.getX(t + 1))] = a;
            uf[find(idx1.getX(t + 2))] = a;
          }
          const islands = new Map<number, number[]>();
          for (let i = 0; i < nV; i++) {
            const r = find(i);
            let list = islands.get(r);
            if (!list) {
              list = [];
              islands.set(r, list);
            }
            list.push(i);
          }
          for (const vs of islands.values()) {
            if (vs.length > 80 || vs.length < 3) continue;
            let cx = 0, cy = 0, cz = 0, handW = 0;
            for (const vi of vs) {
              _vR.fromBufferAttribute(pos1, vi).applyMatrix4(toRoot1);
              cx += _vR.x; cy += _vR.y; cz += _vR.z;
              for (let k = 0; k < 4; k++) {
                if (si1.getComponent(vi, k) === lHandIdx) handW += sw1.getComponent(vi, k);
              }
            }
            cx /= vs.length; cy /= vs.length; cz /= vs.length;
            if (handW / vs.length > 0.6 && cx > -0.235 && cx < -0.175 && cy > 0.72 && cy < 0.775 && cz < -0.10) {
              for (const vi of vs) {
                si1.setXYZW(vi, bowFallback, 0, 0, 0);
                sw1.setXYZW(vi, 1, 0, 0, 0);
              }
              mod1 = true;
            }
          }
        }

        if (mod1) {
          si1.needsUpdate = true;
          sw1.needsUpdate = true;
        }
      }
    }
  }

  // ── Pass 5: Leg & Ankle UV-Seam Normal Welding (ported from foot-study model.js weld()) ──
  // Averages split vertex normals across coincident UV seam vertices on thighs, calves & ankles
  // so cel/subsurface lighting flows seamlessly around the leg with zero dark vertical seam lines.
  for (const sm of bodyMeshes) {
    const geo = sm.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
    const nrm = geo.attributes.normal as THREE.BufferAttribute | undefined;
    if (!pos || !nrm) continue;
    const sc = geo.attributes._stocking_coords as THREE.BufferAttribute | undefined;
    const toRoot = mRootInv.clone().multiply(sm.matrixWorld);
    const e = toRoot.elements;

    // Numeric 0.5mm spatial key (three ints packed into one safe integer) instead of
    // building a fresh string per vertex on every body mesh.
    const seamGroups = new Map<number | string, number[]>();
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const lz = pos.getZ(i);
      const isLegVert = sc ? Math.abs(Math.abs(sc.getW(i)) - 1) <= 0.15 : false;
      if (!isLegVert) {
        const y = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
        if (y > 0.92) continue;
      }
      // 0.5mm spatial quantization catches coincident UV split seams without merging distinct edges
      const qx = Math.round(lx * 2000);
      const qy = Math.round(ly * 2000);
      const qz = Math.round(lz * 2000);
      const key = qx > -8192 && qx < 8192 && qy > -8192 && qy < 8192 && qz > -8192 && qz < 8192
        ? ((qx + 8192) * 16384 + (qy + 8192)) * 16384 + (qz + 8192)
        : `${qx},${qy},${qz}`;
      let g = seamGroups.get(key);
      if (!g) {
        g = [];
        seamGroups.set(key, g);
      }
      g.push(i);
    }

    let welded = false;
    for (const group of seamGroups.values()) {
      if (group.length < 2 || group.length > 8) continue;
      let nx = 0, ny = 0, nz = 0;
      for (const vi of group) {
        nx += nrm.getX(vi);
        ny += nrm.getY(vi);
        nz += nrm.getZ(vi);
      }
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-4) continue;
      // Only weld smooth surface seams (skip sharp 90-degree crease hems where dot < 0.35)
      nx /= len; ny /= len; nz /= len;
      let smooth = true;
      for (const vi of group) {
        const d = nrm.getX(vi) * nx + nrm.getY(vi) * ny + nrm.getZ(vi) * nz;
        if (d < 0.35) {
          smooth = false;
          break;
        }
      }
      if (!smooth) continue;
      for (const vi of group) {
        nrm.setXYZ(vi, nx, ny, nz);
      }
      welded = true;
    }
    if (welded) {
      nrm.needsUpdate = true;
    }
  }
}
