'use strict';

const queueKey = 'mangaChapterBatch';
const workerKey = 'mangaChapterBatchWorker';
const lockName = 'manga-chapter-batch';
const $ = id => document.getElementById('batch-' + id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const activeStates = ['preparing', 'translating', 'covering', 'reviewing', 'downloading'];
for (const [preset, label] of Object.entries(MangaFonts.workPresets)) {
  $('font').add(new Option(label, preset));
}
const labels = {
  queued: '대기', preparing: '페이지 수집 중', translating: '번역 중', covering: '가림 검사 중', reviewing: '문맥 재번역 중', downloading: 'ZIP 저장 중',
  done: '완료', error: '실패', paused: '일시중지',
};

let availablePages = 0;
async function refreshPageCapacity() {
  try {
    const reply = await chrome.runtime.sendMessage({type:'parallelCapacity'});
    availablePages = reply?.value?.available || 0;
  } catch { availablePages = 0; }
  render();
}
let queue = null;
let busy = false;
let pauseRequested = false;
let executing = false;
let tabId;
let workerWindowId;
let runId;
let notice = '';

function render() {
  const jobs = queue?.jobs || [];
  const unsettled = jobs.some(job => activeStates.includes(job.state) || ['queued', 'paused'].includes(job.state));
  const locked = busy || jobs.some(job => activeStates.includes(job.state));
  $('start').disabled = locked || unsettled;
  if ($('spreads')) $('spreads').disabled = locked;
  $('pause').disabled = !executing || pauseRequested;
  $('worker').disabled = workerWindowId == null;
  $('resume').disabled = busy || !unsettled;
  $('retry').disabled = busy || unsettled || !jobs.some(job => job.state === 'error');
  $('clear').disabled = busy || !jobs.length;
  for (const field of ['urls', 'mode', 'font', 'mosaic', 'mosaic-auto']) $(field).disabled = locked || unsettled;
  const mode = $('mode').value;
  const displayOptions = mode === 'translate' || mode === 'collect';
  $('followups').hidden = mode !== 'translate' && mode !== 'context';
  $('context-option').hidden = mode !== 'translate';
  $('after-context').disabled = locked || unsettled || $('context-option').hidden;
  $('after-zip').disabled = locked || unsettled || $('followups').hidden;
  $('mosaic').disabled ||= !displayOptions;
  $('mosaic-auto').disabled ||= !displayOptions;
  $('font').disabled ||= mode === 'context';
  $('mosaic-options').hidden = !displayOptions || !$('mosaic').value;
  $('mosaic-block').disabled = locked || unsettled || $('mosaic-options').hidden || $('mosaic-auto').checked;
  const help = $('mode-help');
  help.textContent = mode === 'context' ? '저장된 한국어 번역의 문맥을 재검토하고 자동 적용 가능한 교정안을 저장합니다.'
    : mode === 'download' ? '회차마다 ZIP 하나를 저장합니다. 번역이 없는 페이지는 원본을 담습니다.' : '';
  help.hidden = !help.textContent;
  $('mosaic-size').textContent = $('mosaic-block').value + ' px';
  $('parallel').disabled = locked || unsettled || !['translate','context'].includes(mode) || availablePages < 2;
  $('parallel').title = availablePages < 2 ? '64GB급 CUDA 서버와 두 페이지 이상의 여유 슬롯이 필요합니다.' : '';
  $('parallel-count').disabled = $('parallel').disabled || !$('parallel').checked;
  $('overwrite').disabled = locked || unsettled || $('mode').value !== 'translate';
  const done = jobs.filter(job => job.state === 'done').length;
  const errors = jobs.filter(job => job.state === 'error').length;
  const summary = jobs.length ? `${jobs.length}회차 · 완료 ${done} · 실패 ${errors}` : '대기열이 비어 있습니다.';
  const message = notice || summary;
  if ($('status').textContent !== message) $('status').textContent = message;
  const oldRows = [...$('list').rows];
  jobs.forEach((job, index) => {
    const signature = JSON.stringify([job.url,job.state,job.total,job.completed,job.reviewed,job.skipped,job.message,job.failures,job.pages]);
    if (oldRows[index]?.dataset.signature === signature) return;
    const row = document.createElement('tr');
    row.dataset.signature = signature;
    row.dataset.state = job.state;
    const link = document.createElement('a');
    link.href = job.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = job.url;
    row.insertCell().append(link);
    row.insertCell().textContent = job.state === 'done' && queue.mode === 'collect' && !queue.mosaic?.mode ? '목록 수집 완료' : labels[job.state];
    const counts = [];
    if (job.total) counts.push(`${job.total}장`);
    if (job.completed && queue.mode !== 'context') counts.push(`번역 ${job.completed}`);
    if (job.reviewed || queue.mode === 'context' && job.completed) counts.push(`검토 ${job.reviewed || job.completed}`);
    if (job.skipped) counts.push(`기존 ${job.skipped}`);
    row.insertCell().textContent = counts.join(' · ') || '—';
    const details = row.insertCell();
    if (job.message) details.append(document.createTextNode(job.message));
    if (job.pages?.length) {
      const list = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = `${job.pages.length}장 목록`;
      list.append(summary);
      list.addEventListener('toggle', () => {
        if (!list.open || list.children.length > 1) return;
        const pages = document.createElement('ol');
        for (const url of job.pages) {
          const item = document.createElement('li');
          if (url) {
            const source = document.createElement('a');
            source.href = url;
            source.target = '_blank';
            source.rel = 'noopener noreferrer';
            source.textContent = '원본 이미지';
            item.append(source);
          } else item.textContent = '뷰어 페이지';
          pages.append(item);
        }
        list.append(pages);
      });
      details.append(list);
    }
    if (job.failures?.length) {
      const list = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = `${job.failures.length}장 실패`;
      list.append(summary);
      const pages = document.createElement('ul');
      for (const failure of job.failures) {
        const item = document.createElement('li');
        item.textContent = `${failure.page}p · ${failure.error}`;
        pages.append(item);
      }
      list.append(pages);
      list.open = openErrors.has(job.url);
      list.addEventListener('toggle', () => {
        if (list.open) openErrors.add(job.url);
        else openErrors.delete(job.url);
      });
      details.append(list);
    }
    if (oldRows[index]) oldRows[index].replaceWith(row);
    else $('list').append(row);
  });
  oldRows.slice(jobs.length).forEach(row => row.remove());
}

const openErrors = new Set();
async function loadQueue() {
  return (await chrome.storage.local.get(queueKey))[queueKey] || null;
}
async function saveQueue() {
  if (queue) await chrome.storage.local.set({[queueKey]:queue});
  else await chrome.storage.local.remove(queueKey);
  render();
}

function parseLinks(value) {
  const urls = new Set();
  for (const [index, input] of value.split(/\r?\n/).entries()) {
    if (!input.trim()) continue;
    let url;
    try { url = new URL(input.trim()); } catch {}
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
      throw Error(`${index + 1}번째 줄에 http 또는 https 회차 주소를 입력하세요.`);
    }
    // Hash positions in viewers identify a selected page, not a chapter.
    url.hash = '';
    urls.add(url.href);
  }
  if (!urls.size) throw Error('회차 주소를 한 줄에 하나씩 입력하세요.');
  return [...urls];
}

