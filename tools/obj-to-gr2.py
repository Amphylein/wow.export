#!/usr/bin/env python3
"""Convert the Metin2 profile's triangle OBJ to raw static GR2.
Uses the separately installed MIT BlenderGranny writer, not Blender or Granny SDK.
"""
import argparse
import collections
import json
import math
import os
import struct
import sys
import zlib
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

ROOT_BONE = "Metin2Root"
IDENTITY = (1.0, 0.0, 0.0, 0.0,
            0.0, 1.0, 0.0, 0.0,
            0.0, 0.0, 1.0, 0.0,
            0.0, 0.0, 0.0, 1.0)


def validate_static_structure(file, expected_meshes):
    """Check the pinned raw 32LE writer's layout independently of its reader.

    This is a structure gate, not a Granny DLL compatibility test.
    """
    data = file.read_bytes()
    def fail(message):
        raise ValueError("GR2 static structure: " + message)
    if len(data) < 456 or data[:16] != bytes.fromhex("29de6cc0baa4532b25f5b7a5f666e2ee"):
        fail("unexpected raw 32LE signature")
    version, size, crc, table, count, ts, to, rs, ro, tag = struct.unpack_from("<10I", data, 32)
    if (version, size, table, count, tag) != (7, len(data), 72, 8, 0x80000037):
        fail("unexpected header layout")
    if zlib.crc32(data[32 + table:]) & 0xffffffff != crc:
        fail("CRC mismatch")
    sections = [struct.unpack_from("<11I", data, 32 + table + i*44) for i in range(count)]
    fixups = {}
    ranges = []
    for i, (compression, start, stored, expanded, align, _, _, fix, nfix, _, nmixed) in enumerate(sections):
        if compression or stored != expanded or nmixed or not align or align & (align-1) or start % align or start < 456 or start + stored > size:
            fail("unsupported or out-of-range section")
        if stored:
            ranges.append((start, start+stored))
        if nfix:
            if fix < 456 or fix + 12*nfix > size:
                fail("out-of-range fixup table")
            ranges.append((fix, fix+12*nfix))
        for j in range(nfix):
            src, target, dest = struct.unpack_from("<III", data, fix+12*j)
            if src % 4 or src+4 > expanded or target >= count or dest >= sections[target][3] or (i,src) in fixups:
                fail("invalid or duplicate pointer fixup")
            fixups[(i,src)] = (target,dest)
    ranges.sort()
    if any(a[1] > b[0] for a,b in zip(ranges,ranges[1:])):
        fail("overlapping sections or fixup tables")
    def at(ref, length):
        s,o = ref
        if s >= count or o < 0 or o + length > sections[s][3]:
            fail("object outside section")
        return sections[s][1] + o
    def add(ref, delta):
        return ref[0], ref[1]+delta
    def u32(ref):
        return struct.unpack_from("<I", data, at(ref,4))[0]
    def ptr(ref):
        if ref not in fixups:
            fail("missing required pointer at %s" % (ref,))
        return fixups[ref]
    def string(ref):
        start = at(ref,1)
        end = data.find(b"\x00", start, sections[ref[0]][1]+sections[ref[0]][3])
        if end < 0:
            fail("unterminated string")
        return data[start:end].decode("utf-8")
    def arr(ref, stride):
        n = u32(ref)
        if not n:
            return []
        base = ptr(add(ref,4))
        at(base,n*stride)
        return [add(base,i*stride) for i in range(n)]
    def refs(ref):
        return [ptr(x) for x in arr(ref,4)]
    root = (rs,ro)
    at((ts,to),32)
    at(root,92)
    textures, materials, skeletons, vertices, topologies, meshes, models = [
        refs(add(root,i)) for i in (12,20,28,36,44,52,60)
    ]
    if len(models) != 1 or len(skeletons) != 1 or not materials or len(meshes) != len(expected_meshes) or len(vertices) != len(meshes) or len(topologies) != len(meshes):
        fail("incomplete model, skeleton, material, vertex or topology root arrays")
    if any(len(set(items)) != len(items) for items in (textures, materials, vertices, topologies, meshes)):
        fail("duplicate root entries")
    model = models[0]
    if ptr(add(model,4)) != skeletons[0] or [ptr(x) for x in arr(add(model,76),4)] != meshes:
        fail("model mesh/skeleton bindings do not match root")
    bones = arr(add(skeletons[0],4),140)
    if len(bones) != 1 or string(ptr(bones[0])) != ROOT_BONE or u32(add(bones[0],4)) != 0xffffffff:
        fail("invalid single root bone")
    for mesh, expected in zip(meshes,expected_meshes):
        vd, topo = ptr(add(mesh,4)), ptr(add(mesh,16))
        if vd not in vertices or topo not in topologies:
            fail("unregistered vertex data or topology")
        if u32(add(vd,4)) != len(expected.vertices) or u32(add(topo,8)) != len(expected.indices):
            fail("vertex/index count mismatch")
        vertex_ref = ptr(add(vd,8))
        vertex_start = at(vertex_ref,40*len(expected.vertices))
        if any(data[i+12:i+20] != bytes((255,0,0,0,0,0,0,0)) for i in range(vertex_start,vertex_start+40*len(expected.vertices),40)):
            fail("invalid root weights or indices")
        indices = ptr(add(topo,12))
        if tuple(struct.unpack_from("<%dI" % len(expected.indices), data, at(indices,4*len(expected.indices)))) != expected.indices:
            fail("index buffer mismatch")
        bindings = arr(add(mesh,20),4)
        if len(bindings) != len(expected.material_names):
            fail("material binding count mismatch")
        for i,binding in enumerate(bindings):
            material = ptr(binding)
            if material not in materials or string(ptr(material)) != expected.material_names[i]:
                fail("null, unregistered or wrong material")
            filename = expected.material_texture_files[i]
            if filename:
                texture = ptr(add(material,12))
                if texture not in textures or string(ptr(texture)) != filename:
                    fail("null, unregistered or wrong texture")
        bone_bindings = arr(add(mesh,28),36)
        if len(bone_bindings) != 1 or string(ptr(bone_bindings[0])) != ROOT_BONE:
            fail("invalid mesh bone binding")
        components = arr(add(vd,12),4)
        if [string(ptr(x)) for x in components] != ["Position","BoneWeights","BoneIndices","Normal","TextureCoordinates0"]:
            fail("invalid vertex component name pointers")
    return {"modelCount":len(models),"skeletonCount":len(skeletons),"materialCount":len(materials),"textureCount":len(textures)}


