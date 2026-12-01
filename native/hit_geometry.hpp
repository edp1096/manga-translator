#pragma once
#include "vendor/json.hpp"
#include <array>
#include <vector>
#include <algorithm>
#include <cmath>

// Interaction metadata only: this must never authorize painting or erasure.
// Attach after OCR grouping so a changed box cannot inherit an old glyph mask.
template<class Regions>
inline size_t attach_hit_geometry(nlohmann::json& recognized,const Regions& detected,int image_width,int image_height){
 using nlohmann::json;size_t attached=0;
 for(auto& row:recognized){
  row.erase("hitMask");
  if(image_width<=0||image_height<=0||!row.contains("bbox")||!row["bbox"].is_array()||row["bbox"].size()!=4)continue;
  if(!std::all_of(row["bbox"].begin(),row["bbox"].end(),[](const json& v){return v.is_number_integer();}))continue;
  const auto box=row["bbox"].template get<std::array<int,4>>();
  if(box[0]<0||box[1]<0||box[2]>image_width||box[3]>image_height||box[2]<=box[0]||box[3]<=box[1])continue;
  const auto type=row.value("type",std::string{});if(type!="text"&&type!="effect")continue;
  const auto text=row.value("text",std::string{});if(text.empty())continue;
  const typename Regions::value_type* match=nullptr;
  for(const auto& region:detected){
   if(region.cls!=(type=="effect"?1:0)||region.box!=box||!std::isfinite(region.score))continue;
   if(region.mask_side<3||region.mask_side>512||region.mask.size()!=size_t(region.mask_side)*region.mask_side)continue;
   if(!match||region.score>match->score)match=&region;
  }
  if(!match)continue;
  const int side=match->mask_side;
  json runs=json::array();size_t count=0;
  // Keep row-bounded runs and the page-space grid; do not stretch a crop mask.
  for(int y=0;y<side;y++){
   const double py=(y+.5)*image_height/side;if(py<box[1]||py>=box[3])continue;
   int start=-1;
   for(int x=0;x<=side;x++){
    const double px=(x+.5)*image_width/side;
    const bool on=x<side&&px>=box[0]&&px<box[2]&&match->mask[size_t(y)*side+x];
    if(on&&start<0)start=x;
    if(!on&&start>=0){runs.push_back(y*side+start);runs.push_back(x-start);count+=x-start;start=-1;}
   }
  }
  if(!count)continue;
  row["hitMask"]={{"version",1},{"kind","detector-text-region"},{"imageWidth",image_width},{"imageHeight",image_height},{"width",side},{"height",side},{"sourceBox",box},{"sourceText",text},{"runs",std::move(runs)},{"pixels",count}};
  attached++;
 }
 return attached;
}

// A short right-hand column beside a longer left-hand column can preserve an
// OCR line break. This is context for the language model, never a name decision.
inline bool isolated_right_glyph(const nlohmann::json& row){
 try{
  if(row.value("type",std::string{})!="text"||!row.contains("hitMask"))return false;
  const auto& mask=row.at("hitMask");
  if(mask.at("version")!=1||mask.at("kind")!="detector-text-region"||
     mask.at("sourceText")!=row.at("text")||mask.at("sourceBox")!=row.at("bbox"))return false;
  const int w=mask.at("width"),h=mask.at("height"),iw=mask.at("imageWidth"),ih=mask.at("imageHeight");
  if(w<3||w>512||h<3||h>512||iw<=0||ih<=0)return false;
  const auto& runs=mask.at("runs");
  if(!runs.is_array()||runs.empty()||runs.size()%2||runs.size()>2u*w*h)return false;
  std::vector<int> top(w,h),bottom(w,-1);
  for(size_t i=0;i<runs.size();i+=2){
   if(!runs[i].is_number_integer()||!runs[i+1].is_number_integer())return false;
   const int at=runs[i],count=runs[i+1];
   if(at<0||at>=w*h||count<=0||count>w-at%w)return false;
   for(int x=at%w;x<at%w+count;++x){top[x]=std::min(top[x],at/w);bottom[x]=std::max(bottom[x],at/w);}
  }
  struct Column{int first,last,top,bottom;};
  std::vector<Column> columns;
  for(int x=0;x<w;++x){
   if(bottom[x]<0)continue;
   if(columns.empty()||columns.back().last+1!=x)columns.push_back({x,x,top[x],bottom[x]});
   auto& col=columns.back();col.last=x;col.top=std::min(col.top,top[x]);col.bottom=std::max(col.bottom,bottom[x]);
  }
  if(columns.size()!=2)return false;
  const auto& left=columns.front();const auto& right=columns.back();
  const double leftWidth=left.last-left.first+1,rightWidth=right.last-right.first+1;
  const double rightHeight=right.bottom-right.top+1,leftHeight=left.bottom-left.top+1;
  const double aspect=(rightHeight*ih/h)/(rightWidth*iw/w);
  return rightWidth>=3&&leftWidth>=3&&right.first-left.last>=3&&aspect>=0.65&&aspect<=1.65&&
         leftWidth>=rightWidth*0.65&&leftWidth<=rightWidth*1.6&&leftHeight>=rightHeight*2&&
         std::abs(left.top-right.top)<=rightHeight*0.5;
 }catch(const nlohmann::json::exception&){return false;}
}
