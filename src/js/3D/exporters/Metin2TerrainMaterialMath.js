'use strict';
// Reference material math follows the modern/legacy full wow.export shaders.
// Values are in the shader's sampled numeric RGB space; lighting is optional.
const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x));
function layerWeights(alphas,heights,layers,modern,out=new Float64Array(layers.length)){
 const n=layers.length;if(n<1||n>8||alphas.length<n||heights.length<n||out.length<n)throw Error('Invalid terrain layer arrays');
 if(!modern){
  let remainder=1;
  for(let i=n-1;i>=0;i--){const a=i?clamp(alphas[i]):1;out[i]=a*remainder;remainder*=1-a;}
  return out;
 }
 let alphaSum=0;for(let i=1;i<n;i++)alphaSum+=clamp(alphas[i]);
 let maximum=0;
 for(let i=0;i<n;i++){
  const l=layers[i],a=i?clamp(alphas[i]):1-clamp(alphaSum);
  out[i]=a*(heights[i]*(l.heightScale??0)+(l.heightOffset??1));
  if(!Number.isFinite(out[i]))throw Error('Nonfinite height blend');
  maximum=Math.max(maximum,out[i]);
 }
 let total=0;for(let i=0;i<n;i++){out[i]*=1-clamp(maximum-out[i]);total+=out[i];}
 // The reference shader outputs black if the sum is zero. Keep that in
 // diagnostic previews, rather than silently replacing material data.
 if(total>0)for(let i=0;i<n;i++)out[i]/=total;
 return out;
}
function bilinear(data,width,height,u,v,channel=0,stride=4,repeat=true){
 const x=u*width-.5,y=v*height-.5,ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;
 const wrap=(i,n)=>repeat?((i%n)+n)%n:clamp(i,0,n-1);
 const x0=wrap(ix,width),x1=wrap(ix+1,width),y0=wrap(iy,height),y1=wrap(iy+1,height);
 const a=data[(y0*width+x0)*stride+channel],b=data[(y0*width+x1)*stride+channel],c=data[(y1*width+x0)*stride+channel],d=data[(y1*width+x1)*stride+channel];
 return ((a*(1-fx)+b*fx)*(1-fy)+(c*(1-fx)+d*fx)*fy)/255;
}
function vertexColor(colors,u,v,channel){
 if(!colors)return channel===3?1:127/255;
 if(colors.length!==580)throw Error('Invalid MCCV data');
 const x=clamp(u)*8,y=clamp(v)*8,ix=Math.min(7,Math.floor(x)),iy=Math.min(7,Math.floor(y)),a=x-ix,b=y-iy;
 const val=i=>colors[i*4+channel]/255;
 const tl=val(iy*17+ix),tr=val(iy*17+ix+1),bl=val((iy+1)*17+ix),br=val((iy+1)*17+ix+1),m=val(iy*17+9+ix);
 // Four-triangle MCVT interpolation, same coordinates as the source mesh.
 if(b<=a&&b<=1-a)return tl*(1-a-b)+tr*(a-b)+m*2*b;
 if(a>=b&&a>=1-b)return tr*(a-b)+br*(a+b-1)+m*2*(1-a);
 if(b>=a&&b>=1-a)return bl*(b-a)+br*(a+b-1)+m*2*(1-b);
 return tl*(1-a-b)+bl*(b-a)+m*2*a;
}
function materialInputs(chunk,textures,u,v,modern,alphas,heights){
 const layers=chunk.layers;
 for(let i=0;i<layers.length;i++){
  const l=layers[i];
  alphas[i]=i?bilinear(l.alpha,64,64,u,v,0,1,false):1;
  heights[i]=0;
  if(modern&&l.heightScale!==0){
   const image=textures.get(l.heightFileDataID||l.id);
   if(!image)throw Error('Missing height source '+(l.heightFileDataID||l.id));
   heights[i]=bilinear(image.data,image.width,image.height,u*l.uvScale,v*l.uvScale,3);
  }
 }
}
function sampleMaterial(chunk,textures,u,v,modern,{tint=true,weights=null}={}){
 const n=chunk.layers.length,a=new Float64Array(n),h=new Float64Array(n);
 materialInputs(chunk,textures,u,v,modern,a,h);
 const w=layerWeights(a,h,chunk.layers,modern,weights||new Float64Array(n)),rgb=[0,0,0];
 for(let i=0;i<n;i++){
  const l=chunk.layers[i],image=textures.get(l.id);
  if(!image)throw Error('Missing diffuse source '+l.id);
  for(let c=0;c<3;c++)rgb[c]+=bilinear(image.data,image.width,image.height,u*l.uvScale,v*l.uvScale,c)*w[i];
 }
 if(tint)for(let c=0;c<3;c++)rgb[c]*=vertexColor(chunk.vertexColors,u,v,c)*2;
 return rgb; // clamp only on output; can exceed 1 before lighting.
}
function alphaDiagnostics(data){
 if(!data.length||data.length%4)throw Error('Invalid RGBA');
 let alphaMin=255,alphaMax=0,transparent=0,black=0,transparentBlack=0;
 for(let i=0;i<data.length;i+=4){
  const a=data[i+3],dark=data[i]===0&&data[i+1]===0&&data[i+2]===0;
  alphaMin=Math.min(alphaMin,a);alphaMax=Math.max(alphaMax,a);
  if(!a)transparent++;if(dark)black++;if(!a&&dark)transparentBlack++;
 }
 return {pixels:data.length/4,alphaMin,alphaMax,transparent,black,transparentBlack};
}
module.exports={clamp,layerWeights,bilinear,vertexColor,materialInputs,sampleMaterial,alphaDiagnostics};
