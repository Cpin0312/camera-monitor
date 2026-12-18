/* カメラ監視(定期撮影) - 設定の初期値と、読み込んだ設定の補い */
(function (root) {
  'use strict';

  const ALERT_TYPES = [
    { id: 'change', name: '前回からの大きな変化' },
    { id: 'led', name: '監視範囲の点灯・消灯' },
    { id: 'blink', name: '監視範囲の点滅' },
  ];

  // 前の版にあったアラートの種類。古い記録を表示するときだけ使う
  const OLD_ALERT_NAMES = { baseline: '基準画像との違い', region: '指定範囲の変化', fail: '取得失敗' };

  /* 監視範囲ごとに、どの変わり方でアラームを出すか。7つから1つだけ選ぶ。既定は両方(前の版と同じ)。
     点滅の4つ(点灯→点滅など)を選んだ範囲だけ点滅を見る。選んだもの以外の変わり方はアラームにしない */
  const LED_ALERT_WAYS = [
    { id: 'both', name: '両方(消灯→点灯・点灯→消灯)' },
    { id: 'off', name: '点灯→消灯' },
    { id: 'on', name: '消灯→点灯' },
    { id: 'onBlink', name: '点灯→点滅' },
    { id: 'offBlink', name: '消灯→点滅' },
    { id: 'blinkOn', name: '点滅→点灯' },
    { id: 'blinkOff', name: '点滅→消灯' },
  ];
  const BLINK_WAYS = ['onBlink', 'offBlink', 'blinkOn', 'blinkOff'];
  function cleanAlertOn(v) { return LED_ALERT_WAYS.some((x) => x.id === v) ? v : 'both'; }
  /* この監視範囲で、from から to への点灯・消灯の変化がアラームになるか(to が true なら点灯した) */
  function ledAlerts(l, from, to) {
    if (from === to) return false;
    const w = cleanAlertOn(l && l.alertOn);
    return w === 'both' || (w === 'on' && to === true) || (w === 'off' && to === false);
  }
  /* この監視範囲で点滅を見るか(点滅の4つのどれかを選んだ時だけ) */
  function watchesBlink(l) { return BLINK_WAYS.indexOf(cleanAlertOn(l && l.alertOn)) >= 0; }
  /* 点滅の始まり(b.from = 点滅の前の点灯・消灯)・終わり(b.end、b.on = 終わった時の点灯・消灯)がアラームになるか */
  function blinkAlerts(l, b) {
    const w = cleanAlertOn(l && l.alertOn);
    if (b.end) return (w === 'blinkOn' && b.on === true) || (w === 'blinkOff' && b.on === false);
    return (w === 'onBlink' && b.from === true) || (w === 'offBlink' && b.from === false);
  }
  /* 前の版の設定(アラーム欄+「点滅」「終わりも」の印)を7つの1つに移す。
     点滅の印がなければそのまま。印があれば、消灯→点灯を選んでいた範囲は「消灯→点滅」、ほかは「点灯→点滅」 */
  function migrateAlertOn(l) {
    const w = cleanAlertOn(l && l.alertOn);
    if (!(l && l.blink === true) || BLINK_WAYS.indexOf(w) >= 0) return w;
    return w === 'on' ? 'offBlink' : 'onBlink';
  }
  function alertOnText(v) { return (LED_ALERT_WAYS.find((x) => x.id === cleanAlertOn(v)) || LED_ALERT_WAYS[0]).name; }

  const LED_DEFAULT_THRESHOLD = 128; // 検査枠の明るさ(0〜255)がこれより上なら点灯
  const LED_EV_MIN = -3, LED_EV_MAX = 3; // 監視範囲ごとの露出(段)。明るさを 2の露出乗 倍して測る
  function cleanEv(v) { const n = Number(v); if (!isFinite(n)) return 0; return Math.round(Math.min(LED_EV_MAX, Math.max(LED_EV_MIN, n)) * 10) / 10; }
  function evText(ev) { const e = cleanEv(ev); return (e > 0 ? '+' : e < 0 ? '−' : '±') + Math.abs(e).toFixed(1); }
  /* 監視範囲ごとのコントラスト(倍)。1 がそのまま。真ん中の明るさ(128)から離れた分を何倍にするか */
  const LED_CT_MIN = 0.5, LED_CT_MAX = 3;
  function cleanCt(v) { if (v == null || v === '') return 1; const n = Number(v); if (!isFinite(n)) return 1; return Math.round(Math.min(LED_CT_MAX, Math.max(LED_CT_MIN, n)) * 10) / 10; }
  function ctText(ct) { return '×' + cleanCt(ct).toFixed(1); }
  /* 明るさ(0〜255)に露出を掛けてから、コントラストを掛ける関数。見本の見え方(CSSの brightness → contrast)と同じ順 */
  function lightFn(ev, ct) {
    const k = Math.pow(2, cleanEv(ev)), c = cleanCt(ct);
    return (raw) => {
      const x = Math.min(255, Math.max(0, raw * k));
      return Math.min(255, Math.max(0, Math.round((x - 128) * c + 128)));
    };
  }
  /* 測った明るさ(0〜255)に露出とコントラストを掛ける。写真そのものは変えず、測った数だけを変える */
  function applyEv(raw, ev, ct) { if (raw == null) return null; return lightFn(ev, ct)(raw); }
  /* 見本の見え方(CSS の filter) */
  function lightCss(ev, ct) { return 'brightness(' + Math.pow(2, cleanEv(ev)) + ') contrast(' + cleanCt(ct) + ')'; }

  function defaultNumbers() {
    return {
      defaultInterval: 15,   // 写真を取得する間隔の初期値(分)
      liveReload: 5,         // 画面の読み直し間隔(秒)。ライブの写真と、定期撮影の増えた写真をこの間隔で見る
      defaultSens: 10,       // アラートの感度の初期値(差の割合 %)
      pixelThreshold: 25,    // 1画素を「違う」とみなす明るさの差(0〜255)
      compareMinPct: 0.05,   // 見比べで赤い枠を付ける違いの最小の大きさ(写真の面積に対する %)
      renotifyMin: 30,       // 同じアラートを再び知らせるまでの間(分)
      recentAlerts: 5,       // 最近のアラートの表示件数
      tickerCount: 3,        // 上の帯で順に出す最新のアラートの件数(0は出さない)
      tickerSec: 5,          // 上の帯のアラートを次に替えるまでの秒数
      thumbs: 6,             // 時系列のサムネイル枚数(1ページ)
      thumbIntervals: '0,30,60,180', // 時系列の表示間隔の選択肢(分、0はすべて)
      timelineMin: 60,       // タイムラインの1目盛り(分)
      liveSplits: '1,4,9,16',// ライブの分割数の選択肢
      toastSeconds: 10,      // 画面の知らせを数秒で消すときの秒数
      catchupMax: 300,       // 開き直したとき、閉じていた間の写真をさかのぼって調べる最大枚数(カメラごと、0は調べない)
      lateSec: 90,           // 予定より何秒遅れたら「遅れています」と出すか
      sharedReloadSec: 60,   // 共有の設定ファイルを読み直す間隔(秒)
      cachePhotos: 500,      // 写真の控えをこのPCに何枚まで覚えるか(元の写真が読めないときだけ表示に使う。0は覚えない)
      cachePhotoW: 1280,     // 写真の控えの横の画素数(これより大きい写真は縮めて覚える)
      blinkPhotos: 6,        // 点滅: 直近この枚数の写真で、点灯・消灯の入れ替わりを数える
      blinkSwaps: 4,         // 点滅: その中でこの回数以上入れ替わったら点滅とする(枚数より少なく)
    };
  }

  function defaultCameraAlerts(sens) {
    return {
      change: { on: false, sens: sens },
      led: { on: true },
      blink: { on: true }, // 点滅を見るのは、監視範囲のアラームで点滅の4つのどれかを選んだ所だけ
    };
  }

  function defaultSettings() {
    const n = defaultNumbers();
    return {
      version: 1,
      appName: 'カメラ監視',
      users: ['担当者1'],
      areas: [{ id: 'area_default', name: 'エリア1' }],
      cameras: [],
      notify: {
        all: { on: true },                    // 一括: アラートが出たら知らせるか(カメラごとの設定があればそちらが優先)
        screen: { on: true, mode: 'sticky' }, // sticky: 確認を押すまで出し続ける / auto: 数秒で消える
        sound: { on: true, type: 'beep', volume: 50 },
        desktop: { on: false },
        mailDraft: { on: false, to: '' },
        webhook: { on: false, url: '' },
      },
      stages: [
        { id: 'st_open', name: '未対応', color: '#e5484d', done: false },
        { id: 'st_doing', name: '対応中', color: '#f5a524', done: false },
        { id: 'st_done', name: '対応済', color: '#30a46c', done: true },
      ],
      numbers: n,
    };
  }

  function newCamera(settings) {
    const n = settings.numbers;
    const used = settings.cameras.map((c) => c.no);
    let no = 1;
    while (used.indexOf(no) >= 0) no++;
    return {
      id: 'cam_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      no: no,
      name: 'カメラ' + no,
      areaId: settings.areas[0] ? settings.areas[0].id : '',
      path: '', // 写真のフォルダの絶対パス(全員で同じ。各PCは初回にこのフォルダを一度選び、ブラウザが覚える)
      interval: n.defaultInterval,
      enabled: true,
      alerts: defaultCameraAlerts(n.defaultSens),
      leds: [], // 監視範囲(LEDなどの明るさを見る枠) { id, name, rect: {x, y, w, h}(写真に対する割合), threshold }
      // 知らせ方。default: 一括の設定に従う / off: このカメラは知らせない / custom: このカメラだけ ways で選ぶ
      notify: defaultCameraNotify(),
    };
  }

  const NOTIFY_WAYS = ['screen', 'sound', 'desktop', 'mailDraft', 'webhook'];
  function defaultCameraNotify() {
    return { mode: 'default', ways: { screen: true, sound: true, desktop: false, mailDraft: false, webhook: false } };
  }
  function cleanCameraNotify(n) {
    const d = defaultCameraNotify();
    if (!n || typeof n !== 'object') return d;
    const mode = ['default', 'off', 'custom'].indexOf(n.mode) >= 0 ? n.mode : 'default';
    const ways = {};
    NOTIFY_WAYS.forEach((k) => { ways[k] = n.ways && typeof n.ways[k] === 'boolean' ? n.ways[k] : d.ways[k]; });
    return { mode, ways };
  }

  /* 監視範囲の次の名前。描いた順に 監視範囲1、監視範囲2 … と付ける(空いている番号を使う) */
  function nextLedName(leds) {
    const used = new Set((leds || []).map((l) => l.name));
    let i = 1;
    while (used.has('監視範囲' + i)) i++;
    return '監視範囲' + i;
  }

  function newLed(leds, rect) {
    return {
      id: 'led_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: nextLedName(leds),
      rect: rect,
      threshold: LED_DEFAULT_THRESHOLD,
      ev: 0,
      ct: 1,
      alertOn: 'both',
    };
  }

  function cleanLed(l) {
    const r = (l && l.rect) || {};
    const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
    const rect = { x: clamp01(r.x), y: clamp01(r.y), w: clamp01(r.w), h: clamp01(r.h) };
    if (rect.x + rect.w > 1) rect.w = 1 - rect.x;
    if (rect.y + rect.h > 1) rect.h = 1 - rect.y;
    let th = Math.round(Number(l && l.threshold));
    if (!isFinite(th)) th = LED_DEFAULT_THRESHOLD;
    return {
      id: String((l && l.id) || ('led_' + Math.random().toString(36).slice(2, 10))),
      name: String((l && l.name) || '監視範囲').slice(0, 40),
      rect: rect,
      threshold: Math.min(255, Math.max(0, th)),
      ev: cleanEv(l && l.ev),
      ct: cleanCt(l && l.ct),
      alertOn: migrateAlertOn(l),
    };
  }

  /* 古い設定や手で直した設定でも動くように、足りない項目を初期値で補う */
  function normalize(s) {
    const d = defaultSettings();
    const out = Object.assign({}, d, s || {});
    delete out.format; // 設定ファイルの形の目印(設定そのものではない)
    out.numbers = Object.assign({}, d.numbers, (s && s.numbers) || {});
    delete out.numbers.nonewCount; // 前の版の「新しい写真がないとき何回で知らせるか」(取得失敗はもう知らせない)
    delete out.numbers.recordDays; delete out.numbers.alertDays; // 前の版の保存期間(記録は自動で消さなくなった)
    out.notify = Object.assign({}, d.notify, (s && s.notify) || {});
    for (const k of Object.keys(d.notify)) out.notify[k] = Object.assign({}, d.notify[k], out.notify[k] || {});
    if (!Array.isArray(out.users) || !out.users.length) out.users = d.users;
    if (!Array.isArray(out.areas)) out.areas = d.areas;
    if (!Array.isArray(out.stages) || !out.stages.length) out.stages = d.stages;
    if (!out.stages.some((x) => x.done)) out.stages[out.stages.length - 1].done = true;
    if (!Array.isArray(out.cameras)) out.cameras = [];
    out.cameras = out.cameras.map((c) => {
      const base = newCamera({ numbers: out.numbers, cameras: [], areas: out.areas });
      const cam = Object.assign(base, c);
      const da = defaultCameraAlerts(out.numbers.defaultSens);
      cam.alerts = {};
      for (const k of Object.keys(da)) cam.alerts[k] = Object.assign({}, da[k], (c.alerts && c.alerts[k]) || {});
      delete cam.baselineFile; delete cam.baselineAt; // 基準画像は前の版の機能
      delete cam.pick; delete cam.nameFormat; // 写真はいつも更新日時がいちばん新しいものを使う(ファイル名の日時で選ぶのは前の版の機能)
      // folder は前の版(親フォルダの中のフォルダ名)の設定。新しいカメラにはなく、フォルダはPCごとに選ぶ
      if (typeof cam.folder === 'string') cam.folder = cam.folder.replace(/\\/g, '/').trim(); else delete cam.folder;
      cam.path = typeof cam.path === 'string' ? cam.path.trim().slice(0, 400) : '';
      delete cam.folderName; // 作りかけの版の目印(使わない)
      cam.leds = Array.isArray(c.leds) ? c.leds.map(cleanLed).filter((l) => l.rect.w > 0 && l.rect.h > 0) : [];
      cam.notify = cleanCameraNotify(c.notify);
      // マスター写真(ツールのフォルダの master フォルダの中のファイル名)。フォルダをまたぐ名前は使わない
      const mf = c.master && typeof c.master === 'object' && typeof c.master.file === 'string' ? c.master.file : '';
      if (mf && !/[\\/:*?"<>|\x00-\x1f]/.test(mf) && mf.trim() === mf && mf.indexOf('.') > 0) cam.master = { file: mf, from: String(c.master.from || '').slice(0, 300), at: Number(c.master.at) || null };
      else delete cam.master;
      return cam;
    });
    return out;
  }

  function listNumbers(text, fallback) {
    const arr = String(text || '').split(/[,、\s]+/).map((x) => parseInt(x, 10)).filter((x) => isFinite(x) && x >= 0);
    return arr.length ? arr : fallback;
  }

  const api = { OLD_ALERT_NAMES, NOTIFY_WAYS, defaultCameraNotify, cleanCameraNotify, ALERT_TYPES, LED_ALERT_WAYS, BLINK_WAYS, cleanAlertOn, ledAlerts, watchesBlink, blinkAlerts, migrateAlertOn, alertOnText, LED_DEFAULT_THRESHOLD, LED_EV_MIN, LED_EV_MAX, cleanEv, applyEv, evText, LED_CT_MIN, LED_CT_MAX, cleanCt, ctText, lightFn, lightCss, nextLedName, newLed, cleanLed, defaultSettings, defaultNumbers, defaultCameraAlerts, newCamera, normalize, listNumbers };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CMSettings = api;
})(typeof window !== 'undefined' ? window : globalThis);
