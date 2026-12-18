// 画面を擬似ブラウザ(jsdom)で開いて、人の操作のようにクリックして確かめる
// npm install のあと npm run test:ui で動かす
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const APP = process.env.APP_DIR || path.join(__dirname, '..');

const errors = [];
const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeDom(query, setup) {
  const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'https://example.test/index.html' + (query || ''), runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  // IndexedDB
  const fidb = require('fake-indexeddb');
  w.indexedDB = new fidb.IDBFactory();
  w.IDBKeyRange = fidb.IDBKeyRange;
  // canvas の代わり: 写り込みがあるかどうかと、LED(制御盤のランプ)の場所と点灯だけを覚える
  const LED_ON = ['#5dff7a', '#ff7a6e', '#ffd34d'], LED_OFF = '#202622';
  w.HTMLCanvasElement.prototype.getContext = function () {
    const cv = this;
    cv._visitor = false;
    cv._leds = [];
    return {
      set fillStyle(v) { this._fs = v; }, get fillStyle() { return this._fs; },
      fillRect(x, y, ww, hh) {
        if (this._fs === '#1d2433' || this._fs === '#b8322c') cv._visitor = true;
        const on = LED_ON.indexOf(this._fs) >= 0;
        if (on || this._fs === LED_OFF) cv._leds.push({ x: x / cv.width, y: y / cv.height, w: ww / cv.width, h: hh / cv.height, on });
      },
      measureText(t) { return { width: String(t).length * 7 }; },
      beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() { if (this._fs === '#1d2433') cv._visitor = true; },
      fillText() {}, clearRect() {}, strokeRect() {}, setLineDash() {},
      drawImage(bmp, sx, sy, sw, sh) {
        cv._drawn = bmp;
        cv._clip = arguments.length >= 9 && bmp ? { cx: (sx + sw / 2) / (bmp.width || 640), cy: (sy + sh / 2) / (bmp.height || 480), sw, sh } : null;
      },
      getImageData(x, y, W, H) {
        // 元の写真から枠だけを切り出して測るとき: 点灯中のランプなら明るく、消灯なら暗く返す
        if (cv._clip && cv._drawn && cv._drawn.leds) {
          cv._measured = (cv._measured || 0) + 1;
          w._clips = (w._clips || []).concat([{ sw: cv._clip.sw, sh: cv._clip.sh, cw: cv.width, ch: cv.height }]);
          const hit = cv._drawn.leds.find((l) => cv._clip.cx >= l.x && cv._clip.cx <= l.x + l.w && cv._clip.cy >= l.y && cv._clip.cy <= l.y + l.h);
          return { data: new Uint8ClampedArray(W * H * 4).fill(hit ? (hit.on ? 240 : 30) : 120) };
        }
        // LEDの枠を測るとき(小さい範囲): 点灯中のランプなら明るく、消灯なら暗く返す
        if (W < cv.width / 2 && cv._drawn && cv._drawn.leds) {
          const cx = (x + W / 2) / cv.width, cy = (y + H / 2) / cv.height;
          const hit = cv._drawn.leds.find((l) => cx >= l.x && cx <= l.x + l.w && cy >= l.y && cy <= l.y + l.h);
          if (hit) return { data: new Uint8ClampedArray(W * H * 4).fill(hit.on ? 240 : 30) };
        }
        const d = new Uint8ClampedArray(W * H * 4).fill(120);
        if (cv._drawn && cv._drawn.visitor) for (let yy = Math.floor(H * 0.4); yy < H * 0.85; yy++) for (let xx = Math.floor(W * 0.35); xx < W * 0.6; xx++) { const i = (yy * W + xx) * 4; d[i] = d[i + 1] = d[i + 2] = 10; }
        return { data: d };
      },
    };
  };
  w.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new w.Blob([JSON.stringify({ visitor: !!this._visitor, leds: this._leds || [] })], { type: 'image/jpeg' })); };
  const readText = (blob) => new Promise((res) => { const fr = new w.FileReader(); fr.onload = () => res(fr.result); fr.readAsText(blob); });
  if (!w.Blob.prototype.text) w.Blob.prototype.text = function () { return readText(this); };
  w.createImageBitmap = async (blob) => { try { return JSON.parse(await readText(blob)); } catch (e) { return { visitor: false }; } };
  let n = 0;
  w.URL.createObjectURL = () => 'blob:fake/' + (++n);
  w.URL.revokeObjectURL = () => {};
  w.HTMLCanvasElement.prototype.setPointerCapture = () => {};
  w.console.error = (...a) => { errors.push(a.map((x) => (x && x.stack) || String(x)).join(' ')); };
  if (process.env.SHOW_WARN) w.console.warn = (...a) => log('WARN', ...a.map((x) => (x && x.stack) || String(x)));
  w.addEventListener('error', (e) => errors.push('window error: ' + e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push('unhandled: ' + (e.reason && e.reason.stack || e.reason)));
  if (setup) setup(w);
  const order = ['util', 'settings', 'storage', 'demo', 'engine', 'ui'];
  for (const f of order) {
    try { w.eval(fs.readFileSync(path.join(APP, 'js', f + '.js'), 'utf8') + '\n//# sourceURL=' + f + '.js'); } catch (e) { errors.push(f + ': ' + e.stack); }
    if (f === 'storage' && w.__afterStorage) w.__afterStorage(w);
  }
  return w;
}

function click(w, el, label) {
  if (!el) { errors.push('見つからない: ' + label); return; }
  el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
}
function change(w, el, value, label) {
  if (!el) { errors.push('見つからない: ' + label); return; }
  if (el.type === 'checkbox') el.checked = value; else el.value = value;
  el.dispatchEvent(new w.Event('input', { bubbles: true }));
  el.dispatchEvent(new w.Event('change', { bubbles: true }));
}
const $ = (w, s) => w.document.querySelector(s);
const $$ = (w, s) => Array.from(w.document.querySelectorAll(s));
const text = (w, s) => ($(w, s) || {}).textContent || '';
function rightClick(w, el, label) {
  if (!el) { errors.push('NG: 右クリックする要素がない: ' + label); return; }
  el.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50, button: 2 }));
}
function ctxPick(w, re, label) {
  const it = [...w.document.querySelectorAll('#ctxRoot .ctx [data-ci]')].find((d) => re.test(d.textContent));
  if (!it) { errors.push('NG: 右クリックの項目がない: ' + label); return; }
  it.click();
}
function check(cond, msg) { if (!cond) errors.push('NG: ' + msg); else log('  ok:', msg); }

async function demoRun() {
  log('== デモ');
  const w = makeDom('?demo');
  await sleep(1500);
  check($$(w, '.cam-item').length === 5, 'カメラが5台並ぶ');
  {
    // 開いたとき、前の記録より後にフォルダへ増えた写真を古い順にさかのぼって調べる
    for (let i = 0; i < 100 && !(w.CM.notices || []).some((x) => x.kind === 'catchup'); i++) await sleep(200);
    await sleep(400);
    const nt = (w.CM.notices || []).find((x) => x.kind === 'catchup');
    check(!!nt && nt.why === 'open' && nt.checked > 0, 'さかのぼって調べた: ' + (nt && nt.checked) + '枚');
    const cu = [];
    for (const d of w.CM.days.values()) for (const r of d) if (r.catchup) cu.push(r);
    check(cu.length === (nt && nt.checked) && cu.every((r) => r.file && r.taken === r.lastModified), 'さかのぼった写真ごとに、写真の時刻で記録が付く: ' + cu.length);
    const c1 = cu.filter((r) => r.cameraId === 'demo_cam1');
    check(c1.length > 1 && c1.every((r, i) => i === 0 || r.taken > c1[i - 1].taken), '古い順に調べる');
    check(/閉じていた間に増えた写真 \d+枚をさかのぼって調べました/.test(text(w, '#banners')), '画面の上にまとめのお知らせ: ' + text(w, '[data-notice]').slice(0, 80));
    // 2回目は、もう調べた写真をもう一度は調べない
    const again = await w.CM.catchUpAll('open');
    check(!again || again.checked <= 5, 'もう一度開いても同じ写真は調べ直さない: ' + (again ? again.checked : 0));
    // 最大枚数を超えた分は調べず、その数を知らせる
    const cam = w.CM.camera('demo_cam1');
    const r = w.CM.runtime(cam.id);
    const keep = r.lastFile;
    const recs = w.CM.recordsFor(cam.id, w.CMUtil.ymd(new Date()));
    const older = recs.filter((x) => x.file && !x.catchup).sort((a, b) => b.taken - a.taken)[0];
    r.lastFile = { name: older.file, lastModified: older.lastModified };
    // もう記録した写真は調べ直さないので、試しにこのカメラのさかのぼり記録を外してから数える
    const dayArr = w.CM.days.get(w.CMUtil.ymd(new Date()));
    const removed = dayArr.filter((x) => x.cameraId === cam.id && x.catchup);
    removed.forEach((x) => dayArr.splice(dayArr.indexOf(x), 1));
    delete w.CM.seen[cam.id]; // 記録した写真の一覧も作り直させる
    w.CM.settings.numbers.catchupMax = 2;
    const lim = await w.CM.catchUp(cam, 'open');
    w.CM.settings.numbers.catchupMax = 300;
    check(lim && lim.checked === 2 && lim.skipped > 0, '最大枚数までにして、残りの枚数を数える: ' + (lim && lim.checked + '枚・残り' + lim.skipped));
    r.lastFile = keep;
    // 閉じるボタンで消える
    // デモは裏で取得を続けるので、お知らせが差し替わっていることがある。今あるものを使う
    const id = (w.CM.notices.find((x) => x.id === (nt && nt.id)) || w.CM.notices[w.CM.notices.length - 1] || {}).id;
    w.CM.notices.filter((x) => x.id !== id).forEach((x) => w.CM.dismissNotice(x.id));
    await sleep(300);
    const closeBtn = $(w, '[data-notice="' + id + '"] [data-act="notice-close"]');
    click(w, closeBtn, 'お知らせを閉じる'); await sleep(300);
    check(!$(w, '[data-notice="' + id + '"]'), '閉じるでお知らせが消える');
    // 予定より大きく遅れたとき(裏のタブやスリープ)は、遅れのお知らせを出す
    w.CM.noteDelay(cam, 5 * 60000);
    w.CM.emit('change'); await sleep(400);
    check(/確認が予定より最大 5分 遅れました/.test(text(w, '[data-notice="lag"]')), '遅れのお知らせ: ' + text(w, '[data-notice="lag"]').slice(0, 40));
    click(w, $(w, '[data-notice="lag"] [data-act="notice-close"]'), '遅れのお知らせを閉じる'); await sleep(300);
    check(!$(w, '[data-notice="lag"]') && !w.CM.lag, '閉じると消える');
    w.CM.noteDelay(cam, 30000);
    check(!w.CM.lag, '設定の秒数(90秒)より短い遅れでは出さない');
    // タブが裏にあるときは、タブの見出しで知らせる
    Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => true });
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    check(/^【裏で動作中/.test(w.document.title), '裏にあるときはタブの見出しが変わる: ' + w.document.title);
    Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => false });
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    check(w.document.title === w.CM.settings.appName, '前に戻ると見出しも戻る');
    // 予定を飛ばすほど遅れたカメラは、ふつうの取得ではなく、その間をさかのぼって調べる
    const before = w.CM.notices.length;
    r.nextDue = Date.now() - 3 * cam.interval * 60000;
    await w.CM.tick();
    for (let i = 0; i < 30 && w.CM.notices.length === before && !w.CM.lag; i++) await sleep(100);
    check(!!w.CM.lag, '大きく遅れた確認は遅れとして数える');
    w.CM.dismissNotice('lag');
    w.CM.notices.slice().forEach((x) => w.CM.dismissNotice(x.id));
    await sleep(300);
  }
  {
    // 上の帯: 最新3件のアラートを1件ずつ順に出す
    const latest = w.CM.alerts.slice().sort((a, b) => b.at - a.at).slice(0, 3).map((a) => a.id);
    const tk = $(w, '#alertTicker [data-tick-alert]');
    check(!/デモで動いています。写真は作り物/.test(text(w, '#banners')) && /デモ/.test(text(w, '#banners .demo-tag')), 'デモの帯の文は「デモ」の印だけにする');
    check(!!tk && tk.dataset.tickAlert === latest[0] && /最新のアラート 1\/3/.test(text(w, '#alertTicker')), '帯にいちばん新しいアラートを1件だけ出す: ' + text(w, '#alertTicker'));
    check($$(w, '#alertTicker [data-tick-alert]').length === 1, '一度に出すのは1件');
    check(w.CM.settings.numbers.tickerCount === 3 && w.CM.settings.numbers.tickerSec === 5, '件数と秒数は設定(初期値 3件・5秒)');
    const seen = [];
    w.CM.settings.numbers.tickerSec = 1; w.CMUI.tickNext();
    for (let k = 0; k < 4; k++) { seen.push($(w, '#alertTicker [data-tick-alert]').dataset.tickAlert); await sleep(1100); }
    check(seen[0] === latest[0] && seen[1] === latest[1] && seen[2] === latest[2] && seen[3] === latest[0], '数秒ごとに次の件へ、3件目のあとは最初に戻る: ' + seen.map((s) => latest.indexOf(s) + 1).join('→'));
    w.CM.settings.numbers.tickerSec = 5; w.CMUI.tickNext();
    const id = $(w, '#alertTicker [data-tick-alert]').dataset.tickAlert;
    click(w, $(w, '#alertTicker [data-tick-alert]'), '帯のアラート'); await sleep(400);
    check($(w, '.tab.sel') && $(w, '.tab.sel').dataset.tab === 'alert' && $(w, '[data-alertrow].sel') && $(w, '[data-alertrow].sel').dataset.alertrow === id, '帯のアラートを押すとアラートタブでそのアラートが開く');
    click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
  }
  {
    // 写真が取れないこと(新しい写真がない・フォルダが開けない)は記録もアラートもしない
    const all4 = [];
    for (let d = 0; d < 3; d++) all4.push(...w.CM.recordsFor('demo_cam4', w.CMUtil.ymd(new Date(Date.now() - d * 86400000))));
    check(all4.length > 0 && all4.every((r) => r.result !== 'fail' && r.file), '止まることがあるカメラ4にも「取得失敗」の記録はない: ' + all4.length + '件');
    check(!w.CM.alerts.some((a) => a.type === 'fail'), '「取得失敗」のアラートは作らない');
    check(!w.CMSettings.ALERT_TYPES.some((t) => t.id === 'fail') && !('fail' in w.CM.camera('demo_cam4').alerts) && !('nonewCount' in w.CM.settings.numbers), '取得失敗の種類と回数の設定はない');
    check(w.CM.typeName('fail') === '取得失敗', '前の版の「取得失敗」のアラートは名前だけ読める');
  }
  check(/デモ/.test(text(w, '#banners')), 'デモの帯が出る');
  const badge = text(w, '#alertBadge');
  check(+badge > 0, '未対応のアラート件数: ' + badge);
  // 定期撮影タブ
  click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
  check($$(w, '.thumb:not(.blank)').length > 0, 'サムネイルが出る: ' + $$(w, '.thumb:not(.blank)').length);
  check($$(w, '.tl-seg').length === 24, 'タイムラインが24目盛り');
  check(!$(w, '.shoot-mid .led-panel') && $$(w, '.shoot-mid > .panel').length === 2, '中段は撮影状況と最近のアラートの2つ');
  {
    // 日付の切り替えは、いつも見えている(前の日・日付・次の日・今日)
    const today = w.CMUtil.ymd(new Date());
    check(!!$(w, '.tl-day #dayPick') && $(w, '#dayPick').value === today && $(w, '#dayPick').getAttribute('max') === today && !!$(w, '.tl-day [data-day="-1"]') && $(w, '.tl-day [data-day="1"]').disabled && $(w, '.tl-day [data-day="today"]').disabled, '定期撮影に日付の切り替えがいつも出ている(初めは今日、次の日と「今日」は押せない)');
    const shape0 = $$(w, '.tl-day > *').map((e) => e.tagName + (e.dataset.day || e.id || '')).join(',');
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yd = w.CMUtil.ymd(y);
    $(w, '#dayPick').value = yd; $(w, '#dayPick').dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(300);
    check(w.CMUI.day === yd && text(w, '.tl-title').indexOf(yd.replace(/-/g, '/')) >= 0 && !$(w, '.tl-day [data-day="today"]').disabled && !$(w, '.tl-day [data-day="1"]').disabled, '日付を選ぶと、その日の記録に切り替わり、「今日」と次の日が押せる');
    check($$(w, '.tl-day > *').map((e) => e.tagName + (e.dataset.day || e.id || '')).join(',') === shape0 && $$(w, '.tl-seg').length === 24 && $$(w, '.shoot-mid > .panel').length === 2 && !!$(w, '.mainimg'), '日付を変えても、画面の並び(ボタン・目盛り・パネル)は変わらない');
    click(w, $(w, '.tl-day [data-day="1"]'), '次の日'); await sleep(300);
    check(w.CMUI.day === today, '次の日で今日に戻る');
    click(w, $(w, '.tl-day [data-day="1"]'), '次の日(押せない)'); await sleep(200);
    check(w.CMUI.day === today, '今日より先には進まない');
    const f = new Date(); f.setDate(f.getDate() + 3);
    $(w, '#dayPick').value = w.CMUtil.ymd(f); $(w, '#dayPick').dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(300);
    check(w.CMUI.day === today, '先の日付を選んでも今日になる');
    click(w, $(w, '.tl-day [data-day="-1"]'), '前の日'); await sleep(300);
    check(w.CMUI.day === yd, '前の日で1日戻る');
    click(w, $(w, '.tl-day [data-day="today"]'), '今日'); await sleep(300);
    check(w.CMUI.day === today, '「今日」で今日に戻る');
    // 見出しの幅は日によって変えない(幅を決めて、数字は同じ幅の字にする)
    const css = fs.readFileSync(path.join(APP, 'css', 'app.css'), 'utf8');
    check(/\.tl-head \.tl-title \{[^}]*width: 15\.5em[^}]*white-space: nowrap[^}]*tabular-nums/.test(css) && $(w, '.tl-head .tl-title') && /本日/.test(text(w, '.tl-title')), '撮影タイムラインの見出しは幅が決まっていて、日付の長さで横の部品がずれない');
    // 日付はカレンダーからも選べる
    const cb = $(w, '#dayPick + .cal-btn');
    check(!!cb && $$(w, '.tl-day .cal-btn').length === 1, '日付の欄の右にカレンダーのボタンがある');
    click(w, cb, 'カレンダーを開く'); await sleep(50);
    const pop = $(w, '.cal-pop');
    const ym = (d) => d.getFullYear() + '年' + (d.getMonth() + 1) + '月';
    check(!!pop && text(w, '.cal-title') === ym(new Date()) && !!$(w, '.cal-pop [data-cal-day="' + today + '"].today.sel') && $$(w, '.cal-pop .cal-w').length === 7 && /日月火水木金土/.test($$(w, '.cal-pop .cal-w').map((e) => e.textContent).join('')), 'カレンダーは今の月を出し、今日に印が付く(日〜土)');
    const tm = new Date(); tm.setDate(tm.getDate() + 1);
    if (w.CMUtil.ymd(tm).slice(0, 7) === today.slice(0, 7)) check($(w, '.cal-pop [data-cal-day="' + w.CMUtil.ymd(tm) + '"]').disabled, '今日より先の日は選べない');
    click(w, $(w, '.cal-pop [data-cal-mon="-1"]'), '前の月'); await sleep(50);
    const pm = new Date(); pm.setDate(1); pm.setMonth(pm.getMonth() - 1);
    check(text(w, '.cal-title') === ym(pm), '前の月へ移れる');
    const pick = w.CMUtil.ymd(new Date(pm.getFullYear(), pm.getMonth(), 10));
    click(w, $(w, '.cal-pop [data-cal-day="' + pick + '"]'), '前の月の10日'); await sleep(300);
    check(w.CMUI.day === pick && !$(w, '.cal-pop') && $(w, '#dayPick').value === pick && text(w, '.tl-title').indexOf(pick.replace(/-/g, '/')) >= 0, 'カレンダーで選ぶと、その日に切り替わりカレンダーは閉じる');
    check($$(w, '.tl-day .cal-btn').length === 1, '描き直しても、カレンダーのボタンは1つ');
    click(w, $(w, '#dayPick + .cal-btn'), 'もう一度開く'); await sleep(50);
    check(!!$(w, '.cal-pop [data-cal-day="' + pick + '"].sel'), '選んだ日に印が付く');
    w.document.body.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true })); await sleep(50);
    check(!$(w, '.cal-pop'), 'カレンダーの外を押すと閉じる');
    click(w, $(w, '.tl-day [data-day="today"]'), '今日'); await sleep(300);
  }
  check($(w, '.main-bar #captureNow') && $(w, '.main-bar #editCam') && !$(w, '.mainimg button') && !$(w, '.mainimg .stamp'), '大きな写真の上は写真と枠だけ。日時・前後・拡大・操作は写真の下の帯にある');
  check($$(w, '.tl-seg.ok, .tl-seg.alert, .tl-seg.fail').length >= 3, '色のついた目盛りがある');
  const firstStamp = text(w, '.stamp');
  check($(w, '.shoot .nav.l').disabled && !$(w, '.shoot .nav.r').disabled, 'いちばん新しい写真では左(新しい方)が押せず、右(古い方)が押せる');
  check(/新しい/.test($(w, '.shoot .nav.l').title) && /古い/.test($(w, '.shoot .nav.r').title), '左ボタンは「新しい」、右ボタンは「古い」');
  click(w, $(w, '.shoot .nav.r'), '右ボタン(古い写真)'); await sleep(300);
  const secondStamp = text(w, '.stamp');
  check(secondStamp !== firstStamp, '右ボタンで古い写真へ移れる');
  click(w, $(w, '.shoot .nav.l'), '左ボタン(新しい写真)'); await sleep(300);
  check(text(w, '.stamp') === firstStamp, '左ボタンで新しい写真へ戻れる');
  w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await sleep(300);
  check(text(w, '.stamp') === secondStamp, '→キーで古い写真へ');
  w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); await sleep(300);
  check(text(w, '.stamp') === firstStamp, '←キーで新しい写真へ');
  click(w, $(w, '.shoot .nav.r'), '古い写真へ'); await sleep(300);
  {
    // デモは裏で取得を続けて描き直すので、押す直前に探し直す(1回だけやり直す)
    let rid = '';
    for (let i = 0; i < 2; i++) {
      const t3 = $$(w, '.thumb:not(.blank)')[2];
      rid = t3.dataset.rec;
      click(w, t3, 'サムネイル3'); await sleep(300);
      if ($(w, '.thumb.sel') && $(w, '.thumb.sel').dataset.rec === rid) break;
    }
    check($(w, '.thumb.sel') && $(w, '.thumb.sel').dataset.rec === rid, 'サムネイルを選べる');
  }
  {
    // 開いている間に元の写真が消された(画像が読めなくなった)ときは、壊れた画像の印ではなく文で出す
    const box = $(w, '.thumb.sel[data-file], .thumb.sel [data-file]') || $(w, '.mainimg [data-file]');
    const img = box && box.querySelector('img');
    if (img) img.dispatchEvent(new w.Event('error'));
    await sleep(100);
    check(!!box && !box.querySelector('img') && /写真は元のフォルダから消されています/.test(box.textContent), '消された写真は「写真は元のフォルダから消されています」と出る: ' + (box && box.textContent));
    // 読み直しても写真がないとき(元から消えている記録)も同じ文
    const orig = w.CM.readSourceFile;
    w.CM.readSourceFile = async () => null;
    const probe = w.document.createElement('div');
    probe.dataset.cam = box.dataset.cam; probe.dataset.file = 'nai_' + box.dataset.file;
    w.document.body.appendChild(probe);
    await w.CMUI.hydrate(w.document.body);
    w.CM.readSourceFile = orig;
    check(/写真は元のフォルダから消されています/.test(probe.textContent) && /記録とアラートは残っています/.test(probe.textContent), '元から写真がない記録も同じ文と「記録とアラートは残っています」');
    probe.remove();
  }
  const seg = $$(w, '.tl-seg.ok, .tl-seg.alert, .tl-seg.fail')[0];
  click(w, seg, 'タイムライン'); await sleep(300);
  check($(w, '.tl-seg.cur'), 'タイムラインで時刻へ飛べる');
  change(w, $(w, '#thumbInterval'), '30', '表示間隔'); await sleep(300);
  click(w, $(w, '#captureNow'), '今すぐ取得'); await sleep(800);
  check(/取得しました|記録しました|新しい写真はありません/.test(text(w, '#toasts')) && !/撮影失敗/.test(text(w, '#toasts')), '今すぐ取得の知らせ: ' + text(w, '#toasts').slice(0, 60));
  click(w, $(w, '[data-day="-1"]'), '前の日'); await sleep(300);
  check(/この日の記録はありません/.test(text(w, '.mainimg')), '前の日は記録なしと出る');
  click(w, $(w, '[data-day="today"]'), '今日'); await sleep(300);
  // 左のカメラ一覧を押すと、どのタブからでもそのカメラの定期撮影へ移る
  for (const t of ['live', 'alert', 'history', 'settings']) {
    const tb = $(w, '.tab[data-tab="' + t + '"]');
    if (!tb) continue;
    click(w, tb, 'tab ' + t); await sleep(300);
    click(w, $(w, '.cam-item[data-cam="demo_cam2"]'), 'カメラ2'); await sleep(400);
    check(w.CMUI.tab === 'shoot' && w.CMUI.camId === 'demo_cam2' && $(w, '.tab[data-tab="shoot"]').classList.contains('sel'), t + 'タブで左のカメラを押すと、そのカメラの定期撮影タブへ移る');
    click(w, $(w, '.cam-item[data-cam="demo_cam1"]'), 'カメラ1'); await sleep(300);
  }
  // カメラ4(写真が時々止まる)
  click(w, $(w, '.cam-item[data-cam="demo_cam4"]'), 'カメラ4'); await sleep(400);
  log('  カメラ4の状態:', text(w, '.band .chip'), '/', text(w, '.kv').replace(/\s+/g, ' ').slice(0, 160));
  check(!w.CM.recordsFor('demo_cam4', w.CMUtil.ymd(new Date())).some((r) => r.result === 'fail'), '写真が止まっても取得失敗の記録はない');
  check($$(w, '.thumb.failbox').length === 0 && $$(w, '.thumb:not(.blank)').length > 0 && $$(w, '.mainimg img').length === 1, '最後に取れた写真がそのまま出る');
  check($$(w, '.tl-seg.fail').length === 0 && !/撮影失敗/.test(text(w, '#view')), '赤い目盛りも「撮影失敗」の文字も出ない');
  check(!/撮影失敗/.test(text(w, '.legend')), '撮影状況の凡例に撮影失敗はない');
  // ライブ
  click(w, $(w, '.tab[data-tab="live"]'), 'tab live'); await sleep(600);
  check($$(w, '.live-cell').length === 4, 'ライブに4台');
  check($$(w, '.live-cell img').length >= 3, 'ライブに写真が出る: ' + $$(w, '.live-cell img').length);
  check(!$$(w, '.live-cell .led-box').length && !$$(w, '.live-cell .ovl').length, 'ライブの写真にも枠を重ねない');
  change(w, $(w, '#liveSplit'), '1', '分割1'); await sleep(300);
  check($$(w, '.live-cell').length === 1, '分割1で1台');
  click(w, $(w, '[data-lp="1"]'), '次ページ'); await sleep(300);
  {
    // ライブのカメラをクリックすると、そのカメラの定期撮影へ
    const cell = $(w, '.live-cell');
    const id = cell.dataset.livecam;
    click(w, $(w, '.live-cell .cap'), 'ライブのカメラ'); await sleep(600);
    check($(w, '.tab[data-tab="shoot"]').classList.contains('sel') && $(w, '.shoot') && /^\d+ /.test(text(w, '.cam-title')) && text(w, '.cam-title').indexOf(w.CM.camera(id).name) >= 0,
      'ライブのカメラをクリックすると、そのカメラの定期撮影タブへ移る: ' + text(w, '.cam-title'));
    // 大きな写真の拡大・縮小
    const inner = $(w, '.shoot .mainimg > [data-file]');
    check(!!$(w, '.main-bar .mz') && text(w, '.mz-v') === '100%', '写真の下の帯に拡大・縮小のボタン');
    inner.dispatchEvent(new w.WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    check(/scale\(1\.25\)/.test(inner.style.transform) && text(w, '.mz-v') === '125%', 'ホイールで拡大する: ' + inner.style.transform);
    click(w, $(w, '[data-mz="in"]'), '＋'); await sleep(50);
    check(text(w, '.mz-v') === '156%' && $(w, '.mainimg').classList.contains('zoomed'), '＋ボタンで拡大する');
    click(w, $(w, '.shoot .nav.r'), '1つ古い写真'); await sleep(400);
    check(text(w, '.mz-v') === '156%' && /scale/.test($(w, '.shoot .mainimg > [data-file]').style.transform), '写真を替えても同じ倍率で見続ける');
    check(!$(w, '.shoot .mainimg > .ovl') && ($$(w, '.shoot .mainimg > [data-file] .ovl').length > 0 || !$$(w, '.shoot .mainimg .ovl').length), '枠は写真と同じ箱の中(拡大してもずれない)');
    click(w, $(w, '[data-mz="out"]'), '−'); await sleep(50);
    check(text(w, '.mz-v') === '125%', '−ボタンで縮小する');
    $(w, '.shoot .mainimg > [data-file]').dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    check(text(w, '.mz-v') === '100%' && !$(w, '.shoot .mainimg > [data-file]').style.transform, 'ダブルクリックで元の大きさに戻る');
    click(w, $(w, '[data-mz="in"]'), '＋'); click(w, $(w, '[data-mz="reset"]'), '全体'); await sleep(50);
    check(text(w, '.mz-v') === '100%', '「全体」で元の大きさに戻る');
    for (let i = 0; i < 40; i++) click(w, $(w, '[data-mz="in"]'), '＋');
    check(text(w, '.mz-v') === '4000%', '40倍まで拡大できる');
    click(w, $(w, '[data-mz="reset"]'), '全体');
    // 大きな写真の回転(見ている写真だけ)
    const tf = () => $(w, '.shoot .mainimg > [data-file]').style.transform;
    click(w, $(w, '[data-mz="rr"]'), '右に回す'); await sleep(50);
    check(/rotate\(90deg\)/.test(tf()) && $(w, '.shoot .mainimg').classList.contains('rotated'), '右に回すと90°回る: ' + tf());
    click(w, $(w, '[data-mz="rr"]'), '右に回す'); click(w, $(w, '[data-mz="rr"]'), '右に回す'); click(w, $(w, '[data-mz="rr"]'), '右に回す'); await sleep(50);
    check(!/rotate/.test(tf()) && !$(w, '.shoot .mainimg').classList.contains('rotated'), '4回回すと元の向き');
    click(w, $(w, '[data-mz="rl"]'), '左に回す'); await sleep(50);
    check(/rotate\(270deg\)/.test(tf()), '左に回すと270°(左に90°)');
    click(w, $(w, '[data-mz="in"]'), '＋'); await sleep(50);
    check(/scale\(1\.25\)/.test(tf()) && /rotate\(270deg\)/.test(tf()), '回したまま拡大できる: ' + tf());
    w.CMUI.render && await w.CMUI.render(); await sleep(200);
    check(/rotate\(270deg\)/.test(tf()), '画面が描き直されても同じ写真なら向きはそのまま');
    click(w, $(w, '.shoot .nav.r'), '1つ古い写真'); await sleep(400);
    check(!/rotate/.test(tf()), '別の写真に移ると元の向きに戻る: ' + tf());
    click(w, $(w, '[data-mz="rr"]'), '右に回す'); click(w, $(w, '[data-mz="reset"]'), '全体'); await sleep(50);
    check(!tf(), '「全体」で向きも元に戻る');
    // 記録は写真の時刻で付ける
    {
      const cam = w.CM.settings.cameras[0];
      const ymd = (t) => w.CMUtil ? w.CMUtil.ymd(new Date(t)) : null;
      const recs = w.CM.recordsFor(cam.id, ymd(Date.now())).filter((x) => x.file && !x.catchup);
      check(recs.length > 0 && recs.every((x) => x.taken === x.lastModified && x.checked >= x.taken), 'ふだんの記録は写真の更新日時で付き、確認した時刻も残る(' + recs.length + '件)');
      const t1 = w.CM.photoTime(Object.assign({}, cam, { pick: 'filename', nameFormat: 'YYYYMMDD_HHmmss' }), { name: '20261215_081500.jpg', lastModified: 12345 });
      check(t1 === 12345, 'ファイル名に日時があっても、古い設定が残っていても、写真の時刻は更新日時');
      const ns = w.CMSettings.normalize({ cameras: [{ id: 'old', no: 1, name: '古い', folder: 'a\\b', pick: 'filename', nameFormat: 'X' }] }).cameras[0];
      check(ns.pick === undefined && ns.nameFormat === undefined && ns.folder === 'a/b', '古い設定の選び方とファイル名の形式は消え、フォルダの「\\」は「/」になる');
    }
  }
  // アラート
  click(w, $(w, '.tab[data-tab="alert"]'), 'tab alert'); await sleep(400);
  const rows = $$(w, '[data-alertrow]');
  check(rows.length > 0, 'アラート一覧: ' + rows.length + '件');
  click(w, rows[0], 'アラート1'); await sleep(400);
  check($(w, '#stageSel'), '詳細が出る');
  const histBefore = $$(w, '.hist > div').length;
  click(w, $(w, '#alertCsv'), 'CSVを書き出す(PC名なし)'); await sleep(200);
  check(/CSVの書き出し/.test(text(w, '#dialogRoot')) && $(w, '#pcAsk'), '書き出しの前にもPC名を聞く');
  click(w, $(w, '#dialogRoot [data-r="0"]'), 'やめる'); await sleep(100);
  check(!$(w, '#pcAsk'), 'やめると書き出さずに閉じる');
  change(w, $(w, '#stageSel'), 'st_doing', '対応中');
  $(w, '#stageMemo').value = '確認に向かう';
  check(!$(w, '#userSelect'), '名前を前もって選ぶ欄はない');
  check($(w, '#stageUser') && !w.CM.pc && /まだ設定していません/.test(text(w, '#alertDetail')), '対応するときに名前を聞き、PC名がまだなことが分かる');
  $(w, '#stageUser').value = '';
  click(w, $(w, '#stageSave'), '名前なしで記録'); await sleep(200);
  check(/名前を入れてください/.test(text(w, '#dialogRoot')), '名前がないと記録しない');
  click(w, $(w, '#dialogRoot [data-r="1"]'), 'OK'); await sleep(100);
  $(w, '#stageUser').value = '田中';
  click(w, $(w, '#stageSave'), '記録する(PC名なし)'); await sleep(200);
  check(/このPCの名前を設定してください/.test(text(w, '#dialogRoot')) && /対応状況の記録/.test(text(w, '#dialogRoot')) && /先に進めません/.test(text(w, '#dialogRoot')), 'PC名がまだなら、記録の前にPC名を聞く');
  click(w, $(w, '#dialogRoot [data-r="1"]'), '空のまま進む'); await sleep(100);
  check(/入れないと先に進めません/.test(text(w, '#pcAskErr')) && $(w, '#pcAsk'), 'PC名が空なら先に進めない');
  click(w, $(w, '#dialogRoot [data-r="0"]'), 'やめる'); await sleep(200);
  check($$(w, '.hist > div').length === histBefore && !w.CM.pc, 'PC名を設定せずにやめると記録しない');
  click(w, $(w, '#stageSave'), '記録する'); await sleep(200);
  $(w, '#pcAsk').value = '検証PC-1';
  click(w, $(w, '#dialogRoot [data-r="1"]'), '設定して進む'); await sleep(400);
  check($$(w, '.hist > div').length === histBefore + 1, '対応の履歴が1行増える');
  check(text(w, '.hist').includes('田中(検証PC-1)'), '履歴に名前とPC名が残る');
  check(w.CM.pc === '検証PC-1' && $(w, '#stageUser').value === '田中', '2回目からはPC名を聞かず、前回の名前が入っている');
  change(w, $(w, '[data-af="stage"]'), '', '状態すべて'); await sleep(300);
  const allRows = $$(w, '[data-alertrow]').length;
  check(!$(w, '[data-af="type"] option[value="fail"]'), '種類の選択肢に取得失敗はない');
  change(w, $(w, '[data-af="type"]'), 'led', '種類 点灯・消灯'); await sleep(300);
  check($$(w, '[data-alertrow]').length <= allRows, '種類で絞り込める: ' + $$(w, '[data-alertrow]').length + '/' + allRows);
  change(w, $(w, '[data-af="type"]'), '', '種類すべて'); await sleep(300);
  {
    check(!!$(w, '[data-af="from"] + .cal-btn') && !!$(w, '[data-af="to"] + .cal-btn'), 'アラートの期間の欄もカレンダーから選べる');
    const keepF = Object.assign({}, w.CMUI.alertFilter);
    click(w, $(w, '[data-af="from"] + .cal-btn'), 'アラートの期間(から)のカレンダー'); await sleep(50);
    const d1 = $(w, '.cal-pop [data-cal-day]:not([disabled])');
    const v1 = d1 && d1.dataset.calDay;
    if (d1) click(w, d1, '1日を選ぶ'); await sleep(300);
    check(!!v1 && w.CMUI.alertFilter.from === v1 && $(w, '[data-af="from"]').value === v1 && !$(w, '.cal-pop'), 'カレンダーで選んだ日が期間に入る: ' + v1);
    Object.assign(w.CMUI.alertFilter, keepF); w.CMUI.render(); await sleep(300);
  }
  if ($(w, '[data-apick]')) {
    change(w, $(w, '[data-apick]'), true, 'アラートを選ぶ'); await sleep(200);
    check(!$(w, '#alertPickClear').disabled && /チェック 1件/.test(text(w, '.alert-bar')), 'アラートにもチェックの数と「すべて外す」');
    click(w, $(w, '#alertPickClear'), 'アラートのチェックを外す'); await sleep(200);
    check($$(w, '[data-apick]:checked').length === 0, 'アラートのチェックをすべて外せる');
  }
  // 履歴
  click(w, $(w, '.tab[data-tab="history"]'), 'tab history'); await sleep(500);
  check($$(w, '.hcard').length > 0, '履歴カード: ' + $$(w, '.hcard').length);
  change(w, $(w, '[data-hf="result"]'), 'alert', '結果 アラート'); await sleep(500);
  const ac = $$(w, '.hcard').length;
  check(ac > 0 && $$(w, '.hcard .dot.alert').length === ac, 'アラートだけに絞れる: ' + ac);
  check(!$(w, '[data-hf="result"] option[value="fail"]') && $$(w, '.hcard .dot.fail').length === 0, '履歴に失敗の選択肢も失敗の記録もない');
  change(w, $(w, '[data-hf="result"]'), '', '結果 すべて'); await sleep(500);
  check(!!$(w, '[data-hf="from"] + .cal-btn') && !!$(w, '[data-hf="to"] + .cal-btn') && $$(w, 'input[type="date"]').every((el) => el.nextElementSibling && el.nextElementSibling.classList.contains('cal-btn')), '履歴の日付の欄もカレンダーから選べる(画面のどの日付の欄にもボタンがある)');
  const picks = $$(w, '[data-pick]:not([disabled])');
  change(w, picks[0], true, 'pick1'); await sleep(200);
  change(w, $$(w, '[data-pick]:not([disabled])')[1], true, 'pick2'); await sleep(300);
  check(!$(w, '#histCompare').disabled, '2枚選ぶと見比べられる');
  click(w, $(w, '#histCompare'), '見比べる'); await sleep(300);
  check($$(w, '.compare .detail-img').length === 2, '見比べる画面に2枚');
  await sleep(1500);
  check(/違う所が \d+ か所|目立った違いはありませんでした/.test(text(w, '#cmpInfo')), '見比べると違う所を調べて数を知らせる: ' + text(w, '#cmpInfo').slice(0, 40));
  check(!$$(w, '.compare .diff-box').length && $$(w, '.compare .ovl').every((o) => o.classList.contains('nodraw')) && !/枠/.test(text(w, '#cmpInfo')), '見比べの写真の上には何も描かない(赤い枠も監視範囲の枠も出さない)');
  check($$(w, '.compare .pzbar').length === 2 && $$(w, '.compare .detail-img.pz').length === 2, '見比べの2枚にも拡大・回転の操作が付く');
  if ($$(w, '.compare .detail-img [data-leds]').length === 2) check($$(w, '.compare .cmp-col .area-tbl').length === 2, '見比べでも、2枚それぞれの横に監視範囲の一覧');
  $(w, '.compare .detail-img').dispatchEvent(new w.WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })); await sleep(100);
  {
    const ts = $$(w, '.compare .detail-img > [data-file]').map((x) => x.style.transform);
    check(/scale\(1\.25\)/.test(ts[0]) && ts[0] === ts[1], '片方をホイールで拡大すると、2枚いっしょに拡大する: ' + ts[1]);
  }
  click(w, $$(w, '.compare .pzbar [data-pzb="rr"]')[1], '右に回す'); await sleep(100);
  check($$(w, '.compare .detail-img > [data-file]').every((x) => /rotate\(90deg\)/.test(x.style.transform)), '回すのも2枚いっしょ');
  click(w, $(w, '.compare .pzbar [data-pzb="reset"]'), '全体'); await sleep(100);
  check($$(w, '.compare .detail-img > [data-file]').every((x) => !x.style.transform) && text(w, '.compare .pzbar .mz-v') === '100%', '「全体」で2枚とも元に戻る');
  click(w, $(w, '#modalRoot [data-close]'), '閉じる'); await sleep(200);
  // チェックをすべて外す・右クリック
  check(/チェック 2枚/.test(text(w, '.hist-bar')) && !$(w, '#histClear').disabled, '上の帯にチェックの枚数と「すべて外す」');
  check(!!$(w, '.hist-bar .panel [data-hf="cam"]') && !!$(w, '.hist-bar #histCompare'), '絞り込みと見比べは上に止まる帯の中');
  click(w, $(w, '#histClear'), 'チェックをすべて外す'); await sleep(300);
  check($$(w, '[data-pick]:checked').length === 0 && $(w, '#histClear').disabled && /チェック 0枚/.test(text(w, '.hist-bar')), 'チェックをすべて外せる');
  const rc = (el) => el.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60, button: 2 }));
  const withFile = () => $$(w, '.hcard').filter((c) => c.querySelector('[data-pick]:not([disabled])')).map((c) => c.querySelector('[data-view]'));
  rc(withFile()[0]); await sleep(100);
  check(/チェックを付ける/.test(text(w, '#ctxRoot')) && /大きく見る/.test(text(w, '#ctxRoot')) && /だけにする/.test(text(w, '#ctxRoot')), '写真を右クリックするとメニュー: ' + text(w, '#ctxRoot'));
  click(w, $$(w, '#ctxRoot [data-ci]').find((d) => /チェックを付ける/.test(d.textContent)), '右クリックでチェック'); await sleep(300);
  check($$(w, '[data-pick]:checked').length === 1, '右クリックでチェックを付けられる');
  rc(withFile()[1]); await sleep(100);
  check(/チェックした写真と見比べる/.test(text(w, '#ctxRoot')), '1枚チェックしてあれば、別の写真の右クリックで見比べられる');
  click(w, $$(w, '#ctxRoot [data-ci]').find((d) => /見比べる/.test(d.textContent)), '右クリックで見比べ'); await sleep(400);
  check($$(w, '.compare .detail-img').length === 2, '右クリックから見比べる画面が開く');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' })); await sleep(1200);
  rc(withFile()[0]); await sleep(100);
  click(w, $$(w, '#ctxRoot [data-ci]').find((d) => /このカメラ/.test(d.textContent)), '右クリックでカメラだけ'); await sleep(500);
  {
    const camSel = $(w, '[data-hf="cam"]').value;
    check(camSel && $$(w, '.hcard').length > 0, '右クリックでそのカメラだけに絞れる');
    rc($$(w, '.hcard [data-view]')[0]); await sleep(100);
    click(w, $$(w, '#ctxRoot [data-ci]').find((d) => /絞り込みを外す/.test(d.textContent)), '絞り込みを外す'); await sleep(500);
    check($(w, '[data-hf="cam"]').value === '', '右クリックで絞り込みを外せる');
  }
  if (!$(w, '#histClear').disabled) { click(w, $(w, '#histClear'), 'チェックを外す'); await sleep(300); }
  // 見比べ(元の続き)のため、もう一度2枚選んでおく
  change(w, $$(w, '[data-pick]:not([disabled])')[0], true, 'pick1'); await sleep(200);
  change(w, $$(w, '[data-pick]:not([disabled])')[1], true, 'pick2'); await sleep(300);
  // 並び順と一覧表示
  change(w, $(w, '#histOrder'), 'old', '古い順'); await sleep(400);
  const order = (w.document.querySelectorAll('.hcard .meta span:nth-of-type(2)'));
  check(order.length > 1, '古い順に並べ替えられる: ' + (order[0] || {}).textContent + ' → ' + (order[order.length - 1] || {}).textContent);
  click(w, $(w, '[data-hview="list"]'), '一覧'); await sleep(400);
  check($$(w, '.hlist tbody tr').length > 0 && $$(w, '.hcard').length === 0, '一覧表示に切り替えられる: ' + $$(w, '.hlist tbody tr').length + '行');
  check(/古い順/.test(($(w, '#histOrder option:checked') || {}).textContent || ''), '並び順は切り替え後も残る');
  const firstT = $$(w, '.hlist tbody tr td:nth-child(2)').map((td) => td.textContent);
  check(firstT.length > 1 && firstT[0] <= firstT[firstT.length - 1], '一覧も古い順: ' + firstT[0] + ' … ' + firstT[firstT.length - 1]);
  change(w, $(w, '#histOrder'), 'cam', 'カメラ順'); await sleep(400);
  const camCol = $$(w, '.hlist tbody tr td:nth-child(3)').map((td) => parseInt(td.textContent, 10));
  check(camCol.every((v, i) => i === 0 || camCol[i - 1] <= v), 'カメラ順に並べ替えられる');
  const cb = $(w, '.hlist [data-pick]:not([disabled])');
  click(w, cb, '一覧のチェック'); await sleep(200);
  check(!/結果/.test(text(w, '#modalRoot')), '一覧のチェックを押しても写真は開かない');
  click(w, $(w, '.hlist tbody tr td:nth-child(2)'), '一覧の行'); await sleep(300);
  check(/結果/.test(text(w, '#modalRoot')), '一覧の行を押すと写真が開く');
  click(w, $(w, '#modalRoot [data-close]'), '閉じる'); await sleep(200);
  click(w, $(w, '[data-hview="cards"]'), '写真表示に戻す'); await sleep(300);
  change(w, $(w, '#histOrder'), 'new', '新しい順に戻す'); await sleep(300);
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' })); await sleep(100);
  click(w, $$(w, '.hcard').filter((c) => c.querySelector('[data-pick]:not([disabled])'))[0].querySelector('[data-view]'), '写真を大きく'); await sleep(300);
  check(/結果/.test(text(w, '#modalRoot')), '写真を押すと大きく見られる');
  await sleep(500);
  check(!!$(w, '#modalRoot .detail-img.pz') && !!$(w, '#modalRoot .pzbar [data-pzb="in"]'), '大きく見る画面にも拡大・回転の操作');
  click(w, $(w, '#modalRoot .pzbar [data-pzb="in"]'), '拡大'); await sleep(100);
  check(text(w, '#modalRoot .pzbar .mz-v') === '125%', '「+」で拡大できる');
  {
    const t1 = text(w, '#modalRoot h2');
    check(!!$(w, '#modalRoot [data-recstep="1"]') && $(w, '#modalRoot [data-recstep="-1"]').disabled, '新しい写真・古い写真へのボタン(いちばん新しいので「新しい写真」は押せない)');
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight' })); await sleep(400);
    check(text(w, '#modalRoot h2') !== t1 && !$(w, '#modalRoot [data-recstep="-1"]').disabled, '→キーで1つ古い写真へ: ' + text(w, '#modalRoot h2'));
  }
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' })); await sleep(100);
  // 設定
  click(w, $(w, '.tab[data-tab="settings"]'), 'tab settings'); await sleep(300);
  check($$(w, '[data-num]').length >= 14, '数値の設定が並ぶ: ' + $$(w, '[data-num]').length);
  check($(w, '[data-num="blinkPhotos"]').value === '6' && $(w, '[data-num="blinkSwaps"]').value === '4' && /点滅を見る写真の枚数/.test(text(w, '#view')) && /点滅とする入れ替わりの回数/.test(text(w, '#view')), '設定タブで点滅の枚数(初め6枚)と入れ替わりの回数(初め4回)を変えられる');
  change(w, $(w, '[data-num="recentAlerts"]'), '3', '最近のアラート3');
  check(/保存していない/.test(text(w, '#dirtyNote')), '変更すると「保存していない」と出る');
  click(w, $(w, '.tab[data-tab="shoot"]'), 'タブ移動(未保存)'); await sleep(200);
  check(/保存していません/.test(text(w, '#dialogRoot')), '未保存で移ろうとすると確かめる');
  click(w, $(w, '#dialogRoot [data-r="0"]'), 'やめる'); await sleep(200);
  click(w, $(w, '[data-act="area-add"]'), 'エリア追加'); await sleep(200);
  check($$(w, '[data-area-name]').length === 4, 'エリアを足せる');
  click(w, $(w, '[data-test="screen"]'), '画面テスト'); await sleep(200);
  check(/テスト/.test(text(w, '#toasts')), '画面の知らせのテスト');
  click(w, $(w, '#saveSettings'), '保存'); await sleep(400);
  check(/保存しました/.test(text(w, '#toasts')), '保存できる');
  click(w, $(w, '.tab[data-tab="shoot"]'), 'shoot'); await sleep(300);
  check($$(w, '.alert-mini').length <= 3, '最近のアラートの件数設定が効く: ' + $$(w, '.alert-mini').length);
  // カメラの編集
  click(w, $(w, '#editCam'), '編集'); await sleep(400);
  check($(w, '#cName'), 'カメラ編集が開く');
  click(w, $(w, '#cTest'), '1枚読む'); await sleep(500);
  check(/読めました/.test(text(w, '#cTestOut')), '1枚読むテスト: ' + text(w, '#cTestOut'));
  check(!$(w, '#cFolder') && !$(w, '#cPick') && !$(w, '#cFmt'), 'フォルダ名・画像の選び方・ファイル名の形式を入れる欄はない');
  check(/何でも構いません/.test(text(w, '#cTestOut')) || /読めました/.test(text(w, '#cTestOut')), 'フォルダは名前を書かずに選ぶと書いてある');
  $(w, '#cName').value = '倉庫 入口(改)';
  click(w, $(w, '#cSave'), '保存'); await sleep(400);
  check(/倉庫 入口\(改\)/.test(text(w, '#camList')), '名前の変更が左の列に出る');
  // 追加と削除
  check(!$(w, '#addCam') && !$(w, '#camFilter'), '左の一覧には絞り込み欄と追加ボタンがない(写真どおり)');
  click(w, $(w, '.tab[data-tab="settings"]'), 'settings'); await sleep(300);
  {
    const fl = $(w, '#setCamFilter');
    check(!!fl, '設定タブのカメラ一覧の上に絞り込み欄がある');
    const rows0 = w.document.querySelectorAll('#setCamRows tr').length;
    fl.value = '改'; fl.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(100);
    const rows1 = w.document.querySelectorAll('#setCamRows tr').length;
    check(rows1 === 1 && /倉庫 入口\(改\)/.test(text(w, '#setCamRows')), '名前で絞り込める(' + rows0 + '→' + rows1 + '行)');
    fl.value = 'zzz'; fl.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(100);
    check(/合うカメラはありません/.test(text(w, '#setCamRows')), '合わないときは、ないと出る');
    fl.value = ''; fl.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(100);
    check(w.document.querySelectorAll('#setCamRows tr').length === rows0, '空にすると全部に戻る');
  }
  click(w, $(w, '#view [data-act="addcam"]'), '設定タブから追加'); await sleep(400);
  change(w, $(w, '#cDemoDir'), 'camera02', 'デモのフォルダを選ぶ'); await sleep(600);
  check(/読めました/.test(text(w, '#cTestOut')) && /camera02/.test(text(w, '#cDirName')), 'フォルダを選ぶとすぐ1枚読む: ' + text(w, '#cTestOut'));
  check(/camera02$/.test($(w, '#cPath').value), 'デモではフォルダを選ぶと写真のフォルダのパスも入る: ' + $(w, '#cPath').value);
  click(w, $(w, '#cSave'), '追加する'); await sleep(400);
  check($$(w, '.cam-item').length === 6, 'カメラを追加できる');
  const added = $(w, '.cam-item.sel');
  added.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 200 })); await sleep(100);
  click(w, $(w, '.ctx [data-c="del"]'), '右クリック削除'); await sleep(200);
  check(/削除しますか/.test(text(w, '#dialogRoot')), '削除前に確かめる');
  click(w, $(w, '#dialogRoot [data-r="1"]'), '削除する'); await sleep(400);
  check($$(w, '.cam-item').length === 5, '削除できる');
  // 定期的な取得が動く(1分ごとのカメラ)
  w.CM.rt.demo_cam1.nextDue = Date.now() - 1;
  await w.CM.tick(); await sleep(800);
  check(w.CM.runtime('demo_cam1').last && w.CM.runtime('demo_cam1').last.file && Date.now() - w.CM.runtime('demo_cam1').last.taken < 70000 && w.CM.runtime('demo_cam1').last.result !== 'fail', '予定の時刻に自動で見に行き、最新の写真が記録されている(増えていなければ何も足さない)');
  return w;
}

