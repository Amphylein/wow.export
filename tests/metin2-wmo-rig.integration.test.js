'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {writeGr2}=require('../src/js/3D/exporters/Metin2NativeAdapters');
const {combineWmoRig}=require('../src/js/3D/exporters/Metin2WmoRig');
test('native SDK mixed WMO rig keeps static billboard rigid, animated triangle skinned and FX data intact',{skip:!process.env.M2_GR2_CONVERTER},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'m2-wmo-rig-'));
 try{
  const input=path.join(dir,'fixture.obj'),output=path.join(dir,'fixture.gr2'),report=path.join(dir,'report.json');
  await fs.writeFile(input,'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 2 0 0\nv 3 0 0\nv 2 1 0\ng stationary\nusemtl glow\nf 1 2 3\ng moving\nusemtl stone\nf 4 5 6\n');
  const obj={verts:[0,0,0,1,0,0,0,1,0,2,0,0,3,0,0,2,1,0]};
  const m2={vertices:[0,0,0,1,0,0,0,1,0],collisionPositions:[],collisionIndices:[],bones:[{parentBone:-1,pivot:[0,0,0],translation:{interpolation:1,globalSeq:65535,timestamps:[[0,1000,2000]],values:[[[0,0,0],[0,0,5],[0,0,0]]]}}],boneWeights:[255,0,0,0,255,0,0,0,255,0,0,0],boneIndices:Array(12).fill(0),animations:[{id:0,variationIndex:0,duration:2000,flags:32}]};
  const {rig}=combineWmoRig(obj,[0,1,2,3,4,5],{scale:1,point:(...v)=>v,normal:(...v)=>v},[{instanceIndex:0,fileDataID:1,m2,indices:[0,1,2],vertexOffset:3,instance:{position:[2,0,0],rotation:[0,0,0,1],scale:1}}]);
  assert.ok(rig);
  const materials=[{name:'glow',gr2Texture:'d:/ymir work/assets/glow.dds',textureSize:[4,4],fxMode:2,fxFlags:3,fxBillboard:'1 0 0 0 1 0 0 0 1 0'},{name:'stone',gr2Texture:'d:/ymir work/assets/stone.dds',textureSize:[4,4]}];
  const result=await writeGr2(input,output,report,materials,dir,{metin2Gr2ConverterPath:process.env.M2_GR2_CONVERTER},()=>{},[],['glow','stone'],rig);
  assert.equal(result.rigProtocol,3);assert.equal(result.rigidMeshCount,1);assert.equal(result.weightedMeshCount,1);
  assert.equal(result.animationReadback,'pass');assert.equal(result.billboardMeshCount,1);assert.equal(result.outputTriangles,2);assert.equal(result.platformReadback,'not-requested');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
