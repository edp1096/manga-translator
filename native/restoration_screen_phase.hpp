#pragma once
#include "restoration_mask.hpp"

namespace restoration_screen_phase {

// All coordinates below refer to a bounded source crop. Summed areas are used
// for constant-time local means and for checking the entire translated donor.
struct Integral {
 int stride;
 std::vector<double> prefix;
 Integral(const std::vector<float>& values,int w,int h):stride(w+1),prefix(size_t(w+1)*(h+1)){
  for(int y=0;y<h;++y){
   double row=0;
   for(int x=0;x<w;++x){
    row+=values[y*w+x];
    prefix[(y+1)*stride+x+1]=prefix[y*stride+x+1]+row;
   }
  }
 }
 double sum(int x,int y,int right,int bottom)const{
  return prefix[bottom*stride+right]-prefix[y*stride+right]-prefix[bottom*stride+x]+prefix[y*stride+x];
 }
};

inline std::vector<float> average(const std::vector<float>& values,int w,int h,int radius){
 Integral integral(values,w,h);
 std::vector<float> result(values.size());
 for(int y=0;y<h;++y)for(int x=0;x<w;++x){
  const int l=std::max(0,x-radius),r=std::min(w,x+radius+1);
  const int t=std::max(0,y-radius),b=std::min(h,y+radius+1);
  result[y*w+x]=float(integral.sum(l,t,r,b)/((r-l)*(b-t)));
 }
 return result;
}

struct Features {float fine,medium,tone;};
struct Donor {int offset;double score,bias;};

inline size_t transfer(const PageImage& page,const Box& bounds,const std::vector<int>& component,
                       int maskWidth,const RestorationMask& mask,std::vector<uint8_t>& rgba){
 const Box& maskBox=mask.bounds;
 constexpr int reach=64,collar=11,pad=collar+4;
 const Box box=expand_box(bounds,reach+pad,page.width,page.height);
 const int w=box[2]-box[0],h=box[3]-box[1];
 const int l=bounds[0]-box[0],r=bounds[2]-box[0],t=bounds[1]-box[1],b=bounds[3]-box[1];
 if(l<pad||t<pad||w-r<pad||h-b<pad)return 0;
 auto pageIndex=[&](int p){return size_t(box[1]+p/w)*page.width+box[0]+p%w;};
 std::vector<float> source(w*h),base(w*h),excluded(w*h),owned(w*h);
 for(int i=0;i<w*h;++i){
  const size_t j=pageIndex(i);const auto* s=&page.rgb[j*3];
  source[i]=s[1];base[i]=rgba[4*j+3]?rgba[4*j+1]:s[1];
  const int x=box[0]+i%w,y=box[1]+i/w;
  const bool masked=x>=maskBox[0]&&x<maskBox[2]&&y>=maskBox[1]&&y<maskBox[3]&&
                    mask.pixels[(y-maskBox[1])*maskWidth+x-maskBox[0]];
  excluded[i]=masked||rgba[4*j+3]||std::max({s[0],s[1],s[2]})-std::min({s[0],s[1],s[2]})>12;
 }
 std::vector<int> fill;fill.reserve(component.size());
 for(int i:component){
  int p=(i/maskWidth+maskBox[1]-box[1])*w+i%maskWidth+maskBox[0]-box[0];
  const auto j=pageIndex(p);
  for(const auto* rgb:{page.rgb.data()+3*j,static_cast<const uint8_t*>(rgba.data())+4*j})
   if(std::max({rgb[0],rgb[1],rgb[2]})-std::min({rgb[0],rgb[1],rgb[2]})>12)return 0;
  fill.push_back(p);owned[p]=1;
 }
 Integral bad(excluded,w,h),ink(owned,w,h);
 std::vector<int> ring;
 std::array<int,4> counts{};
 std::array<double,4> gx{},gy{},xx{},xy{},yy{},tones{};
 for(int y=t-collar;y<b+collar;++y)for(int x=l-collar;x<r+collar;++x){
  if(bad.sum(x-4,y-4,x+5,y+5)>0 ||
     ink.sum(std::max(0,x-collar),std::max(0,y-collar),std::min(w,x+collar+1),std::min(h,y+collar+1))==0)continue;
  const int p=y*w+x,q=(2*y>=b+t)*2+(2*x>=l+r);
  const double dx=source[p+1]-source[p],dy=source[p+w]-source[p];
  ring.push_back(p);++counts[q];tones[q]+=source[p];
  gx[q]+=std::abs(dx);gy[q]+=std::abs(dy);xx[q]+=dx*dx;yy[q]+=dy*dy;xy[q]+=dx*dy;
 }
 // Every side must exhibit two-dimensional grain. Reject a flat area, a
 // directional panel edge, or a transition between unrelated fields.
 for(int q=0;q<4;++q){
  if(counts[q]<24||std::min(gx[q],gy[q])<std::max(15.*counts[q],.52*std::max(gx[q],gy[q]))||
     std::hypot(xx[q]-yy[q],2*xy[q])>.73*(xx[q]+yy[q]))return 0;
  tones[q]/=counts[q];
 }
 if(*std::max_element(tones.begin(),tones.end())-*std::min_element(tones.begin(),tones.end())>44)return 0;
 // A continuous narrow ink or paper line entering the mask is drawing.
 // Require a consistent center and contrast on both flanks in untouched source.
 constexpr int directions[][2]={{2,0},{0,2},{2,2},{2,-2},{2,1},{2,-1},{1,2},{1,-2}};
 for(int p:ring){
  if(source[p]>65 && source[p]<200)continue;
  const int cx=p%w,cy=p/w;
  if(cx<10||cy<10||cx+10>=w||cy+10>=h)continue;
  for(const auto& d:directions){
   int n=0;double left=0,right=0,minimum=255,maximum=0;
   // A line that only runs parallel to the glyph cannot be crossed by this fill.
   bool enters=false;
   for(int k=-18;k<=18 && !enters;++k){
    int x=cx+k*d[0]/2,y=cy+k*d[1]/2;
    enters=x>=0 && x<w && y>=0 && y<h && owned[y*w+x]!=0;
   }
   if(!enters)continue;
   const int normal=(d[0]*3)/2*w-(d[1]*3)/2;
   for(int k=-9;k<=9;++k){
    const int x=cx+k*d[0]/2,y=cy+k*d[1]/2;
    if(x<3||x+3>=w||y<3||y+3>=h)continue;
    const int j=y*w+x;
    if(excluded[j]||excluded[j-normal]||excluded[j+normal])continue;
    minimum=std::min(minimum,double(source[j]));maximum=std::max(maximum,double(source[j]));
    if(maximum-minimum>20)break;
    ++n;left+=source[j-normal]-source[j];right+=source[j+normal]-source[j];
   }
   const double polarity=source[p]<128?1.:-1.;
   if(n>=16 && maximum-minimum<=20 && polarity*left>=45*n && polarity*right>=45*n)return 0;
  }
 }
 auto small=average(source,w,h,1),broad=average(source,w,h,4);
 auto guide=average(base,w,h,1);
 std::vector<Features> feat(w*h);
 std::vector<float> power(w*h);
 for(int i=0;i<w*h;++i){
  feat[i]={source[i]-small[i],small[i]-broad[i],source[i]};
  power[i]=(base[i]-guide[i])*(base[i]-guide[i]);
 }
 double ringPower=0,fillPower=0;
 for(int i:ring)ringPower+=power[i];
 for(int i:fill)fillPower+=power[i];
 ringPower/=ring.size();fillPower/=fill.size();
 if(ringPower<180||fillPower>.72*ringPower)return 0;

 // Rank translations by centered correlation at print-dot and background
 // pattern scales. The independent remainder of the collar validates phase.
 std::vector<int> probe,validation;
 const size_t limit=std::min<size_t>(240,ring.size()/2);
 for(size_t i=0;i<ring.size();++i){
  if((i+1)*limit/ring.size()!=i*limit/ring.size())probe.push_back(ring[i]);
  else validation.push_back(ring[i]);
 }
 // Each accepted donor must supply every copied 3x3 footprint. Collar
 // comparisons may skip obscured samples, so their 9x9 feature never reads ink.
 std::vector<uint8_t> usable(w*h);
 for(int y=4;y<h-4;++y)for(int x=4;x<w-4;++x)
  usable[y*w+x]=bad.sum(x-4,y-4,x+5,y+5)==0;
 auto compare=[&](const std::vector<int>& points,int offset){
  double af=0,bf=0,am=0,bm=0,ff=0,mm=0,aa=0,bb=0,cc=0,dd=0,bias=0;
  size_t used=0;
  for(int i:points){
   if(!usable[i+offset])continue;
   ++used;
   const auto a=feat[i],v=feat[i+offset];
   af+=a.fine;bf+=v.fine;am+=a.medium;bm+=v.medium;bias+=v.tone-a.tone;
   aa+=a.fine*a.fine;bb+=v.fine*v.fine;cc+=a.medium*a.medium;dd+=v.medium*v.medium;
   ff+=a.fine*v.fine;mm+=a.medium*v.medium;
  }
  if(used*5<points.size()*4)return Donor{offset,-1.,0.};
  const double n=double(used);aa-=af*af/n;bb-=bf*bf/n;cc-=am*am/n;dd-=bm*bm/n;
  const double high=(ff-af*bf/n)/std::sqrt(std::max(1.,aa*bb)),mid=(mm-am*bm/n)/std::sqrt(std::max(1.,cc*dd));
  double score=(high+mid)*.5;
  if(std::abs(bias/n)>24||bb<.50*aa||bb>1.85*aa||dd<.45*cc||dd>2.1*cc||high<.17||mid<.015)score=-1;
  return Donor{offset,score,bias/n};
 };
 std::vector<Donor> candidates;
 for(int dy=std::max(-reach,pad-t);dy<=std::min(reach,h-pad-b);++dy)
  for(int dx=std::max(-reach,pad-l);dx<=std::min(reach,w-pad-r);++dx){
   if(bad.sum(l+dx-1,t+dy-1,r+dx+1,b+dy+1)>0)continue;
   auto donor=compare(probe,dy*w+dx);if(donor.score>.15)candidates.push_back(donor);
  }
 auto better=[](const Donor& a,const Donor& b){return a.score>b.score;};
 const size_t shortlist=std::min<size_t>(48,candidates.size());
 std::partial_sort(candidates.begin(),candidates.begin()+shortlist,candidates.end(),better);candidates.resize(shortlist);
 std::vector<Donor> donors;
 for(auto c:candidates){
  auto confirmed=compare(validation,c.offset);
  if(confirmed.score<.14)continue;
  confirmed.score=(confirmed.score*validation.size()+c.score*probe.size())/ring.size();
  donors.push_back(confirmed);
 }
 if(donors.size()<4)return 0;
 std::sort(donors.begin(),donors.end(),better);if(donors.size()>12)donors.resize(12);
 auto low=average(base,w,h,3),energy=average(power,w,h,4);
 size_t changed=0;
 for(int i:fill){
  const double strength=std::sqrt(energy[i]/ringPower);
  const double mix=std::clamp((.92-strength)/.36,0.,1.);
  if(mix<=0)continue;
  const double target=low[i]+1.8*(guide[i]-low[i]);
  double detail=0,weights=0;
  for(const auto& donor:donors){
   const int j=i+donor.offset;
   const double diff=(small[j]-donor.bias-target)/26.,weight=1./(1.+diff*diff);
   detail+=weight*feat[j].fine;weights+=weight;
  }
  const double replacement=low[i]+2.15*(guide[i]-low[i])+1.5*detail/weights;
  const int delta=int(std::lround(mix*(replacement-base[i])));
  auto* dst=rgba.data()+pageIndex(i)*4;bool differs=false;
  for(int c=0;c<3;++c){const int value=std::clamp(int(dst[c])+delta,0,255);differs|=value!=dst[c];dst[c]=uint8_t(value);}
  changed+=differs;
 }
 return changed;
}

inline size_t correct(const PageImage& page,const RestorationMask& mask,std::vector<uint8_t>& rgba){
 const Box box=mask.bounds;const int w=box[2]-box[0],h=box[3]-box[1];
 if(!mask.accepted()||!restoration_box(box,page)||mask.count>40000||mask.pixels.size()!=size_t(w)*h||
    rgba.size()!=size_t(page.width)*page.height*4)return 0;
 std::vector<uint8_t> seen(mask.pixels.size());size_t changed=0;
 for(int i=0;i<w*h;++i){
  if(!mask.pixels[i]||seen[i]||!rgba[(size_t(i/w+box[1])*page.width+box[0]+i%w)*4+3])continue;
  Box bounds{box[2],box[3],box[0],box[1]};std::vector<int> part{i};seen[i]=1;
  for(size_t k=0;k<part.size();++k){
   const int x=part[k]%w,y=part[k]/w,px=box[0]+x,py=box[1]+y;
   bounds={std::min(bounds[0],px),std::min(bounds[1],py),std::max(bounds[2],px+1),std::max(bounds[3],py+1)};
   for(int ny=std::max(0,y-1);ny<=std::min(h-1,y+1);++ny)for(int nx=std::max(0,x-1);nx<=std::min(w-1,x+1);++nx){
    const int j=ny*w+nx;
    if(!seen[j]&&mask.pixels[j]&&rgba[(size_t(ny+box[1])*page.width+box[0]+nx)*4+3]){seen[j]=1;part.push_back(j);}
   }
  }
  if(part.size()<96||part.size()>6144||bounds[2]-bounds[0]>128||bounds[3]-bounds[1]>128)continue;
  changed+=transfer(page,bounds,part,w,mask,rgba);
 }
 return changed;
}
}
