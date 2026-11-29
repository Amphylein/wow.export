/*!
 wow.export extension - external static GR2 and DDS adapters
 License: MIT
 */
'use strict';
const fs=require('fs');
const fsp=fs.promises;
const path=require('path');
const {execFile}=require('child_process');
const {promisify}=require('util');
const exec=promisify(execFile);

const GR2_SCRIPT="#!/usr/bin/env python3\n\"\"\"Convert the Metin2 profile's triangle OBJ to raw static GR2.\nUses the separately installed MIT BlenderGranny writer, not Blender or Granny SDK.\n\"\"\"\nimport argparse\nimport collections\nimport json\nimport math\nimport struct\nimport sys\nfrom pathlib import Path\n\ndef f32(value):\n    return struct.unpack(\"<f\", struct.pack(\"<f\", float(value)))[0]\n\ndef vec(values, count):\n    if len(values) != count:\n        raise ValueError(\"Malformed OBJ vector\")\n    result = tuple(f32(v) for v in values)\n    if not all(math.isfinite(v) for v in result):\n        raise ValueError(\"Non-finite vertex data\")\n    return result\n\ndef normal(a, b, c):\n    u = tuple(b[i] - a[i] for i in range(3))\n    v = tuple(c[i] - a[i] for i in range(3))\n    n = (u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])\n    length = math.hypot(*n)\n    if length <= 1e-12:\n        raise ValueError(\"Degenerate triangle without source normals\")\n    return tuple(f32(x/length) for x in n)\n\ndef parse_obj(file):\n    points, normals, uvs = [], [], []\n    groups = collections.OrderedDict()\n    group, mat = \"Mesh\", \"default\"\n    def index(token, array):\n        n = int(token)\n        if n <= 0 or n > len(array):\n            raise ValueError(\"Expected positive, in-range OBJ index\")\n        return array[n - 1]\n    with file.open(encoding=\"utf-8\") as source:\n        for line in source:\n            words = line.strip().split()\n            if not words or words[0].startswith(\"#\"):\n                continue\n            command, values = words[0], words[1:]\n            if command == \"v\":\n                points.append(vec(values, 3))\n            elif command == \"vn\":\n                normals.append(vec(values, 3))\n            elif command == \"vt\":\n                uvs.append(vec(values, 2))\n            elif command == \"g\":\n                group, mat = \" \".join(values), \"default\"\n            elif command == \"usemtl\":\n                mat = \" \".join(values)\n            elif command == \"f\":\n                if len(values) != 3:\n                    raise ValueError(\"Expected triangular OBJ\")\n                items = []\n                for token in values:\n                    ids = token.split(\"/\")\n                    p = index(ids[0], points)\n                    uv = index(ids[1], uvs) if len(ids) > 1 and ids[1] else None\n                    no = index(ids[2], normals) if len(ids) > 2 and ids[2] else None\n                    items.append((p, no, uv))\n                fallback = normal(*(item[0] for item in items)) if any(item[1] is None for item in items) else None\n                # OBJ V was flipped by wow.export, restore Granny image-space V.\n                triangle = tuple((p, no or fallback, (uv[0], f32(1-uv[1])) if uv is not None else (0.0,0.0)) for p,no,uv in items)\n                groups.setdefault((group, mat), []).append(triangle)\n    if not groups:\n        raise ValueError(\"No render triangles\")\n    return groups\n\ndef cyclic(triangle):\n    a,b,c = triangle\n    return min((a,b,c),(b,c,a),(c,a,b))\n\ndef main():\n    parser = argparse.ArgumentParser()\n    parser.add_argument(\"--writer-root\", type=Path, required=True)\n    parser.add_argument(\"--input\", type=Path, required=True)\n    parser.add_argument(\"--output\", type=Path, required=True)\n    parser.add_argument(\"--materials\", type=Path, required=True)\n    parser.add_argument(\"--report\", type=Path, required=True)\n    args = parser.parse_args()\n    if args.output.exists() or args.report.exists():\n        raise FileExistsError(\"Refusing to overwrite GR2 or report\")\n    writer = args.writer_root.resolve()\n    if not (writer / \"io_scene_gr2/gr2/write.py\").is_file():\n        raise ValueError(\"Select the BlenderGranny repository root\")\n    sys.path.insert(0,str(writer))\n    from io_scene_gr2.gr2.export import ExportScene, ExportMesh, ExportVertex\n    from io_scene_gr2.gr2.write import write_raw_gr2\n    from io_scene_gr2.gr2.file import read_gr2\n    from io_scene_gr2.gr2.fixup import load_sections\n    from io_scene_gr2.gr2.geometry import extract_mesh_geometries\n    groups = parse_obj(args.input)\n    materials = json.loads(args.materials.read_text(encoding=\"utf-8\"))\n    by_name = {}\n    for item in materials:\n        name = item[\"name\"]\n        if name in by_name and by_name[name] != item:\n            raise ValueError(\"Conflicting texture bindings: \" + name)\n        by_name[name] = item\n    meshes, expected = [], collections.Counter()\n    for number, ((group, material), faces) in enumerate(groups.items()):\n        vertices, indices, vertex_map = [], [], {}\n        for face in faces:\n            expected[cyclic(tuple(item[0] for item in face))] += 1\n            for key in face:\n                i = vertex_map.get(key)\n                if i is None:\n                    i = len(vertices)\n                    vertex_map[key] = i\n                    vertices.append(ExportVertex(position=key[0],normal=key[1],uv=key[2],weights=()))\n                indices.append(i)\n        info = by_name.get(material,{})\n        texture = info.get(\"gr2Texture\",\"\")\n        size = info.get(\"textureSize\")\n        # No skeleton or implicit scale. Each group is a static mesh.\n        meshes.append(ExportMesh(name=\"mesh_%d_%s\"%(number,group[:40]),vertices=tuple(vertices),\n            indices=tuple(indices),material_names=(material,),material_indices=(0,)*len(faces),\n            material_texture_files=(texture,),material_texture_sizes=(tuple(size) if size else None,)))\n    scene = ExportScene(meshes=tuple(meshes),skeletons=())\n    write_raw_gr2(args.output,scene)\n    parsed = extract_mesh_geometries(load_sections(read_gr2(args.output)),max_meshes=max(32,len(meshes)))\n    actual = collections.Counter()\n    for mesh in parsed:\n        for tri in mesh.triangles:\n            actual[cyclic(tuple(tuple(f32(v) for v in mesh.positions[i]) for i in tri))] += 1\n    if actual != expected:\n        raise ValueError(\"GR2 roundtrip changed triangle geometry or winding\")\n    if len(parsed) != len(meshes):\n        raise ValueError(\"GR2 roundtrip changed mesh count\")\n    result = {\"format\":\"static-raw-gr2\",\"sourceTriangles\":sum(expected.values()),\n        \"outputTriangles\":sum(actual.values()),\"meshCount\":len(meshes),\n        \"coordinateUnit\":\"cm\",\"axis\":\"Z-up\",\"extraScale\":1,\n        \"roundtripGeometry\":\"pass\",\"clientCompatibility\":\"not-tested\",\n        \"warning\":\"Self-reader geometry validation is not a native Metin2/Granny runtime acceptance test.\"}\n    args.report.write_text(json.dumps(result,indent=2)+\"\\n\",encoding=\"utf-8\")\n    print(json.dumps(result))\n\nif __name__ == \"__main__\":\n    main()\n";

