(() => {
if(globalThis.MangaRender)return;
const image=src=>new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('이미지 로드 실패'));i.src=src;});
function direct(region){
 if(!['replace','white','restore'].includes(region.mode)||!region.translation?.trim())return false;
 const layout=textLayout(region);
 return !!layout&&(region.whiteBackground?.kind!=='tiny-balloon-ink'||tinyBalloonProofFits(region,layout,region.whiteBackground));
}
let manualAssetLoader;
const manualImages=new WeakMap();
function setAssetLoader(loader){manualAssetLoader=loader;}
function checkedManual(ref,result){
 if(ref?.version!==1||ref.width!==result.width||ref.height!==result.height||!/^manual-[0-9a-f]{32}\.png$/.test(ref.asset)||!/^[0-9a-f-]{36}$/.test(ref.job))throw Error('수동 복원 정보가 올바르지 않습니다. 다시 복원하세요.');
 restorationMaskCanvas(ref.mask,result);if(!ref.mask.runs.length)throw Error('지울 영역이 비어 있습니다.');return ref;
}
async function manualImage(ref,result){
 checkedManual(ref,result);if(!manualAssetLoader)throw Error('수동 복원 이미지를 불러올 수 없습니다. 편집기를 다시 여세요.');
 let saved=manualImages.get(ref);if(!saved||saved.asset!==ref.asset||saved.job!==ref.job){saved={asset:ref.asset,job:ref.job,promise:Promise.resolve().then(()=>manualAssetLoader(ref.job,ref.asset)).then(image)};manualImages.set(ref,saved);saved.promise.catch(()=>{if(manualImages.get(ref)===saved)manualImages.delete(ref);});}return saved.promise;
}
const masks=new WeakMap();
function whiteMask(background){
 if(masks.has(background))return masks.get(background);
 const {width,height,runs}=background;
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>512||height>512||!Array.isArray(runs)||runs.length%2||runs.length>width*height*2)throw Error('말풍선 경계 정보가 올바르지 않습니다.');
 const bits=new Uint8Array(width*height),canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const context=canvas.getContext('2d');context.fillStyle='#fff';let end=0;
 for(let index=0;index<runs.length;index+=2){
  const start=runs[index],length=runs[index+1];
  if(!Number.isInteger(start)||!Number.isInteger(length)||start<end||length<1||start+length>bits.length)throw Error('말풍선 경계 정보가 올바르지 않습니다.');
  end=start+length;bits.fill(1,start,end);
  for(let position=start;position<end;){const column=position%width,count=Math.min(width-column,end-position);context.fillRect(column,Math.floor(position/width),count,1);position+=count;}
 }
 const value={bits,canvas,width,height,area:bits.reduce((sum,value)=>sum+value,0)/(width*height)};masks.set(background,value);return value;
}
function coverage(background,result,box){
 const mask=whiteMask(background);
 const left=Math.max(0,Math.floor(box[0]*mask.width/result.width)),top=Math.max(0,Math.floor(box[1]*mask.height/result.height));
 const right=Math.min(mask.width,Math.ceil(box[2]*mask.width/result.width)),bottom=Math.min(mask.height,Math.ceil(box[3]*mask.height/result.height));
 let inside=0,total=0;
 for(let row=top;row<bottom;row++)for(let column=left;column<right;column++){total++;inside+=mask.bits[row*mask.width+column];}
 return total?inside/total:0;
}
function whiteBackground(result,region,geometry){
 if(geometry.width!==result.width||geometry.height!==result.height||!Array.isArray(geometry.bubbles))throw Error('말풍선 경계와 이미지 크기가 다릅니다.');
 // Explicit editor requests still require a safe, unoccupied bubble below.
 const area=background=>background.runs.filter((value,index)=>index%2).reduce((sum,length)=>sum+length,0)/(background.width*background.height);
 const candidates=geometry.bubbles.filter(background=>background.confidence>=.85&&coverage(background,result,region.bbox)>=.98&&coverage(background,result,region.box)>=.98&&area(background)<=.4).sort((left,right)=>area(left)-area(right));
 const background=candidates[0];
 if(!background)throw Object.assign(Error('안전하게 채울 말풍선 경계를 찾지 못했습니다. 흰 배경 범위를 글상자로 바꾸거나 툴팁을 사용하세요.'),{code:'NO_SAFE_BUBBLE'});
 if(result.regions.some(other=>other!==region&&other.text?.trim()&&coverage(background,result,other.bbox)>=.5))throw Object.assign(Error('같은 말풍선에 다른 글자가 있습니다. 다른 대사를 가리지 않도록 흰 배경 범위를 글상자로 선택하세요.'),{code:'NO_SAFE_BUBBLE'});
 return {...background,kind:'bubble'};
}
const confirmedPanel=region=>!region.panelCandidate||(region.textVerification?.version===1&&['ocr-consensus','ocr-context'].includes(region.textVerification.method)&&['LABEL','DIALOGUE'].includes(region.textVerification.role)&&Array.isArray(region.textVerification.sources)&&region.textVerification.sources.length>0);
const whiteCandidate=region=>!originalPunctuation(region)&&!region.automaticPunctuation&&confirmedPanel(region)&&['tooltip','replace'].includes(region.mode)&&['text','effect'].includes(region.type)&&!region.manual&&!region.displayOverride&&!region.truncated&&!region.ocrTruncated&&!!region.text?.trim()&&!!region.translation?.trim();
const intersection=(left,right)=>Math.max(0,Math.min(left[2],right[2])-Math.max(left[0],right[0]))*Math.max(0,Math.min(left[3],right[3])-Math.max(left[1],right[1]));
const boxArea=box=>Math.max(0,box[2]-box[0])*Math.max(0,box[3]-box[1]);
const validBox=(box,result)=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&box[0]>=0&&box[1]>=0&&box[2]<=result.width&&box[3]<=result.height&&boxArea(box)>0;
const textContext=document.createElement('canvas').getContext('2d');
const font=(points,region)=>globalThis.MangaFonts?MangaFonts.css(points,region):`600 ${points}px "Noto Sans CJK KR", "Malgun Gothic", sans-serif`;
const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'});
const layouts=new WeakMap();
const closing=/^[,.;:!?…、。，．？！：；％%°)\]}>»”’」』】〕〉》☆♡♥]+$/u;
// Caches live for one synchronous presentation only: font loading or edits
// on later calls cannot reuse stale metrics. Bounds prevent large captions
// from retaining an unbounded number of layout candidates.
let presentationMeasures=null,presentationWraps=null,presentationSegments=null;
function measureText(context,text){
 if(!presentationMeasures)return context.measureText(text);
 let cache=presentationMeasures.get(context.font);
 if(!cache&&presentationMeasures.size<64){cache=new Map();presentationMeasures.set(context.font,cache);}
 if(cache?.has(text))return cache.get(text);
 const value=context.measureText(text);
 if(cache&&cache.size<2048)cache.set(text,value);
 return value;
}
function textSegments(text){
 if(presentationSegments?.has(text))return presentationSegments.get(text);
 const value=[...graphemes.segment(text)].map(item=>item.segment);
 if(presentationSegments&&presentationSegments.size<2048)presentationSegments.set(text,value);
 return value;
}
function wrapText(context,text,width,keepHangul=true){
 if(!presentationWraps)return wrapTextUncached(context,text,width,keepHangul);
 const key=JSON.stringify([context.font,text,width,keepHangul]);
 if(presentationWraps.has(key))return presentationWraps.get(key);
 const value=wrapTextUncached(context,text,width,keepHangul);
 if(presentationWraps.size<2048)presentationWraps.set(key,value);
 return value;
}
function wrapTextUncached(context,text,width,keepHangul=true){
 const lines=[];let breaks=0,grouped=false;
 for(const paragraph of text.replace(/\r\n?/g,'\n').split('\n')){
  let line='';
  for(const word of paragraph.trim().split(/\s+/u).filter(Boolean)){
   const joined=line?line+' '+word:word;
   if(measureText(context,joined).width<=width){line=joined;continue;}
   if(closing.test(word)&&line&&measureText(context,line+word).width<=width){line+=word;continue;}
   if(line){lines.push(line);line='';}
   if(measureText(context,word).width<=width){line=word;continue;}
   const units=[];
   // Keep fitting Hangul, Latin and numeric runs intact without splitting grapheme clusters.
   const clusters=textSegments(word),parts=[];
   for(let index=0;index<clusters.length;){
    const first=clusters[index++],hangul=keepHangul&&/^\p{Script=Hangul}\p{M}*$/u.test(first),latin=/^\p{Script=Latin}\p{M}*$/u.test(first),numeric=/^\p{N}$/u.test(first);let part=first;
    while(index<clusters.length){
     if(hangul&&/^\p{Script=Hangul}\p{M}*$/u.test(clusters[index])||latin&&/^\p{Script=Latin}\p{M}*$/u.test(clusters[index])||numeric&&/^\p{N}$/u.test(clusters[index]))part+=clusters[index++];
     else if(numeric&&/^[.,]$/.test(clusters[index])&&/^\p{N}$/u.test(clusters[index+1]||'')){part+=clusters[index++]+clusters[index++];}
     else break;
    }
    parts.push(part);if(hangul&&part.length>first.length&&measureText(context,part).width<=width)grouped=true;
   }
   for(const part of parts){
    const segments=measureText(context,part).width<=width?[part]:textSegments(part);
    for(const segment of segments){if(closing.test(segment)&&units.length&&measureText(context,units[units.length-1]+segment).width<=width)units[units.length-1]+=segment;else units.push(segment);}
   }
   for(const unit of units){if(line&&measureText(context,line+unit).width>width){lines.push(line);if(!/^\p{Pd}+$/u.test(line))breaks++;line='';}line+=unit;}
  }
  lines.push(line);
 }
 return {lines,breaks,grouped};
}
const paintColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value.toLowerCase():null;
function paintOverride(r){
 const p=r.textPaint;if(!p||!paintColor(p.fill)||!(p.stroke===null||paintColor(p.stroke))||!Number.isFinite(p.width)||p.width<0||p.width>12)return null;
 return {fill:paintColor(p.fill),stroke:p.stroke===null?null:paintColor(p.stroke),width:p.width};
}
function blackInk(color){
 const rgb=parseInt(color.slice(1),16),r=rgb>>16,g=rgb>>8&255,b=rgb&255;
 const max=Math.max(r,g,b);
 return max<=64&&max-Math.min(r,g,b)<=24;
}
const paintRGB=color=>[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
function whiteInk(color){
 const rgb=paintRGB(color),min=Math.min(...rgb);
 return min>=224&&Math.max(...rgb)-min<=16;
}
function luminance(rgb){
 return rgb.map(c=>{c/=255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;}).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
}
function resolvePaint(r,samples,light=false,planOutline=false){
 const manual=paintOverride(r);if(manual)return manual;
 if(r.whiteBackground?.kind==='tiny-balloon-ink')return {fill:'#111111',stroke:null,width:0};
 const original=r.restorationScope==='sound-effect'&&r.restorationMask?.sourceEffectPaint;
 if(!light&&original&&paintColor(original.fill)&&(original.stroke===null||paintColor(original.stroke))){
  if(!r.manual&&!r.manualRestoration&&(!r.outlineChoice||r.outlineChoice==='auto')&&
     whiteInk(original.fill)&&(!original.stroke||whiteInk(original.stroke))){
   // Reserve the possible rim in glyph fitting and collision checks. Only paint
   // it where the restored artwork lacks contrast with the light source ink.
   const ink=luminance(paintRGB(original.fill)),paper=paintColor(r.backgroundColor);
   const lowContrast=level=>(Math.max(ink,level)+.05)/(Math.min(ink,level)+.05)<3;
   const rim=planOutline||(samples?.length
    ?samples.filter(rgb=>lowContrast(luminance(rgb))).length>=samples.length/4
    :paper&&lowContrast(luminance(paintRGB(paper))));
   return {fill:original.fill,stroke:rim?'#111111':original.stroke,width:null,widthRatio:.07};
  }
  const needsRim=blackInk(original.fill)&&(!original.stroke||blackInk(original.stroke));
  const stroke=r.outlineChoice==='none'?null:r.outlineChoice==='white'||needsRim?'#ffffff':original.stroke;
  return {fill:original.fill,stroke,width:null,...(needsRim&&stroke?{widthRatio:.07}:{})};
 }
 let fill=paintColor(r.color)||'#111111',stroke=r.mode==='restore'?'#ffffff':null;
 if(!light&&samples?.length){
  const levels=samples.map(luminance).sort((a,b)=>a-b),median=levels[Math.floor(levels.length/2)],spread=levels[Math.floor(levels.length*.9)]-levels[Math.floor(levels.length*.1)];
  fill=median<.22?'#ffffff':'#111111';stroke=median<.22||spread>.25||r.mode==='restore'?(fill==='#ffffff'?'#111111':'#ffffff'):null;
  const source=paintColor(r._sourceColor||r.color);if(source){const rgb=paintRGB(source),value=luminance(rgb);if(Math.max(...rgb)-Math.min(...rgb)>=60&&(Math.max(value,median)+.05)/(Math.min(value,median)+.05)>=4.5){fill=source;if(stroke)stroke=value>.35?'#111111':'#ffffff';}}
 }
 if(r.outlineChoice==='none')stroke=null;else if(r.outlineChoice==='white')stroke='#ffffff';
 return {fill,stroke,width:null};
}
function outlineWidth(region,size){
 const p=region._paintStyle||(region.restorationScope==='sound-effect'?resolvePaint(region,null,region._fontLight):paintOverride(region));
 if(p?.widthRatio)return Math.max(2,size*p.widthRatio);
 if(p&&!p.stroke)return 0;
 if(p&&p.width!==null)return p.width*2;
 const original=region.restorationMask?.sourceEffectPaint,source=region.sourceTypography;
 if(region.restorationScope==='sound-effect'&&original&&region.outlineChoice!=='none'&&original.stroke&&
    source?.sourceFill===original.fill&&source.sourceStroke===original.stroke&&Number.isFinite(source.outlineRatio)&&source.outlineRatio>=.012&&source.outlineRatio<=.18){
  return Math.max(1,size*source.outlineRatio);
 }
 if(p)return Math.max(2,size*.15);
 if(region.outlineChoice==='none')return 0;
 return region.outlineChoice==='white'||region.mode==='restore'?Math.max(2,size*.15):0;
}
function textLayout(region,box=region.box,maximum=region.fontSize||24,minimum=region.whiteBackground?.kind==='tiny-balloon-ink'?maximum:8){
 if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)||typeof region.translation!=='string')return null;
 const requestedMaximum=Number.isFinite(region.automaticFontMaximum)?Math.max(maximum,region.automaticFontMaximum):maximum;
 const key=[...box,maximum,minimum,requestedMaximum,font(24,region),region.outlineChoice,JSON.stringify(region.textPaint),JSON.stringify(region._paintStyle),!!region._fontLight,region.mode,region.translation,!!region.manual,!!region.layoutOverride,!!region.displayOverride].join('\u0000'),cached=layouts.get(region);
 if(cached?.key===key)return cached.value;
 const boxWidth=box[2]-box[0],boxHeight=box[3]-box[1];
 if(boxWidth<=4||boxHeight<=4||region.translation.length>8192)return null;
 let best=null;
 for(let points=Math.min(256,Math.floor(maximum));points>=minimum;points--){
  const margin=Math.max(2,outlineWidth(region,points)/2+1),width=boxWidth-2*margin,height=boxHeight-2*margin;
  textContext.font=font(points,region);const primary=wrapText(textContext,region.translation,width);
  // A fitting word must not force a much smaller paragraph. Retain the
  // previous grapheme layout as an alternative at the same measured font.
  for(const wrapped of primary.grouped?[primary,wrapText(textContext,region.translation,width,false)]:[primary]){
  const metrics=wrapped.lines.map(line=>{
   const measured=measureText(textContext,line),left=measured.actualBoundingBoxLeft,right=measured.actualBoundingBoxRight,ascent=measured.actualBoundingBoxAscent,descent=measured.actualBoundingBoxDescent;
   return {left,right,ascent,descent,width:Math.max(measured.width,left+right),height:Math.max(points*1.22,ascent+descent+outlineWidth(region,points))};
  });
  const totalHeight=metrics.reduce((sum,metric)=>sum+metric.height,0);
  if(totalHeight>height||metrics.some(metric=>metric.width>width))continue;
  const layout={lines:wrapped.lines,breaks:wrapped.breaks,fontSize:points,height:totalHeight,metrics};
  if(!best||points===best.fontSize&&layout.breaks<best.breaks)best=layout;
  if(!wrapped.breaks){
   // Automatic text can trade at most a quarter of its requested size for whole words.
   // Keep already reduced captions and explicit edits on the established fitting rule.
   const wholeWords=!region.manual&&!region.layoutOverride&&!region.displayOverride&&points>=best.fontSize*.75&&points>=Math.min(best.fontSize,Math.round(requestedMaximum*.75));
   const singleWord=!region.manual&&!region.layoutOverride&&!region.displayOverride&&/^\p{P}*\p{Script=Latin}[\p{Script=Latin}\p{M}]*(?:['’\-][\p{Script=Latin}\p{M}]+)*\p{P}*$/u.test(region.translation.trim())&&points>=Math.min(best.fontSize,12);
   const value=points>=best.fontSize*.8||wholeWords||singleWord?layout:best;layouts.set(region,{key,value});return value;
  }
  }
 }
 layouts.set(region,{key,value:best});
 return best;
}
function maskRectangles(background,result,limit){
 const mask=whiteMask(background),left=Math.max(0,Math.ceil(limit[0]*mask.width/result.width)),right=Math.min(mask.width,Math.floor(limit[2]*mask.width/result.width));
 const top=Math.max(0,Math.ceil(limit[1]*mask.height/result.height)),bottom=Math.min(mask.height,Math.floor(limit[3]*mask.height/result.height));
 const heights=new Uint16Array(mask.width),buckets=new Map();
 for(let row=top;row<bottom;row++){
  for(let column=left;column<right;column++)heights[column]=mask.bits[row*mask.width+column]?heights[column]+1:0;
  const stack=[];
  for(let column=left;column<=right;column++){
   const height=column<right?heights[column]:0;let start=column;
   while(stack.length&&stack[stack.length-1].height>height){
    const prior=stack.pop();start=prior.start;
    if(column-prior.start<3||prior.height<3)continue;
    const box=[prior.start*result.width/mask.width,(row+1-prior.height)*result.height/mask.height,column*result.width/mask.width,(row+1)*result.height/mask.height];
    const bucket=Math.round(Math.log((box[2]-box[0])/(box[3]-box[1]))*4),candidates=buckets.get(bucket)||[];
    candidates.push(box);candidates.sort((first,second)=>boxArea(second)-boxArea(first));buckets.set(bucket,candidates.slice(0,3));
   }
   if(height&&(!stack.length||stack[stack.length-1].height<height))stack.push({start,height});
  }
 }
 return [...buckets.values()].flat();
}
function partition(regions,bounds,forcedAxis,cutFraction=.5,options){
 if(regions.length===2){options?.leaves?.push(regions);if(options?.override?.members.every(r=>regions.includes(r)))forcedAxis=options.override.axis;}
 if(regions.length===1)return new Map([[regions[0],bounds]]);
 let best;
 for(const axis of forcedAxis===undefined?[0,1]:[forcedAxis]){
  const sorted=[...regions].sort((first,second)=>(first.bbox[axis]+first.bbox[axis+2])-(second.bbox[axis]+second.bbox[axis+2]));
  for(let index=1;index<sorted.length;index++){
   const before=sorted[index-1],after=sorted[index],centerBefore=(before.bbox[axis]+before.bbox[axis+2])/2,centerAfter=(after.bbox[axis]+after.bbox[axis+2])/2;
   const score=(centerAfter-centerBefore)/(bounds[axis+2]-bounds[axis]);
   if(!best||score>best.score)best={axis,sorted,index,score,cut:centerBefore+(centerAfter-centerBefore)*cutFraction};
  }
 }
 if(!best||best.score<.08)return null;
 const first=[...bounds],second=[...bounds];first[best.axis+2]=best.cut;second[best.axis]=best.cut;
 const leading=partition(best.sorted.slice(0,best.index),first,undefined,.5,options),trailing=partition(best.sorted.slice(best.index),second,undefined,.5,options);
 return leading&&trailing?new Map([...leading,...trailing]):null;
}
function supportFor(background,region){
 return (background.supports||[]).filter(item=>intersection(item.bbox,region.bbox)/Math.max(boxArea(item.bbox),boxArea(region.bbox))>=.75).sort((first,second)=>second.confidence-first.confidence)[0];
}
function bubbleSupport(background,result,region){
 const contained=coverage(background,result,region.bbox),support=supportFor(background,region);
 if(background.detailVerified===true&&support?.detailVerified===true&&background.confidence>=.65&&support.confidence>=.35&&support.inside>=.98&&support.interior>=.98&&contained>=.94&&boxArea(background.bbox)<=result.width*result.height*.025&&boxArea(region.bbox)<=boxArea(background.bbox)*.5)return true;
 if(region.type==='effect')return background.confidence>=.65&&background.verifiedWhite===true&&support?.inside>=.98&&contained>=.94;
 if(background.confidence>=.85&&contained>=.98)return true;
 return background.confidence>=.75&&support?.inside>=.98&&support?.interior>=.98&&contained>=.8;
}
// Raw supports may describe the union of several already recognized labels.
// Accept that union only with independently supplied segmentation evidence.
function duplicateSupport(support,members,background,result){
 if(support.type!=='text'||!members.length)return false;
 const sameBox=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===4&&b.length===4&&a.every((v,i)=>v===b[i]);
 function decode(item){
  const m=item?.glyphMask,w=background.width,h=background.height;
  if(!m||m.version!==1||m.kind!=='detector-support'||m.imageWidth!==result.width||m.imageHeight!==result.height||m.width!==w||m.height!==h||!Number.isInteger(w)||!Number.isInteger(h)||w<3||h<3||w>512||h>512||!validBox(item.bbox,result)||!sameBox(m.sourceBox,item.bbox)||!Array.isArray(m.runs)||m.runs.length%2||m.runs.length>w*h*2||!Number.isInteger(m.pixels)||m.pixels<1)return null;
  const bits=new Uint8Array(w*h);let end=0,count=0;
  for(let i=0;i<m.runs.length;i+=2){
   const start=m.runs[i],length=m.runs[i+1];
   if(!Number.isInteger(start)||!Number.isInteger(length)||start<end||length<1||start+length>bits.length||Math.floor(start/w)!==Math.floor((start+length-1)/w))return null;
   for(let p=start;p<start+length;p++){
    const x=(p%w+.5)*result.width/w,y=(Math.floor(p/w)+.5)*result.height/h;
    if(x<item.bbox[0]||x>=item.bbox[2]||y<item.bbox[1]||y>=item.bbox[3])return null;
    bits[p]=1;
   }
   count+=length;end=start+length;
  }
  return count===m.pixels?bits:null;
 }
 const target=decode(support);if(!target)return false;
 const owners=[];
 for(const member of members){
  if(member.type!=='text'||member.manual||member.layoutOverride||member.displayOverride||member.ocrTruncated||member.truncated)continue;
  const owner=(background.supports||[]).find(s=>s!==support&&s.type==='text'&&sameBox(s.bbox,member.bbox));
  const bits=decode(owner);if(bits)owners.push(bits);
 }
 // A nested duplicate may be wholly owned by one retained detection.
 // Require exact pixel containment; the multi-owner rounding allowance does not apply.
 if(owners.length===1)return target.every((pixel,index)=>!pixel||owners[0][index]);
 if(owners.length<2)return false;
 const owned=new Uint8Array(target.length),unique=new Uint32Array(owners.length);
 let total=0,covered=0;
 for(let p=0;p<target.length;p++){
  let hits=0,index=-1;for(let i=0;i<owners.length;i++)if(owners[i][p]){hits++;index=i;}
  owned[p]=hits?1:0;if(!target[p])continue;total++;if(hits)covered++;if(hits===1)unique[index]++;
 }
 if(covered<total*.95||[...unique].filter(n=>n>=Math.max(2,total*.05)).length<2)return false;
 // At most one grid cell of edge rounding is allowed, never a new text island.
 const w=background.width,h=background.height;
 for(let p=0;p<target.length;p++)if(target[p]&&!owned[p]){
  const x=p%w,y=Math.floor(p/w);let adjacent=false;
  for(let dy=-1;dy<=1&&!adjacent;dy++)for(let dx=-1;dx<=1;dx++)if(x+dx>=0&&x+dx<w&&y+dy>=0&&y+dy<h&&owned[(y+dy)*w+x+dx]){adjacent=true;break;}
  if(!adjacent)return false;
 }
 return true;
}
function blocksWhiteBubble(background,region,result){
 if(!validBox(region.bbox,result))return false;
 const support=supportFor(background,region);return support?support.interior>=.05:coverage(background,result,region.bbox)>=.15;
}
function partialEffectBubble(background,members,protectedRegions,result){
 const polygon=globalThis.MangaPolygon,legacyBlocked=protectedRegions.some(region=>blocksWhiteBubble(background,region,result));
 if(!polygon?.overlap||!polygon?.subtract||!polygon?.validRegionMask)return legacyBlocked?null:background;
 const effects=[],intrusions=[];
 for(const region of protectedRegions){
  const legacy=blocksWhiteBubble(background,region,result);
  if(!['effect','text'].includes(region.type)||!polygon.validRegionMask(region,result)){if(legacy)return null;continue;}
  const measured=polygon.overlap(background,region.hitMask,result);if(!measured){if(legacy)return null;continue;}
  if(!legacy&&!measured.intersectionArea)continue;
  if(!measured.firstArea||measured.firstFraction>=.5)return null;
  effects.push(region);intrusions.push({id:region.id,sourceText:region.text,sourceBox:[...region.bbox],relationship:measured.secondFraction>=.5?'contained':'crossing',...measured});
 }
 if(!effects.length)return background;
 if(background.confidence<.85||effects.length>32)return null;
 const clipped=polygon.subtract(background,effects.map(region=>region.hitMask),result,1);
 if(!clipped||clipped.polygonOverlap.remainingFraction<.5)return null;
 // Preserve every source glyph cell already covered by the original balloon.
 // Existing coarse-grid spill outside its boundary is not new overlap. A ratio alone
 // cannot authorize hiding either a dialogue glyph or a protected effect.
 for(const region of members){if(!polygon.validRegionMask(region,result))return null;const before=polygon.overlap(region.hitMask,background,result),inside=polygon.overlap(region.hitMask,clipped,result);if(!before||!inside||!before.intersectionArea||Math.abs(before.intersectionArea-inside.intersectionArea)>.01)return null;}
 return {...clipped,effectIntrusions:intrusions};
}
function bubblePresentation(result,mode,geometry,retry){
 if(mode!=='white'||!geometry||geometry.width!==result.width||geometry.height!==result.height||!Array.isArray(geometry.bubbles))return result;
 const candidates=geometry.bubbles.filter(background=>{try{return background.confidence>=.65&&validBox(background.bbox,result)&&whiteMask(background).area<=.4;}catch{return false;}}).sort((first,second)=>whiteMask(first).area-whiteMask(second).area);
 const assigned=new Map(),replacements=new Map();
 for(const region of result.regions){
  if(!whiteCandidate(region)||!validBox(region.bbox,result)||!validBox(region.box,result))continue;
  const background=candidates.find(background=>{
   if(bubbleSupport(background,result,region))return true;
   if(!retry?.has(region)||background.confidence<.70)return false;
   const support=supportFor(background,region);
   return support?.type==='text'&&support.inside>=.98&&support.interior>=.94&&coverage(background,result,region.bbox)>=.8;
  });
  if(background){const members=assigned.get(background)||[];members.push(region);assigned.set(background,members);}
 }
 for(const [originalBackground,members]of assigned){
  const protectedRegions=[...result.regions.filter(region=>!members.includes(region)),...(result.preservedRegions||[])];
  const partial=partialEffectBubble(originalBackground,members,protectedRegions,result);
  // An uncertain shadow mask must not regress an existing supported layout.
  // Newly admitted groups still require the complete polygon protection path.
  const background=partial||(!protectedRegions.some(region=>blocksWhiteBubble(originalBackground,region,result))?originalBackground:null);if(!background)continue;
  const preservedEffect=support=>['effect','text'].includes(support.type)&&protectedRegions.some(region=>support.type===region.type&&background.effectIntrusions?.some(item=>item.id===region.id&&item.sourceText===region.text)&&JSON.stringify(support.bbox)===JSON.stringify(region.bbox)&&Math.abs(support.confidence-region.detectorConfidence)<.0001);
  if((background.supports||[]).some(support=>!preservedEffect(support)&&support.confidence>=.5&&support.inside>=.9&&support.interior>=.5&&!members.some(region=>intersection(support.bbox,region.bbox)/Math.max(boxArea(support.bbox),boxArea(region.bbox))>=.5)&&!duplicateSupport(support,members,background,result)))continue;
  const leafPairs=[],primary=partition(members,background.bbox,undefined,.5,{leaves:leafPairs});if(!primary)continue;
  const alternatives=[primary];let diagonal=false;
  // For diagonal pairs, right-to-left and top-to-bottom must agree before
  // considering another partition. Explicit layouts retain their chosen slots.
  if(members.length===2&&!members.some(region=>region.layoutOverride)){
   const [a,b]=members.map(region=>region.bbox),dx=a[0]+a[2]-b[0]-b[2],dy=a[1]+a[3]-b[1]-b[3];
   diagonal=dx*dy<0;
   if(diagonal)for(const axis of [0,1]){
    const candidate=partition(members,background.bbox,axis);
    if(candidate&&!alternatives.some(slots=>members.every(region=>slots.get(region).every((v,i)=>v===candidate.get(region)[i]))))alternatives.push(candidate);
   }
  }
  // Explore a concordant pair at an existing leaf of a larger source partition.
  // The surrounding tree and every other phrase retain their source slots.
  if(members.length>2&&!members.some(r=>r.layoutOverride)){
   for(const pair of leafPairs){
    const [a,b]=pair.map(r=>r.bbox),dx=a[0]+a[2]-b[0]-b[2],dy=a[1]+a[3]-b[1]-b[3];
    if(dx*dy>=0)continue;
    for(const axis of [0,1]){
     const slots=partition(members,background.bbox,undefined,.5,{override:{members:pair,axis}});
     if(slots&&!alternatives.some(prior=>members.every(r=>slots.get(r).every((v,k)=>v===prior.get(r)[k]))))alternatives.push(slots);
    }
   }
  }
  const fitGroup=slots=>{
  const rendered=[];let failed=false,totalScore=0;
  for(const region of members){
   const scale=Math.min(result.width,result.height)/720,minimum=Math.max(8,Math.round(8*scale)),maximum=region.layoutOverride?region.fontSize||32:Math.round(32*scale);
   const boxes=region.layoutOverride?[region.box]:maskRectangles(background,result,slots.get(region)),fitting=[];
   for(const box of boxes){
    if(coverage(background,result,box)<.98)continue;
    if(background.effectExclusions&&coverage(background.effectExclusions,result,box)>0)continue;
    const layout=textLayout(region,box,maximum,minimum);if(!layout)continue;
    const slot=slots.get(region),distance=Math.hypot((box[0]+box[2]-region.bbox[0]-region.bbox[2])/(2*(slot[2]-slot[0])),(box[1]+box[3]-region.bbox[1]-region.bbox[3])/(2*(slot[3]-slot[1])));
    const isolated=layout.lines.filter(line=>[...graphemes.segment(line)].length===1).length;
    const score=layout.fontSize-layout.breaks*3*scale-isolated*8*scale-distance*maximum*1.5;
    fitting.push({box,layout,score});
   }
   const intact=fitting.filter(candidate=>candidate.layout.breaks===0&&candidate.layout.fontSize>=12),singleWord=!region.manual&&!region.layoutOverride&&!region.displayOverride&&/^\p{P}*\p{Script=Latin}[\p{Script=Latin}\p{M}]*(?:['’\-][\p{Script=Latin}\p{M}]+)*\p{P}*$/u.test(region.translation.trim());
   const choices=singleWord&&intact.length?intact:fitting,largestFont=Math.max(0,...choices.map(candidate=>candidate.layout.fontSize)),best=choices.filter(candidate=>candidate.layout.fontSize>=largestFont*.8).sort((first,second)=>second.score-first.score)[0];
   if(!best){failed=true;break;}
   if(rendered.some(other=>intersection(other.box,best.box)>0)){failed=true;break;}
   totalScore+=best.score;
   rendered.push({...region,box:best.box,fontSize:best.layout.fontSize,automaticFontMaximum:Math.max(maximum,region.automaticFontMaximum||0),mode:'white',whiteScope:'bubble',whiteBackground:{...background,kind:'bubble'},automaticGroup:geometry.bubbles.indexOf(originalBackground),automaticLayout:true});
  }
  return failed?null:{rendered,score:totalScore};
  };
  const groups=alternatives.map(fitGroup).filter(Boolean),baseline=groups[0];
  const acceptable=group=>!baseline||group.rendered.every((region,i)=>region.fontSize>=baseline.rendered[i].fontSize)||
   (group.rendered.every((region,i)=>region.fontSize>=baseline.rendered[i].fontSize*.9&&textLayout(region).breaks<=textLayout(baseline.rendered[i]).breaks)&&group.rendered.some((region,i)=>textLayout(region).breaks<textLayout(baseline.rendered[i]).breaks))||
   (baseline.rendered.some(r=>textLayout(r).breaks>0)&&group.rendered.every((r,i)=>textLayout(r).breaks===0&&r.fontSize>=Math.round(baseline.rendered[i].fontSize*.8))&&Math.min(...group.rendered.map(r=>r.fontSize))>=Math.min(...baseline.rendered.map(r=>r.fontSize))*.9);
  let best=groups.filter(acceptable).sort((a,b)=>b.score-a.score)[0];
  // Keep the established layout unless a very uneven pair can increase its
  // smaller font without introducing word splits or reversing source order.
  if(best&&diagonal){
   const reference=best,smallest=Math.min(...reference.rendered.map(r=>r.fontSize)),largest=Math.max(...reference.rendered.map(r=>r.fontSize));
   if(largest>=smallest*1.8){
    const balanced=[];
    for(const axis of [0,1])for(const fraction of [.25,.75]){
     // Every cut remains between the two source centers.
     const slots=partition(members,background.bbox,axis,fraction);
     if(!slots||alternatives.some(prior=>members.every(r=>slots.get(r).every((v,i)=>v===prior.get(r)[i]))))continue;
     alternatives.push(slots);const group=fitGroup(slots);if(!group)continue;
     const minimum=Math.min(...group.rendered.map(r=>r.fontSize));
     if(minimum<smallest+Math.max(2,smallest*.15)||!group.rendered.every((r,i)=>r.fontSize>=reference.rendered[i].fontSize*.65&&textLayout(r).breaks<=textLayout(reference.rendered[i]).breaks))continue;
     balanced.push({...group,minimum});
    }
    best=balanced.sort((a,b)=>b.minimum-a.minimum||b.score-a.score)[0]||reference;
   }
  }
  for(let index=0;index<members.length;index++)replacements.set(members[index],best?best.rendered[index]:{...members[index],mode:'tooltip',automaticLayout:true});
 }
 return {...result,regions:result.regions.map(region=>replacements.get(region)||region)};
}
// Only previously tooltip-only regular text is eligible. Effects and explicit
// edits retain their presentation. Geometry is required before ruling out a bubble.
const outsideCandidate=region=>!originalPunctuation(region)&&!region.automaticPunctuation&&confirmedPanel(region)&&region.mode==='tooltip'&&region.type==='text'&&!region.manual&&!region.displayOverride&&!region.truncated&&!region.ocrTruncated&&!!region.text?.trim()&&!!region.translation?.trim();
function outsidePresentation(result,geometry,shrinkForRestoration=false){
 if(!geometry||geometry.width!==result.width||geometry.height!==result.height||!Array.isArray(geometry.bubbles))return result;
 try{for(const bubble of geometry.bubbles){if(!validBox(bubble.bbox,result))return result;whiteMask(bubble);}}catch{return result;}
 const nearBubble=box=>geometry.bubbles.some(bubble=>coverage(bubble,result,box)>.05||intersection(bubble.bbox,box)/boxArea(box)>.25);
 const scale=Math.min(result.width,result.height)/720,minimum=Math.max(8,Math.round(8*scale));
 const protectedRegions=[...result.regions,...(result.preservedRegions||[])],painted=[];
 return {...result,regions:result.regions.map(region=>{
  if(!outsideCandidate(region)||!validBox(region.bbox,result)||!validBox(region.box,result)||boxArea(region.bbox)>result.width*result.height*.08||nearBubble(region.bbox))return region;
  const box=region.layoutOverride?region.box:region.bbox;
  if(nearBubble(box))return region;
  const paintedBoxes=[region.bbox,box].map(bounds=>[Math.max(0,bounds[0]-4),Math.max(0,bounds[1]-4),Math.min(result.width,bounds[2]+4),Math.min(result.height,bounds[3]+4)]);
  if(paintedBoxes.some(bounds=>painted.some(other=>intersection(bounds,other)>0)||protectedRegions.some(other=>other!==region&&[other.bbox,other.box].some(otherBox=>validBox(otherBox,result)&&intersection(bounds,otherBox)>0))))return region;
  let maximum=region.layoutOverride?region.fontSize||32:Math.round(32*scale);
  if(!region.layoutOverride&&box[3]-box[1]>(box[2]-box[0])*1.5&&[...graphemes.segment(region.translation)].length>4){
   const legacyMaximum=Math.min(maximum,Math.max(minimum,Math.floor((box[2]-box[0]-4)/2)));
   if(!shrinkForRestoration)maximum=legacyMaximum;
   else{
    // Vertical CJK captions can use one glyph per line. Keep Latin words and
    // numeric runs intact while choosing the larger automatic font.
    const runs=region.translation.match(/[\p{Script=Latin}\p{M}\p{N}]+(?:[.,][\p{N}]+)*/gu)||[];
    let fitting=maximum;
    for(;fitting>=8;fitting--){textContext.font=font(fitting,region);if(runs.every(run=>{const m=textContext.measureText(run);return Math.max(m.width,m.actualBoundingBoxLeft+m.actualBoundingBoxRight)<=box[2]-box[0]-4;}))break;}
    maximum=fitting>=8?fitting:legacyMaximum;
   }
  }
  let layout=textLayout(region,box,maximum,minimum);
  // Authorized restoration can retry narrow text at the absolute font floor.
  // White backgrounds and explicit layout edits keep their original limits.
  if(!layout&&shrinkForRestoration&&!region.layoutOverride&&minimum>8)layout=textLayout(region,box,maximum,8);
  if(!layout)return region;
  painted.push(...paintedBoxes);
  return {...region,box:[...box],fontSize:layout.fontSize,automaticFontMaximum:Math.max(maximum,region.automaticFontMaximum||0),mode:'white',whiteScope:'box',whiteBackground:{kind:'box'},automaticOutside:true,automaticLayout:true};
 })};
}
function verifiedTextMethod(row,result){
 const v=row.textVerification;if(v?.version!==1)return false;if(v.method==='ocr-consensus')return true;
 if(v.method!=='ocr-context'||!Array.isArray(v.contextProofs)||!v.contextProofs.length||v.contextProofs.length>4)return false;
 return v.contextProofs.every(p=>{
  if(!p||p.method!=='dictionary-context'||p.preprocessing!=='white-foreground-160'||p.first!==p.polarity||typeof p.text!=='string'||!row.text?.includes(p.text)||typeof p.term!=='string'||typeof p.rubyText!=='string'||!p.rubyText.match(/^[ぁ-ヺー]+$/u)||!validBox(p.bounds,result)||!validBox(p.mainBox,result)||!validBox(p.rubyBox,result))return false;
  const support=result.regions.find(r=>r.id===p.support?.id);if(!support||support.manual||support.ocrTruncated||support.detectorConfidence<.85||support.text!==p.support.text||JSON.stringify(support.bbox)!==JSON.stringify(p.support.bbox)||!support.text.includes(p.term)||intersection(row.bbox,support.bbox))return false;
  const a=Array.from(p.first||''),b=Array.from(p.second||''),c=Array.from(p.text),term=Array.from(p.term);if(a.length!==b.length||a.length!==c.length||term.length<3||term.length>8)return false;
  const diff=a.map((x,i)=>x!==b[i]?i:-1).filter(i=>i>=0);if(diff.length!==1)return false;const i=diff[0],han=x=>/^[\p{Script=Han}]$/u.test(x),kana=x=>/^[ぁ-ヺ]$/u.test(x);if(!(han(a[i])&&han(b[i]))&&!(p.kanaConfusion&&((han(a[i])&&kana(b[i]))||(kana(a[i])&&han(b[i])))))return false;
  return a.every((x,j)=>j===i||x===c[j])&&c[i]&&han(c[i])&&p.text.includes(p.term);
 });
}
function enclosureReadingProof(proof){
 const a=proof?.agreement;return proof?.version===1&&proof.method==='four-view-original-ocr'&&Array.isArray(a)&&a.length===4&&a.every(v=>typeof v==='boolean')&&a[0]&&a.filter(Boolean).length>=3;
}
function componentEffectProtection(mask,other,result,source,proof){
 try{
  const polygon=globalThis.MangaPolygon,p=proof.componentOwnership,g=proof.geometry,v=source.textVerification,same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===4&&b.length===4&&a.every((x,i)=>Number.isFinite(x)&&x===b[i]);
  if(source.panelCandidate||other.panelCandidate||other.ocrTruncated||other.truncated||mask.scope!=='outside'||!polygon?.overlap||!polygon?.subtract||!v||v.version!==1||!verifiedTextMethod(source,result)||!['LABEL','DIALOGUE'].includes(v.role)||!Array.isArray(v.sources)||v.sources.length<2||v.sources.length>8||!v.sources.every(b=>validBox(b,result)))return null;
  if(p?.version!==1||p.method!=='contained-verified-source-components'||p.sourceText!==source.text||!same(p.sourceBox,source.bbox)||p.sourceConfidence!==source.detectorConfidence||!Number.isFinite(p.compositeConfidence)||p.compositeConfidence<source.detectorConfidence-.0001||p.compositeConfidence>1||!Number.isInteger(p.compositeQuery)||!Number.isInteger(p.effectQuery)||p.compositeQuery<0||p.compositeQuery>=300||p.effectQuery<0||p.effectQuery>=300||p.compositeQuery===p.effectQuery)return null;
  if(proof.sourceConfidence!==source.detectorConfidence||proof.sourceText!==other.text||!same(proof.sourceBox,other.bbox)||!g||!same(g.bbox,other.bbox)||(!Number.isFinite(g.confidence)||Math.abs(g.confidence-other.detectorConfidence)>.0001)||!Array.isArray(p.components)||!p.components.length||p.components.length>8||!Array.isArray(p.sourceParts)||!p.sourceParts.length||p.sourceParts.length>12)return null;
  const decode=m=>{if(m?.width!==g.width||m?.height!==g.height||m.imageWidth!==result.width||m.imageHeight!==result.height)return null;const value=whiteMask(m),count=value.bits.reduce((a,b)=>a+b,0);return Number.isInteger(m.pixels)&&count===m.pixels?value.bits:null;};
  const original=decode(p.originalGeometry),claimed=decode(p.claimedGeometry),owned=decode(p.sourceGeometry),remaining=whiteMask(g).bits;
  if(!original||!claimed||!owned||![p.effectCells,p.sourceCells,p.claimedCells].every(n=>Number.isInteger(n)&&n>0)||p.effectCells!==p.originalGeometry.pixels||p.sourceCells!==p.sourceGeometry.pixels||p.claimedCells!==p.claimedGeometry.pixels||p.claimedCells>p.effectCells*.1||p.claimedCells>p.sourceCells*.1||p.claimedCells===p.effectCells||Math.abs(p.effectFraction-p.claimedCells/p.effectCells)>1e-9||Math.abs(p.sourceFraction-p.claimedCells/p.sourceCells)>1e-9)return null;
  const w=g.width,h=g.height;
  for(let i=0;i<original.length;i++){if(claimed[i]&&(!original[i]||!owned[i])||remaining[i]!==Number(original[i]&&!claimed[i]))return null;if(!claimed[i])continue;const x=i%w,y=Math.floor(i/w);for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy;if(xx>=0&&yy>=0&&xx<w&&yy<h&&original[yy*w+xx]&&!claimed[yy*w+xx])return null;}}
  for(const part of p.sourceParts){if(!validBox(part.bbox,result)||boxArea(part.bbox)>=boxArea(source.bbox)*.85||!Number.isInteger(part.query)||part.query<0||part.query>=300||!Number.isFinite(part.confidence)||part.confidence<.2||part.confidence>1)return null;
   if(part.kind==='ocr-source'){if(!v.sources.some(b=>same(b,part.bbox)))return null;}
   else if(part.kind==='owned-terminal-punctuation'){if(!(source.punctuationFragments||[]).some(q=>q.version===1&&q.method==='same-glyph-terminal-punctuation'&&q.owner===source.id&&q.ownerText===source.text&&same(q.ownerBox,source.bbox)&&q.ownerConfidence===source.detectorConfidence&&q.sourceQuery===part.query&&same(q.sourceBox,part.bbox)&&q.sourceConfidence===part.confidence&&q.imageWidth===result.width&&q.imageHeight===result.height))return null;}
   else return null;
  }
  const seen=new Uint8Array(original.length);let total=0;
  for(const c of p.components){if(!Number.isInteger(c.sourcePart)||c.sourcePart<0||c.sourcePart>=p.sourceParts.length||!Number.isInteger(c.cells)||c.cells<1||!Array.isArray(c.gridBox)||c.gridBox.length!==4||!c.gridBox.every(Number.isInteger)||c.gridBox[0]<0||c.gridBox[1]<0||c.gridBox[2]>w||c.gridBox[3]>h)return null;const b=p.sourceParts[c.sourcePart].bbox,m=whiteMask({width:w,height:h,runs:c.runs}).bits;let count=0,x0=w,y0=h,x1=0,y1=0;
   for(let i=0;i<m.length;i++)if(m[i]){const x=i%w,y=Math.floor(i/w),px=(x+.5)*result.width/w,py=(y+.5)*result.height/h;if(!claimed[i]||seen[i]||px<b[0]||px>=b[2]||py<b[1]||py>=b[3]||px<source.bbox[0]||px>=source.bbox[2]||py<source.bbox[1]||py>=source.bbox[3])return null;seen[i]=1;count++;x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);}
   if(count!==c.cells||!same(c.gridBox,[x0,y0,x1,y1]))return null;total+=count;
  }
  if(total!==p.claimedCells||claimed.some((v,i)=>v!==seen[i]))return null;
  const inSource=polygon.overlap(p.claimedGeometry,p.sourceGeometry,result),inEffect=polygon.overlap(p.claimedGeometry,p.originalGeometry,result),cut=polygon.subtract(p.originalGeometry,[p.claimedGeometry],result,0),equal=cut&&polygon.overlap(cut,g,result);
  if(!inSource||!inEffect||inSource.firstFraction<1-1e-9||inEffect.firstFraction<1-1e-9||!equal||equal.firstFraction<1-1e-9||equal.secondFraction<1-1e-9)return null;
  return g;
 }catch{return null;}
}
function effectProtection(mask,other,result){
 const p=mask.effectProtection,same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===4&&b.length===4&&a.every((v,i)=>Number.isFinite(v)&&v===b[i]);
 const source=result.regions.find(r=>r.id===mask.id);
 if(!source||source.manual||source.layoutOverride||source.displayOverride||source.ocrTruncated||source.truncated||source.type!=='text'||!Number.isFinite(source.detectorConfidence)||source.detectorConfidence<.2||source.detectorConfidence>1||source.text!==mask.sourceText||!same(source.bbox,mask.sourceBox))return null;
 if(p?.version!==1||p.method!=='weighted-effect-mask'||other.type!=='effect'||other.manual||other.layoutOverride||other.displayOverride||!Number.isFinite(other.detectorConfidence)||other.detectorConfidence<.2||other.detectorConfidence>=.3||!Array.isArray(p.regions)||p.regions.length>32)return null;
 const proofs=p.regions.filter(p=>p&&p.id===other.id);if(proofs.length!==1)return null;
 const proof=proofs[0],g=proof.geometry;
 if(proof.method==='verified-source-effect-components')return componentEffectProtection(mask,other,result,source,proof);
 if(source.detectorConfidence<.9)return null;
 if(proof.method==='enclosure-effect-mask'){const e=mask.enclosureProof;if(other.ocrTruncated||other.truncated||mask.scope!=='enclosure'||e?.version!==1||e.method!=='glyph-only-enclosure-intersection'||e.reading!=='multi-view-ocr-consensus'||e.sourceText!==source.text||!same(e.sourceBox,source.bbox)||!Number.isFinite(e.sourceConfidence)||Math.abs(e.sourceConfidence-source.detectorConfidence)>.0001||!enclosureReadingProof(e.readingProof))return null;}
 if(!['weighted-effect-mask','enclosure-effect-mask'].includes(proof.method)||!Number.isFinite(proof.sourceConfidence)||Math.abs(proof.sourceConfidence-source.detectorConfidence)>.0001||proof.sourceText!==other.text||!same(proof.sourceBox,other.bbox)||!g||!validBox(g.bbox,result)||!same(g.bbox,other.bbox)||!Number.isFinite(g.confidence)||Math.abs(g.confidence-other.detectorConfidence)>.0001||!Array.isArray(g.runs)||!g.runs.length)return null;
 try{whiteMask(g);}catch{return null;}return g;
}
function effectSafeLayout(region,box,maximum,minimum,guards,result){
 for(let size=maximum;size>=minimum;size--){const layout=textLayout(region,box,size,size);if(!layout)continue;let top=box[1]+(box[3]-box[1]-layout.height)/2,collision=false;const margin=Math.max(1,Math.ceil(size*.075+1));for(const m of layout.metrics){const x=(box[0]+box[2]+m.left-m.right)/2,y=top+(m.height-m.ascent-m.descent)/2+m.ascent;const ink=[x-m.left-margin,y-m.ascent-margin,x+m.right+margin,y+m.descent+margin];if(guards.some(g=>coverage(g,result,ink)>0))collision=true;top+=m.height;}if(!collision)return layout;}return null;
}
// Enclosure restoration erases glyphs only. Fit the actual translated ink and
// its halo inside the protected mask, rather than rejecting empty bbox corners.
function enclosureSafeLayout(region,box,maximum,minimum,enclosure,guards,result){
 for(let size=maximum;size>=minimum;size--){
  const layout=textLayout(region,box,size,size);if(!layout)continue;
  let top=box[1]+(box[3]-box[1]-layout.height)/2,safe=true;
  const margin=Math.max(1,Math.ceil(size*.075+1));
  for(const m of layout.metrics){
   const x=(box[0]+box[2]+m.left-m.right)/2,y=top+(m.height-m.ascent-m.descent)/2+m.ascent;
   const ink=[x-m.left-margin,y-m.ascent-margin,x+m.right+margin,y+m.descent+margin];
   if(ink[0]<box[0]||ink[1]<box[1]||ink[2]>box[2]||ink[3]>box[3]||coverage(enclosure,result,ink)<.98||guards.some(g=>coverage(g,result,ink)>0))safe=false;
   top+=m.height;
  }
  if(safe)return layout;
 }
 return null;
}
function segmentedNeighborProtection(mask,other,result){
 const p=mask.segmentedNeighborProtection,source=result.regions.find(r=>r.id===mask.id);
 const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===4&&b.length===4&&a.every((v,i)=>Number.isFinite(v)&&v===b[i]);
 const eligible=r=>r&&r.type==='text'&&!['manual','layoutOverride','displayOverride','ocrTruncated','truncated'].some(k=>r[k])&&Number.isFinite(r.detectorConfidence)&&r.detectorConfidence>=.9&&r.detectorConfidence<=1&&!!r.text?.trim();
 const v=source?.textVerification,verifiedEffect=source?.type==='text'&&other?.type==='effect'&&![source,other].some(r=>['manual','layoutOverride','displayOverride','ocrTruncated','truncated','panelCandidate'].some(k=>r[k]))&&[source,other].every(r=>Number.isFinite(r.detectorConfidence)&&r.detectorConfidence>=.2&&r.detectorConfidence<=1&&!!r.text?.trim())&&v?.version===1&&verifiedTextMethod(source,result)&&['LABEL','DIALOGUE'].includes(v.role)&&Array.isArray(v.sources)&&v.sources.length===1&&same(v.sources[0],source.bbox);
 const joined=mask.isolatedGlyphProof?.method==='isolated-joined-glyphs'&&isolatedGlyphProof(mask,source,result)&&eligible(other);
 if(mask.scope!=='outside'||(!(eligible(source)&&eligible(other))&&!verifiedEffect&&!joined)||source.id===other.id||source.text!==mask.sourceText||!same(source.bbox,mask.sourceBox)||p?.version!==1||p.method!=='detector-glyph-mask'||!Array.isArray(p.regions)||p.regions.length>32)return false;
 const matches=p.regions.filter(r=>r?.id===other.id);if(matches.length!==1)return false;const proof=matches[0],g=proof.geometry;
 if(verifiedEffect&&JSON.stringify(proof.sourceVerification)!==JSON.stringify(v))return false;
 if(proof.sourceText!==other.text||!same(proof.sourceBox,other.bbox)||!Number.isFinite(proof.sourceConfidence)||Math.abs(proof.sourceConfidence-source.detectorConfidence)>.0001||!g||!same(g.bbox,other.bbox)||!validBox(g.bbox,result)||!Number.isFinite(g.confidence)||Math.abs(g.confidence-other.detectorConfidence)>.0001||!Array.isArray(g.runs)||!g.runs.length)return false;
 try{whiteMask(g);}catch{return false;}return g;
}
function restorationProtectsNeighbor(mask,other,result){
 if(effectProtection(mask,other,result)||segmentedNeighborProtection(mask,other,result))return true;
 const proof=mask.neighborProtection,v=other.textVerification;
 if(other.manual||other.layoutOverride||other.displayOverride||!outsideCandidate(other)||!v||v.version!==1||!verifiedTextMethod(other,result)||!['LABEL','DIALOGUE'].includes(v.role)||!Array.isArray(v.sources)||!v.sources.length||v.sources.length>8||!v.sources.every(b=>validBox(b,result)))return false;
 if(proof?.version!==1||proof.method!=='verified-glyph-mask'||!Array.isArray(proof.regions))return false;
 return proof.regions.some(p=>p&&p.id===other.id&&p.sourceText===other.text&&JSON.stringify(p.sourceBox)===JSON.stringify(other.bbox)&&JSON.stringify(p.verification)===JSON.stringify(v));
}
function isolatedGlyphProof(mask,source,result){
 try{
  const p=mask.isolatedGlyphProof,same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),reading=s=>typeof s==='string'?Array.from(s).filter(c=>c.codePointAt(0)>32&&c.codePointAt(0)!==0x3000).join(''):null;
  const cross=p?.method==='isolated-cross-ocr-glyphs',joined=p?.method==='isolated-joined-glyphs',pixels=joined||p?.method==='isolated-pixel-components';
  if(mask.scope!=='outside'||!outsideCandidate(source)||source.layoutOverride||source.panelCandidate||!Number.isFinite(source.detectorConfidence)||source.detectorConfidence<(cross ? .5 : .65)||source.detectorConfidence>1||p?.version!==1||(!cross&&!pixels&&p.method!=='isolated-multiview-glyphs')||p.sourceText!==source.text||!same(p.sourceBox,source.bbox)||p.sourceConfidence!==source.detectorConfidence||p.protectedInkChanges!==0)return false;
  if(joined&&(['manual','layoutOverride','displayOverride','ocrTruncated','truncated','panelCandidate'].some(k=>source[k])||!validBox(source.bbox,result)||boxArea(source.bbox)>result.width*result.height*.02||Math.max(source.bbox[2]-source.bbox[0],source.bbox[3]-source.bbox[1])<2*Math.min(source.bbox[2]-source.bbox[0],source.bbox[3]-source.bbox[1])))return false;
  if(pixels&&(!Number.isFinite(p.foregroundResidualFraction)||p.foregroundResidualFraction<0||p.foregroundResidualFraction>.01||!Number.isInteger(p.sourceFringe)||p.sourceFringe<1||p.sourceFringe>Math.ceil(12*Math.min(result.width,result.height)/720)))return false;
  if(cross&&(!verifiedTextMethod(source,result)||!['LABEL','DIALOGUE'].includes(source.textVerification?.role)||source.textVerification?.sources?.length!==1||!same(source.textVerification.sources[0],source.bbox)||!same(p.sourceVerification,source.textVerification)))return false;
  for(const list of (cross?[p.originalReadings,p.isolatedReadings,p.verifierReadings,p.verifierIsolatedReadings]:[p.originalReadings,p.isolatedReadings]))if(!Array.isArray(list)||list.length!==4||!list.every(s=>reading(s)===reading(source.text)))return false;
  if(!cross&&(!Array.isArray(p.views)||p.views.length!==3||!p.views.every(v=>validBox(v.crop,result)&&Number.isFinite(v.confidence)&&v.confidence>=.2&&v.confidence<=1&&Number.isFinite(v.agreement)&&v.agreement>=.9&&v.agreement<=1)))return false;
  if(!Array.isArray(p.components)||!p.components.length||p.components.length>(pixels?1024:128)||!Number.isInteger(p.glyphPixels)||p.glyphPixels<8||p.glyphPixels>mask.maskPixels)return false;
  let total=0;
  for(const c of p.components){
   if(!validBox(c.bbox,result)||!Number.isInteger(c.pixels)||c.pixels<(pixels?1:4)||c.pixels>boxArea(c.bbox)||!Number.isInteger(c.corePixels)||c.corePixels<(pixels?1:4)||c.corePixels>c.pixels||!Number.isFinite(c.sourceFraction)||c.sourceFraction<.4||c.sourceFraction>1||!Number.isFinite(c.coreSourceFraction)||c.coreSourceFraction<.5||c.coreSourceFraction>1||!Array.isArray(c.viewFractions)||(cross?c.viewFractions.length!==0:c.viewFractions.length!==3||!c.viewFractions.every(v=>Number.isFinite(v)&&v>=(pixels?0:.25)&&v<=1)||!pixels&&c.viewFractions.filter(v=>v>=.5).length<2))return false;
   total+=c.pixels;
  }
  return total===p.glyphPixels;
 }catch{return false;}
}
function paragraphRestorationProof(mask,source,result){
 try{
  const p=mask.paragraphProof,v=source.paragraphCorrection,same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),reading=s=>typeof s==='string'?s.replace(/[\s\u3000]/gu,''):null;
  if(!p||p.version!==1||p.method!=='verified-paragraph-foreground'||mask.scope!=='outside'||!outsideCandidate(source)||source.layoutOverride||source.panelCandidate||p.sourceText!==source.text||!same(p.sourceBox,source.bbox)||p.sourceConfidence!==source.detectorConfidence||!Number.isFinite(p.sourceConfidence)||p.sourceConfidence<.5||p.sourceConfidence>1||!v||!same(p.columnProof,v)||v.version!==1||v.method!=='physical-vertical-paragraph-columns'||v.text!==source.text||!same(v.sourceBox,source.bbox)||v.sourceConfidence!==source.detectorConfidence||!Array.isArray(v.columns)||v.columns.length<3||v.columns.length>12)return false;
  if(!Number.isFinite(p.paperFraction)||p.paperFraction<.65||p.paperFraction>1||!Number.isInteger(p.fringe)||p.fringe<2||p.fringe>Math.ceil(12*Math.min(result.width,result.height)/720)||p.maskPixels!==mask.maskPixels||!Number.isInteger(p.maskPixels)||p.maskPixels<8||p.maskPixels>boxArea(source.bbox)*.9)return false;
  let text='',right=source.bbox[2];
  for(const c of v.columns){if(!validBox(c.bbox,result)||c.bbox[2]!==right||c.bbox[1]!==source.bbox[1]||c.bbox[3]!==source.bbox[3]||!Array.isArray(c.readings)||c.readings.length!==3||!c.readings.every(x=>reading(x)&&reading(x)===reading(c.readings[0])))return false;right=c.bbox[0];text+=c.readings[0];}
  return right===source.bbox[0]&&text===source.text;
 }catch{return false;}
}
function boundaryRestorationProof(mask,source,result){
 try{
  const p=mask.boundaryProof,same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),norm=s=>typeof s==='string'?Array.from(s).filter(c=>c.codePointAt(0)>32&&c.codePointAt(0)!==0x3000).join(''):null;
  if(mask.scope!=='boundary'||!outsideCandidate(source)||['manual','layoutOverride','displayOverride','ocrTruncated','truncated','panelCandidate'].some(k=>source[k])||source.textVerification||p?.version!==1||p.method!=='merged-boundary-foreground'||p.sourceText!==source.text||!same(p.sourceBox,source.bbox)||p.sourceConfidence!==source.detectorConfidence||!Number.isFinite(p.sourceConfidence)||p.sourceConfidence<.35||p.sourceConfidence>1||!same(p.duplicateProof,source.ocrDuplicateGeometry)||!Number.isFinite(p.coverage)||p.coverage<.5||p.coverage>=.95||!Number.isFinite(p.paperFraction)||p.paperFraction<.65||p.paperFraction>1||!validBox(source.bbox,result)||boxArea(source.bbox)>result.width*result.height*.08)return false;
  const d=p.duplicateProof;if(d?.version!==1||d.method!=='ocr-duplicate-box-union'||!same(d.sourceBox,source.bbox)||d.sourceText!==source.text||d.source.id!==source.id||d.source.text!==source.text||!Array.isArray(d.fragments)||d.fragments.length<2||d.fragments.length>4)return false;
  const expected=norm(source.text),readings=p.readings?.map(norm);if(!expected||!Array.isArray(readings)||readings.length!==4||readings[0]!==expected||readings[1]!==expected||readings.filter(x=>x===expected).length<3)return false;
  for(const reading of readings){if(!reading||Array.from(expected).length-Array.from(reading).length>3)return false;let at=0;for(const c of expected)if(c===Array.from(reading)[at])at++;if(at!==Array.from(reading).length)return false;}
  return true;
 }catch{return false;}
}
function smallTextRestorationProof(mask,source,result){
 try{
  const p=mask.smallTextProof,same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),norm=s=>typeof s==='string'?Array.from(s).filter(c=>c.codePointAt(0)>32&&c.codePointAt(0)!==0x3000).join(''):null;
  const body=s=>{const t=norm(s)?.replace(/[\uff01-\uff5e]/g,c=>String.fromCodePoint(c.codePointAt(0)-0xfee0));if(!t)return null;const pairs={'(':')','[':']','（':'）','「':'」','『':'』','【':'】'};return pairs[t[0]]===t.at(-1)?t.slice(1,-1):t;};
  if(mask.scope!=='small-text'||p?.version!==1||p.method!=='isolated-verified-small-glyphs'||source.type!=='text'||['manual','layoutOverride','displayOverride','ocrTruncated','truncated','panelCandidate'].some(k=>source[k])||source.ocrDuplicateGeometry||!['tooltip','replace'].includes(p.sourceMode)||!(source.mode===p.sourceMode||p.sourceMode==='replace'&&source.mode==='white'&&source.automaticLayout)||p.sourceText!==source.text||!same(p.sourceBox,source.bbox)||p.sourceConfidence!==source.detectorConfidence||!Number.isFinite(p.sourceConfidence)||p.sourceConfidence<.25||p.sourceConfidence>1||!validBox(source.bbox,result)||boxArea(source.bbox)>result.width*result.height*.02||p.protectedInkChanges!==0)return null;
  if(p.originalSourceClass!==undefined&&(p.originalSourceClass!==1||source.textVerification?.method!=='ocr-consensus'||!same(source.textVerification.sources,[source.bbox])))return null;
  if(source.textVerification){const v=source.textVerification;if(!verifiedTextMethod(source,result)||v.method!=='ocr-consensus'||!['LABEL','DIALOGUE'].includes(v.role)||!same(v.sources,[source.bbox])||!same(p.sourceVerification,v))return null;}else if(p.sourceVerification)return null;
  let expected=norm(source.text);const count=Array.from(expected||'').length;if(count<4||count>32||!source.translation?.trim()||!Number.isFinite(p.foregroundResidualFraction)||p.foregroundResidualFraction<0||p.foregroundResidualFraction>.01||!Number.isInteger(p.sourceFringe)||p.sourceFringe<1||p.sourceFringe>Math.ceil(12*Math.min(result.width,result.height)/720))return null;
  if(p.terminalPunctuation!==undefined){if(![44,46,12289,12290].includes(p.terminalPunctuation)||count<5||expected.codePointAt(expected.length-1)!==p.terminalPunctuation||p.terminalStroke||p.primaryAgreement)return null;const prefix=expected.slice(0,-1);if([p.originalReadings,p.isolatedReadings].some(l=>!Array.isArray(l)||l.length!==4||!l.every(t=>norm(t)===prefix)))return null;expected=prefix;}
  if(p.terminalStroke){const t=p.terminalStroke,c=t.component,b=source.bbox,z=c?.bbox,size=t.characterSize;if(t.method!=='retained-terminal-boundary-stroke'||![45,8212,12540].includes(t.codepoint)||expected.codePointAt(expected.length-1)!==t.codepoint||!Array.isArray(p.backgroundComponents)||!p.backgroundComponents.some(x=>same(x,c))||!c.edge||!Number.isInteger(c.ownedCore)||c.ownedCore<1||!validBox(z,result)||!Number.isFinite(size)||size!==mask.characterSize||size<8*Math.min(result.width,result.height)/720||size>48*Math.min(result.width,result.height)/720)return null;const vertical=b[3]-b[1]>1.5*(b[2]-b[0])&&z[1]>=b[1]+.65*(b[3]-b[1])&&z[1]<b[3]&&z[3]>=b[3]+size&&z[2]-z[0]<=size*.75,horizontal=b[2]-b[0]>1.5*(b[3]-b[1])&&z[0]>=b[0]+.65*(b[2]-b[0])&&z[0]<b[2]&&z[2]>=b[2]+size&&z[3]-z[1]<=size*.75;if(!vertical&&!horizontal)return null;expected=expected.slice(0,-1);}
  if(p.primaryCrop&&(p.primaryCrop.method!=='matched-source-bounds'||!same(p.primaryCrop.bbox,source.bbox)))return null;
  if(p.verifierCrop){const v=p.verifierCrop,c=p.components;if(v.method!=='antialiased-component-bounds'||![0,1].includes(v.padding)||!same(v.scales,[2,3])||!Array.isArray(c)||!c.length)return null;const b=[Math.max(0,Math.min(...c.map(x=>x.bbox[0]))-v.padding),Math.max(0,Math.min(...c.map(x=>x.bbox[1]))-v.padding),Math.min(result.width,Math.max(...c.map(x=>x.bbox[2]))+v.padding),Math.min(result.height,Math.max(...c.map(x=>x.bbox[3]))+v.padding)];if(!same(v.bbox,b))return null;}
  if(p.columnReading){
   const c=p.columnReading,q=c.recovery,cols=q?.columns,rs=q?.readings,old=norm(q?.prior),oldCount=Array.from(old||'').length;
   if(!same(q,source.textVerification?.columnRecovery)||q?.version!==1||q.method!=='detached-leading-column'||!same(q.sourceBox,source.bbox)||q.text!==source.text||oldCount<4||oldCount>16||count<oldCount+2||count>oldCount+4||!expected.endsWith(old)||!Array.isArray(cols)||cols.length!==2||cols.some(b=>!validBox(b,result)||b[0]<source.bbox[0]||b[1]<source.bbox[1]||b[2]>source.bbox[2]||b[3]>source.bbox[3])||cols[1][2]+2>cols[0][0]||!Array.isArray(rs)||rs.length!==2||rs.some(a=>!Array.isArray(a)||a.length!==4||Array.from(norm(a[0])||'').length<2||!a.every(t=>norm(t)===norm(a[0])))||norm(rs[0][0]+rs[1][0])!==expected||!Array.isArray(q.isolatedReadings)||q.isolatedReadings.length!==4||!q.isolatedReadings.every(t=>norm(t)===expected)||!Array.isArray(c.fullReadings)||c.fullReadings.length!==4||!c.fullReadings.every(t=>[old,expected].includes(norm(t))))return null;
   for(const [parts,combined]of [[c.originalColumns,p.originalReadings],[c.verifierColumns,p.verifierReadings]])if(!Array.isArray(parts)||parts.length!==4||!Array.isArray(combined)||combined.length!==4||parts.some((a,i)=>!Array.isArray(a)||a.length!==2||a.some(t=>typeof t!=='string'||!norm(t))||norm(a.join(''))!==norm(combined[i])))return null;
   if(c.originalColumns.some(a=>a.some((t,i)=>norm(t)!==norm(rs[i][0])))||p.verifierCrop||p.primaryCrop)return null;
  }else if(source.textVerification?.columnRecovery)return null;
  const unframe=s=>{const c=Array.from(norm(s)||'');let i=0,marks=0;while(i<c.length&&['.','…','⋯'].includes(c[i]))marks+=c[i++]==='.'?1:3;return (marks>=3?c.slice(i):c).join('');};
  if(p.primaryAgreement?.method==='ellipsis-framed-consensus'){
   const a=Array.from(expected),letter=c=>/^[A-Za-z\u3041-\u3096\u30a1-\u30fa\u3400-\u9fff\uac00-\ud7a3]$/.test(c);
   if(a.length<6||a.length>32||unframe(expected)!==expected||[p.originalReadings,p.isolatedReadings].some(l=>!Array.isArray(l)||l.length!==4)||!p.isolatedReadings.some(t=>norm(t)!==expected)||!p.isolatedReadings.every(t=>unframe(t)===expected))return null;
   let exact=0;for(const t of p.originalReadings){const c=Array.from(unframe(t));if(same(c,a)){exact++;continue;}let merge=false;if(c.length+1===a.length)for(let k=0;k+1<a.length;k++)merge||=[c[k],a[k],a[k+1]].every(letter)&&c[k]!==a[k]&&c[k]!==a[k+1]&&same(a.slice(0,k),c.slice(0,k))&&same(a.slice(k+2),c.slice(k+1));if(!merge)return null;}if(exact<3)return null;
  }
  else if(p.primaryAgreement?.method==='repeated-terminal-punctuation'){const v=p.primaryAgreement;if(!Number.isInteger(v.originalIndex)||v.originalIndex<0||v.originalIndex>=4||Array.from(expected).length<4||!/[!?！？]$/.test(expected)||!Array.isArray(p.originalReadings)||p.originalReadings.length!==4||!Array.isArray(p.isolatedReadings)||p.isolatedReadings.length!==4||!p.isolatedReadings.every(s=>norm(s)===expected)||!p.originalReadings.every((s,i)=>norm(s)===(i===v.originalIndex?expected+expected.at(-1):expected)))return null;}
  else if(p.primaryAgreement?.method==='anchored-wrapper-consensus'){const core=body(expected),unwrap=s=>norm(s)?.replace(/^[([（「『【]/,'').replace(/[)\]）」』】]$/,'');if(Array.from(expected).length!==Array.from(core||'').length+2||Array.from(core).length<4||!Array.isArray(p.originalReadings)||p.originalReadings.length!==4||!Array.isArray(p.isolatedReadings)||p.isolatedReadings.length!==4||!p.originalReadings.some(s=>norm(s)===expected)||!p.originalReadings.every(s=>unwrap(s)===core)||!p.isolatedReadings.every(s=>unwrap(s)===core&&norm(s)===norm(p.isolatedReadings[0])))return null;}
  else if(p.primaryAgreement){const v=p.primaryAgreement,core=body(expected);if(v.method!=='paired-bracket-variant'||!Number.isInteger(v.originalIndex)||v.originalIndex<0||v.originalIndex>=4||Array.from(expected).length!==Array.from(core||'').length+2||Array.from(core).length<4||!Array.isArray(p.originalReadings)||p.originalReadings.length!==4||!Array.isArray(p.isolatedReadings)||p.isolatedReadings.length!==4||!p.isolatedReadings.every(s=>norm(s)===expected))return null;for(let i=0;i<4;i++){const t=norm(p.originalReadings[i]);if(i===v.originalIndex){if(t===expected||t?.replace(/^[([（「『【]/,'').replace(/[)\]）」』】]$/,'')!==core)return null;}else if(t!==expected)return null;}}
  else for(const list of [p.originalReadings,p.isolatedReadings])if(!Array.isArray(list)||list.length!==4||!list.every(s=>norm(s)===expected))return null;
  let secondaryExpected=body(expected);
  if(p.secondaryAgreement?.method==='paired-secondary-segmentation'){
   const v=p.secondaryAgreement,a=Array.from(secondaryExpected),b=Array.from(body(v.reading)||''),k=v.position,letter=c=>/^[A-Za-z\u3041-\u3096\u30a1-\u30fa\u3400-\u9fff\uac00-\ud7a3]$/.test(c);
   if(!p.verifierCrop||a.length<4||a.length>32||b.length+1!==a.length||!Number.isInteger(k)||k<0||k+1>=a.length||![a[k],a[k+1],b[k]].every(letter)||b[k]===a[k]||b[k]===a[k+1]||!same(a.slice(0,k),b.slice(0,k))||!same(a.slice(k+2),b.slice(k+1)))return null;
   if([p.originalReadings,p.isolatedReadings].some(l=>!Array.isArray(l)||l.length!==4||!l.every(t=>norm(t)===expected))||[p.verifierReadings,p.verifierIsolatedReadings].some(l=>!Array.isArray(l)||l.length!==4))return null;
   let votes=0;for(let i=0;i<4;i++){const c=Array.from(body(p.verifierReadings[i])||'');if(body(p.verifierReadings[i])!==body(p.verifierIsolatedReadings[i]))return null;if(same(c,b)){votes++;continue;}if(same(c,a))continue;if(c.length!==b.length+1||!(letter(c[0])&&same(c.slice(1),b)||letter(c.at(-1))&&same(c.slice(0,-1),b)))return null;}if(votes<3)return null;secondaryExpected=null;
  }
  else if(p.secondaryAgreement){const v=p.secondaryAgreement,a=Array.from(secondaryExpected),reference=body(v.reading),b=Array.from(reference||'');if(!p.verifierCrop||!['paired-secondary-reading','bounded-secondary-readings','majority-secondary-readings'].includes(v.method)||a.length<(v.method==='majority-secondary-readings'?4:8)||a.length!==b.length)return null;const changed=[];const punctuation=c=>{const n=c.codePointAt(0);return n<=32||n<128&&!/[A-Za-z]/.test(c)||n>=0x2000&&n<=0x303f||n>=0xff00&&n<=0xff20||n>=0xff3b&&n<=0xff40||n>=0xff5b&&n<=0xff65;};for(let i=0;i<a.length;i++)if(a[i]!==b[i]){if(punctuation(a[i])||punctuation(b[i]))return null;changed.push(i);}if(v.method==='paired-secondary-reading'){if(!changed.length||changed.length>2||changed.length*5>a.length||!same(changed,v.substitutions))return null;secondaryExpected=reference;}else{const uncertain=new Set(),lists=[p.verifierReadings,p.verifierIsolatedReadings],letter=c=>/^[A-Za-z\u3041-\u3096\u30a1-\u30fa\u3400-\u9fff\uac00-\ud7a3]$/.test(c);if(lists.some(l=>!Array.isArray(l)||l.length!==4))return null;let pairs=0;for(let i=0;i<4;i++)pairs+=body(lists[0][i])===body(lists[1][i]);for(const l of lists)for(const t of l){const chars=Array.from(body(t)||'');if(chars.length!==a.length)return null;for(let i=0;i<a.length;i++)if(chars[i]!==a[i]){if(!letter(chars[i])||!letter(a[i]))return null;uncertain.add(i);}}const positions=[...uncertain].sort((a,b)=>a-b);if(v.method==='majority-secondary-readings'){if(pairs!==4||positions.length!==1||lists[0].filter(t=>body(t)===body(expected)).length!==3)return null;}else if(pairs<2||!positions.length||positions.length>2||positions.length*5>a.length)return null;if(!same(positions,v.substitutions)||v.reading!==p.verifierReadings[0])return null;secondaryExpected=null;}}
  for(const list of [p.verifierReadings,p.verifierIsolatedReadings])if(!Array.isArray(list)||list.length!==4||secondaryExpected!==null&&!list.every(s=>(p.primaryAgreement?.method==='ellipsis-framed-consensus'?unframe(body(s)):body(s))===secondaryExpected))return null;
  if(!Array.isArray(p.components)||!p.components.length||p.components.length>1024||!Number.isInteger(p.glyphPixels)||p.glyphPixels<8||p.glyphPixels>mask.maskPixels||p.sourceMode==='replace'&&(!Number.isInteger(p.remainingPixels)||p.remainingPixels<8||p.remainingPixels<p.glyphPixels*.02))return null;
  let total=0;for(const c of p.components){if(!validBox(c.bbox,result)||!Number.isInteger(c.pixels)||c.pixels<1||c.pixels>boxArea(c.bbox)||!Number.isInteger(c.corePixels)||c.corePixels<1||c.corePixels>c.pixels||!Number.isFinite(c.sourceFraction)||c.sourceFraction<.4||c.sourceFraction>1||!Number.isFinite(c.coreSourceFraction)||c.coreSourceFraction<.5||c.coreSourceFraction>1||!Array.isArray(c.viewFractions)||c.viewFractions.length)return null;total+=c.pixels;}
  if(total!==p.glyphPixels||!p.backgroundGeometry||!validBox(p.backgroundGeometry.bbox,result))return null;whiteMask(p.backgroundGeometry);
  if(!Array.isArray(p.effects)||p.effects.length>16)return null;const effects=new Map();
  for(const e of p.effects){const other=result.regions.find(r=>r.id===e.id);const label=e.verifiedLabelOverlap===true&&p.originalSourceClass===1&&source.textVerification?.method==='ocr-consensus'&&same(source.textVerification.sources,[source.bbox]);if(e.verifiedLabelOverlap&&!label)return null;if(!other||other.type!=='effect'||other.mode!=='tooltip'||['manual','layoutOverride','displayOverride','panelCandidate'].some(k=>other[k])||!label&&(other.ocrTruncated||other.truncated)||effects.has(e.id)||other.text!==e.sourceText||!same(other.bbox,e.sourceBox)||other.detectorConfidence!==e.confidence||e.confidence<.2||e.confidence>=(label||Array.from(norm(other.text)||'').length>0&&Array.from(norm(other.text)).length<=8&&Array.from(norm(other.text)).every(c=>c.codePointAt(0)>=0x2600&&c.codePointAt(0)<=0x27ff||c.codePointAt(0)>=0x1f300&&c.codePointAt(0)<=0x1faff)?.65:.3)||typeof e.duplicateText!=='boolean'||e.duplicateText&&(body(expected)===expected||Array.from(norm(other.text)||'').length<2||norm(other.text).length>=body(expected).length||!body(expected).includes(norm(other.text)))||!e.duplicateText&&e.claimedPixels>0&&(!p.components.every(c=>c.coreSourceFraction>=.98)||!label&&(body(expected)===expected||!Array.from(norm(other.text)||'').length||Array.from(norm(other.text)||'').length>8||!Array.from(norm(other.text)||'').every(c=>c.codePointAt(0)>=0x2600&&c.codePointAt(0)<=0x27ff||c.codePointAt(0)>=0x1f300&&c.codePointAt(0)<=0x1faff)))||!Number.isInteger(e.inkPixels)||e.inkPixels<1||!Number.isInteger(e.claimedPixels)||e.claimedPixels<0||e.claimedPixels>e.inkPixels*.5||Math.abs(e.claimedFraction-e.claimedPixels/e.inkPixels)>1e-9)return null;
   for(const g of [e.original,e.claimed,e.retained])if(!same(g.bbox,other.bbox)||g.confidence!==e.confidence||g.width!==512||g.height!==512)return null;
   const a=whiteMask(e.original).bits,b=whiteMask(e.claimed).bits,c=whiteMask(e.retained).bits;if(!c.some(Boolean)||a.some((v,i)=>b[i]&&!v||c[i]!==Number(v&&!b[i])))return null;
   if(e.claimedPixels){const overlap=globalThis.MangaPolygon?.overlap(e.claimed,e.original,result),cut=globalThis.MangaPolygon?.subtract(e.original,[e.claimed],result,0),equal=cut&&globalThis.MangaPolygon.overlap(cut,e.retained,result);if(!overlap||overlap.firstFraction<1-1e-9||!equal||equal.firstFraction<1-1e-9||equal.secondFraction<1-1e-9)return null;}else if(b.some(Boolean))return null;
   effects.set(e.id,e.retained);
  }
  return {proof:p,effects};
 }catch{return null;}
}
function smallTextInkLayout(source,boxes,maximum,guards,result){
 const masks=guards.map(whiteMask),canvas=document.createElement('canvas');
 for(const box of boxes.slice(0,24))for(let size=maximum;size>=8;size--){
  const candidate={...source,mode:'restore',box,fontSize:size,automaticFontMaximum:maximum},layout=textLayout(candidate);if(!layout||layout.fontSize!==size)continue;
  canvas.width=box[2]-box[0];canvas.height=box[3]-box[1];const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.translate(-box[0],-box[1]);drawRegion(ctx,candidate);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;let collision=false;
  for(let y=0;y<canvas.height&&!collision;y++)for(let x=0;x<canvas.width;x++)if(pixels[(y*canvas.width+x)*4+3]){for(let i=0;i<guards.length;i++){const g=guards[i],gx=Math.min(g.width-1,Math.floor((x+box[0]+.5)*g.width/result.width)),gy=Math.min(g.height-1,Math.floor((y+box[1]+.5)*g.height/result.height));if(masks[i].bits[gy*g.width+gx]){collision=true;break;}}if(collision)break;}
  if(!collision)return {box,layout};
 }return null;
}
function smallTextNeighborProtection(mask,other,result,checked){
 const source=result.regions.find(r=>r.id===mask.id),p=mask.segmentedNeighborProtection,same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!source||checked.proof!==mask.smallTextProof||mask.scope!=='small-text'||other.id===source.id||other.type!=='effect'||other.mode!=='tooltip'||['manual','layoutOverride','displayOverride','panelCandidate'].some(k=>other[k])||!Number.isFinite(other.detectorConfidence)||other.detectorConfidence<.2||other.detectorConfidence>1||!other.text||p?.version!==1||p.method!=='detector-glyph-mask'||!Array.isArray(p.regions)||p.regions.length>32)return null;
 const entries=p.regions.filter(r=>r.id===other.id);if(entries.length!==1)return null;const proof=entries[0],g=proof.geometry;
 if(proof.smallTextRawNeighbor!==true||proof.sourceText!==other.text||!same(proof.sourceBox,other.bbox)||proof.sourceConfidence!==source.detectorConfidence||!g||!same(g.bbox,other.bbox)||!validBox(g.bbox,result)||g.confidence!==other.detectorConfidence)return null;
 try{const parsed=whiteMask(g),w=mask.bounds[2]-mask.bounds[0],h=mask.bounds[3]-mask.bounds[1];if(!Array.isArray(mask.runs)||mask.runs.length%2)return null;let end=0;for(let i=0;i<mask.runs.length;i+=2){const start=mask.runs[i],count=mask.runs[i+1];if(!Number.isInteger(start)||!Number.isInteger(count)||start<end||count<=0||start+count>w*h)return null;end=start+count;for(let p=start;p<end;p++){const x=mask.bounds[0]+p%w,y=mask.bounds[1]+Math.floor(p/w),gx=Math.floor((x+.5)*g.width/result.width),gy=Math.floor((y+.5)*g.height/result.height);if(parsed.bits[gy*g.width+gx])return null;}}}catch{return null;}
 return g;
}
function smallTextPresentation(source,result,mask,checked){
 const peers=[...result.regions.filter(r=>r.id!==source.id),...(result.preservedRegions||[])],neighbors=new Map(peers.map(r=>[r.id,smallTextNeighborProtection(mask,r,result,checked)]).filter(([,g])=>g)),guards=[checked.proof.backgroundGeometry,...checked.effects.values(),...neighbors.values()];
 if(peers.some(r=>!checked.effects.has(r.id)&&!neighbors.has(r.id)&&!restorationProtectsNeighbor(mask,r,result)&&validBox(r.bbox,result)&&restorationMaskOverlaps(mask,result,r.bbox)))return source;
 const padding=Math.max(1,Math.ceil(Math.min(result.width,result.height)/720));let boxes=[source.bbox];
 for(const r of peers){if(checked.effects.has(r.id)||neighbors.has(r.id))continue;for(const obstacle of [r.bbox,r.box]){if(!validBox(obstacle,result))continue;const b=[obstacle[0]-padding,obstacle[1]-padding,obstacle[2]+padding,obstacle[3]+padding],next=[];for(const a of boxes){if(!intersection(a,b)){next.push(a);continue;}for(const box of [[a[0],a[1],Math.min(a[2],b[0]),a[3]],[Math.max(a[0],b[2]),a[1],a[2],a[3]],[a[0],a[1],a[2],Math.min(a[3],b[1])],[a[0],Math.max(a[1],b[3]),a[2],a[3]]])if(validBox(box,result))next.push(box);}boxes=next.sort((a,b)=>boxArea(b)-boxArea(a)).slice(0,16);}}
 const maximum=Math.round(32*Math.min(result.width,result.height)/720),choose=choices=>choices.map(box=>({box,layout:effectSafeLayout(source,box,maximum,8,guards,result)})).filter(x=>x.layout).sort((a,b)=>b.layout.fontSize-a.layout.fontSize||boxArea(b.box)-boxArea(a.box))[0];let best=choose(boxes);
 // Empty space in a tall annotation need not be centered over a background
 // stroke. Search a bounded set of insets, entirely within the original box.
 if(!best){const alternatives=[];for(const box of boxes.slice(0,4))for(const axis of [0,1]){const length=box[axis+2]-box[axis];for(const fraction of [.1,.2,.3,.4,.5])for(const end of [0,1]){const b=[...box];if(end)b[axis+2]-=Math.ceil(length*fraction);else b[axis]+=Math.ceil(length*fraction);if(validBox(b,result))alternatives.push(b);}}best=choose(alternatives);if(!best)best=smallTextInkLayout(source,[...boxes,...alternatives],maximum,guards,result);}if(!best)return source;
 const shown={...source,mode:'restore',box:[...best.box],fontSize:best.layout.fontSize,automaticFontMaximum:maximum,automaticLayout:true,automaticRestoration:true,restorationMask:mask,restorationScope:'small-text',color:'#111'};delete shown.whiteBackground;delete shown.whiteScope;return shown;
}
// Geometry edits retain the verified source mask while the caption moves independently.
function editedSound(row){
 const mask=row.restorationMask;
 if(row.type!=='effect'||row.mode!=='restore'||row.manualRestoration||!(row.layoutOverride||row.displayOverride)||
    mask?.scope!=='sound-effect'||mask.proof!=='instance-and-glyphs-v1'||mask.id!==row.id||
    (mask.sourceText!==row.text&&!row.textEdited)||JSON.stringify(mask.sourceBox)!==JSON.stringify(row.bbox))return row;
 const translation=!row.textEdited&&row.translation===mask.sourceTranslation?mask.translation:row.translation;
 return row.restorationScope==='sound-effect'&&row.translation===translation?row:{...row,restorationScope:'sound-effect',translation};
}
function soundCandidate(r){
 return r.type==='effect'&&r.mode==='tooltip'&&!r.manual&&!r.layoutOverride&&!r.displayOverride&&!r.textEdited&&!r.ocrTruncated&&!r.ocrUnreliable&&!!r.translation?.trim()&&!['DIALOGUE','LABEL'].includes(r.textVerification?.role)&&/[ぁ-ヺ]/u.test(r.text||'');
}
function coveredSound(mask,r){
 return soundCandidate(r)&&mask.coveredEffects?.some(c=>c.id===r.id&&c.text===r.text&&JSON.stringify(c.box)===JSON.stringify(r.bbox));
}
function fitSoundLayout(region,result,guards,obstacles,letteringObstacles=[]){
 const source=region.box,maximum=region.automaticFontMaximum,minimum=Math.max(8,Math.round(Math.min(result.width,result.height)/90));
 let boxes=[source];
 if(obstacles.some(box=>restorationMaskOverlaps(region.restorationMask,result,box)))return null;
 for(const obstacle of [...obstacles,...letteringObstacles]){
  const next=[];
  for(const box of boxes){
   if(!intersection(box,obstacle)){next.push(box);continue;}
   const [l,t,r,b]=box,[x,y,X,Y]=obstacle;
   for(const part of [[l,t,x,b],[X,t,r,b],[l,t,r,y],[l,Y,r,b]]){
    if(validBox(part,result)&&boxArea(part)>0)next.push(part);
   }
  }
  boxes=next.sort((a,b)=>boxArea(b)-boxArea(a)).slice(0,12);
 }
 function bestFit(choices){
  let best=null;
  for(const box of choices){
   const layout=guards.length?effectSafeLayout(region,box,maximum,minimum,guards,result):textLayout(region,box,maximum,minimum);
   if(layout&&(!best||layout.fontSize>best.fontSize))best={...region,box,fontSize:layout.fontSize};
  }
  return best;
 }
 const base=bestFit(boxes);
 if(base||!guards.length)return base;
 // An oblique neighboring inscription can cross the middle while leaving an entire end clear.
 const alternatives=[];
 for(const box of boxes.slice(0,3))for(const axis of [0,1])for(const fraction of [.25,.5,.7]){
  const cut=Math.ceil((box[axis+2]-box[axis])*fraction);
  for(const end of [0,2]){
   const part=box.slice();part[axis+end]+=end?-cut:cut;
   if(validBox(part,result))alternatives.push(part);
  }
 }
 return bestFit(alternatives);
}
// The layout box locates the lettering. Only the drawn glyphs (including
// their outline) and the authorized restoration pixels occupy the page.
function letteringBounds(region){
 const angle=globalThis.MangaRotation?.angle(region);
 if(!angle)return region.box;
 const points=MangaRotation.corners(region.box,angle),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
}
function restorationPixelLayer(mask,result){
 return {bounds:mask.bounds,read(x,y){
  restorationMaskCanvas(mask,result);
  const {bits,width}=restorationMasks.get(mask);
  return {data:bits,start:(y-mask.bounds[1])*width+x-mask.bounds[0],stride:width,step:1};
 }};
}
function soundFootprint(region,result){
 const styled={...region,_paintStyle:resolvePaint(region,null,result._fontLight,true)};
 if(!paintOverride(region)&&direct(region)&&!direct(styled))styled._paintStyle={...styled._paintStyle,stroke:null,widthRatio:undefined};
 return {
  mask:restorationPixelLayer(region.restorationMask,result),
  ink:{bounds:letteringBounds(region),read(x,y,w,h){
   const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
   const ctx=canvas.getContext('2d',{willReadFrequently:true});
   ctx.translate(-x,-y);drawRegion(ctx,styled);
   const data=ctx.getImageData(0,0,w,h).data;canvas.width=canvas.height=0;
   return {data,start:3,stride:w*4,step:4};
  }}
 };
}
function pixelLayersOverlap(a,b){
 const left=Math.max(Math.floor(a.bounds[0]),Math.floor(b.bounds[0])),top=Math.max(Math.floor(a.bounds[1]),Math.floor(b.bounds[1]));
 const right=Math.min(Math.ceil(a.bounds[2]),Math.ceil(b.bounds[2])),bottom=Math.min(Math.ceil(a.bounds[3]),Math.ceil(b.bounds[3]));
 if(left>=right||top>=bottom)return false;
 // Read only the shared area and bound scratch memory on long reader images.
 for(let y=top;y<bottom;y+=256)for(let x=left;x<right;x+=256){
  const w=Math.min(256,right-x),h=Math.min(256,bottom-y),first=a.read(x,y,w,h),second=b.read(x,y,w,h);
  for(let row=0;row<h;row++){
   let i=first.start+row*first.stride,j=second.start+row*second.stride;
   for(let col=0;col<w;col++,i+=first.step,j+=second.step)if(first.data[i]&&second.data[j])return true;
  }
 }
 return false;
}
function soundFootprintsOverlap(a,b){
 return pixelLayersOverlap(a.mask,b.mask)||pixelLayersOverlap(a.mask,b.ink)||pixelLayersOverlap(b.mask,a.ink)||pixelLayersOverlap(a.ink,b.ink);
}
// A single coarse detector may claim two different inscriptions. Discount
// a connected component only when the certified source mask owns it; keep
// the neighboring letters from that same detection protected.
function soundGuardLayer(peer,mask,result){
 const grid=captionGrid(peer,result);if(!grid)return null;
 const {bits,width,height}=grid,own=restorationMasks.get(mask),[l,t,r,b]=mask.bounds;
 const dx=result.width/width,dy=result.height/height,ownership=new Map();
 function claimed(cell){
  if(peer.type!=='effect')return false;
  if(ownership.has(cell))return ownership.get(cell);
  const component=[cell];ownership.set(cell,false);
  let count=0,area=0,contained=true;
  for(let k=0;k<component.length;k++){
   const n=component[k],gx=n%width,gy=Math.floor(n/width);
   const x0=Math.ceil(gx*dx-.5),x1=Math.ceil((gx+1)*dx-.5);
   const y0=Math.ceil(gy*dy-.5),y1=Math.ceil((gy+1)*dy-.5);
   if(x0<l||x1>r||y0<t||y1>b)contained=false;
   if(contained){
    let occupied=0;
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)occupied+=own.bits[(y-t)*own.width+x-l];
    if(!occupied)contained=false;
    count+=occupied;area+=(x1-x0)*(y1-y0);
   }
   for(let y=Math.max(0,gy-1);y<=Math.min(height-1,gy+1);y++)for(let x=Math.max(0,gx-1);x<=Math.min(width-1,gx+1);x++){
    const next=y*width+x;
    if(bits[next]&&!ownership.has(next)){component.push(next);ownership.set(next,false);}
   }
  }
  const owned=contained&&area>0&&count>=area*.7;
  if(owned)for(const n of component)ownership.set(n,true);
  return owned;
 }
 return {bounds:peer.bbox,read(x,y,w,h){
  const data=new Uint8Array(w*h);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
   const px=x+i,py=y+j,cell=Math.floor((py+.5)/dy)*width+Math.floor((px+.5)/dx);
   if(!bits[cell]||claimed(cell))continue;
   if(peer.type==='effect'&&px>=l&&px<r&&py>=t&&py<b&&own.bits[(py-t)*own.width+px-l])continue;
   data[j*w+i]=1;
  }
  return {data,start:0,stride:w,step:1};
 }};
}
function alignSoundLettering(displayed,source){
 const rotation=globalThis.MangaRotation;
 if(!rotation?.soundFrame)return displayed;
 const footprints=new Map(),peers=[...source.regions,...(source.preservedRegions||[])];
 for(const r of displayed.regions)if(r.restorationScope==='sound-effect')footprints.set(r.id,soundFootprint(r,displayed));
 return {...displayed,regions:displayed.regions.map(region=>{
  const own=footprints.get(region.id),mask=region.restorationMask;
  if(!own||region.layoutOverride||region.displayOverride||Number.isFinite(region.rotation)||mask.maskPixels<48)return region;
  restorationMaskCanvas(mask,displayed);
  const frame=rotation.soundFrame(mask);if(!frame)return region;
  const {degrees,width,height}=frame;
  const nearby=peers.filter(p=>p.id!==region.id&&!footprints.has(p.id)&&!coveredSound(mask,p));
  const guards=[],obstacles=[];
  for(const peer of nearby){
   if(![peer.bbox,peer.box].some(box=>validBox(box,displayed)&&intersection(box,mask.bounds)))continue;
   const guard=peer.mode==='tooltip'&&!peer.manual&&!peer.displayOverride&&!peer.layoutOverride&&soundGuardLayer(peer,mask,displayed);
   if(guard)guards.push(guard);else obstacles.push(...[peer.bbox,peer.box].filter(box=>validBox(box,displayed)));
  }
  const fixed=displayed.regions.filter(r=>r.id!==region.id&&!footprints.has(r.id)&&direct(r)).map(letteringBounds);
  // A vertical Japanese column can be narrower than one Korean glyph plus
  // its outline. Let short captions use the verified restoration margin.
  // Actual rotated ink is checked against that margin and all neighbors below.
  const shortColumn=width<height&&mask.characterSize>0&&[...region.translation.trim()].length<=6;
  const w=Math.min(mask.bounds[2]-mask.bounds[0],shortColumn?Math.max(width*1.04,mask.characterSize*1.6+4):width*1.04),h=height*1.3;
  const radians=degrees*Math.PI/180,c=Math.abs(Math.cos(radians)),s=Math.abs(Math.sin(radians));
  const padX=Math.max(w,c*w+s*h)/2,padY=Math.max(h,s*w+c*h)/2;
  const cx=Math.max(padX,Math.min(displayed.width-padX,frame.cx)),cy=Math.max(padY,Math.min(displayed.height-padY,frame.cy));
  const box=[cx-w/2,cy-h/2,cx+w/2,cy+h/2];
  if(!validBox(box,displayed)||!rotation.inside(rotation.corners(box,degrees),displayed))return region;
  const target={...region,box,_rotation:degrees,automaticRotation:degrees!==0};
  const limit=Math.max(region.fontSize,Math.min(200,Math.ceil(mask.characterSize*(shortColumn?1.1:1.35))));
  const bounds=letteringBounds(target);
  // The validation area includes the corners of the rotated lettering box.
  // Keep the actual ink inside the region whose neighboring objects we checked.
  const exterior=[[bounds[0],bounds[1],mask.bounds[0],bounds[3]],[mask.bounds[2],bounds[1],bounds[2],bounds[3]],
   [bounds[0],bounds[1],bounds[2],mask.bounds[1]],[bounds[0],mask.bounds[3],bounds[2],bounds[3]]].filter(b=>b[2]>b[0]&&b[3]>b[1]);
  const blocks=[...obstacles,...fixed,...exterior].filter(b=>intersection(b,bounds));
  const neighbors=[...footprints].filter(([id,o])=>id!==region.id&&(intersection(bounds,o.mask.bounds)||intersection(bounds,o.ink.bounds))).map(([,o])=>o);
  const minimum=Math.max(8,Math.ceil(Math.min(region.fontSize,Math.min(width,height)*.6)));
  for(let size=limit;size>=minimum;){
   const layout=textLayout(target,box,size,minimum);if(!layout)break;
   const candidate={...target,fontSize:layout.fontSize},foot=soundFootprint(candidate,displayed);
   const blocked=blocks.some(b=>pixelLayersOverlap(foot.ink,{bounds:b,read(x,y,w,h){return {data:new Uint8Array(w*h).fill(1),start:0,stride:w,step:1};}}));
   if(!blocked&&(width<height||layout.lines.length===1)&&!guards.some(g=>pixelLayersOverlap(foot.ink,g))&&
      !neighbors.some(o=>pixelLayersOverlap(foot.ink,o.mask)||pixelLayersOverlap(foot.ink,o.ink))){
    footprints.set(region.id,foot);return candidate;
   }
   size=layout.fontSize-Math.max(1,Math.ceil(layout.fontSize*.12));
  }
  return region;
 })};
}
function soundPresentation(row,mask,result){
 if(!soundCandidate(row)||mask.proof!=='instance-and-glyphs-v1'||mask.sourceTranslation!==row.translation||!mask.translation?.trim()||!validBox(row.bbox,result)||!mask.maskPixels)return row;
 // Recheck against the current layout, including user edits made since the
 // server generated this patch. A held caption must never erase any pixels.
 const box=row.bbox,peers=[...result.regions,...(result.preservedRegions||[])].filter(r=>r!==row&&r.id!==row.id);
 if(mask.coveredEffects?.some(c=>!peers.some(r=>r.id===c.id&&coveredSound(mask,r))))return row;
 const guards=[],obstacles=[];
 for(const peer of peers){
  if(coveredSound(mask,peer))continue;
  const bounds=[peer.bbox,peer.box].filter(b=>validBox(b,result));
  if(!bounds.some(b=>intersection(box,b)||intersection(mask.bounds,b)))continue;
  if(peer.mode==='tooltip'&&!peer.manual&&!peer.displayOverride&&!peer.layoutOverride&&captionGrid(peer,result))guards.push(peer.hitMask);
  else obstacles.push(...bounds);
 }
 const maximum=Math.max(12,Math.min(160,Math.ceil(mask.characterSize))),candidate={...row,translation:mask.translation,mode:'restore',box:[...box],automaticFontMaximum:maximum,restorationMask:mask,restorationScope:'sound-effect',automaticRestoration:true,automaticLayout:true};
 if(globalThis.MangaFonts)candidate._fontId=MangaFonts.choice(candidate,result.target,result._fontLight);
 const fitted=fitSoundLayout(candidate,result,guards,obstacles);
 if(fitted)return fitted;
 // The Japanese column may not fit even a single outlined Hangul glyph.
 // All neighbors in the restoration margin were collected above.
 const width=box[2]-box[0],height=box[3]-box[1];
 if(width>=height||width>mask.characterSize*1.5||[...mask.translation].length>6)return row;
 const pad=Math.ceil(mask.characterSize*.5)+2;
 const expanded=[Math.max(mask.bounds[0],box[0]-pad),box[1],Math.min(mask.bounds[2],box[2]+pad),box[3]];
 return fitSoundLayout({...candidate,box:expanded},result,guards,obstacles)||row;
}
function restorationPresentation(result,geometry,restoration,allowSounds=false){
 if(restoration?.version!==1||restoration.width!==result.width||restoration.height!==result.height||!Array.isArray(restoration.regions))return result;
 const proposed=outsidePresentation(result,geometry,true);
 return {...proposed,regions:proposed.regions.map((region,index)=>{
  const original=result.regions[index],mask=restoration.regions.find(item=>item.id===region.id&&item.sourceText===region.text&&JSON.stringify(item.sourceBox)===JSON.stringify(region.bbox));
  if(!mask||!validBox(mask.bounds,result))return original;
  if(mask.scope==='sound-effect')return allowSounds?soundPresentation(original,mask,result):original;
  if(mask.scope==='small-text'||mask.smallTextProof){const small=smallTextRestorationProof(mask,original,result);return small?smallTextPresentation(original,result,mask,small):original;}
  if(mask.isolatedGlyphProof&&!isolatedGlyphProof(mask,original,result))return original;
  const boundary=boundaryRestorationProof(mask,original,result);if(mask.boundaryProof&&!boundary||mask.scope==='boundary'&&!boundary)return original;
  const paragraph=paragraphRestorationProof(mask,original,result);if(mask.paragraphProof&&!paragraph)return original;
  if(original.textVerification?.method==='ocr-context'&&!verifiedTextMethod(original,result))return original;
  if(region.automaticOutside&&(mask.scope==='outside'||mask.scope===undefined&&!mask.bubble&&!mask.enclosure&&!mask.enclosureProof)&&!geometry?.bubbles?.some(b=>intersection(b.bbox,region.box)>0))return {...region,mode:'restore',color:'#111',restorationMask:mask,restorationScope:'outside',automaticRestoration:true};
  // An authorized outside mask may be close to a balloon without painting it.
  // Strong ordinary detections can also use this layout after white-box padding
  // rejects them; exact source authorization and all neighbor guards still apply.
  // Fit the translated text in the remaining free rectangles; the white-box
  // mode intentionally retains its stricter whole-background requirements.
  if(mask.scope==='outside'&&outsideCandidate(original)&&((original.textVerification?.version===1&&verifiedTextMethod(original,result)&&['LABEL','DIALOGUE'].includes(original.textVerification?.role))||(Number.isFinite(original.detectorConfidence)&&original.detectorConfidence>=.9&&original.detectorConfidence<=1)||isolatedGlyphProof(mask,original,result)||paragraph)&&validBox(original.bbox,result)&&validBox(original.box,result)&&boxArea(original.bbox)<=result.width*result.height*(paragraph?.4:.16)){
   if(!geometry||geometry.width!==result.width||geometry.height!==result.height||!Array.isArray(geometry.bubbles))return original;
   const protectedRegions=[...result.regions.filter(other=>other!==original),...(result.preservedRegions||[])];
   const verifiedPeer=other=>!other.manual&&outsideCandidate(other)&&other.textVerification?.version===1&&verifiedTextMethod(other,result)&&['LABEL','DIALOGUE'].includes(other.textVerification?.role)&&restoration.regions.some(item=>item.id===other.id&&item.scope==='outside'&&item.sourceText===other.text&&JSON.stringify(item.sourceBox)===JSON.stringify(other.bbox));
   if(protectedRegions.some(other=>!verifiedPeer(other)&&!restorationProtectsNeighbor(mask,other,result)&&validBox(other.bbox,result)&&restorationMaskOverlaps(mask,result,other.bbox)))return original;
   const scale=Math.min(result.width,result.height)/720,minimum=Math.max(8,Math.round(8*scale)),padding=Math.max(2,Math.ceil(2*scale));
   let boxes=[original.layoutOverride?original.box:paragraph?[original.bbox[0]+mask.paragraphProof.fringe,original.bbox[1]+padding,original.bbox[2]-padding,original.bbox[3]-padding]:original.bbox];
   // Unpainted neighbors occupy their verified glyph masks, not the empty
   // corners of their detector rectangles. Rendered peers keep box guards.
   const neighborGuard=r=>r.mode==='tooltip'&&!restoration.regions.some(item=>item.id===r.id)?segmentedNeighborProtection(mask,r,result):null;
   const effectGuards=protectedRegions.map(r=>effectProtection(mask,r,result)||neighborGuard(r)).filter(Boolean);
   const obstacles=[...geometry.bubbles.map(b=>b.bbox),...protectedRegions.filter(r=>!effectProtection(mask,r,result)&&!neighborGuard(r)).flatMap(r=>[r.bbox,r.box])].filter(b=>validBox(b,result));
   for(const obstacle of obstacles){const b=[obstacle[0]-padding,obstacle[1]-padding,obstacle[2]+padding,obstacle[3]+padding],next=[];
    for(const a of boxes){if(!intersection(a,b)){next.push(a);continue;}if(original.layoutOverride)continue;
     for(const box of [[a[0],a[1],Math.min(a[2],b[0]),a[3]],[Math.max(a[0],b[2]),a[1],a[2],a[3]],[a[0],a[1],a[2],Math.min(a[3],b[1])],[a[0],Math.max(a[1],b[3]),a[2],a[3]]])if(validBox(box,result))next.push(box);
    }boxes=next.sort((a,b)=>boxArea(b)-boxArea(a)).slice(0,16);if(!boxes.length)return original;
   }
   const fitAt=minimum=>boxes.map(box=>({box,layout:effectGuards.length?effectSafeLayout(original,box,original.layoutOverride?original.fontSize||32:Math.round(32*scale),minimum,effectGuards,result):textLayout(original,box,original.layoutOverride?original.fontSize||32:Math.round(32*scale),minimum)})).filter(x=>x.layout);
   let fitting=fitAt(minimum);
   // Small source annotations can need a font below the page-scaled minimum.
   // Retry only automatic layouts, retaining the normal absolute 8px floor
   // and every original geometry/ink guard.
   if(!fitting.length&&!original.layoutOverride&&minimum>8)fitting=fitAt(8);
   const best=fitting.sort((a,b)=>b.layout.fontSize-a.layout.fontSize||boxArea(b.box)-boxArea(a.box))[0];if(!best)return original;
   return {...original,box:[...best.box],fontSize:best.layout.fontSize,automaticFontMaximum:Math.max(original.automaticFontMaximum||0,original.layoutOverride?original.fontSize||32:Math.round(32*scale)),mode:'restore',color:'#111',restorationMask:mask,restorationScope:'outside',automaticOutside:true,automaticRestoration:true,automaticLayout:true};
  }
  const bounded=mask.scope==='enclosure';
  if((mask.scope!=='bubble'&&!bounded&&!boundary)||!outsideCandidate(original)||!validBox(original.bbox,result)||!validBox(original.box,result))return original;
  if(bounded){
   if(original.layoutOverride||original.panelCandidate)return original;
   const p=mask.enclosureProof,source=original.detectorConfidence;
   if(!p||p.version!==1||p.method!=='glyph-only-enclosure-intersection'||p.sourceText!==original.text||JSON.stringify(p.sourceBox)!==JSON.stringify(original.bbox)||!Number.isFinite(source)||source<.2||source>1||!Number.isFinite(p.sourceConfidence)||Math.abs(source-p.sourceConfidence)>.0001||!['verified-ocr','high-confidence-text','original-ocr-consensus','multi-view-ocr-consensus'].includes(p.reading)||!Array.isArray(p.guards)||!p.guards.length||p.guards.length>8||p.guards.some(g=>!validBox(g?.bbox,result)||!Number.isFinite(g.confidence)||g.confidence<.25||g.confidence>=.65))return original;
   if(p.reading==='high-confidence-text'&&source<.9||p.reading==='original-ocr-consensus'&&source<.65)return original;
   if(p.reading==='multi-view-ocr-consensus'&&(source<.9||!enclosureReadingProof(p.readingProof)))return original;
   if(p.reading==='verified-ocr'&&(!verifiedTextMethod(original,result)||!['LABEL','DIALOGUE'].includes(original.textVerification?.role)))return original;
  }
  // The server authorizes only glyph pixels inside a verified balloon. Use
  // that interior to fit text as well; keep each connected speech's own slot.
  const bubble=bounded?mask.enclosure:mask.bubble;
  try{if(!bubble||!Number.isFinite(bubble.confidence)||bubble.confidence<(bounded ? .25 : .65)||(bounded&&bubble.confidence>=.65)||!validBox(bubble.bbox,result)||whiteMask(bubble).area>.4||!bounded&&!boundary&&coverage(bubble,result,original.bbox)<.8||boundary&&(coverage(bubble,result,original.bbox)<.5||boxArea(bubble.bbox)>result.width*result.height*.15))return original;}catch{return original;}
  const scale=Math.min(result.width,result.height)/720,minimum=Math.max(8,Math.round(8*scale));
  const boxes=original.layoutOverride?[original.box]:boundary?maskRectangles(bubble,result,bubble.bbox):[original.bbox,...maskRectangles(bubble,result,original.bbox)];
  const protectedRegions=[...result.regions.filter(other=>other!==original),...(result.preservedRegions||[])];
  if(protectedRegions.some(other=>!restorationProtectsNeighbor(mask,other,result)&&[other.bbox,other.box].some(bounds=>validBox(bounds,result)&&restorationMaskOverlaps(mask,result,bounds))))return original;
  const effectGuards=protectedRegions.map(r=>effectProtection(mask,r,result)).filter(Boolean);
  const fitting=[],fitAt=minimum=>{
   for(const box of boxes){
    if(!bounded&&coverage(bubble,result,box)<.98||protectedRegions.some(other=>!effectProtection(mask,other,result)&&[other.bbox,other.box].some(bounds=>validBox(bounds,result)&&intersection(box,bounds)>0)))continue;
    const maximum=original.layoutOverride?original.fontSize||32:Math.round(32*scale);
    const layout=bounded?enclosureSafeLayout(original,box,maximum,minimum,bubble,effectGuards,result):effectGuards.length?effectSafeLayout(original,box,maximum,minimum,effectGuards,result):textLayout(original,box,maximum,minimum);
    if(layout)fitting.push({box,layout});
   }
  };
  fitAt(minimum);if(!original.layoutOverride&&!fitting.length&&minimum>8)fitAt(8);
  const best=fitting.sort((a,b)=>b.layout.fontSize-a.layout.fontSize||boxArea(b.box)-boxArea(a.box))[0];
  if(!best)return original;
  return {...original,box:[...best.box],fontSize:best.layout.fontSize,automaticFontMaximum:Math.max(original.automaticFontMaximum||0,original.layoutOverride?original.fontSize||32:Math.round(32*scale)),mode:'restore',color:'#111',restorationMask:mask,restorationScope:bounded?'enclosure':'bubble',automaticRestoration:true,automaticLayout:true};
 })};
}
// Exclude a duplicate hover surface only when the same text is already visible.
// Keep source/edit records intact; this changes interaction, not stored geometry.
function boundaryTooltipArtifact(region,result){
 const p=region.boundaryArtifact;
 if(!p||p.version!==1||p.method!=='connected-thin-balloon-outline'||p.id!==region.id||p.imageWidth!==result.width||p.imageHeight!==result.height||p.sourceText!==region.text||p.sourceConfidence!==region.detectorConfidence||region.type!=='effect'||region.mode!=='tooltip')return false;
 if(['manual','layoutOverride','displayOverride','ocrTruncated','truncated','panelCandidate'].some(flag=>region[flag])||region.textVerification)return false;
 if(!Array.isArray(region.bbox)||!Array.isArray(p.sourceBox)||region.bbox.length!==4||p.sourceBox.length!==4||!region.bbox.every((v,i)=>Number.isFinite(v)&&v===p.sourceBox[i]))return false;
 if(!Number.isFinite(p.sourceConfidence)||p.sourceConfidence<.2||p.sourceConfidence>.6||!Number.isFinite(p.balloonConfidence)||p.balloonConfidence<.85||p.balloonConfidence>1)return false;
 const radius=Math.max(1,Math.ceil(3*Math.min(result.width,result.height)/960));
 return Array.isArray(p.strokeEvidence)&&p.strokeEvidence.length===3&&p.strokeEvidence.every((m,i)=>m.threshold===[80,128,176][i]&&Number.isInteger(m.ink)&&m.ink>=16&&Number.isInteger(m.connected)&&m.connected>=m.ink*.98&&m.connected<=m.ink&&Number.isInteger(m.radius)&&m.radius>=1&&m.radius<=radius);
}
function tooltipRegions(result){
 result=prepare(result);
 const visible=result.regions.filter(direct);
 const key=value=>typeof value==='string'?value.trim().normalize('NFC'):'';
 const bounds=box=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&box[2]>box[0]&&box[3]>box[1];
 return result.regions.filter(region=>{
  if(direct(region)||!region.translation)return false;
  if(boundaryTooltipArtifact(region,result))return false;
  if(visible.some(owner=>owner.restorationScope==='sound-effect'&&coveredSound(owner.restorationMask,region)))return false;
  if(visible.some(owner=>owner.restorationScope==='small-text'&&owner.automaticRestoration&&!owner.manual&&!owner.displayOverride&&owner.restorationMask?.smallTextProof?.effects?.some(e=>e.duplicateText&&e.id===region.id&&e.sourceText===region.text&&JSON.stringify(e.sourceBox)===JSON.stringify(region.bbox))))return false;
  if(region.manual||region.displayOverride||region.ocrTruncated||region.truncated||!key(region.text)||!bounds(region.bbox))return true;
  return !visible.some(owner=>{
   if(!bounds(owner.bbox)||key(owner.text)!==key(region.text)||key(owner.translation)!==key(region.translation))return false;
   const a=region.bbox,b=owner.bbox,overlap=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
   const aa=(a[2]-a[0])*(a[3]-a[1]),ba=(b[2]-b[0])*(b[3]-b[1]);
   return overlap/Math.min(aa,ba)>=.9&&overlap/Math.max(aa,ba)>=.2;
  });
 });
}
// Share the exact painted mask between rendering and hover exclusion.
function paintedWhiteMask(background){
 const mask=whiteMask(background);
  if(!mask.smooth){
   const canvas=document.createElement('canvas');canvas.width=mask.width*4;canvas.height=mask.height*4;
   const surface=canvas.getContext('2d',{willReadFrequently:true});surface.filter='blur(3px)';surface.drawImage(mask.canvas,0,0,canvas.width,canvas.height);surface.filter='none';
   const pixels=surface.getImageData(0,0,canvas.width,canvas.height);
   for(let offset=0;offset<pixels.data.length;offset+=4){pixels.data[offset]=255;pixels.data[offset+1]=255;pixels.data[offset+2]=255;pixels.data[offset+3]=Math.max(0,Math.min(255,(pixels.data[offset+3]-128)*16));}
   surface.putImageData(pixels,0,0);
   if(background.effectExclusions){const protectedMask=whiteMask(background.effectExclusions);surface.globalCompositeOperation='destination-out';surface.imageSmoothingEnabled=false;surface.drawImage(protectedMask.canvas,0,0,canvas.width,canvas.height);surface.globalCompositeOperation='source-over';}
   mask.smooth=canvas;
  }
 return mask;
}
function whiteHoverCuts(region,result){
 if(region.mode!=='white')return [];
 if(region.whiteBackground?.kind!=='bubble')return (region.manual?[region.box]:[region.bbox,region.box]).map(box=>[Math.max(0,box[0]-4),Math.max(0,box[1]-4),Math.min(result.width,box[2]+4),Math.min(result.height,box[3]+4)]);
 const mask=paintedWhiteMask(region.whiteBackground),canvas=mask.smooth;
 if(!mask.opaqueRects){
  const w=canvas.width,h=canvas.height,data=canvas.getContext('2d').getImageData(0,0,w,h).data,rectangles=[];let active=new Map();
  // Retain the antialiased boundary: only fully opaque pixels with an opaque
  // one-pixel neighborhood are guaranteed covered after image scaling.
  const opaque=(x,y)=>{for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)if(data[((y+j)*w+x+i)*4+3]!==255)return false;return true;};
  for(let y=1;y<h-1;y++){
   const next=new Map();
   for(let x=1;x<w-1;){if(!opaque(x,y)){x++;continue;}const left=x++;while(x<w-1&&opaque(x,y))x++;const key=left+':'+x,previous=active.get(key);
    if(previous){previous[3]=y+1;next.set(key,previous);}else{const rectangle=[left,y,x,y+1];rectangles.push(rectangle);next.set(key,rectangle);}
   }active=next;
  }mask.opaqueRects=rectangles;
 }
 return mask.opaqueRects.map(([x,y,right,bottom])=>[x*result.width/canvas.width,y*result.height/canvas.height,right*result.width/canvas.width,bottom*result.height/canvas.height]);
}
// Cache translated ink geometry once per presentation, not on pointer movement.
const tooltipInk=new WeakMap();
function tooltipContours(region,result){
 let cuts=tooltipInk.get(result);
 if(!cuts){
  cuts=[];
  for(const owner of result.regions.filter(direct)){
   cuts.push(...whiteHoverCuts(owner,result));
   const layout=textLayout(owner),box=owner.box;
   let top=box[1]+(box[3]-box[1]-layout.height)/2;
   for(const metric of layout.metrics){
    const x=(box[0]+box[2]+metric.left-metric.right)/2,y=top+(metric.height-metric.ascent-metric.descent)/2+metric.ascent;
    cuts.push([x-metric.left-2,y-metric.ascent-2,x+metric.right+2,y+metric.descent+2]);top+=metric.height;
   }
  }
  tooltipInk.set(result,cuts);
 }
 const base=region.bbox;
 if(!Array.isArray(base)||base.length!==4||!base.every(Number.isFinite)||base[2]<=base[0]||base[3]<=base[1])return null;
 const hoverCuts=[...cuts],ownArea=(base[2]-base[0])*(base[3]-base[1]);
 for(const peer of tooltipRegions(result)){
  if(peer===region||region.id!=null&&peer.id===region.id||!validBox(peer.bbox,result))continue;
  const b=peer.bbox,area=(b[2]-b[0])*(b[3]-b[1]);
  if(area<ownArea&&intersection(base,b)>0)hoverCuts.push(b);
 }
 const polygon=globalThis.MangaPolygon?.clip(region,result,hoverCuts,true);
 if(polygon!=null)return polygon;
 let pieces=[base],changed=false;
 for(const cut of hoverCuts){
  pieces=pieces.flatMap(box=>{
   const left=Math.max(box[0],cut[0]),top=Math.max(box[1],cut[1]),right=Math.min(box[2],cut[2]),bottom=Math.min(box[3],cut[3]);
   if(right<=left||bottom<=top)return [box];
   changed=true;
   return [[box[0],box[1],box[2],top],[box[0],bottom,box[2],box[3]],[box[0],top,left,bottom],[right,top,box[2],bottom]].filter(r=>r[2]>r[0]&&r[3]>r[1]);
  });
 }
 if(!changed)return null;
 return pieces.map(([left,top,right,bottom])=>[[left,top],[right,top],[right,bottom],[left,bottom]].map(([x,y])=>[(x-base[0])/(base[2]-base[0]),(y-base[1])/(base[3]-base[1])]));
}
// Retain the CSS form for geometry consumers. Live overlays use separate SVG
// contours: bridged CSS polygons can stall Edge's native hover hit testing.
function tooltipClip(region,result){
 const contours=tooltipContours(region,result);if(contours===null)return '';
 if(!contours.length)return 'polygon(0% 0%,0% 0%,0% 0%)';
 const points=['0% 0%'];
 for(const contour of contours){const p=contour.map(([x,y])=>`${x*100}% ${y*100}%`);if(p.length)points.push(...p,p[0],'0% 0%');}
 return `polygon(evenodd,${points.join(',')})`;
}
function bubbleRestorationCandidate(region,result,geometry){
 if(!outsideCandidate(region)||region.layoutOverride||region.panelCandidate||!geometry||geometry.width!==result.width||geometry.height!==result.height||!Array.isArray(geometry.bubbles))return false;
 return geometry.bubbles.some(b=>{try{return b.confidence>=.85&&b.verifiedWhite===false&&validBox(b.bbox,result)&&whiteMask(b).area<=.4&&coverage(b,result,region.bbox)>=.98;}catch{return false;}});
}
// Explicit opt-in fallback. Never changes OCR coordinates or automatic geometry gates.
function forceCandidate(r){return !originalPunctuation(r)&&r.mode==='tooltip'&&r.type==='text'&&!r.manual&&!r.displayOverride&&!r.truncated&&!r.ocrTruncated&&!r.automaticPunctuation&&r.fontStyle?.role!=='impact'&&!['EFFECT','LABEL','UNCERTAIN'].includes(r.textVerification?.role)&&!!r.text?.trim()&&!!r.translation?.trim();}
// Detector interaction metadata is only a spatial prior. Actual source pixels
// and the protected-neighbor mask must independently support every erased stroke.
async function forceInkMask(result,r,allowed,source,bubble,current=()=>true){
 const im=await image(source);if(!current()||im.width!==result.width||im.height!==result.height)return null;
 const b=allowed.bounds,w=b[2]-b[0],h=b[3]-b[1],size=w*h,c=document.createElement('canvas');c.width=w;c.height=h;
 const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,-b[0],-b[1]);const rgba=ctx.getImageData(0,0,w,h).data;c.width=c.height=0;
 let deadline=performance.now()+8;
 const yieldWork=async()=>{await new Promise(resolve=>setTimeout(resolve,0));deadline=performance.now()+8;return current();};
 const permit=new Uint8Array(size);for(let i=0;i<allowed.runs.length;i+=2)permit.fill(1,allowed.runs[i],allowed.runs[i]+allowed.runs[i+1]);
 if(bubble){
  let bg;try{bg=whiteMask(bubble);}catch{return null;}
  const bw=bubble.width,bh=bubble.height;
  for(let y=0;y<h;y++){
   for(let x=0;x<w;x++){
    const gx=Math.min(bw-1,Math.floor((b[0]+x+.5)*bw/result.width)),gy=Math.min(bh-1,Math.floor((b[1]+y+.5)*bh/result.height));
    if(!bg.bits[gy*bw+gx])permit[y*w+x]=0;
   }
   if((y&15)===15&&performance.now()>deadline&&!await yieldWork())return null;
  }
 }
 const m=r.hitMask;let grid;
 if(m){
  if(m.version!==1||m.kind!=='detector-text-region'||m.imageWidth!==result.width||m.imageHeight!==result.height||m.sourceText!==r.text||JSON.stringify(m.sourceBox)!==JSON.stringify(r.bbox)||!Number.isInteger(m.width)||!Number.isInteger(m.height)||m.width<3||m.height<3||m.width>512||m.height>512||!Array.isArray(m.runs)||m.runs.length%2)return null;
  grid=new Uint8Array(m.width*m.height);let end=0;
  for(let i=0;i<m.runs.length;i+=2){const start=m.runs[i],length=m.runs[i+1];if(!Number.isInteger(start)||!Number.isInteger(length)||start<end||length<1||start+length>grid.length||start%m.width+length>m.width)return null;grid.fill(1,start,start+length);end=start+length;}
 }
 const ink=new Uint8Array(size),dark=new Uint8Array(size);let whites=0,count=0;
 for(let y=0;y<h;y++){
  for(let x=0;x<w;x++){
   const n=y*w+x,j=n*4,lo=Math.min(rgba[j],rgba[j+1],rgba[j+2]),hi=Math.max(rgba[j],rgba[j+1],rgba[j+2]);
   if(lo>=230)whites++;if(hi>=190||hi-lo>50)continue;dark[n]=1;
   if(!permit[n])continue;
   if(grid){const gx=Math.min(m.width-1,Math.floor((b[0]+x+.5)*m.width/result.width)),gy=Math.min(m.height-1,Math.floor((b[1]+y+.5)*m.height/result.height));let near=false;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=gx+dx,yy=gy+dy;if(xx>=0&&xx<m.width&&yy>=0&&yy<m.height&&grid[yy*m.width+xx])near=true;}if(!near)continue;}
   ink[n]=1;count++;
  }
  if((y&15)===15&&performance.now()>deadline&&!await yieldWork())return null;
 }
 // Patterned, dark, colored or unsupported crops retain their original pixels.
 if(whites<size*.25||count<4||count>size*.7)return null;
 if(!grid){
  // Without a detector prior, accept only isolated ink components wholly inside
  // the source crop. Boundary-connected art is never authorized by a rectangle.
  const seen=new Uint8Array(size);let kept=0;
  for(let n=0;n<size;n++){
   if((n&4095)===4095&&performance.now()>deadline&&!await yieldWork())return null;
   if(!ink[n]||seen[n])continue;const q=[n];seen[n]=1;let edge=false;
   for(let at=0;at<q.length;at++){
    const k=q[at],x=k%w,y=Math.floor(k/w);edge||=x<2||y<2||x>=w-2||y>=h-2;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy,k=yy*w+xx;if(xx<0||yy<0||xx>=w||yy>=h||!ink[k]||seen[k])continue;seen[k]=1;q.push(k);}
    if((at&2047)===2047&&performance.now()>deadline&&!await yieldWork())return null;
   }
   if(edge||q.length<3)for(const k of q)ink[k]=0;else kept+=q.length;
  }
  if(kept<count*.98||kept<4)return null;
 }
 const selected=new Uint8Array(size),radius=Math.max(2,Math.min(4,Math.round(Math.min(result.width,result.height)/300)));
 for(let n=0;n<size;n++){
  if(ink[n]){const x=n%w,y=Math.floor(n/w);for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){const xx=x+dx,yy=y+dy,k=yy*w+xx;if(xx<0||yy<0||xx>=w||yy>=h||dx*dx+dy*dy>radius*radius||!permit[k]||dark[k]&&!ink[k])continue;selected[k]=1;}}
  if((n&4095)===4095&&performance.now()>deadline&&!await yieldWork())return null;
 }
 // A taller rectangle with the same width fits every layout the shorter one
 // can fit. Keep only that rectangle per width, then try largest areas first.
 // This preserves the largest-fitting-box rule without fitting fonts at every
 // histogram pop; equal-area candidates retain their original traversal order.
 const heights=new Uint32Array(w),rectangles=new Array(w+1);let order=0,layoutBox;
 for(let y=0;y<h;y++){
  for(let x=0;x<w;x++){const n=y*w+x,j=n*4;heights[x]=permit[n]&&(selected[n]||Math.min(rgba[j],rgba[j+1],rgba[j+2])>=230)?heights[x]+1:0;}
  const stack=[];for(let x=0;x<=w;x++){const value=x===w?0:heights[x];let start=x;
   while(stack.length&&stack[stack.length-1].height>value){const v=stack.pop(),width=x-v.start;start=v.start;
    if(width>=12&&v.height>=12){const candidateOrder=order++,prior=rectangles[width];if(!prior||v.height>prior.height)rectangles[width]={height:v.height,area:width*v.height,order:candidateOrder,box:[b[0]+v.start+2,b[1]+y-v.height+3,b[0]+x-2,b[1]+y-1]};}}
   if(value&&(!stack.length||stack[stack.length-1].height<value))stack.push({start,height:value});
  }
  if((y&15)===15&&performance.now()>deadline&&!await yieldWork())return null;
 }
 const measures=new Map(),wraps=new Map(),segments=new Map(),candidateRegion={...r,mode:'restore',layoutOverride:true,displayOverride:true};
 for(const candidate of rectangles.filter(Boolean).sort((a,b)=>b.area-a.area||a.order-b.order)){
  if(performance.now()>deadline&&!await yieldWork())return null;
  // Font caches are shared only across this crop's fitting attempts. Restore
  // the synchronous presentation's globals before yielding or returning.
  const previousMeasures=presentationMeasures,previousWraps=presentationWraps,previousSegments=presentationSegments;presentationMeasures=measures;presentationWraps=wraps;presentationSegments=segments;
  try{candidateRegion.box=candidate.box;if(textLayout(candidateRegion)){layoutBox=candidate.box;break;}}
  finally{presentationMeasures=previousMeasures;presentationWraps=previousWraps;presentationSegments=previousSegments;}
 }
 if(!layoutBox||!current())return null;
 let x0=w,y0=h,x1=0,y1=0;for(let n=0;n<size;n++){if(selected[n]){const x=n%w,y=Math.floor(n/w);x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);}if((n&16383)===16383&&performance.now()>deadline&&!await yieldWork())return null;}
 if(x1<=x0||y1<=y0)return null;const width=x1-x0,height=y1-y0,runs=[];let start=-1;
 for(let n=0;n<width*height;n++){const on=selected[(y0+Math.floor(n/width))*w+x0+n%width];if(on&&start<0)start=n;if(start>=0&&(!on||n===width*height-1)){runs.push(start,n-start+(on?1:0));start=-1;}if((n&16383)===16383&&performance.now()>deadline&&!await yieldWork())return null;}
 if(runs.length>200000)return null;
 return {width:result.width,height:result.height,bounds:[b[0]+x0,b[1]+y0,b[0]+x1,b[1]+y1],runs,layoutBox};
}
// A fallback for vertical captions with repeated, independently outlined glyphs.
// Keep connected illustration strokes and protect neighboring unsplit detections.
function captionGrid(region,result){
 const mask=region.hitMask;
 if(mask?.version!==1||mask.kind!=='detector-text-region'||mask.imageWidth!==result.width||mask.imageHeight!==result.height||mask.sourceText!==region.text||JSON.stringify(mask.sourceBox)!==JSON.stringify(region.bbox)||!Number.isInteger(mask.width)||!Number.isInteger(mask.height)||mask.width<3||mask.height<3||mask.width>512||mask.height>512||!Array.isArray(mask.runs)||mask.runs.length%2)return null;
 try{return whiteMask(mask);}catch{return null;}
}
function outlinedCaptionEvidence(r,result){
 if(!forceCandidate(r)||r.layoutOverride||r.panelCandidate||!validBox(r.bbox,result))return null;
 const [x,y,X,Y]=r.bbox,w=X-x,h=Y-y;
 const characters=[...r.text.replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,'')].length;
 if(characters<8||characters>64||h<w*1.45||w*h>Math.min(200000,result.width*result.height*.08)||w<25)return null;
 const grid=captionGrid(r,result);
 const duplicate=r.ocrDuplicateGeometry;
 const confirmedFragments=duplicate?.version===1&&duplicate.method==='ocr-duplicate-box-union'&&duplicate.sourceText===r.text&&
  JSON.stringify(duplicate.sourceBox)===JSON.stringify(r.bbox)&&Array.isArray(duplicate.fragments)&&duplicate.fragments.length>=2&&duplicate.fragments.length<=4&&
  duplicate.fragments.every(part=>part.type==='text'&&part.text?.length>=3&&r.text.includes(part.text)&&validBox(part.bbox,result)&&intersection(part.bbox,r.bbox)>=boxArea(part.bbox)*.95);
 if(!(grid&&r.detectorConfidence>=.8)&&!(confirmedFragments&&r.detectorConfidence>=.35))return null;
 return {characters,grid};
}
const outlinedRestoreAlgorithm='outlined-caption-v1';
function outlinedKey(r,result){
 const source=r.ocrDuplicateGeometry;
 const nearby=[r.bbox[0]-80,r.bbox[1]-80,r.bbox[2]+80,r.bbox[3]+80];
 const peers=[...result.regions,...(result.preservedRegions||[])].map(q=>[q.id,q.box,q.mode,q.type,q.manual===true,q.displayOverride===true,
  q.type==='effect'&&validBox(q.bbox,result)&&intersection(q.bbox,nearby)>0?q.hitMask||null:null]);
 return JSON.stringify([outlinedRestoreAlgorithm,forceKey(r,result),source||null,peers,r.translation,r.fontSize,font(24,r),r.textPaint,r.outlineChoice]);
}
async function outlineCaption(result,r,original,current){
 const evidence=outlinedCaptionEvidence(r,result);
 if(!evidence)return null;
 const im=await image(original);
 if(!current()||im.width!==result.width||im.height!==result.height)return null;
 const [left,top,right,bottom]=r.bbox,extent=Math.max(12,Math.min((bottom-top)/4,Math.sqrt(boxArea(r.bbox)/evidence.characters)));
 const margin=Math.max(4,Math.ceil(extent*.48));
 const x=Math.max(0,left-margin),y=Math.max(0,top-margin),w=Math.min(result.width,right+margin)-x,h=Math.min(result.height,bottom+margin)-y;
 const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,-x,-y);
 const rgba=ctx.getImageData(0,0,w,h).data;canvas.width=canvas.height=0;
 const bright=new Uint8Array(w*h),dark=new Uint8Array(w*h),soft=new Uint8Array(w*h),tone=new Uint8Array(w*h);
 for(let i=0;i<dark.length;i++){
  const j=i*4,lo=Math.min(rgba[j],rgba[j+1],rgba[j+2]),hi=Math.max(rgba[j],rgba[j+1],rgba[j+2]);
  dark[i]=hi<150&&hi-lo<35;soft[i]=hi<205&&hi-lo<35;bright[i]=lo>=220;tone[i]=lo>=160;
 }
 const crop=[x,y,x+w,y+h];
 const peers=[...result.regions,...(result.preservedRegions||[])].filter(q=>q.id!==r.id&&[q.bbox,q.box].some(box=>validBox(box,result)&&intersection(box,crop)>0));
 const maskedEffects=new Map(peers.filter(q=>q.type==='effect'&&q.mode==='tooltip'&&!q.manual&&!q.displayOverride).map(q=>[q,captionGrid(q,result)]).filter(([,mask])=>mask));
 const rectangular=peers.filter(q=>!maskedEffects.has(q)).flatMap(q=>[q.bbox,q.box]).filter(q=>validBox(q,result));
 const matches=(mask,n)=>mask.bits[Math.min(mask.height-1,Math.floor((y+Math.floor(n/w)+.5)*mask.height/result.height))*mask.width+Math.min(mask.width-1,Math.floor((x+n%w+.5)*mask.width/result.width))];
 const rectangularHit=n=>rectangular.some(b=>x+n%w>=b[0]&&x+n%w<b[2]&&y+Math.floor(n/w)>=b[1]&&y+Math.floor(n/w)<b[3]);
 const labels=new Uint32Array(w*h),boundary=new Uint8Array(w*h),componentMetrics=[],toneParts=[];
 let label=0,until=performance.now()+8;
 const breathe=async()=>{await new Promise(resolve=>setTimeout(resolve,0));until=performance.now()+8;return current();};
 for(let n=0;n<dark.length;n++){
  if((n&4095)===4095&&performance.now()>until&&!await breathe())return null;
  if(!dark[n]||labels[n])continue;
  const component=[n];labels[n]=++label;let x0=w,y0=h,x1=0,y1=0,protectedInk=false,owned=0;
  for(let index=0;index<component.length;index++){
   const p=component[index],px=p%w,py=Math.floor(p/w);
   x0=Math.min(x0,px);y0=Math.min(y0,py);x1=Math.max(x1,px+1);y1=Math.max(y1,py+1);
   protectedInk||=rectangularHit(p);
   if(evidence.grid&&matches(evidence.grid,p))owned++;
   for(let yy=Math.max(0,py-1);yy<=Math.min(h-1,py+1);yy++)for(let xx=Math.max(0,px-1);xx<=Math.min(w-1,px+1);xx++){
    const q=yy*w+xx;if(dark[q]&&!labels[q]){labels[q]=label;component.push(q);}
   }
   if((index&4095)===4095&&performance.now()>until&&!await breathe())return null;
  }
  if(!evidence.grid&&Math.max(x1-x0,y1-y0)>extent*2)for(const p of component)boundary[p]=1;
  if(protectedInk||x0===0||y0===0||x1===w||y1===h||Math.max(x1-x0,y1-y0)>extent*1.13||component.length<3||component.length>extent*extent*.43)continue;
  let rim=0,light=0,midtone=0;
  for(const p of component){
   const px=p%w,py=Math.floor(p/w);
   for(let yy=Math.max(0,py-2);yy<=Math.min(h-1,py+2);yy++)for(let xx=Math.max(0,px-2);xx<=Math.min(w-1,px+2);xx++){
    const q=yy*w+xx;if(labels[q]===label)continue;rim++;light+=bright[q];midtone+=tone[q];
   }
  }
  const halo=light/Math.max(1,rim),center=(x0+x1)/2;
  const ownership=owned/component.length;
  if(maskedEffects.size&&ownership<.3&&[...maskedEffects.values()].some(guard=>component.filter(p=>matches(guard,p)).length>component.length*.65))continue;
  if(!evidence.grid&&component.length>=5&&Math.max(x1-x0,y1-y0)<=extent*.32&&midtone>=rim*.68&&component.some(p=>Math.max(rgba[p*4],rgba[p*4+1],rgba[p*4+2])<100))toneParts.push({part:component,center,y0,y1});
  if(halo<.54||center+x<left-2||center+x>=right+2||(y0+y1)/2+y<top-2||(y0+y1)/2+y>=bottom+2)continue;
  componentMetrics.push({component,x0,y0,x1,y1,center,halo,owned:ownership});
 }
 const anchors=componentMetrics.filter(c=>c.component.length>=extent*extent*.047&&c.y1-c.y0>=extent*.36&&c.x1-c.x0>=extent*.3&&c.halo>=.55);
 if(anchors.length<Math.max(5,evidence.characters*.3))return null;
 if(evidence.grid&&anchors.filter(c=>c.owned>=.12).length<anchors.length*.65)return null;
 const columns=[];
 for(const anchor of anchors.sort((a,b)=>a.center-b.center)){
  const group=columns.at(-1);
  if(group&&anchor.center-group.at(-1).center<=extent*.37)group.push(anchor);
  else columns.push([anchor]);
 }
 const aligned=columns.filter(column=>column.length>=2&&Math.max(...column.map(c=>c.y0))-Math.min(...column.map(c=>c.y0))>=extent*.65)
  .map(column=>({x:column[Math.floor(column.length/2)].center,top:Math.min(...column.map(c=>c.y0)),bottom:Math.max(...column.map(c=>c.y1))}));
 if(aligned.length<2||aligned.length>5||aligned.length*2>anchors.length)return null;
 const ink=new Uint8Array(w*h);
 for(const c of componentMetrics){
  const column=aligned.find(col=>Math.abs(c.center-col.x)<=extent*.49&&c.y1>=col.top-extent*.35&&c.y0<=col.bottom+extent*2.6);
  const ruby=aligned.some(col=>c.center>col.x+extent*.44&&c.center<=col.x+extent*.83&&c.y1>=col.top-extent*.22&&c.y0<=col.bottom+extent*.45&&Math.max(c.x1-c.x0,c.y1-c.y0)<extent*.46&&c.halo>=.63);
  if((column||ruby)&&c.halo>=(c.component.length>=extent*extent*.047?.55:.61))for(const p of c.component)ink[p]=1;
 }
 // Small gray kana can disappear from the threshold used for the main glyphs.
 // Require a repeated, bright-edged run beside a confirmed main column before
 // granting the smaller fragments any pixels.
 const rubyPixels=new Uint8Array(w*h),seen=new Uint8Array(w*h);
 const rubyColumns=aligned.map(column=>({column,parts:[]}));
 for(let n=0;n<soft.length;n++){
  if((n&4095)===4095&&performance.now()>until&&!await breathe())return null;
  if(!soft[n]||seen[n])continue;
  const part=[n];seen[n]=1;let x0=w,y0=h,x1=0,y1=0,forbidden=false,cleared=0;
  for(let i=0;i<part.length;i++){
   const q=part[i],qx=q%w,qy=Math.floor(q/w);
   x0=Math.min(x0,qx);x1=Math.max(x1,qx+1);y0=Math.min(y0,qy);y1=Math.max(y1,qy+1);
   forbidden||=rectangularHit(q);cleared+=ink[q];
   for(let yy=Math.max(0,qy-1);yy<=Math.min(h-1,qy+1);yy++)for(let xx=Math.max(0,qx-1);xx<=Math.min(w-1,qx+1);xx++){
    const p=yy*w+xx;if(soft[p]&&!seen[p]){seen[p]=1;part.push(p);}
   }
   if((i&4095)===4095&&performance.now()>until&&!await breathe())return null;
  }
  if(forbidden||part.length<3||part.length>extent*extent*.13||cleared>part.length*.6||x0===0||y0===0||y1===h||x1===w||Math.max(x1-x0,y1-y0)>extent*.49)continue;
  const center=(x0+x1)/2;
  const owner=rubyColumns.find(({column:c})=>center>=c.x+extent*.22&&center<=c.x+extent*1.08&&y1>=c.top-extent*.3&&y0<=c.bottom+extent*.55);
  if(!owner)continue;
  let rim=0,lit=0;
  for(const q of part){
   const px=q%w,py=Math.floor(q/w);
   for(let yy=Math.max(0,py-2);yy<=Math.min(h-1,py+2);yy++)for(let xx=Math.max(0,px-2);xx<=Math.min(w-1,px+2);xx++){
    const p=yy*w+xx;if(!soft[p]){rim++;lit+=bright[p];}
   }
  }
  if(lit>=rim*.59)owner.parts.push({part,center,y0,y1});
 }
 for(const {column,parts} of rubyColumns){
  const groups=[];
  for(const part of parts.sort((a,b)=>a.y0-b.y0)){
   const tail=groups.at(-1);
   if(tail&&part.y0-tail.bottom<=extent*.55){tail.parts.push(part);tail.bottom=Math.max(tail.bottom,part.y1);}
   else groups.push({parts:[part],bottom:part.y1});
  }
  for(const g of groups){
   if(g.parts.length<3||g.bottom-g.parts[0].y0<extent*.49)continue;
   const middle=g.parts.map(p=>p.center).sort((a,b)=>a-b)[Math.floor(g.parts.length/2)];
   for(const p of parts)if(Math.abs(p.center-middle)<=extent*.32&&p.y1>=g.parts[0].y0-extent*.35&&p.y0<=g.bottom+extent)for(const q of p.part)rubyPixels[q]=ink[q]=1;
   for(const p of toneParts)if(p.center>=column.x+extent*.16&&Math.abs(p.center-middle)<=extent*.44&&p.y1>=g.parts[0].y0-extent*.28&&p.y0<=g.bottom+extent*.55)for(const q of p.part)rubyPixels[q]=ink[q]=1;
  }
 }
 const haloRadius=Math.max(2,Math.round((evidence.grid?3:5)*Math.min(result.width,result.height)/720));
 const pixels=new Uint8Array(w*h);let erased=0;
 for(let p=0;p<ink.length;p++){
  if((p&1023)===1023&&performance.now()>until&&!await breathe())return null;
  if(!ink[p])continue;
  const px=p%w,py=Math.floor(p/w),radius=rubyPixels[p]?Math.max(3,haloRadius):haloRadius;
  for(let yy=Math.max(0,py-radius);yy<=Math.min(h-1,py+radius);yy++)for(let xx=Math.max(0,px-radius);xx<=Math.min(w-1,px+radius);xx++){
   const q=yy*w+xx;
   if(pixels[q]||(xx-px)**2+(yy-py)**2>radius*radius||dark[q]&&!ink[q]||rectangularHit(q))continue;
   pixels[q]=1;erased++;
  }
 }
 if(erased<boxArea(r.bbox)*.05||erased>boxArea(r.bbox)*.69)return null;
 const hasNeighborInk=(bounds)=>{
  const q=[Math.max(0,Math.floor(bounds[0]-x)),Math.max(0,Math.floor(bounds[1]-y)),Math.min(w,Math.ceil(bounds[2]-x)),Math.min(h,Math.ceil(bounds[3]-y))];
  if(rectangular.some(b=>intersection(bounds,b)>0))return true;
  for(let yy=q[1];yy<q[3];yy++)for(let xx=q[0];xx<q[2];xx++){
   const n=yy*w+xx;if(boundary[n])return true;if(!dark[n]||ink[n])continue;
   for(const guard of maskedEffects.values())if(matches(guard,n))return true;
  }
  return false;
 };
 const row={...r,mode:'restore',layoutOverride:true,displayOverride:true,rotation:0};
 const extents=[r.bbox];
 for(const ratio of [.2,.35,.5])for(const edge of [0,2]){
  const b=[...r.bbox];b[edge]+=(edge===0?1:-1)*Math.round((right-left)*ratio);extents.push(b);
 }
 const candidates=[];
 for(const box of extents)for(let fontSize=Math.min(r.fontSize||32,36);fontSize>=8;fontSize--){
  if(!current()||performance.now()>until&&!await breathe())return null;
  const layout=textLayout(row,box,fontSize,fontSize);if(!layout)continue;
  let at=box[1]+(box[3]-box[1]-layout.height)/2;
  const border=Math.max(2,Math.ceil(outlineWidth(row,fontSize)/2+1));let safe=true;
  for(const m of layout.metrics){
   const px=(box[0]+box[2]+m.left-m.right)/2,py=at+(m.height-m.ascent-m.descent)/2+m.ascent;
   if(hasNeighborInk([px-m.left-border,py-m.ascent-border,px+m.right+border,py+m.descent+border])){safe=false;break;}
   at+=m.height;
  }
  if(safe){candidates.push({box,fontSize});break;}
 }
 const best=candidates.sort((a,b)=>b.fontSize-a.fontSize||boxArea(b.box)-boxArea(a.box))[0];
 if(!best)return null;
 let x0=w,y0=h,x1=0,y1=0;
 for(let n=0;n<pixels.length;n++)if(pixels[n]){const px=n%w,py=Math.floor(n/w);x0=Math.min(x0,px);y0=Math.min(y0,py);x1=Math.max(x1,px+1);y1=Math.max(y1,py+1);}
 const runs=[],width=x1-x0,height=y1-y0;
 for(let yy=y0;yy<y1;yy++){
  let start=-1;
  for(let xx=x0;xx<=x1;xx++){
   if(xx<x1&&pixels[yy*w+xx]){if(start<0)start=xx;}else if(start>=0){runs.push((yy-y0)*width+start-x0,xx-start);start=-1;}
  }
 }
 if(!runs.length||runs.length>200000)return null;
 return {algorithm:outlinedRestoreAlgorithm,key:outlinedKey(r,result),row:{...row,box:best.box,fontSize:best.fontSize},mask:{width:result.width,height:result.height,bounds:[x+x0,y+y0,x+x1,y+y1],runs}};
}

