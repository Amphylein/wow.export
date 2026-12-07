'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {readBundle,validateBundleTextureSet,chunks,parseRoot,parseTextures,makeGrid,nativeTiles}=require('../src/js/3D/exporters/Metin2MapConvert');
const {encodeSectorSplats}=require('../src/js/3D/exporters/Metin2TerrainLayers');
const {opaqueBC3}=require('../src/js/3D/exporters/Metin2TerrainOpacity');
const {installedEntries}=require('../src/js/3D/exporters/Metin2TerrainDDSMapping');
const {inspectDDS}=require('../src/js/3D/exporters/Metin2DDSValidation');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const pixels=258*258;
function boundSector(tile,paths,splat){
 if(tile.length!==pixels||!paths.length||paths.length>255)throw Error('Invalid tile or texture count');
 const header=Buffer.alloc(8);header.write('WSB1');header.writeUInt16LE(1,4);header.writeUInt16LE(paths.length,6);
 const parts=[header,Buffer.from(tile)];
 for(const name of paths){
  if(typeof name!=='string'||!/^[\x20-\x7e]+$/.test(name))throw Error('Invalid texture binding path');
  const bytes=Buffer.from(name,'ascii');if(!bytes.length||bytes.length>1024)throw Error('Invalid texture binding length');
  const length=Buffer.alloc(2);length.writeUInt16LE(bytes.length);parts.push(length,bytes);
 }
 parts.push(Buffer.from(splat));return Buffer.concat(parts);
}
function isOpaqueDDS(bytes){
 inspectDDS(bytes,'BC3_UNORM');
 for(let p=128;p<bytes.length;p+=16){
  const a=bytes[p],b=bytes[p+1];
  for(let i=0;i<16;i++){
   const bit=i*3,offset=p+2+(bit>>3),idx=((bytes[offset]|(bytes[offset+1]<<8))>>(bit&7))&7;
   if(idx===0?a!==255:idx===1?b!==255:a>b||idx===6||idx!==7&&(a!==255||b!==255))return false;
  }
 }
 return true;
}
function install(bundleDir,mapDir,ymirDir,log=console.log){
 const root=path.resolve(bundleDir),map=path.resolve(mapDir),ymir=path.resolve(ymirDir);
 const plain=p=>{const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Not a plain directory: '+p);};
 const read=p=>{const s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink())throw Error('Not a regular file: '+p);return fs.readFileSync(p);};
 const json=p=>JSON.parse(read(p).toString('utf8'));
 if(path.dirname(map).toLowerCase()!==ymir.toLowerCase())throw Error('Select the actual map directly below Ymir Work');
 for(const p of [root,ymir,map,path.join(ymir,'textureset')])plain(p);
 const bundle=readBundle(root),manifest=bundle.manifest,mapping=json(path.join(root,'texture-map.json')),imported=json(path.join(map,'wow-import.json'));
 const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(imported.version!==1||imported.cmPerWowUnit!==96||!equal(imported.textureMapping,mapping))throw Error('Map does not match bundle texture mapping/scale');
 const settings=read(path.join(map,'Setting.txt')).toString('utf8');
 const setLines=[...settings.matchAll(/^[ \t]*TextureSet[ \t]+([^\r\n]+)$/gmi)];
 if(setLines.length!==1)throw Error('Expected one TextureSet in Setting.txt');
 const setPath=setLines[0][1].trim().replace(/^"|"$/g,'').replace(/\\/g,'/');
 if(!/^textureset\/[a-z0-9_.-]+\.txt$/i.test(setPath))throw Error('Invalid active TextureSet path');
 const setText=read(path.join(ymir,...setPath.split('/'))).toString('utf8');
 const prefix=manifest.texturePrefix,rel=prefix.replace(/^d:\/ymir work\//i,'');
 if(rel===prefix||rel.split('/').some(s=>!s||s==='.'||s==='..'))throw Error('Invalid texture prefix');
 const ddsDir=path.join(ymir,...rel.split('/'));plain(ddsDir);
 const installed=installedEntries(manifest,mapping,imported),byID=new Map(installed.map(e=>[e.sourceFileDataID,e.file]));
 const variants=manifest.dds.map(entry=>{
  const original=read(path.join(root,'dds',entry.file)),opaque=opaqueBC3(original);
  return {entry,original,opaque,installed:byID.get(entry.sourceFileDataID),repaired:'terrain_opaque_'+entry.sourceFileDataID+'_'+hash(opaque)+'.dds'};
 });
 // Permit the original bundle set or the earlier lossless opacity repair.
 let repaired=false;
 try{validateBundleTextureSet(setText,installed,mapping,prefix);}
 catch{validateBundleTextureSet(setText,variants.map(v=>({...v.entry,file:v.repaired})),mapping,prefix);repaired=true;}
 const paths=new Array(variants.length);
 for(const v of variants){
  const file=repaired?v.repaired:v.installed,bytes=read(path.join(ddsDir,file));
  if(!bytes.equals(repaired?v.opaque:v.original))throw Error('Installed terrain DDS differs from bundle: '+file);
  if(!isOpaqueDDS(bytes))throw Error('Terrain DDS is not opaque: '+file+'; run metin2-terrain-opacity.cjs first');
  paths[mapping[v.entry.sourceFileDataID]-1]=prefix+'/'+file;
 }
 const raw=path.join(root,'raw');plain(raw);
 const wdt=read(path.join(raw,manifest.wdt)),mphd=chunks(wdt).find(c=>c.tag==='MPHD');
 if(!mphd||mphd.size<4)throw Error('Missing MPHD');
 const big=!!(wdt.readUInt32LE(mphd.start)&0x84);
 const names=fs.readdirSync(raw).filter(n=>/_\d+_\d+\.adt$/i.test(n)).sort(),all=[];
 if(!equal(names,imported.source))throw Error('Map source ADTs do not match bundle');
 for(const n of names){
  const cs=parseRoot(read(path.join(raw,n))),layers=parseTextures(read(path.join(raw,n.replace(/\.adt$/i,'_tex0.adt'))),big);
  for(const c of cs){c.layers=layers[c.sourceIndex];all.push(c);}
 }
 const g=makeGrid(all);
 if(g.countX*g.countY>64||!equal(imported.mapSize,[g.countX,g.countY])||!equal(imported.sourceOrigin,[g.maxX,g.maxY]))throw Error('Map size/origin differs from bundle');
 const sizes=[...settings.matchAll(/^[ \t]*MapSize[ \t]+(\d+)[ \t]+(\d+)[ \t]*(?=\r?$)/gmi)];
 if(sizes.length!==1||+sizes[0][1]!==g.countX||+sizes[0][2]!==g.countY)throw Error('Setting.txt dimensions differ');
 // Validate every sector before publishing anything. Existing legacy tiles
 // must be unedited: a sidecar may not silently discard the user's painting.
 const marker=path.join(map,'wow-splat-readonly.txt'),markerBytes=Buffer.from('wow-splat-bound-v1\n');
 if(fs.existsSync(marker)&&!read(marker).equals(markerBytes))throw Error('Different existing read-only marker');
 const stage=fs.mkdtempSync(path.join(map,'.wow-splat-install-')),created=[],jobs=[];
 try{
  for(let y=0;y<g.countY;y++)for(let x=0;x<g.countX;x++){
   const name=String(x*1000+y).padStart(6,'0'),dir=path.join(map,name);plain(dir);
   const tile=read(path.join(dir,'tile.raw'));
   if(!tile.equals(Buffer.from(nativeTiles(g,x,y,mapping))))throw Error('Terrain tile.raw differs from original import: '+name);
   const bytes=boundSector(tile,paths,encodeSectorSplats(g,x,y,mapping)),dest=path.join(dir,'wow-splat-bound.bin'),temp=path.join(stage,name+'.bin');
   if(fs.existsSync(dest)){
    if(!read(dest).equals(bytes))throw Error('Different existing splat sidecar (not overwritten): '+dest);
   }else{fs.writeFileSync(temp,bytes,{flag:'wx'});jobs.push({dest,temp,dir,tile});}
   log('Prepared '+name);
  }
  for(const j of jobs){
   if(!read(path.join(j.dir,'tile.raw')).equals(j.tile)||read(path.join(map,'Setting.txt')).toString('utf8')!==settings||read(path.join(ymir,...setPath.split('/'))).toString('utf8')!==setText)throw Error('Map changed during install');
   fs.linkSync(j.temp,j.dest);created.push(j.dest);
  }
  if(!fs.existsSync(marker)){
   const tmp=path.join(stage,'marker');fs.writeFileSync(tmp,markerBytes,{flag:'wx'});fs.linkSync(tmp,marker);created.push(marker);
  }else if(!read(marker).equals(markerBytes))throw Error('Read-only marker changed during installation');
 }catch(e){for(const dest of created.reverse())try{fs.unlinkSync(dest);}catch{}throw e;}
 finally{fs.rmSync(stage,{recursive:true,force:true});}
 log('Installed '+jobs.length+' new bound splat sidecars; '+(g.countX*g.countY-jobs.length)+' reused. Native renderer update required.');
 return {installed:jobs.length,sectors:g.countX*g.countY};
}
if(require.main===module)try{const [bundle,map,ymir,...rest]=process.argv.slice(2);if(!bundle||!map||!ymir||rest.length)throw Error('Usage: node tools/metin2-install-terrain-splats.cjs BUNDLE MAP YMIR_ROOT');install(bundle,map,ymir);}catch(e){console.error(e.message);process.exitCode=1;}
module.exports={install,boundSector,isOpaqueDDS};
