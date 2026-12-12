'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.MANGA_PLAYWRIGHT || 'playwright');

async function setup(browser, {batch, count, parallel, capacity = 10, hold = [], busy, fail}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.route('https://parallel.test/**', r => r.fulfill({contentType: 'text/html', body: '<main></main>'}));
  await page.goto('https://parallel.test/');
  await page.addScriptTag({path: path.resolve(__dirname, '../extension/render.js')});
  await page.evaluate(async ({count, capacity, hold, busy, fail}) => {
    const size = {width: 400, height: 600};
    const canvas = Object.assign(document.createElement('canvas'), size);
    const original = canvas.toDataURL();
    for (let i = 1; i <= count; i++) {
      const img = new Image(60, 90);
      img.src = original + '#' + i;
      document.querySelector('main').append(img);
      await img.decode();
    }

    // Hold specific stages until the test releases them. Preview paints have no restored image.
    window.log = {attempts: [], accepted: [], entered: [], bubbles: [], painted: [], saved: [], missingParallel: []};
    const gates = new Map(hold.map(name => [name, Promise.withResolvers()]));
    window.release = name => gates.get(name).resolve();
    async function enter(name) {
      log.entered.push(name);
      await gates.get(name)?.promise;
    }
    const render = MangaRender.render;
    MangaRender.render = async (...args) => {
      const n = args[1].testPage;
      if (args[4]) await enter('paint' + n);
      const result = await render(...args);
      if (args[4]) log.painted.push(n);
      return result;
    };

    let listener;
    window.call = (action, type = 'control', extra = {}) => new Promise(resolve =>
      listener({type, action, runId: 'test', ...extra}, null, resolve));
    const ok = value => ({ok: true, value});
    const geometry = {...size, version: 3, bubbles: []};
    const inlineGeometry = {2: geometry, 3: {...geometry, width: 1}};
    window.chrome = {runtime: {onMessage: {addListener: fn => listener = fn}, async sendMessage(m) {
      const n = Number(m.id);
      if (['submit', 'contextReview', 'bubbles', 'restoration'].includes(m.type) && m.parallel !== true)
        log.missingParallel.push(m.type);
      switch (m.type) {
        case 'settings': return ok({selector: 'main img', outsideTextMode: 'restore'});
        case 'restore': return ok([]);
        case 'parallelCapacity': return ok({available: capacity});
        case 'submit':
          log.attempts.push(m.page);
          if (m.page === busy) {
            busy = null;
            return {ok: false, error: '서버 429: busy'};
          }
          log.accepted.push(m.page);
          return ok({id: String(m.page)});
        case 'status':
          if (n === fail) return ok({status: 'error', error: 'test failure'});
          return ok({status: 'done', result: {
            ...size, testPage: n, target: 'Korean', displayGeometry: inlineGeometry[n],
            regions: [{
              id: 1, type: 'text', mode: 'tooltip', bbox: [10, 400, 100, 470], box: [10, 400, 100, 470],
              text: 'わかりました', translation: '알겠습니다.', fontSize: 32
            }]
          }});
        case 'contextReview':
          await enter('review' + n);
          return ok([]);
        case 'asset': return ok(original);
        case 'bubbles':
          log.bubbles.push(n);
          return ok(geometry);
        case 'restoration':
          await enter('restore' + n);
          return ok({...size, version: 1, asset: 'restored-v1.png', regions: []});
        case 'remember':
          if (log.painted.includes(n)) {
            await enter('save' + n);
            if (m.requirePersist) log.saved.push(n);
          }
          return ok(true);
        default: throw Error('Unexpected RPC ' + m.type);
      }
    }}};
  }, {count, capacity, hold, busy, fail});
  await page.addScriptTag({path: path.resolve(__dirname, '../extension/content.js')});

  const command = async (action, params) => {
    const state = await page.evaluate(({action, batch, params}) =>
      call(action, batch ? 'chapterBatch' : 'control', params), {action, batch, params});
    assert(!state.error, state.error);
    return state;
  };
  const status = () => page.evaluate(() => call('status'));
  const until = async (read, predicate) => {
    const deadline = Date.now() + 8000;
    for (;;) {
      const state = await read();
      if (predicate(state)) return state;
      assert(Date.now() < deadline, 'State timeout ' + state.message);
      await page.waitForTimeout(25);
    }
  };
  if (batch) {
    await command('prepare');
    await until(() => command('status'), s => s.phase === 'ready');
  }
  const {items} = await status();
  assert.equal(items.length, count);
  const run = () => command(batch ? 'translate' : 'run', {keys: items.map(i => i.key), parallel});
  const wait = async (...stages) => {
    try {
      await page.waitForFunction(stages => stages.every(s => log.entered.includes(s)), stages);
    } catch (error) {
      throw Error('Waiting for ' + stages + ' with ' + JSON.stringify(await page.evaluate(() => log)), {cause: error});
    }
  };
  const idle = async () => {
    await until(status, s => !s.running && !s.displayBusy);
    return command('status');
  };
  await run();
  return {page, command, run, wait, idle, until: predicate => until(status, predicate), log: () => page.evaluate(() => log),
    release: name => page.evaluate(name => release(name), name)};
}

