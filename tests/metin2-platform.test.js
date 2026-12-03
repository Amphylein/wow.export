'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {makeElevatorFixture}=require('./fixtures/metin2-elevator');
const {makeRig}=require('../src/js/3D/exporters/Metin2Rig');
const {interpolate}=require('../src/js/3D/exporters/Metin2Platform');
const t={scale:1,point:(x,y,z)=>[x,-z,y],normal:(x,y,z)=>[x,-z,y]};
function plan(f,options={}){return makeRig(f.m2,f.indices,t,{platform:{bone:1,...options}});}
test('elevator promotes moving clip and partitions every original face exactly once',()=>{
 const f=makeElevatorFixture(),r=plan(f),p=r.platform;
 assert.equal(r.report.clips[0].name,'M2_1_0');
 assert.equal(p.manifest.clipIndex,0);assert.equal(p.manifest.durationSeconds,8);
 assert.equal(p.manifest.originalTriangleCount,36);
 assert.equal(p.manifest.staticTriangleCount,24);
 assert.equal(p.manifest.platformTriangleCount,12);
 assert.deepEqual(p.staticIndices,f.m2.collisionIndices.slice(0,72));
 assert.deepEqual(p.platformIndices,f.m2.collisionIndices.slice(72));
 assert.deepEqual(p.manifest.translationBoundsCm,{min:[0,0,0],max:[0,0,400]});
 assert.deepEqual(interpolate(p.manifest.translationKeysCm,2.5),[0,0,200]);
 assert.deepEqual(interpolate(p.manifest.translationKeysCm,4.5),[0,0,400]);
 assert.deepEqual(interpolate(p.manifest.translationKeysCm,6.5),[0,0,200]);
 assert.deepEqual(interpolate(p.manifest.translationKeysCm,8),[0,0,0]);
 assert.equal(r.report.collision,'explicit-static-and-kinematic-split');
});
test('existing native rig and static export policy unchanged unless explicitly opted in',()=>{
 const f=makeElevatorFixture(),r=makeRig(f.m2,f.indices,t);
 assert.equal(r.platform,null);assert.equal(r.report.clips[0].name,'M2_0_0');
 assert.equal(r.report.collision,'static-rest-pose');
});
test('nonmoving or nonseamless selected clip rejected',()=>{
 const f=makeElevatorFixture();
 assert.throws(()=>plan(f,{clipName:'M2_0_0'}),/moving translation-only/);
 f.m2.bones[1].translation.values[1][4]=[0,10,0];
 assert.throws(()=>plan(f),/moving translation-only/);
});
test('unknown collision vertex, mixed triangle and ambiguous coincident vertex reject',()=>{
 let f=makeElevatorFixture();f.m2.collisionPositions[0]+=0.25;
 assert.throws(()=>plan(f),/Cannot safely assign/);
 f=makeElevatorFixture();f.m2.collisionIndices[0]=16;
 assert.throws(()=>plan(f),/Cannot safely assign/);
 f=makeElevatorFixture();f.m2.vertices.splice(0,3,...f.m2.vertices.slice(48,51));
 assert.throws(()=>plan(f),/Cannot safely assign/);
});
test('whole collision override requires a genuinely platform-only source',()=>{
 let f=makeElevatorFixture();assert.throws(()=>plan(f,{whole:true}),/every original render vertex/);
 f=makeElevatorFixture({platformOnly:true});f.m2.collisionPositions[0]+=0.25;
 assert.throws(()=>plan(f),/Cannot safely assign/);
 const p=plan(f,{whole:true}).platform;
 assert.equal(p.staticIndices.length,0);assert.equal(p.platformIndices.length,36);
 assert.equal(p.manifest.assignment,'explicit-whole-original-collision');
});
test('rotating or scaled parent chain cannot be mislabeled as translation platform',()=>{
 for(const channel of ['rotation','scale']){
  const f=makeElevatorFixture();
  f.m2.bones[0][channel]={interpolation:1,globalSeq:65535,timestamps:[[],[0,4000,8000]],
   values:[[],channel==='rotation'?[[0,0,0,1],[0,0,1,0],[0,0,0,1]]:[[1,1,1],[2,1,1],[1,1,1]]]};
  assert.throws(()=>plan(f),/moving translation-only/);
 }
});
test('moving platform travel includes profile axis, scale and pivot exactly once',()=>{
 const f=makeElevatorFixture(),transform={scale:2,point:(x,y,z)=>[x*2-30,-z*2+5,y*2-70],normal:(x,y,z)=>[x,-z,y]};
 const p=makeRig(f.m2,f.indices,transform,{platform:{bone:1}}).platform;
 assert.deepEqual(interpolate(p.manifest.translationKeysCm,4),[0,0,800]);
});
test('same translation through a parent also applies to a fully weighted child',()=>{
 const f=makeElevatorFixture();
 f.m2.bones.push({parentBone:1,pivot:[0,15,0]});
 for(let i=16;i<24;i++)f.m2.boneIndices[i*4]=2;
 assert.equal(plan(f).platform.manifest.platformTriangleCount,12);
});

test('auto mode identifies unique moving platform and preserves selected clip',()=>{
 const f=makeElevatorFixture(),r=plan(f,{bone:-2});
 assert.equal(r.platform.manifest.sourceBoneIndex,1);
 assert.equal(r.platform.manifest.boneSelection,'automatic-unique-translation');
 assert.equal(r.report.clips[0].name,'M2_1_0');
 assert.equal(r.platform.manifest.platformTriangleCount,12);
});
test('auto mode never chooses between independently translating weighted bones',()=>{
 const f=makeElevatorFixture();
 f.m2.bones.push({parentBone:0,pivot:[0,0,0],translation:{interpolation:1,globalSeq:65535,timestamps:[[],[0,4000,8000]],values:[[],[[0,0,0],[100,0,0],[0,0,0]]]}});
 for(let i=8;i<16;i++)f.m2.boneIndices[4*i]=2;
 assert.throws(()=>plan(f,{bone:-2}),/multiple independent platform motions/);
});

test('native interchange includes platform metadata only for opt-in export',()=>{
 const f=makeElevatorFixture(),r=plan(f),lines=r.text.trim().split('\n');
 assert.equal(lines[0],'M2RIG 2');
 assert.equal(lines.find(x=>x.startsWith('M2PLATFORM ')),'M2PLATFORM 1 1 8 24 12 3 5');
 assert.equal(r.platform.manifest.collisionFlags,3);
 assert.equal(plan(f,{emitCollision:false}).platform.manifest.collisionFlags,0);
 assert.equal(makeRig(f.m2,f.indices,t).text.split('\n')[0],'M2RIG 1');
});
