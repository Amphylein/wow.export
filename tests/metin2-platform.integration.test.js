'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {makeElevatorFixture}=require('./fixtures/metin2-elevator');
const {exportStatic,m2Collision}=require('../src/js/3D/exporters/Metin2Export');

async function exportFixture(dir,generator,override={}){
 const f=makeElevatorFixture();
 const config={metin2Scale:1,metin2Pivot:'original',metin2WriteGr2:true,metin2WriteRig:true,
  metin2PlatformBone:-2,metin2WriteAmphycol:generator,metin2WritePreview:true,metin2PreserveFx:false,
  metin2WriteDDS:false,modelsExportTextures:false,
  metin2Gr2ConverterPath:process.env.M2_GR2_CONVERTER,metin2GeneratorPath:process.env.M2_AMPHYCOL_GENERATOR,
  ...override};
 return exportStatic(path.join(dir,'elevator.obj'),f.obj,m2Collision(f.m2),config,{isCancelled:()=>false},{type:'M2',syntheticFixture:true},[]);
}
const countFaces=s=>s.split('\n').filter(l=>l.startsWith('f ')).length;
async function checkFixture(dir,files,collision){
 const read=name=>fs.readFile(path.join(dir,'elevator.metin2'+name));
 const json=async name=>JSON.parse(await read(name));
 const manifest=await json('.platform.json'),report=await json('.gr2.json'),asset=await json('.collision.json');
 assert.equal(report.backend,'granny-sdk');assert.equal(report.nativeDecoder,'native-read-pass');
 assert.equal(report.animationReadback,'pass');assert.equal(report.platformReadback,'pass');
 assert.equal(report.animationCount,2);assert.equal(report.boneCount,3);assert.equal(report.outputTriangles,36);
 assert.equal(report.platformBoneIndex,1);assert.equal(report.platformStaticTriangles,24);assert.equal(report.platformMovingTriangles,12);
 assert.equal(report.platformCollisionFlags,collision?3:0);
 assert.equal(manifest.collisionFlags,collision?3:0);
 assert.equal(manifest.clipName,'M2_1_0');assert.equal(manifest.clipIndex,0);
 assert.equal(manifest.sourceBoneIndex,1);assert.equal(manifest.durationSeconds,8);
 assert.deepEqual(manifest.translationBoundsCm,{min:[0,0,0],max:[0,0,400]});
 assert.equal(manifest.originalTriangleCount,36);
 assert.equal(manifest.staticTriangleCount,24);assert.equal(manifest.platformTriangleCount,12);
 assert.equal(manifest.runtimeReady,false);
 assert.equal(asset.source.rig.clips[0].name,manifest.clipName);
 assert.equal(asset.collisionTriangles,24);
 assert.equal(countFaces((await read('.phys.obj')).toString('utf8')),24);
 assert.equal(countFaces((await read('.platform.phys.obj')).toString('utf8')),12);
 assert.ok((await read('.gr2')).length>128);
 assert.equal(files.some(f=>f.endsWith('.platform.amphycol')),collision);
 if(collision){
  for(const name of ['.amphycol','.platform.amphycol'])assert.equal((await read(name)).toString('ascii',0,8),'AMPHYCOL');
  assert.equal((await json('.generator.json')).output_triangles,24);
  assert.equal((await json('.platform.generator.json')).output_triangles,12);
  assert.equal(manifest.movingCollision,'elevator.metin2.platform.amphycol');
 }else{
  assert.equal(manifest.movingCollision,null);
  await assert.rejects(read('.platform.amphycol'),{code:'ENOENT'});
 }
}
test('real native elevator rig, embedded platform metadata and separate original collision OBJs',{skip:!process.env.M2_GR2_CONVERTER},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'m2-lift-native-'));
 try{
  const files=await exportFixture(dir,false);await checkFixture(dir,files,false);
  const original=await fs.readFile(path.join(dir,'elevator.metin2.gr2'));
  await assert.rejects(exportFixture(dir,false),/already exists/);
  assert.deepEqual(await fs.readFile(path.join(dir,'elevator.metin2.gr2')),original);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('real native elevator plus separate exact AMPHYCOL generation',{skip:!process.env.M2_GR2_CONVERTER||!process.env.M2_AMPHYCOL_GENERATOR},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'m2-lift-jolt-'));
 try{
  const files=await exportFixture(dir,true);await checkFixture(dir,files,true);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('invalid platform clip publishes no output files',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'m2-lift-invalid-'));
 try{
  await assert.rejects(exportFixture(dir,false,{metin2Gr2ConverterPath:process.env.M2_GR2_CONVERTER||'dummy',metin2PlatformClip:'M2_0_0'}),/platform selection failed|moving translation-only/i);
  assert.deepEqual(await fs.readdir(dir),[]);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
