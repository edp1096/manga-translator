#pragma once
#include "image_ops.hpp"
#include "sound_effect.hpp"
#include <optional>

namespace sound_effect {
inline bool motion_candidate(const json& row){
 return row.value("safe",false)&&row.value("mode",std::string{})=="replace"&&row.value("type",std::string{})=="text"&&
  !row.value("manual",false)&&!row.value("textEdited",false)&&!row.value("layoutOverride",false)&&
  !row.value("displayOverride",false)&&!row.value("ocrTruncated",false)&&!row.value("ocrUnreliable",false)&&
  !row.contains("manualRecognition")&&!row.contains("textVerification")&&!row.contains("horizontalReading")&&
  row.contains("bbox")&&row.at("bbox")==row.value("box",json{})&&row.contains("text");
}

inline const json* beam_rule(const json& rules,const std::string& text){
 const auto reading=kana_reading(text);
 if(reading.size()<2||reading.size()>8||reading.size()!=codepoints(text).size())return nullptr;
 for(const auto& rule:rules){
  if(rule.value("visualCue",std::string{})!="horizontal-beam"||!rule.value("standalone",false))continue;
  for(const auto& form:rule.at("forms"))if(reading==kana_reading(form.get_ref<const std::string&>()))return &rule;
 }
 return nullptr;
}

// Scan outwards from the lettering. Each dark stroke and each light separator
// must extend across the text column and both flanks, allowing partial occlusion.
inline std::optional<Box> horizontal_beam(const std::vector<uint8_t>& gray,int width,int height,Box b){
 if(b[0]<0||b[1]<0||b[2]>width||b[3]>height||b[2]<=b[0]||b[3]<=b[1])return {};
 const int w=b[2]-b[0],h=b[3]-b[1];
 if(h<8||h>128||w<h||w>4*h||b[0]<2*w||width-b[2]<2*w)return {};
 const int left=b[0]-2*w,right=b[2]+2*w;
 for(const int dir:{1,-1}){
  const int start=dir>0?b[3]:b[1]-1;
  int first=-1,last=-1,strokes=0;
  bool lightGap=false;
  for(int d=0;d<4*h;++d){
   const int y=start+dir*d;
   if(y<0||y>=height)break;
   bool dark=true,light=true;
   const int edges[]={left,b[0],b[2],right};
   for(int i=0;i<3;++i){
    int ink=0,paper=0;
    for(int x=edges[i];x<edges[i+1];++x){
     const auto tone=gray[size_t(y)*width+x];
     ink+=tone<85;paper+=tone>=170;
    }
    const int threshold=(edges[i+1]-edges[i])*(i==1?8:7);
    dark&=10*ink>=threshold;light&=10*paper>=threshold;
   }
   if(dark){
    if(first<0){
     if(!lightGap||d>3*h)break;
     first=d;
    }
    strokes+=lightGap;lightGap=false;last=d;
    if(last-first+1>h)break;
   }else{
    lightGap|=light;
    if(first>=0&&d-last>=std::max(4,h/3)){
     if(strokes>=5&&lightGap){
      const int a=start+dir*first,z=start+dir*last;
      return Box{left,std::min(a,z),right,std::max(a,z)+1};
     }
     break; // A long border between the word and more distant ink.
    }
   }
  }
 }
 return {};
}

inline void detect_motion(json& rows,const json& rules,const std::vector<uint8_t>& gray,int width,int height,
                          const std::vector<Region>& detected){
 for(auto& row:rows){
  if(!motion_candidate(row))continue;
  const std::string text=row.at("text");
  const auto* rule=beam_rule(rules,text);
  if(!rule)continue;
  const Box b=row.at("bbox");
  if(std::any_of(detected.begin(),detected.end(),[&](const Region& r){return r.cls==2&&overlap(r.box,b);}))continue;
  const auto beam=horizontal_beam(gray,width,height,b);
  if(!beam)continue;
  // Competing lettering in the same scene can be dialogue, a name or a mood cue.
  const Box local={(*beam)[0],std::max(0,b[1]-4*(b[3]-b[1])),(*beam)[2],std::min(height,b[3]+4*(b[3]-b[1]))};
  if(std::any_of(rows.begin(),rows.end(),[&](const json& peer){
   return &peer!=&row&&peer.contains("bbox")&&!peer.value("text",std::string{}).empty()&&overlap(local,peer.at("bbox").get<Box>());
  }))continue;
  bool conflicting=false;
  for(const auto& line:context(row,rows)){
   const auto gloss=standalone_gloss(rules,text,json::array({line}),true);
   if(!gloss.empty()&&gloss!=rule->at("ko")){conflicting=true;break;}
  }
  if(!conflicting)row["motionEvidence"]={{"method","horizontal-beam"},{"sourceText",text},{"sourceBox",b},{"beamBox",*beam}};
 }
}

inline std::string motion_gloss(const json& rules,const json& row,const json& prompt,const json& dictionary){
 if(!motion_candidate(row)||!row.contains("motionEvidence")||!prompt.value("requiredNames",json::array()).empty()||
    prompt.contains("commandGlosses")||prompt.contains("compoundGlosses")||!dictionary.value("_uncertainParts",json::array()).empty())return {};
 const auto& proof=row.at("motionEvidence");
 if(proof.value("method",std::string{})!="horizontal-beam"||proof.value("sourceBox",json{})!=row.at("bbox")||
    proof.value("sourceText",std::string{})!=row.at("text"))return {};
 const auto* rule=beam_rule(rules,row.at("text"));
 return rule?rule->at("ko").get<std::string>():std::string{};
}
}
