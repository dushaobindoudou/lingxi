"""Bake the project's Unity template and the local scene's forefeet. Requires UnityPy."""
import json
import re
from pathlib import Path
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

app = Path(__file__).resolve().parents[1]
lab = app.parents[1] / "characters-lab"
source = lab / "_ref/LcL-SilkAndShade/Assets/Scripts/Stockings"
builder = (source / "BarefootMesh.cs").read_text()
config = (source / "Footwear.cs").read_text()
profile = [list(map(float, row.replace("f", "").split(",")))
           for row in re.findall(r"^ +Section\(([\d.,f-]+)\);", builder, re.M)]
assert len(profile) == 18
settings = dict()
for name, row in re.findall(r'case "([A-Za-z0-9]+)":(?:\s*ornaments=surface.hair;)?\s*\(cut,floor,size,turn\)=\(([^)]+)\)',config):
    settings[name.lower().replace("keqing2","keqing")] = list(map(float,row.replace("f","").split(",")))
assert len(settings)==6
data = {"settings":settings, "sections":profile}
for obj in UnityPy.load(str(lab / "silk-and-shade/unpacked/scene.bundle")).objects:
    if obj.type.name != "Mesh":
        continue
    src=obj.read()
    if src.m_Name not in ("YaeForefootL","YaeForefootR"):
        continue
    mesh=MeshHandler(src)
    mesh.process()
    verts=[[round(float(x),4) for x in p] for p in mesh.m_Vertices]
    faces=[int(x) for tri in mesh.get_triangles()[0] for x in tri]
    assert len(verts)==688 and len(faces)==3237
    data[src.m_Name]={"vertices":verts,"faces":faces}
assert len(data)==4
(app / "src/data/unity-feet.json").write_text(json.dumps(data, separators=(",",":"))+"\n")
