const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const c={};vm.createContext(c);vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/fonts.js'),'utf8'),c);const f=c.MangaFonts;
const row=(role,translation='고마워!')=>({fontStyle:{role,version:1},translation});
for(const role of ['dialogue','friendly','reflective','unknown'])assert.equal(f.choice(row(role),'Korean'),'dialogue');
assert.equal(f.choice(row('narration'),'Korean'),'reflective');assert.equal(f.choice(row('shout','멈춰!'),'Korean'),'shout');
assert.equal(f.choice(row('shout','아주 긴 설명을 계속하는 대사에는 과도한 강조 글꼴을 사용하지 않습니다.'),'Korean'),'dialogue');
assert.equal(f.choice(row('dialogue','멈춰!!!'),'Korean'),'dialogue');assert.equal(f.choice({...row('shout'),type:'effect'},'Korean'),'dialogue');
for(const id of Object.keys(f.catalog)){
 const r={...row('dialogue'),fontChoice:id};assert.equal(f.choice(r,'Korean'),id);assert.equal(f.choice(r,'English'),id);assert.equal(f.choice(r,'Korean',true),'default');assert.equal(r.fontChoice,id);
}
assert.equal(f.choice(row('narration'),'English'),'default');assert.equal(f.choice({...row('narration'),fontChoice:'default'},'Korean'),'default');
assert.equal(f.choice({...row('impact','콰앙!'),type:'effect'},'Korean'),'nanum-brush');
assert.equal(f.choice(row('impact','콰앙!'),'Korean'),'dialogue');
assert.equal(f.choice({...row('impact','콰앙!'),type:'effect',textVerification:{role:'DIALOGUE'}},'Korean'),'dialogue');
assert.equal(f.choice({...row('impact','쾅'.repeat(25)),type:'effect'},'Korean'),'dialogue');
console.log('PASS restrained automatic policy, legacy results, short emphasis, manual overrides and lightweight preservation');

assert.equal(f.choice({fontChoice:'friendly'},'Korean'),'dialogue');assert.equal(f.choice({fontChoice:'friendly'},'English'),'dialogue');assert.equal(f.catalog.reflective,'날개');assert.equal(f.catalog.shout,'여행');assert.equal(Object.hasOwn(f.catalog,'friendly'),false);

// Page defaults are inherited independently; explicit region choices still win.
const pageResult={target:'Korean',fontDefaults:{font:'serif',weight:700},regions:[row('dialogue'),{...row('dialogue'),fontChoice:'stone',fontWeight:400}]};
const pageBefore=JSON.stringify(pageResult),pageRows=f.decorate(pageResult).regions;
assert.equal(pageRows[0]._fontId,'serif');assert.equal(f.weight(pageRows[0]),700);assert.equal(pageRows[1]._fontId,'stone');assert.equal(f.weight(pageRows[1]),400);assert.equal(JSON.stringify(pageResult),pageBefore);
assert(f.decorate(pageResult,true).regions.every(r=>r._fontId==='default'&&f.weight(r)===400));
const invalid=f.decorate({...pageResult,fontDefaults:{font:'invalid',weight:999}}).regions;assert.equal(invalid[0]._fontId,'dialogue');assert.equal(f.weight(invalid[0]),400);
console.log('PASS page defaults precedence, independent weights, invalid defaults, lightweight and nonmutation');

