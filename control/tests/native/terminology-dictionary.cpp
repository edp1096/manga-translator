#include "../../../native/name_dictionary.hpp"
#include <cassert>

int main(){
 json input={{"id","terms"},{"target","Korean"},{"entries",json::array({
  {{"kind","term"},{"source","戦乙女"},{"translation","발큐리아"},{"reading","ヴァルキュリア"},{"matchReading",true}},
  {{"kind","place"},{"source","北京"},{"translation","베이징"}},
  {{"kind","place"},{"source","São Tomé"},{"translation","상투메"}},
  {{"kind","person"},{"source","Ann"},{"translation","앤"}},
  {{"kind","person"},{"source","Niño"},{"translation","니뇨"}},
  {{"kind","organization"},{"source","Ação"},{"translation","아상"}}
 })},{"honorifics",json::array({{{"source","Mr."},{"sourcePosition","prefix"},{"sourceGap",true},{"translation","씨"},{"gap",true}}})}};
 const auto dictionary=checked_dictionary(input,"Korean");
 assert(expected_names("戦乙女とヴァルキュリア",dictionary).size()==2);
 assert(expected_names("戦乙女",dictionary).at(0).at("confirmedReading")=="ヴァルキュリア");
 assert(expected_names("北京欢迎你",dictionary).at(0).at("required")=="베이징");
 assert(expected_names("Mr. Ann visits São Tomé.",dictionary).at(0).at("required")=="앤 씨");
 assert(mentioned_names("Anna and Annette visit São Tomés with Niños and Ações.",dictionary).empty());
 assert(mentioned_names("Ann, Niño, Ação!",dictionary).size()==3);
 assert(mentioned_names("xAnn Ann2 _Ann Ann_",dictionary).empty());
 assert(mentioned_names("Niñoé",dictionary).empty());
 assert(correct_name_particles("아상가 왔다.","Ação chegou.",dictionary)=="아상이 왔다.");
 assert(correct_name_particles("상투메으로 간다.","São Tomé",dictionary)=="상투메로 간다.");
 assert(correct_name_particles("앤가 웃는다.","Ann",dictionary)=="앤이 웃는다.");
 assert(correct_name_particles("앤이기 때문에.","Ann",dictionary)=="앤이기 때문에.");
 assert(correct_name_particles("앤가 왔다.","Anna",dictionary)=="앤가 왔다.");
 assert(only_names_changed("전쟁의 여신이 왔다.","발큐리아가 왔다.","戦乙女が来た。",dictionary));
 assert(only_names_changed("여전사가 왔다.","발큐리아가 왔다.","戦乙女が来た。",dictionary));
 assert(!only_names_changed("여전사가 왔다.","발큐리아가 떠났다.","戦乙女が来た。",dictionary));
 assert(mentioned_names("戦乙女Mr.",dictionary).size()==1);
 auto kana=checked_dictionary({{"entries",json::array({
  {{"kind","term"},{"source","ジャン"},{"translation","쟝"}},
  {{"source","アン"},{"translation","앤"},{"aliases",json::array({{{"source","ｱﾝ"},{"translation","앤"}}})}}
 })},{"honorifics",json::array({{{"source","ちゃん"},{"translation","짱"}}})}},"Korean");
 for(const auto* text:{"週ジャンプ","スジャン","ジャンー","ジャンㇰ","アンケート","ｱﾝｹｰﾄ","ｻｱﾝ","ｱﾝﾞ"})
  assert(expected_names(text,kana).empty());
 assert(consistent_names("週ジャンプ","주간 점프",kana));
 assert(!consistent_names("ジャンが来た","점프가 왔다",kana));
 assert(expected_names("「ジャン」がジャン・アンと会う",kana).size()==3);
 assert(expected_names("アンちゃん",kana).at(0).at("required")=="앤짱");
 assert(expected_names("ｱﾝは",kana).size()==1);
 assert(expected_names("ヴァルキュリアス",dictionary).empty());
 auto reactions=checked_dictionary({{"entries",json::array()},{"interjections",json::array({
  {{"source","ウッ"},{"translation","우웃"}},{{"source","ツツ"},{"translation","치잇"}},{{"source","グッ"},{"translation","크윽"}},
  {{"source","ゲベ"},{"translation","커헉"}},{{"source","ンゲ"},{"translation","끄윽"}},{{"source","グゲ"},{"translation","끄억"}},
  {{"source","ウギィッ"},{"translation","으아악"}},{{"source","グゲェェーッ"},{"translation","끄아아악"}}
 })}},"Korean");
 assert(checked_dictionary(reactions,"Korean")==reactions);
 auto commands=checked_dictionary({{"entries",json::array()},{"interjections",json::array({
  {{"kind","command"},{"source","ナメんな"},{"translation","얕보지 마"}},{{"source","ウッ"},{"translation","우웃"}}
 })}},"Korean");
 auto gloss=[&](std::string text,std::string type="text"){return command_glosses({{"text",text},{"type",type}},commands);};
 assert(gloss("ブシの血ナメんな!!").at(0).at("meaning")=="얕보지 마");
 assert(gloss("ウッ…いたい").empty()&&gloss("ナメんな","effect").empty());
 assert(interjection_translation({{"text","ナメんな!!"},{"type","text"}},commands)=="얕보지 마!!");
 assert(interjection_translation({{"text","ブシの血ナメんな!!"},{"type","text"}},commands).empty());
 auto react=[&](const std::string& text,const std::string& type="text"){return interjection_translation({{"text",text},{"type",type}},reactions);};
 assert(react("ウッ!!")=="우웃!!"&&react("ツツ...!!")=="치잇...!!"&&react("グッ…")=="크윽…");
 assert(react("ゲベ!!")=="커헉!!"&&react("ンゲ…")=="끄윽…"&&react("グゲッ").empty()&&react("グゲ！")=="끄억！");
 assert(react("ウギィッ!!")=="으아악!!"&&react("グゲェェーッ…！")=="끄아아악…！");
 assert(react("「ウッ！」")=="「우웃！」");
 for(const auto* line:{"ウッド","グッズ","ツツジ","グッと握る","ウッ、痛い","グッ グッ","…"})assert(react(line).empty());
 assert(react("グッ…","effect").empty());
 assert(expected_names("グッ",reactions).empty());
 auto english=input;english["target"]="English";english["entries"]=json::array({{{"kind","term"},{"source","戦乙女"},{"translation","Valkyrie"}},{{"kind","person"},{"source","アン"},{"translation","Ann"}}});english["honorifics"]=json::array({{{"source","ちゃん"},{"translation",""}}});
 const auto english_dictionary=checked_dictionary(english,"English");
 assert(consistent_names("アンちゃん","Ann",english_dictionary));
 assert(!consistent_names("アンちゃん","Anna",english_dictionary));
 assert(only_names_changed("The warrior arrived.","The Valkyrie arrived.","戦乙女が来た。",english_dictionary));
 assert(!only_names_changed("The warrior arrived.","The Valkyrie left.","戦乙女が来た。",english_dictionary));
 assert(dictionary_instructions(english_dictionary).find("Adjust Korean")==std::string::npos);
 auto titled=english_dictionary;titled["entries"]=json::array({{{"kind","person"},{"source","ジョン"},{"translation","Mr. John"}}});
 assert(only_names_changed("Mr. Jon arrived.","Mr. John arrived.","ジョン",titled));
 assert(!only_names_changed("Jon. Go away.","Mr. John arrived.","ジョン",titled));
 auto chinese=english;chinese["target"]="Chinese";chinese["entries"][1]["translation"]="安";chinese["honorifics"][0]={{"source","ちゃん"},{"translation","小"},{"position","prefix"}};
 assert(consistent_names("アンちゃん","小安",checked_dictionary(chinese,"Chinese")));
 auto no_reading=input;no_reading["entries"][0]["matchReading"]=false;assert(mentioned_names("ヴァルキュリア",checked_dictionary(no_reading,"Korean")).empty());
 auto terms=checked_dictionary({{"target","Korean"},{"entries",json::array({{{"kind","term"},{"source","龍"},{"translation","용"}}})}},"Korean");
 json glosses=json::array();
 assert(expected_names("多頭龍と龍",terms,&glosses).size()==1);
 assert((glosses==json::array({{{"compound","多頭龍"},{"part","龍"},{"meaning","용"}}})));
 assert(consistent_names("多頭龍かもしれない","다두룡일지도 몰라",terms));
 assert(!consistent_names("龍かもしれない","다두룡일지도 몰라",terms));
 assert(!consistent_names("多頭龍と龍","다두룡",terms));
 assert(expected_names("龍王",terms).empty());
 terms["entries"].push_back({{"kind","term"},{"source","多頭龍"},{"translation","히드라"}});
 glosses.clear();assert(expected_names("多頭龍",terms,&glosses).at(0).at("required")=="히드라"&&glosses.empty());
 assert(!consistent_names("多頭龍","다두룡",terms));
 auto invalid=input;invalid["entries"].push_back({{"source","ヴァルキュリア"},{"translation","다른 명칭"}});bool rejected=false;try{checked_dictionary(invalid,"Korean");}catch(...){rejected=true;}assert(rejected);
 std::cout<<"PASS terms/readings, Chinese/English/Spanish/Portuguese sources, word boundaries, prefix/suffix/omitted honorifics, output languages and correction limits\n";
}
