#pragma once
#include "image_ops.hpp"
namespace sound_effect {
// Work in the bounded source crop. Eight-connected dark ink and four-connected
// holes preserve diagonal rims without joining their light interiors.
inline std::vector<int> label_pixels(const std::vector<uint8_t>& bits,int w,int h,bool eight,std::vector<std::vector<int>>& parts){
 std::vector<int> labels(bits.size(),-1);
 for(int i=0;i<int(bits.size());++i){
  if(!bits[i]||labels[i]>=0)continue;
  int id=int(parts.size());parts.emplace_back(1,i);auto& part=parts.back();labels[i]=id;
  for(size_t k=0;k<part.size();++k){
   const int x=part[k]%w,y=part[k]/w;
   for(int ny=std::max(0,y-1);ny<=std::min(h-1,y+1);++ny)for(int nx=std::max(0,x-1);nx<=std::min(w-1,x+1);++nx){
    if(!eight&&nx!=x&&ny!=y)continue;
    const int next=ny*w+nx;if(!bits[next]||labels[next]>=0)continue;
    labels[next]=id;part.push_back(next);
   }
  }
 }
 return labels;
}
inline bool source_ink_near(const std::vector<uint8_t>& mask,int i,int w,int h){
 const int x=i%w,y=i/w;
 return mask[i]||(x&&mask[i-1])||(x+1<w&&mask[i+1])||(y&&mask[i-w])||(y+1<h&&mask[i+w]);
}
inline json outlined_paint(const PageImage& im,const Box& crop,const std::vector<uint8_t>& seeds,const Color& dark){
 const int w=crop[2]-crop[0],h=crop[3]-crop[1];std::vector<uint8_t> rim(seeds.size());
 auto rgb=[&](int i){return &im.rgb[(size_t(crop[1]+i/w)*im.width+crop[0]+i%w)*3];};
 size_t darkCount=0;
 for(int i=0;i<int(seeds.size());++i){const auto* c=rgb(i);if(source_ink_near(seeds,i,w,h)&&std::max({c[0],c[1],c[2]})<100){rim[i]=1;++darkCount;}}
 if(darkCount<24)return nullptr;
 std::vector<std::vector<int>> strokes,spaces;auto ids=label_pixels(rim,w,h,true,strokes);
 for(auto& bit:rim)bit=!bit;
 label_pixels(rim,w,h,false,spaces);
 std::set<int> rings;size_t lightCount=0;std::array<int64_t,3> sum{};
 for(const auto& part:spaces){
  if(part.size()<8)continue;
  int owner=-1;bool closed=true;size_t light=0;std::array<int64_t,3> local{};
  for(int pos:part){
   int x=pos%w,y=pos/w;if(!x||!y||x+1==w||y+1==h){closed=false;break;}
   for(int n:{pos-1,pos+1,pos-w,pos+w})if(ids[n]>=0){if(owner>=0&&owner!=ids[n])closed=false;owner=ids[n];}
   if(!closed)break;
   const auto* c=rgb(pos);if(std::min({c[0],c[1],c[2]})>170&&std::max({c[0],c[1],c[2]})-std::min({c[0],c[1],c[2]})<36){++light;for(int k=0;k<3;++k)local[k]+=c[k];}
  }
  if(!closed||owner<0||light<part.size()*.65||part.size()<strokes[owner].size()*.075||part.size()>strokes[owner].size()*4)continue;
  rings.insert(owner);lightCount+=light;for(int k=0;k<3;++k)sum[k]+=local[k];
 }
 size_t ringInk=0;for(int id:rings)ringInk+=strokes[id].size();
 if(rings.size()<3||ringInk<darkCount*.55||lightCount<ringInk*.18)return nullptr;
 Color fill{};for(int i=0;i<3;++i)fill[i]=uint8_t(sum[i]/lightCount);
 return {{"fill",hex_color(fill)},{"stroke",hex_color(dark)}};
}
inline std::vector<int> missing_source_marks(const PageImage& im,const Box& crop,const Box& box,const std::vector<uint8_t>& seeds,const Box& ink,bool dots,bool extender){
 const int w=crop[2]-crop[0],h=crop[3]-crop[1];const bool vertical=box[3]-box[1]>box[2]-box[0];
 int axis=vertical?1:0,len=box[axis+2]-box[axis],thickness=box[3-axis]-box[1-axis];
 if(len<thickness*2||area(ink)<=0||seeds.size()>400000)return {};
 std::vector<uint8_t> dark(seeds.size());
 for(int i=0;i<int(seeds.size());++i){const auto* c=&im.rgb[(size_t(crop[1]+i/w)*im.width+crop[0]+i%w)*3];dark[i]=std::max({c[0],c[1],c[2]})<80;}
 std::vector<std::vector<int>> parts;label_pixels(dark,w,h,true,parts);
 struct Dot{int along,cross;const std::vector<int>* part;};std::vector<Dot> tail;std::vector<int> result;
 for(const auto& part:parts){
  if(part.size()<3)continue;
  Box b={w,h,0,0};int support=0,first=std::numeric_limits<int>::max(),last=-1;
  for(int pos:part){int x=pos%w,y=pos/w;b={std::min(b[0],x),std::min(b[1],y),std::max(b[2],x+1),std::max(b[3],y+1)};
   if(seeds[pos]){int at=vertical?y:x;++support;first=std::min(first,at);last=std::max(last,at);}}
  if(!b[0]||!b[1]||b[2]==w||b[3]==h)continue;
  int length=b[axis+2]-b[axis],breadth=b[3-axis]-b[1-axis];
  if(extender&&length>=len*.22&&length>=breadth*5&&first<=b[axis]+length*.20&&last>=b[axis+2]-length*.20&&support>=part.size()*.20&&support<part.size()*.88){
   // Both ends of this same continuous source stroke were independently segmented.
   std::vector<bool> occupied(length);for(int pos:part)if(seeds[pos])occupied[(vertical?pos/w:pos%w)-b[axis]]=true;
   int gap=0,longest=0;for(bool hit:occupied){gap=hit?0:gap+1;longest=std::max(longest,gap);}
   if(longest>=length*.3){
    result.insert(result.end(),part.begin(),part.end());
    const int bw=b[2]-b[0]+2,bh=b[3]-b[1]+2;std::vector<uint8_t> spaces(size_t(bw)*bh,1);
    for(int pos:part)spaces[(pos/w-b[1]+1)*bw+pos%w-b[0]+1]=0;
    std::vector<std::vector<int>> holes;label_pixels(spaces,bw,bh,false,holes);
    for(const auto& hole:holes){if(hole.front()==0||hole.size()>part.size()*2)continue;
     for(int pos:hole)result.push_back((b[1]-1+pos/bw)*w+b[0]-1+pos%bw);}
   }
  }
  const int along=crop[axis]+b[axis],cross=crop[1-axis]+(b[1-axis]+b[3-axis])/2;
  if(dots&&!support&&along>=ink[axis+2]&&along<box[axis+2]+thickness*.15&&cross>=box[1-axis]&&cross<box[3-axis]&&length<=thickness*.22&&breadth<=thickness*.16&&length>=breadth*.65&&part.size()>=length*breadth*.48)
   tail.push_back({along,cross,&part});
 }
 if(tail.size()>=3&&tail.size()<=5){
  std::sort(tail.begin(),tail.end(),[](auto a,auto b){return a.along<b.along;});
  bool line=tail.front().along-ink[axis+2]<=thickness*.45&&tail.back().along>=box[axis+2]-thickness*.25;
  for(size_t i=1;i<tail.size();++i){int spacing=tail[i].along-tail[i-1].along;line&=spacing>=2&&spacing<=thickness*.55&&std::abs(tail[i].cross-tail.front().cross)<=std::max(2.,thickness*.09);}
  if(line)for(const auto& dot:tail)result.insert(result.end(),dot.part->begin(),dot.part->end());
 }
 return result;
}
}