const storyFont=f.presetPolicy('drama');
assert.equal(storyFont.roles.dialogue.fallback,'narration');
const slice=f.presetPolicy('slice');
assert.equal(slice.roles.dialogue.fallback,'reflective');
assert.deepEqual(Array.from(slice.roles.dialogue.candidates),['yeonsung']);
const oldSlice={preset:'slice',roles:{dialogue:{fallback:'yeonsung',candidates:[],bold:true},narration:{fallback:'stone',candidates:[]}}};
const upgraded=f.normalizeWorkPolicy(oldSlice);
assert.equal(upgraded.roles.dialogue.fallback,'reflective');
assert.deepEqual(Array.from(upgraded.roles.dialogue.candidates),['yeonsung']);
assert.equal(upgraded.roles.dialogue.bold,true);
assert.equal(upgraded.roles.narration.fallback,'stone');
oldSlice.roles.dialogue.candidates=['handwritten'];
assert.equal(f.normalizeWorkPolicy(oldSlice).roles.dialogue.fallback,'yeonsung');
assert.equal(f.normalizeWorkPolicy({...oldSlice,version:slice.version,roles:{dialogue:{fallback:'yeonsung',candidates:[]}}}).roles.dialogue.fallback,'yeonsung');
assert.equal(f.presetPolicy('general').roles.dialogue.fallback,'dialogue');
storyFont.roles.narration={fallback:'serif',bold:true,candidates:['stone','stone','unknown','serif']};
assert.deepEqual(Array.from(f.normalizeWorkPolicy(storyFont).roles.narration.candidates),['stone']);
f.configure({dialogue:{font:'shout',bold:true}},storyFont);
assert.equal(f.choice(row('dialogue'),'Korean'),'narration');
assert.equal(f.weight(row('dialogue')),400);
const narration=row('narration');
assert.equal(f.choice(narration,'Korean'),'serif');
assert.equal(f.weight(narration),700);
narration.sourceTypography={version:1,key:f.sourceKey(narration),choice:'stone'};
assert.equal(f.choice(narration,'Korean'),'stone');
assert.equal(f.choice(narration,'English'),'default');
assert.equal(f.choice(narration,'Korean',true),'default');
assert.equal(f.choice({...narration,fontChoice:'handwritten'},'Korean'),'handwritten');
assert.equal(f.choice(f.withPage(narration,{fontDefaults:{font:'dialogue'}}),'Korean'),'dialogue');
storyFont.roles.narration.candidates=[];
f.configure({},storyFont);
assert.equal(f.choice(narration,'Korean'),'serif');
f.configure({dialogue:{font:'shout',bold:true}},null);
assert.equal(f.choice(row('dialogue'),'Korean'),'shout');
assert.equal(f.weight(row('dialogue')),700);
console.log('PASS presets, precedence, candidate allowlist, stale match invalidation, lightweight');

const winterOne='added-c93f4154b9c711e17cf07c14174ea9e86ece652e44a7476ddd223a68aa08ed8c';
const winterTwo='added-651ebc33f48ecada9ed458c708d3dc1e0ede06e1166b51007254d05d29c35859';
const hoguk='added-ca8b243fd4e44cad32d633b68171c9af578674e74f74637ded0f7847031860b6';
const hogukBold='added-5bfd397650f790fd6e670d81600487cb9a1a85d8169eb1325c2a909d53812d6c';
const originalImpact={fallback:'impact',bold:true,candidates:['anjunggeun','euljiro','shower','kimdaegeon']};
const originalShout={fallback:'shout',bold:false,candidates:[]};
const oldPreset=(preset,version=2)=>({preset,version,roles:{shout:originalShout,impact:originalImpact}});
const dramaUpdated=f.normalizeWorkPolicy(oldPreset('drama'));
assert.equal(dramaUpdated.roles.shout.fallback,'narration');
assert.equal(dramaUpdated.roles.shout.bold,false);
assert.equal(dramaUpdated.roles.impact.fallback,'yisunshin');
assert.deepEqual(Array.from(dramaUpdated.roles.impact.candidates),['myeongwon','kimdaegeon','hallasan','clova-patriot','anjunggeun',hoguk,hogukBold,winterOne,'dimibang']);
const sliceUpdated=f.normalizeWorkPolicy(oldPreset('slice'));
assert.equal(sliceUpdated.roles.shout.fallback,'reflective');
assert.deepEqual(Array.from(sliceUpdated.roles.shout.candidates),['yeonsung','clova-eagle']);
assert.equal(sliceUpdated.roles.impact.fallback,'clova-galmaet');
assert.deepEqual(Array.from(sliceUpdated.roles.impact.candidates),['clova-free','clova-moon','pluspen','clova-tip',winterOne,'euljiro']);
const customized=oldPreset('slice');
customized.roles.impact={...originalImpact,candidates:['stone']};
assert.deepEqual(Array.from(f.normalizeWorkPolicy(customized).roles.impact.candidates),['stone']);
assert.equal(f.normalizeWorkPolicy(oldPreset('slice',slice.version)).roles.shout.fallback,'shout');
const generalUpdated=f.normalizeWorkPolicy(oldPreset('general'));
assert.equal(generalUpdated.roles.shout.fallback,'shout');
assert.deepEqual(Array.from(generalUpdated.roles.impact.candidates),['clova-galmaet','shower','hallasan','tteoksang','clova-tip',winterOne,hoguk,hogukBold]);
console.log('PASS genre-specific emphasis/effects, migration of original defaults and preservation of custom rules');

