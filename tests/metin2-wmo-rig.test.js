'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {combineWmoRig}=require('../src/js/3D/exporters/Metin2WmoRig');
const transform={scale:90,point:(x,y,z)=>[x*90-10,-z*90-20,y*90-30],normal:(x,y,z)=>[x,-z,y]};
function fixture(period=2000){
 return {vertices:[0,0,0,1,0,0,0,0,1],collisionPositions:[],collisionIndices:[],
  bones:[{parentBone:-1,pivot:[0,0,0],translation:{interpolation:1,globalSeq:65535,timestamps:[[0,period/2,period]],values:[[[0,0,0],[2,0,0],[0,0,0]]]}}],
  boneWeights:[255,0,0,0,255,0,0,0,255,0,0,0],boneIndices:Array(12).fill(0),
  animations:[{id:0,variationIndex:0,duration:period,flags:32}]};
}
function desc(index,m2=fixture(),overrides={}){
 return {instanceIndex:index,fileDataID:42,m2,vertexOffset:3+index*3,indices:[0,1,2],instance:{position:[1,2,3],rotation:[0,0,0,1],scale:2},...overrides};
}
function combine(descriptors){
 return combineWmoRig({verts:Array(3*(3+descriptors.length*3)).fill(0)},Array.from({length:3+descriptors.length*3},(_,i)=>i),transform,descriptors);
}
test('static root, independent instance weights, transformed pivots and common ambient period',()=>{
 const a=desc(0),b=desc(1,fixture(3000),{instance:{position:[0,0,0],rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2],scale:1}});
 const r=combine([a,b]);
 assert.equal(r.report.animatedInstances,2);assert.equal(r.report.durationSeconds,6);assert.equal(r.rig.report.rigProtocol,3);
 assert.deepEqual(r.report.instances.map(x=>x.firstRigBoneIndex),[1,2]);
 const lines=r.rig.text.trim().split('\n');
 assert.equal(lines[0],'M2RIG 3');assert.equal(lines[1],'2 9 1');
 assert.equal(lines[2],'0 80 160 240');assert.equal(lines[3],'0 -10 -20 -30');
 assert.deepEqual(lines.slice(4,13),['255 0 0 0 0 0 0 0','255 0 0 0 0 0 0 0','255 0 0 0 0 0 0 0','255 0 0 0 1 0 0 0','255 0 0 0 1 0 0 0','255 0 0 0 1 0 0 0','255 0 0 0 2 0 0 0','255 0 0 0 2 0 0 0','255 0 0 0 2 0 0 0']);
 assert.equal(lines[13],'M2_-1_0 6');assert.equal(lines[14],'7');
 assert.deepEqual(lines[16].split(' ').slice(0,4).map(Number),[1,440,160,240]);
 assert.equal(lines[22],'5');
 const rotated=lines[24].split(' ').map(Number);
 assert.ok(Math.abs(rotated[1]+10)<1e-8);assert.ok(Math.abs(rotated[2]-160)<1e-8);assert.ok(Math.abs(rotated[3]+30)<1e-8);
});
test('collision-bearing doodad, emitters and billboard bones remain static',()=>{
 const a=fixture(),b=fixture(),c=fixture();a.collisionIndices=[0,1,2];b.metin2EmitterHeaders={particles:1,ribbons:0};c.bones[0].flags=8;
 const r=combine([desc(0,a),desc(1,b),desc(2,c),desc(3)]);
 assert.equal(r.report.animatedInstances,1);
 assert.match(r.report.skipped[0].reason,/Original collision/);assert.match(r.report.skipped[1].reason,/Emitter-bearing/);assert.match(r.report.skipped[2].reason,/billboard/);
 assert.equal(r.report.instances[0].instanceIndex,3);
});
test('unsupported non-seamless clip, static pose and unrelated animation do not fabricate motion',()=>{
 const a=fixture();a.bones[0].translation.values[0][2]=[1,0,0];
 const b=fixture();b.bones[0].translation.values[0][1]=[0,0,0];
 const c=fixture();c.boneWeights.fill(0);
 const r=combine([desc(0,a),desc(1,b),desc(2,c)]);
 assert.equal(r.rig,null);assert.equal(r.report.animatedInstances,0);assert.equal(r.report.skipped.length,3);
});
test('combined duration overflow retains earlier accepted instance without corrupting its clip',()=>{
 const r=combine([desc(0,fixture(1000)),desc(1,fixture(1002))]);
 assert.equal(r.report.animatedInstances,2);assert.equal(r.report.durationSeconds,501);
 const s=combine([desc(0,fixture(1000)),desc(1,fixture(1202))]);
 assert.equal(s.report.animatedInstances,1);assert.equal(s.report.durationSeconds,1);assert.match(s.report.skipped[0].reason,/period exceeds/);
});
test('invalid descriptor ranges are rejected instead of aliasing other doodad weights',()=>{
 assert.throws(()=>combine([desc(0),desc(1,fixture(),{vertexOffset:3})]),/overlapping/);
 assert.throws(()=>combine([desc(0),desc(0)]),/Duplicate/);
});
test('shared source model instances get distinct native bones without mutating source',()=>{
 const source=fixture();const before=JSON.stringify(source);const a=desc(0,source),b=desc(1,source);
 const r=combine([a,b]);assert.equal(r.report.animatedInstances,2);assert.equal(JSON.stringify(source),before);
 assert.equal(r.rig.report.boneCount,3);
});
