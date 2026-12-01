'use strict';
// Preserve independent source loop durations; no resampling or LCM explosion.
// Format: version, then translation/rotation/scale tracks; each track is
// duration-ms, interpolation (0 step/1 linear), key count, then t,x,y,z,w.
// Only source tracks actually loaded by wow.export are exported.
function encodeUV(m2,unit){
 const tt=m2.textureTransforms?.[m2.textureTransformsLookup?.[unit?.textureTransformComboIndex]];
 if(!tt)return {timeline:'',warnings:[]};
 const idle=m2.animations?.findIndex(a=>a.id===0&&a.variationIndex===0)??-1;
 const ai=idle>=0?idle:0,warnings=[],parts=[1];
 let has=false;
 for(const [name,width] of [['translation',3],['rotation',4],['scaling',3]]){
  const tr=tt[name];
  const empty=()=>parts.push(0,0,0);
  if(!tr?.timestamps?.length){empty();continue;}
  const global=Number.isInteger(tr.globalSeq)&&tr.globalSeq>=0&&tr.globalSeq<(m2.globalLoops?.length||0);
  const slot=global?0:(ai<tr.timestamps.length?ai:0);
  const times=tr.timestamps[slot],values=tr.values?.[slot];
  if(!times?.length){empty();continue;}
  const duration=global?m2.globalLoops[tr.globalSeq]:m2.animations?.[ai]?.duration;
  let valid=Number.isSafeInteger(duration)&&duration>=0&&duration<=86400000&&times.length<=512&&values?.length===times.length&&(tr.interpolation===0||tr.interpolation===1);
  const keys=[];
  if(valid)for(let i=0;i<times.length;i++){
   const t=times[i],v=values[i];
   if(!Number.isSafeInteger(t)||t<0||t>duration||(i&&t<=times[i-1])||v?.length!==width||!Array.from(v).every(x=>Number.isFinite(x)&&Math.abs(x)<=1000000)){valid=false;break;}
   let vv=Array.from(v,Math.fround);
   if(name==='rotation'){
    const n=Math.hypot(...vv);if(n<1e-8){valid=false;break;}vv=vv.map(x=>Math.fround(x/n));
   }else vv.push(0);
   keys.push(t,...vv);
  }
  if(!valid){warnings.push('Unsupported or unloaded UV '+name+' track');empty();continue;}
  has=true;parts.push(duration,tr.interpolation,times.length,...keys);
 }
 return {timeline:has?parts.join(' '):'',warnings};
}
module.exports={encodeUV};
