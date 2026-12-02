#include "../native/ocr_watermark.hpp"
#include <cassert>

int main(){
 namespace mark=ocr_watermark;
 const int w=220,h=150;
 auto page=[&](int x,int y){
  std::vector<uint8_t> image(w*h,255);
  for(int i=0;i<80;i+=4){
   const int top=2+i%3;
   for(int dy=top;dy<top+6;++dy)for(int dx=0;dx<3;++dx)image[(y+dy)*w+x+i+dx]=84;
  }
  return image;
 };
 auto makeRow=[](std::string text,Box box){return json::array({{{"text",text},{"bbox",box}}});};
 const auto scratch=fs::temp_directory_path()/("manga-watermark-test-"+std::to_string(Clock::now().time_since_epoch().count()));
 auto read=[](const PageImage&)->std::string{assert(false);return {};};
 auto first=page(8,9),second=page(75,60);
 const Box address{8,9,88,23};auto a=makeRow("Sample.press",address);
 assert(mark::filter(a,first,w,h,scratch,"reader.test",read).empty()&&a.size()==1);
 assert(mark::filter(a,first,w,h,scratch,"reader.test",read).empty()&&a.size()==1);
 const Box part{75,60,103,74};auto label=makeRow("Sam",part);
 assert(mark::filter(label,second,w,h,scratch,"other.test",read).empty()&&label.size()==1);
 auto title=makeRow("DRAGONHUNTTRIBE",part);
 assert(mark::filter(title,second,w,h,scratch,"reader.test",read).empty()&&title.size()==1);
 auto unrelated=makeRow("Sam",{5,115,33,129});
 assert(mark::filter(unrelated,second,w,h,scratch,"reader.test",read).empty()&&unrelated.size()==1);
 assert(mark::filter(label,second,w,h,scratch,"reader.test",read).size()==1&&label.empty());
 assert(mark::filter(a,first,w,h,scratch,"reader.test",read).size()==1&&a.empty());
 assert(mark::retain_suffix("そxxxいえばまだ決めていない","そういえばまた決めていない")=="そういえばまだ決めていない");
 assert(!mark::preserves_reading("その町で出会った二人の友達","町"));
 assert(mark::origin("https://other.test/comic/2")=="other.test");
 fs::remove(scratch);
}
