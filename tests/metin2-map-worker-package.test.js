'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const config=JSON.parse(fs.readFileSync(path.join(root,'build.json'),'utf8'));
const worker='src/js/workers/metin2-map-convert.js';
for(const build of config.builds.filter(b=>b.sourceMethod.toUpperCase()==='BUNDLE')){
 test(build.name+' packages the map worker and its complete relative dependency graph',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'wow-map-worker-package-'));
  const visited=new Set();
  try{
   function copy(source){
    if(visited.has(source))return;
    visited.add(source);
    const target=build.include?.[source];
    assert.equal(typeof target,'string','Missing build.include entry: '+source);
    const expected=path.normalize(path.join(build.sourceTarget,source.slice(4)));
    assert.equal(path.normalize(target),expected,'Incorrect worker destination: '+source);
    const bytes=fs.readFileSync(path.join(root,source),'utf8');
    const dest=path.join(tmp,target);
    fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes);
    for(const [,dependency] of bytes.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)){
     const child=path.posix.normalize(path.posix.join(path.posix.dirname(source),dependency));
     copy(child.endsWith('.js')?child:child+'.js');
    }
   }
   copy(worker);
   const fromWorker=createRequire(path.join(tmp,build.include[worker]));
   const converter=fromWorker('../3D/exporters/Metin2MapConvert.js');
   assert.equal(typeof converter.runConverter,'function');
   assert.ok(visited.has('src/js/3D/exporters/Metin2MapCapabilities.js'));
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
 });
}
