#ifndef STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_IMPLEMENTATION
#endif
#include "../native/platform.hpp"
#include "../native/sound_effect_paint.hpp"
#include "../native/sound_effect.hpp"
#include "../native/sound_effect_motion.hpp"
#include "../native/sound_effect_review.hpp"
#include <cassert>
static void check_readings(){
 const auto rules=read_json("control/internal/control/ja-ko-sounds.json");
 assert(sound_effect::standalone_gloss(rules,"ぶおっ...!")=="후웅…!");
 assert(sound_effect::standalone_gloss(rules,"ガシャー…ン…！")=="와장창…!");
 assert(sound_effect::standalone_gloss(rules,"ひゅー...ん...")=="휘이잉…");
 assert(sound_effect::standalone_gloss(rules,"きゃっきゃっ...")=="꺄르르…");
 assert(sound_effect::scene_gloss(rules,{{"type","effect"},{"text","ピロン♪"}},json::array(),json::array())=="띠링♪");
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

static void check_caption_review(){
 const json palette={{"metal",{"딸깍",nullptr,"KEEP"}},
                     {"motion",{"움찔","딸깍"}},{"groove",{"리듬 타는 소리"}},{"tone",{"삐"}}};
 const auto entries=json::array({"리듬 타는 소리","딸깍","움찔","삐"});
 assert(sound_effect::caption_review_palette(palette)==entries);
 assert(sound_effect::caption_review_palette(
  json::array({"리듬 타는 소리","딸깍",42,"움찔","딸깍","KEEP","삐"}))==entries);
 assert(sound_effect::caption_review_palette(nullptr).empty());
 const auto flat_decision=sound_effect::decide_caption("カチッ","끼익","딸깍",entries);
 assert(std::string(flat_decision.action)=="replace"&&flat_decision.caption=="딸깍");
 const auto check=[&](const char* source,const char* draft,const char* verdict,
                      const char* action,const char* caption,const char* reason=nullptr,
                      bool review_failed=false,bool corroborated=false){
  const auto decision=sound_effect::decide_caption(source,draft,verdict,palette,review_failed,corroborated);
  assert(std::string(decision.action)==action);
  assert(decision.caption==caption);
  if(reason)assert(std::string(decision.reason)==reason);
 };
 check("キュ","끼익","?","keep","끼익","uncertain-draft");
 check("キュ","끼익","삐","keep","끼익","short-reading-draft");
 check("キュ...","끼익","삐","keep","끼익","short-reading-draft");
 check("キュ♪","끼익","삐","keep","끼익♪","short-reading-draft");
 check("キュ","안녕하세요","삐","replace","삐","palette-replacement");
 check("キュ","윽","삐","replace","삐","palette-replacement");
 check("キュ","","삐","replace","삐","palette-replacement");
 check("キュ","끼익","","keep","끼익","review-unavailable-draft",true);
 check("キュ","안녕하세요","?","hold","","invalid-draft");
 check("キュ","안녕하세요","","hold","","invalid-draft",true);
 check("キュ","안녕하세요","KEEP","keep","안녕하세요","reviewer-kept");
 check("キュ","안녕 친구","?","hold","","invalid-draft");
 check("キュ","끼익","안녕하세요","keep","끼익","uncertain-draft");
 check("キュ","리듬 타는 소리","?","keep","리듬 타는 소리","uncertain-draft");
 check("キュ♪","리듬 타는 소리","","keep","리듬 타는 소리♪","review-unavailable-draft",true);
 check("キュ","두근 두근","?","keep","두근 두근","uncertain-draft");
 check("キュ","둠칫둠칫","?","keep","둠칫둠칫","uncertain-draft");
 check("キュ","끼이이익","","keep","끼이이익","review-unavailable-draft",true);
 check("キュ","끼익","BLOCK_NOT_EFFECT","hold","","not-effect");
 check("キュ","끼익","BLOCK_FRAGMENT","hold","","fragment");
 check("キュ","끼익","BLOCK_BAD_TRANSLATION","hold","","bad-translation");
 check("キュ","끼익","BLOCK_BAD_TRANSLATION","keep","끼익","corroborated-draft",false,true);
 check("キュ","안녕하세요","BLOCK_BAD_TRANSLATION","hold","","bad-translation",false,true);
 check("キュ","윽","BLOCK_BAD_TRANSLATION","hold","","bad-translation",false,true);
 check("カチッ","끼익","BLOCK_BAD_TRANSLATION","hold","","bad-translation",false,true);
 check("ュ","끼익","BLOCK_BAD_TRANSLATION","hold","","bad-translation",false,true);
 check("キュ","끼익","BLOCK_NOT_EFFECT","hold","","not-effect",false,true);
 check("キュ","끼익","BLOCK_FRAGMENT","hold","","fragment",false,true);
 check("キュ","끼익","BLOCK_UNREADABLE","hold","","unreadable",false,true);
 check("カチッ","끼익","딸깍","replace","딸깍");
 check("ビクッ♪♡","움찔","움찔","replace","움찔♪♡");
 check("キュ","끼익","끼이익","keep","끼익","uncertain-draft");
 check("キュ","KEEP","?","hold","");
 check("キュ","","?","hold","");
 check("ン","끼익","?","hold","");
 check("スー","윽","?","hold","");
 check("スー","윽","","hold","",nullptr,true);
}

static void check_caption_corroboration(){
 const json a={{"id",4},{"type","effect"},{"mode","tooltip"},{"text","キュ"},
               {"translation","끼익"},{"bbox",Box{152,447,200,500}},{"detectorConfidence",.517}};
 auto b=a;
 b.update({{"id",5},{"bbox",Box{137,510,188,565}},{"detectorConfidence",.868}});
 assert(sound_effect::corroborates_caption(a,b)&&sound_effect::corroborates_caption(b,a));
 const auto check_peer=[&](const char* key,const json& value){
  auto peer=b;
  peer[key]=value;
  assert(!sound_effect::corroborates_caption(a,peer));
 };
 check_peer("id",4);
 check_peer("bbox",a.at("bbox"));
 check_peer("bbox",Box{133,432,201,500}); // Nested detector duplicate from the same page.
 check_peer("bbox",Box{137,650,188,705});
 check_peer("bbox",Box{185,510,236,565});
 check_peer("text","ギュ");
 check_peer("translation","삐");
 check_peer("detectorConfidence",.479);
 check_peer("layoutOverride",true);
 check_peer("manual",true);
 check_peer("rotation",90);
 for(const auto* invalid:{"","KEEP"}){
  auto first=a,second=b;
  first["translation"]=second["translation"]=invalid;
  assert(!sound_effect::corroborates_caption(first,second));
 }
}

static void check_trailing_decorations(){
 const auto rules=read_json("control/internal/control/ja-ko-sounds.json");
 const json empty=json::array();
 auto effect=[](const std::string& text){
  return json{{"type","effect"},{"mode","tooltip"},{"text",text},{"bbox",Box{0,0,20,30}}};
 };
 const auto lookup=[&](const std::string& text,const json& nearby){
  return sound_effect::scene_gloss(rules,effect(text),empty,nearby);
 };
 for(const std::string suffix:{"♡","♥\uFE0F","♡\U000E0100♥\uFE0E♡","♩","♪","♫","♬","♪\uFE0F♡\U000E0100♬♥\uFE0E"}){
  const auto source="ビクッ"+suffix;
  const auto korean="움찔"+suffix;
  assert(sound_effect::reviewable(source)&&sound_effect::eligible(effect(source)));
  assert(lookup(source,empty)==korean);
  assert(sound_effect::korean_caption(korean));
  assert(sound_effect::caption_with_source_decorations("움찔",source)==korean);
  assert(sound_effect::caption_with_source_decorations(korean,source)==korean);
  assert(sound_effect::caption_with_source_decorations("움찔!♥♫",source)=="움찔!"+suffix);
 }
 assert(sound_effect::reviewable("ゴトン♡")&&lookup("ゴトン♡",empty).empty());
 assert(lookup("ぶおっ...!♡",empty)=="후웅…!♡");
 assert(lookup("しゅん♡",{"『シャドウレイ』"})=="슉♡");
 assert(lookup("しゅん♡",empty).empty());
 assert(lookup("ビクッという音♡",empty).empty());
 assert(lookup("だいすき♡",empty).empty());
 auto peer=effect("カチッ");
 peer["bbox"]=Box{24,0,44,30};
 assert(sound_effect::scene_gloss(rules,effect("カチン♡"),json::array({peer}),empty)=="딸깍♡");
 peer["text"]="カチッ♡";
 assert(sound_effect::scene_gloss(rules,effect("カチン♡"),json::array({peer}),empty).empty());
 for(const auto* text:{"♡","♡♥\uFE0F","ン♡","ッン♥","ビクッA1♡","ビクッ１♡","ここに来て♡",
                       "♩","♪","♫","♬","♪\uFE0F♡♬","ン♪","ビクッA1♪","ビ♪クッ","♪ビクッ",
                       "ビ♡クッ","♡ビクッ","ビクッ\uFE0F♡","ビクッ♥\uFE0E\uFE0F"}){
  assert(!sound_effect::reviewable(text));
  assert(lookup(text,empty).empty());
 }
 auto row=effect("ビクッ♡");
 row["ocrTruncated"]=true;
 assert(!sound_effect::eligible(row));
 row.erase("ocrTruncated");
 row["textVerification"]={{"role","DIALOGUE"}};
 assert(!sound_effect::eligible(row));
 assert(sound_effect::scene_gloss(rules,row,empty,empty).empty());
 row.erase("textVerification");
 row["type"]="text";
 assert(sound_effect::scene_gloss(rules,row,empty,empty).empty());
 assert(!sound_effect::reviewable_core("ビクッ♡"));
 assert(!sound_effect::reviewable_core("ビクッ♪"));
 assert(sound_effect::kana_reading("ビクッ♪").empty());
 assert(sound_effect::kana_reading("ビクッ♡").empty()); // Keep the mask's reading comparison strict.
 for(const auto* text:{"♡","♩","♪","♫","♬","♪♡♬","움♪찔","움찔A♫","움♥찔","움찔A♡","움찔♥\uFE0E\uFE0F","움찔\uFE0F♡"})
  assert(!sound_effect::korean_caption(text));
 assert(sound_effect::caption_with_source_decorations("움찔♡","ビクッ").empty());
 assert(sound_effect::caption_with_source_decorations("움찔♪","ビクッ").empty());
 assert(sound_effect::caption_with_source_decorations("가나다라마바사아자차카타파하가나","ビクッ♡").empty());
 assert(!sound_effect::reviewable("ビクッ♡♡♡♡♡♡♡♡♡♡♡♡♡♡♡♡♡♡♡♡♡♡"));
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
 check_readings();check_caption_review();check_caption_corroboration();check_trailing_decorations();check_polarity();check_motion();
 if(argc==2)replay_motion(argv[1]);
}
