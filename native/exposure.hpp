#pragma once
#include "outside_text.hpp"

namespace manga_cover {
inline constexpr int detector_revision=2;

struct Tags {
 float breasts,nipples,nude,topless,female,fullyNude,maleFocus;
 bool possible()const{return breasts>.16f && std::max({nipples,nude,topless})>.16f;}
 bool exposed()const{return breasts>.32f && (nipples>.24f || topless>.48f || (nude>.62f && fullyNude>.18f && female>.28f));}
};
inline Tags classify(Ort::Session& session,const PageImage& im){
 constexpr int side=448;
 const double scale=double(side)/std::max(im.width,im.height);
 const int w=std::max(1,int(std::round(im.width*scale))),h=std::max(1,int(std::round(im.height*scale)));
 const auto rgb=resize_rgb(im.rgb.data(),im.width,im.height,w,h);
 std::vector<float> input(side*side*3,255.f);
 for(int y=0;y<h;++y)for(int x=0;x<w;++x)for(int c=0;c<3;++c)
  input[((y+(side-h)/2)*side+x+(side-w)/2)*3+c]=rgb[(y*w+x)*3+2-c];
 auto data=tensor(input,{1,side,side,3});const char* ins[]={"input"},*outs[]={"output"};
 auto output=session.Run(Ort::RunOptions{nullptr},ins,&data,1,outs,1);
 require(output.front().GetTensorTypeAndShapeInfo().GetElementCount()==10861,"Wrong WD tagger output");
 // Zero-based rows of selected_tags.csv from the pinned SwinV2 v3 weights.
 const auto* t=output.front().GetTensorData<float>();
 return {t[7],t[48],t[94],t[509],std::max(t[4],t[19]),t[248],t[72]};
}
struct Candidate{float score;Box box;};
inline std::vector<Box> locate(Ort::Session& session,std::vector<float>& pixels,const PageImage& im,int64_t label,float floor){
 constexpr int side=800;
 // [CLS] followed by one BERT word, a period, and [SEP].
 std::vector<int64_t> ids={101,label,1012,102},types(4),attn(4,1),mask(side*side,1);
 Ort::Value input[]={tensor(pixels,{1,3,side,side}),tensor(ids,{1,4}),tensor(types,{1,4}),tensor(attn,{1,4}),tensor(mask,{1,side,side})};
 const char* names[]={"pixel_values","input_ids","token_type_ids","attention_mask","pixel_mask"},*outs[]={"logits","pred_boxes"};
 auto r=session.Run(Ort::RunOptions{nullptr},names,input,5,outs,2);
 require(r[0].GetTensorTypeAndShapeInfo().GetElementCount()==900*256 && r[1].GetTensorTypeAndShapeInfo().GetElementCount()==900*4,"Wrong grounding model output");
 const float* logits=r[0].GetTensorData<float>(),*boxes=r[1].GetTensorData<float>();
 std::vector<Candidate> found;
 for(int i=0;i<900;++i){
  float score=1.f/(1.f+std::exp(-logits[i*256+1]));if(!(score>=floor))continue;
  const auto* b=boxes+i*4;
  if(!std::all_of(b,b+4,[](float v){return std::isfinite(v)&&v>=0&&v<=1;}))continue;
  Box box={std::max(0,int((b[0]-b[2]/2)*im.width)),std::max(0,int((b[1]-b[3]/2)*im.height)),
   std::min(im.width,int((b[0]+b[2]/2)*im.width)+1),std::min(im.height,int((b[1]+b[3]/2)*im.height)+1)};
  if(area(box)>32)found.push_back({score,box});
 }
 std::stable_sort(found.begin(),found.end(),[](const auto& a,const auto& b){return a.score>b.score;});
 std::vector<Box> keep;
 for(const auto& candidate:found){
  const Box b=candidate.box;
  if(std::any_of(keep.begin(),keep.end(),[&](Box a){const auto both=overlap(a,b);return both>.48*(area(a)+area(b)-both)||(label==2711&&both>.9*area(b));}))continue;
  keep.push_back(b);if(keep.size()==48)break;
 }
 return keep;
}
inline json detect(const fs::path& models,const PageImage& im,int threads){
 auto env=private_ort_env("exposure");auto options=layout_options(threads);
 Ort::Session tagger(env,(models/"tagger.onnx").c_str(),options);
 json result={{"version",1},{"detectorRevision",detector_revision},{"width",im.width},{"height",im.height},{"body",json::array()},{"chest",json::array()}};
 bool possible=classify(tagger,im).possible();
 // Two overlapping strips preserve smaller panels on portrait and landscape pages.
 for(int half=0;!possible&&half<2;++half){
  Box strip={0,0,im.width,im.height};const int axis=im.height>=im.width?1:0,extent=strip[axis+2];
  if(half)strip[axis]=extent*2/5;else strip[axis+2]=std::max(1,extent*3/5);
  possible=classify(tagger,contrast_crop(im,strip,-1)).possible();
 }
 if(!possible)return result;
 Ort::Session detector(env,(models/"dino.onnx").c_str(),options);auto pixels=layout_input(im,false,false,800);
 const auto people=locate(detector,pixels,im,2711,.34f),chests=locate(detector,pixels,im,12682,.16f);
 std::vector<Box> exposed;
 for(const Box person:people){
  if(!classify(tagger,contrast_crop(im,person,-1)).exposed())continue;
  const int dx=(person[2]-person[0])/5,dy=(person[3]-person[1])/10;
  const Box middle={person[0]+dx,person[1]+dy,person[2]-dx,person[3]-dy};
  const auto center=classify(tagger,contrast_crop(im,middle,-1));
  if(center.maleFocus>.55f && center.breasts<.18f)continue;
  exposed.push_back(person);result["body"].push_back(person);
 }
 std::vector<Box> accepted;
 const auto matches_person=[](Box chest,Box body){
  return overlap(chest,body)>.75*area(chest)&&area(chest)<.42*area(body);
 };
 const auto accept_chest=[&](Box chest,bool matched){
  if(std::any_of(accepted.begin(),accepted.end(),[&](Box b){return overlap(b,chest)>.72*std::min(area(b),area(chest));}))return;
  const auto local=classify(tagger,contrast_crop(im,chest,-1));
  if(local.breasts<.38f||local.maleFocus>.55f||(local.nipples<.20f&&local.topless<.48f))return;
  accepted.push_back(chest);
  const int margin=std::max(2,std::min(chest[2]-chest[0],chest[3]-chest[1])/9);
  auto covered=expand_box(chest,margin,im.width,im.height);result["chest"].push_back(covered);
  if(!matched)result["body"].push_back(covered);
 };
 for(const Box chest:chests){
  const bool matched=std::any_of(exposed.begin(),exposed.end(),[&](Box body){return matches_person(chest,body);});
  if(matched||exposed.empty())accept_chest(chest,matched);
 }
 for(const Box person:exposed){
  if(std::any_of(accepted.begin(),accepted.end(),[&](Box chest){return matches_person(chest,person);}))continue;
  const int margin=std::max(2,std::min(person[2]-person[0],person[3]-person[1])/25);
  const Box bounds=expand_box(person,margin,im.width,im.height);
  const auto crop=contrast_crop(im,bounds,-1);
  auto crop_pixels=layout_input(crop,false,false,800);
  auto candidates=locate(detector,crop_pixels,crop,12682,.16f);
  // A cropped proposal can contain a better-scoring fragment of the same
  // chest. Give the complete proposal the first chance to pass verification.
  std::stable_sort(candidates.begin(),candidates.end(),[](Box a,Box b){return area(a)>area(b);});
  for(Box chest:candidates){
   chest[0]+=bounds[0];chest[2]+=bounds[0];
   chest[1]+=bounds[1];chest[3]+=bounds[1];
   if(matches_person(chest,person))accept_chest(chest,true);
  }
 }
 return result;
}
}