const candidateSets={
 clean:[['cleansans','ocarina','clova-global','clova-meaning'],['boardmarker','straighttitle','tteoksang'],['freetime','dictation','clova-yui']],
 lyrical:[['narration'],['certificate','boardmarker','clova-upright'],['stone','clova-willow','dimibang','imkwontaek','clova-garden','clova-letter','clova-summer']],
 rounded:[['freetime','clova-minkyeong','clova-bond','clova-hyonam'],['dictation','timetable'],['reflective','clova-mago','clova-son']],
 sketch:[['sussticks','clova-ttobak','clova-dajin','clova-joy'],['bookmark','timetable'],['handwritten','nanum-pen','imkwontaek','clova-hyeok','clova-anssang']]
};
const fixedSets={
 clean:['chalk','ocarina','picturediary',true],
 lyrical:['serif','nature','nightsky',false],
 rounded:['roundsmile','roundsmile','milkyway',true],
 sketch:['outing','outing','colorpencil',true]
};
for(const [preset,[dialogue,shout,narration,shoutBold]] of Object.entries(fixedSets)){
 const profile=f.presetPolicy(preset);
 f.configure({},profile);
 for(const [role,id,bold] of [['dialogue',dialogue,false],['shout',shout,shoutBold],['narration',narration,false]]){
  const candidates=candidateSets[preset][['dialogue','shout','narration'].indexOf(role)];
  const rule=profile.roles[role];
  assert.deepEqual(Array.from(rule.candidates),candidates);
  const oldFallback=preset==='clean'&&['shout','dialogue'].includes(role)?'sowooju':rule.fallback;
  const previous={preset,version:3,roles:{[role]:{...rule,fallback:oldFallback,candidates:[]}}};
  assert.equal(f.normalizeWorkPolicy(previous).roles[role].fallback,id);
  assert.deepEqual(Array.from(f.normalizeWorkPolicy(previous).roles[role].candidates),candidates);
  previous.roles[role].bold=!bold;
  assert.deepEqual(Array.from(f.normalizeWorkPolicy(previous).roles[role].candidates),[]);
  previous.roles[role]={...rule,candidates:['stone','heejoy']};
  assert.deepEqual(Array.from(f.normalizeWorkPolicy(previous).roles[role].candidates),['stone','heejoy']);
  previous.version=profile.version;previous.roles[role]={...rule,candidates:[]};
  assert.deepEqual(Array.from(f.normalizeWorkPolicy(previous).roles[role].candidates),[]);
  assert.equal(f.choice(row(role),'Korean'),id);
  assert.equal(f.weight(row(role)),bold?700:400);
  assert.equal(f.choice(row(role),'Korean',true),'default');
 }
 assert.equal(f.choice({...row('impact'),type:'effect'},'Korean'),{clean:'shower',lyrical:'myeongwon',rounded:'clova-free',sketch:'clova-patriot'}[preset]);
 profile.roles.impact.candidates.length=0;
 assert.equal(f.presetPolicy(preset).roles.impact.candidates.filter(id=>!f.isAdded(id)).length,{clean:4,lyrical:5,rounded:5,sketch:5}[preset]);
}
const cleanDialogue=(version,fallback,candidates)=>f.normalizeWorkPolicy({
 preset:'clean',version,roles:{dialogue:{fallback,candidates,bold:true}}
}).roles.dialogue;
for(const oldCandidates of [['cleansans','chalk'],['chalk','cleansans']]){
 const migrated=cleanDialogue(4,'sowooju',oldCandidates);
 assert.equal(migrated.fallback,'chalk');
 assert.deepEqual(Array.from(migrated.candidates),['cleansans','ocarina','clova-global','clova-meaning']);
 assert.equal(migrated.bold,true);
}
for(const [version,fallback,candidates] of [
 [4,'sowooju',[]],[4,'sowooju',['chalk']],[4,'stone',['cleansans','chalk']],
 [f.presetPolicy('clean').version,'sowooju',['cleansans','chalk']]
]){
 const custom=cleanDialogue(version,fallback,candidates);
 assert.equal(custom.fallback,fallback);
 assert.deepEqual(Array.from(custom.candidates),candidates);
}
const crypto=require('node:crypto');
const fontDir=path.resolve(__dirname,'../extension/fonts'),sources=JSON.parse(fs.readFileSync(path.join(fontDir,'sources.json')));
for(const id of Object.keys(f.catalog))for(const weight of [400,700]){
 const file=f.fileName(id,weight),bytes=fs.readFileSync(path.join(fontDir,file));
 const hash=crypto.createHash('sha256').update(bytes).digest('hex');
 assert.equal(hash,sources[path.parse(file).name].sha256,file);
}
for(const id of ['yisunshin','sowooju','roundsmile','outing','dictation','straighttitle'])assert.notEqual(f.fileName(id,400),f.fileName(id,700));
console.log('PASS four work sets, stable dialogue roles, actual face files and source checksums');