async function command(action, options={}) {
  const reply = await chrome.tabs.sendMessage(tabId, {type:'chapterBatch',action,runId,...options});
  if (!reply?.ok) throw Error(reply?.error || '회차 탭과 연결이 끊겼습니다.');
  return reply;
}

async function showWorker() {
  if (workerWindowId == null) return;
  const window = await chrome.windows.get(workerWindowId);
  await chrome.windows.update(workerWindowId, window.state === 'minimized'
    ? {state:'normal',focused:true} : {focused:true});
}

async function forgetWorker(worker) {
  if (!worker) return;
  const tab = await chrome.tabs.get(worker.tabId).catch(() => null);
  if (tab?.windowId === worker.windowId) await chrome.tabs.remove(worker.tabId).catch(() => {});
  await chrome.storage.session.remove(workerKey);
}

async function waitForChapter(tab, windowId) {
  const deadline = Date.now() + 45000;
  while (!pauseRequested && Date.now() < deadline) {
    const current = await chrome.tabs.get(tab);
    if (current.windowId !== windowId || !current.active) throw Error('회차 작업 탭을 원래 창에서 활성화하세요.');
    if (current.status === 'complete' && !current.pendingUrl) {
      if (!/^https?:/.test(current.url || '')) throw Error('회차 주소를 열 수 없습니다.');
      return;
    }
    await sleep(250);
  }
  if (!pauseRequested) throw Error('회차 사이트 응답 대기 시간이 지났습니다.');
}

