// Standalone viewer adapter; links the user's local M2PhysicsLib.
#include "M2Physics/AmphyCol.h"
#include "M2Physics/PhysicsFacade.h"
#include "M2Physics/GroundCharacterController.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <iostream>
#include <limits>
#include <locale>
#include <sstream>
#include <string>
#include <utility>
#include <vector>
using namespace M2Physics;
namespace {
constexpr int PreviewMap=9001;
bool finite(float v){return std::isfinite(v)&&std::abs(v)<=10000000.0f;}
bool valid(const Vec3& p){return finite(p.x)&&finite(p.y)&&finite(p.z);}
bool vec(std::istream& s,Vec3& p){return bool(s>>p.x>>p.y>>p.z)&&valid(p);}
bool end(std::istream& s){s>>std::ws;return s.eof();}
void fail(const std::string& value){
 std::cerr<<value<<'\n';
 std::cout<<"PLAYTEST {\"ok\":false,\"error\":\"";
 for(unsigned char c:value){if(c=='"'||c=='\\')std::cout<<'\\';std::cout<<static_cast<char>(c>=32?c:' ');}
 std::cout<<"\"}"<<std::endl;
}
void reply(const CharacterState& s,const CharacterProfile& p,const CharacterMoveResult& r){
 std::cout<<"PLAYTEST {\"ok\":true,\"root\":["<<s.positionCm.x<<','<<s.positionCm.y<<','<<(s.positionCm.z-p.cylinderHalfHeightCm-p.radiusCm-p.skinWidthCm)
 <<"],\"grounded\":"<<(s.grounded?"true":"false")<<",\"blocked\":"<<(r.blocked?"true":"false")
 <<",\"steppedUp\":"<<(r.steppedUp?"true":"false")<<",\"dropRejected\":"<<(r.dropRejected?"true":"false")
 <<",\"ceilingContact\":"<<(r.ceilingContact?"true":"false")<<"}"<<std::endl;
}
template<class Range> std::uint32_t id(const Range& items){
 std::uint32_t n=0;for(const auto& item:items)n=std::max(n,item.id);
 return n==std::numeric_limits<std::uint32_t>::max()?0:n+1;
}
// Explicit, optional temporary floor. Original file is never modified.
bool floorScene(AmphyCol::Scene& scene,AmphyCol::FileInfo& info,const Vec3& p,float extent,std::string& error){
 const auto a=id(scene.assets),i=id(scene.instances),c=id(scene.cells);
 if(!a||!i||!c||!valid(p)||!finite(extent)||extent<100||extent>1000000){error="invalid floor";return false;}
 AmphyCol::Shape shape;shape.id=1;shape.kind=AmphyCol::ShapeKind::Box;shape.flags=AmphyCol::Ground|AmphyCol::Blocker;shape.dimensionsCm={extent*2,extent*2,10};
 AmphyCol::Asset asset;asset.id=a;asset.name="TemporaryPreviewFloor";asset.shapes.push_back(shape);
 AmphyCol::Instance instance;instance.id=i;instance.assetId=a;instance.cellId=c;instance.transform.translationCm={p.x,p.y,p.z-5};
 scene.assets.push_back(std::move(asset));scene.instances.push_back(instance);scene.cells.push_back({c,"TemporaryPreviewFloor"});
 std::vector<std::byte> bytes;
 return AmphyCol::Write(scene,bytes,&error)&&AmphyCol::Read(bytes,scene,&info,&error);
}
}
int main(int argc,char** argv){
 std::locale::global(std::locale::classic());std::cout.precision(9);
 if(argc!=2&&argc!=7){std::cerr<<"usage: m2-asset-playtest file.amphycol [--floor x y z halfExtent]\n";return 2;}
 AmphyCol::Scene scene;AmphyCol::FileInfo file;std::string error;
 if(!AmphyCol::ReadFile(std::filesystem::path(argv[1]),scene,&file,&error)){fail(error);return 3;}
 const bool floor=argc==7;
 if(floor){
  Vec3 p;float extent;std::istringstream input(std::string(argv[3])+" "+argv[4]+" "+argv[5]+" "+argv[6]);
  if(std::string(argv[2])!="--floor"||!vec(input,p)||!(input>>extent)||!end(input)||!floorScene(scene,file,p,extent,error)){fail(error.empty()?"invalid floor arguments":error);return 4;}
 }
 RuntimePhysicsFacade facade;MapPhysicsManifest manifest;manifest.mapIndex=PreviewMap;manifest.assetMajor=file.major;manifest.assetMinor=file.minor;manifest.sceneHash=file.sceneHash;
 for(const auto& c:scene.cells)manifest.initialCellIds.push_back(c.id);
 if(!facade.ConfigureTestMap(PreviewMap,&error)||!facade.BeginActivation(manifest,file,scene,1,&error)||!facade.CommitInitialCells(1,&error)||!facade.GetReadyWorld()){fail(error);return 5;}
 const auto& world=*facade.GetReadyWorld();
 GroundCharacterController controller(world,PlayerCharacterProfile());const auto& p=controller.GetProfile();
 if(!controller.ValidateProfile(&error)){fail(error);return 6;}
 CharacterState state{};bool spawned=false;
 std::cout<<"PLAYTEST {\"ok\":true,\"ready\":true,\"engine\":\"M2PhysicsLib/Jolt\",\"radiusCm\":"<<p.radiusCm<<",\"heightCm\":"<<2*(p.cylinderHalfHeightCm+p.radiusCm)<<",\"temporaryFloor\":"<<(floor?"true":"false")<<"}"<<std::endl;
 for(std::string line;std::getline(std::cin,line);){
  if(line.size()>512){fail("command too long");continue;}
  std::istringstream s(line);std::string op;s>>op;
  if(op=="quit")break;
  if(op=="spawn"||op=="ray"){
   Vec3 root;
   if(op=="ray"){
    Vec3 origin,direction;if(!vec(s,origin)||!vec(s,direction)||!end(s)){fail("invalid ray");continue;}
    const auto hit=world.RayCast(origin,direction,QueryMask::Ground);
    if(!hit.hit){fail("no ground ray hit");continue;}root=hit.position;
   }else if(!vec(s,root)||!end(s)){fail("invalid spawn");continue;}
   CharacterState candidate{{root.x,root.y,root.z+p.cylinderHalfHeightCm+p.radiusCm+p.skinWidthCm},false,{0,0,1}};
   if(world.CapsuleOverlaps(candidate.positionCm,p.cylinderHalfHeightCm,p.radiusCm,QueryMask::Blocker)){fail("spawn overlaps blocker");continue;}
   const auto r=controller.Move(candidate,{});
   if(!r.state.grounded||world.CapsuleOverlaps(r.state.positionCm,p.cylinderHalfHeightCm,p.radiusCm,QueryMask::Blocker)){fail("spawn not on clear ground");continue;}
   state=r.state;spawned=true;reply(state,p,r);continue;
  }
  if(op=="move"){
   float vx,vy;if(!spawned){fail("spawn first");continue;}
   if(!(s>>vx>>vy)||!end(s)||!std::isfinite(vx)||!std::isfinite(vy)||std::hypot(vx,vy)>600.01f){fail("invalid velocity");continue;}
   const auto r=controller.SimulateVelocity(state,{vx,vy,0},0.05f);
   if(!r.state.grounded||!valid(r.state.positionCm)){fail("unsafe controller state");continue;}
   state=r.state;reply(state,p,r);continue;
  }
  if(op=="state"&&spawned){reply(state,p,{});continue;}
  fail("unknown command or not spawned");
 }
}
