/*!
 wow.export extension - source/target mesh dimensions and scale calibration
 License: MIT (see repository LICENSE)
 */
'use strict';

function measureVertices(vertices, indices, upAxis) {
 const axis = ['X','Y','Z'].indexOf(String(upAxis).toUpperCase());
 if(axis<0) throw new Error('Specify X, Y or Z as up axis');
 if(!vertices || vertices.length%3 || !indices?.length) throw new Error('No referenced geometry to measure');
 const used=new Set(indices);
 const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
 for(const i of used) {
  if(!Number.isSafeInteger(i)||i<0||i>=vertices.length/3) throw new Error('Invalid vertex reference');
  for(let k=0;k<3;k++){
   const v=vertices[3*i+k];
   if(!Number.isFinite(v))throw new Error('Non-finite referenced position');
   min[k]=Math.min(min[k],v);
   max[k]=Math.max(max[k],v);
  }
 }
 const dimensions=max.map((v,k)=>v-min[k]);
 if(dimensions.some(v=>!Number.isFinite(v)))throw new Error('Invalid dimensions');
 return {upAxis:['X','Y','Z'][axis],min,max,dimensions,height:dimensions[axis],referencedVertexCount:used.size};
}

function measureObj(text, upAxis) {
 const vertices=[], indices=[];
 const MAX=3000000;
 const real=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
 const integer=/^[+-]?\d+$/;
 for(const raw of text.split(/\r?\n/)){
  const line=raw.split('#',1)[0].trim();
  if(!line)continue;
  const fields=line.split(/\s+/);
  if(fields[0]==='v'){
   if(fields.length<4||fields.slice(1,4).some(v=>!real.test(v)))throw new Error('Invalid OBJ vertex: '+line.slice(0,120));
   const p=fields.slice(1,4).map(Number);
   if(p.some(v=>!Number.isFinite(v)))throw new Error('Non-finite OBJ vertex');
   vertices.push(...p);
   if(vertices.length>MAX)throw new Error('Too many vertices');
  }else if(fields[0]==='f'){
   if(fields.length<4)throw new Error('OBJ face needs at least three vertices');
   for(const token of fields.slice(1)){
    const index=token.split('/')[0];
    if(!integer.test(index))throw new Error('Invalid OBJ face reference');
    const n=Number(index);
    if(!Number.isSafeInteger(n)||n===0)throw new Error('Invalid OBJ index');
    const i=n<0?vertices.length/3+n:n-1;
    if(i<0 || (n<0&&i>=vertices.length/3))throw new Error('OBJ relative index outside vertices');
    indices.push(i);
    if(indices.length>MAX)throw new Error('Too many face references');
   }
  }
 }
 // Never include unreferenced vertices, which can include detached
 // geometry, unused geosets or unused collision data.
 return measureVertices(vertices,indices,upAxis);
}

function scaleForHeights(sourceHeight,targetHeight){
 if(!Number.isFinite(sourceHeight)||!Number.isFinite(targetHeight)||sourceHeight<=0||targetHeight<=0)
  throw new Error('Both reference heights must be finite and positive');
 const scale=targetHeight/sourceHeight;
 if(!Number.isFinite(scale)||scale<=0||scale>100000)throw new Error('Scale outside supported range');
 return scale;
}

module.exports={measureVertices,measureObj,scaleForHeights};
