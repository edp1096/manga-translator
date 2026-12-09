const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
const extension=process.env.MANGA_TEST_EXTENSION||path.resolve(__dirname,'../extension');
(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1300,height:900}});
  await page.route('https://editor.test/**',route=>{
   const file=path.join(extension,new URL(route.request().url()).pathname);
   const type={'.html':'text/html;charset=utf-8','.js':'text/javascript','.css':'text/css'}[path.extname(file)];
   return route.fulfill({body:fs.readFileSync(file),contentType:type||'application/octet-stream'});
  });
  await page.addInitScript(()=>{
   const width=500,height=320,bbox=[100,100,340,175],text='ガシャーン',translation='쨍그랑',id=7;
   const row={id,bbox,box:bbox,text,translation,type:'effect',mode:'tooltip',fontSize:30};
   const mask={id,sourceBox:bbox,sourceText:text,sourceTranslation:translation,translation:'와장창',scope:'sound-effect',
    proof:'instance-and-glyphs-v1',bounds:bbox,maskPixels:1,runs:[1,1],characterSize:50,sourceEffectPaint:{fill:'#e0dd6a',stroke:'#0f0e08'}};
   const restoration={version:1,width,height,regions:[mask]},geometry={width,height,bubbles:[],version:3};
   const original=document.createElement('canvas');original.width=width;original.height=height;
   const ctx=original.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,width,height);
   const drawn=window.drawn=[];
   const strokes=window.strokes=[];
   const stroke=CanvasRenderingContext2D.prototype.strokeText;
   CanvasRenderingContext2D.prototype.strokeText=function(line,...args){if(this.canvas.width===width)strokes.push(this.lineWidth);return stroke.call(this,line,...args);};
   const fill=CanvasRenderingContext2D.prototype.fillText;
   CanvasRenderingContext2D.prototype.fillText=function(line,...args){if(this.canvas.width===width)drawn.push(this.font);return fill.call(this,line,...args);};
   function snapshot(){
    const projected={...row,translation:mask.translation,restorationScope:'sound-effect',restorationMask:mask};
    row.sourceTypography={version:1,key:MangaFonts.sourceKey(projected),inside:false,choice:'clova-patriot',outlineRatio:.04,sourceFill:'#e0dd6a',sourceStroke:'#0f0e08'};
    const base=JSON.parse(localStorage.getItem('saved'))||{width,height,target:'Korean',regions:[row]};
    return {baseResult:base,result:MangaRender.presentation(base,'auto',geometry,'restore',restoration),restoration,geometry,outsideTextMode:'restore',displayMode:'auto'};
   }
   window.chrome={storage:{onChanged:{addListener(){}}},runtime:{sendMessage:async m=>{
    if(m.type==='loadEdit')return {ok:true,value:snapshot()};
    if(m.type==='settings')return {ok:true,value:{}};
    if(m.type==='asset')return {ok:true,value:original.toDataURL()};
    if(m.type==='font'){
     const response=await fetch('fonts/'+MangaFonts.fileName(m.id,m.weight));const blob=await response.blob();
     const value=await new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.readAsDataURL(blob);});
     return {ok:true,value};
    }
    if(m.type==='apply'){localStorage.setItem('saved',JSON.stringify(m.result));return {ok:true,value:snapshot()};}
    return {ok:false,error:m.type};
   }}};
  });
  await page.goto('https://editor.test/editor.html?job=11111111-1111-4111-8111-111111111111');
  const ready=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='1개 영역');
  const info=()=>page.evaluate(()=>{const r=result.regions[0];return {font:r._fontId,pick:document.querySelector('#font-family').value,scope:r.restorationScope,text:r.translation,box:r.box,mode:r.mode,source:r.text,mask:r.restorationMask?.sourceBox,drawn:window.drawn.at(-1),stroke:window.strokes.at(-1),width:Number(document.querySelector('#stroke-width').value)};});
  async function check(font,pick,translation='와장창'){
   const r=await info();assert.equal(r.font,font);assert.equal(r.scope,'sound-effect');assert.equal(r.text,translation);assert.equal(r.pick,pick);assert.equal(r.mode,'restore');
   assert(r.drawn?.includes('MangaSchool_'+font),String(r.drawn));assert.deepEqual(r.mask,[100,100,340,175]);return r.box;
  }
  async function drag(selector,dx,dy){
   const handle=page.locator(selector),b=await handle.boundingBox();
   const x=b.x+b.width/2,y=b.y+b.height/2;await page.mouse.move(x,y);await page.mouse.down();
   await page.mouse.move(x+dx,y+dy,{steps:5});await page.mouse.up();await page.evaluate(()=>draw());
  }
  async function apply(){await page.click('#apply');await page.waitForFunction(()=>document.querySelector('#status').textContent==='원본 페이지에 적용했습니다.');}
  await ready();const initial=await check('clova-patriot','auto');
  const automatic=await info();
  assert(automatic.width>0&&automatic.width<3);
  assert(Math.abs(automatic.width-automatic.stroke/2)<.051);
  await drag('.box',28,14);const moved=await check('clova-patriot','auto');assert(moved[0]>initial[0]&&moved[1]>initial[1]);
  await drag('.box [data-handle=e]',24,0);const resized=await check('clova-patriot','auto');assert(resized[2]>moved[2]);assert.equal(resized[0],moved[0]);
  await apply();await page.reload();await ready();assert.deepEqual(await check('clova-patriot','auto'),resized);
  await page.locator('#font-details > summary').click();await page.selectOption('#font-family','shower');await page.evaluate(()=>draw());
  await drag('.box',-16,8);await drag('.box [data-handle=s]',0,12);const manual=await check('shower','shower');
  await apply();await page.reload();await ready();assert.deepEqual(await check('shower','shower'),manual);
  await page.locator('#color-details > summary').click();
  await page.selectOption('#paint-preset','yellow-black');
  await page.evaluate(()=>draw());
  const outlined=await info();
  assert.equal(outlined.width,3);
  assert.equal(outlined.stroke,6);

  // Use the pre-restoration translation as an explicit choice, then move and resize it.
  await page.locator('#translation').fill('쨍그랑');
  await page.evaluate(()=>draw());
  assert.deepEqual(await check('shower','shower','쨍그랑'),manual);
  await page.locator('#source').fill('ガシャーン！');
  await page.evaluate(()=>draw());
  assert.equal((await info()).source,'ガシャーン！');
  const beforeMove=await check('shower','shower','쨍그랑');
  await drag('.box',20,6);
  await drag('.box [data-handle=e]',20,0);
  const finalBox=await check('shower','shower','쨍그랑');
  assert(finalBox[0]>beforeMove[0]&&finalBox[2]-finalBox[0]>beforeMove[2]-beforeMove[0]);
  await apply();await page.reload();await ready();
  assert.deepEqual(await check('shower','shower','쨍그랑'),finalBox);
  assert.equal((await info()).stroke,6);

  // Editing the untouched automatic result also pins its original restoration.
  await page.evaluate(()=>localStorage.removeItem('saved'));await page.reload();await ready();
  await page.locator('#translation').fill('쾅쾅!');
  await page.evaluate(()=>draw());
  const changed=await info();
  assert.equal(changed.mode,'restore');
  assert.deepEqual(changed.box,initial);
  assert.equal(changed.text,'쾅쾅!');
  assert.deepEqual(changed.mask,[100,100,340,175]);
  await apply();await page.reload();await ready();
  assert.equal((await info()).mode,'restore');
  assert.equal((await info()).text,'쾅쾅!');
  console.log('PASS automatic stroke measurement, 3px outer stroke, edited sound text and geometry, original mask, apply and reopen');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