async function ledRun() {
  log('== LED検査');
  const w = makeDom('?demo');
  await sleep(1500);
  const leds = w.CM.camera('demo_cam5').leds;
  check(leds.length === 3, 'デモの制御盤に検査枠が3つ');
  // 判定とアラート
  const recs = w.CM.recordsFor('demo_cam5', w.CMUtil.ymd(new Date())).filter((r) => r.leds);
  check(recs.length > 0 && recs.every((r) => r.leds.length === 3), '取得のたびに3つの枠を判定: ' + recs.length + '件');
  const pw = recs.map((r) => r.leds.find((l) => l.name === '電源'));
  check(pw.every((l) => l.on && l.v > l.th), '電源はいつも点灯');
  const ledAlerts = w.CM.alerts.filter((a) => a.type === 'led');
  check(ledAlerts.length > 0, 'LEDの変化のアラートが出る: ' + ledAlerts.length + '件');
  check(ledAlerts.every((a) => /(点灯→消灯|消灯→点灯)/.test(w.CM.alertMessage(a))), '知らせの文に「点灯→消灯」などが入る: ' + (ledAlerts[0] ? w.CM.alertMessage(ledAlerts[0]) : ''));
  check(!w.CM.alerts.some((a) => a.cameraId === 'demo_cam5' && a.type !== 'led'), '制御盤カメラはLED以外の知らせを出さない');
  // 定期撮影タブ: 写真の上の枠と横の一覧
  click(w, $(w, '.cam-item[data-cam="demo_cam5"]'), 'カメラ5'); await sleep(200);
  click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(500);
  check($$(w, '#view .main-row .area-side .area-tbl tbody tr').length === 3, '定期撮影の写真の横に、監視範囲の確認と同じ一覧(3つ)');
  check(/露出/.test(text(w, '#view .area-tbl thead')) && /しきい値/.test(text(w, '#view .area-tbl thead')), '一覧の列は確認の画面と同じ(名前・露出・明るさ・しきい値)');
  {
    const row = $(w, '#view .area-tbl tr[data-lid]');
    w.CMUI.zoom = { s: 1, tx: 12345, ty: 12345 };
    click(w, row, '一覧の行'); await sleep(50);
    check(w.CMUI.zoom.tx !== 12345 || w.CMUI.zoom.ty !== 12345, '一覧の行を押すと、写真のその場所へ移動する(写真の拡大の位置が変わる)');
    check(row.classList.contains('sel'), '押した行に印が付く');
    check($$(w, '.mainimg .ovl').every((o) => o.classList.contains('nodraw')), '定期撮影の写真の上には何も見せない(枠の層は見えない)');
    click(w, $(w, '.main-bar [data-mz="reset"]'), '全体'); await sleep(50);
  }
  // 一覧の行を押すと、その監視範囲が写真の真ん中に来る(左上ではない)。jsdom は大きさを持たないので、箱と写真の大きさを決めて確かめる
  {
    const size = { W: 1600, H: 900, NW: 1600, NH: 900 };
    const P = w.HTMLElement.prototype, IP = w.HTMLImageElement.prototype;
    const saved = ['naturalWidth', 'naturalHeight', 'complete'].map((k) => [k, Object.getOwnPropertyDescriptor(IP, k)]);
    const isBox = (el) => el.classList && (el.classList.contains('mainimg') || !!(el.dataset && el.dataset.file && el.parentElement && el.parentElement.classList.contains('mainimg')));
    Object.defineProperty(P, 'clientWidth', { configurable: true, get() { return isBox(this) ? size.W : 0; } });
    Object.defineProperty(P, 'clientHeight', { configurable: true, get() { return isBox(this) ? size.H : 0; } });
    Object.defineProperty(IP, 'naturalWidth', { configurable: true, get() { return size.NW; } });
    Object.defineProperty(IP, 'naturalHeight', { configurable: true, get() { return size.NH; } });
    Object.defineProperty(IP, 'complete', { configurable: true, get() { return true; } });
    const want = (l, deg) => {
      const W = size.W, H = size.H, ir = size.NW / size.NH;
      let iw = W, ih = H, ix = 0, iy = 0;
      if (ir < W / H) { iw = H * ir; ix = (W - iw) / 2; } else { ih = W / ir; iy = (H - ih) / 2; }
      let cx = ix + (l.rect.x + l.rect.w / 2) * iw, cy = iy + (l.rect.y + l.rect.h / 2) * ih, bw = l.rect.w * iw, bh = l.rect.h * ih;
      if (deg) {
        const k = deg % 180 ? Math.min(W / H, H / W) : 1, a = deg * Math.PI / 180, dx = cx - W / 2, dy = cy - H / 2;
        cx = W / 2 + k * (dx * Math.cos(a) - dy * Math.sin(a)); cy = H / 2 + k * (dx * Math.sin(a) + dy * Math.cos(a));
        if (deg % 180) { const t = bw; bw = bh; bh = t; }
        bw *= k; bh *= k;
      }
      const sc = Math.min(40, Math.max(1, Math.min(W / (bw * 4), H / (bh * 4))));
      let tx = Math.min(0, Math.max(W * (1 - sc), W / 2 - cx * sc)), ty = Math.min(0, Math.max(H * (1 - sc), H / 2 - cy * sc));
      if (sc === 1) { tx = 0; ty = 0; }
      return { s: sc, tx, ty, cx, cy };
    };
    const z = () => w.CMUI.zoom;
    const near = (e) => Math.abs(z().s - e.s) < 1e-6 && Math.abs(z().tx - e.tx) < 0.5 && Math.abs(z().ty - e.ty) < 0.5;
    const inBox = (e) => { const sx = z().tx + e.cx * z().s, sy = z().ty + e.cy * z().s; return sx >= 0 && sx <= size.W && sy >= 0 && sy <= size.H; };
    const centred = (e) => Math.abs(z().tx + e.cx * z().s - size.W / 2) < 1 && Math.abs(z().ty + e.cy * z().s - size.H / 2) < 1;
    const leds5 = w.CM.camera('demo_cam5').leds;
    const ledOf = (row) => leds5.find((x) => x.id === row.dataset.lid);
    const resetZ = async () => { click(w, $(w, '.main-bar [data-mz="reset"]'), '全体'); await sleep(30); };
    const boxes = $$(w, '.mainimg .led-box');
    check(boxes.length === 3 && boxes.every((b) => /left:\s*[\d.]+%/.test(b.getAttribute('style') || '') && (b.dataset.r || '').split(',').length === 4),
      '監視範囲の枠に位置と大きさが入る(前は書き方の誤りで位置が空になり、左上に寄っていた): ' + (boxes[0] ? boxes[0].getAttribute('style') : ''));
    const seen = [];
    for (const row of $$(w, '#view .area-tbl tr[data-lid]')) {
      await resetZ();
      click(w, row, '一覧の行 ' + row.dataset.lid); await sleep(30);
      const e = want(ledOf(row), 0);
      check(z().s > 1 && near(e) && inBox(e), '「' + ledOf(row).name + '」を押すと、その範囲が写真の中に大きく出る: 倍率' + z().s.toFixed(2) + ' 位置' + Math.round(z().tx) + ',' + Math.round(z().ty) + '(期待 ' + Math.round(e.tx) + ',' + Math.round(e.ty) + ')');
      if (e.tx < 0 && e.tx > size.W * (1 - e.s) && e.ty < 0 && e.ty > size.H * (1 - e.s)) check(centred(e), '「' + ledOf(row).name + '」は写真の真ん中に来る');
      seen.push(Math.round(z().tx) + ',' + Math.round(z().ty));
    }
    check(new Set(seen).size === seen.length, '範囲ごとに違う場所へ行く: ' + seen.join(' / '));
    check($(w, '.shoot .mainimg').classList.contains('pxl'), '大きく拡大したら、取得した写真の画素をぼかさずそのまま見せる');
    await resetZ();
    check(!$(w, '.shoot .mainimg').classList.contains('pxl'), '拡大していないときは普通に見せる');
    {
      const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'css', 'app.css'), 'utf8');
      check(!/\.mainimg > \[data-file\] \{ will-change/.test(css) && !/\.detail-img\.pz > \[data-file\] \{ will-change/.test(css) && /\.panning > \[data-file\] \{ will-change/.test(css),
        '拡大した写真を前の絵の引き伸ばしにしない(動かしている間だけ軽くする)');
      const clips = w._clips || [];
      check(clips.length > 0 && clips.every((c) => c.sw === c.cw && c.sh === c.ch), '監視範囲は取得した写真の画素をそのまま切り出して測る(縮めない): ' + clips.length + '回');
    }
    // 写真の縦横比が箱と違う(左右に余白)ときも、その範囲へ行く
    const row0 = $(w, '#view .area-tbl tr[data-lid]');
    size.NW = 1000; size.NH = 1000;
    await resetZ(); click(w, row0, '一覧の行(正方形の写真)'); await sleep(30);
    { const e = want(ledOf(row0), 0); check(near(e) && inBox(e), '縦横比の違う写真でも、その範囲へ行く: ' + Math.round(z().tx) + ',' + Math.round(z().ty) + '(期待 ' + Math.round(e.tx) + ',' + Math.round(e.ty) + ')'); }
    size.NW = 1600; size.NH = 900;
    // 回してから押す / 押してから回す
    await resetZ();
    click(w, $(w, '.main-bar [data-mz="rr"]'), '右に回す'); await sleep(30);
    click(w, row0, '一覧の行(回した写真)'); await sleep(30);
    { const e = want(ledOf(row0), 90); check(w.CMUI.rot.deg === 90 && near(e) && inBox(e), '回した写真でも、押した範囲が真ん中に来る: ' + Math.round(z().tx) + ',' + Math.round(z().ty) + '(期待 ' + Math.round(e.tx) + ',' + Math.round(e.ty) + ')'); }
    click(w, $(w, '.main-bar [data-mz="rr"]'), 'もう一度回す'); await sleep(30);
    { const e = want(ledOf(row0), 180); check(w.CMUI.rot.deg === 180 && near(e), '範囲を選んだまま回すと、回した後もその範囲が真ん中に来る: ' + Math.round(z().tx) + ',' + Math.round(z().ty) + '(期待 ' + Math.round(e.tx) + ',' + Math.round(e.ty) + ')'); }
    // 写真が替わっても(大きさが違っても)同じ範囲を出し直す
    await resetZ();
    click(w, row0, '一覧の行'); await sleep(30);
    const navR = $(w, '.shoot .nav.r');
    if (navR && !navR.disabled) {
      size.NW = 1280; size.NH = 1024;
      const oldPic = $(w, '.mainimg > [data-file]');
      click(w, navR, '1つ古い写真'); await sleep(400);
      const newPic = $(w, '.mainimg > [data-file]');
      const e = want(ledOf(row0), 0);
      check(newPic !== oldPic && near(e) && inBox(e), '写真を替えても(大きさが違っても)、選んだ範囲が真ん中のまま: ' + Math.round(z().tx) + ',' + Math.round(z().ty) + '(期待 ' + Math.round(e.tx) + ',' + Math.round(e.ty) + ')');
      // 自分で拡大を動かしたら、次の写真では合わせ直さない
      click(w, $(w, '.main-bar [data-mz="in"]'), '拡大'); await sleep(30);
      const moved = Object.assign({}, z());
      const navL = $(w, '.shoot .nav.l');
      click(w, navL, '1つ新しい写真'); await sleep(400);
      check(!w.CMUI.areaSelLid && Math.abs(z().s - moved.s) < 1e-6, '自分で拡大を動かした後は、写真を替えても勝手に動かさない');
      size.NW = 1600; size.NH = 900;
    } else check(false, '古い写真へ移るボタンが押せない');
    // 5秒ごとの読み直し(描き直し)でも、選んだ範囲のまま
    await resetZ();
    const row1 = $(w, '#view .area-tbl tr[data-lid="' + row0.dataset.lid + '"]');
    click(w, row1, '一覧の行'); await sleep(30);
    { const before = Object.assign({}, z()); await w.CMUI.render(); await sleep(300); check(before.s > 1 && near(before) && w.CMUI.areaSelLid === row0.dataset.lid, '画面を描き直しても、選んだ範囲の拡大のまま: ' + JSON.stringify(before) + ' → ' + JSON.stringify(z()) + ' ' + w.CMUI.areaSelLid); }
    await resetZ();
    delete P.clientWidth; delete P.clientHeight;
    for (const [k, d] of saved) { if (d) Object.defineProperty(IP, k, d); else delete IP[k]; }
  }
  click(w, $(w, '.shoot .stamp'), '日時を押す'); await sleep(300);
  check($$(w, '.modal .led-list tbody tr').length === 3, '日時を押すと、3つの枠の一覧が出る');
  check($$(w, '.modal .ovl').length > 0 && $$(w, '.modal .ovl').every((o) => o.classList.contains('nodraw')), '記録の詳しい画面の写真にも何も描かない');
  click(w, $(w, '.modal [data-close]'), '閉じる'); await sleep(200);
  check($$(w, '.mainimg .led-box').length === 3, '写真の上に枠が3つ重なる');
  check($$(w, '.mainimg > [data-file] .led-box').length === 3, '監視範囲の枠は写真と同じ箱に入る(拡大しても位置がそろう)');
  {
    const today = w.CM.recordsFor('demo_cam5', w.CMUtil.ymd(new Date())).filter((r) => r.result !== 'fail');
    const saved = today.map((r) => r.leds);
    today.forEach((r) => { delete r.leds; delete r.ledChanges; });
    w.CM.emit('change'); await sleep(400);
    check($$(w, '.mainimg .led-box').length === 3, '判定していない写真でも、定期撮影の写真に監視範囲の枠が出る');
    today.forEach((r, i) => { r.leds = saved[i]; });
    w.CM.emit('change'); await sleep(300);
  }
  check($$(w, '.mainimg .led-box.on').length >= 1, '点灯の枠は色が変わる');
  check($$(w, '.mainimg .led-box.on').some((b) => /電源 明るさ \d+ 点灯/.test(b.title)), '枠にマウスを乗せると名前と明るさが出る(写真の上に文字は出さない)');
  // アラートの詳細
  click(w, $(w, '.tab[data-tab="alert"]'), 'tab alert'); await sleep(400);
  const row = $$(w, '[data-alertrow]').find((r) => ledAlerts.some((a) => a.id === r.dataset.alertrow));
  click(w, row, 'LEDのアラート'); await sleep(400);
  {
    // 一括更新(実行前に確かめる)
    change(w, $(w, 'select[data-af="type"]'), 'led', '種類で絞る'); await sleep(300);
    const all = $$(w, '[data-alertrow]').map((r) => r.dataset.alertrow);
    check(!!$(w, '#alertBulk') && all.length > 1, 'アラートタブに「一括更新」ボタンがある');
    check($(w, '#alertBulk').disabled && $$(w, '[data-apick]').length === all.length, '一覧の行にチェックがあり、選ぶまで一括更新は押せない');
    const sel0 = w.CMUI.alertSel;
    const allBox = $(w, '#alertPickAll'); allBox.checked = true; allBox.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(200);
    check($$(w, '[data-apick]').every((c) => c.checked) && /\(/.test(text(w, '#alertBulk')) && text(w, '#alertBulk').includes('(' + all.length + ')'), '見出しのチェックで表示中をすべて選ぶ: ' + text(w, '#alertBulk'));
    const one = $(w, '[data-apick="' + all[0] + '"]'); one.checked = false; one.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(200);
    check(w.CMUI.alertSel === sel0, 'チェックを押しても行は開かない');
    const shown = all.slice(1);
    check(text(w, '#alertBulk').includes('(' + shown.length + ')') && !$(w, '#alertPickAll').checked, '1件外すと数が減る');
    click(w, $(w, '#alertBulk'), '一括更新'); await sleep(200);
    check(!w.CM.pc && /アラートの一括更新/.test(text(w, '#dialogRoot')) && $(w, '#pcAsk') && !$(w, '#bkRun'), 'PC名がまだなら、一括更新の前にPC名を聞く');
    $(w, '#pcAsk').value = '検証PC';
    w.document.getElementById('pcAsk').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await sleep(300);
    check(w.CM.pc === '検証PC' && !!$(w, '#bkRun'), 'PC名を設定すると(Enterでも)一括更新の画面へ進む');
    check(/アラートの一括更新/.test(text(w, '.modal')) && text(w, '#bkAll') === String(shown.length), '一括更新の画面に対象の件数が出る: ' + text(w, '#bkAll'));
    const last = w.CM.settings.stages[w.CM.settings.stages.length - 1];
    check($(w, '#bkStage').value === last.id, 'ふだんは最後の段階が選ばれている');
    const firstHist = w.CM.alerts.find((a) => a.id === all[0]).history.length;
    const before = shown.filter((id) => w.CM.alerts.find((a) => a.id === id).stageId !== last.id).length;
    check(new RegExp('変わるのは ' + before + ' 件').test(text(w, '#bkCount')), '変わる件数が出る: ' + text(w, '#bkCount'));
    $(w, '#bkUser').value = '';
    click(w, $(w, '#bkRun'), '名前なしで更新'); await sleep(200);
    check(/対応した人の名前を入れてください/.test(text(w, '#dialogRoot')), '名前がないと先に進まない');
    click(w, $(w, '#dialogRoot [data-r="1"]'), 'OK'); await sleep(100);
    $(w, '#bkUser').value = '検証者';
    click(w, $(w, '#bkRun'), 'まとめて更新する'); await sleep(200);
    check(new RegExp('選んだ ' + before + ' 件のアラートの対応状況を「' + last.name + '」にします').test(text(w, '#dialogRoot')), '実行の前に選んだ件数と状態を確かめる');
    click(w, $(w, '#dialogRoot [data-r="0"]'), 'やめる'); await sleep(200);
    check(shown.filter((id) => w.CM.alerts.find((a) => a.id === id).stageId !== last.id).length === before, '確かめる画面でやめると何も変わらない');
    click(w, $(w, '#bkRun'), 'まとめて更新する'); await sleep(200);
    const histLen = w.CM.alerts.find((a) => a.id === shown[0]).history.length;
    click(w, $(w, '#dialogRoot [data-r="1"]'), '更新する'); await sleep(500);
    check(shown.every((id) => w.CM.alerts.find((a) => a.id === id).stageId === last.id), '選んだアラートがまとめて変わる');
    check(w.CM.alerts.find((a) => a.id === all[0]).history.length === firstHist, '選んでいないアラートは変わらない');
    check(w.CMUI.alertPick.size === 0, '更新すると選択は外れる');
    const h = w.CM.alerts.find((a) => a.id === shown[0]).history;
    check(h[h.length - 1].stageId === last.id && h[h.length - 1].pc, '履歴に名前とPC名つきで残る');
    check(!$(w, '.modal'), '更新すると画面が閉じる');
    change(w, $(w, 'select[data-af="type"]'), '', '絞り込みを戻す'); await sleep(300);
    void histLen;
  }
  check($$(w, '#alertDetail .led-list tbody tr').length === 3, 'アラートの詳細にも枠の一覧');
  check($$(w, '#alertDetail tr.chg').length >= 1, '変わった枠に印が付く');
  // アラートの写真は定期撮影と同じ見せ方(決まった枠の写真+横の監視範囲の一覧)。写真の上には枠も文字も何も出さない
  {
    check(!!$(w, '#alertDetail .al-photo .al-pcol .detail-img.pz') && !!$(w, '#alertDetail .al-photo > .area-side table.area-tbl'), 'アラートの写真の横に、定期撮影と同じ監視範囲の一覧');
    check(!!$(w, '#alertDetail .al-pcol .pzbar [data-pzb="rr"]'), 'アラートの写真にも拡大・回転の帯');
    const ovl = $(w, '#alertDetail .ovl');
    check(ovl && ovl.classList.contains('nodraw') && ovl.getAttribute('aria-hidden') === 'true' && $(w, '#alertDetail [data-file][data-nodraw]'), 'アラートの写真の上には枠も文字も何も出さない(定期撮影と同じ)');
    const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'css', 'app.css'), 'utf8');
    check(/\.ovl\.nodraw, \.ovl\.nodraw \* \{ visibility: hidden !important;/.test(css) && /\.al-photo \{[^}]*height: clamp\(/.test(css), '描かない枠は見えない、写真の枠は決まった高さ');
    // 一覧の行を押すと、枠は描かずにその場所へ拡大する(jsdom は大きさを持たないので決める)
    const P = w.HTMLElement.prototype, IP = w.HTMLImageElement.prototype;
    const inDetail = (el) => !!(el.closest && el.closest('#alertDetail .detail-img'));
    Object.defineProperty(P, 'clientWidth', { configurable: true, get() { return inDetail(this) ? 800 : 0; } });
    Object.defineProperty(P, 'clientHeight', { configurable: true, get() { return inDetail(this) ? 450 : 0; } });
    Object.defineProperty(IP, 'naturalWidth', { configurable: true, get() { return 1600; } });
    Object.defineProperty(IP, 'naturalHeight', { configurable: true, get() { return 900; } });
    const holder = $(w, '#alertDetail .detail-img');
    const arow = $(w, '#alertDetail table.area-tbl tr[data-lid]');
    click(w, arow, 'アラートの監視範囲の行'); await sleep(50);
    const st = w.CMUI.pzState(holder);
    check(arow.classList.contains('sel') && st.s > 1 && ovl.classList.contains('nodraw'), 'アラートの一覧の行を押すと、枠は描かずにその監視範囲へ拡大する: ' + st.s.toFixed(2) + '倍');
    for (const [o, k] of [[P, 'clientWidth'], [P, 'clientHeight'], [IP, 'naturalWidth'], [IP, 'naturalHeight']]) Reflect.deleteProperty(o, k);
    click(w, $(w, '#alertDetail .pzbar [data-pzb="reset"]'), '全体'); await sleep(50);
  }
  // アラートの写真を、同じカメラの1枚前の写真と見比べる
  {
    const btn = $(w, '#alertDetail #alertCompare');
    const al = w.CM.alerts.find((a) => a.id === w.CMUI.alertSel);
    check(!!btn && /前の1枚と見比べる/.test(btn.textContent) && btn.dataset.id === al.id, 'アラートの写真に「前の1枚と見比べる」ボタン');
    click(w, btn, '前の1枚と見比べる'); await sleep(800);
    const files = $$(w, '.compare .detail-img > [data-file]').map((x) => x.dataset.file);
    check(files.length === 2 && files[1] === al.file && files[0] && files[0] !== al.file, '左に1枚前、右にアラートの写真: ' + files.join(' / '));
    const cam = w.CM.camera(al.cameraId);
    const prev = await w.CM.recordBefore(cam, al.at);
    check(prev && prev.file === files[0] && prev.taken < al.at && prev.cameraId === al.cameraId, '左は同じカメラのすぐ前の写真');
    await sleep(1200);
    check(/違う所が \d+ か所|目立った違いはありませんでした/.test(text(w, '#cmpInfo')), 'アラートからの見比べでも違う所の数を知らせる');
    check($$(w, '.compare .ovl').every((o) => o.classList.contains('nodraw')), 'アラートからの見比べでも写真の上には何も描かない');
    check(w.CM.alerts.find((a) => a.id === al.id).history.length === al.history.length, '見比べてもアラートは変わらない');
    click(w, $(w, '#modalRoot [data-close]'), '閉じる'); await sleep(200);
    check(!$(w, '.compare') && !!$(w, '#alertDetail #alertCompare'), '閉じるとアラートの画面に戻る');
    // 前の写真がないときは知らせるだけ
    const first = w.CM.alerts.filter((a) => a.cameraId === al.cameraId && a.file).sort((a, b) => a.at - b.at)[0];
    const fake = { id: 'al-test-first', cameraId: al.cameraId, file: al.file, at: 1, recordId: 'none', recordDay: '1970-01-01', history: [], type: al.type, stageId: al.stageId };
    w.CM.alerts.push(fake);
    void first;
    const p = w.CMUI.alertCompare('al-test-first'); await sleep(300);
    check(/前の写真の記録がない/.test(text(w, '#dialogRoot')) && !$(w, '.compare'), '前の写真がないときは、見比べられないと知らせる');
    click(w, $(w, '#dialogRoot [data-r="0"], #dialogRoot button'), 'OK'); await p; await sleep(100);
    w.CM.alerts.splice(w.CM.alerts.indexOf(fake), 1);
  }
  // アラートの一覧は上が古く下が新しい。ふだんは一番下(最新)を見せ、自分で上へ動かしたらその場所を保つ
  {
    const P = w.HTMLElement.prototype;
    const isList = (el) => el.id === 'alertList';
    const H = { full: 1000, view: 300 };
    Object.defineProperty(P, 'scrollHeight', { configurable: true, get() { return isList(this) ? H.full : 0; } });
    Object.defineProperty(P, 'clientHeight', { configurable: true, get() { return isList(this) ? H.view : 0; } });
    Object.defineProperty(P, 'scrollTop', { configurable: true, get() { return this._st || 0; }, set(v) { this._st = Math.max(0, Math.min(v, isList(this) ? H.full - H.view : 0)); } });
    try {
      click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
      click(w, $(w, '.tab[data-tab="alert"]'), 'tab alert'); await sleep(400);
      const ts = $$(w, '[data-alertrow]').map((r) => w.CM.alerts.find((a) => a.id === r.dataset.alertrow).at);
      check(ts.length > 1 && ts.every((t, i) => i === 0 || ts[i - 1] <= t), 'アラートの一覧は上が古く、下が新しい');
      check($(w, '#alertList').scrollTop === 700, 'アラートタブを開くと、一覧は一番下(最新)にある: ' + $(w, '#alertList').scrollTop);
      await w.CMUI.render(); await sleep(200);
      check($(w, '#alertList').scrollTop === 700, '描き直しても一番下のまま');
      H.full = 1200; await w.CMUI.render(); await sleep(200);
      check($(w, '#alertList').scrollTop === 900, 'アラートが増えても一番下に付いていく');
      const lst = $(w, '#alertList'); lst.scrollTop = 120; lst.dispatchEvent(new w.Event('scroll')); await sleep(20);
      await w.CMUI.render(); await sleep(200);
      check($(w, '#alertList').scrollTop === 120, '自分で上へ動かしたら、描き直してもその場所を保つ');
      const l2 = $(w, '#alertList'); l2.scrollTop = 5000; l2.dispatchEvent(new w.Event('scroll')); await sleep(20);
      await w.CMUI.render(); await sleep(200);
      check($(w, '#alertList').scrollTop === 900, '一番下へ戻すと、また付いていく');
      click(w, $(w, '[data-alertrow]'), 'いちばん上(古い)の行'); await sleep(400);
      check($(w, '#alertList').scrollTop === 900 && $(w, '[data-alertrow].sel'), '行を選んでも一覧の位置は動かない');
    } finally {
      delete P.scrollHeight; delete P.clientHeight; delete P.scrollTop;
    }
  }
  // カメラの編集: 枠を描く
  click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
  click(w, $(w, '#editCam'), '編集'); await sleep(400);
  check($(w, 'input[data-al="led"]') && $(w, 'input[data-al="led"]').checked, '「監視範囲の点灯・消灯」のアラートが選べる');
  check($$(w, '#ledTable tbody tr').length === 3, '編集画面に枠が3つ並ぶ');
  check(!/LED検査枠/.test(text(w, '.modal')) && /監視範囲/.test(text(w, '.modal')), '編集画面の言葉は「監視範囲」');
  check($(w, '#cLedEdit') && $(w, '#cLedEdit').textContent.trim() === '確認', 'ボタンの名前は「確認」');
  check(!$(w, '#cSampleTake') && !/サンプル/.test(text(w, '.modal')), '「今の写真をサンプルにする」はない(サンプルの仕組みはやめた)');
  check(/定期撮影で表示中の写真/.test(text(w, '#cPhotoInfo')), '定期撮影で表示中の写真で確かめる: ' + text(w, '#cPhotoInfo'));
  click(w, $(w, '#cLedEdit'), '確認'); await sleep(500);
  const fe = $(w, '.fe-root');
  check(!!fe, '監視範囲を描く大きな画面が開く');
  if (fe) {
    const dbg = fe.feDebug;
    check($$(w, '.fe-tbl tbody tr').length === 3, '大きな画面に監視範囲が3つ並ぶ');
    check(/写真 640 × 480 画素/.test(text(w, '.fe-info')), '写真の大きさが画素で出る: ' + text(w, '.fe-info'));
    const cv = $(w, '.fe-root canvas');
    click(w, $(w, '[data-fe="fit"]'), '全体'); await sleep(50);
    const z0 = dbg.scale;
    click(w, $(w, '[data-fe="in"]'), '拡大'); await sleep(50);
    check(dbg.scale > z0, '拡大ボタンで大きくなる: ' + z0 + '→' + dbg.scale);
    cv.onwheel({ deltaY: 100, clientX: 400, clientY: 250, preventDefault() {} });
    cv.onwheel({ deltaY: 100, clientX: 400, clientY: 250, preventDefault() {} });
    check(dbg.scale < z0, 'ホイールで縮小できる');
    for (let i = 0; i < 20; i++) cv.onwheel({ deltaY: -100, clientX: 400, clientY: 250, preventDefault() {} });
    check(dbg.scale >= 30, 'ホイールで数画素が見えるまで拡大できる: ' + Math.round(dbg.scale * 100) + '%');
    click(w, $(w, '[data-fe="fit"]'), '全体'); await sleep(50);
    check(Math.abs(dbg.scale - z0) < 0.001, '「全体」で元に戻る');
    // 空いた所をドラッグして描く(全体表示で 1画素 = 1、写真の左上は (80, 10))
    cv.onpointerdown({ clientX: 100, clientY: 30, pointerId: 1, button: 0 });
    cv.onpointermove({ clientX: 120, clientY: 45 });
    cv.onpointerup({ clientX: 120, clientY: 45 });
    await sleep(50);
    check($$(w, '.fe-tbl tbody tr').length === 4, 'ドラッグで監視範囲が1つ増える');
    const nf = dbg.frames()[3];
    check(nf && nf.name === '監視範囲1', '新しい名前は 監視範囲1');
    check(nf && Math.round(nf.rect.x * 640) === 20 && Math.round(nf.rect.w * 640) === 20 && Math.round(nf.rect.h * 480) === 15, '画素の境目にそろう(20, 20, 20×15)');
    check(/幅 20 × 高さ 15/.test(text(w, '.fe-info')), '選んだ範囲の位置と大きさが画素で出る');
    const key = (k, o) => w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true }, o || {})));
    key('ArrowRight'); key('ArrowRight', { shiftKey: true });
    check(Math.round(dbg.frames()[3].rect.x * 640) === 31, '矢印キーで1画素ずつ、Shiftで10画素動く');
    key('ArrowDown', { ctrlKey: true });
    check(Math.round(dbg.frames()[3].rect.h * 480) === 16, 'Ctrl+矢印で大きさが変わる');
    // 枠をドラッグして動かす
    cv.onpointerdown({ clientX: 80 + 35, clientY: 10 + 28, pointerId: 1, button: 0 });
    cv.onpointermove({ clientX: 80 + 40, clientY: 10 + 30 });
    cv.onpointerup({ clientX: 80 + 40, clientY: 10 + 30 });
    check(Math.round(dbg.frames()[3].rect.x * 640) === 36 && Math.round(dbg.frames()[3].rect.y * 480) === 22, '範囲をドラッグで動かせる');
    // 角の四角で大きさを変える(右下の角は 36+20, 22+16)
    cv.onpointerdown({ clientX: 80 + 56, clientY: 10 + 38, pointerId: 1, button: 0 });
    cv.onpointermove({ clientX: 80 + 60, clientY: 10 + 40 });
    cv.onpointerup({ clientX: 80 + 60, clientY: 10 + 40 });
    check(Math.round(dbg.frames()[3].rect.w * 640) === 24 && Math.round(dbg.frames()[3].rect.h * 480) === 18, '角をドラッグで大きさを変えられる');
    // Esc では下のカメラ編集画面を閉じない
    key('Escape'); await sleep(50);
    check(/捨てて閉じますか/.test(text(w, '#dialogRoot')) && !!$(w, '.fe-root') && !!$(w, '#cSave'), '描いたあとEscを押すと、捨てるか確かめる(下の編集画面は閉じない)');
    key('Escape'); await sleep(50);
    check(!text(w, '#dialogRoot') && !!$(w, '.fe-root') && !!$(w, '#cSave') && dbg.frames().length === 4, '確かめる画面でもう一度Escを押すと、描き続けられる');
    click(w, $(w, '[data-fe="cancel"]'), 'やめる'); await sleep(50);
    click(w, $(w, '#dialogRoot [data-r="0"]'), '描き続ける'); await sleep(50);
    check(!!$(w, '.fe-root') && dbg.frames().length === 4, '「描き続ける」で大きな画面に戻る');
    // 手のひらで写真を動かす
    click(w, $(w, '[data-fe-tool="pan"]'), '手のひら');
    const before = dbg.frames()[3].rect.x;
    cv.onpointerdown({ clientX: 300, clientY: 200, pointerId: 1, button: 0 });
    cv.onpointermove({ clientX: 340, clientY: 220 });
    cv.onpointerup({ clientX: 340, clientY: 220 });
    check(dbg.frames()[3].rect.x === before && dbg.frames().length === 4, '手のひらでは範囲は変わらない');
    click(w, $(w, '[data-fe-tool="draw"]'), '描く');
    dbg.paint();
    click(w, $(w, '[data-fe="ok"]'), '決定'); await sleep(400);
  }
  check(!$(w, '.fe-root'), '決定で大きな画面が閉じる');
  check($$(w, '#ledTable tbody tr').length === 4, '描いた監視範囲が編集画面に入る');
  check($$(w, '#ledTable [data-led-name]').some((el) => el.value === '監視範囲1'), '編集画面にも 監視範囲1');
  check(!/写真を出すと出ます/.test(text(w, '#ledTable')), 'いまの明るさが出る');
  check($$(w, '#ledPrev .led-box').length === 4, '写真の見本に監視範囲が重なる');
  // やめると変えない
  click(w, $(w, '#cLedEdit'), 'もう一度開く'); await sleep(500);
  check(!$(w, '[data-fe="sel"]') && !$(w, '[data-fe="del"]') && !$(w, '[data-fe-del="0"]'), '「選んだ監視範囲へ」「選んだ監視範囲を消す」と行の削除ボタンはない');
  check(!/位置と大きさ/.test(text(w, '.fe-tbl thead')), '監視範囲一覧に「位置と大きさ(画素)」の列はない');
  check(/アラーム/.test(text(w, '.fe-tbl thead')) && $$(w, '.fe-tbl select[data-fe-way]').length === $$(w, '.fe-tbl tbody tr').length, '監視範囲の確認の画面でも、範囲ごとにアラームの変わり方を選べる');
  check(!$(w, '.fe-tbl input[type="checkbox"]') && $(w, '.fe-tbl select[data-fe-way]').options.length === 7 && Array.from($(w, '.fe-tbl select[data-fe-way]').options).map((o) => o.textContent).join('/') === '両方(消灯→点灯・点灯→消灯)/点灯→消灯/消灯→点灯/点灯→点滅/消灯→点滅/点滅→点灯/点滅→消灯', '監視範囲の確認の画面のアラームも7つから1つ選ぶ(点滅・終わりもの印はない)');
  rightClick(w, $(w, 'tr[data-fe-row="0"]'), '一覧の1行目'); await sleep(50);
  check(/大きく出す/.test(text(w, '#ctxRoot')) && /を消す/.test(text(w, '#ctxRoot')), '一覧を右クリックすると「大きく出す」「消す」が出る');
  ctxPick(w, /を消す/, '消す'); await sleep(50);
  check($(w, '.fe-root').feDebug.frames().length === 3, '右クリックで消せる');
  click(w, $(w, '[data-fe="cancel"]'), 'やめる'); await sleep(200);
  check(/捨てて閉じますか/.test(text(w, '#dialogRoot')), '変えてからやめると確かめる');
  click(w, $(w, '#dialogRoot [data-r="1"]'), '捨てて閉じる'); await sleep(200);
  check(!$(w, '.fe-root') && $$(w, '#ledTable tbody tr').length === 4, 'やめると元のまま');
  {
    const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'css', 'app.css'), 'utf8');
    const zFe = +(/\.fe-root \{[^}]*z-index: (\d+)/.exec(css) || [])[1];
    const zTop = +(/\.modal-back\.top \{ z-index: (\d+)/.exec(css) || [])[1];
    const zModal = +(/\.modal-back \{[^}]*z-index: (\d+)/.exec(css) || [])[1];
    check(zModal < zFe && zFe < zTop, '確かめる画面が大きな画面より手前に出る(重なり ' + zModal + ' < ' + zFe + ' < ' + zTop + ')');
  }
  click(w, $(w, '#cLedEdit'), '開く'); await sleep(500);
  click(w, $(w, '[data-fe="cancel"]'), '何も変えずにやめる'); await sleep(100);
  check(!$(w, '.fe-root') && !text(w, '#dialogRoot') && !!$(w, '#cSave'), '何も変えていなければ、やめるですぐ閉じる');
  click(w, $(w, '#cLedEdit'), '開く'); await sleep(500);
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(100);
  check(!$(w, '.fe-root') && !!$(w, '#cSave'), '何も変えていなければ、Escで大きな画面だけ閉じる');
  // 選んで消す・元に戻す
  click(w, $(w, '#cLedEdit'), 'もう一度開く'); await sleep(500);
  {
    const fe2 = $(w, '.fe-root');
    const dbg = fe2.feDebug;
    check(dbg.frames().length === 4 && dbg.sel === 3, '最後の監視範囲が選ばれて開く');
    dbg.paint();
    check($(w, '[data-fe="undo"]').disabled, '元に戻すはまだ使えない');
    rightClick(w, $(w, 'tr[data-fe-row="1"]'), '一覧の2行目'); await sleep(50);
    ctxPick(w, /大きく出す/, '大きく出す'); await sleep(50);
    check(dbg.sel === 1, '右クリックの「大きく出す」でその監視範囲が選ばれる');
    rightClick(w, $(w, 'tr[data-fe-row="3"]'), '一覧の4行目'); await sleep(50);
    ctxPick(w, /を消す/, '消す'); await sleep(50);
    check(dbg.frames().length === 3, '右クリックの「消す」で消える');
    dbg.paint();
    check(!$(w, '[data-fe="undo"]').disabled, '消したあと元に戻すが使える');
    click(w, $(w, '[data-fe="undo"]'), '元に戻す'); await sleep(50);
    check(dbg.frames().length === 4 && dbg.frames()[3].name === '監視範囲1', '元に戻すで戻る');
    w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    check(dbg.frames().length === 3, 'Deleteキーでも消える');
    w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    check(dbg.frames().length === 4, 'Ctrl+Zで戻る');
    click(w, $(w, '[data-fe="cancel"]'), 'やめる'); await sleep(200);
    if ($(w, '#dialogRoot [data-r="1"]')) { click(w, $(w, '#dialogRoot [data-r="1"]'), '捨てて閉じる'); await sleep(200); }
  }
  click(w, $(w, '#cCancel'), 'やめる'); await sleep(200);
  click(w, $(w, '#editCam'), '編集を開き直す'); await sleep(800);
  check(/定期撮影で表示中の写真/.test(text(w, '#cPhotoInfo')) && $$(w, '#ledPrev .led-box').length === 3, '開き直すと表示中の写真と監視範囲が自動で出る');
  check(!/写真を出すと出ます/.test(text(w, '#ledTable')), '2回目も明るさが自動で出る');
  check(!$(w, '#cFailCount') && !$(w, '[data-al="fail"]') && !/取得失敗/.test(text(w, '#dialogRoot')), 'カメラの編集に「取得失敗」と回数の欄はない');
  // 消したり足したりのテストを続けるため、もう一度描いておく
  click(w, $(w, '#cLedEdit'), '開く'); await sleep(500);
  {
    const cv = $(w, '.fe-root canvas');
    click(w, $(w, '[data-fe="fit"]'), '全体'); await sleep(50);
    cv.onpointerdown({ clientX: 100, clientY: 30, pointerId: 1, button: 0 });
    cv.onpointermove({ clientX: 120, clientY: 45 });
    cv.onpointerup({ clientX: 120, clientY: 45 });
    check(!!$(w, '[data-fe-ev="0"]') && /±0\.0/.test(text(w, '[data-fe-evt="0"]')), '監視範囲の確認画面にも、範囲ごとの露出のつまみがある');
    {
      const fct = $(w, '[data-fe-ct="0"]');
      check(!!fct && fct.closest('td') === $(w, '[data-fe-ev="0"]').closest('td') && text(w, '[data-fe-ctt="0"]') === '×1.0' && /露出・コントラスト/.test(text(w, '.fe-tbl thead')), '監視範囲の確認画面にも、露出の下にコントラストのつまみがある');
      fct.value = '1.5'; fct.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(30);
      check(text(w, '[data-fe-ctt="0"]') === '×1.5', 'つまみを動かすとコントラストの数が変わる');
      change(w, fct, '1', 'コントラストを戻す'); await sleep(50);
      const mb = $(w, '[data-fe="map"]');
      check(!!mb && mb.textContent === '明暗を見る', '監視範囲の確認画面に「明暗を見る」がある');
      click(w, mb, '明暗を見る'); await sleep(60);
      check(mb.classList.contains('on') && mb.textContent === '写真に戻す', '押すと明暗の色分けになり、もう一度押すと写真に戻る');
      click(w, mb, '写真に戻す'); await sleep(30);
      check(!mb.classList.contains('on'), '写真に戻した');
      check(!!$(w, '.fe-body > .psz-h.psz-v[data-psz="fe"]'), '監視範囲の確認の画面も、写真と右の一覧の境目で幅を変えられる');
    }
    click(w, $(w, '[data-fe="ok"]'), '決定'); await sleep(400);
  }
  {
    // 監視範囲ごとの露出: 明るさに 2の露出乗 を掛けて、しきい値と比べる(写真は変えない)
    const vCell = () => +text(w, '[data-led-v="0"]');
    const v0 = vCell();
    const ev = $(w, '[data-led-ev="0"]');
    check(!!ev && !!$(w, '[data-led-evn="0"]') && !!$(w, '[data-ev-tile]'), 'カメラの編集の監視範囲に、露出のつまみと数と見え方の見本がある');
    ev.value = '1'; ev.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(50);
    check(vCell() === Math.min(255, v0 * 2) || Math.abs(vCell() - Math.min(255, v0 * 2)) <= 1, '露出を+1にすると明るさが2倍で出る(つまみを動かすだけで): ' + v0 + '→' + vCell());
    check(/brightness\(2\)/.test($(w, '[data-ev-tile]').style.filter) && $(w, '[data-led-evn="0"]').value === '1', '見本の明るさと数も、つまみと一緒に変わる');
    const nb = $(w, '[data-led-evn="0"]');
    nb.value = '-1'; nb.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(50);
    check(Math.abs(vCell() - Math.round(v0 / 2)) <= 1 && ev.value === '-1', '数で入れても同じに変わる(-1で半分): ' + vCell());
    change(w, nb, '0', '露出を戻す'); await sleep(100);
    check(vCell() === v0, '露出0で元の明るさ');
    const c5 = w.CM.camera('demo_cam5');
    const rec = w.CM.recordsFor('demo_cam5', w.CMUtil.ymd(new Date())).filter((r) => r.file).pop();
    const f = await w.CM.readSourceFile(c5, rec.file);
    const m0 = await w.CM.measureLeds(f, [Object.assign({}, c5.leds[0], { ev: 0 })]);
    const m1 = await w.CM.measureLeds(f, [Object.assign({}, c5.leds[0], { ev: 1.5 })]);
    check(m1[0].raw === m0[0].raw && m1[0].v === Math.min(255, Math.round(m0[0].raw * Math.pow(2, 1.5))) && m1[0].ev === 1.5, '記録の判定も露出を掛けた明るさで行う: ' + m0[0].v + '→' + m1[0].v);
    check(m1[0].on === (m1[0].v > m1[0].th), '露出を掛けた明るさをしきい値と比べる');
    // コントラスト: 露出の下に縦に並ぶ。真ん中の明るさ(128)から離れた分を何倍にもする
    const ct = $(w, '[data-led-ct="0"]'), ctn = $(w, '[data-led-ctn="0"]');
    const cell = ct && ct.closest('td');
    check(!!ct && !!ctn && cell === $(w, '[data-led-ev="0"]').closest('td') && cell.querySelectorAll('.lt-row').length === 2 && /露出[\s\S]*コントラスト/.test(cell.textContent), 'コントラストのつまみと数が、露出と同じ欄で縦に並ぶ(露出が上)');
    check(ct.value === '1' && /露出・コントラスト/.test(text(w, '#ledTable thead')), 'コントラストは初め1.0。見出しは「露出・コントラスト」');
    ct.value = '2'; ct.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(50);
    const want = Math.min(255, Math.max(0, Math.round((v0 - 128) * 2 + 128)));
    check(vCell() === want, 'コントラストを2にすると、明るさが真ん中から2倍に離れる(つまみを動かすだけで): ' + v0 + '→' + vCell());
    check(/contrast\(2\)/.test($(w, '[data-ev-tile]').style.filter) && ctn.value === '2', '見本の見え方と数も、コントラストのつまみと一緒に変わる');
    change(w, ctn, '1', 'コントラストを戻す'); await sleep(100);
    check(vCell() === v0, 'コントラスト1で元の明るさ');
    const m2 = await w.CM.measureLeds(f, [Object.assign({}, c5.leds[0], { ev: 0, ct: 2 })]);
    check(m2[0].raw === m0[0].raw && m2[0].v === w.CMSettings.applyEv(m0[0].raw, 0, 2) && m2[0].ct === 2 && m2[0].on === (m2[0].v > m2[0].th), '記録の判定もコントラストを掛けた明るさで行う: ' + m0[0].v + '→' + m2[0].v);
    // 明るい所・暗い所: 見え方の横に色分けの絵と、明るい画素の割合
    const maps = $$(w, '#ledTable canvas[data-lt-map]');
    const shares = $$(w, '#ledTable [data-lt-share]').map((x) => x.textContent);
    check(maps.length === $$(w, '#ledTable tbody tr').length && /見え方・明暗/.test(text(w, '#ledTable thead')), '監視範囲ごとに、見え方の横に明るい所・暗い所の色分けがある');
    check(shares.length === maps.length && shares.every((s) => /^明るい \d+%$/.test(s)), '明るい画素の割合が出る: ' + shares.join(' / '));
    const rows = $$(w, '#ledTable tbody tr');
    check(rows.every((r) => { const on = /点灯/.test(r.querySelector('[data-led-on]').textContent); const s = +r.querySelector('[data-lt-share]').textContent.replace(/\D/g, ''); return on ? s === 100 : s === 0; }), '一様に光るランプでは、点灯は明るい100%、消灯は0%');
    change(w, $(w, '[data-led-th="0"]'), '250', 'しきい値を上げる'); await sleep(100);
    check(text(w, '[data-lt-share]') === '明るい 0%', 'しきい値を上げると明るい所がなくなる');
    change(w, $(w, '[data-led-th="0"]'), '80', 'しきい値を戻す'); await sleep(100);
  }
  change(w, $(w, '[data-led-th="0"]'), '250', 'しきい値'); await sleep(100);
  check(/消灯/.test($$(w, '#ledTable tbody tr')[0].textContent), 'しきい値を上げると判定が変わる');
  change(w, $(w, '[data-led-th="0"]'), '80', 'しきい値を戻す'); await sleep(100);
  check(!$(w, '[data-led-del="3"]'), '編集画面の一覧に削除ボタンはない');
  rightClick(w, $(w, '[data-led-row="3"]'), '編集画面の4行目'); await sleep(50);
  ctxPick(w, /を消す/, '消す'); await sleep(100);
  check($$(w, '#ledTable tbody tr').length === 3, '編集画面の一覧も右クリックで消せる');
  // 列の幅
  {
    const t = $(w, '#ledTable table.list');
    const h = t && t.querySelector('th .colr[data-colr="0"]');
    check(!!h, '一覧の見出しに幅を変えるつまみがある');
    if (h) {
      h.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 100, button: 0 }));
      w.document.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 160 }));
      w.document.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true, clientX: 160 }));
      const all = JSON.parse(w.localStorage.getItem('cm.colw') || '{}');
      const key = Object.keys(all).find((k) => /^led-edit:/.test(k));
      check(t.classList.contains('colr-fixed') && parseFloat(t.querySelector('th').style.width) >= 96, '見出しの右端をドラッグすると幅が変わる: ' + t.querySelector('th').style.width);
      check(!!key && all[key].length === 7, '変えた幅をこのPCに覚える');
      w.CM.emit('change'); await sleep(100);
    }
  }
  {
    const sel = $(w, '#ledTable select[data-led-way="0"]');
    check(!!sel && /アラーム/.test(text(w, '#ledTable thead')) && sel.value === 'both' && Array.from(sel.options).map((o) => o.textContent).join('/') === '両方(消灯→点灯・点灯→消灯)/点灯→消灯/消灯→点灯/点灯→点滅/消灯→点滅/点滅→点灯/点滅→消灯', 'カメラの編集の監視範囲に「アラーム」の欄があり、7つから1つ選べる(初めは両方)');
    if (sel) change(w, sel, 'off', 'アラームを点灯→消灯にする');
    await sleep(100);
  }
  {
    check(!$(w, '#ledTable input[type="checkbox"]') && !/終わりも/.test(text(w, '#ledTable')), 'カメラの編集の監視範囲に「点滅」「終わりも」の印はない');
    const s1 = $(w, '#ledTable select[data-led-way="1"]');
    if (s1) change(w, s1, 'onBlink', '2つ目の監視範囲のアラームを点灯→点滅にする');
    await sleep(100);
  }
  click(w, $(w, '#cSave'), '保存'); await sleep(400);
  check(w.CM.camera('demo_cam5').leds.length === 3, '保存すると枠が残る');
  check(w.CM.camera('demo_cam5').leds[0].alertOn === 'off' && w.CM.camera('demo_cam5').leds[1].alertOn === 'onBlink' && w.CM.camera('demo_cam5').leds[2].alertOn === 'both', '選んだアラームの変わり方が監視範囲ごとに保存される');
  check(w.CM.camera('demo_cam5').leds.every((l) => !('blink' in l) && !('blinkEnd' in l)), '前の「点滅」「終わりも」の印は設定に残らない');
  // 知らせ方(一括とカメラごと)
  const N = w.CM.notifyWays;
  check(N(w.CM.camera('demo_cam1')).screen === true, 'ふだんは一括の設定で知らせる');
  click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
  click(w, $(w, '#editCam'), '編集'); await sleep(400);
  check($(w, '#cNotify') && $(w, '#cNotify').value === 'default', 'カメラの編集に知らせ方がある');
  change(w, $(w, '#cNotify'), 'off', '知らせない'); await sleep(100);
  click(w, $(w, '#cSave'), '保存'); await sleep(400);
  const c5 = w.CM.camera('demo_cam5');
  check(c5.notify.mode === 'off' && !Object.values(N(c5)).some(Boolean), 'このカメラだけ知らせないにできる');
  let toasts = 0;
  w.CM.on('toast', () => toasts++);
  w.CM.notify({ id: 'x1', cameraId: 'demo_cam5', type: 'led', at: Date.now(), ledChanges: [] });
  check(toasts === 0, '知らせないカメラのアラートは画面に出ない');
  w.CM.notify({ id: 'x2', cameraId: 'demo_cam1', type: 'change', at: Date.now(), diff: 9 });
  check(toasts === 1, 'ほかのカメラは知らせる');
  click(w, $(w, '#editCam'), '編集'); await sleep(400);
  change(w, $(w, '#cNotify'), 'custom', 'このカメラだけ選ぶ'); await sleep(100);
  check($(w, '#cNotifyWays').style.display !== 'none', '方法の選択が出る');
  change(w, $(w, '[data-cn="sound"]'), false, '音を外す');
  click(w, $(w, '#cSave'), '保存'); await sleep(400);
  check(N(w.CM.camera('demo_cam5')).screen === true && N(w.CM.camera('demo_cam5')).sound === false, 'このカメラだけ方法を選べる');
  click(w, $(w, '.tab[data-tab="settings"]'), 'tab settings'); await sleep(400);
  change(w, $(w, '[data-n="all.on"]'), false, '一括で知らせない');
  click(w, $(w, '#saveSettings'), '保存'); await sleep(400);
  check(!Object.values(N(w.CM.camera('demo_cam1'))).some(Boolean), '一括で知らせないにできる');
  check(N(w.CM.camera('demo_cam5')).screen === true, 'カメラごとの設定は一括より優先');
  check(/このカメラだけ/.test(text(w, '#view')) && /知らせ方/.test(text(w, '#view')), '設定タブのカメラ表に知らせ方が出る');
  // 初期化
  click(w, $(w, '.tab[data-tab="settings"]'), 'tab settings'); await sleep(400);
  check($(w, '[data-act="reset-data"]'), '設定タブに初期化ボタンがある');
  click(w, $(w, '[data-act="reset-data"]'), '初期化'); await sleep(200);
  check(/撮影記録とアラート/.test(text(w, '#dialogRoot')) && /元に戻せません/.test(text(w, '#dialogRoot')), '初期化の前に何を消すか確かめる');
  click(w, $(w, '#dialogRoot [data-r="0"]'), 'やめる'); await sleep(200);
  check(w.CM.alerts.length > 0, 'やめると何も消えない');
  click(w, $(w, '[data-act="reset-data"]'), '初期化'); await sleep(200);
  click(w, $(w, '#dialogRoot [data-r="1"]'), '初期化する'); await sleep(500);
  check(w.CM.alerts.length === 0 && (await w.CM.queryRecords('2000-01-01', '2999-12-31', '', '')).length === 0, '撮影記録とアラートが消える');
  check(w.CM.settings.cameras.length === 5, '設定は選ばなければ残る');
  check(!/保存していない/.test(text(w, '#dirtyNote')), '初期化の選択は「保存していない」にしない');
  change(w, $(w, '#rsSettings'), true, '設定も'); change(w, $(w, '#rsRecords'), false, '記録は外す');
  click(w, $(w, '[data-act="reset-data"]'), '初期化(設定)'); await sleep(200);
  click(w, $(w, '#dialogRoot [data-r="1"]'), '初期化する'); await sleep(500);
  check(w.CM.settings.cameras.length === 0 && $$(w, '.cam-item').length === 0, '設定を初期化するとカメラがなくなる');
  return w;
}

