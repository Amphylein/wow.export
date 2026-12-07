/*!
 wow.export extension - Metin2 static asset export
 License: MIT (see repository LICENSE)
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const run = promisify(execFile);
const { measureVertices } = require('./Metin2Measurements');
const { previewHtml } = require('./Metin2Preview');
const { prepareTextures, writeGr2 } = require('./Metin2NativeAdapters');
const { bindMaterials } = require('./Metin2FxMaterials');
const { mirrorDDS } = require('./Metin2DDSMirror');
const { publishTextureIndex,readRegular } = require('./Metin2TextureStore');

function checkMesh(verts,indices,label) {
 if(!verts || !indices || verts.length%3 || indices.length%3) throw new Error(label+': missing or malformed triangle data');
 if(verts.length>3000000 || indices.length>3000000) throw new Error(label+': exceeds initial one-million vertex/triangle export limit');
 for(const v of verts) if(!Number.isFinite(v)) throw new Error(label+': non-finite vertex');
 for(const i of indices) if(!Number.isSafeInteger(i)||i<0||i>=verts.length/3) throw new Error(label+': invalid index');
}

function numberSetting(value,name,def=0) {
 if(value===undefined||value===null) value=def;
 if(value===''||!Number.isFinite(Number(value))) throw new Error('Invalid '+name);
 return Number(value);
}

function profileTransform(config,vertices,indices) {
 checkMesh(vertices,indices,'Render mesh');
 if(!indices.length) throw new Error('No selected render triangles for Metin2 export');
 const scale=numberSetting(config.metin2Scale,'scale',1);
 if(scale<=0||scale>100000) throw new Error('Scale must be positive and at most 100000');
 const angles=['X','Y','Z'].map(a=>numberSetting(config['metin2Rotation'+a], 'rotation '+a));
 const [cx,cy,cz]=angles.map(a=>Math.cos(a*Math.PI/180));
 const [sx,sy,sz]=angles.map(a=>Math.sin(a*Math.PI/180));
 // Source exporter uses (x, z, -y). Undo this proper rotation, then apply
 // optional user rotation in target axes (extrinsic X, Y, Z in that order).
 const rotate=(x,y,z)=>{
  [y,z]=[-z,y];
  [y,z]=[cx*y-sx*z,sx*y+cx*z];
  [x,z]=[cy*x+sy*z,-sy*x+cy*z];
  return [cz*x-sz*y,sz*x+cz*y,z];
 };
 const linear=(x,y,z)=>rotate(x,y,z).map(v=>v*scale);
 const minimum=[Infinity,Infinity,Infinity],maximum=[-Infinity,-Infinity,-Infinity];
 for(const index of new Set(indices)) {
  const p=linear(vertices[3*index],vertices[3*index+1],vertices[3*index+2]);
  for(let k=0;k<3;k++){minimum[k]=Math.min(minimum[k],p[k]);maximum[k]=Math.max(maximum[k],p[k]);}
 }
 const pivotMode=config.metin2Pivot||'original';
 let pivot=[0,0,0];
 if(pivotMode==='bottom'||pivotMode==='center'){
  pivot=minimum.map((v,k)=>(v+maximum[k])/2);
  if(pivotMode==='bottom')pivot[2]=minimum[2];
 } else if(pivotMode==='custom'){
  pivot=['X','Y','Z'].map(a=>numberSetting(config['metin2Pivot'+a], 'pivot '+a));
 } else if(pivotMode!=='original')throw new Error('Unknown Metin2 pivot mode');
 const point=(x,y,z)=>linear(x,y,z).map((v,k)=>{
  const result=Math.fround(v-pivot[k]); // same float32 precision as target codec
  if(!Number.isFinite(result))throw new Error('Transformed position outside float32 range');
  return result;
 });
 return {scale,angles,pivotMode,pivot,point,normal:rotate,
  boundsCm:{min:minimum.map((v,k)=>v-pivot[k]),max:maximum.map((v,k)=>v-pivot[k])}};
}

function safeLine(value) {
 const s=String(value??'');
 if(/[\r\n\0]/.test(s))throw new Error('Invalid OBJ name or path');
 return s;
}

function renderIndices(obj) {
 const indices=[];
 for(const m of obj.meshes){
  const offset=m.vertexOffset||0;
  if(!Number.isSafeInteger(offset)||offset<0||m.triangles.length%3)throw new Error('Invalid render mesh range');
  for(const i of m.triangles)indices.push(i+offset);
 }
 return indices;
}

function renderObj(obj,t) {
 const indices=renderIndices(obj);
 checkMesh(obj.verts,indices,'Render mesh');
 const used=Array.from(new Set(indices)).sort((a,b)=>a-b);
 const indexMap=new Map(used.map((i,n)=>[i,n+1]));
 const lines=['# Metin2 static asset: centimetres, Z-up','o '+safeLine(obj.name||'Mesh')];
 if(obj.mtl)lines.push('mtllib '+safeLine(obj.mtl));
 const normal=!!obj.normals?.length;
 if(normal && obj.normals.length!==obj.verts.length)throw new Error('Invalid render normals');
 const layers=obj.uvs||[];
 for(const layer of layers)if(layer.length!==obj.verts.length/3*2)throw new Error('Invalid render UV array');
 if(obj.colors && obj.colors.length!==obj.verts.length/3*4)throw new Error('Invalid vertex color array');
 function numericLine(prefix,values) {
  if(values.some(v=>!Number.isFinite(v)))throw new Error('Non-finite '+prefix+' value');
  lines.push(prefix+' '+values.join(' '));
 }
 for(const i of used)numericLine('v',t.point(...Array.from(obj.verts.slice(i*3,i*3+3))));
 if(normal)for(const i of used)numericLine('vn',t.normal(...Array.from(obj.normals.slice(i*3,i*3+3))));
 if(obj.colors)for(const i of used)numericLine('vc',Array.from(obj.colors.slice(i*4,i*4+4)));
 for(let k=0;k<layers.length;k++)for(const i of used){
  const [u,v]=Array.from(layers[k].slice(i*2,i*2+2));
  numericLine(k===0?'vt':'vt'+(k+1),[u,obj.flip_uvs?1-v:v]);
 }
 for(const mesh of obj.meshes){
  lines.push('g '+safeLine(mesh.name||'Mesh'),'s 1');
  if(mesh.matName)lines.push('usemtl '+safeLine(mesh.matName));
  const offset=mesh.vertexOffset||0;
  const ref=i=>{
   const n=indexMap.get(i+offset);
   return normal?n+'/'+(layers.length?n:'')+'/'+n:layers.length?n+'/'+n:String(n);
  };
  for(let i=0;i<mesh.triangles.length;i+=3)lines.push('f '+[ref(mesh.triangles[i]),ref(mesh.triangles[i+1]),ref(mesh.triangles[i+2])].join(' '));
 }
 return lines.join('\n')+'\n';
}

function m2Collision(m2) {
 checkMesh(m2.collisionPositions,m2.collisionIndices,'M2 collision');
 return [{name:'M2_original',vertices:m2.collisionPositions,indices:m2.collisionIndices,
  totalTriangles:m2.collisionIndices.length/3,excludedTriangles:0}];
}

function wmoCollision(group,index,name) {
 // WMO v17 face selection: explicit collision or an ordinary render face
 // (not detail-only). Match the documented VMAP selection policy, not MOBA.
 if((group.flags&0x80)||(group.flags&0x4000000)||String(name).toLowerCase()==='antiportal')
  return {name:'WMO_'+index,vertices:[],indices:[],skipped:'unreachable/antiportal'};
 if(group.metin2UnsupportedCollisionChunks)throw new Error('WMO group '+index+': MPY2/MOVX not supported by this exporter');
 if(!group.indices?.length && !group.vertices?.length)return {name:'WMO_'+index,vertices:[],indices:[],totalTriangles:0,excludedTriangles:0};
 checkMesh(group.vertices,group.indices,'WMO group '+index);
 if(!group.materialInfo||group.materialInfo.length!==group.indices.length/3)
  throw new Error('WMO group '+index+': missing or mismatched MOPY/MPY2 face flags');
 const indices=[],flagCounts={},sourceFaces=[];
 for(let i=0;i<group.materialInfo.length;i++){
  const m=group.materialInfo[i];
  if(!m||!Number.isInteger(m.flags)||m.flags<0||m.flags>65535||!Number.isInteger(m.materialID)||m.materialID<0||m.materialID>65535)throw new Error('Invalid MOPY face '+i);
  if((m.flags&8)!==0||((m.flags&32)!==0&&(m.flags&4)===0)){
   indices.push(group.indices[i*3],group.indices[i*3+1],group.indices[i*3+2]);
   sourceFaces.push([i,m.flags,m.materialID]);
  }
  flagCounts[m.flags]=(flagCounts[m.flags]||0)+1;
 }
 return {name:'WMO_'+index,vertices:group.vertices,indices,totalTriangles:group.indices.length/3,
  excludedTriangles:group.indices.length/3-indices.length/3,flagCounts,sourceFaces,faceFormat:group.materialInfo32?'MPY2':'MOPY',indexFormat:group.indices32?'MOVX':'MOVI'};
}

function collisionObj(parts,t) {
 const lines=['# Original selected collision triangles; centimetres, Z-up','o OriginalCollision'];
 let offset=0,triangles=0;
 for(const part of parts){
  checkMesh(part.vertices,part.indices,part.name);
  if(!part.indices.length)continue;
  const used=Array.from(new Set(part.indices)).sort((a,b)=>a-b);
  const map=new Map(used.map((v,i)=>[v,offset+i+1]));
  for(const i of used)lines.push('v '+t.point(...Array.from(part.vertices.slice(i*3,i*3+3))).join(' '));
  lines.push('g '+safeLine(part.name));
  for(let i=0;i<part.indices.length;i+=3)lines.push('f '+[map.get(part.indices[i]),map.get(part.indices[i+1]),map.get(part.indices[i+2])].join(' '));
  offset+=used.length;triangles+=part.indices.length/3;
  if(offset>1000000||triangles>1000000)throw new Error('Combined collision exceeds initial export limit');
 }
 return {text:lines.join('\n')+'\n',vertices:offset,triangles};
}

// Optional external codec; no private code or binary is distributed here.
async function exportStatic(out, obj, parts, config, helper, metadata = {}, materials = null, diagnostic = null) {
 const selected = renderIndices(obj);
 if(diagnostic)await diagnostic('source-geometry',{renderVertices:obj.verts?.length/3||0,renderTriangles:selected.length/3,collisionGroups:parts.map(p=>({name:p.name,triangles:p.indices.length/3,totalTriangles:p.totalTriangles??null,excludedTriangles:p.excludedTriangles??null})),sourceFx:metadata.sourceFx??null,particleRecords:metadata.sourceParticles?.records?.length??0});
 const sourceMeasurement = measureVertices(obj.verts, selected, 'Y');
 const t = profileTransform(config, obj.verts, selected);
 let rig=null;
 const platformBone=config.metin2PlatformBone??-1;
 if(!Number.isInteger(platformBone)||platformBone<-2||platformBone>254)throw Error('Platform source bone must be -2 (auto), -1 (disabled) or 0..254');
 if(platformBone!==-1&&(!config.metin2WriteRig||metadata.type!=='M2'))throw Error('Platform collision split requires standalone native M2 rig export');
 if(config.metin2WriteRig===true&&metadata.type!=='M2'&&!config.metin2AnimateWmoDoodads)metadata={...metadata,warnings:[...(metadata.warnings||[]),'Standalone native rig option does not animate WMO; enable animated WMO doodads separately.']};
 if(config.metin2WriteRig===true&&metadata.type==='M2'){
  if(!config.metin2WriteGr2||!String(config.metin2Gr2ConverterPath||process.env.M2_GR2_CONVERTER||'').trim())throw Error('Native bone animation requires the native GR2 converter');
  if((config.metin2Billboards&&obj.meshes.some(m=>m.metin2BillboardParts))||(config.metin2Particles&&metadata.sourceParticles?.records?.length))throw Error('Native rig v1 cannot yet combine bone animation with embedded billboard/particle runtime on this asset');
  rig=require('./Metin2Rig').makeRig(obj.metin2RigSource,selected,t,platformBone!==-1?{platform:{bone:platformBone,clipName:config.metin2PlatformClip,whole:config.metin2PlatformWhole===true,emitCollision:config.metin2WriteAmphycol!==false}}:{});
  metadata={...metadata,rig:rig.report};
 }
 if(config.metin2AnimateWmoDoodads===true&&metadata.type==='WMO'){
  if(!config.metin2IncludeDoodads||!config.metin2WriteGr2||!String(config.metin2Gr2ConverterPath||process.env.M2_GR2_CONVERTER||'').trim())throw Error('Animated WMO doodads require baked doodads and native GR2');
  const combined=require('./Metin2WmoRig').combineWmoRig(obj,selected,t,obj.metin2DoodadRigs||[]);
  rig=combined.rig;metadata={...metadata,wmoRig:combined.report,...(rig?{rig:rig.report}:{})};
  // M2RIG 3 keeps identity-root meshes rigid, including static billboards and FX carriers.
  // Emitter-bearing and billboard-weighted doodads are never admitted to the moving rig.
 }
 const originalMaterials=(materials||[]).slice();
 let particles=[];
 const nativeFx=!!String(config.metin2Gr2ConverterPath||process.env.M2_GR2_CONVERTER||'').trim();
 if(config.metin2WriteGr2===true&&nativeFx&&config.metin2PreserveFx!==false){
  if(config.metin2Billboards===true)obj=require('./Metin2FxBillboard').expandBillboards(obj,t).obj;
  const fx=bindMaterials(obj,materials,{animateUV:config.metin2AnimateUV===true,animateColor:config.metin2AnimateColor===true});obj=fx.obj;materials=fx.materials;metadata={...metadata,fxMaterials:fx.report};
  if(config.metin2Particles===true){
   if(!config.metin2WriteDDS)throw Error('Embedded particles require DDS conversion');
   const collected=require('./Metin2FxParticles').collectParticles(metadata,originalMaterials,t);
   particles=collected.records;metadata={...metadata,fxParticles:collected.report};
   const used=new Set(materials.map(m=>m.name));
   for(const material of collected.extra)if(!used.has(material.name)){materials.push(material);used.add(material.name);}
  }
 }
 const targetDimensionsCm = t.boundsCm.max.map((v,k)=>v-t.boundsCm.min[k]);
 const stemName=path.basename(out,path.extname(out))+'.metin2';
 const render = renderObj(materials?.length?{...obj,mtl:stemName+'.mtl'}:obj, t);
 let platformCollision=null;
 if(rig?.platform){
  if(parts.length!==1||parts[0].indices!==obj.metin2RigSource.collisionIndices||parts[0].vertices!==obj.metin2RigSource.collisionPositions)throw Error('Platform split requires exact original M2 collision source');
  const original=parts[0];
  const split=(name,indices)=>({...original,name,indices,totalTriangles:indices.length/3,excludedTriangles:0});
  platformCollision=collisionObj([split('M2_moving_platform',rig.platform.platformIndices)],t);
  parts=[split('M2_stationary_frame',rig.platform.staticIndices)];
 }
 const collision = collisionObj(parts, t);
 if(diagnostic)await diagnostic('collision-input',{text:collision.text,triangles:collision.triangles,vertices:collision.vertices,scale:t.scale,pivot:t.pivot,pivotMode:t.pivotMode,rotation:t.angles});
 const output = path.resolve(out);
 const stem = path.basename(output, path.extname(output)) + '.metin2';
 const directory = path.dirname(output);
 const names = [stem+'.obj', stem+'.collision.json'];
 if(materials?.length)names.push(stem+'.mtl');
 const writeNativeGr2=config.metin2WriteGr2===true;
 if(writeNativeGr2)names.push(stem+'.gr2',stem+'.gr2.json');
 const writePreview=config.metin2WritePreview===true;
 if(writePreview)names.push(stem+'.preview.html');
 if (collision.triangles) names.push(stem+'.phys.obj');
 const useGenerator = config.metin2WriteAmphycol !== false && collision.triangles > 0;
 if (useGenerator) names.push(stem+'.amphycol', stem+'.generator.json');
 const usePlatformGenerator=config.metin2WriteAmphycol!==false&&!!platformCollision;
 if(platformCollision){
  names.push(stem+'.platform.phys.obj',stem+'.platform.json');
  if(usePlatformGenerator)names.push(stem+'.platform.amphycol',stem+'.platform.generator.json');
 }
 const cancel = () => { if (helper?.isCancelled()) throw new Error('Metin2 export cancelled'); };
 cancel();
 await fsp.mkdir(directory, { recursive:true });
 // Never overwrite Metin2 outputs, even if the ordinary exporter overwrites.
 for(const name of names) {
  try { await fsp.lstat(path.join(directory,name)); }
  catch(e) { if(e.code==='ENOENT') continue; throw e; }
  throw new Error('Metin2 output already exists: '+name);
 }
 const temporary = await fsp.mkdtemp(path.join(directory,'.metin2-export-'));
 const published = [];
 try {
  await fsp.writeFile(path.join(temporary,stem+'.obj'),render,'utf8');
  const nativeTextures=await prepareTextures(materials,directory,stem,temporary,config,cancel);
  const reusedLocal=[];
  for(const name of nativeTextures.files){
   const existing=await readRegular(path.join(directory,name));
   if(!existing){names.push(name);continue;}
   if(!existing.equals(await fsp.readFile(path.join(temporary,name))))throw Error('Local DDS conflict (not overwritten): '+name);
   reusedLocal.push(name);
  }
  if(writePreview)await fsp.writeFile(path.join(temporary,stem+'.preview.html'),previewHtml(render,collision.text,targetDimensionsCm),'utf8');
  if(materials?.length)await fsp.writeFile(path.join(temporary,stem+'.mtl'),nativeTextures.materials.map(m=>'newmtl '+safeLine(m.name)+'\nillum 1\nmap_Kd '+safeLine(m.file)+'\n').join('\n'),'utf8');
  if(collision.triangles)await fsp.writeFile(path.join(temporary,stem+'.phys.obj'),collision.text,'utf8');
  async function generateCollision(suffix,mesh){
   const executable = String(config.metin2GeneratorPath || process.env.M2_AMPHYCOL_GENERATOR || '').trim();
   if(!path.isAbsolute(executable))throw new Error('Set an absolute m2-asset-collision-import or m2-collision-generator executable path (or M2_AMPHYCOL_GENERATOR)');
   if(process.platform==='win32' && path.extname(executable).toLowerCase()!=='.exe')throw new Error('Select the generator .exe, not a script');
   await fsp.access(executable);
   const target = path.join(temporary,stem+suffix+'.amphycol');
   const report = path.join(temporary,stem+suffix+'.generator.json');
   cancel();
   // No shell expansion; all paths are distinct arguments. Exact mode only.
   try {
    await run(executable,['exact',path.join(temporary,stem+suffix+'.phys.obj'),target,report,'0.01'],{windowsHide:true,timeout:600000,maxBuffer:1024*1024});
   }catch(e){if(diagnostic){let nativeReport=null;try{nativeReport=await fsp.readFile(report,'utf8');}catch(readError){if(readError.code!=='ENOENT')throw readError;}await diagnostic('generator-failure',{exitCode:e.code??null,stderr:String(e.stderr||e.message).slice(0,4000),nativeReport});}throw new Error('AMPHYCOL generator failed: '+String(e.stderr||e.message).slice(0,2000));}
   cancel();
   const nativeReport=await fsp.readFile(report,'utf8');
   if(diagnostic)await diagnostic('generator-report',{nativeReport});
   const generated = JSON.parse(nativeReport);
   if(generated.source_triangles!==mesh.triangles||generated.output_triangles!==mesh.triangles||generated.within_budget!==true)
    throw new Error('Generator report does not match the selected original triangles');
   const handle=await fsp.open(target,'r');
   try {
    const magic=Buffer.alloc(8);
    const read=await handle.read(magic,0,8,0);
    if(read.bytesRead!==8||magic.toString('ascii')!=='AMPHYCOL')throw new Error('Invalid AMPHYCOL output magic');
   }finally{await handle.close();}
   // The generator already validates the scene when writing. Optional
   // independent read-back through the official executable next to it.
   const validator=path.join(path.dirname(executable),process.platform==='win32'?'amphycol-converter.exe':'amphycol-converter');
   let hasValidator=true;
   try{await fsp.access(validator);}catch(e){if(e.code!=='ENOENT')throw e;hasValidator=false;}
   if(hasValidator){
    try{await run(validator,['validate',target],{windowsHide:true,timeout:120000,maxBuffer:1024*1024});}
    catch(e){if(diagnostic)await diagnostic('reader-failure',{exitCode:e.code??null,stderr:String(e.stderr||e.message).slice(0,4000)});throw new Error('AMPHYCOL reader validation failed: '+String(e.stderr||e.message).slice(0,2000));}
    return 'reader-validated';
   }return 'generator-report-and-magic-only';
  }
  const validation=useGenerator?await generateCollision('',collision):'not-run';
  let platformManifest=null;
  if(platformCollision){
   await fsp.writeFile(path.join(temporary,stem+'.platform.phys.obj'),platformCollision.text,'utf8');
   const platformValidation=usePlatformGenerator?await generateCollision('.platform',platformCollision):'not-run';
   platformManifest={...rig.platform.manifest,gr2:stem+'.gr2',
    stationaryCollision:useGenerator?stem+'.amphycol':null,movingCollision:usePlatformGenerator?stem+'.platform.amphycol':null,
    stationaryCollisionObj:collision.triangles?stem+'.phys.obj':null,movingCollisionObj:stem+'.platform.phys.obj',
    validation:platformValidation,runtimeReady:false};
   await fsp.writeFile(path.join(temporary,stem+'.platform.json'),JSON.stringify(platformManifest,null,2)+'\n','utf8');
  }
  let gr2Result=null;
  if(writeNativeGr2){
   if(config.modelsExportTextures && !materials?.length)throw new Error('No exported material textures available for GR2; disable textures only for geometry tests');
   gr2Result=await writeGr2(path.join(temporary,stem+'.obj'),path.join(temporary,stem+'.gr2'),path.join(temporary,stem+'.gr2.json'),nativeTextures.materials,temporary,config,cancel,particles,obj.meshes.map(m=>m.matName),rig);
   const triangleCount=selected.length/3;
   if(gr2Result.outputTriangles!==triangleCount)throw new Error('GR2 triangle count does not match rendered source');
  }
  const ddsMirror=await mirrorDDS(nativeTextures.files,temporary,directory,config,published,cancel);
  const report={version:2,source:metadata,platform:platformManifest,ddsMirror,ddsReusedLocal:reusedLocal,units:'centimetres',axis:'Z-up',scale:t.scale,gr2:gr2Result,dds:nativeTextures.details,materialBindings:nativeTextures.materials.map(m=>({name:m.name,texture:m.gr2Texture,fxMode:m.fxMode??null,fxFlags:m.fxFlags??null,animatedUV:!!m.fxUV,animatedColor:!!m.fxColor,billboard:!!m.fxBillboard})),previewWritten:writePreview,
   rotationDegreesXYZ:t.angles,pivotMode:t.pivotMode,pivotBeforeRebaseCm:t.pivot,
   sourceMeasurement,renderBoundsCm:t.boundsCm,renderDimensionsCm:targetDimensionsCm,renderHeightCm:targetDimensionsCm[2],collisionVertices:collision.vertices,collisionTriangles:collision.triangles,
   amphycolWritten:useGenerator,validation,geometryBudgetCm:useGenerator?0.01:null,
   groups:parts.map(({vertices,indices,...rest})=>({...rest,selectedTriangles:indices.length/3})),
   warnings:[platformManifest?'Explicit original platform collision split; .platform.amphycol needs a separate kinematic body. Do not load it as stationary map collision.':rig?.report.wmoAmbient?'Animated collision-free WMO decoration; original stationary collision unchanged.':rig?'Native skeletal animation; collision is static rest pose and must not be used as moving collision.':'Static render geometry; optional embedded material, billboard and plane-particle runtime. No skeletal animation export.',
    'Original selected triangles, not proof of WoW/Metin2 movement equivalence.',
    'AMPHYCOL CLI currently assigns combined Ground/Blocker roles; source face semantics are not equivalent.',
    'Generator height and false-walkable/blocked fields may be unmeasured. Use the export report for coverage.',
    ...(collision.triangles||platformCollision?[]:['No original collision triangles; no fake collision was generated.']),
    ...(metadata.warnings||[])]};
  await fsp.writeFile(path.join(temporary,stem+'.collision.json'),JSON.stringify(report,null,2)+'\n','utf8');
  cancel();
  // Publish a complete set only after successful staging. Exclusive copies
  // protect pre-existing files; remove only files published by this call.
  for(const name of names){
   const dest=path.join(directory,name);
   // Same-filesystem hard-link publication is exclusive; no partial file is exposed.
   await fsp.link(path.join(temporary,name),dest); // exclusive atomic publish on same filesystem
   published.push(dest);
  }
  await publishTextureIndex(nativeTextures.roots,nativeTextures.entries,published,cancel);
  return [...new Set([...names,...nativeTextures.files])].map(name=>path.join(directory,name));
 }catch(e){
  for(const dest of published.reverse())await fsp.unlink(dest).catch(()=>{});
  throw e;
 }finally{await fsp.rm(temporary,{recursive:true,force:true});}
}

module.exports={profileTransform,renderIndices,renderObj,m2Collision,wmoCollision,collisionObj,exportStatic,checkMesh};
