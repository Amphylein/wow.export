'use strict';
function mapCreatorArgs(form,inspect,path){
 const bundle=String(form.bundle||'').trim();
 if(!path.isAbsolute(bundle))throw Error('Select an absolute terrain bundle directory');
 const args=inspect?['--inspect','--bundle',bundle]:['--bundle',bundle];
 const scale=Number(form.worldScale??96);
 if(!Number.isInteger(scale)||scale<60||scale>110)throw Error('World scale must be an integer from 60 to 110');
 if(scale!==96)args.push('--world-scale',String(scale));
 const water=String(form.waterTypes||'').trim();
 if(water){
  const ids=water.split(',').map(x=>x.trim());
  if(ids.some(x=>!/^\d+$/.test(x)||Number(x)<1||Number(x)>65535))throw Error('Water IDs must be comma-separated numbers from 1 to 65535');
  args.push('--water-types',[...new Set(ids.map(Number))].join(','));
 }
 if(inspect)return args;
 const name=String(form.mapName||'').trim();
 if(!/^[a-z0-9_-]{1,48}$/i.test(name))throw Error('Map name must contain 1–48 letters, digits, underscores or hyphens');
 const absolute=(value,label)=>{const s=String(value||'').trim();if(!path.isAbsolute(s))throw Error('Select an absolute '+label+' directory');return s;};
 const environment=String(form.environment||'').trim();
 args.push('--out',path.join(absolute(form.mapParent,'map output'),name),'--textureset-dir',absolute(form.textureSets,'TextureSet'));
 if(environment){
  if(!/^[a-z0-9_.-]+\.msenv$/i.test(environment))throw Error('Select an existing .msenv filename');
  args.push('--environment-dir',absolute(form.environmentDir,'environment'),'--environment',environment);
 }
 if(form.installModels){
  args.push('--ymir-root',absolute(form.ymirRoot,'Ymir Work'),'--property-dir',absolute(form.propertyDir,'Property'));
  if(form.largeMapAuthoring===true)args.push('--large-map-authoring','yes');
 }
 if(String(form.dds||'').trim())args.push('--dds-dir',absolute(form.dds,'DDS'));
 return args;
}
function waterSummary(inspection){
 const result=new Map();
 for(const tile of inspection?.liquidSummary||[])for(const [id,stats] of Object.entries(tile.byType||{})){
  if(!result.has(id))result.set(id,{id:Number(id),flat:0,nonFlat:0,invalidDimensions:0,empty:0});
  const item=result.get(id);
  for(const key of ['flat','nonFlat','invalidDimensions','empty'])item[key]+=stats[key]||0;
 }
 return [...result.values()].sort((a,b)=>a.id-b.id);
}
function runMapWorker(Worker,filename,args,onProgress=()=>{}){
 return new Promise((resolve,reject)=>{
  const w=new Worker(filename,{workerData:{args}});
  let settled=false;
  const finish=(fn,value)=>{if(!settled){settled=true;fn(value);}};
  w.on('message',m=>{
   if(m.type==='progress'&&!settled)onProgress(m);
   else if(m.type==='result')finish(resolve,m.result);
   else if(m.type==='error')finish(reject,Error(m.message));
  });
  w.on('error',e=>finish(reject,e));
  w.on('exit',code=>finish(reject,Error('Map converter worker exited without result (code '+code+')')));
 });
}
module.exports={mapCreatorArgs,waterSummary,runMapWorker};