function inspectDDS(data,format){
 if(data.length<128||data.toString('ascii',0,4)!=='DDS '||data.readUInt32LE(4)!==124||data.readUInt32LE(76)!==32)
  throw new Error('Invalid DDS header');
 const width=data.readUInt32LE(16),height=data.readUInt32LE(12),mips=Math.max(1,data.readUInt32LE(28));
 if(!width||!height||width>16384||height>16384)throw new Error('Invalid DDS dimensions');
 const expectedMips=1+Math.floor(Math.log2(Math.max(width,height)));
 if(mips!==expectedMips)throw new Error('Incomplete DDS mip chain');
 if(format==='BC3_UNORM'&&data.toString('ascii',84,88)!=='DXT5')throw new Error('Expected legacy DXT5 header');
 if(format==='B8G8R8A8_UNORM'&&(!(data.readUInt32LE(80)&0x40)||data.readUInt32LE(88)!==32||
 data.readUInt32LE(92)!==0x00ff0000||data.readUInt32LE(96)!==0x0000ff00||data.readUInt32LE(100)!==0x000000ff||data.readUInt32LE(104)!==0xff000000))throw new Error('Expected legacy 32-bit BGRA header');
 let size=128,w=width,h=height;
 for(let i=0;i<mips;i++){
  size+=format==='BC3_UNORM'?Math.ceil(w/4)*Math.ceil(h/4)*16:w*h*4;
  w=Math.max(1,w>>1);h=Math.max(1,h>>1);
 }
 if(data.length!==size)throw new Error('DDS payload length mismatch');
 return {width,height,mips,format};
}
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
async function prepareTextures(materials,directory,stem,temporary,config,cancel){
 const out=[],files=[],details=[],seen=new Map();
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
   const data=await fsp.readFile(target),info=inspectDDS(data,format);
   await fsp.unlink(source);
   seen.set(input,{name:path.basename(target),...info});
   files.push(path.basename(target));details.push({source:path.basename(input),file:path.basename(target),...info});
  }
  const item=seen.get(input);
  out.push({...material,file:item.name,gr2Texture:gameTexturePath(config.metin2TexturePrefix,item.name),textureSize:[item.width,item.height]});
 }
 return {materials:out,files,details};
}
async function writeGr2(input,output,report,materials,temporary,config,cancel){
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
 if(result.roundtripGeometry!=='pass'||result.sourceTriangles!==result.outputTriangles)throw new Error('GR2 geometry roundtrip failed');
 cancel();
 return result;
}
module.exports={inspectDDS,gameTexturePath,prepareTextures,writeGr2,GR2_SCRIPT};
