'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

const worker = new vm.Script(fs.readFileSync(require.resolve('../extension/chapter-runs.js'), 'utf8') +
  '\nMangaChapterRuns', {filename: 'chapter-runs.js'});
const tab = {id: 7, url: 'https://reader.test/chapter-1'};
const pages = [1, 2].map(page => ({page, sourceURL: tab.url + '/' + page + '.png'}));

function fixture() {
  // Worker globals disappear on reload. Chrome storage and the controller survive.
  const saved = {}, runs = new Map(), posts = [], drop = new Set();
  const work = {id: 'fixture', revision: 1};
  const options = {server: 'https://server.test', target: 'Korean'};
  const local = {
    get: async keys => structuredClone(keys == null ? saved :
      Object.fromEntries([keys].flat().filter(k => k in saved).map(k => [k, saved[k]]))),
    set: async values => Object.assign(saved, structuredClone(values)),
    remove: async key => { delete saved[key]; }
  };
  async function request(path, options = {}) {
    const [, root, id, action] = path.split('/');
    assert.equal(root, 'chapters');
    if (options.method === 'POST') posts.push(action || 'start');
    if (options.method === 'POST' && !action && !runs.has(id)) {
      const spec = JSON.parse(options.body);
      runs.set(id, {id, mode: spec.mode, state: 'running', parallel: spec.parallel,
        pages: spec.pages.map(p => ({page: p.page, job: p.job || webcrypto.randomUUID(),
          stage: p.job ? 'queued' : 'upload'}))});
    }
    const run = runs.get(id);
    if (!run) throw Object.assign(Error('Missing chapter'), {status: 404});
    if (action === 'pause') run.state = 'paused';
    if (action === 'resume') run.state = 'running';
    if (action === 'finish' || action === 'discard') runs.delete(id);
    if (drop.delete(action || (options.method ? 'start' : 'status'))) {
      throw new TypeError('Network connection dropped');
    }
    return {json: async () => structuredClone(run)};
  }
  let api;
  function reload() {
    api = worker.runInNewContext({
      crypto: webcrypto, TextEncoder, URL, setTimeout,
      chrome: {storage: {local, onChanged: {addListener() {}}}, tabs: {get: async () => tab}},
      settings: async () => options,
      nameContext: async () => ({work}), checkDialectSupport: async () => {},
      MangaNames: {dictionary: () => ({})}, MangaServers: {management: () => 'https://manager.test'},
      MangaReaders: {pageIdentity: url => url.split('#')[0]}, MangaLibrary: {request}
    });
  }
  reload();
  const send = (fields = {}) => api.handle({type: 'chapterStart', mode: 'translate', parallel: 2, pages, ...fields}, {tab});
  const handles = async (batch = false, tabId = tab.id) =>
    structuredClone(await api.handles(tab.url, options, batch, tabId));
  return {send, reload, handles, runs, posts, work, drop};
}

(async () => {
  {
    const {send, runs, posts, drop} = fixture();
    drop.add('start');
    const run = await send();
    assert.equal(runs.size, 1, 'A lost reply must never submit a second chapter');
    assert.deepEqual(posts, ['start', 'start']);
    drop.add('status');
    assert.deepEqual(await send({type: 'chapterStatus', id: run.id}), run);
    assert.equal(drop.size, 0);
  }
  {
    const {send, reload, handles, runs, posts} = fixture();
    const [first, duplicate] = await Promise.all([send(), send()]);
    assert.equal(first.id, duplicate.id, 'Concurrent clicks should start only one chapter');
    const server = runs.get(first.id);
    server.pages[0].stage = 'done';
    server.pages[1].stage = 'queued';
    reload();
    assert.deepEqual(await handles(), [{id: first.id, mode: 'translate', pages: [1, 2]}]);
    assert.deepEqual(await handles(true), [], 'Batch and panel handles must be separate');
    assert.deepEqual(await handles(false, tab.id + 1), [], 'Another tab must not take over a live chapter');
    const attach = {type: 'chapterAttach', id: first.id};
    assert.deepEqual(await send(attach), server);
    const changed = [pages[0], {...pages[1], sourceURL: tab.url + '/new.png'}];
    assert.equal(await send({...attach, pages: changed}), null);
    for (const state of ['paused', 'error']) {
      server.state = state;
      assert.equal(await send(attach), null, 'Reload must not restart a ' + state + ' run');
    }
    server.state = 'running';
    const resumed = await send({pages: pages.map((p, i) => ({...p, job: server.pages[i].job}))});
    assert.deepEqual(resumed, server, 'Reload must preserve queued work and completed jobs');
    assert.deepEqual(posts, ['start']);
    server.state = 'done';
    server.pages[1].stage = 'done';
    assert.deepEqual(await send(attach), server, 'Completed results still need delivery after reload');
    await send({type: 'chapterFinish', id: server.id});
    reload();
    assert.deepEqual(await handles(), []);
    assert.notEqual((await send()).id, server.id);
    assert.deepEqual(posts, ['start', 'finish', 'start']);
  }

  {
    const {send, reload, runs, posts} = fixture();
    const context = {mode: 'context', pages: pages.map(p => ({...p, job: webcrypto.randomUUID()}))};
    const first = await send(context);
    reload();
    assert.equal((await send(context)).id, first.id);
    const replacement = {...context.pages[1], job: webcrypto.randomUUID()};
    const next = await send({...context, pages: [context.pages[0], replacement]});
    assert.notEqual(next.id, first.id, 'Retranslated pages need a new context review');
    assert.equal(next.pages[1].job, replacement.job);
    assert(!runs.has(first.id));
    assert.deepEqual(posts, ['start', 'discard', 'start']);
  }

  {
    const {send, reload, runs, posts} = fixture();
    const first = await send({batch: true});
    const server = runs.get(first.id);
    server.state = 'paused';
    server.pages[0].stage = 'done';
    server.pages[1].stage = 'queued';
    reload();
    const remaining = {batch: true, resumeID: first.id, pages: [pages[1]]};
    await assert.rejects(send({...remaining, pages: [{...pages[1], sourceURL: pages[0].sourceURL}]}));
    await assert.rejects(send({...remaining, pages: [pages[0]]}), 'Missing an unfinished page would stall the batch');
    assert.deepEqual(posts, ['start'], 'A changed or missing source must not consume or discard the saved batch');
    assert.equal((await send(remaining)).id, first.id, 'A completed page may be omitted on resume');
    assert.deepEqual(posts, ['start', 'resume']);
  }

  {
    const {send, reload, runs, work, posts} = fixture();
    const first = await send();
    work.revision++;
    await assert.rejects(send({type: 'chapterStatus', id: first.id}), /사전/);
    const reserved = pages.map((page, i) => ({...page, job: first.pages[i].job}));
    const retry = await send({type: 'chapterResume', id: first.id, pages: reserved});
    assert.notEqual(retry.id, first.id, 'Retry must use the updated dictionary');
    assert(retry.pages.every(p => p.stage === 'upload'), 'Discarded reservations belong to the old chapter');
    assert(!runs.has(first.id));
    assert.deepEqual(posts, ['start', 'pause', 'discard', 'start']);
    reload();
    assert.equal((await send()).id, retry.id);
  }
  console.log('PASS chapter worker reload, context job identity, batch source validation and dictionary recovery');
})().catch(error => {console.error(error); process.exitCode = 1;});
