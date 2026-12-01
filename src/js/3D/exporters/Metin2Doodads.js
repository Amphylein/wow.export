/*!
 wow.export extension - static WMO doodad baking
 License: MIT (see repository LICENSE)
 */
'use strict';
const {checkMesh,m2Collision}=require('./Metin2Export');

// MODD stores raw WoW coordinates; M2 vertices already use the viewer basis.
function doodadTransform(d){
 if(!d.position||d.position.length!==3||!d.rotation||d.rotation.length!==4||
    ![...d.position,...d.rotation,d.scale].every(Number.isFinite)||d.scale<=0)
  throw new Error('Invalid doodad transform');
 const p=[d.position[0],d.position[2],-d.position[1]];
 let [x,y,z,w]=[d.rotation[0],d.rotation[2],-d.rotation[1],d.rotation[3]];
 const length=Math.hypot(x,y,z,w);
 if(length<1e-8||Math.abs(length-1)>0.01)throw new Error('Invalid doodad quaternion');
 x/=length;y/=length;z/=length;w/=length;
 function rotate(a,b,c){
  const u=2*(y*c-z*b),v=2*(z*a-x*c),t=2*(x*b-y*a);
  return [a+w*u+y*t-z*v,b+w*v+z*u-x*t,c+w*t+x*v-y*u];
 }
 const point=(a,b,c)=>rotate(a,b,c).map((v,i)=>v*d.scale+p[i]);
 return {point,normal:rotate};
}

function transformedArray(array,fn){
 if(!array||array.length%3)throw new Error('Malformed doodad vertex array');
 const out=[];
 for(let i=0;i<array.length;i+=3){
  const p=fn(array[i],array[i+1],array[i+2]);
  if(p.some(v=>!Number.isFinite(v)))throw new Error('Non-finite transformed doodad');
  out.push(...p);
 }
 return out;
}

function selectedInstances(root,mask,groups){
 const chosen=new Set();
 const sets=root.doodadSets||[];
 for(let i=0;i<sets.length;i++){
  if(!mask?.[i]?.checked)continue;
  const {firstInstanceIndex,doodadCount}=sets[i];
  if(!Number.isSafeInteger(firstInstanceIndex)||!Number.isSafeInteger(doodadCount)||firstInstanceIndex<0||doodadCount<0||firstInstanceIndex+doodadCount>(root.doodads||[]).length)
   throw new Error('Invalid WMO doodad set range');
  for(let n=firstInstanceIndex;n<firstInstanceIndex+doodadCount;n++)chosen.add(n);
 }
 // Respect actual group membership when present; don't claim missing refs.
 const refs=new Set();
 if(chosen.size && !groups.some(g=>g.doodadReferences))throw new Error('Selected doodad sets lack MODR group references');
 for(const group of groups){
  if(!group.doodadReferences)continue;
  for(const n of group.doodadReferences){
   if(!Number.isInteger(n)||n<0||n>=(root.doodads||[]).length)throw new Error('Invalid MODR reference');
   refs.add(n);
  }
 }
 return [...chosen].filter(n=>refs.has(n)).sort((a,b)=>a-b);
}

function appendDoodad(obj,parts,model,instance,index,materialFor){
 const t=doodadTransform(instance);
 const {m2,skin}=model;
 const all=[];
 for(const mesh of skin.subMeshes)
  for(let j=0;j<mesh.triangleCount;j++)all.push(skin.indices[skin.triangles[mesh.triangleStart+j]]);
 checkMesh(m2.vertices,all,'Doodad render '+index);
 const n=m2.vertices.length/3, base=obj.verts.length/3;
 if(base+n>1000000)throw new Error('Combined render vertex limit exceeded');
 if(m2.normals?.length!==m2.vertices.length||m2.uv?.length!==2*n)throw new Error('Invalid doodad normals or UVs');
 obj.verts=obj.verts.concat(transformedArray(m2.vertices,t.point));
 obj.normals=obj.normals.concat(transformedArray(m2.normals,t.normal));
 const layers=obj.uvs;
 if(layers.length===0)layers.push(new Array(base*2).fill(0));
 for(let k=0;k<layers.length;k++){
  const uv=k===0?m2.uv:k===1?m2.uv2:null;
  layers[k]=layers[k].concat(uv?.length===n*2?Array.from(uv):new Array(n*2).fill(0));
 }
 if(obj.colors)obj.colors=obj.colors.concat(new Array(n*4).fill(1));
 let cursor=0;
 for(let k=0;k<skin.subMeshes.length;k++){
  const count=skin.subMeshes[k].triangleCount;
  obj.meshes.push(require('./Metin2FxBillboard').tagBillboards(m2,{name:'Doodad_'+index+'_'+k,triangles:all.slice(cursor,cursor+count),vertexOffset:base,matName:materialFor(k),metin2Fx:require('./Metin2FxMaterials').m2Material(m2,skin.textureUnits?.find(u=>u.skinSectionIndex===k))},t));
  cursor+=count;
 }
 for(const p of m2Collision(m2))parts.push({...p,name:'Doodad_'+index,vertices:transformedArray(p.vertices,t.point),instanceIndex:index});
}

function cloneRender(obj){
 return {...obj,verts:Array.from(obj.verts),normals:Array.from(obj.normals),uvs:obj.uvs.map(a=>Array.from(a)),colors:obj.colors?Array.from(obj.colors):null,meshes:obj.meshes.slice()};
}

module.exports={doodadTransform,transformedArray,selectedInstances,appendDoodad,cloneRender};