async function importLedRun() {
  log('== カメラを足したときの取り込みでも、監視範囲を調べる');
  const w = makeDom('?demo');
  await sleep(1500);
  const c5 = w.CM.camera('demo_cam5');
  const next = JSON.parse(JSON.stringify(w.CM.settings));
  const cam = JSON.parse(JSON.stringify(c5));
  cam.id = 'imp_cam'; cam.no = 9; cam.name = '取り込み確認';
  next.cameras.push(cam);
  await w.CM.applySettings(next);
  const dir = w.CM.camDirs['demo_cam5'];
  await w.CM.setCamFolder('imp_cam', dir);
  const c = w.CM.camera('imp_cam');
  w.CM.runtime('imp_cam').last = null;
  // デモの写真の点灯・消灯は時刻で変わるので、1つ目の監視範囲だけ「途中から消灯」と測らせる(ほかはずっと点灯)
  const src = await w.CM.cameraDir(c);
  const fl = [];
  for await (const [n, hd] of src.entries()) if (hd.kind === 'file') fl.push(await hd.getFile());
  fl.sort((x, y) => x.lastModified - y.lastModified);
  const offNames = new Set(fl.slice(Math.ceil(fl.length / 2)).map((f) => f.name));
  const origMeasure = w.CM.measureLeds;
  const stubMeasure = async (blob, leds) => (await origMeasure(blob, leds)).map((x, i) => Object.assign({}, x, { on: i === 0 ? !offNames.has(blob.name) : true }));
  w.CM.measureLeds = stubMeasure;
  const origNotify = w.CM.notify, origSum = w.CM.notifySummary;
  let notified = 0;
  w.CM.notify = () => { notified++; }; w.CM.notifySummary = () => { notified++; };
  await w.CM.check(c);
  w.CM.measureLeds = origMeasure;
  await sleep(500);
  const all = [].concat(...Array.from(w.CM.days.keys()).map((d) => w.CM.recordsFor('imp_cam', d))).filter((x) => x.file).sort((a, b) => a.taken - b.taken);
  const sw = all.filter((x) => x.ledChanges && x.ledChanges.length);
  check(all.length > 1 && all.every((x) => x.imported && x.leds && x.leds.length === 3), '取り込んだ写真も全部、監視範囲を測る: ' + all.length + '件');
  check(sw.length === 1 && sw.every((x) => x.result === 'alert' && x.alertTypes.indexOf('led') >= 0), '取り込み中に点灯・消灯が変わった写真は「アラートあり」の記録になる: ' + sw.length + '件');
  check(all.filter((x) => x.leds && x.leds[0].on === false).length === offNames.size, '変わったあと消えたままの写真も、消灯として記録している');
  check(all.filter((x) => x.result === 'alert').length === sw.length, '変わらない写真は正常(消えたままは正常)');
  {
    const als = w.CM.alerts.filter((a) => a.cameraId === 'imp_cam');
    check(als.length === 1 && als[0].type === 'led' && als[0].recordId === sw[0].id && als[0].quiet, '取り込んだ写真の点灯・消灯の変化も、アラートタブに入れる: ' + als.length + '件');
    check(notified === 0, '取り込んだ写真のアラートは通知しない');
    check(/アラートタブに 1 件入れました/.test(text(w, '#banners')) && $(w, '#banners [data-alert-all="imp_cam"]'), '取り込みの知らせに、アラートタブに入れた件数と「アラートタブで見る」');
    const old = w.CM.alerts.length;
    w.CM.measureLeds = stubMeasure;
    await w.CM.recheck('imp_cam');
    w.CM.measureLeds = origMeasure;
    check(w.CM.alerts.length === old && notified === 0, '検査し直しても、同じ記録のアラートは二重に作らない');
    {
      // 監視範囲ごとのアラームの変わり方: ここでの変化は1つ目の範囲の「点灯→消灯」
      const S = w.CMSettings;
      check(S.cleanLed({ rect: { x: 0, y: 0, w: 0.1, h: 0.1 } }).alertOn === 'both' && S.newLed([], { x: 0, y: 0, w: 0.1, h: 0.1 }).alertOn === 'both', '前の版の監視範囲と新しい監視範囲は、初めは「両方」');
      check(S.ledAlerts({ alertOn: 'both' }, true, false) && S.ledAlerts({ alertOn: 'both' }, false, true) && S.ledAlerts({}, true, false), '「両方」は点灯→消灯も消灯→点灯もアラーム');
      check(S.ledAlerts({ alertOn: 'on' }, false, true) && !S.ledAlerts({ alertOn: 'on' }, true, false), '「消灯→点灯」は点灯したときだけアラーム');
      check(S.ledAlerts({ alertOn: 'off' }, true, false) && !S.ledAlerts({ alertOn: 'off' }, false, true), '「点灯→消灯」は消灯したときだけアラーム');
      check(!S.ledAlerts({ alertOn: 'both' }, true, true) && S.cleanAlertOn('xx') === 'both', '変わらなければアラームなし、知らない値は「両方」');
      const rerun = async (way) => {
        const nx = JSON.parse(JSON.stringify(w.CM.settings));
        nx.cameras.find((x) => x.id === 'imp_cam').leds[0].alertOn = way;
        await w.CM.applySettings(nx);
        check(w.CM.camera('imp_cam').leds[0].alertOn === way, '設定に変わり方が残る: ' + way);
        w.CM.measureLeds = stubMeasure;
        await w.CM.recheck('imp_cam');
        w.CM.measureLeds = origMeasure;
        const recs = [].concat(...Array.from(w.CM.days.keys()).map((d) => w.CM.recordsFor('imp_cam', d))).filter((x) => x.file);
        return recs.filter((x) => x.ledChanges && x.ledChanges.length && x.result === 'alert' && x.alertTypes.indexOf('led') >= 0);
      };
      const ac0 = w.CM.alerts.length;
      check((await rerun('on')).length === 0, '「消灯→点灯」だけにすると、消えた写真はアラートありにならない(検査し直し)');
      check(sw[0].result === 'ok' && !sw[0].ledChanges && w.CM.alerts.length === ac0, '消えた記録は正常に戻り、アラートも増えない');
      const offs = await rerun('off');
      check(offs.length === 1 && offs[0].id === sw[0].id && offs[0].ledChanges[0].from === true && offs[0].ledChanges[0].to === false, '「点灯→消灯」にすると、消えた写真がアラートありになる');
      check((await rerun('onBlink')).length === 0, '点滅の4つ(ここでは点灯→点滅)を選ぶと、ふつうの点灯・消灯の変化はアラームにしない');
      check((await rerun('both')).length === 1, '「両方」に戻すと、前と同じ結果');
      // 定期の確認・取り込み・検査し直しは同じ CM.ledChangesOf で判断する
      const cur = [{ id: 'a', name: 'A', on: false }, { id: 'b', name: 'B', on: true }];
      const prevMap = { a: true, b: false };
      const ch = w.CM.ledChangesOf(cur, prevMap, [{ id: 'a', alertOn: 'on' }, { id: 'b', alertOn: 'on' }]);
      check(ch.length === 1 && ch[0].id === 'b' && ch[0].to === true, '定期の確認でも、選んだ変わり方の範囲だけを変化にする');
      check(w.CM.ledChangesOf(cur, null, []).length === 0 && w.CM.ledChangesOf(cur, prevMap, []).length === 2, '比べる相手がなければ変化なし、設定がなければ両方');
    }
    {
      // 点滅: アラームで点滅の4つを選んだ監視範囲だけ、直近N枚でM回以上入れ替わったら点滅。選んだ変わり方の時だけアラームを1件
      const S = w.CMSettings;
      const R0 = { x: 0, y: 0, w: 0.1, h: 0.1 };
      check(S.ALERT_TYPES.some((t) => t.id === 'blink' && t.name === '監視範囲の点滅') && S.defaultNumbers().blinkPhotos === 6 && S.defaultNumbers().blinkSwaps === 4, '点滅のアラームがあり、初めは直近6枚で4回');
      check(S.LED_ALERT_WAYS.length === 7 && S.LED_ALERT_WAYS.map((x) => x.name).join('/') === '両方(消灯→点灯・点灯→消灯)/点灯→消灯/消灯→点灯/点灯→点滅/消灯→点滅/点滅→点灯/点滅→消灯', 'アラームの変わり方は7つ');
      check(S.newLed([], R0).alertOn === 'both' && !('blink' in S.newLed([], R0)) && !('blinkEnd' in S.cleanLed({ rect: R0, blinkEnd: false })), '新しい範囲は「両方」、点滅・終わりもの印は持たない');
      check(S.cleanLed({ rect: R0, blink: true }).alertOn === 'onBlink' && S.cleanLed({ rect: R0, blink: true, alertOn: 'off' }).alertOn === 'onBlink' && S.cleanLed({ rect: R0, blink: true, alertOn: 'on' }).alertOn === 'offBlink', '前の版で「点滅」に印があった範囲は、消灯→点灯なら「消灯→点滅」、ほかは「点灯→点滅」に移る');
      check(S.cleanLed({ rect: R0, blink: false, alertOn: 'on' }).alertOn === 'on' && S.cleanLed({ rect: R0, alertOn: 'blinkOff' }).alertOn === 'blinkOff' && S.cleanLed({ rect: R0, alertOn: 'xx' }).alertOn === 'both', '印がなければそのまま。新しい値は残り、知らない値は「両方」');
      check(!S.ledAlerts({ alertOn: 'onBlink' }, true, false) && !S.ledAlerts({ alertOn: 'blinkOn' }, false, true) && S.watchesBlink({ alertOn: 'blinkOff' }) && !S.watchesBlink({ alertOn: 'both' }), '点滅の4つでは点灯・消灯の変化はアラームにせず点滅を見る。「両方」は点滅を見ない');
      check(S.normalize({ cameras: [{ id: 'x', leds: [] }] }).cameras[0].alerts.blink.on === true, '前の版のカメラにも点滅のアラームが入る');
      {
        const seq = [true, true, false, true, false, true, false];
        const steadyOff = [false, false, false, false, false, false];
        const runWay = (way, list) => {
          const st = {};
          const L = [{ id: 'a', alertOn: way }, { id: 'b' }];
          return list.map((on) => w.CM.blinkStep(st, [{ id: 'a', name: 'A', on: on }, { id: 'b', name: 'B', on: !on }], L));
        };
        const ob = runWay('onBlink', seq.concat(steadyOff));
        check(ob.findIndex((o) => o.started.length) === 5 && ob.filter((o) => o.started.length).length === 1 && ob[5].started[0].swaps === 4 && ob[5].started[0].from === true, '「点灯→点滅」: 点灯が続いた後、直近6枚で4回入れ替わった写真で1回だけ(前は点灯)');
        check(ob.every((o) => o.blinking.indexOf('b') < 0) && ob[6].blinking[0] === 'a' && !ob.some((o) => o.ended.length), '「両方」の範囲は点滅にしない。点滅の終わりは「点灯→点滅」では知らせない');
        check(ob[10].blinking.length === 1 && ob[11].blinking.length === 0, '直近6枚で1回も入れ替わらなくなったら点滅は終わる');
        const fb = runWay('offBlink', seq);
        check(!fb.some((o) => o.started.length) && fb[6].blinking[0] === 'a', '「消灯→点滅」では、点灯から始まった点滅は知らせない(点滅中の印は付く)');
        const fb2 = runWay('offBlink', seq.map((x) => !x));
        check(fb2.findIndex((o) => o.started.length) === 5 && fb2[5].started[0].from === false, '「消灯→点滅」: 消灯が続いた後の点滅を1回知らせる');
        const bf = runWay('blinkOff', seq.concat(steadyOff));
        check(!bf.some((o) => o.started.length) && bf.filter((o) => o.ended.length).length === 1 && bf[11].ended[0].end === true && bf[11].ended[0].on === false, '「点滅→消灯」: 点滅が終わって消灯になった写真で1回だけ');
        const bo = runWay('blinkOn', seq.concat(steadyOff));
        check(!bo.some((o) => o.started.length || o.ended.length), '「点滅→点灯」では、消灯で終わった点滅は知らせない');
        check(/点滅が終わり、今は消灯/.test(w.CM.blinkText(bf[11].ended)) && /A: 点灯から点滅\(直近6枚で4回入れ替わり\)/.test(w.CM.blinkText(ob[5].started)) && /A: 消灯から点滅/.test(w.CM.blinkText(fb2[5].started)), '点滅の文に、前の状態・終わった時の状態が入る');
      }
      const ord = fl.map((f) => f.name);
      const clearBlink = () => { for (let i = w.CM.alerts.length - 1; i >= 0; i--) if (w.CM.alerts[i].cameraId === 'imp_cam' && w.CM.alerts[i].type === 'blink') w.CM.alerts.splice(i, 1); };
      const runPattern = async (pattern, nums, way) => {
        clearBlink(); // 前の並びのアラートは残るので、ここで見る分だけにする
        const nx = JSON.parse(JSON.stringify(w.CM.settings));
        const cc = nx.cameras.find((x) => x.id === 'imp_cam');
        cc.leds[0].alertOn = way;
        Object.assign(nx.numbers, nums);
        await w.CM.applySettings(nx);
        w.CM.measureLeds = async (blob, leds) => (await origMeasure(blob, leds)).map((x, i) => Object.assign({}, x, { on: i === 0 ? pattern[ord.indexOf(blob.name)] : true }));
        await w.CM.recheck('imp_cam');
        w.CM.measureLeds = origMeasure;
        const recs = [].concat(...Array.from(w.CM.days.keys()).map((d) => w.CM.recordsFor('imp_cam', d))).filter((x) => x.file).sort((a, b) => a.taken - b.taken);
        return recs;
      };
      const pa = [true, true, false, true, false, true, false, false, false, false];
      const ra = await runPattern(pa, { blinkPhotos: 6, blinkSwaps: 4 }, 'onBlink');
      const idx = (f) => ra.map((r, i) => (f(r) ? i : -1)).filter((i) => i >= 0).join(',');
      check(ra.length === 10 && idx((r) => r.blink) === '5', '「点灯→点滅」: 直近6枚で4回入れ替わった写真(6枚目)が点滅の記録になる: ' + idx((r) => r.blink));
      check(idx((r) => r.ledChanges && r.ledChanges.length) === '' && idx((r) => r.result === 'alert') === '5', 'ふつうの点灯・消灯の変化はアラームにせず、点滅の始まりの1枚だけアラームあり: ' + idx((r) => r.result === 'alert'));
      check(idx((r) => r.leds[0].blink) === '5,6,7,8,9' && ra[5].alertTypes.indexOf('blink') >= 0, '点滅中の記録には印が付く');
      const bal = w.CM.alerts.filter((a) => a.cameraId === 'imp_cam' && a.type === 'blink');
      check(bal.length === 1 && bal[0].recordId === ra[5].id && /点灯から点滅\(直近6枚で4回入れ替わり\)/.test(w.CM.alertMessage(bal[0])) && bal[0].leds && bal[0].quiet, '点滅のアラートが1件入る(知らせない): ' + (bal[0] ? w.CM.alertMessage(bal[0]) : ''));
      const rf = await runPattern(pa, { blinkPhotos: 6, blinkSwaps: 4 }, 'offBlink');
      check(!rf.some((r) => r.blink || r.result === 'alert') && rf[5].leds[0].blink === true, '「消灯→点滅」にすると、点灯から始まった点滅はアラームにしない(点滅中の印は付く)');
      const rboth = await runPattern(pa, { blinkPhotos: 6, blinkSwaps: 4 }, 'both');
      const idh = (f) => rboth.map((r, i) => (f(r) ? i : -1)).filter((i) => i >= 0).join(',');
      check(!rboth.some((r) => r.blink || r.leds[0].blink) && idh((r) => r.ledChanges && r.ledChanges.length) === '2,3,4,5,6', '「両方」は点滅を見ず、入れ替わりごとに点灯・消灯のアラーム: ' + idh((r) => r.ledChanges && r.ledChanges.length));
      const pb = [true, true, false, true, true, true, true, false, true, true];
      const isStart = (r) => r.blink && r.blink.some((b) => !b.end);
      const isEnd = (r) => r.blink && r.blink.some((b) => b.end);
      const rb = await runPattern(pb, { blinkPhotos: 3, blinkSwaps: 2 }, 'onBlink');
      const idb = (f) => rb.map((r, i) => (f(r) ? i : -1)).filter((i) => i >= 0).join(',');
      check(idb(isStart) === '3,8' && idb(isEnd) === '' && idb((r) => r.leds[0].blink) === '3,4,8,9', '枚数と回数は設定で変わる(3枚で2回): 点滅 ' + idb(isStart) + ' / 点滅中 ' + idb((r) => r.leds[0].blink));
      const ro = await runPattern(pb, { blinkPhotos: 3, blinkSwaps: 2 }, 'blinkOn');
      const ido = (f) => ro.map((r, i) => (f(r) ? i : -1)).filter((i) => i >= 0).join(',');
      check(ido(isStart) === '' && ido(isEnd) === '5' && ro[5].blink[0].on === true && ro[5].alertTypes.indexOf('blink') >= 0 && ro[5].result === 'alert', '「点滅→点灯」: 点滅が終わって点灯になった写真だけアラームあり: ' + ido(isEnd));
      const eal = w.CM.alerts.filter((a) => a.cameraId === 'imp_cam' && a.type === 'blink' && a.recordId === ro[5].id);
      check(eal.length === 1 && /点滅が終わり、今は点灯/.test(w.CM.alertMessage(eal[0])), '点滅の終わりのアラートが1件入る: ' + (eal[0] ? w.CM.alertMessage(eal[0]) : ''));
      const rx = await runPattern(pb, { blinkPhotos: 3, blinkSwaps: 2 }, 'blinkOff');
      check(!rx.some((r) => r.blink || r.result === 'alert'), '「点滅→消灯」では、点灯で終わった点滅はアラームにしない');
      {
        clearBlink();
        const nx = JSON.parse(JSON.stringify(w.CM.settings));
        const cc = nx.cameras.find((x) => x.id === 'imp_cam');
        cc.alerts.blink.on = false; cc.leds[0].alertOn = 'onBlink';
        await w.CM.applySettings(nx);
        w.CM.measureLeds = async (blob, leds) => (await origMeasure(blob, leds)).map((x, i) => Object.assign({}, x, { on: i === 0 ? pb[ord.indexOf(blob.name)] : true }));
        await w.CM.recheck('imp_cam');
        w.CM.measureLeds = origMeasure;
        const rc = [].concat(...Array.from(w.CM.days.keys()).map((d) => w.CM.recordsFor('imp_cam', d))).filter((x) => x.file).sort((a, b) => a.taken - b.taken);
        check(!rc.some((r) => r.blink || r.leds[0].blink || (r.ledChanges && r.ledChanges.length)), 'カメラの「監視範囲の点滅」を外すと、点滅を選んだ範囲ではアラームを出さない');
        const back = JSON.parse(JSON.stringify(w.CM.settings));
        const bc = back.cameras.find((x) => x.id === 'imp_cam');
        bc.alerts.blink.on = true; bc.leds[0].alertOn = 'both';
        Object.assign(back.numbers, { blinkPhotos: 6, blinkSwaps: 4 });
        await w.CM.applySettings(back);
        w.CM.measureLeds = stubMeasure;
        await w.CM.recheck('imp_cam');
        w.CM.measureLeds = origMeasure;
      }
      check(w.CM.blinkNums().photos === 6 && w.CM.blinkNums().swaps === 4, '設定の数を使う');
      w.CM.settings.numbers.blinkSwaps = 9; check(w.CM.blinkNums().swaps === 5, '回数が枚数以上なら、枚数−1回として扱う');
      w.CM.settings.numbers.blinkSwaps = 4;
    }
    // 期間の外のアラート: 写真の時刻を古くして、期間の外に出す
    als[0].at = Date.now() - 30 * 86400000;
    click(w, $(w, '#banners [data-alert-all="imp_cam"]'), 'アラートタブで見る'); await sleep(300);
    check($$(w, '#view tr[data-alertrow="' + als[0].id + '"]').length === 1, '「アラートタブで見る」で、期間を外してそのカメラのアラートを出す');
    w.CMUI.alertFilter.auto = true; w.CMUI.alertFilter.cam = ''; w.CMUI.alertFilter.stage = '';
    click(w, $(w, '.tabs [data-tab="alert"]') || $(w, '[data-tab="alert"]'), 'アラートタブ'); await sleep(300);
    check(/期間の外にアラートが/.test(text(w, '#view')) && !$(w, '#view tr[data-alertrow="' + als[0].id + '"]'), '期間の外のアラートは、件数と「期間を外して見る」を出す');
    click(w, $(w, '#view [data-alert-all="period"]'), '期間を外して見る'); await sleep(300);
    check($$(w, '#view tr[data-alertrow="' + als[0].id + '"]').length === 1 && !/期間の外にアラートが/.test(text(w, '#view')), '期間を外すと出る');
    als[0].at = sw[0].taken;
  }
  w.CM.notify = origNotify; w.CM.notifySummary = origSum;
  check(!/点灯・消灯は調べていません/.test(text(w, '#banners')), '監視範囲があれば「調べていません」とは出さない');
  {
    // 5秒ごとの読み直し: 増えた写真があるときだけ記録し、「新しい写真なし」は記録しない
    const cnt = () => [].concat(...Array.from(w.CM.days.keys()).map((d) => w.CM.recordsFor('imp_cam', d))).length;
    const before = cnt();
    await w.CM.check(c, null, { onlyNew: true });
    check(cnt() === before, '増えた写真がなければ、読み直しでは何も記録しない');
    const base = src;
    const names = []; for await (const [n] of base.entries()) names.push(n);
    const srcFile = await (await base.getFileHandle(names[0])).getFile();
    const nf = new w.File([srcFile], 'zz_new.jpg', { type: srcFile.type, lastModified: Date.now() + 1000 });
    const fh = { kind: 'file', name: 'zz_new.jpg', getFile: async () => nf };
    w.CM.tempDirs['imp_cam'] = { kind: 'directory', name: base.name,
      async *entries() { for await (const e of base.entries()) yield e; yield ['zz_new.jpg', fh]; },
      getFileHandle: async (n, o) => (n === 'zz_new.jpg' ? fh : base.getFileHandle(n, o)),
      getDirectoryHandle: (n, o) => base.getDirectoryHandle(n, o) };
    const r = w.CM.runtime('imp_cam');
    r.nextDue = Date.now() + 3600000; r.quickAt = 0;
    await w.CM.tick(); await sleep(800);
    check(cnt() === before + 1 && w.CM.runtime('imp_cam').last.file === 'zz_new.jpg', '撮影間隔の途中でも、読み直し間隔(5秒)ごとに増えた写真を見つけて記録する');
    delete w.CM.tempDirs['imp_cam'];
  }
  return w;
}

