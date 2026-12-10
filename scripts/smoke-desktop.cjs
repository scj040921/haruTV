// Verify the real Electron renderer with local fixtures and a disposable profile.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'output/playwright');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'harutv-smoke-'));
const checks = [];
let desktop;
let reviewPage;
function check(name, value) { assert.ok(value, name); checks.push(name); }
async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
async function eventually(fn, label) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await fn()) return check(label, true);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(label);
}
async function readDatabase(page, table, key) {
  return page.evaluate(({ table, key }) => new Promise((resolve, reject) => {
    const request = indexedDB.open('libretv');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const store = db.transaction(table).objectStore(table);
      const read = key === undefined ? store.getAll() : store.get(key);
      read.onsuccess = () => { const value = read.result; db.close(); resolve(value); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
  }), { table, key });
}
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const env = { ...process.env, HARUTV_USER_DATA_DIR: profile, HARUTV_PORT: String(await freePort()) };
  delete env.ELECTRON_RUN_AS_NODE;
  const packaged = process.env.HARUTV_SMOKE_EXECUTABLE;
  desktop = await _electron.launch({ executablePath: packaged ? path.resolve(packaged) : require('electron'), args: packaged ? [] : [root], env, timeout: 60_000 });
  const context = desktop.context();
  // Keep external poster availability out of functional catalogue assertions;
  // slow image providers otherwise occupy local HTTP connections during search.
  await context.route('**/api/brands/poster?**', (route) => route.fulfill({ status: 404 }));
  await context.route('**/api/proxy?**', (route) => route.fulfill({ contentType: 'image/png', body: fs.readFileSync(path.join(root, 'public/harutv.png')) }));
  await context.route('**/api/status', async (route) => {
    const response = await route.fetch();
    const status = await response.json();
    // Keep native authentication real; prevent preset providers from being used
    // by fixture searches or the live page during a repeatable local regression.
    await route.fulfill({ json: { ...status, defaultSources: [], defaultLiveSources: [], defaultSubscriptions: [] } });
  });
  const requestedShelves = new Set();
  await context.route('**/api/discover?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requestedShelves.add(params.toString());
    const start = Number(params.get('start') || 0), count = Number(params.get('count') || 18);
    const items = Array.from({ length: count }, (_, i) => ({
      id: String(start + i + 1), title: `放映测试 ${start + i + 1}`, cover: '/harutv.png',
      rating: 8.6, year: '2026', kind: 'movie', genres: ['剧情'], countries: ['中国大陆'], subtitle: '', sourceUrl: '',
    }));
    await route.fulfill({ json: { items, nextStart: start ? null : count } });
  });
  await context.route('**/api/hot-list?**', (route) => route.fulfill({ json: { items: [] } }));
  const page = await desktop.firstWindow({ timeout: 60_000 });
  reviewPage = page;
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForURL('http://127.0.0.1:*/');
  await page.getByRole('heading', { name: '现在观看', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: '搜索《放映测试 1》的片源', exact: true }).first().waitFor();
  check('native preload and window controls', await page.evaluate(() => Boolean(window.haruDesktop?.minimize)));
  const firstRequests = requestedShelves.size;
  check('offscreen shelves do not load at startup', firstRequests > 0 && firstRequests < 8);
  await page.screenshot({ path: path.join(output, 'fixture-home-light.png') });
  const first = page.getByRole('region', { name: '大家正在看', exact: true });
  check('back arrow disabled at start', await first.getByRole('button', { name: '向前浏览大家正在看' }).isDisabled());
  await first.getByRole('button', { name: '向后浏览大家正在看' }).click();
  await eventually(() => first.getByRole('button', { name: '向前浏览大家正在看' }).isEnabled(), 'rail scroll state follows content');
  await page.getByRole('region', { name: '看见真实世界', exact: true }).scrollIntoViewIfNeeded();
  await eventually(() => Promise.resolve(requestedShelves.size > firstRequests), 'scrolling loads nearby shelves');
  await page.keyboard.press('Control+k');
  const search = page.getByRole('textbox', { name: '全局搜索影片', exact: true });
  check('global search shortcut', await search.evaluate((el) => el === document.activeElement));
  await search.fill('测试搜索');
  await search.press('Enter');
  await page.getByRole('heading', { name: '搜索影片', exact: true }).waitFor();
  check('toolbar mirrors search URL', await search.inputValue() === '测试搜索');
  await page.getByRole('button', { name: '清空全局搜索' }).click();
  check('clear button keeps input focus', await search.inputValue() === '' && await search.evaluate((el) => el === document.activeElement));
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('libretv-settings') || '{"state":{},"version":8}');
    Object.assign(saved.state, { customAPIs: [{ key: 'smoke-fixture', name: '本地回归测试', url: 'https://example.com/api.php/provide/vod' }], selectedKeys: ['smoke-fixture'], envKeysSeen: [], subscriptions: [], sourceHealth: {} });
    localStorage.setItem('libretv-settings', JSON.stringify(saved));
  });
  await context.route('**/api/search?stream=1', (route) => route.fulfill({ status: 502, body: 'test outage' }));
  const origin = new URL(page.url()).origin;
  await page.goto(`${origin}/?s=网络错误测试`);
  await page.getByText('请求失败 (502)', { exact: true }).waitFor();
  await eventually(() => page.getByRole('button', { name: '重试', exact: true }).isVisible(), 'network errors have a retry action');
  check('network errors do not show false empty results', await page.getByText('没有找到匹配的结果', { exact: true }).count() === 0);
  await context.unroute('**/api/search?stream=1');
  await context.route('**/api/search?stream=1', (route) => {
    const list = Array.from({ length: 65 }, (_, i) => ({ sourceKey: 'smoke-fixture', sourceName: '本地回归测试', vodId: String(i), name: `中断搜索测试 ${i}`, pic: '/harutv.png' }));
    return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'source', sourceKey: 'smoke-fixture', ok: true, list }) + '\n' });
  });
  await page.goto(`${origin}/?s=中断搜索测试`);
  await page.getByText('搜索连接中断，已收到的结果会保留，请重试', { exact: true }).waitFor();
  await page.getByRole('button', { name: /加载更多（还有 5 部）/ }).click();
  check('interrupted searches keep partial results', await page.getByText('中断搜索测试 64', { exact: true }).count() > 0);
  await page.getByRole('link', { name: '分类浏览', exact: true }).click();
  await page.getByRole('heading', { name: '分类浏览', exact: true }).waitFor();
  await page.getByRole('button', { name: '科幻', exact: true }).click();
  await page.getByLabel('国家 / 地区').selectOption('日本');
  await eventually(() => Promise.resolve(new URL(page.url()).searchParams.get('genre') === '科幻' && new URL(page.url()).searchParams.get('region') === '日本'), 'successive filters remain combined');
  await page.getByRole('button', { name: '加载更多影片' }).click();
  await eventually(() => page.getByRole('button', { name: /搜索《放映测试/ }).count().then((n) => n === 60), 'browse pagination appends results');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(output, 'fixture-browse.png') });
  await page.goto(`${origin}/brands?brand=ghibli`);
  await page.getByRole('heading', { name: '吉卜力 作品目录', exact: true }).waitFor();
  // The heading is server-rendered; wait for the initial client query before
  // entering text so hydration cannot replace an early browser-only input edit.
  await page.locator('.brand-result-count').filter({ hasText: '已显示 24 部' }).waitFor();
  await page.getByLabel('搜索当前厂牌作品').fill('千与千寻');
  await eventually(async () => await page.getByRole('button', { name: '搜索《千与千寻》的片源', exact: true }).isVisible() && await page.locator('.discovery-grid .discovery-card').count() === 1, 'brand search uses the actual local catalogue');
  await page.screenshot({ path: path.join(output, 'brands-search.png') });
  await page.getByRole('link', { name: '设置 Ctrl ,', exact: true }).click();
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
  await page.getByRole('button', { name: '深色', exact: true }).click();
  check('theme applies in desktop renderer', await page.locator('html').evaluate((el) => el.classList.contains('dark')));
  check('embedded settings do not lock scrolling', await page.evaluate(() => document.body.style.overflow !== 'hidden'));
  await page.waitForTimeout(250); // Allow the deliberate theme color transition to finish before capture.
  await page.screenshot({ path: path.join(output, 'settings-dark.png') });
  await page.getByRole('tab', { name: '偏好设置', exact: true }).click();
  await page.getByRole('tab', { name: '播放与过滤' }).waitFor();
  await page.getByRole('tab', { name: '数据', exact: true }).click();
  await page.getByRole('heading', { name: '配置导入导出', exact: true }).waitFor();
  check('preferences and data panels', true);
  await page.goto(`${origin}/library`);
  await page.getByRole('heading', { name: '故事，从这里开始', exact: true }).waitFor();
  await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('libretv');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, transaction = db.transaction('history', 'readwrite');
        for (let i = 0; i < 30; i++) transaction.objectStore('history').put({ id: `smoke-fixture_${i}`, sourceKey: 'smoke-fixture', vodId: String(i), title: `观看记录测试 ${i}`, episodeIndex: 0, totalEpisodes: 1, playbackPosition: 300, duration: 0, timestamp: Date.now() - i });
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => { db.close(); reject(transaction.error); };
      };
    });
  });
  await page.reload();
  await eventually(() => page.locator('.haru-library-card').count().then((n) => n === 24), 'history renders in batches');
  await page.getByRole('button', { name: '加载更多记录（还有 6 部）' }).click();
  check('history load-more', await page.locator('.haru-library-card').count() === 30);
  await page.getByLabel('筛选观看记录').fill('不存在的影片');
  await page.getByRole('heading', { name: '没有匹配的记录', exact: true }).waitFor();
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await eventually(() => page.locator('.haru-library-card').count().then((n) => n === 24), 'history clear-filter restores first batch');
  check('unknown durations have valid progress bounds', await page.locator('progress').first().evaluate((el) => el.value <= el.max));
  check('unknown duration does not appear complete', await page.locator('progress').first().evaluate((el) => el.value === 0));
  await page.getByRole('button', { name: '移除观看记录测试 0的观看记录', exact: true }).click();
  await eventually(async () => !(await readDatabase(page, 'history', 'smoke-fixture_0')), 'history removal deletes the persisted record');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await eventually(() => page.getByRole('heading', { name: '观看记录测试 0', exact: true }).isVisible(), 'history removal can be undone');
  await page.screenshot({ path: path.join(output, 'fixture-library-dark.png') });
  const mediaFixture = process.env.HARUTV_SMOKE_MEDIA;
  if (mediaFixture) {
    const media = fs.readFileSync(path.resolve(mediaFixture));
    await context.route('**/playback-fixture-*.webm', (route) => {
      const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(Number(range[2]), media.length - 1) : media.length - 1;
      const headers = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${media.length}`;
      return route.fulfill({ status: range ? 206 : 200, contentType: 'video/webm', headers, body: media.subarray(start, end + 1) });
    });
    await context.route('**/api/detail?**', (route) => route.fulfill({ json: {
      episodes: [`${origin}/playback-fixture-a.webm`, `${origin}/playback-fixture-b.webm`],
      videoInfo: { title: '本地播放回归', sourceKey: 'smoke-fixture', sourceName: '本地回归测试', sourceUrl: 'https://example.com/api.php/provide/vod' },
    } }));
    await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('libretv-settings'));
      saved.state.autoplayNext = false;
      localStorage.setItem('libretv-settings', JSON.stringify(saved));
    });
    const watch = `${origin}/watch?source=smoke-fixture&id=playback-series&title=本地播放回归`;
    await page.goto(watch);
    await eventually(() => page.locator('video').evaluate((video) => video.readyState >= 2 && video.duration > 20), 'local media decodes in the real desktop player');
    await eventually(async () => Boolean(await readDatabase(page, 'history', 'smoke-fixture_playback-series')), 'playing inserts real history into IndexedDB');
    await page.locator('video').evaluate(async (video) => { video.muted = true; video.currentTime = 12; await video.play(); });
    await eventually(() => page.locator('video').evaluate((video) => video.currentTime >= 12 && !video.seeking), 'native player seeks to a real media position');
    await page.locator('video').evaluate((video) => video.pause());
    await eventually(async () => (await readDatabase(page, 'progress', 'smoke-fixture_playback-series_0'))?.position >= 12, 'pause flushes progress to IndexedDB');
    await page.goto(watch + '&index=1');
    await eventually(async () => (await readDatabase(page, 'history', 'smoke-fixture_playback-series'))?.episodeIndex === 1, 'switching episodes updates history identity');
    const second = await readDatabase(page, 'history', 'smoke-fixture_playback-series');
    check('next episode does not inherit previous progress', second.playbackPosition < 5);
    await page.goto(watch + '&index=0');
    await eventually(() => page.locator('video').evaluate((video) => video.currentTime >= 11), 'reopening an episode restores its own saved progress');
    await page.screenshot({ path: path.join(output, 'fixture-player-resume.png') });
    await page.locator('video').evaluate((video) => video.requestFullscreen());
    check('spatial styling does not clip native fullscreen video', await page.locator('video').evaluate((video) => document.fullscreenElement === video && video.getBoundingClientRect().width >= innerWidth - 2));
    await page.evaluate(() => document.exitFullscreen());
    await page.locator('video').evaluate(async (video) => { video.currentTime = video.duration - 0.4; await video.play(); });
    await eventually(() => page.locator('video').evaluate((video) => video.ended), 'local media reaches its natural ended event');
    await eventually(async () => (await readDatabase(page, 'history', 'smoke-fixture_playback-series'))?.completed === true, 'natural playback completion is recorded');
    check('completion removes the resume point', !(await readDatabase(page, 'progress', 'smoke-fixture_playback-series_0')));
    await page.goto(`${origin}/library`);
    await page.getByText('第 1 集 · 已看完', { exact: true }).waitFor();
    check('finished episodes display a completed state', true);
    const directMedia = `${origin}/playback-fixture-direct.webm`;
    await page.goto(`${origin}/watch?source=direct-fixture&url=${encodeURIComponent(directMedia)}&title=直链播放测试`);
    await eventually(() => page.locator('video').evaluate((video) => video.readyState >= 2), 'direct links play without a catalogue ID');
    await page.locator('video').evaluate(async (video) => { video.muted = true; video.currentTime = 14; await video.play(); });
    await eventually(() => page.locator('video').evaluate((video) => video.currentTime >= 14 && !video.seeking), 'direct media seeks normally');
    await page.locator('video').evaluate((video) => video.pause());
    await eventually(async () => (await readDatabase(page, 'progress', `direct-fixture_${directMedia}_0`))?.position >= 14, 'direct-link playback persists progress');
    await page.goto(`${origin}/library`);
    const directLink = page.locator('.haru-library-card a').filter({ hasText: '直链播放测试' });
    await directLink.waitFor();
    const resume = new URL(await directLink.getAttribute('href'), origin);
    check('direct-link history retains media identity', resume.searchParams.get('url') === directMedia && !resume.searchParams.has('id'));
    await directLink.click();
    await eventually(() => page.locator('video').evaluate((video) => video.currentTime >= 13), 'direct-link history actually resumes saved playback');
    await page.goto(`${origin}/library`);
    await page.goto(`${origin}/settings`);
    await page.getByRole('tab', { name: '数据', exact: true }).click();
    await page.evaluate(() => {
      window.__backupText = null;
      const create = URL.createObjectURL;
      const click = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = function (blob) { blob.text().then((text) => { window.__backupText = text; }); return create.call(URL, blob); };
      HTMLAnchorElement.prototype.click = function () { if (!this.download.startsWith('haruTV-Settings')) click.call(this); };
      window.__restoreBackupCapture = () => { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; };
    });
    await page.getByRole('button', { name: '导出配置', exact: true }).click();
    const backupPath = path.join(output, 'fixture-settings-backup.json');
    await eventually(() => page.evaluate(() => Boolean(window.__backupText)), 'export produces a real backup blob');
    fs.writeFileSync(backupPath, await page.evaluate(() => { window.__restoreBackupCapture(); return window.__backupText; }));
    const savedBackup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    check('export includes current history and episode progress', JSON.parse(savedBackup.data.viewingHistory).length > 0 && JSON.parse(savedBackup.data.playbackProgress).length > 0);
    await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('libretv');
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction(['history', 'progress'], 'readwrite');
        tx.objectStore('history').clear(); tx.objectStore('progress').clear();
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error);
      };
    }));
    await page.locator('input[type="file"]').setInputFiles(backupPath);
    const reload = page.waitForEvent('load');
    await page.getByRole('button', { name: '导入并覆盖', exact: true }).click();
    await reload;
    await eventually(async () => (await readDatabase(page, 'progress', `direct-fixture_${directMedia}_0`))?.position >= 14, 'own exported backup restores actual resume progress');
    check('own exported backup restores modern history identity', Boolean(await readDatabase(page, 'history', `direct-fixture_${directMedia}`)));
    await page.goto(`${origin}/library`);
  }
  await page.getByRole('button', { name: '下载管理', exact: true }).click();
  await page.getByRole('heading', { name: '下载管理', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await eventually(() => page.getByRole('dialog').count().then((n) => n === 0), 'downloads open and close');
  await page.getByRole('link', { name: '电视直播', exact: true }).click();
  await page.getByRole('main').waitFor();
  await page.screenshot({ path: path.join(output, 'live-dark.png') });
  // Deterministic HLS download fixtures: exercise queue/file ownership without
  // touching the user's filesystem or any external video provider.
  let releaseDownloads;
  const downloadGate = new Promise((resolve) => { releaseDownloads = resolve; });
  let releaseCancelled;
  const cancelGate = new Promise((resolve) => { releaseCancelled = resolve; });
  await context.route('**/download-fixture/**', async (route) => {
    const url = new URL(route.request().url());
    const parts = url.pathname.split('/');
    const id = Number(parts[2]);
    if (url.pathname.endsWith('.m3u8')) return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n1.ts\n#EXTINF:2,\n2.ts\n#EXT-X-ENDLIST\n' });
    await (id === 5 ? cancelGate : downloadGate);
    await route.fulfill({ contentType: 'video/mp2t', body: Buffer.from([id, Number(parts[3].split('.')[0]), 0, 255]) }).catch(() => {});
  });
  await page.evaluate(() => {
    window.__downloadOutputs = [];
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async ({ suggestedName }) => {
      const output = { name: suggestedName, bytes: [], closed: false, aborted: false };
      window.__downloadOutputs.push(output);
      return { createWritable: async () => new WritableStream({
        write(chunk) { output.bytes.push(...chunk); }, close() { output.closed = true; }, abort() { output.aborted = true; },
      }) };
    } });
  });
  await page.getByRole('button', { name: '下载管理', exact: true }).click();
  await page.evaluate((origin) => {
    for (let i = 1; i <= 4; i++) window.dispatchEvent(new CustomEvent('libretv:add-download', {
      detail: { title: `队列回归 ${i}`, url: `${origin}/download-fixture/${i}/index.m3u8`, format: 'TS' },
    }));
  }, origin);
  await eventually(async () => {
    const tasks = await readDatabase(page, 'downloads');
    if (tasks.some((task) => task.status === 'error')) throw new Error(await page.locator('body').innerText());
    return tasks.filter((task) => task.status === 'downloading').length === 3 && tasks.filter((task) => task.status === 'waiting').length === 1;
  }, 'download queue enforces three running jobs and retains the fourth target');
  const firstDownload = page.locator('.card').filter({ has: page.getByText('队列回归 1', { exact: true }) });
  await firstDownload.getByRole('button', { name: '暂停', exact: true }).click();
  await firstDownload.getByText('TS · 已暂停', { exact: true }).waitFor();
  await firstDownload.getByRole('button', { name: '继续', exact: true }).click();
  check('resuming a paused download keeps the original save target', await page.evaluate(() => window.__downloadOutputs.length === 4));
  releaseDownloads();
  await eventually(() => page.evaluate(() => window.__downloadOutputs.filter((file) => file.closed).length === 4), 'all queued downloads close their own output files');
  const downloaded = await page.evaluate(() => window.__downloadOutputs);
  for (let i = 1; i <= 4; i++) {
    assert.deepEqual(downloaded.find((file) => file.name === `队列回归 ${i}.ts`).bytes, [i, 1, 0, 255, i, 2, 0, 255]);
  }
  check('concurrent HLS files contain exactly their own segment bytes', true);
  await page.evaluate((origin) => window.dispatchEvent(new CustomEvent('libretv:add-download', {
    detail: { title: '取消回归', url: `${origin}/download-fixture/5/index.m3u8`, format: 'TS' },
  })), origin);
  const cancelledDownload = page.locator('.card').filter({ has: page.getByText('取消回归', { exact: true }) });
  await cancelledDownload.getByRole('button', { name: '暂停', exact: true }).click();
  await cancelledDownload.getByRole('button', { name: '删除下载任务', exact: true }).click();
  await eventually(() => page.evaluate(() => window.__downloadOutputs.some((file) => file.name === '取消回归.ts' && file.aborted && !file.closed)), 'cancelling a paused job aborts its file without reporting completion');
  releaseCancelled();
  await page.screenshot({ path: path.join(output, 'fixture-downloads-completed.png') });
  await page.keyboard.press('Escape');
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('libretv');
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('downloads', 'readwrite');
      tx.objectStore('downloads').put({ id: 'orphan-download', title: '刷新恢复回归', url: 'https://example.com/index.m3u8', format: 'TS', status: 'downloading', finished: 1, total: 2, errorNum: 0, createdAt: Date.now(), updatedAt: Date.now() });
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error);
    };
  }));
  await page.reload();
  await eventually(async () => (await readDatabase(page, 'downloads', 'orphan-download'))?.status === 'paused', 'reloading marks jobs with lost file handles as paused');
  const expired = (route) => route.fulfill({ status: 401, json: { error: '需要登录' } });
  await context.route('**/api/discover?**', expired);
  await page.goto(`${origin}/browse?kind=documentary&region=英国`);
  await page.getByRole('dialog', { name: '访问验证' }).waitFor();
  check('expired discovery sessions open the login dialog', true);
  await context.unroute('**/api/discover?**', expired);
  const localPassword = JSON.parse(fs.readFileSync(path.join(profile, 'desktop.json'), 'utf8')).password;
  await page.getByRole('textbox', { name: '密码', exact: true }).fill(localPassword);
  await page.getByRole('button', { name: '进入', exact: true }).click();
  await eventually(() => page.getByRole('dialog', { name: '访问验证' }).count().then((n) => n === 0), 'reauthentication restores the application');
  await page.goto(origin);
  await desktop.evaluate(({ BrowserWindow }, origin) => BrowserWindow.getAllWindows()
    .find((win) => win.webContents.getURL().startsWith(origin + '/')).setContentSize(960, 640), origin);
  await eventually(() => page.evaluate(() => innerWidth <= 962 && innerHeight <= 642), 'native window actually resizes to compact bounds');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('heading', { name: '现在观看', exact: true }).waitFor();
  check('compact desktop has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await eventually(() => page.locator('.discovery-feature-poster').evaluate((poster) => getComputedStyle(poster).transform === 'none'), 'reduced motion removes the decorative poster perspective');
  await page.screenshot({ path: path.join(output, 'fixture-home-compact-dark.png') });
  check('no renderer exceptions', errors.length === 0);
  const compactViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  fs.writeFileSync(path.join(output, 'desktop-smoke-results.json'), JSON.stringify({ checks, errors, initialDiscoveryRequests: firstRequests, compactViewport, packaged: Boolean(packaged), playbackFixture: Boolean(mediaFixture), fixtures: true }, null, 2));
  console.log(`PASS: ${checks.length} desktop checks; initial discovery requests ${firstRequests}/8; screenshots in output/playwright.`);
})().catch(async (error) => {
  console.error(error);
  if (reviewPage) {
    await reviewPage.screenshot({ path: path.join(output, 'desktop-smoke-failure.png') }).catch(() => {});
    fs.writeFileSync(path.join(output, 'desktop-smoke-failure.txt'), await reviewPage.locator('body').innerText().catch(() => 'Unavailable'));
  }
  process.exitCode = 1;
}).finally(async () => {
  if (desktop) await desktop.close().catch(() => {});
  const resolved = path.resolve(profile);
  // Verify the exact generated temporary directory before recursive cleanup.
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('harutv-smoke-'))
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
