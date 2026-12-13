#pragma once
#include "common.hpp"
#include <regex>

namespace context_translation {
inline const std::string korean_register =
 " 일본어는 화자가 청자에게 쓰는 종결형의 높임과 그 변화를 살린다. 영어는 요청·명령의 표현, 같은 화자와 청자의 앞뒤 대사와 장면에서 한국어 높임을 정한다. "
 "sourceRegister는 원문의 청자 어미에서 읽은 높임이다. 호칭·신분·대명사 하나로 높임을 단정하지 않는다. 용법 메모와 사전은 뜻·표기에만 쓰고 예문의 어미를 따라 하지 않는다. "
 "priorRegister는 기존 독자용 번역의 말투다. 원문에 어긋나지 않으면 뜻을 바로잡으면서 그 말투를 유지하고, 원문의 명확한 높임이 우선한다.";
inline const std::string korean =
 " 만화 원문을 한국어로 옮겨라. 일본어 어순과 조사를 그대로 옮기기보다 실제로 읽히는 짧은 한국어 대사를 써라. "
 "앞뒤 원문은 연결과 화자·청자 파악에만 사용한다. normalizedSpeech와 sentenceBoundaries가 있으면 해당 원문의 발음이나 문장 경계를 보조한다. 각각 해당 id의 분량만 반환하라. "
 "일반 대사의 です・ます는 자연스러운 한국어 존댓말로 옮겨라. 같은 화자와 청자 사이에서는 말투를 이어 가되 관계·상황이 바뀌면 원문의 높임 변화를 따른다. 위협도 공손할 수 있다. 없는 욕을 더하거나 거친 말을 순화하지 마라. "
 "sourceUsage가 있으면 단어의 용법을 참고하되 문맥에 맞는 뜻만 대사로 옮기고 사전의 지정 표기를 지켜라. 원문에 없는 직책을 만들어 붙이지 마라. 직책과 가족 호칭, 졸린 발음과 그 말의 뜻, 자기 독백과 상대에게 하는 명령을 구분한다. 첫머리의 감탄이나 응답을 문장의 부정으로 해석하지 마라. "
 "관용구·비유·농담은 앞말에 대해 실제 전달하는 의미로 옮긴다. 행위, 긍정과 부정, 숫자, 조건, 이미 확인된 이름과 용어를 유지하라. "
 "이어지는 두 문장이 OCR에서 붙어 있으면 각각의 서술어를 찾아 문장 경계를 살려라. 앞 문장을 다음 기술명의 일부로 합치지 마라. 한국어에서 잘 안 쓰는 한자 말은 쉬운 말로 풀어 써라. \"~처럼 말하네\"라는 비유가 앞말을 받고 있으면 비교 대상과 비유를 같이 살려라. 원문에 없는 영어 괄호·감정·설명을 붙이지 마라.";

struct UsageRule {
 std::vector<std::string> forms;
 std::string note;
};
using UsageRules = std::vector<UsageRule>;

inline UsageRules parse_usage(const json& data){
 require(data.is_array(),"Expected an array of usage notes");
 UsageRules rules;
 for(const auto& entry:data){
  UsageRule rule{entry.at("forms").get<std::vector<std::string>>(),entry.at("note").get<std::string>()};
  require(!rule.forms.empty()&&!rule.note.empty()&&std::none_of(rule.forms.begin(),rule.forms.end(),
   [](const auto& form){return form.empty();}),"Empty usage form or note");
  rules.push_back(std::move(rule));
 }
 return rules;
}
inline UsageRules load_usage(const fs::path& path,const json& config){
 try {
  if(fs::exists(path))return parse_usage(read_json(path));
 }catch(const std::exception& e){
  std::cerr<<"Cannot load usage notes: "<<e.what()<<std::endl;
 }
 return parse_usage(config.value("default_usage_notes",json::array()));
}
// A pause within a sentence is not a cut-off ending. Skip bare reactions
// and require Japanese text before the terminal omission mark.
inline std::string interrupted_usage(const std::string& text){
 auto chars=codepoints(text);
 while(!chars.empty()&&(chars.back()<=32||chars.back()==0x3000||chars.back()==0x300d||chars.back()==0x300f))chars.pop_back();
 size_t dots=0;
 while(!chars.empty()){
  auto c=chars.back();
  if(c==0x2026||c==0x2025||c==0x2014||c==0x2015)dots+=2;
  else if(c=='.'||c==0xff0e||c==0x30fb)++dots;
  else if(c>32&&c!=0x3000)break;
  chars.pop_back();
 }
 if(dots<2||chars.size()<3||std::none_of(chars.begin(),chars.end(),[](auto c){return c>=0x3041&&c<=0x30ff;}))return {};
 std::string hint="말끝이 흐려지거나 끊긴 일본어다. 보이는 어간과 활용으로 원래 구문을 먼저 판단하되 생략된 내용은 번역에 보충하지 마라. 다른 화자의 행동·요청을 끌어오지 말고 말끝의 생략을 유지한다.";
 const std::vector<uint32_t> stem=codepoints("どうかしまし");
 if(chars.size()>=stem.size()&&std::equal(stem.rbegin(),stem.rend(),chars.rbegin()))
  hint+=" ‘どうかしましたか’가 중간에 끊긴 안부·상황 질문이다. ‘どうか’는 간청이 아니다. ‘무슨 일이시…’처럼 질문을 하다 멈춘 말투로 옮긴다.";
 if(text.find("自分の")!=std::string::npos)
  hint+=" 自分の는 동작 주체 자신을 가리킨다. 주체가 명시되지 않은 단편은 ‘자신의’로 유지하고 화자·청자로 단정하지 않는다.";
 return hint;
}
// When a fragment has no explicit subject, changing a neutral reflexive
// to a first-person possessive needs a human reading of the panel.
inline bool ambiguous_possessive(const std::string& text,const std::string& before,const std::string& after){
 if(text.find("自分の")==std::string::npos||interrupted_usage(text).empty())return false;
 const auto neutral=[](const std::string& s){return s.find("자신의")!=std::string::npos||s.find("자기")!=std::string::npos;};
 return neutral(before)&&!neutral(after);
}
inline std::string usage_note(const UsageRules& rules,const std::string& text){
 std::string notes=interrupted_usage(text);
 for(const auto& rule:rules){
  if(std::none_of(rule.forms.begin(),rule.forms.end(),[&](const auto& form){return text.find(form)!=std::string::npos;}))continue;
  if(!notes.empty())notes+=' ';
  notes+="「"+rule.forms.front()+"」 "+rule.note;
 }
 return notes;
}
// Only matching preferences travel to the model. The list is already ordered
// by scope and by user-entered rules before examples from saved translations.
inline json speech_guide(const json& rules,const json& rows){
 json selected=json::array();
 size_t bytes=0;
 for(const auto& rule:rules){
  const auto form=rule.at("form").get<std::string>();
  const bool exact=rule.value("exact",false);
  const bool matches=std::any_of(rows.begin(),rows.end(),[&](const json& row){
   const auto& text=row.at("text").get_ref<const std::string&>();
   return exact?text==form:text.find(form)!=std::string::npos;
  });
  if(!matches)continue;
  json guide={{"when",form},{"style",rule.at("note")}};
  if(exact)guide["wholeLine"]=true;
  const auto size=guide.dump().size();
  if(bytes+size>900)continue;
  bytes+=size;selected.push_back(std::move(guide));
  if(selected.size()==4)break;
 }
 return selected;
}

inline std::string speech_instruction(const json& rules,const json& rows){
 const auto guide=speech_guide(rules,rows);
 if(guide.empty())return {};
 return " 작품 말투 지침을 같은 화자·청자 관계와 상황에만 적용한다. when이 빈 지침은 작품의 기본 선호다. "
  "같은 관계의 높임과 호칭은 이어 가되 상대가 바뀌거나 비꼬거나 일부러 높이는 장면은 원문의 변화를 살린다. "
  "욕설·위협의 강도와 행위, 공손한 위협의 높임을 보존하고 화자나 관계를 지어내지 마라. "
  "예문은 말투 참고용이다. 지침은 번역의 어조에만 적용하며 뜻이나 지정된 명칭을 바꾸지 않는다. "+guide.dump();
}
inline bool ends_with(const std::string& text,const std::string& tail) {
 return text.size()>=tail.size()&&text.compare(text.size()-tail.size(),tail.size(),tail)==0;
}
inline std::string trim_tail(std::string text) {
 for(bool removed=true;removed;){
  removed=false;
  for(const std::string tail:{" ","!","?","。","！","？","…",".","っ","ッ","ぁ","〜"})if(ends_with(text,tail)){
   text.resize(text.size()-tail.size());removed=true;break;
  }
 }
 return text;
}
// Supply only an unambiguous prior ending, never the old lexical translation.
inline std::string prior_register(const std::string& line){
 auto text=trim_tail(line);
 const auto comma=text.find_last_of(',');
 if(comma!=std::string::npos){
  const auto address=text.substr(comma+1);
  for(const std::string title:{"님","씨","선배","선생","대장","아저씨","아주머니"}){
   if(ends_with(address,title)){text=trim_tail(text.substr(0,comma));break;}
  }
 }
 for(const std::string ending:{"예요","에요","어요","아요","해요","워요","봐요","려요","춰요","나요","다고요","데요","세요","네요","군요","지요","죠","십시오","니다","습니까","십니까","입니까","합니까"})
  if(ends_with(text,ending))return "존댓말";
 for(const std::string ending:{"이야","거야","잖아","했어","겠어","한다","해라","마라","려라","기다려","멈춰","물러나","냐","구나"})
  if(ends_with(text,ending))return "반말";
 return {};
}
// A high-confidence cue for retry and review. Neutral fragments, quotations
// and an English title alone do not establish the listener relationship.
inline std::string explicit_register(const std::string& source){
 auto text=trim_tail(source);
 // An address can follow the predicate (ください、先生 / 待て、先生).
 // The title identifies the boundary; only the predicate supplies the cue.
 const std::string comma="、";
 const auto split=text.rfind(comma);
 if(split!=std::string::npos){
  const auto address=text.substr(split+comma.size());
  for(const std::string title:{"先生","先輩","さん","ちゃん","くん","君","様","さま","隊長","部長"}){
   if(ends_with(address,title)){text=trim_tail(text.substr(0,split));break;}
  }
 }
 const auto pause=text.rfind(comma);
 const auto clause=pause==std::string::npos?text:text.substr(pause+comma.size());
 for(const std::string imperative:{"待て","黙れ","来い","行け","下がれ","逃げろ","やめろ","離せ","動くな","近づくな"})
  if(clause==imperative)return "반말";
 for(const std::string ending:{"です","でした","ます","ました","ません","ましょう","ください","ませんか","ですか","ですわ","ですよ","ですね"})
  if(text.size()>ending.size()&&ends_with(text,ending))return "존댓말";
 for(const std::string ending:{"だぞ","だぜ","じゃねえ","やがれ","しやがれ"})
  if(text.size()>ending.size()&&ends_with(text,ending))return "반말";
 return {};
}
inline bool register_conflict(const std::string& source,const std::string& translated){
 const auto expected=explicit_register(source),rendered=prior_register(translated);
 return !expected.empty()&&!rendered.empty()&&expected!=rendered;
}
inline bool unsupported_shift(const std::string& source,const std::string& prior,const std::string& translated){
 if(prior.empty()||!explicit_register(source).empty())return false;
 const auto rendered=prior_register(translated);
 return !rendered.empty()&&rendered!=prior;
}
// A review may cite an English request, threat, or nearby exchange when the
// source has no morphological register marker. A lone title is insufficient.
inline bool quoted_register_context(const json& item,const std::string& quote){
 if(quote.size()>400||codepoints(quote).size()<5||quote.find(' ')==std::string::npos)return false;
 for(const auto* field:{"text","previous","next"}){
  const auto line=item.value(field,std::string{});
  if(line.find(quote)!=std::string::npos)return true;
 }
 for(const auto& line:item.value("previousPage",json::array()))
  if(line.is_string()&&line.get_ref<const std::string&>().find(quote)!=std::string::npos)return true;
 return false;
}
// These are explicit sentence endings, not a general Japanese polarity parser.
inline std::string polarity(const std::string& source) {
 const auto text=trim_tail(source);
 if(ends_with(text,"んじゃい")){
  const auto clause=text.substr(0,text.size()-std::string("んじゃい").size());
  if(ends_with(clause,"ない")||ends_with(clause,"なかった"))return "negative";
  return "affirmative";
 }
 // A clause ending in かもしれない expresses possibility. A negative verb
 // inside that clause does not make the modal ending itself negative.
 for(const std::string form:{"かもしれ","かも知れ"}){
  for(const std::string ending:{"ない","ません","なかった","なかったです"})
   if(ends_with(text,form+ending))return {};
 }
 // Invitations such as しませんか are not statements of negation.
 if(source.find('?')!=std::string::npos||source.find("？")!=std::string::npos)return {};
 if(text.find("まひぇん")!=std::string::npos)return "negative";
 for(const std::string suffix:{"ません","まひぇん","なかった","じゃない","ではない","ていない","てない","れない","なかったです"})
  if(ends_with(text,suffix))return "negative";
 return {};
}
// Identify the predicate in a counted noun phrase before neighbouring
// dialogue is batched. A negative verb after the counter has its own sense.
inline bool counted_absence(const std::string& source) {
 if(source.find("ない")==std::string::npos&&source.find("無い")==std::string::npos&&
    source.find("なかった")==std::string::npos&&source.find("ありません")==std::string::npos)return false;
 static const std::regex phrase(
  "(?:が|は)(?: |　)*(?:(?:[0-9]|０|１|２|３|４|５|６|７|８|９|一|二|三|四|五|六|七|八|九|十|百|千){1,10}"
  "(?: |　)*(?:つ|個|本|枚|台|冊|組|足|点|箱|袋|か所|箇所)|ひとつ|ふたつ|みっつ|よっつ)"
  "(?: |　)*(?:ない|無い|なかった|ありませんでした|ありません)(?:です|んだ|ね|よ|の|か)*$");
 return std::regex_search(trim_tail(source),phrase);
}
inline bool korean_negative(std::string text) {
 for(const std::string prefix:{"아니,","아니.","아니 "})if(text.rfind(prefix,0)==0){text.erase(0,prefix.size());break;}
 for(const std::string part:{"아니야","아니에","아닙니","아니다","아닌","않","없","안 ","못 ","말고","아냐","아닐"})
  if(text.find(part)!=std::string::npos)return true;
 return false;
}
inline bool reversed(const std::string& hint,const std::string& translation) {
 return !hint.empty()&&(hint=="negative")!=korean_negative(translation);
}
inline std::string spoken_reading(std::string raw) {
 const std::string distorted="まひぇん";
 const auto at=raw.find(distorted);
 if(at==std::string::npos)return {};
 raw.replace(at,distorted.size(),"ません");
 return raw;
}
inline std::string normalized_term_boundary(std::string source,const json& names) {
 for(const auto& term:names){
  const auto token=term.at("original").get<std::string>()+"とは";
  const auto at=source.find(token);
  if(at==std::string::npos||at==0)continue;
  const auto head=source.substr(0,at);
  if(head.find("は")==std::string::npos)continue;
  for(const std::string end:{"する","なる","含む","だ","です","いく","いった"})if(ends_with(head,end)){
   source.insert(at,"。");return source;
  }
 }
 return {};
}
inline bool added_latin_note(const std::string& source,const std::string& translation,const json& names) {
 static const std::regex note(R"((?:\(|（)[ \t]*([A-Za-z][A-Za-z0-9 .'_-]{1,70})[ \t]*(?:\)|）))");
 for(auto i=std::sregex_iterator(translation.begin(),translation.end(),note);i!=std::sregex_iterator();++i){
  const auto text=i->str(1);
  if(source.find(text)==std::string::npos&&std::none_of(names.begin(),names.end(),[&](const json& approved){
    return approved.value("required",std::string{}).find(text)!=std::string::npos;
  }))return true;
 }
 return false;
}
inline bool ending_only(const std::string& before,const std::string& after) {
 const auto a=codepoints(before),b=codepoints(after);
 size_t same=0;
 while(same<std::min(a.size(),b.size())&&a[same]==b[same])++same;
 return same>=5&&a.size()-same<=4&&b.size()-same<=4;
}
inline std::string neighbor(const json& row) {
 auto text=row.value("text",std::string{});
 return text.size()<=330?text:std::string{};
}
inline json reference_lines(const std::vector<json>& ordered,const json& batch) {
 std::set<std::string> targets;
 for(const auto& row:batch)targets.insert(row.at("id").get<std::string>());
 json result=json::array();
 for(size_t i=0;i<ordered.size()&&result.size()<4;++i){
  if(targets.count(ordered[i].at("id").get<std::string>()))continue;
  const bool nearby=(i>0&&targets.count(ordered[i-1].at("id").get<std::string>()))||
                    (i+1<ordered.size()&&targets.count(ordered[i+1].at("id").get<std::string>()));
  if(!nearby)continue;
  const auto text=neighbor(ordered[i]);
  if(!text.empty())result.push_back(text);
 }
 return result;
}
inline std::vector<uint32_t> dialogue_letters(const std::string& text) {
 std::vector<uint32_t> letters;
 for(auto cp:codepoints(text)){
  if((cp>=0x3041&&cp<=0x30ff)||(cp>=0x3400&&cp<=0x9fff)||(cp>=0xac00&&cp<=0xd7a3)||
     (cp>='0'&&cp<='9')||(cp>='a'&&cp<='z')||(cp>='A'&&cp<='Z'))
   letters.push_back(cp>='A'&&cp<='Z'?cp-'A'+'a':cp);
 }
 return letters;
}
inline std::set<std::string> repeated_dialogue(const std::vector<json>& rows,const json& translations) {
 using Letters=std::vector<uint32_t>;
 std::map<Letters,std::vector<std::pair<std::string,Letters>>> groups;
 for(const auto& row:rows){
  const auto id=row.at("id").get<std::string>();
  const auto said=dialogue_letters(translations.value(id,std::string{}));
  auto source=dialogue_letters(row.at("text"));
  if(said.size()>=8&&source.size()>=5)groups[said].emplace_back(id,std::move(source));
 }
 std::set<std::string> repeated;
 for(const auto& group:groups){
  const auto& lines=group.second;
  for(size_t i=0;i<lines.size();++i)for(size_t j=i+1;j<lines.size();++j){
   const auto& a=lines[i].second;const auto& b=lines[j].second;
   if(std::search(a.begin(),a.end(),b.begin(),b.end())!=a.end()||
      std::search(b.begin(),b.end(),a.begin(),a.end())!=b.end())continue;
   repeated.insert(lines[i].first);repeated.insert(lines[j].first);
  }
 }
 return repeated;
}
inline json apply(const json& base,json& view,const json& changes){
 require(changes.is_array()&&changes.size()<=150&&base.at("regions").is_array()&&view.at("regions").is_array(),"Invalid review changes");
 std::map<int,const json*> original;
 for(const auto& row:base.at("regions"))if(row.at("id").is_number_integer())original[row.at("id").get<int>()]=&row;
 std::map<int,json*> visible;
 for(auto& row:view.at("regions"))if(row.at("id").is_number_integer())visible[row.at("id").get<int>()]=&row;
 std::set<int> seen;int applied=0,conflicts=0;
 for(const auto& change:changes){
  const int id=change.at("id");require(seen.insert(id).second,"Duplicate region");
  const auto before=change.at("before").get<std::string>(),after=change.at("translation").get<std::string>(),text=change.at("text").get<std::string>();
  require(after.find_first_not_of(" \r\n\t")!=std::string::npos&&after.size()<=3000&&text.size()<=1500&&before.size()<=3000,"Invalid reviewed translation");
  if(!original.count(id)||!visible.count(id)){++conflicts;continue;}
  auto& row=*visible.at(id);const auto& prior=*original.at(id);
  const auto current=row.value("translation",std::string{});
  const auto marker=[&](const char* field){const auto m=row.find(field);return m!=row.end()&&m->is_object()&&m->value("after",std::string{})==current;};
  if(row.value("manual",false)||row.value("textEdited",false)||row.contains("manualRecognition")||text!=prior.at("text")||text!=row.at("text")||current!=before||
     (current!=prior.at("translation")&&!marker("contextEdit")&&!marker("nameEdit"))){++conflicts;continue;}
  row["contextEdit"]={{"before",before},{"after",after}};row["translation"]=after;++applied;
  // A name-only edit encoded the earlier text; a later undo should not undo a contextual rewrite.
  row.erase("nameEdit");
  if(view.contains("forcedRestorations")&&view.at("forcedRestorations").is_object())view["forcedRestorations"].erase(std::to_string(id));
 }
 return {{"applied",applied},{"conflicts",conflicts}};
}
inline json fields(std::initializer_list<const char*> names) {
 json required=json::array(),properties=json::object();
 for(const auto* name:names){required.push_back(name);properties[name]={{"type","string"}};}
 return {{"type","object"},{"properties",properties},{"required",required},{"additionalProperties",false}};
}
}
