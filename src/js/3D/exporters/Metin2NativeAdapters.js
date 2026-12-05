/*!
 wow.export extension - external static GR2 and DDS adapters
 License: MIT
 */
'use strict';
const fs=require('fs');
const fsp=fs.promises;
const path=require('path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {rootsFor,chooseTexture}=require('./Metin2TextureStore');
const {execFile}=require('child_process');
const {promisify}=require('util');
const exec=promisify(execFile);

const GR2_SCRIPT="#!/usr/bin/env python3\n\"\"\"Convert the Metin2 profile's triangle OBJ to raw static GR2.\nUses the separately installed MIT BlenderGranny writer, not Blender or Granny SDK.\n\"\"\"\nimport argparse\nimport collections\nimport json\nimport math\nimport os\nimport struct\nimport sys\nimport zlib\nfrom pathlib import Path\n\ndef f32(value):\n    return struct.unpack(\"<f\", struct.pack(\"<f\", float(value)))[0]\n\ndef vec(values, count):\n    if len(values) != count:\n        raise ValueError(\"Malformed OBJ vector\")\n    result = tuple(f32(v) for v in values)\n    if not all(math.isfinite(v) for v in result):\n        raise ValueError(\"Non-finite vertex data\")\n    return result\n\ndef normal(a, b, c):\n    u = tuple(b[i] - a[i] for i in range(3))\n    v = tuple(c[i] - a[i] for i in range(3))\n    n = (u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])\n    length = math.hypot(*n)\n    if length <= 1e-12:\n        raise ValueError(\"Degenerate triangle without source normals\")\n    return tuple(f32(x/length) for x in n)\n\ndef parse_obj(file):\n    points, normals, uvs = [], [], []\n    groups = collections.OrderedDict()\n    group, mat = \"Mesh\", \"default\"\n    def index(token, array):\n        n = int(token)\n        if n <= 0 or n > len(array):\n            raise ValueError(\"Expected positive, in-range OBJ index\")\n        return array[n - 1]\n    with file.open(encoding=\"utf-8\") as source:\n        for line in source:\n            words = line.strip().split()\n            if not words or words[0].startswith(\"#\"):\n                continue\n            command, values = words[0], words[1:]\n            if command == \"v\":\n                points.append(vec(values, 3))\n            elif command == \"vn\":\n                normals.append(vec(values, 3))\n            elif command == \"vt\":\n                uvs.append(vec(values, 2))\n            elif command == \"g\":\n                group, mat = \" \".join(values), \"default\"\n            elif command == \"usemtl\":\n                mat = \" \".join(values)\n            elif command == \"f\":\n                if len(values) != 3:\n                    raise ValueError(\"Expected triangular OBJ\")\n                items = []\n                for token in values:\n                    ids = token.split(\"/\")\n                    p = index(ids[0], points)\n                    uv = index(ids[1], uvs) if len(ids) > 1 and ids[1] else None\n                    no = index(ids[2], normals) if len(ids) > 2 and ids[2] else None\n                    items.append((p, no, uv))\n                fallback = normal(*(item[0] for item in items)) if any(item[1] is None for item in items) else None\n                # OBJ V was flipped by wow.export, restore Granny image-space V.\n                triangle = tuple((p, no or fallback, (uv[0], f32(1-uv[1])) if uv is not None else (0.0,0.0)) for p,no,uv in items)\n                groups.setdefault((group, mat), []).append(triangle)\n    if not groups:\n        raise ValueError(\"No render triangles\")\n    return groups\n\ndef cyclic(triangle):\n    a,b,c = triangle\n    return min((a,b,c),(b,c,a),(c,a,b))\n\nROOT_BONE = \"Metin2Root\"\nIDENTITY = (1.0, 0.0, 0.0, 0.0,\n            0.0, 1.0, 0.0, 0.0,\n            0.0, 0.0, 1.0, 0.0,\n            0.0, 0.0, 0.0, 1.0)\n\n\ndef validate_static_structure(file, expected_meshes):\n    \"\"\"Check the pinned raw 32LE writer's layout independently of its reader.\n\n    This is a structure gate, not a Granny DLL compatibility test.\n    \"\"\"\n    data = file.read_bytes()\n    def fail(message):\n        raise ValueError(\"GR2 static structure: \" + message)\n    if len(data) < 456 or data[:16] != bytes.fromhex(\"29de6cc0baa4532b25f5b7a5f666e2ee\"):\n        fail(\"unexpected raw 32LE signature\")\n    version, size, crc, table, count, ts, to, rs, ro, tag = struct.unpack_from(\"<10I\", data, 32)\n    if (version, size, table, count, tag) != (7, len(data), 72, 8, 0x80000037):\n        fail(\"unexpected header layout\")\n    if zlib.crc32(data[32 + table:]) & 0xffffffff != crc:\n        fail(\"CRC mismatch\")\n    sections = [struct.unpack_from(\"<11I\", data, 32 + table + i*44) for i in range(count)]\n    fixups = {}\n    ranges = []\n    for i, (compression, start, stored, expanded, align, _, _, fix, nfix, _, nmixed) in enumerate(sections):\n        if compression or stored != expanded or nmixed or not align or align & (align-1) or start % align or start < 456 or start + stored > size:\n            fail(\"unsupported or out-of-range section\")\n        if stored:\n            ranges.append((start, start+stored))\n        if nfix:\n            if fix < 456 or fix + 12*nfix > size:\n                fail(\"out-of-range fixup table\")\n            ranges.append((fix, fix+12*nfix))\n        for j in range(nfix):\n            src, target, dest = struct.unpack_from(\"<III\", data, fix+12*j)\n            if src % 4 or src+4 > expanded or target >= count or dest >= sections[target][3] or (i,src) in fixups:\n                fail(\"invalid or duplicate pointer fixup\")\n            fixups[(i,src)] = (target,dest)\n    ranges.sort()\n    if any(a[1] > b[0] for a,b in zip(ranges,ranges[1:])):\n        fail(\"overlapping sections or fixup tables\")\n    def at(ref, length):\n        s,o = ref\n        if s >= count or o < 0 or o + length > sections[s][3]:\n            fail(\"object outside section\")\n        return sections[s][1] + o\n    def add(ref, delta):\n        return ref[0], ref[1]+delta\n    def u32(ref):\n        return struct.unpack_from(\"<I\", data, at(ref,4))[0]\n    def ptr(ref):\n        if ref not in fixups:\n            fail(\"missing required pointer at %s\" % (ref,))\n        return fixups[ref]\n    def string(ref):\n        start = at(ref,1)\n        end = data.find(b\"\\x00\", start, sections[ref[0]][1]+sections[ref[0]][3])\n        if end < 0:\n            fail(\"unterminated string\")\n        return data[start:end].decode(\"utf-8\")\n    def arr(ref, stride):\n        n = u32(ref)\n        if not n:\n            return []\n        base = ptr(add(ref,4))\n        at(base,n*stride)\n        return [add(base,i*stride) for i in range(n)]\n    def refs(ref):\n        return [ptr(x) for x in arr(ref,4)]\n    root = (rs,ro)\n    at((ts,to),32)\n    at(root,92)\n    textures, materials, skeletons, vertices, topologies, meshes, models = [\n        refs(add(root,i)) for i in (12,20,28,36,44,52,60)\n    ]\n    if len(models) != 1 or len(skeletons) != 1 or not materials or len(meshes) != len(expected_meshes) or len(vertices) != len(meshes) or len(topologies) != len(meshes):\n        fail(\"incomplete model, skeleton, material, vertex or topology root arrays\")\n    if any(len(set(items)) != len(items) for items in (textures, materials, vertices, topologies, meshes)):\n        fail(\"duplicate root entries\")\n    model = models[0]\n    if ptr(add(model,4)) != skeletons[0] or [ptr(x) for x in arr(add(model,76),4)] != meshes:\n        fail(\"model mesh/skeleton bindings do not match root\")\n    bones = arr(add(skeletons[0],4),140)\n    if len(bones) != 1 or string(ptr(bones[0])) != ROOT_BONE or u32(add(bones[0],4)) != 0xffffffff:\n        fail(\"invalid single root bone\")\n    for mesh, expected in zip(meshes,expected_meshes):\n        vd, topo = ptr(add(mesh,4)), ptr(add(mesh,16))\n        if vd not in vertices or topo not in topologies:\n            fail(\"unregistered vertex data or topology\")\n        if u32(add(vd,4)) != len(expected.vertices) or u32(add(topo,8)) != len(expected.indices):\n            fail(\"vertex/index count mismatch\")\n        vertex_ref = ptr(add(vd,8))\n        vertex_start = at(vertex_ref,40*len(expected.vertices))\n        if any(data[i+12:i+20] != bytes((255,0,0,0,0,0,0,0)) for i in range(vertex_start,vertex_start+40*len(expected.vertices),40)):\n            fail(\"invalid root weights or indices\")\n        indices = ptr(add(topo,12))\n        if tuple(struct.unpack_from(\"<%dI\" % len(expected.indices), data, at(indices,4*len(expected.indices)))) != expected.indices:\n            fail(\"index buffer mismatch\")\n        bindings = arr(add(mesh,20),4)\n        if len(bindings) != len(expected.material_names):\n            fail(\"material binding count mismatch\")\n        for i,binding in enumerate(bindings):\n            material = ptr(binding)\n            if material not in materials or string(ptr(material)) != expected.material_names[i]:\n                fail(\"null, unregistered or wrong material\")\n            filename = expected.material_texture_files[i]\n            if filename:\n                texture = ptr(add(material,12))\n                if texture not in textures or string(ptr(texture)) != filename:\n                    fail(\"null, unregistered or wrong texture\")\n        bone_bindings = arr(add(mesh,28),36)\n        if len(bone_bindings) != 1 or string(ptr(bone_bindings[0])) != ROOT_BONE:\n            fail(\"invalid mesh bone binding\")\n        components = arr(add(vd,12),4)\n        if [string(ptr(x)) for x in components] != [\"Position\",\"BoneWeights\",\"BoneIndices\",\"Normal\",\"TextureCoordinates0\"]:\n            fail(\"invalid vertex component name pointers\")\n    return {\"modelCount\":len(models),\"skeletonCount\":len(skeletons),\"materialCount\":len(materials),\"textureCount\":len(textures)}\n\n\ndef native_granny_probe(file, dll_path):\n    \"\"\"Optional real decoder gate in this isolated Python process.\"\"\"\n    import ctypes\n    if sys.platform != \"win32\" or ctypes.sizeof(ctypes.c_void_p) != 8:\n        raise RuntimeError(\"M2_GRANNY_DLL requires 64-bit Windows Python\")\n    dll = Path(dll_path)\n    if not dll.is_absolute() or not dll.is_file():\n        raise ValueError(\"M2_GRANNY_DLL must point to the existing absolute local Granny DLL\")\n    data = file.read_bytes()\n    if len(data) > 0x7fffffff:\n        raise ValueError(\"GR2 exceeds native decoder size limit\")\n    buffer = ctypes.create_string_buffer(data)\n    with os.add_dll_directory(str(dll.parent)):\n        lib = ctypes.WinDLL(str(dll))\n        read = lib.GrannyReadEntireFileFromMemory\n        read.argtypes = [ctypes.c_int32, ctypes.c_void_p]\n        read.restype = ctypes.c_void_p\n        info = lib.GrannyGetFileInfo\n        info.argtypes = [ctypes.c_void_p]\n        info.restype = ctypes.c_void_p\n        free = lib.GrannyFreeFile\n        free.argtypes = [ctypes.c_void_p]\n        free.restype = None\n        handle = read(len(data), buffer)\n        if not handle:\n            raise ValueError(\"Native Granny decoder rejected GR2\")\n        try:\n            if not info(handle):\n                raise ValueError(\"Native Granny returned no FileInfo\")\n        finally:\n            free(handle)\n    return \"native-read-pass\"\n\n\ndef main():\n    parser = argparse.ArgumentParser()\n    parser.add_argument(\"--writer-root\", type=Path, required=True)\n    parser.add_argument(\"--input\", type=Path, required=True)\n    parser.add_argument(\"--output\", type=Path, required=True)\n    parser.add_argument(\"--materials\", type=Path, required=True)\n    parser.add_argument(\"--report\", type=Path, required=True)\n    args = parser.parse_args()\n    if args.output.exists() or args.report.exists():\n        raise FileExistsError(\"Refusing to overwrite GR2 or report\")\n    writer = args.writer_root.resolve()\n    if not (writer / \"io_scene_gr2/gr2/write.py\").is_file():\n        raise ValueError(\"Select the BlenderGranny repository root\")\n    sys.path.insert(0,str(writer))\n    from io_scene_gr2.gr2.export import ExportScene, ExportMesh, ExportVertex, ExportVertexWeight, ExportSkeleton, ExportBone\n    from io_scene_gr2.gr2 import write as raw_writer\n    from io_scene_gr2.gr2.fixup import PointerRef\n    # The pinned writer declares StringObject as inline string-pointer records,\n    # but emits an extra pointer indirection. Emit the declared layout instead.\n    def write_component_names(main, names, array_ref, object_refs):\n        for i, name in enumerate(names):\n            main.patch_pointer(array_ref.offset + i*4, PointerRef(main.index, main.c_string(name)))\n    raw_writer._write_vertex_component_names = write_component_names\n    from io_scene_gr2.gr2.file import read_gr2\n    from io_scene_gr2.gr2.fixup import load_sections\n    from io_scene_gr2.gr2.geometry import extract_mesh_geometries\n    groups = parse_obj(args.input)\n    materials = json.loads(args.materials.read_text(encoding=\"utf-8\"))\n    by_name = {}\n    for item in materials:\n        name = item[\"name\"]\n        if name in by_name and by_name[name] != item:\n            raise ValueError(\"Conflicting texture bindings: \" + name)\n        by_name[name] = item\n    meshes, expected = [], collections.Counter()\n    for number, ((group, material), faces) in enumerate(groups.items()):\n        vertices, indices, vertex_map = [], [], {}\n        for face in faces:\n            expected[cyclic(tuple(item[0] for item in face))] += 1\n            for key in face:\n                i = vertex_map.get(key)\n                if i is None:\n                    i = len(vertices)\n                    vertex_map[key] = i\n                    vertices.append(ExportVertex(position=key[0],normal=key[1],uv=key[2],weights=(ExportVertexWeight(ROOT_BONE,1.0),)))\n                indices.append(i)\n        info = by_name.get(material,{})\n        texture = info.get(\"gr2Texture\",\"\")\n        size = info.get(\"textureSize\")\n        # No skeleton or implicit scale. Each group is a static mesh.\n        meshes.append(ExportMesh(name=\"mesh_%d_%s\"%(number,group[:40]),vertices=tuple(vertices),\n            indices=tuple(indices),material_names=(material,),material_indices=(0,)*len(faces),\n            material_texture_files=(texture,),material_texture_sizes=(tuple(size) if size else None,)))\n    # A single identity root keeps every vertex rigid at its original position,\n    # and avoids the upstream all_rigid path that omits models and materials.\n    bone = ExportBone(name=ROOT_BONE, parent='', matrix_local=IDENTITY,\n                      inverse_world_transform=IDENTITY,\n                      granny_local_position=(0.0,0.0,0.0),\n                      granny_local_orientation_xyzw=(0.0,0.0,0.0,1.0))\n    scene = ExportScene(meshes=tuple(meshes),skeletons=(ExportSkeleton(name=ROOT_BONE,bones=(bone,)),))\n    raw_writer.write_raw_gr2(args.output,scene)\n    structure = validate_static_structure(args.output, scene.meshes)\n    parsed = extract_mesh_geometries(load_sections(read_gr2(args.output)),max_meshes=max(32,len(meshes)))\n    actual = collections.Counter()\n    for mesh in parsed:\n        for tri in mesh.triangles:\n            actual[cyclic(tuple(tuple(f32(v) for v in mesh.positions[i]) for i in tri))] += 1\n    if actual != expected:\n        raise ValueError(\"GR2 roundtrip changed triangle geometry or winding\")\n    if len(parsed) != len(meshes):\n        raise ValueError(\"GR2 roundtrip changed mesh count\")\n    dll_path = os.environ.get(\"M2_GRANNY_DLL\", \"\").strip()\n    native_status = native_granny_probe(args.output,dll_path) if dll_path else \"not-tested\"\n    result = {\"format\":\"static-raw-gr2\",\"sourceTriangles\":sum(expected.values()),\n        \"outputTriangles\":sum(actual.values()),\"meshCount\":len(meshes),\n        \"coordinateUnit\":\"cm\",\"axis\":\"Z-up\",\"extraScale\":1,\n        \"roundtripGeometry\":\"pass\",\"staticStructure\":\"pass\",**structure,\"clientCompatibility\":\"not-tested\",\"nativeDecoder\":native_status,\n        \"warning\":\"Self-reader geometry validation is not a native Metin2/Granny runtime acceptance test.\"}\n    args.report.write_text(json.dumps(result,indent=2)+\"\\n\",encoding=\"utf-8\")\n    print(json.dumps(result))\n\nif __name__ == \"__main__\":\n    main()\n";

const {inspectDDS}=require('./Metin2DDSValidation');
function gameTexturePath(prefix,file){
 prefix=String(prefix||'').trim().replace(/\\/g,'/').replace(/\/+$/,'');
 if(/[\r\n\0]/.test(prefix)||prefix.split('/').includes('..'))throw new Error('Invalid Metin2 texture prefix');
 return prefix?prefix+'/'+file:file;
}
async function runTool(executable,args,timeout){
 if(!path.isAbsolute(executable))throw new Error('Set an absolute executable path: '+executable);
 if(process.platform==='win32'&&path.extname(executable).toLowerCase()!=='.exe')throw new Error('Expected an .exe, not a script');
 await fsp.access(executable);
 try{return await exec(executable,args,{windowsHide:true,timeout,maxBuffer:2*1024*1024});}
 catch(e){throw new Error('Native adapter failed: '+String(e.stderr||e.message).slice(0,2500));}
}
// Content-address the actual DDS bytes, never reuse a sequential name for different pixels.
function ddsIdentity(data){return 'm2tex_'+createHash('sha256').update(data).digest('hex')+'.dds';}
async function prepareTextures(materials,directory,stem,temporary,config,cancel){
 const out=[],files=[],details=[],seen=new Map(),claimed=new Map();
 const roots=config.metin2WriteDDS&&materials?.length?await rootsFor(directory,config):[];
 const format=config.metin2DDSFormat||'BC3_UNORM';
 if(!['BC3_UNORM','B8G8R8A8_UNORM'].includes(format))throw new Error('Unsupported DDS format');
 if(config.metin2WriteDDS && config.modelsExportAlpha!==true)throw new Error('Enable normal model alpha export before DDS conversion');
 for(const material of materials||[]){
  cancel();
  const input=path.resolve(directory,material.file);
  if(!config.metin2WriteDDS){
   out.push({...material,gr2Texture:gameTexturePath(config.metin2TexturePrefix,path.basename(input))});
   continue;
  }
  if(!seen.has(input)){
   if(path.extname(input).toLowerCase()!=='.png')throw new Error('Expected upstream PNG texture: '+input);
   const id=String(seen.size).padStart(4,'0'),base=stem+'.tex_'+id;
   const source=path.join(temporary,base+'.png'),target=path.join(temporary,base+'.dds');
   await fsp.copyFile(input,source,fs.constants.COPYFILE_EXCL);
   const exe=String(config.metin2TexconvPath||process.env.M2_TEXCONV||'').trim();
   await runTool(exe,['-f',format,'-m','0','-o',temporary,source],120000);
   const data=await fsp.readFile(target);inspectDDS(data,format);
   await fsp.unlink(source);
   const chosen=await chooseTexture({material,input,format,data,roots,claimed,inspect:inspectDDS});
   const {name,entry,info,sha256,status}=chosen;
   if(!files.includes(name)){await fsp.writeFile(path.join(temporary,name),chosen.data,{flag:'wx'});files.push(name);}
   await fsp.unlink(target);
   seen.set(input,{name,...info});
   details.push({source:path.basename(input),sourceFileDataID:entry.sourceFileDataID,sourceTexturePath:entry.sourceTexturePath,file:name,sourceSha256:entry.sourceSha256,sha256,status,...info});
  }
  const item=seen.get(input);
  out.push({...material,file:item.name,gr2Texture:gameTexturePath(config.metin2TexturePrefix,item.name),textureSize:[item.width,item.height]});
 }
 return {materials:out,files,details,roots,entries:[...claimed.values()].map(({name,entry})=>({name,entry}))};
}
async function writeGr2(input,output,report,materials,temporary,config,cancel,particles=[],meshMaterials=[],rig=null,timeout=600000){
 const native=String(config.metin2Gr2ConverterPath||process.env.M2_GR2_CONVERTER||'').trim();
 if(native){
  if(materials.some(m=>!m.gr2Texture?.toLowerCase().endsWith('.dds'))&&!config.metin2AllowNonDDS)
   throw new Error('GR2 material textures must be DDS; enable DDS conversion (or explicitly allow other texture types)');
  const table=path.join(temporary,'gr2-materials.tsv');
  const field=value=>{const s=String(value??'');if(/[\t\r\n\0]/.test(s))throw new Error('Invalid material table field');return s;};
  let particleCarrier=null,payload='';
  if(particles.length){
   const used=new Set(meshMaterials);particleCarrier=materials.find(m=>used.has(m.name))?.name;
   if(!particleCarrier)throw Error('No bound GR2 material for particle metadata');
   payload=require('./Metin2FxParticles').encodeParticles(particles,materials);
  }
  await fsp.writeFile(table,materials.map(m=>[m.name,m.gr2Texture,m.textureSize?.[0]||0,m.textureSize?.[1]||0,m.fxMode??-1,m.fxFlags??0,m.fxUV??'',...(m.name===particleCarrier?[m.fxColor??'',m.fxBillboard??'',payload]:m.fxBillboard?[m.fxColor??'',m.fxBillboard]:m.fxColor?[m.fxColor]:[])].map(field).join('\t')).join('\n'),'utf8');
  cancel();
  const args=[input,table,output,report];
  if(rig){const rigFile=path.join(temporary,'gr2-rig.txt');await fsp.writeFile(rigFile,rig.text,'utf8');args.push(rigFile);}
  await runTool(native,args,timeout);
  const result=JSON.parse(await fsp.readFile(report,'utf8'));
  if(result.backend!=='granny-sdk'||result.nativeDecoder!=='native-read-pass'||result.nativeModel!=='pass'||result.staticStructure!=='pass'||result.roundtripGeometry!=='pass'||result.modelCount!==1||result.skeletonCount!==1||result.sourceTriangles!==result.outputTriangles||!Number.isSafeInteger(result.outputTriangles)||result.outputTriangles<=0)
   throw new Error('Native Granny SDK readback failed');
  if(rig?.platform&&(result.platformReadback!=='pass'||result.platformBoneIndex!==rig.platform.manifest.sourceBoneIndex||result.platformCollisionFlags!==rig.platform.manifest.collisionFlags||result.platformStaticTriangles!==rig.platform.manifest.staticTriangleCount||result.platformMovingTriangles!==rig.platform.manifest.platformTriangleCount))throw Error('Native platform metadata/pose readback mismatch; rebuild converter');
  if(rig?.report.wmoAmbient&&(result.rigProtocol!==3||!Number.isInteger(result.rigidMeshCount)||result.rigidMeshCount<0||result.rigidMeshCount+result.weightedMeshCount!==result.meshCount))throw Error('Mixed rigid/skinned WMO requires rebuilt native converter');
  if(rig&&(result.animationReadback!=='pass'||result.boneCount!==rig.report.boneCount||result.animationCount!==rig.report.animationCount||!result.weightedMeshCount))throw Error('Native rig readback mismatch; rebuild converter');
  if(materials.some(m=>m.fxColor)&&!(result.animatedColorMeshCount>0))throw new Error('Native converter did not preserve animated color; rebuild it');
  if(materials.some(m=>m.fxBillboard)&&!(result.billboardMeshCount>0))throw new Error('Native converter did not preserve billboards; rebuild it');
  if(particles.length&&result.particlePayloadCount!==1)throw Error('Native converter did not preserve particle payload; rebuild it');
  if(!(await fsp.stat(output)).size)throw new Error('Native converter produced no GR2');
  cancel();return result;
 }
 const python=String(config.metin2PythonPath||process.env.M2_PYTHON||'').trim();
 const root=String(config.metin2Gr2WriterRoot||process.env.M2_GR2_WRITER_ROOT||'').trim();
 if(!path.isAbsolute(root))throw new Error('Set the absolute BlenderGranny checkout root');
 if(materials.some(m=>!m.gr2Texture?.toLowerCase().endsWith('.dds'))&&!config.metin2AllowNonDDS)
  throw new Error('GR2 material textures must be DDS; enable DDS conversion (or explicitly allow other texture types)');
 const script=path.join(temporary,'obj-to-gr2.py'),matFile=path.join(temporary,'gr2-materials.json');
 await fsp.writeFile(script,GR2_SCRIPT,'utf8');
 await fsp.writeFile(matFile,JSON.stringify(materials),'utf8');
 cancel();
 await runTool(python,[script,'--writer-root',root,'--input',input,'--output',output,'--materials',matFile,'--report',report],600000);
 const result=JSON.parse(await fsp.readFile(report,'utf8'));
 if(result.roundtripGeometry!=='pass'||result.staticStructure!=='pass'||result.modelCount!==1||result.skeletonCount!==1||result.sourceTriangles!==result.outputTriangles)throw new Error('GR2 geometry roundtrip failed');
 if(process.env.M2_GRANNY_DLL?.trim() && result.nativeDecoder!=='native-read-pass')throw new Error('Configured native Granny decoder did not pass');
 cancel();
 return result;
}
// Map-only preflight: resolve exactly the config/env choices used by the native
// adapters; an explicit invalid path is never replaced with an environment value.
const MAP_TOOLS=[
 ['metin2TexconvPath','M2_TEXCONV','texconv'],
 ['metin2Gr2ConverterPath','M2_GR2_CONVERTER','native Granny GR2 converter'],
 ['metin2GeneratorPath','M2_AMPHYCOL_GENERATOR','AMPHYCOL generator']
];
async function checkMapToolFile(file,label,{io=fsp,platform=process.platform,executable=true}={}){
 if(typeof file!=='string'||!path.isAbsolute(file)||(executable&&platform==='win32'&&path.extname(file).toLowerCase()!=='.exe'))
  throw Error(label+': select an absolute '+(executable?'executable':'file')+' path (Windows tools require .exe): '+String(file));
 try{
  const st=await io.stat(file);
  if(!st.isFile()||st.size<=0)throw Error('not a nonempty regular file');
  await io.access(file,executable&&platform!=='win32'?fs.constants.X_OK:fs.constants.R_OK);
 }catch(e){const error=Error(label+': cannot use '+file+' ('+e.message+'). Check Metin2 settings and rebuild/install the required tool.',{cause:e});error.code=e.code;throw error;}
 return file;
}
async function resolveMapTools(config,{includeModels=false,env=process.env,io=fsp,platform=process.platform}={}){
 const effective={...config};
 for(const [key,variable,label] of MAP_TOOLS.slice(0,includeModels?3:1)){
  // Empty config is the existing "not set" state; whitespace-only and any
  // other explicitly supplied invalid value must fail rather than fall back.
  const explicit=config[key]!==undefined&&config[key]!==null&&config[key]!=='';
  const raw=explicit?config[key]:env[variable];
  const file=typeof raw==='string'?raw.trim():raw;
  effective[key]=await checkMapToolFile(file,label+' ('+(explicit?key:variable)+')',{io,platform});
 }
 let validator=null;
 if(includeModels){
  if(platform==='win32')await checkMapToolFile(path.join(path.dirname(effective.metin2Gr2ConverterPath),'granny2_x64.dll'),'Granny runtime DLL beside converter',{io,platform,executable:false});
  const candidate=path.join(path.dirname(effective.metin2GeneratorPath),platform==='win32'?'amphycol-converter.exe':'amphycol-converter');
  try{await io.lstat(candidate);}
  catch(e){if(e.code!=='ENOENT')throw e;return {config:Object.freeze(effective),validator};}
  validator=await checkMapToolFile(candidate,'AMPHYCOL reader',{io,platform});
 }
 return {config:Object.freeze(effective),validator};
}
async function probeMapTools(config,{includeModels,validator,cancel=()=>{}}){
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'wow-metin2-preflight-'));
 let tool='texconv';
 try{
  cancel();
  const png=path.join(dir,'probe.png'),dds=path.join(dir,'probe.dds');
  // Original synthetic 4x4 RGBA pixels, no game assets or external reads.
  await fsp.writeFile(png,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFUlEQVR4nGOclmL0nwEJMDGgAcICAI7QAjMt//8cAAAAAElFTkSuQmCC','base64'));
  for(const format of new Set(['BC3_UNORM',...(includeModels?[config.metin2DDSFormat||'BC3_UNORM']:[])])){
   if(!['BC3_UNORM','B8G8R8A8_UNORM'].includes(format))throw Error('Unsupported DDS format: '+format);
   await runTool(config.metin2TexconvPath,['-f',format,'-m','0','-o',dir,png],60000);
   const info=inspectDDS(await fsp.readFile(dds),format);
   if(info.width!==4||info.height!==4||info.mips!==3)throw Error('Unexpected DDS probe dimensions or mip count');
   await fsp.unlink(dds);cancel();
  }
  if(!includeModels)return;
  tool='native Granny GR2 converter';
  const obj=path.join(dir,'probe.obj');
  await fsp.writeFile(obj,'v -70 0 0\nv 70 0 0\nv 0 0 180\nvn 0 -1 0\nvt 0 0\nvt 1 0\nvt 0.5 1\ng fixture\nusemtl stone\nf 1/1/1 2/2/1 3/3/1\n');
  await writeGr2(obj,path.join(dir,'probe.gr2'),path.join(dir,'gr2.json'),[{name:'stone',gr2Texture:'d:/ymir work/assets/probe.dds',textureSize:[4,4]}],dir,config,cancel,[],[],null,60000);
  cancel();tool='AMPHYCOL generator';
  const phys=path.join(dir,'probe.phys.obj'),col=path.join(dir,'probe.amphycol'),report=path.join(dir,'collision.json');
  await fsp.writeFile(phys,'v 0 0 0\nv 100 0 0\nv 0 100 0\ng fixture\nf 1 2 3\n');
  await runTool(config.metin2GeneratorPath,['exact',phys,col,report,'0.01'],60000);
  const generated=JSON.parse(await fsp.readFile(report,'utf8'));
  if(generated.source_triangles!==1||generated.output_triangles!==1||generated.within_budget!==true||(await fsp.readFile(col)).toString('ascii',0,8)!=='AMPHYCOL')throw Error('Exact collision probe failed validation');
  if(validator){cancel();tool='AMPHYCOL reader';await runTool(validator,['validate',col],60000);}
  cancel();
 }catch(e){throw Error('Native map preflight failed ('+tool+'): '+e.message,{cause:e});}
 finally{await fsp.rm(dir,{recursive:true,force:true});}
}
async function preflightMapTools(config,{includeModels=false,cancel=()=>{},env=process.env,io=fsp,platform=process.platform,probe=probeMapTools}={}){
 cancel();
 const resolved=await resolveMapTools(config,{includeModels,env,io,platform});
 cancel();await probe(resolved.config,{includeModels,validator:resolved.validator,cancel});cancel();
 return resolved.config;
}
module.exports={inspectDDS,gameTexturePath,ddsIdentity,prepareTextures,writeGr2,GR2_SCRIPT,preflightMapTools,resolveMapTools};
