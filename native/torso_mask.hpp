#pragma once

namespace torso_mask {
constexpr int side=256;
constexpr int max_run_values=150000;

inline json unavailable(std::string reason) {
 return {{"ready",false},{"eligible",false},{"reason",std::move(reason)}};
}

inline json capability(const fs::path& models, int control_port) {
 if (control_port<=1024 || control_port>=65536) return unavailable("관리 앱을 통해 이미지 API를 실행하세요");
 httplib::Client controller("127.0.0.1",control_port);
 controller.set_connection_timeout(1);
 controller.set_read_timeout(3);
 const auto response=controller.Get("/api/torso-hardware");
 if (!response || response->status!=200 || response->body.size()>2048)
  return unavailable("관리 앱에서 몸통 가림용 GPU를 확인하지 못했습니다");
 auto status=json::parse(response->body,nullptr,false);
 if (!status.is_object() || !status.contains("ready") || !status["ready"].is_boolean())
  return unavailable("관리 앱의 GPU 확인 응답이 올바르지 않습니다");
 if (status.value("eligible",false) && (!fs::is_regular_file(models/"encoder.onnx") ||
                                        !fs::is_regular_file(models/"decoder.onnx"))) {
  status["ready"]=false;
  status["reason"]="설치 관리 → 노출 가림에서 몸통 모델을 다운로드하세요";
 }
 return status;
}

inline bool valid(const json& value,int width,int height,int revision) {
 if (!value.is_object() || !value.contains("runs") || !value["runs"].is_array()) return false;
 if (value.value("version",0)!=1 || value.value("width",0)!=width ||
     value.value("height",0)!=height || value.value("detectorRevision",0)!=revision ||
     !value.contains("fallback") || !value["fallback"].is_boolean() ||
     !value.contains("review") || !value["review"].is_boolean()) return false;
 const auto& runs=value["runs"];
 if (runs.size()%3 || runs.size()>max_run_values) return false;
 for (size_t i=0;i<runs.size();i+=3) {
  if (!runs[i].is_number_integer() || !runs[i+1].is_number_integer() || !runs[i+2].is_number_integer())
   return false;
  const auto y=runs[i].get<int64_t>(), x0=runs[i+1].get<int64_t>(), x1=runs[i+2].get<int64_t>();
  if (y<0 || y>=height || x0<0 || x0>=x1 || x1>width) return false;
 }
 return true;
}

inline std::vector<Box> boxes(const json& guides,const char* key,int width,int height) {
 std::vector<Box> result;
 for (auto box:guides.value(key,std::vector<Box>{})) {
  box={std::clamp(box[0],0,width),std::clamp(box[1],0,height),
       std::clamp(box[2],0,width),std::clamp(box[3],0,height)};
  if (area(box)>0) result.push_back(box);
 }
 return result;
}

using Point=std::array<int,2>;
inline int64_t cross(Point a,Point b,Point p) {
 return int64_t(b[0]-a[0])*(p[1]-a[1])-int64_t(b[1]-a[1])*(p[0]-a[0]);
}
inline std::vector<Point> hull(std::vector<Point> points) {
 std::sort(points.begin(),points.end());
 points.erase(std::unique(points.begin(),points.end()),points.end());
 if (points.size()<3) return points;
 std::vector<Point> polygon;
 auto add=[&](Point p,size_t first) {
  while (polygon.size()>=first+2 && cross(polygon[polygon.size()-2],polygon.back(),p)<=0) polygon.pop_back();
  polygon.push_back(p);
 };
 for (Point p:points) add(p,0);
 const auto first=polygon.size()-1;
 for (auto p=points.rbegin()+1;p!=points.rend();++p) add(*p,first);
 polygon.pop_back();
 return polygon;
}

struct Prompt {
 Box bounds;
 std::vector<Point> polygon;
};
inline Prompt prompt(const std::vector<Box>& targets,int width,int height) {
 Box bounds=targets.front();
 for (const auto& b:targets) {
  bounds={std::min(bounds[0],b[0]),std::min(bounds[1],b[1]),std::max(bounds[2],b[2]),std::max(bounds[3],b[3])};
 }
 const int pad=int(std::round((targets.size()==1?.12:.18)*std::min(bounds[2]-bounds[0],bounds[3]-bounds[1])));
 std::vector<Point> vertices;
 for (const auto& b:targets) {
  for (int x:{std::max(0,b[0]-pad),std::min(width-1,b[2]-1+pad)})
   for (int y:{std::max(0,b[1]-pad),std::min(height-1,b[3]-1+pad)}) vertices.push_back({x,y});
 }
 return {{std::max(0,bounds[0]-pad),std::max(0,bounds[1]-pad),
          std::min(width-1,bounds[2]-1+pad),std::min(height-1,bounds[3]-1+pad)},hull(std::move(vertices))};
}

inline void fill_box(std::vector<uint8_t>& mask,int width,const Box& b) {
 for (int y=b[1];y<b[3];++y) std::fill(mask.begin()+size_t(y)*width+b[0],mask.begin()+size_t(y)*width+b[2],1);
}

inline float logit_at(const float* logits,int x,int y,int width,int height) {
 const float fx=std::clamp((x+.5f)*side/width-.5f,0.f,float(side-1));
 const float fy=std::clamp((y+.5f)*side/height-.5f,0.f,float(side-1));
 const int x0=int(fx),y0=int(fy),x1=std::min(x0+1,side-1),y1=std::min(y0+1,side-1);
 const float top=logits[y0*side+x0]+(fx-x0)*(logits[y0*side+x1]-logits[y0*side+x0]);
 const float bottom=logits[y1*side+x0]+(fx-x0)*(logits[y1*side+x1]-logits[y1*side+x0]);
 return top+(fy-y0)*(bottom-top);
}

inline bool apply_mask(const float* logits,const Prompt& range,const std::vector<Box>& targets,
                       const std::vector<uint8_t>& protected_pixels,std::vector<uint8_t>& mask,int width,int height) {
 std::vector<uint8_t> candidate(mask.size());
 const auto& polygon=range.polygon;
 for (int y=range.bounds[1];y<=range.bounds[3];++y) {
  for (int x=range.bounds[0];x<=range.bounds[2];++x) {
   const auto i=size_t(y)*width+x;
   if (protected_pixels[i]) continue;
   bool inside=true;
   for (size_t j=0;j<polygon.size();++j) {
    if (cross(polygon[j],polygon[(j+1)%polygon.size()],{x,y})<0) { inside=false; break; }
   }
   if (inside && logit_at(logits,x,y,width,height)>0.f) candidate[i]=1;
  }
 }
 for (const auto& box:targets) {
  int target=0,covered=0;
  for (int y=box[1];y<box[3];++y) for (int x=box[0];x<box[2];++x) {
   const auto i=size_t(y)*width+x;
   target+=!protected_pixels[i];
   covered+=candidate[i];
  }
  if (covered*100<65*target) return false;
 }
 // Preserve every pixel of the exposure guides, including parts that SAM trimmed.
 for (const auto& box:targets) fill_box(candidate,width,box);
 for (size_t i=0;i<mask.size();++i) if (!protected_pixels[i] && candidate[i]) mask[i]=1;
 return true;
}

inline json generate(const fs::path& models,const PageImage& image,const json& guides,int device,int threads) {
 const int width=image.width,height=image.height;
 require(size_t(width)*height<=12000000,"Image exceeds torso mask limit");
 json result={{"version",1},{"width",width},{"height",height},{"detectorRevision",guides.at("detectorRevision")},
              {"runs",json::array()},{"fallback",false},{"review",false}};
 const auto bodies=boxes(guides,"body",width,height);
 auto targets=boxes(guides,"chest",width,height);
 const auto groin=boxes(guides,"groin",width,height);
 targets.insert(targets.end(),groin.begin(),groin.end());
 if (targets.empty()) {result["review"]=true;return result;}
 std::map<int,std::vector<Box>> groups;
 for (size_t i=0;i<targets.size();++i) {
  int group=-int(i)-1, smallest=INT_MAX;
  for (size_t j=0;j<bodies.size();++j) {
   if (overlap(targets[i],bodies[j])*5>=area(targets[i])*4 && area(bodies[j])<smallest) {
    group=int(j);smallest=area(bodies[j]);
   }
  }
  groups[group].push_back(targets[i]);
 }
 auto env=private_ort_env("torso-sam");
 auto options=layout_options(threads,{"cuda",device});
 const char* features[]={"image_embed","high_res_0","high_res_1"};
 std::vector<Ort::Value> encoded;
 {
  Ort::Session encoder(env,(models/"encoder.onnx").c_str(),options);
  auto image_values=layout_input(image,false,false,1024);
  auto input=tensor(image_values,{1,3,1024,1024});
  const char* names[]={"image"};
  encoded=encoder.Run(Ort::RunOptions{nullptr},names,&input,1,features,3);
 }
 Ort::Session decoder(env,(models/"decoder.onnx").c_str(),options);
 const char* inputs[]={features[0],features[1],features[2],"point_coords","point_labels"};
 const char* outputs[]={"mask_logits","iou"};
 std::vector<uint8_t> mask(size_t(width)*height),protected_pixels(mask.size());
 for (const auto& box:boxes(guides,"faceGuards",width,height)) fill_box(protected_pixels,width,box);
 for (const auto& entry:groups) {
  const auto& group=entry.second;
  const auto range=prompt(group,width,height);
  if (range.polygon.size()<3) {result["fallback"]=result["review"]=true;continue;}
  std::vector<float> coords;
  auto add=[&](float x,float y){coords.push_back(x*1024/width);coords.push_back(y*1024/height);};
  add(range.bounds[0],range.bounds[1]);add(range.bounds[2],range.bounds[3]);
  std::vector<int64_t> labels={2,3};
  for (const auto& box:group) {add((box[0]+box[2])/2.f,(box[1]+box[3])/2.f);labels.push_back(1);}
  const auto count=int64_t(labels.size());
  // The encoder outputs remain alive for all prompts. The decoder receives CPU tensors.
  Ort::Value values[]={
   tensor(const_cast<float*>(encoded[0].GetTensorData<float>()),256*64*64,{1,256,64,64}),
   tensor(const_cast<float*>(encoded[1].GetTensorData<float>()),32*256*256,{1,32,256,256}),
   tensor(const_cast<float*>(encoded[2].GetTensorData<float>()),64*128*128,{1,64,128,128}),
   tensor(coords,{1,count,2}),tensor(labels,{1,count})
  };
  auto prediction=decoder.Run(Ort::RunOptions{nullptr},inputs,values,5,outputs,2);
  require(prediction[0].GetTensorTypeAndShapeInfo().GetElementCount()==4*side*side &&
          prediction[1].GetTensorTypeAndShapeInfo().GetElementCount()==4,"Unexpected SAM decoder output");
  const auto* logits=prediction[0].GetTensorData<float>();
  const auto* scores=prediction[1].GetTensorData<float>();
  std::array<int,3> order={1,2,3};
  auto score=[&](int i){return std::isfinite(scores[i])?scores[i]:-1.f;};
  std::stable_sort(order.begin(),order.end(),[&](int a,int b){return score(a)>score(b);});
  bool accepted=false;
  for (int i:order) {
   if (score(i)<.75f) break;
   if (apply_mask(logits+i*side*side,range,group,protected_pixels,mask,width,height)) {accepted=true;break;}
  }
  if (!accepted) result["fallback"]=result["review"]=true;
 }
 std::vector<int> runs;
 for (int y=0;y<height;++y) {
  for (int x=0;x<width;) {
   if (!mask[size_t(y)*width+x]) {++x;continue;}
   const int left=x++;
   while (x<width && mask[size_t(y)*width+x]) ++x;
   runs.insert(runs.end(),{y,left,x});
   if (runs.size()>max_run_values) {result["fallback"]=result["review"]=true;return result;}
  }
 }
 result["runs"]=std::move(runs);
 return result;
}
}
