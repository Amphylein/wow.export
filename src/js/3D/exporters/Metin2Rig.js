'use strict';
// M2 loader already converts all bone vectors/quaternions into viewer XYZ.
// The profile transform is a proper rotation and uniform centimetre scale.
// Export a bounded intermediate rig in the exact compacted OBJ vertex order.
// No unsupported animation is silently substituted by a static clip.
const MAX_BONES=255,MAX_VERTICES=1000000,MAX_CLIPS=128,MAX_KEYS=2000000;
const identity=[0,0,0,1],one=[1,1,1],zero=[0,0,0];
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
function vector(v,n){
 if(v?.length!==n||!Array.from(v).every(x=>Number.isFinite(x)&&Math.abs(x)<=1e8))throw Error('Invalid bone vector');
 return Array.from(v);
}
function quaternion(v){
 v=vector(v,4);const n=Math.hypot(...v);
 if(n<1e-8)throw Error('Zero bone quaternion');
 return v.map(x=>x/n);
}
function globalTrack(track){
 return Number.isInteger(track?.globalSeq)&&track.globalSeq>=0&&track.globalSeq!==65535;
}
function prepareTrack(track,index,width,defaultValue,duration,m2){
 const global=globalTrack(track);
 const slot=global?0:index;
 if(slot<0)return {times:[],values:[],events:[],fallback:defaultValue};
 const times=Array.from(track?.timestamps?.[slot]||[]),values=Array.from(track?.values?.[slot]||[]);
 const expectedTimes=track?.timestampOffsets?.[slot]?.count,expectedValues=track?.valueOffsets?.[slot]?.count;
 if((expectedTimes!==undefined&&expectedTimes!==times.length)||(expectedValues!==undefined&&expectedValues!==values.length))throw Error('Unloaded source track offsets');
 if(!times.length&&!values.length)return {times:[],values:[],events:[],fallback:defaultValue};
 if(times.length!==values.length||times.length>65536)throw Error('Unloaded or invalid bone track');
 if(![0,1].includes(track.interpolation))throw Error('Spline bone track not yet supported');
 const normalized=values.map(v=>width===4?quaternion(v):vector(v,width));
 const period=global?m2.globalLoops?.[track.globalSeq]:0;
 if(global&&(!Number.isInteger(period)||period<=0||period>600000))throw Error('Invalid global sequence duration');
 if(times.some((t,i)=>!Number.isSafeInteger(t)||t<0||t>(global?period:duration)||(i&&t<=times[i-1])))throw Error('Invalid bone key time');
 const varying=normalized.some(v=>v.some((x,i)=>Math.abs(x-normalized[0][i])>1e-7));
 if(!varying)return {times:[0],values:[normalized[0]],events:[0],fallback:defaultValue};
 const events=new Set(),step=track.interpolation===0;
 const add=t=>{if(t>=0&&t<=duration){events.add(t);if(events.size>MAX_KEYS)throw Error('Global sequence key budget');}};
 // A single degree-1 native curve stores all channels. Discrete source
 // transitions are represented by a one-millisecond ramp, not by a
 // fabricated long interpolation. Repeated global cycles use the same rule.
 for(let start=0;start<=duration;start+=period||duration+1){
  for(const time of times){if(step&&time>0)add(start+time-1);add(start+time);}
  if(period&&start>0){add(start-1);add(start);}
 }
 return {times,values:normalized,events:[...events],fallback:defaultValue,period,step,varying};
}
function globalLoopDuration(m2){
 const gcd=(a,b)=>b?gcd(b,a%b):a;
 let duration=0;
 for(const bone of m2.bones||[])for(const tr of [bone.translation,bone.rotation,bone.scale]){
  if(!globalTrack(tr)||!(tr.timestamps?.[0]?.length>1))continue;
  const period=m2.globalLoops?.[tr.globalSeq];
  if(!Number.isSafeInteger(period)||period<=0||period>600000)throw Error('Invalid ambient global period');
  duration=duration?duration/gcd(duration,period)*period:period;
  if(duration>600000)throw Error('Combined global loop exceeds 600 seconds');
 }
 return duration;
}
function sample(track,time,quat=false){
 const {times,values,fallback}=track;if(!times.length)return fallback;
 if(track.period)time%=track.period;
 if(time<=times[0])return values[0];if(time>=times[times.length-1])return values[values.length-1];
 let lo=0,hi=times.length-1;while(hi-lo>1){const mid=(lo+hi)>>1;if(times[mid]<=time)lo=mid;else hi=mid;}
 if(track.step)return values[lo];
 const f=(time-times[lo])/(times[hi]-times[lo]),a=values[lo],b=values[hi];
 if(!quat)return a.map((v,i)=>v+(b[i]-v)*f);
 let dot=a.reduce((s,v,i)=>s+v*b[i],0),sign=dot<0?-1:1;dot=Math.min(1,Math.abs(dot));
 if(dot>.9995)return quaternion(a.map((x,i)=>x+(b[i]*sign-x)*f));
 const angle=Math.acos(dot),den=Math.sin(angle);
 return quaternion(a.map((x,i)=>(x*Math.sin((1-f)*angle)+b[i]*sign*Math.sin(f*angle))/den));
}
// Load only the original animation slots that can be bound to this hierarchy.
// Avoid the loader's unbounded alias walk: aliases are resolved here first.
function resolveSlot(m2,index){
 const seen=new Set();
 while(true){
  if(!Number.isInteger(index)||index<0||index>=m2.animations.length||seen.has(index))throw Error('Invalid animation alias chain');
  seen.add(index);const a=m2.animations[index];
  if(!(a.flags&0x40))return index;
  index=a.aliasNext;
 }
}
async function loadRigAnimations(m2,cancel=()=>{},options={}){
 if(m2.skeletonFileID>0)return;
 const visited=new Set(),failed=new Set();
 for(let i=0;i<(m2.animations?.length||0);i++){
  cancel();let index;
  if(options.ambientOnly&&(m2.animations[i].id!==0||m2.animations[i].variationIndex!==0))continue;
  try{index=resolveSlot(m2,i);}catch{continue;}
  if(visited.has(index))continue;visited.add(index);
  if(m2.animations[index].flags&0x20)continue;
  if(visited.size>MAX_CLIPS){failed.add(index);continue;}
  try{if(!await m2.loadAnimsForIndex(index))failed.add(index);}catch{failed.add(index);}
 }
 // The upstream loader may cache a buffer even when patching a track failed.
 // Track-level count checks below still reject truncated or unloaded slots.
 m2.metin2RigFailedExternal=failed;
}
// Resolve the exact source hierarchy without replacing the original M2 used by
// materials, skin/geosets, collision or source metadata. A direct SKEL has its
// own sequence table and ANIM offsets. Never apply the M2 slot index to it.
async function resolveRigSource(m2,cancel=()=>{},options={}){
 cancel();
 const id=m2.skeletonFileID;
 if(!id){await loadRigAnimations(m2,cancel,options);cancel();return m2;}
 if(!Number.isSafeInteger(id)||id<1||id>0xffffffff)throw Error('Invalid external SKEL file ID');
 const load=options.loadSkeleton||async function(fileID){
  const SKELLoader=require('../loaders/SKELLoader');
  const core=require('../../core');
  const skel=new SKELLoader(await core.view.casc.getFile(fileID));
  await skel.load();return skel;
 };
 const skel=await load(id);cancel();
 if(!skel)throw Error('External SKEL not available: '+id);
 if(skel.parent_skel_file_id>0)throw Error('Inherited SKEL hierarchy not supported yet: '+id+' -> '+skel.parent_skel_file_id);
 if(!Array.isArray(skel.bones)||!skel.bones.length||skel.bones.length>MAX_BONES)throw Error('Invalid external SKEL bone hierarchy');
 if(!Array.isArray(skel.animations))throw Error('External SKEL missing sequence table');
 await loadRigAnimations(skel,cancel,options);cancel();
 return Object.assign(Object.create(m2),{
  skeletonFileID:0,metin2RigSkeletonFileID:id,bones:skel.bones,animations:skel.animations,
  globalLoops:skel.globalLoops||[],animFiles:skel.animFiles,metin2RigFailedExternal:skel.metin2RigFailedExternal
 });
}
function makeRig(m2,indices,t,options={}){
 if(m2.skeletonFileID>0)throw Error('External SKEL hierarchy not supported by native rig exporter yet');
 if(!m2.bones?.length||m2.bones.length>MAX_BONES)throw Error('Native rig needs 1..255 original bones');
 const bones=m2.bones.map((b,i)=>{
  if(!Number.isInteger(b.parentBone)||b.parentBone<-1||b.parentBone>=i)throw Error('Bone hierarchy must be parent-first');
  return {parent:b.parentBone+1,pivot:t.point(...vector(b.pivot,3)),flags:b.flags||0};
 });
 // Synthetic root is identity; source indices are shifted by 1. Retain all
 // source bones, including unweighted parents, to keep the source ID stable.
 const used=Array.from(new Set(indices)).sort((a,b)=>a-b);
 if(!used.length||used.length>MAX_VERTICES)throw Error('Invalid native rig vertex count');
 const weights=used.map(i=>{
  const w=[],ids=[];
  for(let k=0;k<4;k++){
   const weight=m2.boneWeights?.[4*i+k],id=m2.boneIndices?.[4*i+k];
   if(!Number.isInteger(weight)||weight<0||weight>255||!Number.isInteger(id)||id<0||(weight&&id>=bones.length))throw Error('Invalid source bone weight/index');
   w.push(weight);ids.push(weight?id+1:0);
  }
  const total=w.reduce((x,y)=>x+y,0);
  if(!total)return [255,0,0,0,0,0,0,0];
  if(total!==255)throw Error('Source weights do not sum to 255');
  for(let k=0;k<4;k++)if(w[k])for(let b=ids[k];b>0;b=bones[b-1].parent)
   if(bones[b-1].flags&0x78)throw Error('Skinned billboard hierarchy requires the later bone-FX runtime');
  return [...w,...ids];
 });
 const axes=[t.normal(1,0,0),t.normal(0,1,0),t.normal(0,0,1)];
 const scaleMatrix=s=>Array.from({length:9},(_,i)=>axes.reduce((sum,a,k)=>sum+a[i/3|0]*s[k]*a[i%3],0));
 const clips=[],skipped=[];let keyCount=0;
 const candidates=(m2.animations||[]).map((a,ai)=>({a,ai})).filter(({a})=>!options.ambientOnly||(a.id===0&&a.variationIndex===0));
 try{const duration=globalLoopDuration(m2);if(duration)candidates.push({ai:-1,a:{id:-1,variationIndex:0,duration,flags:0x20}});}catch(err){skipped.push({name:'M2_-1_0',reason:err.message});}
 for(const {a,ai} of candidates){
  const name='M2_'+a.id+'_'+a.variationIndex;
  try{
   if(clips.length>=MAX_CLIPS)throw Error('Clip limit');
   const slot=ai<0?-1:resolveSlot(m2,ai),original=slot<0?a:m2.animations[slot];
   if(original.duration!==a.duration)throw Error('Alias duration differs from original clip');
   if(!(original.flags&0x20)&&(!m2.animFiles?.has(slot)||m2.metin2RigFailedExternal?.has(slot)))throw Error('External ANIM not loaded');
   if(!Number.isInteger(a.duration)||a.duration<=0||a.duration>600000||!Number.isInteger(a.id)||!Number.isInteger(a.variationIndex))throw Error('Invalid clip metadata');
   if(clips.some(c=>c.name===name))throw Error('Duplicate clip name');
   let clipKeys=0;
   const tracks=bones.map((b,i)=>{
    const source=m2.bones[i];
    const tr=prepareTrack(source.translation,slot,3,zero,a.duration,m2);
    const ro=prepareTrack(source.rotation,slot,4,identity,a.duration,m2);
    const sc=prepareTrack(source.scale,slot,3,one,a.duration,m2);
    // Additional rotation samples bound the difference between WoW SLERP
    // and the native piecewise-linear quaternion curve.
    const extra=[];
    if(ro.varying&&!ro.step)for(let start=0;start<=a.duration;start+=ro.period||a.duration+1)for(let k=1;k<ro.times.length;k++){
     const first=start+ro.times[k-1],last=Math.min(a.duration,start+ro.times[k]);
     const dot=Math.abs(ro.values[k-1].reduce((s,v,j)=>s+v*ro.values[k][j],0));
     if(dot<.9995)for(let ms=first+33;ms<last;ms+=33){extra.push(ms);if(extra.length+keyCount+clipKeys>MAX_KEYS)throw Error('Animation sampling budget');}
    }
    const times=[...new Set([0,a.duration,...tr.events,...ro.events,...sc.events,...extra])].sort((a,b)=>a-b);
    clipKeys+=times.length;if(keyCount+clipKeys>MAX_KEYS)throw Error('Animation key budget');
    const rest=sub(b.pivot,b.parent?bones[b.parent-1].pivot:zero);
    let previous=null;
    return times.map(ms=>{
     const position=t.normal(...sample(tr,ms)).map((v,k)=>rest[k]+v*t.scale);
     const rotation=sample(ro,ms,true),q=[...t.normal(...rotation.slice(0,3)),rotation[3]];
     if(previous&&q.reduce((s,v,i)=>s+v*previous[i],0)<0)for(let k=0;k<4;k++)q[k]*=-1;
     previous=q;
     const scaling=sample(sc,ms);if(scaling.some(v=>v<=0||v>10000))throw Error('Nonpositive or excessive bone scale');
     return [ms/1000,...position,...q,...scaleMatrix(scaling)];
    });
   });
   keyCount+=clipKeys;clips.push({name,duration:a.duration/1000,tracks});
  }catch(err){skipped.push({name,reason:err.message});}
 }
 if(!clips.length)throw Error('No supported native bone animation: '+JSON.stringify(skipped.slice(0,8)));
 // Prefer idle as clip zero, then retain source order.
 const rank=c=>c.name==='M2_0_0'?0:c.name==='M2_-1_0'?1:2;
 clips.sort((a,b)=>rank(a)-rank(b));
 let platform=null;
 if(options.platform){
  platform=require('./Metin2Platform').planPlatform(m2,bones,clips,used,options.platform);
  // Existing CArea plays clip zero. Keep the physics motion and visible
  // default clip in lockstep for explicitly opted-in platform assets.
  const at=clips.findIndex(c=>c.name===platform.manifest.clipName);
  clips.unshift(...clips.splice(at,1));
 }
 const lines=[platform?'M2RIG 2':'M2RIG 1',bones.length+' '+weights.length+' '+clips.length];
 for(const b of bones)lines.push([b.parent,...b.pivot].join(' '));
 for(const v of weights)lines.push(v.join(' '));
 for(const c of clips){
  lines.push(c.name+' '+c.duration);
  for(const keys of c.tracks){lines.push(String(keys.length));for(const key of keys)lines.push(key.join(' '));}
 }
 if(platform){
  const m=platform.manifest,files=options.platform.emitCollision!==false;
  const flags=files?2|(m.staticTriangleCount?1:0):0;
  m.collisionFlags=flags;
  lines.push(['M2PLATFORM',1,m.sourceBoneIndex,m.durationSeconds,m.staticTriangleCount,m.platformTriangleCount,flags,m.translationKeysCm.length].join(' '));
  for(const key of m.translationKeysCm)lines.push(key.join(' '));
 }
 return {text:lines.join('\n')+'\n',platform,...(options.structured?{data:{bones,weights,clips,used}}:{}),report:{version:1,boneCount:bones.length+1,sourceBoneCount:bones.length,sourceSkeletonFileID:m2.metin2RigSkeletonFileID??null,vertexCount:weights.length,animationCount:clips.length,clips:clips.map(({name,duration})=>({name,duration})),skipped,keyCount,globalSequencePolicy:'sampled within each clip; ambient M2_-1_0 uses bounded common period',stepPolicy:'one-millisecond transition approximation',collision:platform?'explicit-static-and-kinematic-split':'static-rest-pose'}};
}
module.exports={makeRig,resolveSlot,loadRigAnimations,resolveRigSource};
