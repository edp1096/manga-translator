#pragma once
#include "outside_text.hpp"

namespace manga_cover {
inline constexpr int detector_revision=4;

struct Tags {
 float breasts,nipples,nude,topless,female,fullyNude,maleFocus;
 float femaleGenitals,maleGenitals,pubicHair,groin,bottomless;
 float genital()const{return std::max(femaleGenitals,maleGenitals);}
 bool possible_groin()const{return genital()>.14f||pubicHair>.20f||bottomless>.29f||(groin>.20f&&std::max(nude,fullyNude)>.26f);}
 bool exposed_groin()const{return genital()>.29f||(pubicHair>.29f&&std::max({groin,nude,bottomless})>.24f)||(bottomless>.56f&&groin>.30f);}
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
 return {t[7],t[48],t[94],t[509],std::max(t[4],t[19]),t[248],t[72],t[124],std::max(t[113],t[465]),std::max(t[298],t[450]),std::max(t[264],t[2801]),t[400]};
}
struct Candidate{float score;Box box;};
inline std::vector<Box> locate(Ort::Session& session,std::vector<float>& pixels,const PageImage& im,std::initializer_list<int64_t> labels,float floor){
 constexpr int side=800;
 // A period separates independent grounding terms in the pinned tokenizer.
 std::vector<int64_t> ids{101};
 for(const auto word:labels){ids.push_back(word);ids.push_back(1012);}
 ids.push_back(102);
 const auto length=static_cast<int64_t>(ids.size());
 std::vector<int64_t> types(length),attn(length,1),mask(side*side,1);
 Ort::Value input[]={tensor(pixels,{1,3,side,side}),tensor(ids,{1,length}),tensor(types,{1,length}),tensor(attn,{1,length}),tensor(mask,{1,side,side})};
 const char* names[]={"pixel_values","input_ids","token_type_ids","attention_mask","pixel_mask"},*outs[]={"logits","pred_boxes"};
 auto r=session.Run(Ort::RunOptions{nullptr},names,input,5,outs,2);
 require(r[0].GetTensorTypeAndShapeInfo().GetElementCount()==900*256 && r[1].GetTensorTypeAndShapeInfo().GetElementCount()==900*4,"Wrong grounding model output");
 const float* logits=r[0].GetTensorData<float>(),*boxes=r[1].GetTensorData<float>();
 std::vector<Candidate> found;
 for(int i=0;i<900;++i){
  float logit=-INFINITY;
  for(size_t term=0;term<labels.size();++term)logit=std::max(logit,logits[i*256+1+term*2]);
  const float score=1.f/(1.f+std::exp(-logit));if(!(score>=floor))continue;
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
  if(std::any_of(keep.begin(),keep.end(),[&](Box a){const auto both=overlap(a,b);return both>.48*(area(a)+area(b)-both)||(labels.size()==1&&*labels.begin()==2711&&both>.9*area(b));}))continue;
  keep.push_back(b);if(keep.size()==48)break;
 }
 return keep;
}
inline json detect(const fs::path& models,const PageImage& im,int threads){
 auto env=private_ort_env("exposure");auto options=layout_options(threads);
 Ort::Session tagger(env,(models/"tagger.onnx").c_str(),options);
 json result={{"version",1},{"detectorRevision",detector_revision},{"width",im.width},{"height",im.height},{"body",json::array()},{"chest",json::array()},{"groin",json::array()}};
 const auto page_tags=classify(tagger,im);
 bool chest_possible=page_tags.possible(),groin_possible=page_tags.possible_groin();
 std::optional<Box> groin_strip;
 float strip_strength=0.f;
 // Two overlapping strips preserve smaller panels on portrait and landscape pages.
 for(int half=0;(!chest_possible||!groin_possible)&&half<2;++half){
  Box strip={0,0,im.width,im.height};const int axis=im.height>=im.width?1:0,extent=strip[axis+2];
  if(half)strip[axis]=extent*2/5;else strip[axis+2]=std::max(1,extent*3/5);
  const auto tags=classify(tagger,contrast_crop(im,strip,-1));
  chest_possible=chest_possible||tags.possible();
  groin_possible=groin_possible||tags.possible_groin();
  const float strength=std::max(tags.genital(),tags.pubicHair);
  if(tags.exposed_groin()&&strength>strip_strength){groin_strip=strip;strip_strength=strength;}
 }
 if(!chest_possible&&!groin_possible)return result;
 Ort::Session detector(env,(models/"dino.onnx").c_str(),options);auto pixels=layout_input(im,false,false,800);
 const auto people=locate(detector,pixels,im,{2711},.34f);
 if(chest_possible){
  const auto chests=locate(detector,pixels,im,{12682,7388},.16f);
  std::vector<Box> exposed;
  for(const Box person:people){
   if(!classify(tagger,contrast_crop(im,person,-1)).exposed())continue;
   const int dx=(person[2]-person[0])/5,dy=(person[3]-person[1])/10;
   const Box middle={person[0]+dx,person[1]+dy,person[2]-dx,person[3]-dy};
   const auto center=classify(tagger,contrast_crop(im,middle,-1));
   if(center.maleFocus>.55f && center.breasts<.18f)continue;
   exposed.push_back(person);result["body"].push_back(person);
  }
  std::vector<Box> accepted,unmatched;
  const auto matches_person=[](Box chest,Box body){
   return overlap(chest,body)>.75*area(chest)&&area(chest)<.70*area(body);
  };
  const auto accept_chest=[&](Box chest,bool matched){
   if(std::any_of(people.begin(),people.end(),[&](Box person){
     return overlap(chest,person)>.70*std::min(area(chest),area(person))&&area(chest)>.78*area(person);
   }))return;
   if(std::any_of(accepted.begin(),accepted.end(),[&](Box b){return overlap(b,chest)>.75*std::min(area(b),area(chest));}))return;
   const auto local=classify(tagger,contrast_crop(im,chest,-1));
   if(local.breasts<.38f||local.maleFocus>.55f||(local.nipples<.20f&&local.topless<.48f))return;
   // A close-up frequently has no full person detection. Require stronger
   // local evidence, without rejecting the panel because another person was found.
   if(!matched&&!exposed.empty()&&local.nipples<.54f&&local.topless<.67f)return;
   accepted.push_back(chest);
   if(!matched)unmatched.push_back(chest);
  };
  for(const Box chest:chests){
   const bool matched=std::any_of(exposed.begin(),exposed.end(),[&](Box body){return matches_person(chest,body);});
   accept_chest(chest,matched);
  }
  for(const Box person:exposed){
   if(std::any_of(accepted.begin(),accepted.end(),[&](Box chest){return matches_person(chest,person);}))continue;
   const int margin=std::max(2,std::min(person[2]-person[0],person[3]-person[1])/25);
   const Box bounds=expand_box(person,margin,im.width,im.height);
   const auto crop=contrast_crop(im,bounds,-1);
   auto crop_pixels=layout_input(crop,false,false,800);
   auto candidates=locate(detector,crop_pixels,crop,{12682},.16f);
   // A cropped proposal can contain a better-scoring fragment of the same
   // chest. Give the complete proposal the first chance to pass verification.
   std::stable_sort(candidates.begin(),candidates.end(),[](Box a,Box b){return area(a)>area(b);});
   for(Box chest:candidates){
    chest[0]+=bounds[0];chest[2]+=bounds[0];
    chest[1]+=bounds[1];chest[3]+=bounds[1];
    if(matches_person(chest,person))accept_chest(chest,true);
   }
  }
  // Adjacent proposals from the same visible subject should produce one
  // garment. A central overlap and a shared person are both needed.
  const auto same_person=[&](Box a,Box b){
   return std::any_of(people.begin(),people.end(),[&](Box person){
    return overlap(a,person)>.72*area(a)&&overlap(b,person)>.72*area(b);
   });
  };
  std::vector<Box> unique;
  for(const Box box:accepted){
   auto existing=std::find_if(unique.begin(),unique.end(),[&](Box prev){
    return overlap(prev,box)>.30*std::min(area(prev),area(box))&&same_person(prev,box);
   });
   if(existing==unique.end())unique.push_back(box);
   else *existing={std::min((*existing)[0],box[0]),std::min((*existing)[1],box[1]),std::max((*existing)[2],box[2]),std::max((*existing)[3],box[3])};
  }
  std::vector<Box> faces;
  if(!unique.empty()){
   for(const Box face:locate(detector,pixels,im,{2227},.20f)){
    const bool crosses=std::any_of(unique.begin(),unique.end(),[&](Box chest){
     const auto shared=overlap(face,chest);
     return face[1]<chest[1] && face[1]+face[3]<chest[1]+chest[3] && shared>.15*std::min(area(face),area(chest));
    });
    if(!crosses)continue;
    const auto local=classify(tagger,contrast_crop(im,face,-1));
    if(local.nipples<.24f&&local.genital()<.18f)faces.push_back(face);
   }
  }
  for(const Box original:unique){
   Box chest=original;
   for(const Box face:faces){
    if(overlap(chest,face)<.15*std::min(area(face),area(chest))||face[1]>=chest[1])continue;
    const Box below={chest[0],std::min(chest[3],face[3]),chest[2],chest[3]};
    if(area(below)<.30*area(chest))continue;
    // Shrink only if the remaining source still verifies as exposed. Otherwise
    // retain its coverage and let the renderer preserve the overlapping face.
    const auto local=classify(tagger,contrast_crop(im,below,-1));
    if(local.breasts>.30f&&(local.nipples>.31f||local.topless>.56f))chest=below;
   }
   const int margin=std::max(2,std::min(chest[2]-chest[0],chest[3]-chest[1])/12);
   result["chest"].push_back(expand_box(chest,margin,im.width,im.height));
  }
  if(!faces.empty())result["faceGuards"]=faces;
  for(const Box chest:unmatched){
   auto& body=result["body"];
   if(std::none_of(body.begin(),body.end(),[&](const json& box){return overlap(box.get<Box>(),chest)>.79*area(chest);}))
    body.push_back(expand_box(chest,std::max(2,std::min(chest[2]-chest[0],chest[3]-chest[1])/12),im.width,im.height));
  }
 }
 if(groin_possible){
  const auto& chests=result["chest"];
  const auto looks_like_person=[&](Box candidate){
   return std::any_of(people.begin(),people.end(),[&](Box person){
    const auto shared=overlap(person,candidate);
    return shared>.68*std::min(area(person),area(candidate))&&area(candidate)>.34*area(person);
   });
  };
  const auto overlaps_chest=[&](Box candidate){
   return std::any_of(chests.begin(),chests.end(),[&](const json& detection){
    const Box chest=detection.get<Box>();
    return overlap(chest,candidate)>.45*std::min(area(chest),area(candidate));
   });
  };
  std::vector<Box> accepted;
  const auto keep=[&](Box candidate){
   if(looks_like_person(candidate)||overlaps_chest(candidate))return;
   if(std::any_of(accepted.begin(),accepted.end(),[&](Box b){return overlap(b,candidate)>.72*std::min(area(b),area(candidate));}))return;
   const auto local=classify(tagger,contrast_crop(im,candidate,-1));
   if(!local.exposed_groin())return;
   const int margin=std::max(2,std::min(candidate[2]-candidate[0],candidate[3]-candidate[1])/8);
   const Box covered=expand_box(candidate,margin,im.width,im.height);
   result["groin"].push_back(covered);
   accepted.push_back(candidate);
   auto person=std::find_if(people.begin(),people.end(),[&](Box body){
    return overlap(body,candidate)>.8*area(candidate)&&area(candidate)<.45*area(body);
   });
   const Box silhouette=person==people.end()?covered:*person;
   auto& body=result["body"];
   if(std::none_of(body.begin(),body.end(),[&](const json& box){return overlap(box.get<Box>(),silhouette)>.9*area(silhouette);}))body.push_back(silhouette);
  };
  // Groin, crotch and penis. The classifier verifies exposure in each grounded crop.
  for(const Box b:locate(detector,pixels,im,{20092,28629,19085},.21f))keep(b);
  // For a small panel, re-run grounding once inside the strip that carried
  // the strongest exposure evidence. It is a search area, never a mask.
  if(accepted.empty()&&groin_strip){
   const Box strip=*groin_strip;
   const auto crop=contrast_crop(im,strip,-1);
   auto crop_pixels=layout_input(crop,false,false,800);
   for(auto b:locate(detector,crop_pixels,crop,{20092,28629,19085},.21f)){
    b[0]+=strip[0];b[2]+=strip[0];b[1]+=strip[1];b[3]+=strip[1];
    keep(b);
   }
  }
 }
 return result;
}
}