async function firstRun() {
  log('== はじめて使う人(カメラごとにフォルダを選ぶ)');
  // 選ぶと渡される偽のフォルダ(デモの写真を流用)
  const w = makeDom('', (w) => {
    w.showDirectoryPicker = async (o) => {
      if (o && o.id === 'cm-camera') { w.__camPick = o; w.__camDir = await w.CMDemo.sourceRoot.getDirectoryHandle('camera03'); return watchRO(w.__camDir, w.__roLog); }
      if (o && o.id === 'cm-shared') return w.__tool;
      throw new Error('想定外のフォルダ選択: ' + (o && o.id));
    };
    w.__afterStorage = (ww) => {
      const mm = new Map();
      ww.CMStorage.meta.get = async (k) => mm.get(k);
      ww.CMStorage.meta.set = async (k, v) => { mm.set(k, v); };
      ww.CMStorage.meta.del = async (k) => { mm.delete(k); };
    };
  });
  w.__tool = fakeFs(w, 'camera-monitor', []);
  w.__roLog = [];
  await sleep(800);
  check(/初期設定をしてください/.test(text(w, '#banners')), '最初にこのPCの初期設定を案内');
  check(!$(w, '#banners [data-act="source"]') && !/親フォルダ/.test(text(w, 'body')), '親フォルダを選ぶ案内はない');
  check(/はじめに設定します/.test(text(w, '#view')) && $(w, '#view [data-act="setup"]'), 'はじめの手順に初期設定がある');
  click(w, $(w, '#banners [data-act="setup"]'), '初期設定を始める'); await sleep(500);
  check(/このPCの初期設定/.test(text(w, '.modal')), '初期設定の画面が開く');
  check(/カメラを追加するときに/.test(text(w, '.su-list')), 'カメラがないうちは、フォルダはカメラを足すときに選ぶと書いてある');
  $(w, '#suPc').value = '検証PC-9';
  click(w, $(w, '[data-su="pc"]'), 'PCの名前'); await sleep(300);
  check(w.CM.pc === '検証PC-9', '初期設定でPCの名前を覚える');
  check(/作るフォルダはありません/.test(text(w, '.su-list')), 'ブラウザの中なら作るフォルダはない');
  check($$(w, '.su-list td.st.todo').length === 1 && /このHTMLがあるフォルダを選ぶ/.test(text(w, '.su-list')), '設定ファイルの置き場所(このHTMLがあるフォルダ)はまだ: ' + $$(w, '.su-list td.st.todo').length);
  click(w, $(w, '[data-su="shared"]'), 'このHTMLがあるフォルダを選ぶ'); await sleep(800);
  check(!!w.__tool.text(w.CM.SHARED_FILE), '選ぶと、そのフォルダに設定ファイルができる');
  check($$(w, '.su-list td.st.todo').length === 0, 'すべて済みになる: ' + $$(w, '.su-list td.st.todo').length);
  click(w, $(w, '#suDone'), '初期設定を終える'); await sleep(400);
  check(!$(w, '.su-list') && w.CM.setupDoneAt(), '初期設定を終えると覚える');
  check(!/初期設定/.test(text(w, '#banners')), '終えたら案内の帯が消える');
  click(w, $(w, '#view [data-act="addcam"]'), 'カメラを追加'); await sleep(500);
  check(!$(w, '#cFolder') && !$(w, '#cPick') && !$(w, '#cFmt'), 'フォルダ名・ファイル名の指定欄はない');
  check(!!$(w, '#cPath'), '写真のフォルダは絶対パスで入れる欄がある');
  click(w, $(w, '#cSave'), 'パスを入れずに追加'); await sleep(300);
  check(/絶対パスを入れてください/.test(text(w, '#dialogRoot')), 'パスがないと追加できない');
  click(w, $(w, '#dialogRoot [data-r="1"]'), 'OK'); await sleep(200);
  $(w, '#cPath').value = 'camera03';
  click(w, $(w, '#cSave'), '絶対パスでないパスで追加'); await sleep(300);
  check(/のような絶対パスで/.test(text(w, '#dialogRoot')), '絶対パスでないと追加できない');
  click(w, $(w, '#dialogRoot [data-r="1"]'), 'OK'); await sleep(200);
  $(w, '#cPath').value = '\\\\server\\写真\\camera03';
  click(w, $(w, '#cSave'), 'このPCでフォルダを選ばずに追加'); await sleep(300);
  check(/このフォルダを選ぶ/.test(text(w, '#dialogRoot')), 'このPCでそのフォルダを選ばないと追加できない');
  click(w, $(w, '#dialogRoot [data-r="1"]'), 'OK'); await sleep(200);
  $(w, '#cPath').value = 'D:\\写真\\入口カメラ';
  click(w, $(w, '#cPickDir'), '名前の違うフォルダを選ぶ'); await sleep(500);
  check(/名前が違います/.test(text(w, '#dialogRoot')), '選んだフォルダの名前がパスの最後と違えば知らせる');
  click(w, $(w, '#dialogRoot [data-r="0"]'), 'やめる'); await sleep(300);
  check(/まだ選んでいません/.test(text(w, '#cDirName')), 'やめたら選ばない');
  $(w, '#cPath').value = '\\\\server\\写真\\camera03';
  click(w, $(w, '#cPickDir'), 'フォルダを選ぶ'); await sleep(800);
  check(!/名前が違います/.test(text(w, '#dialogRoot')), '名前が合えば何も聞かない');
  check(/camera03/.test(text(w, '#cDirName')) && /読めました/.test(text(w, '#cTestOut')), 'フォルダを選ぶとすぐ1枚読む: ' + text(w, '#cTestOut'));
  check(/いちばん新しい写真/.test(text(w, '#cPhotoInfo')), '監視範囲を描く写真も出る: ' + text(w, '#cPhotoInfo'));
  check($(w, 'input[data-al="change"]').checked, '新しいカメラは「前回からの大きな変化」が入っている');
  click(w, $(w, '#cSave'), '追加する'); await sleep(500);
  check($$(w, '.cam-item').length === 1, '1台目を追加');
  const cam = w.CM.settings.cameras[0];
  check(cam.path === '\\\\server\\写真\\camera03' && cam.folder === undefined && w.CM.camReady(cam), '選んだフォルダをこのPCが覚え、設定にはパスが入る: ' + cam.path);
  check(readSet(w.__tool).cameras[0].path === cam.path, '写真のフォルダのパスは設定ファイルにも入る(全員で同じ)');
  const inFolder = [];
  for await (const [n] of w.__camDir.entries()) inFolder.push(n);
  const alertsBefore = w.CM.alerts.length;
  click(w, $(w, '#captureNow'), '今すぐ取得'); await sleep(1500);
  const imported = [].concat(...Array.from(w.CM.days.keys()).map((d) => w.CM.recordsFor(cam.id, d))).filter((r) => r.file);
  check(inFolder.length > 1 && imported.length === inFolder.length, 'カメラを足すと、フォルダにある写真を全部記録する: ' + imported.length + '/' + inFolder.length);
  check(imported.every((r) => r.imported), '取り込んだ記録には印が付く');
  check(new Set(imported.map((r) => r.file)).size === inFolder.length, '1枚に1記録(重なりなし)');
  {
    const made = w.CM.alerts.slice(0, w.CM.alerts.length).filter((x) => x.cameraId === cam.id);
    check(made.every((x) => x.quiet && imported.some((r) => r.id === x.recordId && r.alertTypes.indexOf(x.type) >= 0)), '前からある写真のアラートは、通知しない印を付けてアラートタブに入れる: ' + made.length + '件');
  }
  check(/フォルダにあった写真 \d+ 枚を、古い順に記録しました/.test(text(w, 'body')), '取り込みが終わったことを知らせる');
  check(!w.CM.importing[cam.id], '取り込み中の表示は終わると消える');
  check($$(w, '.thumb:not(.blank)').length >= 1, '取得した写真が時系列に出る');
  check(w.__camPick && w.__camPick.mode === 'read', '写真のフォルダは読み取りだけで開く');
  check(w.__roLog.length === 0, '写真のフォルダには何も書かない・消さない: ' + w.__roLog.join(','));
  {
    const same = { kind: 'directory', name: 'x', isSameEntry: async (o) => o === same };
    w.CM.camDirs.__t = same;
    let msg = '';
    try { await w.CM.notPhotoFolder(same, '記録の保存先'); } catch (e) { msg = e.message; }
    let other = 'ok';
    try { await w.CM.notPhotoFolder({ isSameEntry: async () => false }, '記録の保存先'); } catch (e) { other = e.message; }
    delete w.CM.camDirs.__t;
    check(/写真のフォルダには何も書かない/.test(msg) && other === 'ok', '写真のフォルダを書き込み先(保存先・設定・写す先)には選べない');
  }
  click(w, $(w, '.shoot .stamp'), '日時を押す'); await sleep(300);
  check(/前回の写真との比較/.test(text(w, '.modal')), '監視範囲がないと、日時を押した詳しい結果に前回の写真との比較が出る');
  click(w, $(w, '.modal [data-close]'), '閉じる'); await sleep(200);
  {
    // 初期設定のあとで、日付の古い写真が中のフォルダにあとから入っても、次の確認で記録する
    const base = w.CM.camDirs[cam.id];
    const oldTs = Math.min(...imported.map((x) => x.taken)) - 2 * 86400000;
    const src = await (await w.__camDir.getFileHandle(inFolder[0])).getFile();
    const lateFile = new w.File([src], 'late.jpg', { type: src.type, lastModified: oldTs });
    const fh = { kind: 'file', name: 'late.jpg', getFile: async () => lateFile };
    const nf = () => { const e = new Error('ない'); e.name = 'NotFoundError'; return e; };
    const sub = {
      kind: 'directory', name: 'old',
      async *entries() { yield ['late.jpg', fh]; },
      async getFileHandle(n) { if (n === 'late.jpg') return fh; throw nf(); },
      async getDirectoryHandle() { throw nf(); },
    };
    w.CM.camDirs[cam.id] = {
      kind: 'directory', name: base.name,
      async *entries() { for await (const e of base.entries()) yield e; yield ['old', sub]; },
      getFileHandle: (n, o) => base.getFileHandle(n, o),
      async getDirectoryHandle(n, o) { if (n === 'old') return sub; return base.getDirectoryHandle(n, o); },
    };
    const r = w.CM.runtime(cam.id);
    const lastBefore = r.lastFile && r.lastFile.name;
    const latestBefore = r.last && r.last.id;
    await w.CM.check(cam);
    const day = w.CMUtil.ymd(new Date(oldTs));
    const hit = w.CM.recordsFor(cam.id, day).filter((x) => x.file === 'old/late.jpg');
    check(hit.length === 1 && hit[0].taken === oldTs, 'あとから入った古い日付の写真も、次の確認で記録する(中のフォルダでも)');
    check(hit.length === 1 && hit[0].late, 'その写真の日付の記録になり、あとから入った印が付く');
    check((r.lastFile && r.lastFile.name) === lastBefore && (r.last && r.last.id) === latestBefore, '古い写真で「最新の写真」は変わらない');
    await w.CM.check(cam);
    check(w.CM.recordsFor(cam.id, day).filter((x) => x.file === 'old/late.jpg').length === 1, '同じ写真は2回記録しない');
    w.CM.camDirs[cam.id] = base;
  }
  {
    // 監視範囲を変えたら、これまでの記録を今の監視範囲で検査し直す
    const next = JSON.parse(JSON.stringify(w.CM.settings));
    next.cameras[0].leds = [
      { id: 'L1', name: '範囲1', rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, threshold: 120 },
      { id: 'L2', name: '範囲2', rect: { x: 0.6, y: 0.5, w: 0.2, h: 0.2 }, threshold: 120 },
    ];
    next.cameras[0].alerts.led = { on: true };
    await w.CM.applySettings(next);
    const all = () => [].concat(...Array.from(w.CM.days.keys()).map((d) => w.CM.recordsFor(cam.id, d))).filter((x) => x.file);
    const alertsBefore2 = JSON.stringify(w.CM.alerts);
    const roBefore = w.__roLog.length;
    click(w, $(w, '#editCam'), '編集'); await sleep(400);
    check(!!$(w, '#cRecheck'), 'カメラの編集に「記録を検査し直す」ボタンがある');
    change(w, $(w, '[data-led-th="0"]'), '60', 'しきい値を変える'); await sleep(200);
    click(w, $(w, '#cSave'), '保存する'); await sleep(600);
    check(/今の監視範囲で古い順に検査し直しますか/.test(text(w, '#dialogRoot')) && /アラートの一覧と対応の記録は変えず/.test(text(w, '#dialogRoot')), '監視範囲を変えて保存すると、検査し直すか聞く');
    click(w, $(w, '#dialogRoot [data-r="1"]'), '検査し直す'); await sleep(2500);
    const rs = all();
    const measured = rs.filter((x) => x.leds && x.leds.length === 2 && x.leds[0].th === 60);
    check(measured.length === rs.length - 1, '写真がある記録は全部、今の監視範囲で測り直す: ' + measured.length + '/' + rs.length);
    check(rs.filter((x) => x.file === 'old/late.jpg' && !x.rechecked).length === 1, '写真がもうない記録は飛ばす');
    const sorted = measured.slice().sort((a, b) => a.taken - b.taken);
    let okChanges = true;
    for (let i = 1; i < sorted.length; i++) {
      const p = {}; sorted[i - 1].leds.forEach((x) => { p[x.id] = x.on; });
      const n = sorted[i].leds.filter((x) => p[x.id] !== x.on).length;
      if (n !== ((sorted[i].ledChanges || []).length)) okChanges = false;
    }
    check(okChanges, '点灯・消灯の変化は、時刻がひとつ前の記録と比べて書き直す');
    check(JSON.stringify(w.CM.alerts) === alertsBefore2, '前からあるアラートと対応の記録は変えない・二重に作らない');
    check(w.__roLog.length === roBefore, '検査し直しでも、写真のフォルダには何も書かない: ' + w.__roLog.slice(roBefore).join(','));
    check(/今の監視範囲で検査し直しました/.test(text(w, '#banners')) && /写真が元のフォルダにない記録 1 件は飛ばしました/.test(text(w, '#banners')), '終わったら件数を知らせる: ' + text(w, '#banners').slice(0, 120));
    check(!w.CM.rechecking[cam.id] && !w.CM.runtime(cam.id).catching, '終わると、ふだんの見回りに戻る');
    const day0 = w.CMUtil.ymd(new Date(sorted[sorted.length - 1].taken));
    const saved = JSON.parse(await w.CMStorage.browserBackend().readText('records/' + day0 + '.json'));
    check(saved.some((x) => x.rechecked), '検査し直した結果は記録に保存される');
    click(w, $(w, '#editCam'), '編集'); await sleep(400);
    click(w, $(w, '#cRecheck'), '記録を検査し直す'); await sleep(500);
    check(/検査し直しますか/.test(text(w, '#dialogRoot')), 'ボタンからも検査し直せる');
    click(w, $(w, '#dialogRoot [data-r="0"]'), 'やめる'); await sleep(200);
    {
      // 右クリックで写真を全部取得し直して検査し直す。同じ写真の記録は1件だけにする
      const dupOf = sorted[2], gone = sorted[3];
      const dDay = w.CMUtil.ymd(new Date(dupOf.taken)), gDay = w.CMUtil.ymd(new Date(gone.taken));
      w.CM.days.get(dDay).push(Object.assign(JSON.parse(JSON.stringify(dupOf)), { id: 'rec_dup1' }));
      w.CM.days.get(dDay).push(Object.assign(JSON.parse(JSON.stringify(dupOf)), { id: 'rec_dup2' }));
      const ga = w.CM.days.get(gDay); ga.splice(ga.indexOf(gone), 1);
      const alertsB = w.CM.alerts.length;
      const roB = w.__roLog.length;
      const photosInFolder = rs.length - 1; // old/late.jpg は写真がもうない
      check(all().filter((x) => x.file === dupOf.file).length === 3 && !all().some((x) => x.file === gone.file), '(準備)同じ写真の記録が3件、記録のない写真が1枚');
      rightClick(w, $(w, '.cam-item[data-cam="' + cam.id + '"]'), 'カメラを右クリック'); await sleep(100);
      const it = $(w, '#ctxRoot [data-c="reload"]');
      check(!!it && /写真を全部取得し直して検査し直す/.test(it.textContent), 'カメラの右クリックに「写真を全部取得し直して検査し直す」がある');
      click(w, it, '取得し直す'); await sleep(300);
      check(/フォルダの写真を全部読み直し/.test(text(w, '#dialogRoot')) && /同じ写真の記録は1件だけ/.test(text(w, '#dialogRoot')) && /何も書かず消しません/.test(text(w, '#dialogRoot')), '始める前に何をするか確かめる');
      click(w, $(w, '#dialogRoot [data-r="1"]'), '取得し直す');
      for (let i = 0; i < 60 && (w.CM.reloading[cam.id] || w.CM.rechecking[cam.id] || !/取得し直しました/.test(text(w, '#banners'))); i++) await sleep(200);
      const after = all();
      const names = after.map((x) => x.file);
      check(names.length === new Set(names).size, '取得し直したあと、同じ写真の記録は1件だけ: ' + names.length + '件/' + new Set(names).size + '枚');
      check(after.filter((x) => x.file !== 'old/late.jpg').length === photosInFolder && after.some((x) => x.file === gone.file), '記録のなかった写真を足し、フォルダの写真の数と記録の数がそろう: ' + after.length);
      check(after.filter((x) => x.file === 'old/late.jpg').length === 1, '写真がもうない記録は消さない');
      check(after.filter((x) => x.file !== 'old/late.jpg').every((x) => x.leds && x.leds.length === 2 && x.rechecked), '取得し直したあと、全部の記録を検査し直す');
      check(w.CM.alerts.length >= alertsB && w.CM.alerts.every((a) => a.cameraId !== cam.id || !/^rec_dup/.test(a.recordId)), 'アラートは消さず、まとめた記録のアラートは残す記録へ付け替える');
      check(w.__roLog.length === roB, '取得し直しても、写真のフォルダには何も書かない: ' + w.__roLog.slice(roB).join(','));
      check(/写真 \d+ 枚を取得し直しました/.test(text(w, '#banners')) && /記録のなかった写真 1 枚を足しました/.test(text(w, '#banners')) && /重なっていた 2 件を1件にまとめました/.test(text(w, '#banners')), '終わったら取得し直した結果を知らせる: ' + text(w, '#banners').slice(0, 160));
      check(!w.CM.reloading[cam.id] && !w.CM.runtime(cam.id).catching, '終わると、ふだんの見回りに戻る(取得し直し)');
      const n2 = after.length;
      await w.CM.reloadAll(cam.id);
      check(all().length === n2, 'もう一度取得し直しても、記録は増えない');
      const saved2 = JSON.parse(await w.CMStorage.browserBackend().readText('records/' + dDay + '.json'));
      check(saved2.filter((x) => x.cameraId === cam.id && x.file === dupOf.file).length === 1, 'まとめた結果は記録のファイルにも保存される');
    }
    const back = JSON.parse(JSON.stringify(w.CM.settings));
    back.cameras[0].leds = [];
    await w.CM.applySettings(back);
  }
  click(w, $(w, '#editCam'), '編集'); await sleep(400);
  check(!$(w, '#cBase') && !$(w, '#regionArea') && !/基準画像|変化を見る範囲|指定範囲の変化/.test(text(w, '.modal')), '編集画面に基準画像と変化を見る範囲はない');
  click(w, $(w, '#cCancel'), 'やめる'); await sleep(200);
  const recs = await w.CMStorage.browserBackend().list('records');
  check(recs.length >= 1 && recs.indexOf(w.CMUtil.ymd(new Date()) + '.json') >= 0, 'ブラウザの中に記録が保存される(写真の日付ごと): ' + recs.join(','));
  return w;
}

