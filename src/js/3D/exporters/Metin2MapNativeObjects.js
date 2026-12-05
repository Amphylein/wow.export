'use strict';
const {checkModelReport,instanceScale,scalingMode}=require('./Metin2MapAssets');
const {inspectDDS}=require('./Metin2DDSValidation');
const {requireModelImport}=require('./Metin2MapCapabilities');
// Native R=A^-1*Rpreview*A, where preview uses swizzled [x,z,-y]
// model vertices and the terrain importer flips viewer X to local X.
// The client atoi loader needs integer degrees and a decimal yaw suffix.
function mul(a,b){return a.map(row=>b[0].map((_,j)=>row.reduce((v,x,i)=>v+x*b[i][j],0)));}
function yprMatrix([y,p,r]){
 const [cb,ca,cc]=[y,p,r].map(v=>Math.cos(v*Math.PI/180));
 const [sb,sa,sc]=[y,p,r].map(v=>Math.sin(v*Math.PI/180));
 return [[cb*cc+sa*sb*sc,-cb*sc+sa*sb*cc,ca*sb],[ca*sc,ca*cc,-sa],[-sb*cc+sa*cb*sc,sb*sc+sa*cb*cc,ca*cb]];
}
function nativeRotation(source){
 if(!Array.isArray(source)||source.length!==3||!source.every(Number.isFinite))throw Error('Invalid source rotation');
 const A=[[1,0,0],[0,0,1],[0,-1,0]],AT=[[1,0,0],[0,0,-1],[0,1,0]];
 const R=mul(mul(AT,yprMatrix([source[1]-90,source[0],source[2]])),A);
 const pitch=Math.asin(Math.max(-1,Math.min(1,-R[1][2])));
 const locked=Math.abs(Math.cos(pitch))<1e-8;
 const yaw=locked?Math.atan2(-R[2][0],R[0][0]):Math.atan2(R[0][2],R[2][2]);
 const roll=locked?0:Math.atan2(R[1][0],R[1][1]);
 const ypr=[yaw,pitch,roll].map(v=>((Math.round(v*180/Math.PI)%360)+360)%360);
 const approx=yprMatrix(ypr);
 const dot=R.reduce((sum,row,i)=>sum+row.reduce((v,x,j)=>v+x*approx[i][j],0),0);
 const errorDegrees=Math.acos(Math.max(-1,Math.min(1,(dot-1)/2)))*180/Math.PI;
 if(errorDegrees>1.6)throw Error('Native rotation approximation outside tolerance');
 return {ypr,errorDegrees};
}
function propertyText(crc,name,model){
 if(!Number.isInteger(crc)||crc<=0||crc>0x7fffffff||!/^[a-z0-9_-]{1,64}$/i.test(name)||!/^d:\/ymir work\/[a-z0-9_/-]+\/[a-z0-9_.-]+\.gr2$/i.test(model)||model.split('/').some(v=>v==='.'||v==='..'))throw Error('Invalid building property');
 return ['YPRT',String(crc),'propertytype\t\t"Building"','propertyname\t\t"'+name+'"','buildingfile\t\t"'+model+'"','shadowflag\t\t"1"',''].join('\r\n');
}
function allocateCRC(seed,used,hash){
 for(let i=0;i<10000;i++){
  const crc=parseInt(hash(seed+'#'+i).slice(0,8),16)&0x7fffffff;
  if(crc&&!used.has(crc)){used.add(crc);return crc;}
 }
 throw Error('Could not allocate unused property CRC');
}
// Unrelated legacy duplicate CRCs must never be allocated to new assets.
function recordPropertyCRC(catalog,crc,file){
 const first=catalog.first.get(crc);
 if(first!==undefined){
  if(!catalog.duplicates.has(crc))catalog.duplicates.set(crc,[first]);
  catalog.duplicates.get(crc).push(file);
 }else catalog.first.set(crc,file);
 catalog.used.add(crc);
}
function assertReusablePropertyCRC(crc,catalog,reserved,file){
 if(catalog.duplicates.has(crc))throw Error('Ambiguous existing generated property CRC '+crc+': '+file);
 if(reserved.has(crc))throw Error('Reserved existing generated property CRC '+crc+': '+file);
}
function scaleToken(scale){
 if(!Number.isFinite(scale)||scale!==Math.fround(scale)||scale<Math.fround(.01)||scale>100)throw Error('Invalid native instance scale');
 const d=new DataView(new ArrayBuffer(4));d.setFloat32(0,scale,false);
 return 'scale32='+d.getUint32(0,false).toString(16).padStart(8,'0');
}
function areaText(rows){
 const versioned=rows.some(p=>(p.scale??1)!==1);
 const lines=['AreaDataFile',...(versioned?['ObjectScaleVersion 1']:[]),''];
 for(const [i,p] of rows.entries()){
  if(!p.position.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e8)||!p.ypr.every(Number.isInteger)||!Number.isInteger(p.crc)||p.crc<=0||p.crc>0x7fffffff)throw Error('Invalid native AreaData record');
  const scale=p.scale??1;
  const token=scaleToken(scale);
  lines.push('Start Object'+String(i).padStart(3,'0'),'    '+p.position.map(v=>v.toFixed(6)).join(' '),'    '+p.crc,'    '+p.ypr.map(v=>v.toFixed(6)).join('#'),'    0.000000',...(scale!==1?['    '+token]:[]),'End Object','');
 }
 return lines.concat('ObjectCount '+rows.length,'').join('\r\n');
}
function buildPlacementRows(plan,assets,mode='baked'){
 mode=scalingMode(mode);
 const rows=new Map(),skipped=[...plan.outside.map(p=>({uniqueId:p.uniqueId,type:p.type,reason:'Origin outside selected map'})),...plan.blocked.map(p=>({uniqueId:p.uniqueId,type:p.type,reason:p.reason}))],placed=[];
 for(const p of plan.positions){
  const scale=mode==='instance'?instanceScale(p.scaleRaw,plan.cmPerWowUnit??96):1;
  if(scale===null){skipped.push({type:p.type,uniqueId:p.uniqueId,reason:'Source scale outside native instance range',scaleRaw:p.scaleRaw});continue;}
  const key=p.type+':'+p.fileDataID+(mode==='instance'||p.scaleRaw===1024?'':':'+p.scaleRaw),a=assets.get(key);
  if(!a){skipped.push({type:p.type,uniqueId:p.uniqueId,reason:p.scaleRaw===0?'Zero/ambiguous source scale':'No verified model for source scale',key});continue;}
  const [x,y,z]=p.mapLocalCm,pos=[Math.fround(x),Math.fround(-y),Math.fround(z)];
  const sector=[Math.floor(pos[0]/25600),Math.floor(-pos[1]/25600)];
  if(sector.some((n,i)=>n<0||n>=plan.mapSize[i])||(plan.sourceExtentCm&&(pos[0]>=plan.sourceExtentCm[0]||-pos[1]>=plan.sourceExtentCm[1]))){skipped.push({type:p.type,uniqueId:p.uniqueId,reason:'Origin rounds outside native map'});continue;}
  const rot=nativeRotation(p.sourceRotation),name=String(sector[0]*1000+sector[1]).padStart(6,'0');
  if(!rows.has(name))rows.set(name,[]);
  rows.get(name).push({position:pos,ypr:rot.ypr,crc:a.crc,...(mode==='instance'?{scale}:{})});
  placed.push({type:p.type,uniqueId:p.uniqueId,key,sector,crc:a.crc,rotationErrorDegrees:rot.errorDegrees,...(mode==='instance'?{scaleRaw:p.scaleRaw,scale}:{})});
 }
 return {rows,placed,skipped};
}
function importNativeObjects({fs,path,hash,bundleRoot,inventory,metadata,plan,ymirRoot,propertyRoot,ddsDir,stage,output,texturePrefix,created,installFile,progress=()=>{},warn=()=>{},largeMapAuthoring=false}){
 if(!metadata||metadata.path!=='objects/model-export.json')throw Error('Bundle contains no native model export');
 if(!inventory)throw Error('Native model import requires object inventory');
 const capabilities=requireModelImport(plan.mapSize,plan.cmPerWowUnit??96,metadata,largeMapAuthoring);
 const authoringOnly=!capabilities.joltSizeSupported;
 const same=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
 const inside=(root,file)=>{const r=path.relative(root,file);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};
 const plainDir=(dir,make=false)=>{
  const parent=path.dirname(dir);
  if(parent!==dir)plainDir(parent,make);
  if(make&&!fs.existsSync(dir))fs.mkdirSync(dir);
  const st=fs.lstatSync(dir);
  if(!st.isDirectory()||st.isSymbolicLink())throw Error('Not a plain directory: '+dir);
 };
 const regular=(file,limit=512*1024*1024)=>{
  plainDir(path.dirname(file));const st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.size<=0||st.size>limit)throw Error('Invalid native asset file: '+file);
  const bytes=fs.readFileSync(file);if(bytes.length!==st.size)throw Error('Asset changed during read: '+file);return bytes;
 };
 const json=file=>JSON.parse(regular(file,32*1024*1024).toString('utf8'));
 ymirRoot=path.resolve(ymirRoot);propertyRoot=path.resolve(propertyRoot);ddsDir=path.resolve(ddsDir);
 if(path.basename(propertyRoot).toLowerCase()!=='property')throw Error('Select the actual WorldEditor Property directory');
 const prefix=texturePrefix.replace(/^d:\/ymir work\//i,'');
 if(prefix===texturePrefix||prefix.split('/').some(v=>!v||v==='.'||v==='..')||!same(ddsDir,path.join(ymirRoot,...prefix.split('/'))))throw Error('DDS destination must match bundle game prefix under Ymir Work root');
 const modelRoot=path.join(ymirRoot,'wow','map_assets'),propertyDest=path.join(propertyRoot,'wow','map_assets');
 for(const dest of [modelRoot,propertyDest,ddsDir])if(inside(output,dest)||inside(bundleRoot,dest)||inside(dest,bundleRoot))throw Error('Native asset directories must be separate from bundle/output map');
 plainDir(ymirRoot);plainDir(propertyRoot);
 const used=new Set(),existing=new Map(),catalog={used,first:new Map(),duplicates:new Map()};let fileCount=0;
 function scan(dir){
  plainDir(dir);
  for(const e of fs.readdirSync(dir,{withFileTypes:true})){
   const file=path.join(dir,e.name);
   if(e.isSymbolicLink())throw Error('Property symlink: '+file);
   if(e.isDirectory()){scan(file);continue;}
   if(!/\.(prb|prt|pre|prd|pra)$/i.test(e.name))continue;
   if(++fileCount>100000)throw Error('Too many existing properties');
   const bytes=regular(file,1024*1024),lines=bytes.toString('latin1').split(/\r?\n/);
   if(lines[0]!=='YPRT'||!/^\d+$/.test(lines[1]?.trim())||Number(lines[1])>0xffffffff)throw Error('Invalid existing property CRC: '+file);
   const crc=Number(lines[1]);recordPropertyCRC(catalog,crc,path.relative(propertyRoot,file));
   existing.set(path.resolve(file).toLowerCase(),{crc,bytes});
  }
 }
 scan(propertyRoot);
 const duplicatePropertyCRCs=[...catalog.duplicates].sort((a,b)=>a[0]-b[0]).map(([crc,files])=>({crc,files:[...files].sort()}));
 if(duplicatePropertyCRCs.length)warn('Warning: '+duplicatePropertyCRCs.length+' duplicate CRC(s) in existing Property catalogue; all blocked from allocation/reuse. See wow-object-import.json after successful import.');
 const reserve=path.join(propertyRoot,'reserve'),reserved=new Set();
 if(fs.existsSync(reserve)){
  const st=fs.lstatSync(reserve);if(!st.isFile()||st.isSymbolicLink()||st.size>16*1024*1024)throw Error('Invalid property reserve');
  for(const line of fs.readFileSync(reserve,'utf8').split(/\r?\n/)){
   if(!line.trim())continue;if(!/^-?\d+$/.test(line.trim()))throw Error('Invalid reserved CRC');
   const n=Number(line);if(!Number.isInteger(n)||n< -2147483648||n>0xffffffff)throw Error('Reserved CRC out of range');
   reserved.add(n>>>0);used.add(n>>>0);
  }
 }
 const exportData=json(path.join(bundleRoot,'objects','model-export.json'));
 const mode=scalingMode(exportData.objectScaling===undefined?'baked':exportData.objectScaling);
 if(exportData.version!==(mode==='instance'?2:1)||!Array.isArray(exportData.assets)||exportData.assets.length>10000||exportData.converted!==metadata.converted||exportData.failed!==metadata.failed||exportData.assets.length!==metadata.converted+metadata.failed)throw Error('Invalid native model export manifest');
 if(mode!==scalingMode(metadata.objectScaling===undefined?'baked':metadata.objectScaling))throw Error('Model export scaling mode mismatch');
 if((plan.cmPerWowUnit??96)!==96&&mode!=='instance')throw Error('Variable world scale requires canonical instance models');
 const sourceAssets=new Set(inventory.assets.map(a=>a.type+':'+a.fileDataID));
 const sourceScales=new Set(inventory.placements.map(p=>p.type+':'+p.fileDataID+':'+p.scaleRaw));
 const modelFolder=path.join(bundleRoot,'objects','models'),assets=new Map(),seen=new Set(),bindings={},installed=[];
 const propStage=path.join(stage,'.properties');fs.mkdirSync(propStage);
 const copy=(src,dest,expected)=>{plainDir(path.dirname(dest),true);installFile(src,dest,created);if(expected&&hash(regular(dest))!==expected)throw Error('Installed asset hash mismatch: '+dest);};
 for(const [i,a] of exportData.assets.entries()){
  progress('Installing native models',i+1,exportData.assets.length);
  const raw=a.scaleRaw??1024,key=a.type+':'+a.fileDataID+(raw===1024?'':':'+raw),expectedFolder=a.type?.toLowerCase()+'_'+a.fileDataID+(raw===1024?'':'_s'+raw);
  if(!['M2','WMO'].includes(a.type)||!Number.isInteger(a.fileDataID)||a.fileDataID<=0||a.fileDataID>0xffffffff||!Number.isInteger(raw)||raw<1||raw>65535||!sourceAssets.has(a.type+':'+a.fileDataID)||(!sourceScales.has(a.type+':'+a.fileDataID+':'+raw)&&raw!==1024)||a.key!==key||a.folder!==expectedFolder||seen.has(key)||!/^[a-z0-9_-]{1,100}$/i.test(a.stem))throw Error('Invalid model asset identity');
  if(mode==='instance'&&raw!==1024)throw Error('Native instance mode requires canonical unit-scale models');
  seen.add(key);
  if(a.status==='failed')continue;
  if(a.status!=='converted'||a.scale!==96*raw/1024)throw Error('Invalid native model status/scale');
  const stem=a.stem+'.metin2',rel=a.folder+'/'+stem;
  if(a.gr2!==rel+'.gr2'||a.report!==rel+'.collision.json')throw Error('Invalid native model relative paths');
  const dir=path.join(modelFolder,a.folder),report=json(path.join(dir,stem+'.collision.json'));
  const collision=checkModelReport({...a,scale:96*raw/1024},report);
  if(collision!==a.collision||a.amphycol!==(collision==='generated'?rel+'.amphycol':null))throw Error('Collision manifest mismatch');
  const gr2=path.join(dir,stem+'.gr2'),gr2Hash=hash(regular(gr2));
  if(a.gr2Sha256!==undefined&&a.gr2Sha256!==gr2Hash)throw Error('GR2 hash changed since export');
  let col=null,colHash=null;
  if(collision==='generated'){
   col=path.join(dir,stem+'.amphycol');const data=regular(col);
   if(data.toString('ascii',0,8)!=='AMPHYCOL')throw Error('Invalid AMPHYCOL magic');
   colHash=hash(data);
  }
  if(a.amphycolSha256!==undefined&&a.amphycolSha256!==colHash)throw Error('AMPHYCOL hash changed since export');
  if(!Array.isArray(report.dds)||!Array.isArray(a.dds)||a.dds.length!==report.dds.length||!Array.isArray(report.materialBindings))throw Error('Missing native DDS provenance');
  const tex=new Map();
  for(let n=0;n<report.dds.length;n++){
   const e=report.dds[n],entry=a.dds[n];
   if(!/^[a-z0-9_-]+\.dds$/i.test(e.file)||entry.file!==a.folder+'/'+e.file||entry.sha256!==e.sha256||!['BC3_UNORM','B8G8R8A8_UNORM'].includes(e.format))throw Error('Invalid model DDS metadata');
   const src=path.join(dir,e.file),bytes=regular(src),info=inspectDDS(bytes,e.format);
   if(hash(bytes)!==e.sha256||['width','height','mips'].some(k=>info[k]!==e[k]))throw Error('Native model DDS hash/metadata mismatch');
   tex.set(e.file,{src,hash:e.sha256});
  }
  for(const binding of report.materialBindings){
   const file=binding.texture;
   if(typeof file!=='string'||!file.startsWith(texturePrefix+'/')||!tex.has(file.slice(texturePrefix.length+1)))throw Error('Native GR2 texture reference is outside verified DDS inventory');
  }
  const digest=hash(JSON.stringify([key,gr2Hash,colHash,texturePrefix,[...tex].map(([n,v])=>[n,v.hash]).sort((a,b)=>a[0].localeCompare(b[0]))]));
  const name='wow_'+expectedFolder+'_'+digest.slice(0,16),target=path.join(modelRoot,name),modelPath='d:/ymir work/wow/map_assets/'+name+'/'+stem+'.gr2';
  const propFile=path.join(propertyDest,name+'.prb'),old=existing.get(path.resolve(propFile).toLowerCase());
  let crc;
  if(old){crc=old.crc;assertReusablePropertyCRC(crc,catalog,reserved,propFile);if(old.bytes.toString('utf8')!==propertyText(crc,name,modelPath))throw Error('Existing generated property conflict: '+propFile);}
  else crc=allocateCRC(modelPath,used,hash);
  for(const [filename,v] of tex)copy(v.src,path.join(ddsDir,filename),v.hash);
  copy(gr2,path.join(target,stem+'.gr2'),gr2Hash);
  if(col)copy(col,path.join(target,stem+'.amphycol'),colHash);
  const temp=path.join(propStage,name+'.prb');fs.writeFileSync(temp,propertyText(crc,name,modelPath),{flag:'wx'});
  copy(temp,propFile,hash(regular(temp)));
  assets.set(key,{crc});
  bindings[String(crc)]=col?{collision:path.relative(output,path.join(target,stem+'.amphycol')),basis:'render'}:{nonColliding:true,reason:'Verified exporter report has zero original selected collision triangles'};
  if(mode==='instance')bindings[String(crc)].allowUniformScale=true;
  installed.push({key,crc,modelPath,property:propFile,collision,contentSha256:digest,sourceModelHashesVerified:a.gr2Sha256!==undefined&&a.amphycolSha256!==undefined});
 }
 if(exportData.assets.filter(a=>a.status==='converted').length!==metadata.converted)throw Error('Native model export count mismatch');
 const placement=buildPlacementRows(plan,assets,mode),usedCrc=new Set(placement.placed.map(p=>String(p.crc)));
 for(const [name,rows] of placement.rows)fs.writeFileSync(path.join(stage,name,'AreaData.txt'),areaText(rows));
 fs.writeFileSync(path.join(stage,'amphy-editor-mode.txt'),'absolute-z-v1\n');
 fs.writeFileSync(path.join(stage,'collision-bindings.json'),JSON.stringify({version:1,attributePolicy:'3d-painted',assets:Object.fromEntries(Object.entries(bindings).filter(([k])=>usedCrc.has(k)))},null,2));
 fs.rmSync(propStage,{recursive:true});
 const result={version:1,coverageStatusVersion:1,incomplete:metadata.failed>0||placement.skipped.length+plan.unresolvedCount>0,experimental:true,...(authoringOnly?{authoringOnly:true,compiledJoltSupported:false,sectorCount:capabilities.sectors}:{}),...(mode==='instance'?{objectScaling:'instance'}:{}),duplicatePropertyCRCs,installed,placed:placement.placed.length,skipped:placement.skipped.length+plan.unresolvedCount,placements:placement.placed,skippedPlacements:placement.skipped,unresolvedSourceCount:plan.unresolvedCount,warning:'Native placement requires visual acceptance; integer-degree rotation approximation; no-source-collision models explicitly noncolliding. No compiled Jolt/server package.'};
 fs.writeFileSync(path.join(stage,'wow-object-import.json'),JSON.stringify(result,null,2));
 return result;
}
module.exports={nativeRotation,yprMatrix,propertyText,allocateCRC,recordPropertyCRC,assertReusablePropertyCRC,areaText,buildPlacementRows,importNativeObjects};
