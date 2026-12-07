import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useStore, toast, getState, setState } from './store.js';
import { compressPhoto } from './photo.js';
import { getPosition, checkRange, hasCoords } from './gps.js';
import { cls, isReadOnly } from './util.js';
import { go } from './router.js';

export function Toast() {
  const t = useStore(s => s.toast);
  if (!t) return null;
  return <div class={cls('toast', t.kind)} role="status">{t.msg}</div>;
}

export function Spinner({ label = '載入中…' }) { return <div class="spinner"><span class="spin" />{label}</div>; }

export function StatusPill({ s }) {
  const k = { 未改善: 'todo', 待確認: 'wait', 已結案: 'done' }[s] || '';
  const icon = { 未改善: '!', 待確認: '?', 已結案: '✓' }[s] || '';
  return <span class={cls('pill', k)}>{icon} {s}</span>;
}

export function Header({ title, backTo, right }) {
  const { site, pending, online, syncing } = useStore();
  return (
    <>
    <header class="hdr">
      {backTo ? <button class="hdr-btn" onClick={() => (backTo === -1 ? history.back() : go(backTo))} aria-label="返回">‹</button>
        : <button class="hdr-site" onClick={() => go('/sites')}>{site ? site.名稱 : '選擇工地'}{isReadOnly(site) && <small class="ro">舊建案</small>} <span class="caret">▾</span></button>}
      <div class="hdr-title">{title}</div>
      <div class="hdr-right">
        {right}
        {(pending > 0 || !online) && (
          <button class={cls('sync', !online && 'off')} onClick={() => go('/queue')}>
            {!online ? '離線' : ''}{pending > 0 ? ` 待上傳 ${pending}` : ''}{syncing ? ' ⟳' : ''}
          </button>
        )}
      </div>
    </header>
    <Banners />
    </>
  );
}

// ---- 提醒橫幅（O6）----
// iPhone 用 Safari 開（不是主畫面 App）時，iOS 可能在 7 天沒開後清掉網站資料（含待上傳）。
export function isIos() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
export function isStandalone() {
  return navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
}
const A2HS_KEY = 'a2hsHideUntil';
export function Banners() {
  const { pending, pendingOld, pendingConflict } = useStore();
  const [hideUntil, setHideUntil] = useState(() => { try { return +localStorage.getItem(A2HS_KEY) || 0; } catch { return 0; } });
  const showA2hs = isIos() && !isStandalone() && (pending > 0 || hideUntil < Date.now());
  function hide() {
    const t = Date.now() + 3 * 86400e3; // 暫時關閉 3 天
    try { localStorage.setItem(A2HS_KEY, String(t)); } catch {}
    setHideUntil(t);
  }
  return (
    <>
      {pendingConflict > 0 && (
        <div class="banner alert" role="alert">
          <span class="grow">⚠ 有 {pendingConflict} 筆你的修改和別人的修改衝突，請到 <a href="#/queue">待上傳</a> 選擇要用哪個版本。</span>
        </div>
      )}
      {pendingOld > 0 && (
        <div class="banner alert" role="alert">
          <span class="grow">⚠ 有 {pendingOld} 筆待上傳超過 24 小時還沒送出。請連上網路，到 <a href="#/queue">待上傳</a> 按「立即上傳」。</span>
        </div>
      )}
      {showA2hs && (
        <div class="banner" role="note">
          <span class="grow">
            {pending > 0 ? <b>手機上有 {pending} 筆待上傳。</b> : null}
            請把 App 加入主畫面再使用，資料比較不會被 Safari 清掉。<a href="#/help">怎麼加入</a>
          </span>
          {pending === 0 && <button class="x" aria-label="暫時關閉" onClick={hide}>×</button>}
        </div>
      )}
    </>
  );
}