for(const preset of ['clean2','clean3']){
 assert(!Object.hasOwn(f.workPresets,preset));
 const saved={preset,version:12,roles:{dialogue:{fallback:'roundsmile',candidates:[]}}};
 assert.deepEqual(f.normalizeWorkPolicy(saved),f.presetPolicy('clean'));
}

const pen=f.presetPolicy('cleanPen');
assert.equal(pen.roles.dialogue.fallback,'sussticks');
assert.equal(pen.roles.narration.fallback,'clova-eagle');
assert(!Object.hasOwn(f.workPresets,'cleanNarrow'));
assert.deepEqual(f.normalizeWorkPolicy({preset:'cleanNarrow',version:11}),pen);
const oldPen=f.presetPolicy('cleanPen',11);
oldPen.roles.shout.candidates.reverse();
assert.deepEqual(f.normalizeWorkPolicy(oldPen),pen);
for(const [role,extra] of Object.entries({shout:'chalk',narration:'clova-steel',impact:'clova-sanghae'})){
 assert(pen.roles[role].candidates.includes(extra));
}
oldPen.roles.impact.candidates.splice(0);
assert.deepEqual(f.normalizeWorkPolicy(oldPen).roles.impact,oldPen.roles.impact);
const editedPen=f.presetPolicy('cleanPen');
editedPen.roles.shout.candidates.pop();
assert.deepEqual(f.normalizeWorkPolicy(editedPen),editedPen);

const brush=f.presetPolicy('cleanBrush');
assert.equal(f.workPresets.cleanBrush,'단정한 대사3');
for(const [role,fallback,bold,candidates] of [
 ['dialogue','dictation',false,['chosun','clova-steel','narration']],
 ['narration','dimibang',false,['clova-yedang','clova-garden','certificate','clova-manager']],
 ['shout','yisunshin',true,['chosun','clova-grandpa','myeongwon','clova-somi','hallasan']],
 ['impact','kimdaegeon',true,['imkwontaek','clova-patriot',winterOne,'clova-galmaet']]
]){
 const rule=brush.roles[role];
 assert.equal(rule.fallback,fallback);
 assert.equal(rule.bold,bold);
 assert.deepEqual(Array.from(rule.candidates),candidates);
}
assert.deepEqual(f.normalizeWorkPolicy(brush),brush);
const priorBrush=f.presetPolicy('cleanBrush',14);
priorBrush.roles.dialogue.candidates.reverse();
assert.deepEqual(f.normalizeWorkPolicy(priorBrush),brush);
const refinedBrush=f.presetPolicy('cleanBrush',15);
assert.deepEqual(f.normalizeWorkPolicy(refinedBrush),brush);
refinedBrush.roles.impact.candidates.splice(0);
assert.deepEqual(f.normalizeWorkPolicy(refinedBrush).roles.impact,refinedBrush.roles.impact);
priorBrush.roles.narration.candidates.splice(0);
priorBrush.roles.shout.bold=false;
const updatedBrush=f.normalizeWorkPolicy(priorBrush);
assert.deepEqual(updatedBrush.roles.narration,priorBrush.roles.narration);
assert.equal(updatedBrush.roles.shout.bold,false);
assert(updatedBrush.roles.shout.candidates.includes('myeongwon'));
assert.deepEqual(f.normalizeWorkPolicy({preset:'clean3',version:12}),f.presetPolicy('clean'));
assert.deepEqual(f.normalizeWorkPolicy({preset:'cleanNarrow',version:11}),pen);

