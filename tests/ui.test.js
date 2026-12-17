// 画面を擬似ブラウザ(jsdom)で開いて、人の操作のようにクリックして確かめる
// npm install のあと npm run test:ui で動かす
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const APP = path.join(__dirname, '..');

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
      drawImage(bmp) { cv._drawn = bmp; },
      getImageData(x, y, W, H) {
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
  w.console.error = (...a) => { errors.push(a.map(String).join(' ')); };
  w.addEventListener('error', (e) => errors.push('window error: ' + e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push('unhandled: ' + (e.reason && e.reason.stack || e.reason)));
  if (setup) setup(w);
  const order = ['util', 'settings', 'storage', 'demo', 'engine', 'ui'];
  for (const f of order) {
    try { w.eval(fs.readFileSync(path.join(APP, 'js', f + '.js'), 'utf8') + '\n//# sourceURL=' + f + '.js'); } catch (e) { errors.push(f + ': ' + e.stack); }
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
    w.CM.settings.numbers.catchupMax = 2;
    const lim = await w.CM.catchUp(cam, 'open');
    w.CM.settings.numbers.catchupMax = 300;
    check(lim && lim.checked === 2 && lim.skipped > 0, '最大枚数までにして、残りの枚数を数える: ' + (lim && lim.checked + '枚・残り' + lim.skipped));
    r.lastFile = keep;
    // 閉じるボタンで消える
    const id = nt && nt.id;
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
    // 新しい写真がないときは、決めた回数(初期値3回)続いたら知らせる
    const all4 = [];
    for (let d = 0; d < 3; d++) all4.push(...w.CM.recordsFor('demo_cam4', w.CMUtil.ymd(new Date(Date.now() - d * 86400000))));
    const misses = all4.filter((r) => r.result === 'fail' && r.missCount);
    check(misses.length > 0 && misses.some((r) => r.missCount < 3), '新しい写真がない失敗も毎回記録する: ' + misses.length + '件');
    check(misses.every((r) => (r.missCount >= 3) === (r.alertTypes || []).includes('fail')), '3回続いたときだけアラートの対象になる');
    const failAlerts = w.CM.alerts.filter((a) => a.type === 'fail');
    check((failAlerts.length > 0 || !misses.some((r) => r.missCount >= 3)) && failAlerts.every((a) => /新しい写真がない\((\d+)回続けて\)/.test(a.reason) && +RegExp.$1 >= 3), '知らせには何回続いたかが入る: ' + (failAlerts[0] && failAlerts[0].reason));
    check(w.CM.settings.numbers.nonewCount === 3 && w.CMSettings.nonewLimit(w.CM.camera('demo_cam4'), w.CM.settings.numbers) === 3, '回数の初期値は3回');
    const c4 = w.CM.camera('demo_cam4');
    c4.alerts.fail.count = 5;
    check(w.CMSettings.nonewLimit(c4, w.CM.settings.numbers) === 5, 'カメラごとの回数が一括の設定より優先');
    c4.alerts.fail.count = null;
  }
  check(/デモ/.test(text(w, '#banners')), 'デモの帯が出る');
  const badge = text(w, '#alertBadge');
  check(+badge > 0, '未対応のアラート件数: ' + badge);
  // 定期撮影タブ
  click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
  check($$(w, '.thumb:not(.blank)').length > 0, 'サムネイルが出る: ' + $$(w, '.thumb:not(.blank)').length);
  check($$(w, '.tl-seg').length === 24, 'タイムラインが24目盛り');
  check(!$(w, '.tl-day.open') && !$(w, '.shoot-mid .led-panel') && $$(w, '.shoot-mid > .panel').length === 2, '中段は撮影状況と最近のアラートの2つ、日付の切り替えはふだん出ない');
  check($(w, '.mainimg .hov-acts #captureNow') && $(w, '.mainimg .hov-acts #editCam'), '今すぐ取得・編集は写真にマウスを乗せたときの操作にある');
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
  click(w, $$(w, '.thumb:not(.blank)')[2], 'サムネイル3'); await sleep(300);
  check($(w, '.thumb.sel') === $$(w, '.thumb:not(.blank)')[2], 'サムネイルを選べる');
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
  check(/取得しました|撮影失敗/.test(text(w, '#toasts')), '今すぐ取得の知らせ: ' + text(w, '#toasts').slice(0, 60));
  click(w, $(w, '[data-day="-1"]'), '前の日'); await sleep(300);
  check(/この日の記録はありません/.test(text(w, '.mainimg')), '前の日は記録なしと出る');
  click(w, $(w, '[data-day="today"]'), '今日'); await sleep(300);
  // カメラ4(取得失敗がある)
  click(w, $(w, '.cam-item[data-cam="demo_cam4"]'), 'カメラ4'); await sleep(400);
  log('  カメラ4の状態:', text(w, '.band .chip'), '/', text(w, '.kv').replace(/\s+/g, ' ').slice(0, 160));
  check(w.CM.recordsFor('demo_cam4', w.CMUtil.ymd(new Date())).some((r) => r.result === 'fail'), 'カメラ4には取得失敗の記録がある');
  check($$(w, '.thumb.failbox').length === 0 && $$(w, '.thumb:not(.blank)').length > 0, '取得失敗は時系列に枠を足さない: 枠 ' + $$(w, '.thumb:not(.blank)').length);
  check($$(w, '.tl-seg.fail').length > 0, '取得失敗はタイムラインの目盛りには残る');
  // ライブ
  click(w, $(w, '.tab[data-tab="live"]'), 'tab live'); await sleep(600);
  check($$(w, '.live-cell').length === 4, 'ライブに4台');
  check($$(w, '.live-cell img').length >= 3, 'ライブに写真が出る: ' + $$(w, '.live-cell img').length);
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
    check(!!$(w, '.mainimg .mz') && text(w, '.mz-v') === '100%', '大きな写真に拡大・縮小のボタン');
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
      const fcam = Object.assign({}, cam, { pick: 'filename', nameFormat: 'YYYYMMDD_HHmmss' });
      const t0 = w.CM.photoTime(fcam, { name: '20261215_081500.jpg', lastModified: Date.now() });
      check(new Date(t0).getDate() === 15 && new Date(t0).getHours() === 8, 'ファイル名の日時で選ぶカメラは、ファイル名の日時で記録する');
      const t1 = w.CM.photoTime(cam, { name: 'x.jpg', lastModified: 12345 });
      check(t1 === 12345, '更新日時で選ぶカメラは、更新日時で記録する');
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
  change(w, $(w, '[data-af="type"]'), 'fail', '種類 取得失敗'); await sleep(300);
  check($$(w, '[data-alertrow]').length <= allRows, '種類で絞り込める: ' + $$(w, '[data-alertrow]').length + '/' + allRows);
  // 履歴
  click(w, $(w, '.tab[data-tab="history"]'), 'tab history'); await sleep(500);
  check($$(w, '.hcard').length > 0, '履歴カード: ' + $$(w, '.hcard').length);
  change(w, $(w, '[data-hf="result"]'), 'alert', '結果 アラート'); await sleep(500);
  const ac = $$(w, '.hcard').length;
  check(ac > 0 && $$(w, '.hcard .dot.alert').length === ac, 'アラートだけに絞れる: ' + ac);
  change(w, $(w, '[data-hf="result"]'), 'fail', '結果 失敗'); await sleep(500);
  check($$(w, '.hcard .dot.fail').length === $$(w, '.hcard').length, '失敗だけに絞れる: ' + $$(w, '.hcard').length);
  change(w, $(w, '[data-hf="result"]'), '', '結果 すべて'); await sleep(500);
  const picks = $$(w, '[data-pick]:not([disabled])');
  change(w, picks[0], true, 'pick1'); await sleep(200);
  change(w, $$(w, '[data-pick]:not([disabled])')[1], true, 'pick2'); await sleep(300);
  check(!$(w, '#histCompare').disabled, '2枚選ぶと見比べられる');
  click(w, $(w, '#histCompare'), '見比べる'); await sleep(300);
  check($$(w, '.compare .detail-img').length === 2, '見比べる画面に2枚');
  click(w, $(w, '#modalRoot [data-close]'), '閉じる'); await sleep(200);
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
  click(w, $(w, '[data-view]'), '写真を大きく'); await sleep(300);
  check(/結果/.test(text(w, '#modalRoot')), '写真を押すと大きく見られる');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' })); await sleep(100);
  // 設定
  click(w, $(w, '.tab[data-tab="settings"]'), 'tab settings'); await sleep(300);
  check($$(w, '[data-num]').length >= 14, '数値の設定が並ぶ: ' + $$(w, '[data-num]').length);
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
  $(w, '#cFolder').value = 'nothing';
  click(w, $(w, '#cTest'), '1枚読む(間違い)'); await sleep(400);
  check(/開けません/.test(text(w, '#cTestOut')), 'フォルダ名を間違えると分かる');
  $(w, '#cFolder').value = 'camera01';
  $(w, '#cName').value = '倉庫 入口(改)';
  click(w, $(w, '#cSave'), '保存'); await sleep(400);
  check(/倉庫 入口\(改\)/.test(text(w, '#camList')), '名前の変更が左の列に出る');
  // 追加と削除
  check(!$(w, '#addCam') && !$(w, '#camFilter'), '左の一覧には絞り込み欄と追加ボタンがない(写真どおり)');
  click(w, $(w, '.tab[data-tab="settings"]'), 'settings'); await sleep(300);
  click(w, $(w, '#view [data-act="addcam"]'), '設定タブから追加'); await sleep(400);
  $(w, '#cFolder').value = 'camera02';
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
  check(w.CM.runtime('demo_cam1').last && Date.now() - w.CM.runtime('demo_cam1').last.taken < 5000, '予定の時刻に自動で取得する');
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
  check(!$(w, '#view .led-list'), '定期撮影の画面には監視範囲の一覧の枠を出さない(写真どおり)');
  click(w, $(w, '.shoot .stamp'), '日時を押す'); await sleep(300);
  check($$(w, '.modal .led-list tbody tr').length === 3, '日時を押すと、3つの枠の一覧が出る');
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
  check(/電源/.test(text(w, '.mainimg .led-box.on .led-tag')) || $$(w, '.mainimg .led-box.on').some((b) => /電源/.test(b.textContent)), '枠に名前と明るさが付く');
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
  check($(w, '#cFailCount') && $(w, '#cFailCount').placeholder === '3' && $(w, '#cFailCount').value === '', 'カメラごとに「何回続いたら知らせるか」を入れる欄(空欄は一括の3回)');
  // 消したり足したりのテストを続けるため、もう一度描いておく
  click(w, $(w, '#cLedEdit'), '開く'); await sleep(500);
  {
    const cv = $(w, '.fe-root canvas');
    click(w, $(w, '[data-fe="fit"]'), '全体'); await sleep(50);
    cv.onpointerdown({ clientX: 100, clientY: 30, pointerId: 1, button: 0 });
    cv.onpointermove({ clientX: 120, clientY: 45 });
    cv.onpointerup({ clientX: 120, clientY: 45 });
    click(w, $(w, '[data-fe="ok"]'), '決定'); await sleep(400);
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
      check(!!key && all[key].length === 4, '変えた幅をこのPCに覚える');
      w.CM.emit('change'); await sleep(100);
    }
  }
  click(w, $(w, '#cSave'), '保存'); await sleep(400);
  check(w.CM.camera('demo_cam5').leds.length === 3, '保存すると枠が残る');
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

async function firstRun() {
  log('== はじめて使う人(フォルダの選択あり)');
  // 選ぶと渡される偽のフォルダ(デモの写真を流用)
  const w = makeDom('', (w) => {
    w.showDirectoryPicker = async () => w.CMDemo.sourceRoot;
  });
  await sleep(800);
  check(/初期設定をしてください/.test(text(w, '#banners')), '最初にこのPCの初期設定を案内');
  check(/はじめに設定します/.test(text(w, '#view')) && $(w, '#view [data-act="setup"]'), 'はじめの手順に初期設定がある');
  click(w, $(w, '#banners [data-act="setup"]'), '初期設定を始める'); await sleep(500);
  check(/このPCの初期設定/.test(text(w, '.modal')), '初期設定の画面が開く');
  check($$(w, '.su-list td.st.todo').length >= 2, 'まだの項目に印が付く: ' + $$(w, '.su-list td.st.todo').length);
  $(w, '#suPc').value = '検証PC-9';
  click(w, $(w, '[data-su="pc"]'), 'PCの名前'); await sleep(300);
  check(w.CM.pc === '検証PC-9', '初期設定でPCの名前を覚える');
  click(w, $(w, '[data-su="source"]'), '親フォルダを選ぶ'); await sleep(500);
  check(w.CM.sourceRoot && /選び直す/.test(text(w, '.su-list')), '初期設定で親フォルダを選べる');
  check(/作るフォルダはありません/.test(text(w, '.su-list')), 'ブラウザの中なら作るフォルダはない');
  check(!/サンプル/.test(text(w, '.su-list')), '初期設定にサンプルの項目はない');
  click(w, $(w, '#suDone'), '初期設定を終える'); await sleep(400);
  check(!$(w, '.su-list') && w.CM.setupDoneAt(), '初期設定を終えると覚える');
  check(!/初期設定/.test(text(w, '#banners')), '終えたら案内の帯が消える');
  check(/選択済み/.test(text(w, '#view')), '選んだフォルダ名が出る');
  click(w, $(w, '#view [data-act="addcam"]'), 'カメラを追加'); await sleep(500);
  check($$(w, '#subList option').length === 5, '中のフォルダが候補に出る: ' + $$(w, '#subList option').length);
  $(w, '#cFolder').value = 'camera03';
  $(w, '#cPick').value = 'filename';
  check($(w, 'input[data-al="change"]').checked, '新しいカメラは「前回からの大きな変化」が入っている');
  check(/写真全体で比べます/.test(text(w, '#ledTable')), '監視範囲がないときの比べ方が書いてある');
  click(w, $(w, '#cSave'), '追加する'); await sleep(500);
  check($$(w, '.cam-item').length === 1, '1台目を追加');
  click(w, $(w, '#captureNow'), '今すぐ取得'); await sleep(800);
  check($$(w, '.thumb:not(.blank)').length === 1, '取得した写真が時系列に出る');
  click(w, $(w, '.shoot .stamp'), '日時を押す'); await sleep(300);
  check(/前回の写真との比較/.test(text(w, '.modal')) && /最初の1枚/.test(text(w, '.modal')), '監視範囲がないと、日時を押した詳しい結果に前回の写真との比較が出る');
  click(w, $(w, '.modal [data-close]'), '閉じる'); await sleep(200);
  click(w, $(w, '#editCam'), '編集'); await sleep(400);
  check(!$(w, '#cBase') && !$(w, '#regionArea') && !/基準画像|変化を見る範囲|指定範囲の変化/.test(text(w, '.modal')), '編集画面に基準画像と変化を見る範囲はない');
  click(w, $(w, '#cCancel'), 'やめる'); await sleep(200);
  // 記録が残るか(開き直し)
  const recs = await w.CMStorage.browserBackend().list('records');
  check(recs.length === 1, 'ブラウザの中に記録が保存される: ' + recs.join(','));
  return w;
}

async function sharedRun() {
  log('== 共有の設定');
  const w = makeDom('?demo');
  await sleep(1500);
  w.CM.setPc('テストPC');
  // デモの共有フォルダを選ぶと、その中の設定を読む
  click(w, $(w, '.tab[data-tab="settings"]'), 'tab settings'); await sleep(400);
  check(/共有の設定\(全員で同じ設定を使う\)/.test(text(w, '#sharedPanel')) && /使っていません/.test(text(w, '#sharedPanel')), '設定タブに共有の設定がある');
  click(w, $(w, '#sharedPanel [data-act="shared-choose"]'), '共有フォルダを選ぶ'); await sleep(600);
  check(w.CM.settings.appName === 'カメラ監視(デモ・共有の設定)' && text(w, '#appName') === w.CM.settings.appName, '共有フォルダの設定ファイルを読んで反映する: ' + w.CM.settings.appName);
  check(/共有の設定と同じです/.test(text(w, '#sharedPanel')) && /デモの共有フォルダ/.test(text(w, '#sharedPanel')), '状態に「共有の設定と同じです」');
  // 書き換えられる作り物の共有フォルダ。書き込みの呼び出しがあれば記録する
  let txt = JSON.stringify(Object.assign({}, w.CM.settings, { appName: '共有テスト' }));
  let mt = Date.now() - 5000;
  const writes = [];
  const nf = () => { const e = new Error('ない'); e.name = 'NotFoundError'; return e; };
  const dir = {
    kind: 'directory', name: '共有テスト',
    getFileHandle: async (n, o) => {
      if (o && o.create) writes.push('create ' + n);
      if (n !== w.CM.SHARED_FILE || txt == null) throw nf();
      return { kind: 'file', name: n, getFile: async () => new w.File([txt], n, { lastModified: mt }), createWritable: async () => { writes.push('write ' + n); } };
    },
    getDirectoryHandle: async () => { writes.push('dir'); throw nf(); },
    removeEntry: async () => { writes.push('remove'); },
  };
  check((await w.CM.chooseSharedFolder(dir)) === 'applied' && w.CM.settings.appName === '共有テスト', '選び直した共有フォルダの設定にする');
  // このPCだけで変えると「違います」と出る。同じファイルを読み直しても、このPCの変更は残す
  await w.CM.applySettings(Object.assign({}, w.CM.settings, { appName: 'このPCだけ' }));
  await sleep(400);
  check(w.CM.sharedDiffers() && /このPCの設定は、共有の設定と違います/.test(text(w, '[data-notice="shared"]')), 'このPCで変えると、共有の設定と違うと出る');
  check((await w.CM.loadShared(false)) === 'same' && w.CM.settings.appName === 'このPCだけ', '共有のファイルが同じなら、このPCの変更はそのまま');
  // 共有のファイルが差し替わったら、決まった間隔で読み直して反映する
  txt = JSON.stringify(Object.assign({}, w.CM.settings, { appName: '共有テスト2' }));
  mt += 60000;
  w.CM.shared.readAt = Date.now() - 61000;
  await w.CM.tick(); await sleep(400);
  check(w.CM.settings.appName === '共有テスト2' && !w.CM.sharedDiffers(), '差し替えた共有のファイルを読み直して、このPCの設定にする');
  check(/共有の設定が新しくなったので、このPCの設定に反映しました/.test(text(w, '#toasts')), '反映したことを知らせる');
  // 「共有の設定に戻す」
  await w.CM.applySettings(Object.assign({}, w.CM.settings, { appName: 'また変えた' }));
  await sleep(400);
  click(w, $(w, '[data-notice="shared"] [data-act="shared-revert"]'), '共有の設定に戻す'); await sleep(600);
  check(w.CM.settings.appName === '共有テスト2', '「共有の設定に戻す」で共有の設定になる');
  // ファイルがない・壊れているときは、このPCの設定のまま動き、知らせる
  txt = null;
  check((await w.CM.loadShared(false)) === 'missing' && w.CM.settings.appName === '共有テスト2', 'ファイルがないときは今の設定のまま');
  await sleep(300);
  check(/設定ファイル\(camera-monitor-settings\.json\)がありません/.test(text(w, '[data-notice="shared"]')), 'ファイルがないと上に出る');
  txt = '{こわれた'; mt += 1000;
  check((await w.CM.loadShared(false)) === 'error' && w.CM.settings.appName === '共有テスト2', '壊れたファイルは読まず、今の設定のまま');
  await sleep(300);
  check(/共有の設定ファイルを読めませんでした/.test(text(w, '[data-notice="shared"]')), '読めないと上に出る');
  check(writes.length === 0, '共有フォルダには一度も書き込まない: ' + writes.join(','));
  // 書き出す設定にはPC名・操作者名が入らない
  w.CM.setUser('テスト太郎');
  const ex = w.CM.sharedExportText();
  check(ex.indexOf('テストPC') < 0 && ex.indexOf('テスト太郎') < 0 && Array.isArray(JSON.parse(ex).cameras), '書き出す設定にPC名・操作者名は入らない');
  // 初期設定の画面にも共有の設定がある
  click(w, $(w, '[data-act="setup"]'), '初期設定を開く'); await sleep(500);
  check(/共有の設定/.test(text(w, '#suBody')) && !!$(w, '#suBody [data-su="shared"]'), '初期設定の画面で共有フォルダを選べる');
  click(w, $(w, '#suClose'), '閉じる'); await sleep(300);
  // やめる
  await w.CM.stopShared(); await sleep(300);
  check(!w.CM.sharedRoot && !$(w, '[data-notice="shared"]'), '共有をやめると、このPCだけの設定に戻る');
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
  const rec = await w.CM.check(cam, Date.now());
  check(rec && rec.result === 'fail' && /新しい写真/.test(rec.reason || ''), 'もう増えていなければ「新しい写真がない」を1件記録する: ' + (rec && rec.reason));
  w.CMDemo.clock.offset = null;
}

(async () => {
  try { await demoRun(); } catch (e) { errors.push('demoRun: ' + e.stack); }
  try { await firstRun(); } catch (e) { errors.push('firstRun: ' + e.stack); }
  try { await ledRun(); } catch (e) { errors.push("ledRun: " + e.stack); }
  try { await sharedRun(); } catch (e) { errors.push('sharedRun: ' + e.stack); }
  try { await batchRun(); } catch (e) { errors.push('batchRun: ' + e.stack); }
  log('\n== 問題: ' + errors.length);
  errors.forEach((e) => log(' - ' + e));
  process.exit(errors.length ? 1 : 0);
})();
