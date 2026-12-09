#pragma once
#include "sound_effect.hpp"

namespace sound_effect {
struct CaptionDecision {
 std::string caption;
 const char* action;
 const char* reason;
};

namespace review_detail {
inline bool complete_reading(const std::string& source){
 if(!reviewable(source))return false;
 auto first=codepoints(source).front();
 if(first>=0x3041&&first<=0x3096)first+=0x60;
 // A detached small kana, nasal ending or extender cannot start a fallback.
 switch(first){
  case U'ァ': case U'ィ': case U'ゥ': case U'ェ': case U'ォ':
  case U'ッ': case U'ャ': case U'ュ': case U'ョ': case U'ヮ':
  case U'ン': case U'ヵ': case U'ヶ': return false;
  default: return first>=U'ア'&&first<=U'ヴ';
 }
}

inline bool short_reading(const std::string& source){
 const auto chars=codepoints(source);
 const auto end=chars.begin()+decoration_suffix_start(chars);
 const auto kana=std::count_if(chars.begin(),end,[](auto cp){
  return cp!=U'ー'&&translation_output::kana(cp);
 });
 return kana>=1&&kana<=2;
}

inline bool generic_grunt(const std::string& caption){
 for(const auto cp:codepoints(caption)){
  if(cp>=0xac00&&cp<=0xd7a3&&cp!=U'윽'&&cp!=U'읏'&&cp!=U'억'&&cp!=U'끅'&&cp!=U'큭')return false;
 }
 return true;
}

inline bool supports_grunt(const std::string& source){
 const auto core=source.substr(0,decoration_suffix_offset(source,codepoints(source)));
 auto reading=kana_reading(core);
 while(!reading.empty()&&(reading.back()==U'ッ'||reading.back()==U'ン'||reading.back()==U'ー'))reading.pop_back();
 return !reading.empty()&&std::all_of(reading.begin(),reading.end(),[](auto cp){
  return cp==U'ウ'||cp==U'ゥ'||cp==U'グ'||cp==U'ヴ'||cp==U'ッ'||cp==U'ン'||cp==U'ー';
 })&&(reading.front()==U'ウ'||reading.front()==U'グ'||reading.front()==U'ヴ');
}

inline bool plausible_draft(const std::string& caption){
 const auto chars=codepoints(caption);
 std::vector<uint32_t> syllables;
 bool word_break=false;
 bool multiple_words=false;
 bool elongated=false;
 const auto end=decoration_suffix_start(chars);
 for(size_t i=0;i<end;++i){
  const auto cp=chars[i];
  if(cp==' '&&!syllables.empty())word_break=true;
  if(cp<0xac00||cp>0xd7a3)continue;
  multiple_words|=word_break;
  word_break=false;
  elongated|=!syllables.empty()&&syllables.back()==cp;
  syllables.push_back(cp);
 }
 if(!multiple_words&&(syllables.size()<=3||elongated))return true;
 for(size_t period=1;period<=syllables.size()/2;++period){
  if(syllables.size()%period==0&&std::equal(syllables.begin()+period,syllables.end(),syllables.begin()))
   return true;
 }
 return false;
}
}

inline bool corroborates_caption(const json& a,const json& b){
 const auto strong_effect=[](const json& row){
  return eligible(row)&&!row.contains("manualRecognition")&&!row.contains("rotatedLatinCorrection")&&
   row.value("rotation",0.)==0.&&row.value("detectorConfidence",0.)>=.48;
 };
 if(!a.contains("id")||!b.contains("id")||a.at("id").is_null()||b.at("id").is_null()||
    a.at("id")==b.at("id")||!strong_effect(a)||!strong_effect(b))return false;
 const auto source=a.value("text",std::string{}),other=b.value("text",std::string{});
 if(!review_detail::complete_reading(source)||!review_detail::complete_reading(other))return false;
 const auto reading=kana_reading(source);
 if(reading.empty()||reading.size()>2||reading!=kana_reading(other))return false;
 const auto draft=a.value("translation",std::string{});
 if(!korean_caption(draft)||draft!=b.value("translation",std::string{}))return false;
 const auto x=a.at("bbox").get<Box>(),y=b.at("bbox").get<Box>();
 if(x[0]>=x[2]||x[1]>=x[3]||y[0]>=y[2]||y[1]>=y[3])return false;
 // A neighboring box can be at most one box span away, with half the
 // smaller span aligned on the perpendicular axis.
 const auto adjacent=[&](int axis){
  const int cross=1-axis;
  const int gap=std::max(x[axis],y[axis])-std::min(x[axis+2],y[axis+2]);
  const int aligned=std::min(x[cross+2],y[cross+2])-std::max(x[cross],y[cross]);
  return gap>=0&&gap<=std::max(x[axis+2]-x[axis],y[axis+2]-y[axis])&&
   aligned>=.5*std::min(x[cross+2]-x[cross],y[cross+2]-y[cross]);
 };
 return adjacent(0)||adjacent(1);
}

inline json caption_review_palette(const json& palette){
 json entries=json::array();
 const auto append=[&](const json& entry){
  if(entry.is_string()&&korean_caption(entry.get_ref<const std::string&>())&&
     std::find(entries.begin(),entries.end(),entry)==entries.end())
   entries.push_back(entry);
 };
 if(palette.is_array()){
  for(const auto& entry:palette)append(entry);
 }else if(palette.is_object()){
  for(const auto& family:palette)
   if(family.is_array())
    for(const auto& entry:family)append(entry);
 }
 return entries;
}

inline CaptionDecision decide_caption(const std::string& source,const std::string& draft,
 const std::string& verdict,const json& palette,bool review_failed=false,bool corroborated=false){
 if(!review_failed){
  if(verdict=="BLOCK_NOT_EFFECT")return {{}, "hold", "not-effect"};
  if(verdict=="BLOCK_UNREADABLE")return {{}, "hold", "unreadable"};
  if(verdict=="BLOCK_FRAGMENT")return {{}, "hold", "fragment"};
 }
 const bool bad_translation=!review_failed&&verdict=="BLOCK_BAD_TRANSLATION";
 const bool complete=review_detail::complete_reading(source);
 if(bad_translation&&(!corroborated||!complete||!review_detail::short_reading(source)))
  return {{}, "hold", "bad-translation"};
 if(!complete)return {{}, "hold", "invalid-source"};
 const auto entries=caption_review_palette(palette);
 const auto draft_caption=caption_with_source_decorations(draft,source);
 const auto credible_draft=[&]{
  if(draft_caption.empty()||
     (review_detail::generic_grunt(draft_caption)&&!review_detail::supports_grunt(source)))return false;
  const auto core=draft_caption.substr(0,decoration_suffix_offset(draft_caption,codepoints(draft_caption)));
  return review_detail::plausible_draft(draft_caption)||
     std::find(entries.begin(),entries.end(),draft)!=entries.end()||
     std::find(entries.begin(),entries.end(),core)!=entries.end();
 };
 if(bad_translation){
  if(credible_draft())return {draft_caption, "keep", "corroborated-draft"};
  return {{}, "hold", "bad-translation"};
 }
 if(!review_failed&&std::find(entries.begin(),entries.end(),verdict)!=entries.end()){
  const auto caption=caption_with_source_decorations(verdict,source);
  if(!caption.empty()){
   if(caption!=draft_caption&&review_detail::short_reading(source)&&credible_draft())
    return {draft_caption, "keep", "short-reading-draft"};
   return {caption, "replace", "palette-replacement"};
  }
 }
 const bool reviewer_kept=!review_failed&&verdict=="KEEP";
 if(draft_caption.empty()||(!reviewer_kept&&!credible_draft()))
  return {{}, "hold", "invalid-draft"};
 if(review_failed)return {draft_caption, "keep", "review-unavailable-draft"};
 if(reviewer_kept)return {draft_caption, "keep", "reviewer-kept"};
 return {draft_caption, "keep", "uncertain-draft"};
}
}