const oldDrama=f.presetPolicy('drama',12);
const newDrama=f.presetPolicy('drama');
assert.deepEqual(f.normalizeWorkPolicy(oldDrama),newDrama);
assert.deepEqual(f.normalizeWorkPolicy(f.presetPolicy('drama',13)),newDrama);
for(const [preset,id] of Object.entries({drama:'dimibang',slice:'euljiro',cleanPen:'timetable',lyrical:'imkwontaek',rounded:'clova-minkyeong',sketch:'clova-wild'})){
 const profile=f.presetPolicy(preset);
 assert(profile.roles.impact.candidates.includes(id));
 assert.deepEqual(f.normalizeWorkPolicy(f.presetPolicy(preset,13)),profile);
}
oldDrama.roles.impact.candidates.splice(0);
assert.deepEqual(f.normalizeWorkPolicy(oldDrama).roles.impact,oldDrama.roles.impact);
for(const [id,preset,expected] of [[winterOne,'slice','clova-galmaet'],[hoguk,'clean','shower'],[hogukBold,'clean','shower']]){
 const profile=f.presetPolicy(preset);
 const effect={...row('impact'),type:'effect'};
 f.registerAdded([]);
 f.configure({},profile);
 effect.sourceTypography={version:1,key:f.sourceKey(effect),choice:id};
 assert.equal(f.choice(effect,'Korean'),expected);
 f.registerAdded([{id,name:'추가 글꼴',format:'ttf',weight:400}]);
 f.configure({},profile);
 effect.sourceTypography.key=f.sourceKey(effect);
 assert.equal(f.choice(effect,'Korean'),id);
 assert.equal(f.choice(effect,'Korean',true),'default');
}
f.registerAdded([]);

const previousClean={version:5,preset:'clean',roles:{
 dialogue:{fallback:'chalk',bold:false,candidates:['sowooju','cleansans']},
 shout:{fallback:'sowooju',bold:true,candidates:['straighttitle','boardmarker']},
 narration:{fallback:'picturediary',bold:false,candidates:['dictation']},
 impact:{fallback:'impact',bold:true,candidates:['shower','kimdaegeon']}
}};
assert.deepEqual(f.normalizeWorkPolicy(previousClean),f.presetPolicy('clean'));
previousClean.roles.shout={fallback:'stone',bold:false,candidates:['impact']};
assert.deepEqual(JSON.parse(JSON.stringify(f.normalizeWorkPolicy(previousClean).roles.shout)),previousClean.roles.shout);

const versionSix={version:6,preset:'sketch',roles:{
 dialogue:{fallback:'outing',bold:false,candidates:['sussticks']},
 narration:{fallback:'colorpencil',bold:true,candidates:[]},
 impact:{fallback:'impact',bold:true,candidates:['stone']}
}};
const updatedSketch=f.normalizeWorkPolicy(versionSix);
assert.deepEqual(Array.from(updatedSketch.roles.dialogue.candidates),['sussticks','clova-ttobak','clova-dajin','clova-joy']);
assert.deepEqual(Array.from(updatedSketch.roles.narration.candidates),[]);
assert.deepEqual(Array.from(updatedSketch.roles.impact.candidates),['stone']);
const verified={...row('dialogue','휘리리릭'),type:'effect',restorationScope:'sound-effect'};
assert.equal(f.category(verified),'impact');
assert.equal(f.category({...verified,textVerification:{role:'LABEL'}}),'dialogue');

const oldGeneral={version:7,preset:'general',roles:{impact:{bold:false,fallback:'impact',candidates:['kimdaegeon','shower','euljiro','anjunggeun','nanum-brush','clova-tip']}}};
const migrated=f.normalizeWorkPolicy(oldGeneral).roles.impact;
assert.equal(migrated.fallback,'nanum-brush');
assert.equal(migrated.candidates.filter(id=>!f.isAdded(id)).at(-1),'clova-tip');
assert.equal(migrated.bold,false);
oldGeneral.roles.impact.candidates=['shower'];
assert.equal(f.normalizeWorkPolicy(oldGeneral).roles.impact.fallback,'impact');

