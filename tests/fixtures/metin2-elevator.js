'use strict';
// Entirely original synthetic geometry, no WoW data required.
// Coordinates authored in target centimetres, converted to viewer axes.
function makeElevatorFixture({platformOnly=false}={}){
 const vertices=[],boneWeights=[],boneIndices=[],uv=[],meshes=[],indices=[];
 const box=(name,min,max,bone)=>{
  const offset=vertices.length/3,local=[];
  for(const z of [min[2],max[2]])for(const y of [min[1],max[1]])for(const x of [min[0],max[0]]){
   vertices.push(x,z,-y);boneWeights.push(255,0,0,0);boneIndices.push(bone,0,0,0);
   uv.push((x-min[0])/(max[0]-min[0]),(y-min[1])/(max[1]-min[1]));
  }
  // Outward winding in right-handed Z-up space.
  local.push(0,3,1,0,2,3,4,5,7,4,7,6,0,1,5,0,5,4,2,6,7,2,7,3,0,4,6,0,6,2,1,3,7,1,7,5);
  const triangles=local.map(i=>i+offset);
  indices.push(...triangles);meshes.push({name,triangles,matName:'lift_surface'});
 };
 if(!platformOnly){
  box('stationary_left',[-165,-130,-20],[-140,130,450],0);
  box('stationary_right',[140,-130,-20],[165,130,450],0);
 }
 box('moving_platform',[-110,-100,-15],[110,100,0],1);
 const translation={interpolation:1,globalSeq:65535,timestamps:[[],[0,1000,4000,5000,8000]],values:[[],[[0,0,0],[0,0,0],[0,400,0],[0,400,0],[0,0,0]]]};
 const bones=[{parentBone:-1,pivot:[0,0,0]},{parentBone:0,pivot:[0,0,0],translation}];
 // Source clip zero is stationary; exported default must match physics.
 const animations=[{id:0,variationIndex:0,duration:8000,flags:0x20},{id:1,variationIndex:0,duration:8000,flags:0x20}];
 const m2={vertices,boneWeights,boneIndices,bones,animations,collisionPositions:vertices.slice(),collisionIndices:indices.slice()};
 return {m2,obj:{name:'M2_Elevator_Fixture',verts:vertices,uvs:[uv],meshes,metin2RigSource:m2},indices};
}
module.exports={makeElevatorFixture};
