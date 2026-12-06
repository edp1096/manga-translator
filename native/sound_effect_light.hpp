#pragma once
#include "sound_effect_source_ink.hpp"
#include "name_reading.hpp"
#include "restoration_mask.hpp"
#include "sound_effect.hpp"
#include <optional>

namespace sound_effect {
struct ProbabilityMap {
 int width,height;
 std::vector<uint8_t> pixels;
 Box window{};
 const ProbabilityMap* whole=nullptr;
 std::vector<int> accentCenters;
 std::vector<uint8_t> preservedArt;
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

struct LightPart {
 Box box;
 std::vector<int> pixels;
};

// A narrow light stroke may taper to just its dark outline. Follow the
// centre of its last few source scanlines while a dark ridge continues.
inline void light_tips(const LightPart& part,const std::vector<uint8_t>& gray,ProbabilityMap& map){
 const int w=map.width,h=map.height;
 const Box b=part.box;
 const int length=b[3]-b[1],breadth=b[2]-b[0];
 if(length<24||length<3*breadth||length>200)return;
 std::vector<int> left(length,w),right(length,-1);
 for(int p:part.pixels){
  const int row=p/w-b[1];left[row]=std::min(left[row],p%w);right[row]=std::max(right[row],p%w);
 }
 for(int dir:{-1,1}){
  const int end=dir<0?0:length-1,depth=std::clamp(length/4,5,18);
  auto center=[&](int k){int i=end-dir*k;return (left[i]+right[i])*.5;};
  if(right[end]-left[end]>2)continue;
  int interior=0;for(int k=1;k<=depth;++k)interior=std::max(interior,right[end-dir*k]-left[end-dir*k]);
  if(interior<2)continue;
  const double slope=(center(0)-center(depth))/depth;
  if(std::abs(slope)>.8)continue;
  const int reach=std::min(18,length/5);
  int last=0,miss=0;
  for(int k=1;k<=reach;++k){
   const int x=int(std::lround(center(0)+slope*k)),y=b[1]+end+dir*k;
   if(x<5||x+5>=w||y<1||y+1>=h)break;
   int line=0,sides=0;
   for(int dy=-1;dy<=1;++dy){
    const int p=(y+dy)*w+x;
    line+=std::min({gray[p-1],gray[p],gray[p+1]});
    sides+=std::min({gray[p-5],gray[p-4],gray[p-3]})+std::min({gray[p+3],gray[p+4],gray[p+5]});
   }
   if(sides-2*line>=6*20){last=k;miss=0;}else if(++miss==2)break;
  }
  for(int k=1;k<=last;++k){
   const int x=int(std::lround(center(0)+slope*k)),y=b[1]+end+dir*k;
   map.pixels[y*w+x]=255;
  }
 }
}

struct AccentPair {
 double x=0,y=0,slope=0,score=0;
 int length=0,dx=0,dy=0;
};

// Measure the two parallel light ridges against their flanks. Search only
// above the right shoulder of an independently segmented glyph body.
inline AccentPair light_accent_pair(const Box& body,const std::vector<uint8_t>& gray,int w,int h){
 const int height=body[3]-body[1];
 AccentPair best;
 if(height<24||height>110)return best;
 const int left=std::max(6,body[2]-height/24),right=std::min(w-7,body[2]+height/3);
 const int top=std::max(1,body[1]-height/4),bottom=std::min(h-2-height/2,body[1]+height/4);
 if(right<=left||bottom<=top)return best;
 const int cols=(right-left)*2,rows=(bottom-top)*2;
 auto sample=[&](double x,double y){
  const int ix=int(x),iy=int(y);const double fx=x-ix,fy=y-iy;
  return (1-fy)*((1-fx)*gray[iy*w+ix]+fx*gray[iy*w+ix+1])+fy*((1-fx)*gray[(iy+1)*w+ix]+fx*gray[(iy+1)*w+ix+1]);
 };
 for(double slope:{-.44,-.34,-.24})for(int len=std::max(8,int(std::round(height*.27)));len<=height*.38;len+=2){
  const double flank=std::max(1.35,height*.035);
  std::vector<float> contrast(cols*rows);
  for(int y=0;y<rows;++y)for(int x=0;x<cols;++x){
   const double sx=left+x*.5,sy=top+y*.5;
   // A diagonal that runs back through the main glyph is a body stroke.
   if(sx+slope*len<body[2]-height*.045||sx+slope*len-flank<0||sx+flank>=w-1||sy+len>=h-1)continue;
   double a=0,b=0;
   for(int k=0;k<12;++k){
    const double py=sy+len*k/11.,px=sx+slope*(py-sy),v=sample(px,py);
    a+=std::min(120.,v-sample(px-flank,py));
    b+=std::min(120.,v-sample(px+flank,py));
   }
   contrast[y*cols+x]=float((std::min(a,b)+.25*std::max(a,b))/12);
  }
  for(int dx=std::max(2,int(std::round(len*.18)));dx<=std::max(2,int(std::ceil(len*.36)));++dx)
   for(int dy=std::max(3,int(std::round(len*.32)));dy<=std::ceil(len*.55);++dy)
    for(int y=0;y+2*dy<rows;++y)for(int x=0;x+2*dx<cols;++x){
     const double a=contrast[y*cols+x],b=contrast[(y+2*dy)*cols+x+2*dx];
     const double score=std::min(a,b)+.20*std::min(100.,std::max(a,b));
     if(std::min(a,b)>=20&&score>best.score)best={left+x*.5,top+y*.5,slope,score,len,dx,dy};
    }
 }
 return best;
}

inline void complete_light_accents(const std::vector<uint32_t>& letters,std::vector<LightPart>& parts,
                                  const std::vector<uint8_t>& gray,ProbabilityMap& map){
 if(letters.size()<3||letters.size()>8||parts.size()<letters.size()||
    !std::all_of(letters.begin(),letters.end(),[&](auto c){return c==letters.front();}))return;
 const std::u32string voiced=U"がぎぐげござじずぜぞだぢづでどばびぶべぼガギグゲゴザジズゼゾダヂヅデドバビブベボヴ";
 if(voiced.find(letters.front())==std::u32string::npos)return;
 std::sort(parts.begin(),parts.end(),[](const auto& a,const auto& b){return a.pixels.size()>b.pixels.size();});
 auto last=parts.begin()+letters.size();
 std::sort(parts.begin(),last,[](const auto& a,const auto& b){return a.box[1]<b.box[1];});
 for(auto it=parts.begin();it!=last;++it){
  const Box b=it->box;
  if(b[3]-b[1]<24||b[3]-b[1]>110||b[2]-b[0]<(b[3]-b[1])*.42||
     (it!=parts.begin()&&(it-1)->box[3]>b[1]))return;
 }
 std::vector<AccentPair> pairs;int corroborated=0;
 for(auto it=parts.begin();it!=last;++it){
  auto pair=light_accent_pair(it->box,gray,map.width,map.height);
  int hits=0;
  for(int t=0;t<pair.length;++t)for(int mark:{0,1}){
   int y=int(std::lround(pair.y+t+mark*pair.dy)),x=int(std::lround(pair.x+t*pair.slope+mark*pair.dx));
   hits+=map.pixels[y*map.width+x]>=65;
  }
  if(pair.score>75&&hits>=pair.length*1.5)++corroborated;
  pairs.push_back(pair);
 }
 if(corroborated<2)return;
 for(const auto& pair:pairs){
  if(pair.score<40)continue;
  for(int t=0;t<=pair.length;++t)for(int mark:{0,1}){
   int y=int(std::lround(pair.y+t+mark*pair.dy)),x=int(std::lround(pair.x+t*pair.slope+mark*pair.dx));
   map.pixels[y*map.width+x]=255;
   map.accentCenters.push_back(y*map.width+x);
  }
 }
}

// Re-evaluate bounded, monochrome light interiors seen only in part by the
// whole-page model. Local predictions must intersect a closed source stroke
// or substantially agree with the independent whole-page segmentation.
template<class Segment>
inline std::optional<ProbabilityMap> light_glyph_detail(const PageImage& im,const Region& owner,
     const ProbabilityMap& whole,const std::string& reading,Segment segment){
 const auto letters=codepoints(reading);
 if(letters.size()<2||!restoration_box(owner.box,im)||owner.mask_side<=0)return {};
 const int pad=std::clamp(int(std::ceil(2.*std::max(im.width,im.height)/owner.mask_side)),5,24);
 const Box crop=expand_box(owner.box,pad,im.width,im.height);
 const int w=crop[2]-crop[0],h=crop[3]-crop[1];
 if(std::min(w,h)<25||std::max(w,h)>520||w*h>180000)return {};
 ProbabilityMap map{w,h,std::vector<uint8_t>(w*h),crop,&whole};
 std::vector<uint8_t> gray(w*h),white(w*h);
 int inside=0,dark=0;
 for(int i=0;i<w*h;++i){
  const int x=crop[0]+i%w,y=crop[1]+i/w;const auto c=&im.rgb[(size_t(y)*im.width+x)*3];
  const int lo=std::min({c[0],c[1],c[2]}),hi=std::max({c[0],c[1],c[2]});
  if(hi-lo>32)return {};
  gray[i]=uint8_t((int(c[0])+c[1]+c[2])/3);white[i]=lo>=195;
  if(x>=owner.box[0]&&x<owner.box[2]&&y>=owner.box[1]&&y<owner.box[3]){++inside;dark+=hi<70;}
  map.pixels[i]=whole.at(x,y,im);
 }
 std::vector<std::vector<int>> components;label_pixels(white,w,h,true,components);
 std::vector<LightPart> parts;size_t missed=0;
 for(auto& pixels:components){
  if(pixels.size()<12||pixels.size()>white.size()*.13)continue;
  Box b{w,h,0,0};size_t owned=0,supported=0;
  for(int i:pixels){
   const int x=i%w,y=i/w;
   b={std::min(b[0],x),std::min(b[1],y),std::max(b[2],x+1),std::max(b[3],y+1)};
   owned+=region_pixel(owner,crop[0]+x,crop[1]+y,im.width,im.height);
   supported+=map.pixels[i]>=65;
  }
  if(b[0]<2||b[1]<2||b[2]+1>=w||b[3]+1>=h||owned<pixels.size()*.55)continue;
  if(supported>=12&&supported>=pixels.size()*.15)missed+=pixels.size()-supported;
  parts.push_back({b,std::move(pixels)});
 }
 if(missed<16)return {};
 const Box window=expand_box(owner.box,36,im.width,im.height);
 auto view=name_crop(im,window,2);
 if(dark>inside*.70)for(auto& value:view.rgb)value=255-value;
 auto detail=segment(view);detail.window=window;detail.whole=&whole;
 std::vector<uint8_t> local(w*h),anchors(w*h);
 for(int i=0;i<w*h;++i)local[i]=detail.at(crop[0]+i%w,crop[1]+i/w,im)>=65;
 std::vector<LightPart> confirmed;
 for(auto& part:parts){
  int support=0;for(int i:part.pixels)support+=local[i];
  if(support<5||support<part.pixels.size()*.38)continue;
  for(int i:part.pixels){anchors[i]=1;map.pixels[i]=255;}
  light_tips(part,gray,map);
  confirmed.push_back(std::move(part));
 }
 components.clear();label_pixels(local,w,h,true,components);
 for(const auto& component:components){
  size_t supported=0,shared=0;
  for(int i:component){supported+=anchors[i];shared+=map.pixels[i]>=155;}
  if(supported<std::max(3.,component.size()*.08)&&shared<std::max(8.,component.size()*.22))continue;
  for(int i:component)map.pixels[i]=std::max(map.pixels[i],detail.at(crop[0]+i%w,crop[1]+i/w,im));
 }
 if(dark>inside*.70){
  // Bright scenery entering a black panel crop can graze the inpainting
  // margin. Preserve its antialiasing when it is disconnected from every
  // confirmed light stroke and has negligible segmentation support.
  std::vector<uint8_t> light(w*h),exterior(w*h);
  for(int i=0;i<w*h;++i)light[i]=gray[i]>=100;
  components.clear();label_pixels(light,w,h,true,components);
  for(const auto& part:components){
   bool touchesEdge=false,hasAnchor=false;size_t support=0;
   for(int i:part){
    const int x=i%w,y=i/w;
    touchesEdge|=x==0||y==0||x+1==w||y+1==h;
    hasAnchor|=anchors[i]!=0;support+=map.pixels[i]>=65;
   }
   if(touchesEdge&&!hasAnchor&&support<part.size()*.08)
    for(int i:part)exterior[i]=1;
  }
  map.preservedArt.resize(w*h);
  for(int i=0;i<w*h;++i)if(!anchors[i]&&source_ink_near(exterior,i,w,h)){
   map.preservedArt[i]=1;map.pixels[i]=0;
  }
 }
 complete_light_accents(letters,confirmed,gray,map);
 return map;
}

}
