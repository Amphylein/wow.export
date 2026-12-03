'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {readBundle,chunks,parseRoot,parseTextures,makeGrid}=require('./Metin2MapConvert');
const {alphaDiagnostics}=require('./Metin2TerrainMaterialMath');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
// CASC getFile returns a lazy BLTEReader. Its inherited raw getter does
// not decode blocks. Unlike writeToFile or checked reads, raw alone can
// expose zero-filled or partially decoded allocation (and a provisional
// length for headerless compressed BLTE). Finish decoding before hashing,
// copying or parsing the buffer, including BLP source snapshots.
function decodedCascBytes(file){
 if(!file)throw Error('Missing CASC file');
 if(typeof file.processAllBlocks==='function')file.processAllBlocks();
 const bytes=file.raw;
 if(!Buffer.isBuffer(bytes))throw Error('CASC file did not return decoded Buffer bytes');
 return bytes;
}
function sourceTerrain(root){
 root=path.resolve(root);
 const {manifest}=readBundle(root),raw=path.join(root,'raw');
 if(!/^[a-z0-9_-]+$/i.test(manifest.mapDir)||!Array.isArray(manifest.tiles)||!manifest.tiles.length||
  manifest.tiles.some(i=>!Number.isInteger(i)||i<0||i>=4096)||new Set(manifest.tiles).size!==manifest.tiles.length||
  manifest.wdt!==manifest.mapDir+'.wdt')throw Error('Bundle map/tiles metadata required');
 const wdt=fs.readFileSync(path.join(raw,manifest.wdt)),mphd=chunks(wdt).find(c=>c.tag==='MPHD');
 if(!mphd||mphd.size<4)throw Error('Missing MPHD');
 const flags=wdt.readUInt32LE(mphd.start),modern=!!(flags&128),all=[],sources=[],ids=new Map(),layersByCount={},uv=new Map();let colored=0;
 function add(id,role){if(!Number.isSafeInteger(id)||id<1||id>0xffffffff)throw Error('Invalid material FileDataID');if(!ids.has(id))ids.set(id,new Set());ids.get(id).add(role);}
 for(const tile of [...manifest.tiles].sort((a,b)=>a-b)){
  const name=manifest.mapDir+'_'+Math.floor(tile/64)+'_'+(tile%64);
  const rootName=name+'.adt',texName=name+'_tex0.adt';
  const rootBytes=fs.readFileSync(path.join(raw,rootName)),texBytes=fs.readFileSync(path.join(raw,texName));
  const cs=parseRoot(rootBytes),ls=parseTextures(texBytes,!!(flags&0x84));
  for(const c of cs){
   c.layers=ls[c.sourceIndex];all.push(c);if(c.vertexColors)colored++;
   if(!c.layers.length||c.layers.length>8)throw Error('Unsupported layer count');
   layersByCount[c.layers.length]=(layersByCount[c.layers.length]||0)+1;
   for(const l of c.layers){
    if(![l.heightScale,l.heightOffset,l.uvScale].every(Number.isFinite))throw Error('Invalid layer parameters');
    add(l.id,'diffuse');if(modern)add(l.heightFileDataID||l.id,'height');
    if(!uv.has(l.id))uv.set(l.id,new Set());uv.get(l.id).add(l.uvScale);
   }
  }
  sources.push({tile,root:rootName,rootSha256:hash(rootBytes),tex:texName,texSha256:hash(texBytes)});
 }
 const g=makeGrid(all);
 if(g.countX*g.countY>64)throw Error('Material capture currently limited to 64 sectors');
 const fingerprint={mapDir:manifest.mapDir,wdt:manifest.wdt,wdtSha256:hash(wdt),flags,sources,mapSize:[g.countX,g.countY],sourceOrigin:[g.maxX,g.maxY]};
 return {root,manifest,g,modern,fingerprint,ids:[...ids].sort((a,b)=>a[0]-b[0]).map(([id,roles])=>({id,roles:[...roles].sort()})),stats:{chunks:all.length,vertexColorChunks:colored,layersByCount,uvConflicts:[...uv].filter(([,v])=>v.size>1).map(([id,v])=>({id,scales:[...v].sort((a,b)=>a-b)}))}};
}
function rgbaFile(width,height,data){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>8192||height>8192||data.length!==width*height*4)throw Error('Invalid material dimensions');
 const header=Buffer.alloc(12);header.write('WRG1');header.writeUInt32LE(width,4);header.writeUInt32LE(height,8);return Buffer.concat([header,Buffer.from(data)]);
}
function readRGBA(bytes){
 if(bytes.length<12||bytes.toString('ascii',0,4)!=='WRG1')throw Error('Invalid material RGBA magic');
 const width=bytes.readUInt32LE(4),height=bytes.readUInt32LE(8);
 if(!width||!height||width>8192||height>8192||bytes.length!==12+width*height*4)throw Error('Invalid material RGBA size');
 return {width,height,data:bytes.subarray(12)};
}
function decodedPixels(blp){
 const data=blp.toUInt8Array(0,0b1111),n=blp.width*blp.height;
 if(data.length!==n*4||![1,2,3].includes(blp.encoding))throw Error('Unsupported BLP encoding');
 // Correct the historical palette alpha-4 decoder only in this terrain
 // capture path. Model export remains unchanged.
 if(blp.encoding===1&&blp.alphaDepth===4){
  const raw=blp.getRawMipmap(0);
  if(raw.length<n+Math.ceil(n/2))throw Error('Short palette alpha');
  for(let i=0;i<n;i++)data[i*4+3]=((raw[n+(i>>1)]>>((i&1)*4))&15)*17;
 }
 // GPU viewer uses DXT1_RGB when the source has no alpha channel.
 if(blp.alphaDepth===0)for(let i=3;i<data.length;i+=4)data[i]=255;
 return data;
}
// Only MPHD bits 0x04 (large alpha) and 0x80 (height blending) affect
// this material pipeline. The selected root and tex0 ADTs must still
// match exactly. A WDT can change elsewhere on the continent.
const MATERIAL_FLAGS=0x84;
function verifyWdt(bytes,fingerprint){
 let flags;
 try{
  const mphd=chunks(bytes).filter(c=>c.tag==='MPHD');
  if(mphd.length!==1||mphd[0].size<4)throw Error('expected one MPHD');
  flags=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(mphd[0].start,true);
 }catch(e){throw Error('Current CASC WDT is invalid: '+e.message);}
 const currentWdtSha256=hash(bytes),wdtExact=currentWdtSha256===fingerprint.wdtSha256;
 if((flags&MATERIAL_FLAGS)!==(fingerprint.flags&MATERIAL_FLAGS))
  throw Error('Current CASC WDT terrain flags differ from bundle (0x84 mask): original 0x'+(fingerprint.flags&MATERIAL_FLAGS).toString(16)+', current 0x'+(flags&MATERIAL_FLAGS).toString(16)+'; choose original WoW build');
 return {originalWdtSha256:fingerprint.wdtSha256,currentWdtSha256,wdtExact,originalFlags:fingerprint.flags,currentFlags:flags,relevantFlagsMask:MATERIAL_FLAGS};
}
async function verifyTerrainSource({fingerprint,manifest,casc,listfile,WDTLoader,cancel=()=>{},progress=()=>{},log=()=>{}}){
 cancel();
 const wdtData=await casc.getFileByName('world/maps/'+manifest.mapDir+'/'+manifest.wdt);
 const verification=verifyWdt(decodedCascBytes(wdtData),fingerprint);
 const wdt=new WDTLoader(wdtData);await wdt.load();
 if(!verification.wdtExact)log('Terrain material capture: WDT hash changed; relevant flags match. Checking selected ADTs. Original '+verification.originalWdtSha256+', current '+verification.currentWdtSha256);
 let verified=0;
 for(let i=0;i<fingerprint.sources.length;i++){
  cancel();const s=fingerprint.sources[i],entry=wdt.entries?.[s.tile],base='world/maps/'+manifest.mapDir+'/';
  progress('Verifying source terrain build',i+1,fingerprint.sources.length);
  for(const [name,id,expected] of [[s.root,entry?.rootADT,s.rootSha256],[s.tex,entry?.tex0ADT,s.texSha256]]){
   cancel();
   const resolved=id||listfile.getByFilename(base+name);if(!resolved)throw Error('Missing source ADT '+name);
   const file=await casc.getFile(resolved),actual=hash(decodedCascBytes(file));
   if(actual!==expected)throw Error('Current CASC ADT differs from bundle: '+name+' (FileDataID '+resolved+', original SHA256 '+expected+', current '+actual+'); choose original WoW build');
   verified++;
  }
 }
 if(!verification.wdtExact)log('Terrain material capture: accepted changed WDT; all '+verified+' selected ADT files are byte-identical and terrain flags match.');
 return {...verification,selectedAdtFilesVerified:verified,originalBlpHashesAvailable:false};
}
async function captureTerrainMaterials({bundleRoot,casc,listfile,WDTLoader,BLPFile,cancel=()=>{},progress=()=>{},log=()=>{}}){
 const source=sourceTerrain(bundleRoot),{fingerprint,manifest}=source;
 const output=source.root+'_materials_v1';
 if(fs.existsSync(output))throw Error('Material output already exists; keep it or rename it before capturing again: '+output);
 const verification=await verifyTerrainSource({fingerprint,manifest,casc,listfile,WDTLoader,cancel,progress,log});
 const stage=fs.mkdtempSync(path.join(path.dirname(output),'.terrain-materials-')),entries=[];
 try{
  for(let i=0;i<source.ids.length;i++){
   cancel();const {id,roles}=source.ids[i];progress('Capturing original terrain material',i+1,source.ids.length);
   const data=await casc.getFile(id),raw=Buffer.from(decodedCascBytes(data)),blp=new BLPFile(data);
   if(!Number.isInteger(blp.width)||!Number.isInteger(blp.height)||blp.width<1||blp.height<1||blp.width>8192||blp.height>8192)throw Error('Invalid BLP dimensions '+id);
   const pixels=decodedPixels(blp),rgba=rgbaFile(blp.width,blp.height,pixels);
   const sourceFile=id+'.blp',rgbaName=id+'.rgba';
   fs.writeFileSync(path.join(stage,sourceFile),raw,{flag:'wx'});
   fs.writeFileSync(path.join(stage,rgbaName),rgba,{flag:'wx'});
   entries.push({id,roles,sourceFile,sourceSha256:hash(raw),rgbaFile:rgbaName,rgbaSha256:hash(rgba),width:blp.width,height:blp.height,encoding:blp.encoding,alphaDepth:blp.alphaDepth,alphaEncoding:blp.alphaEncoding,mips:blp.mapCount,diagnostics:alphaDiagnostics(pixels)});
  }
  const manifest={version:1,format:'wow-terrain-materials-v1',source:fingerprint,cascVerification:verification,stats:source.stats,blendMode:source.modern?'height-weighted':'legacy-sequential-alpha',textures:entries,limitations:['Original BLP mip chains preserved; RGBA diagnostic uses mip 0','Selected CASC ADT bytes and WDT terrain flags verified; full WDT hash recorded separately; old bundles do not record original BLP hashes','No native shader consumer in this capture step']};
  fs.writeFileSync(path.join(stage,'terrain-materials.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  cancel();if(fs.existsSync(output))throw Error('Output already exists');fs.renameSync(stage,output);
  return {directory:output,textureCount:entries.length,blendMode:manifest.blendMode,stats:source.stats,verification};
 }catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e;}
}
function loadTerrainMaterials(bundleRoot,materialDir){
 const source=sourceTerrain(bundleRoot),dir=path.resolve(materialDir),manifest=JSON.parse(fs.readFileSync(path.join(dir,'terrain-materials.json'),'utf8'));
 if(manifest.version!==1||manifest.format!=='wow-terrain-materials-v1'||JSON.stringify(manifest.source)!==JSON.stringify(source.fingerprint)||
    manifest.blendMode!==(source.modern?'height-weighted':'legacy-sequential-alpha')||!Array.isArray(manifest.textures)||manifest.textures.length!==source.ids.length)throw Error('Material pack does not match bundle');
 const textures=new Map();let totalRGBA=0;
 for(let i=0;i<source.ids.length;i++){
  const expected=source.ids[i],e=manifest.textures[i],id=expected.id;
  if(e.id!==id||JSON.stringify(e.roles)!==JSON.stringify(expected.roles)||e.sourceFile!==id+'.blp'||e.rgbaFile!==id+'.rgba')throw Error('Invalid material identity');
  const raw=fs.readFileSync(path.join(dir,e.sourceFile)),rgba=fs.readFileSync(path.join(dir,e.rgbaFile));
  if(hash(raw)!==e.sourceSha256||hash(rgba)!==e.rgbaSha256)throw Error('Material source hash mismatch '+id);
  const image=readRGBA(rgba);if(image.width!==e.width||image.height!==e.height)throw Error('Material dimension mismatch '+id);
  totalRGBA+=image.data.length;if(totalRGBA>512*1024*1024)throw Error('Decoded material memory limit (512 MiB) exceeded; use a smaller region');
  textures.set(id,image);
 }
 return {...source,textures,materialManifest:manifest};
}
module.exports={sourceTerrain,rgbaFile,readRGBA,decodedPixels,decodedCascBytes,verifyWdt,verifyTerrainSource,captureTerrainMaterials,loadTerrainMaterials};
