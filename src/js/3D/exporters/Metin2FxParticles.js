'use strict';
// Versioned first runtime subset: constant-rate plane emitters, screen-facing
// head particles, source lifetime color/alpha/size/atlas curves. No invented
// source data: unsupported emitters are individually reported.
const {doodadTransform}=require('./Metin2Doodads');
const finite=(x,lo,hi)=>Number.isFinite(x)&&x>=lo&&x<=hi;
function constant(source,r,name,fallback){
 const tr=r.tracks?.[name];
 if(!tr)throw Error('Missing '+name+' track');
 const ai=Math.max(0,source.animations?.findIndex(a=>a.id===0&&a.variationIndex===0)??0);
 const slot=tr.slots?.[tr.globalSeq===65535?ai:0];
 if(slot?.external)throw Error('External '+name+' track');
 const v=slot?.values||[];
 if(!v.length){if(fallback!==undefined)return fallback;throw Error('Empty '+name+' track');}
 if(!v.every(x=>Number.isFinite(x)&&x===v[0]))throw Error('Animated '+name+' track');
 return v[0];
}
function curve(r,name,width,convert,defaultValue){
 const track=r.life?.[name];
 if(!track?.timestamps?.length){if(defaultValue)return [[0,...defaultValue]];throw Error('Missing '+name+' curve');}
 if(track.timestamps.length>64||track.timestamps.length!==track.values.length)throw Error('Invalid '+name+' curve');
 const keys=[];
 const domain=track.timestamps.every(t=>t<=32767)?32767:65535;
 track.timestamps.forEach((time,i)=>{
  if(!Number.isInteger(time)||time<0||time>65535||(i&&time<track.timestamps[i-1]))throw Error('Invalid '+name+' time');
  const v=convert(track.values[i]);if(v.length!==width||!v.every(Number.isFinite))throw Error('Invalid '+name+' value');
  const key=[Math.round(time*65535/domain),...v];
  if(keys.length&&keys[keys.length-1][0]===key[0])keys[keys.length-1]=key;else keys.push(key);
 });
 return keys;
}
function collectParticles(metadata,originalMaterials,t){
 const byName=new Map(originalMaterials.map(m=>[m.name,m]));
 const records=[],skipped=[],extra=new Map();
 const instances=metadata.type==='WMO'?(metadata.doodadInstances||[]).map(d=>({source:metadata.sourceParticleModels?.[d.fileDataID],id:d.fileDataID,index:d.instanceIndex,placement:d})):
 [{source:metadata.sourceParticles,id:metadata.fileDataID,index:0}];
 for(const d of instances){
  if(!d.source)continue;
  for(const err of d.source.errors||[])skipped.push({model:d.id,instance:d.index,emitter:err.index,reason:err.error});
  if(d.source.status!=='decoded'&&d.source.status!=='partial')skipped.push({model:d.id,instance:d.index,reason:d.source.reason||d.source.status});
  for(const r of d.source.records||[]){
   try{
    if(records.length>=256)throw Error('Runtime emitter limit');
    if(![1,2].includes(r.emitterType)||r.geometryModel||r.childEmitterModel||r.colorIndex||r.splinePoints?.length)throw Error('Not a simple plane emitter');
    // Keep ordinary static placement/follow flags; reject modes that require
    // different geometry, compressed vectors, burst or multi-texture logic.
    if(r.flags&(0x4|0x80|0x400|0x1000|0x2000|0x8000|0x40000|0x1000000|0x8000000|0x80000000))throw Error('Unsupported particle flags 0x'+(r.flags>>>0).toString(16));
    if(r.wind?.some(x=>x!==0)||((r.flags&0x40)&&r.inheritVelocityScale!==0))throw Error('Wind or inherited velocity');
    const twinkle=r.twinkleScale??[1,1],twinklePercent=r.twinklePercent??1;
    if(!finite(r.twinkleSpeed,0,1000)||!finite(twinklePercent,0,1)||twinkle.length!==2||!twinkle.every(x=>finite(x,0,10))||twinkle[0]>twinkle[1])throw Error('Invalid twinkle');
    if(![1,2,3,4].includes(r.blend))throw Error('Unsupported particle blend '+r.blend);
    if(!Number.isInteger(r.rows)||!Number.isInteger(r.columns)||r.rows<1||r.columns<1||r.rows*r.columns>1024)throw Error('Invalid atlas');
    const multi=!!(r.flags&0x10000000);
    if(!multi&&(r.flags&0x60000000))throw Error('Multi texture modifier without multi texture');
    if(multi&&r.multiTexScrollRaw?.some(x=>x!==0))throw Error('Animated multi-texture scroll not supported');
    const indices=multi?[r.texturePacked&31,(r.texturePacked>>>5)&31,(r.texturePacked>>>10)&31]:[r.texturePacked];
    const layers=indices.map(index=>{
     const texID=d.source.textureFileDataIDs?.[index],name=(metadata.type==='WMO'?'doodad_'+d.id+'_':'')+'mat_'+texID;
     const material=byName.get(name);
     if(!Number.isSafeInteger(texID)||texID<=0||!material)throw Error('Particle texture not exported: '+texID);
     return material;
    });
    const name=layers[0].name,layerScale=multi?(r.multiTexScaleRaw||[]).map(x=>x/32):[1,1];
    if(layerScale.length!==2||!layerScale.every(x=>finite(x,.03125,8)))throw Error('Invalid multi texture scale');
    const get=(name,def)=>constant(d.source,r,name,def);
    const rate=get('rate'),life=get('lifespan'),speed=get('speed',0),variation=get('speedVariation',0),
      width=get('areaWidth',0),length=get('areaLength',0),vertical=get('verticalRange',0),horizontal=get('horizontalRange',0),gravity=get('gravity',0);
    if(get('enabled',1)===0)throw Error('Disabled emitter');
    if(!Array.isArray(r.scaleVariation)||r.scaleVariation.length!==2||!r.scaleVariation.every(x=>finite(x,0,10)))throw Error('Invalid size variation');
    const zSource=get('zSource',0);
    if(!finite(zSource,0,10000))throw Error('Invalid Z source');
    if((r.flags&0x800000)&&gravity!==0)throw Error('Nonzero compressed gravity unsupported');
    if(!finite(rate,.001,2000)||!finite(life,.005,60)||!finite(speed,0,10000)||!finite(variation,0,1)||!finite(width,0,10000)||!finite(length,0,10000)||!finite(vertical,0,Math.PI+.001)||!finite(horizontal,0,Math.PI*2+.001)||!finite(gravity,-10000,10000))throw Error('Particle parameter out of range');
    if(!finite(r.lifespanVariation,0,life)||!finite(r.rateVariation,0,1)||!finite(r.drag,0,1000))throw Error('Invalid variation or drag');
    const scale=t.scale*(d.placement?.scale??1);
    if(!finite(scale,.00001,1e6))throw Error('Invalid emitter scale');
    const local=d.placement?doodadTransform(d.placement):{point:(...v)=>v,normal:(...v)=>v};
    // Original raw WoW XYZ -> viewer basis -> doodad -> target profile.
    // The exported static geometry is rest pose; source bone matrices are
    // identity in this subset, not animated/attached model transforms.
    const point=v=>t.point(...local.point(v[0],v[2],-v[1]));
    const direction=v=>t.normal(...local.normal(v[0],v[2],-v[1]));
    const pos=point(r.position),right=direction([1,0,0]),forward=direction([0,1,0]),up=direction([0,0,1]);
    const rgb=curve(r,'color',3,v=>{if(!Array.isArray(v)||v.length!==3||!v.every(x=>finite(x,-.0001,255.0001)))throw Error('Invalid RGB');return v.map(x=>Math.max(0,Math.min(1,x/255)));},[1,1,1]);
    const alpha=curve(r,'alphaRaw',1,v=>{if(!finite(v,0,32767))throw Error('Invalid opacity');return [v/32767];},[1]);
    const size=curve(r,'scale',2,v=>{if(!Array.isArray(v)||v.length!==2||!v.every(x=>finite(x,0,10000)))throw Error('Invalid size');return v.map(x=>x*scale);});
    const cell=curve(r,'headCellRaw',1,v=>{if(!Number.isInteger(v)||v<0||v>r.rows*r.columns)throw Error('Invalid atlas cell');return [v];},[0]);
    const params=[...pos,...right,...forward,...up,rate,life,r.lifespanVariation,rate*r.rateVariation,speed*scale,variation,width*scale,length*scale,vertical,horizontal,gravity*scale,r.drag,r.baseSpin,r.baseSpinVariation,r.spinSpeed,r.spinSpeedVariation,...r.scaleVariation,r.rows,r.columns,r.blend,r.flags>>>0];
    if(!params.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e10)||size.some(k=>k[1]>1e9||k[2]>1e9))throw Error('Nonfinite or excessive transformed emitter');
    const curves=[rgb,alpha,size,cell].flatMap(keys=>[keys.length,...keys.flat()]);
    records.push({name,names:layers.map(m=>m.name),params,curves,extended:[r.emitterType,r.twinkleSpeed,twinklePercent,...twinkle,zSource*scale,...layerScale],model:d.id,instance:d.index,emitter:r.index});
    for(const material of layers)extra.set(material.name,material);
   }catch(err){skipped.push({model:d.id,instance:d.index,emitter:r.index,reason:err.message});}
  }
 }
 return {records,extra:[...extra.values()],report:{version:2,embedded:records.length,multiTexture:records.filter(r=>r.names.length===3).length,spherical:records.filter(r=>r.extended[0]===2).length,skipped,limitations:['Static rest pose, constant-rate plane/sphere head particles; twinkle, Z source and static multi-texture supported experimentally','Multi-texture fixed-function approximation, no animated scroll, ribbons, model particles or moving-bone emitters']}};
}
function encodeParticles(records,materials){
 const byName=new Map(materials.map(m=>[m.name,m]));
 const extended=records.some(r=>r.extended);
 const parts=[extended?2:1,records.length];
 for(const r of records){
  const paths=(r.names||[r.name]).map(name=>{
   const path=byName.get(name)?.gr2Texture;
   if(!path||!path.toLowerCase().endsWith('.dds')||/[\r\n\t\0]/.test(path))throw Error('Missing particle DDS: '+name);
   return JSON.stringify(path);
  });
  if(extended)parts.push(paths.length,...paths,...(r.extended||[1,0,1,1,1,0,1,1]));
  else parts.push(paths[0]);
  parts.push(...r.params,...r.curves);
 }
 const payload=parts.join(' ');if(payload.length>1024*1024)throw Error('Particle payload too large');
 return payload;
}
module.exports={collectParticles,encodeParticles};
