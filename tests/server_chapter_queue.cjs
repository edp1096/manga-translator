'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.MANGA_PLAYWRIGHT || 'playwright');

// No page advances to a result until the test explicitly releases it.
async function installServer({count, reconnect}) {
  const size = {width: 160, height: 240};
  const canvas = Object.assign(document.createElement('canvas'), size);
  const ctx = canvas.getContext('2d'), images = [];
  for (let n = 1; n <= count; n++) {
    ctx.fillStyle = 'rgb(' + n + ',0,0)';
    ctx.fillRect(0, 0, size.width, size.height);
    const img = new Image(40, 60);
    img.src = canvas.toDataURL();
    images.push(img.src);
    document.querySelector('main').append(img);
    await img.decode();
  }

  let listener, run;
  const jobs = images.map(() => crypto.randomUUID());
  window.log = {starts: [], attachments: [], uploads: [], previews: [], results: [], assets: [], saved: {}, events: [], unexpected: []};
  const chapters = [];
  const incomplete = reconnect === 'missing' || reconnect === 'reordered';
  if (reconnect && reconnect !== 'suggestions') {
    run = {id: crypto.randomUUID(), mode: 'translate', state: 'running', parallel: 2,
      pages: jobs.map((job, i) => ({job, page: i + 1, stage: 'queued'}))};
    chapters.push({id: run.id, mode: run.mode, pages: run.pages.map(p => p.page)});
    if (incomplete) {
      run.state = 'done';
      for (const p of run.pages) p.stage = 'done';
      const imgs = document.querySelectorAll('main img');
      imgs[1].remove();
      imgs[3].remove();
      if (reconnect === 'reordered') imgs[0].before(imgs[2]);
    } else if (reconnect === 'lateImage') {
      chapters.unshift({id: crypto.randomUUID(), mode: 'context', pages: [1, 2]});
      const last = document.querySelector('main img:last-child');
      last.remove();
      window.loadLast = () => document.querySelector('main').append(last);
    } else window.attachGate = Promise.withResolvers();
  }
  window.preview = page => Object.assign(run.pages.find(p => p.page === page), {stage: 'restoring', translated: true});
  window.call = (type, action, params = {}) => new Promise(resolve =>
    listener({type, action, runId: 'test', ...params}, null, resolve));
  window.complete = ({only, failed}) => {
    for (const p of run.pages) {
      if ((only && p.page !== only) || p.stage === 'done') continue;
      if (p.stage === 'upload') throw Error('Page not uploaded: ' + p.page);
      if (p.page === failed) Object.assign(p, {stage: 'error', error: 'test failure'});
      else if (run.mode === 'context') {
        Object.assign(p, {stage: 'done', applied: Number(p.page === 2), pending: Number(p.page === 1)});
      } else {
        p.stage = 'done';
        delete p.translated;
      }
    }
    if (run.pages.every(p => p.stage === 'done' || p.stage === 'error'))
      run.state = run.pages.some(p => p.stage === 'error') ? 'error' : 'done';
  };

  const ok = value => ({ok: true, value: structuredClone(value)});
  const unexpected = message => {
    log.unexpected.push(message);
    return {ok: false, error: message};
  };
  window.chrome = {runtime: {onMessage: {addListener: fn => listener = fn}, async sendMessage(m) {
    if (m.type === 'chapterAttach') {
      log.attachments.push(m.mode);
      if (m.mode === 'context') return ok(null); // A paused run must not block an active one.
      if (m.id !== run.id) return unexpected('Wrong saved chapter');
      await window.attachGate?.promise;
      return ok(run);
    }
    if (m.type.startsWith('chapter') && m.type !== 'chapterStart' &&
        (m.id !== run?.id || m.mode !== run.mode)) return unexpected('Wrong chapter for ' + m.type);
    const p = run?.pages.find(p => p.page === m.page);
    switch (m.type) {
      case 'settings': return ok({selector: 'main img', target: 'Korean', outsideTextMode: 'restore',
        serverQueue: 1, chapters: m.chapters ? chapters : []});
      case 'restore':
        if (reconnect === 'suggestions') return ok(images.map((sourceURL, i) => ({
          sourceURL, key: jobs[i], id: jobs[i],
          suggestions: [{id: 1, text: '兄が', before: '형이', translation: '오빠가', apply: false}],
          result: {...size, target: 'Korean', regions: [{id: 1, text: '兄が', translation: i ? '수정' : '형이'}]}
        })));
        return ok(incomplete ? images.map((sourceURL, i) => ({
        sourceURL, key: jobs[i], id: jobs[i], result: {...size, target: 'Korean', regions: []}
      })) : []);
      case 'parallelCapacity': return ok({limit: 10, available: 10, serverQueue: 1});
      case 'chapterStart': {
        const {mode, parallel} = m;
        if (incomplete) {
          if (m.resumeID !== run.id || m.pages.length !== count ||
              m.pages.some((p,i) => p.page!==i+1 || p.sourceURL!==images[i]))
            return unexpected('Incomplete or shifted page selection');
          return ok(run);
        }
        const pages = m.pages.map(({page, sourceURL, job, previousPage}) => {
          if (sourceURL !== images[page - 1]) unexpected('Wrong source for ' + page);
          if (mode === 'translate' && job) unexpected('Stale reserved job for ' + page);
          if (mode === 'context' && job !== jobs[page - 1]) unexpected('Wrong context job for ' + page);
          if (mode === 'context' && page === 2 && previousPage?.[0] !== 'わかりました1')
            unexpected('Page 2 is missing previous dialogue');
          // The server reserves a job ID before receiving the image.
          return {page, job: jobs[page - 1], stage: mode === 'context' ? 'reviewing' : 'upload'};
        });
        run = {id: crypto.randomUUID(), mode, parallel: Math.min(parallel, pages.length), state: 'running', pages};
        log.starts.push({mode, parallel, pages: pages.map(p => p.page)});
        return ok(run);
      }
      case 'chapterUpload':
        if (p?.stage !== 'upload' || images[m.page - 1] !== m.data)
          return unexpected('Unexpected image upload for ' + m.page);
        log.uploads.push(m.page);
        p.stage = run.pages.indexOf(p) < run.parallel ? 'translating' : 'queued';
        return ok(true);
      case 'chapterStatus': return ok(run);
      case 'status': {
        const preview = run.pages.find(p => p.job === m.id && p.translated);
        if (!preview) return unexpected('Unexpected individual poll');
        log.previews.push(preview.page);
        return ok({status: 'done', result: {...size, target: 'Korean', regions: []}});
      }
      case 'chapterPause':
        run.state = 'paused';
        log.events.push('pause');
        return ok(run);
      case 'chapterResume':
        run.state = 'running';
        for (const p of run.pages) if (p.stage === 'error') {
          // Native failures get a replacement job. Context review keeps the existing job.
          if (run.mode === 'translate') p.job = jobs[p.page - 1] = crypto.randomUUID();
          p.stage = run.mode === 'translate' ? 'translating' : 'reviewing';
          delete p.error;
        }
        log.events.push('resume');
        return ok(run);
      case 'chapterFinish':
        log.events.push('finish');
        return ok(true);
      case 'chapterResult': {
        if (p?.stage !== 'done') return unexpected('Premature result for ' + m.page);
        log.results.push(m.page);
        const applied = p.applied || 0;
        const suggestions = p.pending ? [{id: 1, apply: false, translation: '제안'}] : undefined;
        const result = {...size, target: 'Korean', regions: [{
          id: 1, type: 'text', mode: 'tooltip', bbox: [10, 20, 120, 80], box: [10, 20, 120, 80],
          text: 'わかりました' + m.page, translation: (applied ? '교정 ' : '번역 ') + m.page, fontSize: 18
        }]};
        return ok({job: p.job, result, suggestions, applied, conflicts: 0,
          bubbles: {...size, version: 3, bubbles: []},
          restoration: {...size, version: 1, asset: 'restored-v1.png', regions: []}});
      }
      case 'asset':
        if (!jobs.includes(m.id)) return unexpected('Unknown asset job');
        log.assets.push([jobs.indexOf(m.id)+1,m.name]);
        return ok(images[jobs.indexOf(m.id)]);
      case 'remember':
        if (!jobs.includes(m.id)) return unexpected('Unknown save job');
        log.saved[jobs.indexOf(m.id) + 1] = m.result.regions[0].translation;
        return ok(true);
      default: return unexpected('Unexpected RPC ' + m.type);
    }
  }}};
}

