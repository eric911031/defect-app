import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useStore } from '../store.js';
import { Header, Spinner, StatusPill, Chips, Empty, Thumb, prefetchTiny } from '../components.jsx';
import { loadDefects, cachedDefects, codeText } from '../data.js';
import { onSent } from '../queue.js';
import { fmtDateTime } from '../offline.js';
import { go } from '../router.js';
import { STATUS } from '../config.js';
import { isReadOnly, parseUnit, detectLetterUnits } from '../util.js';
import { errText } from '../api.js';

const natural = (a, b) => String(a).localeCompare(String(b), 'zh', { numeric: true });

// 進明細再按上一頁回來時，保留展開的樓層、篩選與捲動位置（同一工地、同一次開啟 App 內有效）
const keep = { siteId: null, open: {}, bld: '', floorF: '', q: '', back: null };
const kept = (siteId, k, dflt) => (keep.siteId === siteId ? keep[k] : dflt);

export function List() {
  const { site, user, online } = useStore();
  const fixer = user.角色 === '改善者';
  const [status, setStatus] = useState(() => sessionStorage.getItem('listStatus') || '未改善');
  const [bld, setBld] = useState(() => kept(site.工地ID, 'bld', ''));
  const [floorF, setFloorF] = useState(() => kept(site.工地ID, 'floorF', ''));
  const [q, setQ] = useState(() => kept(site.工地ID, 'q', ''));
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(() => kept(site.工地ID, 'open', {}));
  const [tick, setTick] = useState(0);
  const ro = isReadOnly(site);
  // 舊建案全部已結案，預設看全部
  const st = fixer ? '未改善' : ro && status === '未改善' ? '全部' : status;

  // 上傳成功：先把那筆換成伺服器版本（不閃爍、不重複），再背景重新整理
  useEffect(() => onSent((item, result) => {
    if (result && result.缺失ID) setRes(r => r && { ...r, items: r.items.map(d => d.缺失ID === result.缺失ID ? result : d) });
    setTick(t => t + 1);
  }), [site.工地ID]);
  const lastKey = useRef('');
  useEffect(() => {
    let live = true;
    const s2 = st === '全部' ? '' : st;
    const key = site.工地ID + '|' + st;
    const sameView = lastKey.current === key; // 只是重新整理：不要先顯示舊快取
    lastKey.current = key;
    setErr('');
    let gotFresh = false;
    if (!sameView) cachedDefects(site.工地ID, s2).then(c => { if (live && c && !gotFresh) setRes({ items: c.items, fromCache: true, at: c.at, refreshing: navigator.onLine }); });
    loadDefects(site.工地ID, s2).then(r => { gotFresh = true; live && setRes(r); }).catch(e => live && !sameView && setErr(errText(e)));
    return () => { live = false; };
  }, [site.工地ID, st, tick]);

  const items = res?.items || [];
  // 畫面上的縮圖先載；之後背景把前 200 筆的小縮圖（含改善後）也抓好存手機，點進明細就有預覽
  useEffect(() => {
    if (!res || res.fromCache || !navigator.onLine) return;
    const t = setTimeout(() => prefetchTiny(res.items.slice(0, 200).flatMap(d => [d.改善前照片ID, d.改善後照片ID])), 1500);
    return () => clearTimeout(t);
  }, [res]);
  const blds = useMemo(() => [...new Set(items.map(d => d.棟).filter(Boolean))].sort(), [items]);
  // 依「棟 › 樓層 › 戶別」分組；樓層由戶別自動解析（2A1 → 2F）
  const parsed = useMemo(() => { const lu = detectLetterUnits(items.map(d => d.戶別)); return items.map(d => ({ d, p: parseUnit(d.戶別, lu) })); }, [items]);
  const floorOpts = useMemo(() => {
    const m = new Map();
    for (const { p } of parsed) m.set(p.label, p.floor);
    return [...m.entries()].sort((a, b) => (a[1] ?? 1e9) - (b[1] ?? 1e9)).map(e => e[0]);
  }, [parsed]);
  const groups = useMemo(() => {
    const k = q.trim().toUpperCase();
    const filtered = parsed.filter(({ d, p }) => (!bld || d.棟 === bld) && (!floorF || p.label === floorF) &&
      (!k || `${d.戶別} ${d.窗號} ${d.代碼} ${d.代碼內容 || codeText(d.代碼)} ${d.備註}`.toUpperCase().includes(k)));
    const floorsM = new Map();
    for (const { d, p } of filtered) {
      const fkey = `${d.棟 || ''}|${p.label}`;
      if (!floorsM.has(fkey)) floorsM.set(fkey, { key: fkey, title: `${d.棟 ? d.棟 + '棟 ' : ''}${p.label}`, 棟: d.棟 || '', floor: p.floor, units: new Map(), count: 0 });
      const f = floorsM.get(fkey);
      // 同一戶不同寫法（10F-A3、10F - A3、10A3）合併；有樓層時只顯示戶號
      const name = p.floor != null ? (p.unit || '（整層）') : (d.戶別 || '（未填戶別）');
      if (!f.units.has(name)) f.units.set(name, { name, list: [] });
      const ukey = name;
      f.units.get(ukey).list.push(d);
      f.count++;
    }
    const arr = [...floorsM.values()].sort((a, b) => a.棟.localeCompare(b.棟) || (a.floor ?? 1e9) - (b.floor ?? 1e9));
    for (const f of arr) {
      f.units = [...f.units.values()].sort((a, b) => natural(a.name, b.name));
      f.units.forEach(u => u.list.sort((a, b) => natural(a.窗號, b.窗號) || (+a.順序 || 0) - (+b.順序 || 0)));
    }
    const unitCount = arr.reduce((n, f) => n + f.units.length, 0);
    return { arr, count: filtered.length, unitCount };
  }, [parsed, bld, floorF, q]);
  const many = groups.arr.length > 6 && !q && !floorF;

  // 記住目前狀態；換工地就重來
  useEffect(() => { Object.assign(keep, { siteId: site.工地ID, open, bld, floorF, q }); }, [site.工地ID, open, bld, floorF, q]);
  // 從明細回來：資料一畫出來就捲回原本位置（只做一次）；
  // 以點進去的那一筆為準對齊（上方提示列有無都不會偏），找不到才用原本的捲動量
  const restore = useRef(keep.siteId === site.工地ID ? keep.back : null);
  useEffect(() => {
    keep.back = null;
    const b = restore.current;
    if (!b || !res) return;
    restore.current = null;
    requestAnimationFrame(() => {
      const el = [...document.querySelectorAll('button.row.defect[data-id]')].find(e => e.dataset.id === b.id);
      window.scrollTo(0, el ? window.scrollY + el.getBoundingClientRect().top - b.top : b.y);
    });
  }, [res]);

  return (
    <>
      <Header title={fixer ? '待改善' : '缺失清單'} />
      <main class="page">
        {!fixer && <Chips options={[...STATUS, '全部']} value={st} onChange={v => { setStatus(v); sessionStorage.setItem('listStatus', v); }} />}
        <div class="filters">
          <input type="search" placeholder="搜尋戶別、窗號、代碼、備註" value={q} onInput={e => setQ(e.target.value)} />
          {blds.length > 1 && <select value={bld} onChange={e => setBld(e.target.value)}><option value="">全部棟</option>{blds.map(b => <option value={b}>{b}棟</option>)}</select>}
          {floorOpts.length > 1 && <select value={floorF} onChange={e => setFloorF(e.target.value)}><option value="">全部樓層</option>{floorOpts.map(f => <option value={f}>{f}</option>)}</select>}
        </div>
        {res?.refreshing ? <p class="muted small">更新中…</p> : res?.fromCache && <p class="warn small">{online ? '無法連線' : '離線中'}，顯示 {res.at ? fmtDateTime(res.at) : '上次'} 下載的資料{online ? '' : '；照片需連線才能顯示'}</p>}
        {err && <p class="err">{err}</p>}
        {!res && !err && <Spinner />}
        {res && <p class="muted small">{groups.arr.length} 個樓層・{groups.unitCount} 戶・{groups.count} 筆{many ? '・點樓層展開' : ''}</p>}
        {res && groups.count === 0 && <Empty>沒有符合的缺失</Empty>}
        {groups.arr.map(f => {
          const isOpen = !many || open[f.key];
          return (
            <section class="grp">
              <button class="grp-hdr floor" onClick={() => setOpen(o => ({ ...o, [f.key]: !isOpen }))}>
                <b>{f.title}</b><small class="muted">{f.units.length} 戶</small><span class="cnt">{f.count}</span><span class="caret">{isOpen ? '▾' : '▸'}</span>
              </button>
              {isOpen && f.units.map(u => (
                <div class="unit">
                  <div class="unit-hdr"><b>{u.name}</b><span class="muted small">{u.list.length} 筆</span></div>
                  <ul class="list">{u.list.map(d => <DefectRow d={d} onOpen={e => { keep.back = { id: d.缺失ID, top: e.currentTarget.getBoundingClientRect().top, y: window.scrollY }; }} />)}</ul>
                </div>
              ))}
            </section>
          );
        })}
      </main>
    </>
  );
}

export function DefectRow({ d, onOpen }) {
  const text = d.代碼內容 || codeText(d.代碼);
  return (
    <li>
      <button class="row defect" data-id={d.缺失ID} onClick={e => { onOpen && onOpen(e); go('/defect/' + encodeURIComponent(d.缺失ID)); }}>
        <Thumb url={d.改善前縮圖網址} fileId={d.改善前照片ID} />
        <span class="dinfo">
          {d._pending && <span class={'tag-pending' + (d._conflict ? ' conflict' : '')}>{d._conflict ? '衝突・請處理' : '待上傳・' + d._pending}</span>}
          <span class="l1"><b>{d.窗號 || '—'}</b>{d.順序 ? <small> #{d.順序}</small> : null} {d.代碼 && <b class="code">{d.代碼}</b>} {text || (!d.代碼 && d.備註)}</span>
          {d.備註 && (d.代碼 || text) && <span class="l2">{d.備註}</span>}
          {d.退回原因 && d.狀態 === '未改善' && <span class="l2 bad">退回：{d.退回原因}</span>}
        </span>
        <StatusPill s={d.狀態} />
      </button>
    </li>
  );
}