async function openChapter(job, previous) {
  const window = previous && await chrome.windows.get(previous.windowId).catch(() => null);
  const tab = window
    ? await chrome.tabs.create({windowId:window.id,url:'about:blank',active:true})
    : (await chrome.windows.create({url:'about:blank',type:'normal',focused:false})).tabs?.[0];
  if (!tab) throw Error('회차 작업 창을 열 수 없습니다.');
  const worker = {windowId:tab.windowId,tabId:tab.id};
  await forgetWorker(previous);
  await chrome.storage.session.set({[workerKey]:worker});
  try {
    await chrome.tabs.update(tab.id, {url:job.url});
    return worker;
  } catch (error) {
    await forgetWorker(worker);
    throw error;
  }
}

function updateProgress(job, report, startingKeys, startingContext) {
  job.total = report.total || job.total;
  if (report.serverRun && ['translating','reviewing'].includes(job.state)) job.serverRun = report.serverRun;
  if (queue.mode === 'collect' && Array.isArray(report.pages)) job.pages = report.pages;
  if (job.state === 'translating') {
    job.completedKeys = [...new Set([...startingKeys, ...(report.completedKeys || [])])];
    job.completed = job.completedKeys.length;
    job.skipped = report.skipped || 0;
    job.pendingJobs = report.pendingJobs || {};
    if (report.combinedReview) {
      job.reviewOnlyKeys = [...new Set([...(job.reviewOnlyKeys || []), ...(report.reviewOnlyKeys || [])])];
      job.reviewed = job.completedKeys.length;
      job.skipped += job.reviewOnlyKeys.length;
      job.completed = Math.max(0, job.reviewed - job.reviewOnlyKeys.length);
    }
  }
  if (job.state === 'reviewing') {
    job.reviewedKeys = [...new Set([...startingKeys, ...(report.completedKeys || [])])];
    job.reviewed = job.reviewedKeys.length;
  }
  job.failures = report.failures || [];
  job.message = report.message || '';
  if (startingContext && report.contextCounts) {
    job.contextCounts = {
      applied: startingContext.applied + report.contextCounts.applied,
      pending: startingContext.pending + report.contextCounts.pending,
    };
    if (report.phase === 'done') {
      job.message = `${job.reviewed}장 검토 · ${job.contextCounts.applied}곳 적용`;
      if (job.contextCounts.pending) job.message += ` · ${job.contextCounts.pending}곳 수동 검토 필요`;
    }
  }
}

async function waitForPhase(job, report, working, startingKeys, startingContext) {
  let checkpoint = '';
  while (report.phase === working) {
    updateProgress(job, report, startingKeys, startingContext);
    const progress = JSON.stringify([job.completedKeys,job.reviewedKeys,job.pendingJobs,job.failures,job.serverRun]);
    if (progress !== checkpoint) {
      checkpoint = progress;
      await saveQueue();
    } else render();
    if (pauseRequested) {
      await command('stop');
    }
    await sleep(1000);
    report = await command('status');
  }
  updateProgress(job, report, startingKeys, startingContext);
  return report;
}

