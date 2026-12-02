const assert=require('node:assert/strict');
require('../extension/glossary-search.js');
const {workEvidence,workVerdict,workReview}=globalThis.MangaGlossary;
const japanese='https://reader.test/manga-raw/'+encodeURIComponent('青海のリノ')+'-raw-free/chapter-1/';
const alternate='https://other.test/manga/ao-no-rino/ch-3';
const pages=[
 {id:'1',chapter:japanese,lines:[{text:'青海のリノ',translation:'푸른 바다의 리노'},{text:'銀森族が来た。',translation:'은숲족이 왔어.'},{text:'実在の人物とは関係ありません',translation:'실존 인물과 관계없습니다.'}]},
 {id:'2',chapter:alternate,lines:[{text:'青海のリノ',translation:'아오미의 리노'},{text:'銀森族の里だ。',translation:'은삼족의 마을이다.'},{text:'実在の人物とは関係ありません',translation:'실존 인물과 관계없습니다.'}]}
];
const rows=workEvidence(pages,'Ao no Rino',alternate);
const title=rows.find(p=>p.source==='青海のリノ'),tribe=rows.find(p=>p.source==='銀森族');
assert.equal(title.role,'title');
assert.equal(title.chapters,2);
assert(!rows.some(e=>e.source==='実在'));
assert.deepEqual(workReview(title).variants.map(v=>v.translation).sort(),['푸른 바다의 리노','아오미의 리노'].sort());
assert.equal(workVerdict(title,{kind:'term',korean:'푸른 바다의 리노',status:'confirmed'}).translation,'푸른 바다의 리노');
assert.equal(workVerdict(title,{kind:'term',korean:'리노',status:'confirmed'}),null);
assert.equal(workVerdict(title,{kind:'term',korean:'푸른 바다의 리노',status:'uncertain'}),null);
assert.equal(workVerdict(tribe,{kind:'organization',korean:'은숲족',status:'confirmed'}).kind,'organization');
assert.equal(workVerdict(tribe,{kind:'place',korean:'은숲족',status:'confirmed'}),null);
assert.deepEqual(workReview(tribe).variants.map(v=>v.translation).sort(),['은숲족','은삼족'].sort());
console.log('PASS cross-site title evidence, conflicting group names inside dialogue, uncertainty and credits');

const align=MangaGlossary.alignWorkEntries;
const root={source:'月森',translation:'달의 숲'},group={source:'月森族',translation:'달족'};
const proof={source:group.source,role:'named',variants:[{translation:'달족',chapter:japanese},{translation:'달의 숲족',chapter:alternate}]};
assert.equal(align([group],[proof],[root])[0].translation,'달의 숲족');
assert.equal(align([group],[proof],[])[0].translation,'달족');
// A repeated printed host must not turn into a work name. The same English
// spelling remains eligible when supported independently in actual dialogue.
const imprintPages=[
 {id:'a',chapter:japanese,lines:[{text:'Vela.pressに書いてある',translation:'적혀 있어'},{text:'Nora,please come here',translation:'노라, 이리 와'}]},
 {id:'b',chapter:alternate,lines:[{text:'Vela,pressに載っている',translation:'실려 있어'},{text:'Nora can help us',translation:'노라가 도와줄 거야'}]}
];
const imprintEvidence=workEvidence(imprintPages,'Other Title',japanese);
assert(!imprintEvidence.some(e=>e.source==='Vela'));
assert(imprintEvidence.some(e=>e.source==='Nora'));