async function sharedRun() {
  log('== 共有の設定');
  const w = makeDom('?demo');
  await sleep(1500);
  w.CM.setPc('テストPC');
  // デモのツールのフォルダを選ぶと、その中の設定を読む
  click(w, $(w, '.tab[data-tab="settings"]'), 'tab settings'); await sleep(400);
  check(/設定ファイル\(全員で同じ設定を使う\)/.test(text(w, '#sharedPanel')) && /まだ選んでいません/.test(text(w, '#sharedPanel')), '設定タブに設定ファイルの欄がある');
  click(w, $(w, '#sharedPanel [data-act="shared-choose"]'), 'ツールのフォルダを選ぶ'); await sleep(600);
  check(w.CM.settings.appName === 'カメラ監視(デモ・共有の設定)' && text(w, '#appName') === w.CM.settings.appName, 'ツールのフォルダの設定ファイルを読んで反映する: ' + w.CM.settings.appName);
  check(/設定ファイルと同じです/.test(text(w, '#sharedPanel')) && /デモのツールのフォルダ/.test(text(w, '#sharedPanel')), '状態に「設定ファイルと同じです」');
  // 書き込める作り物のツールのフォルダ(ブラウザの書き込みの許可は、フォルダを選んだときにもらってある)
  const share = fakeFs(w, '共有テスト');
  share.writePerm = 'granted';
  share.files.set(w.CM.SHARED_FILE, { data: JSON.stringify(Object.assign({}, w.CM.settings, { appName: '共有テスト' })), mt: Date.now() - 5000 });
  check((await w.CM.chooseSharedFolder(share)) === 'applied' && w.CM.settings.appName === '共有テスト', '選び直したツールのフォルダの設定にする');
  // PC A で設定を変えると、設定ファイルも自動で書き換わる
  await w.CM.applySettings(Object.assign({}, w.CM.settings, { appName: 'PC Aで変えた' }));
  await sleep(400);
  check(readSet(share).appName === 'PC Aで変えた', 'このPCで設定を変えると、設定ファイルも自動で書き換わる');
  check(!w.CM.sharedDiffers() && !$(w, '[data-notice="shared"]'), '書いたので「違います」は出ない');
  check(/設定ファイルに書きました/.test(text(w, '#toasts')), '設定ファイルに書いたことを知らせる');
  check(readSet(share).appName && share.text(w.CM.SHARED_FILE).indexOf('テストPC') < 0, '設定ファイルにPC名は入らない');
  // PC B は、読み直しの間隔で新しい内容を取り込む
  {
    const wb = makeDom('?demo');
    await sleep(1500);
    await wb.CM.chooseSharedFolder(share); await sleep(300);
    check(wb.CM.settings.appName === 'PC Aで変えた', 'PC Bでツールのフォルダを選ぶと、PC Aの設定になる');
    await w.CM.applySettings(Object.assign({}, w.CM.settings, { appName: 'PC Aでもう一度' }));
    await sleep(300);
    share.files.get(w.CM.SHARED_FILE).mt += 2000; // 書いた時刻がずれるように(同じミリ秒で読まないため)
    await wb.CM.tick(); await sleep(300);
    check(wb.CM.settings.appName === 'PC Aで変えた', '読み直しの間隔が来るまでは、PC Bは前の設定のまま');
    wb.CM.shared.readAt = Date.now() - (Number(wb.CM.settings.numbers.sharedReloadSec) || 60) * 1000 - 1000;
    await wb.CM.tick(); await sleep(400);
    check(wb.CM.settings.appName === 'PC Aでもう一度', '読み直しの間隔(' + wb.CM.settings.numbers.sharedReloadSec + '秒)が来ると、PC BもPC Aの新しい設定になる');
    check(/設定ファイルが新しくなったので、このPCの設定に反映しました/.test(text(wb, '#toasts')), 'PC Bで反映したことを知らせる');
    check(readSet(share).appName === 'PC Aでもう一度', 'PC Bが読み込んでも設定ファイルは変わらない');
    wb.close();
  }
  // ほかのPCが先に書き換えていたら、上書きしない
  {
    const other = readSet(share); other.appName = 'PC Cで変えた';
    share.files.set(w.CM.SHARED_FILE, { data: JSON.stringify(other), mt: Date.now() + 9000 });
    await w.CM.applySettings(Object.assign({}, w.CM.settings, { appName: 'PC Aで同時に変えた' }));
    await sleep(400);
    check(readSet(share).appName === 'PC Cで変えた', 'ほかのPCが先に書き換えていたら上書きしない');
    check(!!$(w, '[data-notice="shared-conflict"]'), '上書きしなかったことを上に出す');
    click(w, $(w, '[data-notice="shared-conflict"] [data-act="shared-revert"]'), '設定ファイルに合わせる'); await sleep(600);
    check(w.CM.settings.appName === 'PC Cで変えた' && !$(w, '[data-notice="shared-conflict"]'), '「設定ファイルに合わせる」でほかのPCの設定になる');
  }
  // 書き込みの許可がないときは、書けないことを上に出し、許可して書き直せる
  share.writePerm = 'prompt';
  await w.CM.applySettings(Object.assign({}, w.CM.settings, { appName: '許可なしで変えた' }));
  await sleep(400);
  check(readSet(share).appName === 'PC Cで変えた', '許可がなければ書かない');
  check(!!$(w, '[data-notice="shared-write"]') && /許可/.test(text(w, '[data-notice="shared-write"]')), '書けなかったことと理由を上に出す');
  click(w, $(w, '[data-notice="shared-write"] [data-act="shared-retry"]'), '許可して書き直す'); await sleep(600);
  check(readSet(share).appName === '許可なしで変えた' && !$(w, '[data-notice="shared-write"]'), '許可すると書き直して、知らせが消える');
  // ファイルがない・壊れているときは、このPCの設定のまま動き、知らせる
  share.files.delete(w.CM.SHARED_FILE);
  check((await w.CM.loadShared(false)) === 'missing' && w.CM.settings.appName === '許可なしで変えた', 'ファイルがないときは今の設定のまま');
  await sleep(300);
  check(/設定ファイル\(camera-monitor-settings\.json\)がありません/.test(text(w, '[data-notice="shared"]')), 'ファイルがないと上に出る');
  share.files.set(w.CM.SHARED_FILE, { data: '{こわれた', mt: Date.now() + 20000 });
  check((await w.CM.loadShared(false)) === 'error' && w.CM.settings.appName === '許可なしで変えた', '壊れたファイルは読まず、今の設定のまま');
  await sleep(300);
  check(/設定ファイルを読めませんでした/.test(text(w, '[data-notice="shared"]')), '読めないと上に出る');
  await w.CM.applySettings(Object.assign({}, w.CM.settings, { appName: '壊れているときに変えた' }));
  await sleep(300);
  check(share.text(w.CM.SHARED_FILE) === '{こわれた', '読めないファイルは勝手に上書きしない');
  // 書き出す設定にはPC名・操作者名が入らない
  w.CM.setUser('テスト太郎');
  const ex = w.CM.sharedExportText();
  check(ex.indexOf('テストPC') < 0 && ex.indexOf('テスト太郎') < 0 && Array.isArray(JSON.parse(ex).cameras), '書き出す設定にPC名・操作者名は入らない');
  // 初期設定の画面にも共有の設定がある
  click(w, $(w, '[data-act="setup"]'), '初期設定を開く'); await sleep(500);
  check(/設定ファイルの置き場所/.test(text(w, '#suBody')) && !!$(w, '#suBody [data-su="shared"]'), '初期設定の画面でツールのフォルダを選べる');
  click(w, $(w, '#suClose'), '閉じる'); await sleep(300);
  check(!$(w, '[data-act="shared-stop"]'), '設定ファイルを使うのをやめるボタンはない');
}