const storedDrama={version:8,preset:'drama',roles:{dialogue:{fallback:'narration',bold:false,candidates:['serif']}}};
assert.deepEqual(Array.from(f.normalizeWorkPolicy(storedDrama).roles.dialogue.candidates),['serif','chosun']);
storedDrama.roles.dialogue.candidates=[];
assert.deepEqual(Array.from(f.normalizeWorkPolicy(storedDrama).roles.dialogue.candidates),[]);

const v9={version:9,preset:'drama',roles:{impact:{fallback:'nanum-brush',bold:false,candidates:['kimdaegeon','anjunggeun','clova-somi','yisunshin','hallasan','impact']}}};
assert.deepEqual(Array.from(f.normalizeWorkPolicy(v9).roles.impact.candidates),Array.from(f.presetPolicy('drama').roles.impact.candidates));
assert.equal(f.normalizeWorkPolicy(v9).roles.impact.bold,false);
v9.roles.impact.candidates.reverse();
assert.deepEqual(Array.from(f.normalizeWorkPolicy(v9).roles.impact.candidates),v9.roles.impact.candidates);

const oldEffects={
 general:['nanum-brush','kimdaegeon','shower','euljiro','anjunggeun','clova-tip','hallasan','pluspen','umbrella','myeongwon','tteoksang','impact'],
 drama:['nanum-brush','kimdaegeon','anjunggeun','clova-somi','yisunshin','hallasan','umbrella','myeongwon','impact'],
 slice:['euljiro','shower','clova-tip','pluspen','impact'],
 clean:['shower','kimdaegeon','anjunggeun','clova-tip','tteoksang','impact'],
 lyrical:['nanum-brush','shower','kimdaegeon','clova-wild','umbrella','myeongwon','impact'],
 rounded:['nanum-brush','shower','kimdaegeon','impact'],
 sketch:['nanum-brush','shower','kimdaegeon','clova-somi','pluspen','impact']
};
for(const [preset,[fallback,...candidates]] of Object.entries(oldEffects)){
 const defaults=f.presetPolicy(preset).roles.impact;
 const formOrder=f.groups.flatMap(group=>Array.from(group.ids)).filter(id=>candidates.includes(id));
 for(const order of [candidates,formOrder]){
  const migrated=f.normalizeWorkPolicy({version:10,preset,roles:{impact:{fallback,candidates:order,bold:false}}}).roles.impact;
  assert.deepEqual(Array.from(migrated.candidates),Array.from(defaults.candidates),preset);
  assert.equal(migrated.fallback,defaults.fallback);
  assert.equal(migrated.bold,false);
 }
 const custom=f.normalizeWorkPolicy({version:10,preset,roles:{impact:{fallback,candidates:[],bold:false}}}).roles.impact;
 assert.equal(custom.fallback,fallback);assert.equal(custom.candidates.length,0);
 assert.notEqual(defaults.fallback,'euljiro');
}

const winterFaces=[
 {id:winterOne,name:'HS겨울눈꽃체 1.0',format:'ttf',weight:400},
 {id:winterTwo,name:'HS겨울눈꽃체 2.0',format:'ttf',weight:400}
];
f.registerAdded(winterFaces);
for(const preset of Object.keys(f.workPresets)){
 const historical=f.presetPolicy(preset,16),current=f.presetPolicy(preset);
 assert.equal(current.version,17);
 assert.deepEqual(Array.from(current.roles.impact.candidates),
  Array.from(historical.roles.impact.candidates,id=>id===winterTwo?winterOne:id),preset);
 assert(current.roles.impact.candidates.filter(id=>id===winterOne).length<=1,preset);
 assert.deepEqual(f.normalizeWorkPolicy(historical),current,preset);
}
for(const version of [10,13,14,15,16]){
 const historical=f.presetPolicy('drama',version);
 assert(historical.roles.impact.candidates.includes(winterTwo),`drama v${version}`);
 historical.roles.impact.bold=false;
 const current=f.presetPolicy('drama');
 current.roles.impact.bold=false;
 assert.deepEqual(f.normalizeWorkPolicy(historical),current,`drama v${version}`);
}
const versionSeven={
 preset:'general',version:7,roles:{impact:{...originalImpact,candidates:[...originalImpact.candidates,'nanum-brush','clova-tip',winterTwo]}}
};
assert.deepEqual(f.normalizeWorkPolicy(versionSeven),f.presetPolicy('general'));