async function setup(browser, batch, count, reconnect) {
  const page = await browser.newPage();
  await page.route('https://queue.test/**', r => r.fulfill({contentType: 'text/html', body: '<main></main>'}));
  await page.goto('https://queue.test/');
  await page.addScriptTag({path: path.resolve(__dirname, '../extension/render.js')});
  await page.evaluate(installServer, {count, reconnect});
  await page.addScriptTag({path: path.resolve(__dirname, '../extension/content.js')});

  const command = async (action, params, type = batch ? 'chapterBatch' : 'control') => {
    const state = await page.evaluate(args => call(...args), [type, action, params]);
    assert(!state.error, state.error);
    return state;
  };
  const until = async predicate => {
    const deadline = Date.now() + 10000;
    for (;;) {
      const state = await page.evaluate(async batch => ({
        log, panel: await call('control', 'status'), batch: batch && await call('chapterBatch', 'status'),
        overlays: document.querySelectorAll('[data-manga-translator-overlay] canvas').length
      }), batch);
      assert.deepEqual(state.log.unexpected, []);
      if (predicate(state)) return state;
      assert(Date.now() < deadline, 'Timeout ' + JSON.stringify(state.log) + ' ' + state.panel.message);
      await page.waitForTimeout(30);
    }
  };
  if (batch) {
    await command('prepare');
    await until(s => s.batch.phase === 'ready');
  }
  const {items} = await command('status', {}, 'control');
  assert.equal(items.length, ['missing', 'reordered'].includes(reconnect) ? count - 2 : reconnect === 'lateImage' ? count - 1 : count);
  const run = (pages, context = false) => {
    const keys = pages.map(n => items[n - 1].key).reverse();
    const skipKeys = items.filter(i => !keys.includes(i.key)).map(i => JSON.stringify([i.sourceURL, i.index]));
    return batch ? command(context ? 'context' : 'translate', {parallel: 10, skipKeys})
      : command(context ? 'contextReview' : 'run', {parallel: 10, keys});
  };
  const idle = () => until(s => !s.panel.running && !s.panel.displayBusy &&
    (!batch || ['done', 'paused', 'error'].includes(s.batch.phase)));
  const complete = (only, failed) => page.evaluate(options => complete(options), {only, failed});
  return {page, command, run, until, idle, complete};
}

