#pragma once
#ifdef __linux__
#include <sys/file.h>
#include <fcntl.h>
#include <unistd.h>
#endif
#include "ocr_dedup.hpp"
#include "name_reading.hpp"
#include "job_json.hpp"
#include <regex>

namespace ocr_watermark {
// Learn contrast pairs from a clean address in the reader's own pages.
// Neither the address, its font, nor its placement is known in advance.
inline bool address(const std::string& s,bool whole=false){
 static const std::regex host(R"(([a-z0-9-]{2,63}[.,])+[a-z]{2,10})",std::regex::icase);
 return s.size()<=512&&(whole?std::regex_match(s,host):std::regex_search(s,host));
}
inline bool possible(const std::string& s){
 return s.size()<=512&&std::adjacent_find(s.begin(),s.end(),[](unsigned char a,unsigned char b){
  return a<128&&b<128&&std::isalpha(a)&&std::isalpha(b);
 })!=s.end();
}
struct Pattern{
 int width=0,height=0,pageWidth=0,tone=0;
 std::string label;
 uint64_t source=0;bool repeated=false;
 std::vector<std::array<int,3>> edges; // x, ink y, nearby paper y
};
NLOHMANN_DEFINE_TYPE_NON_INTRUSIVE(Pattern,width,height,pageWidth,tone,label,source,repeated,edges)
inline int middle_ink(const std::vector<uint8_t>& gray,int stride,Box b){
 std::array<int,32> bins{};
 for(int y=b[1];y<b[3];++y)for(int x=b[0];x<b[2];++x)++bins[gray[size_t(y)*stride+x]/8];
 auto peak=std::max_element(bins.begin()+6,bins.begin()+21);
 return *peak>=10?int(peak-bins.begin())*8+4:0;
}
inline Pattern learn(const std::vector<uint8_t>& gray,int w,Box b){
 Pattern p;p.width=b[2]-b[0];p.height=b[3]-b[1];p.pageWidth=w;
 if(p.width<40||p.width>512||p.height<8||p.height>80||p.width<3*p.height)return {};
 p.tone=middle_ink(gray,w,b);if(!p.tone)return {};
 int paper=0,black=0;for(int y=b[1];y<b[3];++y)for(int x=b[0];x<b[2];++x){
  const int v=gray[size_t(y)*w+x];paper+=v>=220;black+=v<p.tone/2;
 }
 if(paper<area(b)*.40||black>area(b)*.012)return {};
 for(int x=1;x<p.width-1;x+=2){
  int best=99,ink=0,light=0;
  for(int y=1;y<p.height-1;++y){
   const int error=std::abs(gray[size_t(b[1]+y)*w+b[0]+x]-p.tone);if(error>16||error>=best)continue;
   for(int d:{-3,3,-4,4,-2,2,-5,5}){
    const int yy=y+d;if(yy<0||yy>=p.height||gray[size_t(b[1]+yy)*w+b[0]+x]<235)continue;
    best=error;ink=y;light=yy;break;
   }
  }
  if(best<99)p.edges.push_back({x,ink,light});
 }
 if(p.edges.size()<16)return {};
 return p;
}
struct Match{Box box{};int tone=0;};
inline Match locate(const Pattern& p,const std::vector<uint8_t>& gray,int w,int h,Box b,bool fullAddress=false){
 const double scale=double(w)/p.pageWidth;
 if(scale<.5||scale>2||b[2]-b[0]>480||b[3]-b[1]>480)return {};
 const int pw=std::lround(p.width*scale),ph=std::lround(p.height*scale);
 auto edges=p.edges;for(auto& e:edges){
  e[0]=std::clamp(int(std::lround(e[0]*scale)),0,pw-1);
  for(int i:{1,2})e[i]=std::clamp(int(std::lround(e[i]*scale)),0,ph-1);
 }
 int best=0;Match found;
 for(int y=std::max(0,b[1]-ph+3);y<=std::min(h-ph,b[3]-3);++y)
 for(int x=std::max(0,b[0]-pw+8);x<=std::min(w-pw,b[2]-8);++x){
  int hits=0,visible=0,inside=0,first=pw,last=0;
  for(const auto& e:edges){
   const int xx=x+e[0],yy=y+e[1];
   const int paper=gray[size_t(y+e[2])*w+xx],ink=gray[size_t(yy)*w+xx];
   if(paper<(fullAddress?55:195))continue;
   ++visible;
   if(std::abs(ink-p.tone)>30||paper<195){
    if(!fullAddress||std::abs(ink-paper*p.tone/255)>std::max(13,paper/8))continue;
   }
   ++hits;if(xx>=b[0]&&xx<b[2]&&yy>=b[1]&&yy<b[3])++inside;
   first=std::min(first,e[0]);last=std::max(last,e[0]);
  }
  if(hits<8||inside<5||last-first<18*scale||hits*100<visible*73)continue;
  const int score=hits*2-(visible-hits);
  if(score>best){best=score;found={{x,y,x+pw,y+ph},p.tone};}
 }
 return found;
}
// Isolate darker source strokes. Reject speckles before tightening the crop:
// a single compression pixel can otherwise turn a vertical line horizontal.
inline PageImage dark_text(const std::vector<uint8_t>& g,int w,Box b,int cutoff){
 const int bw=b[2]-b[0],bh=b[3]-b[1];std::vector<uint8_t> ink(size_t(bw)*bh);
 Box tight{bw,bh,0,0};int pixels=0;
 for(int y=0;y<bh;++y)for(int x=0;x<bw;++x){
  if(g[size_t(b[1]+y)*w+b[0]+x]>=cutoff)continue;
  int neighbors=0;for(int yy=std::max(0,y-1);yy<=std::min(bh-1,y+1);++yy)
   for(int xx=std::max(0,x-1);xx<=std::min(bw-1,x+1);++xx)neighbors+=g[size_t(b[1]+yy)*w+b[0]+xx]<cutoff;
  if(neighbors<3)continue;
  ++pixels;ink[size_t(y)*bw+x]=1;tight={std::min(tight[0],x),std::min(tight[1],y),std::max(tight[2],x+1),std::max(tight[3],y+1)};
 }
 if(pixels<24||tight[2]-tight[0]<5||tight[3]-tight[1]<6)return {};
 PageImage out;out.width=tight[2]-tight[0]+16;out.height=tight[3]-tight[1]+16;
 out.rgb.assign(size_t(out.width)*out.height*3,255);
 for(int y=tight[1];y<tight[3];++y)for(int x=tight[0];x<tight[2];++x)if(ink[size_t(y)*bw+x]){
  const size_t i=(size_t(8+y-tight[1])*out.width+8+x-tight[0])*3;
  out.rgb[i]=out.rgb[i+1]=out.rgb[i+2]=0;
 }
 return out;
}
inline bool crossing_band(const std::vector<uint8_t>& g,int w,Box b,int tone){
 const int h=b[3]-b[1],band=std::max(4,h/4);
 std::vector<int> mid(h+1),dark(h+1);
 for(int y=0;y<h;++y){
  mid[y+1]=mid[y];dark[y+1]=dark[y];
  for(int x=b[0];x<b[2];++x){int v=g[size_t(y+b[1])*w+x];mid[y+1]+=std::abs(v-tone)<=16;dark[y+1]+=v<tone/2;}
 }
 if(mid.back()<24||dark.back()<32)return false;
 for(int i=0;i+band<=h;++i)if((mid[i+band]-mid[i])>.57*mid.back()&&dark.back()-(dark[i+band]-dark[i])>.50*dark.back())return true;
 return false;
}
inline std::string origin(const std::string& url){
 const auto start=url.find("://");if(start==std::string::npos)return {};
 auto site=url.substr(start+3,url.find_first_of("/?#",start+3)-(start+3));
 if(site.size()>255||site.empty()||site.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-:[]")!=std::string::npos)return {};
 return site;
}
inline bool fragment(const std::string& s,const std::string& label){
 auto letters=[](const std::string& text){
  std::string out;for(unsigned char c:text)if(c<128&&std::isalnum(c))out+=char(std::tolower(c));return out;
 };
 const auto part=letters(s),host=letters(label);
 if(part.size()<3||part.size()>host.size())return false;
 for(size_t offset=0;offset+part.size()<=host.size();++offset){
  int errors=0;for(size_t i=0;i<part.size();++i)errors+=part[i]!=host[offset+i];
  if(errors<=1)return true;
 }
 return false;
}
inline std::string retain_suffix(const std::string& prior,const std::string& recovered){
 const auto last=prior.find_last_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");
 if(last==std::string::npos)return recovered;
 const auto tail=prior.substr(last+1);const auto chars=ocr_characters(tail,false);
 if(chars.size()<4||static_cast<unsigned char>(tail.front())<128)return recovered;
 size_t length=0;for(int i=0;i<3&&length<tail.size();++i){
  ++length;while(length<tail.size()&&(static_cast<unsigned char>(tail[length])&0xc0)==0x80)++length;
 }
 const auto anchor=tail.substr(0,length);const auto pos=recovered.find(anchor);
 if(pos==std::string::npos||recovered.find(anchor,pos+1)!=std::string::npos)return recovered;
 const auto read=ocr_characters(recovered.substr(pos),false);
 if(read.size()!=chars.size()||ocr_substring_distance(chars,read,false)>chars.size()/6)return recovered;
 return recovered.substr(0,pos)+tail;
}
inline bool preserves_reading(const std::string& prior,const std::string& recovered){
 auto source=ocr_characters(prior),newText=ocr_characters(recovered);
 source.erase(std::remove_if(source.begin(),source.end(),[](auto c){return c<128;}),source.end());
 if(newText.empty())return false;
 if(source.empty())return std::any_of(newText.begin(),newText.end(),[](auto c){return c>=128||std::isalpha(static_cast<unsigned char>(c));});
 return ocr_substring_distance(source,newText)<=source.size()/5;
}
inline bool valid(const Pattern& p){
 return address(p.label,true)&&p.pageWidth>0&&p.width>=40&&p.width<=512&&p.height>=8&&p.height<=80&&p.tone>=44&&p.tone<=170&&p.edges.size()>=16&&p.edges.size()<=256&&
 std::all_of(p.edges.begin(),p.edges.end(),[&](auto e){return e[0]>=0&&e[0]<p.width-1&&e[1]>=0&&e[1]<p.height-1&&e[2]>=0&&e[2]<p.height;});
}
template<class Read>
json filter(json& rows,const std::vector<uint8_t>& gray,int w,int h,const fs::path& cache,const std::string& site,Read read){
 json discarded=json::array();
 if(!std::any_of(rows.begin(),rows.end(),[](const json& r){return possible(r.value("text",std::string{}));}))return discarded;
#ifdef __linux__
 // Each page process can learn a site watermark. Serialize the cache read/modify/write.
 fs::create_directories(cache.parent_path());
 struct CacheLock{int fd;~CacheLock(){if(fd>=0)::close(fd);}} lock{::open((cache.string()+".lock").c_str(),O_CREAT|O_RDWR|O_CLOEXEC,0600)};
 if(lock.fd<0||::flock(lock.fd,LOCK_EX)!=0)return discarded;
#endif
 json sites=json::object();Pattern pattern;
 try{
  if(!site.empty()&&fs::is_regular_file(cache)&&fs::file_size(cache)<128*1024){
   sites=read_json(cache);if(!sites.is_object())sites=json::object();
   if(sites.contains(site)){auto p=sites.at(site).get<Pattern>();if(valid(p))pattern=std::move(p);}
  }
 }catch(const std::exception&){sites=json::object();}
 uint64_t fingerprint=1469598103934665603ULL;
 for(size_t k=0,step=std::max<size_t>(1,gray.size()/1024);k<gray.size();k+=step)fingerprint=(fingerprint^gray[k])*1099511628211ULL;
 auto save=[&](){
  sites[site]=pattern;
  if(sites.size()>12){sites=json::object();sites[site]=pattern;}
  try{fs::create_directories(cache.parent_path());atomic_job_json(cache,sites);}catch(const std::exception&){}
 };
 json kept=json::array();
 for(auto& row:rows){
  const std::string prior=row.at("text");Box b=row.at("bbox");const int bw=b[2]-b[0],bh=b[3]-b[1];
  if(!possible(prior)||bw<4||bh<4||bw>480||bh>480){kept.push_back(std::move(row));continue;}
  const bool domain=address(prior),whole=domain&&address(prior,true);
  const bool latin=std::all_of(prior.begin(),prior.end(),[](unsigned char c){return c<128;});
  const bool related=fragment(prior,pattern.label);
  if(latin&&!related&&!domain){kept.push_back(std::move(row));continue;}
  Match mark;
  if(!pattern.edges.empty()&&(pattern.repeated||pattern.source!=fingerprint))mark=locate(pattern,gray,w,h,b,whole&&related);
  if(whole&&prior.find('.')!=std::string::npos&&!mark.tone&&!site.empty()){
   auto learned=learn(gray,w,b);learned.label=prior;
   if(valid(learned)){
    pattern=std::move(learned);pattern.source=fingerprint;save();
    // A single clean address could be part of the story. Require independent
    // visual evidence before suppressing a short label or a printed address.
   }
  }
  const bool narrow=mark.tone&&bh<=(mark.box[3]-mark.box[1])*1.6&&
                    overlap(b,mark.box)>.48*area(b)&&related;
  if(mark.tone&&related&&!pattern.repeated&&!site.empty()){pattern.repeated=true;save();}
  if(!narrow&&(mark.tone||(domain&&bh>=bw*.65))){
   const int tone=mark.tone?mark.tone:middle_ink(gray,w,b);
   if(tone&&(mark.tone||crossing_band(gray,w,b,tone))){
    auto first=dark_text(gray,w,b,tone*55/100),second=dark_text(gray,w,b,tone*73/100);
    if(!first.rgb.empty()&&!second.rgb.empty()){
     const auto a=read(first);
     auto scaled=name_crop(second,{0,0,second.width,second.height},2,4);const auto z=read(scaled);
     if(a==z&&!a.empty()&&a!=prior&&!address(a)&&preserves_reading(prior,a)){
      row["text"]=retain_suffix(prior,a);row["ocrTruncated"]=false;row["watermarkRecovery"]={{"prior",prior},{"method","separated-ink-consensus"}};
      kept.push_back(std::move(row));continue;
     }
    }
   }
  }
  if(mark.tone&&(narrow||whole&&related)&&latin){
   discarded.push_back({{"sourceBox",b},{"text",prior},{"reason",narrow?"matched-imprint":"unreadable-overlap"}});continue;
  }
  kept.push_back(std::move(row));
 }
 rows=std::move(kept);return discarded;
}
}
