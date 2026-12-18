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
    if (!CM.rt[id]) CM.rt[id] = { nextDue: null, lastFile: null, prevGray: null, prevLeds: null, blink: null, lastNotified: {}, busy: false, last: null };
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
    await CM.loadCamDirs();
    // 設定は、ツールのフォルダ(このHTMLがあるフォルダ)の設定ファイルだけに置く
    const sh = await ST.meta.get('sharedDir');
    if (sh) {
      CM.sharedRoot = sh;
      CM.sharedOk = await ST.ensurePermission(sh, 'read', false);
      // 設定を変えたら設定ファイルに書くので、書き込みの許可も要る(切れていたら「許可する」で取り直す)
      CM.needSharedPermission = !CM.sharedOk || !(await ST.ensurePermission(sh, 'readwrite', false));
      if (CM.sharedOk) await CM.loadShared(false);
      await CM.splitSharedIfOld();
    }
    await CM.migrateLegacy();
    if (CM.backend) await CM.loadAll();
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
        await CM.migrateLegacy();
      }
    }
    if (CM.needSourcePermission && CM.sourceRoot) {
      CM.sourceOk = await ST.ensurePermission(CM.sourceRoot, 'read', true);
      CM.needSourcePermission = !CM.sourceOk;
    }
    for (const id of Object.keys(CM.camDirs)) {
      if (CM.camDirOk[id] || !CM.camera(id)) continue;
      CM.camDirOk[id] = await ST.ensurePermission(CM.camDirs[id], 'read', true);
      if (CM.camDirOk[id]) CM.runtime(id).nextDue = null;
    }
    if (CM.needSharedPermission && CM.sharedRoot) {
      // 書き込みも許可してもらう。断られたら読むだけの許可で動く(設定の変更は共有に書けない)
      const rw = await ST.ensurePermission(CM.sharedRoot, 'readwrite', true);
      CM.sharedOk = rw || await ST.ensurePermission(CM.sharedRoot, 'read', true);
      CM.needSharedPermission = false;
      if (CM.sharedOk) await CM.loadShared(false);
      if (CM.sharedOk && CM.sharedDiffers()) await CM.syncShared({}).catch((e) => console.error(e));
      await CM.splitSharedIfOld();
      await CM.migrateLegacy();
    }
    CM.emit('change');
    CM.catchUpAll('open').catch((e) => console.error(e));
  };

  /* ---------- 設定ファイル ----------
   * 設定は、ツールのHTMLと同じフォルダ(ツールのフォルダ)の設定ファイル(全体のファイル+カメラごとのファイル)だけに置く。PCの中には控えを置かない。
   * 起動のたびと決まった間隔で読む。設定ファイルが新しくなったら(または初めて読んだら)、その内容を画面の設定にする。
   * ツールのフォルダを選んだときにファイルがなければ、このPCの今の設定で作る。
   * このPCで設定を変えたら、設定ファイルにも書く。書く前に読み直し、ほかのPCが先に書き換えていたら上書きしない。
   * 書けないとき(許可がない、読み取り専用のフォルダなど)は、画面の上に出す。 */
  CM.SHARED_FILE = 'camera-monitor-settings.json';
  CM.shared = { status: null, settings: null, fileTime: null, readAt: null, error: null, writeError: null, conflict: false };
  const SHARED_STAMP_KEY = 'cm.sharedStamp';
  const stampKey = () => (root.CMDemo && root.CMDemo.active ? 'cm.demoSharedStamp' : SHARED_STAMP_KEY);

  /* 書き込むフォルダが、カメラの写真のフォルダと同じなら止める(写真のフォルダには何も書かない) */
  CM.notPhotoFolder = async function (h, what) {
    if (!h || typeof h.isSameEntry !== 'function') return;
    for (const id of Object.keys(CM.camDirs || {})) {
      let same = false;
      try { same = await h.isSameEntry(CM.camDirs[id]); } catch (e) { same = false; }
      if (same) {
        const cam = CM.camera(id);
        throw new Error('選んだフォルダは「' + (cam ? cam.name : 'カメラ') + '」の写真のフォルダです。写真のフォルダには何も書かないので、' + what + 'には別のフォルダを選んでください。');
      }
    }
  };

  CM.chooseSharedFolder = async function (handle) {
    const h = handle || await root.showDirectoryPicker({ id: 'cm-shared', mode: 'readwrite' });
    await CM.notPhotoFolder(h, '設定ファイルの置き場所');
    try { await ST.meta.set('sharedDir', h); } catch (e) { console.warn('ツールのフォルダの場所を覚えられませんでした', e); }
    CM.sharedRoot = h;
    CM.sharedOk = true;
    CM.needSharedPermission = false;
    localStorage.removeItem(stampKey());
    // 前のツールのフォルダで読んだ内容は使わない
    CM.shared = { status: null, settings: null, fileTime: null, readAt: null, error: null, writeError: null, conflict: false };
    let res = await CM.loadShared(true);
    // まだ設定ファイルがなければ、今の画面の設定で作る
    if (res === 'missing') {
      const w = await CM.syncShared({ prompt: true });
      if (w === 'created') res = 'created';
    }
    await CM.splitSharedIfOld();
    await CM.migrateLegacy();
    try { await CM.prepareMaster(); } catch (e) { console.warn('master フォルダを作れませんでした', e); }
    CM.emit('change');
    return res;
  };

  /* 前の版は、設定の控えをPCの中(記録の保存先の settings.json)にも置いていた。
   * 設定ファイルがあれば控えは使わずに消す。設定ファイルがなければ、控えで一度だけ設定ファイルを作ってから消す。
   * ツールのフォルダをまだ選んでいなければ、選ぶまでは控えの内容を画面に出しておく(保存はしない)。 */
  CM.legacy = false;
  CM.migrateLegacy = async function () {
    if (!CM.backend || (root.CMDemo && root.CMDemo.active)) return null;
    let txt = null;
    try { txt = await CM.backend.readText('settings.json'); } catch (e) { txt = null; }
    if (!txt) { CM.legacy = false; return null; }
    let raw = null;
    try { raw = JSON.parse(txt); } catch (e) { raw = null; }
    const ready = CM.sharedRoot && CM.sharedOk;
    if (ready && CM.shared.loaded) {
      await CM.backend.remove('settings.json');
      CM.legacy = false;
      return 'removed';
    }
    if (ready && CM.shared.status === 'missing' && raw) {
      CM.settings = S.normalize(raw);
      CM.restoreRuntime();
      const w = await CM.syncShared({});
      if (w === 'created') {
        await CM.backend.remove('settings.json');
        CM.legacy = false;
        CM.emit('info', '前の版でこのPCに置いていた設定から、設定ファイルを作りました。これからは設定ファイルだけを使います。');
        return 'created';
      }
      CM.legacy = true;
      return null;
    }
    if (!CM.shared.loaded && raw) {
      CM.settings = S.normalize(raw);
      CM.restoreRuntime();
      CM.legacy = true;
    }
    return null;
  };

  CM.stopShared = async function () {
    try { await ST.meta.del('sharedDir'); } catch (e) { /* 何もしない */ }
    CM.sharedRoot = null;
    CM.sharedOk = false;
    CM.needSharedPermission = false;
    localStorage.removeItem(stampKey());
    CM.shared = { status: null, settings: null, fileTime: null, readAt: null, error: null, writeError: null, conflict: false };
    CM.emit('change');
  };

  /* ---------- 設定ファイルの形 ----------
   * camera-monitor-settings.json … 全体の設定と、カメラの並び(カメラごとのファイルの名前)
   * cameras/<カメラのID>.json   … カメラ1台ぶんの設定(写真のフォルダのパス、監視範囲、アラートなど)
   * 前の版の形(1つのファイルにカメラも全部入っている)も読める。書ける場所なら、読んだあとに自動でこの形に分ける
   * (分ける前のファイルは camera-monitor-settings.v1-backup.json として一度だけ残す)。 */
  CM.CAM_DIR = 'cameras';
  CM.SHARED_BACKUP = 'camera-monitor-settings.v1-backup.json';
  const camFileName = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_') + '.json';
  CM.camFilePath = (id) => CM.CAM_DIR + '/' + camFileName(id);
  const fileStamp = (f) => f.lastModified + ':' + f.size;

  /* 設定ファイル(とカメラごとのファイル)を全部読んで、ひとつの設定にまとめる。
   * 返す値: { obj, split, stamp, fileTime, parts:{ main:{stamp,text}, cams:{id:{stamp,text}} } }
   * 全体のファイルがなければ NotFoundError、カメラのファイルがなければ、その名前を入れた Error を投げる */
  async function readSharedSet(h) {
    const mf = await (await h.getFileHandle(CM.SHARED_FILE)).getFile();
    const mainText = await mf.text();
    let obj;
    try { obj = JSON.parse(mainText); } catch (e) { throw new Error('この設定ファイルの形が違います'); }
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.cameras)) throw new Error('この設定ファイルの形が違います');
    const parts = { main: { stamp: fileStamp(mf), text: mainText }, cams: {} };
    let fileTime = mf.lastModified;
    const split = obj.format === 2;
    if (split) {
      let dir = null;
      try { dir = await h.getDirectoryHandle(CM.CAM_DIR); } catch (e) { dir = null; }
      const cams = [];
      for (const ent of obj.cameras) {
        const id = ent && ent.id;
        if (!id) continue;
        const name = camFileName(id);
        let f = null;
        try { if (dir) f = await (await dir.getFileHandle(name)).getFile(); } catch (e) { f = null; }
        if (!f) throw new Error('カメラの設定ファイル ' + CM.CAM_DIR + '/' + name + ' がありません');
        const t = await f.text();
        let c;
        try { c = JSON.parse(t); } catch (e) { throw new Error('カメラの設定ファイル ' + CM.CAM_DIR + '/' + name + ' の形が違います'); }
        if (!c || typeof c !== 'object') throw new Error('カメラの設定ファイル ' + CM.CAM_DIR + '/' + name + ' の形が違います');
        c.id = id; // IDは並びのほうに合わせる
        cams.push(c);
        parts.cams[id] = { stamp: fileStamp(f), text: t };
        fileTime = Math.max(fileTime, f.lastModified);
      }
      obj = Object.assign({}, obj, { cameras: cams });
    }
    delete obj.format;
    const stamp = 'm=' + parts.main.stamp + Object.keys(parts.cams).map((id) => ';' + id + '=' + parts.cams[id].stamp).join('');
    return { obj, split, stamp, fileTime, parts };
  }

  /* 今の設定を、書くファイルの中身に分ける */
  function splitSettings(st) {
    const n = S.normalize(st);
    const main = Object.assign({ format: 2 }, n, { cameras: n.cameras.map((c) => ({ id: c.id, file: CM.camFilePath(c.id) })) });
    const cams = {};
    n.cameras.forEach((c) => { cams[c.id] = JSON.stringify(c, null, 2); });
    return { main: JSON.stringify(main, null, 2), cams, order: n.cameras.map((c) => c.id) };
  }

  /* 設定ファイルを読む。force なら、前に読んだときと同じファイルでもこのPCの設定にする。
   * 返す値: 'applied'(反映した) / 'same'(変わっていない) / 'missing'(ファイルがない) / 'error'(読めない) / null(共有を使っていない) */
  CM.loadShared = async function (force) {
    if (!CM.sharedRoot || !CM.sharedOk) return null;
    CM.shared.readAt = Date.now();
    let set;
    try {
      set = await readSharedSet(CM.sharedRoot);
    } catch (e) {
      CM.shared.status = e && e.name === 'NotFoundError' ? 'missing' : 'error';
      if (CM.shared.status === 'missing') { CM.shared.settings = null; CM.shared.fileTime = null; CM.shared.parts = null; CM.shared.split = false; }
      CM.shared.error = CM.shared.status === 'missing' ? null : (e && e.message) || String(e);
      CM.emit('change');
      return CM.shared.status;
    }
    const stamp = set.stamp;
    CM.shared.settings = S.normalize(set.obj);
    CM.shared.fileTime = set.fileTime;
    CM.shared.parts = set.parts;
    CM.shared.split = set.split;
    CM.shared.error = null;
    if (!CM.shared.loaded) {
      // 起動してはじめて読めた。設定はこのファイルにしかないので、そのまま画面の設定にする
      CM.shared.loaded = true;
      localStorage.setItem(stampKey(), stamp);
      CM.shared.conflict = false;
      if (JSON.stringify(CM.settings) !== JSON.stringify(CM.shared.settings)) {
        CM.settings = S.normalize(JSON.parse(JSON.stringify(CM.shared.settings)));
        CM.restoreRuntime();
      }
      CM.shared.status = 'applied';
      CM.emit('change');
      return 'applied';
    }
    if (!force && localStorage.getItem(stampKey()) === stamp) { CM.shared.status = 'same'; CM.emit('change'); return 'same'; }
    const first = !localStorage.getItem(stampKey());
    localStorage.setItem(stampKey(), stamp);
    const lost = CM.shared.conflict;
    CM.shared.conflict = false;
    const changed = JSON.stringify(CM.settings) !== JSON.stringify(CM.shared.settings);
    if (changed) await CM.applySettings(CM.shared.settings);
    CM.shared.status = 'applied';
    if (changed) CM.emit('info', lost ? 'ほかのPCが設定ファイルを先に変えていたので、そちらにそろえました。このPCで変えた分は入っていないので、必要ならもう一度変えてください。'
      : first || force ? '設定ファイルを読み込みました。' : '設定ファイルが新しくなったので、このPCの設定に反映しました(' + U.fmtDateTime(set.fileTime) + ' のファイル)。');
    CM.emit('change');
    return 'applied';
  };

  /* 前の版の形(1つのファイル)なら、書ける場所のときだけカメラごとのファイルに分ける */
  CM.splitSharedIfOld = async function () {
    if (!CM.sharedRoot || !CM.sharedOk || CM.needSharedPermission) return null;
    if (!CM.shared.loaded || CM.shared.split || CM.shared.status === 'error' || CM.shared.status === 'missing') return null;
    const r = await CM.syncShared({}).catch((e) => { console.error(e); return 'error'; });
    if (r === 'written') CM.emit('info', '設定ファイルをカメラごとに分けました(' + CM.CAM_DIR + ' フォルダ)。分ける前のファイルは ' + CM.SHARED_BACKUP + ' に残してあります。');
    return r;
  };

  /* ツールのフォルダの設定ファイルに、このPCの今の設定を書く。変わったファイルだけ書く。
   * opts.prompt: 書き込みの許可をその場で求める(ボタンを押したときだけ)
   * opts.force: ほかのPCが先に書き換えていても上書きする(「設定ファイルに書き込む」を押したとき)
   * 返す値: 'created' / 'written' / 'same'(同じなので書かない) / 'conflict'(ほかのPCが先に変えた) / 'noperm' / 'error' / null(共有を使っていない・読めていない) */
  CM.syncShared = async function (opts) {
    opts = opts || {};
    const h = CM.sharedRoot;
    if (!h || !CM.sharedOk) return null;
    if (CM.shared.status === 'error' && !opts.force) return null; // 読めないファイルを勝手に上書きしない
    if (!CM.shared.settings && CM.shared.status !== 'missing') return null; // まだ読んでいない
    if (!opts.force && CM.shared.settings && CM.shared.split && !CM.sharedDiffers()) return 'same';
    const fail = (msg) => { CM.shared.writeError = msg; CM.emit('change'); };
    if (!(await ST.ensurePermission(h, 'readwrite', !!opts.prompt))) {
      fail('このPCには、ツールのフォルダ「' + h.name + '」に書き込む許可がありません。');
      return 'noperm';
    }
    const want = splitSettings(CM.settings);
    const parts = (CM.shared.split && CM.shared.parts) || { main: (CM.shared.parts && CM.shared.parts.main) || null, cams: {} };
    const oldIds = Object.keys(parts.cams);
    // 書くファイル(中身が変わったものだけ)と、消すファイル(カメラを消した)
    const camWrites = want.order.filter((id) => !parts.cams[id] || parts.cams[id].text !== want.cams[id]);
    const camRemoves = oldIds.filter((id) => !want.cams[id]);
    const mainWrite = !parts.main || !CM.shared.split || parts.main.text !== want.main;
    if (!opts.force && !mainWrite && !camWrites.length && !camRemoves.length) return 'same';

    // 書く前に読み直す。前にこのPCが読んだときから変わっていたら、ほかのPCの変更なので消さない
    let mainCur = null;
    try {
      mainCur = fileStamp(await (await h.getFileHandle(CM.SHARED_FILE)).getFile());
    } catch (e) {
      if (!e || e.name !== 'NotFoundError') { fail('設定ファイルを読み直せませんでした(' + ((e && e.message) || e) + ')。'); return 'error'; }
    }
    let dir = null;
    try { dir = await h.getDirectoryHandle(CM.CAM_DIR); } catch (e) { dir = null; }
    const camCur = async (id) => {
      if (!dir) return null;
      try { return fileStamp(await (await dir.getFileHandle(camFileName(id))).getFile()); } catch (e) { return null; }
    };
    if (!opts.force) {
      let clash = false;
      const mainKnown = parts.main ? parts.main.stamp : null;
      if (mainCur !== mainKnown) {
        // 全体のファイルをほかのPCが変えた。全体を書くなら衝突。カメラだけ書くなら、そのカメラがまだ並びにあるかを見る
        if (mainWrite) clash = true;
        else {
          try {
            const now = await readSharedSet(h);
            const ids = now.obj.cameras.map((c) => c.id);
            if (camWrites.concat(camRemoves).some((id) => ids.indexOf(id) < 0 && want.cams[id])) clash = true;
          } catch (e) { clash = true; }
        }
      }
      // 前の版の形から分けるときは、全体のファイルだけが正しい(残っているカメラのファイルは古いので書き直す)
      for (const id of CM.shared.split ? camWrites.concat(camRemoves) : []) {
        if (clash) break;
        const known = parts.cams[id] ? parts.cams[id].stamp : null;
        if ((await camCur(id)) !== known) clash = true;
      }
      if (clash) {
        CM.shared.conflict = true;
        CM.emit('change');
        return 'conflict';
      }
    }
    const writeFile = async (d, name, text) => {
      const fh = await d.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(new Blob([text], { type: 'application/json' }));
      await w.close();
    };
    try {
      // 前の版の形から分けるときは、分ける前のファイルを一度だけ残す
      if (mainCur && !CM.shared.split && parts.main && parts.main.text) {
        let has = false;
        try { await h.getFileHandle(CM.SHARED_BACKUP); has = true; } catch (e) { has = false; }
        if (!has) await writeFile(h, CM.SHARED_BACKUP, parts.main.text);
      }
      const ids = opts.force ? want.order : camWrites;
      if (ids.length) {
        if (!dir) dir = await h.getDirectoryHandle(CM.CAM_DIR, { create: true });
        for (const id of ids) await writeFile(dir, camFileName(id), want.cams[id]);
      }
      if (mainWrite || opts.force) await writeFile(h, CM.SHARED_FILE, want.main);
      if (dir) for (const id of camRemoves) { try { await dir.removeEntry(camFileName(id)); } catch (e) { /* もうない */ } }
    } catch (e) {
      fail('ツールのフォルダ「' + h.name + '」に設定ファイルを書き込めませんでした(' + ((e && e.message) || e) + ')。フォルダが読み取り専用の可能性があります。');
      // 途中まで書いたものは、このPCが書いたものなので、次に書くときに衝突にしない
      try { const now = await readSharedSet(h); localStorage.setItem(stampKey(), now.stamp); CM.shared.parts = now.parts; CM.shared.split = now.split; } catch (e2) { /* 読めない */ }
      return 'error';
    }
    CM.shared.writeError = null;
    CM.shared.conflict = false;
    await CM.loadShared(true);
    return mainCur ? 'written' : 'created';
  };

  /* ボタンから書く。overwrite が偽なら、もうファイルがあるときは書かずに読む。書けなければ理由を投げる */
  CM.writeSharedFile = async function (overwrite) {
    if (!CM.sharedRoot) throw new Error('ツールのフォルダが選ばれていません');
    if (!overwrite) {
      let exists = false;
      try { await CM.sharedRoot.getFileHandle(CM.SHARED_FILE); exists = true; } catch (e) { exists = false; }
      if (exists) return CM.loadShared(true);
    }
    const r = await CM.syncShared({ prompt: true, force: true });
    if (r === 'noperm' || r === 'error') {
      const e = new Error(CM.shared.writeError + ' 「設定を書き出す」で保存したファイルを、ツールのフォルダに手で置くこともできます。');
      e.name = r === 'noperm' ? 'NoWritePermission' : 'WriteFailed';
      throw e;
    }
    return r;
  };

  /* このPCの設定が、設定ファイルと違うか */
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
      await CM.notPhotoFolder(h, '記録の保存先');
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
    for (const dir of ['records', 'alerts']) {
      for (const name of await from.list(dir)) {
        const t = await from.readText(dir + '/' + name);
        if (t != null) await to.writeText(dir + '/' + name, t);
      }
    }
  }

  /* 記録とアラートを読む(設定は読まない。設定は設定ファイルだけにある) */
  CM.loadAll = async function () {
    CM.days = new Map();
    CM.seen = {};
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
    CM.restoreRuntime();
  };

  /* 読んである記録から、カメラごとの「前に読んだ写真」を戻す(設定があとから読めたときにも使う) */
  CM.restoreRuntime = function () {
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86400000);
    for (const cam of CM.settings.cameras) {
      const r = CM.runtime(cam.id);
      if (r.lastFile) continue;
      const recs = CM.recordsFor(cam.id, U.ymd(today)).concat(CM.recordsFor(cam.id, U.ymd(yesterday)));
      const lastOk = recs.filter((x) => x.file).sort((a, b) => b.taken - a.taken)[0];
      if (lastOk) r.lastFile = { name: lastOk.file, lastModified: lastOk.lastModified };
      if (!r.last) r.last = lastOk || null; // 写真のない古い記録(前の版の「取得失敗」)は最新にしない
    }
  };

  /* 設定を保存する = 設定ファイルに書く(PCの中には置かない)。
   * ツールのフォルダをまだ選んでいない、許可がない、書けないときは、画面の上に出す */
  CM.saveSettings = async function () {
    if (CM.sharedRoot && CM.sharedOk) {
      const r = await CM.syncShared({}).catch((e) => { console.error(e); return 'error'; });
      if (r === 'written' || r === 'created') CM.emit('info', '設定ファイルに書きました。ほかのPCにも順に反映されます。');
    }
  };

  /* 設定を入れ替えて保存する(設定タブの「保存」) */
  CM.applySettings = async function (next) {
    const old = CM.settings;
    CM.settings = S.normalize(next);
    for (const cam of CM.settings.cameras) {
      const o = old.cameras.find((c) => c.id === cam.id);
      if (!o || o.interval !== cam.interval || o.enabled !== cam.enabled || o.folder !== cam.folder) CM.runtime(cam.id).nextDue = null;
      // 検査枠やしきい値が変わったら、次の取得でひとつ前の写真を測り直してから比べる
      if (!o || JSON.stringify(o.leds || []) !== JSON.stringify(cam.leds || []) || o.folder !== cam.folder) { CM.runtime(cam.id).prevLeds = null; CM.runtime(cam.id).blink = null; }
    }
    await syncMasters(old, CM.settings);
    await CM.saveSettings();
    if (CM.timer) CM.startScheduler(); // 画面の読み直し間隔が変わったとき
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

  /* ---------- 集計 ----------
   * カメラ1台の今日・今週(月曜から)・今月、または指定した日付の範囲(period = 'range'、range = {from, to} は 'YYYY-MM-DD')の数を出す。
   * 今日・今週・今月は now を含む日・週・月。
   * 検査した写真 = 写真がある記録。アラート率 = アラートが出た写真 ÷ 検査した写真。
   * アラートの件数はアラートの一覧(点滅の始まり・終わりも1件ずつ)から数える */
  CM.statsRange = function (period, now, range) {
    if (period === 'range' && range) {
      let a = U.parseYmd(range.from), b = U.parseYmd(range.to);
      if (a && b) {
        if (a > b) { const t = a; a = b; b = t; }
        return { from: a.getTime(), to: new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1).getTime() };
      }
    }
    const d = new Date(now || Date.now());
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    let end;
    if (period === 'week') {
      start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // 月曜から
      end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
    } else if (period === 'month') {
      start.setDate(1);
      end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    } else end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    return { from: start.getTime(), to: end.getTime() };
  };

  CM.stats = async function (camId, period, now, range) {
    const cam = CM.camera(camId);
    const { from, to } = CM.statsRange(period, now, range);
    const days = Math.round((to - from) / 86400000); // 期間の日数(夏時間のない前提)
    const lastDay = U.ymd(new Date(to - 1));
    const recs = (await CM.queryRecords(U.ymd(new Date(from)), lastDay, camId)).filter((r) => r.taken >= from && r.taken < to);
    const photos = recs.filter((r) => r.file && r.result !== 'fail');
    const alertPhotos = photos.filter((r) => r.result === 'alert').length;
    const alerts = CM.alerts.filter((a) => a.cameraId === camId && a.at >= from && a.at < to);
    // アラートの件数の並び(1日だけなら1時間ごと、2日以上は1日ごと)
    const buckets = [];
    if (days <= 1) {
      for (let h = 0; h < 24; h++) buckets.push({ label: h + '時', from: from + h * 3600000, to: from + (h + 1) * 3600000, count: 0 });
    } else {
      const wd = ['日', '月', '火', '水', '木', '金', '土'];
      for (let t = new Date(from); t.getTime() < to; t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)) {
        const n = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
        const md = (t.getMonth() + 1) + '/' + t.getDate();
        buckets.push({ label: days <= 7 ? md + '(' + wd[t.getDay()] + ')' : period === 'month' ? String(t.getDate()) : md, from: t.getTime(), to: n.getTime(), count: 0 });
      }
    }
    const hours = new Array(24).fill(0);
    for (const a of alerts) {
      const b = buckets.find((x) => a.at >= x.from && a.at < x.to);
      if (b) b.count++;
      hours[new Date(a.at).getHours()]++;
    }
    // 監視範囲ごと(今の設定の監視範囲)
    const leds = (cam && cam.leds) || [];
    const areas = leds.map((l) => ({ id: l.id, name: l.name, alertPhotos: 0, measured: 0, onPhotos: 0 }));
    const byId = {};
    areas.forEach((x) => { byId[x.id] = x; });
    // 変わり方の内訳。アラーム欄の7つの分け方と同じ(blinkStart は、点滅の前の状態を残していない前の版の記録だけ)
    const kinds = { offOn: 0, onOff: 0, onBlink: 0, offBlink: 0, blinkOn: 0, blinkOff: 0, blinkStart: 0 };
    for (const r of photos) {
      const types = r.alertTypes || [];
      const hit = new Set();
      if (types.indexOf('led') >= 0) {
        for (const c of r.ledChanges || []) {
          hit.add(c.id);
          if (c.to === true) kinds.offOn++; else if (c.to === false) kinds.onOff++;
        }
      }
      if (types.indexOf('blink') >= 0) {
        for (const b of r.blink || []) {
          hit.add(b.id);
          if (b.end) { if (b.on) kinds.blinkOn++; else kinds.blinkOff++; }
          else if (b.from === true) kinds.onBlink++;
          else if (b.from === false) kinds.offBlink++;
          else kinds.blinkStart++;
        }
      }
      hit.forEach((id) => { if (byId[id]) byId[id].alertPhotos++; });
      for (const x of r.leds || []) {
        const a = byId[x.id];
        if (!a || x.on == null) continue;
        a.measured++;
        if (x.on) a.onPhotos++;
      }
    }
    const pct = (n, d) => (d ? n / d : 0);
    areas.forEach((a) => { a.rate = pct(a.alertPhotos, photos.length); a.onRate = pct(a.onPhotos, a.measured); });
    return {
      period, from, to, days, photos: photos.length, alertPhotos, alerts: alerts.length, rate: pct(alertPhotos, photos.length),
      buckets: buckets.map((b) => ({ label: b.label, count: b.count, future: b.from > (now || Date.now()) })), hours, areas, kinds,
    };
  };

  function matchResult(r, result) {
    if (result === 'ok' || result === 'fail') return r.result === result;
    if (result === 'alert') return r.result === 'alert';
    return (r.alertTypes || []).indexOf(result) >= 0; // アラートの種類
  }

  /* 記録は自動では消さない(見て解析するだけのツール)。元のフォルダの写真にも触らない */

  /* ---------- 写真の元のフォルダを読む ---------- */
  /* ---------- カメラごとの写真のフォルダ ----------
   * 設定には写真のフォルダの絶対パス(cam.path)を書き、全員で同じものを使う。
   * ブラウザはパスからフォルダを開けないので、各PCは初回にそのフォルダを一度選ぶ。選んだフォルダはこのPCのブラウザが覚え、
   * 次からは使う許可だけ求め直す。ファイル名・フォルダ名の決まりはない(更新日時がいちばん新しい写真を使う) */
  CM.camDirs = {};   // カメラのid → 選んだフォルダ
  CM.camDirOk = {};  // カメラのid → 使う許可があるか
  CM.tempDirs = {};  // カメラの設定画面で選んだが、まだ保存していないフォルダ
  const camDirsKey = () => (root.CMDemo && root.CMDemo.active ? null : 'camDirs');
  CM.loadCamDirs = async function () {
    CM.camDirs = {};
    CM.camDirOk = {};
    if (!camDirsKey()) return;
    let saved = null;
    try { saved = await ST.meta.get(camDirsKey()); } catch (e) { saved = null; }
    for (const id of Object.keys(saved || {})) {
      CM.camDirs[id] = saved[id];
      CM.camDirOk[id] = await ST.ensurePermission(saved[id], 'read', false);
    }
  };
  async function saveCamDirs() {
    if (!camDirsKey()) return;
    try { await ST.meta.set(camDirsKey(), Object.assign({}, CM.camDirs)); } catch (e) { console.warn('カメラのフォルダの場所を覚えられませんでした', e); }
  }
  /* カメラの写真のフォルダを選ぶ画面を出す */
  CM.pickCamFolder = function () { return root.showDirectoryPicker({ id: 'cm-camera', mode: 'read' }); };
  /* 選んだフォルダをカメラに決める(このPCで覚える) */
  CM.setCamFolder = async function (camId, h) {
    const changed = CM.camDirs[camId] !== h;
    CM.camDirs[camId] = h;
    CM.camDirOk[camId] = true;
    delete CM.tempDirs[camId];
    await saveCamDirs();
    const r = CM.runtime(camId);
    r.nextDue = null;
    if (changed) { r.lastFile = null; r.prevLeds = null; r.blink = null; r.prevGray = null; await CM.forgetCache(camId); } // 別のフォルダになったら、最新の1枚から始める
    CM.emit('change');
  };
  CM.forgetCamFolder = async function (camId) {
    delete CM.camDirs[camId];
    delete CM.camDirOk[camId];
    delete CM.tempDirs[camId];
    await saveCamDirs();
  };
  /* 前の版の設定(親フォルダ+フォルダ名)で動いているカメラか */
  const legacyDir = (cam) => !!(CM.sourceRoot && typeof cam.folder === 'string' && !CM.camDirs[cam.id]);
  /* このPCで、このカメラの写真のフォルダが決まっているか */
  CM.camHasFolder = (cam) => !!(cam && (CM.camDirs[cam.id] || legacyDir(cam)));
  /* 今すぐ読めるか(フォルダが決まっていて、使う許可もある) */
  CM.camReady = (cam) => !!(cam && (CM.camDirs[cam.id] ? CM.camDirOk[cam.id] : legacyDir(cam) && CM.sourceOk));
  /* 画面に出すフォルダの名前 */
  CM.camFolderLabel = function (cam) {
    if (!cam) return null;
    if (CM.camDirs[cam.id]) return cam.path || CM.camDirs[cam.id].name;
    if (legacyDir(cam)) return CM.sourceRoot.name + (cam.folder ? '/' + cam.folder : '');
    return null;
  };
  /* パスのいちばん最後の名前(「D:\写真\camera01\」なら camera01) */
  CM.pathLeaf = function (path) {
    const parts = String(path || '').replace(/\\/g, '/').split('/').map((x) => x.trim()).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  };
  /* 選んだフォルダの名前が、パスの最後と違うか(違えば選び間違いかもしれない) */
  CM.leafDiffers = function (path, h) {
    const leaf = CM.pathLeaf(path);
    return !!(leaf && h && String(h.name || '').toLowerCase() !== leaf.toLowerCase());
  };
  /* このHTMLが置いてあるフォルダの場所(file:// で開いたときだけ分かる。分からなければ null) */
  CM.htmlFolderPath = function () {
    try {
      const loc = root.location;
      if (!loc || loc.protocol !== 'file:') return null;
      const parts = decodeURIComponent(loc.pathname).split('/').filter(Boolean);
      parts.pop(); // HTMLのファイル名
      if (loc.host) return '\\\\' + loc.host + (parts.length ? '\\' + parts.join('\\') : '');
      if (parts.length && /^[A-Za-z]:$/.test(parts[0])) return parts[0] + '\\' + parts.slice(1).join('\\');
      return '/' + parts.join('/');
    } catch (e) { return null; }
  };
  /* 使う許可を求め直す必要があるカメラがあるか */
  CM.needCamPermission = () => Object.keys(CM.camDirs).some((id) => !CM.camDirOk[id] && CM.camera(id));

  /* 前の版の設定: 「C:\\写真\\camera01」のような書き方や、親フォルダの名前から書いた場所でも開けるように直してからたどる */
  function folderParts(cam) {
    return U.normFolder(cam.folder, CM.sourceRoot ? CM.sourceRoot.name : '').split('/').filter(Boolean);
  }
  async function cameraDir(cam) {
    if (CM.tempDirs[cam.id]) return CM.tempDirs[cam.id];
    const h = CM.camDirs[cam.id];
    if (h) {
      if (!CM.camDirOk[cam.id]) throw new Error('フォルダの使用が許可されていません');
      return h;
    }
    if (legacyDir(cam)) {
      if (!CM.sourceOk) throw new Error('フォルダの使用が許可されていません');
      return ST.walkDir(CM.sourceRoot, folderParts(cam), false);
    }
    throw new Error('このPCでは、このカメラの写真のフォルダがまだ選ばれていません');
  }

  /* フォルダの中の写真の一覧 [{name, handle}]。name はカメラのフォルダからの場所。
   * すぐ下の写真に加えて、中のフォルダ(日付ごとのフォルダなど)も SUB_DEPTH 段まで毎回見る */
  const SUB_DEPTH = 3;
  async function imageHandles(dir) {
    const out = [];
    const walk = async (d, prefix, depth) => {
      for await (const [name, h] of d.entries()) {
        if (h.kind === 'file' && U.isImageName(name)) out.push({ name: prefix + name, handle: h });
        else if (h.kind === 'directory' && depth < SUB_DEPTH) await walk(h, prefix + name + '/', depth + 1);
      }
    };
    await walk(dir, '', 0);
    return out;
  }
  /* 写真の更新日時を読む。数が多いフォルダでも待たされないよう、まとめて読む */
  async function withFiles(list) {
    const out = [];
    for (let i = 0; i < list.length; i += 32) {
      const part = await Promise.all(list.slice(i, i + 32).map(async (x) => {
        try { const file = await x.handle.getFile(); return { name: x.name, lastModified: file.lastModified, file: file, handle: x.handle }; } catch (e) { return null; }
      }));
      part.forEach((p) => { if (p) out.push(p); });
    }
    return out;
  }

  /* フォルダの写真から、更新日時がいちばん新しい1枚を選ぶ */
  async function pickFromFolder(cam) {
    const metas = await listFolder(cam, { fast: true });
    const best = U.pickImage(metas);
    if (!best) return null;
    return fileOf(best.file);
  }
  /* 一覧の1枚の中身を読む(キャッシュの更新日時で並べた写真は、まだ読んでいない) */
  async function fileOf(m) {
    if (!m.file && m.handle) {
      const f = await m.handle.getFile();
      m.file = f;
      if (f.lastModified !== m.lastModified) m.lastModified = f.lastModified;
    }
    return { name: m.name, lastModified: m.lastModified, file: m.file };
  }
  CM.pickFromFolder = pickFromFolder;

  /* 「この設定で1枚読む」の結果。読めないときに、どこが違うのかを言えるように調べる */
  CM.inspectFolder = async function (cam) {
    const res = { ok: false, images: 0, others: {}, best: null, folder: null };
    let d;
    try { d = await cameraDir(cam); } catch (e) { res.noDir = e.message; return res; }
    res.folder = d.name;
    const list = await imageHandles(d);
    res.images = list.length;
    if (!list.length) {
      for await (const [name, h] of d.entries()) {
        if (h.kind !== 'file') continue;
        const i = name.lastIndexOf('.');
        const ext = i < 0 ? '(拡張子なし)' : name.slice(i + 1).toLowerCase();
        res.others[ext] = (res.others[ext] || 0) + 1;
      }
      return res;
    }
    const best = U.pickImage(await withFiles(list));
    res.best = best ? best.file : null;
    res.ok = !!res.best;
    return res;
  };

  /* 記録にあるファイル名(中のフォルダからの場所のこともある)の写真を元のフォルダから読む。無ければ null */
  CM.cameraDir = cameraDir;

  CM.readSourceFile = async function (cam, name) {
    try {
      const parts = String(name).split('/');
      const base = parts.pop();
      const dir = await ST.walkDir(await cameraDir(cam), parts, false);
      const fh = await dir.getFileHandle(base);
      return await fh.getFile();
    } catch (e) {
      return null;
    }
  };

  /* 表示用のURL。開きすぎないように古いものは閉じる */
  const urlCache = new Map();
  const fileOfUrl = new Map(); // 表示に使っている元の写真(控えを作るときに読み直さないため)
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
    fileOfUrl.set(key, f);
    while (urlCache.size > 300) {
      const k = urlCache.keys().next().value;
      URL.revokeObjectURL(urlCache.get(k));
      urlCache.delete(k);
      fileOfUrl.delete(k);
    }
    return url;
  };
  /* いま表示に使っている元の写真(なければ null。読み直しはしない) */
  CM.shownFile = function (cam, name) {
    return cam && name ? fileOfUrl.get(cam.id + '/' + name) || null : null;
  };
  /* 表示中に元の写真が消されたとき、覚えていたURLを捨てる(次は読み直して「消されています」と出す) */
  CM.forgetImage = function (cam, name) {
    if (!cam || !name) return;
    const key = cam.id + '/' + name;
    if (urlCache.has(key)) { URL.revokeObjectURL(urlCache.get(key)); urlCache.delete(key); }
    fileOfUrl.delete(key);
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
   * 取得した写真をそのまま使い、枠の中の画素だけを元の大きさで切り出して明るさ(0〜255)の平均を出す。
   * 写真を縮めたり描き直したりはしない(大きな写真でも同じ)。 */
  CM.measureLeds = async function (blob, leds) {
    if (!leds || !leds.length) return [];
    const bmp = await createImageBitmap(blob);
    const bw = bmp.width || 640, bh = bmp.height || 480;
    try {
      return leds.map((l) => {
        const r = l.rect;
        const x = Math.min(bw - 1, Math.max(0, Math.floor(r.x * bw)));
        const y = Math.min(bh - 1, Math.max(0, Math.floor(r.y * bh)));
        const w = Math.max(1, Math.min(bw - x, Math.round(r.w * bw)));
        const h = Math.max(1, Math.min(bh - y, Math.round(r.h * bh)));
        const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(bmp, x, y, w, h, 0, 0, w, h);
        const d = ctx.getImageData(0, 0, w, h).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
        const raw = Math.round(sum / (w * h));
        const ev = S.cleanEv(l.ev), ct = S.cleanCt(l.ct);
        const v = S.applyEv(raw, ev, ct); // 露出とコントラストを掛けた明るさで、しきい値と比べる
        return { id: l.id, name: l.name, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, raw: raw, ev: ev, ct: ct, v: v, th: l.threshold, on: v > l.threshold };
      });
    } finally {
      if (bmp.close) bmp.close();
    }
  };
  /* 監視範囲の中の画素ごとの明るさ(0〜255)。明るい所・暗い所を色分けして見せるのに使う(判定は使わない)。
   * 大きな範囲は、縦横 LUM_MAX 画素ほどに間引く。返すのは { id: { w, h, lum: [明るさ…] } } */
  const LUM_MAX = 160;
  CM.ledLums = async function (blob, leds) {
    const out = {};
    if (!leds || !leds.length) return out;
    const bmp = await createImageBitmap(blob);
    const bw = bmp.width || 640, bh = bmp.height || 480;
    try {
      leds.forEach((l) => {
        const r = l.rect;
        const x = Math.min(bw - 1, Math.max(0, Math.floor(r.x * bw)));
        const y = Math.min(bh - 1, Math.max(0, Math.floor(r.y * bh)));
        const w = Math.max(1, Math.min(bw - x, Math.round(r.w * bw)));
        const h = Math.max(1, Math.min(bh - y, Math.round(r.h * bh)));
        const st = Math.max(1, Math.ceil(Math.max(w, h) / LUM_MAX));
        const ow = Math.max(1, Math.floor(w / st)), oh = Math.max(1, Math.floor(h / st));
        try {
          const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(bmp, x, y, w, h, 0, 0, w, h);
          const d = ctx.getImageData(0, 0, w, h).data;
          const lum = new Array(ow * oh);
          for (let yy = 0; yy < oh; yy++) for (let xx = 0; xx < ow; xx++) {
            const i = ((yy * st) * w + xx * st) * 4;
            lum[yy * ow + xx] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
          }
          out[l.id] = { w: ow, h: oh, lum: lum };
        } catch (e) { /* この範囲は見せない */ }
      });
    } finally {
      if (bmp.close) bmp.close();
    }
    return out;
  };

  CM.ledStateName = (on) => (on ? '点灯' : '消灯');
  /* 前の写真(prev: id→点灯か)から変わった監視範囲のうち、その範囲で選んだ変わり方(両方・消灯→点灯・点灯→消灯)だけを返す。
     選んでいない変わり方は異常にしない(次の比べる相手は今回の状態になる) */
  CM.ledChangesOf = (cur, prev, leds) => {
    if (!prev) return [];
    const byId = {};
    (leds || []).forEach((l) => { byId[l.id] = l; });
    return cur.filter((x) => prev[x.id] !== undefined && S.ledAlerts(byId[x.id], prev[x.id], x.on))
      .map((x) => ({ id: x.id, name: x.name, from: prev[x.id], to: x.on }));
  };
  /* 点滅。アラームで点滅の4つ(点灯→点滅・消灯→点滅・点滅→点灯・点滅→消灯)を選んだ監視範囲ごとに、
     直近 blinkPhotos 枚の点灯・消灯の並びを st に覚え、その中で blinkSwaps 回以上入れ替わったら点滅とする。
     点滅の前の状態は、入れ替わりが始まる前に続いていた点灯・消灯(st.base)。直近の枚数の中で1回も入れ替わらなくなったら点滅は終わり。
     started・ended には、その範囲で選んだ変わり方に当たるものだけを入れる(アラームは1件だけ)。blinking は点滅中の範囲すべて。
     定期の確認・取り込み・検査し直すで同じものを使う */
  CM.blinkNums = () => {
    const n = CM.settings.numbers;
    const photos = Math.round(U.clampNum(n.blinkPhotos, 3, 50, 6));
    const swaps = Math.round(U.clampNum(n.blinkSwaps, 2, photos - 1, Math.min(4, photos - 1)));
    return { photos, swaps };
  };
  CM.blinkStep = (st, cur, leds) => {
    const { photos, swaps } = CM.blinkNums();
    const byId = {};
    (leds || []).forEach((l) => { byId[l.id] = l; });
    st.hist = st.hist || {}; st.on = st.on || {}; st.base = st.base || {};
    const started = [], ended = [], blinking = [];
    for (const x of cur || []) {
      const l = byId[x.id];
      if (!l || !S.watchesBlink(l)) { delete st.hist[x.id]; delete st.on[x.id]; delete st.base[x.id]; continue; }
      if (x.on == null) { if (st.on[x.id]) blinking.push(x.id); continue; }
      const h = (st.hist[x.id] = (st.hist[x.id] || []).concat([!!x.on]).slice(-photos));
      let n = 0;
      for (let i = 1; i < h.length; i++) if (h[i] !== h[i - 1]) n++;
      const last = h.length - 1;
      if (!st.on[x.id] && (h.length === 1 || h[last] === h[last - 1]) && n < swaps) st.base[x.id] = h[last]; // 落ち着いている状態を覚える
      if (!st.on[x.id] && n >= swaps) {
        st.on[x.id] = true;
        const b = { id: x.id, name: x.name, swaps: n, photos: h.length, from: st.base[x.id] !== undefined ? st.base[x.id] : h[0] };
        if (S.blinkAlerts(l, b)) started.push(b);
      } else if (st.on[x.id] && n === 0 && h.length >= photos) {
        delete st.on[x.id];
        st.base[x.id] = !!x.on;
        const b = { id: x.id, name: x.name, end: true, on: !!x.on }; // 終わった時の状態も知らせる
        if (S.blinkAlerts(l, b)) ended.push(b);
      }
      if (st.on[x.id]) blinking.push(x.id);
    }
    return { started, ended, blinking };
  };
  CM.blinkText = (list) => (list || []).map((b) => b.end ? b.name + ': 点滅が終わり、今は' + (b.on ? '点灯' : '消灯')
    : b.name + ': ' + (b.from === true ? '点灯から' : b.from === false ? '消灯から' : '') + '点滅(直近' + b.photos + '枚で' + b.swaps + '回入れ替わり)').join('、');
  CM.ledChangesText = (changes) => (changes || []).map((c) => c.name + ': ' + CM.ledStateName(c.from) + '→' + CM.ledStateName(c.to)).join('、');

  /* ---------- マスター写真 ----------
   * 監視範囲を描くもとにする、カメラごとの1枚。ツールのフォルダ(設定ファイルのあるフォルダ)の中の master フォルダに、
   * カメラ名のファイル名(例: 入口.jpg)で写しておく。元の写真のフォルダには何も書かない。
   * カメラ名を変えたら、ファイル名も同じ名前に変える。デモでツールのフォルダを選ぶ前は、デモの保存先に置く */
  CM.MASTER_DIR = 'master';
  CM.masterStore = function () {
    if (CM.sharedRoot && CM.sharedOk) return ST.folderBackend(CM.sharedRoot);
    if (root.CMDemo && root.CMDemo.active && CM.backend) return CM.backend;
    return null;
  };
  /* 初期設定で、ツールのフォルダの中に master フォルダを作る。作れたら真 */
  CM.prepareMaster = async function () {
    if (!CM.sharedRoot || !CM.sharedOk) return false;
    if (!(await ST.ensurePermission(CM.sharedRoot, 'readwrite', false))) return false;
    await ST.folderBackend(CM.sharedRoot).mkdir(CM.MASTER_DIR);
    return true;
  };
  CM.hasMasterDir = async function () {
    if (!CM.sharedRoot || !CM.sharedOk) return false;
    try { await CM.sharedRoot.getDirectoryHandle(CM.MASTER_DIR); return true; } catch (e) { return false; }
  };
  const MASTER_EXT = ['jpg', 'jpeg', 'png', 'bmp', 'gif', 'webp'];
  CM.masterExt = function (name, type) {
    const m = /\.([A-Za-z0-9]+)$/.exec(name || '');
    const e = m ? m[1].toLowerCase() : '';
    if (MASTER_EXT.indexOf(e) >= 0) return e;
    const t = /^image\/([a-z]+)/.exec(type || '');
    if (t && MASTER_EXT.indexOf(t[1]) >= 0) return t[1] === 'jpeg' ? 'jpg' : t[1];
    return 'jpg';
  };
  /* カメラ名からマスター写真のファイル名を決める。ほかのカメラと同じ名前になるときは、後ろに「_カメラの番号」を付ける */
  CM.masterFileName = function (cam, ext, cameras) {
    const base = U.safeFileName(cam.name) || ('camera' + cam.no);
    const taken = (n) => (cameras || []).some((c) => c.id !== cam.id && c.master && c.master.file.toLowerCase() === n.toLowerCase());
    let n = base + '.' + ext;
    if (taken(n)) n = base + '_' + cam.no + '.' + ext;
    for (let k = 2; taken(n); k++) n = base + '_' + cam.no + '_' + k + '.' + ext;
    return n;
  };
  /* 選んだ写真をマスター写真として写す(前のマスター写真の名前が変わるなら、前のほうは消す)。cam.master を書き換える */
  CM.setMaster = async function (cam, blob, from, cameras) {
    const st = CM.masterStore();
    if (!st) throw new Error('ツールのフォルダを選んでいないので、マスター写真を置けません');
    const file = CM.masterFileName(cam, CM.masterExt(from, blob.type), cameras);
    await st.writeBlob(CM.MASTER_DIR + '/' + file, blob);
    const old = cam.master && cam.master.file;
    if (old && old.toLowerCase() !== file.toLowerCase() && !(cameras || []).some((c) => c.id !== cam.id && c.master && c.master.file.toLowerCase() === old.toLowerCase())) {
      await st.remove(CM.MASTER_DIR + '/' + old);
    }
    cam.master = { file: file, from: String(from || ''), at: CM.now() };
    return cam.master;
  };
  CM.readMaster = async function (cam) {
    if (!cam || !cam.master) return null;
    const st = CM.masterStore();
    if (!st) return null;
    try { return await st.readBlob(CM.MASTER_DIR + '/' + cam.master.file); } catch (e) { return null; }
  };
  /* 設定を入れ替えたあと、カメラ名とマスター写真のファイル名をそろえる。消したカメラのマスター写真は消す */
  async function syncMasters(old, next) {
    const st = CM.masterStore();
    if (!st) return;
    for (const cam of next.cameras) {
      if (!cam.master) continue;
      const cur = cam.master.file;
      const want = CM.masterFileName(cam, CM.masterExt(cur), next.cameras);
      if (want.toLowerCase() === cur.toLowerCase()) continue; // 大文字・小文字だけの違いは変えない(Windowsでは同じ名前)
      try {
        const b = await st.readBlob(CM.MASTER_DIR + '/' + cur);
        if (!b) continue; // ファイルがない。カメラの編集で設定し直してもらう
        await st.writeBlob(CM.MASTER_DIR + '/' + want, b);
        await st.remove(CM.MASTER_DIR + '/' + cur);
        cam.master = Object.assign({}, cam.master, { file: want });
      } catch (e) { console.warn('マスター写真の名前を変えられませんでした', cur, e); }
    }
    for (const o of old.cameras || []) {
      if (!o.master || next.cameras.some((c) => c.id === o.id)) continue;
      if (next.cameras.some((c) => c.master && c.master.file.toLowerCase() === o.master.file.toLowerCase())) continue;
      try { await st.remove(CM.MASTER_DIR + '/' + o.master.file); } catch (e) { /* もうない */ }
    }
  }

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
  /* 写真の時刻。ブラウザは作成日時を読めないので、更新日時を使う */
  function photoTime(cam, f) {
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
    if (given && !live) rec[given.imported ? 'imported' : 'catchup'] = true; // imported: カメラを足したときに、フォルダにあった写真を取り込んだ記録
    const late = !!(given && given.late); // あとから入った古い日付の写真。その前の写真と比べ、今の見回りの続きは変えない
    if (late) rec.late = true;
    const raised = [];
    try {
      let picked = null;
      // 写真が取れない(新しい写真がない・フォルダが開けない)ときは、何も記録しない・知らせない。
      // 画面はそのまま、最後に取れた写真を出し続ける
      try { picked = given ? await fileOf(given.file) : await pickFromFolder(cam); } catch (e) { picked = null; }
      if (!picked || (!late && r.lastFile && r.lastFile.name === picked.name && r.lastFile.lastModified === picked.lastModified)) {
        r.lastTry = now;
        return null;
      }
      const a = cam.alerts;
      const n = CM.settings.numbers;
      {
        rec.file = picked.name;
        rec.lastModified = picked.lastModified;
        rec.taken = photoTime(cam, picked); // 記録は写真の時刻で付ける(昨日の写真なら昨日の記録)
        CM.keepPhotoCopy(cam, picked.name, picked.file); // 元の写真が読めなくなったときのための控え(待たない)
        // 比べる相手: ふだんはひとつ前に取得した写真。あとから入った写真は、時刻がその前のいちばん近い写真
        const base = late ? given.base : null;
        let prevGray = late ? null : r.prevGray;
        let prevLeds = late ? (base && base.leds ? toLedMap(base.leds) : null) : r.prevLeds;
        if (late && base && base.file) {
          const pf = await CM.readSourceFile(cam, base.file);
          if (pf) { try { prevGray = await toGray(pf); } catch (e) { prevGray = null; } }
        }
        let gray = null;
        try { gray = await toGray(picked.file); } catch (e) { console.warn('写真を読み取れません', picked.name, e); }
        if (gray) {
          if (!late && !r.prevGray && r.lastFile) {
            const pf = await CM.readSourceFile(cam, r.lastFile.name);
            if (pf) { try { r.prevGray = await toGray(pf); } catch (e) { r.prevGray = null; } }
          }
          if (!late) prevGray = r.prevGray;
          const th = n.pixelThreshold;
          if (prevGray) {
            const d = U.diffPercent(gray, prevGray, GW, GH, th);
            rec.diffs.change = round1(d);
            if (a.change.on && d >= a.change.sens) rec.alertTypes.push('change');
          }
          if (!late) r.prevGray = gray;
        }
        const leds = cam.leds || [];
        if (leds.length) {
          let cur = null;
          try { cur = await CM.measureLeds(picked.file, leds); } catch (e) { console.warn('監視範囲を測れません', picked.name, e); }
          if (cur) {
            // 比べる相手はひとつ前に取得できた写真。開き直した直後は、その写真を読み直して測る
            if (!late && !r.prevLeds && r.lastFile) {
              const pf = await CM.readSourceFile(cam, r.lastFile.name);
              if (pf) { try { r.prevLeds = toLedMap(await CM.measureLeds(pf, leds)); } catch (e) { r.prevLeds = null; } }
            }
            if (!late) prevLeds = r.prevLeds;
            rec.leds = cur.map((x) => ({ id: x.id, name: x.name, rect: x.rect, raw: x.raw, ev: x.ev, ct: x.ct, v: x.v, th: x.th, on: x.on }));
            // 点滅(あとから入った古い写真は並びの途中に入るので、ここでは見ない。検査し直すと時刻順に見直す)
            let blinking = [];
            if (!late && a.blink && a.blink.on) {
              if (!r.blink) r.blink = {};
              const b = CM.blinkStep(r.blink, cur, leds);
              blinking = b.blinking;
              const ev = b.started.concat(b.ended);
              if (ev.length) { rec.blink = ev; rec.alertTypes.push('blink'); }
            }
            if (blinking.length) rec.leds.forEach((x) => { if (blinking.indexOf(x.id) >= 0) x.blink = true; });
            if (prevLeds) {
              const changes = CM.ledChangesOf(cur, prevLeds, leds).filter((c) => blinking.indexOf(c.id) < 0); // 点滅中の範囲は、入れ替わりごとには知らせない
              if (changes.length) {
                rec.ledChanges = changes;
                if (a.led && a.led.on) rec.alertTypes.push('led');
              }
            }
            if (!late) r.prevLeds = toLedMap(cur);
          }
        }
        if (!late) r.lastFile = { name: picked.name, lastModified: picked.lastModified };
        if (CM.seen[cam.id]) { CM.seen[cam.id].add(seenKey(picked.name, picked.lastModified)); saveSeenSoon(cam.id); }
        if (rec.alertTypes.length) rec.result = 'alert';
      }

      const day = U.ymd(new Date(rec.taken));
      const arr = await CM.loadDay(day);
      if (rec.file) markDirty(cam.id, day);
      arr.push(rec);
      if (given && given.dirty) given.dirty.add(day); // 取り込みでは、まとめて書く
      else await saveDay(day);
      if (!late) r.last = rec; // あとから入った古い写真は「最新」にしない

      if (given && given.imported) {
        // 取り込んだ古い写真: アラートの一覧には入れるが、知らせない(音・デスクトップ通知・メールは出さない)
        const b = given.batch;
        for (const type of rec.alertTypes) {
          if (type !== 'led' && type !== 'blink') { // 点灯・消灯・点滅以外は、写真の時刻で再通知までの間をまとめる(大量に出ないように)
            const lastAt = b.lastAt[type];
            if (lastAt != null && rec.taken - lastAt < CM.settings.numbers.renotifyMin * 60000) continue;
            b.lastAt[type] = rec.taken;
          }
          if (await addAlert(cam, rec, type, b)) b.made++;
        }
      } else for (const type of rec.alertTypes) {
        // 監視範囲の点灯・消灯は、変わるたびに知らせる(再通知までの間でまとめない)
        if (type === 'led' || type === 'blink') { const al = await addAlert(cam, rec, type); if (al) raised.push(al); continue; }
        const lastAt = r.lastNotified[type] || 0;
        if (now - lastAt < CM.settings.numbers.renotifyMin * 60000) continue; // 再通知までの間は新しく作らない
        r.lastNotified[type] = now;
        const al = await addAlert(cam, rec, type);
        if (al) raised.push(al);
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
  /* opts.fast: 前に読んだ写真は、このPCのキャッシュの更新日時を使い、読み直さない(新しい名前の写真だけ読む) */
  async function listFolder(cam, opts) {
    const dir = await cameraDir(cam);
    const hs = await imageHandles(dir);
    const fc = opts && opts.fast ? await fileCacheFor(cam.id) : null;
    const out = [];
    const todo = [];
    for (const h of hs) {
      const lm = fc ? fc.get(h.name) : undefined;
      if (lm != null) out.push({ name: h.name, lastModified: lm, handle: h.handle });
      else todo.push(h);
    }
    const got = await withFiles(todo);
    out.push(...got);
    CM.cacheStats.read += got.length;
    CM.cacheStats.reused += out.length - got.length;
    const m = new Map();
    out.forEach((x) => m.set(x.name, x.lastModified));
    if (CM.camera(cam.id)) setFileCache(cam.id, m);
    out.forEach((x) => { x.key = x.lastModified; });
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

  /* ---------- もう記録した写真の一覧(カメラごと) ----------
   * 写真の場所と更新日時の組で覚える。日付が古くても、まだ記録していない写真は新しく入った写真として扱う。
   * 記録から一度だけ作り、そのあとは記録するたびに足す */
  /* ---------- このPCのキャッシュ ----------
   * 開くたび・数秒ごとの読み直しのたびに、全部の写真と全部の記録を読み直さないために、このPCのブラウザに覚える。
   * ・記録した写真の一覧(seen): 記録を足した日には「まだ書いていない」印を付け、開いたときはその日だけ読み直す
   * ・写真の更新日時(files): 前に読んだ名前の写真は読み直さず、新しい名前の写真だけ読む
   * 写真のフォルダには何も書かない。消しても記録は消えず、次の確認で作り直す。デモでは覚えない */
  const CACHE_V = 1;
  CM.cacheStats = { read: 0, reused: 0, seenHit: 0 };
  CM.fileCache = {};
  const cacheTimers = {};
  const cacheOn = () => !!(ST.cache && CM.backend && !(root.CMDemo && root.CMDemo.active));
  const cacheId = (kind, camId) => kind + ':' + CM.backend.kind + ':' + (CM.backend.handle ? CM.backend.handle.name : '') + ':' + camId;
  async function cacheGet(kind, camId) {
    if (!cacheOn()) return null;
    try {
      const v = await ST.cache.get(cacheId(kind, camId));
      return v && v.v === CACHE_V ? v : null;
    } catch (e) { return null; }
  }
  const DIRTY_KEY = 'cm.cacheDirty';
  function dirtyAll() { try { return JSON.parse(localStorage.getItem(DIRTY_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function dirtyDays(camId) { return dirtyAll()[camId] || {}; }
  function markDirty(camId, day) {
    if (!cacheOn()) return;
    const all = dirtyAll();
    (all[camId] = all[camId] || {})[day] = Date.now();
    try { localStorage.setItem(DIRTY_KEY, JSON.stringify(all)); } catch (e) { /* 入らなければ次に開いたとき全部読む */ }
  }
  function soon(key, fn) {
    if (!cacheOn()) return;
    if (cacheTimers[key]) return; // 書く予定があれば待たせない(5秒ごとの確認で先延ばしにしない)
    cacheTimers[key] = setTimeout(() => { delete cacheTimers[key]; fn().catch((e) => console.warn('キャッシュに書けません', e)); }, 2000);
  }
  function saveSeenSoon(camId) { soon('seen:' + camId, () => saveSeen(camId)); }
  async function saveSeen(camId) {
    const set = CM.seen[camId];
    if (!set || !cacheOn() || !CM.camera(camId)) return;
    let days = [];
    try { days = (await CM.backend.list('records')).map((n) => n.replace(/\.json$/, '')); } catch (e) { return; }
    const at = Date.now();
    const keys = Array.from(set);
    await ST.cache.set(cacheId('seen', camId), { v: CACHE_V, camId: camId, kind: 'seen', at: at, days: days, keys: keys });
    // 書いたところまでの印を外す(書いている間に付いた印は残す)
    const all = dirtyAll();
    const mine = all[camId] || {};
    Object.keys(mine).forEach((d) => { if (mine[d] <= at) delete mine[d]; });
    if (Object.keys(mine).length) all[camId] = mine; else delete all[camId];
    try { localStorage.setItem(DIRTY_KEY, JSON.stringify(all)); } catch (e) { /* 次に開いたとき読み直す */ }
  }
  async function fileCacheFor(camId) {
    if (CM.fileCache[camId]) return CM.fileCache[camId];
    const c = await cacheGet('files', camId);
    const m = new Map(c && Array.isArray(c.names) ? c.names : []);
    CM.fileCache[camId] = m;
    return m;
  }
  function setFileCache(camId, m) {
    CM.fileCache[camId] = m;
    soon('files:' + camId, async () => {
      const cur = CM.fileCache[camId];
      if (!cur || !CM.camera(camId)) return;
      await ST.cache.set(cacheId('files', camId), { v: CACHE_V, camId: camId, kind: 'files', at: Date.now(), names: Array.from(cur.entries()) });
    });
  }
  /* ---------- 写真の控え ----------
   * 元の写真が読めないとき(フォルダから消された・このPCでフォルダを開けない)だけ表示に使う、縮めた写真。
   * 取得して記録したときと、大きく表示したときに作る。横 numbers.cachePhotoW 画素まで、numbers.cachePhotos 枚まで(古いものから消す)。
   * 写真が読めるときは必ず元の写真を表示する。測るときは控えを使わない。写真のフォルダには何も書かない */
  let copyQ = Promise.resolve();
  let copyKeys = null;
  const copyKey = (camId, name) => cacheId('img', camId) + '/' + name;
  const copyIdxId = () => cacheId('imgidx', '*');
  async function loadCopyKeys() {
    if (copyKeys) return copyKeys;
    const c = await cacheGet('imgidx', '*');
    copyKeys = c && Array.isArray(c.keys) ? c.keys : [];
    return copyKeys;
  }
  async function shrinkPhoto(file, maxW) {
    const bmp = await createImageBitmap(file);
    const bw = bmp.width || 640, bh = bmp.height || 480;
    const sc = Math.min(1, Math.max(160, maxW || 1280) / bw);
    const w = Math.max(1, Math.round(bw * sc)), h = Math.max(1, Math.round(bh * sc));
    const cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    return await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.85));
  }
  CM.keepPhotoCopy = function (cam, name, file) {
    const max = Math.max(0, Math.floor((CM.settings && CM.settings.numbers.cachePhotos) || 0));
    if (!cacheOn() || !cam || !name || !file || !max) return Promise.resolve(false);
    const p = copyQ.then(async () => {
      const keys = await loadCopyKeys();
      const key = copyKey(cam.id, name);
      if (keys.indexOf(key) >= 0) return false;
      const blob = await shrinkPhoto(file, CM.settings.numbers.cachePhotoW);
      if (!blob) return false;
      await ST.cache.set(key, { v: CACHE_V, camId: cam.id, kind: 'img', name: name, at: Date.now(), lm: file.lastModified || 0, blob: blob });
      keys.push(key);
      while (keys.length > max) { const old = keys.shift(); try { await ST.cache.del(old); } catch (e) { /* よい */ } }
      await ST.cache.set(copyIdxId(), { v: CACHE_V, camId: null, kind: 'imgidx', keys: keys.slice() });
      return true;
    }).catch((e) => { console.warn('写真の控えを覚えられません', name, e); return false; });
    copyQ = p;
    return p;
  };
  /* 控えの写真のURL(なければ null) */
  CM.photoCopyUrl = async function (cam, name) {
    if (!cacheOn() || !cam || !name) return null;
    try {
      const v = await ST.cache.get(copyKey(cam.id, name));
      return v && v.v === CACHE_V && v.blob ? URL.createObjectURL(v.blob) : null;
    } catch (e) { return null; }
  };
  CM.photoCopyCount = async function () { try { return (await loadCopyKeys()).length; } catch (e) { return 0; } };
  async function forgetCopies(camId) {
    if (!cacheOn()) return;
    await (copyQ = copyQ.then(async () => {
      const keys = await loadCopyKeys();
      const pre = cacheId('img', camId) + '/';
      const mine = keys.filter((k) => k.indexOf(pre) === 0);
      if (!mine.length) return;
      for (const k of mine) { try { await ST.cache.del(k); } catch (e) { /* よい */ } }
      copyKeys = keys.filter((k) => k.indexOf(pre) !== 0);
      await ST.cache.set(copyIdxId(), { v: CACHE_V, camId: null, kind: 'imgidx', keys: copyKeys.slice() });
    }).catch(() => {}));
  }

  /* カメラ1台ぶんのキャッシュを忘れる(フォルダを替えた・カメラを消した) */
  CM.forgetCache = async function (camId) {
    delete CM.seen[camId];
    delete CM.fileCache[camId];
    ['seen:', 'files:'].forEach((k) => { clearTimeout(cacheTimers[k + camId]); delete cacheTimers[k + camId]; });
    const all = dirtyAll(); delete all[camId];
    try { localStorage.setItem(DIRTY_KEY, JSON.stringify(all)); } catch (e) { /* よい */ }
    if (cacheOn()) { try { await ST.cache.del(cacheId('seen', camId)); await ST.cache.del(cacheId('files', camId)); } catch (e) { /* よい */ } }
    await forgetCopies(camId);
  };
  /* このPCのキャッシュを全部消す(設定の「キャッシュを消す」と初期化) */
  CM.clearCache = async function () {
    CM.seen = {};
    CM.fileCache = {};
    Object.keys(cacheTimers).forEach((k) => { clearTimeout(cacheTimers[k]); delete cacheTimers[k]; });
    try { localStorage.removeItem(DIRTY_KEY); } catch (e) { /* よい */ }
    await copyQ.catch(() => {});
    copyKeys = null;
    if (ST.cache) { try { await ST.cache.clear(); } catch (e) { /* 開けないときは何もない */ } }
    CM.emit('change');
  };
  /* 今のキャッシュの中身(設定タブに出す) */
  CM.cacheInfo = async function () {
    const out = { cams: 0, photos: 0, records: 0, copies: 0, on: cacheOn() };
    if (!ST.cache) return out;
    let all = [];
    try { all = await ST.cache.all(); } catch (e) { all = []; }
    const cams = new Set();
    for (const v of all || []) {
      if (!v || v.v !== CACHE_V) continue;
      if (v.kind === 'img') { out.copies++; continue; }
      if (v.kind === 'imgidx') continue;
      cams.add(v.camId);
      if (v.kind === 'files') out.photos += (v.names || []).length;
      if (v.kind === 'seen') out.records += (v.keys || []).length;
    }
    out.cams = cams.size;
    return out;
  };
  /* 閉じる前に、書きかけのキャッシュを書く(書けなくても、印のある日を次に読み直す) */
  if (root.addEventListener) root.addEventListener('pagehide', () => {
    Object.keys(cacheTimers).forEach((k) => { clearTimeout(cacheTimers[k]); delete cacheTimers[k]; });
    Object.keys(CM.seen).forEach((id) => saveSeen(id).catch(() => {}));
  });

  CM.seen = {};
  const seenKey = (name, lm) => name + '|' + lm;
  async function seenIndex(cam) {
    if (CM.seen[cam.id]) return CM.seen[cam.id];
    let days = [];
    try { days = (await CM.backend.list('records')).map((n) => n.replace(/\.json$/, '')); } catch (e) { days = []; }
    // このPCのキャッシュがあれば、そのあとで記録した日(と開いている日)だけ読む
    let set = null;
    let need = days;
    const c = await cacheGet('seen', cam.id);
    if (c && Array.isArray(c.keys) && Array.isArray(c.days) && c.days.every((d) => days.indexOf(d) >= 0)) {
      set = new Set(c.keys);
      const known = new Set(c.days);
      const dirty = dirtyDays(cam.id);
      need = days.filter((d) => !known.has(d) || dirty[d] || CM.days.has(d));
      CM.cacheStats.seenHit++;
    }
    if (!set) set = new Set();
    for (const d of need) {
      await CM.loadDay(d);
      CM.recordsFor(cam.id, d).forEach((x) => { if (x.file) set.add(seenKey(x.file, x.lastModified)); });
    }
    CM.seen[cam.id] = set;
    saveSeenSoon(cam.id);
    return set;
  }
  CM.seenIndex = seenIndex;
  /* まだ記録していない写真(古い順) */
  async function unseenFiles(cam, metas) {
    const set = await seenIndex(cam);
    return metas.filter((m) => !set.has(seenKey(m.name, m.lastModified)));
  }
  /* その時刻より前で、いちばん近い写真の記録(あとから入った古い写真を、前後の写真と比べるため) */
  async function recordBefore(cam, t) {
    const day = U.ymd(new Date(t));
    let days = [];
    try { days = (await CM.backend.list('records')).map((n) => n.replace(/\.json$/, '')); } catch (e) { days = []; }
    days = days.filter((d) => d <= day).sort().reverse();
    for (const d of days.slice(0, 60)) {
      await CM.loadDay(d);
      const hit = CM.recordsFor(cam.id, d).filter((x) => x.file && x.taken < t).sort((a, b) => b.taken - a.taken)[0];
      if (hit) return hit;
    }
    return null;
  }
  CM.recordBefore = recordBefore;
  /* 写真を記録に回す準備。前に記録した写真より古い写真は「あとから入った写真」として、その前の写真と比べる */
  async function givenFor(cam, m, extra) {
    const r = CM.runtime(cam.id);
    const g = Object.assign({ file: m, at: m.key }, extra);
    if (r.lastFile && m.key < photoTime(cam, r.lastFile)) {
      g.late = true;
      g.base = await recordBefore(cam, m.key);
    }
    return g;
  }

  /* 1台ぶん。前に記録した写真より新しい写真を古い順に全部調べ、記録とアラートを付ける */
  CM.catchUp = async function (cam, why) {
    const n = CM.settings.numbers;
    const max = Math.max(0, Math.floor(Number(n.catchupMax) || 0));
    const r = CM.runtime(cam.id);
    if (!max || !cam.enabled || r.busy || r.catching || r.checking || !CM.backend || !CM.camReady(cam)) return null;
    r.catching = true;
    try {
      const last = await lastRecorded(cam);
      if (!last) return null; // まだ1枚も記録していないカメラは、今からふつうに始める
      let metas;
      try { metas = await listFolder(cam, { fast: true }); } catch (e) { return null; }
      // まだ記録していない写真を全部(日付が古くても、あとから入った写真も)
      let list = await unseenFiles(cam, metas);
      const found = list.length;
      if (!found) return null;
      if (list.length > max) list = list.slice(-max);
      if (!r.lastFile) r.lastFile = last;
      const raised = [];
      for (const m of list) {
        await CM.capture(cam, m.key, await givenFor(cam, m, { raised: raised }));
      }
      return { cameraId: cam.id, name: cam.name, why: why, found: found, checked: list.length, skipped: found - list.length, alerts: raised, from: list[0].key, to: list[list.length - 1].key };
    } finally {
      r.catching = false;
    }
  };

  /* ふだんの見回り。前に記録した写真より後に増えた写真を、古い順に1枚ずつ記録する
     (15秒後に3枚増えていたら3件。どれも写真の時刻で記録する)。増えていなければ何も記録しない */
  /* opts.onlyNew: 画面の読み直し(数秒ごと)。増えた写真があるときだけ記録する */
  CM.check = async function (cam, planned, opts) {
    const r = CM.runtime(cam.id);
    // 同じカメラの確認が重ならないようにする(数秒ごとの読み直しと、カメラを足した直後の取り込みなど)
    if (r.busy || r.catching || r.checking || !CM.backend) return null;
    r.checking = true;
    try { return await checkOne(cam, planned, opts); } finally { r.checking = false; }
  };
  async function checkOne(cam, planned, opts) {
    const r = CM.runtime(cam.id);
    const onlyNew = !!(opts && opts.onlyNew);
    let last = r.lastFile;
    if (!last) {
      last = await lastRecorded(cam);
      // まだ1枚も記録していない(足したばかり・記録を初期化した)ときは、数秒ごとの読み直しでも取り込みを始める
      // まだ1枚も記録していないカメラ(足したばかり・このPCではじめてフォルダを選んだ)は、フォルダにある写真を古い順に全部記録する
      if (!last && onlyNew) {
        let n = 0;
        try { n = (await listFolder(cam, { fast: true })).length; } catch (e) { n = 0; }
        if (!n) return null; // 写真がない・開けないときは、読み直しでは何も記録しない
      }
      if (!last) return CM.importFolder(cam, planned);
      r.lastFile = last;
    }
    let list = null;
    try {
      // まだ記録していない写真を全部。日付が古い写真があとから入っても、ここで見つかる
      // ふだんは前に読んだ写真を読み直さない。「今すぐ取得」(opts.full)は全部の写真の更新日時を読み直す
      list = await unseenFiles(cam, await listFolder(cam, { fast: !(opts && opts.full) }));
    } catch (e) { list = null; }
    // 増えていない・フォルダが開けないときは何も記録しない(最後に取れた写真のまま)。
    // 一覧が読めなかったときだけ、最新の1枚を直接見てみる(増えていれば記録する)
    if (!list || !list.length) {
      if (onlyNew || list) return null;
      r.lastBatch = 1; return CM.capture(cam, planned);
    }
    const max = Math.max(1, Math.floor(Number(CM.settings.numbers.catchupMax) || 300));
    if (list.length > max) list = list.slice(-max);
    if (planned) CM.noteDelay(cam, CM.now() - planned);
    r.catching = true;
    let rec = null;
    try {
      for (const m of list) {
        const one = await CM.capture(cam, planned, await givenFor(cam, m, { live: true }));
        if (one) rec = one;
      }
    } finally { r.catching = false; }
    r.lastBatch = list.length;
    return rec;
  }

  /* ---------- カメラを足したときの取り込み ----------
   * フォルダにある写真を古い順に全部、1枚ずつ記録する(写真の時刻で記録し、監視範囲も調べる)。
   * 画面が止まらないように少しずつ進め、進み具合を CM.importing に出す。
   * 古い写真ではアラートを作らず知らせない。結果(アラートになったか)は記録に残る。
   * 写真のフォルダは読むだけで、何も書かない・消さない。 */
  CM.importing = {};
  const IMPORT_STEP = 20;
  CM.importFolder = async function (cam, planned) {
    const r = CM.runtime(cam.id);
    if (r.busy || r.catching || !CM.backend) return null;
    let metas;
    try { metas = await listFolder(cam); } catch (e) { return CM.capture(cam, planned); }
    const list = metas;
    if (list.length < 2) return CM.capture(cam, planned); // 0〜1枚ならいつもどおり
    if (planned) CM.noteDelay(cam, CM.now() - planned);
    r.catching = true;
    const prog = { cameraId: cam.id, name: cam.name, done: 0, total: list.length };
    CM.importing[cam.id] = prog;
    CM.emit('change');
    const dirty = new Set();
    const batch = { months: new Set(), lastAt: {}, made: 0 }; // 取り込みで作ったアラート(月のファイルは最後にまとめて書く)
    let alerts = 0;
    let rec = null;
    try {
      for (let i = 0; i < list.length; i++) {
        if (!CM.camera(cam.id)) break; // 取り込み中にカメラが消された
        const one = await CM.capture(cam, list[i].key, { file: list[i], at: list[i].key, imported: true, dirty: dirty, batch: batch });
        if (one) { rec = one; if (one.alertTypes.length) alerts++; }
        prog.done = i + 1;
        if (prog.done % IMPORT_STEP === 0 || prog.done === list.length) {
          for (const d of dirty) await saveDay(d);
          dirty.clear();
          CM.emit('change');
          await new Promise((res) => setTimeout(res, 0)); // 画面が動けるように一息つく
        }
      }
    } finally {
      for (const d of dirty) await saveDay(d);
      for (const m of batch.months) await saveMonth(m);
      r.catching = false;
      delete CM.importing[cam.id];
    }
    r.lastBatch = prog.done;
    try { await seenIndex(cam); } catch (e) { /* 次の確認で作る */ } // 取り込んだ写真の一覧をこのPCに覚える(次に開いたとき読み直さない)
    CM.notices = CM.notices.filter((x) => !(x.kind === 'import' && x.cameraId === cam.id));
    CM.notices.push({ id: U.uid('nt'), kind: 'import', cameraId: cam.id, name: cam.name, count: prog.done, alerts: alerts, made: batch.made, leds: (cam.leds || []).length,
      from: list[0].key, to: list[prog.done - 1] ? list[prog.done - 1].key : list[0].key, at: Date.now() });
    CM.emit('change');
    return rec;
  };

  /* ---------- 写真を全部取得し直して、検査し直す(カメラの右クリック) ----------
   * 1. フォルダの写真を全部読み直す(更新日時も読み直す)。写真は読むだけ。
   * 2. 同じ写真(フォルダの中の名前が同じ)の記録が2件以上あれば1件にまとめる。アラートが付いた記録を残し、
   *    消す記録に付いたアラートは残す記録へ付け替える(アラートと対応の記録は消さない)。
   * 3. 記録のある写真は、その記録を直す(更新日時が変わっていれば時刻も直す)。記録のない写真だけ1件ずつ足す。
   * 4. そのあと、全部の記録を古い順に検査し直す(CM.recheck)。アラートはアラートタブに入れ、通知は出さない。 */
  CM.reloading = {};
  CM.reloadAll = async function (camId) {
    const cam = CM.camera(camId);
    if (!cam || !CM.backend) return null;
    const r = CM.runtime(cam.id);
    if (r.busy || r.catching || r.checking || CM.rechecking[cam.id] || CM.reloading[cam.id]) return null;
    let metas;
    try { metas = await listFolder(cam); } catch (e) { return { error: 'folder' }; }
    r.catching = true;
    const prog = { cameraId: cam.id, name: cam.name, done: 0, total: metas.length };
    CM.reloading[cam.id] = prog;
    CM.emit('change');
    const dirty = new Set();
    const months = new Set();
    const batch = { months: new Set(), lastAt: {}, made: 0 };
    let merged = 0, fixed = 0, added = 0;
    try {
      let days = [];
      try { days = (await CM.backend.list('records')).map((n) => n.replace(/\.json$/, '')).sort(); } catch (e) { days = []; }
      const byFile = new Map(); // 写真の名前 → [{ rec, day }]
      for (const d of days) {
        for (const x of await CM.loadDay(d)) {
          if (x.cameraId !== cam.id || !x.file) continue;
          if (!byFile.has(x.file)) byFile.set(x.file, []);
          byFile.get(x.file).push({ rec: x, day: d });
        }
      }
      // 同じ写真の記録を1件にまとめる
      const alertOf = (rec) => CM.alerts.filter((a) => a.recordId === rec.id);
      for (const [name, list] of byFile) {
        if (list.length < 2) continue;
        list.sort((a, b) => (alertOf(b.rec).length - alertOf(a.rec).length) || (a.rec.taken - b.rec.taken));
        const keep = list[0];
        for (const dup of list.slice(1)) {
          for (const al of alertOf(dup.rec)) {
            if (CM.alerts.some((x) => x !== al && x.recordId === keep.rec.id && x.type === al.type)) continue; // 同じ種類のアラートがもうあれば、そのまま残す
            al.recordId = keep.rec.id; al.recordDay = keep.day;
            months.add(U.ym(new Date(al.at)));
          }
          const arr = CM.days.get(dup.day) || [];
          const i = arr.indexOf(dup.rec);
          if (i >= 0) arr.splice(i, 1);
          dirty.add(dup.day); markDirty(cam.id, dup.day);
          merged++;
        }
        byFile.set(name, [keep]);
      }
      // 記録のある写真は直し、ない写真だけ足す(古い順)
      for (let i = 0; i < metas.length; i++) {
        if (!CM.camera(cam.id)) break;
        const m = metas[i];
        const hit = byFile.get(m.name);
        if (hit && hit.length) {
          const { rec, day } = hit[0];
          if (rec.lastModified !== m.lastModified) {
            rec.lastModified = m.lastModified;
            const t = photoTime(cam, m);
            const nd = U.ymd(new Date(t));
            rec.taken = t;
            if (nd !== day) { // 日が変わったら、その日の記録へ移す
              const arr = CM.days.get(day) || [];
              const k = arr.indexOf(rec);
              if (k >= 0) arr.splice(k, 1);
              (await CM.loadDay(nd)).push(rec);
              dirty.add(nd); markDirty(cam.id, nd);
              CM.alerts.filter((a) => a.recordId === rec.id).forEach((a) => { a.recordDay = nd; months.add(U.ym(new Date(a.at))); });
            }
            dirty.add(day); markDirty(cam.id, day);
            fixed++;
          }
        } else {
          // 記録のない写真。今の見回りの続きは変えず、時刻がその前の写真と比べる(点灯・消灯は 4. で測り直す)
          const one = await CM.capture(cam, m.key, { file: m, at: m.key, late: true, base: null, imported: true, dirty: dirty, batch: batch });
          if (one) { added++; byFile.set(m.name, [{ rec: one, day: U.ymd(new Date(one.taken)) }]); }
        }
        prog.done = i + 1;
        if (prog.done % IMPORT_STEP === 0 || prog.done === metas.length) {
          for (const d of dirty) await saveDay(d);
          dirty.clear();
          CM.emit('change');
          await new Promise((res) => setTimeout(res, 0));
        }
      }
    } finally {
      for (const d of dirty) await saveDay(d);
      for (const m of months) await saveMonth(m);
      for (const m of batch.months) await saveMonth(m);
      delete CM.reloading[cam.id];
      r.catching = false;
    }
    // 記録した写真の一覧を作り直し、見回りはフォルダのいちばん新しい写真から続ける
    delete CM.seen[cam.id];
    try { await seenIndex(cam); } catch (e) { /* 次の確認で作る */ }
    if (metas.length) {
      const newest = metas[metas.length - 1];
      r.lastFile = { name: newest.name, lastModified: newest.lastModified };
      r.prevLeds = null; r.prevGray = null;
      const lastRec = await lastRecordOf(cam);
      if (lastRec) r.last = lastRec;
    }
    const res = await CM.recheck(cam.id);
    const out = { cameraId: cam.id, name: cam.name, photos: metas.length, added: added, merged: merged, fixed: fixed, recheck: res };
    if (res) Object.assign(res, { reload: { photos: metas.length, added: added, merged: merged, fixed: fixed } });
    CM.emit('change');
    return out;
  };
  async function lastRecordOf(cam) {
    let days = [];
    try { days = (await CM.backend.list('records')).map((n) => n.replace(/\.json$/, '')).sort().reverse(); } catch (e) { days = []; }
    for (const d of days.slice(0, 60)) {
      await CM.loadDay(d);
      const hit = CM.recordsFor(cam.id, d).filter((x) => x.file).sort((a, b) => b.taken - a.taken)[0];
      if (hit) return hit;
    }
    return null;
  }

  /* ---------- 検査し直す(監視範囲を変えたあと) ----------
   * このカメラの写真がある記録を古い順に全部、今の監視範囲で測り直す。
   * 写真は読むだけ。記録の点灯・消灯と変化(時刻がひとつ前の記録と比べる)を書き直す。
   * 前からあるアラートと対応の記録は変えない。点灯・消灯が変わった記録でアラートがまだないものは、一覧に入れる(知らせは出さない)。
   * 写真が消えている記録は飛ばして数える。 */
  CM.rechecking = {};
  CM.recheckCount = async function (camId) {
    let n = 0;
    let days = [];
    try { days = (await CM.backend.list('records')).map((x) => x.replace(/\.json$/, '')); } catch (e) { days = []; }
    for (const d of days) { await CM.loadDay(d); n += CM.recordsFor(camId, d).filter((x) => x.file).length; }
    return n;
  };
  CM.recheck = async function (camId) {
    const cam = CM.camera(camId);
    if (!cam || !CM.backend) return null;
    const r = CM.runtime(cam.id);
    if (r.catching || CM.rechecking[cam.id]) return null;
    r.catching = true; // 検査し直す間は、ふだんの見回りを待たせる
    let days = [];
    try { days = (await CM.backend.list('records')).map((x) => x.replace(/\.json$/, '')).sort(); } catch (e) { days = []; }
    const list = [];
    for (const d of days) {
      await CM.loadDay(d);
      CM.recordsFor(cam.id, d).forEach((x) => { if (x.file) list.push({ rec: x, day: d }); });
    }
    list.sort((a, b) => a.rec.taken - b.rec.taken);
    const prog = { cameraId: cam.id, name: cam.name, done: 0, total: list.length };
    CM.rechecking[cam.id] = prog;
    CM.emit('change');
    const leds = cam.leds || [];
    const ledOn = !!(cam.alerts.led && cam.alerts.led.on);
    const blinkOn = !!(cam.alerts.blink && cam.alerts.blink.on);
    const bst = {}; // 点滅を数える並び(古い順に見直す)
    const dirty = new Set();
    const batch = { months: new Set(), lastAt: {}, made: 0 };
    let prev = null, missing = 0, changed = 0, last = null, seenMissing = 0;
    const measuredMissing = (m) => { const hit = m !== seenMissing; seenMissing = m; return hit; };
    try {
      for (let i = 0; i < list.length; i++) {
        const { rec, day } = list[i];
        const before = JSON.stringify([rec.leds || null, rec.ledChanges || null, rec.blink || null, rec.alertTypes, rec.result]);
        if (!leds.length) {
          delete rec.leds; delete rec.ledChanges; delete rec.blink;
          rec.alertTypes = (rec.alertTypes || []).filter((t) => t !== 'led' && t !== 'blink');
        } else {
          const f = await CM.readSourceFile(cam, rec.file);
          let cur = null;
          if (f) { try { cur = await CM.measureLeds(f, leds); } catch (e) { cur = null; } }
          if (!cur) { missing++; } // 写真がない記録はそのまま。比べる相手は、その前に測れた記録のまま
          else {
            rec.leds = cur.map((x) => ({ id: x.id, name: x.name, rect: x.rect, raw: x.raw, ev: x.ev, ct: x.ct, v: x.v, th: x.th, on: x.on }));
            let blinking = [];
            delete rec.blink;
            if (blinkOn) {
              const b = CM.blinkStep(bst, cur, leds);
              blinking = b.blinking;
              const ev = b.started.concat(b.ended);
              if (ev.length) rec.blink = ev;
            }
            if (blinking.length) rec.leds.forEach((x) => { if (blinking.indexOf(x.id) >= 0) x.blink = true; });
            const changes = CM.ledChangesOf(cur, prev, leds).filter((c) => blinking.indexOf(c.id) < 0); // 点滅中の範囲は、入れ替わりごとには数えない
            if (changes.length) { rec.ledChanges = changes; changed++; } else delete rec.ledChanges;
            const types = (rec.alertTypes || []).filter((t) => t !== 'led' && t !== 'blink');
            if (rec.blink) types.push('blink');
            if (changes.length && ledOn) types.push('led');
            rec.alertTypes = types;
            if (rec.blink && (await addAlert(cam, rec, 'blink', batch))) batch.made++;
            if (changes.length && ledOn && (await addAlert(cam, rec, 'led', batch))) batch.made++; // 同じ記録のアラートがあれば作らない
            prev = toLedMap(cur);
            last = cur;
          }
        }
        if (!measuredMissing(missing)) {
          if (rec.result !== 'fail') rec.result = rec.alertTypes.length ? 'alert' : 'ok';
          rec.rechecked = Date.now();
        }
        if (JSON.stringify([rec.leds || null, rec.ledChanges || null, rec.blink || null, rec.alertTypes, rec.result]) !== before) dirty.add(day);
        prog.done = i + 1;
        if (prog.done % IMPORT_STEP === 0 || prog.done === list.length) {
          for (const d of dirty) await saveDay(d);
          dirty.clear();
          CM.emit('change');
          await new Promise((res) => setTimeout(res, 0));
        }
      }
    } finally {
      for (const d of dirty) await saveDay(d);
      for (const m of batch.months) await saveMonth(m);
      delete CM.rechecking[cam.id];
      r.catching = false;
    }
    // ふだんの見回りは、今の監視範囲で測った最新の写真と比べて続ける
    r.prevLeds = leds.length && last ? toLedMap(last) : null;
    r.blink = leds.length ? bst : null; // 点滅の数え方も、検査し直した並びの続きから
    const res = { id: U.uid('nt'), kind: 'recheck', cameraId: cam.id, name: cam.name, count: list.length - missing, missing: missing, changed: changed, made: batch.made, leds: leds.length, at: Date.now() };
    CM.notices = CM.notices.filter((x) => !(x.kind === 'recheck' && x.cameraId === cam.id));
    CM.notices.push(res);
    CM.emit('change');
    return res;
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

  /* 失敗の理由の文(前の版で残った「取得失敗」の記録・アラートを見せるときだけ使う) */
  CM.failText = function (rec) {
    if (!rec || !rec.reason) return '';
    return rec.missCount ? rec.reason + '(' + rec.missCount + '回続けて)' : rec.reason;
  };

  function round1(v) { return v == null ? null : Math.round(v * 10) / 10; }
  function toLedMap(list) { const m = {}; (list || []).forEach((x) => { m[x.id] = x.on; }); return m; }

  function firstOpenStage() {
    return CM.settings.stages.find((s) => !s.done) || CM.settings.stages[0];
  }

  /* アラートを作る。同じ記録・同じ種類のアラートがもうあれば作らず null を返す。
   * batch があるとき(取り込み・検査し直す)は月のファイルをあとでまとめて書き、知らせない印 quiet を付ける */
  async function addAlert(cam, rec, type, batch) {
    if (CM.alerts.some((x) => x.recordId === rec.id && x.type === type)) return null;
    const stage = firstOpenStage();
    const al = {
      id: U.uid('al'), cameraId: cam.id, recordId: rec.id, recordDay: U.ymd(new Date(rec.taken)),
      type: type, at: rec.taken, diff: type === 'fail' ? null : rec.diffs[type],
      reason: type === 'fail' ? CM.failText(rec) : type === 'led' ? CM.ledChangesText(rec.ledChanges) : type === 'blink' ? CM.blinkText(rec.blink) : null, file: rec.file,
      leds: type === 'led' || type === 'blink' ? rec.leds : undefined,
      ledChanges: type === 'led' ? rec.ledChanges : undefined,
      stageId: stage.id,
      history: [{ at: rec.taken, user: '(自動)', stageId: stage.id, memo: '発生' }],
    };
    if (batch) { al.quiet = true; CM.alerts.push(al); CM.alerts.sort((x, y) => y.at - x.at); batch.months.add(U.ym(new Date(al.at))); return al; }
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
   * 元の写真フォルダには触らない。カメラの写真のフォルダと記録の保存先の場所、このPCの名前はそのまま */
  CM.resetData = async function (what) {
    const b = CM.backend;
    if (what.records) {
      for (const dir of ['records', 'alerts']) for (const n of await b.list(dir)) await b.remove(dir + '/' + n);
      CM.days = new Map();
      CM.alerts = [];
      Object.values(CM.rt).forEach((r) => { Object.assign(r, { lastFile: null, prevGray: null, prevLeds: null, blink: null, lastNotified: {}, last: null }); });
    }
    await CM.clearCache(); // 初期化では、このPCのキャッシュも消す
    if (what.settings) {
      CM.settings = S.normalize(null);
      CM.rt = {};
      await CM.saveSettings();
    }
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
    CM.timer = setInterval(CM.tick, Math.min(5000, Math.max(1, Number(CM.settings.numbers.liveReload) || 5) * 1000));
  };

  CM.tick = async function () {
    const now = Date.now();
    if (CM.sharedRoot && CM.sharedOk && CM.backend) {
      const every = Math.max(10, Number(CM.settings.numbers.sharedReloadSec) || 60) * 1000;
      if (!CM.shared.readAt || now - CM.shared.readAt >= every) {
        await CM.loadShared(false).catch((e) => console.error(e));
        await CM.splitSharedIfOld();
      }
    }
    if (!CM.backend) return;
    // 前の確認からの間。裏のタブやスリープで、5秒ごとのはずが大きく空くことがある
    const gap = CM.lastTickAt ? now - CM.lastTickAt : 0;
    CM.lastTickAt = now;
    const late = [];
    for (const cam of CM.settings.cameras) {
      if (!cam.enabled) continue;
      if (!CM.camReady(cam)) continue; // このPCでフォルダが決まっていない・許可がないカメラは取らない
      const r = CM.runtime(cam.id);
      if (r.catching) continue;
      if (!r.nextDue) { r.nextDue = U.nextSlot(now, cam.interval); continue; }
      if (now >= r.nextDue) {
        const planned = r.nextDue;
        r.nextDue = U.nextSlot(now, cam.interval);
        // 予定を2回以上飛ばすほど遅れたときは、その間の写真をさかのぼって調べる
        if (now - planned >= Math.max(1, cam.interval) * 60000) { CM.noteDelay(cam, now - planned); late.push(cam); continue; }
        CM.check(cam, planned).catch((e) => console.error(e));
        r.quickAt = now;
        continue;
      }
      // 間隔のあいだも、画面の読み直し間隔(初めは5秒)ごとにフォルダを見て、増えた写真があればすぐ記録して画面に出す
      const quick = Math.max(1, Number(CM.settings.numbers.liveReload) || 5) * 1000;
      if (!r.busy && now - (r.quickAt || 0) >= quick) {
        r.quickAt = now;
        CM.check(cam, null, { onlyNew: true }).catch((e) => console.error(e));
      }
    }
    if (late.length) CM.catchUpAll('late', late).catch((e) => console.error(e));
    if (gap > 60000) CM.emit('change');
  };

  CM.nextDue = function (cam) {
    const r = CM.runtime(cam.id);
    if (!cam.enabled) return null;
    return r.nextDue || U.nextSlot(Date.now(), cam.interval);
  };

  /* カメラの状態: ok / alert / paused / none(写真が取れないことは状態にしない) */
  CM.cameraState = function (cam) {
    if (!cam.enabled) return 'paused';
    const last = CM.runtime(cam.id).last;
    if (!last) return 'none';
    return last.result === 'fail' ? (last.file ? 'ok' : 'none') : last.result;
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
    await CM.notPhotoFolder(out, '写す先');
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
  CM.GW = GW;
  CM.GH = GH;
  root.CM = CM;
})(window);
