'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {resolveRigSource,makeRig}=require('../src/js/3D/exporters/Metin2Rig');
const t={scale:1,point:(...v)=>v,normal:(...v)=>v};
function fixture(){
 const m2={skeletonFileID:123,vertices:[0,0,0,1,0,0,0,1,0],bones:[],animations:[],boneWeights:[255,0,0,0,255,0,0,0,255,0,0,0],boneIndices:Array(12).fill(0),collisionPositions:[],collisionIndices:[]};
 const skel={bones:[{parentBone:-1,pivot:[0,0,0],translation:{globalSeq:65535,interpolation:1,timestamps:[[0,1000,2000]],values:[[[0,0,0],[0,2,0],[0,0,0]]]}}],animations:[{id:0,variationIndex:0,duration:2000,flags:32}],globalLoops:[],animFiles:new Map()};
 return {m2,skel};
}
test('direct SKEL source keeps original geometry/weights/collision and its own sequence table',async()=>{
 const {m2,skel}=fixture();const requested=[];
 const resolved=await resolveRigSource(m2,()=>{},{loadSkeleton:async id=>{requested.push(id);return skel;}});
 assert.deepEqual(requested,[123]);assert.equal(m2.skeletonFileID,123);assert.equal(resolved.skeletonFileID,0);
 assert.equal(resolved.bones,skel.bones);assert.equal(resolved.animations,skel.animations);
 assert.equal(resolved.vertices,m2.vertices);assert.equal(resolved.boneWeights,m2.boneWeights);assert.equal(resolved.collisionIndices,m2.collisionIndices);
 const rig=makeRig(resolved,[0,1,2],t);assert.equal(rig.report.sourceSkeletonFileID,123);assert.equal(rig.report.animationCount,1);
});
test('external SKEL ANIM requests use original SKEL slots, not the model sequence array',async()=>{
 const {m2,skel}=fixture(),calls=[];skel.animations[0].flags=0;
 skel.loadAnimsForIndex=async i=>{calls.push(i);skel.animFiles.set(i,{});return true;};
 const resolved=await resolveRigSource(m2,()=>{},{loadSkeleton:async()=>skel});
 assert.deepEqual(calls,[0]);assert.equal(makeRig(resolved,[0,1,2],t).report.animationCount,1);
});
test('inherited, missing, and invalid SKEL are rejected explicitly',async()=>{
 const {m2,skel}=fixture();skel.parent_skel_file_id=456;
 await assert.rejects(resolveRigSource(m2,()=>{},{loadSkeleton:async()=>skel}),/Inherited SKEL/);
 await assert.rejects(resolveRigSource(m2,()=>{},{loadSkeleton:async()=>null}),/not available/);
 m2.skeletonFileID=-1;await assert.rejects(resolveRigSource(m2,()=>{},{loadSkeleton:async()=>skel}),/Invalid external SKEL/);
});
test('no external skeleton uses original inline rig source unchanged',async()=>{
 const {m2,skel}=fixture();m2.skeletonFileID=0;m2.bones=skel.bones;m2.animations=skel.animations;
 assert.equal(await resolveRigSource(m2),m2);assert.equal(makeRig(m2,[0,1,2],t).report.sourceSkeletonFileID,null);
});
