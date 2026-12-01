const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const context={URL,TextEncoder,crypto:require('node:crypto').webcrypto,structuredClone};vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/names.js'),'utf8'),context);const names=context.MangaNames;
const fixture={id:'work-one',title:'Test work',revision:'one',scopes:['https://reader.test/work-a-chapter-88.html'],entries:[{source:'佐々木チロル',translation:'사사키 티롤',givenSource:'チロル',givenTranslation:'티롤'}]};
const work=names.validate(fixture);assert.equal(names.identity('https://reader.test/work-a-chapter-89.html'),'https://reader.test/work-a');assert.equal(names.forURL([work],'https://reader.test/work-a-chapter-89.html').id,'work-one');assert.equal(names.forURL([work],'https://reader.test/work-b-chapter-88.html'),undefined);assert.equal(names.forURL([work],'https://different.test/work-a-chapter-88.html'),undefined);
for(const marker of ['0','undefined','null','NaN'])assert.equal(names.forURL([work],'https://reader.test/work-a-chapter-'+marker+'.html').id,'work-one');
assert.equal(names.forURL([work],'https://reader.test/work-b-chapter-undefined.html'),undefined);assert.equal(names.forURL([work],'https://reader.test/work-a-chapter-undefined-extra.html'),undefined);
assert.equal(names.identity('https://comic-walker.com/detail/KC_WORK/episodes/EPISODE?episodeType=latest'),'https://comic-walker.com/detail/KC_WORK');assert.equal(names.identity('https://vw.mangaz.com/virgo/view/43776/i:150'),'https://vw.mangaz.com/virgo/view/43776');
const original={regions:[{id:1,translation:'티롤',nameEdit:{before:'치로루',after:'티롤',work:'work-one'}},{id:2,translation:'사용자 수정',nameEdit:{before:'치로루',after:'티롤',work:'work-one'}}]};const reversed=names.undo(original,'work-one');assert.equal(reversed.changed,1);assert.equal(reversed.result.regions[0].translation,'치로루');assert.equal(reversed.result.regions[1].translation,'사용자 수정');assert.equal(original.regions[0].translation,'티롤');assert.equal(names.undo(original,'other-work').changed,0);
assert.throws(()=>names.validate({...fixture,entries:[...fixture.entries,{source:'チロル',translation:'다른 이름'}]}),/서로 다른/);assert.throws(()=>names.validate({...fixture,entries:[{...fixture.entries[0],givenSource:'없는 이름'}]}),/풀네임/);assert.throws(()=>names.validate({...fixture,title:''}),/작품 이름/);
console.log('PASS work isolation, shared chapter identity, dictionary validation and undo preserving manual edits');
const migrated=names.validate(work);assert.equal(migrated.version,2);assert.equal(migrated.entries.filter(entry=>entry.kind==='honorific').length,6);assert.equal(names.dictionary(migrated).entries.length,1);assert.equal(names.dictionary(migrated).honorifics.find(rule=>rule.source==='ちゃん').translation,'짱');
assert.equal(names.validate({...fixture,honorifics:[{source:'ちゃん',translation:'쨩'}]}).entries.find(entry=>entry.kind==='honorific').translation,'쨩');
const multilingual=names.validate({...fixture,id:'english',target:'English',entries:[{kind:'term',source:'戦乙女',translation:'Valkyrie',reading:'ヴァルキュリア',matchReading:true},{kind:'place',source:'São Tomé',translation:'São Tomé'},{kind:'honorific',source:'ちゃん',translation:''}]});
assert.equal(names.forURL([work,multilingual],fixture.scopes[0],'English').id,'english');assert.equal(names.forURL([work,multilingual],fixture.scopes[0],'Korean').id,work.id);assert.equal(names.forURL([work,multilingual],fixture.scopes[0],'Chinese'),undefined);assert.equal(names.dictionary(multilingual).honorifics[0].translation,'');
assert.throws(()=>names.validate({...multilingual,entries:[...multilingual.entries,{source:'ヴァルキュリア',translation:'other'}]}),/서로 다른/);
const many=names.validate({...fixture,version:2,entries:Array.from({length:500},(_,index)=>({kind:'term',source:'term'+index,translation:'용어'+index}))});assert.equal(many.entries.length,500);
console.log('PASS legacy migration, generic terms/readings/honorifics, target isolation and 500 entries');

assert.equal(names.identity('https://urasunday.com/title/28501/359545'),'https://manga-one.com/manga/28501');
assert.equal(names.identity('https://manga-one.com/manga/28501/chapter/359545?type=chapter&page=1'),'https://manga-one.com/manga/28501');
assert.notEqual(names.identity('https://manga-one.com/manga/1924/chapter/354658'),names.identity('https://manga-one.com/manga/28501/chapter/359545'));

assert.equal(names.identity('https://yanmaga.jp/viewer/comics/GLITCH_WITCH/chapter-one?cid=first'),'https://yanmaga.jp/viewer/comics/GLITCH_WITCH');assert.equal(names.identity('https://yanmaga.jp/viewer/comics/GLITCH_WITCH/chapter-two?cid=second'),'https://yanmaga.jp/viewer/comics/GLITCH_WITCH');