function forceKey(r,result){return JSON.stringify(['source-ink-v3',r.id,r.text,r.bbox,r.sourceInkBounds||null,r.hitMask||null,result.width,result.height,[...result.regions,...(result.preservedRegions||[])].map(q=>[q.id,q.bbox])]);}
function forcePlan(result,r){
 if(!forceCandidate(r)||!Array.isArray(r.bbox)||r.bbox.length!==4||!r.bbox.every(Number.isFinite))return null;
 const sourceBox=validBox(r.sourceInkBounds,result)?r.sourceInkBounds:r.bbox;
 const b=[Math.max(0,Math.floor(sourceBox[0])),Math.max(0,Math.floor(sourceBox[1])),Math.min(result.width,Math.ceil(sourceBox[2])),Math.min(result.height,Math.ceil(sourceBox[3]))],w=b[2]-b[0],h=b[3]-b[1];
 if(w<8||h<8||w*h>1000000)return null;
 const row={...r,box:b,mode:'restore',layoutOverride:true,displayOverride:true,rotation:0};
 if(!textLayout(row))return null;
 const rect=q=>[[q[0],q[1]],[q[2],q[1]],[q[2],q[3]],[q[0],q[3]]];
 const peers=[...result.regions,...(result.preservedRegions||[])].filter(q=>q.id!==r.id&&Array.isArray(q.bbox));
 const clips=peers.map(q=>rect(q.bbox));
 // Keep translated text out of other source/display areas as well as protecting erasure pixels.
 let boxes=[b];for(const peer of peers){for(const q of [peer.bbox,peer.box].filter(Array.isArray)){
  boxes=boxes.flatMap(a=>{if(a[2]<=q[0]||q[2]<=a[0]||a[3]<=q[1]||q[3]<=a[1])return [a];return [[a[0],a[1],Math.min(a[2],q[0]),a[3]],[Math.max(a[0],q[2]),a[1],a[2],a[3]],[a[0],a[1],a[2],Math.min(a[3],q[1])],[a[0],Math.max(a[1],q[3]),a[2],a[3]]].filter(v=>v[2]-v[0]>=8&&v[3]-v[1]>=8);}).sort((a,b)=>(b[2]-b[0])*(b[3]-b[1])-(a[2]-a[0])*(a[3]-a[1])).slice(0,32);
 }}
 const box=boxes.find(box=>textLayout({...row,box}));if(!box)return null;row.box=box;
 const paths=globalThis.MangaPolygon?.subtractPolygons([rect(b)],clips);if(!paths?.length)return null;
 const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.translate(-b[0],-b[1]);ctx.beginPath();for(const path of paths){ctx.moveTo(...path[0]);for(const v of path.slice(1))ctx.lineTo(...v);ctx.closePath();}ctx.fill();
 const pixels=ctx.getImageData(0,0,w,h).data,runs=[];let start=-1,count=0;
 for(let i=0;i<w*h;i++){const on=pixels[i*4+3]>=128;if(on){count++;if(start<0)start=i;}if(start>=0&&(!on||i===w*h-1)){runs.push(start,i-start+(on?1:0));start=-1;}}
 c.width=c.height=0;if(count<w*h*.5||runs.length>200000)return null;
 return {row,mask:{width:result.width,height:result.height,bounds:b,runs},key:forceKey(r,result)};
}
// Outside captions use their detected text extent for placement. The sparse
// erasure mask and its light-interior rectangle do not define text capacity.
function forcedTextBox(result,region,saved,geometry){
 if(!geometry||geometry.width!==result.width||geometry.height!==result.height||!Array.isArray(geometry.bubbles)||!validBox(region.bbox,result))return saved.box;
 // Even a partial balloon overlap retains the established interior constraint.
 if(geometry.bubbles.some(b=>!validBox(b.bbox,result)||intersection(b.bbox,region.bbox)>0))return saved.box;
 const plan=forcePlan(result,{...region,sourceInkBounds:undefined});
 return plan?.row.box||saved.box;
}
// Recognize small printed number grids, including tilted calendars. Require
// two parallel runs of three consecutive numbers with a consistent row step.
function printedNumberGrid(result,geometry){
 const skipped=new Set(),cells=[];
 const digits=s=>typeof s==='string'?s.normalize('NFKC').trim():'';
 const bubbles=geometry?.width===result.width&&geometry.height===result.height?geometry.bubbles||[]:[];
 for(const r of result.regions){
  if(r.type!=='text'||r.manual||r.textEdited||r.manualRecognition||r.layoutOverride||r.displayOverride||r.ocrTruncated||r.ocrUnreliable||!validBox(r.bbox,result))continue;
  const text=digits(r.text);
  if(!/^\d{1,2}$/.test(text)||text!==digits(r.translation))continue;
  const [l,t,right,bottom]=r.bbox,h=bottom-t;
  if(h>Math.min(result.width,result.height)*.04||right-l>h*2||bubbles.some(b=>validBox(b.bbox,result)&&intersection(b.bbox,r.bbox)>0))continue;
  cells.push({r,n:Number(text),x:(l+right)/2,y:(t+bottom)/2,h});
 }
 if(cells.length<6)return skipped;
 const rows=[];
 for(const a of cells){
  const right=cells.filter(b=>b.x>a.x&&b.x-a.x<=a.h*6&&Math.abs(b.y-a.y)<=(b.x-a.x)*.4&&Math.abs(b.h-a.h)<=a.h*.4&&Math.abs(b.n-a.n)===1);
  for(const b of right){
   const dx=b.x-a.x,dy=b.y-a.y;
   const c=cells.find(c=>c.n===2*b.n-a.n&&Math.abs(c.h-a.h)<=a.h*.4&&Math.hypot(c.x-b.x-dx,c.y-b.y-dy)<dx*.3);
   if(c)rows.push([a,b,c]);
  }
 }
 for(const row of rows)for(const other of rows){
  const a=row[0],b=other[0],dx=b.x-a.x,dy=b.y-a.y,step=b.n-a.n;
  if(dy<a.h||dy>a.h*7||Math.abs(dx)>dy*.5||Math.abs(step)<3)continue;
  if(!row.every((p,i)=>other[i].n-p.n===step&&Math.hypot(other[i].x-p.x-dx,other[i].y-p.y-dy)<a.h*.8))continue;
  for(const p of [...row,...other])skipped.add(p.r);
 }
 return skipped;
}
function forcePresentation(result,geometry){
 const grid=printedNumberGrid(result,geometry);
 return {...result,regions:result.regions.map(r=>{
 if(!forceCandidate(r)||grid.has(r))return r;
 const saved=result.forcedRestorations?.[r.id],outlined=saved?.algorithm===outlinedRestoreAlgorithm;
 if(!saved||saved.key!==(outlined?outlinedKey(r,result):forceKey(r,result)))return r;
 const b=outlined?saved.box:forcedTextBox(result,r,saved,geometry);
 if(!validBox(b,result))return r;
 if(outlined){
  if(!outlinedCaptionEvidence(r,result)||intersection(b,r.bbox)<boxArea(b)||!Number.isFinite(saved.fontSize)||saved.fontSize<8||saved.fontSize>36)return r;
 }else if([...result.regions,...(result.preservedRegions||[])].some(q=>q.id!==r.id&&[q.bbox,q.box].filter(Array.isArray).some(v=>intersection(b,v)>0)))return r;
 const row={...r,box:b,mode:'restore',layoutOverride:true,displayOverride:true,rotation:0};
 if(outlined)row.fontSize=saved.fontSize;
 if(!textLayout(row))return r;
 return {...row,manualRestoration:saved.ref,automaticForced:true};
})};}
async function forceRestore(result,job,request,current,progress,geometry){
 const saved={...(result.forcedRestorations||{})};let failed=0,source;
 if(!current())return null;
 const grid=printedNumberGrid(result,geometry);
 const candidates=result.regions.filter(r=>forceCandidate(r)&&!grid.has(r));
 if(candidates.length)await globalThis.MangaFonts?.ensure(result);
 for(const r of candidates){
  if(!current())return null;
  const existing=saved[r.id],outlined=existing?.algorithm===outlinedRestoreAlgorithm;
  if(existing?.key===(outlined?outlinedKey(r,result):forceKey(r,result))){
   if(outlined?!outlinedCaptionEvidence(r,result):!forcePlan(result,r)){failed++;continue;}
   try{
    const patch=await manualImage(existing.ref,result),b=existing.mask.bounds;
    if(patch.width!==b[2]-b[0]||patch.height!==b[3]-b[1])throw Error('복원 이미지 크기 불일치');
    continue;
   }catch{delete saved[r.id];}
  }
  await new Promise(resolve=>setTimeout(resolve,0));
  if(!current())return null;
  let plan=forcePlan(result,r);
  if(!plan&&!outlinedCaptionEvidence(r,result)){failed++;continue;}
  progress();
  try{
   source??=await request({type:'asset',id:job,name:'original.png'});
   if(!current())return null;
   const ink=plan&&await forceInkMask(result,r,plan.mask,source,sourceBubble(geometry,r),current);
   if(!current())return null;
   if(ink){
    plan.row.box=ink.layoutBox;delete ink.layoutBox;plan.mask=ink;
   }else plan=await outlineCaption(result,r,source,current);
   if(!current())return null;
   if(!plan){delete saved[r.id];failed++;continue;}
   const ref={...await request({type:'manualRestoration',id:job,mask:plan.mask}),job};
   if(!current())return null;
   checkedManual(ref,result);
   if(JSON.stringify(ref.mask.bounds)!==JSON.stringify(plan.mask.bounds)||JSON.stringify(ref.mask.runs)!==JSON.stringify(plan.mask.runs))throw Error('복원 영역 불일치');
   const patch=await manualImage(ref,result);
   if(!current())return null;
   if(patch.width!==plan.mask.bounds[2]-plan.mask.bounds[0]||patch.height!==plan.mask.bounds[3]-plan.mask.bounds[1])throw Error('복원 이미지 크기 불일치');
   saved[r.id]={key:plan.key,mask:plan.mask,box:plan.row.box,ref};
   if(plan.algorithm)saved[r.id]={...saved[r.id],algorithm:plan.algorithm,fontSize:plan.row.fontSize};
  }catch(error){if(/409|연결|fetch/i.test(error.message))throw error;failed++;}
 }
 return {saved,failed};
}
function sourceBubble(geometry,region){return geometry?.bubbles?.find(b=>b.confidence>=.65&&b.supports?.some(s=>s.type==='text'&&s.inside>=.98&&JSON.stringify(s.bbox)===JSON.stringify(region.bbox)));}
async function sourceWhiteBackground(result,region,geometry,original){
 if(region.type!=='text'||region.manual||!sourceBubble(geometry,region))return null;
 const resolved=resolvedDialogueDuplicates(result),r={...(resolved.regions.find(q=>q.id===region.id)||region),mode:'tooltip',displayOverride:false};
 const plan=forcePlan({...resolved,regions:resolved.regions.map(q=>q.id===r.id?r:q)},r);if(!plan)return null;
 const mask=await forceInkMask(resolved,r,plan.mask,original,sourceBubble(geometry,region));if(!mask)return null;
 const box=mask.layoutBox;delete mask.layoutBox;
 return {kind:'source-ink',version:1,mask,box,key:forceKey(r,resolved)};
}
function sourceWhitePresentation(result){return {...result,regions:result.regions.map(r=>{
 const bg=result.sourceWhites?.[r.id];if(!forceCandidate(r)||bg?.key!==forceKey(r,result)||!validBox(bg.box,result)||!textLayout({...r,box:bg.box}))return r;
 return {...r,mode:'white',box:bg.box,whiteBackground:bg,whiteScope:'bubble',layoutOverride:true,displayOverride:true,automaticForced:true,rotation:0};
})};}
const tinyBalloonDirections=Array.from({length:48},(_,i)=>[Math.cos(i*Math.PI/24),Math.sin(i*Math.PI/24)]);
const tinyBalloonBounds=([x,y,a,b])=>[x-a,y-b,x+a,y+b];
function tinyBalloonCandidate(r,result,closed=false){
 if(result.target!=='Korean'||r.type!=='effect'||r.mode!=='tooltip'||!confirmedPanel(r)||
    r.manual||r.manualRestoration||r.manualRecognition||r.layoutOverride||r.displayOverride||r.textEdited||
    r.ocrTruncated||r.ocrUnreliable||r.truncated||r.translationVerificationFailed||r.automaticPunctuation||r.textPaint||
    (r.outlineChoice&&r.outlineChoice!=='auto')||Number.isFinite(r.rotation)||
    !r.text?.trim()||!/[가-힣]/u.test(r.translation||'')||!validBox(r.bbox,result)||!validBox(r.box,result))return false;
 const [l,t,R,B]=r.bbox;
 if(closed){
  const limit=Math.min(220,Math.min(result.width,result.height)*.20);
  return R-l>=12&&B-t>=12&&(R-l>36||B-t>40)&&R-l<=limit&&B-t<=limit&&
   [...r.text.replace(/\s/gu,'')].length<=32&&[...r.translation.replace(/\s/gu,'')].length<=32;
 }
 return R-l>=12&&B-t>=12&&R-l<=36&&B-t<=40&&r.box.every((edge,i)=>edge===r.bbox[i]);
}
const tinyBalloonKey=(r,result)=>JSON.stringify([1,result.width,result.height,result.target,r.id,r.text,r.translation,r.bbox,r.box]);
const hasTinyBalloonGeometry=(r,result,geometry)=>geometry?.width===result.width&&geometry.height===result.height&&
 geometry.bubbles?.some(b=>b.confidence>=.65&&validBox(b.bbox,result)&&intersection(b.bbox,r.bbox)===boxArea(r.bbox)&&coverage(b,result,r.bbox)>=.98);