const reordered=f.presetPolicy('drama',16);
reordered.roles.impact.candidates.reverse();
assert.deepEqual(Array.from(f.normalizeWorkPolicy(reordered).roles.impact.candidates),
 Array.from(reordered.roles.impact.candidates).filter(id=>id!==winterTwo));
const winterEffect={...row('impact','쾅!'),type:'effect',restorationScope:'sound-effect',text:'ドン',bbox:[0,0,80,60]};
for(const version of [16,17]){
 const profile={preset:'drama',version,roles:{
  impact:{fallback:'hallasan',bold:false,candidates:['stone',winterTwo,'clova-somi',winterOne]},
  narration:{fallback:winterTwo,bold:true,candidates:['stone',winterTwo,'clova-father']}
 }};
 const saved=JSON.stringify(profile);
 const normalized=f.normalizeWorkPolicy(profile);
 assert.deepEqual(JSON.parse(JSON.stringify(normalized.roles.impact)),
  {fallback:'hallasan',bold:false,candidates:['stone','clova-somi',winterOne]});
 assert.deepEqual(JSON.parse(JSON.stringify(normalized.roles.narration)),
  {fallback:winterOne,bold:true,candidates:['stone','clova-father']});
 assert.equal(JSON.stringify(profile),saved);
 f.configure({},profile);
 assert.equal(f.choice(row('narration'),'Korean'),winterOne);
 assert.equal(f.weight(row('narration')),700);
 const sourceTypography={version:1,key:f.sourceKey(winterEffect),choice:winterTwo};
 assert.equal(f.choice({...winterEffect,sourceTypography},'Korean'),'hallasan');
 assert.equal(f.choice({...winterEffect,sourceTypography:{...sourceTypography,choice:winterOne}},'Korean'),winterOne);
 assert.equal(f.choice({...winterEffect,fontChoice:winterTwo},'Korean'),winterTwo);

 f.registerAdded([winterFaces[1]]);
 const missing=f.normalizeWorkPolicy(profile);
 assert.deepEqual(JSON.parse(JSON.stringify(missing.roles.narration)),
  {fallback:'serif',bold:true,candidates:['stone','clova-father']});
 f.configure({},profile);
 assert.equal(f.choice(row('narration'),'Korean'),'serif');
 f.registerAdded(winterFaces);
}

f.configure({},null);
const inheritedKey=f.sourceKey(winterEffect);
const legacyKey=JSON.parse(inheritedKey);
assert.deepEqual(legacyKey.at(-1),[winterOne]);
legacyKey.at(-1).push(winterTwo);
for(const key of [JSON.stringify(legacyKey),inheritedKey]){
 assert.equal(f.choice({...winterEffect,sourceTypography:{version:1,key,choice:winterTwo}},'Korean'),'nanum-brush');
}
assert.equal(f.choice({...winterEffect,sourceTypography:{version:1,key:inheritedKey,choice:winterOne}},'Korean'),winterOne);
assert.equal(f.choice({...winterEffect,fontChoice:winterTwo},'Korean'),winterTwo);
f.registerAdded([winterFaces[0]]);
assert.equal(f.sourceKey(winterEffect),inheritedKey);
f.registerAdded(winterFaces);

c.Option=class {
 constructor(text,value){this.text=text;this.value=value;this.style={};}
};
const picker=()=>({value:'auto',options:[],append(option){this.options.push(option);}});
const workPicker=picker(),manualPicker=picker();
f.populate(workPicker,f.isWorkFont);
f.populate(manualPicker);
assert(workPicker.options.some(option=>option.value===winterOne));
assert(!workPicker.options.some(option=>option.value===winterTwo));
assert(manualPicker.options.some(option=>option.value===winterTwo));

const requestedFonts=new Set();
c.FontFace=class {async load(){return this;}};
c.document={fonts:new Set()};
// Stop after candidate loading without needing an image or canvas.
c.Image=class {async decode(){}};
f.setLoader(async id=>{requestedFonts.add(id);return new Uint8Array();});
f.analyze({target:'Korean',width:80,height:60,regions:[winterEffect]},'source').then(()=>{
 assert(requestedFonts.has(winterOne));
 assert(!requestedFonts.has(winterTwo));
 console.log('PASS winter font preset migration, custom choices, inherited candidates and cache, and manual selection');
}).catch(error=>{
 console.error(error);
 process.exitCode=1;
});
