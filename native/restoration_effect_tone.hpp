#pragma once
#include "restoration_mask.hpp"
#include "restoration_screen_phase.hpp"

// Local evidence is measured on the original page, excluding every authorized
// restoration pixel (including neighboring regions in the same RGBA layer).
namespace restoration_effect_tone {
struct Samples {
 int count=0, pairs=0, minValue=255, maxValue=0, chroma=0;
 double sum=0, squares=0, horizontal=0, vertical=0, xx=0, xy=0, yy=0;
 std::array<int,3> channels{};
 void add(const uint8_t* pixel){
  const int low=std::min({pixel[0],pixel[1],pixel[2]}), high=std::max({pixel[0],pixel[1],pixel[2]});
  minValue=std::min(minValue,low);maxValue=std::max(maxValue,high);chroma=std::max(chroma,high-low);
  const int v=pixel[1];sum+=v;squares+=v*v;++count;
  for(int c=0;c<3;++c)channels[c]+=pixel[c];
 }
 double mean()const{return sum/count;}
 double deviation()const{return std::sqrt(std::max(0.,squares/count-mean()*mean()));}
 bool grain()const{
  if(count<24||pairs<12||chroma>12||deviation()<26)return false;
  // Require substantial fine-scale contrast on both axes. Smooth gradients,
  // a single contour and parallel hatching are poor texture exemplars.
  const double lo=std::min(horizontal,vertical)/pairs,hi=std::max(horizontal,vertical)/pairs;
  const double anisotropy=std::hypot(xx-yy,2*xy)/std::max(1.,xx+yy);
  return anisotropy<.72 && lo>16 && lo>deviation()*.44 && lo>hi*.52;
 }
 bool agrees(const Samples& b)const{
  return grain()&&b.grain()&&std::abs(mean()-b.mean())<=16&&
    std::abs(deviation()-b.deviation())<=12&&
    std::abs(horizontal/pairs-b.horizontal/b.pairs)<12&&std::abs(vertical/pairs-b.vertical/b.pairs)<12;
 }
};

// A narrow collar on a partially detected white stroke may still contain the
// stroke itself. Require a closed, uniformly dark frame around the entire
// effect and verify that its bright foreground is predominantly mask-owned.
struct DarkUpdate {size_t pixel; std::array<uint8_t,3> rgb;};
inline bool dark_field(const PageImage& source,const RestorationMask& mask,std::vector<uint8_t>& rgba,size_t& changed,
                       const std::vector<uint8_t>* distance=nullptr,std::vector<DarkUpdate>* pending=nullptr){
 const int mw=mask.bounds[2]-mask.bounds[0];
 int x0=mask.bounds[2],x1=mask.bounds[0],y0=mask.bounds[3],y1=mask.bounds[1];
 for(size_t n=0;n<mask.pixels.size();++n)if(mask.pixels[n]){
  const int x=mask.bounds[0]+n%mw,y=mask.bounds[1]+n/mw;
  x0=std::min(x0,x);x1=std::max(x1,x+1);y0=std::min(y0,y);y1=std::max(y1,y+1);
 }
 if(x1<=x0||y1<=y0||x1-x0>256||y1-y0>256)return false;
 for(int pad:{6,8,10,12}){
  if(x0-pad<0||y0-pad<0||x1+pad>source.width||y1+pad>source.height)continue;
  Samples frame; int siblingSamples=0, siblingMin=255, siblingMax=0;
  const auto local=[&](int x,int y){return size_t(y-mask.bounds[1])*mw+x-mask.bounds[0];};
  for(int y=y0-pad;y<y1+pad;++y)for(int x=x0-pad;x<x1+pad;++x){
   if(distance){
    const int d=(*distance)[local(x,y)];
    if(d<=pad-3||d>pad)continue;
   }else if(x>=x0-pad+3&&x<x1+pad-3&&y>=y0-pad+3&&y<y1+pad-3)continue;
   const auto i=size_t(y)*source.width+x;
   frame.add(source.rgb.data()+3*i);
   if(distance&&rgba[4*i+3]){
    ++siblingSamples;
    for(int c=0;c<3;++c){siblingMin=std::min(siblingMin,int(rgba[4*i+c]));siblingMax=std::max(siblingMax,int(rgba[4*i+c]));}
   }
  }
  if(frame.maxValue>48||frame.maxValue-frame.minValue>16||frame.deviation()>2.0)continue;
  std::array<int,3> background{};
  for(int c=0;c<3;++c)background[c]=(frame.channels[c]+frame.count/2)/frame.count;
  if(*std::max_element(background.begin(),background.end())<=9)continue;
  if(distance&&(siblingSamples*20>frame.count||
     (siblingSamples&&(siblingMin<*std::max_element(background.begin(),background.end())-8||
                       siblingMax>*std::min_element(background.begin(),background.end())+8))))continue;
  int ink=0,ownedInk=0,residual=0; bool neutral=true;
  for(int y=y0-pad;y<y1+pad;++y)for(int x=x0-pad;x<x1+pad;++x){
   if(distance&&(*distance)[local(x,y)]>pad)continue;
   const auto i=size_t(y)*source.width+x;
   const auto* p=source.rgb.data()+3*i;
   if(p[1]<background[1]+40)continue;
   if(std::max({p[0],p[1],p[2]})-std::min({p[0],p[1],p[2]})>18)neutral=false;
   ++ink;
   if(x>=x0&&x<x1&&y>=y0&&y<y1&&mask.pixels[local(x,y)]){
    ++ownedInk;
    if(distance&&rgba[4*i+3]&&rgba[4*i+1]>background[1]+32)++residual;
   }
  }
  if((distance&&residual<8)||!neutral||ink<12||2*ownedInk<=ink||ownedInk<mask.count*.15)continue;
  for(size_t n=0;n<mask.pixels.size();++n)if(mask.pixels[n]){
   const auto i=size_t(mask.bounds[1]+n/mw)*source.width+mask.bounds[0]+n%mw;
   auto* dst=rgba.data()+4*i; if(!dst[3])continue;
   // An already plausible LaMa value needs no correction.
   if(std::abs(dst[0]-background[0])<=8&&std::abs(dst[1]-background[1])<=8&&std::abs(dst[2]-background[2])<=8)continue;
   const auto* src=source.rgb.data()+3*i;
   // Keep the original grain and darker line art where the bright glyph did not cover it.
   const bool paper=src[0]<=background[0]+6&&src[1]<=background[1]+6&&src[2]<=background[2]+6;
   std::array<uint8_t,3> rgb{};
   for(int c=0;c<3;++c)rgb[c]=uint8_t(paper?src[c]:background[c]);
   const bool differs=!std::equal(rgb.begin(),rgb.end(),dst);
   if(differs&&pending)pending->push_back({i,rgb});
   else if(differs)std::copy(rgb.begin(),rgb.end(),dst);
   changed+=differs;
  }
  return true;
 }
 return false;
}

// Only retry a failed whole-effect dark-field proof when there are disconnected
// mask islands. One island reaching illustration must not authorize a neighbor.
inline size_t dark_islands(const PageImage& source,const RestorationMask& mask,std::vector<uint8_t>& rgba){
 const int w=mask.bounds[2]-mask.bounds[0],h=mask.bounds[3]-mask.bounds[1];
 std::vector<uint8_t> seen(mask.pixels.size());
 std::vector<DarkUpdate> pending;
 size_t changed=0;
 for(int start=0;start<w*h;++start){
  if(seen[start]||!mask.pixels[start])continue;
  std::vector<int> component{start};
  seen[start]=1;
  int x0=w,y0=h,x1=0,y1=0,bright=0;
  for(size_t k=0;k<component.size();++k){
   const int p=component[k],x=p%w,y=p/w;
   x0=std::min(x0,x);x1=std::max(x1,x+1);y0=std::min(y0,y);y1=std::max(y1,y+1);
   const auto i=size_t(mask.bounds[1]+y)*source.width+mask.bounds[0]+x;
   if(rgba[4*i+3]&&rgba[4*i+1]>41&&source.rgb[3*i+1]>49)++bright;
   for(int dy=-1;dy<=1;++dy)for(int dx=-1;dx<=1;++dx){
    const int nx=x+dx,ny=y+dy;
    if(nx<0||ny<0||nx>=w||ny>=h)continue;
    const int n=ny*w+nx;
    if(mask.pixels[n]&&!seen[n]){seen[n]=1;component.push_back(n);}
   }
  }
  if(component.size()==mask.count)return 0;
  if(bright<8||x1-x0>256||y1-y0>256)continue;
  constexpr int radius=12;
  RestorationMask island;
  island.bounds={std::max(0,mask.bounds[0]+x0-radius),std::max(0,mask.bounds[1]+y0-radius),
                 std::min(source.width,mask.bounds[0]+x1+radius),std::min(source.height,mask.bounds[1]+y1+radius)};
  const int iw=island.bounds[2]-island.bounds[0],ih=island.bounds[3]-island.bounds[1];
  island.count=component.size();island.pixels.resize(size_t(iw)*ih);
  // Manhattan distance defines complete three-pixel rings, including holes.
  std::vector<uint8_t> distance(island.pixels.size(),radius+1);
  for(int p:component){
   const int x=mask.bounds[0]+p%w-island.bounds[0],y=mask.bounds[1]+p/w-island.bounds[1];
   island.pixels[y*iw+x]=1;distance[y*iw+x]=0;
  }
  for(int y=0;y<ih;++y)for(int x=0;x<iw;++x){
   auto& d=distance[y*iw+x];
   if(x)d=std::min<int>(d,1+distance[y*iw+x-1]);
   if(y)d=std::min<int>(d,1+distance[(y-1)*iw+x]);
  }
  for(int y=ih-1;y>=0;--y)for(int x=iw-1;x>=0;--x){
   auto& d=distance[y*iw+x];
   if(x+1<iw)d=std::min<int>(d,1+distance[y*iw+x+1]);
   if(y+1<ih)d=std::min<int>(d,1+distance[(y+1)*iw+x]);
  }
  dark_field(source,island,rgba,changed,&distance,&pending);
 }
 for(const auto& update:pending)std::copy(update.rgb.begin(),update.rgb.end(),rgba.data()+4*update.pixel);
 return changed;
}

// A whole tile is authorized only by independent untouched samples on both
// sides plus the surviving local background. Keep a stable source offset so
// adjacent accepted tiles continue the same original screen.
inline size_t correct(const PageImage& source,const RestorationMask& mask,std::vector<uint8_t>& rgba){
 constexpr int tile=8, radius=32, offset=48;
 const int width=source.width,height=source.height,mw=mask.bounds[2]-mask.bounds[0];
 auto at=[&](int x,int y){return size_t(y)*width+x;};
 auto sample=[&](int x0,int y0,int x1,int y1,bool filled=false){
  Samples s;
  for(int y=y0;y<y1;++y)for(int x=x0;x<x1;++x){
   const auto i=at(x,y);
   if((rgba[4*i+3]!=0)!=filled)continue;
   const auto* pix=filled?rgba.data()+4*i:source.rgb.data()+3*i;s.add(pix);
   if(x+1==x1||y+1==y1||(rgba[4*(i+1)+3]!=0)!=filled||(rgba[4*(i+width)+3]!=0)!=filled)continue;
   const int step=filled?4:3;
   const int gx=pix[step+1]-pix[1],gy=pix[size_t(step)*width+1]-pix[1];
   s.horizontal+=std::abs(gx);s.vertical+=std::abs(gy);
   s.xx+=gx*gx;s.xy+=gx*gy;s.yy+=gy*gy;++s.pairs;
  }
  return s;
 };
 auto owned=[&](int x,int y){
  return x>=mask.bounds[0]&&x<mask.bounds[2]&&y>=mask.bounds[1]&&y<mask.bounds[3]&&
    mask.pixels[size_t(y-mask.bounds[1])*mw+x-mask.bounds[0]]&&rgba[4*at(x,y)+3];
 };
 size_t changed=0;
 if(dark_field(source,mask,rgba,changed))return changed;
 const int leftTile=mask.bounds[0]/tile,topTile=mask.bounds[1]/tile;
 const int cols=(mask.bounds[2]-1)/tile-leftTile+1,rows=(mask.bounds[3]-1)/tile-topTile+1;
 std::vector<uint8_t> accepted(size_t(cols+2)*(rows+2));
 auto cell=[&](int x,int y){return (y/tile-topTile+1)*(cols+2)+x/tile-leftTile+1;};
 for(int y=topTile*tile;y<mask.bounds[3];y+=tile)for(int x=(mask.bounds[0]/tile)*tile;x<mask.bounds[2];x+=tile){
  if(x-offset-4<0||x+tile+offset+4>width||y-radius<0||y+tile+radius>height)continue;
  int pixels=0;for(int j=y;j<y+tile;++j)for(int i=x;i<x+tile;++i)pixels+=owned(i,j);
  if(!pixels)continue;
  const auto left=sample(x-offset-4,y-4,x+tile-offset+4,y+tile+4);
  const auto right=sample(x+offset-4,y-4,x+tile+offset+4,y+tile+4);
  if(left.count!=256||right.count!=256)continue;
  if(!left.agrees(right))continue;
  bool supported=true;
  for(int dy:{-1,1})for(int dx:{-1,1}){
   const int cx=x+tile/2,cy=y+tile/2;
   const Samples q=sample(cx+(dx<0?-radius:0),cy+(dy<0?-radius:0),cx+(dx<0?0:radius),cy+(dy<0?0:radius));
   if(!q.agrees(left)||!q.agrees(right))supported=false;
  }
  if(!supported)continue;
  const Samples fill=sample(x,y,x+tile,y+tile,true);
   if(fill.pairs<8||fill.horizontal/fill.pairs>.68*left.horizontal/left.pairs||
      fill.vertical/fill.pairs>.68*left.vertical/left.pairs||std::abs(fill.mean()-left.mean())>30)continue;
  accepted[cell(x,y)]=1;
 }
 for(int y=topTile*tile;y<mask.bounds[3];y+=tile)for(int x=leftTile*tile;x<mask.bounds[2];x+=tile){
  const int k=cell(x,y),stride=cols+2;
  if(!accepted[k])continue;
  for(int j=y;j<y+tile;++j)for(int i=x;i<x+tile;++i)if(owned(i,j)){
   const auto index=at(i,j);auto* dst=rgba.data()+index*4;
   const auto* donor=source.rgb.data()+at(i-offset,j)*3;bool updated=false;
   // Feather where evidence ends. Adjacent validated tiles share the same
   // unshifted donor phase with each other, without seams between them.
   const int blend=std::min({4,accepted[k-1]?4:i-x+1,accepted[k+1]?4:x+tile-i,
     accepted[k-stride]?4:j-y+1,accepted[k+stride]?4:y+tile-j});
   for(int c=0;c<3;++c){
    const int value=(blend*donor[c]+(4-blend)*dst[c]+2)/4;
    updated|=dst[c]!=value;dst[c]=uint8_t(value);
   }
   changed+=updated;
  }
 }
 changed+=dark_islands(source,mask,rgba);
 return changed+restoration_screen_phase::correct(source,mask,rgba);
}
}
