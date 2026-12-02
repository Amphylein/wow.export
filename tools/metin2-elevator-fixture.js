'use strict';
// Build a reproducible synthetic GR2/AMPHYCOL fixture using the same actual
// export transaction as the WoW UI. Requires the user's local Granny SDK exe.
const fs=require('node:fs/promises'),path=require('node:path');
const {makeElevatorFixture}=require('../tests/fixtures/metin2-elevator');
const {exportStatic,m2Collision}=require('../src/js/3D/exporters/Metin2Export');
async function main(){
 const args=process.argv.slice(2);
 if(!args.length||args[0]==='--help'){
  console.log('Usage: node tools/metin2-elevator-fixture.js <new output dir> [--texture absolute existing DDS] [--no-collision-generator]');
  return;
 }
 const directory=path.resolve(args.shift());
 let texture='',generator=true;
 while(args.length){
  const flag=args.shift();
  if(flag==='--texture'&&!texture&&args.length)texture=args.shift();
  else if(flag==='--no-collision-generator')generator=false;
  else throw Error('Unknown fixture option '+flag);
 }
 if(!process.env.M2_GR2_CONVERTER)throw Error('Set M2_GR2_CONVERTER to the rebuilt native converter');
 if(generator&&!process.env.M2_AMPHYCOL_GENERATOR)throw Error('Set M2_AMPHYCOL_GENERATOR or use --no-collision-generator (visual-only)');
 const f=makeElevatorFixture();
 let materials=[],prefix='';
 if(texture){
  if(!path.isAbsolute(texture)||path.extname(texture).toLowerCase()!=='.dds')throw Error('Select an absolute existing .dds texture');
  const bytes=await fs.readFile(texture);
  if(bytes.length<128||bytes.toString('ascii',0,4)!=='DDS ')throw Error('Invalid DDS texture');
  const width=bytes.readUInt32LE(16),height=bytes.readUInt32LE(12);
  if(!width||!height||width>16384||height>16384)throw Error('Invalid DDS dimensions');
  prefix=path.dirname(texture);materials=[{name:'lift_surface',file:texture,textureSize:[width,height]}];
 }
 const config={metin2Scale:1,metin2Pivot:'original',metin2WriteGr2:true,metin2WriteRig:true,
  metin2PlatformBone:1,metin2PlatformClip:'M2_1_0',metin2WriteAmphycol:generator,metin2WritePreview:true,
  metin2WriteDDS:false,metin2TexturePrefix:prefix,metin2PreserveFx:false,modelsExportTextures:!!texture,
  metin2Gr2ConverterPath:process.env.M2_GR2_CONVERTER,metin2GeneratorPath:process.env.M2_AMPHYCOL_GENERATOR||''};
 const files=await exportStatic(path.join(directory,'elevator.obj'),f.obj,m2Collision(f.m2),config,{isCancelled:()=>false},{type:'M2',fileDataID:null,syntheticFixture:true},materials);
 const manifest=JSON.parse(await fs.readFile(path.join(directory,'elevator.metin2.platform.json'),'utf8'));
 if(manifest.staticTriangleCount!==24||manifest.platformTriangleCount!==12||manifest.translationBoundsCm.max[2]!==400||manifest.clipIndex!==0)
  throw Error('Unexpected fixture manifest');
 console.log(JSON.stringify({files,manifest},null,2));
}
main().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
