#!/usr/bin/env python3
"""Convert the Metin2 profile's triangle OBJ to raw static GR2.
Uses the separately installed MIT BlenderGranny writer, not Blender or Granny SDK.
"""
import argparse
import collections
import json
import math
import struct
import sys
from pathlib import Path

def f32(value):
    return struct.unpack("<f", struct.pack("<f", float(value)))[0]

def vec(values, count):
    if len(values) != count:
        raise ValueError("Malformed OBJ vector")
    result = tuple(f32(v) for v in values)
    if not all(math.isfinite(v) for v in result):
        raise ValueError("Non-finite vertex data")
    return result

def normal(a, b, c):
    u = tuple(b[i] - a[i] for i in range(3))
    v = tuple(c[i] - a[i] for i in range(3))
    n = (u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])
    length = math.hypot(*n)
    if length <= 1e-12:
        raise ValueError("Degenerate triangle without source normals")
    return tuple(f32(x/length) for x in n)

def parse_obj(file):
    points, normals, uvs = [], [], []
    groups = collections.OrderedDict()
    group, mat = "Mesh", "default"
    def index(token, array):
        n = int(token)
        if n <= 0 or n > len(array):
            raise ValueError("Expected positive, in-range OBJ index")
        return array[n - 1]
    with file.open(encoding="utf-8") as source:
        for line in source:
            words = line.strip().split()
            if not words or words[0].startswith("#"):
                continue
            command, values = words[0], words[1:]
            if command == "v":
                points.append(vec(values, 3))
            elif command == "vn":
                normals.append(vec(values, 3))
            elif command == "vt":
                uvs.append(vec(values, 2))
            elif command == "g":
                group, mat = " ".join(values), "default"
            elif command == "usemtl":
                mat = " ".join(values)
            elif command == "f":
                if len(values) != 3:
                    raise ValueError("Expected triangular OBJ")
                items = []
                for token in values:
                    ids = token.split("/")
                    p = index(ids[0], points)
                    uv = index(ids[1], uvs) if len(ids) > 1 and ids[1] else None
                    no = index(ids[2], normals) if len(ids) > 2 and ids[2] else None
                    items.append((p, no, uv))
                fallback = normal(*(item[0] for item in items)) if any(item[1] is None for item in items) else None
                # OBJ V was flipped by wow.export, restore Granny image-space V.
                triangle = tuple((p, no or fallback, (uv[0], f32(1-uv[1])) if uv is not None else (0.0,0.0)) for p,no,uv in items)
                groups.setdefault((group, mat), []).append(triangle)
    if not groups:
        raise ValueError("No render triangles")
    return groups

def cyclic(triangle):
    a,b,c = triangle
    return min((a,b,c),(b,c,a),(c,a,b))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--writer-root", type=Path, required=True)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--materials", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists() or args.report.exists():
        raise FileExistsError("Refusing to overwrite GR2 or report")
    writer = args.writer_root.resolve()
    if not (writer / "io_scene_gr2/gr2/write.py").is_file():
        raise ValueError("Select the BlenderGranny repository root")
    sys.path.insert(0,str(writer))
    from io_scene_gr2.gr2.export import ExportScene, ExportMesh, ExportVertex
    from io_scene_gr2.gr2.write import write_raw_gr2
    from io_scene_gr2.gr2.file import read_gr2
    from io_scene_gr2.gr2.fixup import load_sections
    from io_scene_gr2.gr2.geometry import extract_mesh_geometries
    groups = parse_obj(args.input)
    materials = json.loads(args.materials.read_text(encoding="utf-8"))
    by_name = {}
    for item in materials:
        name = item["name"]
        if name in by_name and by_name[name] != item:
            raise ValueError("Conflicting texture bindings: " + name)
        by_name[name] = item
    meshes, expected = [], collections.Counter()
    for number, ((group, material), faces) in enumerate(groups.items()):
        vertices, indices, vertex_map = [], [], {}
        for face in faces:
            expected[cyclic(tuple(item[0] for item in face))] += 1
            for key in face:
                i = vertex_map.get(key)
                if i is None:
                    i = len(vertices)
                    vertex_map[key] = i
                    vertices.append(ExportVertex(position=key[0],normal=key[1],uv=key[2],weights=()))
                indices.append(i)
        info = by_name.get(material,{})
        texture = info.get("gr2Texture","")
        size = info.get("textureSize")
        # No skeleton or implicit scale. Each group is a static mesh.
        meshes.append(ExportMesh(name="mesh_%d_%s"%(number,group[:40]),vertices=tuple(vertices),
            indices=tuple(indices),material_names=(material,),material_indices=(0,)*len(faces),
            material_texture_files=(texture,),material_texture_sizes=(tuple(size) if size else None,)))
    scene = ExportScene(meshes=tuple(meshes),skeletons=())
    write_raw_gr2(args.output,scene)
    parsed = extract_mesh_geometries(load_sections(read_gr2(args.output)),max_meshes=max(32,len(meshes)))
    actual = collections.Counter()
    for mesh in parsed:
        for tri in mesh.triangles:
            actual[cyclic(tuple(tuple(f32(v) for v in mesh.positions[i]) for i in tri))] += 1
    if actual != expected:
        raise ValueError("GR2 roundtrip changed triangle geometry or winding")
    if len(parsed) != len(meshes):
        raise ValueError("GR2 roundtrip changed mesh count")
    result = {"format":"static-raw-gr2","sourceTriangles":sum(expected.values()),
        "outputTriangles":sum(actual.values()),"meshCount":len(meshes),
        "coordinateUnit":"cm","axis":"Z-up","extraScale":1,
        "roundtripGeometry":"pass","clientCompatibility":"not-tested",
        "warning":"Self-reader geometry validation is not a native Metin2/Granny runtime acceptance test."}
    args.report.write_text(json.dumps(result,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(result))

if __name__ == "__main__":
    main()