async function rolling(browser, batch) {
  const hold = ['review1', 'review2', 'restore1', 'restore2', 'paint2', 'save2'];
  const t = await setup(browser, {batch, count: 3, parallel: 3, capacity: 2, busy: 1, hold});
  await t.wait('review1', 'review2');
  assert.deepEqual((await t.log()).attempts, [1, 1, 2], 'busy page must be accepted before later pages');
  await t.release('review1');
  await t.release('review2');
  await t.wait('restore1', 'restore2');
  assert.deepEqual((await t.log()).accepted, [1, 2], 'restoration still occupies a slot');
  await t.release('restore2');
  await t.wait('paint2');
  assert.deepEqual((await t.log()).accepted, [1, 2], 'final paint still occupies a slot');
  await t.release('paint2');
  await t.wait('save2');
  assert.deepEqual((await t.log()).accepted, [1, 2], 'final save still occupies a slot');
  if (batch) assert.equal((await t.command('status')).completed, 0);
  await t.release('save2');

  // Page 3 must finish without waiting for page 1 or the rest of its group.
  const state = await t.until(s => s.items[2].state === '완료');
  assert.deepEqual((await t.log()).painted, [2, 3]);
  assert(state.running && state.displayBusy);
  if (batch) assert.equal((await t.command('status')).completed, 2);
  await t.release('restore1');
  const finished = await t.idle();
  const log = await t.log();
  assert.deepEqual(log.missingParallel, []);
  assert.deepEqual(log.accepted, [1, 2, 3]);
  assert.deepEqual(log.bubbles, [1, 3], 'only missing or mismatched geometry needs a bubbles request');
  assert.deepEqual(log.painted, [2, 3, 1]);
  if (batch) {
    assert.equal(finished.phase, 'done');
    assert.equal(finished.completed, 3);
    assert.deepEqual(finished.pendingJobs, {});
    assert.deepEqual(log.saved, [2, 3, 1]);
  } else {
    assert.match(finished.message, /3장 완료 · 0장 실패/);
  }
  await t.page.close();
}

(async () => {
  const browser = await chromium.launch({channel: process.env.MANGA_BROWSER_CHANNEL || 'chromium', headless: true});
  try {
    for (const batch of [false, true]) await rolling(browser, batch);

    const panel = await setup(browser, {count: 3, parallel: 2, hold: ['restore1', 'restore2']});
    await panel.wait('restore1', 'restore2');
    await panel.command('stop');
    await panel.release('restore1');
    await panel.release('restore2');
    assert.match((await panel.idle()).message, /중지됨 · 0장 완료/);
    assert.deepEqual((await panel.log()).accepted, [1, 2]);
    await panel.run();
    assert.match((await panel.idle()).message, /3장 완료 · 0장 실패/);
    assert.deepEqual((await panel.log()).accepted, [1, 2, 3], 'resume must reuse both translations');
    await panel.page.close();

    const small = await setup(browser, {count: 2, parallel: 10, hold: ['restore1']});
    await small.until(s => s.items[1].state === '완료');
    await small.release('restore1');
    assert.match((await small.idle()).message, /2장 완료 · 0장 실패/);
    assert.deepEqual((await small.log()).accepted, [1, 2]);
    await small.page.close();

    const batch = await setup(browser, {batch: true, count: 2, parallel: 10, fail: 1});
    const result = await batch.idle();
    assert.equal(result.phase, 'error');
    assert.equal(result.completed, 1);
    assert.deepEqual(result.failures, [{page: 1, error: 'test failure'}]);
    assert.deepEqual(result.pendingJobs, {});
    assert.deepEqual((await batch.log()).accepted, [1, 2]);
    assert.deepEqual((await batch.log()).painted, [2]);
    console.log('PASS parallel panel and batch finalization, rolling refill, stop/resume and job failure');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
