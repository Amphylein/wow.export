'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {nativeRotation,yprMatrix,propertyText,allocateCRC,recordPropertyCRC,assertReusablePropertyCRC,areaText,buildPlacementRows}=require('../src/js/3D/exporters/Metin2MapNativeObjects');
test('upright source rotation maps to native roll; arbitrary rotations stay within quantization tolerance',()=>{
 assert.deepEqual(nativeRotation([0,90,0]).ypr,[0,0,0]);
 assert.deepEqual(nativeRotation([0,180,0]).ypr,[0,0,90]);
 const A=v=>[v[0],v[2],-v[1]],AT=v=>[v[0],-v[2],v[1]],apply=(m,v)=>m.map(row=>row.reduce((s,n,i)=>s+n*v[i],0));
 for(const r of [[12,38,72],[90,90,0],[-45.5,199.2,45.3],[0,270,0]]){
  const rot=nativeRotation(r);
  for(const v of [[1,0,0],[0,1,0],[0,0,1]]){
   const expected=AT(apply(yprMatrix([r[1]-90,r[0],r[2]]),A(v))),actual=apply(yprMatrix(rot.ypr),v);
   assert.ok(Math.hypot(...expected.map((x,i)=>x-actual[i]))<.03);
  }
 }
});
test('native property CRC skips reserved/used and emits YPRT building schema',()=>{
 const used=new Set([1]),crc=allocateCRC('x',used,v=>v.endsWith('#0')?'00000001':'00000002');
 assert.equal(crc,2);assert.equal(used.has(2),true);
 assert.match(propertyText(2,'wow_m2_17','d:/ymir work/wow/map_assets/model.gr2'),/^YPRT\r\n2\r\npropertytype\t\t"Building"/);
 assert.throws(()=>propertyText(2,'bad name','d:/ymir work/model.gr2'),/Invalid/);
});
test('native placement uses negative Y and absolute Z; missing scale variants are reported',()=>{
 const p={type:'M2',fileDataID:17,uniqueId:1,scaleRaw:1024,mapLocalCm:[26000,100,1234],sourceRotation:[0,180,0]};
 const plan={mapSize:[2,2],positions:[p,{...p,uniqueId:2,scaleRaw:512}],outside:[],blocked:[]};
 const out=buildPlacementRows(plan,new Map([['M2:17',{crc:2}]]));
 assert.equal(out.placed.length,1);assert.equal(out.skipped.length,1);
 assert.deepEqual(out.rows.get('001000')[0].position,[26000,-100,1234]);
 assert.match(areaText(out.rows.get('001000')),/26000\.000000 -100\.000000 1234\.000000\r\n    2\r\n    0\.000000#0\.000000#90\.000000/);
 assert.match(areaText(out.rows.get('001000')),/ObjectCount 1/);
});


test('unrelated duplicate legacy CRCs are blocked from allocation and ambiguous reuse',()=>{
 const catalog={used:new Set(),first:new Map(),duplicates:new Map()};
 recordPropertyCRC(catalog,1740984444,'devils_dragon_island/mtthunder_thorn01.prb');
 recordPropertyCRC(catalog,1740984444,'devils_dragon_island/thing/obj_mtthund_thorn01.prb');
 recordPropertyCRC(catalog,1740984444,'third.prb');
 recordPropertyCRC(catalog,9,'other.prb');
 assert.deepEqual(catalog.duplicates.get(1740984444),['devils_dragon_island/mtthunder_thorn01.prb','devils_dragon_island/thing/obj_mtthund_thorn01.prb','third.prb']);
 const reserved=new Set([10]);catalog.used.add(10);
 const values=[1740984444,9,10,11];
 const crc=allocateCRC('new',catalog.used,seed=>values[Number(seed.split('#').pop())].toString(16).padStart(8,'0'));
 assert.equal(crc,11);
 assert.throws(()=>assertReusablePropertyCRC(1740984444,catalog,reserved,'old.prb'),/Ambiguous/);
 assert.throws(()=>assertReusablePropertyCRC(10,catalog,reserved,'old.prb'),/Reserved/);
 assertReusablePropertyCRC(9,catalog,reserved,'other.prb');
});

for(const mode of ['baked','instance'])test(mode+' native installation publishes matching model, property, collision and placements; reuses identical files and rejects conflicts',()=>{
 const native=mode==='instance';
 const {importNativeObjects}=require('../src/js/3D/exporters/Metin2MapNativeObjects');
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wow-native-map-'));
 const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
 const bundleRoot=path.join(root,'bundle'),ymirRoot=path.join(root,'ymir'),propertyRoot=path.join(root,'editor','Property'),ddsDir=path.join(ymirRoot,'terrain','wow');
 const folder=native?'m2_17':'m2_17_s512',baseStem=native?'tree_17':'tree_17_s512',stem=baseStem+'.metin2',dir=path.join(bundleRoot,'objects','models',folder),prefix='d:/ymir work/terrain/wow';
 const asset={type:'M2',fileDataID:17,key:native?'M2:17':'M2:17:512',folder,stem:baseStem,scaleRaw:native?1024:512,scale:native?96:48,status:'converted',gr2:folder+'/'+stem+'.gr2',amphycol:folder+'/'+stem+'.amphycol',report:folder+'/'+stem+'.collision.json',collision:'generated',dds:[]};
 const inventory={assets:[{type:'M2',fileDataID:17}],placements:[{type:'M2',fileDataID:17,scaleRaw:512},...(native?[{type:'M2',fileDataID:17,scaleRaw:1536}]:[])]};
 const metadata={path:'objects/model-export.json',converted:1,failed:0,...(native?{objectScaling:'instance'}:{})};
 const pos={type:'M2',fileDataID:17,uniqueId:1,scaleRaw:512,mapLocalCm:[26000,100,1234],sourceRotation:[0,180,0]};
 const plan={mapSize:[2,2],positions:[pos,...(native?[{...pos,uniqueId:2,scaleRaw:1536,mapLocalCm:[26500,100,1234]}]:[])],outside:[],blocked:[],unresolvedCount:0};
 const write=(file,data)=>fs.writeFileSync(file,data);
 const mkdir=p=>fs.mkdirSync(p,{recursive:true});
 const installFile=(src,dest,created)=>{
  const bytes=fs.readFileSync(src);
  if(fs.existsSync(dest)){if(!fs.readFileSync(dest).equals(bytes))throw Error('existing conflict: '+dest);return;}
  fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL);created.push(dest);
 };
 try{
  for(const p of [dir,ymirRoot,propertyRoot])mkdir(p);
  write(path.join(propertyRoot,'reserve'),'123\n');
  const legacyA=path.join(propertyRoot,'legacy_a.prb'),legacyB=path.join(propertyRoot,'legacy_b.prb');
  const legacyText='YPRT\r\n1740984444\r\npropertytype\t"Building"\r\n';
  write(legacyA,legacyText);write(legacyB,legacyText);
  const dds=Buffer.alloc(144);dds.write('DDS ');dds.writeUInt32LE(124,4);dds.writeUInt32LE(1,12);dds.writeUInt32LE(1,16);dds.writeUInt32LE(1,28);dds.writeUInt32LE(32,76);dds.write('DXT5',84);
  const texture={file:'tree_17.dds',sha256:hash(dds),format:'BC3_UNORM',width:1,height:1,mips:1};
  asset.dds=[{file:folder+'/'+texture.file,sha256:texture.sha256}];
  const report={version:2,source:{type:'M2',fileDataID:17},units:'centimetres',axis:'Z-up',scale:native?96:48,pivotMode:'original',rotationDegreesXYZ:[0,0,0],gr2:{backend:'granny-sdk',nativeDecoder:'native-read-pass',roundtripGeometry:'pass',outputTriangles:3},collisionTriangles:1,amphycolWritten:true,validation:'reader-validated',dds:[texture],materialBindings:[{texture:prefix+'/'+texture.file}]};
  write(path.join(dir,texture.file),dds);write(path.join(dir,stem+'.gr2'),'synthetic GR2 fixture');write(path.join(dir,stem+'.amphycol'),'AMPHYCOLsynthetic collision fixture');
  asset.gr2Sha256=hash(fs.readFileSync(path.join(dir,stem+'.gr2')));asset.amphycolSha256=hash(fs.readFileSync(path.join(dir,stem+'.amphycol')));
  write(path.join(dir,stem+'.collision.json'),JSON.stringify(report));write(path.join(bundleRoot,'objects','model-export.json'),JSON.stringify({version:native?2:1,...(native?{objectScaling:'instance'}:{}),converted:1,failed:0,assets:[asset]}));
  function run(name,large=false,allow=false){
   const stage=path.join(root,name+'-stage'),output=path.join(ymirRoot,name),created=[];
   mkdir(path.join(stage,'001000'));
   const activePlan=large?{...plan,mapSize:[13,9],cmPerWowUnit:native?85:96}:plan;
   try{
    const result=importNativeObjects({fs,path,hash,bundleRoot,inventory,metadata,plan:activePlan,ymirRoot,propertyRoot,ddsDir,stage,output,texturePrefix:prefix,created,installFile,largeMapAuthoring:allow});
    return {stage,output,created,result};
   }catch(e){for(const dest of created.reverse())fs.unlinkSync(dest);throw e;}
  }
  const first=run('map_a');
  assert.equal(first.result.placed,native?2:1);assert.equal(first.result.skipped,0);assert.equal(first.created.length,4);
  const crc=first.result.installed[0].crc;
  assert.notEqual(crc,123);assert.notEqual(crc,1740984444);
  assert.deepEqual(first.result.duplicatePropertyCRCs,[{crc:1740984444,files:['legacy_a.prb','legacy_b.prb']}]);
  assert.equal(fs.readFileSync(legacyA,'utf8'),legacyText);assert.equal(fs.readFileSync(legacyB,'utf8'),legacyText);
  assert.match(fs.readFileSync(first.result.installed[0].property,'utf8'),/^YPRT\r\n\d+\r\npropertytype/);
  const area=fs.readFileSync(path.join(first.stage,'001000','AreaData.txt'),'utf8');
  assert.match(area,new RegExp('ObjectCount '+(native?2:1)));
  if(native){assert.match(area,/ObjectScaleVersion 1/);assert.match(area,/scale32=3f000000/);assert.match(area,/scale32=3fc00000/);assert.deepEqual(first.result.placements.map(p=>p.crc),[crc,crc]);}
  else assert.doesNotMatch(area,/ObjectScaleVersion|scale32=/);
  assert.equal(fs.readFileSync(path.join(first.stage,'amphy-editor-mode.txt'),'utf8'),'absolute-z-v1\n');
  const bindings=JSON.parse(fs.readFileSync(path.join(first.stage,'collision-bindings.json'),'utf8'));
  assert.equal(bindings.assets[crc].basis,'render');
  assert.equal(bindings.assets[crc].allowUniformScale,native?true:undefined);
  if(native){delete metadata.objectScaling;assert.throws(()=>run('map_wrong_mode'),/scaling mode mismatch/);metadata.objectScaling='instance';}
  assert.equal(fs.readFileSync(path.resolve(first.output,bindings.assets[crc].collision),'utf8'),'AMPHYCOLsynthetic collision fixture');
  assert.throws(()=>run('map_large_refused',true),/Large map authoring/);
  const large=run('map_large',true,true);
  assert.equal(large.result.authoringOnly,true);assert.equal(large.result.compiledJoltSupported,false);
  assert.equal(large.result.placed,native?2:1);assert.equal(large.created.length,0);
  assert.equal(fs.readFileSync(path.join(large.stage,'amphy-editor-mode.txt'),'utf8'),'absolute-z-v1\n');
  if(native)assert.equal(large.result.placements[0].scale,Math.fround(.5*85/96));
  const second=run('map_b');assert.equal(second.created.length,0);assert.equal(second.result.installed[0].crc,crc);
  const ambiguous=path.join(propertyRoot,'duplicate_generated.prb');write(ambiguous,fs.readFileSync(first.result.installed[0].property));
  assert.throws(()=>run('map_ambiguous'),/Ambiguous existing generated property CRC/);fs.unlinkSync(ambiguous);
  const dest=path.join(ddsDir,texture.file);write(dest,'user edit');
  assert.throws(()=>run('map_c'),/existing conflict/);assert.equal(fs.readFileSync(dest,'utf8'),'user edit');
  write(dest,dds);write(path.join(dir,stem+'.gr2'),'changed model');
  assert.throws(()=>run('map_changed'),/GR2 hash/);write(path.join(dir,stem+'.gr2'),'synthetic GR2 fixture');
  write(path.join(dir,texture.file),'corrupt source');
  assert.throws(()=>run('map_d'),/DDS/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('instance placements reuse CRC and write exact scale32; baked maps stay unchanged',()=>{
 const p={type:'M2',fileDataID:17,uniqueId:1,scaleRaw:1024,mapLocalCm:[100,100,1234],sourceRotation:[0,180,0]};
 const plan={mapSize:[2,2],positions:[1024,512,1536,0,1].map((scaleRaw,i)=>({...p,uniqueId:i+1,scaleRaw})),outside:[],blocked:[]};
 const out=buildPlacementRows(plan,new Map([['M2:17',{crc:2}]]),'instance');
 assert.equal(out.placed.length,3);assert.equal(out.skipped.length,2);
 assert.deepEqual(out.placed.map(v=>v.crc),[2,2,2]);
 assert.deepEqual(out.placed.map(v=>v.scale),[1,.5,1.5]);
 const text=areaText(out.rows.get('000000'));
 assert.match(text,/^AreaDataFile\r\nObjectScaleVersion 1\r\n/);
 assert.match(text,/scale32=3f000000/);assert.match(text,/scale32=3fc00000/);
 assert.equal((text.match(/scale32=/g)||[]).length,2);
 assert.doesNotMatch(areaText([out.rows.get('000000')[0]]),/ObjectScaleVersion|scale32=/);
 const legacy=buildPlacementRows(plan,new Map([['M2:17:512',{crc:3}]]));
 assert.equal(legacy.placed.length,1);assert.doesNotMatch(areaText(legacy.rows.get('000000')),/ObjectScaleVersion|scale32=/);
});
