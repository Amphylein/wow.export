#!/usr/bin/env node
'use strict';
// Convert previously exported .metin2.phys.obj files without re-exporting
// game models. An existing output/report is never overwritten.
const fs=require('node:fs/promises'),path=require('node:path');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const exec=promisify(execFile);
async function collect(root,out){
 for(const e of await fs.readdir(root,{withFileTypes:true})){
  const file=path.join(root,e.name);
  if(e.isDirectory()&&!e.name.startsWith('.'))await collect(file,out);
  else if(e.isFile()&&e.name.toLowerCase().endsWith('.metin2.phys.obj'))out.push(file);
 }
}
async function exists(file){try{await fs.lstat(file);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function main(){
 const args=process.argv.slice(2);
 if(args.length<2||args.length>3||(args[2]&&args[2]!=='--execute'))throw Error('Usage: node tools/metin2-batch.js directory generator.exe [--execute]');
 const root=path.resolve(args[0]),generator=path.resolve(args[1]),run=args[2]==='--execute';
 if(process.platform==='win32'&&path.extname(generator).toLowerCase()!=='.exe')throw Error('Expected generator exe');
 await fs.access(generator);
 const sources=[];await collect(root,sources);sources.sort();
 const results=[];
 for(const input of sources){
  const base=input.slice(0,-'.phys.obj'.length),output=base+'.amphycol',report=base+'.generator.json';
  if(await exists(output)||await exists(report)){results.push({input,status:'skipped-existing'});continue;}
  if(!run){results.push({input,status:'would-convert'});continue;}
  const temp=await fs.mkdtemp(path.join(path.dirname(input),'.metin2-batch-'));
  const published=[];
  try{
   const tempOut=path.join(temp,'asset.amphycol'),tempReport=path.join(temp,'report.json');
   await exec(generator,['exact',input,tempOut,tempReport,'0.01'],{windowsHide:true,timeout:600000,maxBuffer:1048576});
   const result=JSON.parse(await fs.readFile(tempReport,'utf8'));
   if(!result.within_budget||result.source_triangles!==result.output_triangles)throw Error('Exact import validation failed');
   const handle=await fs.open(tempOut,'r');
   try{const magic=Buffer.alloc(8);const r=await handle.read(magic,0,8,0);if(r.bytesRead!==8||magic.toString()!=='AMPHYCOL')throw Error('Invalid magic');}finally{await handle.close();}
   const validator=path.join(path.dirname(generator),process.platform==='win32'?'amphycol-converter.exe':'amphycol-converter');
   let validation='report-and-magic';
   if(await exists(validator)){await exec(validator,['validate',tempOut],{windowsHide:true,timeout:120000});validation='reader-validated';}
   for(const [src,dest] of [[tempOut,output],[tempReport,report]]){await fs.link(src,dest);published.push(dest);}
   results.push({input,status:'converted',triangles:result.output_triangles,validation});
  }catch(e){for(const dest of published.reverse())await fs.unlink(dest).catch(()=>{});results.push({input,status:'failed',error:String(e.stderr||e.message).slice(0,2000)});}
  finally{await fs.rm(temp,{recursive:true,force:true});}
 }
 console.log(JSON.stringify({mode:run?'execute':'dry-run',results},null,2));
 if(results.some(r=>r.status==='failed'))process.exitCode=1;
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
