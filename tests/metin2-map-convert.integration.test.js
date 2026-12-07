'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {runConverter}=require('../src/js/3D/exporters/Metin2MapConvert');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function chunk(tag,bytes){
 const h=Buffer.alloc(8);h.write(tag.split('').reverse().join(''));h.writeUInt32LE(bytes.length,4);return Buffer.concat([h,bytes]);
}
function fixture(root){
 const bundle=path.join(root,'bundle'),ymir=path.join(root,'ymir'),property=path.join(root,'editor','Property'),sets=path.join(ymir,'textureset'),ddsDir=path.join(ymir,'terrain','wow'),prefix='d:/ymir work/terrain/wow';
 const folder='m2_17_s512',stem='tree_17_s512.metin2',dir=path.join(bundle,'objects','models',folder);
 for(const p of [path.join(bundle,'raw'),path.join(bundle,'dds'),path.join(bundle,'textureset'),dir,ymir,property])fs.mkdirSync(p,{recursive:true});
 const write=(file,b)=>fs.writeFileSync(file,b);
 const ver=Buffer.alloc(4);ver.writeUInt32LE(18,0);
 const roots=[chunk('MVER',ver)],texs=[chunk('MVER',ver)];
 const mdid=Buffer.alloc(4);mdid.writeUInt32LE(7,0);texs.push(chunk('MDID',mdid));
 const mtxp=Buffer.alloc(16);mtxp.writeUInt32LE(0x10,0);texs.push(chunk('MTXP',mtxp));
 for(let y=0;y<16;y++)for(let x=0;x<16;x++){
  const h=Buffer.alloc(128);h.writeUInt32LE(x,4);h.writeUInt32LE(y,8);h.writeFloatLE(-y*100/3,104);h.writeFloatLE(-x*100/3,108);h.writeFloatLE(20,112);
  roots.push(chunk('MCNK',Buffer.concat([h,chunk('MCVT',Buffer.alloc(580))])));
  texs.push(chunk('MCNK',chunk('MCLY',Buffer.alloc(16))));
 }
 write(path.join(bundle,'raw','kalimdor_0_0.adt'),Buffer.concat(roots));
 write(path.join(bundle,'raw','kalimdor_0_0_tex0.adt'),Buffer.concat(texs));
 const flags=Buffer.alloc(4);flags.writeUInt32LE(0x84,0);write(path.join(bundle,'raw','kalimdor.wdt'),chunk('MPHD',flags));
 const dds=Buffer.alloc(144);dds.write('DDS ');dds.writeUInt32LE(124,4);dds.writeUInt32LE(1,12);dds.writeUInt32LE(1,16);dds.writeUInt32LE(1,28);dds.writeUInt32LE(32,76);dds.write('DXT5',84);
 const terrainTex={sourceFileDataID:7,file:'grass_7.dds',sha256:hash(dds),format:'BC3_UNORM',width:1,height:1,mips:1};
 write(path.join(bundle,'dds',terrainTex.file),dds);
 const oldSet=['TextureSet','TextureCount 1','Start Texture001','"'+prefix+'/'+terrainTex.file+'"','    1.000000','    1.000000','0','0','1','0','0','End Texture001',''].join('\r\n');
 write(path.join(bundle,'textureset','old.txt'),oldSet);write(path.join(bundle,'texture-map.json'),JSON.stringify({7:1}));
 const asset={type:'M2',fileDataID:17,key:'M2:17:512',folder,stem:'tree_17_s512',scaleRaw:512,scale:48,status:'converted',gr2:folder+'/'+stem+'.gr2',amphycol:folder+'/'+stem+'.amphycol',report:folder+'/'+stem+'.collision.json',collision:'generated',dds:[]};
 const base=51200/3,placement={type:'M2',fileDataID:17,uniqueId:1,scaleRaw:512,position:[base+100,25,base+100],rotation:[0,180,0]};
 const inventory={version:1,assets:[{type:'M2',fileDataID:17}],placements:[placement],unresolved:[],conflicts:[]};
 const texture={...terrainTex,file:'tree_17.dds'};delete texture.sourceFileDataID;
 asset.dds=[{file:folder+'/'+texture.file,sha256:texture.sha256}];
 const report={version:2,source:{type:'M2',fileDataID:17},units:'centimetres',axis:'Z-up',scale:48,pivotMode:'original',rotationDegreesXYZ:[0,0,0],gr2:{backend:'granny-sdk',nativeDecoder:'native-read-pass',roundtripGeometry:'pass',outputTriangles:3},collisionTriangles:1,amphycolWritten:true,validation:'reader-validated',dds:[texture],materialBindings:[{texture:prefix+'/'+texture.file}]};
 write(path.join(dir,texture.file),dds);write(path.join(dir,stem+'.gr2'),'synthetic GR2 fixture');write(path.join(dir,stem+'.amphycol'),'AMPHYCOLsynthetic collision fixture');
 asset.gr2Sha256=hash(fs.readFileSync(path.join(dir,stem+'.gr2')));asset.amphycolSha256=hash(fs.readFileSync(path.join(dir,stem+'.amphycol')));
 write(path.join(dir,stem+'.collision.json'),JSON.stringify(report));
 write(path.join(bundle,'objects','inventory.json'),JSON.stringify(inventory));
 write(path.join(bundle,'objects','model-export.json'),JSON.stringify({version:1,converted:1,failed:0,assets:[asset]}));
 write(path.join(bundle,'terrain-bundle.json'),JSON.stringify({version:1,rawDirectory:'raw',wdt:'kalimdor.wdt',textureSet:'textureset\\old.txt',texturePrefix:prefix,dds:[terrainTex],objectInventory:{path:'objects/inventory.json',assetCount:1,placementCount:1,unresolved:0,conflicts:0},modelExport:{path:'objects/model-export.json',converted:1,failed:0}}));
 return {bundle,ymir,property,sets,ddsDir,oldSet};
}
test('shared CLI/GUI converter creates terrain, revised TextureSet, native objects and bindings without environment; rolls back conflicts',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-map-assembly-'));
 try{
  const f=fixture(root),args=['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir],models=['--ymir-root',f.ymir,'--property-dir',f.property];
  const inspection=runConverter(['--inspect','--bundle',f.bundle]);
  assert.deepEqual(inspection.mapSize,[2,2]);assert.equal(inspection.legacyUVRefresh,true);assert.equal(inspection.textureUVScales[7],4);
  const out=path.join(f.ymir,'map_a'),progress=[];
  const result=runConverter([...args,...models,'--out',out],()=>{},(label,n,max)=>progress.push([label,n,max]));
  assert.equal(result.objectImport.placed,1);assert.equal(result.objectImport.skipped,0);
  assert.equal(progress.filter(p=>p[0]==='Writing terrain sectors').length,4);
  const setting=fs.readFileSync(path.join(out,'Setting.txt'),'utf8');assert.ok(!/^Environment\b/m.test(setting));
  const setName=setting.match(/^TextureSet\s+textureset\\([^\r\n]+)$/m)[1].trim();
  assert.match(setName,/^old_uv_[a-f0-9]{12}\.txt$/);assert.match(fs.readFileSync(path.join(f.sets,setName),'utf8'),/4\.000000000\r\n    4\.000000000/);
  assert.equal(fs.readFileSync(path.join(f.bundle,'textureset','old.txt'),'utf8'),f.oldSet);
  assert.equal(fs.statSync(path.join(out,'000000','height.raw')).size,131*131*2);
  assert.equal(fs.statSync(path.join(out,'000000','tile.raw')).size,258*258);
  assert.match(fs.readFileSync(path.join(out,'000000','AreaData.txt'),'utf8'),/9600\.000000 -9600\.000000 1480\.000000/);
  assert.equal(fs.readFileSync(path.join(out,'amphy-editor-mode.txt'),'utf8'),'absolute-z-v1\n');
  const obj=JSON.parse(fs.readFileSync(path.join(out,'wow-object-import.json'),'utf8')),crc=obj.installed[0].crc;
  const bindings=JSON.parse(fs.readFileSync(path.join(out,'collision-bindings.json'),'utf8'));
  assert.equal(bindings.assets[crc].basis,'render');assert.equal(fs.readFileSync(path.resolve(out,bindings.assets[crc].collision),'utf8'),'AMPHYCOLsynthetic collision fixture');
  const out2=path.join(f.ymir,'map_b');runConverter([...args,...models,'--out',out2]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out2,'wow-object-import.json'),'utf8')).installed[0].crc,crc);
  const bad=path.join(f.ymir,'map_bad'),tex=path.join(f.ddsDir,'tree_17.dds');
  fs.writeFileSync(tex,'user edit');assert.throws(()=>runConverter([...args,...models,'--out',bad]),/asset already exists with different contents/);
  assert.equal(fs.existsSync(bad),false);assert.equal(fs.readFileSync(tex,'utf8'),'user edit');
  const envDir=path.join(f.ymir,'environment');fs.mkdirSync(envDir);fs.writeFileSync(path.join(envDir,'c1.msenv'),'fixture');
  const out3=path.join(f.ymir,'map_explicit');runConverter([...args,'--out',out3,'--environment','c1.msenv','--environment-dir',envDir]);
  assert.match(fs.readFileSync(path.join(out3,'Setting.txt'),'utf8'),/^Environment\tc1\.msenv/m);
  assert.throws(()=>runConverter([...args,'--out',path.join(f.ymir,'map_invalid_env'),'--environment','c1.msenv']),/Specify both/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('installed opacity repair and splat sidecars preserve native map data; refuse edited tiles',()=>{
 const {repairInstalledTerrain}=require('../src/js/3D/exporters/Metin2TerrainOpacity');
 const {install}=require('../tools/metin2-install-terrain-splats.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-splat-install-'));
 try{
  const f=fixture(root),out=path.join(f.ymir,'map_splats');
  runConverter(['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir,'--out',out]);
  assert.throws(()=>install(f.bundle,out,f.ymir,()=>{}),/not opaque/);
  repairInstalledTerrain({bundleRoot:f.bundle,mapDir:out,ymirRoot:f.ymir});
  const tileFile=path.join(out,'000000','tile.raw'),original=fs.readFileSync(tileFile),setting=fs.readFileSync(path.join(out,'Setting.txt'));
  const changed=Buffer.from(original);changed[0]=0;fs.writeFileSync(tileFile,changed);
  assert.throws(()=>install(f.bundle,out,f.ymir,()=>{}),/tile.raw differs/);
  assert.equal(fs.existsSync(path.join(out,'000000','wow-splat-bound.bin')),false);
  assert.equal(fs.existsSync(path.join(out,'wow-splat-readonly.txt')),false);
  fs.writeFileSync(tileFile,original);
  assert.deepEqual(install(f.bundle,out,f.ymir,()=>{}),{installed:4,sectors:4});
  const sidecar=fs.readFileSync(path.join(out,'000000','wow-splat-bound.bin'));
  assert.equal(sidecar.toString('ascii',0,4),'WSB1');assert.deepEqual(sidecar.subarray(8,8+original.length),original);
  assert.deepEqual(fs.readFileSync(tileFile),original);assert.deepEqual(fs.readFileSync(path.join(out,'Setting.txt')),setting);
  assert.equal(fs.readFileSync(path.join(out,'wow-splat-readonly.txt'),'utf8'),'wow-splat-bound-v1\n');
  assert.deepEqual(install(f.bundle,out,f.ymir,()=>{}),{installed:0,sectors:4});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('explicit bundle recovery keeps edited installed DDS and enables splat installation',()=>{
 const {repairInstalledTerrain}=require('../src/js/3D/exporters/Metin2TerrainOpacity');
 const {install}=require('../tools/metin2-install-terrain-splats.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-splat-dds-recovery-'));
 try{
  const f=fixture(root),out=path.join(f.ymir,'map_recover');
  runConverter(['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir,'--out',out]);
  const file=path.join(f.ddsDir,'grass_7.dds'),changed=Buffer.from(fs.readFileSync(file));
  changed[128]=255;changed[136]=123;fs.writeFileSync(file,changed);
  const oldSetting=fs.readFileSync(path.join(out,'Setting.txt'));
  const opts={bundleRoot:f.bundle,mapDir:out,ymirRoot:f.ymir};
  assert.throws(()=>install(f.bundle,out,f.ymir,()=>{}),/differs from bundle/);
  assert.throws(()=>repairInstalledTerrain(opts),/differs from bundle/);
  assert.deepEqual(fs.readFileSync(path.join(out,'Setting.txt')),oldSetting);
  const repaired=repairInstalledTerrain({...opts,useBundleTextures:true});
  assert.deepEqual(fs.readFileSync(repaired.backup),oldSetting);
  assert.deepEqual(fs.readFileSync(file),changed);
  assert.deepEqual(install(f.bundle,out,f.ymir,()=>{}),{installed:4,sectors:4});
  assert.deepEqual(fs.readFileSync(file),changed);
  assert.deepEqual(install(f.bundle,out,f.ymir,()=>{}),{installed:0,sectors:4});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('terrain material capture verifies CASC source identity and keeps original bundle untouched',async()=>{
 const {captureTerrainMaterials,loadTerrainMaterials}=require('../src/js/3D/exporters/Metin2TerrainMaterials');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-material-capture-'));
 try{
  const f=fixture(root),manifestPath=path.join(f.bundle,'terrain-bundle.json'),manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  manifest.mapDir='kalimdor';manifest.tiles=[0];fs.writeFileSync(manifestPath,JSON.stringify(manifest));
  const raw=name=>fs.readFileSync(path.join(f.bundle,'raw',name));
  const wdt=raw('kalimdor.wdt'),adt=raw('kalimdor_0_0.adt'),tex=raw('kalimdor_0_0_tex0.adt');
  const sourceBLP=Buffer.from('synthetic BLP');
  const lazy=bytes=>({raw:Buffer.alloc(7),decoded:false,processAllBlocks(){this.raw=Buffer.from(bytes);this.decoded=true;}});
  class WDTLoader{constructor(data){assert.equal(data.decoded,true);this.entries=[{rootADT:100,tex0ADT:101}];}async load(){}}
  class BLPFile{constructor(data){assert.equal(data.decoded,true);assert.deepEqual(data.raw,sourceBLP);this.width=1;this.height=1;this.encoding=3;this.alphaDepth=8;this.alphaEncoding=0;this.mapCount=1;}toUInt8Array(){return Uint8Array.from([11,22,33,44]);}}
  const casc={getFileByName:async()=>lazy(wdt),getFile:async id=>lazy(({100:adt,101:tex,7:sourceBLP})[id])};
  const args={bundleRoot:f.bundle,casc,listfile:{},WDTLoader,BLPFile};
  await assert.rejects(()=>captureTerrainMaterials({...args,casc:{...casc,getFileByName:async()=>({raw:Buffer.from('changed')})}}),/WDT is invalid/);
  const wrongFlags=Buffer.alloc(4);wrongFlags.writeUInt32LE(4);
  await assert.rejects(()=>captureTerrainMaterials({...args,casc:{...casc,getFileByName:async()=>({raw:chunk('MPHD',wrongFlags)})}}),/terrain flags differ/);
  const changedWdt=Buffer.concat([wdt,chunk('UNKN',Buffer.from('other terrain metadata'))]);
  const changedCasc={...casc,getFileByName:async()=>lazy(changedWdt)};
  await assert.rejects(()=>captureTerrainMaterials({...args,casc:{...changedCasc,getFile:async id=>id===101?{raw:Buffer.from('changed ADT')}:casc.getFile(id)}}),/ADT differs from bundle/);
  assert.equal(fs.existsSync(f.bundle+'_materials_v1'),false);
  const messages=[];
  const r=await captureTerrainMaterials({...args,casc:changedCasc,log:s=>messages.push(s)});
  assert.equal(r.verification.wdtExact,false);assert.equal(r.verification.selectedAdtFilesVerified,2);
  assert.equal(r.verification.originalWdtSha256,hash(wdt));assert.equal(r.verification.currentWdtSha256,hash(changedWdt));
  assert.ok(messages.some(s=>s.includes('accepted changed WDT')));
  assert.equal(r.directory,f.bundle+'_materials_v1');assert.equal(r.blendMode,'height-weighted');assert.equal(r.textureCount,1);
  const loaded=loadTerrainMaterials(f.bundle,r.directory);
  assert.deepEqual(fs.readFileSync(path.join(r.directory,'7.blp')),sourceBLP);
  assert.equal(loaded.materialManifest.textures[0].sourceSha256,hash(sourceBLP));
  assert.deepEqual(loaded.materialManifest.cascVerification,r.verification);
  assert.deepEqual([...loaded.textures.get(7).data],[11,22,33,44]);
  assert.deepEqual(fs.readFileSync(path.join(f.bundle,'raw','kalimdor_0_0.adt')),adt);
  await assert.rejects(()=>captureTerrainMaterials(args),/already exists/);
  fs.writeFileSync(path.join(r.directory,'7.rgba'),'corrupt');assert.throws(()=>loadTerrainMaterials(f.bundle,r.directory),/hash mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('scale 85 canonical bundle resamples geometry, placements, UV and padding without modifying bundle',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-world-scale-'));
 try{
  const f=fixture(root),args=['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir],models=['--ymir-root',f.ymir,'--property-dir',f.property];
  const manifestFile=path.join(f.bundle,'terrain-bundle.json'),manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
  assert.throws(()=>runConverter([...args,...models,'--world-scale','85','--out',path.join(f.ymir,'bad')]),/Native Instance Scaling/);
  const expFile=path.join(f.bundle,'objects','model-export.json'),exp=JSON.parse(fs.readFileSync(expFile,'utf8')),a=exp.assets[0];
  const old=path.join(f.bundle,'objects','models',a.folder),next=path.join(f.bundle,'objects','models','m2_17');fs.renameSync(old,next);
  const oldStem=a.stem;a.stem='tree_17';a.folder='m2_17';a.key='M2:17';a.scale=96;a.scaleRaw=1024;
  for(const ext of ['gr2','amphycol','collision.json'])fs.renameSync(path.join(next,oldStem+'.metin2.'+ext),path.join(next,a.stem+'.metin2.'+ext));
  a.gr2=a.folder+'/'+a.stem+'.metin2.gr2';a.amphycol=a.folder+'/'+a.stem+'.metin2.amphycol';a.report=a.folder+'/'+a.stem+'.metin2.collision.json';a.dds=a.dds.map(e=>({...e,file:a.folder+'/'+path.basename(e.file)}));
  const reportFile=path.join(f.bundle,'objects','models',a.report),report=JSON.parse(fs.readFileSync(reportFile,'utf8'));report.scale=96;fs.writeFileSync(reportFile,JSON.stringify(report));
  exp.version=2;exp.objectScaling='instance';manifest.modelExport.objectScaling='instance';fs.writeFileSync(expFile,JSON.stringify(exp));fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  const sourceManifest=fs.readFileSync(manifestFile,'utf8'),inspect=runConverter(['--inspect','--bundle',f.bundle,'--world-scale','85']);
  assert.deepEqual(inspect.mapSize,[2,2]);assert.equal(inspect.cmPerWowUnit,85);assert.ok(Math.abs(inspect.sourceExtentCm[0]-45333.3333333333)<1e-6);
  const out=path.join(f.ymir,'map_85');runConverter([...args,...models,'--world-scale','85','--out',out]);
  const obj=JSON.parse(fs.readFileSync(path.join(out,'wow-object-import.json'),'utf8')),area=fs.readFileSync(path.join(out,'000000','AreaData.txt'),'utf8');
  assert.equal(obj.placed,1);assert.equal(obj.placements[0].scale,Math.fround(.5*85/96));assert.match(area,/8500\.000000 -8500\.000000 1425\.000000/);assert.match(area,/ObjectScaleVersion 1/);
  const attr=fs.readFileSync(path.join(out,'001001','attr.atr'));assert.equal(attr[6],0);assert.equal(attr[6+65535]&1,1);
  const setName=fs.readFileSync(path.join(out,'Setting.txt'),'utf8').match(/^TextureSet\s+textureset\\([^\r\n]+)$/m)[1].trim();assert.ok(fs.readFileSync(path.join(f.sets,setName),'utf8').includes((4*96/85).toFixed(9)));
  assert.equal(fs.readFileSync(manifestFile,'utf8'),sourceManifest);assert.equal(fs.readFileSync(path.join(f.bundle,'textureset','old.txt'),'utf8'),f.oldSet);
  const second=path.join(f.ymir,'map_96');runConverter([...args,...models,'--out',second]);assert.equal(JSON.parse(fs.readFileSync(path.join(second,'wow-object-import.json'),'utf8')).installed[0].crc,obj.installed[0].crc);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('zero converted and positive converted but zero placed never publish; terrain-only remains explicit',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-map-zero-'));
 try{
  const f=fixture(root),args=['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir],models=['--ymir-root',f.ymir,'--property-dir',f.property];
  const mf=path.join(f.bundle,'terrain-bundle.json'),ef=path.join(f.bundle,'objects','model-export.json'),inf=path.join(f.bundle,'objects','inventory.json');
  const original=fs.readFileSync(mf),originalExport=fs.readFileSync(ef),originalInventory=fs.readFileSync(inf);
  const m=JSON.parse(original),e=JSON.parse(originalExport);
  m.modelExport.converted=0;m.modelExport.failed=1;e.converted=0;e.failed=1;e.assets[0].status='failed';
  fs.writeFileSync(mf,JSON.stringify(m));fs.writeFileSync(ef,JSON.stringify(e));
  const no=path.join(f.ymir,'zero_converted');
  assert.equal(runConverter(['--inspect','--bundle',f.bundle]).capabilities.modelImportSupported,false);
  assert.throws(()=>runConverter([...args,...models,'--out',no]),/No verified native models/);assert.equal(fs.existsSync(no),false);
  const terrain=path.join(f.ymir,'terrain_only');runConverter([...args,'--out',terrain]);assert.equal(fs.existsSync(terrain),true);
  const before=fs.readFileSync(path.join(terrain,'Setting.txt'));
  fs.writeFileSync(mf,original);fs.writeFileSync(ef,originalExport);
  const inventory=JSON.parse(originalInventory);inventory.placements[0].position[0]+=100000;
  fs.writeFileSync(inf,JSON.stringify(inventory));
  const outside=path.join(f.ymir,'zero_placed');
  assert.throws(()=>runConverter([...args,...models,'--out',outside]),/zero verified object placements.*1 skipped/);assert.equal(fs.existsSync(outside),false);
  assert.deepEqual(fs.readFileSync(path.join(terrain,'Setting.txt')),before);
  assert.equal(fs.existsSync(path.join(f.ddsDir,'tree_17.dds')),false);
  assert.equal(fs.readdirSync(f.property,{recursive:true}).some(n=>String(n).endsWith('.prb')),false);
  assert.deepEqual(fs.readFileSync(ef),originalExport);
  assert.throws(()=>runConverter([...args,...models,'--out',terrain]),/new directory/);assert.deepEqual(fs.readFileSync(path.join(terrain,'Setting.txt')),before);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('partial map has explicit incomplete result and retains verified placements',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-map-partial-'));
 try{
  const f=fixture(root),mf=path.join(f.bundle,'terrain-bundle.json'),inf=path.join(f.bundle,'objects','inventory.json'),ef=path.join(f.bundle,'objects','model-export.json');
  const m=JSON.parse(fs.readFileSync(mf)),i=JSON.parse(fs.readFileSync(inf)),e=JSON.parse(fs.readFileSync(ef));
  i.assets.push({type:'M2',fileDataID:18});i.placements.push({...i.placements[0],fileDataID:18,uniqueId:2});
  m.objectInventory.assetCount=2;m.objectInventory.placementCount=2;m.modelExport.failed=1;
  e.failed=1;e.assets.push({type:'M2',fileDataID:18,key:'M2:18:512',folder:'m2_18_s512',stem:'tree_18_s512',scaleRaw:512,scale:48,status:'failed',error:'native failure'});
  fs.writeFileSync(mf,JSON.stringify(m));fs.writeFileSync(inf,JSON.stringify(i));fs.writeFileSync(ef,JSON.stringify(e));
  const out=path.join(f.ymir,'partial'),result=runConverter(['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir,'--ymir-root',f.ymir,'--property-dir',f.property,'--out',out]);
  assert.equal(result.incomplete,true);assert.match(result.message,/INCOMPLETE/);assert.equal(result.objectImport.placed,1);assert.equal(result.objectImport.skipped,1);
  const persisted=JSON.parse(fs.readFileSync(path.join(out,'wow-import.json'),'utf8'));
  assert.equal(persisted.incomplete,true);assert.equal(persisted.coverageStatusVersion,1);assert.deepEqual(persisted.objectCoverage,{placed:1,skipped:1,converted:1,failed:1});
  assert.equal(JSON.parse(fs.readFileSync(path.join(out,'wow-object-import.json'),'utf8')).incomplete,true);
  assert.equal(runConverter(['--inspect','--bundle',f.bundle]).incomplete,true);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('legacy 633/12 metadata remains incomplete after reopen, including explicit terrain-only output',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-reopen-partial-'));
 try{
  const f=fixture(root),mf=path.join(f.bundle,'terrain-bundle.json'),m=JSON.parse(fs.readFileSync(mf));
  m.modelExport.converted=633;m.modelExport.failed=12;delete m.incomplete;fs.writeFileSync(mf,JSON.stringify(m));
  assert.equal(runConverter(['--inspect','--bundle',f.bundle]).incomplete,true);
  m.coverageStatusVersion=1;m.incomplete=false;fs.writeFileSync(mf,JSON.stringify(m));
  assert.equal(runConverter(['--inspect','--bundle',f.bundle]).incomplete,true);
  const out=path.join(f.ymir,'explicit_terrain');runConverter(['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir,'--out',out]);
  const report=JSON.parse(fs.readFileSync(path.join(out,'wow-import.json'),'utf8'));
  assert.equal(report.sourceBundleIncomplete,true);assert.equal(report.objectImportRequested,false);assert.equal(report.incomplete,false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('large terrain-only publication has authoring-only report even without models',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-large-terrain-only-'));
 try{
  const f=fixture(root),raw=path.join(f.bundle,'raw'),sample=fs.readFileSync(path.join(raw,'kalimdor_0_0.adt')),tex=fs.readFileSync(path.join(raw,'kalimdor_0_0_tex0.adt'));
  // 5x4 complete source ADTs => 10x8 native sectors at 96.
  for(let y=0;y<4;y++)for(let x=0;x<5;x++){
   if(!x&&!y)continue;
   const bytes=Buffer.from(sample);
   for(let p=0;p<bytes.length;){const n=bytes.readUInt32LE(p+4);if(bytes.toString('ascii',p,p+4)==='KNCM'){bytes.writeFloatLE(bytes.readFloatLE(p+8+104)-y*1600/3,p+8+104);bytes.writeFloatLE(bytes.readFloatLE(p+8+108)-x*1600/3,p+8+108);}p+=8+n;}
   fs.writeFileSync(path.join(raw,'kalimdor_'+y+'_'+x+'.adt'),bytes);
   fs.writeFileSync(path.join(raw,'kalimdor_'+y+'_'+x+'_tex0.adt'),tex);
  }
  const out=path.join(f.ymir,'large_terrain'),args=['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir];
  const inspection=runConverter(['--inspect','--bundle',f.bundle]);
  assert.equal(inspection.authoringOnly,true);assert.equal(inspection.capabilities.joltSizeSupported,false);
  const result=runConverter([...args,'--out',out]);assert.equal(result.authoringOnly,true);assert.match(result.message,/AUTHORING ONLY/);assert.doesNotMatch(result.message,/objects installed/);
  const report=JSON.parse(fs.readFileSync(path.join(out,'wow-import.json'),'utf8'));
  assert.equal(report.authoringOnly,true);assert.equal(report.compiledJoltSupported,false);assert.equal(report.objectImportRequested,false);
  assert.equal(fs.existsSync(path.join(out,'collision-bindings.json')),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('terrain DDS aliases preserve old bytes, deterministic TextureSet, opacity and splats',()=>{
 const {repairInstalledTerrain}=require('../src/js/3D/exporters/Metin2TerrainOpacity');
 const {install}=require('../tools/metin2-install-terrain-splats.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-dds-alias-'));
 try{
  const f=fixture(root),args=['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir];
  fs.mkdirSync(f.ddsDir,{recursive:true});const old=path.join(f.ddsDir,'grass_7.dds'),source=fs.readFileSync(path.join(f.bundle,'dds','grass_7.dds')),edited=Buffer.from(source);edited[136]=123;fs.writeFileSync(old,edited);
  const out=path.join(f.ymir,'alias_map'),out2=path.join(f.ymir,'alias_map2'),alias='terrain_7_'+hash(source)+'.dds';
  runConverter([...args,'--out',out]);runConverter([...args,'--out',out2]);
  const report=JSON.parse(fs.readFileSync(path.join(out,'wow-import.json'),'utf8')),report2=JSON.parse(fs.readFileSync(path.join(out2,'wow-import.json'),'utf8'));
  assert.equal(report.installedTerrainDDS.version,1);assert.equal(report.installedTerrainDDS.entries[0].installedFile,alias);
  assert.deepEqual(report.installedTerrainDDS,report2.installedTerrainDDS);assert.equal(report.textureSet,report2.textureSet);
  assert.match(report.textureSet,/terrain_[a-f0-9]{64}\.txt$/);
  assert.ok(fs.readFileSync(path.join(f.ymir,...report.textureSet.split('\\')),'utf8').includes('/'+alias+'"'));
  assert.deepEqual(fs.readFileSync(old),edited);assert.deepEqual(fs.readFileSync(path.join(f.ddsDir,alias)),source);
  assert.equal(fs.readFileSync(path.join(f.bundle,'textureset','old.txt'),'utf8'),f.oldSet);
  assert.throws(()=>install(f.bundle,out,f.ymir,()=>{}),/not opaque/);
  repairInstalledTerrain({bundleRoot:f.bundle,mapDir:out,ymirRoot:f.ymir});
  assert.deepEqual(install(f.bundle,out,f.ymir,()=>{}),{installed:4,sectors:4});
  assert.deepEqual(fs.readFileSync(old),edited);
  fs.writeFileSync(path.join(f.ddsDir,alias),edited);
  assert.throws(()=>runConverter([...args,'--out',path.join(f.ymir,'tampered_alias')]),/Content-addressed terrain DDS conflict/);
  assert.throws(()=>repairInstalledTerrain({bundleRoot:f.bundle,mapDir:out2,ymirRoot:f.ymir,useBundleTextures:true}),/differs from bundle/);
  assert.equal(fs.existsSync(path.join(f.ymir,'tampered_alias')),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('terrain alias rollback never weakens model fixed-binding rejection',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-dds-alias-model-'));
 try{
  const f=fixture(root),args=['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir];
  fs.mkdirSync(f.ddsDir,{recursive:true});const terrain=path.join(f.ddsDir,'grass_7.dds'),model=path.join(f.ddsDir,'tree_17.dds');
  fs.writeFileSync(terrain,'old terrain');fs.writeFileSync(model,'old model');
  const out=path.join(f.ymir,'model_conflict');
  assert.throws(()=>runConverter([...args,'--ymir-root',f.ymir,'--property-dir',f.property,'--out',out]),/asset already exists with different contents/);
  assert.equal(fs.existsSync(out),false);assert.deepEqual(fs.readdirSync(f.ddsDir).sort(),['grass_7.dds','tree_17.dds']);
  assert.equal(fs.readFileSync(terrain,'utf8'),'old terrain');assert.equal(fs.readFileSync(model,'utf8'),'old model');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('terrain DDS alias reserves fixed GR2 material paths and preserves variable-scale UVs',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-dds-alias-reserve-'));
 try{
  const f=fixture(root),args=['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir],manifestPath=path.join(f.bundle,'terrain-bundle.json'),manifest=JSON.parse(fs.readFileSync(manifestPath));
  const source=path.join(f.bundle,'dds','grass_7.dds'),bytes=fs.readFileSync(source);bytes[136]=123;const name='tree_17.dds',newSource=path.join(f.bundle,'dds',name);
  fs.renameSync(source,newSource);fs.writeFileSync(newSource,bytes);
  manifest.dds[0].file=name;manifest.dds[0].sha256=hash(bytes);fs.writeFileSync(manifestPath,JSON.stringify(manifest));
  fs.writeFileSync(path.join(f.bundle,'textureset','old.txt'),f.oldSet.replace('grass_7.dds',name));
  const out=path.join(f.ymir,'model_and_terrain'),alias='terrain_7_'+hash(bytes)+'.dds';
  const map=runConverter([...args,'--ymir-root',f.ymir,'--property-dir',f.property,'--out',out]);
  assert.equal(map.objectImport.placed,1);assert.deepEqual(fs.readFileSync(path.join(f.ddsDir,alias)),bytes);
  assert.notDeepEqual(fs.readFileSync(path.join(f.ddsDir,name)),bytes);assert.equal(hash(fs.readFileSync(path.join(f.ddsDir,name))),JSON.parse(fs.readFileSync(path.join(f.bundle,'objects','model-export.json'))).assets[0].dds[0].sha256);
  const out85=path.join(f.ymir,'alias_85');runConverter([...args,'--world-scale','85','--out',out85]);
  const report=JSON.parse(fs.readFileSync(path.join(out85,'wow-import.json'),'utf8'));
  assert.equal(report.cmPerWowUnit,85);assert.equal(report.installedTerrainDDS.entries[0].installedFile,alias);
  assert.ok(Math.abs(report.textureUVScales[7]-4*96/85)<1e-8);
  assert.deepEqual(fs.readFileSync(path.join(f.ddsDir,alias)),bytes);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('case-equivalent existing terrain filename is preserved without ambiguous DDS path',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-dds-case-'));
 try{
  const f=fixture(root),out=path.join(f.ymir,'case_map'),source=fs.readFileSync(path.join(f.bundle,'dds','grass_7.dds'));fs.mkdirSync(f.ddsDir,{recursive:true});
  fs.writeFileSync(path.join(f.ddsDir,'GRASS_7.DDS'),source);
  runConverter(['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir,'--out',out]);
  const report=JSON.parse(fs.readFileSync(path.join(out,'wow-import.json'),'utf8'));assert.equal(report.installedTerrainDDS.entries[0].installedFile,'terrain_7_'+hash(source)+'.dds');
  assert.deepEqual(fs.readFileSync(path.join(f.ddsDir,'GRASS_7.DDS')),source);assert.equal(fs.readdirSync(f.ddsDir).length,2);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('advanced material installer consumes opaque terrain alias and preserves original DDS and bundle',async()=>{
 const {captureTerrainMaterials}=require('../src/js/3D/exporters/Metin2TerrainMaterials');
 const {install}=require('../tools/metin2-install-terrain-materials.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-dds-alias-materials-'));
 try{
  const f=fixture(root),mf=path.join(f.bundle,'terrain-bundle.json'),m=JSON.parse(fs.readFileSync(mf)),file=path.join(f.bundle,'dds','grass_7.dds');
  const opaque=fs.readFileSync(file);opaque[128]=255;opaque[129]=255;fs.writeFileSync(file,opaque);
  m.mapDir='kalimdor';m.tiles=[0];m.dds[0].sha256=hash(opaque);fs.writeFileSync(mf,JSON.stringify(m));
  const raw=name=>fs.readFileSync(path.join(f.bundle,'raw',name)),wdt=raw('kalimdor.wdt'),adt=raw('kalimdor_0_0.adt'),tex=raw('kalimdor_0_0_tex0.adt'),sourceBLP=Buffer.from('synthetic BLP');
  const lazy=b=>({raw:Buffer.alloc(1),processAllBlocks(){this.raw=Buffer.from(b);}});
  const casc={getFileByName:async()=>lazy(wdt),getFile:async id=>lazy(({100:adt,101:tex,7:sourceBLP})[id])};
  class WDTLoader{constructor(){this.entries=[{rootADT:100,tex0ADT:101}];}async load(){}}
  class BLPFile{constructor(){this.width=1;this.height=1;this.encoding=3;this.alphaDepth=8;this.alphaEncoding=0;this.mapCount=1;}toUInt8Array(){return Uint8Array.from([11,22,33,255]);}}
  const captured=await captureTerrainMaterials({bundleRoot:f.bundle,casc,listfile:{},WDTLoader,BLPFile});
  fs.mkdirSync(f.ddsDir,{recursive:true});const oldFile=path.join(f.ddsDir,'grass_7.dds'),edited=Buffer.from(opaque);edited[136]=123;fs.writeFileSync(oldFile,edited);
  const out=path.join(f.ymir,'alias_advanced'),args=['--bundle',f.bundle,'--textureset-dir',f.sets,'--dds-dir',f.ddsDir,'--out',out];
  runConverter(args);
  const report=JSON.parse(fs.readFileSync(path.join(out,'wow-import.json'))),alias=path.join(f.ddsDir,report.installedTerrainDDS.entries[0].installedFile);
  assert.notEqual(alias,oldFile);assert.deepEqual(fs.readFileSync(alias),opaque);
  const first=install(f.bundle,captured.directory,out,f.ymir,()=>{});assert.equal(first.sectors,4);assert.equal(first.installed,5);
  assert.equal(install(f.bundle,captured.directory,out,f.ymir,()=>{}).installed,0);
  assert.ok(fs.existsSync(path.join(out,'000000','wow-terrain-material-v1.bin')));
  assert.ok(fs.existsSync(path.join(out,'000000','wow-splat-bound.bin')));
  assert.deepEqual(fs.readFileSync(oldFile),edited);assert.deepEqual(fs.readFileSync(file),opaque);
  assert.equal(fs.readFileSync(path.join(f.bundle,'textureset','old.txt'),'utf8'),f.oldSet);
  fs.writeFileSync(alias,edited);assert.throws(()=>install(f.bundle,captured.directory,out,f.ymir,()=>{}),/differs from bundle/);
  assert.deepEqual(fs.readFileSync(oldFile),edited);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
