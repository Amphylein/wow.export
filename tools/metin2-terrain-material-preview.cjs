'use strict';
// Dependency-free material reference images, not game-renderer screenshots.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const {loadTerrainMaterials}=require('../src/js/3D/exporters/Metin2TerrainMaterials');
const {sampleMaterial,clamp}=require('../src/js/3D/exporters/Metin2TerrainMaterialMath');
function crc32(data){let crc=0xffffffff;for(const b of data){crc^=b;for(let k=0;k<8;k++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function pngChunk(tag,body){const name=Buffer.from(tag),header=Buffer.alloc(4),tail=Buffer.alloc(4);header.writeUInt32BE(body.length);tail.writeUInt32BE(crc32(Buffer.concat([name,body])));return Buffer.concat([header,name,body,tail]);}
function png(width,height,rgb){
 if(rgb.length!==width*height*3)throw Error('Invalid PNG RGB size');
 const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const scan=Buffer.alloc(height*(width*3+1));for(let y=0;y<height;y++)scan.set(rgb.subarray(y*width*3,(y+1)*width*3),y*(width*3+1)+1);
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),pngChunk('IDAT',zlib.deflateSync(scan)),pngChunk('IEND',Buffer.alloc(0))]);
}
function render(chunk,textures,size,modern,tint){
 const rgb=new Uint8Array(size*size*3);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const c=sampleMaterial(chunk,textures,(x+.5)/size,(y+.5)/size,modern,{tint});
  for(let i=0;i<3;i++)rgb[(y*size+x)*3+i]=Math.round(clamp(c[i])*255);
 }
 return png(size,size,rgb);
}
function run(bundle,materials,out,x,y,size=512){
 if(![x,y,size].every(Number.isInteger)||x<0||y<0||size<64||size>1024)throw Error('MCNK coordinates must be nonnegative and resolution 64..1024');
 const source=loadTerrainMaterials(bundle,materials),chunk=source.g.grid.get(x+','+y);
 if(!chunk)throw Error('MCNK outside map');
 if(fs.existsSync(out))throw Error('Choose a new preview folder');
 const parent=path.dirname(path.resolve(out));fs.mkdirSync(parent,{recursive:true});
 const stage=fs.mkdtempSync(path.join(parent,'.terrain-preview-'));
 try{
  for(const [name,modern,tint] of [['legacy',false,false],['source-blend',source.modern,false],['source-blend-vertex-color',source.modern,true]])
   fs.writeFileSync(path.join(stage,name+'.png'),render(chunk,source.textures,size,modern,tint),{flag:'wx'});
  fs.writeFileSync(path.join(stage,'preview.json'),JSON.stringify({x,y,size,blendMode:source.modern?'height-weighted':'legacy',vertexColors:!!chunk.vertexColors,layers:chunk.layers.map(({alpha,...l})=>l),limitations:['CPU mip-0 bilinear reference; no exterior light/fog or hardware filtering','Not an actual native or WoW screenshot']},null,2));
  if(fs.existsSync(out))throw Error('Output exists');fs.renameSync(stage,out);
 }catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e;}
 console.log('Created material reference images: '+out);
}
if(require.main===module)try{const [bundle,materials,out,x,y,size,...rest]=process.argv.slice(2);if(!bundle||!materials||!out||x===undefined||y===undefined||rest.length)throw Error('Usage: node tools/metin2-terrain-material-preview.cjs BUNDLE MATERIALS NEW_OUTPUT MCNK_X MCNK_Y [RESOLUTION]');run(bundle,materials,out,Number(x),Number(y),size===undefined?512:Number(size));}catch(e){console.error(e.message);process.exitCode=1;}
module.exports={png,render,run};
