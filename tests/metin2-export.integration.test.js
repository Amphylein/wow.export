const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { exportStatic, m2Collision, wmoCollision } = require('../src/js/3D/exporters/Metin2Export');

const vertices=[1,2,-3, 5,2,-3, 1,6,-3];
const obj={name:'fixture',verts:vertices,normals:[0,0,1,0,0,1,0,0,1],uvs:[[0,0,1,0,0,1]],meshes:[{name:'mesh',triangles:[0,1,2]}]};
const parts=m2Collision({collisionPositions:vertices,collisionIndices:[0,1,2]});
const config={metin2Scale:35,metin2Pivot:'bottom',metin2WriteAmphycol:false};
const helper={isCancelled:()=>false};
async function fixture(fn){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wow-metin2-test-'));
 try{await fn(dir);}finally{await fs.rm(dir,{recursive:true,force:true});}
}
test('real filesystem: aligned OBJ pair, metadata and overwrite refusal',()=>fixture(async dir=>{
 const out=path.join(dir,'fixture.obj');
 const files=await exportStatic(out,obj,parts,config,helper);
 assert.equal(files.length,3);
 const render=await fs.readFile(path.join(dir,'fixture.metin2.obj'),'utf8');
 const collision=await fs.readFile(path.join(dir,'fixture.metin2.phys.obj'),'utf8');
 assert.deepEqual(render.split('\n').filter(l=>l.startsWith('v ')),collision.split('\n').filter(l=>l.startsWith('v ')));
 const report=JSON.parse(await fs.readFile(path.join(dir,'fixture.metin2.collision.json'),'utf8'));
 assert.equal(report.collisionTriangles,1);
 assert.equal(report.amphycolWritten,false);
 assert.equal(report.scale,35);
 await assert.rejects(exportStatic(out,obj,parts,config,helper),/already exists/);
 assert.equal(await fs.readFile(path.join(dir,'fixture.metin2.obj'),'utf8'),render);
 assert.equal((await fs.readdir(dir)).length,3);
}));
test('no original collision is not fabricated',()=>fixture(async dir=>{
 const files=await exportStatic(path.join(dir,'empty.obj'),obj,[{name:'empty',vertices:[],indices:[]}],config,helper);
 assert.equal(files.length,2);
 const report=JSON.parse(await fs.readFile(path.join(dir,'empty.metin2.collision.json'),'utf8'));
 assert.equal(report.collisionTriangles,0);
 assert.equal(report.amphycolWritten,false);
}));
test('generator failure removes staged outputs, cancellation creates nothing',()=>fixture(async dir=>{
 await assert.rejects(exportStatic(path.join(dir,'fail.obj'),obj,parts,{...config,metin2WriteAmphycol:true,metin2GeneratorPath:path.join(dir,'not-a-generator.exe')},helper));
 assert.deepEqual(await fs.readdir(dir),[]);
 await assert.rejects(exportStatic(path.join(dir,'cancel.obj'),obj,parts,config,{isCancelled:()=>true}),/cancelled/);
 assert.deepEqual(await fs.readdir(dir),[]);
}));
test('unsupported WMO chunks and malformed metadata are rejected',()=>{
 assert.throws(()=>wmoCollision({metin2UnsupportedCollisionChunks:true},0,'test'),/not supported/);
 assert.throws(()=>wmoCollision({vertices,indices:[0,1,2],materialInfo:[]},0,'test'),/MOPY/);
});
test('optional real generator + official reader', {skip:!process.env.M2_AMPHYCOL_GENERATOR},()=>fixture(async dir=>{
 const files=await exportStatic(path.join(dir,'real.obj'),obj,parts,{...config,metin2WriteAmphycol:true},helper);
 assert.equal(files.length,5);
 const report=JSON.parse(await fs.readFile(path.join(dir,'real.metin2.collision.json'),'utf8'));
 assert.equal(report.amphycolWritten,true);
 assert.equal(report.collisionTriangles,1);
 assert.equal(report.validation,'reader-validated','Place amphycol-converter beside the generator for this acceptance test');
 const data=await fs.readFile(path.join(dir,'real.metin2.amphycol'));
 assert.equal(data.subarray(0,8).toString('ascii'),'AMPHYCOL');
}));
