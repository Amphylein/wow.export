'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('Bun workspace dependency declarations and exact git pins match package.json',()=>{
 const root=path.join(__dirname,'..'),pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 const lock=JSON.parse(fs.readFileSync(path.join(root,'bun.lock'),'utf8').replace(/,\s*([}\]])/g,'$1'));
 assert.deepEqual(lock.workspaces[''].dependencies,pkg.dependencies);
 assert.deepEqual(lock.workspaces[''].devDependencies,pkg.devDependencies);
 for(const [name,version] of Object.entries(pkg.dependencies)){
  const pin=version.match(/#([a-f0-9]{40})$/);
  if(pin){assert.ok(lock.packages[name][0].endsWith('#'+pin[1]));assert.equal(lock.packages[name].at(-1),pin[1]);}
 }
 assert.ok(lock.packages['webp-wasm'][0].startsWith('webp-wasm@'));
});