async function batchRun() {
  log('== 見回りで増えた写真を1枚ずつ記録');
  const w = makeDom('?demo');
  await sleep(1500);
  const cam = w.CM.settings.cameras.find((c) => c.enabled) || w.CM.settings.cameras[0];
  const r = w.CM.runtime(cam.id);
  const ymd = (t) => w.CMUtil.ymd(new Date(t));
  // 最後の記録のあとに写真が何枚か増えたところ(デモの写真は1分ごと)
  await w.CM.check(cam, Date.now());
  const lastKey = r.lastFile.lastModified;
  const day = ymd(Date.now());
  const before = new Set(w.CM.recordsFor(cam.id, day).map((x) => x.id));
  w.CMDemo.clock.offset = Date.now() + 3 * 60000 + 5000;
  await w.CM.check(cam, Date.now());
  const added = w.CM.recordsFor(cam.id, ymd(w.CMDemo.clock.offset)).concat(w.CM.recordsFor(cam.id, day)).filter((x) => !before.has(x.id) && x.file);
  const uniq = Array.from(new Map(added.map((x) => [x.id, x])).values());
  check(uniq.length >= 2 && uniq.length === r.lastBatch, '1回の見回りで、増えていた写真の数だけ記録ができる: ' + uniq.length + '件');
  check(uniq.every((x) => x.taken === x.lastModified && x.taken > lastKey && !x.catchup), 'どの記録も写真の時刻で付き、さかのぼり扱いではない');
  check(new Set(uniq.map((x) => x.file)).size === uniq.length, '同じ写真を二重に記録しない');
  const n2 = r.lastBatch;
  const cnt = w.CM.recordsFor(cam.id, ymd(w.CMDemo.clock.offset)).length;
  const lastRec = r.last;
  const rec = await w.CM.check(cam, Date.now());
  check(rec === null && w.CM.recordsFor(cam.id, ymd(w.CMDemo.clock.offset)).length === cnt && r.last === lastRec && w.CM.cameraState(cam) !== 'fail',
    'もう増えていなければ何も記録せず、最後の写真のまま(取得失敗にしない)');
  // フォルダが一時的に開けないときも、記録・アラート・失敗の状態にしない
  const alertsBefore = w.CM.alerts.length;
  const origDir = w.CM.camDirs[cam.id];
  w.CM.camDirs[cam.id] = { kind: 'directory', name: 'x', async *entries() { throw new Error('開けない'); }, async getFileHandle() { throw new Error('開けない'); }, async getDirectoryHandle() { throw new Error('開けない'); } };
  w.CMDemo.clock.offset += 60000;
  const rec2 = await w.CM.check(cam, Date.now());
  if (origDir) w.CM.camDirs[cam.id] = origDir; else delete w.CM.camDirs[cam.id];
  check(rec2 === null && w.CM.alerts.length === alertsBefore && r.last === lastRec && w.CM.cameraState(cam) !== 'fail',
    'フォルダが開けないときも、記録・アラートなしで最後の写真のまま');
  w.CMDemo.clock.offset = null;
}


// 書き込める偽のフォルダ(本物のフォルダ選択の代わり)。中身は Map で持つ
/* 写真のフォルダを見張る。書く・消す・作る・書き込み許可を求める操作を log に残す */
function watchRO(h, log) {
  const bad = ['createWritable', 'removeEntry', 'move', 'remove', 'createSyncAccessHandle'];
  return new Proxy(h, {
    get(t, k) {
      const v = t[k];
      if (typeof k !== 'string' || typeof v !== 'function') return v;
      if (bad.indexOf(k) >= 0) log.push(k);
      return function (...a) {
        if ((k === 'getFileHandle' || k === 'getDirectoryHandle') && a[1] && a[1].create) log.push(k + ' create');
        if ((k === 'requestPermission' || k === 'queryPermission') && a[0] && a[0].mode === 'readwrite') log.push(k + ' readwrite');
        const r = v.apply(t, a);
        const wrap = (x) => (x && typeof x === 'object' && (x.kind === 'directory' || x.kind === 'file') ? watchRO(x, log) : x);
        if (r && typeof r.then === 'function') return r.then(wrap);
        if (r && r[Symbol.asyncIterator]) return (async function* () { for await (const e of r) yield Array.isArray(e) ? [e[0], wrap(e[1])] : wrap(e); })();
        return r;
      };
    },
  });
}

/* ツールのフォルダの設定を、全体のファイルとカメラごとのファイルから1つにまとめて読む(前の版の1つのファイルも読む) */
const camFileName = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_') + '.json';
function readSet(dir) {
  const t = dir.text('camera-monitor-settings.json');
  if (t == null) return null;
  const o = JSON.parse(t);
  if (o.format === 2) {
    const cd = dir.dirs.get('cameras');
    o.cameras = o.cameras.map((e) => JSON.parse(cd.text(camFileName(e.id))));
  }
  return o;
}

function fakeFs(w, name, log) {
  const nf = () => { const e = new Error('ない'); e.name = 'NotFoundError'; return e; };
  const mkFile = (dir, n) => ({
    kind: 'file', name: n,
    getFile: async () => { const v = dir.files.get(n); if (v == null) throw nf(); return new w.File([v.data], n, { lastModified: v.mt }); },
    createWritable: async () => {
      const parts = [];
      return {
        write: async (b) => { parts.push(b); },
        close: async () => {
          const bin = parts.some((p) => typeof p !== 'string' && !/json|text/.test(p.type || ''));
          let data;
          if (bin) data = new w.Blob(parts);
          else { const t = []; for (const p of parts) t.push(typeof p === 'string' ? p : await p.text()); data = t.join(''); }
          dir.files.set(n, { data: data, mt: Date.now() }); if (log) log.push(dir.path + n);
        },
      };
    },
  });
  const mkDir = (dname, path) => {
    const d = {
      kind: 'directory', name: dname, path, files: new Map(), dirs: new Map(), perm: 'granted', writePerm: 'prompt', asked: [],
      async *entries() { for (const k of d.dirs.keys()) yield [k, d.dirs.get(k)]; for (const k of d.files.keys()) yield [k, mkFile(d, k)]; },
      async getFileHandle(n, o) { if (!d.files.has(n)) { if (!(o && o.create)) throw nf(); d.files.set(n, { data: '', mt: Date.now() }); } return mkFile(d, n); },
      async getDirectoryHandle(n, o) { if (!d.dirs.has(n)) { if (!(o && o.create)) throw nf(); d.dirs.set(n, mkDir(n, path + n + '/')); } return d.dirs.get(n); },
      async removeEntry(n) { d.files.delete(n); d.dirs.delete(n); },
      async queryPermission(o) { return o && o.mode === 'readwrite' ? d.writePerm : d.perm; },
      async requestPermission(o) { d.asked.push(o && o.mode); if (o && o.mode === 'readwrite') { if (d.writePerm === 'prompt') d.writePerm = 'granted'; return d.writePerm; } return d.perm; },
      text(n) { const v = d.files.get(n); return v ? v.data : null; },
    };
    return d;
  };
  return mkDir(name, name + '/');
}

async function splitRun() {
  log('== 設定ファイルをカメラごとに分ける(前の版の1つのファイルから自動で移す)');
  const camOf = (id, name) => ({ id: id, no: 1, name: name, path: 'D:\\カメラ写真\\' + id, interval: 5, enabled: true });
  const W = {};
  const boot = (meta, ls) => makeDom('', (win) => {
    win.localStorage.setItem('cm.setupAt', String(Date.now()));
    win.localStorage.setItem('cm.pc', 'テストPC');
    if (ls) Object.keys(ls).forEach((k) => win.localStorage.setItem(k, ls[k]));
    W.File = win.File;
    win.showDirectoryPicker = async (o) => { throw new Error('想定外のフォルダ選択: ' + (o && o.id)); };
    win.__afterStorage = (ww) => {
      ww.CMStorage.meta.get = async (k) => meta.get(k);
      ww.CMStorage.meta.set = async (k, v) => { meta.set(k, v); };
      ww.CMStorage.meta.del = async (k) => { meta.delete(k); };
    };
  });
  const FILE = 'camera-monitor-settings.json';
  const writes = [];
  const share = fakeFs(W, 'tool', writes); share.writePerm = 'granted';
  const store = fakeFs(W, '記録'); store.writePerm = 'granted';
  const oldText = JSON.stringify({ appName: '前の版の1つのファイル', cameras: [camOf('cam_a', '入口'), camOf('cam_b', '裏口')] }, null, 2);
  // 読むだけのPC(書き込みの許可がない)では、前の版の形のまま読んで動く
  {
    const meta = new Map([['storage', 'folder'], ['recordDir', store], ['sharedDir', share]]);
    share.writePerm = 'prompt';
    share.files.set(FILE, { data: oldText, mt: Date.now() - 60000 });
    const w = boot(meta); await sleep(1200);
    check(w.CM.settings.cameras.length === 2 && w.CM.settings.cameras[1].name === '裏口', '書けないPCでも、前の版の1つのファイルを読める');
    check(share.text(FILE) === oldText && !share.dirs.get('cameras'), '書けないPCでは、ファイルを分けない(何も書かない)');
    w.close();
  }
  // 書けるPCで開くと、自動でカメラごとのファイルに分ける
  share.writePerm = 'granted';
  const meta = new Map([['storage', 'folder'], ['recordDir', store], ['sharedDir', share]]);
  const w = boot(meta); await sleep(1500);
  {
    const main = JSON.parse(share.text(FILE));
    const cd = share.dirs.get('cameras');
    check(main.format === 2 && main.cameras.length === 2 && !main.cameras[0].path && main.appName === '前の版の1つのファイル', '全体のファイルには、全体の設定とカメラの並びだけが入る');
    check(!!cd && JSON.parse(cd.text('cam_a.json')).name === '入口' && JSON.parse(cd.text('cam_b.json')).path === 'D:\\カメラ写真\\cam_b', 'カメラごとに cameras/カメラのID.json ができる');
    check(share.text('camera-monitor-settings.v1-backup.json') === oldText, '分ける前のファイルを控えとして一度だけ残す');
    check(w.CM.settings.cameras.length === 2 && w.CM.settings.appName === '前の版の1つのファイル' && w.CM.shared.split, '分けても設定はそのまま');
    check(/カメラごとに分けました/.test(text(w, '#toasts')), '分けたことを知らせる');
    check(!w.CM.sharedDiffers() && !/設定ファイルと違います/.test(text(w, '#banners')), '分けたあとも「違います」は出ない');
  }
  // カメラ1台の設定を変えると、そのカメラのファイルだけを書く
  {
    writes.length = 0;
    const next = JSON.parse(JSON.stringify(w.CM.settings)); next.cameras[0].interval = 30;
    await w.CM.applySettings(next); await sleep(300);
    check(writes.length === 1 && writes[0] === 'tool/cameras/cam_a.json', 'カメラ1台を変えると、そのカメラのファイルだけ書く: ' + writes.join(', '));
    check(JSON.parse(share.dirs.get('cameras').text('cam_a.json')).interval === 30, '変えた値がカメラのファイルに入る');
    writes.length = 0;
    const n2 = JSON.parse(JSON.stringify(w.CM.settings)); n2.appName = '全体を変えた';
    await w.CM.applySettings(n2); await sleep(300);
    check(writes.length === 1 && writes[0] === 'tool/' + FILE, '全体の設定を変えると、全体のファイルだけ書く: ' + writes.join(', '));
  }
  // 別のPCが同時に別のカメラを変えても、どちらの変更も消えない
  {
    const ls = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); ls[k] = w.localStorage.getItem(k); }
    const wb = boot(new Map([['storage', 'folder'], ['recordDir', fakeFs(W, '記録B')], ['sharedDir', share]])); await sleep(1500);
    check(wb.CM.settings.appName === '全体を変えた' && wb.CM.settings.cameras[0].interval === 30, 'ほかのPCでも、分けたファイルから同じ設定になる');
    const na = JSON.parse(JSON.stringify(w.CM.settings)); na.cameras[0].name = '入口(PC A)';
    const nb = JSON.parse(JSON.stringify(wb.CM.settings)); nb.cameras[1].name = '裏口(PC B)';
    await w.CM.applySettings(na); await sleep(200);
    share.dirs.get('cameras').files.get('cam_a.json').mt += 1000;
    await wb.CM.applySettings(nb); await sleep(300);
    const set = readSet(share);
    check(set.cameras[0].name === '入口(PC A)' && set.cameras[1].name === '裏口(PC B)', '別のカメラなら、2台のPCが同時に変えても両方の変更が残る');
    check(!wb.CM.shared.conflict && !$(wb, '[data-notice="shared-conflict"]'), '別のカメラなら、衝突にしない');
    check(wb.CM.settings.cameras[0].name === '入口(PC A)', '書いたあとに読み直すので、PC BにもPC Aの変更が入る');
    // 同じカメラを同時に変えたら、上書きしない
    share.dirs.get('cameras').files.get('cam_b.json').mt += 1000;
    const na2 = JSON.parse(JSON.stringify(w.CM.settings)); na2.cameras[1].interval = 99;
    await w.CM.applySettings(na2); await sleep(300);
    check(w.CM.shared.conflict && JSON.parse(share.dirs.get('cameras').text('cam_b.json')).interval !== 99, '同じカメラのファイルをほかのPCが先に変えていたら、上書きしない');
    await w.CM.loadShared(true); await sleep(200);
    check(!w.CM.shared.conflict && w.CM.settings.cameras[1].name === '裏口(PC B)', '設定ファイルに合わせると、ほかのPCの変更になる');
    wb.close();
  }
  // カメラを消すと、そのカメラのファイルも消す。足すとファイルが増える
  {
    const n = JSON.parse(JSON.stringify(w.CM.settings)); n.cameras = n.cameras.filter((c) => c.id !== 'cam_b');
    await w.CM.applySettings(n); await sleep(300);
    check(!share.dirs.get('cameras').files.has('cam_b.json') && JSON.parse(share.text(FILE)).cameras.length === 1, 'カメラを消すと、そのカメラのファイルも消える');
    const n2 = JSON.parse(JSON.stringify(w.CM.settings)); n2.cameras.push(camOf('cam_c', '倉庫'));
    await w.CM.applySettings(n2); await sleep(300);
    check(JSON.parse(share.dirs.get('cameras').text('cam_c.json')).name === '倉庫', 'カメラを足すと、そのカメラのファイルができる');
  }
  // カメラのファイルがなくなったら、読めないと知らせて、勝手に書き直さない
  {
    share.dirs.get('cameras').files.delete('cam_c.json');
    check((await w.CM.loadShared(false)) === 'error' && /cam_c\.json/.test(w.CM.shared.error || ''), 'カメラのファイルがないと、どのファイルかを出す');
    await sleep(300);
    check(/設定ファイルを読めませんでした/.test(text(w, '[data-notice="shared"]')), '読めないことを上に出す');
    const n = JSON.parse(JSON.stringify(w.CM.settings)); n.appName = '読めないときに変えた';
    await w.CM.applySettings(n); await sleep(300);
    check(!share.dirs.get('cameras').files.has('cam_c.json') && JSON.parse(share.text(FILE)).appName === '全体を変えた', '読めないときは、勝手に書き直さない');
    // 「設定ファイルに書き込む」でこのPCの設定で全部を書き直せる
    await w.CM.writeSharedFile(true); await sleep(200);
    check(JSON.parse(share.dirs.get('cameras').text('cam_c.json')).name === '倉庫' && w.CM.shared.status !== 'error', '「設定ファイルに書き込む」で、カメラのファイルも書き直せる');
  }
  // 書き出しは全部を1つのファイルにまとめる。置くと、また分ける
  {
    const ex = JSON.parse(w.CM.sharedExportText());
    check(!ex.format && ex.cameras.length === 2 && ex.cameras[0].path, '書き出す設定は、カメラも入った1つのファイル');
    share.files.set(FILE, { data: JSON.stringify(Object.assign(ex, { appName: '手で置いたファイル' })), mt: Date.now() + 30000 });
    w.CM.shared.readAt = 0;
    await w.CM.tick(); await sleep(600);
    check(w.CM.settings.appName === '手で置いたファイル' && JSON.parse(share.text(FILE)).format === 2, '1つのファイルを手で置くと、読み込んで、またカメラごとに分ける');
  }
  check(!/カメラ写真/.test(writes.join(',')), '写真のフォルダには何も書かない');
  w.close();
}

async function setupRun() {
  log('== 初期設定を最初から通しでやる(書き込める偽フォルダ)');
  const meta = new Map();
  const writes = [];
  let share, store, store2, w;
  const pick = { queue: [] };
  const boot = (lsCopy) => makeDom('', (win) => {
    if (lsCopy) Object.keys(lsCopy).forEach((k) => win.localStorage.setItem(k, lsCopy[k]));
    win.showDirectoryPicker = async (o) => {
      const id = o && o.id;
      if (id === 'cm-shared') return share;
      if (id === 'cm-records') return pick.queue.shift() || store;
      if (id === 'cm-camera') return win.CMDemo.sourceRoot.getDirectoryHandle('camera01');
      throw new Error('想定外のフォルダ選択: ' + id);
    };
    win.__afterStorage = (ww) => {
      ww.CMStorage.meta.get = async (k) => meta.get(k);
      ww.CMStorage.meta.set = async (k, v) => { meta.set(k, v); };
      ww.CMStorage.meta.del = async (k) => { meta.delete(k); };
    };
  });
  w = boot();
  share = fakeFs(w, '共有', writes);
  store = fakeFs(w, '記録', writes);
  await sleep(800);
  click(w, $(w, '#banners [data-act="setup"]'), '初期設定を始める'); await sleep(500);
  check(/このPCの初期設定/.test(text(w, '.modal')), '初期設定の画面が開く');
  // 1. ツールのフォルダ(まだ設定ファイルがない)
  click(w, $(w, '[data-su="shared"]'), 'ツールのフォルダを選ぶ'); await sleep(600);
  {
    const made = share.text(w.CM.SHARED_FILE);
    check(w.CM.sharedRoot === share && made && Array.isArray(readSet(share).cameras), '空のツールのフォルダを選ぶだけで ' + w.CM.SHARED_FILE + ' が作られる');
    check(share.asked.indexOf('readwrite') >= 0, '作る前にツールのフォルダへの書き込みの許可を求める');
    check(w.CM.shared.status === 'applied' || w.CM.shared.status === 'same', '作ったあとは共有の設定を読めている: ' + w.CM.shared.status);
    check(!$(w, '[data-su="shared-create"]') && !w.CM.shared.writeError, '作ったので作るボタンもエラーも出ない');
    check(/作りました/.test(text(w, '#toasts') + text(w, 'body')), '作ったことを知らせる');
  }
  // 2. PCの名前
  $(w, '#suPc').value = '検証PC-1';
  click(w, $(w, '[data-su="pc"]'), 'PCの名前'); await sleep(300);
  // 3. 写真のフォルダはカメラを足すときに選ぶ
  check(/カメラを追加するときに/.test(text(w, '#suBody')), '写真のフォルダはカメラごとに選ぶと書いてある');
  // 4. 記録の保存先をこのPCのフォルダに
  click(w, $(w, '[data-su="store-folder"]'), '保存先のフォルダを選ぶ'); await sleep(800);
  check(w.CM.backend && w.CM.backend.kind === 'folder', '保存先がフォルダになる');
  check(!store.text('settings.json'), '保存先のフォルダに設定は置かない(設定は設定ファイル1つだけ)');
  check(store.dirs.has('records') && store.dirs.has('alerts'), '保存先の中に records と alerts のフォルダができる');
  check(/settings\.json/.test(text(w, '#suBody')), '初期設定の画面に設定ファイルの置き場所が出る');
  // 5. 設定ファイルにPC名は入らない(PC名はこのPCだけ)
  check(share.text(w.CM.SHARED_FILE).indexOf('検証PC-1') < 0, '設定ファイルにPC名は入らない');
  check($$(w, '.su-list td.st.todo').length === 0, 'すべての項目が済みになる: ' + $$(w, '.su-list td.st.todo').length);
  click(w, $(w, '#suDone'), '初期設定を終える'); await sleep(400);
  check(w.CM.setupDoneAt() && !/初期設定/.test(text(w, '#banners')), '終えると案内が消える');
  // 6. カメラを1台足す → 保存先の settings.json と、設定ファイルにも入る
  click(w, $(w, '#view [data-act="addcam"]'), 'カメラを追加'); await sleep(500);
  $(w, '#cName').value = '入口';
  $(w, '#cPath').value = 'D:\\カメラ写真\\camera01';
  click(w, $(w, '#cPickDir'), 'フォルダを選ぶ'); await sleep(800);
  click(w, $(w, '#cSave'), '追加する'); await sleep(800);
  check(w.CM.camReady(w.CM.settings.cameras[0]), '選んだフォルダで読める');
  check(!store.text('settings.json'), 'カメラを足しても保存先には設定を置かない');
  // 6c. マスター写真: 初期設定で master フォルダができ、カメラ名のファイル名で写す
  {
    check(share.dirs.has('master'), '初期設定でツールのフォルダの中に master フォルダができる');
    const cid = w.CM.settings.cameras[0].id;
    w.CMUI.selectCam && w.CMUI.selectCam(cid);
    click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
    click(w, $(w, '#editCam'), '編集'); await sleep(800);
    check(/未設定/.test(text(w, '#cMasterInfo')), 'マスター写真が未設定と出る: ' + text(w, '#cMasterInfo'));
    click(w, $(w, '#cMasterShown'), '表示中の写真にする'); await sleep(600);
    check(/master\/入口\.jpg/.test(text(w, '#cMasterInfo')), '保存すると master/入口.jpg に写すと出る: ' + text(w, '#cMasterInfo'));
    click(w, $(w, '#cSave'), '保存する'); await sleep(800);
    const md = share.dirs.get('master');
    check(md && md.files.has('入口.jpg') && w.CM.camera(cid).master && w.CM.camera(cid).master.file === '入口.jpg', 'ツールのフォルダの master に 入口.jpg ができ、設定に入る');
    check(readSet(share).cameras[0].master && readSet(share).cameras[0].master.file === '入口.jpg', 'カメラの設定ファイルにもマスター写真の名前が入る');
    click(w, $(w, '#editCam'), '編集'); await sleep(800);
    $(w, '#cName').value = '入口(東)';
    click(w, $(w, '#cSave'), '保存する'); await sleep(800);
    check(md.files.has('入口(東).jpg') && !md.files.has('入口.jpg') && w.CM.camera(cid).master.file === '入口(東).jpg', 'カメラ名を変えるとマスター写真の名前も変わる');
    click(w, $(w, '#editCam'), '編集'); await sleep(400);
    $(w, '#cName').value = '入口';
    click(w, $(w, '#cSave'), '保存する'); await sleep(800);
    check(md.files.has('入口.jpg') && w.CM.camera(cid).master.file === '入口.jpg', '名前を戻すとマスター写真の名前も戻る');
  }
  check(readSet(share).cameras.length === 1, 'カメラを足すと設定ファイルにも自動で入る');
  check(!/設定ファイルと違います/.test(text(w, '#banners')) && !$(w, '[data-notice="shared-write"]'), '自動で書いたので「違います」も書けない知らせも出ない');
  // 6b. ほかのPCが先に設定ファイルを書き換えていたら、上書きしない
  {
    // ほかのPCが、このカメラのファイル(cameras/カメラのID.json)を書き換えた
    const cid = w.CM.settings.cameras[0].id;
    const cdir = share.dirs.get('cameras');
    const fn = camFileName(cid);
    const other = JSON.parse(cdir.text(fn));
    other.name = '入口(ほかのPCで変更)';
    cdir.files.set(fn, { data: JSON.stringify(other), mt: Date.now() + 5000 });
    const next = JSON.parse(JSON.stringify(w.CM.settings)); next.cameras[0].interval = 120;
    await w.CM.applySettings(next); await sleep(300);
    check(readSet(share).cameras[0].name === '入口(ほかのPCで変更)', 'ほかのPCが先に変えていたら、設定ファイルを上書きしない');
    check(!!$(w, '[data-notice="shared-conflict"]'), 'そのことを上に出す');
    click(w, $(w, '[data-notice="shared-conflict"] [data-act="shared-write"]'), 'このPCの設定で上書きする'); await sleep(300);
    check(/全員/.test(text(w, '#dialogRoot')), '上書きの前に全員に効くことを確かめる');
    click(w, $(w, '#dialogRoot [data-r="1"]'), '書き込む'); await sleep(600);
    const now = readSet(share).cameras[0];
    check(now.name === '入口' && now.interval === 120, '上書きすると設定ファイルがこのPCの設定になる');
    check(!$(w, '[data-notice="shared-conflict"]') && !/設定ファイルと違います/.test(text(w, '#banners')), '上書きしたら知らせが消える');
  }
  // 7. 開き直す(同じPC)。保存先・共有・親フォルダを覚えている
  const ls = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); ls[k] = w.localStorage.getItem(k); }
  w.close();
  store.writePerm = 'prompt'; share.perm = 'prompt'; share.writePerm = 'prompt'; // ブラウザを開き直すと、フォルダの使用許可を聞き直されることがある
  const w2 = boot(ls);
  await sleep(1000);
  check(!!$(w2, '#banners [data-act="reconnect"]'), '開き直したら、フォルダの使用をもう一度許可する案内が出る');
  share.perm = 'granted';
  click(w2, $(w2, '#banners [data-act="reconnect"]'), '許可する'); await sleep(1000);
  check(!$(w2, '#banners [data-act="reconnect"]'), '許可すると案内が消える');
  check(share.writePerm === 'granted', '許可するとき、ツールのフォルダへの書き込みも許可してもらう');
  check(w2.CM.backend && w2.CM.backend.kind === 'folder' && w2.CM.settings.cameras.length === 1, '開き直しても保存先のフォルダの設定で動く');
  check(w2.CM.sharedRoot === share && (w2.CM.shared.status === 'same' || w2.CM.shared.status === 'applied'), '開き直しても共有の設定を読む: ' + w2.CM.shared.status);
  check(!/初期設定/.test(text(w2, '#banners')), '開き直しても初期設定の案内は出ない');
  check(w2.CM.camReady(w2.CM.settings.cameras[0]) && !$(w2, '[data-notice="camdir"]'), '開き直してもカメラのフォルダを覚えている');
  w2.CM.rt[w2.CM.settings.cameras[0].id].nextDue = Date.now() - 1;
  await w2.CM.tick(); await sleep(800);
  check(w2.CM.runtime(w2.CM.settings.cameras[0].id).last, '開き直したあとも予定どおり取得する');
  // 8. 別のPC(何も覚えていない)で、ツールのフォルダを選ぶだけで同じカメラになる
  meta.clear();
  const w3 = boot();
  await sleep(800);
  click(w3, $(w3, '#banners [data-act="setup"]'), '別のPCで初期設定'); await sleep(500);
  click(w3, $(w3, '[data-su="shared"]'), 'ツールのフォルダを選ぶ'); await sleep(600);
  check(w3.CM.settings.cameras.length === 1 && w3.CM.settings.cameras[0].name === '入口', '別のPCでも共有の設定のカメラになる');
  check(!$(w3, '[data-su="shared-create"]'), 'ファイルがあれば作るボタンは出ない');
  check(text(w3, '#suBody').indexOf('D:\\カメラ写真\\camera01') >= 0 && /このPCでは未選択/.test(text(w3, '#suBody')), '別のPCでは、どのフォルダを選べばよいかパスが出る');
  check(/D:\\カメラ写真\\camera01/.test(text(w3, '[data-notice="camdir"]')), '上の帯にもパスが出る');
  check(!w3.CM.camReady(w3.CM.settings.cameras[0]), '別のPCでは、フォルダを選ぶまで取得しない');
  click(w3, $(w3, '[data-su="camdir"]'), '別のPCでカメラのフォルダを選ぶ'); await sleep(600);
  check(w3.CM.camReady(w3.CM.settings.cameras[0]) && w3.CM.settings.cameras[0].path === 'D:\\カメラ写真\\camera01', '別のPCでもフォルダを選ぶと読める');
  click(w3, $(w3, '#suDone'), '終える'); await sleep(300);
  check(!$(w3, '[data-notice="camdir"]'), 'フォルダを選んだら帯は出ない');
  click(w3, $(w3, '.tab[data-tab="settings"]'), '設定タブ'); await sleep(300);
  click(w3, $(w3, '#view [data-act="setup"]'), '初期設定を開き直す'); await sleep(500);
  // 9. 書き込みを断られたとき
  const share2 = fakeFs(w3, '共有2');
  share2.writePerm = 'denied';
  share = share2;
  click(w3, $(w3, '[data-su="shared"]'), '別のツールのフォルダを選ぶ(書き込みは断られる)'); await sleep(600);
  check(!share2.text(w3.CM.SHARED_FILE), '書き込みを許可されなければ作らない');
  check(!!$(w3, '[data-notice="shared-write"]') && /許可/.test(text(w3, '[data-notice="shared-write"]')), '作れなかったことと理由(許可)を上に出す');
  check(!!$(w3, '[data-su="shared-create"]'), '後から作り直すボタンが残る');
  w3.close();
}