// Extension pages use the same renderer as the selection export.
async function exportCommand(action, pageIdentity, key) {
  const reply = await chrome.tabs.sendMessage(tabId, {type:'control',action,pageIdentity,key,exportId:runId});
  if (!reply || reply.error) throw Error(reply?.error || '회차 저장 탭과 연결이 끊겼습니다.');
  return reply;
}

function zipName(title, url) {
  const path = new URL(url).pathname.split('/').filter(Boolean).pop() || 'manga';
  const source = (title || path).replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
  let name = [...source].slice(0, 100).join('').replace(/[. ]+$/, '');
  if (!name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = 'manga-' + name;
  return name + '.zip';
}

function waitForDownload(id) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      chrome.downloads.onChanged.removeListener(onChange);
      if (error) reject(error);
      else resolve();
    };
    const onChange = delta => {
      if (delta.id !== id) return;
      if (delta.state?.current === 'complete') finish();
      if (delta.state?.current === 'interrupted') finish(Error('ZIP 다운로드가 중단되었습니다. ' + (delta.error?.current || '')));
    };
    chrome.downloads.onChanged.addListener(onChange);
    chrome.downloads.search({id}).then(([saved]) => {
      if (!saved) finish(Error('다운로드 기록을 찾지 못했습니다.'));
      else if (saved.state !== 'in_progress') onChange({id,state:{current:saved.state},error:{current:saved.error}});
    }, finish);
  });
}

async function finishChapterDownload(job) {
  try {
    await waitForDownload(job.downloadId);
  } finally {
    delete job.downloadId;
  }
  const warning = job.failures.length ? ' · manifest.json에 누락·경고 기록' : '';
  const review = job.contextCounts?.pending ? ` · 문맥 ${job.contextCounts.pending}곳 검토 필요` : '';
  job.message = `ZIP 저장 완료 · 이미지 ${job.zipImages}개` + warning + review;
  return job.failures.length ? 'error' : 'done';
}

