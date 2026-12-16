/* カメラ監視(定期撮影) - 設定の初期値と、読み込んだ設定の補い */
(function (root) {
  'use strict';

  const ALERT_TYPES = [
    { id: 'fail', name: '取得失敗' },
    { id: 'change', name: '前回からの大きな変化' },
    { id: 'baseline', name: '基準画像との違い' },
    { id: 'region', name: '指定範囲の変化' },
  ];

  const FAIL_REASONS = {
    folder: 'フォルダが開けない',
    nonew: '新しい写真がない',
  };

  function defaultNumbers() {
    return {
      defaultInterval: 15,   // 写真を取得する間隔の初期値(分)
      recordDays: 90,        // 撮影記録の保存期間(日)
      alertDays: 0,          // アラートの記録の保存期間(日、0は消さない)
      liveReload: 5,         // ライブの読み直し間隔(秒)
      failCount: 1,          // 取得失敗とみなすまでの連続回数
      defaultSens: 10,       // アラートの感度の初期値(差の割合 %)
      pixelThreshold: 25,    // 1画素を「違う」とみなす明るさの差(0〜255)
      renotifyMin: 30,       // 同じアラートを再び知らせるまでの間(分)
      recentAlerts: 5,       // 最近のアラートの表示件数
      thumbs: 6,             // 時系列のサムネイル枚数(1ページ)
      thumbIntervals: '0,30,60,180', // 時系列の表示間隔の選択肢(分、0はすべて)
      timelineMin: 60,       // タイムラインの1目盛り(分)
      liveSplits: '1,4,9,16',// ライブの分割数の選択肢
      toastSeconds: 10,      // 画面の知らせを数秒で消すときの秒数
    };
  }

  function defaultCameraAlerts(sens) {
    return {
      fail: { on: true },
      change: { on: false, sens: sens },
      baseline: { on: true, sens: sens },
      region: { on: false, sens: sens, rect: null },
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
      folder: '',
      pick: 'latest',
      nameFormat: 'YYYYMMDD_HHmmss',
      interval: n.defaultInterval,
      enabled: true,
      alerts: defaultCameraAlerts(n.defaultSens),
    };
  }

  /* 古い設定や手で直した設定でも動くように、足りない項目を初期値で補う */
  function normalize(s) {
    const d = defaultSettings();
    const out = Object.assign({}, d, s || {});
    out.numbers = Object.assign({}, d.numbers, (s && s.numbers) || {});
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
      cam.alerts = Object.assign({}, da, c.alerts || {});
      for (const k of Object.keys(da)) cam.alerts[k] = Object.assign({}, da[k], cam.alerts[k] || {});
      return cam;
    });
    return out;
  }

  function listNumbers(text, fallback) {
    const arr = String(text || '').split(/[,、\s]+/).map((x) => parseInt(x, 10)).filter((x) => isFinite(x) && x >= 0);
    return arr.length ? arr : fallback;
  }

  const api = { ALERT_TYPES, FAIL_REASONS, defaultSettings, defaultNumbers, defaultCameraAlerts, newCamera, normalize, listNumbers };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CMSettings = api;
})(typeof window !== 'undefined' ? window : globalThis);
