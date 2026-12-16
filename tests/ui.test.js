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
  // canvas の代わり: 写り込みがあるかどうかだけを覚える
  w.HTMLCanvasElement.prototype.getContext = function () {
    const cv = this;
    cv._visitor = false;
    return {
      set fillStyle(v) { this._fs = v; }, get fillStyle() { return this._fs; },
      fillRect() { if (this._fs === '#1d2433' || this._fs === '#b8322c') cv._visitor = true; },
      beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() { if (this._fs === '#1d2433') cv._visitor = true; },
      fillText() {}, clearRect() {}, strokeRect() {}, setLineDash() {},
      drawImage(bmp) { cv._drawn = bmp; },
      getImageData(x, y, W, H) {
        const d = new Uint8ClampedArray(W * H * 4).fill(120);
        if (cv._drawn && cv._drawn.visitor) for (let yy = Math.floor(H * 0.4); yy < H * 0.85; yy++) for (let xx = Math.floor(W * 0.35); xx < W * 0.6; xx++) { const i = (yy * W + xx) * 4; d[i] = d[i + 1] = d[i + 2] = 10; }
        return { data: d };
      },
    };
  };
  w.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new w.Blob([JSON.stringify({ visitor: !!this._visitor })], { type: 'image/jpeg' })); };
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
function check(cond, msg) { if (!cond) errors.push('NG: ' + msg); else log('  ok:', msg); }

async function demoRun() {
  log('== デモ');
  const w = makeDom('?demo');
  await sleep(1500);
  check($$(w, '.cam-item').length === 4, 'カメラが4台並ぶ');
  check(/デモ/.test(text(w, '#banners')), 'デモの帯が出る');
  const badge = text(w, '#alertBadge');
  check(+badge > 0, '未対応のアラート件数: ' + badge);
  // 定期撮影タブ
  click(w, $(w, '.tab[data-tab="shoot"]'), 'tab shoot'); await sleep(300);
  check($$(w, '.thumb').length > 0, 'サムネイルが出る: ' + $$(w, '.thumb').length);
  check($$(w, '.tl-seg').length === 24, 'タイムラインが24目盛り');
  check($$(w, '.tl-seg.ok, .tl-seg.alert, .tl-seg.fail').length >= 3, '色のついた目盛りがある');
  const firstStamp = text(w, '.stamp');
  click(w, $(w, '[data-step="1"]'), '前の写真'); await sleep(300);
  check(text(w, '.stamp') !== firstStamp, '前の写真へ移れる');
  click(w, $$(w, '.thumb')[2], 'サムネイル3'); await sleep(300);
  check($(w, '.thumb.sel') === $$(w, '.thumb')[2], 'サムネイルを選べる');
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
  // ライブ
  click(w, $(w, '.tab[data-tab="live"]'), 'tab live'); await sleep(600);
  check($$(w, '.live-cell').length === 4, 'ライブに4台');
  check($$(w, '.live-cell img').length >= 3, 'ライブに写真が出る: ' + $$(w, '.live-cell img').length);
  change(w, $(w, '#liveSplit'), '1', '分割1'); await sleep(300);
  check($$(w, '.live-cell').length === 1, '分割1で1台');
  click(w, $(w, '[data-lp="1"]'), '次ページ'); await sleep(300);
  // アラート
  click(w, $(w, '.tab[data-tab="alert"]'), 'tab alert'); await sleep(400);
  const rows = $$(w, '[data-alertrow]');
  check(rows.length > 0, 'アラート一覧: ' + rows.length + '件');
  click(w, rows[0], 'アラート1'); await sleep(400);
  check($(w, '#stageSel'), '詳細が出る');
  const histBefore = $$(w, '.hist > div').length;
  change(w, $(w, '#stageSel'), 'st_doing', '対応中');
  $(w, '#stageMemo').value = '確認に向かう';
  click(w, $(w, '#stageSave'), '記録する'); await sleep(400);
  check($$(w, '.hist > div').length === histBefore + 1, '対応の履歴が1行増える');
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
  check($$(w, '[data-area-name]').length === 3, 'エリアを足せる');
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
  click(w, $(w, '#addCam'), '追加'); await sleep(400);
  $(w, '#cFolder').value = 'camera02';
  click(w, $(w, '#cSave'), '追加する'); await sleep(400);
  check($$(w, '.cam-item').length === 5, 'カメラを追加できる');
  const added = $(w, '.cam-item.sel');
  added.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 200 })); await sleep(100);
  click(w, $(w, '.ctx [data-c="del"]'), '右クリック削除'); await sleep(200);
  check(/削除しますか/.test(text(w, '#dialogRoot')), '削除前に確かめる');
  click(w, $(w, '#dialogRoot [data-r="1"]'), '削除する'); await sleep(400);
  check($$(w, '.cam-item').length === 4, '削除できる');
  // 定期的な取得が動く(1分ごとのカメラ)
  w.CM.rt.demo_cam1.nextDue = Date.now() - 1;
  await w.CM.tick(); await sleep(800);
  check(w.CM.runtime('demo_cam1').last && Date.now() - w.CM.runtime('demo_cam1').last.taken < 5000, '予定の時刻に自動で取得する');
  return w;
}

async function firstRun() {
  log('== はじめて使う人(フォルダの選択あり)');
  // 選ぶと渡される偽のフォルダ(デモの写真を流用)
  const w = makeDom('', (w) => {
    w.showDirectoryPicker = async () => w.CMDemo.sourceRoot;
  });
  await sleep(800);
  check(/親フォルダを選んで/.test(text(w, '#banners')), '最初に親フォルダを選ぶよう案内');
  check(/はじめに3つだけ/.test(text(w, '#view')), 'はじめの手順が出る');
  click(w, $(w, '#view [data-act="source"]'), '親フォルダを選ぶ'); await sleep(500);
  check(/選択済み/.test(text(w, '#view')), '選んだフォルダ名が出る');
  click(w, $(w, '#view [data-act="addcam"]'), 'カメラを追加'); await sleep(500);
  check($$(w, '#subList option').length === 4, '中のフォルダが候補に出る: ' + $$(w, '#subList option').length);
  $(w, '#cFolder').value = 'camera03';
  $(w, '#cPick').value = 'filename';
  click(w, $(w, '#cSave'), '追加する'); await sleep(500);
  check($$(w, '.cam-item').length === 1, '1台目を追加');
  click(w, $(w, '#captureNow'), '今すぐ取得'); await sleep(800);
  check($$(w, '.thumb').length === 1, '取得した写真が時系列に出る');
  click(w, $(w, '#editCam'), '編集'); await sleep(400);
  click(w, $(w, '#cBase'), '基準にする'); await sleep(500);
  check(/登録済み/.test(text(w, '#cBaseInfo')), '基準画像を登録できる');
  click(w, $(w, '#cCancel'), 'やめる'); await sleep(200);
  // 記録が残るか(開き直し)
  const recs = await w.CMStorage.browserBackend().list('records');
  check(recs.length === 1, 'ブラウザの中に記録が保存される: ' + recs.join(','));
  return w;
}

(async () => {
  try { await demoRun(); } catch (e) { errors.push('demoRun: ' + e.stack); }
  try { await firstRun(); } catch (e) { errors.push('firstRun: ' + e.stack); }
  log('\n== 問題: ' + errors.length);
  errors.forEach((e) => log(' - ' + e));
  process.exit(errors.length ? 1 : 0);
})();
