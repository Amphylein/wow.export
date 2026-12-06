'use strict';
// Copy the packaged runtime into a unique test app; never modify the package.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawn}=require('node:child_process'),crypto=require('node:crypto');
async function main(){
 const pkg=path.resolve(process.argv[2]||'bin/win-x64'),srcExe=path.join(pkg,'wow.export.exe'),appJS=path.join(pkg,'src','app.js');
 const bundled=fs.readFileSync(appJS,'utf8');
 if(!bundled.includes('Read-only retry inspection')||!bundled.includes('Retry failed models into new revision'))throw Error('retry UI missing in bundled app.js');
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'wow-retry-nw-')),app=path.join(temp,'app'),result=path.join(temp,'result.json'),profile=path.join(temp,'profile');
 fs.mkdirSync(app);
 const skip=new Set(['src','addon','license','update','updater.exe','installer.exe','update.json','package.json']);
 for(const e of fs.readdirSync(pkg,{withFileTypes:true}))if(!skip.has(e.name))fs.cpSync(path.join(pkg,e.name),path.join(app,e.name),{recursive:true,errorOnExist:true});
 const exe=path.join(app,'wow.export.exe'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 if(sha(exe)!==sha(srcExe))throw Error('packaged NW binary differs');
 fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:'wow-export-retry-smoke-'+path.basename(temp),version:'1.0.0',main:'smoke.html',window:{show:false}}));
 fs.writeFileSync(path.join(app,'smoke.html'),'<html><body><script>global.nw=nw;global.BUILD_RELEASE=true;const fs=require("node:fs");(async()=>{try{const result=await require(process.env.M2_RETRY_SMOKE_ENTRY)();fs.writeFileSync(process.env.M2_RETRY_SMOKE_RESULT,JSON.stringify({ok:true,...result}));}catch(e){fs.writeFileSync(process.env.M2_RETRY_SMOKE_RESULT,JSON.stringify({ok:false,error:String(e.stack||e)}));}finally{nw.App.quit();}})();</script></body></html>');
 const child=spawn(exe,['--user-data-dir='+profile,'--disable-gpu'],{cwd:app,env:{...process.env,M2_RETRY_SMOKE_ENTRY:path.join(__dirname,'metin2-retry-nw-smoke.cjs'),M2_RETRY_SMOKE_RESULT:result},stdio:'ignore',windowsHide:true});
 let spawnError=null;child.on('error',e=>spawnError=e);
 try{
  const until=Date.now()+90000;
  while(!fs.existsSync(result)&&Date.now()<until){if(spawnError)throw spawnError;await new Promise(r=>setTimeout(r,250));}
  if(!fs.existsSync(result))throw Error('Packaged NW.js smoke did not produce a result');
  const r=JSON.parse(fs.readFileSync(result,'utf8'));if(!r.ok||!r.nw)throw Error(r.error||'not actual NW.js');
  console.log('Packaged NW.js host smoke PASS',JSON.stringify(r));
 }finally{
  child.kill(); // isolated process only; no running user exporter involved
  // NW renderer may still be releasing handles. Temp directory is CI-local.
  try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(e){console.warn('Smoke temp cleanup:',e.message);}
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
