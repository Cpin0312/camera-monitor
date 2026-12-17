/* カメラ監視(定期撮影) - 共通の小さな道具
 * ブラウザでもNode.js(テスト)でも読めるように、window か module.exports に出す。
 */
(function (root) {
  'use strict';

  const IMAGE_EXT = ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'bmp', 'gif', 'webp'];

  function pad(n, w) {
    return String(n).padStart(w || 2, '0');
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function ymd(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function ym(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }

  function hm(d) {
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function hms(d) {
    return hm(d) + ':' + pad(d.getSeconds());
  }

  function fmtDateTime(t) {
    if (t == null) return '-';
    const d = new Date(t);
    return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + hms(d);
  }

  function startOfDay(d) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  }

  function parseYmd(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }

  function isImageName(name) {
    const i = name.lastIndexOf('.');
    if (i < 0) return false;
    return IMAGE_EXT.indexOf(name.slice(i + 1).toLowerCase()) >= 0;
  }

  /* カメラのフォルダの書き方をそろえる。「\\」は「/」に、前後の空白と「/」は取る。
   * 「C:\\写真\\camera01」のように親フォルダ(rootName)の名前から書いてあれば、その後ろだけにする */
  function normFolder(folder, rootName) {
    let parts = String(folder || '').replace(/\\/g, '/').split('/').map((p) => p.trim()).filter((p) => p && p !== '.');
    if (rootName) {
      const i = parts.lastIndexOf(rootName);
      if (i >= 0) parts = parts.slice(i + 1);
    }
    if (parts.length && /^[A-Za-z]:$/.test(parts[0])) parts = parts.slice(1);
    return parts.join('/');
  }

  /* 写真の一覧 [{name, lastModified}] から、更新日時がいちばん新しい1枚を選ぶ */
  function pickImage(files) {
    let best = null;
    let bestKey = -Infinity;
    for (const f of files) {
      if (!isImageName(f.name)) continue;
      const key = f.lastModified || 0;
      if (key > bestKey || (key === bestKey && best && f.name > best.name)) {
        best = f;
        bestKey = key;
      }
    }
    return best ? { file: best, time: bestKey } : null;
  }

  /* 2枚の小さな白黒画像(同じ大きさの配列)を比べ、違う画素の割合(%)を返す。
   * rect は 0〜1 の割合で {x, y, w, h}。省略すると全体。 */
  function diffPercent(a, b, width, height, threshold, rect) {
    if (!a || !b || a.length !== b.length) return null;
    let x0 = 0, y0 = 0, x1 = width, y1 = height;
    if (rect) {
      x0 = Math.max(0, Math.floor(rect.x * width));
      y0 = Math.max(0, Math.floor(rect.y * height));
      x1 = Math.min(width, Math.ceil((rect.x + rect.w) * width));
      y1 = Math.min(height, Math.ceil((rect.y + rect.h) * height));
    }
    let total = 0, changed = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * width + x;
        total++;
        if (Math.abs(a[i] - b[i]) > threshold) changed++;
      }
    }
    if (total === 0) return null;
    return (changed / total) * 100;
  }

  /* 予定の時刻: その日の0時から interval 分ごとの区切り。after より後の最初の区切りを返す。 */
  function nextSlot(after, intervalMin) {
    const ms = Math.max(1, intervalMin) * 60000;
    const day = startOfDay(new Date(after)).getTime();
    const k = Math.floor((after - day) / ms) + 1;
    return day + k * ms;
  }

  /* 表示間隔で間引く。interval 分の区切りごとに、いちばん新しい1件だけ残す。0はすべて。 */
  function thinRecords(records, intervalMin) {
    if (!intervalMin) return records.slice();
    const seen = new Set();
    const out = [];
    const sorted = records.slice().sort((a, b) => b.taken - a.taken);
    for (const r of sorted) {
      const key = Math.floor(r.taken / (intervalMin * 60000));
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    return out;
  }

  const RESULT_RANK = { fail: 3, alert: 2, ok: 1 };

  function worstResult(records) {
    let w = null;
    for (const r of records) {
      if (!w || RESULT_RANK[r.result] > RESULT_RANK[w]) w = r.result;
    }
    return w;
  }

  function csvEscape(v) {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(rows) {
    return rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function clampNum(v, min, max, fallback) {
    const n = Number(v);
    if (!isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  const api = {
    IMAGE_EXT, pad, uid, ymd, ym, hm, hms, fmtDateTime, startOfDay, parseYmd,
    isImageName, normFolder, pickImage, diffPercent,
    nextSlot, thinRecords, worstResult, RESULT_RANK, toCsv, csvEscape, escapeHtml, clampNum,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CMUtil = api;
})(typeof window !== 'undefined' ? window : globalThis);
