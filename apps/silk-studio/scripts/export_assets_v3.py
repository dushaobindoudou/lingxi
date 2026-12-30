#!/usr/bin/env python3
"""
Silk Studio v3 Asset Exporter (Pure Native, Zero-Unity Runtime Target)
======================================================================
Extracts ALL authentic assets from local Silk & Shade Unity bundles into
apps/silk-studio/public/assets/ without touching apps/lingxi/:

1. Shared assets from scene.bundle:
   - YaeForefootL / YaeForefootR real 688-vertex toe meshes -> forefoot-{l,r}.json
   - All 12 original AudioClips (Moonroom, Pinch/2/3, Release/2/3, Snap/2/3, Rub, SkirtRub) -> audio/*.m4a
   - Authentic textures (YaeToeAtlas, Hover, Pinch, Release, Fiber, Floral, Jacquard, LaceBorder, MeshKnit) -> tex/*.png
   - Keqing authentic idle motion CSVs (subtle.csv, listening.csv) -> keqing-idle.json

2. Six character GLB v3 bundles -> models/{id}.glb:
   - Full lossless RGBA PNG albedos (up to 1024/2048) preserving emission alpha
   - Complete skins, morph targets, _SMOOTH_NORMAL, _UV1, _STOCKING_COORDS, COLOR_0
   - Full Unity material properties + StarRail 8x8 RGBAFloat _MaterialValuesPackLUT
   - Standard 52-bone Canonical Humanoid mapping metadata in asset.extras.silkHumanoid
"""
from __future__ import annotations

import argparse
import csv
import importlib.util
import json
import os
import re
import struct
import sys
from pathlib import Path

import numpy as np
import UnityPy
from PIL import Image
from UnityPy.helpers.MeshHelper import MeshHandler

REPO_ROOT = Path(__file__).resolve().parents[3]
LAB_DIR = REPO_ROOT / "characters-lab" / "silk-and-shade"
REF_DIR = REPO_ROOT / "characters-lab" / "_ref" / "LcL-SilkAndShade"
OUT_DIR = Path(__file__).resolve().parents[1] / "public" / "assets"

CHARACTER_SPECS = [
    dict(
        id="keqing",
        bundle="Keqing.unity3d",
        bind=True,
        size=1024,
        lightmap_size=1024,
        exclude="EffectMesh,Effect,Katixiya",
        only="",
        iris="",
        iris_accent="",
    ),
    dict(
        id="huangquan",
        bundle="HuangQuan.bundle",
        bind=False,
        bake_unity_pose=True,
        size=1024,
        lightmap_size=1024,
        exclude="EffectMesh,EffectHair,Effect",
        only="",
        iris="",
        iris_accent="",
    ),
    dict(
        id="jinliu",
        bundle="JinLiu.bundle",
        bind=False,
        bake_unity_pose=True,
        size=1024,
        lightmap_size=1024,
        exclude="EffectMesh,EffectHair,Effect",
        only="",
        iris="",
        iris_accent="",
    ),
    dict(
        id="yaemiko",
        bundle="YaeMiko.bundle",
        bind=True,
        size=1024,
        lightmap_size=1024,
        exclude="EffectMesh,EffectHair,Effect",
        only="",
        iris="#9a6fe8",
        iris_accent="#e7b6ff",
    ),
    dict(
        id="raiden",
        bundle="Raiden.bundle",
        bind=True,
        size=1024,
        lightmap_size=1024,
        exclude="EffectMesh,EffectHair,Effect",
        only="",
        iris="#8f6ee8",
        iris_accent="#d9c0ff",
    ),
    dict(
        id="furina",
        bundle="Furina.bundle",
        bind=True,
        size=1024,
        lightmap_size=1024,
        exclude="EffectMesh,Effect",
        only="",
        iris="",
        iris_accent="",
    ),
]


