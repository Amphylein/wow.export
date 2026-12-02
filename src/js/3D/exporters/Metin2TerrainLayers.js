'use strict';
// Versioned terrain-only interchange. No change to native map files or model assets.
const {at}=require('./Metin2MapConvert');
const MASK=64*64, SIZE=258, PIXELS=SIZE*SIZE;
function checkedLayer(l,mapping,i){
 const idx=mapping[l.id];
 if(!Number.isInteger(idx)||idx<1||idx>255||!Number.isInteger(l.id)||l.id<=0||l.id>0xffffffff)throw Error('Missing layer texture mapping');
 if(!Number.isFinite(l.uvScale)||l.uvScale<=0||l.uvScale>8)throw Error('Invalid layer UV');
 if(i&&(!(l.alpha instanceof Uint8Array)||l.alpha.length!==MASK))throw Error('Invalid layer alpha');
 return idx;
}
function checkedChunk(c,mapping){
 if(!c||!Array.isArray(c.layers)||!c.layers.length||c.layers.length>8)throw Error('Expected 1..8 terrain layers per MCNK');
 return c.layers.map((l,i)=>checkedLayer(l,mapping,i));
}
// Source layer order and 64x64 byte masks are lossless; base alpha implicit 255.
// Header: WLAY, u16 version, sector X/Y, chunk count, mask width, reserved.
// Chunk: u8 local X,Y,layer count,reserved. Layer: u32 diffuse ID, u8 index,
// u8 mask-present, u16 reserved, float UV, u32 MCLY flags, i32 effect,
// u32 MTXP flags, u32 MHID, float heightScale, float heightOffset, then mask.
function encodeSectorLayers(g,sx,sy,mapping){
 const records=[];let size=16;
 for(let y=0;y<8;y++)for(let x=0;x<8;x++){
  const c=g.grid.get((sx*8+x)+','+(sy*8+y)),indices=checkedChunk(c,mapping);
  records.push({x,y,c,indices});size+=4+c.layers.length*36+(c.layers.length-1)*MASK;
 }
 const out=new Uint8Array(size),v=new DataView(out.buffer);
 out.set([87,76,65,89]);v.setUint16(4,1,true);v.setUint16(6,sx,true);v.setUint16(8,sy,true);v.setUint16(10,64,true);v.setUint16(12,64,true);
 let p=16;
 for(const {x,y,c,indices} of records){
  out[p]=x;out[p+1]=y;out[p+2]=c.layers.length;p+=4;
  for(let i=0;i<c.layers.length;i++){
   const l=c.layers[i];
   v.setUint32(p,l.id,true);out[p+4]=indices[i];out[p+5]=i?1:0;
   v.setFloat32(p+8,l.uvScale,true);v.setUint32(p+12,l.flags??0,true);v.setInt32(p+16,l.effectID??0,true);
   v.setUint32(p+20,l.materialFlags??0,true);v.setUint32(p+24,l.heightFileDataID??0,true);
   const hs=l.heightScale??0,ho=l.heightOffset??1;
   if(!Number.isFinite(hs)||!Number.isFinite(ho))throw Error('Nonfinite height material parameter');
   v.setFloat32(p+28,hs,true);v.setFloat32(p+32,ho,true);p+=36;
   if(i){out.set(l.alpha,p);p+=MASK;}
  }
 }
 return out;
}
// Ordinary sequential alpha blend, matching the legacy full map-viewer
// shader, NOT the height-aware shader. Average 2x2 source samples per 1m
// native texel, merge repeated texture IDs. Index 0 is unused.
function pixelWeights(c,indices,u,v,out){
 const x=Math.min(62,Math.max(0,Math.floor(u*32)*2)),y=Math.min(62,Math.max(0,Math.floor(v*32)*2));
 out.fill(0);
 for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
  let remaining=.25;
  for(let i=c.layers.length-1;i>=0;i--){
   const a=i?c.layers[i].alpha[(y+dy)*64+x+dx]/255:1;
   out[indices[i]]+=remaining*a;remaining*=1-a;
  }
 }
}
// The native renderer draws texture indices in ascending order. Convert
// normalized contribution weights to conditional source-over alpha values,
// so the final composited contribution equals the source weight (within
// quantization). Lowest nonzero contribution is opaque.
function conditionalAlpha(w,cumulative){
 return w>0?Math.min(255,Math.round(255*w/cumulative)):0;
}
// Header WSPL, version/sector X/Y/width/height/count (u16 LE); then
// sorted planes, each u8 texture index + 3 reserved bytes + 258*258 alpha.
// The one-cell gutters sample adjacent MCNKs/sectors on the same global grid.
function encodeSectorSplats(g,sx,sy,mapping){
 const indicesByChunk=new Map(),planes=new Map(),weights=new Float64Array(256);
 for(let y=-1;y<=256;y++)for(let x=-1;x<=256;x++){
  const {c,u,v}=at(g,sx*256+x+.5,sy*256+y+.5,32);
  if(!indicesByChunk.has(c)){
   const indices=checkedChunk(c,mapping);
   indicesByChunk.set(c,{indices,sorted:[...new Set(indices)].sort((a,b)=>a-b)});
  }
  const {indices,sorted}=indicesByChunk.get(c);pixelWeights(c,indices,u,v,weights);
  const pos=(y+1)*SIZE+x+1;
  let cumulative=0;
  // Iterate only materials present in this chunk, in native draw order.
  for(const idx of sorted){
   const w=weights[idx];cumulative+=w;
   const a=conditionalAlpha(w,cumulative);
   if(a){if(!planes.has(idx))planes.set(idx,new Uint8Array(PIXELS));planes.get(idx)[pos]=a;}
  }
 }
 const sorted=[...planes.keys()].sort((a,b)=>a-b),out=new Uint8Array(16+sorted.length*(4+PIXELS)),v=new DataView(out.buffer);
 out.set([87,83,80,76]);v.setUint16(4,1,true);v.setUint16(6,sx,true);v.setUint16(8,sy,true);v.setUint16(10,SIZE,true);v.setUint16(12,SIZE,true);v.setUint16(14,sorted.length,true);
 let p=16;for(const idx of sorted){out[p]=idx;out.set(planes.get(idx),p+4);p+=4+PIXELS;}
 return out;
}
module.exports={encodeSectorLayers,encodeSectorSplats,pixelWeights,conditionalAlpha};
