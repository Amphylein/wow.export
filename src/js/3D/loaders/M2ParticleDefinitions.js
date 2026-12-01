'use strict';
// M2 272/274, extended 492-byte particle record.
// Wire layout cross-checked against:
// https://github.com/sc2-arcade-watcher/WhiteoutLib/blob/libmodkit/docs/M2_FILE_FORMAT_SPECIFICATION.md
// https://skarndev.github.io/wowlib/python/m2/records/
// Keep raw source units, packed texture IDs, lifetime timestamps/alpha and
// versioned flags. This reader is not a particle renderer.
const STRIDE=492, MAX_EMITTERS=128, MAX_KEYS=4096, MAX_VALUES=32768;
function readParticleDefinitions(data,base,chunkSize,m2){
 const saved=data.offset,empty=(status,reason)=>({status,reason,records:[],errors:[]});
 if(![272,274].includes(m2.version))return empty('unsupported-version','Unknown extended particle record layout');
 if(!Number.isSafeInteger(chunkSize)||!Number.isSafeInteger(base)||saved<base||saved+48>base+chunkSize)return empty('unavailable','Truncated header');
 const min=saved-base+48;
 const seek=(ofs,bytes,allowHeader=false)=>{
  if(!Number.isSafeInteger(ofs)||!Number.isSafeInteger(bytes)||ofs<(allowHeader?0:min)||bytes<0||ofs+bytes>chunkSize)throw Error('M2 particle reference outside MD21');
  data.seek(base+ofs);
 };
 const u8=()=>data.readUInt8(),u16=()=>data.readUInt16LE(),u32=()=>data.readUInt32LE(),i16=()=>data.readInt16LE();
 const f32=()=>{const v=data.readFloatLE();if(!Number.isFinite(v))throw Error('Non-finite particle value');return v;};
 const arr=(n,fn)=>Array.from({length:n},fn);
 const ref=()=>({count:u32(),offset:u32()});
 try{
  seek(saved-base+40,8,true);
  const table=ref();
  if(!table.count)return {status:'decoded',stride:STRIDE,records:[],errors:[]};
  if(table.count>MAX_EMITTERS)return empty('limit','Too many particle emitters');
  seek(table.offset,table.count*STRIDE);
  const records=[],errors=[];
  for(let index=0;index<table.count;index++){
   let budget=MAX_VALUES;
   const at=table.offset+index*STRIDE;
   const read=(offset,fn)=>{seek(at+offset,1);return fn();};
   function array(r,size,fn,limit=MAX_KEYS){
    if(!r.count)return [];
    if(r.count>limit||r.count>budget)throw Error('Particle array exceeds decode budget');
    budget-=r.count;
    seek(r.offset,r.count*size);return arr(r.count,fn);
   }
   function stringAt(offset){
    const r=read(offset,ref);
    return Buffer.from(array(r,1,u8,1024)).toString('utf8').replace(/\0.*$/s,'');
   }
   function track(offset,size,fn){
    const header=read(offset,()=>({interpolation:u16(),globalSeq:u16(),times:ref(),values:ref()}));
    const ts=array(header.times,8,ref,512),vs=array(header.values,8,ref,512);
    if(ts.length!==vs.length)throw Error('Mismatched particle animation slot count');
    const slots=ts.map((t,slot)=>{
     const v=vs[slot];
     if(header.globalSeq===65535&&m2.animations?.[slot]&&(m2.animations[slot].flags&0x20)===0&&t.count)return {external:true,timestampRef:t,valueRef:v};
     const timestamps=array(t,4,u32);
     const values=array(v,size,fn);
     // Spline-valued tracks may store triples per key. Retain their raw
     // array and mark unsupported interpolation, rather than invent curves.
     if(header.interpolation<=1&&timestamps.length!==values.length)throw Error('Mismatched particle track keys');
     return {timestamps,values};
    });
    return {interpolation:header.interpolation,globalSeq:header.globalSeq,slots};
   }
   function life(offset,size,fn){
    const [times,values]=read(offset,()=>[ref(),ref()]);
    const timestamps=array(times,2,u16),dataValues=array(values,size,fn);
    if(timestamps.length!==dataValues.length)throw Error('Mismatched particle lifetime keys');
    return {timestamps,values:dataValues};
   }
   try{
    const r=read(0,()=>({id:u32(),flags:u32(),position:arr(3,f32),bone:u16(),texturePacked:u16()}));
    r.index=index;r.geometryModel=stringAt(24);r.childEmitterModel=stringAt(32);
    Object.assign(r,read(40,()=>({blend:u8(),emitterType:u8(),colorIndex:u16(),multiTexScaleRaw:arr(2,u8),priorityPlane:i16(),rows:u16(),columns:u16()})));
    r.tracks={};
    for(const [name,offset] of [['speed',52],['speedVariation',72],['verticalRange',92],['horizontalRange',112],['gravity',132],['lifespan',152],['rate',176],['areaWidth',200],['areaLength',220],['zSource',240]])r.tracks[name]=track(offset,4,f32);
    r.lifespanVariation=read(172,f32);r.rateVariation=read(196,f32);
    r.life={color:life(260,12,()=>arr(3,f32)),alphaRaw:life(276,2,u16),scale:life(292,8,()=>arr(2,f32)),headCellRaw:life(316,2,u16),tailCellRaw:life(332,2,u16)};
    r.scaleVariation=read(308,()=>arr(2,f32));
    Object.assign(r,read(348,()=>({tailLength:f32(),twinkleSpeed:f32(),twinklePercent:f32(),twinkleScale:arr(2,f32),inheritVelocityScale:f32(),drag:f32(),baseSpin:f32(),baseSpinVariation:f32(),spinSpeed:f32(),spinSpeedVariation:f32(),tumble:arr(6,f32),wind:arr(3,f32),windTime:f32(),follow:arr(4,f32)})));
    r.splinePoints=array(read(448,ref),12,()=>arr(3,f32));
    r.tracks.enabled=track(456,1,u8);
    r.multiTexScrollRaw=read(476,()=>arr(8,i16));
    records.push(r);
   }catch(e){errors.push({index,error:String(e.message||e)});}
  }
  return {status:errors.length?'partial':'decoded',stride:STRIDE,records,errors};
 }catch(e){return empty('invalid-reference',String(e.message||e));}
 finally{data.seek(saved);}
}
function particleSource(m2){
 const p=m2.metin2ParticleDefinitions;
 if(!p||(!m2.metin2EmitterHeaders?.particles&&!p.records.length&&!p.errors.length))return null;
 return {...p,sourceVersion:m2.version,textureFileDataIDs:(m2.textures||[]).map(t=>t.fileDataID??null),
  globalLoops:m2.globalLoops||[],animations:(m2.animations||[]).map(a=>({id:a.id,variationIndex:a.variationIndex,duration:a.duration,flags:a.flags})),
  coordinateSystem:'original M2 XYZ',runtimeSupport:'not-rendered'};
}
module.exports={readParticleDefinitions,particleSource};