async function legacyRun() {
  log('== 設定は設定ファイル1つだけ(前の版の控えを一度だけ使う)');
  const camOf = (name) => ({ id: 'cam_old1', no: 1, name: name, path: 'D:\\カメラ写真\\camera01', interval: 5, enabled: true });
  const legacyText = (name) => JSON.stringify({ appName: '前の版の設定', cameras: [camOf(name)] });
  const W = {};
  const boot = (meta, picks) => makeDom('', (win) => {
    win.localStorage.setItem('cm.setupAt', String(Date.now()));
    win.localStorage.setItem('cm.pc', 'テストPC');
    W.File = win.File;
    win.showDirectoryPicker = async (o) => {
      const id = o && o.id;
      if (picks && picks[id]) return picks[id];
      throw new Error('想定外のフォルダ選択: ' + id);
    };
    win.__afterStorage = (ww) => {
      ww.CMStorage.meta.get = async (k) => meta.get(k);
      ww.CMStorage.meta.set = async (k, v) => { meta.set(k, v); };
      ww.CMStorage.meta.del = async (k) => { meta.delete(k); };
    };
  });
  // A. ツールのフォルダは選んであるが設定ファイルがない → 控えで一度だけ作り、控えを消す
  {
    const meta = new Map();
    const share = fakeFs(W, 'tool'); share.writePerm = 'granted';
    const store = fakeFs(W, '記録'); store.writePerm = 'granted';
    store.files.set('settings.json', { data: legacyText('入口'), mt: Date.now() - 86400000 });
    meta.set('storage', 'folder'); meta.set('recordDir', store); meta.set('sharedDir', share);
    const w = boot(meta, typeof picks === 'undefined' ? null : picks); await sleep(1200);
    const made = share.text(w.CM.SHARED_FILE);
    check(!!made && readSet(share).cameras[0].name === '入口', '設定ファイルがなければ、前の版の控えから一度だけ作る');
    check(!store.text('settings.json'), '作ったら、PCの中の控えは消す');
    check(w.CM.settings.cameras.length === 1 && w.CM.settings.appName === '前の版の設定', '画面は控えの内容のまま');
    w.close();
  }
  // B. 設定ファイルがある → 控えは使わずに消す
  {
    const meta = new Map();
    const share = fakeFs(W, 'tool'); share.writePerm = 'granted';
    const store = fakeFs(W, '記録'); store.writePerm = 'granted';
    share.files.set('camera-monitor-settings.json', { data: JSON.stringify({ appName: '設定ファイルの設定', cameras: [camOf('ファイルのカメラ')] }), mt: Date.now() - 1000 });
    store.files.set('settings.json', { data: legacyText('古い控え'), mt: Date.now() - 86400000 });
    meta.set('storage', 'folder'); meta.set('recordDir', store); meta.set('sharedDir', share);
    const w = boot(meta, typeof picks === 'undefined' ? null : picks); await sleep(1200);
    check(w.CM.settings.appName === '設定ファイルの設定' && w.CM.settings.cameras[0].name === 'ファイルのカメラ', '設定ファイルがあれば、その内容だけを使う');
    check(!store.text('settings.json'), '設定ファイルがあれば、PCの中の控えは消す');
    check(readSet(share).appName === '設定ファイルの設定', '設定ファイルは控えで上書きしない');
    // 設定を変えると設定ファイルにだけ書く
    const next = JSON.parse(JSON.stringify(w.CM.settings)); next.appName = '変えた名前';
    await w.CM.applySettings(next); await sleep(300);
    check(readSet(share).appName === '変えた名前' && !store.text('settings.json'), '設定を変えると設定ファイルにだけ書く');
    w.close();
    // 開き直して許可が切れていたら、設定は読めないことを出し、許可すると設定ファイルから読む
    share.perm = 'prompt'; share.writePerm = 'prompt';
    const w2 = boot(meta); await sleep(1200);
    check(w2.CM.settings.cameras.length === 0 && !!$(w2, '#banners [data-act="reconnect"]'), '許可が切れていると設定は読めず、許可する案内が出る(PCの中の控えは使わない)');
    share.perm = 'granted';
    click(w2, $(w2, '#banners [data-act="reconnect"]'), '許可する'); await sleep(800);
    check(w2.CM.settings.appName === '変えた名前' && w2.CM.settings.cameras.length === 1, '許可すると設定ファイルの設定になる');
    w2.close();
  }
  // C. ツールのフォルダをまだ選んでいない → 控えを表示し、選ぶとその内容で作る
  {
    const meta = new Map();
    const picks = {};
    const share = fakeFs(W, 'tool');
    const store = fakeFs(W, '記録'); store.writePerm = 'granted';
    picks['cm-shared'] = share;
    store.files.set('settings.json', { data: legacyText('選ぶ前のカメラ'), mt: Date.now() - 86400000 });
    meta.set('storage', 'folder'); meta.set('recordDir', store);
    const w = boot(meta, typeof picks === 'undefined' ? null : picks); await sleep(1200);
    check(w.CM.settings.cameras[0].name === '選ぶ前のカメラ' && /前の版でこのPCに置いていた設定/.test(text(w, '[data-notice="tool"]')), 'ツールのフォルダがまだなら、控えの内容を出して選ぶよう知らせる');
    click(w, $(w, '[data-notice="tool"] [data-act="shared-choose"]'), 'このHTMLがあるフォルダを選ぶ'); await sleep(800);
    check((readSet(share) || {}).cameras[0].name === '選ぶ前のカメラ', '選ぶと控えの内容で設定ファイルを作る');
    check(!store.text('settings.json') && !$(w, '[data-notice="tool"]'), '作ったら控えを消し、知らせも消える');
    w.close();
  }
  // D. 何もない新しいPCでツールのフォルダを選ぶ前は、保存されないことを知らせる
  {
    const meta = new Map();
    const w = boot(meta); await sleep(1200);
    check(/選ぶまで、設定は保存されません/.test(text(w, '[data-notice="tool"]')), 'ツールのフォルダを選ぶまで設定は保存されないと知らせる');
    w.close();
  }
}

async function naokiFlow() {
  log('== 本人の手順どおり: 初期化 → 初期設定 → 写真のあるカメラを追加 → 監視範囲 → 検査し直す → ライブ → 開き直す → また初期化');
  const meta = new Map();
  const W = {};
  const fidb = require('fake-indexeddb');
  const idb = new fidb.IDBFactory();
  const roLog = [];
  const tool = fakeFs(W, 'camera-monitor');
  const photos = fakeFs(W, 'cam9');
  const H = 3600000;
  const t0 = Date.now() - 3 * 86400000; // 3日前から1時間おき(コピーした写真は古い更新日時のまま)
  const shot = (on) => JSON.stringify({ visitor: false, leds: [{ x: 0.08, y: 0.08, w: 0.14, h: 0.14, on: on }, { x: 0.58, y: 0.48, w: 0.14, h: 0.14, on: true }] });
  [true, true, true, false, false, false].forEach((on, i) => photos.files.set('p0' + (i + 1) + '.jpg', { data: shot(on), mt: t0 + i * H }));
  let ls = {};
  const boot = () => makeDom('', (win) => {
    Object.keys(ls).forEach((k) => win.localStorage.setItem(k, ls[k]));
    win.indexedDB = idb;
    W.File = win.File;
    win.showDirectoryPicker = async (o) => {
      const id = o && o.id;
      if (id === 'cm-shared') return tool;
      if (id === 'cm-camera') return watchRO(photos, roLog);
      throw new Error('想定外のフォルダ選択: ' + id);
    };
    win.__afterStorage = (ww) => {
      ww.CMStorage.meta.get = async (k) => meta.get(k);
      ww.CMStorage.meta.set = async (k, v) => { meta.set(k, v); };
      ww.CMStorage.meta.del = async (k) => { meta.delete(k); };
    };
  });
  const saveLs = (w) => { ls = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); ls[k] = w.localStorage.getItem(k); } };
  const rows = (w) => $$(w, '#view tr[data-alertrow]').length;
  const badge = (w) => { const b = $(w, '#alertBadge'); return b && !b.classList.contains('hidden') ? Number(b.textContent) : 0; };
  const toAlertTab = async (w) => { click(w, $(w, '.tab[data-tab="alert"]'), 'アラートタブ'); await sleep(400); };
  const ticker = (w) => { w.CMUI.tickNext(); return text(w, '#alertTicker'); };
  const addCam = async (w) => {
    if ($(w, '#view [data-act="addcam"]')) click(w, $(w, '#view [data-act="addcam"]'), 'カメラを追加');
    else { click(w, $(w, '.tab[data-tab="settings"]'), '設定タブ'); await sleep(300); click(w, $(w, '[data-act="addcam"]'), 'カメラを追加'); }
    await sleep(500);
    $(w, '#cPath').value = '\\\\server\\写真\\cam9';
    click(w, $(w, '#cPickDir'), 'フォルダを選ぶ'); await sleep(800);
    click(w, $(w, '#cSave'), '追加する'); await sleep(600);
    return w.CM.settings.cameras[w.CM.settings.cameras.length - 1];
  };
  const drawAreasAndRecheck = async (w, cam) => {
    // 監視範囲を描いた(L1=途中で消えるランプ、L2=ずっと点灯)ことにして、編集から保存 → 検査し直す
    const next = JSON.parse(JSON.stringify(w.CM.settings));
    const c = next.cameras.find((x) => x.id === cam.id);
    c.leds = [
      { id: 'L1', name: '範囲1', rect: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, threshold: 120 },
      { id: 'L2', name: '範囲2', rect: { x: 0.6, y: 0.5, w: 0.1, h: 0.1 }, threshold: 120 },
    ];
    await w.CM.applySettings(next);
    click(w, $(w, '.cam-item[data-cam="' + cam.id + '"]'), 'カメラを選ぶ'); await sleep(200);
    click(w, $(w, '.tab[data-tab="shoot"]'), '定期撮影'); await sleep(400);
    click(w, $(w, '#editCam'), '編集'); await sleep(400);
    change(w, $(w, '[data-led-th="0"]'), '110', 'しきい値'); await sleep(200);
    click(w, $(w, '#cSave'), '保存'); await sleep(600);
    check(/検査し直しますか/.test(text(w, '#dialogRoot')), '監視範囲を変えて保存すると、検査し直すか聞く');
    click(w, $(w, '#dialogRoot [data-r="1"]'), '検査し直す');
    for (let i = 0; i < 40 && (w.CM.rechecking[cam.id] || !/検査し直しました/.test(text(w, '#banners'))); i++) await sleep(200);
  };
  const resetUi = async (w, settings) => {
    click(w, $(w, '.tab[data-tab="settings"]'), '設定タブ'); await sleep(400);
    change(w, $(w, '#rsSettings'), !!settings, '設定も消す');
    change(w, $(w, '#rsRecords'), true, '記録も消す');
    click(w, $(w, '[data-act="reset-data"]'), '初期化'); await sleep(400);
    click(w, $(w, '#dialogRoot [data-r="1"]'), '初期化する'); await sleep(800);
  };

  // 1. はじめて開く → 初期設定
  let w = boot();
  await sleep(800);
  click(w, $(w, '#banners [data-act="setup"]'), '初期設定を始める'); await sleep(500);
  $(w, '#suPc').value = '本人PC';
  click(w, $(w, '[data-su="pc"]'), 'PCの名前'); await sleep(300);
  click(w, $(w, '[data-su="shared"]'), 'このHTMLがあるフォルダを選ぶ'); await sleep(800);
  click(w, $(w, '#suDone'), '初期設定を終える'); await sleep(400);
  // 2. 写真のあるフォルダでカメラを足す(監視範囲はまだない)
  let cam = await addCam(w);
  check(!!cam && w.CM.camReady(cam), 'カメラを追加できる');
  click(w, $(w, '#captureNow'), '今すぐ取得'); await sleep(1500);
  const recs = (ww, id) => [].concat(...Array.from(ww.CM.days.keys()).map((d) => ww.CM.recordsFor(id, d))).filter((r) => r.file);
  check(recs(w, cam.id).length === 6, '写真6枚を全部記録: ' + recs(w, cam.id).length);
  check(w.CM.alerts.length === 0, '監視範囲がないうちは、点灯・消灯のアラートはない');
  // 3. 監視範囲を描いて、検査し直す
  await drawAreasAndRecheck(w, cam);
  let led = w.CM.alerts.filter((a) => a.cameraId === cam.id && a.type === 'led');
  check(led.length === 1, '検査し直すと、点灯→消灯の写真のアラートを1件作る: ' + led.length);
  await toAlertTab(w);
  check(rows(w) === 1, 'アラートタブに出る: ' + rows(w) + '行');
  check(badge(w) === 1, 'タブの数字も1: ' + badge(w));
  check(/範囲1/.test(ticker(w)), '上の帯にも出る: ' + ticker(w).slice(0, 60));
  // 4. ライブ: 新しい写真で点灯に戻る(今の時刻)
  photos.files.set('p07.jpg', { data: shot(true), mt: Date.now() - 5000 });
  { const r = w.CM.runtime(cam.id); r.nextDue = Date.now() + H; r.quickAt = 0; }
  await w.CM.tick(); await sleep(800);
  led = w.CM.alerts.filter((a) => a.cameraId === cam.id && a.type === 'led');
  check(led.length === 2, 'ライブで新しい写真の消灯→点灯を見つけてアラートにする: ' + led.length);
  check($$(w, '#toasts .toast.alert').some((t) => /消灯→点灯/.test(t.textContent)), '画面に知らせが出る(確認を押すまで残る)');
  await toAlertTab(w);
  check(rows(w) === 2 && badge(w) === 2, 'アラートタブに2件、数字も2: ' + rows(w) + '/' + badge(w));
  // 5. ライブ: あとから入った古い日付の写真(3枚目と4枚目のあいだで消灯)
  photos.files.set('p03b.jpg', { data: shot(false), mt: t0 + 2 * H + 1800000 });
  { const r = w.CM.runtime(cam.id); r.quickAt = 0; }
  await w.CM.tick(); await sleep(800);
  led = w.CM.alerts.filter((a) => a.cameraId === cam.id && a.type === 'led');
  check(led.length === 3, 'あとから入った古い写真の点灯→消灯もアラートにする: ' + led.length);
  await toAlertTab(w);
  check(rows(w) === 3, '古い日時のアラートもタブに出る: ' + rows(w));
  // 6. 開き直す(同じPC)
  await sleep(2500);
  check((await w.CM.cacheInfo()).cams === 1, '記録した写真の一覧と写真の更新日時を、このPCのキャッシュに覚える');
  { const c = await w.CM.cacheInfo(); check(c.copies === 8, '取得して記録した写真の控えを、このPCに覚える(元の写真が読めないときのため): ' + c.copies + '枚'); }
  saveLs(w); w.close();
  w = boot(); await sleep(1500);
  await toAlertTab(w);
  check(w.CM.alerts.length === 3 && rows(w) === 3 && badge(w) === 3, '開き直してもアラートが残り、タブに出る: ' + w.CM.alerts.length + '/' + rows(w) + '/' + badge(w));
  check(w.CM.cacheStats.seenHit >= 1 && w.CM.cacheStats.read === 0, '開き直したときは、キャッシュを使って写真を読み直さない: 読んだ ' + w.CM.cacheStats.read + ' 枚 / 使い回し ' + w.CM.cacheStats.reused + ' 枚');
  {
    click(w, $(w, '.tab[data-tab="settings"]'), '設定タブ'); await sleep(500);
    check(/カメラ 1 台ぶん/.test(text(w, '#cacheInfo')), '設定タブにキャッシュの中身が出る: ' + text(w, '#cacheInfo'));
    click(w, $(w, '[data-act="clear-cache"]'), 'キャッシュを消す'); await sleep(500);
    check((await w.CM.cacheInfo()).cams === 0 && /まだ何も覚えていません/.test(text(w, '#cacheInfo')) && /キャッシュを消しました/.test(text(w, '#toasts')), '「キャッシュを消す」で消える');
    const before = w.CM.alerts.length;
    const readBefore = w.CM.cacheStats.read;
    await w.CM.check(w.CM.camera(cam.id), null, { onlyNew: true }); await sleep(300);
    check(w.CM.cacheStats.read - readBefore === 8, 'キャッシュを消したあとの確認では、写真の更新日時を全部読み直す: ' + (w.CM.cacheStats.read - readBefore));
    check(w.CM.alerts.length === before && recs(w, cam.id).length >= 0, 'キャッシュを消したあとの確認でも、同じ写真を二重に記録しない');
    let n = 0;
    for (const f of await w.CM.backend.list('records')) n += JSON.parse(await w.CM.backend.readText('records/' + f)).filter((r) => r.cameraId === cam.id && r.file).length;
    check(n === 8, '記録は写真8枚ぶんのまま: ' + n);
    await sleep(2500);
    check((await w.CM.cacheInfo()).cams === 1, '次の確認でキャッシュを作り直す');
  }
  // 6b. 写真があれば元の写真、元の写真が読めないときだけ、このPCに覚えた控え
  {
    click(w, $(w, '.cam-item[data-cam="' + cam.id + '"]'), 'カメラを選ぶ'); await sleep(200);
    click(w, $(w, '.tab[data-tab="shoot"]'), '定期撮影'); await sleep(600);
    const pic = () => $(w, '.shoot .mainimg > [data-file]');
    const shownName = pic() && pic().dataset.file;
    check(!!pic() && !!pic().querySelector('img') && !pic().classList.contains('from-copy') && !$(w, '.shoot .main-bar .copy-note'), '写真があるときは元の写真を表示し、控えの印は出さない: ' + shownName);
    await sleep(500);
    { const c = await w.CM.cacheInfo(); check(c.copies >= 1, '大きく表示した写真の控えも覚える(キャッシュを消したあと): ' + c.copies + '枚'); }
    const kept = photos.files.get(shownName);
    photos.files.delete(shownName); // 元の写真がフォルダから消された(外で消された)ことにする
    w.CM.forgetImage(w.CM.camera(cam.id), shownName);
    await w.CMUI.render(); await sleep(600);
    check(!!pic() && pic().dataset.file === shownName && pic().classList.contains('from-copy') && !!pic().querySelector('img') && /控えの写真/.test(text(w, '.shoot .main-bar')),
      '元の写真が読めないときだけ、控えの写真を出し、写真の下に「控えの写真(画質が落ちます)」と出す');
    check(!pic().querySelector('.gone') && !pic().querySelector('.copy-note'), '控えがあれば「消されています」にせず、写真の上には何も描かない');
    photos.files.set(shownName, kept); // また読めるようになった
    await w.CMUI.render(); await sleep(600);
    check(!!pic() && !pic().classList.contains('from-copy') && !$(w, '.shoot .main-bar .copy-note'), '元の写真がまた読めたら、元の写真に戻る');
    const camO = w.CM.camera(cam.id);
    w.CM.settings.numbers.cachePhotos = 2;
    for (const nm of ['p01.jpg', 'p02.jpg', 'p03.jpg']) await w.CM.keepPhotoCopy(camO, nm, new w.File([photos.files.get(nm).data], nm));
    const c2 = await w.CM.cacheInfo();
    check(c2.copies === 2 && !!(await w.CM.photoCopyUrl(camO, 'p03.jpg')) && !(await w.CM.photoCopyUrl(camO, 'p01.jpg')), '控えは決めた枚数まで覚え、古いものから消す: ' + c2.copies + '枚');
    w.CM.settings.numbers.cachePhotos = 500;
  }
  // 7. カメラで絞ってから、設定ごと初期化 → カメラを足し直す
  await toAlertTab(w);
  change(w, $(w, 'select[data-af="cam"]'), cam.id, 'カメラで絞る'); await sleep(200);
  change(w, $(w, 'select[data-af="stage"]'), w.CM.settings.stages[0].id, '状態で絞る'); await sleep(200);
  await resetUi(w, true);
  check(w.CM.alerts.length === 0 && w.CM.settings.cameras.length === 0, '設定ごと初期化すると、カメラもアラートも消える');
  check((await w.CM.cacheInfo()).cams === 0 && !w.localStorage.getItem('cm.cacheDirty'), '初期化すると、このPCのキャッシュも消える');
  check(roLog.length === 0, '写真のフォルダには何も書かない: ' + roLog.join(','));
  cam = await addCam(w);
  await sleep(1500);
  check(recs(w, cam.id).length === 8, '足し直すと、ボタンを押さなくても写真8枚を全部記録し直す: ' + recs(w, cam.id).length);
  await drawAreasAndRecheck(w, cam);
  led = w.CM.alerts.filter((a) => a.cameraId === cam.id && a.type === 'led');
  check(led.length === 2, '検査し直すと、写真の時刻の順で切り替わった2件(点灯→消灯、消灯→点灯): ' + led.length);
  await toAlertTab(w);
  check(rows(w) === 2 && badge(w) === 2, '消したカメラで絞ったままでも、アラートタブに出る: ' + rows(w) + '/' + badge(w));
  // 8. 記録だけ初期化(監視範囲は残る) → 次の確認で取り込み直す
  await resetUi(w, false);
  check(w.CM.alerts.length === 0 && w.CM.camera(cam.id), '記録だけ初期化すると、カメラと監視範囲は残る');
  check((await w.CM.cacheInfo()).cams === 0, '記録だけの初期化でも、キャッシュを消す');
  { const r = w.CM.runtime(cam.id); r.nextDue = Date.now() + H; r.quickAt = 0; }
  await w.CM.tick(); await sleep(2000);
  led = w.CM.alerts.filter((a) => a.cameraId === cam.id && a.type === 'led');
  check(recs(w, cam.id).length === 8 && led.length === 2, '数秒ごとの読み直しで取り込み直し、監視範囲を測ってアラートをタブに入れる: ' + recs(w, cam.id).length + '件 / ' + led.length);
  await toAlertTab(w);
  check(rows(w) === 2 && badge(w) === 2, 'アラートタブとタブの数字: ' + rows(w) + '/' + badge(w));
  check(roLog.length === 0, '最後まで写真のフォルダには何も書かない: ' + roLog.join(','));
  w.close();
}

async function panelRun() {
  log('== パネルの幅・高さ');
  const w = makeDom('?demo');
  Object.defineProperty(w, 'innerWidth', { value: 1600, configurable: true });
  // jsdom は並びを計算しないので、並んだ列の幅を決めて確かめる
  const keepCS = w.getComputedStyle.bind(w);
  w.getComputedStyle = (el) => {
    const cs = keepCS(el);
    if (el.classList && (el.classList.contains('shoot-top') || el.classList.contains('split'))) {
      const m = /minmax\(0, ([\d.]+)fr\) minmax\(0, ([\d.]+)fr\)/.exec(el.style.gridTemplateColumns || '');
      const a = m ? +m[1] : 600, b = m ? +m[2] : 400;
      return { gridTemplateColumns: (a * 1000 / (a + b)) + 'px ' + (b * 1000 / (a + b)) + 'px', columnGap: '12px', width: cs.width };
    }
    return cs;
  };
  await sleep(1500);
  for (let i = 0; i < 100 && !(w.CM.notices || []).some((x) => x.kind === 'catchup'); i++) await sleep(200);
  await sleep(600);
  const drag = (h, dx, dy) => {
    h.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 300, clientY: 300, button: 0 }));
    w.document.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 300 + dx, clientY: 300 + dy }));
    w.document.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true, clientX: 300 + dx, clientY: 300 + dy }));
  };
  const saved = () => JSON.parse(w.localStorage.getItem('cm.panels') || '{}');
  // 左のカメラ一覧の幅
  {
    const h = $(w, '.layout > .psz-h.psz-v[data-psz="side"]');
    check(!!h, '左のカメラ一覧と右の画面の境目に、幅を変える帯がある');
    if (h) {
      drag(h, 60, 0);
      const sw = parseFloat($(w, '.side').style.width);
      check(sw > 0 && saved().side === sw, '境目をドラッグすると左の一覧の幅が変わり、このPCに覚える: ' + sw);
      drag(h, -2000, 0);
      check(saved().side === 180, '狭くしすぎない(180画素まで)');
      h.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      check($(w, '.side').style.width === '' && saved().side === undefined, 'ダブルクリックで元の幅に戻る');
    }
  }
  // 定期撮影: 写真と写真一覧の幅、上の段の高さ、写真と監視範囲の一覧の幅
  click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(400);
  {
    const top = $(w, '.shoot-top');
    const hv = top && top.querySelector(':scope > .psz-h.psz-v'), hb = top && top.querySelector(':scope > .psz-h.psz-b');
    check(!!hv && !!hb, '定期撮影の上の段に、幅を変える帯と高さを変える帯がある');
    if (hv && hb) {
      check(hv.style.left === '606px', '幅の帯は列の境目に置く: ' + hv.style.left);
      drag(hv, 100, 0);
      check(top.style.gridTemplateColumns === 'minmax(0, 700fr) minmax(0, 300fr)' && JSON.stringify(saved()['shootTop:2']) === '[700,300]', '帯をドラッグすると列の幅が変わる: ' + top.style.gridTemplateColumns);
      drag(hb, 0, 50);
      const hh = parseFloat(top.style.height);
      check(hh > 0 && saved().shootTopH === hh, '下の帯をドラッグすると高さが変わる: ' + top.style.height);
      const mr = $(w, '.shoot-top .main-row');
      const hm = mr && mr.querySelector(':scope > .psz-h.psz-v[data-psz="mainRow"]');
      check(!!hm, '写真と監視範囲の一覧の境目にも帯がある');
      if (hm) { drag(hm, -40, 0); check(saved().mainRow > 0 && parseFloat(mr.querySelector('.area-side').style.width) === saved().mainRow, '監視範囲の一覧の幅が変わる: ' + saved().mainRow); }
    }
    // 写真を替えたり画面を描き直したりしても、同じ大きさのまま
    w.CM.emit('change'); await sleep(400);
    const top2 = $(w, '.shoot-top');
    check(top2.style.gridTemplateColumns === 'minmax(0, 700fr) minmax(0, 300fr)' && parseFloat(top2.style.height) === saved().shootTopH && $$(w, '.shoot-top > .psz-h').length === 2, '描き直しても覚えた大きさのまま(帯も重ならない)');
  }
  // アラート: 一覧と写真の幅、写真の高さ
  click(w, $(w, '.tab[data-tab="alert"]'), 'tab alert'); await sleep(500);
  {
    const sp = $(w, '.split.alert-split');
    const h = sp && sp.querySelector(':scope > .psz-h.psz-v');
    check(!!h, 'アラートの一覧と写真の境目に帯がある');
    if (h) {
      drag(h, -100, 0);
      check(JSON.stringify(saved()['splitA:2']) === '[500,500]', 'アラートの一覧と写真の幅が変わる: ' + JSON.stringify(saved()['splitA:2']));
      Object.defineProperty(w, 'innerWidth', { value: 1200, configurable: true });
      w.dispatchEvent(new w.Event('resize')); await sleep(50);
      check(sp.style.gridTemplateColumns === '' && !sp.querySelector(':scope > .psz-h.psz-v'), '狭い画面で1列になる時は、帯を出さない');
      Object.defineProperty(w, 'innerWidth', { value: 1600, configurable: true });
      w.dispatchEvent(new w.Event('resize')); await sleep(50);
      check(sp.style.gridTemplateColumns === 'minmax(0, 500fr) minmax(0, 500fr)' && !!sp.querySelector(':scope > .psz-h.psz-v'), '広く戻すと、覚えた幅と帯が戻る');
    }
  }
  // 設定・集計の左右のパネル
  click(w, $(w, '.tab[data-tab="settings"]'), 'tab settings'); await sleep(400);
  check(!!$(w, '.settings > .psz-h.psz-v'), '設定タブの左右のパネルの境目にも帯がある');
  click(w, $(w, '.tab[data-tab="stats"]'), 'tab stats'); await sleep(400);
  check(!!$(w, '.stats-grid > .psz-h.psz-v'), '集計タブのグラフの左右の境目にも帯がある');
  {
    // 横いっぱいのパネル(アラートの件数)はまたがない: 帯はその下の2列の所だけ
    const g = $(w, '.stats-grid');
    const R = (l, t, wd, ht) => () => ({ left: l, top: t, width: wd, height: ht, right: l + wd, bottom: t + ht, x: l, y: t });
    g.getBoundingClientRect = R(0, 100, 1000, 700);
    [...g.children].forEach((k) => {
      if (k.classList.contains('psz-h')) return;
      if (k.id === 'statsCount') k.getBoundingClientRect = R(0, 100, 1000, 200);
      else if (k.id === 'statsAreaRate' || k.id === 'statsAreaOn') k.getBoundingClientRect = R(k.id === 'statsAreaRate' ? 0 : 506, 312, 494, 200);
      else k.getBoundingClientRect = R(0, 524, 494, 200);
    });
    w.CMUI.panelScan();
    const hs = $$(w, '.stats-grid > .psz-h.psz-v');
    check(hs.length === 1 && hs[0].style.top === '212px' && hs[0].style.height === '412px', '横いっぱいのパネルには帯を重ねない: ' + hs.map((h) => h.style.top + '/' + h.style.height).join(' '));
  }
  check(!errors.some((e) => /psz/.test(e)), 'パネルの帯でエラーが出ない');
  w.close();
}