function tinyBalloonOccupied(region,result,bounds,interior){
 return [...result.regions,...(result.preservedRegions||[])].some(peer=>{
  if(peer===region||!(peer.text?.trim()||peer.translation?.trim()))return false;
  const otherInterior=peer.whiteBackground?.kind==='tiny-balloon-ink'&&peer.whiteBackground.interior;
  if(interior&&otherInterior)return pixelLayersOverlap(restorationPixelLayer(interior,result),restorationPixelLayer(otherInterior,result));
  const boxes=[peer.bbox];
  if(peer.restorationScope==='sound-effect'&&!peer.layoutOverride&&!peer.displayOverride){
   const mask=peer.restorationMask;
   if(restorationMaskOverlaps(mask,result,bounds))return true;
   const box=letteringBounds(peer);
   if(intersection(box,bounds)){
    const x=Math.floor(Math.max(box[0],bounds[0])),y=Math.floor(Math.max(box[1],bounds[1]));
    const w=Math.ceil(Math.min(box[2],bounds[2]))-x,h=Math.ceil(Math.min(box[3],bounds[3]))-y;
    const {data}=soundFootprint(peer,result).ink.read(x,y,w,h);
    for(let i=3;i<data.length;i+=4)if(data[i])return true;
   }
  }else{
   if(validBox(peer.box,result))boxes.push(letteringBounds(peer));
   if(peer.mode==='restore')boxes.push(peer.manualRestoration?.mask?.bounds||peer.restorationMask?.bounds);
  }
  if(peer.mode==='replace'&&!peer.manual&&validBox(peer.bbox,result)){
   const [l,t,r,b]=peer.bbox;boxes.push([l-3,t-3,r+3,b+3]);
  }
  if(peer.mode==='white'){
   const bg=peer.whiteBackground;
   if(bg?.kind==='tiny-balloon-ink')boxes.push(bg.interior?.bounds||tinyBalloonBounds(bg.ellipse));
   else if(bg?.kind==='source-ink')boxes.push(bg.mask?.bounds);
   else if(bg?.kind==='bubble')boxes.push(bg.bbox);
   else for(const box of [peer.box,peer.bbox].filter(b=>validBox(b,result)))boxes.push(letteringBounds({...peer,box:[box[0]-4,box[1]-4,box[2]+4,box[3]+4]}));
  }
  return boxes.some(box=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&
   (interior?restorationMaskOverlaps(interior,result,box):intersection(box,bounds)>0));
 });
}
function tinyBalloonRidge(tone,x,y,a,b,step){
 const quadrants=[0,0,0,0];let hits=0,firstGap=0,gap=0,longestGap=0,strength=0;
 for(let i=0;i<48;i+=step){
  const [u,v]=tinyBalloonDirections[i],nx=u/a,ny=v/b,scale=2.65/Math.hypot(nx,ny);
  const px=x+a*u,py=y+b*v,dx=nx*scale,dy=ny*scale;
  const dip=Math.min(tone(px-dx,py-dy),tone(px+dx,py+dy))-tone(px,py);
  if(dip>=18){hits++;quadrants[Math.floor(i/12)]++;strength+=Math.min(70,dip);gap=0;}
  else{gap++;longestGap=Math.max(longestGap,gap);if(!hits)firstGap++;}
 }
 return {hits,quadrants,gap:Math.max(longestGap,firstGap+gap),score:hits+strength/1500};
}
function fitTinyBalloon(tone,box){
 const [l,t,r,b]=box,w=(r-l)/2,h=(b-t)/2,cx=(l+r)/2,cy=(t+b)/2;
 function rank(list,ellipse,ridge,limit){
  if(list.length===limit&&ridge.score<=list.at(-1).score)return;
  list.push({ellipse,...ridge});list.sort((a,b)=>b.score-a.score);
  if(list.length>limit)list.pop();
 }
 const seeds=[];
 for(let dx=-6;dx<=6;dx+=2)for(let dy=-6;dy<=6;dy+=2)
 for(let da=-2;da<=4;da+=2)for(let db=-2;db<=4;db+=2){
  const ellipse=[cx+dx,cy+dy,w+da,h+db];
  rank(seeds,ellipse,tinyBalloonRidge(tone,...ellipse,2),12);
 }
 if(seeds[0].score<12)return null;
 const seen=new Set(),refined=[];let best=null;
 for(const step of [1,.5]){
  for(const {ellipse:[x,y,a,b]} of step===1?seeds:refined){
   for(const dx of [-step,0,step])for(const dy of [-step,0,step])
   for(const da of [-step,0,step])for(const db of [-step,0,step]){
    const ellipse=[x+dx,y+dy,a+da,b+db],key=ellipse.join(',');
    if(ellipse[2]>w+5||ellipse[3]>h+5||seen.has(key))continue;seen.add(key);
    const ridge=tinyBalloonRidge(tone,...ellipse,1);
    if(step===1)rank(refined,ellipse,ridge,8);
    if(ridge.hits>=36&&ridge.quadrants.every(n=>n>=6)&&ridge.gap<=8&&(!best||ridge.score>best.score))best={ellipse,...ridge};
   }
  }
 }
 return best;
}
// The sampled chords form an inscribed polygon. Keeping the entire pixel
// square (or glyph bounds) three pixels inside each chord preserves the rim.
const tinyBalloonEdges=new WeakMap();
function tinyBalloonContains(ellipse,left,top,right,bottom){
 let edges=tinyBalloonEdges.get(ellipse);
 if(!edges){
  const [x,y,a,b]=ellipse;
  edges=tinyBalloonDirections.map(([u,v],i)=>{
   const [U,V]=tinyBalloonDirections[(i+1)%48],dx=a*(U-u),dy=b*(V-v),length=Math.hypot(dx,dy);
   const nx=dy/length,ny=-dx/length;
   return [nx,ny,(x+a*u)*nx+(y+b*v)*ny-3];
  });
  tinyBalloonEdges.set(ellipse,edges);
 }
 return edges.every(([nx,ny,limit])=>nx*(nx>0?right:left)+ny*(ny>0?bottom:top)<=limit);
}
function tinyBalloonInk(result,r,ellipse,pixel){
 const [l,t,R,B]=r.bbox,bounds=[Math.ceil(l),Math.ceil(t),Math.floor(R),Math.floor(B)];
 const [left,top,right,bottom]=bounds,w=right-left,h=bottom-top;
 const tones=new Uint8Array(w*h),inside=new Uint8Array(w*h),paper=[];
 const [x0,y0,x1,y1]=tinyBalloonBounds(ellipse);
 let area=0,outside=0,outsideBright=0;
 for(let y=Math.floor(y0);y<y1;y++)for(let x=Math.floor(x0);x<x1;x++){
  if(!tinyBalloonContains(ellipse,x,y,x+1,y+1))continue;
  const [tone,neutral]=pixel(x,y);
  if(!Number.isFinite(tone))return null;
  area++;
  if(neutral&&tone>=235)paper.push(tone);
  if(x<left||x>=right||y<top||y>=bottom){
   if(tone<170)return null;
   outside++;if(neutral&&tone>=230)outsideBright++;
  }else{
   const i=(y-top)*w+x-left;inside[i]=1;tones[i]=tone;
  }
 }
 if(paper.length<area*.2||outsideBright<outside*.85)return null;
 paper.sort((a,b)=>a-b);
 const fill=paper[Math.floor(paper.length*.7)];
 if(!(fill>=240)||fill-paper[Math.floor(paper.length*.2)]>16)return null;
 const bits=new Uint8Array(w*h);let cores=0;
 for(let i=0;i<tones.length;i++){
  if(!inside[i]||tones[i]>fill-75)continue;
  cores++;
  const x=i%w,y=Math.floor(i/w);
  for(let yy=Math.max(0,y-1);yy<=Math.min(h-1,y+1);yy++)for(let xx=Math.max(0,x-1);xx<=Math.min(w-1,x+1);xx++){
   const at=yy*w+xx;if(inside[at]&&tones[at]<=fill-9)bits[at]=1;
  }
 }
 if(cores<8||cores>area*.55)return null;
 const runs=[];
 for(let i=0;i<bits.length;i++){
  if(!bits[i])continue;
  const start=i;while(bits[i+1])i++;
  runs.push(start,i-start+1);
 }
 return {fill,mask:{width:result.width,height:result.height,bounds,runs}};
}
function closedBalloonInk(result,r,left,top,width,height,tones,data){
 const count=width*height,paper=new Uint8Array(count),seen=new Uint8Array(count);
 const neutral=i=>{
  const k=i*4,a=data[k],b=data[k+1],c=data[k+2];
  return data[k+3]===255&&Math.max(a,b,c)-Math.min(a,b,c)<=12;
 };
 for(let i=0;i<count;i++)paper[i]=tones[i]>=210&&neutral(i);
 const edge=i=>i<width||i>=count-width||i%width===0||i%width===width-1;
 const neighbors=(i,visit)=>{
  if(i%width)visit(i-1);
  if(i%width<width-1)visit(i+1);
  if(i>=width)visit(i-width);
  if(i<count-width)visit(i+width);
 };
 const [l,t,R,B]=r.bbox.map((v,i)=>(i<2?Math.ceil(v):Math.floor(v))-(i%2?top:left));
 let component=[],bestOverlap=0;
 for(let y=t;y<B;y++)for(let x=l;x<R;x++){
  const seed=y*width+x;
  if(seen[seed]||!paper[seed])continue;
  const queue=[seed];seen[seed]=1;
  let open=false,overlap=0;
  for(let j=0;j<queue.length;j++){
   const i=queue[j],px=i%width,py=Math.floor(i/width);
   open||=edge(i);
   if(px>=l&&px<R&&py>=t&&py<B)overlap++;
   neighbors(i,k=>{if(paper[k]&&!seen[k]){seen[k]=1;queue.push(k);}});
  }
  if(!open&&overlap>bestOverlap){component=queue;bestOverlap=overlap;}
 }
 if(bestOverlap<(R-l)*(B-t)*.27)return null;

 // Flood the complement from the crop edge. Holes in the paper component
 // can contain glyphs, but any ink attached to the exterior stays protected.
 const exterior=new Uint8Array(count),queue=[];
 for(const i of component)exterior[i]=255;
 for(let i=0;i<count;i++)if(edge(i)){exterior[i]=1;queue.push(i);}
 for(let j=0;j<queue.length;j++)neighbors(queue[j],k=>{if(!exterior[k]){exterior[k]=1;queue.push(k);}});

 let x0=width,y0=height,x1=0,y1=0,rim=0,darkRim=0,area=0,pale=0,cores=0,stray=0,opaqueNeutral=0;
 const histogram=new Uint32Array(256),safe=new Uint8Array(count),ink=new Uint8Array(count);
 for(let i=0;i<count;i++){
  if(exterior[i]===1)continue;
  const x=i%width,y=Math.floor(i/width);
  x0=Math.min(x0,x);x1=Math.max(x1,x+1);y0=Math.min(y0,y);y1=Math.max(y1,y+1);
  area++;
  const isNeutral=neutral(i);
  if(isNeutral)opaqueNeutral++;
  if(isNeutral&&tones[i]>=235){pale++;histogram[Math.round(tones[i])]++;}
  neighbors(i,k=>{if(exterior[k]===1){rim++;if(tones[k]<195&&neutral(k))darkRim++;}});
  if(x<3||y<3||x+3>=width||y+3>=height)continue;
  let clear=true;
  for(let dy=-3;dy<=3&&clear;dy++)for(let dx=-3;dx<=3;dx++){
   if(exterior[i+dy*width+dx]===1){clear=false;break;}
  }
  if(clear)safe[i]=1;
  if(tones[i]>165)continue;
  if(x<l||x>=R||y<t||y>=B){stray++;continue;}
  if(!clear)return null;
  cores++;
 }
 if(rim<32||darkRim<rim*.75||pale<area*.64||opaqueNeutral<area*.985||
    cores<12||cores>area*.28||stray>Math.min(12,cores*.025)||
    x1-x0<(R-l)*.82||y1-y0<(B-t)*.82||area>(R-l)*(B-t)*3.4)return null;
 let fill=235,accumulated=histogram[fill];
 while(accumulated<pale*.7&&fill<255)accumulated+=histogram[++fill];
 if(fill<240)return null;
 for(let y=t;y<B;y++)for(let x=l;x<R;x++){
  const i=y*width+x;
  if(!safe[i]||tones[i]>165)continue;
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
   const k=i+dy*width+dx;
   if(safe[k]&&tones[k]<=fill-8&&x+dx>=l&&x+dx<R&&y+dy>=t&&y+dy<B)ink[k]=1;
  }
 }
 const encode=(bits,a,b,c,d)=>{
  const runs=[],stride=c-a;
  for(let y=b;y<d;y++)for(let x=a;x<c;x++){
   if(!bits[y*width+x])continue;
   const start=x;
   while(x+1<c&&bits[y*width+x+1])x++;
   runs.push((y-b)*stride+start-a,x-start+1);
  }
  return {width:result.width,height:result.height,bounds:[a+left,b+top,c+left,d+top],runs};
 };
 return {fill,interior:encode(safe,x0,y0,x1,y1),mask:encode(ink,l,t,R,B)};
}
async function sourceTinyBalloons(result,original){
 const candidates=result.regions.filter(r=>tinyBalloonCandidate(r,result)||tinyBalloonCandidate(r,result,true));
 if(!candidates.length)return {};
 const source=await image(original);
 if(source.width!==result.width||source.height!==result.height)return {};
 const proofs=Object.create(null),canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
 try{
  for(const r of candidates){
   await new Promise(resolve=>setTimeout(resolve,0));
   const [l,t,R,B]=r.bbox,closed=tinyBalloonCandidate(r,result,true);
   const pad=closed?Math.min(52,Math.max(24,Math.ceil(Math.max(R-l,B-t)*.32))):20;
   const left=Math.max(0,Math.floor(l)-pad),top=Math.max(0,Math.floor(t)-pad);
   const width=Math.min(result.width,Math.ceil(R)+pad)-left,height=Math.min(result.height,Math.ceil(B)+pad)-top;
   if(!closed&&(left!==Math.floor(l)-pad||top!==Math.floor(t)-pad||left+width!==Math.ceil(R)+pad||top+height!==Math.ceil(B)+pad))continue;
   canvas.width=width;canvas.height=height;ctx.drawImage(source,left,top,width,height,0,0,width,height);
   const {data}=ctx.getImageData(0,0,width,height),tones=new Float32Array(width*height);
   for(let i=0;i<tones.length;i++)tones[i]=.299*data[i*4]+.587*data[i*4+1]+.114*data[i*4+2];
   if(closed){
    const ink=closedBalloonInk(result,r,left,top,width,height,tones,data);
    if(ink&&!tinyBalloonOccupied(r,result,ink.interior.bounds,ink.interior))
     proofs[r.id]={kind:'tiny-balloon-ink',version:1,key:tinyBalloonKey(r,result),...ink};
    continue;
   }
   const tone=(px,py)=>{
    const x=px-left-.5,y=py-top-.5,ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy,i=iy*width+ix;
    return (tones[i]*(1-u)+tones[i+1]*u)*(1-v)+(tones[i+width]*(1-u)+tones[i+width+1]*u)*v;
   };
   // An unrelated high-contrast arc can pass near an OCR box. Check its
   // enclosed paper and ownership independently before authorizing erasure.
   const fit=fitTinyBalloon(tone,r.bbox);
   if(!fit||tinyBalloonOccupied(r,result,tinyBalloonBounds(fit.ellipse)))continue;
   const ink=tinyBalloonInk(result,r,fit.ellipse,(x,y)=>{
    const i=(y-top)*width+x-left,k=i*4;
    return [data[k+3]===255?Math.round(tones[i]):NaN,Math.max(data[k],data[k+1],data[k+2])-Math.min(data[k],data[k+1],data[k+2])<=12];
   });
   if(!ink)continue;
   const {ellipse,hits,quadrants,gap}=fit;
   proofs[r.id]={kind:'tiny-balloon-ink',version:1,key:tinyBalloonKey(r,result),ellipse,hits,quadrants,gap,...ink};
  }
 }finally{canvas.width=canvas.height=0;}
 return proofs;
}
function tinyBalloonFits(region,layout,ellipse){
 if(!Array.isArray(ellipse)||ellipse.length!==4||!ellipse.every(Number.isFinite)||ellipse[2]<=3||ellipse[3]<=3)return false;
 const [l,t,r,b]=region.box,cx=(l+r)/2;
 let y=(t+b-layout.height)/2;
 for(const m of layout.metrics){
  const top=y+(m.height-m.ascent-m.descent)/2;
  const halfWidth=(m.left+m.right)/2;
  if(!tinyBalloonContains(ellipse,cx-halfWidth-.5,top-.5,cx+halfWidth+.5,top+m.ascent+m.descent+.5))return false;
  y+=m.height;
 }
 return true;
}
function tinyBalloonProofFits(region,layout,bg){
 if(!bg.interior)return tinyBalloonFits(region,layout,bg.ellipse);
 if(globalThis.MangaRotation?.angle(region))return false;
 const decoded=restorationMasks.get(bg.interior);
 if(!decoded)return false;
 const [left,top,right,bottom]=bg.interior.bounds;
 const [l,t,r,b]=region.box,cx=(l+r)/2;
 let y=(t+b-layout.height)/2;
 for(const m of layout.metrics){
  const inkTop=y+(m.height-m.ascent-m.descent)/2,halfWidth=(m.left+m.right)/2;
  const x0=Math.floor(cx-halfWidth-.5),x1=Math.ceil(cx+halfWidth+.5);
  const y0=Math.floor(inkTop-.5),y1=Math.ceil(inkTop+m.ascent+m.descent+.5);
  if(x0<left||x1>right||y0<top||y1>bottom)return false;
  for(let py=y0;py<y1;py++)for(let px=x0;px<x1;px++)
   if(!decoded.bits[(py-top)*decoded.width+px-left])return false;
  y+=m.height;
 }
 return true;
}
function tinyBalloonPresentation(result,geometry,allowEllipse){
 if(!result.sourceTinyBalloons)return result;
 const regions=[...result.regions],shown={...result,regions};
 for(let i=0;i<regions.length;i++){
  const r=regions[i],bg=result.sourceTinyBalloons[r.id];
  if(bg?.kind!=='tiny-balloon-ink'||bg.version!==1||!tinyBalloonCandidate(r,result,!!bg.interior)||bg.key!==tinyBalloonKey(r,result))continue;
  const {ellipse,interior,mask}=bg;
  if(!interior&&!allowEllipse)continue;
  let bounds;
  if(interior){
   bounds=interior.bounds;
   if(!validBox(bounds,result)||!intersection(bounds,r.bbox)||!interior.runs?.length||
      bounds[2]-bounds[0]>Math.ceil(r.bbox[2]-r.bbox[0])+105||
      bounds[3]-bounds[1]>Math.ceil(r.bbox[3]-r.bbox[1])+105)continue;
  }else{
   if(!Array.isArray(ellipse)||ellipse.length!==4||!ellipse.every(Number.isFinite)||ellipse[2]<=3||ellipse[3]<=3)continue;
   bounds=tinyBalloonBounds(ellipse);
   if(!validBox(bounds,result)||!Array.isArray(bg.quadrants)||bg.quadrants.length!==4||bg.quadrants.some(n=>!Number.isInteger(n)||n<6||n>12)||
      bg.hits<36||bg.hits!==bg.quadrants.reduce((sum,n)=>sum+n,0)||!Number.isInteger(bg.gap)||bg.gap<0||bg.gap>8)continue;
  }
  if(!Number.isInteger(bg.fill)||bg.fill<240||bg.fill>255||
     hasTinyBalloonGeometry(r,result,geometry)||tinyBalloonOccupied(r,shown,bounds,interior))continue;
  if(!validBox(mask?.bounds,result)||intersection(mask.bounds,r.bbox)!==boxArea(mask.bounds)||!mask.runs?.length)continue;
  try{
   restorationMaskCanvas(mask,result);
   if(interior)restorationMaskCanvas(interior,result);
  }catch{continue;}
  const {bits,width}=restorationMasks.get(mask),[left,top]=mask.bounds;
  const contains=interior?(x,y)=>{
   const [l,t,r,b]=bounds;
   return x>=l&&x<r&&y>=t&&y<b&&restorationMasks.get(interior).bits[(y-t)*(r-l)+x-l];
  }:(x,y)=>tinyBalloonContains(ellipse,x,y,x+1,y+1);
  if(bits.some((on,p)=>on&&!contains(left+p%width,top+Math.floor(p/width))))continue;
  const [l,t,R,B]=bounds,[x,y,a,b]=ellipse||[(l+R)/2,(t+B)/2,(R-l)/2,(B-t)/2];
  const maximum=Math.max(8,Math.min(32,Math.floor(r.fontSize||24)));
  let best;
  // The layout box can span the ellipse, but each measured glyph line must
  // clear the inset. Narrow boxes let short vertical captions wrap naturally.
  const centers=interior?[[x,y],[(r.bbox[0]+r.bbox[2])/2,(r.bbox[1]+r.bbox[3])/2],[x,y-b*.25],[x,y+b*.25]]:[[x,y]];
  layoutSearch: for(const [cx,cy] of centers)for(let halfWidth=Math.floor(a);halfWidth>=6;halfWidth-=interior?2:1){
   const halfHeight=Math.min(cy-t,B-cy);
   const box=[cx-halfWidth,cy-halfHeight,cx+halfWidth,cy+halfHeight];
   const row={...r,box,mode:'white',whiteScope:'bubble',whiteBackground:bg,automaticLayout:true,automaticRestoration:true};
   for(let size=maximum;size>=(best?.layout.fontSize||8);size--){
    row.fontSize=size;
    const layout=textLayout(row,box,size,size);
    if(!layout||!tinyBalloonProofFits(row,layout,bg))continue;
    if(!best||layout.fontSize>best.layout.fontSize||layout.breaks<best.layout.breaks)best={row:{...row},layout};
    if(interior&&size===maximum&&!layout.breaks)break layoutSearch;
    break;
   }
  }
  if(best)regions[i]=best.row;
 }
 return shown;
}
// Compare the compressed detector masks directly, without allocating page bitmaps.
function sharedGlyphs(a,b,result){
 for(const r of [a,b]){
  const m=r.hitMask;
  if(m?.kind!=='detector-text-region'||m.version!==1||m.sourceText!==r.text||m.imageWidth!==result.width||m.imageHeight!==result.height||
     !r.bbox.every((v,i)=>v===m.sourceBox?.[i])||![m.width,m.height].every(n=>Number.isInteger(n)&&n>0&&n<=512)||
     !Array.isArray(m.runs)||m.runs.length%2||m.runs.length>2*m.width*m.height)return false;
  let end=0,count=0;
  for(let i=0;i<m.runs.length;i+=2){
   const start=m.runs[i],n=m.runs[i+1];
   if(!Number.isInteger(start)||!Number.isInteger(n)||start<end||n<1||start+n>m.width*m.height)return false;
   end=start+n;count+=n;
  }
  if(count<8||count!==m.pixels)return false;
 }
 if(a.hitMask.width!==b.hitMask.width||a.hitMask.height!==b.hitMask.height)return false;
 const x=a.hitMask.runs,y=b.hitMask.runs;
 let shared=0;
 for(let i=0,j=0;i<x.length&&j<y.length;){
  const xe=x[i]+x[i+1],ye=y[j]+y[j+1];
  shared+=Math.max(0,Math.min(xe,ye)-Math.max(x[i],y[j]));
  if(xe<=ye)i+=2;else j+=2;
 }
 return shared>=a.hitMask.pixels*.9;
}
function nestedDialogue(result,drop){
 const rows=result.regions.filter(r=>r.type==='text'&&r.mode==='replace'&&r.hitMask&&!r.manual&&!r.textEdited&&!r.manualRecognition&&!r.nameEdit&&
  !r.layoutOverride&&!r.displayOverride&&!r.ocrTruncated&&!r.ocrUnreliable&&!r.truncated&&r.fontStyle?.role!=='impact'&&validBox(r.bbox,result));
 const clean=s=>(s||'').normalize('NFKC').replace(/[\s\p{P}]/gu,'');
 const pairs=[];
 for(const part of rows)for(const full of rows){
  const area=boxArea(part.bbox);
  if(part===full||boxArea(full.bbox)<area*1.2||intersection(part.bbox,full.bbox)<area*.95)continue;
  const a=clean(part.text),b=clean(full.text);
  if(a.length<4||a.length>=b.length||b.length>256||!sharedGlyphs(part,full,result))continue;
  // Allow inserted glyphs from an adjacent column and one misread character.
  const date=/年.*月.*日/u.test(a)&&/年.*月.*日/u.test(b);
  const normalize=s=>date?s.replace(/[0-9一二三四五六七八九十〇]/gu,''):s;
  const short=normalize(a),long=normalize(b);
  let cursor=0,miss=0;
  for(const ch of short){
   const at=long.indexOf(ch,cursor);
   if(at<0)miss++;else cursor=at+ch.length;
  }
  if(short.length>=4&&miss<=Math.floor(short.length/6))pairs.push({part,full,date});
 }
 // Keep the saved regions editable. Suppress only a confirmed display duplicate.
 for(const {part,full,date} of pairs){
  const a=clean(part.translation),b=clean(full.translation);
  if(a.length<4||b.length<=a.length||!direct(full))continue;
  if(b.includes(a)){
   // A numeric suffix alone must not turn e.g. room 12 into room 312.
   const at=b.indexOf(a);
   if(!(/\d/.test(a[0])&&/\d/.test(b[at-1]))&&!(/\d/.test(a.at(-1))&&/\d/.test(b[at+a.length])))drop.add(part.id);
   continue;
  }
  if(date&&[a,b].every(s=>/[0-9]+년[0-9]+월[0-9]+일/u.test(s))){
   const normalize=s=>s.replace(/[0-9]+년[0-9]+월[0-9]+일/u,'');
   if(normalize(a).length>=5&&normalize(b).includes(normalize(a)))drop.add(part.id);
  }
 }
}

