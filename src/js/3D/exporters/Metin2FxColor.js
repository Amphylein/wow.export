'use strict';
// M2 color, alpha and texture-weight tracks. Each keeps its own loop duration.
// Version 1: three tracks, duration-ms/interpolation/count, then t,r,g,b,a.
// Color values are linear RGB; scalar source alpha/weights are signed fixed-point.
function encodeColor(m2,unit){
 const color=m2.colors?.[unit?.colorIndex];
 const weight=m2.textureWeights?.[m2.transparencyLookup?.[unit?.textureWeightComboIndex]];
 const idle=m2.animations?.findIndex(a=>a.id===0&&a.variationIndex===0)??-1;
 const ai=idle>=0?idle:0,parts=[1],warnings=[];
 let has=false;
 for(const [name,tr,scalar] of [['color',color?.color,false],['opacity',color?.alpha,true],['texture weight',weight,true]]){
  const empty=()=>parts.push(0,0,0);
  if(!tr?.timestamps?.length){empty();continue;}
  const global=Number.isInteger(tr.globalSeq)&&tr.globalSeq>=0&&tr.globalSeq<(m2.globalLoops?.length||0);
  const slot=global?0:(ai<tr.timestamps.length?ai:0);
  const times=tr.timestamps[slot],values=tr.values?.[slot];
  if(!times?.length){empty();continue;}
  const duration=global?m2.globalLoops[tr.globalSeq]:(m2.animations?.[ai]?.duration??(times.length===1&&times[0]===0?0:undefined));
  let valid=Number.isSafeInteger(duration)&&duration>=0&&duration<=86400000&&times.length<=512&&values?.length===times.length&&(tr.interpolation===0||tr.interpolation===1);
  const keys=[];
  if(valid)for(let i=0;i<times.length;i++){
   const t=times[i],v=values[i];
   if(!Number.isSafeInteger(t)||t<0||t>duration||(i&&t<=times[i-1])){valid=false;break;}
   if(scalar){
    if(!Number.isInteger(v)||v<0||v>32767){valid=false;break;}
    keys.push(t,Math.fround(v/32768),1,1,1);
   }else{
    if(v?.length!==3||!Array.from(v).every(x=>Number.isFinite(x)&&x>=0&&x<=1)){valid=false;break;}
    keys.push(t,...Array.from(v,Math.fround),1);
   }
  }
  if(!valid){warnings.push('Unsupported or unloaded '+name+' track');empty();continue;}
  has=true;parts.push(duration,tr.interpolation,times.length,...keys);
 }
 return {timeline:has?parts.join(' '):'',warnings};
}
module.exports={encodeColor};
