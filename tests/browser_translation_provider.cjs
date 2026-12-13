const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(process.env.MANGA_PLAYWRIGHT || process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = ['../control/internal/assets/bundle/web', '../control/web/dist']
  .map(dir => path.resolve(__dirname, dir))
  .find(dir => fs.existsSync(path.join(dir, 'index.html')));
assert(root, 'Compiled control web assets required');
const origin = 'http://127.0.0.1:8794';

async function smoke(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const profile = model => ({ model, hasKey: false, inputTokens: 123, outputTokens: 45, requests: 2 });
  const profiles = { openai: profile('gpt-4o-mini'), 'opencode-go': profile('kimi-k2.5'), gemini: profile('gemini-3-flash-preview') };
  const state = {
    supported: true, phase: 'idle', version: 'test', ready: false,
    components: [], services: [], profiles: [], progress: {}, hardware: {}, system:{cpus:4},
    settings: { model: 'local-model', threads: 4 },
    models: [{ id: 'local-model', name: 'Local', group: 'translation', selected: true }],
    translation: { provider: 'local', profiles }
  };
  const secret = 'sk-smoke-only-never-echo';
  await page.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) {
      errors.push(`Unexpected origin: ${url.origin}`);
      return route.abort();
    }
    const reply = json => {
      if (JSON.stringify(json).includes(secret)) errors.push('Secret in API response');
      return route.fulfill({ json });
    };
    const name = url.pathname;
    if (name === '/api/state') return reply(state);
    if (name === '/api/update/state') return reply({ update: { status: 'idle' } });
    const match = name.match(/^\/api\/translation\/(models|check|save)$/);
    if (match && req.method() === 'POST') {
      const { provider, key, model, clearKey } = req.postDataJSON();
      const current = profiles[provider];
      if (match[1] === 'models') return reply({ models: [current.model, 'alternate-model'] });
      if (match[1] === 'save') {
        state.settings.provider = state.translation.provider = provider || 'local';
        if (current) {
          current.model = model;
          current.hasKey = !clearKey && Boolean(key || current.hasKey);
        }
      }
      return reply({ ok: true });
    }
    if (name.startsWith('/api/')) return route.fulfill({ status: 404, json: {} });
    const file = path.join(root, name === '/' ? 'index.html' : name);
    return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });

  const selector = page.locator('select:has(option[value="openai"]):has(option[value="opencode-go"])');
  const key = page.locator('input[type=password]:visible');
  async function openSetup() {
    await page.goto(origin);
    await page.getByRole('button', { name: '설치 관리', exact: true }).last().click();
    await page.locator('details[data-group="translation"] > summary').evaluate(el => {for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==="DETAILS")p.open=true;});
    await selector.waitFor();
  }
  async function layout() {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `Horizontal overflow at ${width}px`);
    for (const control of [selector, ...await key.all()]) {
      const box = await control.boundingBox();
      assert(box && box.x >= -1 && box.x + box.width <= width + 1, `Clipped control at ${width}px`);
    }
  }
  async function submit(action, label, provider, expectedKey) {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === `${origin}/api/translation/${action}`),
      page.getByRole('button', { name: label }).first().click()
    ]);
    const body = response.request().postDataJSON();
    assert.equal(body.provider || 'local', provider);
    assert((body.key || '') === expectedKey, 'Incorrect provider key handling');
    assert(!body.clearKey);
    assert.deepEqual(await response.json(), { ok: true });
  }

  await openSetup();
  const local = await selector.inputValue();
  assert(['', 'local'].includes(local));
  await layout();
  for (const provider of ['openai', 'opencode-go', 'gemini']) {
    await selector.selectOption(provider);
    await key.waitFor();
    assert.equal(await key.inputValue(), '');
    await layout();
    await key.fill(secret);
    await page.getByRole('button', {name:'모델 목록 새로고침'}).click();
    const models = page.getByLabel('번역 모델', {exact:true});
    await page.locator('select.model').waitFor();
    await models.selectOption('alternate-model');
    await layout();
    await submit('check', /연결 확인|연결 테스트|키 확인|검증/, provider, secret);
    await submit('save', /^저장$/, provider, secret);
    await openSetup();
    assert.equal(await selector.inputValue(), provider);
    assert(profiles[provider].hasKey);
    assert.equal(await models.inputValue(), 'alternate-model');
    assert.equal(await key.inputValue(), '');
    assert(!(await page.content()).includes(secret));
    await submit('check', /연결 확인|연결 테스트|키 확인|검증/, provider, '');
  }
  await selector.selectOption(local);
  await key.waitFor({ state: 'hidden' });
  await submit('save', /^저장$/, 'local', '');
  await openSetup();
  assert.equal(await selector.inputValue(), local);
  await layout();
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [1440, 375]) await smoke(browser, width);
    console.log('PASS: Korean translation provider selection, key handling and responsive layout');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