async function statsRun() {
  log('== 集計');
  const w = makeDom('?demo');
  await sleep(1500);
  for (let i = 0; i < 100 && !(w.CM.notices || []).some((x) => x.kind === 'catchup'); i++) await sleep(200);
  await sleep(600);
  // 期間: 今日は0時から、今週は月曜から、今月は1日から
  {
    const now = new Date(2026, 11, 17, 15, 30).getTime(); // 木曜
    const d = w.CM.statsRange('day', now), wk = w.CM.statsRange('week', now), mo = w.CM.statsRange('month', now);
    check(d.from === new Date(2026, 11, 17).getTime() && d.to === new Date(2026, 11, 18).getTime(), '今日は0時から翌0時まで');
    check(wk.from === new Date(2026, 11, 14).getTime() && wk.to === new Date(2026, 11, 21).getTime(), '今週は月曜(12/14)から日曜まで');
    check(w.CM.statsRange('week', new Date(2026, 11, 20, 9).getTime()).from === new Date(2026, 11, 14).getTime(), '日曜は前の月曜からの週');
    check(mo.from === new Date(2026, 11, 1).getTime() && mo.to === new Date(2027, 0, 1).getTime(), '今月は1日から月末まで');
  }
  // 数え方(作った記録とアラートで確かめる)
  {
    const cam = w.CM.camera('demo_cam1');
    const keepQ = w.CM.queryRecords, keepA = w.CM.alerts, keepL = cam.leds;
    const base = new Date(2026, 11, 17).getTime();
    const H = 3600000;
    cam.leds = [{ id: 'a', name: '運転' }, { id: 'b', name: '異常' }];
    const L = (a, b) => [{ id: 'a', name: '運転', on: a }, { id: 'b', name: '異常', on: b }];
    const recs = [
      { id: 'r1', cameraId: cam.id, taken: base + 1 * H, file: 'p1.jpg', result: 'ok', alertTypes: [], leds: L(false, false) },
      { id: 'r2', cameraId: cam.id, taken: base + 2 * H, file: 'p2.jpg', result: 'alert', alertTypes: ['led'], ledChanges: [{ id: 'a', from: false, to: true }], leds: L(true, false) },
      { id: 'r3', cameraId: cam.id, taken: base + 2 * H + 60000, file: 'p3.jpg', result: 'alert', alertTypes: ['led'], ledChanges: [{ id: 'a', from: true, to: false }, { id: 'b', from: false, to: true }], leds: L(false, true) },
      { id: 'r4', cameraId: cam.id, taken: base + 9 * H, file: 'p4.jpg', result: 'alert', alertTypes: ['blink'], blink: [{ id: 'a', name: '運転', swaps: 4, photos: 6, from: true }], leds: L(true, true) },
      { id: 'r5', cameraId: cam.id, taken: base + 10 * H, file: 'p5.jpg', result: 'alert', alertTypes: ['blink'], blink: [{ id: 'a', name: '運転', end: true, on: true }], leds: L(true, null) },
      { id: 'r6', cameraId: cam.id, taken: base + 11 * H, file: null, result: 'fail', alertTypes: [] }, // 写真のない前の版の記録は数えない
      { id: 'r7', cameraId: cam.id, taken: base - 1 * H, file: 'p0.jpg', result: 'alert', alertTypes: ['led'], ledChanges: [{ id: 'a', to: true }], leds: L(true, false) }, // 前の日
    ];
    w.CM.queryRecords = async (from, to, camId) => recs.filter((r) => r.cameraId === camId && w.CMUtil.ymd(new Date(r.taken)) >= from && w.CMUtil.ymd(new Date(r.taken)) <= to);
    w.CM.alerts = [
      { id: 'x1', cameraId: cam.id, type: 'led', recordId: 'r2', at: base + 2 * H },
      { id: 'x2', cameraId: cam.id, type: 'led', recordId: 'r3', at: base + 2 * H + 60000 },
      { id: 'x3', cameraId: cam.id, type: 'blink', recordId: 'r4', at: base + 9 * H },
      { id: 'x4', cameraId: cam.id, type: 'blink', recordId: 'r5', at: base + 10 * H },
      { id: 'x5', cameraId: 'other', type: 'led', recordId: 'z', at: base + 3 * H },
      { id: 'x6', cameraId: cam.id, type: 'led', recordId: 'r7', at: base - 1 * H },
    ];
    const st = await w.CM.stats(cam.id, 'day', base + 12 * H);
    check(st.photos === 5 && st.alertPhotos === 4 && st.alerts === 4 && Math.abs(st.rate - 0.8) < 1e-9, '大きな数字: アラート4件(点滅の始まり・終わりも1件ずつ)、検査した写真5枚、アラート率80%: ' + [st.alerts, st.photos, st.alertPhotos].join('/'));
    check(st.buckets.length === 24 && st.buckets[2].count === 2 && st.buckets[9].count === 1 && st.buckets[10].count === 1 && st.buckets[3].count === 0, '今日は1時間ごとの件数');
    check(st.buckets[13].future === true && st.buckets[11].future === false, 'まだ来ていない時間は印が付く');
    const a = st.areas.find((x) => x.id === 'a'), b = st.areas.find((x) => x.id === 'b');
    check(a.alertPhotos === 4 && Math.abs(a.rate - 0.8) < 1e-9 && b.alertPhotos === 1 && Math.abs(b.rate - 0.2) < 1e-9, '監視範囲ごとのアラート率: 運転 4枚、異常 1枚');
    check(a.measured === 5 && a.onPhotos === 3 && b.measured === 4 && b.onPhotos === 2, '点灯している割合: 運転 5枚中3枚、異常 4枚中2枚(測れなかった写真は数えない)');
    check(st.kinds.offOn === 2 && st.kinds.onOff === 1 && st.kinds.onBlink === 1 && st.kinds.blinkOn === 1 && st.kinds.offBlink === 0 && st.kinds.blinkOff === 0 && st.kinds.blinkStart === 0, '変わり方の内訳はアラーム欄と同じ分け方: 消灯→点灯2、点灯→消灯1、点灯→点滅1、点滅→点灯1');
    check(st.hours[2] === 2 && st.hours.reduce((x, y) => x + y, 0) === 4, '時間帯ごとの合計');
    const wk = await w.CM.stats(cam.id, 'week', base + 12 * H);
    check(wk.buckets.length === 7 && wk.buckets[0].label === '12/14(月)' && wk.buckets[3].count === 4 && wk.buckets[2].count === 1 && wk.alerts === 5 && wk.photos === 6, '今週は1日ごと(月曜から): ' + wk.buckets.map((x) => x.count).join(','));
    const mo = await w.CM.stats(cam.id, 'month', base + 12 * H);
    check(mo.buckets.length === 31 && mo.buckets[16].count === 4 && mo.buckets[0].label === '1', '今月は1日ごと(31日分)');
    // 画面(日付は上と同じ日として描く)
    const keepS = w.CM.stats;
    w.CM.stats = (id, p, n, rg) => keepS(id, p, base + 12 * H, rg);
    w.CMUI.statsPeriod = 'day';
    click(w, w.document.querySelector('.tab[data-tab="stats"]'), '集計タブ');
    await sleep(500);
    const sel = $(w, '#statsCam');
    if (sel && sel.value !== cam.id) { change(w, sel, cam.id, 'カメラを選ぶ'); await sleep(400); }
    check(!!$(w, '.tab[data-tab="stats"]') && /集計/.test(text(w, '.tab[data-tab="stats"]')), 'タブに「集計」がある');
    check($(w, '#statsCam') && $(w, '#statsCam').value === cam.id, 'カメラを選べる');
    check($$(w, '[data-speriod]').length === 3 && /今日/.test(text(w, '.seg')) && /今週/.test(text(w, '.seg')) && /今月/.test(text(w, '.seg')), '今日・今週・今月を切り替えられる');
    check($$(w, '.stat-num').length === 3 && /アラートの件数/.test(text(w, '.stat-nums')) && /検査した写真/.test(text(w, '.stat-nums')) && /アラート率/.test(text(w, '.stat-nums')), '上に大きな数字が3つ');
    check(/^4/.test(text(w, '#statAlerts')) && /^5/.test(text(w, '#statPhotos')) && /80\.0%/.test(text(w, '#statRate')), '大きな数字の値(今日): ' + [text(w, '#statAlerts'), text(w, '#statPhotos'), text(w, '#statRate')].join(' / '));
    check($$(w, '#statsCount .vbar').length === 24 && /1時間ごと/.test(text(w, '#statsCount')), 'アラートの件数の棒(今日は24本)');
    const rows = $$(w, '#statsAreaRate .hbar').map((x) => x.textContent);
    check(rows.length === 2 && /^運転80\.0%\(4枚\)/.test(rows[0]) && /^異常20\.0%\(1枚\)/.test(rows[1]), '監視範囲ごとのアラート率は多い順で%と枚数: ' + rows.join(' | '));
    check(/点灯 60\.0%\(5枚中 3枚\)/.test(text(w, '#statsAreaOn')), '点灯している割合の棒');
    check(/消灯 → 点灯2回/.test(text(w, '#statsKinds')) && /点灯 → 消灯1回/.test(text(w, '#statsKinds')) && /点灯 → 点滅1回/.test(text(w, '#statsKinds')) && /消灯 → 点滅0回/.test(text(w, '#statsKinds')) && /点滅 → 点灯1回/.test(text(w, '#statsKinds')) && /点滅 → 消灯0回/.test(text(w, '#statsKinds')) && !/前の版/.test(text(w, '#statsKinds')), '変わり方の内訳の棒は6本(アラーム欄と同じ分け方)');
    check(!$(w, '#statsHours'), '今日は時間帯の図を出さない(1時間ごとの件数と同じになるため)');
    check(!$$(w, '#view canvas, #view svg circle').length, '円グラフは使わない');
    click(w, $(w, '[data-speriod="week"]'), '今週'); await sleep(500);
    check($$(w, '#statsCount .vbar').length === 7 && /1日ごと/.test(text(w, '#statsCount')) && /^5/.test(text(w, '#statAlerts')), '今週に切り替えると1日ごと');
    check($$(w, '#statsHours .vbar').length === 24 && /0〜23時/.test(text(w, '#statsHours')), '今週・今月はアラートが多い時間帯の図(24本)');
    click(w, $(w, '[data-speriod="month"]'), '今月'); await sleep(500);
    check($$(w, '#statsCount .vbar').length === 31 && w.localStorage.getItem('cm.statsPeriod') === 'month', '今月は31本。選んだ期間は覚える');
    // 日付の範囲を指定する(開始日〜終了日)
    check($(w, '#statsFrom') && $(w, '#statsTo') && $(w, '#statsFrom').value === '2026-12-01' && $(w, '#statsTo').value === '2026-12-31', '期間の欄には今の期間(今月なら1日〜月末)が入る: ' + $(w, '#statsFrom').value + '〜' + $(w, '#statsTo').value);
    check(!!$(w, '#statsFrom + .cal-btn') && !!$(w, '#statsTo + .cal-btn'), '開始日・終了日はカレンダーからも選べる');
    const setDate = async (id, v) => { const el = $(w, id); el.value = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(500); };
    await setDate('#statsFrom', '2026-12-16'); await setDate('#statsTo', '2026-12-17');
    check(w.CMUI.statsPeriod === 'range' && !$(w, '[data-speriod].on') && /期間: 12\/16\(水\) 〜 12\/17\(木\)\(2日\)/.test(text(w, '#statsRange')), '開始日・終了日を選ぶと、その期間で数える: ' + text(w, '#statsRange'));
    check($$(w, '#statsCount .vbar').length === 2 && /1日ごと/.test(text(w, '#statsCount')) && $$(w, '#statsHours .vbar').length === 24, '2日以上は1日ごとの棒と時間帯の図: ' + text(w, '#statAlerts'));
    await setDate('#statsTo', '2026-12-16');
    check($$(w, '#statsCount .vbar').length === 24 && /1時間ごと/.test(text(w, '#statsCount')) && !$(w, '#statsHours'), '1日だけなら1時間ごと、時間帯の図は出さない');
    await setDate('#statsFrom', '2026-12-18');
    check($(w, '#statsFrom').value === '2026-12-18' && $(w, '#statsTo').value === '2026-12-18', '開始日を終了日より後にすると、終了日も合わせる');
    check(w.localStorage.getItem('cm.statsPeriod') === 'range' && w.localStorage.getItem('cm.statsFrom') === '2026-12-18', '指定した期間も覚える');
    {
      const r = w.CM.statsRange('range', 0, { from: '2026-12-10', to: '2026-12-01' });
      check(r.from === new Date(2026, 11, 1).getTime() && r.to === new Date(2026, 11, 11).getTime(), '逆に渡しても開始〜終了の日の終わりまで');
      const st20 = await keepS(cam.id, 'range', base, { from: '2026-11-20', to: '2026-12-17' });
      check(st20.days === 28 && st20.buckets.length === 28 && st20.buckets[0].label === '11/20' && st20.buckets[27].label === '12/17', '長い期間は月/日の見出しで1日ごと: ' + st20.buckets[0].label);
    }
    click(w, $(w, '[data-speriod="day"]'), '今日'); await sleep(500);
    check(w.CMUI.statsPeriod === 'day' && $$(w, '#statsCount .vbar').length === 24, '今日のボタンで戻れる');
    w.CM.queryRecords = keepQ; w.CM.alerts = keepA; cam.leds = keepL; w.CM.stats = keepS;
  }
  // デモの本物の記録でも、写真の枚数が記録と合う
  {
    const cam = w.CM.camera('demo_cam1');
    const st = await w.CM.stats(cam.id, 'day');
    const n = w.CM.recordsFor(cam.id, w.CMUtil.ymd(new Date())).filter((r) => r.file && r.result !== 'fail').length;
    check(st.photos === n && st.photos > 0, 'デモの記録で検査した写真の枚数が合う: ' + st.photos + '/' + n);
  }
  w.close();
}

async function perfRun() {
  // 開くたびの読み直しの量を測る(写真が多いフォルダ)。ONLY=perfRun で動かす。PERF_N で写真の枚数
  const N = Number(process.env.PERF_N || 1200);
  log('== 写真 ' + N + ' 枚のカメラで、開いたときと数秒ごとの読み直しの量を測る');
  const meta = new Map();
  const W = {};
  const fidb = require('fake-indexeddb');
  const idb = new fidb.IDBFactory();
  const tool = fakeFs(W, 'camera-monitor');
  const photos = fakeFs(W, 'cam9');
  const cnt = { getFile: 0, dayRead: 0 };
  const t0 = Date.now() - 60 * 86400000;
  const step = Math.floor((60 * 86400000) / N);
  const shot = (on) => JSON.stringify({ visitor: false, leds: [{ x: 0.08, y: 0.08, w: 0.14, h: 0.14, on: on }] });
  for (let i = 0; i < N; i++) photos.files.set('p' + String(i).padStart(5, '0') + '.jpg', { data: shot(i % 50 < 25), mt: t0 + i * step });
  // 写真を読むたびに数える(共有フォルダでは1枚ごとにネットワークの問い合わせになる)
  // PERF_DELAY: 1枚読むごとの待ち(ミリ秒)。共有フォルダの遅さの代わり
  const delay = Number(process.env.PERF_DELAY || 0);
  const fileProxy = (x) => new Proxy(x, { get(tt, kk) {
    if (kk !== 'getFile') return tt[kk];
    cnt.getFile++;
    return delay ? async () => { await sleep(delay); return tt.getFile(); } : tt[kk];
  } });
  const counted = (h) => new Proxy(h, { get(t, k) {
    const v = t[k];
    if (k === 'entries') return async function* () { for await (const [n, x] of t.entries()) yield [n, x.kind === 'file' ? fileProxy(x) : x]; };
    if (k === 'getFileHandle') return async (n, o) => fileProxy(await t.getFileHandle(n, o));
    return typeof v === 'function' ? v.bind(t) : v;
  } });
  let ls = {};
  const boot = () => makeDom('', (win) => {
    Object.keys(ls).forEach((k) => win.localStorage.setItem(k, ls[k]));
    win.indexedDB = idb;
    W.File = win.File;
    win.showDirectoryPicker = async (o) => {
      if (o && o.id === 'cm-shared') return tool;
      if (o && o.id === 'cm-camera') return counted(photos);
      throw new Error('想定外のフォルダ選択');
    };
    win.__afterStorage = (ww) => {
      ww.CMStorage.meta.get = async (k) => { const v = meta.get(k); return k === 'camDirs' && v ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, counted(photos)])) : v; };
      ww.CMStorage.meta.set = async (k, v) => { meta.set(k, v); };
      ww.CMStorage.meta.del = async (k) => { meta.delete(k); };
      const bb = ww.CMStorage.browserBackend;
      ww.CMStorage.browserBackend = () => { const b = bb(); const rt = b.readText; b.readText = (p) => { if (/^records\//.test(p)) cnt.dayRead++; return rt.call(b, p); }; return b; };
    };
  });
  const saveLs = (w) => { ls = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); ls[k] = w.localStorage.getItem(k); } };
  let w = boot();
  await sleep(800);
  click(w, $(w, '#banners [data-act="setup"]'), '初期設定'); await sleep(400);
  $(w, '#suPc').value = '測定PC'; click(w, $(w, '[data-su="pc"]'), 'PC名'); await sleep(200);
  click(w, $(w, '[data-su="shared"]'), '設定の置き場所'); await sleep(600);
  click(w, $(w, '#suDone'), '終える'); await sleep(300);
  click(w, $(w, '#view [data-act="addcam"]'), 'カメラを追加'); await sleep(400);
  $(w, '#cPath').value = '\\\\server\\写真\\cam9';
  click(w, $(w, '#cPickDir'), 'フォルダを選ぶ'); await sleep(600);
  click(w, $(w, '#cSave'), '追加'); await sleep(300);
  const cam = w.CM.settings.cameras[0];
  const recCount = (ww) => [].concat(...Array.from(ww.CM.days.keys()).map((d) => ww.CM.recordsFor(cam.id, d))).filter((r) => r.file).length;
  let t = Date.now();
  for (let i = 0; i < 1200 && (w.CM.importing[cam.id] || w.CM.runtime(cam.id).catching || !w.CM.runtime(cam.id).last); i++) await sleep(250);
  log('  取り込み: ' + N + ' 枚 ' + ((Date.now() - t) / 1000).toFixed(1) + ' 秒');
  const res = {};
  for (const round of [1, 2]) {
    await sleep(2500); // 使っているあいだに覚えたことを書き終えるまで
    saveLs(w); w.close();
    cnt.getFile = 0; cnt.dayRead = 0;
    t = Date.now();
    w = boot();
    for (let i = 0; i < 1200; i++) { await sleep(50); if (w.CM.backend && w.CM.seen[cam.id] && !w.CM.runtime(cam.id).catching) break; }
    res['open' + round] = { ms: Date.now() - t, getFile: cnt.getFile, dayRead: cnt.dayRead };
    log('  開く(' + round + '回目): ' + res['open' + round].ms + ' ms、写真の読み取り ' + cnt.getFile + ' 回、記録の日のファイル ' + cnt.dayRead + ' 回');
  }
  // 数秒ごとの読み直し(写真が1枚増えた)
  photos.files.set('zz.jpg', { data: shot(true), mt: Date.now() - 1000 });
  cnt.getFile = 0; cnt.dayRead = 0;
  t = Date.now();
  await w.CM.check(w.CM.camera(cam.id), null, { onlyNew: true });
  res.quick = { ms: Date.now() - t, getFile: cnt.getFile };
  log('  数秒ごとの読み直し(1枚増えた): ' + res.quick.ms + ' ms、写真の読み取り ' + cnt.getFile + ' 回');
  cnt.getFile = 0;
  t = Date.now();
  await w.CM.check(w.CM.camera(cam.id), null, { onlyNew: true });
  log('  数秒ごとの読み直し(増えていない): ' + (Date.now() - t) + ' ms、写真の読み取り ' + cnt.getFile + ' 回');
  {
    const b = w.CM.backend;
    let all = [];
    for (const n of await b.list('records')) all = all.concat(JSON.parse(await b.readText('records/' + n)).filter((r) => r.cameraId === cam.id && r.file));
    check(all.length === N + 1 && new Set(all.map((r) => r.file + '|' + r.lastModified)).size === N + 1, '記録は写真の数どおり(重なりなし): ' + all.length);
  }
  w.close();
  return res;
}

async function masterRun() {
  log('== マスター写真(デモ)');
  const w = makeDom('?demo');
  await sleep(1500);
  w.CM.setPc('テストPC');
  const src = w.CMDemo.sourceRoot;
  const srcWrites = [];
  // 元の写真のフォルダには何も書かない・消さないことを確かめる
  const watch = (d) => { ['removeEntry', 'getFileHandle', 'getDirectoryHandle'].forEach((k) => { const f = d[k]; if (!f) return; d[k] = async function (n, o) { if (k === 'removeEntry' || (o && o.create)) srcWrites.push(k + ' ' + n); const r = await f.call(this, n, o); if (r && r.kind === 'directory' && !r.__watched) { r.__watched = true; watch(r); } return r; }; }); };
  watch(src);
  const b = w.CM.backend;
  const cam1 = w.CM.settings.cameras[0];
  w.CMUI.selectCam(cam1.id);
  click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
  click(w, $(w, '#editCam'), '編集'); await sleep(800);
  check(/未設定/.test(text(w, '#cMasterInfo')), '最初はマスター写真が未設定と出る: ' + text(w, '#cMasterInfo'));
  check(/マスター写真が未設定なので、定期撮影で表示中の写真/.test(text(w, '#cPhotoInfo')), '未設定のうちは、表示中の写真で描くと出る: ' + text(w, '#cPhotoInfo'));
  click(w, $(w, '#cLedEdit'), '確認'); await sleep(500);
  check(/マスター写真が未設定です/.test(text(w, '#toasts')), '確認を押すと、マスター写真を設定するよう案内する');
  click(w, $(w, '[data-fe="cancel"]'), 'やめる'); await sleep(200);
  click(w, $(w, '#cMasterShown'), '表示中の写真にする'); await sleep(600);
  const want1 = w.CMUtil.safeFileName(cam1.name) + '.jpg';
  check(text(w, '#cMasterInfo').indexOf('master/' + want1) >= 0, '保存するとカメラ名のファイル名で写すと出る: ' + text(w, '#cMasterInfo'));
  check(/マスター写真にする写真/.test(text(w, '#cPhotoInfo')), '選んだ写真で監視範囲を描く: ' + text(w, '#cPhotoInfo'));
  check((await b.list('master')).length === 0, '保存するまでは写さない');
  click(w, $(w, '#cSave'), '保存する'); await sleep(800);
  check((await b.list('master')).join() === want1 && w.CM.camera(cam1.id).master.file === want1, '保存すると master/' + want1 + ' に写す');
  {
    const m = await b.readBlob('master/' + want1);
    const shown = await w.CM.shownPhoto(w.CM.camera(cam1.id), null);
    check(m && shown && m.size === shown.blob.size && (await m.text()) === (await shown.blob.text()), '写したものは写真そのもの: ' + (m && m.size));
  }
  click(w, $(w, '#editCam'), '編集'); await sleep(800);
  check(text(w, '#cPhotoInfo').indexOf('マスター写真 ' + want1) === 0, '開き直すとマスター写真で描く: ' + text(w, '#cPhotoInfo'));
  // 名前を変える(ファイル名に使えない字を含む)
  $(w, '#cName').value = '1号機/前:右';
  $(w, '#cName').dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(50);
  check(/1号機_前_右\.jpg に名前を変えます/.test(text(w, '#cMasterInfo')), '名前を変えると、保存でファイル名も変わると出る: ' + text(w, '#cMasterInfo'));
  click(w, $(w, '#cSave'), '保存する'); await sleep(800);
  check((await b.list('master')).join() === '1号機_前_右.jpg' && w.CM.camera(cam1.id).master.file === '1号機_前_右.jpg' && w.CM.camera(cam1.id).name === '1号機/前:右', '保存するとマスター写真のファイル名も変わる(使えない字は「_」)');
  // ファイルから選ぶ(2台目、同じ名前にする)
  const cam2 = w.CM.settings.cameras[1];
  w.CMUI.selectCam(cam2.id); await sleep(200);
  click(w, $(w, '#editCam'), '編集'); await sleep(800);
  $(w, '#cName').value = '1号機/前:右';
  const png = new w.File([new Uint8Array(2000).fill(7)], '選んだ写真.PNG', { type: 'image/png' });
  const inp = $(w, '#cMasterInput');
  Object.defineProperty(inp, 'files', { configurable: true, value: [png] });
  inp.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(400);
  check(/選んだ写真\.PNG/.test(text(w, '#cMasterInfo')) && /master\/1号機_前_右\.png/.test(text(w, '#cMasterInfo')), 'ファイルから選べる(拡張子はそのファイルのもの): ' + text(w, '#cMasterInfo'));
  click(w, $(w, '#cSave'), '保存する'); await sleep(800);
  const f2 = w.CM.camera(cam2.id).master.file;
  check(f2 === '1号機_前_右.png' && (await b.readBlob('master/' + f2)).size === 2000, '2台目のマスター写真が写る: ' + f2);
  // さらに1台目を png にして同じ名前になるとき
  w.CMUI.selectCam(cam1.id); await sleep(200);
  click(w, $(w, '#editCam'), '編集'); await sleep(800);
  const inp1 = $(w, '#cMasterInput');
  Object.defineProperty(inp1, 'files', { configurable: true, value: [new w.File([new Uint8Array(1500)], 'x.png', { type: 'image/png' })] });
  inp1.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(400);
  click(w, $(w, '#cSave'), '保存する'); await sleep(800);
  const f1 = w.CM.camera(cam1.id).master.file;
  check(f1 === '1号機_前_右_' + cam1.no + '.png' && !(await b.list('master')).includes('1号機_前_右.jpg') && (await b.list('master')).length === 2, 'ほかのカメラと同じ名前になるときは「_番号」を付け、前のマスター写真は消す: ' + f1 + ' / ' + (await b.list('master')).join());
  // 2台目を消すと、そのマスター写真も消える
  await w.CM.applySettings(Object.assign(JSON.parse(JSON.stringify(w.CM.settings)), { cameras: w.CM.settings.cameras.filter((c) => c.id !== cam2.id).map((c) => JSON.parse(JSON.stringify(c))) }));
  await sleep(200);
  check((await b.list('master')).join() === f1 || (await b.list('master')).join() === '1号機_前_右.png', 'カメラを消すと、そのマスター写真も消す: ' + (await b.list('master')).join());
  check(w.CM.camera(cam1.id).master.file === '1号機_前_右.png', 'ぶつからなくなったら「_番号」を取る: ' + w.CM.camera(cam1.id).master.file);
  // マスター写真のファイルがなくなっていたら
  await b.remove('master/' + w.CM.camera(cam1.id).master.file);
  click(w, $(w, '#editCam'), '編集'); await sleep(800);
  check(/見つかりません/.test(text(w, '#cMasterInfo')) && /マスター写真が見つからないので/.test(text(w, '#cPhotoInfo')), 'ファイルがなくなっていたら選び直すよう案内し、表示中の写真で描く');
  click(w, $(w, '#cCancel'), 'やめる'); await sleep(200);
  check(srcWrites.length === 0, '元の写真のフォルダには何も書かない・消さない: ' + srcWrites.join());
  w.close();
}

(async () => {
  if (process.env.ONLY) { try { await eval(process.env.ONLY + '()'); } catch (e) { errors.push(process.env.ONLY + ': ' + e.stack); } log('\n== 問題: ' + errors.length); errors.forEach((e) => log(' - ' + e)); process.exit(errors.length ? 1 : 0); }
  try { await demoRun(); } catch (e) { errors.push('demoRun: ' + e.stack); }
  try { await importLedRun(); } catch (e) { errors.push('importLedRun: ' + e.stack); }
  try { await firstRun(); } catch (e) { errors.push('firstRun: ' + e.stack); }
  try { await ledRun(); } catch (e) { errors.push("ledRun: " + e.stack); }
  try { await sharedRun(); } catch (e) { errors.push('sharedRun: ' + e.stack); }
  try { await batchRun(); } catch (e) { errors.push('batchRun: ' + e.stack); }
  try { await setupRun(); } catch (e) { errors.push('setupRun: ' + e.stack); }
  try { await legacyRun(); } catch (e) { errors.push('legacyRun: ' + e.stack); }
  try { await naokiFlow(); } catch (e) { errors.push('naokiFlow: ' + e.stack); }
  try { await splitRun(); } catch (e) { errors.push('splitRun: ' + e.stack); }
  try { await statsRun(); } catch (e) { errors.push('statsRun: ' + e.stack); }
  try { await panelRun(); } catch (e) { errors.push('panelRun: ' + e.stack); }
  try { await masterRun(); } catch (e) { errors.push('masterRun: ' + e.stack); }
  log('\n== 問題: ' + errors.length);
  errors.forEach((e) => log(' - ' + e));
  process.exit(errors.length ? 1 : 0);
})();