async function downloadChapter(job, pageIdentity, title) {
  job.state = 'downloading';
  job.message = '회차 ZIP 준비 중';
  job.failures = [];
  await saveQueue();
  if (pauseRequested) return 'paused';
  const files = [], manifest = [];
  let images = 0, read = 0;
  const indexName = entry => String(entry.index+1).padStart(4,'0');
  try {
    const state = await exportCommand('exportStart', pageIdentity);
    const optionsKey = 'export-groups:' + pageIdentity;
    const options = (await chrome.storage.local.get(optionsKey))[optionsKey] || {};
    const pages = state.items;
    const groups = MangaZip.plan(pages,new Set(pages.map(entry=>entry.key)),options);
    for (const group of groups) {
      const items = [];
      for (const entry of group) {
        if (pauseRequested) return 'paused';
        job.message = `ZIP 이미지 읽기 · ${++read}/${pages.length}장`;
        render();
        try {
          const item = await exportCommand('export', pageIdentity, entry.key);
          if (!item.data?.startsWith('data:image/')) throw Error('이미지 데이터를 받지 못했습니다.');
          items.push(item);
        } catch (error) {
          items.push({error:error.message});
        }
      }
      if (pauseRequested) return 'paused';
      let mergeWarning = '';
      if (group.length === 2 && items.every(item=>!item.error)) {
        try {
          const merged = await MangaZip.merge(items.map(item=>item.data),options.direction);
          const name = group.map(indexName).join('-')+'.png';
          files.push({name,data:merged.data});
          manifest.push({indices:group.map(e=>e.index+1),file:name,direction:options.direction==='ltr'?'ltr':'rtl',
            pages:items.map((item,i)=>({index:group[i].index+1,kind:item.kind,warning:item.warning}))});
          for (const [i,item] of items.entries()) if (item.warning) job.failures.push({page:group[i].index+1,error:item.warning});
          images++;
          continue;
        } catch (error) {
          mergeWarning = '묶음 저장 실패 · 개별 저장: '+error.message;
        }
      }
      for (const [i,entry] of group.entries()) {
        const item = items[i], index = entry.index+1;
        try {
          if (item.error) throw Error(item.error);
          const file = await MangaZip.imageFile(indexName(entry),item.data);
          files.push(file);
          const warning = [item.warning,mergeWarning].filter(Boolean).join(' · ');
          manifest.push({index,file:file.name,kind:item.kind,warning});
          if (warning) job.failures.push({page:index,error:warning});
          images++;
        } catch (error) {
          manifest.push({index,error:error.message});
          job.failures.push({page:index,error:error.message});
        }
      }
    }
  } finally {
    await exportCommand('exportEnd', pageIdentity).catch(()=>{});
  }
  if (pauseRequested) return 'paused';
  if (!images) throw Error('ZIP에 담을 이미지를 읽지 못했습니다.');
  files.push({name:'manifest.json',data:new TextEncoder().encode(JSON.stringify({chapter:job.url,pages:manifest},null,2))});
  const url = URL.createObjectURL(MangaZip.create(files));
  try {
    job.message = `ZIP 다운로드 중 · 이미지 ${images}개`;
    render();
    job.downloadId = await chrome.downloads.download({url,filename:zipName(title,job.url),conflictAction:'uniquify',saveAs:false});
    job.zipImages = images;
    await saveQueue();
    return await finishChapterDownload(job);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function processChapter(job, worker) {
  await waitForChapter(worker.tabId, worker.windowId);
  if (pauseRequested) return 'paused';
  const connected = await chrome.runtime.sendMessage({type:'connect',tabId,injectOnly:true});
  if (!connected?.ok || connected.value?.error) throw Error(connected?.error || connected?.value?.error || '회차 페이지에 연결할 수 없습니다.');
  if (pauseRequested) return 'paused';
  let report = await command('prepare', {includePages:queue.mode === 'collect'});
  if (report.needsForeground && !pauseRequested) await showWorker();
  report = await waitForPhase(job, report, 'preparing');
  if (report.phase === 'paused' || pauseRequested) return 'paused';
  if (report.phase !== 'ready' || (queue.mode === 'collect' && job.failures.length)) return 'error';
  const pageURL = report.pageURL;
  if (queue.font) {
    const profile = MangaFonts.presetPolicy(queue.font);
    if (!profile) throw Error('일괄 작업의 글꼴 프리셋을 다시 선택하세요.');
    try {
      // This extension page saves the same policy as the standalone font settings.
      const {key} = await MangaWorkFonts.read(report.pageURL, worker.tabId);
      if (pauseRequested) return 'paused';
      await MangaWorkFonts.save(key, profile, {keepSamePreset:true});
    } catch (error) {
      throw Error('작품 글꼴을 저장하지 못했습니다. ' + error.message);
    }
  }
  const steps = [];
  if (queue.mode === 'translate') steps.push(['translating','translate']);
  if (queue.mode === 'context' || queue.afterContext) steps.push(['reviewing','context']);
  if (queue.mosaic?.mode) steps.push(['covering','cover']);
  for (const [i,[state,action]] of steps.entries()) {
    if (i < (job.nextStep || 0)) continue;
    if (action === 'context' && job.combinedReview) continue;
    if (pauseRequested) return 'paused';
    job.state = state;
    await saveQueue();
    if (pauseRequested) return 'paused';
    let options = queue.mosaic;
    let keys, context;
    if (action === 'translate') {
      keys = job.completedKeys || [];
      options = {parallel:queue.parallel || 1,overwrite:queue.overwrite,skipKeys:keys,resumeJobs:job.pendingJobs,serverRun:job.serverRun,afterContext:queue.afterContext,afterZip:queue.afterZip};
      if (queue.afterContext) context = job.contextCounts || {applied:0,pending:0};
    } else if (action === 'context') {
      keys = job.reviewedKeys || (queue.mode === 'context' ? job.completedKeys : null) || [];
      // A saved queue from a previous build may have used completedKeys for review.
      context = job.contextCounts || {applied:0,pending:0};
      options = {skipKeys:keys,skipEmpty:queue.mode==='translate',parallel:queue.parallel || 1,serverRun:job.serverRun};
    }
    report = await command(action, options);
    report = await waitForPhase(job, report, state, keys, context);
    if (report.phase === 'paused' || pauseRequested && report.phase !== 'done') return 'paused';
    if (report.phase !== 'done' || job.failures.length) return 'error';
    if (action === 'translate') job.combinedReview = !!report.combinedReview;
    delete job.serverRun;
    job.nextStep = i+1;
    await saveQueue();
  }
  if (queue.mode === 'download' || queue.afterZip) {
    const tab = await chrome.tabs.get(worker.tabId);
    return downloadChapter(job, pageURL, tab.title);
  }
  if (job.contextCounts?.pending && !job.message.includes('검토 필요')) {
    job.message += ` · 문맥 ${job.contextCounts.pending}곳 검토 필요`;
  }
  return 'done';
}

async function executeQueue() {
  pauseRequested = false;
  notice = '';
  const jobWorker = (await chrome.storage.session.get(workerKey))[workerKey];
  // A dashboard may have closed during execution. Remove its own work tab
  // before opening another, then restore progress from the saved queue.
  await forgetWorker(jobWorker);
  let worker;
  for (const job of queue.jobs) {
    if (activeStates.includes(job.state)) job.state = 'paused';
  }
  try {
    executing = true;
    for (const job of queue.jobs) {
      if (pauseRequested) break;
      if (!['queued', 'paused'].includes(job.state)) continue;
      job.state = job.downloadId == null ? 'preparing' : 'downloading';
      job.message = job.downloadId == null ? '회차 페이지를 여는 중' : '기존 ZIP 다운로드 확인 중';
      await saveQueue();
      try {
        if (job.downloadId != null) {
          job.state = await finishChapterDownload(job);
        } else {
          worker = await openChapter(job, worker);
          tabId = worker.tabId;
          workerWindowId = worker.windowId;
          runId = crypto.randomUUID();
          job.state = await processChapter(job, worker);
        }
      } catch (error) {
        job.state = pauseRequested ? 'paused' : 'error';
        job.message = error.message;
      }
      if (job.state === 'done') {
        delete job.completedKeys;
        delete job.pendingJobs;
        delete job.reviewedKeys;
        delete job.reviewOnlyKeys;
        delete job.nextStep;
      }
      await saveQueue();
    }
  } finally {
    executing = false;
    tabId = null;
    workerWindowId = null;
    runId = null;
    await forgetWorker(worker);
    if (pauseRequested) notice = '일시중지됨 · 대기열을 계속할 수 있습니다.';
  }
}

async function withQueue(action, needsDownloads=false) {
  if (busy) return;
  busy = true;
  notice = '';
  render();
  try {
    if (needsDownloads) {
      let granted;
      try {
        granted = await chrome.permissions.request({permissions:['downloads']});
      } catch {
        throw Error('브라우저 확장 관리 화면에서 Manga Translator를 새로고침한 뒤 다시 실행하세요.');
      }
      if (!granted) throw Error('회차 ZIP을 저장하려면 다운로드 권한을 허용하세요.');
    }
    await navigator.locks.request(lockName, {ifAvailable:true}, async lock => {
      if (!lock) throw Error('다른 일괄 작업 탭에서 대기열을 실행 중입니다.');
      queue = await loadQueue();
      await action();
    });
  } catch (error) {
    notice = error.message;
  } finally {
    busy = false;
    pauseRequested = false;
    render();
  }
}

$('form').addEventListener('submit', event => {
  event.preventDefault();
  withQueue(async () => {
    if (queue?.jobs.some(job => ['queued', 'paused', ...activeStates].includes(job.state))) {
      throw Error('진행 중인 대기열을 계속하거나 비운 뒤 새로 시작하세요.');
    }
    const mode = $('mode').value;
    queue = {mode,parallel:['translate','context'].includes(mode) && availablePages>=2 && $('parallel').checked ? Math.min(10,Math.max(1,Math.floor(Number($('parallel-count').value)||1))) : 1,overwrite:$('overwrite').checked,font:mode==='context'?'':$('font').value,
      afterContext:mode==='translate'&&$('after-context').checked,
      afterZip:['translate','context'].includes(mode)&&$('after-zip').checked,
      mosaic:{mode:['translate','collect'].includes($('mode').value)?$('mosaic').value:'',block:$('mosaic-auto').checked?null:Number($('mosaic-block').value)},
      jobs:parseLinks($('urls').value).map(url => ({url,state:'queued'}))};
    await saveQueue();
    await executeQueue();
  }, $('mode').value === 'download' || !$('followups').hidden && $('after-zip').checked);
});
$('pause').addEventListener('click', () => {
  pauseRequested = true;
  notice = '일시중지 요청 중';
  if (tabId != null) command('stop').catch(() => {});
  render();
});
$('worker').addEventListener('click', () => showWorker().catch(error => {notice = error.message;render();}));
$('resume').addEventListener('click', () => withQueue(async () => {
  if (queue) await executeQueue();
}, queue?.mode === 'download' || queue?.afterZip));
$('retry').addEventListener('click', () => withQueue(async () => {
  if (!queue) return;
  for (const job of queue.jobs) if (job.state === 'error') job.state = 'queued';
  await saveQueue();
  await executeQueue();
}, queue?.mode === 'download' || queue?.afterZip));
$('clear').addEventListener('click', () => withQueue(async () => {
  queue = null;
  $('urls').value = '';
  openErrors.clear();
  await forgetWorker((await chrome.storage.session.get(workerKey))[workerKey]);
  await saveQueue();
  notice = '대기열을 비웠습니다. 서버에 제출한 작업과 번역 결과는 보존됩니다.';
}));
for (const field of ['mode', 'mosaic', 'mosaic-auto']) $(field).addEventListener('change', render);
$('mosaic-block').addEventListener('input', render);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[queueKey] && !busy) {
    queue = changes[queueKey].newValue || null;
    render();
  }
});

