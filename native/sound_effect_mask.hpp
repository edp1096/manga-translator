#pragma once
#include "restoration_mask.hpp"
#include "sound_effect.hpp"
#include "sound_effect_paint.hpp"

// Whole-page glyph probabilities distinguish stroke contours from the coarse
// instance map. Keep separate components (dakuten, dots, outlines) if they
// belong to the same instance, including ink just beyond the detector box.
namespace sound_effect {
struct ProbabilityMap {
 int width,height;
 std::vector<uint8_t> pixels;
 Box window{};
 const ProbabilityMap* whole=nullptr;
 uint8_t at(int x,int y,const PageImage& im)const{
  if(whole){
   if(x<window[0]||x>=window[2]||y<window[1]||y>=window[3])return whole->at(x,y,im);
   const int sx=int(int64_t(2*(x-window[0])+1)*width/(2*(window[2]-window[0])));
   const int sy=int(int64_t(2*(y-window[1])+1)*height/(2*(window[3]-window[1])));
   return pixels[size_t(sy)*width+sx];
  }
  const int sx=int((int64_t(2*x+1)*width)/(2*im.width)),sy=int((int64_t(2*y+1)*height)/(2*im.height));
  return pixels[size_t(sy)*width+sx];
 }
};
class Segmenter {
 Ort::Env env;
 Ort::Session session;
public:
 Segmenter(const fs::path& model,int threads,OrtExecution execution)
  :env(private_ort_env("manga-sound-effects")),session(env,model.c_str(),layout_options(threads,execution)){}
 ProbabilityMap run(const PageImage& image){
 const double factor=std::min(1.,1600./std::max(image.width,image.height));
 const int w=std::max(1,int(std::round(image.width*factor))),h=std::max(1,int(std::round(image.height*factor)));
 const int pw=(w+31)/32*32,ph=(h+31)/32*32;
 size_t plane=size_t(pw)*ph;
 auto rgb=resize_rgb(image.rgb.data(),image.width,image.height,w,h);std::vector<float> input(3*plane);
 constexpr float mean[]={.485f,.456f,.406f},scale[]={.229f,.224f,.225f};
 for(int y=0;y<h;y++)for(int x=0;x<w;x++)for(size_t c=0;c<3;c++)
  input[c*plane+size_t(y)*pw+x]=(rgb[(size_t(y)*w+x)*3+c]/255.f-mean[c])/scale[c];
 auto data=tensor(input,{1,3,ph,pw});const char* in[]={"image"};const char* out[]={"probability"};
 auto prediction=session.Run(Ort::RunOptions{nullptr},in,&data,1,out,1);
 require(prediction.front().GetTensorTypeAndShapeInfo().GetShape()==std::vector<int64_t>{1,1,ph,pw},"Invalid sound effect segmentation output");
 const auto* p=prediction.front().GetTensorData<float>();ProbabilityMap result{w,h,std::vector<uint8_t>(size_t(w)*h)};
 for(int y=0;y<h;y++)for(int x=0;x<w;x++){const auto value=p[size_t(y)*pw+x];require(std::isfinite(value),"Invalid sound effect probability");result.pixels[size_t(y)*w+x]=uint8_t(std::lround(std::clamp(value,0.f,1.f)*255));}
 return result;
 }
};
inline std::vector<uint32_t> sized_reading(const std::string& text){
 auto letters=codepoints(text);
 for(auto& cp:letters)if(cp==0x30a1||cp==0x30a3||cp==0x30a5||cp==0x30a7||cp==0x30a9)++cp;
 return letters;
}
inline bool contained_repeat(const Region& owner,const Region& part,const json& full,const json& fragment,int width,int height){
 if(full.at("id")==fragment.at("id")||!eligible(fragment)||part.cls!=1||part.box!=fragment.at("bbox").get<Box>()||
    owner.mask_side!=part.mask_side||owner.mask.size()!=part.mask.size())return false;
 const auto word=fragment.value("text",std::string{});if(codepoints(word).size()<2)return false;
 const bool same=sized_reading(full.at("text"))==sized_reading(word);
 if(!same&&full.at("text")!=word+word)return false;
 if(area(part.box)<=0||area(part.box)>area(owner.box)*(same?.85:.7)||overlap(part.box,owner.box)<area(part.box)*(same?.92:.82))return false;
 size_t inside=0,count=0;const int side=part.mask_side;
 for(int y=0;y<side;y++)for(int x=0;x<side;x++){
  const int px=int((x+.5)*width/side),py=int((y+.5)*height/side);
  if(px<part.box[0]||px>=part.box[2]||py<part.box[1]||py>=part.box[3]||!part.mask[y*side+x])continue;
  ++count;inside+=owner.mask[y*side+x]!=0;
 }
 return count>=6&&inside>=count*.80;
}
// Cluster saturated stroke interiors by hue. Only another recognized effect
// with a distinct dominant hue can claim a component in an overlapping box.
inline int hue_bin(const uint8_t* c,bool includeMuted=false){
 const int hi=std::max({c[0],c[1],c[2]}),lo=std::min({c[0],c[1],c[2]}),span=hi-lo;
 if(includeMuted?(span<30||span*6<hi):(span<64||span*3<hi))return -1;
 const double hue=c[0]==hi?double(c[1]-c[2])/span:c[1]==hi?2.+double(c[2]-c[0])/span:4.+double(c[0]-c[1])/span;
 return (int(std::round(hue*2))+12)%12;
}
inline bool same_hue(int a,int b){const int d=std::abs(a-b);return a>=0&&b>=0&&(d<=1||d>=11);}
inline int stroke_hue(const ProbabilityMap& fine,const PageImage& im,const Region& r){
 std::array<int,12> votes{};int count=0,chromatic=0;
 for(int y=r.box[1];y<r.box[3];y+=2)for(int x=r.box[0];x<r.box[2];x+=2){
  if(fine.at(x,y,im)<155||!region_pixel(r,x,y,im.width,im.height))continue;
  ++count;int hue=hue_bin(&im.rgb[(size_t(y)*im.width+x)*3]);if(hue>=0){++votes[hue];++chromatic;}
 }
 if(chromatic<12||chromatic<count*.18)return -1;
 const int best=int(std::max_element(votes.begin(),votes.end())-votes.begin());
 return votes[best]+votes[(best+11)%12]+votes[(best+1)%12]>=chromatic*.58?best:-1;
}
inline RestorationMask glyph_mask(const ProbabilityMap& fine,const PageImage& image,const Region& instance,const std::vector<Region>& detected,const json& row,const json& rows,json* covered=nullptr,json* paint=nullptr){
 RestorationMask mask;
 auto reject=[&](const char* reason){mask.reason=reason;return std::move(mask);};
 const auto box=instance.box;const int width=image.width,height=image.height;
 if(instance.cls!=1||instance.score<.20f||!restoration_box(box,image)||area(box)>int64_t(width)*height*.18)return reject("uncertain-effect-instance");
 const int pad=std::clamp(int(std::ceil(2.*std::max(width,height)/instance.mask_side)),5,24);
 const Box crop=expand_box(box,pad,width,height);mask.bounds=crop;
 const int w=crop[2]-crop[0],h=crop[3]-crop[1];mask.pixels.resize(size_t(w)*h);
 size_t allInk=0,ownedInk=0;
 std::vector<uint8_t> visited(mask.pixels.size());std::vector<int> labels(mask.pixels.size(),-1);
 std::vector<size_t> sizes;std::vector<bool> colored;
 const int hue=stroke_hue(fine,image,instance);std::map<const Region*,int> adjacent;
 if(hue>=0)for(const auto& peer:detected){
  if(&peer==&instance||peer.cls!=1||!overlap(peer.box,crop)||!restoration_box(peer.box,image)||
     std::none_of(rows.begin(),rows.end(),[&](const json& r){return eligible(r)&&r.at("bbox").get<Box>()==peer.box;}))continue;
  const int other=stroke_hue(fine,image,peer);if(other>=0&&!same_hue(hue,other))adjacent[&peer]=other;
 }std::vector<int> component;Box ink{width,height,0,0};
 for(int y=0;y<h;++y)for(int x=0;x<w;++x){
  const int i=y*w+x;if(visited[i]||fine.at(crop[0]+x,crop[1]+y,image)<65)continue;
  component={i};visited[i]=1;size_t owned=0,strong=0;bool cut=false;
  for(size_t k=0;k<component.size();++k){
   int pos=component[k],cx=pos%w,cy=pos/w,px=cx+crop[0],py=cy+crop[1];
   owned+=region_pixel(instance,px,py,width,height);strong+=fine.at(px,py,image)>=155;
   // A page-edge stroke has no unseen pixels inside the original image.
   cut|=(cx==0&&(crop[0]>0||box[2]-box[0]>width*.6))||(cx==w-1&&(crop[2]<width||box[2]-box[0]>width*.6))||
        (cy==0&&(crop[1]>0||box[3]-box[1]>height*.6))||(cy==h-1&&(crop[3]<height||box[3]-box[1]>height*.6));
   for(int ny=std::max(0,cy-1);ny<=std::min(h-1,cy+1);ny++)for(int nx=std::max(0,cx-1);nx<=std::min(w-1,cx+1);nx++){
    int j=ny*w+nx;if(!visited[j]&&fine.at(nx+crop[0],ny+crop[1],image)>=65){visited[j]=1;component.push_back(j);}
   }
  }
  if(!owned||component.size()<3||!strong)continue;
  bool ownColor=false,foreign=false;
  if(!adjacent.empty()){
   auto classify=[&](bool muted){
    int saturated=0,matching=0;std::map<const Region*,int> votes,anchors;
    for(const int pos:component){
     const int px=pos%w+crop[0],py=pos/w+crop[1];
     const auto* rgb=&image.rgb[(size_t(py)*width+px)*3];const int pixel=hue_bin(rgb,muted);
     if(pixel<0)continue;
     const bool anchor=!muted||hue_bin(rgb)>=0;
     ++saturated;
     if(same_hue(pixel,hue)){++matching;if(anchor)++anchors[&instance];}
     for(const auto& [peer,other]:adjacent){
      if(!same_hue(pixel,other)||px<peer->box[0]||px>=peer->box[2]||py<peer->box[1]||py>=peer->box[3]||!region_pixel(*peer,px,py,width,height))continue;
      ++votes[peer];if(anchor)++anchors[peer];
     }
    }
    if(saturated<std::max(muted?10.:6.,component.size()*.13))return false;
    ownColor=anchors[&instance]>0&&matching>=saturated*(muted?.92:.85);
    foreign=std::any_of(votes.begin(),votes.end(),[&](const auto& v){return anchors[v.first]>0&&v.second>=saturated*(muted?.90:.78);});
    return true;
   };
   // A thin outlined mark can retain only a few saturated pixels after resampling.
   // Require a strong hue anchor plus corroborating lighter pixels in the same component.
   const double cellArea=double(width)*height/(instance.mask_side*instance.mask_side);
   if(!classify(false)&&component.size()<=cellArea*4)classify(true);
  }
  if(foreign)continue;
  if(owned*3<component.size()||cut){
   const size_t significant=std::max<size_t>(8,size_t(std::ceil(double(width)*height/(instance.mask_side*instance.mask_side)*.5)));
   if(owned>=significant)return reject("incomplete-effect-contour");
   continue;
  }
  const int label=int(sizes.size());sizes.push_back(component.size());colored.push_back(ownColor);
  allInk+=component.size();ownedInk+=owned;
  for(int pos:component){labels[pos]=label;mask.pixels[pos]=1;int px=pos%w+crop[0],py=pos/w+crop[1];ink={std::min(ink[0],px),std::min(ink[1],py),std::max(ink[2],px+1),std::max(ink[3],py+1)};}
 }
 const auto& reading=row.at("text").get_ref<const std::string&>();
 const bool dots=(reading.size()>=3&&(reading.compare(reading.size()-3,3,"...")==0||reading.compare(reading.size()-3,3,"…")==0));
 if(dots||reading.find("ー")!=std::string::npos){
  auto extra=missing_source_marks(image,crop,box,mask.pixels,ink,dots,reading.find("ー")!=std::string::npos);
  const int label=int(sizes.size());size_t added=0;
  for(int pos:extra){if(mask.pixels[pos])continue;const int x=crop[0]+pos%w,y=crop[1]+pos/w;
   mask.pixels[pos]=1;labels[pos]=label;++added;++allInk;ownedInk+=region_pixel(instance,x,y,width,height);
   ink={std::min(ink[0],x),std::min(ink[1],y),std::max(ink[2],x+1),std::max(ink[3],y+1)};}
  if(added){sizes.push_back(added);colored.push_back(false);}
 }
 // Lower-scoring instances need corroboration from the independent fine mask.
 if(instance.score<.48f&&(allInk<24||ownedInk<allInk*.70||overlap(ink,box)<area(box)*.72))
  return reject("unconfirmed-effect-instance");
 if(area(ink)<=0||double(overlap(ink,box))/area(box)<.55)return reject("missing-effect-strokes");
 // A long gap in the ink along the writing axis can be a missed sound
 // extender. Erasing both endpoints would leave that original stroke behind.
 const bool horizontal=box[2]-box[0]>box[3]-box[1];const int span=horizontal?ink[2]-ink[0]:ink[3]-ink[1];
 std::vector<bool> projected(span);for(int y=0;y<h;y++)for(int x=0;x<w;x++)if(mask.pixels[y*w+x])projected[horizontal?x+crop[0]-ink[0]:y+crop[1]-ink[1]]=true;
 int gap=0;for(bool hit:projected){gap=hit?0:gap+1;if(gap>std::max(6.,span*.22)&&(codepoints(row.at("text")).size()!=2||row.at("text").get_ref<const std::string&>().find("ー")!=std::string::npos))return reject("gap-in-effect-contour");}
 if(paint)*paint=glyph_paint(image,crop,mask.pixels);
 mask.margin=std::clamp(int(std::ceil(std::min(width,height)/450.)),2,5);auto seeds=mask.pixels;
 for(int y=0;y<h;y++)for(int x=0;x<w;x++)if(seeds[y*w+x]){
  for(int dy=-mask.margin;dy<=mask.margin;dy++)for(int dx=-mask.margin;dx<=mask.margin;dx++)
   if(dx*dx+dy*dy<=mask.margin*mask.margin&&x+dx>=0&&x+dx<w&&y+dy>=0&&y+dy<h)mask.pixels[(y+dy)*w+x+dx]=1;
 }
 std::vector<const Region*> repeats;
 for(const auto& part:rows){
  if(part.at("id")==row.at("id")||!eligible(part))continue;
  auto it=std::find_if(detected.begin(),detected.end(),[&](const Region& r){
   if(contained_repeat(instance,r,row,part,width,height))return true;
   // A weaker query can run beyond the end of the same OCR string into art.
   // The smaller, better instance erases only its own independently proven ink.
   return r.box==part.at("bbox").get<Box>()&&row.at("text")==part.at("text")&&instance.score>r.score+.15f&&
    contained_repeat(r,instance,part,row,width,height);
  });
  if(it==detected.end())continue;
  if(covered)covered->push_back({{"id",part.at("id")},{"text",part.at("text")},{"box",part.at("bbox")}});
  repeats.push_back(&*it);
 }
 for(const auto& peer:detected){
  if(&peer==&instance||peer.cls>2||peer.score<.35f||!overlap(peer.box,crop))continue;
  // Separate queries often describe individual kana within the accepted
  // multi-kana OCR row. Suppressed fragments have no independent text owner.
  const bool hasRow=std::any_of(rows.begin(),rows.end(),[&](const json& r){return r.at("bbox").get<Box>()==peer.box;});
  if(!hasRow&&peer.cls==1&&peer.mask_side==instance.mask_side&&peer.mask.size()==instance.mask.size()&&
     area(peer.box)<area(box)*.70&&overlap(peer.box,box)>=area(peer.box)*.92&&codepoints(row.at("text")).size()>=2){
   int shared=0,occupied=0;
   for(int y=0;y<peer.mask_side;++y)for(int x=0;x<peer.mask_side;++x){
    const int px=int((x+.5)*width/peer.mask_side),py=int((y+.5)*height/peer.mask_side),i=y*peer.mask_side+x;
    if(px>=peer.box[0]&&px<peer.box[2]&&py>=peer.box[1]&&py<peer.box[3]&&peer.mask[i]){++occupied;shared+=bool(instance.mask[i]);}
   }
   if(occupied>=4&&shared>=occupied*.88)continue;
  }
  const auto fragment=std::find_if(rows.begin(),rows.end(),[&](const json& r){return contained_repeat(instance,peer,row,r,width,height);});
  if(fragment==rows.end()&&peer.cls==1&&std::none_of(rows.begin(),rows.end(),[&](const json& r){return r.at("bbox").get<Box>()==peer.box;})){
   // A suppressed sibling may be the other half of a repeated detector
   // instance. Require a real OCR sibling for the opposite, disjoint half.
   bool complement=false;
   for(const auto& part:rows){
    if(part.at("id")==row.at("id")||part.value("text",std::string{}).empty())continue;
    const auto partBox=part.at("bbox").get<Box>();if(overlap(peer.box,partBox)>std::min(area(peer.box),area(partBox))*.10)continue;
    const auto sibling=std::find_if(detected.begin(),detected.end(),[&](const Region& r){return contained_repeat(instance,r,row,part,width,height);});
    if(sibling==detected.end())continue;
    auto suppressed=part;suppressed["bbox"]=peer.box;
    if(!contained_repeat(instance,peer,row,suppressed,width,height))continue;
    const bool horizontal=box[2]-box[0]>box[3]-box[1];int axis=horizontal?0:1,mid=box[axis]+box[axis+2];
    const int c1=peer.box[axis]+peer.box[axis+2],c2=partBox[axis]+partBox[axis+2];
    if((c1<mid)!=(c2<mid)&&overlap(box,peer.box)+overlap(box,partBox)>=area(box)*.70)complement=true;
   }
   if(complement)continue;
  }
  if(fragment!=rows.end()){

   continue;
  }
  std::map<int,size_t> sharedSeeds,corroborated;
  for(int y=std::max(peer.box[1],crop[1]);y<std::min(peer.box[3],crop[3]);y++)for(int x=std::max(peer.box[0],crop[0]);x<std::min(peer.box[2],crop[2]);x++)
   if(region_pixel(peer,x,y,width,height)){
    const auto pos=(y-crop[1])*w+x-crop[0];
    if(seeds[pos]){
     const int label=labels[pos];++sharedSeeds[label];
     if(!hasRow&&peer.cls==1&&area(peer.box)<area(box)*.35&&overlap(peer.box,box)>=area(peer.box)*.90&&
        std::any_of(repeats.begin(),repeats.end(),[&](const Region* r){return x>=r->box[0]&&x<r->box[2]&&y>=r->box[1]&&y<r->box[3]&&region_pixel(*r,x,y,width,height);}))++corroborated[label];
    }
    else mask.pixels[pos]=0; // Trim the LaMa margin where it grazes another glyph.
   }
  for(const auto& [label,count]:sharedSeeds){
   // Testing at the detector grid resolution can assign fringe pixels of an
   // otherwise disjoint connected glyph to a neighboring text box.
   if((colored[label]&&adjacent.count(&peer))||(count>=8&&corroborated[label]>=count*.92))continue;
   if(peer.cls==2||count>sizes[label]*.045||count>allInk*.012||!hasRow)return reject("shared-effect-ink");
  }
 }
 for(const auto& peer:rows){
  if(peer.at("id")==row.at("id"))continue;
  const auto b=peer.at("bbox").get<Box>();if(!overlap(b,crop))continue;
  // Where OCR regrouped the neighbor there may be no matching instance map.
  if(std::none_of(detected.begin(),detected.end(),[&](const Region& r){return r.cls<2&&r.box==b;})){
   for(int y=std::max(b[1],crop[1]);y<std::min(b[3],crop[3]);y++)for(int x=std::max(b[0],crop[0]);x<std::min(b[2],crop[2]);x++)
    if(mask.pixels[(y-crop[1])*w+x-crop[0]])return reject("shared-ocr-region");
  }
 }
 mask.count=std::count(mask.pixels.begin(),mask.pixels.end(),uint8_t(1));mask.character_size=std::min(ink[2]-ink[0],ink[3]-ink[1]);
 return mask;
}
}
