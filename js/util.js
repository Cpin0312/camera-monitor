/* カメラ監視(定期撮影) - 共通の小さな道具
 * ブラウザでもNode.js(テスト)でも読めるように、window か module.exports に出す。
 */
(function (root) {
  'use strict';

  const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'bmp', 'gif', 'webp'];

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

  /* ファイル名の日時の形式。YYYY MM DD HH mm ss を使う。
   * 例: "YYYYMMDD_HHmmss" なら "cam1_20261216_093000.jpg" から日時を読み取る。
   * 形式の文字以外は何にでも合うようにして、ファイル名の中から探す。 */
  function filenameDateRegex(format) {
    const tokens = { YYYY: '(\\d{4})', MM: '(\\d{2})', DD: '(\\d{2})', HH: '(\\d{2})', mm: '(\\d{2})', ss: '(\\d{2})' };
    const order = [];
    let src = '';
    let i = 0;
    while (i < format.length) {
      let hit = null;
      for (const t of ['YYYY', 'MM', 'DD', 'HH', 'mm', 'ss']) {
        if (format.startsWith(t, i)) { hit = t; break; }
      }
      if (hit) {
        src += tokens[hit];
        order.push(hit);
        i += hit.length;
      } else {
        src += format[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        i += 1;
      }
    }
    return { re: new RegExp(src), order: order };
  }

  function parseFilenameDate(name, format) {
    if (!format) return null;
    const { re, order } = filenameDateRegex(format);
    const m = re.exec(name);
    if (!m) return null;
    const v = { YYYY: 1970, MM: 1, DD: 1, HH: 0, mm: 0, ss: 0 };
    order.forEach((t, k) => { v[t] = parseInt(m[k + 1], 10); });
    const d = new Date(v.YYYY, v.MM - 1, v.DD, v.HH, v.mm, v.ss);
    if (isNaN(d.getTime()) || d.getMonth() !== v.MM - 1) return null;
    return d.getTime();
  }

  /* 写真の一覧 [{name, lastModified}] から1枚選ぶ。
   * pick: 'latest' は更新日時がいちばん新しいもの、'filename' はファイル名の日時がいちばん新しいもの。 */
  function pickImage(files, pick, format) {
    let best = null;
    let bestKey = -Infinity;
    for (const f of files) {
      if (!isImageName(f.name)) continue;
      let key;
      if (pick === 'filename') {
        key = parseFilenameDate(f.name, format);
        if (key == null) continue;
      } else {
        key = f.lastModified || 0;
      }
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
    isImageName, filenameDateRegex, parseFilenameDate, pickImage, diffPercent,
    nextSlot, thinRecords, worstResult, RESULT_RANK, toCsv, csvEscape, escapeHtml, clampNum,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CMUtil = api;
})(typeof window !== 'undefined' ? window : globalThis);
