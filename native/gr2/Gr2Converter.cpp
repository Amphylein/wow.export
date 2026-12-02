// Static Metin2 OBJ exporter using a locally installed, licensed Granny SDK.
// No SDK headers or binaries are distributed with this project.
#define NOMINMAX
#include <granny/granny.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <locale>
#include <map>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using V3 = std::array<float,3>;
using V2 = std::array<float,2>;
using Key = std::array<float,8>;
constexpr char RootName[] = "Metin2Root";

static void require(bool ok, const char* message) {
    if (!ok) throw std::runtime_error(message);
}
static granny_int32 count(size_t n) {
    require(n <= size_t(std::numeric_limits<granny_int32>::max()),"count exceeds Granny limit");
    return static_cast<granny_int32>(n);
}
template<class T> static T* ptrOrNull(std::vector<T>& v) { return v.empty()?nullptr:v.data(); }
static std::string trim(std::string s) {
    const auto a=s.find_first_not_of(" \t\r\n");
    return a==std::string::npos?"":s.substr(a,s.find_last_not_of(" \t\r\n")-a+1);
}
static std::ifstream input(const fs::path& p) {
    std::ifstream f(p,std::ios::binary);
    require(bool(f),"cannot open input file"); return f;
}
static float number(std::istream& s) {
    float x=0; require(bool(s>>x)&&std::isfinite(x),"invalid OBJ numeric value"); return x;
}
template<size_t N> static std::array<float,N> vec(std::istream& s) {
    std::array<float,N> a{}; for(auto& x:a)x=number(s);
    std::string extra; require(!(s>>extra),"unexpected OBJ vector component"); return a;
}
static size_t index(const std::string& s,size_t n) {
    require(!s.empty()&&s.find_first_not_of("0123456789")==std::string::npos,"expected positive OBJ index");
    auto i=std::stoull(s); require(i>0&&i<=n,"OBJ index out of bounds"); return size_t(i-1);
}
struct Corner { size_t p; size_t t=SIZE_MAX,n=SIZE_MAX; };
static Corner corner(const std::string& s,size_t p,size_t t,size_t n) {
    auto a=s.find('/'),b=a==std::string::npos?a:s.find('/',a+1);
    Corner c{index(s.substr(0,a),p)};
    if(a!=std::string::npos){
        auto v=s.substr(a+1,b==std::string::npos?b:b-a-1);
        if(!v.empty())c.t=index(v,t);
        if(b!=std::string::npos&&!s.substr(b+1).empty())c.n=index(s.substr(b+1),n);
    }
    return c;
}
static V3 faceNormal(const V3& a,const V3& b,const V3& c) {
    double x=b[0]-double(a[0]),y=b[1]-double(a[1]),z=b[2]-double(a[2]);
    double u=c[0]-double(a[0]),v=c[1]-double(a[1]),w=c[2]-double(a[2]);
    double nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u,l=std::hypot(nx,ny,nz);
    require(std::isfinite(l)&&l>1e-12,"degenerate triangle without normals");
    return {float(nx/l),float(ny/l),float(nz/l)};
}
struct Mesh {
    std::string name,material;
    std::vector<granny_pnt332_vertex> vertices;
    std::vector<granny_uint16> indices;
    std::map<std::pair<Key,size_t>,granny_uint16> lookup;
    std::vector<size_t> sourcePositions;
    std::vector<granny_pwnt3432_vertex> weighted;
    std::vector<granny_bone_binding> rigBindings;
    granny_vertex_data vd{};
    granny_tri_topology topology{};
    granny_tri_material_group group{};
    granny_material_binding materialBinding{};
    granny_bone_binding boneBinding{};
    granny_mesh mesh{};
};
#pragma pack(push,4)
struct FxData { granny_int32 version=1, mode=-1, flags=0; const char* uv=nullptr; const char* color=nullptr; const char* billboard=nullptr; const char* particles=nullptr; };
#pragma pack(pop)
struct Material {
    std::string name,filename,diffuseName,uvAnimation,colorAnimation,billboardFrame,particlePayload;
    int width=0,height=0;
    FxData fx;
    granny_texture texture{};
    granny_material material{};
    granny_material diffuse{};
    granny_material_map diffuseMap{};
};
using Materials=std::map<std::string,Material>;
static granny_data_type_definition FxType[]={
    {GrannyInt32Member,"M2FXVersion"},{GrannyInt32Member,"M2FXBlend"},{GrannyInt32Member,"M2FXFlags"},{GrannyStringMember,"M2FXUV"},{GrannyStringMember,"M2FXColor"},{GrannyStringMember,"M2FXBillboard"},{GrannyStringMember,"M2FXParticles"},{GrannyEndMember}
};
static_assert(sizeof(FxData)==12+4*sizeof(const char*),"FX data layout");
static Materials readMaterials(const fs::path& p) {
    Materials result; auto f=input(p); std::string line;
    while(std::getline(f,line)) {
        if(!line.empty()&&line.back()=='\r')line.pop_back();
        std::vector<std::string> a;
        size_t start=0;
        for(;;){auto end=line.find('\t',start);a.push_back(line.substr(start,end==std::string::npos?end:end-start));if(end==std::string::npos)break;start=end+1;}
        require((a.size()==4||a.size()==6||a.size()==7||a.size()==8||a.size()==9||a.size()==10)&&!a[0].empty(),"invalid material record");
        if(a.size()==4){a.push_back("-1");a.push_back("0");}
        if(a.size()==6)a.push_back("");
        if(a.size()==7)a.push_back("");
        if(a.size()==8)a.push_back("");
        if(a.size()==9)a.push_back("");
        Material m; m.name=a[0];m.filename=a[1];m.width=std::stoi(a[2]);m.height=std::stoi(a[3]);m.fx.mode=std::stoi(a[4]);m.fx.flags=std::stoi(a[5]);m.uvAnimation=a[6];m.colorAnimation=a[7];m.billboardFrame=a[8];m.particlePayload=a[9];
        require(m.particlePayload.size()<=1024*1024,"particle payload too large");
        require(m.billboardFrame.size()<=512,"FX billboard frame too large");
        if(!m.billboardFrame.empty()){
            std::istringstream frame(m.billboardFrame);frame.imbue(std::locale::classic());
            int version=0;require(bool(frame>>version)&&version==1,"invalid billboard version");
            float v[9];for(float& x:v)x=number(frame);
            std::string extra;require(!(frame>>extra),"invalid billboard frame");
            const double rr=std::hypot(v[3],v[4],v[5]),uu=std::hypot(v[6],v[7],v[8]);
            require(std::abs(rr-1)<.01&&std::abs(uu-1)<.01&&std::abs(v[3]*v[6]+v[4]*v[7]+v[5]*v[8])<.01,"invalid billboard basis");
        }
        require(m.colorAnimation.size()<=131072,"FX color track too large");
        require(m.uvAnimation.size()<=131072,"FX UV track too large");
        require(m.fx.mode>=-1&&m.fx.mode<=13&&m.fx.mode!=11&&m.fx.flags>=0&&m.fx.flags<=15,"invalid FX metadata");
        require(m.width>=0&&m.height>=0&&m.width<=16384&&m.height<=16384,"invalid texture dimensions");
        auto it=result.find(m.name);
        if(it!=result.end())require(it->second.filename==m.filename&&it->second.width==m.width&&it->second.height==m.height&&it->second.fx.mode==m.fx.mode&&it->second.fx.flags==m.fx.flags&&it->second.uvAnimation==m.uvAnimation&&it->second.colorAnimation==m.colorAnimation&&it->second.billboardFrame==m.billboardFrame&&it->second.particlePayload==m.particlePayload,"conflicting material records");
        else result.emplace(m.name,std::move(m));
    }
    return result;
}
#include "Gr2Rig.h"
static std::vector<std::unique_ptr<Mesh>> readObj(const fs::path& p,const Rig* rig) {
    auto f=input(p); std::vector<V3> positions,normals; std::vector<V2> uv;
    std::vector<std::unique_ptr<Mesh>> meshes;
    std::map<std::pair<std::string,std::string>,Mesh*> current;
    std::string group="Mesh",material="default",line;
    while(std::getline(f,line)){
        auto comment=line.find('#'); if(comment!=std::string::npos)line.resize(comment);
        std::istringstream s(line);s.imbue(std::locale::classic());std::string op;
        if(!(s>>op))continue;
        if(op=="v")positions.push_back(vec<3>(s));
        else if(op=="vn")normals.push_back(vec<3>(s));
        else if(op=="vt")uv.push_back(vec<2>(s));
        else if(op=="g"||op=="usemtl"){
            std::string rest;std::getline(s,rest);rest=trim(rest);require(!rest.empty(),"empty OBJ group/material");
            if(op=="g"){group=rest;material="default";}else material=rest;
        }else if(op=="f"){
            std::array<Corner,3> c{};std::string token;
            for(auto& item:c){require(bool(s>>token),"expected triangular OBJ");item=corner(token,positions.size(),uv.size(),normals.size());}
            require(!(s>>token),"expected triangular OBJ");
            V3 fallback{};
            if(std::any_of(c.begin(),c.end(),[](auto x){return x.n==SIZE_MAX;}))fallback=faceNormal(positions[c[0].p],positions[c[1].p],positions[c[2].p]);
            auto key=std::make_pair(group,material); auto*& m=current[key];
            // Conservative split: the Metin2 render path uses 16-bit indices.
            if(!m||m->vertices.size()>65532){
                auto next=std::make_unique<Mesh>();next->name="mesh_"+std::to_string(meshes.size())+"_"+group.substr(0,40);next->material=material;m=next.get();meshes.push_back(std::move(next));
            }
            for(const auto& item:c){
                auto p=positions[item.p],n=item.n==SIZE_MAX?fallback:normals[item.n];
                auto t=item.t==SIZE_MAX?V2{0,0}:V2{uv[item.t][0],1.0f-uv[item.t][1]};
                require(std::isfinite(t[1]),"invalid UV");
                Key k{p[0],p[1],p[2],n[0],n[1],n[2],t[0],t[1]};
                auto [it,inserted]=m->lookup.emplace(std::make_pair(k,rig?item.p:0),static_cast<granny_uint16>(m->vertices.size()));
                if(inserted){granny_pnt332_vertex v{};std::copy(p.begin(),p.end(),v.Position);std::copy(n.begin(),n.end(),v.Normal);std::copy(t.begin(),t.end(),v.UV);m->vertices.push_back(v);m->sourcePositions.push_back(item.p);}
                m->indices.push_back(it->second);
            }
        }
    }
    if(rig)require(positions.size()==rig->weights.size(),"rig/OBJ compact vertex count mismatch");
    require(!meshes.empty(),"no render triangles");
    return meshes;
}
static long long build(const fs::path& obj,const fs::path& table,const fs::path& out,const fs::path& report,const fs::path& rigFile={}) {
    require(!fs::exists(out)&&!fs::exists(report),"refusing to overwrite GR2 or report");
    require(GrannyVersionsMatch,"SDK/DLL version mismatch");
    require(GrannyGetTotalObjectSize(GrannyPNT332VertexType)==sizeof(granny_pnt332_vertex),"SDK vertex layout mismatch");
    std::unique_ptr<Rig> rig;if(!rigFile.empty())rig=std::make_unique<Rig>(rigFile);
    if(rig)require(GrannyGetTotalObjectSize(GrannyPWNT3432VertexType)==sizeof(granny_pwnt3432_vertex),"SDK weighted vertex layout mismatch");
    auto meshes=readObj(obj,rig.get());auto materials=readMaterials(table);
    std::vector<granny_texture*> texRefs;std::vector<granny_material*> matRefs;
    std::vector<granny_mesh*> meshRefs;std::vector<granny_vertex_data*> vdRefs;
    std::vector<granny_tri_topology*> topoRefs;std::vector<granny_model_mesh_binding> bindings;
    for(auto& m:meshes){
        auto [it,inserted]=materials.try_emplace(m->material);if(inserted)it->second.name=m->material;
    }
    for(auto& [key,m]:materials){
        m.material.Name=m.name.c_str();
        if(m.fx.mode>=0||!m.particlePayload.empty()){m.fx.particles=m.particlePayload.empty()?nullptr:m.particlePayload.c_str();m.fx.uv=m.uvAnimation.empty()?nullptr:m.uvAnimation.c_str();m.fx.color=m.colorAnimation.empty()?nullptr:m.colorAnimation.c_str();m.fx.billboard=m.billboardFrame.empty()?nullptr:m.billboardFrame.c_str();m.material.ExtendedData.Type=FxType;m.material.ExtendedData.Object=&m.fx;}
        if(!m.filename.empty()){
            m.texture.FromFileName=m.filename.c_str();
            m.texture.TextureType=GrannyColorMapTextureType;
            m.texture.Encoding=GrannyUserTextureEncoding;
            m.texture.Width=m.width;m.texture.Height=m.height;
            // Metin2 queries GrannyDiffuseColorTexture via the SDK, not
            // merely material.Texture. Link an explicit leaf texture material.
            m.diffuseName=m.name+"_Diffuse";
            m.diffuse.Name=m.diffuseName.c_str();
            m.diffuse.Texture=&m.texture;
            m.material.Texture=&m.texture;
            m.material.MapCount=1;
            m.material.Maps=&m.diffuseMap;
            m.diffuseMap.Material=&m.diffuse;
            // Exporters use different channel labels; select a label that
            // the actual linked Granny runtime recognizes as diffuse.
            static const char* const usages[]={"Diffuse Color","Diffuse","DiffuseColor","diffuse","Color","Base Color","BaseColor","map1"};
            bool found=false;
            for(const char* usage:usages){
                m.diffuseMap.Usage=usage;
                if(GrannyGetMaterialTextureByType(&m.material,GrannyDiffuseColorTexture)==&m.texture){found=true;break;}
            }
            if(!found)throw std::runtime_error("SDK does not recognize a diffuse material channel for "+m.name);
            texRefs.push_back(&m.texture);
            matRefs.push_back(&m.diffuse);
        }
        matRefs.push_back(&m.material);
    }
    granny_bone root{};root.Name=RootName;root.ParentIndex=GrannyNoParentBone;
    GrannyMakeIdentity(&root.LocalTransform);
    for(int i=0;i<4;i++)root.InverseWorld4x4[i][i]=1;
    granny_skeleton skeleton{};skeleton.Name=RootName;skeleton.BoneCount=1;skeleton.Bones=&root;skeleton.LODType=GrannyNoSkeletonLOD;
    if(rig){skeleton.BoneCount=count(rig->bones.size());skeleton.Bones=rig->bones.data();}
    long long triangles=0;
    size_t weightedMeshCount=0;
    for(auto& ptr:meshes){
        auto& m=*ptr;
        m.vd.VertexType=GrannyPNT332VertexType;m.vd.VertexCount=count(m.vertices.size());
        m.vd.Vertices=reinterpret_cast<granny_uint8*>(m.vertices.data());
        m.group.MaterialIndex=0;m.group.TriCount=count(m.indices.size()/3);
        m.topology.GroupCount=1;m.topology.Groups=&m.group;
        m.topology.Index16Count=count(m.indices.size());m.topology.Indices16=m.indices.data();
        m.materialBinding.Material=&materials.at(m.material).material;
        m.boneBinding.BoneName=RootName;
        for(int i=0;i<3;i++){m.boneBinding.OBBMin[i]=m.boneBinding.OBBMax[i]=m.vertices.front().Position[i];}
        for(const auto& v:m.vertices)for(int i=0;i<3;i++){m.boneBinding.OBBMin[i]=std::min(m.boneBinding.OBBMin[i],v.Position[i]);m.boneBinding.OBBMax[i]=std::max(m.boneBinding.OBBMax[i],v.Position[i]);}
        m.mesh.Name=m.name.c_str();m.mesh.PrimaryVertexData=&m.vd;m.mesh.PrimaryTopology=&m.topology;
        m.mesh.MaterialBindingCount=1;m.mesh.MaterialBindings=&m.materialBinding;
        m.mesh.BoneBindingCount=1;m.mesh.BoneBindings=&m.boneBinding;
        // Protocol 3 explicitly allows a mixture of rigid identity-root
        // geometry and original weighted meshes. Keep the elevator and
        // standalone M2 protocols byte-for-byte on the old policy.
        const bool weighted=rig&&(rig->protocol!=3||std::any_of(m.sourcePositions.begin(),m.sourcePositions.end(),[&](size_t i){
            const auto& w=rig->weights.at(i);
            for(unsigned k=0;k<4;++k)if(w.weights[k]&&w.indices[k])return true;
            return false;
        }));
        if(weighted){
            ++weightedMeshCount;
            require(materials.at(m.material).billboardFrame.empty(),"weighted mesh cannot use rigid billboard frame");
            m.weighted.resize(m.vertices.size());m.rigBindings.resize(rig->bones.size());
            for(size_t j=0;j<m.vertices.size();++j){
                const auto& v=m.vertices[j];auto& dest=m.weighted[j];const auto& w=rig->weights.at(m.sourcePositions[j]);
                std::copy_n(v.Position,3,dest.Position);std::copy_n(v.Normal,3,dest.Normal);std::copy_n(v.UV,2,dest.UV);
                std::copy(w.weights.begin(),w.weights.end(),dest.BoneWeights);std::copy(w.indices.begin(),w.indices.end(),dest.BoneIndices);
            }
            for(size_t j=0;j<m.rigBindings.size();++j){
                auto& b=m.rigBindings[j];b.BoneName=rig->names[j].c_str();
                // Conservative rest bounds in each bone's local coordinates.
                for(int k=0;k<3;++k){b.OBBMin[k]=m.boneBinding.OBBMin[k]-rig->pivots[j][k];b.OBBMax[k]=m.boneBinding.OBBMax[k]-rig->pivots[j][k];}
            }
            m.vd.VertexType=GrannyPWNT3432VertexType;m.vd.Vertices=reinterpret_cast<granny_uint8*>(m.weighted.data());
            m.mesh.BoneBindingCount=count(m.rigBindings.size());m.mesh.BoneBindings=m.rigBindings.data();
            require(!GrannyMeshIsRigid(&m.mesh),"SDK treated weighted rig mesh as rigid");
        }else require(GrannyMeshIsRigid(&m.mesh),"SDK treated root-only mesh as weighted");
        meshRefs.push_back(&m.mesh);vdRefs.push_back(&m.vd);topoRefs.push_back(&m.topology);
        bindings.push_back({&m.mesh});triangles+=m.group.TriCount;
    }
    auto name=obj.stem().u8string(); std::string modelName(name.begin(),name.end());
    granny_model model{};model.Name=modelName.c_str();model.Skeleton=&skeleton;GrannyMakeIdentity(&model.InitialPlacement);
    model.MeshBindingCount=count(bindings.size());model.MeshBindings=ptrOrNull(bindings);
    if(rig){rig->buildAnimations(modelName);if(rig->platform.version){model.ExtendedData.Type=RigPlatformType;model.ExtendedData.Object=&rig->platform;}}
    granny_skeleton* skeletonRef=&skeleton;granny_model* modelRef=&model;
    granny_art_tool_info art{};art.FromArtToolName="wow.export Metin2";art.ArtToolPointerSize=64;art.UnitsPerMeter=100;
    art.RightVector[0]=1;art.UpVector[2]=1;art.BackVector[1]=-1;
    granny_exporter_info exporter{};char staticExporterName[]="Metin2 native GR2",rigExporterName[]="Metin2 native M2 rig";exporter.ExporterName=rig?rigExporterName:staticExporterName;exporter.ExporterMajorRevision=1;
    granny_file_info info{};info.ArtToolInfo=&art;info.ExporterInfo=&exporter;info.FromFileName=modelName.c_str();
    info.TextureCount=count(texRefs.size());info.Textures=ptrOrNull(texRefs);
    info.MaterialCount=count(matRefs.size());info.Materials=ptrOrNull(matRefs);
    info.SkeletonCount=1;info.Skeletons=&skeletonRef;
    info.VertexDataCount=count(vdRefs.size());info.VertexDatas=ptrOrNull(vdRefs);
    info.TriTopologyCount=count(topoRefs.size());info.TriTopologies=ptrOrNull(topoRefs);
    info.MeshCount=count(meshRefs.size());info.Meshes=ptrOrNull(meshRefs);info.ModelCount=1;info.Models=&modelRef;
    if(rig){info.AnimationCount=count(rig->animations.size());info.Animations=rig->animations.data();info.TrackGroupCount=count(rig->groups.size());info.TrackGroups=rig->groups.data();}
    auto* writer=GrannyBeginFileDataTreeWriting(GrannyFileInfoType,&info,GrannyStandardMainSection,GrannyStandardMainSection);
    require(writer!=nullptr,"GrannyBeginFileDataTreeWriting failed");
    for(auto& m:meshes){
        if(!m->weighted.empty()){GrannySetFileSectionForObject(writer,m->weighted.data(),GrannyStandardDeformableVertexSection);GrannySetFileSectionForObject(writer,m->indices.data(),GrannyStandardDeformableIndexSection);}
        else{GrannySetFileSectionForObject(writer,m->vertices.data(),GrannyStandardRigidVertexSection);GrannySetFileSectionForObject(writer,m->indices.data(),GrannyStandardRigidIndexSection);}
    }
    const auto output=out.string();
    const bool written=GrannyWriteDataTreeToFile(writer,GrannyCurrentGRNStandardTag,GrannyGRNFileMV_32Bit_LittleEndian,output.c_str(),GrannyStandardSectionCount);
    GrannyEndFileDataTreeWriting(writer);
    require(written,"Granny SDK failed to write data tree");
    // Open the actual serialized bytes through the same native runtime.
    std::unique_ptr<granny_file,decltype(&GrannyFreeFile)> file(GrannyReadEntireFile(output.c_str()),GrannyFreeFile);
    require(bool(file),"native readback rejected GR2");
    auto* got=GrannyGetFileInfo(file.get());
    require(got&&got->ModelCount==1&&got->SkeletonCount==1&&got->MeshCount==info.MeshCount&&got->MaterialCount==info.MaterialCount&&got->TextureCount==info.TextureCount&&got->VertexDataCount==info.VertexDataCount&&got->TriTopologyCount==info.TriTopologyCount,"native root arrays mismatch");
    require(got->Models&&got->Models[0]&&got->Models[0]->Skeleton&&got->Models[0]->Skeleton->BoneCount==skeleton.BoneCount&&got->Models[0]->MeshBindingCount==info.MeshCount,"native model binding mismatch");
    require(got->Models[0]->MeshBindings&&got->Meshes,"native mesh arrays missing");
    long long readTriangles=0;
    size_t fxMeshCount=0,animatedUvMeshCount=0,animatedColorMeshCount=0,billboardMeshCount=0;std::map<std::string,bool> particleCarriers;
    for(size_t i=0;i<meshes.size();i++){
        auto* m=got->Meshes[i];auto& src=*meshes[i];
        require(m&&got->Models[0]->MeshBindings[i].Mesh==m&&m->PrimaryVertexData&&m->PrimaryTopology&&m->BoneBindingCount==src.mesh.BoneBindingCount&&m->BoneBindings&&m->BoneBindings[0].BoneName&&std::string(m->BoneBindings[0].BoneName)==RootName,"native mesh binding mismatch");
        require(m->MaterialBindingCount==1&&m->MaterialBindings&&m->MaterialBindings[0].Material,"native material missing");
        auto* mat=m->MaterialBindings[0].Material;
        require(mat->Name&&src.material==mat->Name,"native material name mismatch");
        auto& expected=materials.at(src.material);
        if(expected.fx.mode>=0||!expected.particlePayload.empty()){
            if(!expected.particlePayload.empty())particleCarriers[src.material]=true;
            if(expected.fx.mode>=0)++fxMeshCount;if(!expected.uvAnimation.empty())++animatedUvMeshCount;if(!expected.colorAnimation.empty())++animatedColorMeshCount;if(!expected.billboardFrame.empty())++billboardMeshCount;
            require(mat->ExtendedData.Type&&mat->ExtendedData.Object,"native FX metadata missing");
            FxData actual{};actual.version=0;
            GrannyConvertSingleObject(mat->ExtendedData.Type,mat->ExtendedData.Object,FxType,&actual,nullptr);
            require(actual.version==1&&actual.mode==expected.fx.mode&&actual.flags==expected.fx.flags&&expected.uvAnimation==(actual.uv?actual.uv:"")&&expected.colorAnimation==(actual.color?actual.color:"")&&expected.billboardFrame==(actual.billboard?actual.billboard:"")&&expected.particlePayload==(actual.particles?actual.particles:""),"native FX metadata mismatch");
        }
        if(!expected.filename.empty()){
            auto* t=GrannyGetMaterialTextureByType(mat,GrannyDiffuseColorTexture);
            require(mat->MapCount==1&&mat->Maps&&mat->Maps[0].Usage&&mat->Maps[0].Material&&mat->Maps[0].Material->Texture,"native diffuse map missing");
            if(!t||!t->FromFileName||expected.filename!=t->FromFileName){
                throw std::runtime_error("native diffuse texture mismatch: material="+src.material+
                    ", channel="+mat->Maps[0].Usage+", expected="+expected.filename+
                    ", actual="+(t&&t->FromFileName?std::string(t->FromFileName):std::string("<null>")));
            }
        }
        require(GrannyGetMeshVertexCount(m)==count(src.vertices.size())&&GrannyGetMeshIndexCount(m)==count(src.indices.size()),"native geometry count mismatch");
        std::vector<granny_pnt332_vertex> v(src.vertices.size());std::vector<granny_uint16> ix(src.indices.size());
        GrannyCopyMeshVertices(m,GrannyPNT332VertexType,v.data());GrannyCopyMeshIndices(m,2,ix.data());
        require(ix==src.indices,"native index roundtrip mismatch");
        for(size_t j=0;j<v.size();j++){
            for(int k=0;k<3;k++)require(v[j].Position[k]==src.vertices[j].Position[k]&&v[j].Normal[k]==src.vertices[j].Normal[k],"native vertex roundtrip mismatch");
            for(int k=0;k<2;k++)require(v[j].UV[k]==src.vertices[j].UV[k],"native UV roundtrip mismatch");
        }
        if(!src.weighted.empty()){
            require(!GrannyMeshIsRigid(m),"native weighted mesh became rigid");
            std::vector<granny_pwnt3432_vertex> w(src.weighted.size());GrannyCopyMeshVertices(m,GrannyPWNT3432VertexType,w.data());
            for(size_t j=0;j<w.size();++j)for(unsigned k=0;k<4;++k)require(w[j].BoneWeights[k]==src.weighted[j].BoneWeights[k]&&w[j].BoneIndices[k]==src.weighted[j].BoneIndices[k],"native skin weight mismatch");
            for(size_t j=0;j<src.rigBindings.size();++j)require(m->BoneBindings[j].BoneName&&rig->names[j]==m->BoneBindings[j].BoneName,"native skin binding mismatch");
        }else require(GrannyMeshIsRigid(m),"native rigid mesh became weighted");
        readTriangles+=ix.size()/3;
    }
    require(triangles==readTriangles,"native triangle count mismatch");
    std::unique_ptr<granny_model_instance,decltype(&GrannyFreeModelInstance)> instance(GrannyInstantiateModel(got->Models[0]),GrannyFreeModelInstance);
    require(bool(instance),"native model instantiation failed");
    if(rig){rig->verify(got,instance.get());rig->verifyPlatform(got,instance.get());}
    std::ofstream json(report,std::ios::binary);require(bool(json),"cannot write report");
    json<<"{\"format\":\""<<(rig?"rigged-sdk-gr2":"static-sdk-gr2")<<"\",\"backend\":\"granny-sdk\",\"roundtripGeometry\":\"pass\",\"staticStructure\":\"pass\",\"nativeDecoder\":\"native-read-pass\",\"nativeModel\":\"pass\",\"clientCompatibility\":\"not-tested\",\"sourceTriangles\":"<<triangles<<",\"outputTriangles\":"<<readTriangles<<",\"modelCount\":1,\"skeletonCount\":1,\"meshCount\":"<<meshes.size()<<",\"materialCount\":"<<matRefs.size()<<",\"textureCount\":"<<texRefs.size()<<",\"fxMeshCount\":"<<fxMeshCount<<",\"animatedUvMeshCount\":"<<animatedUvMeshCount<<",\"animatedColorMeshCount\":"<<animatedColorMeshCount<<",\"billboardMeshCount\":"<<billboardMeshCount<<",\"particlePayloadCount\":"<<particleCarriers.size()<<",\"boneCount\":"<<skeleton.BoneCount<<",\"animationCount\":"<<info.AnimationCount<<",\"weightedMeshCount\":"<<weightedMeshCount<<",\"rigidMeshCount\":"<<meshes.size()-weightedMeshCount<<",\"rigProtocol\":"<<(rig?rig->protocol:0)<<",\"animationReadback\":\""<<(rig?"pass":"not-requested")<<"\",\"platformReadback\":\""<<(rig&&rig->platform.version?"pass":"not-requested")<<"\",\"platformBoneIndex\":"<<(rig?rig->platform.sourceBone:-1)<<",\"platformCollisionFlags\":"<<(rig?rig->platform.collisionFlags:0)<<",\"platformStaticTriangles\":"<<(rig?rig->platform.staticTriangles:0)<<",\"platformMovingTriangles\":"<<(rig?rig->platform.movingTriangles:0)<<"}\n";
    json.flush();require(bool(json),"cannot finish report");
    return triangles;
}
int wmain(int argc,wchar_t** argv){
    try{
        require(argc==5||argc==6,"usage: m2-gr2-converter input.obj materials.tsv output.gr2 report.json [rig.txt]");
        // Granny's narrow filename API receives only an ASCII name; the parent
        // directory is selected using the wide Windows filesystem API.
        auto obj=fs::absolute(argv[1]),table=fs::absolute(argv[2]),out=fs::absolute(argv[3]),report=fs::absolute(argv[4]);
        const auto rigFile=argc==6?fs::absolute(argv[5]):fs::path{};
        fs::current_path(out.parent_path());
        auto n=build(obj,table,out.filename(),report,rigFile);
        std::cout<<"Native GR2 verified: "<<n<<" triangles\n";return 0;
    }catch(const std::exception& e){std::cerr<<"GR2 converter: "<<e.what()<<"\n";return 1;}
}