async function translateAndReview(browser, batch) {
  const t = await setup(browser, batch, 13);
  const pages = [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
  await t.run(pages);
  // More images than slots, including a gap in the selection. Nothing has finished yet.
  const queued = await t.until(s => s.log.uploads.length === pages.length);
  assert.deepEqual(queued.log.starts, [{mode: 'translate', parallel: 10, pages}]);
  assert.deepEqual(queued.log.uploads, pages);
  assert.deepEqual(queued.log.results, []);

  await t.page.evaluate(() => preview(2));
  const partial = await t.until(s => batch ? s.panel.items[1].state === '이미지 복원' : s.overlays === 1);
  assert.match(partial.panel.message, /서버 접수 12\/12장 · 저장 0장/);
  assert.deepEqual(partial.log.previews, batch ? [] : [2]);
  assert.deepEqual(partial.log.results, []);
  assert.deepEqual(partial.log.saved, {});

  await t.complete(2);
  const one = await t.until(s => batch ? s.batch.completed === 1 : s.panel.items[1].state === '완료');
  assert(one.panel.running);
  assert.deepEqual(one.log.results, [2]);
  assert.equal(one.log.saved[2], '번역 2');
  if (!batch) assert.equal(one.overlays, 1);
  await t.complete();
  const done = await t.idle();
  assert.deepEqual(done.log.results.slice().sort((a, b) => a - b), pages);
  assert.deepEqual(done.log.events, ['finish']);
  assert(!done.panel.items[2].done);
  assert(done.panel.items.every(i => !i.error));
  if (batch) {
    assert.equal(done.batch.completed, pages.length);
    assert.deepEqual(done.batch.failures, []);
    assert.deepEqual(done.batch.pendingJobs, {});
  } else assert.match(done.panel.message, /12장 완료 · 0장 실패/);

  // Manual context review uses the existing job IDs, with no second image upload.
  await t.run([1, 2], true);
  await t.until(s => s.log.starts.length === 2);
  await t.complete();
  const reviewed = await t.idle();
  assert.equal(reviewed.log.starts[1].mode, 'context');
  assert.deepEqual(reviewed.log.starts[1].pages, [1, 2]);
  assert.deepEqual(reviewed.log.uploads, pages);
  assert.deepEqual(reviewed.log.events, ['finish', 'finish']);
  assert.equal(reviewed.log.saved[2], '교정 2');
  if (batch) {
    assert.equal(reviewed.batch.completed, 2);
    assert.deepEqual(reviewed.batch.contextCounts, {applied: 1, pending: 1});
    assert.deepEqual(reviewed.batch.failures, []);
  } else {
    assert.deepEqual((await t.command('contextSuggestions')).map(s => s.page), [1]);
  }
  await t.page.close();
}

async function resume(browser) {
  const t = await setup(browser, false, 3), pages = [1, 2, 3];
  await t.run(pages);
  await t.until(s => s.log.uploads.length === pages.length);
  await t.complete(1);
  await t.until(s => s.panel.items[0].state === '완료');
  await t.command('stop');
  assert.deepEqual((await t.idle()).log.events, ['pause']);
  await t.run(pages);
  const resumed = await t.until(s => s.log.events.includes('resume') || s.log.starts.length > 1);
  assert.equal(resumed.log.starts.length, 1);
  await t.complete(null, 2);
  const failed = await t.idle();
  assert.match(failed.panel.items[1].error, /test failure/);
  assert.deepEqual(failed.log.events, ['pause', 'resume']);
  assert.deepEqual(failed.log.results, [1, 3]);

  await t.run(pages);
  const retry = await t.until(s => s.log.events.length === 3 || s.log.starts.length > 1);
  assert.equal(retry.log.starts.length, 1);
  await t.complete();
  const fixed = await t.idle();
  assert.deepEqual(fixed.log.events, ['pause', 'resume', 'resume', 'finish']);
  assert.equal(fixed.log.starts.length, 1);
  assert.deepEqual(fixed.log.uploads, pages);
  assert.deepEqual(fixed.log.results, [1, 3, 2]);
  assert(fixed.panel.items.every(i => i.done && !i.error));

  // A failed manual review keeps the pending suggestion from the successful page.
  await t.run(pages, true);
  await t.until(s => s.log.starts.length === 2);
  await t.complete(null, 2);
  assert.match((await t.idle()).panel.nameMessage, /test failure/);
  await t.run(pages, true);
  const retryContext = await t.until(s => s.log.events.length === 5 || s.log.starts.length > 2);
  assert.equal(retryContext.log.starts.length, 2);
  await t.complete();
  const reviewed = await t.idle();
  assert.deepEqual(reviewed.log.events.slice(4), ['resume', 'finish']);
  assert.equal(reviewed.log.starts.length, 2);
  assert.deepEqual(reviewed.log.results.slice(3), [1, 3, 2]);
  assert.equal(reviewed.log.saved[2], '교정 2');
  assert.deepEqual((await t.command('contextSuggestions')).map(s => s.page), [1]);
  assert.doesNotMatch(reviewed.panel.nameMessage, /test failure/);
  await t.page.close();
}

async function changeSelection(browser) {
  const t = await setup(browser, false, 3);
  await t.run([1, 2, 3]);
  // Wait until the extension has learned the reserved job IDs for this selection.
  await t.until(s => s.log.uploads.length === 3 && s.panel.items[0].state === '번역');
  await t.command('stop');
  await t.idle();
  await t.run([1, 3]);
  const next = await t.until(s => s.log.starts.length === 2 || s.log.events.includes('resume'));
  assert.deepEqual(next.log.events, ['pause']);
  assert.deepEqual(next.log.starts[1].pages, [1, 3]);
  await t.until(s => s.log.uploads.length === 5);
  await t.complete();
  const done = await t.idle();
  assert.deepEqual(done.log.results, [1, 3]);
  assert(!done.panel.items[1].done);
  await t.page.close();
}

async function recoverIncompleteBatch(browser) {
  for (const mode of ['missing', 'reordered']) {
    const t = await setup(browser, true, 4, mode);
    await t.page.evaluate(() => { document.querySelector('main').style.marginTop = '3000px'; });
    await t.command('translate', {parallel:10,afterContext:true});
    const s = await t.idle();
    assert.deepEqual(s.log.uploads, []);
    if (mode === 'missing') {
      assert.equal(s.batch.phase, 'done', s.batch.message);
      assert.equal(s.batch.completed, 4);
      assert.equal(s.batch.total, 4);
      assert.deepEqual(s.log.results.slice().sort(), [1, 2, 3, 4]);
      assert.equal(s.log.assets.length,4);
      assert(s.log.assets.every(([, name]) => name === 'original.png'), 'Offscreen pages must not fetch extra rasters');
      await t.page.bringToFront();
      await t.page.evaluate(() => document.querySelector('main').scrollIntoView());
      const seen = await t.until(state => state.overlays === 2);
      assert(!seen.log.assets.some(([, name]) => name === 'cleaned.png'), 'Tooltip overlays need no cleaned raster');
    } else {
      assert.equal(s.batch.phase,'error');
      assert.deepEqual(s.log.results,[]);
      assert.deepEqual(s.log.saved,{});
      assert.deepEqual(s.log.events,[]);
    }
    await t.page.close();
  }
}

async function reconnect(browser) {
  const late = await setup(browser, false, 2, 'lateImage');
  await late.page.evaluate(() => loadLast());
  await late.until(s => s.log.attachments.includes('translate') && s.panel.running);
  await late.complete();
  const done = await late.idle();
  assert.deepEqual(done.log.starts, []);
  assert.deepEqual(done.log.uploads, []);
  assert.deepEqual(done.log.results, [1, 2]);
  await late.page.close();

  const stop = await setup(browser, false, 2, 'stop');
  await stop.until(s => s.log.attachments.includes('translate'));
  await stop.command('stop');
  await stop.page.evaluate(() => attachGate.resolve());
  const paused = await stop.idle();
  assert.deepEqual(paused.log.events, ['pause']);
  assert.deepEqual(paused.log.results, []);
  await stop.page.close();
}

(async () => {
  const browser = await chromium.launch({channel: process.env.MANGA_BROWSER_CHANNEL || 'chromium', headless: true});
  try {
    for (const batch of [false, true]) await translateAndReview(browser, batch);
    const restored = await setup(browser, false, 2, 'suggestions');
    assert.deepEqual((await restored.command('contextSuggestions')).map(s => s.page), [1]);
    await restored.page.close();
    await resume(browser);
    await changeSelection(browser);
    await reconnect(browser);
    await recoverIncompleteBatch(browser);
    console.log('PASS server chapter queue, ordered uploads, preview, context, retry, selection and reload');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