def native_granny_probe(file, dll_path):
    """Optional real decoder gate in this isolated Python process."""
    import ctypes
    if sys.platform != "win32" or ctypes.sizeof(ctypes.c_void_p) != 8:
        raise RuntimeError("M2_GRANNY_DLL requires 64-bit Windows Python")
    dll = Path(dll_path)
    if not dll.is_absolute() or not dll.is_file():
        raise ValueError("M2_GRANNY_DLL must point to the existing absolute local Granny DLL")
    data = file.read_bytes()
    if len(data) > 0x7fffffff:
        raise ValueError("GR2 exceeds native decoder size limit")
    buffer = ctypes.create_string_buffer(data)
    with os.add_dll_directory(str(dll.parent)):
        lib = ctypes.WinDLL(str(dll))
        read = lib.GrannyReadEntireFileFromMemory
        read.argtypes = [ctypes.c_int32, ctypes.c_void_p]
        read.restype = ctypes.c_void_p
        info = lib.GrannyGetFileInfo
        info.argtypes = [ctypes.c_void_p]
        info.restype = ctypes.c_void_p
        free = lib.GrannyFreeFile
        free.argtypes = [ctypes.c_void_p]
        free.restype = None
        handle = read(len(data), buffer)
        if not handle:
            raise ValueError("Native Granny decoder rejected GR2")
        try:
            if not info(handle):
                raise ValueError("Native Granny returned no FileInfo")
        finally:
            free(handle)
    return "native-read-pass"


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
    from io_scene_gr2.gr2.export import ExportScene, ExportMesh, ExportVertex, ExportVertexWeight, ExportSkeleton, ExportBone
    from io_scene_gr2.gr2 import write as raw_writer
    from io_scene_gr2.gr2.fixup import PointerRef
    # The pinned writer declares StringObject as inline string-pointer records,
    # but emits an extra pointer indirection. Emit the declared layout instead.
    def write_component_names(main, names, array_ref, object_refs):
        for i, name in enumerate(names):
            main.patch_pointer(array_ref.offset + i*4, PointerRef(main.index, main.c_string(name)))
    raw_writer._write_vertex_component_names = write_component_names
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
                    vertices.append(ExportVertex(position=key[0],normal=key[1],uv=key[2],weights=(ExportVertexWeight(ROOT_BONE,1.0),)))
                indices.append(i)
        info = by_name.get(material,{})
        texture = info.get("gr2Texture","")
        size = info.get("textureSize")
        # No skeleton or implicit scale. Each group is a static mesh.
        meshes.append(ExportMesh(name="mesh_%d_%s"%(number,group[:40]),vertices=tuple(vertices),
            indices=tuple(indices),material_names=(material,),material_indices=(0,)*len(faces),
            material_texture_files=(texture,),material_texture_sizes=(tuple(size) if size else None,)))
    # A single identity root keeps every vertex rigid at its original position,
    # and avoids the upstream all_rigid path that omits models and materials.
    bone = ExportBone(name=ROOT_BONE, parent='', matrix_local=IDENTITY,
                      inverse_world_transform=IDENTITY,
                      granny_local_position=(0.0,0.0,0.0),
                      granny_local_orientation_xyzw=(0.0,0.0,0.0,1.0))
    scene = ExportScene(meshes=tuple(meshes),skeletons=(ExportSkeleton(name=ROOT_BONE,bones=(bone,)),))
    raw_writer.write_raw_gr2(args.output,scene)
    structure = validate_static_structure(args.output, scene.meshes)
    parsed = extract_mesh_geometries(load_sections(read_gr2(args.output)),max_meshes=max(32,len(meshes)))
    actual = collections.Counter()
    for mesh in parsed:
        for tri in mesh.triangles:
            actual[cyclic(tuple(tuple(f32(v) for v in mesh.positions[i]) for i in tri))] += 1
    if actual != expected:
        raise ValueError("GR2 roundtrip changed triangle geometry or winding")
    if len(parsed) != len(meshes):
        raise ValueError("GR2 roundtrip changed mesh count")
    dll_path = os.environ.get("M2_GRANNY_DLL", "").strip()
    native_status = native_granny_probe(args.output,dll_path) if dll_path else "not-tested"
    result = {"format":"static-raw-gr2","sourceTriangles":sum(expected.values()),
        "outputTriangles":sum(actual.values()),"meshCount":len(meshes),
        "coordinateUnit":"cm","axis":"Z-up","extraScale":1,
        "roundtripGeometry":"pass","staticStructure":"pass",**structure,"clientCompatibility":"not-tested","nativeDecoder":native_status,
        "warning":"Self-reader geometry validation is not a native Metin2/Granny runtime acceptance test."}
    args.report.write_text(json.dumps(result,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(result))

if __name__ == "__main__":
    main()