def export_shared_assets() -> None:
    print("==> Exporting shared assets from scene.bundle ...")
    tex_dir = OUT_DIR / "tex"
    audio_dir = OUT_DIR / "audio"
    tex_dir.mkdir(parents=True, exist_ok=True)
    audio_dir.mkdir(parents=True, exist_ok=True)

    scene_path = LAB_DIR / "unpacked" / "scene.bundle"
    env = UnityPy.load(str(scene_path))

    wanted_tex = {
        "YaeToeAtlas", "Hover", "Pinch", "Release",
        "Fiber", "Floral", "Jacquard", "LaceBorder", "MeshKnit",
        "Cloud", "Cloud02", "Palette", "Noise", "Star", "PlaneMap",
    }
    saved_tex: set[str] = set()
    saved_audio: set[str] = set()
    saved_mesh: set[str] = set()

    for o in env.objects:
        t = o.type.name
        if t == "AudioClip":
            a = o.read()
            name = a.m_Name
            if name in saved_audio:
                continue
            try:
                samples = a.samples
                for fname, raw in samples.items():
                    ext = Path(fname).suffix or ".m4a"
                    out_p = audio_dir / f"{name}{ext}"
                    out_p.write_bytes(raw)
                    saved_audio.add(name)
                    print(f"  + audio: {out_p.name} ({len(raw):,} B)")
                    break
            except Exception as exc:
                print(f"  ! audio {name} failed: {exc}", file=sys.stderr)
        elif t == "Texture2D":
            tx = o.read()
            name = tx.m_Name
            if name not in wanted_tex or name in saved_tex:
                continue
            try:
                img = tx.image
                out_p = tex_dir / f"{name}.png"
                img.save(out_p, format="PNG")
                saved_tex.add(name)
                print(f"  + tex: {out_p.name} ({img.width}x{img.height} {img.mode})")
            except Exception as exc:
                print(f"  ! tex {name} failed: {exc}", file=sys.stderr)
        elif t == "Mesh":
            m = o.read()
            if m.m_Name not in ("YaeForefootL", "YaeForefootR") or m.m_Name in saved_mesh:
                continue
            h = MeshHandler(m)
            h.process()
            verts = np.asarray(h.m_Vertices, dtype=np.float32)
            norms = np.asarray(h.m_Normals, dtype=np.float32)
            uvs = np.asarray(h.m_UV0, dtype=np.float32)
            tris_list = h.get_triangles()
            tris = np.asarray(tris_list[0], dtype=np.int32).reshape(-1).tolist() if tris_list else []
            payload = {
                "name": m.m_Name,
                "vertexCount": int(len(verts)),
                "positions": np.round(verts.reshape(-1), 6).tolist(),
                "normals": np.round(norms.reshape(-1), 6).tolist(),
                "uvs": np.round(uvs.reshape(-1), 6).tolist(),
                "indices": tris,
            }
            side = "l" if m.m_Name.endswith("L") else "r"
            out_p = OUT_DIR / f"forefoot-{side}.json"
            out_p.write_text(json.dumps(payload, separators=(",", ":")))
            saved_mesh.add(m.m_Name)
            print(f"  + mesh: {out_p.name} ({len(verts)} verts, {len(tris)//3} tris)")

    # Export Keqing authentic CC0 idle CSV trajectories
    idle_dir = REF_DIR / "Tools" / "keqing-idle"
    idle_data = {}
    for key in ("subtle", "listening"):
        p = idle_dir / f"{key}.csv"
        if p.exists():
            rows = []
            with p.open("r", encoding="utf-8") as f:
                r = csv.reader(f)
                header = next(r)
                for row in r:
                    rows.append([round(float(x), 4) for x in row])
            idle_data[key] = {"columns": header, "frames": rows}
            print(f"  + keqing-idle {key}: {len(rows)} frames")
    (OUT_DIR / "keqing-idle.json").write_text(json.dumps(idle_data, separators=(",", ":")))