const svg = d => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{d}</svg>;
const ICONS = {
  plus: svg(<><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M12 8v8M8 12h8" /></>),
  list: svg(<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />),
  check: svg(<><circle cx="12" cy="12" r="9" /><path d="M8 12l3 3 5-6" /></>),
  chart: svg(<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />),
  more: svg(<><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>)
};

export function TabBar({ path }) {
  const { user, pending, site } = useStore();
  if (!user) return null;
  const r = user.角色;
  const tabs = [];
  if (r !== '改善者' && !isReadOnly(site)) tabs.push(['/register', '登記', ICONS.plus]);
  tabs.push(['/list', r === '改善者' ? '待改善' : '清單', ICONS.list]);
  if (r === '管理者') tabs.push(['/review', '確認', ICONS.check], ['/stats', '統計', ICONS.chart]);
  tabs.push(['/more', '更多', ICONS.more]);
  return (
    <nav class="tabs">
      {tabs.map(([p, label, icon]) => (
        <a href={'#' + p} class={cls('tab', path.startsWith(p) && 'on')}>
          <span class="ti">{icon}</span>{label}
          {p === '/more' && pending > 0 && <span class="badge">{pending}</span>}
        </a>
      ))}
    </nav>
  );
}

// 拍照：用原生相機（capture），選完立刻壓縮
export function PhotoInput({ label, value, onChange }) {
  const ref = useRef();
  const [busy, setBusy] = useState(false);
  async function pick(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    try { onChange(await compressPhoto(f)); } catch (err) { toast(err.message, 'err'); } finally { setBusy(false); }
  }
  return (
    <div class="photo">
      <input ref={ref} type="file" accept="image/*" capture="environment" onChange={pick} hidden />
      {value ? (
        <div class="photo-prev" onClick={() => ref.current.click()}>
          <img src={value.dataUrl} alt={label} />
          <span class="photo-meta">{Math.round(value.bytes / 1024)} KB・點一下重拍</span>
        </div>
      ) : (
        <button type="button" class="photo-btn" onClick={() => ref.current.click()} disabled={busy}>
          <span class="cam">📷</span>{busy ? '處理照片中…' : `拍攝${label}`}
        </button>
      )}
    </div>
  );
}

// GPS 狀態：進畫面就定位，顯示距離
export function useGps(site) {
  const [pos, setPos] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function refresh() {
    if (!site) return;
    setBusy(true); setErr('');
    try { setPos(await getPosition(site)); } catch (e) { setErr(e.message); setPos(null); } finally { setBusy(false); }
  }
  useEffect(() => { refresh(); }, [site?.工地ID]);
  const range = checkRange(site, pos);
  return { pos, err, busy, range, refresh };
}

export function GpsLine({ gps, site }) {
  const { range, err, busy, refresh, pos } = gps;
  let text, kind;
  if (!hasCoords(site)) { text = '此工地未設座標，不檢查位置'; kind = 'muted'; }
  else if (busy) { text = '定位中…'; kind = 'muted'; }
  else if (err) { text = err; kind = 'bad'; }
  else if (range.ok) { text = `✓ 在工地範圍內（距離 ${range.dist} m，允許 ${range.radius} m）`; kind = 'ok'; }
  else if (pos) { text = `✕ 距離工地 ${range.dist} m，超過允許的 ${range.radius} m`; kind = 'bad'; }
  else { text = '尚未定位'; kind = 'muted'; }
  return (
    <div class={cls('gps', kind)}>
      <span>{text}</span>
      {hasCoords(site) && <button type="button" class="link" onClick={refresh} disabled={busy}>重新定位</button>}
    </div>
  );
}

export function Modal({ title, onClose, children, full }) {
  useEffect(() => { document.body.classList.add('noscroll'); return () => document.body.classList.remove('noscroll'); }, []);
  return (
    <div class="modal-bg" onClick={e => e.target === e.currentTarget && onClose()}>
      <div class={cls('modal', full && 'full')}>
        <div class="modal-hdr"><b>{title}</b><button class="link" onClick={onClose}>關閉</button></div>
        <div class="modal-body">{children}</div>
      </div>
    </div>
  );
}

// 可搜尋的代碼選擇器；最近用過的排前面
export function CodePicker({ value, onChange }) {
  const codes = useStore(s => s.codes);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const recent = useMemo(() => { try { return JSON.parse(localStorage.getItem('recentCodes') || '[]'); } catch { return []; } }, [open]);
  const cur = codes.find(c => c.代碼 === value);
  const list = useMemo(() => {
    const k = q.trim().toUpperCase();
    let l = codes.filter(c => !k || `${c.代碼} ${c.分類} ${c.內容} ${c.種類}`.toUpperCase().includes(k));
    if (!k) l = [...recent.map(r => codes.find(c => c.代碼 === r)).filter(Boolean), ...l.filter(c => !recent.includes(c.代碼))];
    return l;
  }, [codes, q, recent]);
  function choose(code) {
    onChange(code);
    setOpen(false); setQ('');
    if (code) try { localStorage.setItem('recentCodes', JSON.stringify([code, ...recent.filter(r => r !== code)].slice(0, 8))); } catch {}
  }
  return (
    <>
      <button type="button" class={cls('select', !cur && 'ph')} onClick={() => setOpen(true)}>
        {cur ? <><b>{cur.代碼}</b> {cur.內容}</> : value || '選擇代碼（可搜尋）'}
      </button>
      {open && (
        <Modal title="選擇缺失代碼" onClose={() => setOpen(false)} full>
          <input class="search" type="search" placeholder="搜尋代碼或內容，例如 A15、壓條" value={q} onInput={e => setQ(e.target.value)} autoFocus />
          <ul class="codes">
            <li><button class="code-row" onClick={() => choose('')}><b>—</b> 不選代碼（寫在備註）</button></li>
            {list.map((c, i) => (
              <li key={c.代碼}>
                <button class={cls('code-row', c.代碼 === value && 'on')} onClick={() => choose(c.代碼)}>
                  <b>{c.代碼}</b> {c.內容 || <i class="muted">（無內容）</i>}
                  <small>{c.分類}{!q && i < recent.length ? '・最近使用' : ''}</small>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </>
  );
}

export function Chips({ options, value, onChange, allowEmpty }) {
  return (
    <div class="chips">
      {options.map(o => (
        <button type="button" class={cls('chip', o === value && 'on')} onClick={() => onChange(allowEmpty && o === value ? '' : o)}>{o}</button>
      ))}
    </div>
  );
}

export function Empty({ children }) { return <div class="empty">{children}</div>; }

// 照片：漸進式載入。
//   清單：100px 小縮圖，第一次從後端抓，之後存在手機（IndexedDB），再開清單直接顯示、不必等網路。
//   明細：先顯示同一張小縮圖，背景抓 600px 到了再換上；點開放大才抓 1600px。
// Drive 原檔不變，PDF 報告由後端另外抓。小縮圖在登出／換帳號時跟其他快取一起清掉。
export const PHOTO_SIZE = { list: 100, detail: 600, zoom: 1600 };
import { call, apiBusy } from './api.js';
import { kv } from './db.js';
import { allLocalDefects } from './data.js';
const OFFLINE = Symbol('offline');
const photoCache = new Map();   // key → Promise<網址|null|OFFLINE>
const tinyMem = new Map();      // key → data URL（已知的小縮圖，同步可取）
let pendingIds = new Map(), timer = null;
const keyOf = (id, size) => size + '|' + (getState().site?.工地ID || '') + '|' + id;
const storeKey = k => 'ph:' + k;
const isTiny = size => size === PHOTO_SIZE.list;

/** 已經在記憶體裡的小縮圖（明細頁先拿來當預覽）。 */
export function tinyPhoto(id) { return tinyMem.get(keyOf(id, PHOTO_SIZE.list)) || null; }

// 照片ID 可能是 AppSheet 路徑字串（各工地可能重複），快取與請求都以「尺寸 + 工地ID + 照片ID」區分
export function requestPhoto(id, size = PHOTO_SIZE.list) {
  const key = keyOf(id, size);
  if (photoCache.has(key)) return photoCache.get(key);
  // 小縮圖先查手機（離線也能顯示）；其他尺寸離線時不抓
  if (!isTiny(size) && !navigator.onLine) return Promise.resolve(OFFLINE);
  const p = new Promise(resolve => { pendingIds.set(key, resolve); });
  photoCache.set(key, p);
  clearTimeout(timer);
  timer = setTimeout(flushPhotos, 30);
  return p;
}

const addLoading = n => setState(st => ({ photoLoading: Math.max(0, st.photoLoading + n) }));

/** 畫面上方的「照片載入中」提示：有照片正在向後端抓時顯示（0.3 秒內抓完的不顯示，避免閃一下）。 */
export function PhotoLoading() {
  const n = useStore(s => s.photoLoading);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!n) { setShow(false); return; }
    const t = setTimeout(() => setShow(true), 300);
    return () => clearTimeout(t);
  }, [n > 0]);
  if (!n || !show) return null;
  return <div class="photo-loading" role="status" aria-live="polite"><span class="spin-sm" />照片載入中（剩 {n} 張）</div>;
}

// ---- 閒置時在背景預載整個工地的小縮圖 ----
// 規則（使用者操作第一優先）：
//   - 只在閒置時抓：最近 2.5 秒內沒有點擊／捲動／打字、App 在前景、有網路
//   - 使用者正在等的東西（畫面上的照片、清單、明細等任何 API 請求）都還沒完成時先暫停
//   - 一次只送一批（20 張），批與批之間留空檔；使用者要看的照片另外立刻送出，不排在背景後面
//   - 背景正在抓的照片，畫面需要時直接共用同一個請求，不重抓
//   - 不顯示「照片載入中」提示；抓好的存手機，之後看清單／明細都不用等
const BG_IDLE_MS = 2500, BG_GAP_MS = 400, BG_BATCH = 20;
const bg = { siteId: '', queue: [], running: false, timer: null, done: 0 };
let lastInput = 0;
if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll'])
    window.addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true, capture: true });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fgBusy = () => pendingIds.size > 0 || getState().photoLoading > 0 || apiBusy() > 0;
const bgPaused = () => !navigator.onLine || document.visibilityState === 'hidden' || fgBusy() || Date.now() - lastInput < BG_IDLE_MS;
const ORDER = { 未改善: 0, 待確認: 1, 已結案: 2 };

/** 排程背景預載目前工地的小縮圖（切換工地、清單更新後呼叫；重複呼叫會合併）。 */
export function startPhotoPrefetch(delay = 3000) {
  clearTimeout(bg.timer);
  bg.timer = setTimeout(() => buildQueue().catch(() => {}), delay);
}

async function buildQueue() {
  const siteId = getState().site?.工地ID;
  if (!siteId || !getState().user) return;
  const items = (await allLocalDefects(siteId)).sort((a, b) => (ORDER[a.狀態] ?? 3) - (ORDER[b.狀態] ?? 3));
  const ids = [...new Set(items.flatMap(d => [d.改善前照片ID, d.改善後照片ID]).filter(Boolean))];
  const keyFor = id => PHOTO_SIZE.list + '|' + siteId + '|' + id;
  const stored = await kv.getMany(ids.map(id => storeKey(keyFor(id)))).catch(() => []);
  const need = ids.filter((id, i) => !stored[i] && !photoCache.has(keyFor(id)));
  if (getState().site?.工地ID !== siteId) return;
  bg.siteId = siteId; bg.queue = need; bg.done = 0;
  pump();
}

async function pump() {
  if (bg.running) return;
  bg.running = true;
  try {
    while (bg.queue.length) {
      if (getState().site?.工地ID !== bg.siteId || !getState().user) { bg.queue = []; break; }
      if (bgPaused()) { await sleep(800); continue; }
      const siteId = bg.siteId, keyFor = id => PHOTO_SIZE.list + '|' + siteId + '|' + id;
      const ids = [];
      while (ids.length < BG_BATCH && bg.queue.length) { const id = bg.queue.shift(); if (!photoCache.has(keyFor(id))) ids.push(id); }
      if (!ids.length) continue;
      // 先登記成「抓取中」，畫面這時要看同一張就直接等這個請求
      const resolvers = new Map();
      for (const id of ids) photoCache.set(keyFor(id), new Promise(r => resolvers.set(keyFor(id), r)));
      try {
        const r = await call('photos', { 檔案ID: ids, 尺寸: PHOTO_SIZE.list, 工地ID: siteId }, { background: true });
        const save = [];
        for (const id of ids) {
          const k = keyFor(id), u = r[id] || null;
          photoCache.set(k, Promise.resolve(u));
          if (u) { tinyMem.set(k, u); save.push([storeKey(k), u]); }
          resolvers.get(k)(u);
        }
        if (save.length) await kv.setMany(save).catch(() => {});
        bg.done += ids.length;
      } catch (e) {
        // 失敗：放回佇列尾端（網路問題）或略過（其他錯誤），畫面上的照片照常自己重抓
        for (const id of ids) { const k = keyFor(id); photoCache.delete(k); resolvers.get(k)(e && e.network ? OFFLINE : null); }
        if (e && e.network) { bg.queue.push(...ids); await sleep(5000); }
      }
      await sleep(BG_GAP_MS);
    }
  } finally { bg.running = false; }
}

/** 測試／除錯用：背景預載進度。 */
export const bgPhotoProgress = () => ({ left: bg.queue.length, done: bg.done, running: bg.running });
if (typeof window !== 'undefined') window.__bgPhotos = bgPhotoProgress;

async function flushPhotos() {
  const batch = pendingIds; pendingIds = new Map();
  const settle = (k, u) => {
    if (u === OFFLINE || u === undefined) photoCache.delete(k); else photoCache.set(k, Promise.resolve(u));
    if (u && typeof u === 'string' && k.startsWith(PHOTO_SIZE.list + '|')) tinyMem.set(k, u);
    batch.get(k)(u === undefined ? OFFLINE : u);
  };
  // 1. 小縮圖：一次從手機讀出
  const tinyKeys = [...batch.keys()].filter(k => k.startsWith(PHOTO_SIZE.list + '|'));
  if (tinyKeys.length) {
    const vals = await kv.getMany(tinyKeys.map(storeKey)).catch(() => []);
    tinyKeys.forEach((k, i) => { if (vals[i]) { settle(k, vals[i]); batch.delete(k); } });
  }
  if (!batch.size) return;
  if (!navigator.onLine) { for (const k of [...batch.keys()]) settle(k, OFFLINE); return; }
  // 2. 其餘向後端要：依尺寸＋工地分組，每次最多 20 張；大圖優先，最多 4 批同時送出
  const groups = new Map();
  for (const key of batch.keys()) {
    const [size, siteId] = key.split('|', 2), g = size + '|' + siteId;
    if (!groups.has(g)) groups.set(g, { size: Number(size), siteId, keys: [] });
    groups.get(g).keys.push(key);
  }
  const jobs = [];
  for (const { size, siteId, keys } of [...groups.values()].sort((a, b) => b.size - a.size)) {
    for (let i = 0; i < keys.length; i += 20) jobs.push({ size, siteId, chunk: keys.slice(i, i + 20) });
  }
  addLoading(batch.size);
  const idOf = k => k.split('|').slice(2).join('|');
  const worker = async () => {
    for (let job; (job = jobs.shift());) {
      const { size, siteId, chunk } = job;
      const ids = chunk.map(idOf);
      try {
        const r = await call('photos', { 檔案ID: ids, 尺寸: size, 工地ID: siteId || undefined });
        const save = [];
        chunk.forEach((k, j) => { const u = r[ids[j]] || null; if (u && isTiny(size)) save.push([storeKey(k), u]); settle(k, u); });
        if (save.length) kv.setMany(save).catch(() => {});
      } catch (e) {
        // 連線問題：不快取，之後恢復網路會重試
        chunk.forEach(k => settle(k, e && e.network ? OFFLINE : null));
      } finally {
        addLoading(-chunk.length);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}
const isRemote = u => typeof u === 'string' && /^https?:/i.test(u);
export function Thumb({ url, fileId, cls: c = 'thumb', size }) {
  const ref = useRef();
  const online = useStore(s => s.online);
  const big = c !== 'thumb';
  const want = size || (big ? PHOTO_SIZE.detail : PHOTO_SIZE.list);
  // 大圖還沒到之前，先用手機上的小縮圖頂著
  const [src, setSrc] = useState(url || (big && fileId ? tinyPhoto(fileId) : null));
  const [off, setOff] = useState(false);   // 離線中，照片需連線
  const [fail, setFail] = useState(false); // 有網路但載不到
  useEffect(() => {
    setFail(false);
    if (url) {
      // 遠端網址離線時載不到；本機（data:）照片照常顯示
      setSrc(url); setOff(isRemote(url) && !navigator.onLine);
      return;
    }
    if (!fileId || !ref.current) return;
    setOff(false);
    let live = true, gotBig = false;
    if (big) {
      // 明細：小縮圖馬上顯示（手機上有就不用等網路），大圖到了再換上
      requestPhoto(fileId, PHOTO_SIZE.list).then(u => { if (live && !gotBig && typeof u === 'string') setSrc(u); });
    }
    const io = new IntersectionObserver(es => {
      if (es.some(e => e.isIntersecting)) {
        io.disconnect();
        requestPhoto(fileId, want).then(u => {
          if (!live) return;
          if (u === OFFLINE) { setOff(!big || !tinyPhoto(fileId)); if (!big) setSrc(null); }
          else if (u) { gotBig = true; setSrc(u); setOff(false); }
          else if (!big || !tinyPhoto(fileId)) { setSrc(null); setFail(true); }
        });
      }
    }, { rootMargin: '300px' });
    io.observe(ref.current);
    return () => { live = false; io.disconnect(); };
  }, [url, fileId, online]);
  if (!url && !fileId) return <span class={c + ' none'}>無照片</span>;
  if (off) return <span ref={ref} class={c + ' none off'} title="離線中，照片需連線才能顯示">{big ? '離線中，照片需連線才能顯示' : '離線'}</span>;
  if (src) return <img ref={ref} class={c} src={src} alt="" onError={() => { if (!navigator.onLine) setOff(true); else { setSrc(null); setFail(true); } }} />;
  return <span ref={ref} class={c + ' none'}>{fail ? (big ? '照片載入失敗' : '失敗') : '…'}</span>;
}
