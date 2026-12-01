const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
const project=path.resolve(__dirname,'..'),evidence=path.join(project,'research/terminology-dictionary-2026-10-28');
(async()=>{
 fs.mkdirSync(evidence,{recursive:true});
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:1000}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('https://terms.test/**',route=>{const filename=new URL(route.request().url()).pathname.slice(1)||'names.html';return route.fulfill({path:path.join(project,'extension',filename),contentType:filename.endsWith('.js')?'application/javascript':filename.endsWith('.css')?'text/css':'text/html'});});
  await page.addInitScript(()=>{const legacy={id:'legacy',title:'기존 작품',target:'Korean',revision:'old',scopes:['https://reader.test/work'],entries:[{source:'佐々木チロル',translation:'사사키 티롤',givenSource:'チロル',givenTranslation:'티롤',reading:'ささき ちろる',aliases:[{source:'チロちゃん',translation:'티롤쨩'}]}],honorifics:[{source:'ちゃん',translation:'쨩'}]};window.saved=JSON.parse(localStorage.getItem('saved')||'null')||[legacy];window.chrome={runtime:{sendMessage:async message=>{if(message.type==='namesContext')return{ok:true,value:{works:saved,work:saved[0],target:'Korean'}};if(message.type==='namesSave'){saved=saved.filter(work=>work.id!==message.work.id);saved.push(message.work);localStorage.setItem('saved',JSON.stringify(saved));return{ok:true,value:{works:saved,work:message.work}};}throw Error(message.type);}}};});
  await page.goto('https://terms.test/names.html?page=https%3A%2F%2Freader.test%2Fwork-chapter-1.html');await page.waitForFunction(()=>document.querySelectorAll('.entry').length===12);
  assert.equal(await page.locator('.entry-details:visible').count(),0);assert((await page.locator('.entry').first().boundingBox()).height<60);
  await page.locator('.entry .expand').first().click();assert.equal(await page.locator('[data-field="reading"]').first().inputValue(),'ささき ちろる');await page.locator('.entry .expand').first().click();
  await page.locator('#filter').selectOption('interjection');assert.equal(await page.locator('.entry:visible').count(),9);
  for(const [kind,source,translation] of [['interjection','いって','아파'],['command','ナメんな','얕보지 마']]){
   await page.locator('#filter').selectOption(kind);
   await page.locator('#search').fill(source);assert.equal(await page.locator('.entry:visible [data-field="translation"]').inputValue(),translation);
  }
  await page.locator('#search').fill('');await page.locator('#filter').selectOption('');
  await page.locator('#save').click();await page.waitForFunction(()=>saved[0].version===2);assert.equal(await page.evaluate(()=>saved[0].entries.find(entry=>entry.kind==='honorific').translation),'쨩');
  await page.locator('#add').click();let entry=page.locator('.entry').last();await entry.locator('[data-field="source"]').fill('戦乙女');await entry.locator('[data-field="translation"]').fill('발큐리아');await entry.locator('[data-field="reading"]').fill('ヴァルキュリア');await entry.locator('[data-field="matchReading"]').check();
  await page.locator('#save').click();await page.waitForFunction(()=>saved[0].entries.length===13);await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.entry').length===13);await page.locator('#search').fill('ヴァルキュリア');assert.equal(await page.locator('.entry:visible').count(),1);await page.locator('#search').fill('');
  await page.locator('#target').selectOption('English');await page.waitForFunction(()=>document.querySelectorAll('.entry').length===0);await page.locator('#add').click();entry=page.locator('.entry').last();await entry.locator('[data-field="source"]').fill('戦乙女');await entry.locator('[data-field="translation"]').fill('Valkyrie');await page.locator('#save').click();await page.waitForFunction(()=>saved.length===2);assert.equal(await page.evaluate(()=>saved.find(work=>work.target==='Korean').entries.find(entry=>entry.source==='戦乙女').translation),'발큐리아');
  await page.locator('#target').selectOption('Korean');await page.waitForFunction(()=>document.querySelectorAll('.entry').length===13);assert.equal(await page.locator('[data-field="translation"]').last().inputValue(),'발큐리아');
  await page.evaluate(()=>{saved[0].entries.push(...Array.from({length:120},(_,index)=>({id:'term'+index,kind:index%2?'place':'term',source:'原文'+index,translation:'번역'+index,reading:'읽기'+index,aliases:[]})));localStorage.setItem('saved',JSON.stringify(saved));});await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.entry').length===133);assert.equal(await page.locator('.entry:visible').count(),25);await page.locator('#next').click();assert.equal(await page.locator('#page-number').textContent(),'2 / 6');
  await page.locator('#search').fill('읽기119');assert.equal(await page.locator('.entry:visible').count(),1);await page.locator('.entry:visible [data-field="translation"]').fill('보존된 수정');await page.locator('#search').fill('');await page.locator('#filter').selectOption('honorific');assert.equal(await page.locator('.entry:visible').count(),1);await page.locator('#save').click();await page.waitForFunction(()=>saved.find(work=>work.target==='Korean').entries.find(entry=>entry.id==='term119').translation==='보존된 수정');
  await page.locator('#filter').selectOption('');await page.screenshot({path:path.join(evidence,'compact-list.png')});await page.locator('.entry .expand').nth(2).click();await page.screenshot({path:path.join(evidence,'expanded-term.png')});
  await page.setViewportSize({width:540,height:900});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(evidence,'narrow-editor.png')});
  assert.deepEqual(errors,[]);console.log('PASS compact editor, legacy preservation, term/reading save+reload, language separation, 133-entry pagination/filtering, hidden edits and narrow viewport');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
