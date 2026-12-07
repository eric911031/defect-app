import { useEffect, useState } from 'preact/hooks';
import { useStore, setState, getState, toast } from './store.js';
import { useRoute, go } from './router.js';
import { auth } from './auth.js';
import { kv } from './db.js';
import { DEV_TOOLS } from './config.js';
import { switchUser } from './session.js';
import { loadMe, loadCodes } from './data.js';
import { startAutoSync, flush } from './queue.js';
import { autoUpdate, getMeta } from './offline.js';
import { errText } from './api.js';
import { isReadOnly } from './util.js';
import { Toast, TabBar, Spinner, PhotoLoading, startPhotoPrefetch } from './components.jsx';
import { Login } from './pages/Login.jsx';
import { Sites, selectSite } from './pages/Sites.jsx';
import { Register } from './pages/Register.jsx';
import { List } from './pages/List.jsx';
import { Detail, Fix } from './pages/Detail.jsx';
import { Review } from './pages/Review.jsx';
import { Stats } from './pages/Stats.jsx';
import { Report } from './pages/Report.jsx';
import { Manage } from './pages/Manage.jsx';
import { Queue } from './pages/Queue.jsx';
import { More, Help, Settings } from './pages/More.jsx';

let syncStarted = false;

export function App() {
  const route = useRoute();
  const { user, site, needLogin } = useStore();
  const [boot, setBoot] = useState('loading'); // loading | login | ready | error
  const [bootErr, setBootErr] = useState('');

  async function start() {
    setBoot('loading');
    if (!auth.usable()) { setBoot('login'); return; }
    // 有快取時先直接顯示畫面，背景再向後端更新（Apps Script 冷啟動要 1–3 秒）
    let cachedMe = await kv.get('me').catch(() => null);
    // 快取是別人的（換帳號登入）：不用，改等後端回應
    const authEmail = auth.current()?.email;
    if (cachedMe && authEmail && cachedMe.Email && cachedMe.Email.toLowerCase() !== authEmail.toLowerCase()) cachedMe = null;
    if (cachedMe && !needLogin) {
      await enter(cachedMe);
      loadMe().then(async me => { if (me.Email !== cachedMe.Email) { if (me.sessionToken) auth.setSession(me.sessionToken, me.sessionExp); await enter(me); return; } if (me.sessionToken) auth.setSession(me.sessionToken, me.sessionExp); setState({ user: me }); const s = getState().site; if (s) { const ns = me.工地?.find(x => x.工地ID === s.工地ID); if (ns) setState({ site: ns }); } }).catch(e => { if (e.code === 'UNAUTHENTICATED' || e.code === 'FORBIDDEN') handleErr(e); });
      return;
    }
    try {
      const me = await loadMe();
      if (me.sessionToken) auth.setSession(me.sessionToken, me.sessionExp);
      await enter(me);
    } catch (e) { handleErr(e); }
  }
  async function enter(me) {
    await switchUser(me); // 換成不同帳號登入：清掉前一人的快取（S5）
    setState({ user: me, needLogin: false });
    loadCodes();
    const sid = await kv.get('siteId');
    const s = me.工地?.find(x => x.工地ID === sid) || (me.工地?.length === 1 ? me.工地[0] : null);
    if (s) selectSite(s);
    setBoot('ready');
    if (!syncStarted) { syncStarted = true; startAutoSync(); } else flush();
    getMeta().then(m => m && m.email === me.Email && setState({ offlineAt: m.at }));
    autoUpdate();
  }
  function handleErr(e) {
    {
      if (e.code === 'UNAUTHENTICATED' || e.code === 'FORBIDDEN') {
        kv.del('me').catch(() => {});
        setState({ user: null });
        auth.logout();
        setBootErr(e.code === 'FORBIDDEN' ? '這個帳號沒有使用權限，請聯絡管理者把你加入「使用者」名單。' : '');
        setBoot('login');
      } else { setBootErr(errText(e)); setBoot('error'); }
    }
  }
  useEffect(() => { start(); }, []);
  // 選好工地後，閒置時在背景預載這個工地的照片小縮圖（不必等使用者展開樓層）
  useEffect(() => { if (boot === 'ready' && user && site?.工地ID) startPhotoPrefetch(5000); }, [boot, user?.Email, site?.工地ID]);

  // S3：設定頁在開發／示範建置隨時可開；正式建置只有管理者登入後才能開
  if (route.path === '/settings' && DEV_TOOLS) return <><Settings /><Toast /></>;
  if (boot === 'loading') return <div class="boot"><Spinner label="啟動中…" /></div>;
  if (boot === 'login' || needLogin || (boot === 'ready' && !user)) return <><Login expired={needLogin || (auth.current()?.expired && !auth.current()?.sessionToken)} onLogin={start} />{bootErr && <p class="err center">{bootErr}</p>}<Toast /></>;
  if (boot === 'error') return <div class="boot"><p class="err">{bootErr}</p><button class="btn" onClick={start}>重試</button></div>;

  const [p0, p1] = route.parts;
  let page;
  if (!site || p0 === 'sites') page = <Sites />;
  else switch (p0) {
    case 'register': page = user.角色 === '改善者' || isReadOnly(site) ? <List /> : <Register />; break;
    case 'list': page = <List />; break;
    case 'defect': page = <Detail id={decodeURIComponent(p1)} />; break;
    case 'fix': page = <Fix id={decodeURIComponent(p1)} />; break;
    case 'review': page = user.角色 === '管理者' ? <Review /> : null; break;
    case 'stats': page = user.角色 === '管理者' ? <Stats /> : null; break;
    case 'report': page = user.角色 === '管理者' ? <Report /> : null; break;
    case 'manage': page = user.角色 === '管理者' ? <Manage /> : null; break;
    case 'queue': page = <Queue />; break;
    case 'more': page = <More />; break;
    case 'settings': page = user.角色 === '管理者' ? <Settings /> : null; break;
    case 'help': page = <Help />; break;
    default: page = null;
  }
  if (!page) { setTimeout(() => go(user.角色 === '改善者' ? '/list' : '/register')); return null; }
  return (
    <div class="app">
      {page}
      {site && p0 !== 'sites' && <TabBar path={route.path} />}
      <PhotoLoading />
      <Toast />
    </div>
  );
}
