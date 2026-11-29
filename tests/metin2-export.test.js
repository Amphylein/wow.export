const {profileTransform,renderIndices,renderObj,m2Collision,wmoCollision,collisionObj,checkMesh}=require('../src/js/3D/exporters/Metin2Export');
function runCoreTests(){
 const vertices=[1,2,-3, 5,2,-3, 1,6,-3];
 const obj={verts:vertices, normals:[0,0,1,0,0,1,0,0,1],uvs:[[0,0,1,0,0,1]],meshes:[{name:'a',triangles:[0,1,2]}],flip_uvs:true,mtl:'a.mtl'};
 const assert=(value,msg)=>{if(!value)throw new Error(msg);};
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const throws=(fn)=>{try{fn();}catch{return true;}return false;};
 const t=profileTransform({metin2Scale:35,metin2Pivot:'bottom'},vertices,[0,1,2]);
 assert(same(t.pivot,[105,105,70]),'bottom pivot');
 assert(same(t.point(1,2,-3),[-70,0,0]),'Y-up -> Z-up and scale');
 assert(same(t.point(1,6,-3),[-70,0,140]),'height axis');
 const c=collisionObj([{name:'m',vertices,indices:[0,1,2]}],t);
 assert(c.triangles===1 && c.vertices===3 && c.text.includes('f 1 2 3'),'collision winding preserved');
 assert(renderObj(obj,t).includes('v -70 0 0') && renderObj(obj,t).includes('f 1/1/1 2/2/2 3/3/3'),'render uses identical transform');
 const w=wmoCollision({vertices,indices:[0,1,2,0,1,2,0,1,2,0,1,2],materialInfo:[{flags:8,materialID:255},{flags:32,materialID:1},{flags:36,materialID:1},{flags:0,materialID:2}]},7,'group');
 assert(w.indices.length===6 && w.excludedTriangles===2 && w.sourceFaces[0][1]===8,'WMO hidden collision and render/detail distinction');
 assert(throws(()=>wmoCollision({vertices,indices:[0,1,2]},0,'bad')),'missing flags reject');
 assert(throws(()=>profileTransform({metin2Scale:0},vertices,[0,1,2])),'invalid scale rejects');
 assert(throws(()=>checkMesh(vertices,[0,1,99],'bad')),'invalid index rejects');
 assert(same(vertices,[1,2,-3,5,2,-3,1,6,-3]),'source arrays unchanged');
 const r=profileTransform({metin2Scale:2,metin2RotationZ:90},vertices,[0,1,2]);
 assert(same(r.point(1,2,-3),[-6,2,4]),'custom rotation');
 const p=profileTransform({metin2Scale:2,metin2Pivot:'custom',metin2PivotX:2,metin2PivotY:6,metin2PivotZ:4},vertices,[0,1,2]);
 assert(same(p.point(1,2,-3),[0,0,0]),'custom pivot');
 assert(collisionObj([{name:'none',vertices:[],indices:[]}],t).triangles===0,'no fake collision');
 return 13;
}
console.log('Metin2 geometry assertions passed:',runCoreTests());
