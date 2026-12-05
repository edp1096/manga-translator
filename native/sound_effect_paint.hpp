#pragma once
#include "sound_effect_source_ink.hpp"

namespace sound_effect {
// In small black lettering with a broad white outline, the thickest part
// of the segmentation can be the outline. Require several independent dark
// strokes surrounded by light, and check the opposite polarity as a control.
inline json small_outlined_strokes(const PageImage& image,const Box& bounds,const std::vector<uint8_t>& ink,Color light){
 const int w=bounds[2]-bounds[0],h=bounds[3]-bounds[1];
 if(std::min(w,h)>64||int64_t(w)*h>12000||*std::min_element(light.begin(),light.end())<202)return nullptr;
 auto rgb=[&](int pos){return &image.rgb[(size_t(bounds[1]+pos/w)*image.width+bounds[0]+pos%w)*3];};
 std::vector<uint8_t> tone[2];for(auto& layer:tone)layer.resize(ink.size());
 for(size_t i=0;i<ink.size();++i){
  const auto* c=rgb(int(i));const auto lo=std::min({c[0],c[1],c[2]}),hi=std::max({c[0],c[1],c[2]});
  tone[0][i]=hi<100&&hi-lo<30;tone[1][i]=lo>194&&hi-lo<30;
 }
 int evidence[2]={},pixels[2]={};std::array<int,3> dark{};
 for(int polarity:{0,1}){
  std::vector<std::vector<int>> parts;auto labels=label_pixels(tone[polarity],w,h,true,parts);
  for(int label=0;label<int(parts.size());++label){
   const auto& part=parts[label];if(part.size()<4)continue;
   int owned=0,rim=0,contrasting=0;bool closed=true;
   for(int pos:part){
    const int x=pos%w,y=pos/w;if(x<2||x+2>=w||y<2||y+2>=h){closed=false;break;}
    owned+=source_ink_near(ink,pos,w,h);
    for(int next:{pos-1,pos+1,pos-w,pos+w}){
     if(labels[next]==label)continue;
     ++rim;const auto& other=tone[1-polarity];
     contrasting+=other[next]||other[next+1]||other[next-1]||other[next+w]||other[next-w];
    }
   }
   if(!closed||owned<part.size()*.75||!rim||contrasting<rim*.90)continue;
   ++evidence[polarity];pixels[polarity]+=int(part.size());
   if(!polarity)for(int pos:part){const auto* c=rgb(pos);for(int k=0;k<3;++k)dark[k]+=c[k];}
  }
 }
 if(evidence[0]<3||pixels[0]<32||evidence[1]||pixels[0]<std::count(ink.begin(),ink.end(),uint8_t(1))*.10)return nullptr;
 Color fill{};for(int k=0;k<3;++k)fill[k]=uint8_t(dark[k]/pixels[0]);
 return {{"fill",hex_color(fill)},{"stroke",hex_color(light)},{"method","bounded-dark-strokes"}};
}
// Estimate ink from the thick interior of the owned glyphs, and outline from
// their inner rim. A background sample alone cannot distinguish reversed type.
inline json glyph_paint(const PageImage& image,const Box& bounds,const std::vector<uint8_t>& ink){
 const int w=bounds[2]-bounds[0],h=bounds[3]-bounds[1],stride=w+2;
 std::vector<int> depth(size_t(stride)*(h+2));std::vector<int> levels(w+h+1);size_t total=0;
 for(int y=0;y<h;++y)for(int x=0;x<w;++x)if(ink[y*w+x]){
  int i=(y+1)*stride+x+1;depth[i]=1+std::min(depth[i-stride],depth[i-1]);
 }
 for(int y=h-1;y>=0;--y)for(int x=w-1;x>=0;--x){
  int i=(y+1)*stride+x+1;if(!depth[i])continue;
  depth[i]=std::min(depth[i],1+std::min(depth[i+stride],depth[i+1]));++levels[depth[i]];++total;
 }
 if(total<16)return nullptr;
 size_t cumulative=0;int interior=1;for(;interior<int(levels.size());++interior){cumulative+=levels[interior];if(cumulative>=total*.83)break;}
 struct Bin{int count=0;std::array<int64_t,3> sum{};};
 using Palette=std::array<Bin,512>;
 Palette core{},rim{},outside{};int coreN=0,rimN=0,outN=0;
 for(int y=0;y<h;++y)for(int x=0;x<w;++x){
  int i=(y+1)*stride+x+1,dist=depth[i];const auto* rgb=&image.rgb[(size_t(y+bounds[1])*image.width+x+bounds[0])*3];
  unsigned index=(unsigned(rgb[0]>>5)<<6)|(unsigned(rgb[1]>>5)<<3)|(rgb[2]>>5);
  auto add=[&](Palette& p,int& count){auto& bin=p[index];++bin.count;++count;for(int k=0;k<3;++k)bin.sum[k]+=rgb[k];};
  if(dist>=interior)add(core,coreN);
  if(dist>0&&dist<=std::max(1,interior/3))add(rim,rimN);
  if(!dist&&(depth[i-stride]||depth[i+stride]||depth[i-1]||depth[i+1]))add(outside,outN);
 }
 auto mode=[](const Palette& p){return std::max_element(p.begin(),p.end(),[](const Bin& a,const Bin& b){return a.count<b.count;});};
 auto color=[](const Bin& bin){Color c{};for(int k=0;k<3;++k)c[k]=uint8_t(bin.sum[k]/bin.count);return c;};
 auto difference=[](Color a,Color b){return std::max({std::abs(int(a[0])-b[0]),std::abs(int(a[1])-b[1]),std::abs(int(a[2])-b[2])});};
 const auto fill=mode(core);if(!coreN||fill->count<coreN*.19)return nullptr;
 const auto body=color(*fill);json result={{"fill",hex_color(body)},{"stroke",nullptr}};
 if(std::max({body[0],body[1],body[2]})<65){
  auto outlined=outlined_paint(image,bounds,ink,body);if(!outlined.is_null())return outlined;
 }
 const auto border=mode(rim);
 if(border->count>=std::max(4.,rimN*.16)&&difference(body,color(*border))>=46){
  const auto idx=size_t(border-rim.begin());
  // A thin gray transition between solid ink and paper is antialiasing.
  // Do not enlarge that transition into a gray outline on translated type.
  if(outN&&border->count<rimN*.50){
   const Color rimColor=color(*border),paper=color(*mode(outside));int direction=0,projection=0;
   for(int k=0;k<3;++k){int delta=int(paper[k])-body[k];direction+=delta*delta;projection+=(int(rimColor[k])-body[k])*delta;}
   if(direction&&projection>0&&projection<direction){
    Color blend{};for(int k=0;k<3;++k)blend[k]=uint8_t(body[k]+(int(paper[k])-body[k])*double(projection)/direction);
    if(difference(blend,rimColor)<12)return result;
   }
  }
  if(!outN||double(border->count)/rimN>double(outside[idx].count)/outN+.06)result["stroke"]=hex_color(color(*border));
 }
 if(result["stroke"].is_null()){
  auto outlined=small_outlined_strokes(image,bounds,ink,body);if(!outlined.is_null())return outlined;
 }
 return result;
}
}
