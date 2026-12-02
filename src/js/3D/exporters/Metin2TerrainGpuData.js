'use strict';
// Portable material shader interchange. All integer/float fields little endian.
// WTX1: original decoded RGBA level 0 + generated full box-filtered mip chain.
// WMT1: bound sector metadata, 4 ordered layers/patch, native MCAL and raw MCCV atlases.
const TILE_BYTES=258*258,MASK_W=512,MASK_H=512,TINT_W=128,TINT_H=256,HEADER=20,PATCH_BYTES=68;
const MASK_BYTES=MASK_W*MASK_H*4,TINT_BYTES=TINT_W*TINT_H*4;
function encodeTexture(image){
 let {width:w,height:h,data}=image;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>8192||h>8192||data.length!==w*h*4)throw Error('Invalid WTX dimensions');
 const count=1+Math.floor(Math.log2(Math.max(w,h))),levels=[data];
 let width=w,height=h;
 while(width>1||height>1){
  const nx=Math.max(1,width>>1),ny=Math.max(1,height>>1),next=new Uint8Array(nx*ny*4),previous=levels[levels.length-1];
  for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
   const x0=Math.floor(x*width/nx),x1=Math.floor((x+1)*width/nx),y0=Math.floor(y*height/ny),y1=Math.floor((y+1)*height/ny),sums=[0,0,0,0];
   for(let yy=y0;yy<y1;yy++)for(let xx=x0;xx<x1;xx++)for(let c=0;c<4;c++)sums[c]+=previous[(yy*width+xx)*4+c];
   for(let c=0;c<4;c++)next[(y*nx+x)*4+c]=Math.round(sums[c]/((x1-x0)*(y1-y0)));
  }
  levels.push(next);width=nx;height=ny;
 }
 const out=new Uint8Array(HEADER+levels.reduce((n,a)=>n+a.length,0)),v=new DataView(out.buffer);
 out.set([87,84,88,49]);v.setUint16(4,1,true);v.setUint16(6,count,true);v.setUint32(8,w,true);v.setUint32(12,h,true);
 let p=HEADER;for(const level of levels){out.set(level,p);p+=level.length;}return out;
}
function encodeSectorMaterial(g,sx,sy,tile,texturePaths,modern){
 if(![sx,sy].every(n=>Number.isInteger(n)&&n>=0&&n<=255)||tile.length!==TILE_BYTES)throw Error('Invalid material sector');
 const patches=[],ids=new Set();
 for(let y=0;y<8;y++)for(let x=0;x<8;x++){
  const c=g.grid.get((sx*8+x)+','+(sy*8+y));
  if(!c||!c.layers||!c.layers.length||c.layers.length>4)throw Error('GPU material v1 supports 1..4 ordered layers per MCNK');
  if(c.vertexColors&&c.vertexColors.length!==580)throw Error('Invalid MCCV');
  for(let i=0;i<c.layers.length;i++){
   const l=c.layers[i];
   if(![l.uvScale,l.heightScale,l.heightOffset].every(Number.isFinite)||l.uvScale<=0||l.uvScale>8||
     Math.abs(l.heightScale)>1e6||Math.abs(l.heightOffset)>1e6||
     (i&&(!l.alpha||l.alpha.length!==4096)))throw Error('Invalid GPU material layer');
   ids.add(l.id);if(modern)ids.add(l.heightFileDataID||l.id);
  }
  patches.push({x,y,c});
 }
 const ordered=[...ids].sort((a,b)=>a-b);
 if(!ordered.length||ordered.length>255)throw Error('GPU material sector exceeds texture limit');
 const index=new Map(),paths=ordered.map((id,i)=>{
  const name=texturePaths.get(id);
  if(typeof name!=='string'||!/^d:\/ymir work\/wow\/terrain_materials\/mat_[0-9]+_[a-f0-9]{64}\.wtx$/.test(name))throw Error('Missing native material texture '+id);
  index.set(id,i+1);return Uint8Array.from(name,s=>s.charCodeAt(0));
 });
 const maskOffset=HEADER+TILE_BYTES+paths.reduce((sum,p)=>sum+2+p.length,0)+64*PATCH_BYTES,tintOffset=maskOffset+MASK_BYTES;
 const out=new Uint8Array(tintOffset+TINT_BYTES),v=new DataView(out.buffer);
 out.set([87,77,84,49]);v.setUint16(4,1,true);v.setUint16(6,sx,true);v.setUint16(8,sy,true);
 v.setUint16(10,modern?1:0,true);v.setUint16(12,paths.length,true);v.setUint16(14,64,true);v.setUint16(16,MASK_W,true);
 out.set(tile,HEADER);let p=HEADER+TILE_BYTES;
 for(const name of paths){v.setUint16(p,name.length,true);p+=2;out.set(name,p);p+=name.length;}
 for(const {x,y,c} of patches){
  out[p]=c.layers.length;p+=4;
  for(let i=0;i<4;i++){
   const l=c.layers[i];
   if(l){v.setUint16(p,index.get(l.id),true);v.setUint16(p+2,index.get(modern?(l.heightFileDataID||l.id):l.id),true);v.setFloat32(p+4,l.uvScale,true);v.setFloat32(p+8,modern?l.heightScale:0,true);v.setFloat32(p+12,modern?l.heightOffset:1,true);}
   p+=16;
  }
  for(let yy=0;yy<64;yy++)for(let xx=0;xx<64;xx++){
   const q=maskOffset+((y*64+yy)*MASK_W+x*64+xx)*4;
   for(let i=1;i<c.layers.length;i++)out[q+i-1]=c.layers[i].alpha[yy*64+xx];
   out[q+3]=255;
  }
  let n=0;
  for(let row=0;row<17;row++)for(let col=0;col<(row%2?8:9);col++,n++){
   const q=tintOffset+((y*32+row)*TINT_W+x*16+col)*4;
   if(c.vertexColors)out.set(c.vertexColors.subarray(n*4,n*4+4),q);
   else out.set([127,127,127,255],q);
  }
 }
 if(p!==maskOffset)throw Error('Internal WMT layout error');
 return out;
}
module.exports={encodeTexture,encodeSectorMaterial,TILE_BYTES,MASK_W,MASK_H,TINT_W,TINT_H,HEADER,PATCH_BYTES,MASK_BYTES,TINT_BYTES};
