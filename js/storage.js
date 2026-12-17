/* カメラ監視(定期撮影) - 記録の保存先
 * 「ブラウザの中」(IndexedDB) と「選んだフォルダ」(File System Access API) の2つ。
 * どちらも同じ形のファイル(settings.json など)を置く。
 * 写真の元のフォルダには何も書かない。ここで書くのは記録の保存先だけ。
 */
(function (root) {
  'use strict';

  const DB_NAME = 'camera-monitor';
  const DB_VER = 2;
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function idb(store, mode, fn) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const st = tx.objectStore(store);
      let result;
      const r = fn(st);
      if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  /* 小さな設定(保存先の種類、フォルダの場所)を覚えておく場所 */
  const meta = {
    get: (key) => idb('meta', 'readonly', (st) => st.get(key)),
    set: (key, value) => idb('meta', 'readwrite', (st) => st.put(value, key)),
    del: (key) => idb('meta', 'readwrite', (st) => st.delete(key)),
  };

  /* このPCのキャッシュ(記録した写真の一覧・写真の更新日時)。消しても記録は消えず、次の確認で作り直す */
  const cache = {
    get: (key) => idb('cache', 'readonly', (st) => st.get(key)),
    set: (key, value) => idb('cache', 'readwrite', (st) => st.put(value, key)),
    del: (key) => idb('cache', 'readwrite', (st) => st.delete(key)),
    all: () => idb('cache', 'readonly', (st) => st.getAll()),
    clear: () => idb('cache', 'readwrite', (st) => st.clear()),
  };

  /* ブラウザの中に置く保存先 */
  function browserBackend() {
    return {
      kind: 'browser',
      label: 'ブラウザの中',
      async readText(path) {
        const v = await idb('files', 'readonly', (st) => st.get(path));
        if (v == null) return null;
        return typeof v === 'string' ? v : await v.text();
      },
      async writeText(path, text) {
        await idb('files', 'readwrite', (st) => st.put(String(text), path));
      },
      async readBlob(path) {
        const v = await idb('files', 'readonly', (st) => st.get(path));
        if (v == null) return null;
        return typeof v === 'string' ? new Blob([v]) : v;
      },
      async writeBlob(path, blob) {
        await idb('files', 'readwrite', (st) => st.put(blob, path));
      },
      async list(dir) {
        const prefix = dir.replace(/\/?$/, '/');
        const keys = await idb('files', 'readonly', (st) => st.getAllKeys());
        return (keys || []).filter((k) => k.startsWith(prefix) && k.indexOf('/', prefix.length) < 0)
          .map((k) => k.slice(prefix.length));
      },
      async remove(path) {
        await idb('files', 'readwrite', (st) => st.delete(path));
      },
    };
  }

  /* フォルダの中を path ("a/b") でたどる。create が真なら途中のフォルダを作る */
  async function walkDir(rootHandle, parts, create) {
    let h = rootHandle;
    for (const p of parts) {
      if (!p) continue;
      h = await h.getDirectoryHandle(p, { create: !!create });
    }
    return h;
  }

  function splitPath(path) {
    const parts = path.split('/').filter(Boolean);
    const name = parts.pop();
    return { dirs: parts, name: name };
  }

  /* 選んだフォルダに置く保存先(操作しているパソコンの中のフォルダを選ぶ) */
  function folderBackend(dirHandle) {
    return {
      kind: 'folder',
      label: '選んだフォルダ: ' + dirHandle.name,
      handle: dirHandle,
      async readText(path) {
        const b = await this.readBlob(path);
        return b ? await b.text() : null;
      },
      async writeText(path, text) {
        await this.writeBlob(path, new Blob([String(text)], { type: 'application/json' }));
      },
      async readBlob(path) {
        const { dirs, name } = splitPath(path);
        try {
          const d = await walkDir(dirHandle, dirs, false);
          const fh = await d.getFileHandle(name);
          return await fh.getFile();
        } catch (e) {
          if (e && (e.name === 'NotFoundError' || e.name === 'TypeError')) return null;
          throw e;
        }
      },
      async writeBlob(path, blob) {
        const { dirs, name } = splitPath(path);
        const d = await walkDir(dirHandle, dirs, true);
        const fh = await d.getFileHandle(name, { create: true });
        const w = await fh.createWritable();
        await w.write(blob);
        await w.close();
      },
      /* 中のフォルダを作る(もうあれば何もしない) */
      async mkdir(dir) {
        await walkDir(dirHandle, dir.split('/'), true);
      },
      async list(dir) {
        try {
          const d = await walkDir(dirHandle, dir.split('/'), false);
          const out = [];
          for await (const [name, h] of d.entries()) if (h.kind === 'file') out.push(name);
          return out;
        } catch (e) {
          return [];
        }
      },
      async remove(path) {
        const { dirs, name } = splitPath(path);
        try {
          const d = await walkDir(dirHandle, dirs, false);
          await d.removeEntry(name);
        } catch (e) { /* もう無ければよい */ }
      },
    };
  }

  /* フォルダの使用許可。mode は 'read' か 'readwrite'。
   * withPrompt が真なら、許可を求める(ボタンを押した直後にだけ使える) */
  async function ensurePermission(handle, mode, withPrompt) {
    if (!handle || !handle.queryPermission) return true; // テスト用の偽フォルダなど
    const opts = { mode: mode };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if (!withPrompt) return false;
    return (await handle.requestPermission(opts)) === 'granted';
  }

  const supported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

  const api = { meta, cache, browserBackend, folderBackend, walkDir, ensurePermission, supported };
  root.CMStorage = api;
})(window);
