// Fast exact triangle import for original game collision geometry.
// Links the user's AMPHYCOL codec; no separate format implementation.
#include "M2Physics/AmphyCol.h"
#include "M2Physics/CollisionGenerator.h"
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <string_view>
#include <utility>
using namespace M2Physics;
namespace {
bool same(const Vec3& a,const Vec3& b){return a.x==b.x&&a.y==b.y&&a.z==b.z;}
int fail(const std::string& message){std::cerr<<message<<'\n';return 1;}
bool finite(const Vec3& v){return std::isfinite(v.x)&&std::isfinite(v.y)&&std::isfinite(v.z);}
}
int main(int argc,char** argv){
 if((argc!=5&&argc!=6)||std::string_view(argv[1])!="exact")
  return fail("usage: m2-asset-collision-import exact input.obj output.amphycol report.json [budget-cm]");
 if(argc==6){
  char* end=nullptr;const float budget=std::strtof(argv[5],&end);
  if(!end||end==argv[5]||*end||!std::isfinite(budget)||budget<0)return fail("invalid error budget");
 }
 const std::filesystem::path input=argv[2],output=argv[3],report=argv[4];
 if(output==report||input==output||input==report||std::filesystem::exists(output)||std::filesystem::exists(report))return fail("refusing overwrite");
 Generator::NeutralMesh mesh;std::string error;
 if(!Generator::LoadObj(input,mesh,&error))return fail(error);
 if(mesh.indices.empty()||mesh.indices.size()%3||mesh.verticesCm.empty()||mesh.verticesCm.size()>1000000||mesh.indices.size()>3000000)return fail("invalid or oversized source collision");
 std::uint64_t degenerate=0;
 for(const auto& v:mesh.verticesCm)if(!finite(v))return fail("non-finite vertex");
 for(std::size_t n=0;n<mesh.indices.size();n+=3){
  const auto i=mesh.indices[n],j=mesh.indices[n+1],k=mesh.indices[n+2];
  if(i>=mesh.verticesCm.size()||j>=mesh.verticesCm.size()||k>=mesh.verticesCm.size())return fail("invalid source index");
  const auto a=mesh.verticesCm[i],b=mesh.verticesCm[j],c=mesh.verticesCm[k];
  const double ux=double(b.x)-a.x,uy=double(b.y)-a.y,uz=double(b.z)-a.z;
  const double vx=double(c.x)-a.x,vy=double(c.y)-a.y,vz=double(c.z)-a.z;
  const double x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;
  if(x==0&&y==0&&z==0)++degenerate;
 }
 if(degenerate==mesh.indices.size()/3)return fail("source contains no nondegenerate triangles");
 // Preserve all source indices (including duplicates and degenerate source
 // records); report degenerates because Jolt can omit them when building.
 AmphyCol::Shape shape;shape.id=1;shape.kind=AmphyCol::ShapeKind::TriangleMesh;shape.flags=AmphyCol::Ground|AmphyCol::Blocker;
 shape.vertices=mesh.verticesCm;shape.indices=mesh.indices;
 AmphyCol::Asset asset;asset.id=1;asset.name="OriginalCollision";asset.shapes.push_back(std::move(shape));
 AmphyCol::Scene scene;scene.name="OriginalCollision";scene.assets.push_back(std::move(asset));
 scene.cells.push_back({1,"Asset"});scene.instances.push_back({1,1,1,{}});
 if(!AmphyCol::WriteFile(output,scene,&error))return fail(error);
 AmphyCol::Scene loaded;AmphyCol::FileInfo file;
 auto cleanup=[&](){std::error_code ec;std::filesystem::remove(output,ec);std::filesystem::remove(report,ec);};
 if(!AmphyCol::ReadFile(output,loaded,&file,&error)){cleanup();return fail(error);}
 if(loaded.assets.size()!=1||loaded.assets[0].shapes.size()!=1){cleanup();return fail("unexpected roundtrip shape count");}
 const auto& actual=loaded.assets[0].shapes[0];
 if(actual.kind!=AmphyCol::ShapeKind::TriangleMesh||actual.flags!=(AmphyCol::Ground|AmphyCol::Blocker)||actual.indices!=mesh.indices||actual.vertices.size()!=mesh.verticesCm.size()){cleanup();return fail("roundtrip topology mismatch");}
 for(std::size_t i=0;i<actual.vertices.size();i++)if(!same(actual.vertices[i],mesh.verticesCm[i])){cleanup();return fail("roundtrip vertex mismatch");}
 std::ofstream out(report,std::ios::binary);
 if(!out){cleanup();return fail("cannot create report");}
 const auto count=mesh.indices.size()/3;
 out<<"{\n \"mode\":\"exact\",\n \"method\":\"exact_float32_vertex_and_index_roundtrip\",\n \"source_triangles\":"<<count
 <<",\n \"output_triangles\":"<<count<<",\n \"source_vertices\":"<<mesh.verticesCm.size()
 <<",\n \"degenerate_source_triangles\":"<<degenerate<<",\n \"within_budget\":true,\n \"surface_error_cm\":{\"max\":0,\"mean\":0,\"p95\":0,\"p99\":0},\n"
 <<" \"max_height_error_cm\":null,\n \"false_blocked_samples\":null,\n \"false_walkable_samples\":null,\n \"critical_passages_tested\":0,\n \"critical_passages_preserved\":null,\n"
 <<" \"scene_hash\":\""<<AmphyCol::HashHex(file.sceneHash)<<"\",\n \"runtime_collision_verified\":false\n}\n";
 out.close();
 if(!out){cleanup();return fail("cannot finish report");}
 std::cout<<"exact source_triangles="<<count<<" output_triangles="<<count<<" degenerates="<<degenerate<<'\n';
 return 0;
}
