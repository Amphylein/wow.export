'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {encodeSectorLayers,encodeSectorSplats,pixelWeights,conditionalAlpha}=require('../src/js/3D/exporters/Metin2TerrainLayers');
const mask=n=>new Uint8Array(4096).fill(n);
const base={id:7,uvScale:8},top={id:8,uvScale:4,alpha:mask(128)};
const mapping={7:1,8:2,9:3};
test('ordinary blend preserves fractional contributions and repeated IDs',()=>{
 const w=new Float64Array(256),c={layers:[base,top,{id:7,uvScale:8,alpha:mask(64)}]};
 pixelWeights(c,[1,2,1],.5,.5,w);
 assert.ok(Math.abs(w[2]-(128/255)*(1-64/255))<1e-12);
 assert.ok(Math.abs(w[1]+w[2]-1)<1e-12);
 const a=conditionalAlpha(w[1],w[1]),b=conditionalAlpha(w[2],w[1]+w[2]);
 assert.equal(a,255);assert.ok(Math.abs(b/255-w[2])<=.5/255);
});
test('native draw order is independent of source layer order',()=>{
 const w=new Float64Array(256),c={layers:[{id:9,uvScale:8},top,baseWithAlpha()]};
 function baseWithAlpha(){return {...base,alpha:mask(64)};}
 pixelWeights(c,[3,2,1],.5,.5,w);
 let composed=[0,0,0],sum=0;
 for(let i=1;i<=3;i++){sum+=w[i];const a=conditionalAlpha(w[i],sum)/255;composed=composed.map((v,j)=>v*(1-a)+(j===i-1?a:0));}
 for(let i=1;i<=3;i++)assert.ok(Math.abs(composed[i-1]-w[i])<.006);
});
function fixture(){
 const grid=new Map();
 for(let y=0;y<8;y++)for(let x=0;x<16;x++){
  const a=mask(x<8?64:192);
  if(y===0&&x===0)for(let yy=0;yy<64;yy++)for(let xx=0;xx<64;xx++)a[yy*64+xx]=xx>=32?200:20;
  grid.set(x+','+y,{layers:[base,{...top,alpha:a,materialFlags:16,heightFileDataID:42,heightScale:.5,heightOffset:.25,effectID:-1}]});
 }
 return {grid,nx:16,ny:8};
}
test('lossless WLAY preserves raw mask, index, height metadata and order',()=>{
 const g=fixture(),data=encodeSectorLayers(g,0,0,mapping),v=new DataView(data.buffer);
 assert.equal(String.fromCharCode(...data.slice(0,4)),'WLAY');assert.equal(v.getUint16(10,true),64);
 const second=16+4+36;
 assert.equal(v.getUint32(second,true),8);assert.equal(data[second+4],2);
 assert.equal(v.getUint32(second+24,true),42);assert.equal(v.getFloat32(second+28,true),.5);
 assert.equal(v.getInt32(second+16,true),-1);
 assert.deepEqual(data.slice(second+36,second+36+4096),g.grid.get('0,0').layers[1].alpha);
 assert.throws(()=>encodeSectorLayers(g,0,0,{7:1}),/mapping/);
});
test('WSPL native axes and adjacent sector gutters agree',()=>{
 const g=fixture(),a=encodeSectorSplats(g,0,0,mapping),b=encodeSectorSplats(g,1,0,mapping);
 const get=(buf,idx,x,y)=>{const v=new DataView(buf.buffer);for(let p=16;p<buf.length;p+=4+258*258)if(buf[p]===idx)return buf[p+4+y*258+x];return 0;};
 assert.equal(new DataView(a.buffer).getUint16(14,true),2);
 assert.equal(get(a,2,1,1),20);assert.equal(get(a,2,17,1),200);
 assert.equal(get(a,2,1,17),20);assert.equal(get(a,2,257,100),get(b,2,1,100));
 assert.equal(get(a,2,256,100),get(b,2,0,100));
 assert.equal(get(a,2,257,100),192);assert.equal(get(b,2,0,100),64);
 assert.equal(get(a,1,1,1),255);
});

test('vertical sector gutters and clamped outer boundary agree',()=>{
 const grid=new Map();
 for(let y=0;y<16;y++)for(let x=0;x<8;x++)grid.set(x+','+y,{layers:[base,{...top,alpha:mask(y<8?32:224)}]});
 const g={grid,nx:8,ny:16},a=encodeSectorSplats(g,0,0,mapping),b=encodeSectorSplats(g,0,1,mapping);
 const get=(buf,x,y)=>buf[16+4+258*258+4+y*258+x];
 assert.equal(get(a,100,257),224);assert.equal(get(b,100,1),224);
 assert.equal(get(a,100,256),32);assert.equal(get(b,100,0),32);
 assert.equal(get(a,100,0),get(a,100,1));assert.equal(get(b,100,257),get(b,100,256));
});