def load_base_exporter():
    spec = importlib.util.spec_from_file_location("base_export_glb", LAB_DIR / "export_glb.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def build_humanoid_map(nodes: list[dict]) -> dict:
    """Map heterogeneous Genshin/StarRail skeleton node names to canonical 52-bone humanoid slots."""
    names = [(i, n.get("name", "")) for i, n in enumerate(nodes)]

    def pick(patterns: list[str], exclude: list[str] | None = None) -> int | None:
        for pat in patterns:
            rx = re.compile(pat, re.I)
            for idx, nm in names:
                if exclude and any(re.search(ex, nm, re.I) for ex in exclude):
                    continue
                if rx.search(nm):
                    return idx
        return None

    slots = {
        "hips": pick([r"^Hips$", r"Bip001\s*Pelvis$", r"^Pelvis$"]),
        "spine": pick([r"^Spine$", r"Bip001\s*Spine$", r"Spine1$"]),
        "chest": pick([r"^Chest$", r"Bip001\s*Spine1$", r"Spine2$"]),
        "upperChest": pick([r"^UpperChest$", r"Bip001\s*Spine2$"]),
        "neck": pick([r"^Neck$", r"Bip001\s*Neck$"]),
        "head": pick([r"^Head$", r"Bip001\s*Head$"]),
        "leftShoulder": pick([r"^ClavicleL$", r"Bip001\s*L\s*Clavicle$"]),
        "leftUpperArm": pick([r"^ArmL$", r"Bip001\s*L\s*UpperArm$", r"^UpperArmL$"]),
        "leftLowerArm": pick([r"^ElbowL$", r"Bip001\s*L\s*Forearm$", r"^ForearmL$"]),
        "leftHand": pick([r"^HandL$", r"Bip001\s*L\s*Hand$"]),
        "rightShoulder": pick([r"^ClavicleR$", r"Bip001\s*R\s*Clavicle$"]),
        "rightUpperArm": pick([r"^ArmR$", r"Bip001\s*R\s*UpperArm$", r"^UpperArmR$"]),
        "rightLowerArm": pick([r"^ElbowR$", r"Bip001\s*R\s*Forearm$", r"^ForearmR$"]),
        "rightHand": pick([r"^HandR$", r"Bip001\s*R\s*Hand$"]),
        "leftUpperLeg": pick([r"^ThighL$", r"Bip001\s*L\s*Thigh$"]),
        "leftLowerLeg": pick([r"^KneeL$", r"Bip001\s*L\s*Calf$", r"^CalfL$"]),
        "leftFoot": pick([r"^FootL$", r"Bip001\s*L\s*Foot$"]),
        "leftToes": pick([r"^ToeL$", r"^ToesL$", r"Bip001\s*L\s*Toe0$"]),
        "rightUpperLeg": pick([r"^ThighR$", r"Bip001\s*R\s*Thigh$"]),
        "rightLowerLeg": pick([r"^KneeR$", r"Bip001\s*R\s*Calf$", r"^CalfR$"]),
        "rightFoot": pick([r"^FootR$", r"Bip001\s*R\s*Foot$"]),
        "rightToes": pick([r"^ToeR$", r"^ToesR$", r"Bip001\s*R\s*Toe0$"]),
    }

    # Finger & dynamic chains
    hem_nodes = [i for i, nm in names if re.match(r"^Hem\d+$", nm)]
    dynamic_nodes = [
        {"index": i, "name": nm}
        for i, nm in names
        if re.match(r"^(\+|Tail|Tip|Skirt|Ribbon|Hair|Sleeve|Bow|Eardrop|Let|Pendant|Breast)", nm)
    ]

    return {
        "bones": {k: v for k, v in slots.items() if v is not None},
        "hemGrid": hem_nodes,
        "dynamicBones": dynamic_nodes,
    }


def export_character(mod, spec: dict) -> None:
    models_dir = OUT_DIR / "models"
    models_dir.mkdir(parents=True, exist_ok=True)
    out_glb = models_dir / f"{spec['id']}.glb"
    bundle_path = LAB_DIR / "unpacked" / spec["bundle"]

    # Force lossless PNG encoding in base exporter so every character gets full
    # RGBA fidelity (preserving emission alpha without WebP premultiply loss).
    orig_encode = mod.encode_image

    def lossless_encode(img, max_size, keep_alpha=True, lossless=False, quality=92, webp_alpha=False):
        if keep_alpha and webp_alpha:
            return orig_encode(img, max_size, keep_alpha=True, lossless=True, quality=100, webp_alpha=False)
        return orig_encode(img, max_size, keep_alpha=keep_alpha, lossless=lossless, quality=quality, webp_alpha=webp_alpha)

    mod.encode_image = lossless_encode

    argv = [
        "export_glb.py",
        str(bundle_path),
        str(out_glb),
        "--id", spec["id"],
        "--size", str(spec["size"]),
        "--lightmap-size", str(spec["lightmap_size"]),
        "--mip-dir", str(LAB_DIR / "unpacked"),
    ]
    if spec["bind"]:
        argv.append("--bind")
    if spec["exclude"]:
        argv.extend(["--exclude", spec["exclude"]])
    if spec["iris"]:
        argv.extend(["--iris", spec["iris"]])
    if spec["iris_accent"]:
        argv.extend(["--iris-accent", spec["iris_accent"]])

    print(f"\n==> Exporting character {spec['id']} ({spec['bundle']}) ...")
    old_argv = sys.argv
    try:
        sys.argv = argv
        mod.main()
    finally:
        sys.argv = old_argv
        mod.encode_image = orig_encode

    # Patch GLB in-place:
    #   1. Normalize scaled Body skins (YaeMiko/Raiden Body ibm_s=1.1696 -> 1.0) so Face/Hair/Body share exact 1:1 meter space
    #   2. Re-bind Face/Face_Eye/Brow zero-weight vertices from +ToothBone to Bip001 Head
    #   3. Recompute exact bind-pose local transforms so world(joint) * IBM(joint) == Identity (0 seam gaps!)
    #   4. Convert Unity left-handed (+X right, facing +Z) -> glTF right-handed via exact X mirror S=diag(-1,1,1,1)
    #      and flip triangle winding so left/right matches Unity screenshots 01..06 100%!
    raw = out_glb.read_bytes()
    magic, version, _total = np.frombuffer(raw[:12], dtype="<u4")
    assert magic == 0x46546C67 and version == 2
    jlen, jtype = np.frombuffer(raw[12:20], dtype="<u4")
    assert jtype == 0x4E4F534A
    gltf = json.loads(raw[20 : 20 + jlen].decode("utf-8"))
    bin_header = raw[20 + jlen : 20 + jlen + 8]
    bin_buf = bytearray(raw[20 + jlen + 8 :])

    def acc_slice(acc_idx: int):
        acc = gltf["accessors"][acc_idx]
        bv = gltf["bufferViews"][acc["bufferView"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        ct_map = {5126: np.float32, 5123: np.uint16, 5121: np.uint8, 5125: np.uint32}
        nc_map = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
        dt = ct_map[acc["componentType"]]
        nc = nc_map[acc["type"]]
        nbytes = acc["count"] * nc * np.dtype(dt).itemsize
        arr = np.frombuffer(bin_buf, dtype=dt, count=acc["count"] * nc, offset=off).copy()
        return acc, off, nbytes, arr.reshape(acc["count"], nc) if nc > 1 else arr

    def acc_write(off: int, arr: np.ndarray, acc: dict | None = None):
        bdata = np.ascontiguousarray(arr).tobytes()
        bin_buf[off : off + len(bdata)] = bdata
        if acc is not None and "min" in acc and "max" in acc and arr.size > 0:
            mn = np.asarray(arr.min(axis=0), dtype=float)
            mx = np.asarray(arr.max(axis=0), dtype=float)
            acc["min"] = mn.tolist() if mn.ndim else [float(mn)]
            acc["max"] = mx.tolist() if mx.ndim else [float(mx)]

    nodes = gltf["nodes"]
    meshes = gltf.get("meshes", [])
    skins = gltf.get("skins", [])

    # Step 1 & 2: Normalize any scaled skin (e.g. YaeMiko/Raiden Body ibm_s ~ 1.1696) & fix ToothBone Face weights
    for n in nodes:
        if "mesh" not in n or "skin" not in n:
            continue
        m = meshes[n["mesh"]]
        sk = skins[n["skin"]]
        acc_ibm, off_ibm, _, ibms_flat = acc_slice(sk["inverseBindMatrices"])
        ibms_cm = ibms_flat.reshape(-1, 4, 4)  # glTF col-major (each row is a column)
        # Convert to row-major M_rm = M_cm.T
        ibms_rm = np.transpose(ibms_cm, (0, 2, 1)).copy()
        # Check average linear scale of IBMs (column 0 length)
        scales = np.linalg.norm(ibms_rm[:, :3, 0], axis=1)
        med_scale = float(np.median(scales))
        if abs(med_scale - 1.0) > 0.015:
            # Vertex p_world = M_joint * IBM * p_mesh = M_joint * (IBM * diag(1/s)) * (s * p_mesh)
            # Scaling p_mesh by med_scale and scaling IBM columns 0..2 by 1/med_scale puts mesh & IBM into 1.0 meter space!
            inv_s = 1.0 / med_scale
            ibms_rm[:, :3, :3] *= inv_s
            acc_write(off_ibm, np.transpose(ibms_rm, (0, 2, 1)).reshape(-1, 16).astype(np.float32))
            for pr in m["primitives"]:
                p_acc, p_off, _, pos = acc_slice(pr["attributes"]["POSITION"])
                pos *= med_scale
                acc_write(p_off, pos.astype(np.float32), p_acc)
                for tgt in pr.get("targets", []):
                    if "POSITION" in tgt:
                        t_acc, t_off, _, tpos = acc_slice(tgt["POSITION"])
                        tpos *= med_scale
                        acc_write(t_off, tpos.astype(np.float32), t_acc)
            print(f"  + normalized {spec['id']}.{m['name']} scale {med_scale:.4f} -> 1.0000")

        # Fix Face meshes whose empty weights defaulted to joint 0 (+ToothBone) instead of Head
        if re.match(r"^(face|face_eye|brow|eyestar)$", m.get("name", ""), re.I):
            jnames = [nodes[ji].get("name", "") for ji in sk["joints"]]
            head_j = next((i for i, jn in enumerate(jnames) if re.search(r"head$", jn, re.I)), -1)
            if head_j > 0 and jnames and "tooth" in jnames[0].lower():
                for pr in m["primitives"]:
                    if "JOINTS_0" in pr["attributes"]:
                        _, j_off, _, jts = acc_slice(pr["attributes"]["JOINTS_0"])
                        if np.all(jts[:, 0] == 0):
                            jts[:, 0] = head_j
                            jts[:, 1:] = 0
                            acc_write(j_off, jts)
                            print(f"  + rebound {spec['id']}.{m['name']} rigid joints 0 -> {head_j} ({jnames[head_j]})")

    # Step 3: Either bake exact Unity Prefab skinned pose (for StarRail models whose Prefab Transforms
    # align legs/boots with shorts, e.g. HuangQuan +15.8cm R Thigh & +6.0cm L Thigh) into clean
    # rest geometry + recomputed IBMs, OR reconstruct clean bind-pose local transforms from unified IBMs.
    parent_of = [-1] * len(nodes)
    for pi, pn in enumerate(nodes):
        for ci in pn.get("children", []):
            parent_of[ci] = pi

    def node_local_mat(idx: int) -> np.ndarray:
        nd = nodes[idx]
        t = nd.get("translation", [0.0, 0.0, 0.0])
        q = nd.get("rotation", [0.0, 0.0, 0.0, 1.0])
        s = nd.get("scale", [1.0, 1.0, 1.0])
        return mod.trs_to_mat(t, q, s)

    if spec.get("bake_unity_pose"):
        unity_world: dict[int, np.ndarray] = {}
        def get_uworld(idx: int) -> np.ndarray:
            if idx in unity_world:
                return unity_world[idx]
            p = parent_of[idx]
            pw = get_uworld(p) if p >= 0 else np.eye(4, dtype=np.float64)
            unity_world[idx] = pw @ node_local_mat(idx)
            return unity_world[idx]
        for idx in range(len(nodes)):
            get_uworld(idx)

        baked_accs: set[int] = set()
        baked_skins: set[int] = set()
        for ni, n in enumerate(nodes):
            if "mesh" not in n or "skin" not in n:
                continue
            m = meshes[n["mesh"]]
            si = n["skin"]
            sk = skins[si]
            _, off_ibm, _, ibms_flat = acc_slice(sk["inverseBindMatrices"])
            ibms_rm = np.transpose(ibms_flat.reshape(-1, 4, 4), (0, 2, 1)).astype(np.float64)
            mesh_w = unity_world[ni]
            mesh_inv = np.linalg.inv(mesh_w)
            skin_mats = np.array([
                mesh_inv @ unity_world[jnode] @ ibms_rm[ji]
                for ji, jnode in enumerate(sk["joints"])
            ], dtype=np.float64)

            for pr in m["primitives"]:
                jts = acc_slice(pr["attributes"]["JOINTS_0"])[3].astype(np.int64)
                wts = acc_slice(pr["attributes"]["WEIGHTS_0"])[3].astype(np.float64)
                # Compute per-vertex blended 4x4 skin matrix
                M_v = np.zeros((len(jts), 4, 4), dtype=np.float64)
                for k in range(4):
                    M_v += wts[:, k, None, None] * skin_mats[jts[:, k]]

                pos_ai = pr["attributes"]["POSITION"]
                if pos_ai not in baked_accs:
                    p_acc, p_off, _, pos = acc_slice(pos_ai)
                    vh = np.hstack([pos.astype(np.float64), np.ones((len(pos), 1), dtype=np.float64)])
                    new_pos = np.einsum("nij,nj->ni", M_v[:, :3, :], vh).astype(np.float32)
                    acc_write(p_off, new_pos, p_acc)
                    baked_accs.add(pos_ai)

                for nkey in ("NORMAL", "_SMOOTH_NORMAL"):
                    nai = pr["attributes"].get(nkey)
                    if nai is not None and nai not in baked_accs:
                        n_acc, n_off, _, narr = acc_slice(nai)
                        nn = np.einsum("nij,nj->ni", M_v[:, :3, :3], narr.astype(np.float64))
                        nl = np.linalg.norm(nn, axis=1, keepdims=True)
                        nl[nl < 1e-6] = 1.0
                        acc_write(n_off, (nn / nl).astype(np.float32), n_acc)
                        baked_accs.add(nai)

                sc_ai = pr["attributes"].get("_STOCKING_COORDS")
                if sc_ai is not None and sc_ai not in baked_accs:
                    sc_acc, sc_off, _, sc = acc_slice(sc_ai)
                    w1 = np.abs(np.abs(sc[:, 3]) - 1.0) < 0.25
                    if np.any(w1):
                        sc_new = sc.copy()
                        sh = np.hstack([sc[w1, :3].astype(np.float64), np.ones((int(w1.sum()), 1), dtype=np.float64)])
                        sc_new[w1, :3] = np.einsum("nij,nj->ni", M_v[w1, :3, :], sh).astype(np.float32)
                        acc_write(sc_off, sc_new, sc_acc)
                    baked_accs.add(sc_ai)

            if si not in baked_skins:
                new_ibms_rm = np.array([
                    np.linalg.inv(unity_world[jnode]) @ mesh_w
                    for jnode in sk["joints"]
                ], dtype=np.float64)
                acc_write(off_ibm, np.transpose(new_ibms_rm, (0, 2, 1)).reshape(-1, 16).astype(np.float32))
                baked_skins.add(si)
        print(f"  + baked exact Unity Prefab skinned pose & refreshed IBMs for {spec['id']}")
    else:
        # Prefer Body skin's IBMs as authoritative world bind matrices, then fill any remaining bones from other skins
        bind_world: dict[int, np.ndarray] = {}
        skin_order = sorted(
            [(n, skins[n["skin"]]) for n in nodes if "mesh" in n and "skin" in n],
            key=lambda x: 0 if re.match(r"^body$", meshes[x[0]["mesh"]].get("name", ""), re.I) else 1,
        )
        for _, sk in skin_order:
            _, _, _, ibms_flat = acc_slice(sk["inverseBindMatrices"])
            ibms_rm = np.transpose(ibms_flat.reshape(-1, 4, 4), (0, 2, 1))
            for ji, jnode in enumerate(sk["joints"]):
                if jnode not in bind_world:
                    try:
                        bind_world[jnode] = np.linalg.inv(ibms_rm[ji].astype(np.float64))
                    except np.linalg.LinAlgError:
                        pass

        world_full: dict[int, np.ndarray] = {0: np.eye(4, dtype=np.float64)}
        def resolve_world(idx: int) -> np.ndarray:
            if idx in world_full:
                return world_full[idx]
            if idx in bind_world:
                world_full[idx] = bind_world[idx]
                return world_full[idx]
            p = parent_of[idx]
            pw = resolve_world(p) if p >= 0 else np.eye(4, dtype=np.float64)
            world_full[idx] = pw @ node_local_mat(idx)
            return world_full[idx]

        for idx in range(len(nodes)):
            if "mesh" in nodes[idx]:
                continue
            resolve_world(idx)
        for idx in range(1, len(nodes)):
            if "mesh" in nodes[idx]:
                continue
            p = parent_of[idx]
            pw = world_full.get(p, np.eye(4, dtype=np.float64)) if p >= 0 else np.eye(4, dtype=np.float64)
            local_m = np.linalg.inv(pw) @ world_full[idx]
            lt, lq, ls = mod.mat_to_trs(local_m)
            nodes[idx]["translation"] = lt
            nodes[idx]["rotation"] = lq
            nodes[idx]["scale"] = ls

    # Step 4: Exact Unity LH -> glTF RH conversion (mirror X via S = diag(-1,1,1,1) + flip triangle winding)
    S_mat = np.diag([-1.0, 1.0, 1.0, 1.0])
    mirrored_accessors: set[int] = set()
    for m in meshes:
        for pr in m["primitives"]:
            for attr_key in ("POSITION", "NORMAL", "_SMOOTH_NORMAL"):
                ai = pr["attributes"].get(attr_key)
                if ai is not None and ai not in mirrored_accessors:
                    acc, off, _, arr = acc_slice(ai)
                    arr[:, 0] *= -1.0
                    acc_write(off, arr, acc)
                    mirrored_accessors.add(ai)
            sc_ai = pr["attributes"].get("_STOCKING_COORDS")
            if sc_ai is not None and sc_ai not in mirrored_accessors:
                acc, off, _, arr = acc_slice(sc_ai)
                arr[:, 0] *= -1.0
                arr[:, 3] *= -1.0
                acc_write(off, arr, acc)
                mirrored_accessors.add(sc_ai)
            for tgt in pr.get("targets", []):
                tai = tgt.get("POSITION")
                if tai is not None and tai not in mirrored_accessors:
                    acc, off, _, arr = acc_slice(tai)
                    arr[:, 0] *= -1.0
                    acc_write(off, arr, acc)
                    mirrored_accessors.add(tai)
            idx_ai = pr.get("indices")
            if idx_ai is not None and idx_ai not in mirrored_accessors:
                acc, off, _, arr = acc_slice(idx_ai)
                tris = arr.reshape(-1, 3)
                tris[:, [1, 2]] = tris[:, [2, 1]]
                acc_write(off, tris.reshape(-1), acc)
                mirrored_accessors.add(idx_ai)

    for sk in skins:
        ibm_ai = sk["inverseBindMatrices"]
        if ibm_ai not in mirrored_accessors:
            _, off, _, ibms_flat = acc_slice(ibm_ai)
            ibms_rm = np.transpose(ibms_flat.reshape(-1, 4, 4), (0, 2, 1))
            # Conjugate: S * M * S
            ibms_rm = S_mat @ ibms_rm @ S_mat
            acc_write(off, np.transpose(ibms_rm, (0, 2, 1)).reshape(-1, 16).astype(np.float32))
            mirrored_accessors.add(ibm_ai)

    for nd in nodes:
        if "translation" in nd:
            nd["translation"][0] = -float(nd["translation"][0])
        if "rotation" in nd:
            qx, qy, qz, qw = nd["rotation"]
            nd["rotation"] = [float(qx), -float(qy), -float(qz), float(qw)]

    # Step 4b: Surgical skinning purification for StarRail simplified 75-bone rigs (HuangQuan & JinLiu).
    # Upstream static showcase bundles had ~100-300 arm/sleeve/cuff vertices mis-weighted to Pelvis/Spine2/Skirt
    # and waist ribbons partially glued to Forearm, which stayed invisible in static A-pose but ripped/detached
    # during wide dance arm raises! Fix cleanly via connected-component & arm-tube separation.
    if spec.get("bake_unity_pose"):
        w_rh: dict[int, np.ndarray] = {}
        def get_w_rh(idx: int) -> np.ndarray:
            if idx in w_rh:
                return w_rh[idx]
            p = parent_of[idx]
            pw = get_w_rh(p) if p >= 0 else np.eye(4, dtype=np.float64)
            w_rh[idx] = pw @ node_local_mat(idx)
            return w_rh[idx]
        for idx in range(len(nodes)):
            get_w_rh(idx)

        def _dist_seg(pts: np.ndarray, a: np.ndarray, b: np.ndarray):
            ab = b - a
            ab2 = float(np.dot(ab, ab)) + 1e-12
            t = np.clip(((pts - a) @ ab) / ab2, 0.0, 1.0)
            return np.linalg.norm(pts - (a + t[:, None] * ab), axis=1), t

        arm_segs: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}
        for side in ("L", "R"):
            ua = next((i for i, nd in enumerate(nodes) if nd.get("name") == f"Bip001 {side} UpperArm"), None)
            fa = next((i for i, nd in enumerate(nodes) if nd.get("name") == f"Bip001 {side} Forearm"), None)
            ha = next((i for i, nd in enumerate(nodes) if nd.get("name") == f"Bip001 {side} Hand"), None)
            if ua is not None and fa is not None and ha is not None:
                arm_segs[side] = (get_w_rh(ua)[:3, 3], get_w_rh(fa)[:3, 3], get_w_rh(ha)[:3, 3])

        fixed_v_total = 0
        for ni, nd in enumerate(nodes):
            if "mesh" not in nd or "skin" not in nd:
                continue
            mname = meshes[nd["mesh"]].get("name", "")
            if not re.match(r"^body", mname, re.I):
                continue
            sk = skins[nd["skin"]]
            jnames = [nodes[ji].get("name", "") for ji in sk["joints"]]
            j_idx_by_name = {jn: ji for ji, jn in enumerate(jnames)}
            is_arm = np.array([any(k in jn for k in ("UpperArm", "Forearm", "Hand", "Sleeve", "ArmLets")) for jn in jnames])
            is_low = np.array([any(k in jn for k in ("Pelvis", "Skirt", "Hem", "Bowknot", "Thigh", "Calf", "Waist")) for jn in jnames])
            is_spine = np.array([jn in ("Bip001 Spine1", "Bip001 Spine2") for jn in jnames])

            for pr in meshes[nd["mesh"]]["primitives"]:
                _, _, _, pos = acc_slice(pr["attributes"]["POSITION"])
                j_acc, j_off, _, ji = acc_slice(pr["attributes"]["JOINTS_0"])
                w_acc, w_off, _, jw = acc_slice(pr["attributes"]["WEIGHTS_0"])
                _, _, _, idx_flat = acc_slice(pr["indices"])
                tris = idx_flat.reshape(-1, 3)

                n_v = len(pos)
                uf = list(range(n_v))
                def _find(x: int) -> int:
                    while uf[x] != x:
                        uf[x] = uf[uf[x]]
                        x = uf[x]
                    return x
                for a, b, c in tris:
                    ra = _find(int(a))
                    uf[_find(int(b))] = ra
                    uf[_find(int(c))] = ra
                islands: dict[int, list[int]] = {}
                for vi in range(n_v):
                    islands.setdefault(_find(vi), []).append(vi)

                def _assign_arm_weights(v_idx: int, side: str, pt: np.ndarray, keep_spine_frac: float = 0.0):
                    pU, pF, pH = arm_segs[side]
                    d1, t1 = _dist_seg(pt[None, :], pU, pF)
                    d2, t2 = _dist_seg(pt[None, :], pF, pH)
                    jU = j_idx_by_name.get(f"Bip001 {side} UpperArm", 0)
                    jF = j_idx_by_name.get(f"Bip001 {side} Forearm", jU)
                    jH = j_idx_by_name.get(f"Bip001 {side} Hand", jF)
                    jS = j_idx_by_name.get("Bip001 Spine2", 0)
                    if float(d2[0]) <= float(d1[0]):
                        # Forearm -> Hand region
                        tf = float(t2[0])
                        if tf > 0.88:
                            ji[v_idx] = [jH, jF, 0, 0]
                            jw[v_idx] = [0.85, 0.15, 0.0, 0.0]
                        elif tf < 0.18:
                            blend = tf / 0.18
                            ji[v_idx] = [jF, jU, 0, 0]
                            jw[v_idx] = [0.5 + 0.5 * blend, 0.5 - 0.5 * blend, 0.0, 0.0]
                        else:
                            ji[v_idx] = [jF, 0, 0, 0]
                            jw[v_idx] = [1.0, 0.0, 0.0, 0.0]
                    else:
                        tu = float(t1[0])
                        if tu > 0.85:
                            blend = (tu - 0.85) / 0.15
                            ji[v_idx] = [jU, jF, 0, 0]
                            jw[v_idx] = [1.0 - 0.5 * blend, 0.5 * blend, 0.0, 0.0]
                        elif keep_spine_frac > 0.01:
                            ji[v_idx] = [jU, jS, 0, 0]
                            jw[v_idx] = [1.0 - keep_spine_frac, keep_spine_frac, 0.0, 0.0]
                        else:
                            ji[v_idx] = [jU, 0, 0, 0]
                            jw[v_idx] = [1.0, 0.0, 0.0, 0.0]

                modified = False
                # Pass 1: Decouple any connected island that mixes ARM and LOWER/WAIST weights,
                # OR isolated forearm/cuff islands fully inside an arm tube mistakenly bound to Pelvis/Skirt.
                for vs in islands.values():
                    va = np.asarray(vs, dtype=np.int64)
                    pts = pos[va]
                    w_arm = np.where(is_arm[ji[va]], jw[va], 0.0).sum(axis=1)
                    w_low = np.where(is_low[ji[va]], jw[va], 0.0).sum(axis=1)
                    has_arm = bool((w_arm > 0.15).any())
                    has_low = bool((w_low > 0.15).any())

                    dL1, tL1 = _dist_seg(pts, *arm_segs["L"][:2])
                    dL2, tL2 = _dist_seg(pts, *arm_segs["L"][1:])
                    dR1, tR1 = _dist_seg(pts, *arm_segs["R"][:2])
                    dR2, tR2 = _dist_seg(pts, *arm_segs["R"][1:])
                    dL = np.minimum(dL1, dL2)
                    dR = np.minimum(dR1, dR2)

                    # Case 1a: Isolated floating cuff/sleeve piece wholly wrapped on arm tube but owned by Pelvis/Skirt
                    if not has_arm and has_low and len(va) <= 220 and float(pts[:, 1].min()) >= 0.84:
                        if float(dL.max()) < 0.085 and float(pts[:, 0].min()) > 0.15:
                            for vi in va:
                                _assign_arm_weights(int(vi), "L", pos[vi])
                            fixed_v_total += len(va)
                            modified = True
                            continue
                        if float(dR.max()) < 0.085 and float(pts[:, 0].max()) < -0.15:
                            for vi in va:
                                _assign_arm_weights(int(vi), "R", pos[vi])
                            fixed_v_total += len(va)
                            modified = True
                            continue

                    if not (has_arm and has_low):
                        continue

                    # Case 1b: Mixed ARM + LOWER/WAIST island! Decide true owner cleanly:
                    # Hanging below hip (minY < 0.78) -> definitely WAIST/SKIRT ribbon! Strip arm weights!
                    # Compact cuff/sleeve high on arm (minY >= 0.82 & mean dist to arm < 0.065) -> definitely ARM!
                    mean_arm_d = min(float(dL.mean()), float(dR.mean()))
                    is_true_arm_island = (float(pts[:, 1].min()) >= 0.82 and mean_arm_d < 0.068)
                    if is_true_arm_island:
                        side = "L" if float(dL.mean()) < float(dR.mean()) else "R"
                        for idx_local, vi in enumerate(va):
                            if w_low[idx_local] > 0.01:
                                _assign_arm_weights(int(vi), side, pos[vi])
                                fixed_v_total += 1
                                modified = True
                    else:
                        # True waist/skirt/ribbon island: replace contaminated arm weights with nearest clean waist vertex
                        clean_low = va[(w_low > 0.5) & (w_arm < 0.05)]
                        fallback_j = int(ji[clean_low[0], 0]) if len(clean_low) > 0 else j_idx_by_name.get("Bip001 Pelvis", 0)
                        for idx_local, vi in enumerate(va):
                            if w_arm[idx_local] > 0.01:
                                # Remove arm slots and renormalize remaining lower weights; if none left, use nearest clean vertex
                                new_j = ji[vi].copy()
                                new_w = jw[vi].copy()
                                for k in range(4):
                                    if is_arm[new_j[k]]:
                                        new_w[k] = 0.0
                                s_rem = float(new_w.sum())
                                if s_rem > 0.05:
                                    new_w /= s_rem
                                elif len(clean_low) > 0:
                                    nearest = clean_low[int(np.argmin(np.linalg.norm(pos[clean_low] - pos[vi], axis=1)))]
                                    new_j = ji[nearest].copy()
                                    new_w = jw[nearest].copy()
                                else:
                                    new_j = np.array([fallback_j, 0, 0, 0], dtype=ji.dtype)
                                    new_w = np.array([1.0, 0.0, 0.0, 0.0], dtype=jw.dtype)
                                ji[vi] = new_j
                                jw[vi] = new_w
                                fixed_v_total += 1
                                modified = True

                # Pass 2: Fix upper-arm / forearm sleeve vertices mistakenly left on Spine2/Spine1
                # (e.g. JinLiu L UpperArm sleeve!) while keeping shoulder root smoothly blended!
                for side in ("L", "R"):
                    sign = 1.0 if side == "L" else -1.0
                    pU, pF, pH = arm_segs[side]
                    d1, t1 = _dist_seg(pos, pU, pF)
                    d2, t2 = _dist_seg(pos, pF, pH)
                    # Strictly on outer arm cylinder (away from chest center |x|>0.155, past shoulder t1>0.26)
                    in_arm_sleeve = (
                        ((pos[:, 0] * sign) > 0.155)
                        & (
                            ((d1 < 0.078) & (t1 > 0.26))
                            | ((d2 < 0.082) & (t2 < 0.98))
                        )
                    )
                    w_sp = np.where(is_spine[ji], jw, 0.0).sum(axis=1)
                    w_arm_cur = np.where(is_arm[ji], jw, 0.0).sum(axis=1)
                    bad_sp = np.where(in_arm_sleeve & (w_sp > 0.45) & (w_arm_cur < 0.35))[0]
                    for vi in bad_sp:
                        # Keep gentle Spine2 blend near upper shoulder (t1 in 0.26..0.44) to avoid shoulder crease
                        sp_keep = max(0.0, min(0.45, (0.44 - float(t1[vi])) / 0.18 * 0.45)) if float(d1[vi]) < float(d2[vi]) else 0.0
                        _assign_arm_weights(int(vi), side, pos[vi], keep_spine_frac=sp_keep)
                        fixed_v_total += 1
                        modified = True

                if modified:
                    acc_write(j_off, ji, j_acc)
                    acc_write(w_off, jw, w_acc)
        print(f"  + purified StarRail arm/waist cross-skinning for {spec['id']}: fixed {fixed_v_total} vertices")

    # Clear stale un-mirrored bindPoseLocals (all nodes are now directly in clean bind pose!)
    lc = gltf.setdefault("asset", {}).setdefault("extras", {}).setdefault("lingxiCharacter", {})
    lc["bindReconstructed"] = True
    lc["bindPoseLocals"] = {}
    lc["handedness"] = "right-handed-mirrored"

    humanoid = build_humanoid_map(gltf["nodes"])
    gltf.setdefault("asset", {}).setdefault("extras", {})["silkHumanoid"] = humanoid
    gltf["asset"]["generator"] = "silk-studio-v3-exporter"

    jbytes = json.dumps(gltf, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    while len(jbytes) % 4:
        jbytes += b" "
    while len(bin_buf) % 4:
        bin_buf.append(0)
    bin_chunk = struct.pack("<II", len(bin_buf), 0x004E4942) + bytes(bin_buf)
    total_len = 12 + 8 + len(jbytes) + len(bin_chunk)
    out = bytearray()
    out.extend(np.array([0x46546C67, 2, total_len, len(jbytes), 0x4E4F534A], dtype="<u4").tobytes())
    out.extend(jbytes)
    out.extend(bin_chunk)
    out_glb.write_bytes(out)
    print(
        f"  + patched humanoid map for {spec['id']}: "
        f"{len(humanoid['bones'])} canonical bones, "
        f"{len(humanoid['hemGrid'])} hem nodes, "
        f"{len(humanoid['dynamicBones'])} dynamic nodes, "
        f"final={len(out)/1048576:.2f} MB"
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-shared", action="store_true")
    ap.add_argument("--only", default="", help="comma-separated character ids")
    args = ap.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if not args.skip_shared:
        export_shared_assets()

    wanted = {x.strip() for x in args.only.split(",") if x.strip()}
    mod = load_base_exporter()
    for spec in CHARACTER_SPECS:
        if wanted and spec["id"] not in wanted:
            continue
        export_character(mod, spec)

    manifest = {
        "version": 3,
        "characters": [s["id"] for s in CHARACTER_SPECS],
        "audio": [
            "Moonroom.m4a",
            "Pinch.m4a", "Pinch2.m4a", "Pinch3.m4a",
            "Release.m4a", "Release2.m4a", "Release3.m4a",
            "Snap.m4a", "Snap2.m4a", "Snap3.m4a",
            "Rub.m4a", "SkirtRub.m4a",
        ],
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2))
    print("\n==> Silk Studio v3 asset export complete!")


if __name__ == "__main__":
    main()
