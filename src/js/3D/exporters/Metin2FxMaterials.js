'use strict';
// Canonical blend IDs match GLContext.BlendMode, not the raw M2 enum.
// Flags: unlit=1, two-sided=2, no-depth-test=4, no-depth-write=8.
const {encodeUV}=require('./Metin2FxUV');
const {encodeColor}=require('./Metin2FxColor');
const M2_BLEND=[0,1,2,10,3,4,5,13];
const SUPPORTED=new Set([0,1,2,3,4,5,6,7,8,9,10,12,13]);
function m2Material(m2,unit){
 const mat=unit&&m2.materials?.[unit.materialIndex];
 if(!mat)return null;
 const f=mat.flags||0;
 const out={mode:M2_BLEND[mat.blendingMode]??mat.blendingMode,flags:(f&1?1:0)|(f&4?2:0)|(f&8?4:0)|(f&16?8:0),source:'M2'};
 const uv=encodeUV(m2,unit);
 if(uv.timeline)out.uv=uv.timeline;
 if(uv.warnings.length)out.uvWarnings=uv.warnings;
 const color=encodeColor(m2,unit);
 if(color.timeline)out.color=color.timeline;
 if(color.warnings.length)out.colorWarnings=color.warnings;
 return out;
}
function wmoMaterial(mat){
 if(!mat)return null;
 const f=mat.flags||0;
 return {mode:mat.blendMode??0,flags:(f&1?1:0)|(f&4?2:0),source:'WMO'};
}
// A texture can be used with different blend modes; clone by material state.
function bindMaterials(obj,materials,{animateUV=false,animateColor=false}={}){
 const list=(materials||[]).slice(),byName=new Map();
 for(const m of list){const old=byName.get(m.name);if(old&&old.file!==m.file)throw new Error('Conflicting source material name: '+m.name);byName.set(m.name,m);}
 const aliases=new Map(),warnings=[],counts={};
 let animatedUV=0,animatedColor=0,billboardMeshes=0;
 const meshes=obj.meshes.map(mesh=>{
  const sourceFx=mesh.metin2Fx;
  const fx=sourceFx?{...sourceFx,uv:animateUV?sourceFx.uv:'',color:animateColor?sourceFx.color:''}:null;
  if(!fx)return mesh;
  for(const w of fx.uvWarnings||[])warnings.push(w+' on '+mesh.name);
  for(const w of fx.colorWarnings||[])warnings.push(w+' on '+mesh.name);
  if(!fx.mode&&!fx.flags&&!fx.uv&&!fx.color&&!fx.billboard)return mesh;
  if(!SUPPORTED.has(fx.mode)){warnings.push('Unsupported '+fx.source+' blend '+fx.mode+' on '+mesh.name);return mesh;}
  const base=byName.get(mesh.matName);
  if(!base){warnings.push('Missing FX texture on '+mesh.name);return mesh;}
  const key=JSON.stringify([mesh.matName,fx.mode,fx.flags,fx.uv||'',fx.color||'',fx.billboard||'']);
  let name=aliases.get(key);
  if(!name){
   let id=aliases.size;do{name='m2fx_'+id+++'_'+base.name;}while(byName.has(name));
   const entry={...base,name,fxMode:fx.mode,fxFlags:fx.flags,fxUV:fx.uv||'',fxColor:fx.color||'',fxBillboard:fx.billboard||''};
   byName.set(name,entry);list.push(entry);aliases.set(key,name);
  }
  counts[fx.mode]=(counts[fx.mode]||0)+1;
  if(fx.uv)animatedUV++;
  if(fx.color)animatedColor++;
  if(fx.billboard)billboardMeshes++;
  return {...mesh,matName:name};
 });
 const used=new Set(meshes.map(m=>m.matName));
 return {obj:{...obj,meshes},materials:list.filter(m=>used.has(m.name)),report:{version:1,meshCounts:counts,animatedUV,animatedColor,billboardMeshes,warnings}};
}
module.exports={m2Material,wmoMaterial,bindMaterials};
