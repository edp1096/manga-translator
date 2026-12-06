#define STB_IMAGE_IMPLEMENTATION
#include "../native/platform.hpp"
#include "../native/sound_effect_mask.hpp"
#include <cassert>

using sound_effect::ProbabilityMap;

static void check_accent_ownership(){
 const int side=160;
 PageImage image{side,side,std::vector<uint8_t>(side*side*3,45)};
 ProbabilityMap whole{side,side,std::vector<uint8_t>(side*side)};
 Region owner{};owner.mask_side=40;owner.mask.assign(40*40,1);
 owner.cls=1;owner.score=.9;owner.box={40,30,92,97};
 const auto crop=expand_box(owner.box,8,side,side);
 int w=crop[2]-crop[0],h=crop[3]-crop[1];
 ProbabilityMap local{w,h,std::vector<uint8_t>(w*h),crop,&whole};
 auto index=[&](int x,int y){return (y-crop[1])*w+x-crop[0];};
 for(int y=31;y<96;++y)for(int x=0;x<5;++x)local.pixels[index(42+x+(y-31)*40/65,y)]=255;
 for(int y=40;y<=54;++y)local.pixels[index(81,y)]=255;
 for(int cy=10;cy<=12;++cy)owner.mask[cy*40+20]=0;
 json row={{"id",1},{"text","ガガガ"},{"bbox",owner.box}};
 auto run=[&](std::vector<Region> instances){
  return sound_effect::glyph_mask(local,image,instances.front(),instances,row,json::array({row}));
 };
 auto ordinary=run({owner});assert(ordinary.accepted()&&!ordinary.pixels[index(81,43)]);
 for(int y=40;y<=54;++y)local.accentCenters.push_back(index(81,y));
 auto measured=run({owner});assert(measured.accepted()&&measured.pixels[index(81,43)]);
 auto distant=owner;
 for(int y=9;y<=12;++y)for(int x=19;x<=21;++x)distant.mask[y*40+x]=0;
 auto separated=run({distant});assert(separated.accepted()&&!separated.pixels[index(81,43)]);
 Region peer=owner;peer.cls=2;peer.box={78,40,86,56};peer.mask.assign(40*40,1);
 assert(!run({owner,peer}).accepted());
}

int main(){
 check_accent_ownership();
 const int side=160;
 PageImage image{side,side,std::vector<uint8_t>(side*side*3,24)};
 ProbabilityMap whole{side,side,std::vector<uint8_t>(side*side)};
 Region owner{};
 owner.box={43,28,90,93};owner.mask_side=side;owner.mask.resize(side*side);
 owner.cls=1;owner.score=.91;
 auto draw=[&](Box box,bool owned,bool segmented){
  for(int y=box[1];y<box[3];++y)for(int x=box[0];x<box[2];++x){
   int i=y*side+x;std::fill_n(&image.rgb[3*i],3,245);
   owner.mask[i]=owned;
   if(segmented&&y<box[1]+12)whole.pixels[i]=255;
  }
 };
 draw({46,31,53,70},true,true);
 draw({76,50,85,89},true,false);
 draw({59,36,65,67},false,false); // Independently bright artwork between strokes.
 draw({86,80,88,108},false,false); // A disconnected bright line reaches the crop edge within the margin.
 auto segment=[&](const PageImage& enlarged){
  assert(*std::max_element(enlarged.rgb.begin(),enlarged.rgb.end())>200);
  ProbabilityMap local{enlarged.width,enlarged.height,std::vector<uint8_t>(enlarged.width*enlarged.height)};
  for(size_t i=0;i<local.pixels.size();++i)local.pixels[i]=enlarged.rgb[i*3]<55?255:0;
  return local;
 };
 auto detail=sound_effect::light_glyph_detail(image,owner,whole,"パチ",segment);
 assert(detail);
 json row={{"id",1},{"text","パチ"},{"bbox",owner.box}};
 std::vector<Region> instances{owner};auto rows=json::array({row});
 auto mask=sound_effect::glyph_mask(*detail,image,instances[0],instances,row,rows);
 if(!mask.accepted())std::cerr<<mask.reason<<std::endl;
 assert(mask.accepted());
 auto covered=[&](int x,int y){return mask.pixels[(y-mask.bounds[1])*(mask.bounds[2]-mask.bounds[0])+x-mask.bounds[0]];};
 assert(covered(50,68)&&covered(80,87)&&!covered(61,50)&&!covered(86,87));
 Region peer=owner;peer.cls=2;peer.box={75,49,86,90};instances.push_back(peer);
 assert(!sound_effect::glyph_mask(*detail,image,instances[0],instances,row,rows).accepted());
 auto blank=whole;std::fill(blank.pixels.begin(),blank.pixels.end(),0);
 assert(!sound_effect::light_glyph_detail(image,owner,blank,"パチ",segment));
 auto chromatic=image;chromatic.rgb[(40*side+50)*3]=0;
 assert(!sound_effect::light_glyph_detail(chromatic,owner,whole,"パチ",segment));
 std::vector<uint8_t> flat(90*100,155);
 assert(sound_effect::light_accent_pair({20,35,50,72},flat,90,100).score==0);
 std::cout<<"Light contours, competing artwork, bubble ownership, blank and colored sources passed.\n";
}
