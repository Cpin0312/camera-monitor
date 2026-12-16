/* カメラ監視(定期撮影) - 取得・記録・アラート判定・知らせ方
 * 写真の元のフォルダは読むだけ。消したり書き換えたりしない。
 */
(function (root) {
  'use strict';
  const U = root.CMUtil;
  const S = root.CMSettings;
  const ST = root.CMStorage;

  const GW = 96; // 比べるときの小さな画像の幅
  const GH = 72; // 同じく高さ

  const CM = {
    settings: S.defaultSettings(),
    backend: null,        // 記録の保存先
    backendKind: 'browser',
    needRecordPermission: false,
    sourceRoot: null,     // 写真を読む親フォルダ
    sourceOk: false,
    needSourcePermission: false,
    needSharedPermission: false,
    days: new Map(),      // 'YYYY-MM-DD' -> 撮影記録の配列
    alerts: [],           // 読み込んだアラートすべて
    rt: {},               // カメラごとの動いている状態
    user: localStorage.getItem('cm.user') || '',  // 前回、対応を記録した人の名前(このPCのブラウザが覚える)
    pc: localStorage.getItem('cm.pc') || '',      // このPCの名前(PCごとに一度だけ入力してもらう)
    listeners: {},
    timer: null,
    started: false,
    silent: false,        // 真の間は知らせない(デモの過去の記録を作るとき)
    now: () => Date.now(),
  };

  /* ---------- 小さな知らせの仕組み ---------- */
  CM.on = function (ev, fn) { (CM.listeners[ev] = CM.listeners[ev] || []).push(fn); };
  CM.emit = function (ev, data) { (CM.listeners[ev] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); };

  CM.camera = (id) => CM.settings.cameras.find((c) => c.id === id) || null;
  CM.area = (id) => CM.settings.areas.find((a) => a.id === id) || null;
  CM.stage = (id) => CM.settings.stages.find((s) => s.id === id) || null;
  CM.typeName = (id) => (S.ALERT_TYPES.find((t) => t.id === id) || { name: S.OLD_ALERT_NAMES[id] || id }).name;
  CM.runtime = function (id) {
    if (!CM.rt[id]) CM.rt[id] = { nextDue: null, lastFile: null, prevGray: null, prevLeds: null, nonewStreak: 0, lastNotified: {}, busy: false, last: null };
    return CM.rt[id];
  };
  CM.setUser = function (name) {
    CM.user = name;
    localStorage.setItem('cm.user', name);
    const names = CM.recentNames().filter((n) => n !== name);
    names.unshift(name);
    localStorage.setItem('cm.names', JSON.stringify(names.slice(0, 20)));
  };
  /* このPCで使われた名前(入力の候補に出す) */
  CM.recentNames = function () {
    try { const a = JSON.parse(localStorage.getItem('cm.names') || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch (e) { return []; }
  };
  CM.setPc = function (name) { CM.pc = name; localStorage.setItem('cm.pc', name); };
  /* 履歴の「誰が」の表し方。名前(PC名) */
  CM.whoText = function (h) { return (h.user || '-') + (h.pc ? '(' + h.pc + ')' : ''); };

  /* ---------- 起動と保存先 ---------- */
  CM.init = async function () {
    if (root.CMDemo && root.CMDemo.active) {
      await root.CMDemo.start(CM);
      CM.startScheduler();
      CM.emit('change');
      CM.catchUpAll('open').catch((e) => console.error(e));
      return;
    }
    CM.backendKind = (await ST.meta.get('storage')) || 'browser';
    if (CM.backendKind === 'folder') {
      const h = await ST.meta.get('recordDir');
      if (h && (await ST.ensurePermission(h, 'readwrite', false))) {
        CM.backend = ST.folderBackend(h);
      } else {
        CM.backend = null;
        CM.needRecordPermission = !!h;
        if (!h) { CM.backendKind = 'browser'; CM.backend = ST.browserBackend(); }
      }
    } else {
      CM.backend = ST.browserBackend();
    }
    const src = await ST.meta.get('sourceDir');
    if (src) {
      CM.sourceRoot = src;
      CM.sourceOk = await ST.ensurePermission(src, 'read', false);
      CM.needSourcePermission = !CM.sourceOk;
    }
    if (CM.backend) await CM.loadAll();
    const sh = await ST.meta.get('sharedDir');
    if (sh) {
      CM.sharedRoot = sh;
      CM.sharedOk = await ST.ensurePermission(sh, 'read', false);
      CM.needSharedPermission = !CM.sharedOk;
      if (CM.sharedOk && CM.backend) await CM.loadShared(false);
    }
    CM.startScheduler();
    CM.emit('change');
    CM.catchUpAll('open').catch((e) => console.error(e));
  };

  /* ボタンを押したときに、もう一度フォルダの使用を許可してもらう */
  CM.reconnect = async function () {
    if (CM.needRecordPermission) {
      const h = await ST.meta.get('recordDir');
      if (h && (await ST.ensurePermission(h, 'readwrite', true))) {
        CM.backend = ST.folderBackend(h);
        CM.needRecordPermission = false;
        await CM.loadAll();
      }
    }
    if (CM.needSourcePermission && CM.sourceRoot) {
      CM.sourceOk = await ST.ensurePermission(CM.sourceRoot, 'read', true);
      CM.needSourcePermission = !CM.sourceOk;
    }
    if (CM.needSharedPermission && CM.sharedRoot) {
      CM.sharedOk = await ST.ensurePermission(CM.sharedRoot, 'read', true);
      CM.needSharedPermission = !CM.sharedOk;
      if (CM.sharedOk && CM.backend) await CM.loadShared(false);
    }
    CM.emit('change');
    CM.catchUpAll('open').catch((e) => console.error(e));
  };

  /* ---------- 共有の設定 ----------
   * ツールのHTMLと同じ共有フォルダに置いた設定ファイルを、起動のたびと決まった間隔で読む。
   * 共有フォルダは読むだけで、書き込みはしない。
   * 決まり: 共有のファイルが新しくなったら(または初めて読んだら)、その内容をこのPCの設定にする。
   * このPCで変えた設定は、共有のファイルが差し替わるまでこのPCだけに残る(画面の上に「違います」と出す)。 */
  CM.SHARED_FILE = 'camera-monitor-settings.json';
  CM.shared = { status: null, settings: null, fileTime: null, readAt: null, error: null };
  const SHARED_STAMP_KEY = 'cm.sharedStamp';
  const stampKey = () => (root.CMDemo && root.CMDemo.active ? 'cm.demoSharedStamp' : SHARED_STAMP_KEY);

  CM.chooseSharedFolder = async function (handle) {
    const h = handle || await root.showDirectoryPicker({ id: 'cm-shared', mode: 'read' });
    try { await ST.meta.set('sharedDir', h); } catch (e) { console.warn('共有フォルダの場所を覚えられませんでした', e); }
    CM.sharedRoot = h;
    CM.sharedOk = true;
    CM.needSharedPermission = false;
    localStorage.removeItem(stampKey());
    const res = await CM.loadShared(true);
    CM.emit('change');
    return res;
  };

  CM.stopShared = async function () {
    try { await ST.meta.del('sharedDir'); } catch (e) { /* 何もしない */ }
    CM.sharedRoot = null;
    CM.sharedOk = false;
    CM.needSharedPermission = false;
    localStorage.removeItem(stampKey());
    CM.shared = { status: null, settings: null, fileTime: null, readAt: null, error: null };
    CM.emit('change');
  };

  /* 共有のファイルを読む。force なら、前に読んだときと同じファイルでもこのPCの設定にする。
   * 返す値: 'applied'(反映した) / 'same'(変わっていない) / 'missing'(ファイルがない) / 'error'(読めない) / null(共有を使っていない) */
  CM.loadShared = async function (force) {
    if (!CM.sharedRoot || !CM.sharedOk) return null;
    CM.shared.readAt = Date.now();
    let file;
    try {
      const fh = await CM.sharedRoot.getFileHandle(CM.SHARED_FILE);
      file = await fh.getFile();
    } catch (e) {
      CM.shared.status = e && e.name === 'NotFoundError' ? 'missing' : 'error';
      CM.shared.error = CM.shared.status === 'missing' ? null : (e && e.message) || String(e);
      CM.emit('change');
      return CM.shared.status;
    }
    const stamp = file.lastModified + ':' + file.size;
    let obj;
    try {
      obj = JSON.parse(await file.text());
      if (!obj || typeof obj !== 'object' || !Array.isArray(obj.cameras)) throw new Error('この設定ファイルの形が違います');
    } catch (e) {
      CM.shared.status = 'error';
      CM.shared.error = e.message;
      CM.emit('change');
      return 'error';
    }
    CM.shared.settings = S.normalize(obj);
    CM.shared.fileTime = file.lastModified;
    CM.shared.error = null;
    if (!force && localStorage.getItem(stampKey()) === stamp) { CM.shared.status = 'same'; CM.emit('change'); return 'same'; }
    const first = !localStorage.getItem(stampKey());
    localStorage.setItem(stampKey(), stamp);
    const changed = JSON.stringify(CM.settings) !== JSON.stringify(CM.shared.settings);
    if (changed) await CM.applySettings(CM.shared.settings);
    CM.shared.status = 'applied';
    if (changed) CM.emit('info', first || force ? '共有の設定を読み込みました。' : '共有の設定が新しくなったので、このPCの設定に反映しました(' + U.fmtDateTime(file.lastModified) + ' のファイル)。');
    CM.emit('change');
    return 'applied';
  };

  /* このPCの設定が、共有の設定と違うか */
  CM.sharedDiffers = function () {
    return !!(CM.sharedRoot && CM.shared.settings && JSON.stringify(S.normalize(CM.settings)) !== JSON.stringify(CM.shared.settings));
  };

  /* 書き出す設定(共有用)。設定そのものだけで、PC名・操作者名・記録・フォルダの場所は入らない */
  CM.sharedExportText = function () {
    return JSON.stringify(S.normalize(CM.settings), null, 2);
  };

  CM.chooseSourceFolder = async function () {
    const h = await root.showDirectoryPicker({ id: 'cm-source', mode: 'read' });
    try { await ST.meta.set('sourceDir', h); } catch (e) { console.warn('フォルダの場所を覚えられませんでした', e); }
    CM.sourceRoot = h;
    CM.sourceOk = true;
    CM.needSourcePermission = false;
    Object.values(CM.rt).forEach((r) => { r.nextDue = null; });
    CM.emit('change');
    return h;
  };

  /* 記録の保存先を変える。今の記録は新しい保存先へ写す */
  CM.setStorage = async function (kind) {
    let next;
    if (kind === 'folder') {
      const h = await root.showDirectoryPicker({ id: 'cm-records', mode: 'readwrite' });
      next = ST.folderBackend(h);
      await ST.meta.set('recordDir', h);
    } else {
      next = ST.browserBackend();
    }
    if (CM.backend) await copyAll(CM.backend, next);
    await ST.meta.set('storage', kind);
    CM.backendKind = kind;
    CM.backend = next;
    CM.needRecordPermission = false;
    await CM.loadAll();
    CM.emit('change');
  };

  async function copyAll(from, to) {
    const txt = await from.readText('settings.json');
    if (txt) await to.writeText('settings.json', txt);
    for (const dir of ['records', 'alerts']) {
      for (const name of await from.list(dir)) {
        const t = await from.readText(dir + '/' + name);
        if (t != null) await to.writeText(dir + '/' + name, t);
      }
    }
  }

  CM.loadAll = async function () {
    const txt = await CM.backend.readText('settings.json');
    let raw = null;
    if (txt) { try { raw = JSON.parse(txt); } catch (e) { console.warn('settings.json を読めません', e); } }
    CM.settings = S.normalize(raw);
    if (!txt) await CM.saveSettings();
    CM.days = new Map();
    CM.alerts = [];
    for (const name of (await CM.backend.list('alerts')).sort()) {
      try {
        const arr = JSON.parse(await CM.backend.readText('alerts/' + name));
        if (Array.isArray(arr)) CM.alerts.push(...arr);
      } catch (e) { console.warn('アラートの記録を読めません', name, e); }
    }
    CM.alerts.sort((a, b) => b.at - a.at);
    CM.rt = {};
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86400000);
    await CM.loadDay(U.ymd(yesterday));
    await CM.loadDay(U.ymd(today));
    for (const cam of CM.settings.cameras) {
      const r = CM.runtime(cam.id);
      const recs = CM.recordsFor(cam.id, U.ymd(today)).concat(CM.recordsFor(cam.id, U.ymd(yesterday)));
      const lastOk = recs.filter((x) => x.file).sort((a, b) => b.taken - a.taken)[0];
      if (lastOk) r.lastFile = { name: lastOk.file, lastModified: lastOk.lastModified };
      r.last = recs.sort((a, b) => (b.checked || b.taken) - (a.checked || a.taken))[0] || null;
    }
    await CM.cleanup();
  };

  CM.saveSettings = async function () {
    if (!CM.backend) return;
    await CM.backend.writeText('settings.json', JSON.stringify(CM.settings, null, 2));
  };

  /* 設定を入れ替えて保存する(設定タブの「保存」) */
  CM.applySettings = async function (next) {
    const old = CM.settings;
    CM.settings = S.normalize(next);
    for (const cam of CM.settings.cameras) {
      const o = old.cameras.find((c) => c.id === cam.id);
      if (!o || o.interval !== cam.interval || o.enabled !== cam.enabled || o.folder !== cam.folder) CM.runtime(cam.id).nextDue = null;
      // 検査枠やしきい値が変わったら、次の取得でひとつ前の写真を測り直してから比べる
      if (!o || JSON.stringify(o.leds || []) !== JSON.stringify(cam.leds || []) || o.folder !== cam.folder) CM.runtime(cam.id).prevLeds = null;
    }
    await CM.saveSettings();
    CM.emit('change');
  };

  /* ---------- 撮影記録 ---------- */
  CM.loadDay = async function (day) {
    if (CM.days.has(day)) return CM.days.get(day);
    let arr = [];
    if (CM.backend) {
      const t = await CM.backend.readText('records/' + day + '.json');
      if (t) { try { arr = JSON.parse(t) || []; } catch (e) { console.warn('撮影記録を読めません', day, e); } }
    }
    CM.days.set(day, arr);
    return arr;
  };

  CM.recordsFor = function (camId, day) {
    return (CM.days.get(day) || []).filter((r) => r.cameraId === camId);
  };

  async function saveDay(day) {
    await CM.backend.writeText('records/' + day + '.json', JSON.stringify(CM.days.get(day) || []));
  }

  /* 期間の撮影記録を集める。from, to は 'YYYY-MM-DD' */
  CM.queryRecords = async function (from, to, camId, result) {
    const names = (await CM.backend.list('records')).map((n) => n.replace(/\.json$/, '')).filter((d) => d >= from && d <= to).sort();
    const out = [];
    for (const d of names) {
      for (const r of await CM.loadDay(d)) {
        if (camId && r.cameraId !== camId) continue;
        if (result && !matchResult(r, result)) continue;
        out.push(r);
      }
    }
    return out.sort((a, b) => b.taken - a.taken);
  };

  function matchResult(r, result) {
    if (result === 'ok' || result === 'fail') return r.result === result;
    if (result === 'alert') return r.result === 'alert';
    return (r.alertTypes || []).indexOf(result) >= 0; // アラートの種類
  }

  /* 保存期間を過ぎた記録を消す。元のフォルダの写真は消さない */
  CM.cleanup = async function () {
    const n = CM.settings.numbers;
    if (n.recordDays > 0) {
      const limit = U.ymd(new Date(Date.now() - n.recordDays * 86400000));
      for (const name of await CM.backend.list('records')) {
        const d = name.replace(/\.json$/, '');
        if (d < limit) { await CM.backend.remove('records/' + name); CM.days.delete(d); }
      }
    }
    if (n.alertDays > 0) {
      const limit = Date.now() - n.alertDays * 86400000;
      const before = CM.alerts.length;
      CM.alerts = CM.alerts.filter((a) => a.at >= limit);
      if (CM.alerts.length !== before) {
        for (const name of await CM.backend.list('alerts')) await CM.backend.remove('alerts/' + name);
        const months = new Set(CM.alerts.map((a) => U.ym(new Date(a.at))));
        for (const m of months) await saveMonth(m);
      }
    }
  };

  /* ---------- 写真の元のフォルダを読む ---------- */
  async function cameraDir(cam) {
    if (!CM.sourceRoot || !CM.sourceOk) throw new Error('写真のフォルダが選ばれていません');
    return ST.walkDir(CM.sourceRoot, (cam.folder || '').split('/'), false);
  }

  /* フォルダの写真から、カメラの設定どおりに1枚選ぶ */
  async function pickFromFolder(cam) {
    const dir = await cameraDir(cam);
    const list = [];
    for await (const [name, h] of dir.entries()) {
      if (h.kind !== 'file' || !U.isImageName(name)) continue;
      list.push({ name: name, handle: h });
    }
    if (cam.pick === 'filename') {
      const best = U.pickImage(list.map((x) => ({ name: x.name, handle: x.handle })), 'filename', cam.nameFormat);
      if (!best) return null;
      const file = await best.file.handle.getFile();
      return { name: file.name, lastModified: file.lastModified, file: file };
    }
    const metas = [];
    for (const x of list) {
      const file = await x.handle.getFile();
      metas.push({ name: x.name, lastModified: file.lastModified, file: file });
    }
    const best = U.pickImage(metas, 'latest');
    return best ? best.file : null;
  }
  CM.pickFromFolder = pickFromFolder;

  /* 記録にあるファイル名の写真を元のフォルダから読む。無ければ null */
  CM.readSourceFile = async function (cam, name) {
    try {
      const dir = await cameraDir(cam);
      const fh = await dir.getFileHandle(name);
      return await fh.getFile();
    } catch (e) {
      return null;
    }
  };

  /* 表示用のURL。開きすぎないように古いものは閉じる */
  const urlCache = new Map();
  CM.imageUrl = async function (cam, name) {
    if (!cam || !name) return null;
    const key = cam.id + '/' + name;
    if (urlCache.has(key)) {
      const v = urlCache.get(key);
      urlCache.delete(key);
      urlCache.set(key, v);
      return v;
    }
    const f = await CM.readSourceFile(cam, name);
    if (!f) return null;
    const url = URL.createObjectURL(f);
    urlCache.set(key, url);
    while (urlCache.size > 300) {
      const k = urlCache.keys().next().value;
      URL.revokeObjectURL(urlCache.get(k));
      urlCache.delete(k);
    }
    return url;
  };
  /* 表示中に元の写真が消されたとき、覚えていたURLを捨てる(次は読み直して「消されています」と出す) */
  CM.forgetImage = function (cam, name) {
    if (!cam || !name) return;
    const key = cam.id + '/' + name;
    if (urlCache.has(key)) { URL.revokeObjectURL(urlCache.get(key)); urlCache.delete(key); }
  };

  /* ライブ: いちばん新しい写真を読むだけ。記録はしない */
  CM.latestForLive = async function (cam) {
    const f = await pickFromFolder(cam);
    if (!f) return null;
    let leds = null;
    if (cam.leds && cam.leds.length) { try { leds = await CM.measureLeds(f.file, cam.leds); } catch (e) { leds = null; } }
    return { name: f.name, time: f.lastModified, url: await CM.imageUrl(cam, f.name), leds: leds };
  };

  /* ---------- 比べるための小さな白黒画像 ---------- */
  async function toGray(blob) {
    const bmp = await createImageBitmap(blob);
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(GW, GH) : Object.assign(document.createElement('canvas'), { width: GW, height: GH });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, GW, GH);
    if (bmp.close) bmp.close();
    const data = ctx.getImageData(0, 0, GW, GH).data;
    const g = new Uint8Array(GW * GH);
    for (let i = 0, j = 0; i < data.length; i += 4, j++) {
      g[j] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    }
    return g;
  }
  CM.toGray = toGray;

  /* ---------- 監視範囲(LEDなど)の明るさ ----------
   * 写真をそのままの大きさ(横は最大4096画素)で描き、枠の中の明るさ(0〜255)の平均を出す。
   * LEDは写真の中で小さいので、比べるための小さな白黒画像は使わない。 */
  const LED_MAX_W = 4096;
  CM.measureLeds = async function (blob, leds) {
    if (!leds || !leds.length) return [];
    const bmp = await createImageBitmap(blob);
    const bw = bmp.width || 640, bh = bmp.height || 480;
    const sc = Math.min(1, LED_MAX_W / bw);
    const cw = Math.max(1, Math.round(bw * sc)), ch = Math.max(1, Math.round(bh * sc));
    const canvas = Object.assign(document.createElement('canvas'), { width: cw, height: ch });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, cw, ch);
    if (bmp.close) bmp.close();
    return leds.map((l) => {
      const r = l.rect;
      const x = Math.min(cw - 1, Math.max(0, Math.floor(r.x * cw)));
      const y = Math.min(ch - 1, Math.max(0, Math.floor(r.y * ch)));
      const w = Math.max(1, Math.min(cw - x, Math.round(r.w * cw)));
      const h = Math.max(1, Math.min(ch - y, Math.round(r.h * ch)));
      const d = ctx.getImageData(x, y, w, h).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      const v = Math.round(sum / (w * h));
      return { id: l.id, name: l.name, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, v: v, th: l.threshold, on: v > l.threshold };
    });
  };

  CM.ledStateName = (on) => (on ? '点灯' : '消灯');
  CM.ledChangesText = (changes) => (changes || []).map((c) => c.name + ': ' + CM.ledStateName(c.from) + '→' + CM.ledStateName(c.to)).join('、');

  /* 監視範囲を描くもとにする写真。定期撮影で表示中の記録の写真を読み、
     読めなければ(または表示中のものがなければ)フォルダのいちばん新しい写真 */
  CM.shownPhoto = async function (cam, rec) {
    if (rec && rec.file) {
      try {
        const f = await CM.readSourceFile(cam, rec.file);
        if (f) return { blob: f, name: rec.file, at: rec.taken, shown: true };
      } catch (e) { /* 次へ */ }
    }
    const gone = !!(rec && rec.file);
    try {
      const f = await pickFromFolder(cam);
      if (f) return { blob: f.file, name: f.name, at: f.lastModified, shown: false, gone: gone };
    } catch (e) { /* 読めない */ }
    return null;
  };

  /* ---------- 取得とアラート判定 ---------- */
  /* given があるときは、その写真で記録する(閉じていた間の写真をさかのぼって調べるとき)。
   * given = { file: {name, lastModified, file}, at: 写真の時刻, raised: 出たアラートを入れる配列 } */
  /* 写真の時刻。ブラウザは作成日時を読めないので、更新日時(ファイル名の日時で選ぶカメラはその日時)を使う */
  function photoTime(cam, f) {
    if (cam.pick === 'filename') {
      const t = U.parseFilenameDate(f.name, cam.nameFormat);
      if (t != null) return t;
    }
    return f.lastModified;
  }
  CM.photoTime = photoTime;

  CM.capture = async function (cam, planned, given) {
    const r = CM.runtime(cam.id);
    if (r.busy || !CM.backend) return null;
    r.busy = true;
    const now = given ? given.at : CM.now();
    if (!given && planned) CM.noteDelay(cam, now - planned);
    const live = !!(given && given.live); // ふだんの見回りで、増えていた写真を1枚ずつ記録するとき
    const rec = {
      id: U.uid('rec'), cameraId: cam.id, planned: planned || now, taken: now, checked: given ? CM.now() : now,
      result: 'ok', file: null, lastModified: null, reason: null, alertTypes: [], diffs: {},
    };
    if (given && !live) rec.catchup = true;
    const raised = [];
    try {
      let picked = null;
      if (given) picked = given.file;
      else try {
        picked = await pickFromFolder(cam);
      } catch (e) {
        rec.result = 'fail';
        rec.reason = S.FAIL_REASONS.folder;
      }
      if (rec.result !== 'fail') {
        if (!picked || (r.lastFile && r.lastFile.name === picked.name && r.lastFile.lastModified === picked.lastModified)) {
          rec.result = 'fail';
          rec.reason = S.FAIL_REASONS.nonew;
        }
      }
      const a = cam.alerts;
      const n = CM.settings.numbers;
      if (rec.result === 'fail') {
        if (rec.reason === S.FAIL_REASONS.nonew) {
          // 新しい写真がないときは、決めた回数続いたら知らせる。毎回の失敗は記録には残す
          r.nonewStreak++;
          rec.missCount = r.nonewStreak;
          rec.missLimit = S.nonewLimit(cam, n);
          if (a.fail.on && r.nonewStreak >= rec.missLimit) rec.alertTypes.push('fail');
        } else if (a.fail.on) {
          rec.alertTypes.push('fail'); // フォルダが開けないときはすぐ知らせる
        }
      } else {
        r.nonewStreak = 0; // 新しい写真が来たら数え直す
        delete r.lastNotified.fail; // 次に止まったときは、また回数がそろった時点で知らせる
        rec.file = picked.name;
        rec.lastModified = picked.lastModified;
        rec.taken = photoTime(cam, picked); // 記録は写真の時刻で付ける(昨日の写真なら昨日の記録)
        let gray = null;
        try { gray = await toGray(picked.file); } catch (e) { console.warn('写真を読み取れません', picked.name, e); }
        if (gray) {
          if (!r.prevGray && r.lastFile) {
            const pf = await CM.readSourceFile(cam, r.lastFile.name);
            if (pf) { try { r.prevGray = await toGray(pf); } catch (e) { r.prevGray = null; } }
          }
          const th = n.pixelThreshold;
          if (r.prevGray) {
            const d = U.diffPercent(gray, r.prevGray, GW, GH, th);
            rec.diffs.change = round1(d);
            if (a.change.on && d >= a.change.sens) rec.alertTypes.push('change');
          }
          r.prevGray = gray;
        }
        const leds = cam.leds || [];
        if (leds.length) {
          let cur = null;
          try { cur = await CM.measureLeds(picked.file, leds); } catch (e) { console.warn('監視範囲を測れません', picked.name, e); }
          if (cur) {
            // 比べる相手はひとつ前に取得できた写真。開き直した直後は、その写真を読み直して測る
            if (!r.prevLeds && r.lastFile) {
              const pf = await CM.readSourceFile(cam, r.lastFile.name);
              if (pf) { try { r.prevLeds = toLedMap(await CM.measureLeds(pf, leds)); } catch (e) { r.prevLeds = null; } }
            }
            rec.leds = cur.map((x) => ({ id: x.id, name: x.name, rect: x.rect, v: x.v, th: x.th, on: x.on }));
            if (r.prevLeds) {
              const changes = cur.filter((x) => r.prevLeds[x.id] !== undefined && r.prevLeds[x.id] !== x.on)
                .map((x) => ({ id: x.id, name: x.name, from: r.prevLeds[x.id], to: x.on }));
              if (changes.length) {
                rec.ledChanges = changes;
                if (a.led && a.led.on) rec.alertTypes.push('led');
              }
            }
            r.prevLeds = toLedMap(cur);
          }
        }
        r.lastFile = { name: picked.name, lastModified: picked.lastModified };
        if (rec.alertTypes.length) rec.result = 'alert';
      }

      const day = U.ymd(new Date(rec.taken));
      const arr = await CM.loadDay(day);
      arr.push(rec);
      await saveDay(day);
      r.last = rec;

      for (const type of rec.alertTypes) {
        // 監視範囲の点灯・消灯は、変わるたびに知らせる(再通知までの間でまとめない)
        if (type === 'led') { raised.push(await addAlert(cam, rec, type)); continue; }
        const lastAt = r.lastNotified[type] || 0;
        if (now - lastAt < CM.settings.numbers.renotifyMin * 60000) continue; // 再通知までの間は新しく作らない
        r.lastNotified[type] = now;
        raised.push(await addAlert(cam, rec, type));
      }
    } finally {
      r.busy = false;
    }
    if (given && !live) {
      // さかのぼりでは1件ずつ知らせず、終わってからまとめて知らせる
      if (given.raised) given.raised.push(...raised);
      return rec;
    }
    CM.emit('change');
    if (!CM.silent) raised.forEach((al) => CM.notify(al));
    return rec;
  };

  /* ---------- 閉じていた間・遅れていた間の写真をさかのぼって調べる ---------- */
  /* フォルダの写真を、古い順に並べて返す。key は並べる基準の時刻 */
  async function listFolder(cam) {
    const dir = await cameraDir(cam);
    const out = [];
    for await (const [name, h] of dir.entries()) {
      if (h.kind !== 'file' || !U.isImageName(name)) continue;
      const file = await h.getFile();
      const key = cam.pick === 'filename' ? U.parseFilenameDate(name, cam.nameFormat) : file.lastModified;
      if (key == null) continue;
      out.push({ name: name, lastModified: file.lastModified, file: file, key: key });
    }
    return out.sort((a, b) => a.key - b.key || (a.name < b.name ? -1 : 1));
  }

  /* 最後に記録した写真。今日・昨日になければ、残っている記録を新しい日から探す */
  async function lastRecorded(cam) {
    const r = CM.runtime(cam.id);
    if (r.lastFile) return r.lastFile;
    let days = [];
    try { days = (await CM.backend.list('records')).map((n) => n.replace(/\.json$/, '')).sort().reverse(); } catch (e) { days = []; }
    for (const d of days.slice(0, 60)) {
      await CM.loadDay(d);
      const hit = CM.recordsFor(cam.id, d).filter((x) => x.file).sort((a, b) => b.taken - a.taken)[0];
      if (hit) return { name: hit.file, lastModified: hit.lastModified };
    }
    return null;
  }

  /* 1台ぶん。前に記録した写真より新しい写真を古い順に全部調べ、記録とアラートを付ける */
  CM.catchUp = async function (cam, why) {
    const n = CM.settings.numbers;
    const max = Math.max(0, Math.floor(Number(n.catchupMax) || 0));
    const r = CM.runtime(cam.id);
    if (!max || !cam.enabled || r.busy || r.catching || !CM.backend || !CM.sourceOk) return null;
    r.catching = true;
    try {
      const last = await lastRecorded(cam);
      if (!last) return null; // まだ1枚も記録していないカメラは、今からふつうに始める
      let metas;
      try { metas = await listFolder(cam); } catch (e) { return null; }
      const lastKey = cam.pick === 'filename' ? U.parseFilenameDate(last.name, cam.nameFormat) : last.lastModified;
      const keep = n.recordDays > 0 ? CM.now() - n.recordDays * 86400000 : -Infinity;
      let list = metas.filter((m) => (lastKey == null || m.key > lastKey) && m.name !== last.name && m.lastModified >= keep);
      // もう記録した写真は調べ直さない
      const done = new Set();
      for (const d of new Set(list.map((m) => U.ymd(new Date(m.key))))) {
        await CM.loadDay(d);
        CM.recordsFor(cam.id, d).forEach((x) => { if (x.file) done.add(x.file); });
      }
      list = list.filter((m) => !done.has(m.name));
      const found = list.length;
      if (!found) return null;
      if (list.length > max) list = list.slice(-max);
      if (!r.lastFile) r.lastFile = last;
      const raised = [];
      for (const m of list) {
        await CM.capture(cam, m.key, { file: m, at: m.key, raised: raised });
      }
      return { cameraId: cam.id, name: cam.name, why: why, found: found, checked: list.length, skipped: found - list.length, alerts: raised, from: list[0].key, to: list[list.length - 1].key };
    } finally {
      r.catching = false;
    }
  };

  /* ふだんの見回り。前に記録した写真より後に増えた写真を、古い順に1枚ずつ記録する
     (15秒後に3枚増えていたら3件。どれも写真の時刻で記録する)。増えていなければ「新しい写真なし」を記録 */
  CM.check = async function (cam, planned) {
    const r = CM.runtime(cam.id);
    if (r.busy || r.catching || !CM.backend) return null;
    const last = r.lastFile;
    if (!last) return CM.capture(cam, planned); // まだ1枚も記録していないカメラは、最新の1枚から始める
    let list = null;
    try {
      const metas = await listFolder(cam);
      const lastKey = photoTime(cam, last);
      list = metas.filter((m) => m.key > lastKey && m.name !== last.name);
      const done = new Set();
      for (const d of new Set(list.map((m) => U.ymd(new Date(m.key))))) {
        await CM.loadDay(d);
        CM.recordsFor(cam.id, d).forEach((x) => { if (x.file) done.add(x.file); });
      }
      list = list.filter((m) => !done.has(m.name));
    } catch (e) { list = null; }
    // 増えていない・フォルダが開けない・同じ名前で上書きされた写真は、これまでどおり最新の1枚で調べる
    if (!list || !list.length) { r.lastBatch = 1; return CM.capture(cam, planned); }
    const max = Math.max(1, Math.floor(Number(CM.settings.numbers.catchupMax) || 300));
    if (list.length > max) list = list.slice(-max);
    if (planned) CM.noteDelay(cam, CM.now() - planned);
    r.catching = true;
    let rec = null;
    try {
      for (const m of list) {
        const one = await CM.capture(cam, planned, { file: m, at: m.key, live: true });
        if (one) rec = one;
      }
    } finally { r.catching = false; }
    r.lastBatch = list.length;
    return rec;
  };

  /* 全部のカメラ。終わったら、まとめのお知らせを1つ出す */
  CM.catchUpAll = async function (why, cams) {
    const results = [];
    for (const cam of cams || CM.settings.cameras) {
      try {
        const res = await CM.catchUp(cam, why);
        if (res) results.push(res);
      } catch (e) { console.error('さかのぼって調べられません', cam.name, e); }
    }
    if (!results.length) return null;
    const sum = {
      id: U.uid('nt'), kind: 'catchup', why: why, at: Date.now(), cams: results,
      checked: results.reduce((s, x) => s + x.checked, 0),
      skipped: results.reduce((s, x) => s + x.skipped, 0),
      alerts: results.reduce((s, x) => s.concat(x.alerts), []),
    };
    CM.notices = CM.notices.filter((x) => x.kind !== 'catchup' || x.why !== why);
    CM.notices.push(sum);
    CM.emit('change');
    if (!CM.silent && sum.alerts.length) CM.notifySummary(sum);
    return sum;
  };

  /* 予定の時刻からどれだけ遅れて確認したかを覚える。設定の秒数より遅れたらお知らせを出す */
  CM.notices = [];
  CM.lag = null;
  CM.noteDelay = function (cam, ms) {
    const lim = Math.max(1, Number(CM.settings.numbers.lateSec) || 90) * 1000;
    if (!(ms > lim)) return;
    if (!CM.lag) CM.lag = { since: Date.now(), maxMs: 0, cams: {} };
    CM.lag.maxMs = Math.max(CM.lag.maxMs, ms);
    CM.lag.cams[cam.id] = Math.max(CM.lag.cams[cam.id] || 0, ms);
    CM.lag.last = Date.now();
  };
  CM.dismissNotice = function (id) {
    if (id === 'lag') CM.lag = null;
    else CM.notices = CM.notices.filter((x) => x.id !== id);
    CM.emit('change');
  };

  /* 失敗の理由の文。新しい写真がないときは、何回続いたかを添える */
  CM.failText = function (rec) {
    if (!rec || !rec.reason) return '';
    return rec.missCount ? rec.reason + '(' + rec.missCount + '回続けて)' : rec.reason;
  };

  function round1(v) { return v == null ? null : Math.round(v * 10) / 10; }
  function toLedMap(list) { const m = {}; (list || []).forEach((x) => { m[x.id] = x.on; }); return m; }

  function firstOpenStage() {
    return CM.settings.stages.find((s) => !s.done) || CM.settings.stages[0];
  }

  async function addAlert(cam, rec, type) {
    const stage = firstOpenStage();
    const al = {
      id: U.uid('al'), cameraId: cam.id, recordId: rec.id, recordDay: U.ymd(new Date(rec.taken)),
      type: type, at: rec.taken, diff: type === 'fail' ? null : rec.diffs[type],
      reason: type === 'fail' ? CM.failText(rec) : type === 'led' ? CM.ledChangesText(rec.ledChanges) : null, file: rec.file,
      leds: type === 'led' ? rec.leds : undefined,
      ledChanges: type === 'led' ? rec.ledChanges : undefined,
      stageId: stage.id,
      history: [{ at: rec.taken, user: '(自動)', stageId: stage.id, memo: '発生' }],
    };
    CM.alerts.unshift(al);
    await saveMonth(U.ym(new Date(al.at)));
    return al;
  }

  async function saveMonth(month) {
    const arr = CM.alerts.filter((a) => U.ym(new Date(a.at)) === month).sort((a, b) => a.at - b.at);
    await CM.backend.writeText('alerts/' + month + '.json', JSON.stringify(arr));
  }

  /* 対応状況を変える。対応した人、日時、メモを履歴に残す */
  CM.setAlertStage = async function (alertId, stageId, memo, who) {
    const al = CM.alerts.find((a) => a.id === alertId);
    if (!al) return;
    al.stageId = stageId;
    who = who || {};
    al.history.push({ at: Date.now(), user: who.user || CM.user || '-', pc: who.pc != null ? who.pc : CM.pc || '', stageId: stageId, memo: memo || '' });
    await saveMonth(U.ym(new Date(al.at)));
    CM.emit('change');
  };

  /* 対応状況をまとめて変える。1件ずつと同じく、全部の履歴に人・PC・日時・メモを残す。変えた件数を返す */
  CM.setAlertStages = async function (alertIds, stageId, memo, who) {
    who = who || {};
    const at = Date.now();
    const months = new Set();
    let n = 0;
    for (const id of alertIds) {
      const al = CM.alerts.find((a) => a.id === id);
      if (!al) continue;
      al.stageId = stageId;
      al.history.push({ at: at, user: who.user || CM.user || '-', pc: who.pc != null ? who.pc : CM.pc || '', stageId: stageId, memo: memo || '' });
      months.add(U.ym(new Date(al.at)));
      n++;
    }
    for (const m of months) await saveMonth(m);
    if (n) CM.emit('change');
    return n;
  };

  /* ---------- このPCの初期設定 ----------
   * 記録の保存先がフォルダなら、中に使うフォルダを作っておく。作ったフォルダの名前を返す */
  CM.STORE_DIRS = ['records', 'alerts'];
  CM.prepareStore = async function () {
    const b = CM.backend;
    if (!b || !b.mkdir) return [];
    for (const d of CM.STORE_DIRS) await b.mkdir(d);
    return CM.STORE_DIRS.slice();
  };
  CM.setupDoneAt = () => Number(localStorage.getItem('cm.setupAt')) || null;
  CM.markSetupDone = () => localStorage.setItem('cm.setupAt', String(CM.now()));

  /* 初期化。what.settings / what.records のうち真のものを消す。
   * 元の写真フォルダには触らない。写真の親フォルダと記録の保存先の場所、このPCの名前はそのまま */
  CM.resetData = async function (what) {
    const b = CM.backend;
    if (what.records) {
      for (const dir of ['records', 'alerts']) for (const n of await b.list(dir)) await b.remove(dir + '/' + n);
      CM.days = new Map();
      CM.alerts = [];
      Object.values(CM.rt).forEach((r) => { Object.assign(r, { lastFile: null, prevGray: null, prevLeds: null, nonewStreak: 0, lastNotified: {}, last: null }); });
    }
    if (what.settings) {
      CM.settings = S.normalize(null);
      CM.rt = {};
    }
    await CM.saveSettings();
    CM.emit('change');
  };

  CM.isOpenAlert = function (al) {
    const st = CM.stage(al.stageId);
    return !st || !st.done;
  };
  CM.openAlertCount = () => CM.alerts.filter(CM.isOpenAlert).length;

  /* ---------- 定期的な取得 ---------- */
  CM.startScheduler = function () {
    if (CM.timer) clearInterval(CM.timer);
    CM.timer = setInterval(CM.tick, 5000);
  };

  CM.tick = async function () {
    const now = Date.now();
    if (CM.sharedRoot && CM.sharedOk && CM.backend) {
      const every = Math.max(10, Number(CM.settings.numbers.sharedReloadSec) || 60) * 1000;
      if (!CM.shared.readAt || now - CM.shared.readAt >= every) await CM.loadShared(false).catch((e) => console.error(e));
    }
    if (!CM.backend || !CM.sourceOk) return;
    // 前の確認からの間。裏のタブやスリープで、5秒ごとのはずが大きく空くことがある
    const gap = CM.lastTickAt ? now - CM.lastTickAt : 0;
    CM.lastTickAt = now;
    const late = [];
    for (const cam of CM.settings.cameras) {
      if (!cam.enabled) continue;
      const r = CM.runtime(cam.id);
      if (r.catching) continue;
      if (!r.nextDue) { r.nextDue = U.nextSlot(now, cam.interval); continue; }
      if (now >= r.nextDue) {
        const planned = r.nextDue;
        r.nextDue = U.nextSlot(now, cam.interval);
        // 予定を2回以上飛ばすほど遅れたときは、その間の写真をさかのぼって調べる
        if (now - planned >= Math.max(1, cam.interval) * 60000) { CM.noteDelay(cam, now - planned); late.push(cam); continue; }
        CM.check(cam, planned).catch((e) => console.error(e));
      }
    }
    if (late.length) CM.catchUpAll('late', late).catch((e) => console.error(e));
    if (gap > 60000) CM.emit('change');
    if (!CM.lastCleanupDay || CM.lastCleanupDay !== U.ymd(new Date(now))) {
      CM.lastCleanupDay = U.ymd(new Date(now));
      CM.cleanup().catch((e) => console.error(e));
    }
  };

  CM.nextDue = function (cam) {
    const r = CM.runtime(cam.id);
    if (!cam.enabled) return null;
    return r.nextDue || U.nextSlot(Date.now(), cam.interval);
  };

  /* カメラの状態: ok / alert / fail / paused / none */
  CM.cameraState = function (cam) {
    if (!cam.enabled) return 'paused';
    const last = CM.runtime(cam.id).last;
    if (!last) return 'none';
    return last.result;
  };

  /* ---------- 知らせ方 ---------- */
  let audioCtx = null;
  CM.unlockAudio = function () {
    if (!audioCtx && (root.AudioContext || root.webkitAudioContext)) audioCtx = new (root.AudioContext || root.webkitAudioContext)();
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  };

  function playSound(type, volume) {
    CM.unlockAudio();
    if (!audioCtx) return;
    const patterns = {
      beep: [[880, 0, 0.35]],
      chime: [[1047, 0, 0.3], [784, 0.32, 0.5]],
      alarm: [[988, 0, 0.15], [988, 0.22, 0.15], [988, 0.44, 0.15], [988, 0.66, 0.3]],
    };
    const vol = Math.max(0, Math.min(100, volume)) / 100 * 0.5;
    const t0 = audioCtx.currentTime + 0.02;
    for (const [freq, start, dur] of patterns[type] || patterns.beep) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, t0 + start);
      gain.gain.linearRampToValueAtTime(vol, t0 + start + 0.02);
      gain.gain.linearRampToValueAtTime(0, t0 + start + dur);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + start);
      osc.stop(t0 + start + dur + 0.05);
    }
  }

  CM.alertMessage = function (al) {
    const cam = CM.camera(al.cameraId);
    let msg = (al.test ? '【テスト】' : '') + (cam ? cam.no + ' ' + cam.name : (al.test ? 'カメラ' : '不明なカメラ')) + ': ' + CM.typeName(al.type);
    if (al.diff != null) msg += '(差 ' + al.diff + '%)';
    if (al.reason) msg += '(' + al.reason + ')';
    return msg;
  };

  /* このアラートをどの方法で知らせるか。カメラごとの設定(知らせない/このカメラだけ選ぶ)が一括の設定より優先 */
  CM.notifyWays = function (cam) {
    const nt = CM.settings.notify;
    const cn = cam && cam.notify;
    const out = {};
    S.NOTIFY_WAYS.forEach((k) => {
      out[k] = cn && cn.mode === 'off' ? false
        : cn && cn.mode === 'custom' ? !!cn.ways[k]
          : !!(nt.all.on && nt[k].on);
    });
    return out;
  };

  /* さかのぼって見つかったアラートは、いちばん新しい1件だけ、いつもの知らせ方で知らせる(件数は画面の帯に出す) */
  CM.notifySummary = function (sum) {
    const newest = sum.alerts.slice().sort((a, b) => b.at - a.at)[0];
    if (newest) CM.notify(newest);
  };

  CM.notify = function (al, only) {
    const nt = CM.settings.notify;
    const msg = CM.alertMessage(al);
    const title = CM.settings.appName + ' アラート';
    const ways = only ? null : CM.notifyWays(CM.camera(al.cameraId));
    const use = (k) => (only ? only === k : ways[k]);
    if (use('screen')) CM.emit('toast', { alert: al, message: msg });
    if (use('sound')) playSound(nt.sound.type, nt.sound.volume);
    if (use('desktop') && root.Notification) {
      if (Notification.permission === 'granted') new Notification(title, { body: msg });
      else if (only && Notification.permission !== 'denied') {
        Notification.requestPermission().then((p) => { if (p === 'granted') new Notification(title, { body: msg }); });
      } else if (only) CM.emit('message', 'このブラウザではパソコンの通知が止められています。ブラウザのサイトの設定で許可してください。');
    } else if (only === 'desktop') {
      CM.emit('message', 'このブラウザはパソコンの通知に対応していません。');
    }
    if (use('mailDraft') && nt.mailDraft.to) {
      const body = msg + '\n日時: ' + U.fmtDateTime(al.at) + '\n';
      const a = document.createElement('a');
      a.href = 'mailto:' + encodeURIComponent(nt.mailDraft.to).replace(/%40/g, '@').replace(/%2C/g, ',') +
        '?subject=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
      a.click();
    }
    if (use('webhook') && nt.webhook.url) {
      const cam = CM.camera(al.cameraId);
      const payload = {
        text: title + ': ' + msg,
        camera: cam ? { no: cam.no, name: cam.name } : null,
        type: al.type, typeName: CM.typeName(al.type), at: new Date(al.at).toISOString(),
        diff: al.diff, reason: al.reason,
      };
      fetch(nt.webhook.url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) })
        .catch((e) => CM.emit('message', '送信先URLへ送れませんでした: ' + e.message));
    }
  };

  /* 設定タブの「テスト」ボタン */
  CM.testNotify = function (kind) {
    const nt = CM.settings.notify;
    if (kind === 'mailDraft' && !nt.mailDraft.to) { CM.emit('message', 'メールの宛先を入れてからテストしてください。'); return; }
    if (kind === 'webhook' && !nt.webhook.url) { CM.emit('message', '送信先URLを入れてからテストしてください。'); return; }
    if (kind === 'sound') CM.unlockAudio();
    const fake = { id: 'test', test: true, cameraId: (CM.settings.cameras[0] || {}).id, type: 'change', at: Date.now(), diff: 12.3, reason: null };
    CM.notify(fake, kind);
    if (kind === 'webhook') CM.emit('info', '送信先URLへテストを送りました。届いたかは受け取る側で確かめてください。');
  };

  /* ---------- 書き出し ---------- */
  CM.download = function (filename, text, type) {
    const blob = new Blob(['﻿' + text], { type: type || 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  CM.recordsCsv = function (records) {
    const rows = [['カメラ番号', 'カメラ名', '予定の時刻', '写真の時刻', '確認した時刻', '結果', 'ファイル名', '失敗した理由', 'アラート', '前回との差%', '監視範囲(明るさ)']];
    for (const r of records) {
      const cam = CM.camera(r.cameraId) || {};
      rows.push([cam.no, cam.name, U.fmtDateTime(r.planned), r.file ? U.fmtDateTime(r.taken) : '', U.fmtDateTime(r.checked || r.taken), resultName(r.result), r.file || '', r.reason || '',
        (r.alertTypes || []).map(CM.typeName).join(' / '), val(r.diffs, 'change'),
        (r.leds || []).map((x) => x.name + ':' + CM.ledStateName(x.on) + '(' + x.v + ')').join(' ')]);
    }
    return U.toCsv(rows);
  };

  CM.alertsCsv = function (alerts) {
    const rows = [['発生日時', 'カメラ番号', 'カメラ名', '種類', '差%', '理由', '状態', '対応の履歴']];
    for (const a of alerts) {
      const cam = CM.camera(a.cameraId) || {};
      const st = CM.stage(a.stageId) || {};
      const hist = a.history.map((h) => U.fmtDateTime(h.at) + ' ' + CM.whoText(h) + ' ' + ((CM.stage(h.stageId) || {}).name || '') + (h.memo ? ' ' + h.memo : '')).join(' | ');
      rows.push([U.fmtDateTime(a.at), cam.no, cam.name, CM.typeName(a.type), a.diff == null ? '' : a.diff, a.reason || '', st.name || '', hist]);
    }
    return U.toCsv(rows);
  };

  function val(o, k) { return o && o[k] != null ? o[k] : ''; }
  function resultName(r) { return { ok: '正常', fail: '撮影失敗', alert: 'アラートあり' }[r] || r; }
  CM.resultName = resultName;

  /* 選んだ画像を、操作しているパソコンの中の別のフォルダへ写す */
  CM.exportImages = async function (records) {
    const out = await root.showDirectoryPicker({ id: 'cm-export', mode: 'readwrite' });
    let ok = 0, missing = 0;
    for (const r of records) {
      const cam = CM.camera(r.cameraId);
      const f = cam && r.file ? await CM.readSourceFile(cam, r.file) : null;
      if (!f) { missing++; continue; }
      const safe = (cam.no + '_' + cam.name + '_' + r.file).replace(/[\\/:*?"<>|]/g, '_');
      const fh = await out.getFileHandle(safe, { create: true });
      const w = await fh.createWritable();
      await w.write(f);
      await w.close();
      ok++;
    }
    return { ok, missing };
  };

  /* フォルダの中のサブフォルダ(カメラに割り当てる候補) */
  CM.listSubfolders = async function (path) {
    if (!CM.sourceRoot || !CM.sourceOk) return [];
    try {
      const d = await ST.walkDir(CM.sourceRoot, (path || '').split('/'), false);
      const out = [];
      for await (const [name, h] of d.entries()) if (h.kind === 'directory') out.push(name);
      return out.sort();
    } catch (e) {
      return [];
    }
  };

  CM.GW = GW;
  CM.GH = GH;
  root.CM = CM;
})(window);
