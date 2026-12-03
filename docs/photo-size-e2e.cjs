// 照片漸進式載入 E2E：正式建置 + 假後端（攔截 Apps Script 網址，照片模擬後端 2.5 秒、明細 3 秒）。確認
//   清單用 100px 小縮圖、存在手機，重開清單不必等後端；明細立刻顯示（小縮圖、按鈕可按），600px 在背景抓到再換上；
//   點開放大再抓 1600px。
// npm run build && npx vite preview --port 4174
// node docs/photo-size-e2e.cjs <截圖資料夾>
const { chromium, devices } = require('playwright');
const path = require('path');
const OUT = process.argv[2] || '.';
const BASE = 'http://localhost:4174/';
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

const site = { 工地ID: 'S01', 名稱: '敦仰', 緯度: '', 經度: '', 啟用: true, 分頁: '敦仰', 格式: '新', 樓層範圍: '1F-20F', 戶別後綴清單: 'A1,A2' };
const items = Array.from({ length: 60 }, (_, i) => ({
  缺失ID: 'D' + i, 工地ID: 'S01', 棟: '', 戶別: `${(i % 10) + 2}F-A1`, 窗號: 'W' + i, 順序: '1', 代碼: '', 代碼內容: '', 狀態: i % 3 ? '未改善' : '待確認',
  登記日期: '2026-11-01', 登記人: '測試', 改善前照片ID: `敦仰_Images/${i}.改善前.jpg`, 改善後照片ID: i % 3 ? '' : `敦仰_Images/${i}.改善後.jpg`, 更新時間: '2026-11-01T00:00:00'
}));
const svg = (label, size) => 'data:image/svg+xml;base64,' + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${Math.round(size * 4 / 3)}"><rect width="100%" height="100%" fill="#8ab"/><text x="10" y="40" font-size="${size / 8}">${label} ${size}px</text></svg>`).toString('base64');
const calls = [];

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2 });
  await ctx.route(/script\.google\.com/, async route => {
    const req = JSON.parse(route.request().postData() || '{}');
    const { action, data = {} } = req;
    const t0 = Date.now();
    const rec = { action, data, t0 }; calls.push(rec);
    let out = {};
    if (action === 'me') out = { Email: 'a@test', 姓名: '管理者', 角色: '管理者', 工地: [site], sessionToken: 'tok', sessionExp: null };
    else if (action === 'codes') out = [];
    else if (action === 'listDefects') out = { items, total: items.length, 頁: 1, 每頁: 1000, serverTime: '2026-11-30T00:00:00', ids: items.map(d => d.缺失ID) };
    else if (action === 'getDefect') {
      await new Promise(r => setTimeout(r, 3000));
      const d = items.find(x => x.缺失ID === data.缺失ID); const s = data.照片尺寸 || 1600;
      out = { ...d, 改善前照片網址: svg('前', s), 改善後照片網址: d.改善後照片ID ? svg('後', s) : null };
    } else if (action === 'photos') {
      await new Promise(r => setTimeout(r, 2500));
      for (const id of data.檔案ID) out[id] = svg(id.split('/')[1], data.尺寸);
    }
    rec.t1 = Date.now();
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: out }) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => results.push('PAGEERROR ' + e.message));
  await page.goto(BASE);
  await page.evaluate(() => {
    localStorage.setItem('auth', JSON.stringify({ kind: 'google', sessionToken: 'tok', email: 'a@test', exp: null }));
    localStorage.setItem('siteId', 'S01');
    localStorage.setItem('a2hsHideUntil', String(Date.now() + 864e5));
  });
  await page.reload();
  await page.waitForSelector('.tabs');
  await page.click('.tabs >> text=清單');
  await page.waitForSelector('.grp-hdr', { timeout: 15000 });
  // 展開前幾個樓層，讓畫面上出現多張縮圖
  const hdrs = page.locator('.grp-hdr');
  for (let i = 0; i < Math.min(4, await hdrs.count()); i++) { const h = hdrs.nth(i); if ((await h.innerText()).includes('▸')) await h.click(); }
  const pl = await page.waitForSelector('.photo-loading', { timeout: 3000 }).then(e => e.innerText()).catch(() => '');
  check('照片載入中提示：抓照片時顯示在上方', /照片載入中/.test(pl), pl);
  await page.screenshot({ path: path.join(OUT, 'photo-00-loading.png') });
  await page.waitForSelector('img.thumb', { timeout: 10000 });
  await page.waitForTimeout(500);
  const ph = calls.filter(c => c.action === 'photos');
  check('清單縮圖用 100px', ph.length > 0 && ph.every(c => c.data.尺寸 === 100), JSON.stringify(ph.map(c => [c.data.尺寸, c.data.檔案ID.length])));
  if (ph.length > 1) check('多批照片同時送出（不是一批等一批）', ph[1].t0 < ph[0].t1, `${ph[1].t0 - ph[0].t0} ms 後送第二批`);
  check('清單已顯示縮圖', await page.locator('img.thumb').count() > 0, String(await page.locator('img.thumb').count()));
  await page.screenshot({ path: path.join(OUT, 'photo-01-list.png') });
  await page.waitForTimeout(14000); // 背景預抓
  check('照片都抓完後提示消失', await page.locator('.photo-loading').count() === 0, await page.locator('.photo-loading').count() ? await page.locator('.photo-loading').innerText() : '');

  // 重開 App：小縮圖從手機讀，不必等後端
  calls.length = 0;
  await page.reload();
  await page.waitForSelector('.tabs');
  let t0 = Date.now();
  await page.click('.tabs >> text=清單');
  await page.waitForSelector('.grp-hdr', { timeout: 15000 });
  for (let i = 0; i < Math.min(4, await hdrs.count()); i++) { const h = hdrs.nth(i); if ((await h.innerText()).includes('▸')) await h.click(); }
  await page.waitForSelector('img.thumb');
  const listMs = Date.now() - t0;
  const n2 = await page.locator('img.thumb').count();
  check('重開清單：縮圖從手機讀，1 秒內出現、沒有再向後端要', listMs < 1000 && calls.filter(c => c.action === 'photos' && c.data.尺寸 === 100).length === 0, `${listMs} ms，${n2} 張`);

  // 明細：立刻顯示（手機上的資料＋小縮圖），按鈕立刻可按；600px 在背景抓到再換上
  calls.length = 0;
  const row = page.locator('button.row.defect').filter({ hasText: '待確認' }).first();
  t0 = Date.now();
  await (await row.count() ? row : page.locator('button.row.defect').first()).click();
  await page.waitForFunction(() => document.querySelectorAll('.pair img').length === 2, null, { timeout: 5000 });
  await page.waitForSelector('text=通過');
  const firstMs = Date.now() - t0;
  const imgs = await page.locator('.pair img').count();
  check('明細 1 秒內顯示照片（小縮圖）且「通過」按鈕可按', firstMs < 1000 && imgs === 2, `${firstMs} ms，照片 ${imgs} 張`);
  await page.screenshot({ path: path.join(OUT, 'photo-02-detail-preview.png') });
  const srcText = async () => (await page.locator('.pair img').evaluateAll(es => es.map(e => e.src))).map(u => Buffer.from(u.split(',')[1], 'base64').toString());
  await page.waitForFunction(() => [...document.querySelectorAll('.pair img')].every(e => atob(e.src.split(',')[1]).includes('600px')), null, { timeout: 10000 });
  const sharpMs = Date.now() - t0;
  const gd = calls.find(c => c.action === 'getDefect');
  check('明細 getDefect 只要 100px（不等大圖）', gd && gd.data.照片尺寸 === 100, JSON.stringify(gd && gd.data));
  check('600px 在背景抓到後換上', (await srcText()).every(t => t.includes('600px')), `${sharpMs} ms 換成 600px`);
  await page.screenshot({ path: path.join(OUT, 'photo-02-detail.png') });
  calls.length = 0;
  await page.locator('.pair figure').first().click();
  await page.waitForSelector('.zoom img');
  await page.waitForFunction(() => !document.querySelector('.zoom-hint'), null, { timeout: 5000 });
  const zp = calls.find(c => c.action === 'photos');
  check('放大時再抓 1600px', zp && zp.data.尺寸 === 1600, JSON.stringify(zp && zp.data));
  const zsrc = await page.locator('.zoom img').getAttribute('src');
  check('放大後換成 1600px 圖', Buffer.from(zsrc.split(',')[1], 'base64').toString().includes('1600px'));
  await page.screenshot({ path: path.join(OUT, 'photo-03-zoom.png') });
  await browser.close();
  console.log(results.join('\n'));
  process.exit(results.some(r => !r.startsWith('PASS')) ? 1 : 0);
})();
