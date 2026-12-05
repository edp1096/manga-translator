#ifndef STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_IMPLEMENTATION
#endif
#include "../native/platform.hpp"
#include "../native/sound_effect_paint.hpp"
#include "../native/sound_effect.hpp"
#include "../native/sound_effect_motion.hpp"
#include <cassert>
static void check_readings(){
 const auto rules=read_json("control/internal/control/ja-ko-sounds.json");
 assert(sound_effect::standalone_gloss(rules,"ぶおっ...!")=="후웅…!");
 assert(sound_effect::standalone_gloss(rules,"ガシャー…ン…！")=="와장창…!");
 assert(sound_effect::standalone_gloss(rules,"ひゅー...ん...")=="휘이잉…");
 assert(sound_effect::standalone_gloss(rules,"きゃっきゃっ...")=="꺄르르…");
 assert(sound_effect::standalone_gloss(rules,"ぶおっという音").empty());
 assert(sound_effect::standalone_gloss(rules,"くっ...!").empty());
 assert(sound_effect::standalone_gloss(rules,"しゅん",{"『シャドウレイ』"})=="슉");
 assert(sound_effect::standalone_gloss(rules,"シュン！",{"アイス・アロー"})=="슉!");
 assert(sound_effect::standalone_gloss(rules,"しゅん",{"元気出して"})=="시무룩");
 assert(sound_effect::standalone_gloss(rules,"しゅん",{"キレイ","ディスプレイ"}).empty());
 assert(sound_effect::standalone_gloss(rules,"しゅん",{"あれ","うん","発射"}).empty());
 assert(sound_effect::standalone_gloss(rules,"しゅんとした",{"光線"}).empty());
 const json retreat={"撤収!"};
 assert(sound_effect::standalone_gloss(rules,"だっ...!",retreat,true)=="닷…!");
 assert(sound_effect::standalone_gloss(rules,"ダッ！",{"走れ！"})=="닷!");
 assert(sound_effect::standalone_gloss(rules,"だっ...!",{"痛い!"},true).empty());
 assert(sound_effect::standalone_gloss(rules,"そうだっ...!",retreat,true).empty());
 assert(sound_effect::standalone_gloss(rules,"ぶおっ...!",retreat,true).empty());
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

static void check_motion(){
 const auto rules=read_json("control/internal/control/ja-ko-sounds.json");
 const json invalid={{"cues",{""}},{"cueCompounds",{{"prefixes",{"","アイス"}},{"suffixes",{"","レイ"}}}}};
 assert(!sound_effect::has_cue(invalid,{"アイスです"}));
 assert(sound_effect::has_cue(invalid,{"アイス・レイ"}));
 const int w=320,h=240;
 const Box box{136,88,184,108};
 const json base={{"text","しゅん"},{"bbox",box},{"box",box},{"type","text"},{"safe",true},{"mode","replace"}};
 auto rows=json::array({base});
 std::vector<uint8_t> gray(w*h,255);
 auto draw=[&](int y,int left,int right){std::fill_n(gray.begin()+y*w+left,right-left,0);};
 auto classify=[&](const json& source,const std::vector<Region>& objects={}){
  auto copy=source;sound_effect::detect_motion(copy,rules,gray,w,h,objects);
  return sound_effect::motion_gloss(rules,copy.front(),json::object(),json::object());
 };
 assert(classify(rows).empty());
 for(int y:{138,141,144,147})draw(y,30,290);
 assert(classify(rows).empty()); // Too few independently separated strokes.
 draw(150,30,290);
 assert(classify(rows)=="슉");
 auto marked=rows;sound_effect::detect_motion(marked,rules,gray,w,h,{});
 for(auto& row:marked){auto original=row;original.erase("motionEvidence");assert(original==base);}
 const json empty=json::object();
 for(const json& prompt:{json{{"requiredNames",{"준"}}},json{{"compoundGlosses",{"준"}}},json{{"commandGlosses",{"준"}}}})
  assert(sound_effect::motion_gloss(rules,marked.front(),prompt,empty).empty());
 assert(sound_effect::motion_gloss(rules,marked.front(),empty,{{"_uncertainParts",{"しゅん"}}}).empty());
 for(const auto* flag:{"manual","manualRecognition","textEdited","layoutOverride","displayOverride","ocrTruncated","ocrUnreliable"}){
  auto row=marked.front();row[flag]=true;assert(sound_effect::motion_gloss(rules,row,empty,empty).empty());
 }
 for(const auto* role:{"LABEL","DIALOGUE"}){
  auto row=marked.front();row["textVerification"]={{"role",role}};assert(sound_effect::motion_gloss(rules,row,empty,empty).empty());
 }
 auto moved=marked.front();moved["bbox"]=moved["box"]=Box{137,88,185,108};
 assert(sound_effect::motion_gloss(rules,moved,empty,empty).empty());
 auto renamed=marked.front();renamed["text"]="シュン";assert(sound_effect::motion_gloss(rules,renamed,empty,empty).empty());
 Region bubble{};bubble.cls=2;bubble.box={120,80,198,118};assert(classify(rows,{bubble}).empty());
 auto peers=rows;peers.push_back({{"text","悲しいね"},{"type","text"},{"bbox",{70,105,105,131}}});
 assert(classify(peers).empty()); // Visible emotional language beside the lettering.
 peers[1]["text"]="元気出して";peers[1]["bbox"]={0,5,24,26};
 assert(classify(peers).empty()); // Clear contrary reading in the OCR context.
 for(const auto* text:{"しゅんとした","しゅん君","し!ゅん","ぶおっ"}){
  auto other=rows;other[0]["text"]=text;assert(classify(other).empty());
 }
 std::fill(gray.begin(),gray.end(),255);
 for(int y:{50,53,56,59,62})draw(y,30,290);
 assert(classify(rows)=="슉"); // Also recognize motion above the text.
 std::fill(gray.begin(),gray.end(),255);
 for(int y:{138,141,144,147,150})draw(y,150,290);
 assert(classify(rows).empty()); // Only one flank has lines.
 std::fill(gray.begin(),gray.end(),255);
 for(int y=138;y<=150;++y)draw(y,30,290);
 assert(classify(rows).empty()); // One thick panel rule.
 std::fill(gray.begin(),gray.end(),255);
 for(int y:{199,202,205,208,211})draw(y,30,290);
 assert(classify(rows).empty()); // Strong but too far from the lettering.
}

static void replay_motion(const fs::path& folder){
 const auto rules=read_json("control/internal/control/ja-ko-sounds.json");
 const auto image=load_page(folder/"original.png");
 const auto rows=read_json(folder/"translation-input.json");
 // Replay the saved layout classes and boxes used for bubble exclusion.
 std::ifstream cache(folder/"display-detection.cbor",std::ios::binary);
 const auto detection=json::from_cbor(cache);
 std::vector<Region> found;
 for(const auto& r:detection.at("regions")){
  Region region{};region.cls=r.at("cls");region.box=r.at("box").get<Box>();found.push_back(std::move(region));
 }
 auto marked=rows;auto gray=grayscale(image);
 sound_effect::detect_motion(marked,rules,gray,image.width,image.height,found);
 size_t hits=0;
 for(size_t i=0;i<rows.size();++i){
  const auto& row=marked[i];
  if(row.at("text")=="しゅん"){
   assert(row.at("safe")==true&&row.at("type")=="text"&&row.at("mode")=="replace");
   assert(sound_effect::scene_gloss(rules,row,rows,sound_effect::context(row,rows)).empty());
   assert(sound_effect::motion_gloss(rules,row,json::object(),json::object())=="슉");
   const Box beam=row.at("motionEvidence").at("beamBox");
   for(int y=beam[1];y<beam[3];++y){
    auto scan=gray.begin()+size_t(y)*image.width;
    std::fill(scan+beam[0],scan+beam[2],255);
   }
   auto original=row;original.erase("motionEvidence");assert(original==rows[i]);++hits;
  }else assert(row==rows[i]);
 }
 assert(hits==1);
 auto withoutBeam=rows;
 sound_effect::detect_motion(withoutBeam,rules,gray,image.width,image.height,found);
 assert(withoutBeam==rows);
}

int main(int argc,char** argv){
 check_readings();check_polarity();check_motion();
 if(argc==2)replay_motion(argv[1]);
}
