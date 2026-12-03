'use strict';
// A single native skeleton/ambient clip for a WMO's collision-free animated
// decorations. Every instance gets its own bone indices and transformed
// pivots/tracks; static geometry remains attached to the identity root.
const {makeRig}=require('./Metin2Rig');
const {doodadTransform}=require('./Metin2Doodads');
const MAX_BONES=255,MAX_KEYS=2000000,MAX_PERIOD=600000;
const gcd=(a,b)=>b?gcd(b,a%b):a;
const close=(a,b)=>Math.abs(a-b)<=1e-5+Math.max(Math.abs(a),Math.abs(b))*1e-7;
function samePose(a,b){
 return [1,2,3,8,9,10,11,12,13,14,15,16].every(i=>close(a[i],b[i]))&&
  Math.abs(Math.abs(a.slice(4,8).reduce((s,v,i)=>s+v*b[i+4],0))-1)<1e-5;
}
function milliseconds(s){const ms=Math.round(s*1000);if(!Number.isSafeInteger(ms)||ms<0||Math.abs(s*1000-ms)>1e-4)throw Error('Noninteger source key time');return ms;}
function repeatTrack(keys,period,combined){
 const out=[];
 for(let start=0;start<combined;start+=period){
  for(let i=0;i<keys.length;i++){
   if(start&&i===0)continue; // previous cycle endpoint is the same pose
   const key=keys[i].slice();key[0]=(start+milliseconds(key[0]))/1000;
   const prev=out.at(-1);
   if(prev&&prev.slice(4,8).reduce((s,v,k)=>s+v*key[k+4],0)<0)for(let k=4;k<8;k++)key[k]*=-1;
   out.push(key);
  }
 }
 return out;
}
function combineWmoRig(obj,selected,t,descriptors){
 const used=Array.from(new Set(selected)).sort((a,b)=>a-b);
 const usedSet=new Set(used),accepted=[],skipped=[],bones=[],weightsByVertex=new Map();
 let combined=0;
 const seen=new Set(),ranges=[];
 for(const d of descriptors){
  if(seen.has(d.instanceIndex))throw Error('Duplicate WMO doodad rig instance');
  seen.add(d.instanceIndex);
  const localCount=d.m2.vertices.length/3,base=d.vertexOffset;
  if(!Number.isSafeInteger(base)||base<0||!Number.isSafeInteger(localCount)||localCount<1||base+localCount>obj.verts.length/3||ranges.some(([a,b])=>base<b&&base+localCount>a))throw Error('Invalid or overlapping WMO doodad rig range');
  ranges.push([base,base+localCount]);
  const skip=reason=>skipped.push({instanceIndex:d.instanceIndex,fileDataID:d.fileDataID,reason});
  try{
   if(!d.m2.collisionIndices||!d.m2.collisionPositions)throw Error('Missing original collision data');
   if(d.m2.collisionIndices.length)throw Error('Original collision present; moving collision not supported for embedded doodads');
   // Particle/ribbon emitters currently have static model-space placement.
   // Preserve the original static effect path rather than detach an effect
   // from a moving skeleton. Bone-bound emitters are a separate milestone.
   const fx=d.m2.metin2EmitterHeaders;
   if((fx&&(fx.particles!==0||fx.ribbons!==0))||d.m2.metin2ParticleDefinitions?.records?.length)throw Error('Emitter-bearing or unknown FX hierarchy; retained static');
   if(d.loadError)throw Error(d.loadError);
   if(!d.m2.bones?.length)throw Error('No source bones');
   const indices=[...new Set(d.indices)].sort((a,b)=>a-b);
   if(!indices.length||indices.some(i=>!Number.isSafeInteger(i)||i<0||i>=localCount||!usedSet.has(base+i)))throw Error('Doodad compact vertex range mismatch');
   const transform=doodadTransform(d.instance);
   const ct={scale:t.scale*d.instance.scale,point:(...v)=>t.point(...transform.point(...v)),normal:(...v)=>t.normal(...transform.normal(...v))};
   const result=makeRig(d.m2,indices,ct,{structured:true,ambientOnly:true});
   const data=result.data;
   const influenced=new Set();
   for(const weight of data.weights)for(let k=0;k<4;k++)if(weight[k])for(let b=weight[k+4];b>0;b=data.bones[b-1].parent)influenced.add(b-1);
   const clip=data.clips.find(c=>c.tracks.every(keys=>samePose(keys[0],keys.at(-1)))&&[...influenced].some(i=>c.tracks[i].some(k=>!samePose(k,c.tracks[i][0]))));
   if(!clip)throw Error('No seamless moving idle or global sequence');
   if(bones.length+data.bones.length>MAX_BONES)throw Error('Combined bone budget exceeded');
   const period=milliseconds(clip.duration);
   if(!period)throw Error('Zero ambient duration');
   const next=combined?combined/gcd(combined,period)*period:period;
   if(next>MAX_PERIOD)throw Error('Combined ambient period exceeds 600 seconds');
   const projected=[...accepted,{clip,period}].reduce((sum,a)=>sum+a.clip.tracks.reduce((n,k)=>n+1+(k.length-1)*(next/a.period),0),0);
   if(projected>MAX_KEYS)throw Error('Combined ambient key budget exceeded');
   const offset=bones.length;
   for(const b of data.bones)bones.push({...b,parent:b.parent?b.parent+offset:0});
   for(let j=0;j<data.used.length;j++){
    const weight=data.weights[j].slice();
    for(let k=4;k<8;k++)if(weight[k])weight[k]+=offset;
    weightsByVertex.set(base+data.used[j],weight);
   }
   accepted.push({instanceIndex:d.instanceIndex,fileDataID:d.fileDataID,boneOffset:offset,sourceBoneCount:data.bones.length,sourceSkeletonFileID:d.m2.metin2RigSkeletonFileID??null,clip,period});
   combined=next;
  }catch(err){skip(err.message);}
 }
 const report={version:1,mode:'wmo-collision-free-ambient',animatedInstances:accepted.length,skipped,instances:accepted.map(a=>({instanceIndex:a.instanceIndex,fileDataID:a.fileDataID,firstRigBoneIndex:a.boneOffset+1,sourceBoneCount:a.sourceBoneCount,sourceSkeletonFileID:a.sourceSkeletonFileID,sourceClip:a.clip.name,sourceDurationSeconds:a.period/1000})),durationSeconds:combined/1000,collision:'static-original-unmodified'};
 if(!accepted.length)return {rig:null,report};
 const weights=used.map(i=>weightsByVertex.get(i)||[255,0,0,0,0,0,0,0]);
 const lines=['M2RIG 3',[bones.length,weights.length,1].join(' ')];
 for(const b of bones)lines.push([b.parent,...b.pivot].join(' '));
 for(const weight of weights)lines.push(weight.join(' '));
 lines.push('M2_-1_0 '+combined/1000);
 let keyCount=0;
 for(const a of accepted)for(const track of a.clip.tracks){
  const keys=repeatTrack(track,a.period,combined);keyCount+=keys.length;
  lines.push(String(keys.length));for(const key of keys)lines.push(key.join(' '));
 }
 return {report,rig:{text:lines.join('\n')+'\n',platform:null,report:{version:1,boneCount:bones.length+1,sourceBoneCount:bones.length,vertexCount:weights.length,animationCount:1,clips:[{name:'M2_-1_0',duration:combined/1000}],keyCount,collision:'static-original-unmodified',wmoAmbient:true,rigProtocol:3}}};
}
module.exports={combineWmoRig};
