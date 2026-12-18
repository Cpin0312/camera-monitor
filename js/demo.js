/* カメラ監視(定期撮影) - デモ
 * index.html?demo で開くと、作り物のカメラ写真で動く。
 * 記録はメモリの中だけに置き、ページを閉じると消える。本物の記録や設定には触らない。
 * Chrome / Edge 以外のブラウザでも動くので、まず試してみたい人向け。
 */
(function (root) {
  'use strict';
  const U = root.CMUtil;
  const S = root.CMSettings;

  const active = /[?&]demo\b/.test(root.location.search) || root.CM_FORCE_DEMO === true;
  const W = 640, H = 480;
  const STEP = 60 * 1000; // 作り物のカメラは1分ごとに1枚書く
  const LIST_MIN = 10;    // フォルダの中に見せる枚数(新しい順)

  const CAMS = [
    { folder: 'camera01', name: '倉庫 入口', sky: '#33415c', floor: '#59616e', shelf: '#8a6d3b' },
    { folder: 'camera02', name: '倉庫 奥', sky: '#2d3b52', floor: '#4f5866', shelf: '#6b7d4f' },
    { folder: 'camera03', name: '駐車場', sky: '#3c5a7a', floor: '#3d4148', shelf: '#9a9a9a' },
    { folder: 'camera04', name: '通用口', sky: '#3a3350', floor: '#55505f', shelf: '#7a5c6e' },
    { folder: 'camera05', name: '制御盤', panel: true },
  ];

  /* camera05 の制御盤のランプ(LED)。運転は20分ごとに点いたり消えたり、異常はときどき点く、電源はいつも点いている */
  const LED_X = [180, 306, 432], LED_Y = 210, LED_S = 28;
  const LEDS = [
    { id: 'led_run', name: '運転', color: '#5dff7a', on: (t) => Math.floor(t / 1200000) % 2 === 0 },
    { id: 'led_alarm', name: '異常', color: '#ff7a6e', on: (t) => rand(Math.floor(t / 2400000) * 13 + 5) > 0.6 },
    { id: 'led_power', name: '電源', color: '#ffd34d', on: () => true },
  ];
  const LED_OFF = '#202622';

  /* 同じ時刻なら同じ絵になるように、時刻から決まる乱数を使う */
  function rand(seed) {
    let x = Math.sin(seed * 12.9898) * 43758.5453;
    return x - Math.floor(x);
  }

  function slotOf(t) { return Math.floor(t / STEP) * STEP; }

  /* その時刻に写真が書かれているか。camera04 は時々止まる(止まっている間も最後の写真のまま出ることを見せるため) */
  function exists(ci, t) {
    if (ci !== 3) return true;
    const block = Math.floor(t / (25 * 60000));
    return rand(block * 7 + 3) > 0.25;
  }

  /* 人や車が写り込む時間帯 */
  function visitor(ci, t) {
    if (CAMS[ci].panel) return null;
    const block = Math.floor(t / (12 * 60000));
    const r = rand(block * 31 + ci * 101);
    if (r < 0.72) return null;
    return { x: 0.2 + rand(block + ci) * 0.6 };
  }

  function fileName(t) {
    const d = new Date(t);
    return '' + d.getFullYear() + U.pad(d.getMonth() + 1) + U.pad(d.getDate()) + '_' + U.pad(d.getHours()) + U.pad(d.getMinutes()) + U.pad(d.getSeconds()) + '.jpg';
  }

  function timeOf(name) {
    const m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})\.jpg$/.exec(name);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null;
  }

  const cache = new Map();
  async function render(ci, t) {
    const key = ci + '/' + t;
    if (cache.has(key)) return cache.get(key);
    const c = CAMS[ci];
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const hour = new Date(t).getHours();
    const night = hour < 6 || hour >= 19;
    if (c.panel) drawPanel(g, t);
    else {
    g.fillStyle = c.sky; g.fillRect(0, 0, W, H * 0.45);
    g.fillStyle = c.floor; g.fillRect(0, H * 0.45, W, H * 0.55);
    // 棚や柱
    g.fillStyle = c.shelf;
    for (let i = 0; i < 4; i++) g.fillRect(40 + i * 150, 120 - (i % 2) * 20, 90, 200 + (i % 2) * 20);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) g.fillRect(48 + i * 150, 140 + j * 60, 74, 8);
    // 床の線
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, H * 0.8); g.lineTo(W, H * 0.72); g.stroke();
    // 写り込み
    const v = visitor(ci, t);
    if (v) {
      const x = v.x * W;
      g.fillStyle = ci === 2 ? '#b8322c' : '#1d2433';
      if (ci === 2) { g.fillRect(x - 120, 280, 240, 90); g.fillRect(x - 70, 225, 150, 60); }
      else { g.beginPath(); g.arc(x, 215, 34, 0, Math.PI * 2); g.fill(); g.fillRect(x - 48, 250, 96, 190); }
    }
    // 夜は暗く
    if (night) { g.fillStyle = 'rgba(0,0,10,0.12)'; g.fillRect(0, 0, W, H); }
    }
    // ざらつき
    for (let i = 0; i < 400; i++) {
      const r = rand(t / 1000 + i * 3.1 + ci);
      g.fillStyle = 'rgba(255,255,255,' + (r * 0.08) + ')';
      g.fillRect(rand(i + t / 7000) * W, rand(i * 2 + t / 9000) * H, 2, 2);
    }
    // 時刻の焼き込み(カメラの画面によくある表示)
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, H - 34, W, 34);
    g.fillStyle = '#e8eefc'; g.font = '18px monospace';
    g.fillText('CAM' + (ci + 1) + '  ' + U.fmtDateTime(t), 12, H - 11);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.8));
    const file = new File([blob], fileName(t), { type: 'image/jpeg', lastModified: t });
    cache.set(key, file);
    while (cache.size > 400) cache.delete(cache.keys().next().value);
    return file;
  }

  /* 制御盤の絵 */
  function drawPanel(g, t) {
    g.fillStyle = '#23272d'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#3e454e'; g.fillRect(110, 90, 420, 300);
    g.fillStyle = '#4a525c'; g.fillRect(122, 102, 396, 276);
    g.fillStyle = '#2b3036'; g.fillRect(150, 300, 340, 50);
    g.fillStyle = '#c9ced6'; g.font = '16px sans-serif';
    g.fillText('制御盤 No.1', 140, 135);
    LEDS.forEach((l, i) => {
      const x = LED_X[i];
      g.fillStyle = '#15181b'; g.fillRect(x - 4, LED_Y - 4, LED_S + 8, LED_S + 8);
      g.fillStyle = l.on(t) ? l.color : LED_OFF; g.fillRect(x, LED_Y, LED_S, LED_S);
      g.fillStyle = '#c9ced6'; g.font = '14px sans-serif';
      g.fillText(l.name, x, LED_Y + LED_S + 24);
    });
  }

  function notFound() {
    const e = new Error('見つかりません');
    e.name = 'NotFoundError';
    return e;
  }

  function fileHandle(ci, t) {
    return { kind: 'file', name: fileName(t), getFile: () => render(ci, t) };
  }

  function camDir(ci) {
    return {
      kind: 'directory',
      name: CAMS[ci].folder,
      async *entries() {
        const now = slotOf(DemoClock.now());
        for (let i = 0; i < LIST_MIN; i++) {
          const t = now - i * STEP;
          if (exists(ci, t)) yield [fileName(t), fileHandle(ci, t)];
        }
      },
      async getFileHandle(name) {
        const t = timeOf(name);
        if (t == null || t > DemoClock.now() || !exists(ci, t)) throw notFound();
        return fileHandle(ci, t);
      },
      async getDirectoryHandle() { throw notFound(); },
    };
  }

  const sourceRoot = {
    kind: 'directory',
    name: 'デモの写真',
    async *entries() { for (let i = 0; i < CAMS.length; i++) yield [CAMS[i].folder, camDir(i)]; },
    async getDirectoryHandle(name) {
      const i = CAMS.findIndex((c) => c.folder === name);
      if (i < 0) throw notFound();
      return camDir(i);
    },
    async getFileHandle() { throw notFound(); },
  };

  /* デモの時計。過去の記録を作るときだけ時刻をずらす */
  const DemoClock = { offset: null, now() { return this.offset != null ? this.offset : Date.now(); } };

  function memoryBackend() {
    const files = new Map();
    return {
      kind: 'demo',
      label: 'デモ(保存しません)',
      async readText(p) { const v = files.get(p); return v == null ? null : typeof v === 'string' ? v : await v.text(); },
      async writeText(p, t) { files.set(p, String(t)); },
      async readBlob(p) { const v = files.get(p); return v == null ? null : typeof v === 'string' ? new Blob([v]) : v; },
      async writeBlob(p, b) { files.set(p, b); },
      async list(dir) {
        const prefix = dir.replace(/\/?$/, '/');
        return Array.from(files.keys()).filter((k) => k.startsWith(prefix) && k.indexOf('/', prefix.length) < 0).map((k) => k.slice(prefix.length));
      },
      async remove(p) { files.delete(p); },
    };
  }

  function demoSettings() {
    const s = S.defaultSettings();
    s.appName = 'カメラ監視(デモ)';
    s.users = ['山田', '佐藤', '鈴木'];
    s.areas = [{ id: 'area_a', name: '倉庫' }, { id: 'area_b', name: '屋外' }, { id: 'area_c', name: '設備' }];
    s.numbers.renotifyMin = 10;
    s.notify.sound.on = false;
    s.cameras = CAMS.map((c, i) => {
      const cam = S.newCamera(s);
      cam.id = 'demo_cam' + (i + 1);
      cam.no = i + 1;
      cam.name = c.name;
      cam.areaId = i < 2 ? 'area_a' : 'area_b';
      cam.folder = c.folder;
      cam.path = 'D:\\カメラ写真\\' + c.folder; // デモの作り物のパス(表示用)
      cam.interval = i === 0 ? 1 : 5;
      cam.alerts.change.on = true;
      cam.alerts.change.sens = 5;
      if (c.panel) {
        // LEDの検査枠を3つ置いておく(枠はランプより3画素ずつ広い)
        cam.areaId = 'area_c';
        cam.interval = 2;
        cam.alerts.change.on = false;
        cam.alerts.led.on = true;
        cam.leds = LEDS.map((l, k) => ({
          id: l.id, name: l.name, threshold: 80,
          rect: { x: (LED_X[k] - 3) / W, y: (LED_Y - 3) / H, w: (LED_S + 6) / W, h: (LED_S + 6) / H },
        }));
      }
      s.cameras.push(cam);
      return cam;
    });
    return s;
  }

  /* デモを始める。過去3時間ぶんの記録を作ってから、ふつうに動かす */
  async function start(CM) {
    CM.backend = memoryBackend();
    CM.backendKind = 'demo';
    CM.sourceRoot = sourceRoot;
    CM.sourceOk = true;
    CM.now = () => DemoClock.now();
    CM.settings = root.CMSettings.normalize(demoSettings()); // デモの設定はページの中だけ(ツールのフォルダを選ぶまで)
    await CM.loadAll();
    CM.silent = true;
    const now = Date.now();
    const from = slotOf(now - 3 * 3600000);
    for (let t = from; t <= now - STEP; t += 10 * 60000) {
      DemoClock.offset = t + 5000;
      for (const cam of CM.settings.cameras) await CM.capture(cam, t);
    }
    // 過去のアラートの一部を対応済みにしておく
    CM.alerts.slice(4).forEach((a, i) => {
      if (i % 2 === 0) {
        a.stageId = 'st_done';
        a.history.push({ at: a.at + 15 * 60000, user: '佐藤', pc: '事務所PC-1', stageId: 'st_done', memo: '見回り済み。問題なし' });
      }
    });
    DemoClock.offset = null;
    Object.values(CM.rt).forEach((r) => { r.nextDue = null; });
    CM.silent = false;
  }

  /* デモのツールのフォルダ(ページの中だけにある)。最初の設定ファイルはデモの設定で、アプリ名だけ変えてある(読み込んだのが分かるように)。
   * 書いた内容はページの中だけに残る(閉じると元に戻る)。カメラごとの設定ファイルを置く cameras フォルダも作れる */
  function memDir(name) {
    const files = new Map();
    const dirs = new Map();
    const fileHandle = (n) => ({
      kind: 'file', name: n,
      getFile: async () => { const v = files.get(n); if (!v) throw notFound(); return new File([v.blob || v.text], n, { type: v.blob ? v.blob.type : 'application/json', lastModified: v.time }); },
      createWritable: async () => {
        const parts = [];
        return {
          write: async (b) => { parts.push(b); },
          close: async () => {
            if (parts.every((p) => typeof p === 'string' || /json|text/.test(p.type || ''))) {
              const texts = [];
              for (const p of parts) texts.push(typeof p === 'string' ? p : await p.text());
              files.set(n, { text: texts.join(''), time: Date.now() });
            } else files.set(n, { text: '', blob: new Blob(parts, { type: (parts[0] && parts[0].type) || '' }), time: Date.now() });
          },
        };
      },
    });
    const d = {
      kind: 'directory', name: name, files: files,
      async *entries() { for (const k of dirs.keys()) yield [k, dirs.get(k)]; for (const k of files.keys()) yield [k, fileHandle(k)]; },
      async getFileHandle(n, o) { if (!files.has(n)) { if (!(o && o.create)) throw notFound(); files.set(n, { text: '', time: Date.now() }); } return fileHandle(n); },
      async getDirectoryHandle(n, o) { if (!dirs.has(n)) { if (!(o && o.create)) throw notFound(); dirs.set(n, memDir(n)); } return dirs.get(n); },
      async removeEntry(n) { files.delete(n); dirs.delete(n); },
    };
    return d;
  }
  const sharedRoot = memDir('デモのツールのフォルダ');
  {
    // 最初の設定ファイルは、はじめて開いたときに作る(デモの設定を作る準備ができてから)
    let seeded = false;
    const seed = () => {
      if (seeded) return;
      seeded = true;
      const s = demoSettings();
      s.appName = 'カメラ監視(デモ・共有の設定)';
      sharedRoot.files.set('camera-monitor-settings.json', { text: JSON.stringify(s, null, 2), time: Date.now() - 3600000 });
    };
    const gf = sharedRoot.getFileHandle;
    const en = sharedRoot.entries;
    sharedRoot.getFileHandle = function (n, o) { seed(); return gf.call(this, n, o); };
    sharedRoot.entries = function () { seed(); return en.call(this); };
  }

  root.CMDemo = { active, start, sourceRoot, sharedRoot, clock: DemoClock, ledColors: { on: LEDS.map((l) => l.color), off: LED_OFF } };
})(window);
