#pragma once

#include "sound_effect_mask.hpp"
#include "cover_smooth_background.hpp"

namespace poster_restore {

inline fs::path model_file(const fs::path& root, const json& cfg, const char* key) {
 const auto path = fs::u8path(cfg.at(key).get<std::string>());
 require(!path.empty() && !path.is_absolute() && !path.has_root_name(), "Invalid cover restoration path");
 for (const auto& part : path) require(part != "..", "Cover restoration path leaves the app folder");
 const auto absolute = root / path;
 require(fs::is_regular_file(absolute), std::string("Missing cover restoration asset: ") + key);
 return absolute;
}

// Require a confident stroke core before following weaker edge pixels.
// A component must belong to the selected column to survive a loose crop.
inline int title_hue(const std::string& hex) {
 if (hex.size() != 7 || hex[0] != '#') return -1;
 Color rgb{};
 for (size_t i = 0; i < rgb.size(); ++i) rgb[i] = uint8_t(std::stoi(hex.substr(1+2*i,2),nullptr,16));
 return sound_effect::hue_bin(rgb.data());
}

inline void add_cover_stroke(RestorationMask& mask, const std::vector<int>& pixels, int padding) {
 const int w=mask.bounds[2]-mask.bounds[0],h=mask.bounds[3]-mask.bounds[1];
 for (int i:pixels) {
  const int x=i%w,y=i/w;
  for (int dy=-padding;dy<=padding;++dy) for(int dx=-padding;dx<=padding;++dx) {
   if(dx*dx+dy*dy>padding*padding || x+dx<0 || x+dx>=w || y+dy<0 || y+dy>=h) continue;
   auto& bit=mask.pixels[size_t(y+dy)*w+x+dx];
   if(!bit){bit=1;++mask.count;}
  }
 }
}

inline RestorationMask cover_mask(const sound_effect::ProbabilityMap& fine, const sound_effect::ProbabilityMap& inverse,
                                   const sound_effect::ProbabilityMap* detail, const sound_effect::ProbabilityMap* detail_inverse,
                                   const PageImage& image, const Box& region, int hue, bool enrich=true) {
 const int margin = std::clamp((region[2] - region[0]) / 9, 6, 24);
 const Box crop = expand_box(region, margin, image.width, image.height);
 const int w = crop[2] - crop[0], h = crop[3] - crop[1];
 std::vector<uint8_t> binary(size_t(w) * h);
 std::vector<uint8_t> confidence(binary.size()), light(binary.size()), colored(binary.size());
 size_t color_support = 0;
 for (int y = 0; y < h; ++y) for (int x = 0; x < w; ++x) {
  const int px=crop[0]+x,py=crop[1]+y;
  const auto* color=image.rgb.data()+(size_t(py)*image.width+px)*3;
  const auto low=std::min({color[0],color[1],color[2]}),high=std::max({color[0],color[1],color[2]});
  const size_t i=size_t(y)*w+x;
  auto p=fine.at(px,py,image);
  if(detail) p=std::max(p,detail->at(px,py,image));
  if (enrich && low>=178 && high-low<=58) {
   p=std::max(p,inverse.at(px,py,image));
   if(detail_inverse)p=std::max(p,detail_inverse->at(px,py,image));
   light[i]=low>=205;
  }
  colored[i]=sound_effect::same_hue(hue,sound_effect::hue_bin(color));
  color_support+=colored[i]&&p>=153;
  confidence[i]=p;
 }
 std::vector<std::vector<int>> components;
 sound_effect::label_pixels(light,w,h,true,components);
 for(const auto& part:components) {
  if(part.size()<3 || part.size()*8>light.size())continue;
  const auto evidence=std::count_if(part.begin(),part.end(),[&](int i){return confidence[i]>=90;});
  if(evidence>=3 && size_t(evidence)*9>=part.size()) {
   for(int i:part)confidence[i]=std::max(confidence[i],uint8_t(176));
  }
 }
 for(size_t i=0;i<binary.size();++i) {
  if(color_support>=25 && colored[i]) confidence[i]=std::max(confidence[i],uint8_t(176));
  binary[i]=confidence[i]>=56;
 }
 components.clear();
 sound_effect::label_pixels(binary, w, h, true, components);
 RestorationMask mask;
 mask.bounds = crop;
 mask.pixels.resize(binary.size());
 const int padding = enrich ? std::clamp((region[2] - region[0]) / 23, 3, 7)
                            : std::clamp((region[2] - region[0]) / 35, 2, 5);
 const auto span=[](const Box& b){return std::max(b[2]-b[0],b[3]-b[1]);};
 const int major_size=std::clamp((region[2]-region[0])/5,16,42);
 const int neighbor=std::clamp(major_size/2,8,19);
 std::vector<std::pair<size_t,Box>> confirmed;
 std::vector<Box> large;
 for (size_t k=0;k<components.size();++k) {
  const auto& c=components[k];
  size_t owned = 0, strong = 0;
  for (const int i : c) {
   const int x = crop[0] + i % w, y = crop[1] + i / w;
   owned += x >= region[0] && x < region[2] && y >= region[1] && y < region[3];
   strong += confidence[i] >= 153;
  }
  if (c.size() < 3 || owned * 5 < c.size() * 3 || strong < std::max(size_t(2), c.size() / 12)) continue;
  const auto bounds=component_box(c,w,h);
  confirmed.emplace_back(k,bounds);
  if(span(bounds)>=major_size)large.push_back(expand_box(bounds,neighbor,w,h));
 }
 for(const auto& candidate:confirmed) {
  const auto& bounds=candidate.second;
  // A tall title box often also contains thin credits of a much smaller size.
  if(large.empty() || span(bounds)>=major_size ||
     std::any_of(large.begin(),large.end(),[&](const Box& anchor){return overlap(anchor,bounds)>0;}))
   add_cover_stroke(mask,components[candidate.first],padding);
 }
 return mask;
}

// A single vertical wordmark may end in punctuation printed in the color of
// another column. Follow only bounded, high-contrast source ink in the
// established palette, leaving weak gray credits and light artwork alone.
inline void complete_cover_strokes(RestorationMask& mask, const PageImage& img, const Box& region, const std::set<int>& hues) {
 if(!mask.count)return;
 const int w=mask.bounds[2]-mask.bounds[0],h=mask.bounds[3]-mask.bounds[1];
 const int title_width=region[2]-region[0];
 std::vector<uint8_t> colored(mask.pixels.size()),white(mask.pixels.size());
 std::vector<int> white_rows(h+1);
 for(int y=0;y<h;++y)for(int x=0;x<w;++x){
  const int px=mask.bounds[0]+x,py=mask.bounds[1]+y;
  const auto* c=img.rgb.data()+(size_t(py)*img.width+px)*3;
  const int low=std::min({c[0],c[1],c[2]}),high=std::max({c[0],c[1],c[2]});
  const int hue=sound_effect::hue_bin(c);
  const auto i=size_t(y)*w+x;
  colored[i]=high>=184 && high-low>=105 && hues.count(hue)>0;
  white[i]=low>=211 && high-low<=40;
  if(mask.pixels[i] && low>=230 && high-low<=28)++white_rows[y+1];
 }
 for(int y=0;y<h;++y)white_rows[y+1]+=white_rows[y];
 for(const auto* channel:{&colored,&white}){
  std::vector<std::vector<int>> components;
  sound_effect::label_pixels(*channel,w,h,true,components);
  for(const auto& part:components){
   if(part.size()<6 || part.size()*14>mask.pixels.size())continue;
   auto b=component_box(part,w,h);
   const int span=std::max(b[2]-b[0],b[3]-b[1]);
   if(span>2*title_width)continue;
   size_t owned=0,confirmed=0,pure_white=0;
   for(int i:part){
    const int x=mask.bounds[0]+i%w,y=mask.bounds[1]+i/w;
    owned+=x>=region[0]&&x<region[2]&&y>=region[1]&&y<region[3];
    confirmed+=mask.pixels[i]!=0;
    if(channel==&white){
     const auto* c=img.rgb.data()+(size_t(y)*img.width+x)*3;
     const int low=std::min({c[0],c[1],c[2]}),high=std::max({c[0],c[1],c[2]});
     pure_white+=low>=230 && high-low<=28;
    }
   }
   if(owned*4<part.size()*3 || confirmed==part.size())continue;
   // Confirmed ink can grow across a tapered fringe. Detached saturated marks
   // near the end of the column may have no segmentation core at all.
   const bool detached=channel==&colored && b[3]+mask.bounds[1]>=region[3]-title_width &&
                       span>=std::max(8,title_width/13);
   // Kana and kanji may have several disconnected white strokes on the same
   // text row. Require matching pure ink and a nearby, independently masked
   // stroke at the same height before following a detached horizontal mark.
   const int bw=b[2]-b[0],bh=b[3]-b[1];
   const int rowPad=std::clamp(title_width/12,4,12);
   const int rowSupport=white_rows[std::min(h,b[3]+rowPad)]-white_rows[std::max(0,b[1]-rowPad)];
   const bool sibling=channel==&white && pure_white*4>=part.size()*3 &&
                      bw>=std::max(16,title_width/5) && bw*2>=bh &&
                      rowSupport>=std::max(25,int(part.size()/10));
   if(!detached && !sibling && (confirmed<4 || confirmed*12<part.size()))continue;
   if(mask.count+(part.size()-confirmed)*3>mask.pixels.size()/2)continue;
   add_cover_stroke(mask,part,confirmed?4:3);
  }
 }
}

// Keep the 512px model near source resolution even for a full-height title.
// Crop only the nonempty mask in each band.
inline RestorationMask band_mask(const RestorationMask& mask, int low, int high) {
 const int w = mask.bounds[2] - mask.bounds[0];
 Box box{mask.bounds[2],high,mask.bounds[0],low};
 for (int y = low; y < high; ++y) for (int x = mask.bounds[0]; x < mask.bounds[2]; ++x) {
  if (mask.pixels[size_t(y - mask.bounds[1]) * w + x - mask.bounds[0]]) {
   box = {std::min(box[0],x),std::min(box[1],y),std::max(box[2],x+1),std::max(box[3],y+1)};
  }
 }
 RestorationMask band;
 if (box[0] >= box[2] || box[1] >= box[3]) return band;
 band.bounds = box;
 for (int y = box[1]; y < box[3]; ++y) {
  const auto first = mask.pixels.begin() + size_t(y - mask.bounds[1]) * w + box[0] - mask.bounds[0];
  band.pixels.insert(band.pixels.end(),first,first+box[2]-box[0]);
 }
 band.count = std::count(band.pixels.begin(),band.pixels.end(),uint8_t(1));
 return band;
}

inline void run(const fs::path& root, const fs::path& work, const json& cfg) {
 const auto img = load_page(work / "original.png");
 const auto& regions = cfg.at("regions");
 require(regions.is_array() && !regions.empty() && regions.size() <= 24, "Invalid cover restoration regions");
 const int threads = std::clamp(cfg.value("threads", 4), 1, 6);
 const auto segment = model_file(root, cfg, "segmentation_model");
 const auto model = model_file(root, cfg, "inpaint_model");
 std::vector<std::pair<json,RestorationMask>> masks;
 auto found = json::array();
 std::set<int> title_hues;
 for(const auto& region:regions) {
  const auto hue=title_hue(region.value("ink",std::string{}));
  if(hue>=0)title_hues.insert(hue);
 }
 auto segment_page=[&](OrtExecution device){
  sound_effect::Segmenter engine(segment, threads, device);
  auto segment_pair=[&](PageImage view) {
   auto original=engine.run(view);
   for(auto& value:view.rgb)value=255-value;
   return std::make_pair(std::move(original),engine.run(view));
  };
  const auto whole=segment_pair(img);
  masks.clear();
  found=json::array();
  for (const auto& region : regions) {
   const auto bounds = region.at("box").get<Box>();
   require(restoration_box(bounds,img), "Cover restoration box is outside the source");
   const int w=bounds[2]-bounds[0],h=bounds[3]-bounds[1];
   std::optional<std::pair<sound_effect::ProbabilityMap,sound_effect::ProbabilityMap>> detail;
   if(regions.size()<=8 && w*2<=h && w<=img.width/3 && h<=1600) {
    const auto window=expand_box(bounds,32,img.width,img.height);
    detail=segment_pair(name_crop(img,window,2));
    detail->first.window=window;
    detail->first.whole=&whole.first;
    detail->second.window=window;
    detail->second.whole=&whole.second;
   }
   auto mask = cover_mask(whole.first,whole.second,detail?&detail->first:nullptr,detail?&detail->second:nullptr,
                          img,bounds,title_hue(region.value("ink",std::string{})));
   if(mask.count*2>mask.pixels.size()) {
    mask=cover_mask(whole.first,whole.second,nullptr,nullptr,img,bounds,-1);
    if(mask.count*2>mask.pixels.size())
     mask=cover_mask(whole.first,whole.second,nullptr,nullptr,img,bounds,-1,false);
   }
   if (mask.count > 10 && mask.count*2<=mask.pixels.size()) {
    complete_cover_strokes(mask,img,bounds,title_hues);
    found.push_back(region.at("id"));
    masks.emplace_back(region.at("id"),std::move(mask));
   }
  }
 };
 const auto segment_backend=cfg.value("segmentation_execution",std::string("cpu"));
 try{segment_page(OrtExecution{segment_backend,cfg.value("segmentation_gpu_index",0)});}
 catch(const std::exception&){if(segment_backend=="cpu")throw;segment_page(OrtExecution{"cpu",0});}
 require(!masks.empty(), "Cover lettering mask is empty");
 const auto execution = cfg.value("inpaint_execution", std::string("cpu"));
 const auto plugin = cfg.contains("inpaint_library") ? model_file(root,cfg,"inpaint_library") : fs::path{};
 MangaRestorer restorer(model,threads,OrtExecution{execution,cfg.value("inpaint_gpu_index",0)},plugin);
 std::vector<uint8_t> rgba(size_t(img.width) * img.height * 4);
 std::vector<uint8_t> context(rgba.size());
 for (const auto& mask : restoration_mask_groups(masks)) {
  for (int y = mask.bounds[1]; y < mask.bounds[3]; y += 320) {
   const int end=std::min(y+320,mask.bounds[3]);
   const auto band=band_mask(mask,std::max(mask.bounds[1],y-48),std::min(end+48,mask.bounds[3]));
   if(!band.count)continue;
   restorer.apply(img,band,context);
   for(int row=std::max(y,band.bounds[1]);row<std::min(end,band.bounds[3]);++row)
    for(int x=band.bounds[0];x<band.bounds[2];++x){
     const auto index=size_t(row-band.bounds[1])*(band.bounds[2]-band.bounds[0])+x-band.bounds[0];
     if(band.pixels[index]){
      const auto pos=(size_t(row)*img.width+x)*4;
      std::copy_n(context.data()+pos,4,rgba.data()+pos);
     }
    }
  }
 }
 polish_smooth_background(img,rgba);
 write_png(work / "restored.png",img.width,img.height,4,rgba.data());
 std::ofstream result(work / "result.json");
 result << json{{"restored",found},{"execution",execution}}.dump();
 require(bool(result), "Cannot write cover restoration result");
}

} // namespace poster_restore
