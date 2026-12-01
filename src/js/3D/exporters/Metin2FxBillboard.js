'use strict';
// Preserve only unambiguous, rigid spherical billboard triangles. A source
// bone may own several triangles; isolate each bone without changing any face.
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const mul=(a,s)=>a.map(v=>v*s);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>{const n=Math.hypot(...a);return Number.isFinite(n)&&n>1e-10?mul(a,1/n):null;};
const vec=(a,i,n)=>Array.from(a.slice(i*n,i*n+n));
function rigidBone(m2,v){
 let bone=-1,sum=0;
 for(let k=0;k<4;k++){
  const w=m2.boneWeights?.[v*4+k],b=m2.boneIndices?.[v*4+k];
  if(!Number.isInteger(w)||w<0||w>255)return -1;
  if(w){if(!Number.isInteger(b)||b<0||(bone!==-1&&bone!==b))return -1;bone=b;sum+=w;}
 }
 return sum===255&&((m2.bones?.[bone]?.flags||0)&0x78)===8?bone:-1;
}
function basis(m2,triangles,bone){
 const pivot=Array.from(m2.bones[bone].pivot||[]);
 if(pivot.length!==3||!pivot.every(Number.isFinite)||!m2.uv||!m2.vertices)return null;
 let frame=null,origin=null,extent=0;
 for(let i=0;i<triangles.length;i+=3){
  const ids=triangles.slice(i,i+3),p=ids.map(v=>vec(m2.vertices,v,3)),uv=ids.map(v=>vec(m2.uv,v,2));
  if(p.some(v=>v.length!==3||!v.every(Number.isFinite))||uv.some(v=>v.length!==2||!v.every(Number.isFinite)))return null;
  const x=sub(p[1],p[0]),y=sub(p[2],p[0]),du=sub(uv[1],uv[0]),dv=sub(uv[2],uv[0]);
  const det=du[0]*dv[1]-du[1]*dv[0];
  if(Math.abs(det)<1e-10||!norm(cross(x,y)))continue;
  const r=norm(mul(sub(mul(x,dv[1]),mul(y,du[1])),1/det));
  const rawUp=mul(sub(mul(y,du[0]),mul(x,dv[0])),-1/det);
  const up=r&&norm(sub(rawUp,mul(r,dot(rawUp,r))));
  if(!r||!up)return null;
  if(frame&&(dot(frame.right,r)<.99||dot(frame.up,up)<.99))return null;
  if(!frame){frame={pivot,right:r,up};origin=p[0];}
 }
 if(!frame)return null;
 const n=cross(frame.right,frame.up);
 for(const id of new Set(triangles))extent=Math.max(extent,Math.hypot(...sub(vec(m2.vertices,id,3),origin)));
 for(const id of new Set(triangles))if(Math.abs(dot(sub(vec(m2.vertices,id,3),origin),n))>Math.max(1e-5,extent*.001))return null;
 return frame;
}
function tagBillboards(m2,mesh,transform=null){
 if(!mesh.metin2Fx||mesh.metin2Fx.mode<2||!m2.bones?.some(b=>(b.flags&0x78)===8))return mesh;
 const groups=new Map(),rest=[];
 for(let i=0;i<mesh.triangles.length;i+=3){
  const tri=mesh.triangles.slice(i,i+3),b=rigidBone(m2,tri[0]);
  if(b<0||tri.some(v=>rigidBone(m2,v)!==b)){rest.push(...tri);continue;}
  if(!groups.has(b))groups.set(b,[]);groups.get(b).push(...tri);
 }
 const parts=[];
 for(const [bone,triangles] of groups){
  let frame=basis(m2,triangles,bone);
  if(!frame){rest.push(...triangles);continue;}
  if(transform)frame={pivot:transform.point(...frame.pivot),right:transform.normal(...frame.right),up:transform.normal(...frame.up)};
  parts.push({bone,triangles,frame});
 }
 return parts.length?{...mesh,metin2BillboardParts:{parts,rest}}:mesh;
}
function expandBillboards(obj,t){
 let count=0;
 const meshes=obj.meshes.flatMap(mesh=>{
  const bb=mesh.metin2BillboardParts;
  if(!bb)return [mesh];
  const out=[];
  if(bb.rest.length)out.push({...mesh,triangles:bb.rest});
  for(const p of bb.parts){
   const f=p.frame;
   const values=[1,...t.point(...f.pivot),...t.normal(...f.right),...t.normal(...f.up)];
   if(!values.every(Number.isFinite))throw Error('Invalid billboard frame');
   out.push({...mesh,name:mesh.name+'_bb'+p.bone,triangles:p.triangles,metin2Fx:{...mesh.metin2Fx,billboard:values.join(' ')}});
   count++;
  }
  return out;
 });
 return {obj:{...obj,meshes},count};
}
module.exports={tagBillboards,expandBillboards};
