// Included by Gr2Converter.cpp after the shared validation helpers.
// M2RIG 1 is an internal interchange, not a game asset format.
struct RigWeight {
    std::array<granny_uint8,4> weights{},indices{};
};
struct RigKey { float time; std::array<float,3> pos; std::array<float,4> rot; std::array<float,9> scale; };
struct RigClip {
    std::string name;float duration=0;
    std::vector<std::vector<RigKey>> keys;
    std::vector<granny_transform_track> tracks;
    granny_track_group group{};granny_track_group* groupRef=nullptr;
    granny_animation animation{};
};
#pragma pack(push,4)
struct RigPlatformData {
    granny_int32 version=0,sourceBone=-1,clip=0,staticTriangles=0,movingTriangles=0,collisionFlags=0;
    granny_real32 duration=0;
    const char* keys=nullptr;
};
#pragma pack(pop)
static_assert(sizeof(RigPlatformData)==28+sizeof(const char*),"platform variant layout");
static granny_data_type_definition RigPlatformType[]={
    {GrannyInt32Member,"M2PlatformVersion"},{GrannyInt32Member,"M2PlatformBone"},{GrannyInt32Member,"M2PlatformClip"},
    {GrannyInt32Member,"M2PlatformStaticTriangles"},{GrannyInt32Member,"M2PlatformMovingTriangles"},{GrannyInt32Member,"M2PlatformCollisionFlags"},
    {GrannyReal32Member,"M2PlatformDuration"},{GrannyStringMember,"M2PlatformTranslationKeys"},{GrannyEndMember}
};
struct Rig {
    std::vector<std::string> names;
    std::vector<V3> pivots;
    std::vector<granny_bone> bones;
    std::vector<RigWeight> weights;
    std::vector<RigClip> clips;
    std::vector<granny_animation*> animations;
    std::vector<granny_track_group*> groups;
    std::vector<std::unique_ptr<granny_curve2,decltype(&GrannyFreeCurve)>> curves;
    RigPlatformData platform;
    std::vector<std::array<float,4>> platformKeys;
    std::string platformPayload;
    unsigned protocol=1;
    static constexpr size_t MaxKeys=2000000;
    explicit Rig(const fs::path& path) {
        auto f=input(path);f.imbue(std::locale::classic());
        std::string magic;unsigned version=0,n=0,v=0,a=0;
        require(bool(f>>magic>>version>>n>>v>>a)&&magic=="M2RIG"&&(version==1||version==2||version==3)&&n>=1&&n<=255&&v>=1&&v<=1000000&&a>=1&&a<=128,"invalid rig header");
        protocol=version;
        names.resize(n+1);pivots.resize(n+1);bones.resize(n+1);weights.resize(v);clips.resize(a);
        names[0]=RootName;
        for(unsigned i=1;i<=n;++i){
            auto digits=std::to_string(i-1);names[i]="M2Bone_"+std::string(3-digits.size(),'0')+digits;
            int parent=-1;require(bool(f>>parent)&&parent>=0&&parent<int(i),"invalid rig parent");
            bones[i].ParentIndex=parent;for(float& x:pivots[i])x=number(f);
        }
        bones[0].ParentIndex=GrannyNoParentBone;
        const float identityQ[]={0,0,0,1},identityS[]={1,0,0,0,1,0,0,0,1};
        for(unsigned i=0;i<=n;++i){
            auto& b=bones[i];b.Name=names[i].c_str();
            V3 local=pivots[i];if(i)for(unsigned j=0;j<3;++j)local[j]-=pivots[b.ParentIndex][j];
            GrannySetTransformWithIdentityCheck(&b.LocalTransform,local.data(),identityQ,identityS);
            for(unsigned j=0;j<4;++j)b.InverseWorld4x4[j][j]=1;
            for(unsigned j=0;j<3;++j)b.InverseWorld4x4[3][j]=-pivots[i][j];
        }
        for(auto& w:weights){
            unsigned total=0;
            for(auto& x:w.weights){unsigned val=0;require(bool(f>>val)&&val<=255,"invalid rig weight");x=granny_uint8(val);total+=val;}
            require(total==255,"rig weights do not sum to 255");
            for(auto& x:w.indices){unsigned val=0;require(bool(f>>val)&&val<=n,"invalid rig vertex bone index");x=granny_uint8(val);}
        }
        size_t keyBudget=0;
        for(auto& clip:clips){
            require(bool(f>>clip.name>>clip.duration)&&clip.name.size()<=64&&clip.name.find_first_not_of("M2_0123456789-")==std::string::npos&&std::isfinite(clip.duration)&&clip.duration>0&&clip.duration<=600,"invalid rig clip");
            clip.keys.resize(n);
            for(auto& keys:clip.keys){
                unsigned k=0;require(bool(f>>k)&&k>=2&&k<=MaxKeys-keyBudget,"invalid rig key count");keyBudget+=k;keys.resize(k);
                for(unsigned j=0;j<k;++j){
                    auto& x=keys[j];x.time=number(f);
                    require(x.time>=0&&x.time<=clip.duration&&(!j||x.time>keys[j-1].time),"invalid rig key time");
                    for(float& val:x.pos)val=number(f);
                    for(float& val:x.rot)val=number(f);
                    for(float& val:x.scale)val=number(f);
                    double norm=0;for(float val:x.rot)norm+=val*double(val);
                    require(std::abs(norm-1)<.001,"invalid rig quaternion");
                }
                require(keys.front().time==0&&keys.back().time==clip.duration,"rig clip endpoints missing");
            }
        }
        if(version==2){
            unsigned keyCount=0;std::string tag;
            require(bool(f>>tag>>platform.version>>platform.sourceBone>>platform.duration>>platform.staticTriangles>>platform.movingTriangles>>platform.collisionFlags>>keyCount)&&tag=="M2PLATFORM"&&platform.version==1,"invalid platform record");
            require(platform.sourceBone>=0&&platform.sourceBone<int(n)&&platform.duration==clips[0].duration&&platform.staticTriangles>=0&&platform.staticTriangles<=1000000&&platform.movingTriangles>0&&platform.movingTriangles<=1000000-platform.staticTriangles,"invalid platform counts");
            require(platform.collisionFlags==0||platform.collisionFlags==(platform.staticTriangles?3:2),"invalid platform collision file flags");
            require(keyCount>=2&&keyCount<=20000,"invalid platform key count");
            platformKeys.resize(keyCount);
            bool moving=false;
            std::ostringstream payload;payload.imbue(std::locale::classic());payload.precision(std::numeric_limits<float>::max_digits10);payload<<keyCount;
            for(size_t i=0;i<platformKeys.size();++i){
                auto& key=platformKeys[i];
                for(float& x:key)x=number(f);
                require(key[0]>=0&&key[0]<=platform.duration&&(!i||key[0]>platformKeys[i-1][0]),"invalid platform key time");
                for(unsigned j=1;j<4;++j){
                    require(std::abs(key[j])<=1.e8f,"invalid platform translation");
                    if(std::abs(key[j])>.0001f)moving=true;
                    if(!i||i+1==platformKeys.size())require(std::abs(key[j])<=.0001f,"platform loop does not return to bind pose");
                }
                for(float x:key)payload<<' '<<x;
            }
            require(moving&&platformKeys.front()[0]==0&&platformKeys.back()[0]==platform.duration,"invalid platform endpoints");
            platformPayload=payload.str();platform.keys=platformPayload.c_str();
        }
        std::string trailing;require(!(f>>trailing),"unexpected rig data");
    }
    template<size_t N> granny_curve2 curve(const std::vector<RigKey>& keys,std::array<float,N> RigKey::* field){
        std::vector<float> times,values;times.reserve(keys.size());values.reserve(keys.size()*N);
        for(const auto& k:keys){times.push_back(k.time);const auto& a=k.*field;values.insert(values.end(),a.begin(),a.end());}
        auto* builder=GrannyBeginCurve(GrannyCurveDataDaK32fC32fType,1,count(N),count(keys.size()));
        require(builder!=nullptr,"GrannyBeginCurve failed");
        GrannyPushCurveKnotArray(builder,times.data());GrannyPushCurveControlArray(builder,values.data());
        auto* p=GrannyEndCurve(builder);require(p!=nullptr,"GrannyEndCurve failed");
        curves.emplace_back(p,GrannyFreeCurve);
        require(GrannyCurveFormatIsInitializedCorrectly(p,true),"invalid created Granny curve");
        return *p;
    }
    void buildAnimations(const std::string& modelName){
        for(auto& clip:clips){
            clip.tracks.resize(clip.keys.size());
            for(size_t j=0;j<clip.keys.size();++j){
                auto& track=clip.tracks[j];track.Name=names[j+1].c_str();
                track.PositionCurve=curve(clip.keys[j],&RigKey::pos);
                track.OrientationCurve=curve(clip.keys[j],&RigKey::rot);
                track.ScaleShearCurve=curve(clip.keys[j],&RigKey::scale);
            }
            clip.group.Name=modelName.c_str();
            clip.group.TransformTrackCount=count(clip.tracks.size());clip.group.TransformTracks=clip.tracks.data();
            GrannyMakeIdentity(&clip.group.InitialPlacement);GrannyResortTrackGroup(&clip.group);
            clip.groupRef=&clip.group;
            clip.animation.Name=clip.name.c_str();clip.animation.Duration=clip.duration;
            clip.animation.TimeStep=1.f/30;clip.animation.Oversampling=1;
            clip.animation.TrackGroupCount=1;clip.animation.TrackGroups=&clip.groupRef;
            // Do not infer loop semantics from an M2 ID. The caller chooses.
            clip.animation.DefaultLoopCount=1;clip.animation.Flags=GrannyAnimationDefaultLoopCountValid;
            groups.push_back(&clip.group);animations.push_back(&clip.animation);
        }
    }
    template<size_t N> void verifyCurve(const granny_curve2& curve,const std::vector<RigKey>& keys,std::array<float,N> RigKey::*field)const{
        require(GrannyCurveFormatIsInitializedCorrectly(&curve,true)&&GrannyCurveIsTypeDaK32fC32f(&curve)&&GrannyCurveGetDimension(&curve)==count(N)&&GrannyCurveGetDegree(&curve)==1,"native rig curve format mismatch");
        auto* data=GrannyCurveGetContentsOfDaK32fC32f(&curve);
        require(data&&data->KnotCount==count(keys.size())&&data->ControlCount==count(keys.size()*N)&&data->Knots&&data->Controls,"native rig curve count mismatch");
        for(size_t i=0;i<keys.size();++i){
            require(data->Knots[i]==keys[i].time,"native rig knot mismatch");
            for(size_t j=0;j<N;++j)require(data->Controls[i*N+j]==(keys[i].*field)[j],"native rig key mismatch");
        }
    }
    // Exercise the same native mesh-deformer path as the client. Check the
    // rest composite for every bone, and compare weighted positions against
    // the SDK composite matrices at a nonzero animation time.
    void verifySkinning(const granny_skeleton* skeleton, const granny_mesh* mesh, granny_local_pose* local, bool rest) const {
        std::unique_ptr<granny_world_pose,decltype(&GrannyFreeWorldPose)> world(GrannyNewWorldPose(count(bones.size())),GrannyFreeWorldPose);
        require(bool(world),"native skin world pose failed");
        if(rest)GrannyBuildRestLocalPose(skeleton,0,count(bones.size()),local);
        GrannyBuildWorldPose(skeleton,0,count(bones.size()),local,nullptr,world.get());
        const auto* composite=GrannyGetWorldPoseComposite4x4Array(world.get());
        require(composite!=nullptr,"native composite matrices missing");
        for(size_t i=0;i<bones.size();++i){
            const auto* p=GrannyGetWorldPoseComposite4x4(world.get(),count(i));
            require(p!=nullptr,"native composite bone missing");
            for(unsigned k=0;k<16;++k){
                require(std::isfinite(p[k]),"native nonfinite composite");
                if(rest)require(std::abs(p[k]-(k%5==0?1.f:0.f))<.01f,"native rest composite not identity");
            }
        }
        std::unique_ptr<granny_mesh_binding,decltype(&GrannyFreeMeshBinding)> binding(GrannyNewMeshBinding(mesh,skeleton,skeleton),GrannyFreeMeshBinding);
        std::unique_ptr<granny_mesh_deformer,decltype(&GrannyFreeMeshDeformer)> deformer(
            GrannyNewMeshDeformer(GrannyPWNT3432VertexType,GrannyPNT332VertexType,GrannyDeformPositionNormal,GrannyDontAllowUncopiedTail),GrannyFreeMeshDeformer);
        require(bool(binding)&&bool(deformer),"native skin binding/deformer creation failed");
        const auto* mapping=GrannyGetMeshBindingToBoneIndices(binding.get());
        require(mapping&&GrannyGetMeshBindingBoneCount(binding.get())==count(bones.size()),"native skin matrix map mismatch");
        const auto n=GrannyGetMeshVertexCount(mesh);
        require(n>0,"native empty weighted mesh");
        std::vector<granny_pwnt3432_vertex> source(n);
        std::vector<granny_pnt332_vertex> dest(n);
        GrannyCopyMeshVertices(mesh,GrannyPWNT3432VertexType,source.data());
        GrannyDeformVertices(deformer.get(),mapping,reinterpret_cast<const float*>(composite),n,source.data(),dest.data());
        for(size_t i=0;i<source.size();++i){
            const auto& v=source[i];double expected[3]{};
            for(unsigned j=0;j<4;++j){
                if(!v.BoneWeights[j])continue;
                require(v.BoneIndices[j]<bones.size(),"native vertex binding out of range");
                const auto index=mapping[v.BoneIndices[j]];
                require(index>=0&&index<count(bones.size()),"native mapped bone out of range");
                const auto* p=GrannyGetWorldPoseComposite4x4(world.get(),index);
                const double w=double(v.BoneWeights[j])/255.0;
                for(unsigned k=0;k<3;++k)expected[k]+=w*(double(v.Position[0])*p[k]+double(v.Position[1])*p[4+k]+double(v.Position[2])*p[8+k]+p[12+k]);
            }
            for(unsigned k=0;k<3;++k)require(std::isfinite(dest[i].Position[k])&&std::abs(dest[i].Position[k]-expected[k])<.05+std::abs(expected[k])*.0001,"native skinned position mismatch");
        }
    }
    void verifyPlatform(granny_file_info* got,granny_model_instance* instance)const{
        if(!platform.version)return;
        const auto& ext=got->Models[0]->ExtendedData;
        require(ext.Type&&ext.Object,"native platform metadata missing");
        RigPlatformData actual{};
        GrannyConvertSingleObject(ext.Type,ext.Object,RigPlatformType,&actual,nullptr);
        require(actual.version==platform.version&&actual.sourceBone==platform.sourceBone&&actual.clip==0&&actual.staticTriangles==platform.staticTriangles&&actual.movingTriangles==platform.movingTriangles&&actual.collisionFlags==platform.collisionFlags&&actual.duration==platform.duration&&actual.keys&&platformPayload==actual.keys,"native platform variant mismatch");
        auto* skeleton=got->Models[0]->Skeleton;auto* animation=got->Animations[0];
        GrannySetModelClock(instance,0);
        std::unique_ptr<granny_control,decltype(&GrannyFreeControl)> control(GrannyPlayControlledAnimation(0,animation,instance),GrannyFreeControl);
        std::unique_ptr<granny_local_pose,decltype(&GrannyFreeLocalPose)> local(GrannyNewLocalPose(count(bones.size())),GrannyFreeLocalPose);
        std::unique_ptr<granny_world_pose,decltype(&GrannyFreeWorldPose)> world(GrannyNewWorldPose(count(bones.size())),GrannyFreeWorldPose);
        require(bool(control)&&bool(local)&&bool(world),"native platform pose allocation failed");
        GrannySetControlLoopCount(control.get(),0);GrannySetControlEaseIn(control.get(),false);GrannySetControlEaseOut(control.get(),false);
        // Verify every knot for the common short platform loop, and a
        // bounded deterministic sample for very large global sequences.
        std::vector<size_t> sampleIndices;
        size_t furthest=0;
        auto length=[](const auto& k){return std::hypot(k[1],k[2],k[3]);};
        for(size_t i=0;i<platformKeys.size();++i)if(length(platformKeys[i])>length(platformKeys[furthest]))furthest=i;
        for(size_t i=0;i<platformKeys.size();i+=std::max(size_t(1),platformKeys.size()/128))sampleIndices.push_back(i);
        sampleIndices.push_back(furthest);sampleIndices.push_back(platformKeys.size()-1);
        for(size_t i:sampleIndices){
            const auto& key=platformKeys[i];const float phase=key[0]==platform.duration?0:key[0];
            GrannySetControlRawLocalClock(control.get(),phase);
            require(GrannySampleSingleModelAnimation(instance,control.get(),0,count(bones.size()),local.get()),"native platform sample failed");
            GrannyBuildWorldPose(skeleton,0,count(bones.size()),local.get(),nullptr,world.get());
            const float* delta=GrannyGetWorldPoseComposite4x4(world.get(),platform.sourceBone+1);
            require(delta!=nullptr,"native platform composite missing");
            for(unsigned k=0;k<12;++k)require(std::isfinite(delta[k])&&std::abs(delta[k]-(k%5==0?1.f:0.f))<.001f,"native platform composite is not translation-only");
            for(unsigned k=0;k<3;++k)require(std::isfinite(delta[12+k])&&std::abs(delta[12+k]-key[k+1])<.02f+std::abs(key[k+1])*.00001f,"native platform translation disagrees with collision manifest");
        }
    }
    void verify(granny_file_info* got,granny_model_instance* instance)const{
        const auto* skeleton=got->Models[0]->Skeleton;
        require(skeleton->BoneCount==count(bones.size())&&got->AnimationCount==count(clips.size())&&got->TrackGroupCount==count(clips.size())&&got->Animations&&got->TrackGroups,"native rig root count mismatch");
        for(size_t i=0;i<bones.size();++i){
            const auto& b=skeleton->Bones[i];require(b.Name&&names[i]==b.Name&&b.ParentIndex==bones[i].ParentIndex,"native bone hierarchy mismatch");
            for(int j=0;j<3;++j)require(b.LocalTransform.Position[j]==bones[i].LocalTransform.Position[j]&&b.InverseWorld4x4[3][j]==-pivots[i][j],"native bind pose mismatch");
        }
        require(got->MeshCount>0&&got->Meshes,"native rig meshes missing");
        const granny_mesh* weighted=nullptr;
        for(int i=0;i<got->MeshCount;++i)if(got->Meshes[i]&&!GrannyMeshIsRigid(got->Meshes[i])){weighted=got->Meshes[i];break;}
        require(weighted!=nullptr,"native weighted mesh missing");
        {
            std::unique_ptr<granny_local_pose,decltype(&GrannyFreeLocalPose)> rest(GrannyNewLocalPose(count(bones.size())),GrannyFreeLocalPose);
            require(bool(rest),"native rest pose creation failed");
            verifySkinning(skeleton,weighted,rest.get(),true);
        }
        for(size_t i=0;i<clips.size();++i){
            const auto& expected=clips[i];auto* a=got->Animations[i];
            require(a&&a->Name&&expected.name==a->Name&&a->Duration==expected.duration&&a->TrackGroupCount==1&&a->TrackGroups&&a->TrackGroups[0],"native animation mismatch");
            auto* g=a->TrackGroups[0];require(g->TransformTrackCount==count(expected.keys.size()),"native animation track count mismatch");
            granny_int32x gi=-1;require(GrannyFindTrackGroupForModel(a,got->Models[0]->Name,&gi)&&gi==0,"native animation/model binding mismatch");
            for(size_t j=0;j<expected.keys.size();++j){
                granny_int32x index=-1;require(GrannyFindTrackByName(g,names[j+1].c_str(),&index)&&index>=0&&index<g->TransformTrackCount,"native animation bone missing");
                const auto& track=g->TransformTracks[index];verifyCurve(track.PositionCurve,expected.keys[j],&RigKey::pos);
                verifyCurve(track.OrientationCurve,expected.keys[j],&RigKey::rot);verifyCurve(track.ScaleShearCurve,expected.keys[j],&RigKey::scale);
            }
            // Exercise the real SDK's controlled-animation binding and sample,
            // not just the serialized arrays. Validate initial local positions.
            GrannySetModelClock(instance,0);
            std::unique_ptr<granny_control,decltype(&GrannyFreeControl)> control(GrannyPlayControlledAnimation(0,a,instance),GrannyFreeControl);
            require(bool(control),"native animation control failed");
            GrannySetControlLoopCount(control.get(),1);GrannySetControlEaseIn(control.get(),false);GrannySetControlEaseOut(control.get(),false);
            std::unique_ptr<granny_local_pose,decltype(&GrannyFreeLocalPose)> pose(GrannyNewLocalPose(count(bones.size())),GrannyFreeLocalPose);
            require(bool(pose)&&GrannySampleSingleModelAnimation(instance,control.get(),0,count(bones.size()),pose.get()),"native animation sample failed");
            const auto checkPose=[&](float time){
                for(size_t j=0;j<expected.keys.size();++j){
                    const auto* t=GrannyGetLocalPoseTransform(pose.get(),count(j+1));require(t!=nullptr,"native sample bone missing");
                    const auto& keys=expected.keys[j];
                    auto next=std::upper_bound(keys.begin(),keys.end(),time,[](float x,const RigKey& k){return x<k.time;});
                    const auto& lo=next==keys.begin()?keys.front():*(next-1);
                    const auto& hi=next==keys.end()?keys.back():*next;
                    const float f=hi.time>lo.time?(time-lo.time)/(hi.time-lo.time):0.f;
                    for(unsigned k=0;k<3;++k){
                        const float value=lo.pos[k]+(hi.pos[k]-lo.pos[k])*f;
                        require(std::isfinite(t->Position[k])&&std::abs(t->Position[k]-value)<.01f+std::abs(value)*.00001f,"native sampled position mismatch");
                    }
                    double dot=0,norm=0;
                    for(unsigned k=0;k<4;++k){const float q=lo.rot[k]+(hi.rot[k]-lo.rot[k])*f;dot+=t->Orientation[k]*double(q);norm+=q*double(q);}
                    require(std::isfinite(dot)&&norm>0&&std::abs(dot)/std::sqrt(norm)>.998,"native sampled orientation mismatch");
                    for(unsigned k=0;k<9;++k){const float value=lo.scale[k]+(hi.scale[k]-lo.scale[k])*f;const float actual=t->ScaleShear[k/3][k%3];require(std::isfinite(actual)&&std::abs(actual-value)<.001f+std::abs(value)*.00001f,"native sampled scale mismatch");}
                }
            };
            checkPose(0);
            const float middle=a->Duration*.5f;
            GrannySetControlRawLocalClock(control.get(),middle);
            require(GrannySampleSingleModelAnimation(instance,control.get(),0,count(bones.size()),pose.get()),"native animation midpoint sample failed");
            checkPose(middle);
            if(i==0)verifySkinning(skeleton,weighted,pose.get(),false);
        }
    }
};