loadQueue().then(saved => {
  queue = saved;
  if (saved) {
    $('urls').value = saved.jobs.map(job => job.url).join('\n');
    $('mode').value = saved.mode;
    $('parallel').checked = saved.parallel > 1;
    $('parallel-count').value = saved.parallel > 1 ? saved.parallel : 10;
    $('overwrite').checked = saved.overwrite;
    $('after-context').checked = !!saved.afterContext;
    $('after-zip').checked = !!saved.afterZip;
    $('font').value = saved.font || '';
    $('mosaic').value = saved.mosaic?.mode || '';
    $('mosaic-auto').checked = saved.mosaic?.block == null;
    if (saved.mosaic?.block != null) $('mosaic-block').value = saved.mosaic.block;
    $('font').closest('details').open = !!(saved.font || saved.mosaic?.mode);
  }
}).catch(error => {notice = error.message;}).finally(render);

$('parallel').addEventListener('change', render);
if ($('spreads')) $('spreads').onclick = () => {
  try {
    const urls = $('urls').value.trim() ? parseLinks($('urls').value) : (queue?.jobs || []).map(j=>j.url);
    if (!urls.length) throw Error('검사할 회차 주소를 입력하세요.');
    MangaSpreads.open(urls);
  } catch (error) { notice = error.message; render(); }
};
void refreshPageCapacity();
setInterval(refreshPageCapacity,10000);
