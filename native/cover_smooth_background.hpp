#pragma once

namespace poster_restore {

inline Box component_box(const std::vector<int>& part, int w, int h) {
 Box b{w,h,0,0};
 for(int i:part){
  const int x=i%w,y=i/w;
  b={std::min(b[0],x),std::min(b[1],y),std::max(b[2],x+1),std::max(b[3],y+1)};
 }
 return b;
}

// Fit the surrounding color in source coordinates. A quadratic also follows
// gradual changes in hue and avoids flattening a sky or a printed gradient.
using SurfaceBasis = std::array<double,6>;
using Surface = std::array<std::array<double,3>,6>;

inline bool fit_surface(const std::vector<SurfaceBasis>& basis, const std::vector<Color>& source,
                        const std::vector<int>& samples, Surface& surface) {
 std::array<std::array<double,9>,6> equations{};
 for(int i:samples)for(int row=0;row<6;++row){
  for(int col=0;col<6;++col)equations[row][col]+=basis[i][row]*basis[i][col];
  for(int c=0;c<3;++c)equations[row][6+c]+=basis[i][row]*source[i][c];
 }
 for(int col=0;col<6;++col){
  int best=col;
  for(int row=col+1;row<6;++row)
   if(std::abs(equations[row][col])>std::abs(equations[best][col]))best=row;
  std::swap(equations[best],equations[col]);
  const double pivot=equations[col][col];
  if(std::abs(pivot)<1e-6)return false;
  for(int k=col;k<9;++k)equations[col][k]/=pivot;
  for(int row=0;row<6;++row)if(row!=col){
   const double scale=equations[row][col];
   for(int k=col;k<9;++k)equations[row][k]-=scale*equations[col][k];
  }
 }
 for(int row=0;row<6;++row)std::copy_n(equations[row].begin()+6,3,surface[row].begin());
 return true;
}

inline std::array<double,3> surface_color(const Surface& surface, const SurfaceBasis& basis) {
 std::array<double,3> rgb{};
 for(int row=0;row<6;++row)for(int c=0;c<3;++c)rgb[c]+=surface[row][c]*basis[row];
 return rgb;
}

inline void cover_distances(std::vector<int>& distance, int w, int h) {
 // A 3/4 chamfer gives near-Euclidean distances without scanning a disk per pixel.
 for(int y=0;y<h;++y)for(int x=0;x<w;++x){
  const int i=y*w+x;
  if(x>0)distance[i]=std::min(distance[i],distance[i-1]+3);
  if(y==0)continue;
  distance[i]=std::min(distance[i],distance[i-w]+3);
  if(x>0)distance[i]=std::min(distance[i],distance[i-w-1]+4);
  if(x+1<w)distance[i]=std::min(distance[i],distance[i-w+1]+4);
 }
 for(int y=h-1;y>=0;--y)for(int x=w-1;x>=0;--x){
  const int i=y*w+x;
  if(x+1<w)distance[i]=std::min(distance[i],distance[i+1]+3);
  if(y+1==h)continue;
  distance[i]=std::min(distance[i],distance[i+w]+3);
  if(x>0)distance[i]=std::min(distance[i],distance[i+w-1]+4);
  if(x+1<w)distance[i]=std::min(distance[i],distance[i+w+1]+4);
 }
}

inline void polish_smooth_component(const PageImage& image, const std::vector<uint8_t>& masked,
                                    const std::vector<int>& component, const Box& bounds,
                                    std::vector<uint8_t>& rgba) {
 const int bw=bounds[2]-bounds[0],bh=bounds[3]-bounds[1];
 if(component.size()<24 || bw>320 || bh>320)return;
 const auto crop=expand_box(bounds,14,image.width,image.height);
 const int w=crop[2]-crop[0],h=crop[3]-crop[1],count=w*h;
 const auto pixel=[&](int i){return size_t(crop[1]+i/w)*image.width+crop[0]+i%w;};
 std::vector<int> distance(count,10000),allDistance(count,10000),collar;
 for(int p:component)distance[(p/image.width-crop[1])*w+p%image.width-crop[0]]=0;
 cover_distances(distance,w,h);
 std::vector<SurfaceBasis> basis(count);
 std::vector<Color> source(count);
 for(int i=0;i<count;++i){
  const double x=(crop[0]+i%w-bounds[0]-.5*bw)/std::max(bw,20);
  const double y=(crop[1]+i/w-bounds[1]-.5*bh)/std::max(bh,20);
  basis[i]={1,x,y,x*x,x*y,y*y};
  const auto p=pixel(i);
  std::copy_n(image.rgb.data()+3*p,3,source[i].begin());
  if(masked[p])allDistance[i]=0;
  if(distance[i]>=6&&distance[i]<=21&&!masked[p])collar.push_back(i);
 }
 if(collar.size()<48)return;

 auto samples=collar;
 Surface surface{};
 std::vector<double> error(count),residuals;
 residuals.reserve(collar.size());
 double median=0;
 for(int pass=0;pass<3;++pass){
  if(!fit_surface(basis,source,samples,surface))return;
  for(int i:collar){
   const auto color=surface_color(surface,basis[i]);
   error[i]=std::max({std::abs(color[0]-source[i][0]),std::abs(color[1]-source[i][1]),std::abs(color[2]-source[i][2])});
  }
  residuals.clear();
  for(int i:collar)residuals.push_back(error[i]);
  const auto middle=residuals.begin()+residuals.size()/2;
  std::nth_element(residuals.begin(),middle,residuals.end());
  median=*middle;
  const double threshold=std::max(8.,2.5*median);
  samples.clear();
  for(int i:collar)if(error[i]<=threshold)samples.push_back(i);
 }
 if(samples.size()*100<collar.size()*85)return;
 residuals.clear();
 for(int i:samples)residuals.push_back(error[i]);
 const auto middle=residuals.begin()+residuals.size()/2;
 std::nth_element(residuals.begin(),middle,residuals.end());
 if(*middle>2.45)return;

 std::array<int,3> low{255,255,255},high{};
 for(int i:samples)for(int c=0;c<3;++c){
  low[c]=std::min(low[c],int(source[i][c]));
  high[c]=std::max(high[c],int(source[i][c]));
 }
 std::vector<Color> background(count);
 std::vector<uint8_t> contrast(count),exposed(count);
 size_t ghosts=0;
 for(int i=0;i<count;++i){
  const auto color=surface_color(surface,basis[i]);
  double residual=0;
  int difference=0;
  for(int c=0;c<3;++c){
   if(!distance[i]&&(color[c]<low[c]-12||color[c]>high[c]+12))return;
   background[i][c]=uint8_t(std::lround(std::clamp(color[c],0.,255.)));
   residual=std::max(residual,std::abs(color[c]-source[i][c]));
   if(!distance[i])difference=std::max(difference,std::abs(int(background[i][c])-rgba[4*pixel(i)+c]));
  }
  error[i]=residual;
  contrast[i]=residual>=12;
  exposed[i]=residual>=28&&!masked[pixel(i)];
  ghosts+=difference>=9;
 }
 if(ghosts*20<component.size())return;

 std::vector<std::vector<int>> edges;
 sound_effect::label_pixels(exposed,w,h,true,edges);
 for(const auto& edge:edges){
  const auto b=component_box(edge,w,h);
  if(std::max(b[2]-b[0],b[3]-b[1])>=16&&
     std::any_of(edge.begin(),edge.end(),[&](int i){return distance[i]<=15;}))return;
 }
 edges.clear();
 sound_effect::label_pixels(contrast,w,h,true,edges);
 cover_distances(allDistance,w,h);
 std::vector<int> guard(count,10000),ink(count,10000);
 for(const auto& edge:edges){
  int owned=0,strongOutside=0;
  bool leavesMask=false;
  for(int i:edge){
   if(masked[pixel(i)])++owned;
   else if(error[i]>=28){
    ++strongOutside;
    leavesMask|=allDistance[i]>30;
   }
  }
  if(owned>=8&&size_t(owned)*5>=edge.size()*4&&!leavesMask){
   for(int i:edge)ink[i]=0;
  }else if(strongOutside>=4){
   for(int i:edge)if(!masked[pixel(i)]&&error[i]>=20)guard[i]=0;
  }
 }
 cover_distances(guard,w,h);
 cover_distances(ink,w,h);
 for(int i=0;i<count;++i){
  const auto p=pixel(i);
  const bool fringe=!masked[p]&&((!ink[i]&&distance[i]<=30)||(ink[i]<=3&&distance[i]<=9&&error[i]>=4));
  if((distance[i]&&!fringe)||guard[i]<=12)continue;
  const double mix=std::min(1.,(guard[i]-12)/24.);
  const auto& fill=error[i]<=3?source[i]:background[i];
  auto* dst=rgba.data()+4*p;
  for(int c=0;c<3;++c){
   const auto old=dst[3]?dst[c]:source[i][c];
   dst[c]=uint8_t(std::lround(old+mix*(fill[c]-old)));
  }
  dst[3]=255;
 }
}

inline void polish_smooth_background(const PageImage& image, std::vector<uint8_t>& rgba) {
 std::vector<uint8_t> masked(size_t(image.width)*image.height);
 for(size_t i=0;i<masked.size();++i)masked[i]=rgba[4*i+3]!=0;
 std::vector<std::vector<int>> components;
 sound_effect::label_pixels(masked,image.width,image.height,true,components);
 for(const auto& component:components){
  const auto bounds=component_box(component,image.width,image.height);
  polish_smooth_component(image,masked,component,bounds,rgba);
 }
}

} // namespace poster_restore
