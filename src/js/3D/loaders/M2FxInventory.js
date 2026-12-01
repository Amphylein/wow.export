'use strict';
// M2 header arrays following attachment lookup: events, lights, cameras,
// camera lookup, ribbon emitters, particle emitters. Count only; do not
// guess at version-dependent emitter record layouts or synthesize effects.
function readEmitterHeaders(data,base,chunkSize){
 const offset=data.offset;
 if(!Number.isSafeInteger(chunkSize)||!Number.isSafeInteger(base)||offset<base||offset+48>base+chunkSize)return {status:'unavailable',ribbons:null,particles:null};
 try{
  data.move(32);
  const read=()=>{
   const count=data.readUInt32LE(),ofs=data.readUInt32LE();
   if(count===0)return 0;
   // At least one byte per item, inside this MD21 chunk, beyond header.
   return ofs>=offset-base+48&&ofs<chunkSize&&count<=chunkSize-ofs?count:null;
  };
  const ribbons=read(),particles=read();
  return {status:ribbons===null||particles===null?'invalid-reference':'header-only',ribbons,particles};
 }catch{
  // Inventory is optional. A truncated read must never break the static importer.
  return {status:'unavailable',ribbons:null,particles:null};
 }finally{data.seek(offset);}
}
function summarizeM2Fx(m2){
 const bones=m2.bones||[];
 const billboardBones=[];
 for(let i=0;i<bones.length;i++){
  const flags=(bones[i].flags||0)&0x78;
  if(flags)billboardBones.push({boneIndex:i,flags,parentBone:bones[i].parentBone});
 }
 return {sourceVersion:m2.version??null,emitters:m2.metin2EmitterHeaders||{status:'unavailable',ribbons:null,particles:null},billboardBones,
  boneCount:bones.length,animationCount:m2.animations?.length??0,
  particleDecode:m2.metin2ParticleDefinitions?{status:m2.metin2ParticleDefinitions.status,decoded:m2.metin2ParticleDefinitions.records.length,errors:m2.metin2ParticleDefinitions.errors}:null,
  // This is a source inventory, not a claim that any emitter or billboard was exported.
  runtimeSupport:'material-only'};
}
module.exports={readEmitterHeaders,summarizeM2Fx};
