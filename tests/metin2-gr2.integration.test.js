const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const exec=promisify(execFile);
const {GR2_SCRIPT}=require('../src/js/3D/exporters/Metin2NativeAdapters');
test('bundled Python adapter matches documented CLI script',async()=>{
 const source=await fs.readFile(path.join(__dirname,'../tools/obj-to-gr2.py'),'utf8');
 assert.equal(source.replace(/\r\n/g,'\n'),GR2_SCRIPT.replace(/\r\n/g,'\n'));
});
test('optional real raw GR2 writer and geometry readback',{skip:!process.env.M2_GR2_WRITER_ROOT},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wow-metin2-gr2-'));
 try{
  const input=path.join(dir,'fixture.obj'),output=path.join(dir,'fixture.gr2'),materials=path.join(dir,'materials.json'),report=path.join(dir,'report.json');
  await fs.writeFile(input,'v -70 0 0\nv 70 0 0\nv 0 0 180\nvn 0 -1 0\nvn 0 -1 0\nvn 0 -1 0\nvt 0 0\nvt 1 0\nvt 0.5 1\ng fixture\nusemtl stone\nf 1/1/1 2/2/2 3/3/3\n');
  await fs.writeFile(materials,JSON.stringify([{name:'stone',gr2Texture:'d:/ymir work/assets/stone.dds',textureSize:[4,4]}]));
  await exec(process.env.M2_PYTHON||(process.platform==='win32'?'python.exe':'python3'),[path.join(__dirname,'../tools/obj-to-gr2.py'),'--writer-root',process.env.M2_GR2_WRITER_ROOT,'--input',input,'--output',output,'--materials',materials,'--report',report],{timeout:120000});
  const result=JSON.parse(await fs.readFile(report,'utf8'));
  assert.equal(result.roundtripGeometry,'pass');assert.equal(result.staticStructure,'pass');assert.equal(result.modelCount,1);assert.equal(result.skeletonCount,1);assert.equal(result.materialCount,1);assert.equal(result.textureCount,1);assert.equal(result.sourceTriangles,1);assert.equal(result.outputTriangles,1);
  assert.ok((await fs.stat(output)).size>128);
  // A CRC-correct file with missing root models must still be rejected.
  const corrupt=path.join(dir,'missing-model.gr2');
  await exec(process.env.M2_PYTHON||(process.platform==='win32'?'python.exe':'python3'),['-c',[
    'import pathlib,struct,zlib,runpy,sys',
    'src,dst,script=sys.argv[1:]',
    'data=bytearray(pathlib.Path(src).read_bytes())',
    'table=32+struct.unpack_from("<I",data,44)[0]',
    'root_sec,root_off=struct.unpack_from("<II",data,60)',
    'start=struct.unpack_from("<I",data,table+root_sec*44+4)[0]+root_off',
    'struct.pack_into("<I",data,start+60,0)',
    'struct.pack_into("<I",data,40,zlib.crc32(data[table:])&0xffffffff)',
    'pathlib.Path(dst).write_bytes(data)',
    'validator=runpy.run_path(script)["validate_static_structure"]',
    'try:',
    '    validator(pathlib.Path(dst),[None])',
    'except ValueError as exc:',
    '    assert "incomplete model" in str(exc), str(exc)',
    'else:',
    '    raise AssertionError("Missing model accepted")'
  ].join('\n'),output,corrupt,path.join(__dirname,'../tools/obj-to-gr2.py')],{timeout:120000});
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('optional native Granny SDK backend: real model and texture readback',{skip:!process.env.M2_GR2_CONVERTER},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wow-metin2-sdk-'));
 try{
  const input=path.join(dir,'fixture.obj'),output=path.join(dir,'fixture.gr2'),report=path.join(dir,'report.json');
  await fs.writeFile(input,'v -70 0 0\nv 70 0 0\nv 0 0 180\nvn 0 -1 0\nvt 0 0\nvt 1 0\nvt 0.5 1\ng fixture\nusemtl stone\nf 1/1/1 2/2/1 3/3/1\n');
  const result=await require('../src/js/3D/exporters/Metin2NativeAdapters').writeGr2(input,output,report,[{name:'stone',gr2Texture:'d:/ymir work/assets/stone.dds',textureSize:[4,4],fxMode:10,fxFlags:11,fxUV:'1 1000 1 2 0 0 0 0 0 1000 1 0 0 0 0 0 0 0 0 0',fxColor:'1 0 0 1 0 1 0.5 0 1 1000 1 2 0 0.5 1 1 1 1000 1 1 1 1 0 0 0',fxBillboard:'1 0 0 0 1 0 0 0 0 1'}],dir,{metin2Gr2ConverterPath:process.env.M2_GR2_CONVERTER},()=>{});
  assert.equal(result.backend,'granny-sdk');assert.equal(result.nativeDecoder,'native-read-pass');assert.equal(result.nativeModel,'pass');assert.equal(result.materialCount,2);assert.equal(result.textureCount,1);assert.equal(result.fxMeshCount,1);assert.equal(result.animatedUvMeshCount,1);assert.equal(result.animatedColorMeshCount,1);assert.equal(result.billboardMeshCount,1);assert.equal(result.sourceTriangles,1);assert.equal(result.outputTriangles,1);
  assert.ok((await fs.stat(output)).size>128);
  // Static and older UV-only table formats remain accepted by the new writer.
  const adapter=require('../src/js/3D/exporters/Metin2NativeAdapters');
  for(const [name,extra] of [['legacy',{}],['uv-only',{fxMode:10,fxFlags:11,fxUV:'1 1000 1 2 0 0 0 0 0 1000 1 0 0 0 0 0 0 0 0 0'}]]){
   const check=await adapter.writeGr2(input,path.join(dir,name+'.gr2'),path.join(dir,name+'.json'),[{name:'stone',gr2Texture:'d:/ymir work/assets/stone.dds',textureSize:[4,4],...extra}],dir,{metin2Gr2ConverterPath:process.env.M2_GR2_CONVERTER},()=>{});
   assert.equal(check.nativeDecoder,'native-read-pass');assert.equal(check.animatedColorMeshCount,0);assert.equal(check.animatedUvMeshCount,name==='uv-only'?1:0);
  }
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('native SDK preserves particle payload with unbound DDS dependency and unchanged triangle count',{skip:!process.env.M2_GR2_CONVERTER},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wow-metin2-particles-'));
 try{
  const input=path.join(dir,'fixture.obj'),output=path.join(dir,'fixture.gr2'),report=path.join(dir,'report.json');
  await fs.writeFile(input,'v 0 0 0\nv 1 0 0\nv 0 0 1\nvn 0 -1 0\nvt 0 0\nvt 1 0\nvt 0 1\ng fixture\nusemtl stone\nf 1/1/1 2/2/1 3/3/1\n');
  const records=[{name:'particle',params:[0,0,0,1,0,0,0,1,0,0,0,1,10,1,0,0,5,0,0,0,0,0,2,0,0,0,0,0,0,0,1,1,2,0],curves:[2,0,1,1,0,65535,1,0,0,2,0,1,65535,0,1,0,2,2,1,0,0]}];
  const materials=[{name:'stone',gr2Texture:'d:/ymir work/assets/stone.dds',textureSize:[4,4]},{name:'particle',gr2Texture:'d:/ymir work/assets/fire.dds',textureSize:[4,4]}];
  const result=await require('../src/js/3D/exporters/Metin2NativeAdapters').writeGr2(input,output,report,materials,dir,{metin2Gr2ConverterPath:process.env.M2_GR2_CONVERTER},()=>{},records,['stone']);
  assert.equal(result.particlePayloadCount,1);assert.equal(result.sourceTriangles,1);assert.equal(result.outputTriangles,1);assert.equal(result.textureCount,2);assert.equal(result.fxMeshCount,0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('native SDK rig: original hierarchy, mixed skin weights, two animation clips and controlled sample',{skip:!process.env.M2_GR2_CONVERTER},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wow-metin2-rig-'));
 try{
  const input=path.join(dir,'fixture.obj'),output=path.join(dir,'fixture.gr2'),report=path.join(dir,'report.json');
  await fs.writeFile(input,'v 0 0 0\nv 1 0 0\nv 0 0 1\nvn 0 -1 0\nvt 0 0\nvt 1 0\nvt 0 1\ng fixture\nusemtl stone\nf 1/1/1 2/2/1 3/3/1\n');
  const {makeRig}=require('../src/js/3D/exporters/Metin2Rig');
  const m2={bones:[{parentBone:-1,pivot:[0,0,0]},{parentBone:0,pivot:[0,0,1],translation:{interpolation:1,globalSeq:65535,timestamps:[[0,1000],[0,2000]],values:[[[0,0,0],[0,0,5]],[[0,0,5],[0,0,0]]]}}],boneWeights:[255,0,0,0,128,127,0,0,255,0,0,0],boneIndices:[0,0,0,0,0,1,0,0,1,0,0,0],animations:[{id:0,variationIndex:0,duration:1000,flags:0x20},{id:1,variationIndex:0,duration:2000,flags:0x20}]};
  const rig=makeRig(m2,[0,1,2],{scale:1,point:(...v)=>v,normal:(...v)=>v});
  const result=await require('../src/js/3D/exporters/Metin2NativeAdapters').writeGr2(input,output,report,[{name:'stone',gr2Texture:'d:/ymir work/assets/stone.dds',textureSize:[4,4]}],dir,{metin2Gr2ConverterPath:process.env.M2_GR2_CONVERTER},()=>{},[],['stone'],rig);
  assert.equal(result.boneCount,3);assert.equal(result.animationCount,2);assert.equal(result.weightedMeshCount,1);assert.equal(result.animationReadback,'pass');assert.equal(result.outputTriangles,1);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
