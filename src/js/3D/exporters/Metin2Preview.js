/*!
 wow.export extension - self-contained, offline 3D geometry preview
 License: MIT
 */
'use strict';

// Parse only the triangle OBJ dialect emitted by the Metin2 exporter.
function previewGeometry(objText){
 const vertices=[], triangles=[];
 for(const raw of objText.split('\n')){
  if(raw.startsWith('v ')){
   const v=raw.slice(2).trim().split(/\s+/).map(Number);
   if(v.length!==3||!v.every(Number.isFinite))throw Error('Invalid preview vertex');
   vertices.push(...v);
  }else if(raw.startsWith('f ')){
   const face=raw.slice(2).trim().split(/\s+/).map(x=>Number(x.split('/')[0])-1);
   if(face.length!==3||face.some(i=>!Number.isSafeInteger(i)||i<0||i>=vertices.length/3))throw Error('Invalid preview face');
   triangles.push(...face);
  }
 }
 return {vertices,triangles};
}

// This function is embedded in an HTML page and runs only in the browser.
function viewer(){
 const data=JSON.parse(document.getElementById('geometry').textContent);
 const canvas=document.querySelector('canvas'),status=document.getElementById('status');
 const gl=canvas.getContext('webgl2',{antialias:true});
 if(!gl){status.textContent='WebGL2 unavailable. Use an OBJ viewer instead.';return;}
 const byId=id=>document.getElementById(id);
 const shader=(type,source)=>{
  const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
  return s;
 };
 const vs=shader(gl.VERTEX_SHADER,'#version 300 es\nprecision highp float;in vec3 pos;uniform vec3 center,right,up,forward;uniform vec2 extent;uniform float depth;out vec3 world;void main(){vec3 p=pos-center;world=pos;gl_Position=vec4(dot(p,right)/extent.x,dot(p,up)/extent.y,dot(p,forward)/depth,1.0);}');
 const fs=shader(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;in vec3 world;uniform vec4 color;uniform bool solid;out vec4 outColor;void main(){vec3 n=cross(dFdx(world),dFdy(world));float shade=solid?0.35+0.65*abs(dot(normalize(n+vec3(0.000001)),normalize(vec3(0.3,-0.5,0.8)))):1.0;outColor=vec4(color.rgb*shade,color.a);}');
 const program=gl.createProgram();gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 gl.useProgram(program);
 const loc=Object.fromEntries(['center','right','up','forward','extent','depth','color','solid'].map(k=>[k,gl.getUniformLocation(program,k)]));
 const position=gl.getAttribLocation(program,'pos');
 function buffer(vertices,indices,wire){
  const vao=gl.createVertexArray();gl.bindVertexArray(vao);
  const vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
  gl.vertexAttribPointer(position,3,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(position);
  const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);
  let faces=indices;
  if(wire){faces=[];for(let i=0;i<indices.length;i+=3){const a=indices[i],b=indices[i+1],c=indices[i+2];faces.push(a,b,b,c,c,a);}}
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(faces),gl.STATIC_DRAW);
  return {vao,vb,ib,count:faces.length,mode:wire?gl.LINES:gl.TRIANGLES};
 }
 const solidMesh=buffer(data.render.vertices,data.render.triangles,false);
 const wireMesh=buffer(data.collision.vertices,data.collision.triangles,true);
 const colSolid=buffer(data.collision.vertices,data.collision.triangles,false);
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const points of [data.render.vertices,data.collision.vertices]){
  for(let i=0;i<points.length;i++){const a=i%3;min[a]=Math.min(min[a],points[i]);max[a]=Math.max(max[a],points[i]);}
 }
 const center=min.map((x,i)=>(x+max[i])/2);
 const radius=Math.max(50,Math.hypot(...max.map((x,i)=>x-min[i]))/2);
 let yaw=-0.65,pitch=0.45,zoom=1,drag=null,pan=[0,0,0];
 let marker=null;
 function reference(){
  if(marker){gl.deleteBuffer(marker.vb);gl.deleteBuffer(marker.ib);gl.deleteVertexArray(marker.vao);}
  // Reference capsule (default 180 cm x 70 cm) is only a scale aid.
  const h=Math.max(1,Math.min(10000,Number(byId('height').value)||180)),r=h*35/180;
  const x=min[0]-r*2,y=center[1],z=min[2];
  const v=[],idx=[];
  const ring=(level,rad)=>{
   const start=v.length/3;
   for(let i=0;i<32;i++){const a=i*Math.PI/16;v.push(x+Math.cos(a)*rad,y+Math.sin(a)*rad,z+level);idx.push(start+i,start+(i+1)%32);}
   return start;
  };
  const lower=ring(r,r),upper=ring(h-r,r);
  for(let i=0;i<32;i+=4)idx.push(lower+i,upper+i);
  for(let i=1;i<=5;i++){const a=i*Math.PI/12;ring(r-r*Math.sin(a),r*Math.cos(a));ring(h-r+r*Math.sin(a),r*Math.cos(a));}
  marker=buffer(v,idx,false);marker.mode=gl.LINES;
 }
 reference();
 function draw(mesh,color,solid){
  gl.uniform4fv(loc.color,color);gl.uniform1i(loc.solid,solid?1:0);
  gl.bindVertexArray(mesh.vao);gl.drawElements(mesh.mode,mesh.count,gl.UNSIGNED_INT,0);
 }
 function render(){
  const dpr=Math.min(devicePixelRatio||1,2),w=Math.max(1,Math.round(canvas.clientWidth*dpr)),h=Math.max(1,Math.round(canvas.clientHeight*dpr));
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  gl.viewport(0,0,w,h);gl.clearColor(0.075,0.09,0.11,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const right=[Math.cos(yaw),Math.sin(yaw),0];
  const up=[-Math.sin(yaw)*Math.sin(pitch),Math.cos(yaw)*Math.sin(pitch),Math.cos(pitch)];
  const forward=[Math.sin(yaw)*Math.cos(pitch),-Math.cos(yaw)*Math.cos(pitch),Math.sin(pitch)];
  const extent=radius*1.35/zoom,aspect=w/h;
  gl.uniform3fv(loc.center,center.map((x,i)=>x+pan[i]));gl.uniform3fv(loc.right,right);gl.uniform3fv(loc.up,up);gl.uniform3fv(loc.forward,forward);
  gl.uniform2f(loc.extent,extent*Math.max(1,aspect),extent*Math.max(1,1/aspect));gl.uniform1f(loc.depth,radius*10);
  gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.disable(gl.BLEND);
  if(byId('model').checked)draw(solidMesh,[0.65,0.70,0.77,1],true);
  if(byId('xray').checked)gl.disable(gl.DEPTH_TEST);
  if(byId('collision').checked){
   if(byId('surface').checked){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);draw(colSolid,[0.15,0.9,0.5,0.2],true);gl.disable(gl.BLEND);gl.depthMask(true);}
   draw(wireMesh,[0.22,0.95,0.54,1],false);
  }
  if(byId('reference').checked){gl.disable(gl.DEPTH_TEST);draw(marker,[1,0.72,0.28,1],false);}
  status.textContent='Render: '+data.render.triangles.length/3+' triangles | Original collision: '+data.collision.triangles.length/3+' triangles | Z-up, cm | '+data.dimensions.map(x=>x.toFixed(1)).join(' × ')+' cm';
 }
 canvas.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,shift:e.shiftKey||e.button===1};canvas.setPointerCapture(e.pointerId);});
 canvas.addEventListener('pointermove',e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;if(drag.shift){const k=radius*2.7/Math.max(1,canvas.clientHeight)/zoom;pan[0]-=dx*Math.cos(yaw)*k;pan[1]-=dx*Math.sin(yaw)*k;pan[2]+=dy*k;}else{yaw+=dx*0.008;pitch=Math.max(-1.56,Math.min(1.56,pitch+dy*0.008));}render();});
 for(const event of ['pointerup','pointercancel'])canvas.addEventListener(event,()=>drag=null);
 canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(0.05,Math.min(100,zoom*Math.exp(-e.deltaY*0.001)));render();},{passive:false});
 for(const id of ['model','collision','surface','xray','reference'])byId(id).addEventListener('change',render);
 byId('height').addEventListener('change',()=>{reference();render();});
 byId('reset').onclick=()=>{yaw=-0.65;pitch=0.45;zoom=1;pan=[0,0,0];render();};
 byId('top').onclick=()=>{pitch=1.56;render();};
 byId('front').onclick=()=>{yaw=0;pitch=0;render();};
 window.addEventListener('resize',render);render();
}

