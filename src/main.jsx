import { render } from 'preact';
import { App } from './App.jsx';
import './style.css';
import { registerSW } from 'virtual:pwa-register';

// 有新版時自動更新：新版 Service Worker 下載好就接手（skipWaiting），接手後重新載入一次。
// 剛開 App（15 秒內）或 App 在背景時直接重新載入；用到一半就等下次切回 App 再載入，避免打到一半的表單不見。
// 開著 App 時每 30 分鐘、以及每次切回 App 時檢查一次新版。
let swReg = null, needReload = false;
const bootAt = Date.now();
registerSW({
  immediate: true,
  onNeedReload() {
    if (Date.now() - bootAt < 15000 || document.visibilityState === 'hidden') location.reload();
    else needReload = true;
  },
  onRegisteredSW(_url, reg) {
    swReg = reg;
    if (reg) setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
    // 舊版留下、還在「等待啟用」的新版：叫它立刻接手
    if (reg?.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  }
});
document.addEventListener('visibilitychange', () => {
  if (needReload) return location.reload();
  if (document.visibilityState === 'visible') swReg?.update().catch(() => {});
});

// 要求持久儲存，降低 iOS 清掉待上傳資料的機率
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

render(<App />, document.getElementById('app'));
