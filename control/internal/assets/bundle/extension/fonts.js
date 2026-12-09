/* Font sources and notices are included in fonts/. */
(() => {
if(globalThis.MangaFonts)return;
const nanumFonts={'nanum-brush':'나눔손글씨 붓', 'nanum-pen':'나눔손글씨 펜', 'clova-tip':'나눔손글씨 끄트머리체', 'clova-somi':'나눔손글씨 소미체', 'clova-wild':'나눔손글씨 와일드', 'clova-willow':'나눔손글씨 버드나무', 'clova-ttobak':'나눔손글씨 또박또박', 'clova-minkyeong':'나눔손글씨 예쁜 민경체',
 'clova-galmaet':'나눔손글씨 갈맷글',
 'clova-manager':'나눔손글씨 강부장님체',
 'clova-comfort':'나눔손글씨 강인한 위로',
 'clova-gyuri':'나눔손글씨 규리의 일기',
 'clova-joy':'나눔손글씨 기쁨밝음',
 'clova-yui':'나눔손글씨 김유이체',
 'clova-garden':'나눔손글씨 나무정원',
 'clova-slow':'나눔손글씨 느릿느릿체',
 'clova-dajin':'나눔손글씨 다진체',
 'clova-moon':'나눔손글씨 달의궤도',
 'clova-patriot':'나눔손글씨 대한민국 열사체',
 'clova-bond':'나눔손글씨 둥근인연',
 'clova-mother':'나눔손글씨 딸에게 엄마가',
 'clova-mago':'나눔손글씨 마고체',
 'clova-future':'나눔손글씨 미래나무',
 'clova-upright':'나눔손글씨 바른정신',
 'clova-son':'나눔손글씨 사랑해 아들',
 'clova-sanghae':'나눔손글씨 상해찬미체',
 'clova-global':'나눔손글씨 세계적인 한글',
 'clova-letter':'나눔손글씨 손편지체',
 'clova-father':'나눔손글씨 아빠의 연애편지',
 'clova-free':'나눔손글씨 아줌마 자유',
 'clova-anssang':'나눔손글씨 안쌍체',
 'clova-summer':'나눔손글씨 여름글씨',
 'clova-yedang':'나눔손글씨 예당체',
 'clova-meaning':'나눔손글씨 의미있는 한글',
 'clova-steel':'나눔손글씨 철필글씨',
 'clova-grandpa':'나눔손글씨 할아버지의나눔',
 'clova-hyeok':'나눔손글씨 혁이체',
 'clova-hyonam':'나눔손글씨 효남 늘 화이팅',
 'clova-eagle':'나눔손글씨 흰꼬리수리'
};
const heritageFonts={chosun:'조선100년체',dimibang:'영양군 음식디미방체',yisunshin:'이순신체',hallasan:'제주한라산체',imkwontaek:'KCC임권택체',myeongwon:'명원체',tteoksang:'떡상체'};
const catalog={...heritageFonts,...nanumFonts,dialogue:'바른돋움',reflective:'날개',narration:'바른바탕',shout:'여행',impact:'투호',handwritten:'민들레홀씨',stone:'돌담',shower:'소나기',serif:'산뜻바탕',kimdaegeon:'솔뫼 김대건',yeonsung:'배민 연성',heejoy:'히조이체',euljiro:'배민 을지로',anjunggeun:'독립서체 안중근',
 sowooju:'소우주', picturediary:'그림일기', nature:'자연', nightsky:'밤하늘', roundsmile:'둥근미소', milkyway:'은하수', outing:'나들이', colorpencil:'색연필',
 cleansans:'산뜻돋움', ocarina:'오카리나', freetime:'자유시간', sussticks:'수수깡', manito:'마니또', bookmark:'책갈피', boardmarker:'보드마카', dictation:'받아쓰기', relay:'이어달리기', crescent:'반달',
 chalk:'분필',certificate:'상장',straighttitle:'곧은제목',timetable:'시간표',pluspen:'더하기펜',umbrella:'우산'};
const groups=[
 {title:'돋움체',ids:['dialogue','sowooju','cleansans','ocarina','chalk','roundsmile']},
 {title:'바탕체',ids:['narration','serif','nature','certificate','chosun']},
 {title:'손글씨체',ids:['reflective','outing','picturediary','colorpencil','milkyway','nightsky','handwritten','stone','freetime','sussticks','manito','dictation','relay','crescent','yeonsung','heejoy','clova-ttobak','clova-minkyeong','nanum-pen','clova-willow','dimibang','imkwontaek',
  'clova-manager','clova-comfort','clova-gyuri','clova-joy','clova-yui','clova-garden','clova-slow','clova-dajin','clova-bond','clova-mother','clova-mago','clova-upright','clova-son','clova-global','clova-letter','clova-father','clova-anssang','clova-summer','clova-yedang','clova-meaning','clova-steel','clova-hyeok','clova-hyonam','clova-eagle']},
 {title:'강조·효과음체',ids:['shout','bookmark','boardmarker','straighttitle','timetable','impact','kimdaegeon','shower','euljiro','anjunggeun','nanum-brush','clova-tip','clova-somi','clova-wild','yisunshin','hallasan','pluspen','umbrella','myeongwon','tteoksang',
  'clova-galmaet','clova-moon','clova-patriot','clova-future','clova-sanghae','clova-free','clova-grandpa']},
{title:'추가 글꼴',ids:[]}
];
const addedFonts=new Map();
const addedIDs=groups.at(-1).ids;
const isAdded=id=>typeof id==='string'&&/^added-[a-f0-9]{64}$/.test(id);
// The publisher distributes the Hoguk family as two TTFs, both tagged weight 400.
const hoguk='added-ca8b243fd4e44cad32d633b68171c9af578674e74f74637ded0f7847031860b6';
const hogukBold='added-5bfd397650f790fd6e670d81600487cb9a1a85d8169eb1325c2a909d53812d6c';
function registerAdded(list){
 const valid=(Array.isArray(list)?list:[]).filter(font=>isAdded(font?.id)&&['ttf','otf'].includes(font.format)&&typeof font.name==='string'&&Number.isInteger(font.weight)&&font.weight>=1&&font.weight<=1000);
 const paired=valid.some(font=>font.id===hoguk)&&valid.some(font=>font.id===hogukBold);
 const entries=valid.filter(font=>!paired||font.id!==hogukBold).map(font=>{
  if(font.id===hoguk&&paired)return {...font,boldId:hogukBold};
  if(font.id===hogukBold)return {...font,weight:700};
  return font;
 });
 if(JSON.stringify(entries)===JSON.stringify([...addedFonts.values()]))return false;
 for(const id of addedIDs){
  if(entries.some(font=>font.id===id&&font.boldId===addedFonts.get(id)?.boldId))continue;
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
function populate(select,include){
 globalThis.MangaFontPreview?.bindPicker(select);
 const selected=select.value;
 for(const option of [...select.options])if(Object.hasOwn(catalog,option.value)||isAdded(option.value))option.remove();
 for(const group of groups)for(const id of group.ids){
  if(include&&!include(id))continue;
  const option=new Option(label(id),id);
  option.style.fontFamily=globalThis.MangaFontPreview?.family(id)||'';
  select.append(option);
 }
 select.value=[...select.options].some(option=>option.value===selected)?selected:'auto';
}
const ttf=new Set(['dimibang','chosun','yisunshin','hallasan','euljiro','yeonsung','heejoy','anjunggeun']);
const boldFiles=new Set(['yisunshin','heejoy','sowooju','roundsmile','outing','dictation','straighttitle']);
function fileName(id,weight=400,font=addedFonts.get(id)){
 if(font&&isAdded(id)&&['ttf','otf'].includes(font.format))return 'added/'+id.slice(6)+'.'+font.format;
 if(['imkwontaek','myeongwon','tteoksang'].includes(id)||Object.hasOwn(nanumFonts,id))return id+'.woff2';
 const face=weight===700&&boldFiles.has(id)?id+'-bold':id;
 return face+(ttf.has(id)?'.ttf':'.woff');
}
function label(id){return Object.hasOwn(heritageFonts,id)||Object.hasOwn(nanumFonts,id)||ttf.has(id)||isAdded(id)?catalog[id]:'학교안심 '+catalog[id];}
const defaultImpact='nanum-brush';
const originalWorkImpactCandidates=['kimdaegeon','shower','euljiro','anjunggeun'];
const narrationCandidates=['dialogue','narration','reflective','handwritten','stone','yeonsung','heejoy'];
const legacy=size=>`600 ${size}px "Noto Sans CJK KR", "Malgun Gothic", sans-serif`;
let loader,revision=0;const pending=new Map(),loaded=new Set();
const roles=Object.freeze({dialogue:'일반 대사',narration:'독백·서술',shout:'강조·외침',impact:'강한 효과음'});
const defaultPolicy=Object.freeze(Object.fromEntries(Object.keys(roles).map(role=>[role,{font:'auto',bold:['shout','impact'].includes(role)}])));
function normalizePolicy(input){return Object.fromEntries(Object.keys(roles).map(role=>{const p=input?.[role];return [role,{font:p?.font==='default'||Object.hasOwn(catalog,p?.font)?p.font:'auto',bold:typeof p?.bold==='boolean'?p.bold:defaultPolicy[role].bold}];}));}
// These optional faces come from the user's local font imports.
const winterOne='added-c93f4154b9c711e17cf07c14174ea9e86ece652e44a7476ddd223a68aa08ed8c';
const winterTwo='added-651ebc33f48ecada9ed458c708d3dc1e0ede06e1166b51007254d05d29c35859';
const isWorkFont=id=>id!==winterTwo&&(Object.hasOwn(catalog,id)||isAdded(id));
const handwritingOptions={
 general:{impact:['nanum-brush','clova-tip',winterTwo],narration:['nanum-pen']},
 drama:{impact:['clova-somi',winterTwo],shout:['nanum-brush']},
 slice:{impact:['clova-tip',winterOne],narration:['clova-willow']},
 clean:{impact:['clova-tip']},
 lyrical:{impact:['clova-wild',winterTwo],narration:['clova-willow']},
 rounded:{dialogue:['clova-minkyeong'],impact:['nanum-brush']},
 sketch:{dialogue:['clova-ttobak'],narration:['nanum-pen'],impact:['clova-somi',winterOne]}
};
const heritageOptions={
 general:{impact:['hallasan']},
 drama:{dialogue:['chosun'],shout:[hoguk],impact:['yisunshin','hallasan']},
 lyrical:{narration:['dimibang','imkwontaek']},
 sketch:{narration:['imkwontaek']}
};
const letteringOptions=[
 {version:9,profiles:heritageOptions},
 {version:10,profiles:{
  general:{impact:['pluspen','umbrella','myeongwon','tteoksang']},
  drama:{impact:['umbrella','myeongwon']},slice:{impact:['pluspen']},
  clean:{impact:['tteoksang'],shout:['tteoksang']},
  lyrical:{impact:['umbrella','myeongwon']},sketch:{impact:['pluspen']}
 }}
];
// The first face is used when the source has no confident shape match.
const impactPalettes={
 general:['nanum-brush','clova-galmaet','shower','hallasan','tteoksang','clova-tip'],
 drama:['yisunshin','myeongwon','kimdaegeon','hallasan','clova-patriot','anjunggeun'],
 slice:['clova-galmaet','clova-free','clova-moon','pluspen','clova-tip'],
 cleanPen:['clova-galmaet','pluspen','clova-patriot'],
 cleanBrush:['kimdaegeon','imkwontaek','clova-patriot'],
 clean:['shower','clova-moon','pluspen','tteoksang','clova-sanghae'],
 lyrical:['myeongwon','kimdaegeon','nanum-brush','umbrella','clova-future'],
 rounded:['clova-free','clova-galmaet','clova-sanghae','pluspen','clova-tip'],
 sketch:['clova-patriot','clova-grandpa','clova-somi','nanum-brush','clova-future']
};
const dialoguePalettes={
 general:{narration:['clova-comfort','clova-manager'],dialogue:['clova-slow']},
 drama:{narration:['clova-father','clova-steel'],shout:['clova-yedang']},
 slice:{narration:['clova-gyuri','clova-mother'],shout:['clova-eagle']},
 clean:{narration:['clova-yui'],dialogue:['clova-global','clova-meaning']},
 lyrical:{narration:['clova-garden','clova-letter','clova-summer'],shout:['clova-upright']},
 rounded:{dialogue:['clova-bond','clova-hyonam'],narration:['clova-mago','clova-son']},
 sketch:{dialogue:['clova-dajin','clova-joy'],narration:['clova-hyeok','clova-anssang']}
};
// Optional choices stay in the saved profile; only installed faces are used.
// Preserve the version 13–16 lists for identifying saved defaults.
const optionalImpactPalettes={
 general:[winterOne,hoguk,hogukBold],
 drama:[hoguk,hogukBold,winterTwo],
 slice:[winterOne],
 clean:[hoguk,hogukBold],
 cleanPen:[winterOne],
 cleanBrush:[winterTwo],
 lyrical:[winterTwo],
 rounded:[winterOne],
 sketch:[winterTwo]
};
const reviewedImpactCandidates={
 drama:'dimibang',
 slice:'euljiro',
 cleanPen:'timetable',
 lyrical:'imkwontaek',
 rounded:'clova-minkyeong',
 sketch:'clova-wild'
};
const workPolicyVersion=17;
const cleanBrushNewCandidates={shout:['clova-somi','hallasan'],impact:['clova-galmaet']};
const earlierCleanBrushRoles={
 dialogue:{fallback:'myeongwon',bold:false,candidates:['chosun','yisunshin']},
 narration:{fallback:'dimibang',bold:false,candidates:['clova-yedang','clova-garden']},
 shout:{fallback:'yisunshin',bold:true,candidates:['chosun','clova-grandpa']}
};
const cleanPenAdditions={shout:'chalk',narration:'clova-steel',impact:'clova-sanghae'};
// Each call gives settings and the editor independent, editable role rules.
function roleRule(fallback,bold=false,candidates=[]){return {fallback,bold,candidates:[...candidates]};}
const workSets={
 general:{label:'일반',dialogue:'dialogue',narration:'reflective',shout:'shout',dialogueOptions:['cleansans'],shoutOptions:['straighttitle'],narrationOptions:narrationCandidates.filter(id=>!['dialogue','narration','reflective'].includes(id)),effects:originalWorkImpactCandidates},
 drama:{label:'극화',dialogue:'narration',narration:'serif',shout:'narration',dialogueOptions:['serif'],shoutOptions:['certificate','nature'],narrationOptions:['narration'],effects:['kimdaegeon','anjunggeun']},
 slice:{label:'생활만화',dialogue:'reflective',narration:'heejoy',shout:'reflective',dialogueOptions:['yeonsung'],narrationOptions:['yeonsung','reflective','handwritten'],shoutOptions:['yeonsung'],impact:'euljiro',effects:['shower','impact']},
 clean:{label:'단정한 대사',dialogue:'chalk',shout:'ocarina',narration:'picturediary',impact:'shower',
  dialogueOptions:['cleansans','ocarina'],shoutOptions:['boardmarker','straighttitle'],narrationOptions:['freetime','dictation'],effects:['impact','kimdaegeon','anjunggeun']},
 cleanPen:{label:'단정한 대사2',dialogue:'sussticks',shout:'bookmark',narration:'clova-eagle',
  dialogueOptions:['clova-eagle','clova-hyonam'],shoutOptions:['ocarina','milkyway'],narrationOptions:['clova-global','clova-yui']},
 cleanBrush:{label:'단정한 대사3',dialogue:'dictation',shout:'yisunshin',narration:'dimibang',impact:'kimdaegeon',
  dialogueOptions:['chosun','clova-steel','narration'],shoutOptions:['chosun','clova-grandpa','myeongwon'],
  narrationOptions:['clova-yedang','clova-garden','certificate','clova-manager'],
  effects:['imkwontaek','clova-patriot']},
 lyrical:{label:'서정적인 극화',dialogue:'serif',shout:'nature',shoutBold:false,narration:'nightsky',
  dialogueOptions:['narration'],shoutOptions:['certificate','boardmarker'],narrationOptions:['stone']},
 rounded:{label:'둥근 생활만화',dialogue:'roundsmile',shout:'roundsmile',narration:'milkyway',
  dialogueOptions:['freetime'],shoutOptions:['dictation','timetable'],narrationOptions:['reflective']},
 sketch:{label:'손글씨 생활만화',dialogue:'outing',shout:'outing',narration:'colorpencil',
  dialogueOptions:['sussticks'],shoutOptions:['bookmark','timetable'],narrationOptions:['handwritten']}
};
const workPresets=Object.freeze(Object.fromEntries(Object.entries(workSets).map(([id,set])=>[id,set.label])));
function presetPolicy(preset,version=workPolicyVersion,available=id=>Object.hasOwn(catalog,id)){
 if(!Object.hasOwn(workSets,preset))return null;
 const set=workSets[preset];
 const profile={version,preset,roles:{
  dialogue:roleRule(set.dialogue,false,set.dialogueOptions),
  narration:roleRule(set.narration,false,set.narrationOptions),
  shout:roleRule(set.shout,set.shoutBold??true,set.shoutOptions),
  impact:roleRule(set.impact||defaultImpact,true,set.effects||['shower','kimdaegeon'])
 }};
 for(const [role,ids] of Object.entries(handwritingOptions[preset]||{})){
  profile.roles[role].candidates.push(...ids.filter(available));
 }
 for(const {profiles} of letteringOptions){
  for(const [role,ids] of Object.entries(profiles[preset]||{})){
   profile.roles[role].candidates.push(...ids.filter(available));
  }
 }
 const effect=profile.roles.impact;
 effect.candidates=effect.candidates.filter(id=>id!==effect.fallback&&id!=='impact');
 effect.candidates.push('impact');
 if(version>=11){
  const [fallback,...candidates]=impactPalettes[preset];
  profile.roles.impact=roleRule(fallback,true,candidates);
  for(const [role,choices] of Object.entries(dialoguePalettes[preset]||{}))profile.roles[role].candidates.push(...choices);
 }
 if(preset==='cleanPen'&&version>=12){
  for(const [role,id] of Object.entries(cleanPenAdditions))profile.roles[role].candidates.push(id);
 }
 if(version>=13){
  const optional=optionalImpactPalettes[preset];
  profile.roles.impact.candidates.push(...(version>=17?optional.map(id=>id===winterTwo?winterOne:id):optional));
 }
 if(version>=14&&reviewedImpactCandidates[preset])profile.roles.impact.candidates.push(reviewedImpactCandidates[preset]);
 if(preset==='cleanBrush'){
  if(version<15){
   for(const [role,rule] of Object.entries(earlierCleanBrushRoles))profile.roles[role]=roleRule(rule.fallback,rule.bold,rule.candidates);
  }
  if(version>=16){
   for(const [role,ids] of Object.entries(cleanBrushNewCandidates))profile.roles[role].candidates.push(...ids);
  }
 }
 return profile;
}
function usesPreviousRoleDefault(input,role,rule,current){
 const {preset,version}=input,{fallback,candidates}=rule;
 if(!Array.isArray(candidates))return false;
 const addsCleanPenCandidate=version===11&&preset==='cleanPen'&&Object.hasOwn(cleanPenAdditions,role);
 const addsImpactCandidate=role==='impact'&&(version===11||version===12||(version===13&&Object.hasOwn(reviewedImpactCandidates,preset)));
 const updatesCleanBrush=preset==='cleanBrush'&&(
  version===14&&Object.hasOwn(earlierCleanBrushRoles,role)||
  (version===14||version===15)&&Object.hasOwn(cleanBrushNewCandidates,role)
 );
 if(addsCleanPenCandidate||addsImpactCandidate||updatesCleanBrush){
  const old=presetPolicy(preset,version).roles[role];
  return old.fallback===fallback&&old.candidates.length===candidates.length&&old.candidates.every(id=>candidates.includes(id));
 }
 if(role==='impact'&&version>=13&&version<17&&optionalImpactPalettes[preset].includes(winterTwo)){
  const old=presetPolicy(preset,version).roles.impact;
  return old.fallback===fallback&&old.candidates.length===candidates.length&&old.candidates.every((id,index)=>id===candidates[index]);
 }
 if((version??0)>=11)return false;
 // The settings form used to save checkboxes in display order. Recognize both
 // serializations, including optional faces installed when the work was saved.
 current=presetPolicy(preset,10,id=>isAdded(id)?candidates.includes(id):Object.hasOwn(catalog,id)).roles[role];
 if(fallback===current.fallback&&candidates.length===current.candidates.length){
  const displayOrder=groups.flatMap(group=>group.ids).filter(id=>current.candidates.includes(id));
  if([current.candidates,displayOrder].some(order=>order.length===candidates.length&&order.every((id,i)=>id===candidates[i])))return true;
 }
 // Reconstruct the shipped candidate list at each earlier version.
 let previous=current.candidates;
 for(let i=letteringOptions.length-1;i>=0;i--){
  const update=letteringOptions[i],added=update.profiles[preset]?.[role];
  if((version??0)>=update.version)break;
  if(!added?.length)continue;
  previous=previous.filter(id=>!added.includes(id));
  if(fallback===current.fallback&&previous.length===candidates.length&&
     previous.every((id,index)=>id===candidates[index]))return true;
 }
 const additions=handwritingOptions[preset]?.[role];
 if(role==='impact'&&(version??0)<8&&fallback===(workSets[preset].impact||'impact')){
  const old=[...(workSets[preset].effects||['shower','kimdaegeon'])];
  // Imported preset candidates could only have been saved when installed.
  if(version===7)old.push(...(additions||[]).filter(id=>!isAdded(id)||candidates.includes(id)));
  if(old.length===candidates.length&&old.every(id=>candidates.includes(id)))return true;
 }
 if((version??0)<7&&additions&&fallback===current.fallback){
  const original=previous.filter(id=>!additions.includes(id));
  if(original.length===candidates.length&&original.every(id=>candidates.includes(id)))return true;
 }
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
 if(input?.preset==='cleanNarrow')return presetPolicy('cleanPen');
 if(input?.preset==='clean2'||input?.preset==='clean3')return presetPolicy('clean');
 const defaults=presetPolicy(input?.preset);
 if(!defaults)return null;
 for(const role of Object.keys(roles)){
  const r=input.roles?.[role],d=defaults.roles[role];
  if(!r)continue;
  // Migrate old preset defaults while retaining custom weights and font selections.
  const previousDefault=usesPreviousRoleDefault(input,role,r,d);
  let fallback=d.fallback;
  if(!previousDefault){
   if(r.fallback===winterTwo&&addedFonts.has(winterOne))fallback=winterOne;
   else if(r.fallback==='default'||isWorkFont(r.fallback))fallback=r.fallback;
  }
  defaults.roles[role]={
   fallback,
   bold:typeof r.bold==='boolean'?r.bold:d.bold,
   candidates:!previousDefault&&Array.isArray(r.candidates)?[...new Set(r.candidates.filter(id=>isWorkFont(id)&&id!==fallback))]:d.candidates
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
 if((role==='impact'||region.restorationScope==='sound-effect')&&effect&&short)return 'impact';
 if(role==='narration'&&!effect)return 'narration';
 if(role==='shout'&&short&&!effect)return 'shout';
 return 'dialogue';
}
const defaultChoice=role=>role==='narration'?'reflective':role==='impact'?defaultImpact:role;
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
 if(source?.version===1&&source.choice!==winterTwo&&source.key===sourceKey(region)&&Object.hasOwn(catalog,source.choice)&&(!rule||rule.candidates.includes(source.choice)))return source.choice;
 return rule?.fallback||defaultChoice(role);
}
const soundBackups=['kimdaegeon','shower'];
function usesAutomaticSoundFont(r,target){
 return target==='Korean'&&!workPolicy&&policy.impact.font==='auto'&&r?.restorationScope==='sound-effect'&&category(r)==='impact'&&
  (!r.fontChoice||r.fontChoice==='auto')&&pageDefaults(r._pageFontDefaults).font==='auto';
}
// Some publisher TTFs have a single format-0 kern subtable whose declared
// length exceeds its table. Keep the source files intact. Correct only this
// redundant header when the pair count accounts for the entire table.
function browserFontBytes(bytes,id){
 if(!['dimibang','yisunshin',hoguk,hogukBold].includes(id))return bytes;
 const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
 if(data.length<12)return bytes;
 const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
 const count=view.getUint16(4);
 if(view.getUint32(0)!==0x00010000||12+16*count>data.length)return bytes;
 let kernEntry=0,head=0;
 for(let i=0;i<count;i++){
  const entry=12+i*16,tag=view.getUint32(entry),offset=view.getUint32(entry+8),length=view.getUint32(entry+12);
  if(offset+length>data.length)return bytes;
  if(tag===0x6b65726e)kernEntry=entry;
  if(tag===0x68656164&&length>=54)head=offset;
 }
 if(!kernEntry||!head)return bytes;
 const offset=view.getUint32(kernEntry+8),size=view.getUint32(kernEntry+12);
 if(size<18||size-4>65535||view.getUint32(offset)!==1||view.getUint16(offset+4)!==0||view.getUint16(offset+8)!==1)return bytes;
 const declared=view.getUint16(offset+6),actual=size-4;
 if(declared<=actual||18+6*view.getUint16(offset+10)!==size)return bytes;
 const copy=data.slice(),out=new DataView(copy.buffer,copy.byteOffset,copy.byteLength),delta=actual-declared;
 out.setUint16(offset+6,actual);
 out.setUint32(kernEntry+4,view.getUint32(kernEntry+4)+delta);
 out.setUint32(head+8,view.getUint32(head+8)-2*delta);
 return copy;
}
// Extension pages can declare packaged faces without fetching their bytes until
// visible. The picker and the canvas share the same loaded FontFace objects.
const declaredFaces=new Map();
function declarePickerFace(id){
 if(!Object.hasOwn(catalog,id)||globalThis.location?.protocol!=='chrome-extension:'||
    isAdded(id)||id==='dimibang'||id==='yisunshin')return false;
 if(declaredFaces.has(id))return true;
 const faces=(boldFiles.has(id)?[400,700]:[400]).map(weight=>{
  const url=chrome.runtime.getURL('fonts/'+fileName(id,weight));
  const face=new FontFace('MangaSchool_'+id,'url("'+url+'")',{weight:String(weight)});
  document.fonts.add(face);
  return face;
 });
 declaredFaces.set(id,faces);return true;
}
async function bundledFontBytes(id,weight){
 const response=await fetch(chrome.runtime.getURL('fonts/'+fileName(id,weight)));
 if(!response.ok)throw Error('Font unavailable');
 return response.arrayBuffer();
}
async function ensure(result,light=result._fontLight===true){
 if(light||!loader||typeof FontFace==='undefined')return;
 const ids=new Set(result.regions.map(r=>choice(withPage(r,result),result.target,light)));
 await Promise.all([...ids].filter(id=>id!=='default').map(id=>{
  if(!pending.has(id))pending.set(id,(async()=>{
   try{
    if(declaredFaces.has(id)){
     await Promise.all(declaredFaces.get(id).map(face=>face.load()));
     loaded.add(id);revision++;return;
    }
    const faces=[];
    const added=addedFonts.get(id);
    for(const weight of (boldFiles.has(id)||added?.boldId)?[400,700]:[added?.weight||400]){
     const faceId=weight===700&&added?.boldId?added.boldId:id;
     const data=globalThis.location?.protocol==='chrome-extension:'&&!isAdded(faceId)
      ? await bundledFontBytes(faceId,weight) : await loader(faceId,weight);
     const bytes=typeof data==='string'?Uint8Array.from(atob(data.slice(data.indexOf(',')+1)),c=>c.charCodeAt(0)):data;
     faces.push(await new FontFace('MangaSchool_'+id,browserFontBytes(bytes,faceId),{weight:String(weight)}).load());
    }
    if(added&&(!addedFonts.has(id)||added.boldId!==addedFonts.get(id).boldId))return;
    for(const face of faces)document.fonts.add(face);
    loaded.add(id);revision++;
   }catch(error){pending.delete(id);console.warn('Manga font fallback:',id,error.message);}
  })());
  return pending.get(id);
 }));
 // A missing optional face must not silently turn automatic Korean effects
 // into system sans. These fallbacks are bundled with the extension.
 if(result.regions.some(source=>{
  const r=withPage(source,result);return usesAutomaticSoundFont(r,result.target)&&!loaded.has(choice(r,result.target));
 })){
  for(const id of soundBackups){
   if(soundBackups.some(face=>loaded.has(face)))break;
   if(!ids.has(id))await ensure({target:'Korean',regions:[{fontChoice:id}]});
  }
 }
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
function css(size,region){
 let id=region?._fontId;
 if(region&&!region._fontLight&&!loaded.has(id)&&usesAutomaticSoundFont(region,region._fontTarget))id=soundBackups.find(face=>loaded.has(face));
 return loaded.has(id)?`${weight(region)} ${size}px "MangaSchool_${id}", "Noto Sans CJK KR", "Malgun Gothic", sans-serif`:!region?._fontLight?`${weight(region)} ${size}px "Noto Sans CJK KR", "Malgun Gothic", sans-serif`:legacy(size);}
// Source-image shape matching is conservative: ambiguity retains the existing
// typography policy. This is not a semantic guess from the translated sentence.
// A face can have expressive Kana while its Hangul looks quite different.
function soundGlyphs(r){
 if(r.restorationScope!=='sound-effect'||typeof r.translation!=='string')return '';
 return [...new Set(r.translation.normalize('NFC').match(/[가-힣]/gu))].slice(0,4).join('');
}
const optionalAutomaticImpact=[winterOne,hoguk,hogukBold];
function sourceKey(r){
 const role=category(r),key=[role==='impact'?10:role==='narration'?7:6,r.text,r.bbox,role,r.type];
 if(r.restorationScope==='sound-effect'){
  const mask=r.restorationMask,glyph=soundGlyphs(r);
  if(glyph)key.push('target-ink-v2',glyph,weight(r));
  key.push('owned-ink-v1',mask?.maskPixels,mask?.characterSize,mask?.sourceEffectPaint?.fill,mask?.sourceEffectPaint?.stroke);
 }
 const rule=workPolicy?.[role];
 if(rule)key.push(rule.fallback,rule.candidates);
 else if(role==='impact')key.push(optionalAutomaticImpact.filter(id=>addedFonts.has(id)));
 return JSON.stringify(key);
}
function candidatesFor(r){
 const rule=workPolicy?.[category(r)];
 if(rule)return [rule.fallback==='default'?'dialogue':rule.fallback,...rule.candidates];
 if(r.type==='effect')return [defaultImpact,...originalWorkImpactCandidates,'clova-galmaet','clova-patriot','clova-tip','clova-somi','clova-wild','hallasan','yisunshin','pluspen','umbrella','myeongwon','tteoksang',...optionalAutomaticImpact.filter(id=>addedFonts.has(id)),'impact'];
 return [...narrationCandidates,'nanum-pen','clova-willow','clova-letter'];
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
 if(!best||best[1]>=.24||!runner)return null;
 // Tuho is a reserve face for effects with a distinctly matching source shape.
 const margin=role==='impact'&&best[0]==='impact'&&best[1]>.001&&rule?.fallback!=='impact' ? .035 : .012;
 if(runner[1]-best[1]<=margin)return null;
 if(rule){
  const fallback=rule.fallback==='default'?'dialogue':rule.fallback;
  if(!rule.candidates.includes(best[0])||!scores.has(fallback)||scores.get(fallback)-best[1]<=.025)return null;
 }else if(role==='narration'){
  const printed=Math.min(scores.get('dialogue')??Infinity,scores.get('narration')??Infinity);
  if(['dialogue','narration'].includes(best[0])||printed-best[1]<=.025)return null;
 }
 return {choice:best[0],distance:best[1],margin:runner[1]-best[1]};
}
// Elongation marks and the gaps between repeated letters can dominate a
// whole-box match. Compare compact source components at template scale.
function soundGlyphFeatures(data,w,h){
 const seen=new Uint8Array(w*h),queue=new Int32Array(w*h),parts=[];
 for(let n=0;n<seen.length;n++){
  if(seen[n]||!data[n*4+3])continue;
  let count=1,l=w,r=0,t=h,b=0;queue[0]=n;seen[n]=1;
  for(let i=0;i<count;i++){
   const at=queue[i],x=at%w,y=Math.floor(at/w);
   l=Math.min(l,x);r=Math.max(r,x+1);t=Math.min(t,y);b=Math.max(b,y+1);
   for(let yy=Math.max(0,y-1);yy<=Math.min(h-1,y+1);yy++)for(let xx=Math.max(0,x-1);xx<=Math.min(w-1,x+1);xx++){
    const j=yy*w+xx;if(!seen[j]&&data[j*4+3]){seen[j]=1;queue[count++]=j;}
   }
  }
  const width=r-l,height=b-t,density=count/(width*height);
  if(Math.min(width,height)<10||width/height<.48||width/height>1.9||density<.16||density>.8)continue;
  // Keep only the largest three components, not a second copy of the crop.
  if(parts.length===3&&count<=parts[2].count)continue;
  const pixels=queue.slice(0,count);
  parts.push({count,l,t,width,height,pixels});parts.sort((a,b)=>b.count-a.count);parts.length=Math.min(3,parts.length);
 }
 if(parts.length<2)return [];
 const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
 const ctx=canvas.getContext('2d',{willReadFrequently:true}),features=[];
 for(const p of parts){
  if(p.count<parts[0].count*.32)continue;
  const tile=document.createElement('canvas');tile.width=p.width;tile.height=p.height;
  const tc=tile.getContext('2d'),image=tc.createImageData(p.width,p.height);
  for(const at of p.pixels)image.data[((Math.floor(at/w)-p.t)*p.width+(at%w-p.l))*4+3]=255;
  tc.putImageData(image,0,0);
  const scale=38/Math.max(p.width,p.height);ctx.clearRect(0,0,64,64);ctx.drawImage(tile,3,3,p.width*scale,p.height*scale);
  const f=shapeDescriptor(ctx.getImageData(0,0,64,64).data,64,64,1);if(f)features.push(f);
  tile.width=tile.height=0;
 }
 canvas.width=canvas.height=0;return features.length>=2?features:[];
}
function matchSoundGlyphs(data,w,h,glyphs,fonts,r,rule,whole){
 // The original comparison remains useful for faces with a very close match.
 if(whole?.distance<.09)return whole;
 const samples=soundGlyphFeatures(data,w,h);
 const preferred=[winterOne,'kimdaegeon','clova-somi','clova-tip','anjunggeun','clova-wild',defaultImpact];
 const ids=rule?fonts:[...new Set([...preferred.filter(id=>fonts.includes(id)),...fonts])];
 const scores=ids.map(id=>({choice:id,distance:0}));
 if(samples.length&&scores.length){
  const requested=weight(r);
  for(const glyph of glyphs){
   const refs=templateShapes(glyph,1,ids).filter(ref=>ref.weight===requested);
   for(const s of scores){
    const ref=refs.find(t=>t.id===s.choice);
    if(!ref){s.distance=Infinity;continue;}
    s.distance+=samples.reduce((sum,f)=>sum+shapeDistance(f,ref.features),0)/(samples.length*glyphs.length);
   }
  }
  const best=Math.min(...scores.map(s=>s.distance));
  const prior=scores.find(s=>s.choice===whole?.choice);
  const improvesPrior=prior&&best<=.45&&prior.distance-best>=.065;
  if(best<=.33||improvesPrior){
   // Within measurement uncertainty prefer an expressive lettering face.
   const match=scores.find(s=>s.distance<=best+.04&&(s.choice!=='impact'||s.distance+.035<Math.min(...scores.filter(t=>t!==s).map(t=>t.distance))));
   if(match){
    const fallback=rule&&scores.find(s=>s.choice===(rule.fallback==='default'?'dialogue':rule.fallback));
    if(!rule||(rule.candidates.includes(match.choice)&&fallback&&fallback.distance-match.distance>.025))return {...match,method:'source-to-hangul'};
   }
  }
 }
 if(whole)return whole;
 if(rule)return null;
 const choice=preferred.find(id=>fonts.includes(id));
 return choice?{choice,method:'sound-lettering-fallback'}:null;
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
// Read the fill and rim only where the restoration mask owns the original
// pixels. Project the crop into the sorted mask runs without a page-size bitmap.
function soundInk(data,w,h,box,mask){
 const paint=mask.sourceEffectPaint,bounds=mask.bounds,runs=mask.runs;
 if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isInteger)||!Array.isArray(runs)||!runs.length||runs.length%2||!/^#[0-9a-f]{6}$/i.test(paint?.fill))return null;
 const [left,top,right,bottom]=bounds,mw=right-left;
 if(mw<=0||bottom<=top)return null;
 const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
 const fill=rgb(paint.fill),rim=/^#[0-9a-f]{6}$/i.test(paint.stroke)?rgb(paint.stroke):null;
 const sx=(box[2]-box[0])/w,sy=(box[3]-box[1])/h;
 const types=new Uint8Array(w*h);
 const distance=(j,c)=>Math.max(Math.abs(data[j]-c[0]),Math.abs(data[j+1]-c[1]),Math.abs(data[j+2]-c[2]));
 let run=0,body=0;
 for(let y=0;y<h;y++){
  const row=Math.floor(box[1]+(y+.5)*sy)-top;if(row<0||row>=bottom-top)continue;
  for(let x=0;x<w;x++){
   const col=Math.floor(box[0]+(x+.5)*sx)-left;if(col<0||col>=mw)continue;
   const pos=row*mw+col;
   while(run<runs.length&&runs[run]+runs[run+1]<=pos)run+=2;
   if(run>=runs.length||pos<runs[run])continue;
   const n=y*w+x,j=n*4;
   const f=distance(j,fill),r=rim?distance(j,rim):Infinity;
   if(f<=48&&f<r){types[n]=1;body++;}
   else if(r<=48&&r<f)types[n]=2;
  }
 }
 if(body<24)return null;
 // A complete fill/rim/background crossing measures one visible side of
 // the outline. Shorter crossings reduce bias from cutting a rim obliquely.
 const widths=[];
 function crossings(start,step,count,scale){
  for(let i=1;i<count-1;i++){
   if(types[start+i*step]!==2)continue;
   const first=i;
   while(i+1<count&&types[start+(i+1)*step]===2)i++;
   if(i+1===count)break;
   const a=types[start+(first-1)*step],b=types[start+(i+1)*step];
   if(a+b===1)widths.push((i-first+1)*scale);
  }
 }
 if(rim&&mask.characterSize>0){
  for(let y=0;y<h;y++)crossings(y*w,1,w,sx);
  for(let x=0;x<w;x++)crossings(x,w,h,sy);
 }
 let outlineRatio;
 if(widths.length>=16){
  widths.sort((a,b)=>a-b);
  // Canvas centers strokeText on the contour; fillText covers the inner half.
  outlineRatio=Math.max(.012,Math.min(.18,2*widths[Math.floor(widths.length*.35)]/mask.characterSize));
 }
 // A pale fill can match paper outside the outline even inside the padded
 // restoration mask. Use enclosed fill for individual glyph comparisons.
 let enclosed;
 if(Math.min(...fill)>165&&rim&&Math.max(...rim)<100){
  const outside=new Uint8Array(types.length),queue=new Int32Array(types.length);let end=0;
  const visit=n=>{if(!outside[n]&&types[n]!==2){outside[n]=1;queue[end++]=n;}};
  for(let x=0;x<w;x++){visit(x);visit((h-1)*w+x);}
  for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1);}
  for(let i=0;i<end;i++){
   const n=queue[i],x=n%w;if(x)visit(n-1);if(x+1<w)visit(n+1);if(n>=w)visit(n-w);if(n+w<types.length)visit(n+w);
  }
  let count=0;for(let i=0;i<types.length;i++)if(types[i]===1&&!outside[i])count++;
  if(count>=24&&count>=body*.12)enclosed=outside;
 }
 for(let i=0;i<types.length;i++){
  const j=i*4;data[j]=data[j+1]=data[j+2]=0;data[j+3]=types[i]===1?255:0;
 }
 return {outlineRatio,enclosed};
}
function shapeDistance(a,b){const scales=[.35,.08,.5,.5,.15,.08,.10];return a.reduce((n,v,i)=>n+Math.min(2,Math.abs(v-b[i])/scales[i]),0)/a.length;}
const shapeTemplates=new Map();
// For these Korean lettering faces, the Kana/Han glyphs are either absent or use
// generic forms. Sample the face's own Hangul strokes for a cross-script match.
const hangulPrototypes=new Set(['heejoy','anjunggeun','imkwontaek','dimibang','chosun','yisunshin','pluspen','umbrella','tteoksang','myeongwon',...Object.keys(nanumFonts)]);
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
  const features=shapeDescriptor(ctx.getImageData(0,0,c.width,c.height).data,c.width,c.height,chars.length);if(features)out.push({id,weight,features});
 }
 c.width=c.height=0;if(shapeTemplates.size>=64)shapeTemplates.clear();shapeTemplates.set(key,out);return out;
}
const sourceInside=(r,result,geometry)=>r.type==='text'&&!!geometry?.bubbles?.some(bg=>globalThis.MangaRender?.coverage(bg,result,r.bbox)>=.9);
const analysisTasks=new WeakMap();
async function analyze(result,original,geometry,light=false,restoration){
 if(light||result.target!=='Korean'||!original||pageDefaults(result.fontDefaults).font!=='auto')return false;
 const proofs=new Map((restoration?.regions||[]).filter(m=>m.scope==='sound-effect'&&m.proof==='instance-and-glyphs-v1').map(m=>[m.id,m]));
 const rules=[];
 for(const source of result.regions){
  const mask=proofs.get(source.id);
  const confirmed=mask&&source.type==='effect'&&source.mode==='tooltip'&&!source.displayOverride&&!source.layoutOverride&&!source.textEdited&&mask.sourceText===source.text&&mask.sourceTranslation===source.translation&&JSON.stringify(mask.sourceBox)===JSON.stringify(source.bbox);
  const displayed=globalThis.MangaRender?.editedSound?.(source)||source;
  const r=withPage(confirmed?{...source,restorationScope:'sound-effect',restorationMask:mask,translation:mask.translation}:displayed,result);
  if(!sourceEligible(r))continue;
  const key=sourceKey(r),inside=sourceInside(r,result,geometry);
  if(source.sourceTypography?.key===key&&source.sourceTypography.inside===inside)continue;
  const role=category(r);rules.push({source,r,key,inside,role,mask:r.restorationScope==='sound-effect'?r.restorationMask:null,fonts:candidatesFor(r),rule:workPolicy?.[role]});
 }
 if(!rules.length)return false;
 if(analysisTasks.has(result))return analysisTasks.get(result);
 const task=(async()=>{
  const ids=[...new Set(rules.flatMap(item=>item.fonts))];
  await ensure({target:'Korean',regions:ids.map(fontChoice=>({fontChoice}))});
  const im=new Image();im.src=original;await im.decode();if(im.width!==result.width||im.height!==result.height)return false;let changed=false;
  for(const {source,r,key,inside,role,mask,fonts,rule} of rules){
   await new Promise(resolve=>setTimeout(resolve,0));
   if(key!==sourceKey(r))continue;
   const text=r.text.replace(/\s/gu,''),b=r.bbox,chars=[...text];let selected,ink;
   if(chars.length>=(r.restorationScope==='sound-effect'?1:r.type==='effect'?2:6)&&chars.length<=64&&b.length===4&&b.every(Number.isFinite)&&b[0]>=0&&b[1]>=0&&b[2]<=result.width&&b[3]<=result.height&&b[2]>b[0]&&b[3]>b[1]&&Math.sqrt((b[2]-b[0])*(b[3]-b[1])/chars.length)>=20){
    // Narration inside a normal balloon keeps the established body typography.
    if(!inside||rule&&role!=='narration'){
     const scale=Math.min(1,512/Math.max(b[2]-b[0],b[3]-b[1])),w=Math.max(1,Math.round((b[2]-b[0])*scale)),h=Math.max(1,Math.round((b[3]-b[1])*scale)),c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,b[0],b[1],b[2]-b[0],b[3]-b[1],0,0,w,h);
     const data=ctx.getImageData(0,0,w,h).data;
     if(mask)ink=soundInk(data,w,h,b,mask);
     const features=(!mask?.runs?.length||ink)&&shapeDescriptor(data,w,h,chars.length);
     if(features){
      const available=fonts.filter(id=>loaded.has(id));
      selected=matchShape(features,text,w/h,available,role,rule);
      const glyphs=ink&&soundGlyphs(r);
      if(glyphs){
       if(ink.enclosed)for(let i=0;i<ink.enclosed.length;i++)if(ink.enclosed[i])data[i*4+3]=0;
       selected=matchSoundGlyphs(data,w,h,glyphs,available,r,rule,selected);
      }
     }
     c.width=c.height=0;
    }
   }
   source.sourceTypography={version:1,key,inside,method:'source-image-shape',...(ink?.outlineRatio?{outlineRatio:ink.outlineRatio,sourceFill:mask.sourceEffectPaint.fill,sourceStroke:mask.sourceEffectPaint.stroke}:{}),...(selected||{choice:null})};changed=true;
  }
  return changed;
 })();analysisTasks.set(result,task);try{return await task;}finally{analysisTasks.delete(result);}
}

globalThis.MangaFonts={isLoaded:id=>loaded.has(id),declarePickerFace,fileName,label,registerAdded,isAdded,isWorkFont,populate,workPresets,presetPolicy,normalizeWorkPolicy,defaultChoice,pageDefaults,withPage,configure,normalizePolicy,defaultPolicy,roles,category,analyze,shapeDescriptor,shapeDistance,sourceKey,catalog,groups,choice,weight,ensure,decorate,css,get revision(){return revision;},setLoader(value){loader=value;}};
})();
