/* Font sources and notices are included in fonts/. */
(() => {
if(globalThis.MangaFonts)return;
const catalog={dialogue:'바른돋움',reflective:'날개',narration:'바른바탕',shout:'여행',impact:'투호',handwritten:'민들레홀씨',stone:'돌담',shower:'소나기',serif:'산뜻바탕',kimdaegeon:'솔뫼 김대건',yeonsung:'배민 연성',heejoy:'히조이체',euljiro:'배민 을지로',anjunggeun:'독립서체 안중근',
 sowooju:'소우주', picturediary:'그림일기', nature:'자연', nightsky:'밤하늘', roundsmile:'둥근미소', milkyway:'은하수', outing:'나들이', colorpencil:'색연필',
 cleansans:'산뜻돋움', ocarina:'오카리나', freetime:'자유시간', sussticks:'수수깡', manito:'마니또', bookmark:'책갈피', boardmarker:'보드마카', dictation:'받아쓰기', relay:'이어달리기', crescent:'반달',
 chalk:'분필',certificate:'상장',straighttitle:'곧은제목',timetable:'시간표'};
const groups=[
 {title:'돋움체',ids:['dialogue','sowooju','cleansans','ocarina','chalk','roundsmile']},
 {title:'바탕체',ids:['narration','serif','nature','certificate']},
 {title:'손글씨체',ids:['reflective','outing','picturediary','colorpencil','milkyway','nightsky','handwritten','stone','freetime','sussticks','manito','dictation','relay','crescent','yeonsung','heejoy']},
 {title:'강조·효과음체',ids:['shout','bookmark','boardmarker','straighttitle','timetable','impact','kimdaegeon','shower','euljiro','anjunggeun']},
{title:'추가 글꼴',ids:[]}
];
const addedFonts=new Map();
const addedIDs=groups.at(-1).ids;
const isAdded=id=>typeof id==='string'&&/^added-[a-f0-9]{64}$/.test(id);
function registerAdded(list){
 const entries=(Array.isArray(list)?list:[]).filter(font=>isAdded(font?.id)&&['ttf','otf'].includes(font.format)&&typeof font.name==='string'&&Number.isInteger(font.weight)&&font.weight>=1&&font.weight<=1000);
 if(JSON.stringify(entries)===JSON.stringify([...addedFonts.values()]))return false;
 for(const id of addedIDs){
  if(entries.some(font=>font.id===id))continue;
  delete catalog[id];pending.delete(id);loaded.delete(id);
  if(typeof document!=='undefined')for(const face of document.fonts)if(face.family==='MangaSchool_'+id)document.fonts.delete(face);
 }
 addedFonts.clear();addedIDs.length=0;
 for(const font of entries){
  if(addedFonts.has(font.id))continue;
  addedFonts.set(font.id,font);addedIDs.push(font.id);catalog[font.id]=font.name;
 }
 revision++;return true;
}
function populate(select){
 const selected=select.value;
 for(const option of [...select.options])if(Object.hasOwn(catalog,option.value)||isAdded(option.value))option.remove();
 for(const group of groups)for(const id of group.ids)select.append(new Option(label(id),id));
 select.value=[...select.options].some(option=>option.value===selected)?selected:'auto';
}
const ttf=new Set(['euljiro','yeonsung','heejoy','anjunggeun']);
const boldFiles=new Set(['heejoy','sowooju','roundsmile','outing','dictation','straighttitle']);
function fileName(id,weight=400,font=addedFonts.get(id)){
 if(font&&isAdded(id)&&['ttf','otf'].includes(font.format))return 'added/'+id.slice(6)+'.'+font.format;
 const face=weight===700&&boldFiles.has(id)?id+'-bold':id;
 return face+(ttf.has(id)?'.ttf':'.woff');
}
function label(id){return ttf.has(id)||isAdded(id)?catalog[id]:'학교안심 '+catalog[id];}
const impactCandidates=['impact','kimdaegeon','shower','euljiro','anjunggeun'];
const originalWorkImpactCandidates=impactCandidates.slice(1);
const narrationCandidates=['dialogue','narration','reflective','handwritten','stone','yeonsung','heejoy'];
const legacy=size=>`600 ${size}px "Noto Sans CJK KR", "Malgun Gothic", sans-serif`;
let loader,revision=0;const pending=new Map(),loaded=new Set();
const roles=Object.freeze({dialogue:'일반 대사',narration:'독백·서술',shout:'강조·외침',impact:'강한 효과음'});
const defaultPolicy=Object.freeze(Object.fromEntries(Object.keys(roles).map(role=>[role,{font:'auto',bold:['shout','impact'].includes(role)}])));
function normalizePolicy(input){return Object.fromEntries(Object.keys(roles).map(role=>{const p=input?.[role];return [role,{font:p?.font==='default'||Object.hasOwn(catalog,p?.font)?p.font:'auto',bold:typeof p?.bold==='boolean'?p.bold:defaultPolicy[role].bold}];}));}
const workPolicyVersion=6;
// Each call gives settings and the editor independent, editable role rules.
function roleRule(fallback,bold=false,candidates=[]){return {fallback,bold,candidates:[...candidates]};}
const workSets={
 general:{label:'일반',dialogue:'dialogue',narration:'reflective',shout:'shout',dialogueOptions:['cleansans'],shoutOptions:['straighttitle'],narrationOptions:narrationCandidates.filter(id=>!['dialogue','narration','reflective'].includes(id)),effects:originalWorkImpactCandidates},
 drama:{label:'극화',dialogue:'narration',narration:'serif',shout:'narration',dialogueOptions:['serif'],shoutOptions:['certificate','nature'],narrationOptions:['narration'],effects:['kimdaegeon','anjunggeun']},
 slice:{label:'생활만화',dialogue:'reflective',narration:'heejoy',shout:'reflective',dialogueOptions:['yeonsung'],narrationOptions:['yeonsung','reflective','handwritten'],shoutOptions:['yeonsung'],impact:'euljiro',effects:['shower','impact']},
 clean:{label:'단정한 대사',dialogue:'chalk',shout:'ocarina',narration:'picturediary',impact:'shower',
  dialogueOptions:['cleansans','ocarina'],shoutOptions:['boardmarker','straighttitle'],narrationOptions:['freetime','dictation'],effects:['impact','kimdaegeon','anjunggeun']},
 lyrical:{label:'서정적인 극화',dialogue:'serif',shout:'nature',shoutBold:false,narration:'nightsky',
  dialogueOptions:['narration'],shoutOptions:['certificate','boardmarker'],narrationOptions:['stone']},
 rounded:{label:'둥근 생활만화',dialogue:'roundsmile',shout:'roundsmile',narration:'milkyway',
  dialogueOptions:['freetime'],shoutOptions:['dictation','timetable'],narrationOptions:['reflective']},
 sketch:{label:'손글씨 생활만화',dialogue:'outing',shout:'outing',narration:'colorpencil',
  dialogueOptions:['sussticks'],shoutOptions:['bookmark','timetable'],narrationOptions:['handwritten']}
};
const workPresets=Object.freeze(Object.fromEntries(Object.entries(workSets).map(([id,set])=>[id,set.label])));
function presetPolicy(preset){
 if(!Object.hasOwn(workSets,preset))return null;
 const set=workSets[preset];
 return {version:workPolicyVersion,preset,roles:{
  dialogue:roleRule(set.dialogue,false,set.dialogueOptions),
  narration:roleRule(set.narration,false,set.narrationOptions),
  shout:roleRule(set.shout,set.shoutBold??true,set.shoutOptions),
  impact:roleRule(set.impact||'impact',true,set.effects||['shower','kimdaegeon'])
 }};
}
function usesPreviousRoleDefault(input,role,rule,current){
 const {preset,version}=input,{fallback,candidates}=rule;
 if(!Array.isArray(candidates))return false;
 if(preset==='clean'&&(version??0)<6){
  const previous={dialogue:['chalk','sowooju','cleansans'],shout:['sowooju','straighttitle','boardmarker'],narration:['picturediary','dictation'],impact:['impact','shower','kimdaegeon']};
  const [base,...options]=previous[role];
  if(fallback===base&&candidates.length===options.length&&options.every(id=>candidates.includes(id)))return true;
  if((version??0)<4&&role==='shout'&&fallback===base&&!candidates.length&&rule.bold===current.bold)return true;
 }
 if(preset==='clean'&&role==='dialogue'){
  if(version>=5||fallback!=='sowooju')return false;
  if((version??0)<4)return candidates.length===0&&rule.bold===current.bold;
  return candidates.length===2&&candidates.includes('cleansans')&&candidates.includes('chalk');
 }
 if(version===undefined&&preset==='slice'&&role==='dialogue')return fallback==='yeonsung'&&candidates.length===0;
 // Fill only formerly empty default lists. A current-version empty list is intentional.
 if((version??0)<4&&current.candidates.length&&candidates.length===0&&
    fallback===current.fallback&&rule.bold===current.bold){
  if(['clean','lyrical','rounded','sketch'].includes(preset)&&role!=='impact')return true;
  if(['general','drama'].includes(preset)&&['dialogue','shout'].includes(role))return true;
 }
 if(version>=3||!['drama','slice'].includes(preset))return false;
 if(role==='shout')return fallback==='shout'&&candidates.length===0;
 return role==='impact'&&fallback==='impact'&&candidates.length===originalWorkImpactCandidates.length&&
  originalWorkImpactCandidates.every(id=>candidates.includes(id));
}
function normalizeWorkPolicy(input){
 const defaults=presetPolicy(input?.preset);
 if(!defaults)return null;
 const valid=id=>Object.hasOwn(catalog,id)||isAdded(id);
 for(const role of Object.keys(roles)){
  const r=input.roles?.[role],d=defaults.roles[role];
  if(!r)continue;
  // Migrate old preset defaults while retaining custom weights and font selections.
  const previousDefault=usesPreviousRoleDefault(input,role,r,d);
  const fallback=!previousDefault&&(r.fallback==='default'||valid(r.fallback))?r.fallback:d.fallback;
  defaults.roles[role]={
   fallback,
   bold:typeof r.bold==='boolean'?r.bold:d.bold,
   candidates:!previousDefault&&Array.isArray(r.candidates)?[...new Set(r.candidates.filter(id=>valid(id)&&id!==fallback))]:d.candidates
  };
 }
 return defaults;
}
function availableWorkPolicy(input){
 const profile=normalizeWorkPolicy(input);
 if(!profile)return null;
 const available=profile.roles;
 for(const [role,rule] of Object.entries(available)){
  if(rule.fallback!=='default'&&!Object.hasOwn(catalog,rule.fallback))rule.fallback=presetPolicy(profile.preset).roles[role].fallback;
  rule.candidates=rule.candidates.filter(id=>Object.hasOwn(catalog,id)&&id!==rule.fallback);
 }
 return available;
}
let policy=normalizePolicy(),workPolicy=null;
function configure(value,work){
 const next=normalizePolicy(value),nextWork=availableWorkPolicy(work);
 if(JSON.stringify([next,nextWork])===JSON.stringify([policy,workPolicy]))return false;
 policy=next;workPolicy=nextWork;revision++;return true;
}
function category(region){
 const role=region.fontStyle?.role,short=typeof region.translation==='string'&&!!region.translation.trim()&&[...region.translation.replace(/\s/gu,'')].length<=24,effect=region.type==='effect'&&!['DIALOGUE','LABEL'].includes(region.textVerification?.role);
 if(role==='impact'&&effect&&short)return 'impact';
 if(role==='narration'&&!effect)return 'narration';
 if(role==='shout'&&short&&!effect)return 'shout';
 return 'dialogue';
}
const defaultChoice=role=>role==='narration'?'reflective':role;
function pageDefaults(value){return {font:value?.font==='default'||Object.hasOwn(catalog,value?.font)?value.font:'auto',weight:[400,700].includes(value?.weight)?value.weight:'auto'};}
function withPage(region,result){return {...region,_pageFontDefaults:pageDefaults(result.fontDefaults)};}
function choice(region,target,light=false){
 if(light)return 'default';
 if(region.fontChoice==='friendly')return 'dialogue';
 if(region.fontChoice==='default'||Object.hasOwn(catalog,region.fontChoice))return region.fontChoice;
 const page=pageDefaults(region._pageFontDefaults);if(page.font!=='auto')return page.font;
 if(target!=='Korean')return 'default';
 const role=category(region);
 const rule=workPolicy?.[role];
 if(!rule&&policy[role].font!=='auto')return policy[role].font;
 const source=region.sourceTypography;
 if(source?.version===1&&source.key===sourceKey(region)&&Object.hasOwn(catalog,source.choice)&&(!rule||rule.candidates.includes(source.choice)))return source.choice;
 return rule?.fallback||defaultChoice(role);
}
async function ensure(result,light=result._fontLight===true){
 if(light||!loader||typeof FontFace==='undefined')return;
 const ids=new Set(result.regions.map(r=>choice(withPage(r,result),result.target,light)));
 await Promise.all([...ids].filter(id=>id!=='default').map(id=>{
  if(!pending.has(id))pending.set(id,(async()=>{
   try{
    const faces=[];
    const added=addedFonts.get(id);
    for(const weight of boldFiles.has(id)?[400,700]:[added?.weight||400]){
     const data=await loader(id,weight),bytes=typeof data==='string'?Uint8Array.from(atob(data.slice(data.indexOf(',')+1)),c=>c.charCodeAt(0)):data;
     faces.push(await new FontFace('MangaSchool_'+id,bytes,{weight:String(weight)}).load());
    }
    if(added&&!addedFonts.has(id))return;
    for(const face of faces)document.fonts.add(face);
    loaded.add(id);revision++;
   }catch(error){pending.delete(id);console.warn('Manga font fallback:',id,error.message);}
  })());
  return pending.get(id);
 }));
}
function decorate(result,light=result._fontLight===true){return {...result,_fontLight:light,regions:result.regions.map(r=>({...withPage(r,result),_fontId:choice(withPage(r,result),result.target,light),_fontTarget:result.target,_fontLight:light}))};}
function weight(region){
 if(region?._fontLight)return 400;
 if(region?.fontWeight===400||region?.fontWeight===700)return region.fontWeight;
 const page=pageDefaults(region?._pageFontDefaults);if(page.weight!=='auto')return page.weight;
 // Reuse semantic classification; punctuation alone does not make speech bold.
 const role=category(region);
 return ((region?._fontTarget??'Korean')==='Korean'?workPolicy?.[role]?.bold??policy[role].bold:policy[role].bold)?700:400;
}
function css(size,region){const id=region?._fontId;return loaded.has(id)?`${weight(region)} ${size}px "MangaSchool_${id}", "Noto Sans CJK KR", "Malgun Gothic", sans-serif`:!region?._fontLight?`${weight(region)} ${size}px "Noto Sans CJK KR", "Malgun Gothic", sans-serif`:legacy(size);}
// Source-image shape matching is conservative: ambiguity retains the existing
// typography policy. This is not a semantic guess from the translated sentence.
function sourceKey(r){
 const key=[5,r.text,r.bbox,r.fontStyle?.role,r.type];
 const rule=workPolicy?.[category(r)];
 if(rule)key.push(rule.fallback,rule.candidates);
 return JSON.stringify(key);
}
function candidatesFor(r){
 const rule=workPolicy?.[category(r)];
 if(rule)return [rule.fallback==='default'?'dialogue':rule.fallback,...rule.candidates];
 return r.type==='effect'?impactCandidates:narrationCandidates;
}
function sourceEligible(r){
 if(r.manual||r.fontChoice&&r.fontChoice!=='auto'||r.ocrTruncated||r.truncated||!r.text||!Array.isArray(r.bbox))return false;
 const role=category(r);
 if(workPolicy)return workPolicy[role].candidates.length>0&&(r.type==='text'||role==='impact');
 return policy[role].font==='auto'&&(r.type==='text'&&role==='narration'||r.type==='effect'&&role==='impact');
}
function matchShape(features,text,aspect,fonts,role,rule){
 const scores=new Map();
 for(const ref of templateShapes(text,aspect,fonts)){
  const score=shapeDistance(features,ref.features);
  scores.set(ref.id,Math.min(scores.get(ref.id)??Infinity,score));
 }
 const [best,runner]=[...scores].sort((a,b)=>a[1]-b[1]);
 if(!best||best[1]>=.24||!runner||runner[1]-best[1]<=.012)return null;
 if(rule){
  const fallback=rule.fallback==='default'?'dialogue':rule.fallback;
  if(!rule.candidates.includes(best[0])||!scores.has(fallback)||scores.get(fallback)-best[1]<=.025)return null;
 }else if(role==='narration'){
  const printed=Math.min(scores.get('dialogue')??Infinity,scores.get('narration')??Infinity);
  if(['dialogue','narration'].includes(best[0])||printed-best[1]<=.025)return null;
 }
 return {choice:best[0],distance:best[1],margin:runner[1]-best[1]};
}
function shapeDescriptor(data,w,h,characters){
 const bits=new Uint8Array(w*h);let count=0,x0=w,y0=h,x1=0,y1=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const n=y*w+x,j=n*4;if(data[j+3]<128||Math.max(data[j],data[j+1],data[j+2])>=170)continue;bits[n]=1;count++;x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);}
 if(count<24||count>w*h*.7||x1-x0<8||y1-y0<8)return null;
 const area=(x1-x0)*(y1-y0),cell=Math.sqrt(area/Math.max(1,characters));let perimeter=0,axis=0,diagonal=0,slant=0,total=0;
 const distances=new Uint16Array(w*h);distances.fill(6550);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const n=y*w+x;if(!bits[n]){distances[n]=0;continue;}distances[n]=Math.min(x?distances[n-1]+1:1,y?distances[n-w]+1:1);perimeter+=!x||!bits[n-1]?1:0;perimeter+=x===w-1||!bits[n+1]?1:0;perimeter+=!y||!bits[n-w]?1:0;perimeter+=y===h-1||!bits[n+w]?1:0;}
 for(let y=h-1;y>=0;y--)for(let x=w-1;x>=0;x--){const n=y*w+x;if(bits[n])distances[n]=Math.min(distances[n],x<w-1?distances[n+1]+1:1,y<h-1?distances[n+w]+1:1);}
 const widths=[];
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
  const n=y*w+x;if(bits[n]&&distances[n]>=distances[n-1]&&distances[n]>=distances[n+1]&&distances[n]>=distances[n-w]&&distances[n]>=distances[n+w])widths.push(distances[n]/cell);
  const gx=bits[n-w+1]+2*bits[n+1]+bits[n+w+1]-bits[n-w-1]-2*bits[n-1]-bits[n+w-1],gy=bits[n+w-1]+2*bits[n+w]+bits[n+w+1]-bits[n-w-1]-2*bits[n-w]-bits[n-w+1];
  if(!gx&&!gy)continue;const a=Math.abs(gx),b=Math.abs(gy);if(Math.min(a,b)<=Math.max(a,b)*.25)axis++;else diagonal++;slant+=gx*gy/Math.max(1,gx*gx+gy*gy);total++;
 }
 widths.sort((a,b)=>a-b);const q=p=>widths[Math.min(widths.length-1,Math.floor(widths.length*p))]||0;
 return [count/area,2*count/Math.max(1,perimeter)/cell,axis/Math.max(1,total),diagonal/Math.max(1,total),slant/Math.max(1,total),q(.5),q(.9)-q(.1)];
}
function shapeDistance(a,b){const scales=[.35,.08,.5,.5,.15,.08,.10];return a.reduce((n,v,i)=>n+Math.min(2,Math.abs(v-b[i])/scales[i]),0)/a.length;}
const shapeTemplates=new Map();
// For these Korean lettering faces, the Kana/Han glyphs are either absent or use
// generic forms. Sample the face's own Hangul strokes for a cross-script match.
const hangulPrototypes=new Set(['heejoy','anjunggeun']);
const hangulSample=[...'오늘은어떤이야기가펼쳐질까'];
function templateShapes(text,aspect,ids){
 const chars=[...text.replace(/\s/gu,'')],key=JSON.stringify([text,Math.round(aspect*4)/4,ids]);if(shapeTemplates.has(key))return shapeTemplates.get(key);
 const vertical=aspect<.7,cols=Math.max(1,Math.ceil(Math.sqrt(chars.length*Math.max(.1,Math.min(10,aspect))))),rows=Math.ceil(chars.length/cols),c=document.createElement('canvas');c.width=cols*48+16;c.height=rows*48+16;const ctx=c.getContext('2d'),out=[];
 for(const id of ids)for(const weight of [400,700]){ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#111';ctx.font=`${weight} 40px "MangaSchool_${id}"`;ctx.textAlign='center';ctx.textBaseline='middle';
  for(let i=0;i<chars.length;i++){const x=vertical?cols-1-Math.floor(i/rows):i%cols,y=vertical?i%rows:Math.floor(i/cols);const ch=chars[i];
   const needsPrototype=hangulPrototypes.has(id)||isAdded(id)
    ? /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)
    : !ttf.has(id)&&/\p{Script=Han}/u.test(ch);
   // The bundled school faces have Kana but no Han. System fallback glyphs
   // would give unrelated faces the very same reference strokes.
   ctx.fillText(needsPrototype?hangulSample[i%hangulSample.length]:ch,8+x*48+24,8+y*48+24);}
  const features=shapeDescriptor(ctx.getImageData(0,0,c.width,c.height).data,c.width,c.height,chars.length);if(features)out.push({id,features});
 }
 c.width=c.height=0;if(shapeTemplates.size>=64)shapeTemplates.clear();shapeTemplates.set(key,out);return out;
}
const sourceInside=(r,result,geometry)=>r.type==='text'&&!!geometry?.bubbles?.some(bg=>globalThis.MangaRender?.coverage(bg,result,r.bbox)>=.9);
const analysisTasks=new WeakMap();
async function analyze(result,original,geometry,light=false){
 if(light||result.target!=='Korean'||!original||pageDefaults(result.fontDefaults).font!=='auto')return false;
 const candidates=result.regions.filter(r=>sourceEligible(r)&&(r.sourceTypography?.key!==sourceKey(r)||r.sourceTypography.inside!==sourceInside(r,result,geometry)));if(!candidates.length)return false;
 if(analysisTasks.has(result))return analysisTasks.get(result);
 const task=(async()=>{
  const rules=candidates.map(r=>({r,key:sourceKey(r),role:category(r),fonts:candidatesFor(r),rule:workPolicy?.[category(r)]}));
  const ids=[...new Set(rules.flatMap(item=>item.fonts))];
  await ensure({target:'Korean',regions:ids.map(fontChoice=>({fontChoice}))});
  const im=new Image();im.src=original;await im.decode();if(im.width!==result.width||im.height!==result.height)return false;let changed=false;
  for(const {r,key,role,fonts,rule} of rules){
   await new Promise(resolve=>setTimeout(resolve,0));
   if(key!==sourceKey(r))continue;
   const text=r.text.replace(/\s/gu,''),b=r.bbox,chars=[...text];let selected;
   if(chars.length>=(r.type==='effect'?2:6)&&chars.length<=64&&b.length===4&&b.every(Number.isFinite)&&b[0]>=0&&b[1]>=0&&b[2]<=result.width&&b[3]<=result.height&&b[2]>b[0]&&b[3]>b[1]&&Math.sqrt((b[2]-b[0])*(b[3]-b[1])/chars.length)>=20){
    // Narration inside a normal balloon keeps the established body typography.
    const inside=sourceInside(r,result,geometry);
    if(!inside||rule&&role!=='narration'){
     const scale=Math.min(1,512/Math.max(b[2]-b[0],b[3]-b[1])),w=Math.max(1,Math.round((b[2]-b[0])*scale)),h=Math.max(1,Math.round((b[3]-b[1])*scale)),c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,b[0],b[1],b[2]-b[0],b[3]-b[1],0,0,w,h);
     const features=shapeDescriptor(ctx.getImageData(0,0,w,h).data,w,h,chars.length);
     if(features)selected=matchShape(features,text,w/h,fonts.filter(id=>loaded.has(id)),role,rule);
     c.width=c.height=0;
    }
   }
   r.sourceTypography={version:1,key,inside:sourceInside(r,result,geometry),method:'source-image-shape',...(selected||{choice:null})};changed=true;
  }
  return changed;
 })();analysisTasks.set(result,task);try{return await task;}finally{analysisTasks.delete(result);}
}

globalThis.MangaFonts={fileName,label,registerAdded,isAdded,populate,workPresets,presetPolicy,normalizeWorkPolicy,defaultChoice,pageDefaults,withPage,configure,normalizePolicy,defaultPolicy,roles,category,analyze,shapeDescriptor,shapeDistance,sourceKey,catalog,groups,choice,weight,ensure,decorate,css,get revision(){return revision;},setLoader(value){loader=value;}};
})();
