#include "../native/restoration_flat_paper.hpp"
#include <cassert>
#include <iostream>

enum class Surface { dark, crossing, color, screen, intact, gradient, hatch, oneSided, darkIntact };

static void check(Surface surface, bool effect, bool expectChange) {
 constexpr int w=192,h=128;
 PageImage page{w,h,std::vector<uint8_t>(w*h*3)};
 RestorationMask mask;
 mask.bounds={84,50,108,78};
 mask.margin=3;
 mask.pixels.resize(24*28);
 std::vector<uint8_t> rgba(w*h*4);
 for(int y=0;y<h;++y)for(int x=0;x<w;++x){
  const int i=y*w+x;
  const bool inBox=x>=84&&x<108&&y>=50&&y<78;
  const bool owned=inBox&&(x<92||y>61);
  const bool dark=surface==Surface::dark||surface==Surface::crossing||surface==Surface::color||surface==Surface::darkIntact;
  uint32_t hash=uint32_t(y*48+x%48+1)*2654435761u;
  hash^=hash>>16;hash*=2246822519u;hash^=hash>>13;
  int ground=dark?22:65+int(hash%130);
  if(surface==Surface::crossing&&y==64)ground=240;
  if(surface==Surface::gradient)ground=(x+y)/2;
  if(surface==Surface::hatch)ground=((x+y)%9<3)?60:190;
  if(surface==Surface::oneSided&&x<65)ground=240;
  for(int c=0;c<3;++c)page.rgb[3*i+c]=uint8_t(owned&&dark?235:ground);
  if(owned&&surface==Surface::color)page.rgb[3*i]=128;
  if(owned&&surface==Surface::dark&&y==65)for(int c=0;c<3;++c)page.rgb[3*i+c]=4;
  if(inBox)mask.pixels[(y-50)*24+x-84]=owned;
  mask.count+=owned;
  // Include a transparent hole inside the binary mask and an unrelated
  // opaque patch outside it to check both halves of the ownership test.
  rgba[4*i+3]=(owned&&(x!=90||y!=66))||(x==70&&y==64)?255:0;
  for(int c=0;c<3;++c)rgba[4*i+c]=uint8_t(surface==Surface::darkIntact?24:surface==Surface::intact?ground:128);
 }
 const auto before=rgba;
 restoration_flat_paper(page,mask,rgba,effect);
 size_t changed=0;
 for(int y=0;y<h;++y)for(int x=0;x<w;++x){
  const int i=y*w+x;
  assert(rgba[4*i+3]==before[4*i+3]);
  if(std::equal(before.begin()+4*i,before.begin()+4*i+3,rgba.begin()+4*i))continue;
  assert(x>=84&&x<108&&y>=50&&y<78&&mask.pixels[(y-50)*24+x-84]&&rgba[4*i+3]);
  if(surface==Surface::dark&&y==65)assert(rgba[4*i]==4);
  ++changed;
 }
 assert((changed>0)==expectChange);
}
static void check_dark_stroke_beside_grass(){
 constexpr int w=80,h=72;
 PageImage page{w,h,std::vector<uint8_t>(w*h*3,22)};
 RestorationMask mask;
 mask.bounds={22,28,55,40};
 mask.pixels.resize(33*12);
 mask.margin=3;
 std::vector<uint8_t> rgba(w*h*4),expected(w*h*4);
 for(int y=0;y<h;++y)for(int x=0;x<w;++x){
  const bool left=x>=22&&x<26&&y>=28&&y<40;
  const bool right=x>=50&&x<55&&y>=28&&y<40;
  // The blade crosses the right stroke and exits the whole effect's dark collar.
  const bool grass=y>=32&&x==52+(y-32)/4;
  const int i=y*w+x;
  if(left||right){mask.pixels[(y-28)*33+x-22]=1;++mask.count;}
  std::fill_n(page.rgb.begin()+3*i,3,grass?164:(left||right?235:22));
  const uint8_t restored=grass?164:(left||right?128:22);
  std::fill_n(rgba.begin()+4*i,3,restored);
  std::fill_n(expected.begin()+4*i,3,left?22:restored);
  rgba[4*i+3]=expected[4*i+3]=(left||right)?255:0;
 }
 restoration_flat_paper(page,mask,rgba,true);
 assert(rgba==expected);
}

int main(){
 check_dark_stroke_beside_grass();
 check(Surface::dark,true,true);
 check(Surface::screen,true,true);
 for(auto surface:{Surface::crossing,Surface::color,Surface::intact,Surface::gradient,Surface::hatch,Surface::oneSided,Surface::darkIntact})check(surface,true,false);
 check(Surface::screen,false,false);
 check(Surface::dark,false,false);
 std::cout<<"effect tone controls passed\n";
}
