'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {readBundle,chunks,parseRoot,parseTextures,makeGrid}=require('../src/js/3D/exporters/Metin2MapConvert');
const {encodeSectorLayers,encodeSectorSplats}=require('../src/js/3D/exporters/Metin2TerrainLayers');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function run(bundleDir,outDir,log=console.log){
 const root=path.resolve(bundleDir),out=path.resolve(outDir),bundle=readBundle(root);
 const relative=path.relative(root,out);
 if(relative===''||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)))throw Error('Output must be outside original bundle');
 if(fs.existsSync(out))throw Error('Output must be a new directory');
 const raw=path.join(root,'raw'),mapping=JSON.parse(fs.readFileSync(path.join(root,'texture-map.json'),'utf8'));
 const wdt=fs.readFileSync(path.join(raw,bundle.manifest.wdt)),mphd=chunks(wdt).find(c=>c.tag==='MPHD');
 if(!mphd||mphd.size<4)throw Error('Missing MPHD');
 const big=!!(wdt.readUInt32LE(mphd.start)&0x84);
 const names=fs.readdirSync(raw).filter(n=>/_\d+_\d+\.adt$/i.test(n)).sort(),all=[],sources=[];
 for(const n of names){
  const rootBytes=fs.readFileSync(path.join(raw,n)),texName=n.replace(/\.adt$/i,'_tex0.adt'),texBytes=fs.readFileSync(path.join(raw,texName));
  const cs=parseRoot(rootBytes),layers=parseTextures(texBytes,big);
  for(const c of cs){c.layers=layers[c.sourceIndex];all.push(c);}
  sources.push({root:n,rootSha256:hash(rootBytes),tex:texName,texSha256:hash(texBytes)});
 }
 const g=makeGrid(all);
 if(g.countX*g.countY>64)throw Error('Layer export currently limited to 64 sectors');
 const parent=path.dirname(out);fs.mkdirSync(parent,{recursive:true});
 const stage=fs.mkdtempSync(path.join(parent,'.terrain-layers-')),sectors=[];
 try{
  for(let y=0;y<g.countY;y++)for(let x=0;x<g.countX;x++){
   const name=String(x*1000+y).padStart(6,'0'),dir=path.join(stage,name);
   log('Terrain layers '+(sectors.length+1)+'/'+(g.countX*g.countY)+' ('+name+')');
   fs.mkdirSync(dir);
   const layers=encodeSectorLayers(g,x,y,mapping),splats=encodeSectorSplats(g,x,y,mapping);
   fs.writeFileSync(path.join(dir,'wow-layers.bin'),layers,{flag:'wx'});
   fs.writeFileSync(path.join(dir,'wow-splat.bin'),splats,{flag:'wx'});
   sectors.push({name,x,y,layersSha256:hash(layers),splatSha256:hash(splats),layerBytes:layers.length,splatBytes:splats.length});
  }
  const manifest={version:1,format:'wow-native-terrain-layers-v1',rendererRequired:true,mapSize:[g.countX,g.countY],sourceOrigin:[g.maxX,g.maxY],cmPerWowUnit:96,sourceBundle:path.basename(root),sources,wdtSha256:hash(wdt),textureMapping:mapping,textureSet:bundle.manifest.textureSet,texturePrefix:bundle.manifest.texturePrefix,blendMode:'legacy-sequential-alpha',nativePlanes:'ascending-index-conditional-alpha',limitations:['No native loader yet','No height-aware blend or vertex tint','Native splat planes use one UV scale per texture index; original per-layer UV and height metadata preserved in WLAY'],sectors};
  fs.writeFileSync(path.join(stage,'terrain-layers.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  if(fs.existsSync(out))throw Error('Output exists');fs.renameSync(stage,out);
 }catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e;}
 log('Created '+out+'; native renderer integration required.');
}
if(require.main===module)try{const [bundle,out,...rest]=process.argv.slice(2);if(!bundle||!out||rest.length)throw Error('Usage: node tools/metin2-terrain-layers.cjs BUNDLE NEW_OUTPUT');run(bundle,out);}catch(e){console.error(e.message);process.exitCode=1;}
module.exports={run};
