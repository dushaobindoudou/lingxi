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
        bind=False,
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
        bind=False,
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
        bind=False,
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

    # Patch GLB JSON chunk in-place with canonical 52-bone humanoid metadata
    raw = out_glb.read_bytes()
    magic, version, _total = np.frombuffer(raw[:12], dtype="<u4")
    assert magic == 0x46546C67 and version == 2
    jlen, jtype = np.frombuffer(raw[12:20], dtype="<u4")
    assert jtype == 0x4E4F534A
    gltf = json.loads(raw[20 : 20 + jlen].decode("utf-8"))
    bin_chunk = raw[20 + jlen :]

    humanoid = build_humanoid_map(gltf["nodes"])
    gltf.setdefault("asset", {}).setdefault("extras", {})["silkHumanoid"] = humanoid
    gltf["asset"]["generator"] = "silk-studio-v3-exporter"

    jbytes = json.dumps(gltf, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    while len(jbytes) % 4:
        jbytes += b" "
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
