'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {layerWeights,bilinear,vertexColor,sampleMaterial,alphaDiagnostics}=require('../src/js/3D/exporters/Metin2TerrainMaterialMath');
const {rgbaFile,readRGBA,decodedPixels}=require('../src/js/3D/exporters/Metin2TerrainMaterials');
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10, a+' != '+b);
test('modern WDT height weights differ from sequential blend and normalize',()=>{
 const layers=[{heightScale:1,heightOffset:0},{heightScale:1,heightOffset:0},{heightScale:1,heightOffset:0}];
 const legacy=layerWeights([1,.3,.2],[.2,.9,.4],layers,false),modern=layerWeights([1,.3,.2],[.2,.9,.4],layers,true);
 close(legacy[0],.56);close(legacy[1],.24);close(legacy[2],.2);
 const raw=[.1,.27,.08],weighted=raw.map(x=>x*(1-(.27-x))),sum=weighted.reduce((a,b)=>a+b);
 modern.forEach((v,i)=>close(v,weighted[i]/sum));
 assert.deepEqual([...layerWeights([1],[0],[{heightScale:0,heightOffset:0}],true)],[0]);
});
test('material alpha masks clamp, source height channels repeat and use per-layer UV',()=>{
 const pixels=Uint8Array.from([255,0,0,0,0,255,0,255]);
 close(bilinear(pixels,2,1,.25,.5,3),0);
 close(bilinear(pixels,2,1,1.25,.5,3),0);
 close(bilinear(pixels,2,1,.75,.5,3),1);
 close(bilinear(Uint8Array.from([0,255]),2,1,-1,.5,0,1,false),0);
 const chunk={layers:[{id:1,uvScale:1,heightScale:1,heightOffset:0},{id:2,heightFileDataID:3,uvScale:1,heightScale:1,heightOffset:0,alpha:new Uint8Array(4096).fill(128)}]};
 const tex=(r,g,b,a)=>({width:1,height:1,data:Uint8Array.from([r,g,b,a])}),textures=new Map([[1,tex(255,0,0,0)],[2,tex(0,255,0,0)],[3,tex(0,0,0,255)]]);
 assert.deepEqual(sampleMaterial(chunk,textures,.5,.5,true,{tint:false}),[0,1,0]);
});
test('MCCV four-triangle interpolation matches corner and center, neutral fallback',()=>{
 const c=new Uint8Array(580);c[0]=255;c[9*4]=128;c[4]=64;
 close(vertexColor(c,0,0,0),1);close(vertexColor(c,.0625,.0625,0),128/255);close(vertexColor(c,.125,0,0),64/255);
 close(vertexColor(null,.5,.5,1),127/255);
});
test('diagnostic counts black and transparent source texels separately',()=>{
 assert.deepEqual(alphaDiagnostics(Uint8Array.from([0,0,0,0,10,0,0,0,0,0,0,255])),{pixels:3,alphaMin:0,alphaMax:255,transparent:2,black:2,transparentBlack:1});
});
test('RGBA material binary bounds and corrected palette alpha nibbles',()=>{
 const pixels=Uint8Array.from([1,2,3,0,4,5,6,0]),blp={encoding:1,alphaDepth:4,width:2,height:1,toUInt8Array:()=>pixels,getRawMipmap:()=>Uint8Array.from([0,1,0xf2])};
 assert.deepEqual([...decodedPixels(blp)],[1,2,3,34,4,5,6,255]);
 const file=rgbaFile(2,1,pixels),image=readRGBA(file);assert.deepEqual([...image.data],[...pixels]);assert.equal(image.width,2);
 assert.throws(()=>readRGBA(file.subarray(0,file.length-1)),/size/);
});

test('WDT verification accepts unrelated changes but rejects relevant flags and malformed chunks',()=>{
 const {verifyWdt}=require('../src/js/3D/exporters/Metin2TerrainMaterials');
 const hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
 const wdt=flags=>{const b=Buffer.alloc(12);b.write('DHPM');b.writeUInt32LE(4,4);b.writeUInt32LE(flags,8);return b;};
 const old=wdt(0x84),fingerprint={flags:0x84,wdtSha256:hash(old)};
 assert.equal(verifyWdt(old,fingerprint).wdtExact,true);
 const v=verifyWdt(wdt(0x184),fingerprint);assert.equal(v.wdtExact,false);assert.equal(v.currentFlags,0x184);
 assert.throws(()=>verifyWdt(wdt(0x04),fingerprint),/terrain flags differ/);
 assert.throws(()=>verifyWdt(wdt(0x80),fingerprint),/terrain flags differ/);
 assert.throws(()=>verifyWdt(old.subarray(0,11),fingerprint),/WDT is invalid/);
 assert.throws(()=>verifyWdt(Buffer.concat([old,old]),fingerprint),/WDT is invalid/);
});

test('lazy BLTE bytes are fully decoded before accessing raw or calculating a hash',()=>{
 const {decodedCascBytes}=require('../src/js/3D/exporters/Metin2TerrainMaterials');
 const expected=Buffer.from('decoded WDT payload');
 // BLTEReader.raw can expose the initial zeroed allocation, whose size
 // may differ from the final decoded file for headerless compressed blocks.
 const reader={raw:Buffer.alloc(7),calls:0,processAllBlocks(){this.calls++;this.raw=expected;}};
 assert.deepEqual(decodedCascBytes(reader),expected);assert.equal(reader.calls,1);
 assert.equal(decodedCascBytes({raw:expected}),expected);
 assert.throws(()=>decodedCascBytes({raw:Buffer.alloc(1),processAllBlocks(){throw Error('BLTE integrity error');}}),/integrity error/);
 assert.throws(()=>decodedCascBytes({raw:new Uint8Array(2)}),/decoded Buffer/);
});