// Retry only undersized automatic dialogue. Keep the original erasure mask;
// use the validated bubble interior exclusively for lettering.
function retrySmallDialogue(source,shown,geometry){
 if(!geometry?.bubbles?.length||geometry.width!==source.width||geometry.height!==source.height)return shown;
 const threshold=Math.round(source.width*14/720);
 const retry=new Set();
 for(let i=0;i<shown.regions.length;i++){
  const r=shown.regions[i],s=source.regions[i];
  if(!s||r.id!==s.id||s.type!=='text'||s.manual||s.textEdited||s.manualRecognition||s.layoutOverride||s.displayOverride||
     s.fontStyle?.role==='impact'||!whiteCandidate(s)||!['white','restore','replace'].includes(r.mode)||!(textLayout(r)?.fontSize<threshold))continue;
  retry.add(s);
 }
 if(!retry.size)return shown;
 const candidates=bubblePresentation(source,'white',geometry,retry);
 const regions=shown.regions.slice();
 for(let i=0;i<regions.length;i++){
  const r=regions[i],next=candidates.regions[i];
  if(!retry.has(source.regions[i])||next.whiteBackground?.kind!=='bubble'||!direct(next))continue;
  const improved={...r,box:next.box,fontSize:next.fontSize,automaticFontMaximum:next.automaticFontMaximum,automaticLayout:true};
  if(!(textLayout(improved)?.fontSize>textLayout(r).fontSize))continue;
  if(regions.some((peer,j)=>i!==j&&validBox(peer.box,shown)&&intersection(peer.box,next.box)>0))continue;
  regions[i]=improved;
 }
 return {...shown,regions};
}
function resolvedDialogueDuplicates(result){
 const rows=result.regions,drop=new Set(),unions=new Map(),norm=s=>typeof s==='string'?s.normalize('NFKC').replace(/\s+/gu,''):'';
 nestedDialogue(result,drop);
 for(const e of rows){if(e.type!=='effect'||e.manual||e.displayOverride||!(e.detectorConfidence<.35))continue;
  const text=norm(e.text);if([...text].length<3)continue;
  for(const r of rows){if(r.type!=='text'||r.manual||r.displayOverride||r.ocrTruncated||r.truncated||norm(r.text)!==text||!(r.detectorConfidence>=.4&&r.detectorConfidence>e.detectorConfidence+.1)||!['dialogue','narration','shout'].includes(r.fontStyle?.role))continue;
   if(![r.bbox,e.bbox].every(b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)))continue;
   const rect=b=>[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]],o=globalThis.MangaPolygon?.polygonOverlap(rect(r.bbox),rect(e.bbox));
   const ra=(r.bbox[2]-r.bbox[0])*(r.bbox[3]-r.bbox[1]),ea=(e.bbox[2]-e.bbox[0])*(e.bbox[3]-e.bbox[1]);
   if(o&&o.intersectionArea/Math.min(ra,ea)>=.9&&o.intersectionArea/Math.max(ra,ea)>=.75){drop.add(e.id);const b=unions.get(r.id)||r.bbox;unions.set(r.id,[Math.min(b[0],e.bbox[0]),Math.min(b[1],e.bbox[1]),Math.max(b[2],e.bbox[2]),Math.max(b[3],e.bbox[3])]);break;}
  }
 }
 return drop.size?{...result,regions:rows.filter(r=>!drop.has(r.id)).map(r=>unions.has(r.id)?{...r,sourceInkBounds:unions.get(r.id)}:r)}:result;
}
function presentation(result,mode,geometry,outsideMode='tooltip',restoration,lightweight=result._fontLight===true,force=false,sounds=true){
 result=prepare(resolvedDialogueDuplicates(result));
 if(globalThis.MangaFonts)result=MangaFonts.decorate(result,lightweight);
 const previousMeasures=presentationMeasures,previousWraps=presentationWraps,previousSegments=presentationSegments;presentationMeasures=new Map();presentationWraps=new Map();presentationSegments=new Map();
 try{
 const shown=bubblePresentation(result,mode,geometry);
 let displayed=outsideMode==='restore'?restorationPresentation(shown,geometry,restoration,sounds&&!lightweight):outsideMode==='white'?outsidePresentation(shown,geometry):shown;
 if(!lightweight&&outsideMode!=='restore'&&shown.regions.some(r=>bubbleRestorationCandidate(r,shown,geometry))){
  const restored=restorationPresentation(shown,geometry,restoration);
  displayed={...displayed,regions:displayed.regions.map((r,i)=>r.mode==='tooltip'&&bubbleRestorationCandidate(shown.regions[i],shown,geometry)&&restored.regions[i].mode==='restore'?restored.regions[i]:r)};
 }
 if(mode==='white'&&!lightweight)displayed=sourceWhitePresentation(displayed);
 if(force&&!lightweight)displayed=forcePresentation(displayed,geometry);
 displayed={...displayed,regions:displayed.regions.map((r,i)=>({...r,_sourceColor:result.regions[i]?._sourceColor||result.regions[i]?.color}))};
 const hasSounds=displayed.regions.some(r=>r.restorationScope==='sound-effect');
 if(!lightweight)displayed=retrySmallDialogue(result,displayed,geometry);
 if(hasSounds&&globalThis.MangaFonts)displayed=MangaFonts.decorate(displayed,lightweight);
 if(globalThis.MangaRotation)displayed=MangaRotation.apply(displayed,textLayout,lightweight);
 const restoreSmallBalloons=!lightweight&&(outsideMode==='restore'||mode==='white');
 const withTinyBalloons=value=>restoreSmallBalloons?tinyBalloonPresentation(value,geometry,sounds&&outsideMode==='restore'):value;
 if(!hasSounds)return withTinyBalloons(displayed);
 const fixed=displayed.regions.filter(r=>direct(r)&&r.restorationScope!=='sound-effect').map(letteringBounds);
 const accepted=displayed.regions.filter(r=>r.restorationScope==='sound-effect'&&(r.layoutOverride||r.displayOverride)).map(r=>soundFootprint(r,displayed));
 const placed={...displayed,regions:displayed.regions.map((r,i)=>{
  if(r.restorationScope!=='sound-effect'||r.layoutOverride||r.displayOverride)return r;
  const bounds=letteringBounds(r);
  const obstacles=fixed.filter(box=>intersection(box,bounds)||intersection(box,r.restorationMask.bounds));
  const fit=(letteringObstacles=[])=>{
   if(!obstacles.length&&!letteringObstacles.length)return r;
   if(globalThis.MangaRotation?.angle(r))return null;
   const guards=[...shown.regions,...(shown.preservedRegions||[])].filter(peer=>peer.id!==r.id&&!coveredSound(r.restorationMask,peer)&&peer.mode==='tooltip'&&validBox(peer.bbox,result)&&intersection(peer.bbox,r.box)&&captionGrid(peer,result)).map(peer=>peer.hitMask);
   return fitSoundLayout(r,result,guards,obstacles,letteringObstacles);
  };
  let candidate=fit();
  if(!candidate)return shown.regions[i];
  let footprint=soundFootprint(candidate,result);
  const conflicts=accepted.filter(other=>soundFootprintsOverlap(footprint,other));
  if(conflicts.length){
   candidate=fit(conflicts.flatMap(other=>[other.ink.bounds,other.mask.bounds]));
   if(!candidate)return shown.regions[i];
   footprint=soundFootprint(candidate,result);
   if(accepted.some(other=>soundFootprintsOverlap(footprint,other)))return shown.regions[i];
  }
  accepted.push(footprint);
  return candidate;
 })};
 return withTinyBalloons(alignSoundLettering(placed,shown));
 }finally{presentationMeasures=previousMeasures;presentationWraps=previousWraps;presentationSegments=previousSegments;}
}
function editedBase(result,base){
 const clean={...result};delete clean._fontLight;delete clean._rotationPrepared;
 return {...clean,regions:result.regions.map(region=>{
  const restored={...region};delete restored._sourceColor;delete restored._paintStyle;delete restored._pageFontDefaults;delete restored._fontId;delete restored._fontLight;delete restored._rotation;delete restored.automaticRotation;
  const prior=base?.regions.find(candidate=>candidate.id===region.id);
  if(region.automaticForced&&prior){for(const k of ["mode","manualRestoration","whiteBackground","whiteScope","layoutOverride","displayOverride","box","rotation"])if(Object.hasOwn(prior,k))restored[k]=prior[k];else delete restored[k];delete restored.automaticForced;}
  if(!prior)return restored;
  if(!region.textEdited&&region.restorationScope==='sound-effect'&&region.translation===region.restorationMask?.translation)restored.translation=prior.translation;
  if(region.text!==prior.text||restored.translation!==prior.translation)restored.textEdited=true;
  const automaticBalloon=region.whiteBackground?.kind==='tiny-balloon-ink';
  const keys=region.displayOverride?[]:['mode','whiteScope','whiteBackground','displayOverride','restorationMask'];
  if(automaticBalloon&&region.displayOverride){
   keys.push('whiteScope','whiteBackground');
   if(region.mode==='white')keys.push('mode');
  }
  if(!region.layoutOverride)keys.push('box','fontSize','color');
  for(const key of keys){
   if(Object.hasOwn(prior,key))restored[key]=prior[key];else delete restored[key];
  }
  delete restored.automaticFontMaximum;delete restored.automaticPunctuation;delete restored.automaticGroup;delete restored.automaticLayout;delete restored.automaticOutside;delete restored.automaticRestoration;delete restored.restorationScope;
  return restored;
 })};
}
function paintWhite(context,result,region){
 if(region.mode!=='white'||!region.translation?.trim()||!direct(region))return;
 if(['source-ink','tiny-balloon-ink'].includes(region.whiteBackground?.kind)){
  const bg=region.whiteBackground;
  if(bg.version!==1)return;
  const mask=restorationMaskCanvas(bg.mask,result),layer=document.createElement('canvas');
  layer.width=mask.width;layer.height=mask.height;
  const c=layer.getContext('2d');c.drawImage(mask,0,0);c.globalCompositeOperation='source-in';
  c.fillStyle=bg.kind==='tiny-balloon-ink'?`rgb(${bg.fill},${bg.fill},${bg.fill})`:'#fff';
  c.fillRect(0,0,layer.width,layer.height);
  context.drawImage(layer,...bg.mask.bounds.slice(0,2));layer.width=layer.height=0;
  return;
 }
 if(region.whiteBackground?.kind==='bubble'){
  const mask=paintedWhiteMask(region.whiteBackground);
  context.drawImage(mask.smooth,0,0,result.width,result.height);return;
 }
 context.fillStyle='#fff';
 if(globalThis.MangaRotation&&globalThis.MangaPolygon?.subtractPolygons){
  const padded=b=>[b[0]-4,b[1]-4,b[2]+4,b[3]+4];
  const polygons=[MangaRotation.corners(padded(region.box),MangaRotation.angle(region))];
  if(!region.manual)polygons.push(MangaRotation.corners(padded(region.bbox)));
  const clips=[...result.regions,...(result.preservedRegions||[])].filter(r=>r!==region&&(r.text?.trim()||r.translation?.trim())).flatMap(r=>[r.bbox,r.box].filter(Array.isArray).map(b=>MangaRotation.corners(b,b===r.box?MangaRotation.angle(r):0)));
  const paths=MangaPolygon.subtractPolygons(polygons,clips);
  if(paths){context.beginPath();for(const p of paths){context.moveTo(...p[0]);for(const v of p.slice(1))context.lineTo(...v);context.closePath();}context.fill();return;}
  // Fail closed if a protected white patch cannot be computed.
  if(clips.length)return;
 }
 for(const box of region.manual?[region.box]:[region.bbox,region.box]){
  const left=Math.max(0,box[0]-4),top=Math.max(0,box[1]-4),right=Math.min(result.width,box[2]+4),bottom=Math.min(result.height,box[3]+4);
  if(right>left&&bottom>top)context.fillRect(left,top,right-left,bottom-top);
 }
}
function drawRegion(ctx,r,paintedStyles){
 if(!direct(r)||!r.translation)return;
 const [x1,y1,x2,y2]=r.box, w=x2-x1,h=y2-y1;
 const layout=textLayout(r);if(!layout)return;
 const size=layout.fontSize,lines=layout.lines;ctx.font=font(size,r);
 ctx.save();
 const rotation=globalThis.MangaRotation?.angle(r)||0;if(rotation){const cx=(x1+x2)/2,cy=(y1+y2)/2;ctx.translate(cx,cy);ctx.rotate(rotation*Math.PI/180);ctx.translate(-cx,-cy);}
 ctx.beginPath();ctx.rect(x1,y1,w,h);ctx.clip();

 const paint=r._paintStyle||resolvePaint(r,null,r._fontLight);
 const lineWidth=paint.stroke?outlineWidth(r,size):0;
 ctx.fillStyle=paint.fill;ctx.textAlign='left';ctx.textBaseline='alphabetic';
 if(lineWidth){ctx.strokeStyle=paint.stroke;ctx.lineWidth=lineWidth;ctx.lineJoin='round';}
 let top=y1+(h-layout.height)/2;
 lines.forEach((line,index)=>{
  const metric=layout.metrics[index],x=(x1+x2+metric.left-metric.right)/2,y=top+(metric.height-metric.ascent-metric.descent)/2+metric.ascent;
  if(lineWidth)ctx.strokeText(line,x,y);
  ctx.fillText(line,x,y);top+=metric.height;
 });
 ctx.restore();
 if(paintedStyles)paintedStyles.set(r.id,{fill:paint.fill,stroke:lineWidth?paint.stroke:null,width:lineWidth/2});
}
function explicitTextEdit(r){
 return r.manual||r.manualRecognition||r.textEdited||(!r.automaticForced&&(r.displayOverride||r.layoutOverride));
}
function originalPunctuation(r){
 return !explicitTextEdit(r)&&typeof r.text==='string'&&r.text.trim()!==''&&/^[\p{P}\p{Variation_Selector}\s⋯～♡♥♩♪♫♬]+$/u.test(r.text);
}
function prepare(result){
 const edited=result.regions.map(editedSound);
 if(edited.some((r,i)=>r!==result.regions[i]))result={...result,regions:edited};
 if(!result.regions.some(originalPunctuation))return result;
 const regions=[],preservedRegions=[...(result.preservedRegions||[])];
 for(const r of result.regions){
  if(originalPunctuation(r)){
   const {id,type,text,bbox,hitMask}=r;
   preservedRegions.push({id,type,text,bbox,hitMask,sourcePunctuation:true});
  }else regions.push(r);
 }
 return {...result,regions,preservedRegions};
}
// Keep automatic erasure and lettering out of retained source glyphs even
// when a neighbouring replacement uses a padded cleanup rectangle.
function punctuationProtection(ctx,result){
 const paths=[];
 for(const r of result.preservedRegions||[]){
  if(!r.sourcePunctuation||!validBox(r.bbox,result))continue;
  const path=new Path2D();path.rect(0,0,result.width,result.height);
  const [x,y,right,bottom]=r.bbox;
  if(globalThis.MangaPolygon?.validRegionMask(r,result)){
   const mask=r.hitMask,sx=result.width/mask.width,sy=result.height/mask.height;
   for(let i=0;i<mask.runs.length;i+=2){
    const start=mask.runs[i],length=mask.runs[i+1],col=start%mask.width,row=Math.floor(start/mask.width);
    const left=Math.max(x,Math.round(col*sx)),top=Math.max(y,Math.round(row*sy));
    const w=Math.min(right,Math.round((col+length)*sx))-left,h=Math.min(bottom,Math.round((row+1)*sy))-top;
    if(w>0&&h>0)path.rect(left,top,w,h);
   }
  }else path.rect(x,y,right-x,bottom-y);
  paths.push(path);
 }
 let active=false;
 return enabled=>{
  if(!paths.length||enabled===active)return;
  if(enabled){ctx.save();for(const path of paths)ctx.clip(path,'evenodd');}else ctx.restore();
  active=enabled;
 };
}
const restorationMasks=new WeakMap();
function restorationMaskCanvas(mask,result){
 if(restorationMasks.has(mask))return restorationMasks.get(mask).canvas;
 if(!validBox(mask.bounds,result)||!mask.bounds.every(Number.isInteger))throw Error('복원 범위가 올바르지 않습니다.');
 const [x0,y0,x1,y1]=mask.bounds,width=x1-x0,height=y1-y0,runs=mask.runs;
 if(width*height>4000000||!Array.isArray(runs)||runs.length%2||runs.length>200000)throw Error('복원 마스크가 올바르지 않습니다.');
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d'),data=ctx.createImageData(width,height),bits=new Uint8Array(width*height);let end=0;
 for(let i=0;i<runs.length;i+=2){const start=runs[i],length=runs[i+1];if(!Number.isInteger(start)||!Number.isInteger(length)||start<end||length<1||start+length>width*height)throw Error('복원 마스크가 올바르지 않습니다.');end=start+length;bits.fill(1,start,end);for(let p=start;p<end;p++)data.data[p*4+3]=255;}
 ctx.putImageData(data,0,0);restorationMasks.set(mask,{canvas,bits,width,height});return canvas;
}
function restorationMaskOverlaps(mask,result,box){
 if(!intersection(mask.bounds,box))return false;
 restorationMaskCanvas(mask,result);const {bits,width}=restorationMasks.get(mask),[x0,y0,x1,y1]=mask.bounds;
 // The enclosing rectangle includes unpainted padding. Protect nearby text
 // using the authorized pixels, including manual display boxes, instead.
 for(let y=Math.max(y0,Math.floor(box[1]));y<Math.min(y1,Math.ceil(box[3]));y++)for(let x=Math.max(x0,Math.floor(box[0]));x<Math.min(x1,Math.ceil(box[2]));x++)if(bits[(y-y0)*width+x-x0])return true;
 return false;
}
function repairSoundPaper(ctx,result,region,original,patch){
 const mask=region.restorationMask,paint=mask.sourceEffectPaint,fill=paintColor(paint?.fill);
 if(region.type!=='effect'||region.restorationScope!=='sound-effect'||!region.automaticRestoration||explicitTextEdit(region)||
    mask.scope!=='sound-effect'||mask.proof!=='instance-and-glyphs-v1'||mask.id!==region.id||mask.sourceText!==region.text||
    !validBox(mask.sourceBox,result)||!validBox(region.bbox,result)||!mask.sourceBox.every((v,i)=>v===region.bbox[i])||
    paint?.stroke!==null||!fill||!blackInk(fill))return;
 const {bits,width,height}=restorationMasks.get(mask),area=bits.length;
 if(area>Math.min(120000,result.width*result.height*.05)||!Number.isInteger(mask.maskPixels)||mask.maskPixels<24||mask.maskPixels>area*.65)return;
 const fringe=5,ring=8,[x0,y0,x1,y1]=mask.bounds;
 const left=x0-ring,top=y0-ring,right=x1+ring,bottom=y1+ring,w=right-left,h=bottom-top,tile=[left,top,right,bottom];
 if(left<0||top<0||right>result.width||bottom>result.height)return;

 // Measure from the authorized pixels, including corners and interior gaps.
 const distances=new Uint8Array(w*h).fill(ring+1);
 let count=0;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  if(!bits[y*width+x])continue;
  distances[(y+ring)*w+x+ring]=0;
  count++;
 }
 if(count!==mask.maskPixels)return;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const p=y*w+x;
  if(x)distances[p]=Math.min(distances[p],distances[p-1]+1);
  if(y)distances[p]=Math.min(distances[p],distances[p-w]+1);
 }
 for(let y=h-1;y>=0;y--)for(let x=w-1;x>=0;x--){
  const p=y*w+x;
  if(x+1<w)distances[p]=Math.min(distances[p],distances[p+1]+1);
  if(y+1<h)distances[p]=Math.min(distances[p],distances[p+w]+1);
 }
 for(const peer of [...result.regions,...(result.preservedRegions||[])]){
  if(peer===region)continue;
  const bounds=[peer.bbox,peer.box,validBox(peer.box,result)?letteringBounds(peer):null,peer.restorationMask?.bounds,
   peer.manualRestoration?.mask?.bounds,peer.whiteBackground?.mask?.bounds,peer.whiteBackground?.box];
  for(const box of bounds){
   if(!Array.isArray(box)||!intersection(box,tile))continue;
   for(let y=Math.max(top,Math.floor(box[1]));y<Math.min(bottom,Math.ceil(box[3]));y++){
    for(let x=Math.max(left,Math.floor(box[0]));x<Math.min(right,Math.ceil(box[2]));x++){
     const distance=distances[(y-top)*w+x-left];
     if(distance>0&&distance<=ring)return;
    }
   }
  }
 }

 const layer=document.createElement('canvas');layer.width=w;layer.height=h;
 try{
  const surface=layer.getContext('2d',{willReadFrequently:true});
  surface.drawImage(original,left,top,w,h,0,0,w,h);
  const source=surface.getImageData(0,0,w,h).data,restored=patch.getImageData(0,0,width,height).data;
  const pale=(data,i,minimum)=>{
   const low=Math.min(data[i],data[i+1],data[i+2]),high=Math.max(data[i],data[i+1],data[i+2]);
   return data[i+3]===255&&low>=minimum&&high-low<=5;
  };
  const samples=[[],[],[]];
  let dark=0;
  for(let p=0;p<distances.length;p++){
   const distance=distances[p],i=p*4;
   if(distance>ring)continue;
   const x=p%w,y=Math.floor(p/w);
   if(distance===0){
    if(!pale(restored,((y-ring)*width+x-ring)*4,240)||source[i+3]!==255)return;
    if(Math.max(source[i],source[i+1],source[i+2])<=96)dark++;
    continue;
   }
   if(x+left===0||y+top===0||x+left===result.width-1||y+top===result.height-1||
      !pale(source,i,distance>fringe?245:230))return;
   if(distance>fringe)for(let c=0;c<3;c++)samples[c].push(source[i+c]);
  }
  if(dark<count*.05||samples[0].length<32)return;
  const paper=samples.map(values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)]);
  const stable=samples.every((values,c)=>{
   const level=paper[c];
   return values[0]>=level-10&&values.at(-1)<=level+10&&values.filter(v=>Math.abs(v-level)<=4).length>=values.length*.95;
  });
  if(!stable)return;
  for(let i=0;i<restored.length;i+=4){
   if(restored[i+3]&&paper.some((value,c)=>Math.abs(restored[i+c]-value)>12))return;
  }

  // Replace only the darkened paper. Taper the correction through the outer
  // two fringe pixels, leaving the restored patch and reference ring intact.
  const correction=surface.createImageData(w,h),weights=[0,1,1,1,.9,.65];
  let innerGhost=0,fringePixels=0,stableFringe=0;
  for(let p=0;p<distances.length;p++){
   const d=distances[p],i=p*4;
   if(!d||d>fringe)continue;
   fringePixels++;
   if(paper.every((value,c)=>Math.abs(source[i+c]-value)<=5))stableFringe++;
   if(!paper.every((value,c)=>source[i+c]<=value-4))continue;
   for(let c=0;c<3;c++)correction.data[i+c]=source[i+c]+(paper[c]-source[i+c])*weights[d];
   correction.data[i+3]=255;
   if(d<=3)innerGhost++;
  }
  if(innerGhost<4||stableFringe<fringePixels*.75)return;
  surface.putImageData(correction,0,0);
  ctx.drawImage(layer,left,top);
 }catch{
  // A failed optional paper correction must leave the verified patch visible.
 }finally{layer.width=layer.height=0;}
}
const torsoPaths=new WeakMap();
function validTorsoMask(value,result){
 if(value?.version!==1||value.width!==result.width||value.height!==result.height||
    !Number.isInteger(value.detectorRevision)||value.detectorRevision!==result.exposure?.detectorRevision||
    typeof value.fallback!=='boolean'||typeof value.review!=='boolean'||
    !Array.isArray(value.runs)||value.runs.length%3||value.runs.length>150000)return false;
 if(value.runs.length===0)return true;
 if(torsoPaths.has(value))return true;
 const path=new Path2D();
 for(let i=0;i<value.runs.length;i+=3){
  const [y,left,right]=[value.runs[i],value.runs[i+1],value.runs[i+2]];
  if(!Number.isInteger(y)||y<0||y>=value.height||
     !Number.isInteger(left)||!Number.isInteger(right)||left<0||left>=right||right>value.width)return false;
  path.rect(left,y,right-left,1);
 }
 torsoPaths.set(value,path);
 return true;
}
function hasExposureCover(result,mode){
 return exposureBoxes(result,mode).length>0 ||
  (mode==='torso'&&validTorsoMask(result.torsoMask,result)&&result.torsoMask.runs.length>0);
}
function paintTorsoMask(ctx,result,style,block){
 const mask=result.torsoMask;
 if(!validTorsoMask(mask,result)||!mask.runs.length)return;
 const {width,height}=ctx.canvas;
 const path=torsoPaths.get(mask);
 ctx.save();
 ctx.clip(path);
 if(style==='solid'){
  ctx.fillStyle='#000';
  ctx.fillRect(0,0,width,height);
 }else{
  const size=block||Math.max(12,Math.round(Math.min(width,height)/32));
  const tile=document.createElement('canvas');
  tile.width=Math.max(1,Math.ceil(width/size));
  tile.height=Math.max(1,Math.ceil(height/size));
  tile.getContext('2d').drawImage(ctx.canvas,0,0,tile.width,tile.height);
  ctx.imageSmoothingEnabled=false;
  ctx.drawImage(tile,0,0,width,height);
 }
 ctx.restore();
}
function exposureBoxes(result,mode,markAutomatic=false){
 if(!['body','chest','groin','intimate','torso','manual'].includes(mode))return [];
 const auto=result.exposure,edits=result.coverEdits||{},hidden=new Set(Array.isArray(edits.hidden)?edits.hidden:[]);
 const valid=auto?.version===1&&auto.width===result.width&&auto.height===result.height;
 const parts=mode==='torso'?
  (validTorsoMask(result.torsoMask,result)&&!result.torsoMask.fallback?[]:['chest','groin']):
  mode==='intimate'?['chest','groin']:[mode];
 function clipped(box){
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite))return null;
  const b=box.map((v,i)=>Math.min(i%2?result.height:result.width,Math.max(0,Math.round(v))));
  return b[0]<b[2]&&b[1]<b[3]?b:null;
 }
 const rows=[];
 function append(row,box,part,edited=false){
  const rotation=Number.isFinite(row.rotation)?row.rotation%360:0;
  const guards=markAutomatic&&(part==='chest'||mode==='torso'&&part==='groin')&&!edited&&Array.isArray(auto.faceGuards)
   ?auto.faceGuards.map(clipped).filter(face=>face&&Math.min(face[2],box[2])>Math.max(face[0],box[0])&&Math.min(face[3],box[3])>Math.max(face[1],box[1]))
   :[];
  rows.push({id:row.id,box,...(guards.length?{guards}:{}),...(markAutomatic&&part?{automatic:true,part:mode==='torso'?'torso':part}:{}),...(row.style?{style:row.style==='solid'?'solid':'mosaic'}:{}),...(rotation?{rotation}:{})});
 }
 if(valid&&mode!=='manual')for(const part of parts){
  const boxes=Array.isArray(auto[part])?auto[part]:[];
  boxes.forEach((source,i)=>{
   const id=part+'-'+i,original=clipped(source);
   if(hidden.has(id)||!original)return;
   const edit=edits.adjust?.[id];
   const box=Array.isArray(edit?.sourceBox)&&edit.sourceBox.length===4&&source.every((v,k)=>v===edit.sourceBox[k])&&clipped(edit.box);
   append(box?{id,rotation:edit.rotation,style:edit.style}:{id},box||original,part,!!box);
  });
 }
 for(const row of Array.isArray(edits.add)?edits.add:[]){
  const box=clipped(row?.box);
  if(box)append(row,box);
 }
 return rows;
}
const coverParts=['chest','groin','body','torso'];
const normalizeCoverStyle=style=>style==='solid'||style==='custom'?style:'mosaic';
function coverAppearance(value){
 const style=normalizeCoverStyle(value?.style);
 const block=Number.isFinite(value?.block)?Math.max(5,Math.min(256,Math.round(value.block))):null;
 const styles=Object.fromEntries(coverParts.map(part=>[part,normalizeCoverStyle(value?.styles?.[part]??style)]));
 if(styles.torso==='custom')styles.torso='mosaic';
 return {style,block,styles};
}
const sameCoverAppearance=(a,b)=>a.block===b.block&&coverParts.every(part=>a.styles[part]===b.styles[part]);
const coverUsesImage=appearance=>Object.values(appearance.styles).includes('custom');
const coverAppearanceKey=identity=>'cover-appearance:'+identity;
const coverImageKey='chapter-cover-image';
let lastCoverImage,decodedCoverImage;
async function decodeCoverImage(data){
 try{
  const bytes=Uint8Array.from(atob(data.slice('data:image/jpeg;base64,'.length)),byte=>byte.charCodeAt(0));
  const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
  if(bitmap.width<=384&&bitmap.height<=384)return bitmap;
  bitmap.close();
 }catch{}
 return null;
}
function loadCoverImage(data){
 if(data===lastCoverImage)return decodedCoverImage;
 lastCoverImage=undefined;decodedCoverImage=undefined;
 if(typeof data!=='string'||data.length>350000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(data))return;
 lastCoverImage=data;decodedCoverImage=decodeCoverImage(data);
 return decodedCoverImage;
}
function paintExposure(ctx,result,mode,appearance,coverImage){
 const {styles,block:autoBlock}=coverAppearance(appearance);
 if(mode==='torso')paintTorsoMask(ctx,result,styles.torso,autoBlock);
 for(const {box,style,automatic,part,guards,rotation=0} of exposureBoxes(result,mode,true)){
  const useAppearance=automatic&&!style,autoStyle=styles[part]||'mosaic';
  const [x,y,right,bottom]=box,w=right-x,h=bottom-y,cx=x+w/2,cy=y+h/2,angle=rotation*Math.PI/180;
  ctx.save();
  for(const [left,top,right,bottom] of guards||[]){
   const clip=new Path2D();
   clip.rect(0,0,ctx.canvas.width,ctx.canvas.height);
   clip.rect(left,top,right-left,bottom-top);
   ctx.clip(clip,'evenodd');
  }
  ctx.translate(cx,cy);ctx.rotate(angle);
  if(style==='solid'||useAppearance&&['solid','custom'].includes(autoStyle)){
   ctx.fillStyle=style==='solid'?'#252525':'#000';ctx.fillRect(-w/2,-h/2,w,h);
   if(useAppearance&&autoStyle==='custom'&&coverImage){
    ctx.imageSmoothingEnabled=true;ctx.drawImage(coverImage,-w/2,-h/2,w,h);
   }
  }else{
   const tile=document.createElement('canvas'),block=autoBlock||Math.max(9,Math.ceil(Math.min(w,h)/5));
   tile.width=Math.max(1,Math.ceil(w/block));tile.height=Math.max(1,Math.ceil(h/block));
   const sample=tile.getContext('2d');
   if(rotation){
    // Sample the same rotated patch that will be covered. Edge cells which
    // straddle the page stay opaque when the tile is painted back.
    sample.fillStyle='#252525';sample.fillRect(0,0,tile.width,tile.height);
    sample.scale(tile.width/w,tile.height/h);sample.translate(w/2,h/2);
    sample.rotate(-angle);sample.translate(-cx,-cy);sample.drawImage(ctx.canvas,0,0);
   }else sample.drawImage(ctx.canvas,x,y,w,h,0,0,tile.width,tile.height);
   if(useAppearance){
    ctx.fillStyle='#000';ctx.fillRect(-w/2,-h/2,w,h);
   }
   ctx.imageSmoothingEnabled=false;ctx.drawImage(tile,-w/2,-h/2,w,h);
   tile.width=tile.height=0;
  }
  ctx.restore();
 }
}
function applyCleanDelta(ctx,width,height,bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<16||bytes.length>8*1024*1024)return false;
 const pixels=width*height,end=bytes.length-4;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
 if(view.getUint32(0)!==0x4d434431||view.getUint32(4,true)!==width||view.getUint32(8,true)!==height||
    !width||!height||pixels>40000000)return false;
 let hash=2166136261;
 for(let i=0;i<end;i++)hash=Math.imul(hash^bytes[i],16777619);
 if((hash>>>0)!==view.getUint32(end,true))return false;
 // Validate every run before changing any pixels, without storing a run list.
 let next=0;
 for(let pos=12;pos<end;){
  if(end-pos<8)return false;
  const start=view.getUint32(pos,true),count=view.getUint32(pos+4,true);
  if(!count||start<next||start+count>pixels)return false;
  next=start+count;pos+=8+count*3;
  if(pos>end)return false;
 }
 // Only read back strips touched by a run. Avoid an extra full-page
 // RGBA allocation, especially on long vertical pages.
 const rows=Math.max(1,Math.floor(131072/width));
 let strip,first=0,last=0;
 for(let pos=12;pos<end;){
  let pixel=view.getUint32(pos,true),left=view.getUint32(pos+4,true);pos+=8;
  while(left){
   if(pixel>=last){
    if(strip)ctx.putImageData(strip,0,first/width);
    const y=Math.floor(pixel/width);
    strip=ctx.getImageData(0,y,width,Math.min(rows,height-y));
    first=y*width;last=first+strip.height*width;
   }
   const rgba=strip.data,n=Math.min(left,last-pixel);
   for(let i=0,dst=(pixel-first)*4;i<n;i++,dst+=4){
    rgba[dst]=bytes[pos++];rgba[dst+1]=bytes[pos++];rgba[dst+2]=bytes[pos++];
   }
   pixel+=n;left-=n;
  }
 }
 if(strip)ctx.putImageData(strip,0,first/width);
 return true;
}
function reconstructClean(canvas,original,width,height,url){
 if(typeof url!=='string'||!width||!height||width*height>40000000||
    original.width!==width||original.height!==height)return false;
 const comma=url.indexOf(',');
 if(comma<0||!/^data:[^,]*;base64$/i.test(url.slice(0,comma))||url.length-comma-1>4*Math.ceil(8*1024*1024/3))return false;
 const raw=atob(url.slice(comma+1));
 if(raw.length<16||raw.length>8*1024*1024)return false;
 const bytes=new Uint8Array(raw.length);
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 canvas.width=width;canvas.height=height;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 ctx.drawImage(original,0,0);
 return applyCleanDelta(ctx,width,height,bytes);
}
async function render(canvas,result,original,cleaned,restored,coverMode='off',unavailable,paintedStyles,appearance,coverImage){
 result=prepare(result);
 if(globalThis.MangaFonts){await MangaFonts.ensure(result);result=MangaFonts.decorate(result);}
 if(globalThis.MangaRotation&&!result._rotationPrepared)result=MangaRotation.apply(result,textLayout,result._fontLight===true);
 canvas.width=result.width;canvas.height=result.height;
 // These full-page buffers are copied/exported, not animated. Keep their
 // backing stores off the inference GPU and avoid delayed texture reclamation.
 const ctx=canvas.getContext('2d',{willReadFrequently:true}),originalImage=await image(original);ctx.drawImage(originalImage,0,0);
 const protect=punctuationProtection(ctx,result);
 const locallyUnavailable=(region,error)=>{
  if(!unavailable)throw error;
  unavailable.add(region.id);
 };
 const restoring=result.regions.filter(region=>region.mode==='restore'&&!region.manualRestoration&&direct(region));
 if(restoring.length){
  let restoredImage;
  try{
   if(!restored)throw Error('복원 이미지가 아직 준비되지 않았습니다. 다시 적용하세요.');
   restoredImage=await image(restored);
   if(restoredImage.width!==result.width||restoredImage.height!==result.height)throw Error('복원 이미지 크기가 다릅니다.');
  }catch(error){
   restoredImage=null;
   for(const region of restoring)locallyUnavailable(region,error);
  }
  if(restoredImage)for(const region of restoring){
   try{
    const mask=region.restorationMask,alpha=restorationMaskCanvas(mask,result),[x0,y0,x1,y1]=mask.bounds;
    const patch=document.createElement('canvas');patch.width=x1-x0;patch.height=y1-y0;
    try{
     const surface=patch.getContext('2d',{willReadFrequently:true});
     surface.drawImage(restoredImage,x0,y0,patch.width,patch.height,0,0,patch.width,patch.height);
     surface.globalCompositeOperation='destination-in';surface.drawImage(alpha,0,0);
     protect(!explicitTextEdit(region));ctx.drawImage(patch,x0,y0);
     repairSoundPaper(ctx,result,region,originalImage,surface);
    }finally{patch.width=0;patch.height=0;}
   }catch(error){locallyUnavailable(region,error);}
  }
 }
 const replacing=result.regions.filter(r=>r.mode==='replace'&&!r.manual&&direct(r));
 if(replacing.length){
  let clean,temporary;
  try{
   if(!cleaned)throw Error('글자를 지운 페이지 이미지를 불러올 수 없습니다.');
   const source=typeof cleaned==='function'?await cleaned():cleaned;
   if(source&&typeof source==='object'&&'delta' in source){
    const temp=document.createElement('canvas');
    try{
     if(reconstructClean(temp,originalImage,result.width,result.height,source.delta))clean=temporary=temp;
    }catch{/* Fall back to the full PNG on decoding or canvas errors. */}
    if(!clean){temp.width=temp.height=0;clean=await image(await source.fallback());}
   }else clean=await image(source);
   if(clean.width!==result.width||clean.height!==result.height)throw Error('글자를 지운 페이지의 크기가 다릅니다.');
  }catch(error){
   clean=null;
   for(const region of replacing)locallyUnavailable(region,error);
  }
  try{
   if(clean)for(const region of replacing){
    protect(!explicitTextEdit(region));
    const [x1,y1,x2,y2]=region.bbox;
    const x=Math.max(0,x1-3),y=Math.max(0,y1-3);
    const w=Math.min(result.width,x2+3)-x,h=Math.min(result.height,y2+3)-y;
    ctx.drawImage(clean,x,y,w,h,x,y,w,h);
   }
  }finally{if(temporary)temporary.width=temporary.height=0;}
 }
 for(const region of result.regions)if(region.mode==='white'){
  if(region.whiteBackground?.kind==='tiny-balloon-ink'&&!direct(region)){unavailable?.add(region.id);continue;}
  try{protect(!explicitTextEdit(region));paintWhite(ctx,result,region);}
  catch(error){locallyUnavailable(region,error);}
 }
 for(const region of result.regions)if(region.mode==='restore'&&region.manualRestoration){
  try{
   const ref=checkedManual(region.manualRestoration,result),patch=await manualImage(ref,result),bounds=ref.mask.bounds;
   if(patch.width!==bounds[2]-bounds[0]||patch.height!==bounds[3]-bounds[1])throw Error('수동 복원 이미지 크기가 다릅니다.');
   const layer=document.createElement('canvas');layer.width=patch.width;layer.height=patch.height;
   try{
    const surface=layer.getContext('2d');surface.drawImage(patch,0,0);
    surface.globalCompositeOperation='destination-in';surface.drawImage(restorationMaskCanvas(ref.mask,result),0,0);
    protect(!explicitTextEdit(region));ctx.drawImage(layer,bounds[0],bounds[1]);
   }finally{layer.width=layer.height=0;}
  }catch(error){locallyUnavailable(region,error);}
 }
 const sample=document.createElement('canvas');sample.width=sample.height=16;const sampler=sample.getContext('2d',{willReadFrequently:true});sampler.imageSmoothingEnabled=false;
 const painted=result.regions.filter(r=>!unavailable?.has(r.id)).map(r=>{
  let samples;
  if(!result._fontLight&&!paintOverride(r)&&direct(r)){
   const b=r.box;sampler.clearRect(0,0,16,16);sampler.drawImage(canvas,b[0],b[1],b[2]-b[0],b[3]-b[1],0,0,16,16);const pixels=sampler.getImageData(0,0,16,16).data;samples=[];for(let i=0;i<pixels.length;i+=4)if(pixels[i+3])samples.push([pixels[i],pixels[i+1],pixels[i+2]]);
  }
  const styled={...r,_paintStyle:resolvePaint(r,samples,result._fontLight)};
  // An automatic stroke must not make an already authorized tiny caption vanish.
  if(!paintOverride(r)&&direct(r)&&!direct(styled))styled._paintStyle={...styled._paintStyle,stroke:null,widthRatio:undefined};
  return styled;
 });
 protect(false);
 paintExposure(ctx,result,coverMode,appearance,coverImage);
 for(const r of painted){
  protect(!explicitTextEdit(r));
  drawRegion(ctx,r,paintedStyles);
 }
 protect(false);
 sample.width=sample.height=0;
 return canvas;
}
globalThis.MangaRender={editedSound,originalPunctuation,exposureBoxes,hasExposureCover,validTorsoMask,paintExposure,coverAppearance,sameCoverAppearance,coverUsesImage,coverAppearanceKey,coverImageKey,loadCoverImage,sourceWhiteBackground,sourceTinyBalloons,resolvedDialogueDuplicates,forceInkMask,forceCandidate,soundCandidate,forcePlan,forceRestore,forcePresentation,setAssetLoader,image,render,prepare,direct,tooltipRegions,tooltipClip,tooltipContours,whiteBackground,coverage,whiteCandidate,outsideCandidate,bubbleRestorationCandidate,resolvePaint,paintOverride,presentation,editedBase,textLayout};
})();
