'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createExportContext,matchSource}=require('../src/js/3D/exporters/Metin2ExportContext');
test('verified context isolates config, resolves nested names and returns independent buffers',async()=>{
 const cfg={metin2Scale:96,nested:{a:1}},raw=Buffer.from('source'),reads=[];
 const c=createExportContext({config:cfg,dependencies:[{id:1},{id:2}],names:[{id:1,name:'world/root.m2'},{id:2,name:'world/texture.blp'}],readVerifiedSource:async id=>{reads.push(id);return raw;},wrap:b=>b});
 cfg.nested.a=2;assert.equal(c.config.nested.a,1);assert.ok(Object.isFrozen(c.config.nested));
 const a=await c.casc.getFile(1);a[0]=0;const b=await c.casc.getFileByName('WORLD\\texture.blp');assert.equal(b.toString(),'source');assert.deepEqual(reads,[1,2]);c.assertVerified();
});
test('unknown nested names and swallowed source errors permanently invalidate context',async()=>{
 const c=createExportContext({config:{},dependencies:[{id:1}],names:[{id:1,name:'model.m2'}],readVerifiedSource:async()=>Buffer.from('x'),wrap:b=>b});
 assert.throws(()=>c.casc.getFileByName('other.blp'),/unapproved named read/);assert.throws(()=>c.assertVerified(),/unapproved named read/);
 const d=createExportContext({config:{},dependencies:[{id:1}],names:[{id:1,name:null}],readVerifiedSource:async()=>{throw Error('unavailable');},wrap:b=>b});
 await assert.rejects(d.casc.getFile(1),/unavailable/);assert.throws(()=>d.assertVerified(),/unavailable/);
});
test('pinned source identity detects mutable CASC build or locale and missing evidence',()=>{
 const source={getBuildKey:()=> 'key',getBuildName:()=> 'build',build:{Product:'wow'},locale:2,buildConfig:{root:'r',encoding:'e'}},expected={buildKey:'key',buildName:'build',product:'wow',locale:2,root:'r',encoding:'e'};
 assert.deepEqual(matchSource(source,expected),expected);source.locale=4;assert.throws(()=>matchSource(source,expected),/locale/);assert.throws(()=>matchSource(source,{}),/buildKey/);
});
test('cancelled reads do not invoke source or continue',async()=>{
 let reads=0;const c=createExportContext({config:{},dependencies:[{id:1}],names:[{id:1,name:null}],readVerifiedSource:async()=>{reads++;return Buffer.from('x');},wrap:b=>b,cancel:()=>{throw Error('cancel');}});
 await assert.rejects(c.casc.getFile(1),/cancel/);assert.equal(reads,0);assert.throws(()=>c.assertVerified(),/cancel/);
});
