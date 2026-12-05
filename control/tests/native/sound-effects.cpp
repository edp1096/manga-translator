#define STB_IMAGE_IMPLEMENTATION
#include "../../../native/platform.hpp"
#include "../../../native/sound_effect_mask.hpp"
#include <cassert>

static void colored_line_duplicates(){
 const int w=100,h=100;PageImage image{w,h,std::vector<uint8_t>(3*w*h,255)};
 sound_effect::ProbabilityMap fine{w,h,std::vector<uint8_t>(w*h)};
 Region a{1,1,.41f,{8,14,74,35},std::vector<uint8_t>(w*h,1),w};
 Region b{2,1,.29f,{5,19,94,71},std::vector<uint8_t>(w*h,1),w};
 json row={{"text","ガシャー...ン...!"}},peer={{"text","ガシャーン…"},{"bbox",b.box}};
 for(int block:{16,28,52})for(int y=21;y<28;++y)for(int x=block;x<block+5;++x){
  const int i=y*w+x;image.rgb[i*3+2]=0;fine.pixels[i]=250;
 }
 assert(sound_effect::duplicate_colored_line(fine,image,a,b,row,peer,2));
 peer["text"]="ガシュン";assert(!sound_effect::duplicate_colored_line(fine,image,a,b,row,peer,2));
 peer["text"]="ガシャーン";for(int x=10;x<60;++x)fine.pixels[60*w+x]=255;
 assert(!sound_effect::duplicate_colored_line(fine,image,a,b,row,peer,2));
}

int main(){
 colored_line_duplicates();
 const auto rules=read_json("control/internal/control/ja-ko-sounds.json");
 assert(sound_effect::gloss(rules,"パチパチ",json::array({"みんなで拍手！"}))=="짝짝");
 assert(sound_effect::gloss(rules,"パチパチ",json::array({"焚き火を見ろ"}))=="타닥타닥");
 assert(sound_effect::gloss(rules,"パチパチ",json::array()).empty());
 assert(sound_effect::gloss(rules,"ヒルルル",json::array())=="휘리리릭");
 assert(sound_effect::gloss(rules,"ひゅるるる",json::array({"すきま風だ"}))=="휘이잉");
 assert(sound_effect::gloss(rules,"バ",json::array())=="팟");
 assert(sound_effect::gloss(rules,"バッ",json::array({"床に叩きつけた"}))=="팍");
 assert(sound_effect::gloss(rules,"ば",json::array()).empty());
 assert(sound_effect::gloss(rules,"ババ",json::array()).empty());
 assert(sound_effect::reviewable("カチカチ")&&!sound_effect::reviewable("オオオ")&&!sound_effect::reviewable("www"));
 assert(sound_effect::reviewable("ワー")&&sound_effect::reviewable("ウ〜ウ〜")&&!sound_effect::reviewable("RAMENラーン"));
 assert(sound_effect::sized_reading("ドォォン")==sound_effect::sized_reading("ドオオン"));
 assert(sound_effect::korean_caption("딸깍")&&!sound_effect::korean_caption("?"));
 json wind={{"type","effect"},{"text","ビョコオオ"},{"bbox",{20,50,130,100}}},echo={{"type","effect"},{"text","ビョウビョウ"},{"bbox",{155,40,270,80}}};
 assert(sound_effect::scene_gloss(rules,wind,json::array({wind,echo}),json::array())=="휘이이잉");
 echo["bbox"]={155,500,270,580};assert(sound_effect::scene_gloss(rules,wind,json::array({wind,echo}),json::array()).empty());
 PageImage page{100,100,std::vector<uint8_t>(30000)};
 sound_effect::ProbabilityMap glyphs{100,100,std::vector<uint8_t>(10000)};
 Region owner{1,1,.92f,{20,20,52,48},std::vector<uint8_t>(10000),100};
 for(int y=20;y<48;++y)for(int x=20;x<52;++x)if(x<33||x>37){
  glyphs.pixels[100*y+x]=250;owner.mask[100*y+x]=1;
 }
 json row={{"id",1},{"bbox",owner.box},{"text","カチカチ"},{"translation","딸깍딸깍"},{"type","effect"},{"mode","tooltip"}};
 std::vector<Region> objects{owner};json rows=json::array({row});
 auto make=[&]{return sound_effect::glyph_mask(glyphs,page,objects.front(),objects,row,rows);};
 assert(make().accepted());
 Region neighbor=owner;neighbor.cls=0;neighbor.query=2;objects.push_back(neighbor);
 assert(make().reason=="shared-effect-ink");objects.pop_back();
 auto part=owner;part.box={20,20,32,48};auto small=row;small["text"]="カチ";small["bbox"]=part.box;small["id"]=2;
 assert(sound_effect::contained_repeat(owner,part,row,small,100,100));
 small["manual"]=true;assert(!sound_effect::contained_repeat(owner,part,row,small,100,100));
 // Exact colors of a filled, outlined glyph must come from the source.
 PageImage art{32,32,std::vector<uint8_t>(32*32*3,230)};std::vector<uint8_t> strokes(32*32);
 for(int y=4;y<28;++y)for(int x=6;x<26;++x){
  const auto pixel=y*32+x;strokes[pixel]=1;const bool edge=x<9||x>=23||y<7||y>=25;
  const Color color=edge?Color{9,7,8}:Color{220,34,58};
  std::copy(color.begin(),color.end(),art.rgb.begin()+pixel*3);
 }
 const auto paint=sound_effect::glyph_paint(art,{0,0,32,32},strokes);
 assert(paint.at("fill")=="#dc223a"&&paint.at("stroke")=="#090708");
 // Hollow lettering can be segmented as just its dark rim, with no fill pixels at all.
 PageImage rings{80,28,std::vector<uint8_t>(80*28*3,249)};std::vector<uint8_t> rims(80*28);
 for(int left:{5,29,55})for(int y=4;y<24;++y)for(int x=left;x<left+15;++x){
  if(y>6&&y<21&&x>left+2&&x<left+12)continue;
  rims[y*80+x]=1;std::fill_n(&rings.rgb[(y*80+x)*3],3,5);
 }
 const auto hollow=sound_effect::glyph_paint(rings,{0,0,80,28},rims);
 assert(hollow.at("fill")=="#f9f9f9"&&hollow.at("stroke")=="#050505");
 PageImage marks{96,36,std::vector<uint8_t>(96*36*3,220)};std::vector<uint8_t> body(96*36);
 const Box crop={0,0,96,36},line={3,3,85,31},bodyBounds={4,5,53,30};
 for(int x:{61,70,82})for(int y=14;y<17;++y)for(int k=0;k<3;++k)std::fill_n(&marks.rgb[(y*96+x+k)*3],3,5);
 assert(sound_effect::missing_source_marks(marks,crop,line,body,bodyBounds,true,false).size()==27);
 std::fill_n(&marks.rgb[(14*96+82)*3],3,220);
 assert(sound_effect::missing_source_marks(marks,crop,line,body,bodyBounds,false,false).empty());
 std::fill(glyphs.pixels.begin(),glyphs.pixels.end(),0);
 assert(!make().accepted());
}
