#pragma once
#include "translation_output.hpp"

namespace sound_effect {
inline bool eligible(const json& row){
 return translation_output::effect(row)&&!row.value("manual",false)&&!row.value("layoutOverride",false)&&
  !row.value("displayOverride",false)&&!row.value("textEdited",false)&&!row.value("ocrUnreliable",false)&&
  !row.value("ocrTruncated",false)&&row.contains("bbox")&&row.value("mode",std::string{})=="tooltip";
}
// Reference only the closest spoken lines. Distant panels on the same page may
// depict a different action, even if the sound is spelled identically.
inline json context(const json& row,const json& rows){
 if(!row.contains("bbox"))return json::array();
 const auto b=row.at("bbox").get<Box>();std::vector<std::pair<double,std::string>> lines,band;
 for(const auto& r:rows){
  if(r.value("type",std::string{})!="text"||!r.contains("bbox")||r.value("ocrTruncated",false)||
     r.value("textVerification",json::object()).value("role",std::string{})=="LABEL")continue;
  const auto text=r.value("text",std::string{});if(text.empty()||text.size()>240)continue;
  const auto a=r.at("bbox").get<Box>();const double dx=(b[0]+b[2]-a[0]-a[2])*.5,dy=(b[1]+b[3]-a[1]-a[3])*.5;
  const int verticalGap=std::max({0,b[1]-a[3],a[1]-b[3]});
  lines.emplace_back(dx*dx+dy*dy+16.*verticalGap*verticalGap,text);
  const int common=std::min(a[3],b[3])-std::max(a[1],b[1]);
  if(common>0&&common>=.5*std::min(a[3]-a[1],b[3]-b[1]))band.emplace_back(dx*dx+dy*dy,text);
 }
 std::stable_sort(lines.begin(),lines.end());json out=json::array();
 std::stable_sort(band.begin(),band.end());
 for(const auto& line:band){out.push_back(line.second);if(out.size()==2)break;}
 for(const auto& line:lines){if(std::find(out.begin(),out.end(),line.second)==out.end())out.push_back(line.second);if(out.size()==4)break;}
 return out;
}
inline bool has_kana(const std::string& text){
 const auto chars=codepoints(text);return std::any_of(chars.begin(),chars.end(),translation_output::kana);
}
inline bool latin_word(const std::string& text){
 bool previous=false;
 for(const auto cp:codepoints(text)){const bool latin=(cp>='a'&&cp<='z')||(cp>='A'&&cp<='Z')||
  (cp>=0xff21&&cp<=0xff3a)||(cp>=0xff41&&cp<=0xff5a);if(previous&&latin)return true;previous=latin;}
 return false;
}
inline size_t decoration_suffix_start(const std::vector<uint32_t>& chars){
 size_t end=chars.size();
 while(end){
  size_t start=end-1;
  const auto cp=chars[start];
  const bool selector=(cp>=0xfe00&&cp<=0xfe0f)||(cp>=0xe0100&&cp<=0xe01ef)||
   (cp>=0x180b&&cp<=0x180d)||cp==0x180f;
  if(selector&&start>0)--start;
  const auto decoration=chars[start];
  if(decoration!=0x2661&&decoration!=0x2665&&(decoration<0x2669||decoration>0x266c))break;
  end=start;
 }
 return end;
}
inline size_t decoration_suffix_offset(const std::string& text,const std::vector<uint32_t>& chars){
 size_t offset=text.size();
 // Decorations and BMP selectors use three UTF-8 bytes. Supplementary selectors use four.
 for(size_t i=decoration_suffix_start(chars);i<chars.size();++i)offset-=chars[i]<0x10000?3:4;
 return offset;
}
// An isolated moraic ending carries no identifiable action by itself.
inline bool only_sound_ending(const std::string& text){
 bool ending=false;
 for(const auto c:codepoints(text)){
  if(c==0x3063||c==0x30c3||c==0x3093||c==0x30f3){ending=true;continue;}
  if(c!=0x30fc&&c!=0x2026&&c!='.'&&c!='!'&&c!=0xff01&&c!=0x301c&&c!=0xff5e)return false;
 }
 return ending;
}
inline bool reviewable_core(const std::string& source){
 if(only_sound_ending(source))return false;
 const auto chars=codepoints(source);if(chars.size()<2||chars.size()>24)return false;
 size_t kana=0,body=0;
 for(auto cp:chars){
  if(cp==0x30fc||cp==0x2026||cp=='.'||cp=='!'||cp==0xff01||cp==0x301c||cp==0xff5e)continue;
  if(!translation_output::kana(cp))return false;
  ++kana;if(cp>=0x30a1&&cp<=0x30f6)cp-=0x60;
  if(cp!=0x3063&&!(cp>=0x3041&&cp<=0x304a)&&cp!=0x3093)++body;
 }
 const bool extended=source.find("ー")!=std::string::npos||source.find("〜")!=std::string::npos||source.find("～")!=std::string::npos;
 return (kana>=2&&body>0)||(extended&&kana>=1);
}
inline bool reviewable(const std::string& source){
 const auto chars=codepoints(source);if(chars.size()>24)return false;
 return reviewable_core(source.substr(0,decoration_suffix_offset(source,chars)));
}
inline bool korean_caption(const std::string& value){
 const auto chars=codepoints(value);if(chars.empty()||chars.size()>16)return false;
 const auto end=decoration_suffix_start(chars);
 size_t syllables=0;for(size_t i=0;i<end;++i){const auto c=chars[i];
  if(c>=0xac00&&c<=0xd7a3){++syllables;continue;}
  if(c!=' '&&c!='!'&&c!='.'&&c!='~'&&c!='-'&&c!=0x2026)return false;
 }
 return syllables>0;
}
inline std::string caption_with_source_decorations(const std::string& value,const std::string& source){
 if(!korean_caption(value))return {};
 const auto sourceEnd=decoration_suffix_offset(source,codepoints(source));
 const auto valueEnd=decoration_suffix_offset(value,codepoints(value));
 if(sourceEnd==source.size()&&valueEnd!=value.size())return {};
 const auto caption=value.substr(0,valueEnd)+source.substr(sourceEnd);
 return korean_caption(caption)?caption:std::string{};
}
// Compare an entire sound reading. Small kana, voicing, extenders and repetitions
// are significant. OCR can insert ellipses between syllables or append emphasis.
// Scene lookup passes the core explicitly. Glyph ownership uses the full reading.
inline std::vector<uint32_t> kana_reading(const std::string& text){
 std::vector<uint32_t> out;
 for(auto cp:codepoints(text)){
  if(cp=='.'||cp==0x2026||cp==0x2025||cp=='!'||cp==0xff01)continue;
  if(cp>=0x3041&&cp<=0x3096)cp+=0x60;
  if(cp!=0x30fc&&(cp<0x30a1||cp>0x30f6))return {};
  out.push_back(cp);
 }
 return out;
}
inline bool has_cue(const json& rule,const json& nearby){
 const auto& cues=rule.at("cues");
 const auto limit=std::min(nearby.size(),rule.value("cueLines",nearby.size()));
 for(size_t i=0;i<limit;i++){
  const auto& text=nearby.at(i).get_ref<const std::string&>();
  for(const auto& cue:cues){
   const auto& word=cue.get_ref<const std::string&>();
   if(!word.empty()&&text.find(word)!=std::string::npos)return true;
  }
  if(!rule.contains("cueCompounds"))continue;
  const auto& compound=rule.at("cueCompounds");
  for(const auto& prefix:compound.at("prefixes")){
   const auto& stem=prefix.get_ref<const std::string&>();
   if(stem.empty())continue;
   for(auto at=text.find(stem);at!=std::string::npos;at=text.find(stem,at+stem.size())){
    auto end=at+stem.size();
    if(text.compare(end,std::string("・").size(),"・")==0)end+=std::string("・").size();
    for(const auto& suffix:compound.at("suffixes")){
     const auto& head=suffix.get_ref<const std::string&>();
     if(!head.empty()&&text.compare(end,head.size(),head)==0)return true;
    }
   }
  }
 }
 return false;
}
inline std::string standalone_gloss(const json& rules,const std::string& text,const json& nearby=json::array(),bool requireCue=false){
 const auto reading=kana_reading(text);if(reading.size()<2||reading.size()>24)return {};
 for(const auto& rule:rules){
  if(!rule.value("standalone",false)||(requireCue&&!rule.contains("cues")))continue;
  for(const auto& form:rule.at("forms"))if(kana_reading(form.get_ref<const std::string&>())==reading){
   if(rule.contains("cues")&&!has_cue(rule,nearby))break;
   std::string word=rule.at("ko");
   if(text.find("...")!=std::string::npos||text.find("…")!=std::string::npos)word+="…";
   if(!text.empty()&&(text.back()=='!'||(text.size()>=3&&text.compare(text.size()-3,3,"！")==0)))word+="!";
   return word;
  }
 }
 return {};
}
inline std::string gloss(const json& rules,const std::string& text,const json& context,const json& peers=json::array()){
 if(!rules.is_array())return {};
 for(const auto& rule:rules){
  const auto& forms=rule.at("forms");if(std::find(forms.begin(),forms.end(),text)==forms.end())continue;
  if(rule.contains("nearbyEffects")){
   const auto& family=rule.at("nearbyEffects");
   if(std::none_of(peers.begin(),peers.end(),[&](const json& sound){return std::find(family.begin(),family.end(),sound)!=family.end();}))continue;
  }
  if(rule.contains("cues")&&!has_cue(rule,context))continue;
  return rule.at("ko").get<std::string>();
 }
 return {};
}
// A weak reading of an elongated sound can be resolved by a nearby, independently
// read member of its sound family. Keep ordinary words and isolated OCR untouched.
inline std::string scene_gloss(const json& rules,const json& row,const json& rows,const json& nearby){
 const auto& source=row.at("text").get_ref<const std::string&>();
 const auto chars=codepoints(source);
 const auto end=decoration_suffix_offset(source,chars);
 const bool decorated=end!=source.size();
 const auto text=source.substr(0,end);
 if(decorated&&(!translation_output::effect(row)||chars.size()>24||!has_kana(text)||only_sound_ending(text)))return {};
 const auto caption=[&](const std::string& word){return decorated?caption_with_source_decorations(word,source):word;};
 json peers=json::array();
 if(row.contains("bbox")){
  const auto box=row.at("bbox").get<Box>();const int reach=std::max(box[2]-box[0],box[3]-box[1]);
  for(const auto& other:rows){
   if(!translation_output::effect(other)||!other.contains("bbox")||other.value("ocrUnreliable",false)||other.value("ocrTruncated",false))continue;
   const auto b=other.at("bbox").get<Box>();
   if(!overlap(box,b)&&std::max({b[0]-box[2],box[0]-b[2],b[1]-box[3],box[1]-b[3]})<=reach)peers.push_back(other.at("text"));
  }
 }
 const auto standalone=standalone_gloss(rules,text,nearby);if(!standalone.empty())return caption(standalone);
 const auto exact=gloss(rules,text,nearby,peers);
 if(!exact.empty()||!row.contains("bbox"))return caption(exact);
 const auto word=codepoints(text);if(word.size()<5||word.size()>16)return {};
 const auto box=row.at("bbox").get<Box>();
 for(const auto& rule:rules){
  if(!rule.contains("corroboratingSounds"))continue;
  bool similar=false;
  for(const auto& form:rule.at("forms")){
   const auto ref=codepoints(form.get<std::string>());if(ref.size()!=word.size()||ref[0]!=word[0]||ref[1]!=word[1]||ref.back()!=word.back())continue;
   size_t changes=0;bool elongation=true;
   for(size_t i=0;i<word.size();++i)if(word[i]!=ref[i]){
    ++changes;elongation&=translation_output::kana(word[i])&&i+1<ref.size()&&ref[i]==ref[i+1]&&i+2<ref.size()&&ref[i]==ref[i+2];
   }
   if(changes<=1&&elongation){similar=true;break;}
  }
  if(!similar)continue;
  const auto& family=rule.at("corroboratingSounds");
  for(const auto& peer:rows){
   if(!translation_output::effect(peer)||!peer.contains("bbox")||peer.value("ocrUnreliable",false)||peer.value("ocrTruncated",false)||
      std::find(family.begin(),family.end(),peer.value("text",std::string{}))==family.end())continue;
   const auto b=peer.at("bbox").get<Box>();if(overlap(b,box))continue;
   const int dx=std::max({0,b[0]-box[2],box[0]-b[2]}),dy=std::max({0,b[1]-box[3],box[1]-b[3]});
   if(dx<=std::max(b[2]-b[0],box[2]-box[0])&&dy<=std::min(b[3]-b[1],box[3]-box[1])*.5)return caption(rule.at("ko"));
  }
 }
 return {};
}

}
