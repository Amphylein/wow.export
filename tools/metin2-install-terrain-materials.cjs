'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {loadTerrainMaterials}=require('../src/js/3D/exporters/Metin2TerrainMaterials');
const {encodeTexture,encodeSectorMaterial}=require('../src/js/3D/exporters/Metin2TerrainGpuData');
const {install:installSplats}=require('./metin2-install-terrain-splats.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function install(bundle,materials,map,ymir,log=console.log){
 map=path.resolve(map);ymir=path.resolve(ymir);
 const source=loadTerrainMaterials(bundle,materials);
 if(Object.keys(source.stats.layersByCount).some(n=>+n>4))throw Error('GPU shader v1 supports at most four layers per MCNK; unchanged legacy splats remain available');
 const plain=p=>{const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Not a plain directory: '+p);};
 const read=p=>{const s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink())throw Error('Not a regular file: '+p);return fs.readFileSync(p);};
 // The existing installer validates map source/scale, actual tile.raw,
 // active texture order, original terrain DDS and read-only state.
 installSplats(bundle,map,ymir,log);
 for(const dir of [ymir,map])plain(dir);
 const stage=fs.mkdtempSync(path.join(map,'.wow-material-install-')),created=[],jobs=[],texturePaths=new Map(),{g}=source;
 try{
  const assetDir=path.join(ymir,'wow','terrain_materials');
  for(const p of [path.join(ymir,'wow'),assetDir]){if(!fs.existsSync(p))fs.mkdirSync(p);plain(p);}
  let textureBytes=0;
  function add(name,dest,bytes){
   const b=Buffer.from(bytes);
   if(fs.existsSync(dest)){
    if(!read(dest).equals(b))throw Error('Different existing shader asset (not overwritten): '+dest);
    return;
   }
   const temp=path.join(stage,name);fs.writeFileSync(temp,b,{flag:'wx'});jobs.push({temp,dest});
  }
  for(const [id,image] of source.textures){
   const bytes=encodeTexture(image);textureBytes+=bytes.length;
   if(textureBytes>512*1024*1024)throw Error('GPU material texture budget exceeded; use a smaller region');
   const name='mat_'+id+'_'+hash(bytes)+'.wtx';
   texturePaths.set(id,'d:/ymir work/wow/terrain_materials/'+name);
   add(name,path.join(assetDir,name),bytes);
  }
  for(let y=0;y<g.countY;y++)for(let x=0;x<g.countX;x++){
   const name=String(x*1000+y).padStart(6,'0'),dir=path.join(map,name);plain(dir);
   const tile=read(path.join(dir,'tile.raw'));
   const bytes=encodeSectorMaterial(g,x,y,tile,texturePaths,source.modern);
   add(name+'.bin',path.join(dir,'wow-terrain-material-v1.bin'),bytes);
   log('Prepared shader materials '+name);
  }
  for(const j of jobs){fs.linkSync(j.temp,j.dest);created.push(j.dest);}
  log('Installed '+created.length+' new shader assets; '+source.textures.size+' unique source textures, '+g.countX*g.countY+' sectors. Existing splats remain the fallback.');
  return {installed:created.length,textureCount:source.textures.size,sectors:g.countX*g.countY,blendMode:source.modern?'height-weighted':'legacy'};
 }catch(e){const failures=[];for(const dest of created.reverse())try{fs.unlinkSync(dest);}catch(error){failures.push(dest+': '+error.message);}throw Error(e.message+(failures.length?'; rollback errors: '+failures.join('; '):''));}
 finally{fs.rmSync(stage,{recursive:true,force:true});}
}
if(require.main===module)try{const [bundle,materials,map,ymir,...rest]=process.argv.slice(2);if(!bundle||!materials||!map||!ymir||rest.length)throw Error('Usage: node tools/metin2-install-terrain-materials.cjs BUNDLE MATERIALS MAP YMIR_ROOT');install(bundle,materials,map,ymir);}catch(e){console.error(e.message);process.exitCode=1;}
module.exports={install};
