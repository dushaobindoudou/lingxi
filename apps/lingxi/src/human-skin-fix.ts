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

  const bodyMeshes: THREE.SkinnedMesh[] = [];
  root.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh || !sm.skeleton) return;
    if (!/^body/i.test(sm.name)) return;
    bodyMeshes.push(sm);
  });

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
          const dL = Math.min(distSegT(_vR, segL.pU, segL.pF)[0], distSegT(_vR, segL.pF, segL.pH)[0]);
          const dR = Math.min(distSegT(_vR, segR.pU, segR.pF)[0], distSegT(_vR, segR.pF, segR.pH)[0]);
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
    let maxY = -1e9;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(Math.abs(sc.getW(i)) - 1) > 0.15) continue;
      _vR.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      if (_vR.y > maxY) maxY = _vR.y;
    }
    if (maxY <= 0.5) continue;
    if (maxY > actorLegTopY) actorLegTopY = maxY;

    let topCnt = 0;
    let pelCnt = 0;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(Math.abs(sc.getW(i)) - 1) > 0.15) continue;
      _vR.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      if (_vR.y < maxY - 0.045) continue;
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
    for (let i = 0; i < pos.count; i++) {
      _vR.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      const y = _vR.y;
      const x = _vR.x;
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
        if (domBone === pelvisIdx && domW > 0.60) {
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

  // ── Pass 4: HuangQuan right-thigh bridge (viewer-left x < -0.02 gap fix) ───
  // In huangquan.glb, her asymmetrical shorts cuff ends at y=0.874 on x < 0 while
  // the thigh mesh terminates around y=0.835, leaving a 3.9cm see-through gap.
  // Extrude a seamless skinned cylinder collar from the top leg ring up inside the shorts.
  if (characterId === 'huangquan') {
    for (const sm of bodyMeshes) {
      const geo = sm.geometry;
      const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
      const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
      const sc = geo.attributes._stocking_coords as THREE.BufferAttribute | undefined;
      if (!pos || !sc || !sm.parent) continue;
      const skBones = sm.skeleton.bones;
      const pelvisIdx = skBones.findIndex((b) => /^(Hips|Pelvis|Bip001[\s_]*Pelvis)$/i.test(b.name));
      const lThighIdx = skBones.findIndex((b) => /^Bip001[\s_]*L[\s_]*Thigh$/i.test(b.name));
      if (pelvisIdx < 0 || lThighIdx < 0) continue;

      const ringPts: Array<{ x: number; y: number; z: number; u: number; v: number }> = [];
      let sumX = 0, sumZ = 0, maxY = -1e9;
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(Math.abs(sc.getW(i)) - 1) > 0.15) continue;
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        if (x >= -0.008 || x < -0.18 || y < 0.785) continue;
        ringPts.push({
          x, y, z,
          u: uv ? uv.getX(i) : 0,
          v: uv ? uv.getY(i) : 0,
        });
        sumX += x; sumZ += z;
        if (y > maxY) maxY = y;
      }
      if (ringPts.length < 24 || maxY < 0.80) continue;

      const cx = sumX / ringPts.length;
      const cz = sumZ / ringPts.length;
      const sectors = 28;
      const sectorTop: Array<{ x: number; y: number; z: number; r: number; u: number; v: number } | null> =
        new Array(sectors).fill(null);
      for (const pt of ringPts) {
        const ang = (Math.atan2(pt.z - cz, pt.x - cx) + Math.PI * 2) % (Math.PI * 2);
        const s = Math.floor((ang / (Math.PI * 2)) * sectors) % sectors;
        const prev = sectorTop[s];
        if (!prev || pt.y > prev.y) {
          sectorTop[s] = { ...pt, r: Math.hypot(pt.x - cx, pt.z - cz) };
        }
      }
      const valid = sectorTop.filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (valid.length < 8) continue;
      const fallbackPt = valid[0];
      const topFillY = 0.892;
      const rows = 4;
      const positions: number[] = [];
      const uvs: number[] = [];
      const scArr: number[] = [];
      const siArr: number[] = [];
      const swArr: number[] = [];
      const indices: number[] = [];
      const avgR = valid.reduce((a, b) => a + b.r, 0) / valid.length;
      const avgU = valid.reduce((a, b) => a + b.u, 0) / valid.length;
      const avgV = valid.reduce((a, b) => a + b.v, 0) / valid.length;
      for (let r = 0; r < rows; r++) {
        const t = r / (rows - 1);
        const pW = t * 0.72;
        const tW = 1 - pW;
        for (let s = 0; s < sectors; s++) {
          const ang = (s / sectors) * Math.PI * 2;
          const pt = sectorTop[s] ?? fallbackPt;
          const rad = pt === fallbackPt ? avgR : pt.r;
          const baseX = cx + Math.cos(ang) * rad * (1 + t * 0.03);
          const baseZ = cz + Math.sin(ang) * rad * (1 + t * 0.03);
          const baseY = THREE.MathUtils.lerp(pt.y - 0.012, topFillY, t);
          positions.push(baseX, baseY, baseZ);
          uvs.push(pt === fallbackPt ? avgU : pt.u, pt === fallbackPt ? avgV : pt.v);
          // Keep _stocking_coords.y strictly below HuangQuan's stocking hem (0.848) so the thigh bridge
          // renders continuous hosiery/skin right up under her shorts with zero horizontal welt stripe.
          scArr.push(baseX, Math.min(baseY, 0.844), baseZ, -1);
          siArr.push(lThighIdx, pelvisIdx, 0, 0);
          swArr.push(tW, pW, 0, 0);
        }
      }
      for (let r = 0; r < rows - 1; r++) {
        for (let s = 0; s < sectors; s++) {
          const a = r * sectors + s;
          const b = r * sectors + ((s + 1) % sectors);
          const c = (r + 1) * sectors + s;
          const d = (r + 1) * sectors + ((s + 1) % sectors);
          indices.push(a, c, b, b, c, d);
        }
      }
      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      bGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      bGeo.setAttribute('_stocking_coords', new THREE.Float32BufferAttribute(scArr, 4));
      bGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(siArr, 4));
      bGeo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(swArr, 4));
      bGeo.setIndex(indices);
      bGeo.computeVertexNormals();
      const bridge = new THREE.SkinnedMesh(bGeo, sm.material);
      bridge.name = 'body_thigh_bridge';
      bridge.position.copy(sm.position);
      bridge.quaternion.copy(sm.quaternion);
      bridge.scale.copy(sm.scale);
      bridge.bind(sm.skeleton, sm.bindMatrix);
      bridge.frustumCulled = false;
      sm.parent.add(bridge);
      break;
    }
  }
}
