#include "../native/platform.hpp"
#include "../native/sound_effect_paint.hpp"
#include "../native/sound_effect.hpp"
#include <cassert>
static void check_readings(){
 const auto rules=read_json("control/internal/control/ja-ko-sounds.json");
 for(const auto* s:{"ッ","ン","っ","ん…","ッー","ン!"}){assert(sound_effect::only_sound_ending(s));assert(!sound_effect::reviewable(s));}
 for(const auto* s:{"グッ","ガリッ","ドン","ツ","ウギィッ"})assert(!sound_effect::only_sound_ending(s));
 assert(sound_effect::gloss(rules,"ガラララッ",json::array())=="드르르륵");
 assert(sound_effect::gloss(rules,"ガラガラ",json::array()).empty());
 assert(sound_effect::gloss(rules,"カチン",json::array()).empty());
 assert(sound_effect::gloss(rules,"カチン",json::array(),json::array({"カチッ"}))=="딸깍");
 assert(sound_effect::gloss(rules,"カチン",json::array({"火を借りてもいい？"}))=="딸깍");
 assert(sound_effect::korean_caption("콰직")&&sound_effect::korean_caption("윽")&&!sound_effect::korean_caption("KEEP"));
}

static void check_polarity(){
 const Box b{0,0,40,54};PageImage gray{40,54,std::vector<uint8_t>(40*54*3,148)};std::vector<uint8_t> ink(40*54);
 for(int center:{10,26,42})for(int y=center-4;y<=center+4;y++)for(int x=14;x<25;x++){
  const int i=y*40+x;ink[i]=1;auto tone=(std::abs(y-center)<=1&&x>=16&&x<=22)?20:242;
  std::fill_n(gray.rgb.begin()+i*3,3,tone);
 }
 auto positive=sound_effect::small_outlined_strokes(gray,b,ink,{242,242,242});
 assert(positive.is_object()&&positive.at("fill")=="#141414"&&positive.at("stroke")=="#f2f2f2");
 for(auto& v:gray.rgb)v=255-v;
 assert(sound_effect::small_outlined_strokes(gray,b,ink,{240,240,240}).is_null());
 assert(sound_effect::small_outlined_strokes(gray,b,std::vector<uint8_t>(ink.size()),{240,240,240}).is_null());
}

int main(){check_readings();check_polarity();}