const dialectOnly={...fixture,version:2,entries:[],dialects:{any:'gyeongsang',kyushu:'jeolla',kansai:'standard'}};
assert.equal(JSON.stringify(names.dictionary(dialectOnly).dialects),JSON.stringify(dialectOnly.dialects));
assert.equal(names.dictionary({...dialectOnly,target:'English'}).dialects,undefined);
assert.equal(names.dictionary({...dialectOnly,dialects:{}}).dialects,undefined);
assert.throws(()=>names.validate({...dialectOnly,dialects:{any:'unregistered'}}));
assert.throws(()=>names.validate({...dialectOnly,dialects:{invalid:'gyeongsang'}}));
const autoDialect=names.dictionary({...dialectOnly,dialects:{any:'auto',kyushu:'standard'}});
assert.equal(autoDialect.dialects.any,'auto');
assert.equal(autoDialect.dialects.kyushu,'standard');
assert.throws(()=>names.validate({...dialectOnly,dialects:{kyushu:'auto'}}));

vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/glossary-search.js'),'utf8'),context);
const categoryRows=[
 {kind:'person',source:'ユキ',translation:'유키'},{kind:'place',source:'八雲村',translation:'야쿠모 마을'},
 {kind:'organization',source:'蒼天騎士団',translation:'창천 기사단'},{kind:'term',source:'月影斬',translation:'월영참'}
];
const pages=[{chapter:'https://reader.test/ch1',entries:categoryRows},{chapter:'https://reader.test/ch2',entries:[
 categoryRows[0],{...categoryRows[0],source:'姫奈',translation:'히나'},{...categoryRows[0],source:'姫奈',translation:'히메나'}
]}];
const result=context.MangaGlossary.libraryEntries([],pages);
assert.equal(result.entries.length,4);assert.equal(result.ambiguous,1);
assert.deepEqual([...result.entries].map(e=>e.kind).sort(),['organization','person','place','term']);
assert(result.entries.every(e=>e.reference===pages[0].chapter));
console.log('PASS work entity types, repeated mentions, conflicting spellings and provenance');

const groupEvidence=[{chapter:pages[0].chapter,coverLabels:['マンガタイトル'],groupLines:[['白虎一味を追う','백호 일당을 쫓아']],entries:[
 {kind:'organization',source:'マンガタイトル',translation:'만화 제목'},{kind:'organization',source:'白虎一味',translation:'백호'}
]}];
const groups=context.MangaGlossary.libraryEntries([],groupEvidence).entries;
assert.equal(groups.length,1);assert.equal(groups[0].translation,'백호 일당');

assert(context.MangaGlossary.publisherTitle('『山の道』 作者 ｜ 出版社',['山の道']));
assert(!context.MangaGlossary.publisherTitle('『山の道 外伝』 作者 ｜ 出版社',['山の道']));
assert(!context.MangaGlossary.publisherTitle('山の道2 ｜ 出版社',['山の道']));

const seeded=names.validate({...fixture,entries:[{kind:'term',source:'ツツ',translation:'작품 표기'}]});
assert.deepEqual(Array.from(seeded.entries.filter(x=>x.kind==='interjection'),x=>x.translation),['우웃','크윽','커헉','끄윽','끄억','으아악','끄아아악','아파']);
seeded.entries=seeded.entries.filter(x=>x.source!=='グッ');
const payload=names.dictionary(seeded);
assert.deepEqual(Array.from(payload.interjections,x=>x.source),['ウッ','ゲベ','ンゲ','グゲ','ウギィッ','グゲェェーッ','いって','ナメんな']);
assert(!payload.entries.some(x=>names.dialogueKind(x.kind)));
assert.equal(payload.interjections.find(x=>x.source==='ナメんな').kind,'command');
const oldCommand={...fixture,version:2,interjectionDefaults:3,entries:[{id:'interjection:ナメんな',kind:'interjection',source:'ナメんな',translation:'우습게 보지 마'}]};
const classified=names.validate(oldCommand);assert.equal(classified.entries.length,1);assert.equal(classified.entries[0].kind,'command');assert.equal(classified.entries[0].translation,'우습게 보지 마');
assert.equal(names.validate({...classified,entries:[]}).entries.length,0);
assert.equal(names.validate({...classified,entries:[{...classified.entries[0],kind:'interjection'}]}).entries[0].kind,'interjection');
assert.equal(names.entries({target:'English',entries:[]}).length,0);
const previous={...fixture,version:2,interjectionDefaults:1,entries:[{kind:'interjection',source:'グッ',translation:'힘줘'}]};
const migratedDefaults=names.validate(previous);
assert.deepEqual(Array.from(migratedDefaults.entries,r=>[r.source,r.translation]),[['グッ','힘줘'],['いって','아파'],['ナメんな','얕보지 마']]);
assert.equal(migratedDefaults.interjectionDefaults,names.interjectionDefaultsVersion);
assert(!names.dictionary({...migratedDefaults,entries:[]}).interjections.length);
const override={...previous,entries:[{kind:'interjection',source:'いって',translation:'아야'}]};
assert.deepEqual(Array.from(names.dictionary(override).interjections,r=>r.translation),['아야','얕보지 마']);
const customThreat={...previous,interjectionDefaults:2,entries:[{kind:'term',source:'ナメんな',translation:'우습게 보지 마'}]};
assert.deepEqual(Array.from(names.validate(customThreat).entries,r=>[r.source,r.translation]),[['ナメんな','우습게 보지 마']]);
console.log('PASS interjection defaults, work precedence, persistent removal and target isolation');
