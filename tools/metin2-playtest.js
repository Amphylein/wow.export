#!/usr/bin/env node
'use strict';
const fs=require('node:fs/promises'),http=require('node:http'),path=require('node:path'),crypto=require('node:crypto'),readline=require('node:readline');
const {spawn}=require('node:child_process');
const {previewGeometry}=require('../src/js/3D/exporters/Metin2Preview');
async function main(){
 const args=process.argv.slice(2);
 if(args.length<3)throw Error('Usage: node tools/metin2-playtest.js asset.preview.html asset.amphycol m2-asset-playtest.exe [--floor] [--avatar character.obj]');
 const [preview,collision,executable]=args.slice(0,3).map(p=>path.resolve(p));
 if(preview.slice(0,-'.preview.html'.length)!==collision.slice(0,-'.amphycol'.length))throw Error('Use matching .preview.html and .amphycol file stems');
 let floor=false,avatarPath=null;
 for(let i=3;i<args.length;i++){if(args[i]==='--floor')floor=true;else if(args[i]==='--avatar'&&args[i+1])avatarPath=path.resolve(args[++i]);else throw Error('Invalid option: '+args[i]);}
 if((await fs.stat(preview)).size>256*1024*1024)throw Error('Preview too large');
 if(process.platform==='win32'&&path.extname(executable).toLowerCase()!=='.exe')throw Error('Select native playtest .exe');
 let html=await fs.readFile(preview,'utf8');
 const match=html.match(/<script type="application\/json" id="geometry">([\s\S]*?)<\/script>/);
 if(!match)throw Error('Not a Metin2 preview');
 const geometry=JSON.parse(match[1]);
 function bounds(vertices){
  if(!vertices?.length||vertices.length%3)throw Error('Invalid geometry');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<vertices.length;i++){const k=i%3,v=vertices[i];if(!Number.isFinite(v))throw Error('Non-finite geometry');min[k]=Math.min(min[k],v);max[k]=Math.max(max[k],v);}
  return {min,max};
 }
 const {min,max}=bounds(geometry.render.vertices);
 const extent=Math.max(1000,max[0]-min[0],max[1]-min[1]),center=[(min[0]+max[0])/2,(min[1]+max[1])/2,min[2]];
 const nativeArgs=[collision];if(floor)nativeArgs.push('--floor',...center.map(String),String(extent));
 let avatar=null;
 if(avatarPath){
  if((await fs.stat(avatarPath)).size>64*1024*1024)throw Error('Avatar OBJ too large');
  avatar=previewGeometry(await fs.readFile(avatarPath,'utf8'));
  if(!avatar.triangles.length)throw Error('Avatar must be a triangular native-cm Z-up OBJ');
  const b=bounds(avatar.vertices),pivot=[(b.min[0]+b.max[0])/2,(b.min[1]+b.max[1])/2,b.min[2]];
  avatar.vertices=avatar.vertices.map((v,i)=>v-pivot[i%3]);avatar.height=b.max[2]-b.min[2];
 }
 const child=spawn(executable,nativeArgs,{stdio:['pipe','pipe','inherit'],windowsHide:true,shell:false});
 let pending=null,closed=false;
 const kill=()=>{if(!closed)child.kill();};
 const rejectPending=e=>{if(pending){clearTimeout(pending.timer);pending.reject(e);pending=null;}};
 child.on('error',e=>{closed=true;rejectPending(e);});
 child.on('exit',()=>{closed=true;rejectPending(Error('Jolt process exited'));});
 const lines=readline.createInterface({input:child.stdout});
 lines.on('line',line=>{
  if(!line.startsWith('PLAYTEST ')){console.log(line);return;}
  if(!pending)return;
  const p=pending;pending=null;clearTimeout(p.timer);
  try{p.resolve(JSON.parse(line.slice(9)));}catch(e){p.reject(e);}
 });
 function request(command){
  if(closed)return Promise.reject(Error('Jolt process closed'));
  if(pending)return Promise.reject(Error('Jolt process busy'));
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{pending=null;kill();reject(Error('Jolt process timed out'));},30000);
   pending={resolve,reject,timer};if(command!==null)child.stdin.write(command+'\n',e=>{if(e)rejectPending(e);});
  });
 }
 let ready;
 try{ready=await request(null);}catch(e){kill();throw e;}
 if(!ready.ok||!ready.ready){kill();throw Error(ready.error||'Jolt did not initialize');}
 const token=crypto.randomBytes(24).toString('hex');
 const boot={token,ready,avatar,floor:floor?{center,extent}:null};
 html=html.replace('<script type="application/json" id="geometry">','<script>window.__metin2Playtest='+JSON.stringify(boot).replace(/</g,'\\u003c')+';</script><script type="application/json" id="geometry">');
 const send=(res,code,value)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 const server=http.createServer(async(req,res)=>{
  try{
   if(req.method==='GET'&&req.url==='/'+token){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'"});return res.end(html);}
   if(req.method!=='POST'||req.url!=='/api'||req.headers['x-playtest-token']!==token)return send(res,404,{ok:false,error:'not found'});
   if(req.headers.origin&&req.headers.origin!=='http://127.0.0.1:'+server.address().port)return send(res,403,{ok:false,error:'invalid origin'});
   let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)return send(res,413,{ok:false,error:'request too large'});}
   const v=JSON.parse(body),allowed={spawn:3,ray:6,move:2,state:0};
   if(!Object.hasOwn(allowed,v.op)||!Array.isArray(v.args)||v.args.length!==allowed[v.op]||!v.args.every(x=>Number.isFinite(x)&&Math.abs(x)<=10000000))return send(res,400,{ok:false,error:'invalid command'});
   send(res,200,await request([v.op,...v.args].join(' ')));
  }catch(e){send(res,500,{ok:false,error:e.message});}
 });
 server.on('error',e=>{kill();console.error(e.message);process.exitCode=1;});
 server.listen(0,'127.0.0.1',()=>console.log('Open local URL: http://127.0.0.1:'+server.address().port+'/'+token));
 process.on('SIGINT',()=>{server.close();kill();});
 process.on('exit',kill);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