function previewHtml(render,collision,dimensions){
 const data=JSON.stringify({render:previewGeometry(render),collision:previewGeometry(collision),dimensions}).replace(/</g,'\\u003c');
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Metin2 collision preview</title>'+
 '<style>*{box-sizing:border-box}body{margin:0;background:#131820;color:#eee;font:14px system-ui;display:flex;flex-direction:column;height:100vh}header,footer{padding:10px 16px}header{display:flex;gap:12px;align-items:center;flex-wrap:wrap;border-bottom:1px solid #444}canvas{flex:1;min-height:0;width:100%;touch-action:none}input[type=number]{width:75px}button{padding:5px 10px}label{white-space:nowrap}footer{color:#aeb8c6}</style>'+
 '<header><b>Metin2 geometry preview</b><label><input id="model" type="checkbox" checked>Model</label><label><input id="collision" type="checkbox" checked>Original collision</label><label><input id="surface" type="checkbox">Collision surface</label><label><input id="xray" type="checkbox" checked>X-ray</label><label><input id="reference" type="checkbox" checked>Scale capsule</label><label>Height cm <input id="height" type="number" value="180" min="1" max="10000"></label><button id="reset">Reset</button><button id="front">Front</button><button id="top">Top</button></header>'+
 '<canvas></canvas><footer><div id="status">Loading…</div>Drag: orbit · Shift-drag: pan · Scroll: zoom. Geometry-only preview; no textures or physics simulation. Capsule is a size reference, not a playable character.</footer>'+
 '<script type="application/json" id="geometry">'+data+'</script><script>('+viewer.toString()+')();</script></html>';
}
module.exports={previewGeometry,previewHtml};
