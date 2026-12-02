'use strict';
// Deliberately narrow v1: translate a rigid platform while its frame stays
// static. Never derive new collision triangles from render geometry.
const EPS=0.0001,MAX_PLATFORM_KEYS=20000;
const zero=[0,0,0],ident=[1,0,0,0,1,0,0,0,1];
const near=(a,b)=>a.length===b.length&&a.every((x,i)=>Math.abs(x-b[i])<=EPS);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
function interpolate(keys,time){
 if(time<=keys[0][0])return keys[0].slice(1);
 if(time>=keys.at(-1)[0])return keys.at(-1).slice(1);
 let lo=0,hi=keys.length-1;
 while(hi-lo>1){const mid=(lo+hi)>>1;if(keys[mid][0]<=time)lo=mid;else hi=mid;}
 const a=keys[lo],b=keys[hi],f=(time-a[0])/(b[0]-a[0]);
 return [1,2,3].map(i=>a[i]+(b[i]-a[i])*f);
}
function unionTimes(a,b){
 const set=new Set();
 for(const keys of [a,b])for(const k of keys){set.add(k[0]);if(set.size>MAX_PLATFORM_KEYS)throw Error('Platform translation key budget exceeded');}
 return [...set].sort((a,b)=>a-b);
}
function sameMotion(a,b){
 if(!a||!b)return false;
 return unionTimes(a,b).every(t=>near(interpolate(a,t),interpolate(b,t)));
}
// Tracks are local transforms in exported model coordinates, with rest
// translations already included. A chain with identity rotation/scale
// has a composite equal to the sum of its local translation deltas.
function translationChains(bones,clip){
 const rest=[[0,...zero],[clip.duration,...zero]],result=[rest];
 for(let i=0;i<bones.length;i++){
  const bone=bones[i],keys=clip.tracks[i],parent=result[bone.parent];
  if(!parent||!keys?.length||keys.some(k=>!near(k.slice(4,7),zero)||Math.abs(Math.abs(k[7])-1)>EPS||!near(k.slice(8,17),ident))){result.push(null);continue;}
  const localRest=sub(bone.pivot,bone.parent?bones[bone.parent-1].pivot:zero);
  const local=keys.map(k=>[k[0],...sub(k.slice(1,4),localRest)]);
  const times=unionTimes(parent,local);
  result.push(times.map(t=>[t,...add(interpolate(parent,t),interpolate(local,t))]));
 }
 return result;
}
function chooseMotion(bones,clips,sourceBoneIndex,clipName){
 const requested=String(clipName??'').trim();
 const candidates=requested?clips.filter(c=>c.name===requested):clips;
 if(!candidates.length)throw Error('Platform clip not exported: '+requested);
 for(const clip of candidates){
  const motions=translationChains(bones,clip),target=motions[sourceBoneIndex+1];
  if(!target||target.every(k=>near(k.slice(1),zero)))continue;
  if(target.every(k=>near(k.slice(1),target[0].slice(1))))continue;
  // CArea motion 0 loops indefinitely. Reject teleporting/discontinuous
  // endpoints; an interactive door/open-only clip needs another policy.
  if(!near(target[0].slice(1),zero)||!near(target.at(-1).slice(1),zero))continue;
  return {clip,motions,target};
 }
 throw Error('Platform needs a moving translation-only clip starting and ending at its bind pose');
}
function sourceOwner(m2,i,classes){
 let sum=0,owner=null;
 for(let k=0;k<4;k++){
  const w=m2.boneWeights?.[4*i+k],id=m2.boneIndices?.[4*i+k];
  if(!Number.isInteger(w)||w<0||w>255||!Number.isInteger(id)||id<0||(w&&id+1>=classes.length))return 'unknown';
  if(!w)continue;
  sum+=w;
  const tag=classes[id+1];
  if(tag==='unknown'||(owner!==null&&tag!==owner))return 'unknown';
  owner=tag;
 }
 if(!sum)return 'static';
 return sum===255&&owner!==null?owner:'unknown';
}
function pointKey(v,i){
 const point=[v[3*i],v[3*i+1],v[3*i+2]];
 if(point.some(x=>!Number.isFinite(x)))throw Error('Nonfinite collision/render coordinate');
 return point.map(Math.fround).join(',');
}
// Auto mode accepts one distinct moving translation amongst selected weighted
// source bones in a clip. Equivalent child/parent motion is one candidate.
// It never guesses between independent moving objects or chooses a rotation.
function autoPlatform(m2,bones,clips,selected,options){
 const requested=String(options.clipName??'').trim();
 const candidates=requested?clips.filter(c=>c.name===requested):clips;
 if(!candidates.length)throw Error('Platform clip not exported: '+requested);
 const weighted=new Set();
 for(const i of selected)for(let k=0;k<4;k++){
  const id=m2.boneIndices?.[4*i+k];
  if(m2.boneWeights?.[4*i+k]>0&&Number.isInteger(id)&&id>=0&&id<bones.length)weighted.add(id);
 }
 const reasons=[];
 for(const clip of candidates){
  let motions;
  try{motions=translationChains(bones,clip);}catch(err){reasons.push(clip.name+': '+err.message);continue;}
  const groups=[];
  for(const id of [...weighted].sort((a,b)=>a-b)){
   const keys=motions[id+1];
   if(!keys||!near(keys[0].slice(1),zero)||!near(keys.at(-1).slice(1),zero)||keys.every(k=>near(k.slice(1),zero)))continue;
   if(!groups.some(g=>sameMotion(g.keys,keys)))groups.push({id,keys});
   if(groups.length>1)break;
  }
  if(groups.length!==1){reasons.push(clip.name+': '+(groups.length?'multiple independent platform motions':'no moving translation loop'));continue;}
  try{
   const result=planPlatform(m2,bones,clips,selected,{...options,bone:groups[0].id,clipName:clip.name});
   result.manifest.boneSelection='automatic-unique-translation';
   return result;
  }catch(err){reasons.push(clip.name+': '+err.message);}
 }
 throw Error('Automatic platform selection failed. Select an explicit source bone and clip or use a platform-only model. '+reasons.slice(0,6).join('; '));
}
function planPlatform(m2,bones,clips,selected,{bone,clipName='',whole=false}){
 if(bone===-2)return autoPlatform(m2,bones,clips,selected,{clipName,whole});
 if(!Number.isInteger(bone)||bone<0||bone>=bones.length)throw Error('Invalid original M2 platform bone index');
 const {clip,motions,target}=chooseMotion(bones,clips,bone,clipName);
 const classes=motions.map(keys=>!keys?'unknown':keys.every(k=>near(k.slice(1),zero))?'static':sameMotion(keys,target)?'platform':'unknown');
 const vertices=m2.vertices,collision=m2.collisionPositions,indices=m2.collisionIndices;
 if(!vertices?.length||vertices.length%3||!collision?.length||collision.length%3||!indices?.length||indices.length%3)throw Error('Platform split requires original M2 render and collision triangles');
 const owners=Array.from({length:vertices.length/3},(_,i)=>sourceOwner(m2,i,classes));
 if(!selected.some(i=>owners[i]==='platform'))throw Error('No selected platform render vertices');
 // Exact coordinate equivalence only. Duplicate UV seam vertices with
 // different motion assignments make the source coordinate ambiguous.
 const byPoint=new Map();
 for(let i=0;i<owners.length;i++){
  const key=pointKey(vertices,i),prev=byPoint.get(key),owner=owners[i];
  byPoint.set(key,prev!==undefined&&prev!==owner?'unknown':owner);
 }
 const allMoving=owners.every(x=>x==='platform');
 if(whole&&!allMoving)throw Error('Whole-collision mode requires every original render vertex to share the platform motion');
 const tags=Array.from({length:collision.length/3},(_,i)=>whole?'platform':byPoint.get(pointKey(collision,i))||'unknown');
 const staticIndices=[],platformIndices=[];
 for(let i=0;i<indices.length;i+=3){
  const face=Array.from(indices.slice(i,i+3));
  if(face.some(j=>!Number.isInteger(j)||j<0||j>=tags.length))throw Error('Invalid original collision index');
  const owner=tags[face[0]];
  if(owner==='unknown'||face.some(j=>tags[j]!==owner))
   throw Error('Cannot safely assign original collision triangle '+(i/3)+' to stationary frame or moving platform. Use a separate platform-only M2 or manually authored physics.');
  (owner==='static'?staticIndices:platformIndices).push(...face);
 }
 if(!platformIndices.length)throw Error('No original moving collision triangles found');
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const k of target)for(let i=0;i<3;i++){min[i]=Math.min(min[i],k[i+1]);max[i]=Math.max(max[i],k[i+1]);}
 return {staticIndices,platformIndices,manifest:{
  version:1,kind:'m2-translation-platform',boneSelection:'explicit',sourceBoneIndex:bone,boneName:'M2Bone_'+String(bone).padStart(3,'0'),
  clipName:clip.name,clipIndex:0,durationSeconds:clip.duration,loop:true,coordinateSpace:'bind-model-cm-z-up',
  assignment:whole?'explicit-whole-original-collision':'exact-original-render-coordinate-and-rigid-motion',
  originalTriangleCount:indices.length/3,staticTriangleCount:staticIndices.length/3,platformTriangleCount:platformIndices.length/3,
  translationKeysCm:target,translationBoundsCm:{min,max},physicsIntegration:'explicit-kinematic-platform-required'
 }};
}
module.exports={planPlatform,translationChains,interpolate};
