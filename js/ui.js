/* カメラ監視(定期撮影) - 画面 */
(function (root) {
  'use strict';
  const U = root.CMUtil;
  const S = root.CMSettings;
  const ST = root.CMStorage;
  const CM = root.CM;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = U.escapeHtml;

  const ui = {
    tab: localStorage.getItem('cm.tab') || 'shoot',
    camId: localStorage.getItem('cm.cam') || null,
    day: U.ymd(new Date()),
    recId: null,
    thumbPage: 0,
    thumbInterval: 0,
    liveSplit: parseInt(localStorage.getItem('cm.liveSplit') || '4', 10),
    livePage: 0,
    zoom: { s: 1, tx: 0, ty: 0 }, // 定期撮影の大きな写真の拡大(写真を替えても同じ場所を見続ける)
    rot: { deg: 0, rec: null }, // 定期撮影の大きな写真の回転(見ている写真だけ。別の写真に移ると元に戻る)
    liveTimer: null,
    filter: '',
    setFilter: '',
    closedAreas: new Set(),
    // 最初は期間を決めずに未対応を全部出す。auto: 期間を「今日までの7日」に合わせ続ける(期間を自分で変えたら外れる)
    alertFilter: { from: '', to: '', area: '', cam: '', type: '', stage: 'open', auto: false },
    alertSel: null,
    alertScroll: { follow: true, top: 0, reveal: false }, // アラートの一覧の位置(ふだんは一番下=最新に付いていく)
    alertPick: new Set(), // 一括更新のためにチェックで選んだアラート
    hist: { cam: '', from: U.ymd(new Date()), to: U.ymd(new Date()), result: '', items: null, shown: 120, sel: new Set(),
      order: localStorage.getItem('cm.histOrder') || 'new', view: localStorage.getItem('cm.histView') || 'cards' },
    statsPeriod: localStorage.getItem('cm.statsPeriod') || 'day', // 集計の期間(day/week/month/range)
    statsFrom: localStorage.getItem('cm.statsFrom') || '', statsTo: localStorage.getItem('cm.statsTo') || '', // range のときの開始日・終了日
    draft: null,
    draftDirty: false,
  };
  root.CMUI = ui;

  const ICON = {
    left: '<svg class="i" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    right: '<svg class="i" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
    folder: '<svg class="i" viewBox="0 0 24 24"><path d="M3 6h6l2 2h10v11H3z"/></svg>',
    play: '<svg class="i" viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>',
    pause: '<svg class="i" viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>',
    refresh: '<svg class="i" viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
    down: '<svg class="i" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    caretR: '<svg class="i caret" viewBox="0 0 24 24"><path d="M9 6l7 6-7 6z" fill="currentColor"/></svg>',
    caretD: '<svg class="i caret" viewBox="0 0 24 24"><path d="M6 9l6 7 6-7z" fill="currentColor"/></svg>',
    fold: '<svg class="i fold" viewBox="0 0 24 24"><path d="M3 6h6l2 2h10v11H3z" fill="currentColor" stroke="none"/></svg>',
    cam: '<svg class="i cam" viewBox="0 0 24 24"><rect x="2.5" y="7" width="13" height="10" rx="2" fill="currentColor" stroke="none"/><path d="M16.5 10.5l5-3v9l-5-3z" fill="currentColor" stroke="none"/></svg>',
    camSel: '<svg class="i cam" viewBox="0 0 24 24"><rect x="3" y="4" width="17" height="16" rx="3" fill="#fff" stroke="none"/><path d="M7.5 12l3 3 5.5-6" stroke="#2f62c9" stroke-width="2.6"/></svg>',
    video: '<svg class="i" viewBox="0 0 24 24"><rect x="2.5" y="6.5" width="13" height="11" rx="2" fill="currentColor" stroke="none"/><path d="M16.5 10l5-3v10l-5-3z" fill="currentColor" stroke="none"/></svg>',
    cal: '<svg class="i" viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2"/></svg>',
    bell: '<svg class="i" viewBox="0 0 24 24"><path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 1.5h-15z" fill="currentColor"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>',
    film: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" fill="currentColor" stroke="none"/><path d="M7 5v14M17 5v14" stroke="var(--panel)" stroke-width="1.6"/></svg>',
    cal: '<svg class="i" viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="1.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
    book: '<svg class="i" viewBox="0 0 24 24"><path d="M3 6.5c3-1.5 6-1.5 9 .5 3-2 6-2 9-.5v12c-3-1.5-6-1.5-9 .5-3-2-6-2-9-.5z" fill="currentColor"/></svg>',
    thumbsIco: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="13" rx="2" fill="currentColor" stroke="none"/><path d="M8 3.5h11.5V15"/></svg>',
    alertTri: '<svg viewBox="0 0 24 24"><path d="M12 2.5l10.5 18.5h-21z" fill="#f2c230" stroke="#f2c230" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 9v6" stroke="#2b2100" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="18" r="1.3" fill="#2b2100"/></svg>',
    okMark: '<svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    failMark: '<svg viewBox="0 0 24 24"><path d="M12 5.5v8" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/><circle cx="12" cy="18" r="1.9" fill="#fff"/></svg>',
    alertMark: '<svg viewBox="0 0 24 24"><path d="M12 3.5l9.5 16.5h-19z" fill="#f2c230" stroke="#3a2c00" stroke-width="1.2" stroke-linejoin="round"/><path d="M12 9.5v5" stroke="#3a2c00" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.4" r="1.3" fill="#3a2c00"/></svg>',
  };

  /* ---------- 共通 ---------- */
  function selectedCam() {
    let cam = ui.camId ? CM.camera(ui.camId) : null;
    if (!cam && CM.settings.cameras.length) {
      cam = sortedCams()[0];
      ui.camId = cam.id;
    }
    return cam;
  }

  // 設定タブのカメラ一覧(絞り込み欄の文字で、名前と番号を絞る)
  function camRowsHtml() {
    const f = ui.setFilter.trim().toLowerCase();
    const all = sortedCams();
    const cams = all.filter((c) => !f || (c.name + ' ' + c.no).toLowerCase().indexOf(f) >= 0);
    if (!cams.length) return '<tr><td colspan="9" class="muted">「' + esc(ui.setFilter.trim()) + '」に合うカメラはありません。</td></tr>';
    return cams.map((c) => '<tr><td>' + c.no + '</td><td>' + esc(c.name) + '</td><td>' + esc((CM.area(c.areaId) || { name: '-' }).name) + '</td><td>' + (c.path ? esc(c.path) : '<span class="muted">パス未設定</span>') + (CM.camReady(c) ? '' : CM.camHasFolder(c) ? ' <span class="muted">(使う許可が必要)</span>' : ' <span class="muted">(このPCでは未選択)</span>') + '</td><td>' + c.interval + '分</td><td>' +
          S.ALERT_TYPES.filter((t) => c.alerts[t.id].on).map((t) => t.name).join('、') + '</td><td>' + esc(notifyLabel(c)) + '</td><td>' + (c.enabled ? '取得中' : '一時停止') + '</td><td><button data-editcam="' + c.id + '">編集</button></td></tr>').join('');
  }
  document.addEventListener('input', (e) => {
    if (!e.target || e.target.id !== 'setCamFilter') return;
    ui.setFilter = e.target.value;
    const tb = $('#setCamRows');
    if (tb) tb.innerHTML = camRowsHtml();
  });
  function sortedCams() {
    return CM.settings.cameras.slice().sort((a, b) => a.no - b.no);
  }

  /* 画面を描き直さずにカメラだけ選ぶ(このあと別の画面へ移るとき) */
  function selectCamQuiet(id) {
    if (ui.camId !== id) ui.zoom = { s: 1, tx: 0, ty: 0 };
    ui.camId = id;
    localStorage.setItem('cm.cam', id);
    ui.recId = null;
    ui.thumbPage = 0;
  }

  function selectCam(id) {
    if (ui.camId !== id) ui.zoom = { s: 1, tx: 0, ty: 0 };
    ui.camId = id;
    localStorage.setItem('cm.cam', id);
    ui.recId = null;
    ui.thumbPage = 0;
    render();
  }

  async function setTab(t, reveal) {
    if (ui.tab === 'settings' && t !== 'settings' && ui.draftDirty) {
      if (!(await ask('設定の変更をまだ保存していません。保存せずにほかの画面へ移りますか。', '保存せずに移る', { danger: true }))) return;
    }
    // アラートを開いたときは一覧の一番下(最新)から。ほかの画面から選んだアラートは見える所に出す
    if (t === 'alert') ui.alertScroll = { follow: true, top: 0, reveal: !!reveal };
    ui.tab = t;
    localStorage.setItem('cm.tab', t);
    if (t === 'settings') { ui.draft = JSON.parse(JSON.stringify(CM.settings)); ui.draftDirty = false; }
    render();
  }

  function stateText(st) {
    return { ok: '正常', alert: 'アラートあり', fail: '撮影失敗', paused: '一時停止中', none: 'まだ取得していません' }[st] || st;
  }

  function chip(st, text) {
    return '<span class="chip ' + st + '"><span class="dot ' + st + '"></span>' + esc(text || stateText(st)) + '</span>';
  }

  function stageChip(stageId, filled) {
    const s = CM.stage(stageId) || { name: '-', color: '#5b6b86' };
    if (filled) return '<span class="chip fill" style="background:' + esc(s.color) + ';border-color:' + esc(s.color) + '">' + esc(s.name) + '</span>';
    return '<span class="chip" style="color:' + esc(s.color) + '">' + esc(s.name) + '</span>';
  }

  function toast(message, kind, opts) {
    opts = opts || {};
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || 'info');
    el.innerHTML = '<div>' + esc(message) + '</div>' + (opts.sticky ? '<div class="acts">' + (opts.alertId ? '<button data-act="open">詳細を見る</button>' : '') + '<button class="primary" data-act="ok">確認</button></div>' : '');
    $('#toasts').appendChild(el);
    el.addEventListener('click', (e) => {
      const act = e.target.dataset.act;
      if (act === 'ok') el.remove();
      if (act === 'open') { el.remove(); ui.alertSel = opts.alertId; Object.assign(ui.alertFilter, { stage: '', cam: '', area: '', type: '', from: '', to: '', auto: false }); setTab('alert', true); }
    });
    if (!opts.sticky) setTimeout(() => el.remove(), (opts.seconds || 4) * 1000);
  }
  ui.toast = toast;
  ui.selectCam = selectCam;

  function modal(html, wide) {
    const root2 = $('#modalRoot');
    root2.innerHTML = '<div class="modal-back"><div class="modal' + (wide ? ' wide' : '') + '">' + html + '</div></div>';
    const back = $('.modal-back', root2);
    back.addEventListener('mousedown', (e) => { if (e.target === back) closeModal(); });
    return $('.modal', root2);
  }
  function closeModal() { $('#modalRoot').innerHTML = ''; if (CM.tempDirs) CM.tempDirs = {}; } // カメラの設定画面で選んだが保存しなかったフォルダは捨てる

  /* 確かめる小さな画面。ブラウザの confirm / alert の代わり */
  function ask(message, okLabel, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const box = $('#dialogRoot');
      box.innerHTML = '<div class="modal-back top"><div class="modal small" role="alertdialog" aria-modal="true">' +
        '<p class="dlg-text">' + esc(message).replace(/\n/g, '<br>') + '</p><div class="acts">' +
        (opts.noCancel ? '' : '<button data-r="0">' + esc(opts.cancelLabel || 'やめる') + '</button>') +
        '<button data-r="1" class="' + (opts.danger ? 'danger' : 'primary') + '">' + esc(okLabel || 'OK') + '</button></div></div></div>';
      const done = (v) => { box.innerHTML = ''; document.removeEventListener('keydown', key, true); resolve(v); };
      const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      document.addEventListener('keydown', key, true);
      box.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => done(b.dataset.r === '1'); });
      box.querySelector('[data-r="1"]').focus();
    });
  }
  function tell(message) { return ask(message, 'OK', { noCancel: true }); }

  /* 更新・編集・書き出しの前に呼ぶ。このPCの名前がまだなら入れてもらい、入れるまで先へ進めない。
   * 進めてよいとき true、やめたとき false を返す */
  function requirePc(what) {
    if (CM.pc) return Promise.resolve(true);
    return new Promise((resolve) => {
      const box = $('#dialogRoot');
      box.innerHTML = '<div class="modal-back top"><div class="modal small" role="alertdialog" aria-modal="true" id="pcAskDlg">' +
        '<p class="dlg-text"><b>' + esc(what) + '</b>の前に、このPCの名前を設定してください。<br>設定しないと先に進めません。一度設定すると、このPCが覚えて、記録に名前といっしょに付きます。</p>' +
        '<div class="row"><label>このPCの名前 <input type="text" id="pcAsk" maxlength="40" placeholder="例: 事務所PC-1" style="width:220px"></label></div>' +
        '<p class="pc-err" id="pcAskErr"></p>' +
        '<div class="acts"><button data-r="0">やめる</button><button data-r="1" class="primary">設定して進む</button></div></div></div>';
      const input = box.querySelector('#pcAsk');
      const done = (v) => { box.innerHTML = ''; document.removeEventListener('keydown', key, true); resolve(v); };
      const submit = () => {
        const v = input.value.trim();
        if (!v) { box.querySelector('#pcAskErr').textContent = 'PCの名前を入れてください。入れないと先に進めません。'; input.focus(); return; }
        CM.setPc(v);
        toast('このPCの名前を「' + v + '」にしました', 'info');
        done(true);
      };
      const key = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); done(false); }
        else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); e.stopPropagation(); submit(); }
      };
      document.addEventListener('keydown', key, true);
      box.querySelector('[data-r="0"]').onclick = () => done(false);
      box.querySelector('[data-r="1"]').onclick = submit;
      input.focus();
    });
  }
  ui.requirePc = requirePc;
  const DEL_MSG = (name) => '「' + name + '」を削除しますか。\n撮影記録とアラートの記録は残ります。元のフォルダの写真には触りません。';

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModal(); $('#ctxRoot').innerHTML = ''; }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && $('[data-recstep]') && !($('#dialogRoot') && $('#dialogRoot').children.length)) {
      const t = e.target;
      if (t && t.closest && t.closest('input, select, textarea, [contenteditable]')) return;
      const b = $('[data-recstep="' + (e.key === 'ArrowLeft' ? -1 : 1) + '"]');
      e.preventDefault();
      if (b && !b.disabled) b.click();
      return;
    }
    // 定期撮影の大きい写真: ←キーで新しい写真、→キーで古い写真(左右のボタンと同じ)
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.ctrlKey && !e.metaKey && ui.tab === 'shoot') {
      const t = e.target;
      if (t && t.closest && t.closest('input, select, textarea, [contenteditable], .cam-list, #camList')) return;
      if ($('.modal-back') || $('.fe-root') || ($('#dialogRoot') && $('#dialogRoot').children.length)) return;
      const b = $(e.key === 'ArrowLeft' ? '.shoot .nav.l' : '.shoot .nav.r');
      if (b && !b.disabled) { e.preventDefault(); b.click(); }
    }
  });
  document.addEventListener('click', () => { $('#ctxRoot').innerHTML = ''; });
  document.addEventListener('pointerdown', () => CM.unlockAudio(), { once: true });

  /* 写真の読み込み。data-cam と data-file を持つ箱に画像を入れる。
   * data-rect(前の版の「変化を見る範囲」)や data-leds(監視範囲)があれば、写真の上に重ねて描く */
  async function hydrate(scope) {
    for (const box of $$('[data-file]', scope)) {
      if (box.dataset.done) continue;
      box.dataset.done = '1';
      const cam = CM.camera(box.dataset.cam);
      const name = box.dataset.file;
      // 写真があれば元の写真、読めないときだけこのPCに覚えた控え(画質が落ちる)
      const url = await CM.imageUrl(cam, name);
      if (url) {
        placePhoto(box, url, false, async () => {
          /* 開いている間に元の写真が消された。壊れた画像の印は出さず、控えがあれば控えを出す */
          CM.forgetImage(cam, name);
          const cu = await CM.photoCopyUrl(cam, name);
          if (cu) placePhoto(box, cu, true, () => { box.innerHTML = GONE_HTML; markCopy(box, false); });
          else { box.innerHTML = GONE_HTML; markCopy(box, false); }
        });
        // 大きく表示した写真は控えも作る(前の版で記録した写真のため。すでにあれば何もしない)
        const hd = box.parentElement;
        if (hd && (hd.classList.contains('mainimg') || hd.classList.contains('detail-img'))) {
          const f = CM.shownFile(cam, name);
          if (f) CM.keepPhotoCopy(cam, name, f);
        }
      } else {
        const cu = await CM.photoCopyUrl(cam, name);
        if (cu) placePhoto(box, cu, true, () => { box.innerHTML = GONE_HTML; markCopy(box, false); });
        else { box.innerHTML = GONE_HTML; markCopy(box, false); }
      }
    }
  }
  /* 写真を箱に入れる。copy: 元の写真が読めず、控えを出しているとき */
  function placePhoto(box, url, copy, onerror) {
    const img = new Image();
    img.onerror = onerror;
    img.src = url;
    img.alt = box.dataset.file;
    box.innerHTML = '';
    box.appendChild(img);
    const rect = box.dataset.rect ? JSON.parse(box.dataset.rect) : null;
    const leds = box.dataset.leds ? JSON.parse(box.dataset.leds) : null;
    const changed = box.dataset.changed ? JSON.parse(box.dataset.changed) : null;
    if (rect || (leds && leds.length)) {
      const layer = attachOverlay(box, img, rect, leds, changed);
      // 写真の上には何も見せない(監視範囲の設定の画面のほかは、どの画面でも)。場所は一覧から拡大するときにだけ使う
      layer.classList.add('nodraw'); layer.setAttribute('aria-hidden', 'true');
    }
    // 定期撮影で監視範囲を選んで拡大しているときは、写真が替わっても(大きさが違っても)同じ範囲を真ん中に出し直す
    if (box.parentElement && box.parentElement.classList.contains('mainimg')) {
      const again = () => keepAreaZoom(box);
      if (img.complete && img.naturalWidth) again(); else img.addEventListener('load', again, { once: true });
    }
    // 写真の大きさが分かったら、画素のまま見せるかを決め直す
    if (box.parentElement) { const hd = box.parentElement; if (img.complete && img.naturalWidth) pixUpdate(hd); else img.addEventListener('load', () => pixUpdate(hd), { once: true }); }
    if (box.parentElement && box.parentElement.classList.contains('detail-img')) makeViewer(box.parentElement);
    markCopy(box, copy);
  }
  /* 控えを出しているときは、写真の外(写真の下の帯)にそう書く。写真の上には何も描かない */
  const COPY_NOTE = '元の写真が読めないため、このPCに覚えた控えを表示しています(画質が落ちます)';
  function markCopy(box, on) {
    box.classList.toggle('from-copy', !!on);
    if (on) box.title = COPY_NOTE; else if (box.title === COPY_NOTE) box.removeAttribute('title');
    const hd = box.parentElement;
    if (!hd) return;
    let bar = null;
    if (hd.classList.contains('mainimg')) bar = hd.closest('.shoot') && hd.closest('.shoot').querySelector('.main-bar');
    else if (hd.classList.contains('detail-img')) bar = hd.nextElementSibling && hd.nextElementSibling.classList.contains('pzbar') ? hd.nextElementSibling : null;
    if (!bar) return;
    let note = bar.querySelector('.copy-note');
    if (on && !note) { note = document.createElement('span'); note.className = 'copy-note'; note.textContent = '控えの写真(画質が落ちます)'; note.title = COPY_NOTE; bar.insertBefore(note, bar.firstChild); }
    if (!on && note) note.remove();
  }
  const GONE_HTML = '<div class="noimg gone">写真は元のフォルダから消されています<small>記録とアラートは残っています</small></div>';

  const WAY_NAME = { screen: '画面', sound: '音', desktop: 'パソコンの通知', mailDraft: 'メール(下書き)', webhook: '送信先URL' };
  function globalNotifyText() {
    const nt = CM.settings.notify;
    if (!nt.all.on) return '知らせない';
    const on = S.NOTIFY_WAYS.filter((k) => nt[k].on).map((k) => WAY_NAME[k]);
    return on.length ? on.join('・') : '方法が選ばれていない';
  }
  /* カメラの知らせ方の短い説明(設定タブの表に出す) */
  function notifyLabel(c) {
    if (c.notify.mode === 'off') return '知らせない';
    if (c.notify.mode === 'custom') {
      const on = S.NOTIFY_WAYS.filter((k) => c.notify.ways[k]).map((k) => WAY_NAME[k]);
      return 'このカメラだけ: ' + (on.length ? on.join('・') : 'なし');
    }
    return '一括(' + globalNotifyText() + ')';
  }

  /* 写真の上に重ねる層。写真は箱の中に縦横比を保って収まるので、層を写真の大きさに合わせる */
  function attachOverlay(box, img, rect, leds, changedIds) {
    const layer = document.createElement('div');
    layer.className = 'ovl';
    layer.innerHTML = overlayInner(rect, leds, changedIds);
    box.appendChild(layer);
    const fit = () => {
      const nw = img.naturalWidth, nh = img.naturalHeight;
      if (!nw || !nh) return;
      const br = box.clientWidth && box.clientHeight ? box.clientWidth / box.clientHeight : 16 / 9;
      const ir = nw / nh;
      if (ir < br) {
        const w = ir / br * 100;
        Object.assign(layer.style, { left: (100 - w) / 2 + '%', top: '0', width: w + '%', height: '100%' });
      } else {
        const h = br / ir * 100;
        Object.assign(layer.style, { left: '0', top: (100 - h) / 2 + '%', width: '100%', height: h + '%' });
      }
    };
    if (img.complete) fit();
    img.addEventListener('load', fit);
    window.addEventListener('resize', fit);
    return layer;
  }

  function pct(v) { return (Math.round(v * 10000) / 100) + '%'; }

  function overlayInner(rect, leds, changedIds) {
    let h = '';
    if (rect) h += '<div class="rect-box" style="left:' + pct(rect.x) + ';top:' + pct(rect.y) + ';width:' + pct(rect.w) + ';height:' + pct(rect.h) + '"></div>';
    (leds || []).forEach((l) => {
      const st = l.on == null ? 'unk' : l.on ? 'on' : 'off';
      const chg = changedIds && changedIds.indexOf(l.id) >= 0 ? ' chg' : '';
      const tip = l.name + (l.v != null ? ' 明るさ ' + l.v : '') + (l.on == null ? '' : l.on ? ' 点灯' : ' 消灯');
      h += '<div class="led-box ' + st + chg + (l.rect.y < 0.08 ? ' tag-below' : '') + '" data-lid="' + esc(l.id) + '" data-r="' + [l.rect.x, l.rect.y, l.rect.w, l.rect.h].join(',') + '" title="' + esc(tip) + '" style="left:' + pct(l.rect.x) + ';top:' + pct(l.rect.y) + ';width:' + pct(l.rect.w) + ';height:' + pct(l.rect.h) + '">' +
        '<span class="led-tag">' + esc(l.name) + (l.v != null ? ' ' + l.v : '') + '</span></div>';
    });
    return h;
  }

  /* カメラに置いた監視範囲(判定していない写真でも、枠の場所だけは見せる) */
  function camLeds(cam) {
    return (cam.leds || []).map((l) => ({ id: l.id, name: l.name, rect: l.rect, ev: l.ev, ct: l.ct, v: null, th: l.threshold, on: null }));
  }

  /* 写真の箱に付ける data-leds / data-changed */
  function ledAttr(leds, changes) {
    if (!leds || !leds.length) return '';
    return " data-leds='" + esc(JSON.stringify(leds)) + "'" +
      (changes && changes.length ? " data-changed='" + esc(JSON.stringify(changes.map((c) => c.id))) + "'" : '');
  }

  function ledChip(on) {
    return on == null ? '<span class="chip">-</span>' : '<span class="chip led-' + (on ? 'on' : 'off') + '">' + CM.ledStateName(on) + '</span>';
  }

  /* 監視範囲がないカメラ: 前回の1枚と今回の1枚を写真全体で比べた結果 */
  function wholeDiffPanel(cam, rec) {
    const ch = cam.alerts.change;
    const d = rec && rec.diffs ? rec.diffs.change : null;
    let body;
    if (!rec) body = '<div class="muted">まだ写真がありません</div>';
    else if (rec.result === 'fail') body = '<div class="muted">取得に失敗したので比べていません</div>';
    else if (d == null) body = '<div class="muted">前回の写真がないので比べていません(最初の1枚)</div>';
    else {
      const over = d >= ch.sens;
      body = '<div class="row"><span style="font-size:20px;font-weight:bold">' + d + '%</span><span class="muted">が変わりました(知らせる目安 ' + ch.sens + '% 以上)</span>' +
        '<span class="chip ' + (over ? 'led-on' : '') + '">' + (over ? '大きな変化' : '変化は小さい') + '</span></div>';
    }
    return '<div class="panel diff-panel"><h3>' + ICON.thumbsIco + '<span>前回の写真との比較' + (rec ? '<span class="muted sub">  ' + U.hm(new Date(rec.taken)) + ' の写真</span>' : '') + '</span></h3>' + body +
      '<div class="muted" style="margin-top:6px">監視範囲がないので、写真全体を前回の1枚と比べています。' + (ch.on ? '' : '(アラート「前回からの大きな変化」は外れているので、知らせません)') + '</div></div>';
  }

  /* 写真の横に出す、枠ごとの一覧 */
  /* 監視範囲の色(監視範囲の確認の画面の枠と同じ)。点灯は緑、消灯は灰色、測れていないときは橙 */
  const LED_COL = { on: '#30a46c', off: '#8b95a7', unk: '#f5a524' };
  function ledColor(v, th) { return v == null ? LED_COL.unk : v > th ? LED_COL.on : LED_COL.off; }
  /* 明るい所・暗い所の色分け。露出とコントラストを掛けた画素の明るさが、しきい値より上なら緑、以下なら濃い灰色で塗る。
   * pix: { w, h, lum: [画素ごとの明るさ] }。返すのは明るい画素の割合(0〜1)。判定は今までどおり範囲全体の平均で決める */
  const MAP_ON = [95, 211, 141], MAP_OFF = [34, 41, 56];
  function paintLightMap(cv, pix, ev, ct, th) {
    if (!cv || !pix || !pix.lum || !pix.lum.length) return null;
    const f = S.lightFn(ev, ct);
    cv.width = pix.w; cv.height = pix.h;
    let on = 0, img = null, c = null;
    try { c = cv.getContext('2d'); img = c && c.createImageData ? c.createImageData(pix.w, pix.h) : null; } catch (e) { img = null; }
    for (let i = 0; i < pix.lum.length; i++) {
      const b = f(pix.lum[i]) > th;
      if (b) on++;
      if (img) { const col = b ? MAP_ON : MAP_OFF, k = i * 4; img.data[k] = col[0]; img.data[k + 1] = col[1]; img.data[k + 2] = col[2]; img.data[k + 3] = 255; }
    }
    if (img) { try { c.putImageData(img, 0, 0); } catch (e) { /* 色分けは出せないが割合は出す */ } }
    return on / pix.lum.length;
  }
  function shareText(s) { return s == null ? '' : '明るい ' + Math.round(s * 100) + '%'; }
  /* 露出とコントラストのつまみ(縦に並べる)。pre は data-fe / data-led、i は行の番号。withNum なら数を入れる欄も出す */
  function lightCtl(pre, i, ev, ct, withNum) {
    const e = S.cleanEv(ev), c = S.cleanCt(ct);
    return '<div class="lt-row"><span class="lt-l">露出</span><input type="range" ' + pre + '-ev="' + i + '" value="' + e + '" min="' + S.LED_EV_MIN + '" max="' + S.LED_EV_MAX + '" step="0.1" aria-label="露出(段)">' +
      (withNum ? '<input type="number" ' + pre + '-evn="' + i + '" value="' + e + '" min="' + S.LED_EV_MIN + '" max="' + S.LED_EV_MAX + '" step="0.1" aria-label="露出(段)の数">' : '<span class="mono" ' + pre + '-evt="' + i + '">' + S.evText(e) + '</span>') + '</div>' +
      '<div class="lt-row"><span class="lt-l">コントラスト</span><input type="range" ' + pre + '-ct="' + i + '" value="' + c + '" min="' + S.LED_CT_MIN + '" max="' + S.LED_CT_MAX + '" step="0.1" aria-label="コントラスト(倍)">' +
      (withNum ? '<input type="number" ' + pre + '-ctn="' + i + '" value="' + c + '" min="' + S.LED_CT_MIN + '" max="' + S.LED_CT_MAX + '" step="0.1" aria-label="コントラスト(倍)の数">' : '<span class="mono" ' + pre + '-ctt="' + i + '">' + S.ctText(c) + '</span>') + '</div>';
  }

  /* 監視範囲の一覧。監視範囲の確認の画面と、定期撮影・見比べ・記録の詳しい画面・アラートで同じものを使う。
   * rows: [{ id, name, ev, v, th, on, chg(変化の元の状態, なければ undefined) }]
   * opts.edit: 確認の画面用(名前・露出・しきい値を変えられる。i は行の番号) */
  function areaTableHtml(rows, opts) {
    opts = opts || {};
    const ed = !!opts.edit;
    return '<table class="list ' + (ed ? 'fe-tbl' : 'area-tbl led-list') + '"><thead><tr><th>名前</th><th>' + (ed ? '露出・コントラスト' : '露出') + '</th><th>明るさ</th><th>しきい値</th>' + (ed ? '<th>アラーム</th>' : '') + '</tr></thead><tbody>' +
      rows.map((r, i) => {
        const on = r.on != null ? r.on : r.v == null ? null : r.v > r.th;
        const ev = ed
          ? '<td class="ev-cell">' + lightCtl('data-fe', i, r.ev, r.ct, false) + '</td>'
          : '<td class="mono">' + S.evText(r.ev) + (S.cleanCt(r.ct) !== 1 ? '<br><span class="muted">' + S.ctText(r.ct) + '</span>' : '') + '</td>';
        const name = ed ? '<input type="text" data-fe-name="' + i + '" value="' + esc(r.name) + '" maxlength="40" style="width:96px" aria-label="名前">'
          : '<span class="sw" style="border-color:' + ledColor(r.v, r.th) + '"></span>' + esc(r.name);
        const th = ed ? '<input type="number" data-fe-th="' + i + '" value="' + r.th + '" min="0" max="255" step="1" style="width:64px" aria-label="しきい値(0〜255)">' : (r.th != null ? r.th : '-');
        const chg = (r.chg !== undefined ? ' <span class="chg-note">' + (r.chg === null ? '違う' : CM.ledStateName(r.chg) + 'から変化') + '</span>' : '') +
          (!ed && r.blink ? ' <span class="chg-note blink-note">点滅中</span>' : '');
        return '<tr' + (ed ? ' data-fe-row="' + i + '"' + (i === opts.sel ? ' class="sel"' : '') + ' title="右クリックで消す・大きく出す"'
          : ' data-lid="' + esc(r.id) + '"' + (r.chg !== undefined || (opts.selLid && opts.selLid === r.id) ? ' class="' + (r.chg !== undefined ? 'chg' : '') + (opts.selLid && opts.selLid === r.id ? ' sel' : '') + '"' : '') + ' title=""押すと、写真のこの場所へ移動して大きく出します"') + '>' +
          '<td>' + name + '</td>' + ev + '<td' + (ed ? ' data-fe-v="' + i + '"' : '') + '>' + (r.v == null ? '-' : r.v) + ' ' + ledChip(on) + chg + '</td><td>' + th + '</td>' +
          (ed ? '<td>' + alertWaySelect('data-fe-way', i, r.alertOn) + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table>';
  }
  /* 監視範囲のアラーム(どの変わり方で出すか)を選ぶ欄。attr は data-fe-way / data-led-way */
  function alertWaySelect(attr, i, v) {
    const cur = S.cleanAlertOn(v);
    return '<select ' + attr + '="' + i + '" aria-label="アラームを出す変わり方" title="この監視範囲が、どう変わったらアラームを出すか(選んだもの以外はアラームにしません)。点滅は、直近の写真で点灯・消灯が何回も入れ替わった時です(枚数と回数は設定タブ)">' +
      S.LED_ALERT_WAYS.map((w) => '<option value="' + w.id + '"' + (w.id === cur ? ' selected' : '') + '>' + w.name + '</option>').join('') + '</select>';
  }
  /* 記録の監視範囲(leds)と変化(changes)を一覧にする。diffIds があれば、その範囲を「違う」として色を付ける(見比べ) */
  function ledListHtml(leds, changes, emptyText, diffIds) {
    if (!leds || !leds.length) return '<div class="muted">' + esc(emptyText || 'この写真では判定していません') + '</div>';
    const chg = {};
    (changes || []).forEach((c) => { chg[c.id] = c.from; });
    (diffIds || []).forEach((id) => { if (!(id in chg)) chg[id] = null; });
    return areaTableHtml(leds.map((l) => ({ id: l.id, name: l.name, ev: l.ev || 0, ct: l.ct, v: l.v, th: l.th, on: l.on, blink: !!l.blink, chg: l.id in chg ? chg[l.id] : undefined })), { selLid: diffIds ? null : ui.areaSelLid });
  }
  /* 写真の横に置く監視範囲の一覧(監視範囲の確認の画面の右側と同じ) */
  function areaSideHtml(leds, changes, diffIds, emptyText) {
    return '<div class="area-side"><div class="fe-count">監視範囲 ' + ((leds && leds.length) || 0) + ' 個</div>' + ledListHtml(leds, changes, emptyText, diffIds) + '</div>';
  }

  /* 一覧の行から、写真の上の同じ監視範囲を探す(定期撮影・見比べの列・詳しい画面・アラートの中で) */
  function areaScope(el) {
    return el.closest('.cmp-col, .modal, #alertDetail, .shoot') || document;
  }
  function areaBoxes(row) {
    const scope = row.closest('.compare') || areaScope(row); // 見比べは2枚とも
    return $$('.led-box', scope).filter((b) => b.dataset.lid === row.dataset.lid);
  }
  function areaGo(row) {
    const boxes = areaBoxes(row);
    if (!boxes.length) return false;
    boxes.forEach(zoomToArea);
    const tbl = row.closest('table');
    $$('tr.sel', tbl).forEach((x) => x.classList.remove('sel'));
    row.classList.add('sel');
    if (row.closest('.shoot')) ui.areaSelLid = row.dataset.lid; // 定期撮影で写真が替わっても、同じ場所を見続ける
    return true;
  }
  /* 監視範囲を大きく出す: 写真の箱の中で、その範囲が真ん中に来るように拡大する。
   * 枠の場所は画面の配置からではなく、監視範囲の位置(写真の中の割合)と写真の収まり方から計算する
   * (定期撮影では枠を見せないので、枠の配置に頼らない)。回した写真でも同じ場所へ行く */
  function zoomToArea(ledBox) {
    const holder = ledBox.closest('.mainimg, .detail-img');
    const pic = ledBox.closest('[data-file]');
    if (!holder || !pic) return;
    const r = (ledBox.dataset.r || '').split(',').map(Number);
    if (r.length !== 4 || r.some((v) => !isFinite(v))) return;
    const img = pic.querySelector('img');
    const w = holder.clientWidth || 1, h = holder.clientHeight || 1;
    const pw = pic.clientWidth || w, ph = pic.clientHeight || h;
    // 写真は箱の中に縦横比を保って収まる(余白は上下か左右)
    const nw = img && img.naturalWidth, nh = img && img.naturalHeight;
    let iw = pw, ih = ph, ix = 0, iy = 0;
    if (nw && nh) {
      const ir = nw / nh, br = pw / ph;
      if (ir < br) { iw = ph * ir; ix = (pw - iw) / 2; } else { ih = pw / ir; iy = (ph - ih) / 2; }
    }
    const ox = pic.offsetParent === holder ? pic.offsetLeft : 0, oy = pic.offsetParent === holder ? pic.offsetTop : 0;
    let cx = ox + ix + (r[0] + r[2] / 2) * iw, cy = oy + iy + (r[1] + r[3] / 2) * ih;
    let bw = Math.max(1, r[2] * iw), bh = Math.max(1, r[3] * ih);
    // 回しているときは、箱の真ん中で回した後の場所にする(zoomTransform と同じ回し方)
    const main = holder.classList.contains('mainimg');
    const deg = ((main ? ui.rot.deg : pzState(holder).deg) || 0) % 360;
    if (deg) {
      const k = deg % 180 ? Math.min(w / h, h / w) : 1;
      const a = deg * Math.PI / 180, dx = cx - w / 2, dy = cy - h / 2;
      cx = w / 2 + k * (dx * Math.cos(a) - dy * Math.sin(a));
      cy = h / 2 + k * (dx * Math.sin(a) + dy * Math.cos(a));
      if (deg % 180) { const t = bw; bw = bh; bh = t; }
      bw *= k; bh *= k;
    }
    const s = Math.min(ZOOM_MAX, Math.max(1, Math.min(w / (bw * 4), h / (bh * 4))));
    const z = { s: s, tx: w / 2 - cx * s, ty: h / 2 - cy * s };
    if (main) { Object.assign(ui.zoom, z); applyMainZoom(); ui.areaZoom = Object.assign({}, ui.zoom); }
    else { Object.assign(pzState(holder), z); pzApply(holder); }
    return z;
  }
  /* 選んだ監視範囲に合わせた拡大のまま(自分で動かしていない)なら、新しい写真でもその範囲へ合わせ直す */
  function keepAreaZoom(pic) {
    const lid = ui.areaSelLid;
    const az = ui.areaZoom;
    if (!lid || !az) return;
    const z = ui.zoom;
    if (Math.abs(z.s - az.s) > 1e-6 || Math.abs(z.tx - az.tx) > 0.5 || Math.abs(z.ty - az.ty) > 0.5) { ui.areaSelLid = null; ui.areaZoom = null; return; }
    const lb = $$('.led-box', pic).find((x) => x.dataset.lid === lid);
    if (!lb) return false;
    zoomToArea(lb);
    return true;
  }
  (function areaEvents() {
    const hl = (row, on) => areaBoxes(row).forEach((b) => b.classList.toggle('hl', on));
    document.addEventListener('mouseover', (e) => {
      const row = e.target.closest && e.target.closest('table.area-tbl tr[data-lid]');
      if (row) hl(row, true);
    });
    document.addEventListener('mouseout', (e) => {
      const row = e.target.closest && e.target.closest('table.area-tbl tr[data-lid]');
      if (row && !(e.relatedTarget && row.contains(e.relatedTarget))) hl(row, false);
    });
    document.addEventListener('click', (e) => {
      const row = e.target.closest && e.target.closest('table.area-tbl tr[data-lid]');
      if (row) areaGo(row);
    });
    document.addEventListener('contextmenu', (e) => {
      const row = e.target.closest && e.target.closest('table.area-tbl tr[data-lid]');
      if (!row) return;
      const boxes = areaBoxes(row);
      if (!boxes.length) return;
      e.preventDefault();
      e.stopPropagation();
      showCtx(e.clientX, e.clientY, [{ label: 'この場所へ移動', run: () => areaGo(row) },
        { label: '写真全体に戻す', run: () => { $$('tr.sel', row.closest('table')).forEach((x) => x.classList.remove('sel')); boxes.forEach((b) => { const hd = b.closest('.mainimg, .detail-img'); if (!hd) return; if (hd.classList.contains('mainimg')) { ui.zoom = { s: 1, tx: 0, ty: 0 }; applyMainZoom(); } else { Object.assign(pzState(hd), { s: 1, tx: 0, ty: 0 }); pzApply(hd); } }); } }]);
    }, true);
  })();

  /* ---------- 上の帯・注意の帯・左の列・タブ ---------- */
  const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function clockText(d) {
    return d.getFullYear() + '/' + U.pad(d.getMonth() + 1) + '/' + U.pad(d.getDate()) + ' (' + WEEK[d.getDay()] + ')  ' + U.hm(d);
  }
  function renderHeader() {
    // 名前に(…)があれば、その部分を写真の見本のように小さく出す。なければ「(定期撮影)」を添える
    const nm = String(CM.settings.appName || '');
    const mm = nm.match(/^(.*?)([(（].*[)）])\s*$/);
    if (mm && mm[1]) $('#appName').innerHTML = esc(mm[1]) + '<small class="brand-sub">' + esc(mm[2]) + '</small>';
    else $('#appName').textContent = nm;
    $('#appSub').classList.toggle('hidden', !!(mm && mm[1]));
    const ub = $('#userBadge');
    if (ub) ub.title = 'このPC: ' + (CM.pc || '(PC名はまだ設定していません)');
    document.title = titleText();
    const label = CM.backend ? '記録の保存先: ' + CM.backend.label : '記録の保存先: 未接続';
    $('#storeLabel').textContent = label;
    $('#storeLabel').title = label;
  }

  function renderBanners() {
    const out = [];
    if (root.CMDemo && root.CMDemo.active) {
      out.push('<div class="banner demo"><span class="demo-tag" title="デモで動いています。写真は作り物で、記録はページを閉じると消えます。">デモ</span>' + tickerHtml() + (root.CM_FORCE_DEMO ? '' : '<a class="btn" href="' + location.pathname + '">デモを終えて自分のフォルダで使う</a>') + '</div>');
    } else if (!ST.supported) {
      out.push('<div class="banner error">このブラウザではフォルダを読めません。Google Chrome か Microsoft Edge で開いてください。<a class="btn" href="?demo">デモで試す</a></div>');
    } else {
      if (CM.needRecordPermission || CM.needSourcePermission || CM.needSharedPermission || CM.needCamPermission()) {
        out.push('<div class="banner">ブラウザを開き直したので、フォルダの使用をもう一度許可してください。許可するまで写真の取得は止まっています。<button class="primary" data-act="reconnect">許可する</button></div>');
      } else if (!CM.setupDoneAt() && !CM.settings.cameras.length) {
        out.push('<div class="banner">まず、このPCの初期設定をしてください。PCの名前や記録の保存先などを、まとめて決めます。<button class="primary" data-act="setup">初期設定を始める</button><a class="btn" href="?demo">先にデモで試す</a></div>');
      } else if (!CM.setupDoneAt()) {
        out.push('<div class="banner">このPCの初期設定が終わっていません。PCごとに必要な準備(フォルダ作りや指定など)をまとめて行えます。<button class="primary" data-act="setup">初期設定を開く</button></div>');
      }
      const noDir = CM.settings.cameras.filter((c) => !CM.camHasFolder(c));
      if (noDir.length && CM.backend) {
        out.push('<div class="banner notice lag" data-notice="camdir"><span class="grow">このPCでは、写真のフォルダをまだ選んでいないカメラがあります(' + noDir.slice(0, 5).map((c) => esc(c.no + ' ' + c.name + (c.path ? ' ' + c.path : ''))).join('、') + (noDir.length > 5 ? ' ほか' + (noDir.length - 5) + '台' : '') + ')。設定のパスのフォルダをこのPCで一度選ぶまで、そのカメラは取得しません。</span><button class="primary" data-act="setup">フォルダを選ぶ</button></div>');
      }
      if (tickerCount() > 0 && CM.alerts.length) out.push('<div class="banner ticker-b">' + tickerHtml() + '</div>');
    }
    out.push(...noticeHtml());
    $('#banners').innerHTML = out.join('');
    tickRender();
  }

  /* ---- さかのぼって調べたこと、確認が遅れたことのお知らせ ---- */
  function durText(ms) {
    const m = Math.round(ms / 60000);
    if (m < 1) return Math.round(ms / 1000) + '秒';
    if (m < 60) return m + '分';
    return Math.floor(m / 60) + '時間' + (m % 60 ? (m % 60) + '分' : '');
  }
  function noticeHtml() {
    const out = [];
    // カメラを追加したときの取り込み(進み具合)
    for (const id of Object.keys(CM.importing || {})) {
      const p = CM.importing[id];
      const pct = p.total ? Math.floor(p.done * 100 / p.total) : 0;
      out.push('<div class="banner notice" data-notice="import-run"><span class="grow"><b>' + esc(p.name) + ': フォルダの写真を取り込み中 ' + p.done + '/' + p.total + '</b>' +
        '(古い順に記録しています。終わるまで、このページを開いたままにしてください。)</span>' +
        '<progress max="' + p.total + '" value="' + p.done + '" title="' + pct + '%"></progress></div>');
    }
    for (const id of Object.keys(CM.reloading || {})) {
      const p = CM.reloading[id];
      out.push('<div class="banner notice" data-notice="reload-run"><span class="grow"><b>' + esc(p.name) + ': フォルダの写真を全部取得し直しています ' + p.done + '/' + p.total + '</b>' +
        '(終わったら、続けて全部の記録を検査し直します。このページを開いたままにしてください。)</span>' +
        '<progress max="' + p.total + '" value="' + p.done + '"></progress></div>');
    }
    for (const id of Object.keys(CM.rechecking || {})) {
      const p = CM.rechecking[id];
      out.push('<div class="banner notice" data-notice="recheck-run"><span class="grow"><b>' + esc(p.name) + ': 今の監視範囲で記録を検査し直しています ' + p.done + '/' + p.total + '</b>' +
        '(古い順に測り直しています。終わるまで、このページを開いたままにしてください。)</span>' +
        '<progress max="' + p.total + '" value="' + p.done + '"></progress></div>');
    }
    for (const nt of CM.notices || []) {
      if (nt.kind === 'recheck') {
        const rl = nt.reload;
        out.push('<div class="banner notice" data-notice="' + esc(nt.id) + '"><span class="grow">' +
          (rl ? esc(nt.name) + 'のフォルダの写真 ' + rl.photos + ' 枚を取得し直しました。記録のなかった写真 ' + rl.added + ' 枚を足しました。' +
            (rl.merged ? '同じ写真の記録が重なっていた ' + rl.merged + ' 件を1件にまとめました。' : '同じ写真の記録の重なりはありませんでした。') +
            (rl.fixed ? '更新日時が変わっていた写真 ' + rl.fixed + ' 枚の記録を直しました。' : '') : '') +
          esc(nt.name) + 'の記録 ' + nt.count + ' 件を' +
          (nt.leds ? '、今の監視範囲で検査し直しました。点灯・消灯が変わった記録は ' + nt.changed + ' 件です。' : '検査し直しました。監視範囲がないので、点灯・消灯の結果を外しました。') +
          (nt.missing ? '写真が元のフォルダにない記録 ' + nt.missing + ' 件は飛ばしました。' : '') +
          (nt.made ? '点灯・消灯が変わった記録のうち、アラートがまだなかった ' + nt.made + ' 件をアラートタブに入れました(通知は出していません)。' : '') +
          '前からあるアラートと対応の記録は変えていません。</span>' +
          (nt.made ? '<button data-alert-all="' + esc(nt.cameraId) + '">アラートタブで見る</button>' : '') +
          '<button data-act="notice-close" data-nt="' + esc(nt.id) + '">閉じる</button></div>');
        continue;
      }
      if (nt.kind === 'import') {
        out.push('<div class="banner notice" data-notice="' + esc(nt.id) + '"><span class="grow">' + esc(nt.name) + 'のフォルダにあった写真 ' + nt.count + ' 枚を、古い順に記録しました' +
          (nt.from ? '(' + U.fmtDateTime(nt.from) + '〜' + U.fmtDateTime(nt.to) + ')' : '') + '。' +
          (nt.alerts ? '<b>アラートの条件に当たった写真が ' + nt.alerts + ' 枚ありました。</b>' +
            (nt.made != null ? 'アラートタブに ' + nt.made + ' 件入れました(前からある写真なので、通知は出していません)。' : '前からある写真なので、アラートは作らず知らせていません(撮影記録で見られます)。') : 'アラートの条件に当たった写真はありませんでした。') +
          (nt.leds === 0 ? '<b>監視範囲がまだないので、点灯・消灯は調べていません。</b>カメラの編集で監視範囲を描いて保存すると、これまでの記録を検査し直せます。' : '') + '</span>' +
          (nt.made ? '<button data-alert-all="' + esc(nt.cameraId) + '">アラートタブで見る</button>' : '') +
          '<button data-act="notice-close" data-nt="' + esc(nt.id) + '">閉じる</button></div>');
        continue;
      }
      if (nt.kind !== 'catchup') continue;
      const head = nt.why === 'late' ? '確認が遅れていた間の写真' : '閉じていた間に増えた写真';
      const per = nt.cams.map((c) => esc(c.name) + ' ' + c.checked + '枚').join('、');
      const from = Math.min(...nt.cams.map((c) => c.from)), to = Math.max(...nt.cams.map((c) => c.to));
      const al = nt.alerts.length;
      out.push('<div class="banner notice" data-notice="' + esc(nt.id) + '"><span class="grow">' + head + ' ' + nt.checked + '枚をさかのぼって調べました(' + per + '、' + U.fmtDateTime(from) + '〜' + U.hm(new Date(to)) + ')。' +
        (al ? '<b>アラートが ' + al + ' 件ありました。</b>' : 'アラートはありませんでした。') +
        (nt.skipped ? 'ほかに古い写真が ' + nt.skipped + ' 枚ありましたが、多すぎるため調べていません(設定の「さかのぼって調べる最大枚数」で変えられます)。' : '') + '</span>' +
        (al ? '<button class="primary" data-act="notice-alerts" data-nt="' + esc(nt.id) + '">アラートを見る</button>' : '') +
        '<button data-act="notice-close" data-nt="' + esc(nt.id) + '">閉じる</button></div>');
    }
    if (!CM.sharedRoot && !(root.CMDemo && root.CMDemo.active)) {
      out.push('<div class="banner notice lag" data-notice="tool"><span class="grow"><b>設定ファイルの置き場所(このHTMLがあるフォルダ)がまだ選ばれていません。</b>' +
        (CM.legacy ? '前の版でこのPCに置いていた設定を表示しています。選ぶと、この設定で設定ファイルを作ります。' : '選ぶまで、設定は保存されません(このページを閉じると消えます)。') +
        '</span><button class="primary" data-act="shared-choose">このHTMLがあるフォルダを選ぶ</button></div>');
    }
    if (CM.sharedRoot && !CM.needSharedPermission) {
      const sh = CM.shared;
      if (sh.writeError) {
        out.push('<div class="banner notice lag" data-notice="shared-write"><span class="grow"><b>設定ファイルに書けませんでした。</b>' + esc(sh.writeError) + ' 変えた設定は、まだ設定ファイルに入っていません(このページを閉じると消えます)。</span>' +
          '<button class="primary" data-act="shared-retry">許可して書き直す</button><button data-act="shared-export">設定を書き出す</button></div>');
      } else if (sh.conflict) {
        out.push('<div class="banner notice lag" data-notice="shared-conflict"><span class="grow"><b>設定ファイルは、ほかのPCで先に書き換えられていました。</b>消してしまわないように、このPCの変更はまだ設定ファイルに書いていません。</span>' +
          '<button data-act="shared-revert">設定ファイルに合わせる</button><button data-act="shared-write">このPCの設定で上書きする</button></div>');
      }
      if (sh.status === 'missing') {
        out.push('<div class="banner notice lag" data-notice="shared"><span class="grow">ツールのフォルダ「' + esc(CM.sharedRoot.name) + '」に設定ファイル(' + CM.SHARED_FILE + ')がありません。今の画面の設定で作ってください。作るまで、設定の変更は保存されません。</span><button class="primary" data-act="shared-create">今の設定で作る</button><button data-act="shared-reload">読み直す</button></div>');
      } else if (sh.status === 'error') {
        out.push('<div class="banner notice lag" data-notice="shared"><span class="grow">設定ファイルを読めませんでした(' + esc(sh.error || '') + ')。読めるまで、設定の変更は保存されません。ファイルを直すか、ほかのPCで書き直してから「読み直す」を押してください。</span><button data-act="shared-reload">読み直す</button></div>');
      } else if (CM.sharedDiffers() && !sh.writeError && !sh.conflict) {
        const key = JSON.stringify(CM.settings).length + ':' + (sh.fileTime || 0);
        if (ui.diffHidden !== key) {
          out.push('<div class="banner notice lag" data-notice="shared"><span class="grow"><b>画面の設定は、設定ファイルと違います。</b>まだ保存されていない変更です。全員に反映するには、設定ファイルに書き込んでください(書き込めないときは、設定を書き出してツールのフォルダの ' + CM.SHARED_FILE + ' と差し替えます)。設定ファイルが変わると、ほかのPCの設定もそれに合わせます。</span>' +
            '<button class="primary" data-act="shared-write">設定ファイルに書き込む</button><button data-act="shared-export">設定を書き出す</button><button data-act="shared-revert">設定ファイルの内容に戻す</button><button data-act="shared-hide" data-key="' + esc(key) + '">閉じる</button></div>');
        }
      }
    }
    if (CM.lag) {
      out.push('<div class="banner notice lag" data-notice="lag"><span class="grow"><b>確認が予定より最大 ' + durText(CM.lag.maxMs) + ' 遅れました。</b>' +
        'この画面が裏にあった、ほかのウィンドウに隠れていた、またはPCがスリープしていた可能性があります。遅れた間の写真はさかのぼって調べます。' +
        '間隔どおりに動かすには、この画面を前に出したままにしてください。</span><button data-act="notice-close" data-nt="lag">閉じる</button></div>');
    }
    return out;
  }
  ui.durText = durText;

  /* タブが裏にあるときは、タブの見出しで知らせる(ブラウザが確認の回数を減らすことがあるため) */
  function titleText() {
    return (document.hidden ? '【裏で動作中・確認が遅れることがあります】' : '') + CM.settings.appName;
  }
  document.addEventListener('visibilitychange', () => { document.title = titleText(); if (!document.hidden) renderBanners(); });

  /* ---- 上の帯: 最新のアラートを1件ずつ、数秒ごとに替えて出す(終わったら最初に戻る) ---- */
  const tick = { i: 0, timer: null, shownId: null };
  function tickerCount() { return Math.max(0, Math.floor(Number(CM.settings.numbers.tickerCount) || 0)); }
  function tickerItems() {
    const n = tickerCount();
    if (!n) return [];
    return CM.alerts.filter((a) => !a.test).slice().sort((a, b) => b.at - a.at).slice(0, n);
  }
  function tickerHtml() {
    if (!tickerCount()) return '<span class="ticker grow"></span>';
    return '<div class="ticker grow" id="alertTicker" aria-live="polite"></div>';
  }
  function tickRender() {
    const box = $('#alertTicker');
    if (!box) return;
    const items = tickerItems();
    if (!items.length) { box.innerHTML = '<span class="muted">アラートはまだありません</span>'; tick.shownId = null; return; }
    if (tick.i >= items.length) tick.i = 0;
    const a = items[tick.i];
    const st = CM.settings.stages.find((s) => s.id === a.stageId);
    const same = tick.shownId === a.id;
    box.innerHTML = '<button class="tick-item' + (same ? '' : ' fade') + '" data-tick-alert="' + esc(a.id) + '" title="押すとこのアラートを開きます">' +
      '<span class="tick-n">最新のアラート ' + (tick.i + 1) + '/' + items.length + '</span>' +
      '<span class="tick-at">' + U.fmtDateTime(a.at) + '</span>' +
      '<span class="tick-msg">' + esc(CM.alertMessage(a)) + '</span>' +
      (st ? stageChip(st.id) : '') + '</button>';
    tick.shownId = a.id;
  }
  function tickNext() {
    clearTimeout(tick.timer);
    const sec = Math.max(1, Number(CM.settings.numbers.tickerSec) || 5);
    tick.timer = setTimeout(() => {
      const items = tickerItems();
      if (items.length) tick.i = (tick.i + 1) % items.length;
      tickRender();
      tickNext();
    }, sec * 1000);
  }
  ui.tickNext = () => { tickRender(); tickNext(); };
  ui.tickState = tick;
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('[data-tick-alert]') : null;
    if (!b) return;
    ui.alertSel = b.dataset.tickAlert;
    ui.alertFilter.stage = ''; ui.alertFilter.cam = ''; ui.alertFilter.area = ''; ui.alertFilter.type = ''; ui.alertFilter.from = ''; ui.alertFilter.to = ''; ui.alertFilter.auto = false;
    setTab('alert', true);
  });
  setTimeout(tickNext, 0);
  /* 「期間を外して見る」「アラートタブで見る」: 期間などの絞り込みを外してアラートタブを出す(値はカメラの番号、または period) */
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('[data-alert-all]') : null;
    if (!b) return;
    const f = ui.alertFilter;
    f.from = ''; f.to = ''; f.auto = false;
    if (b.dataset.alertAll !== 'period') { f.stage = ''; f.area = ''; f.type = ''; f.cam = CM.camera(b.dataset.alertAll) ? b.dataset.alertAll : ''; }
    if (ui.tab === 'alert') render(); else setTab('alert');
  });

  function renderSide() {
    const cams = sortedCams();
    $('#camCount').textContent = '(' + cams.length + ')';
    const f = ui.filter.trim().toLowerCase();
    const shown = cams.filter((c) => !f || (c.name + ' ' + c.no).toLowerCase().indexOf(f) >= 0);
    const groups = CM.settings.areas.map((a) => ({ area: a, cams: shown.filter((c) => c.areaId === a.id) }));
    const orphan = shown.filter((c) => !CM.area(c.areaId));
    if (orphan.length) groups.push({ area: { id: '', name: 'エリアなし' }, cams: orphan });
    // エリアの選択(選んでいるカメラのエリアを出す)
    const sel = $('#areaSel');
    if (sel) {
      const cur = CM.camera(ui.camId);
      const curArea = cur ? (CM.area(cur.areaId) ? cur.areaId : '') : '';
      sel.innerHTML = '<option value="*">すべてのエリア</option>' + groups.filter((g) => g.area.id || g.cams.length).map((g) => '<option value="' + esc(g.area.id) + '">' + esc(g.area.name) + '</option>').join('');
      sel.value = cur ? curArea : '*';
      if (sel.selectedIndex < 0) sel.value = '*';
    }
    let html = '';
    if (!cams.length) {
      html = '<div class="noimg">カメラがまだありません。<br>設定タブの「＋ カメラを追加」から登録します。</div>';
    }
    for (const g of groups) {
      if (!g.cams.length && f) continue;
      const closed = ui.closedAreas.has(g.area.id);
      html += '<div class="area-head" tabindex="0" role="button" data-area="' + esc(g.area.id) + '">' + (closed ? ICON.caretR : ICON.caretD) + ICON.fold + '<span class="an">' + esc(g.area.name) + ' (' + g.cams.length + ')</span></div>';
      if (closed) continue;
      for (const c of g.cams) {
        const st = CM.cameraState(c);
        const on = c.id === ui.camId;
        html += '<div tabindex="0" role="button" class="cam-item' + (on ? ' sel' : '') + '" data-cam="' + c.id + '" title="' + esc(stateText(st)) + '(右クリックで編集・今すぐ取得・一時停止・削除)">' +
          (on ? ICON.camSel : ICON.cam) + '<span class="no">' + c.no + '</span><span class="name">' + esc(c.name) + '</span>' +
          (st === 'ok' || st === 'none' ? '' : '<span class="dot ' + st + '" title="' + esc(stateText(st)) + '"></span>') + '</div>';
      }
    }
    $('#camList').innerHTML = html;
  }

  function renderTabs() {
    $$('.tab').forEach((t) => t.classList.toggle('sel', t.dataset.tab === ui.tab));
    const n = CM.openAlertCount();
    const b = $('#alertBadge');
    b.textContent = n > 99 ? '99+' : String(n);
    b.classList.toggle('hidden', n === 0);
  }

  /* ---------- 定期撮影タブ ---------- */
  async function renderShoot(view) {
    const cam = selectedCam();
    if (!cam) { view.innerHTML = firstSteps(); return; }
    await CM.loadDay(ui.day);
    const all = CM.recordsFor(cam.id, ui.day).slice().sort((a, b) => b.taken - a.taken);
    // 取得失敗は写真がないので、時系列の枠や大きな写真には出さない(タイムラインの目盛り・撮影状況・アラートには残る)
    const recs = all.filter((r) => r.result !== 'fail');
    // いちばん新しい写真を見ていたときは、新しい写真が増えたらそれに替える(古い写真を選んでいるときはそのまま)
    const following = !ui.recId || (ui.recLatestId === ui.recId && ui.recLatestCam === cam.id && ui.recLatestDay === ui.day);
    let rec = (following ? recs[0] : recs.find((r) => r.id === ui.recId)) || recs[0] || null;
    if (rec) ui.recId = rec.id;
    if (!rec || ui.rot.rec !== rec.id) ui.rot = { deg: 0, rec: rec ? rec.id : null };
    ui.recLatestId = recs[0] ? recs[0].id : null; ui.recLatestCam = cam.id; ui.recLatestDay = ui.day;
    const idx = rec ? recs.indexOf(rec) : -1;
    const st = CM.cameraState(cam);
    const n = CM.settings.numbers;
    const isToday = ui.day === U.ymd(new Date());

    // 時系列(サムネイル)
    const thinned = U.thinRecords(recs, ui.thumbInterval);
    const per = Math.max(1, n.thumbs);
    const pages = Math.max(1, Math.ceil(thinned.length / per));
    if (ui.thumbPage >= pages) ui.thumbPage = pages - 1;
    const pageItems = thinned.slice(ui.thumbPage * per, ui.thumbPage * per + per);
    const intervals = S.listNumbers(n.thumbIntervals, [0]);

    const mainBox = !rec ? '<div class="noimg">' + (all.length ? 'この日は写真を取得できていません(取得失敗 ' + all.length + '回)' : isToday ? 'この日はまだ写真を取得していません。<br>下の撮影状況の「今すぐ取得」で1枚読み込めます。' : 'この日の記録はありません') + '</div>'
      : rec.result === 'fail' ? '<div class="noimg">撮影失敗<br><span class="muted">' + esc(CM.failText(rec)) + '</span></div>'
        : '<div class="noimg" data-cam="' + cam.id + '" data-file="' + esc(rec.file) + '" data-nodraw="1"' + ledAttr(rec.leds && rec.leds.length ? rec.leds : camLeds(cam), rec.ledChanges) + '>読み込み中…</div>';

    let thumbs = '';
    pageItems.forEach((r) => {
      const latest = r === thinned[0] && isToday;
      const sel = r.id === ui.recId ? ' sel' : '';
      const label = '<span class="t">' + U.hm(new Date(r.taken)) + (latest ? ' (最新)' : '') + '</span>';
      if (r.result === 'fail') {
        thumbs += '<div class="thumb failbox' + sel + '" data-rec="' + r.id + '"><div class="tbox"><div class="noimg">撮影失敗</div></div>' + label + '</div>';
      } else {
        thumbs += '<div class="thumb' + sel + '" data-rec="' + r.id + '" title="' + esc(r.file) + '"><div class="tbox"><div class="noimg" data-cam="' + cam.id + '" data-file="' + esc(r.file) + '"></div>' +
          (r.result === 'alert' ? '<span class="r" title="アラートあり">' + ICON.alertMark + '</span>' : '') + '</div>' + label + '</div>';
      }
    });
    if (!pageItems.length) thumbs = '<div class="noimg" style="grid-column:1/-1">表示できる写真がありません</div>';
    // 枚数が少なくても時系列の高さを変えない(下の撮影タイムラインの位置がずれないように、空の枠で埋める)
    const filled = pageItems.length || Math.min(per, 3);
    for (let i = filled; i < per; i++) thumbs += '<div class="thumb blank" aria-hidden="true"></div>';

    // 最近のアラート
    const recent = CM.alerts.filter((a) => a.cameraId === cam.id).slice(0, n.recentAlerts);
    const recentHtml = recent.length
      ? '<table class="list alerts-t"><thead><tr><th>発生時刻</th><th>内容</th><th>状態</th><th></th></tr></thead><tbody>' +
        recent.map((a) => '<tr class="alert-mini"><td class="when">' + ymdHm(a.at) + '</td><td>' + esc(CM.typeName(a.type)) + '</td><td>' + stageChip(a.stageId, true) + '</td>' +
          '<td class="act"><button class="small" data-alert="' + a.id + '" title="アラートタブで開く">詳細</button></td></tr>').join('') + '</tbody></table>'
      : '<div class="muted empty">このカメラのアラートはありません</div>';

    const next = CM.nextDue(cam);
    const last = CM.runtime(cam.id).last;
    const lastAt = last ? (last.checked || last.taken) : null;
    const left = next ? Math.max(0, Math.ceil((next - Date.now()) / 60000)) : null;
    // 撮影状況の表。監視範囲がないカメラは、前回の写真との差もここに出す
    const statusRows =
      '<tr><th>撮影間隔</th><td>' + cam.interval + '分</td></tr>' +
      '<tr><th>次回撮影</th><td>' + (next ? U.hm(new Date(next)) + '(あと' + left + '分)' : '一時停止中') + '</td></tr>' +
      '<tr><th>保存先</th><td title="' + esc(CM.backend ? CM.backend.label : '') + '">' + esc(CM.backend ? CM.backend.label : '未接続') + '</td></tr>';
    view.innerHTML =
      '<div class="shoot">' +
      '<div class="band shoot-head" data-cam="' + cam.id + '" title="右クリックで編集・今すぐ取得・一時停止"><span class="cam-ico">' + ICON.video + '</span><span class="cam-title" title="フォルダ: ' + esc(CM.camFolderLabel(cam) || 'このPCでは未選択') + '">' + cam.no + ' ' + esc(cam.name) + '</span>' +
      '<span class="grow"></span>' + chip(st) +
      '<span class="hd-meta">定期撮影:' + cam.interval + '分間隔</span>' +
      '<span class="hd-meta">最終撮影:' + (lastAt ? ymdHm(lastAt) : '-') + '</span></div>' +
      '<div class="shoot-top">' +
      // 大きな写真の上には、写真と監視範囲の枠だけを出す(名前・明るさは枠にマウスを乗せると出る)。日時や操作は写真の下の帯に置く
      '<div class="main-col"><div class="main-row"><div class="mainimg">' + mainBox + '</div>' +
      (cam.leds && cam.leds.length ? areaSideHtml(rec && rec.result !== 'fail' && rec.leds && rec.leds.length ? rec.leds : rec && rec.result !== 'fail' ? camLeds(cam).map((l) => Object.assign(l, { ev: (cam.leds.find((x) => x.id === l.id) || {}).ev })) : [], rec ? rec.ledChanges : null, null, rec ? 'この写真では判定していません' : '写真がありません')
        : '<div class="area-side"><div class="fe-count">監視範囲 0 個</div><div class="muted">このカメラには監視範囲がありません。カメラの編集(監視範囲の確認)で描けます。</div></div>') +
      '</div>' +
      '<div class="main-bar">' +
      (rec ? '<span class="stamp" data-recinfo="' + rec.id + '" title="クリックでこの写真の詳しい結果(監視範囲・前回との差)を開く  ' + esc(rec.file || '') + '">' + ymdHm(rec.taken) + '</span>' : '') +
      '<button class="icon nav l" data-step="-1" title="1つ新しい写真(←キー)"' + (idx <= 0 ? ' disabled' : '') + '>' + ICON.left + '</button>' +
      '<button class="icon nav r" data-step="1" title="1つ古い写真(→キー)"' + (idx < 0 || idx >= recs.length - 1 ? ' disabled' : '') + '>' + ICON.right + '</button>' +
      (rec && rec.result !== 'fail' ? '<div class="mz" title="写真の上でマウスのホイール: 拡大・縮小 / ドラッグ: 動かす / ダブルクリック: 元の大きさ">' +
        '<button data-mz="rl" title="左に90°回す(この写真を見ている間だけ)">⟲</button><button data-mz="rr" title="右に90°回す(この写真を見ている間だけ)">⟳</button><span class="mz-sep"></span>' +
        '<button data-mz="out" title="縮小">−</button><span class="mz-v">100%</span><button data-mz="in" title="拡大">+</button><button data-mz="reset" title="写真全体を出す(向きも元に戻す)">全体</button></div>' : '') +
      '<span class="grow"></span>' +
      '<div class="bar-acts">' +
      '<button class="small" id="captureNow"' + (CM.camReady(cam) ? '' : ' disabled title="このPCで、このカメラの写真のフォルダを選んでください(編集から)"') + '>' + ICON.refresh + ' 今すぐ取得</button>' +
      '<button class="small" id="togglePause">' + (cam.enabled ? ICON.pause + ' 一時停止' : ICON.play + ' 再開') + '</button>' +
      '<button class="small" id="editCam">編集</button></div>' +
      '</div></div>' +
      '<div class="panel thumbs-panel">' +
      '<div class="thumbs-head" title="この日 ' + thinned.length + '枚">' + ICON.thumbsIco + '<b>時系列(定期撮影)</b><span class="grow"></span>' +
      '<label>表示間隔<select id="thumbInterval">' + intervals.map((v) => '<option value="' + v + '"' + (v === ui.thumbInterval ? ' selected' : '') + '>' + (v === 0 ? 'すべて' : v >= 60 && v % 60 === 0 ? (v / 60) + '時間' : v + '分') + '</option>').join('') + '</select></label></div>' +
      '<div class="thumbs-wrap">' +
      '<button class="tp l" data-tp="-1" title="新しい方へ"' + (ui.thumbPage === 0 ? ' disabled' : '') + '>' + ICON.left + '</button>' +
      '<div class="thumbs">' + thumbs + '</div>' +
      '<button class="tp r" data-tp="1" title="古い方へ"' + (ui.thumbPage >= pages - 1 ? ' disabled' : '') + '>' + ICON.right + '</button></div>' +
      '<div class="pager-dots">' + Array.from({ length: Math.min(pages, 12) }, (_, i) => '<span class="' + (i === ui.thumbPage ? 'on' : '') + '"></span>').join('') + '</div>' +
      '</div></div>' +
      '<div class="shoot-mid">' +
      '<div class="panel info-panel"><h3>' + ICON.cal + '<span>撮影状況</span></h3>' +
      '<table class="kv kvt">' + statusRows + '</table></div>' +
      '<div class="panel alerts-panel"><h3>' + ICON.bell + '<span>最近のアラート(このカメラ)</span></h3>' + recentHtml + '</div>' +
      '</div>' +
      timelineHtml(all, isToday) +
      '</div>';
    hydrate(view);
    applyMainZoom();
  }

  /* ---------- 定期撮影の大きな写真の拡大・縮小 ----------
     写真と監視範囲の枠を入れた箱ごと動かすので、拡大しても枠はずれない */
  const ZOOM_MAX = 40;
  function mainZoomBox() {
    const box = document.querySelector('.shoot .mainimg');
    const inner = box && box.querySelector(':scope > [data-file]');
    return inner ? { box, inner } : null;
  }
  function clampZoom(z, w, h) {
    z.s = Math.min(ZOOM_MAX, Math.max(1, z.s));
    z.tx = Math.min(0, Math.max(w * (1 - z.s), z.tx));
    z.ty = Math.min(0, Math.max(h * (1 - z.s), z.ty));
    if (z.s === 1) { z.tx = 0; z.ty = 0; }
    return z;
  }
  function applyMainZoom() {
    const m = mainZoomBox();
    const z = ui.zoom;
    if (!m) return;
    clampZoom(z, m.box.clientWidth, m.box.clientHeight);
    m.inner.style.transformOrigin = '0 0';
    const deg = ui.rot.deg || 0;
    m.inner.style.transform = zoomTransform(z, deg, m.box.clientWidth, m.box.clientHeight);
    m.box.classList.toggle('rotated', !!deg);
    m.box.classList.toggle('zoomed', z.s > 1);
    setPixelated(m.box, z.s, deg);
    const v = document.querySelector('.shoot .mz-v');
    if (v) v.textContent = Math.round(z.s * 100) + '%';
  }
  /* 写真の1画素が画面で2画素以上に広がるときは、ぼかさずに画素のまま見せる */
  function setPixelated(box, s, deg) {
    const img = box && box.querySelector(':scope > [data-file] img');
    const nw = img && img.naturalWidth, nh = img && img.naturalHeight;
    const w = box ? box.clientWidth : 0, h = box ? box.clientHeight : 0;
    let on = false;
    if (nw && nh && w && h) {
      const k = (deg || 0) % 180 ? Math.min(w / h, h / w) : 1;
      on = Math.min(w / nw, h / nh) * (s || 1) * k * (window.devicePixelRatio || 1) >= 2;
    }
    if (box) box.classList.toggle('pxl', on);
  }
  function pixUpdate(holder) {
    if (!holder) return;
    if (holder.classList.contains('mainimg')) setPixelated(holder, ui.zoom.s, ui.rot.deg);
    else if (holder.classList.contains('detail-img')) { const z = pzState(holder); setPixelated(holder, z.s, z.deg); }
  }
  ui.pixUpdate = pixUpdate;
  function zoomTransform(z, deg, w, h) {
    let t = z.s === 1 ? '' : 'translate(' + z.tx + 'px,' + z.ty + 'px) scale(' + z.s + ')';
    if (deg) {
      // 箱の真ん中で回し、横倒しのときは箱に収まるよう縮める(監視範囲の枠も一緒に回る)
      const k = deg % 180 && w && h ? Math.min(w / h, h / w) : 1;
      t += (t ? ' ' : '') + 'translate(' + w / 2 + 'px,' + h / 2 + 'px) rotate(' + deg + 'deg) scale(' + k + ') translate(' + (-w / 2) + 'px,' + (-h / 2) + 'px)';
    }
    return t;
  }
  /* (px, py) は箱の中の位置。そこを動かさずに倍率を変える */
  function zoomMainAt(px, py, s) {
    const z = ui.zoom;
    const ns = Math.min(ZOOM_MAX, Math.max(1, s));
    z.tx = px - (px - z.tx) * ns / z.s;
    z.ty = py - (py - z.ty) * ns / z.s;
    z.s = ns;
    applyMainZoom();
  }
  function zoomMainCenter(f) {
    const m = mainZoomBox();
    if (!m) return;
    zoomMainAt(m.box.clientWidth / 2, m.box.clientHeight / 2, ui.zoom.s * f);
  }
  ui.zoomMainAt = zoomMainAt;

  /* ---------- どこでも同じ写真の見方(アラート・記録の詳しい画面・見比べ) ----------
     .detail-img の写真に、定期撮影と同じ拡大・縮小(最大40倍)・移動・回転を付ける。
     写真の下に操作の帯を出す。data-pzlink が同じ箱どうしは、拡大・位置・向きをいっしょに動かす(見比べ用) */
  const PZ_GROUPS = {};
  function pzState(box) {
    const g = box.dataset.pzlink;
    if (g) return PZ_GROUPS[g] || (PZ_GROUPS[g] = { s: 1, tx: 0, ty: 0, deg: 0 });
    return box._pz || (box._pz = { s: 1, tx: 0, ty: 0, deg: 0 });
  }
  function pzBoxes(box) {
    const g = box.dataset.pzlink;
    return g ? $$('.detail-img.pz').filter((b) => b.dataset.pzlink === g) : [box];
  }
  function pzApply(box) {
    const z = pzState(box);
    pzBoxes(box).forEach((b) => {
      const inner = b.querySelector(':scope > [data-file]');
      if (!inner) return;
      const w = b.clientWidth, h = b.clientHeight;
      clampZoom(z, w, h);
      inner.style.transformOrigin = '0 0';
      inner.style.transform = zoomTransform(z, z.deg, w, h);
      b.classList.toggle('zoomed', z.s > 1);
      b.classList.toggle('rotated', !!z.deg);
      setPixelated(b, z.s, z.deg);
      const bar = b.nextElementSibling;
      const v = bar && bar.classList.contains('pzbar') ? bar.querySelector('.mz-v') : null;
      if (v) v.textContent = Math.round(z.s * 100) + '%';
    });
  }
  function pzZoomAt(box, px, py, s) {
    const z = pzState(box);
    const ns = Math.min(ZOOM_MAX, Math.max(1, s));
    z.tx = px - (px - z.tx) * ns / z.s;
    z.ty = py - (py - z.ty) * ns / z.s;
    z.s = ns;
    pzApply(box);
  }
  function pzBarHtml() {
    return '<div class="mz pzbar" title="写真の上でマウスのホイール: 拡大・縮小 / ドラッグ: 動かす / ダブルクリック: 元の大きさ">' +
      '<button data-pzb="rl" title="左に90°回す(見ている間だけ)">⟲</button><button data-pzb="rr" title="右に90°回す(見ている間だけ)">⟳</button><span class="mz-sep"></span>' +
      '<button data-pzb="out" title="縮小">−</button><span class="mz-v">100%</span><button data-pzb="in" title="拡大">+</button><button data-pzb="reset" title="写真全体を出す(向きも元に戻す)">全体</button></div>';
  }
  function makeViewer(box) {
    if (box.classList.contains('pz')) return;
    box.classList.add('pz');
    const nx = box.nextElementSibling;
    if (!(nx && nx.classList.contains('pzbar'))) box.insertAdjacentHTML('afterend', pzBarHtml());
    pzApply(box);
  }
  function pzButton(btn) {
    const bar = btn.closest('.pzbar');
    const box = bar && bar.previousElementSibling;
    if (!box || !box.classList.contains('pz')) return;
    const z = pzState(box);
    const k = btn.dataset.pzb;
    if (k === 'reset') Object.assign(z, { s: 1, tx: 0, ty: 0, deg: 0 });
    else if (k === 'rl' || k === 'rr') z.deg = ((z.deg || 0) + (k === 'rr' ? 90 : 270)) % 360;
    else { pzZoomAt(box, box.clientWidth / 2, box.clientHeight / 2, z.s * (k === 'in' ? 1.25 : 0.8)); return; }
    pzApply(box);
  }
  (function pzEvents() {
    document.addEventListener('wheel', (e) => {
      const box = e.target.closest && e.target.closest('.detail-img.pz');
      if (!box) return;
      e.preventDefault();
      const r = box.getBoundingClientRect();
      pzZoomAt(box, e.clientX - r.left, e.clientY - r.top, pzState(box).s * (e.deltaY < 0 ? 1.25 : 0.8));
    }, { passive: false });
    document.addEventListener('dblclick', (e) => {
      const box = e.target.closest && e.target.closest('.detail-img.pz');
      if (!box) return;
      Object.assign(pzState(box), { s: 1, tx: 0, ty: 0 });
      pzApply(box);
    });
    let pan = null;
    document.addEventListener('pointerdown', (e) => {
      const box = e.target.closest && e.target.closest('.detail-img.pz');
      if (!box || pzState(box).s <= 1 || e.button > 0) return;
      const z = pzState(box);
      pan = { box: box, x: e.clientX, y: e.clientY, tx: z.tx, ty: z.ty };
      box.classList.add('panning');
      e.preventDefault();
    });
    window.addEventListener('pointermove', (e) => {
      if (!pan) return;
      const z = pzState(pan.box);
      z.tx = pan.tx + e.clientX - pan.x;
      z.ty = pan.ty + e.clientY - pan.y;
      pzApply(pan.box);
    });
    window.addEventListener('pointerup', () => {
      if (!pan) return;
      pan.box.classList.remove('panning');
      pan = null;
    });
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('.pzbar [data-pzb]');
      if (b) { e.stopPropagation(); pzButton(b); }
    }, true);
  })();
  ui.pzState = pzState;

  function recsSummary(recs) {
    const c = { ok: 0, alert: 0, fail: 0 };
    recs.forEach((r) => { c[r.result]++; });
    return '正常 ' + c.ok + ' / アラート ' + c.alert;
  }

  function fmtShort(t) {
    const d = new Date(t);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + U.hm(d);
  }

  function timelineHtml(recs, isToday) {
    const seg = Math.max(5, CM.settings.numbers.timelineMin);
    const count = Math.ceil(1440 / seg);
    const day0 = U.parseYmd(ui.day).getTime();
    const now = Date.now();
    const cur = recs.find((r) => r.id === ui.recId);
    // 時刻の文字は、多すぎるときは間引く(だいたい24個まで)
    const every = Math.max(1, Math.round(60 / seg));
    let cols = '';
    for (let i = 0; i < count; i++) {
      const s = day0 + i * seg * 60000;
      const e = s + seg * 60000;
      const inSeg = recs.filter((r) => r.taken >= s && r.taken < e);
      const w = U.worstResult(inSeg);
      const future = isToday && s > now;
      const isCur = cur && cur.taken >= s && cur.taken < e;
      const title = U.hm(new Date(s)) + '〜' + U.hm(new Date(Math.min(e, day0 + 86400000) - 60000)) + (inSeg.length ? '  ' + inSeg.length + '件 ' + stateText(w) : future ? '  まだ来ていない時刻' : '  記録なし');
      const mark = future ? '' : w === 'ok' ? ICON.okMark : w === 'fail' ? ICON.failMark : w === 'alert' ? ICON.alertMark : '';
      const cls = future ? 'future' : w || 'empty';
      cols += '<div class="tl-col ' + cls + (i % every === 0 ? ' hr' : '') + '"><div class="tl-seg ' + (future ? 'future' : w || '') + (isCur ? ' cur' : '') + '" data-seg="' + i + '" title="' + esc(title) + '">' + mark + '</div>' +
        '<i class="tick"></i><span class="lab">' + (i % every === 0 ? U.hm(new Date(s)) : '') + '</span></div>';
    }
    // 日付の切り替えはいつも出す。今日のときも「今日」ボタンを置いたまま押せなくするので、日を変えても並びと大きさは変わらない
    return '<div class="panel timeline"><div class="tl-head">' + ICON.book + '<b class="tl-title">撮影タイムライン(' + (isToday ? '本日' : ui.day.replace(/-/g, '/')) + ')</b>' +
      '<span class="tl-day open"><span class="tl-day-lab">日付</span><button class="icon" data-day="-1" title="前の日">' + ICON.left + '</button>' +
      '<input type="date" id="dayPick" value="' + ui.day + '" max="' + U.ymd(new Date()) + '" aria-label="見る日" title="見る日を選びます">' +
      '<button class="icon" data-day="1" title="次の日"' + (isToday ? ' disabled' : '') + '>' + ICON.right + '</button>' +
      '<button data-day="today" title="今日に戻る"' + (isToday ? ' disabled' : '') + '>今日</button></span><span class="grow"></span>' +
      '<div class="legend"><span><i class="lg ok">' + ICON.okMark + '</i>正常撮影</span><span><i class="lg alert">' + ICON.alertTri + '</i>アラートあり</span></div></div>' +
      '<div class="tl-cols" style="grid-template-columns:repeat(' + count + ',1fr)">' + cols + '</div></div>';
  }

  function ymdHm(t) {
    const d = new Date(t);
    return d.getFullYear() + '/' + U.pad(d.getMonth() + 1) + '/' + U.pad(d.getDate()) + ' ' + U.hm(d);
  }

  function firstSteps() {
    return '<div class="panel" style="max-width:720px;margin:30px auto">' +
      '<h3 style="font-size:16px;color:var(--text)">はじめに設定します</h3>' +
      '<ol style="line-height:2.2;padding-left:20px">' +
      '<li>' + (CM.setupDoneAt() ? '✓ ' : '') + 'このPCの<b>初期設定</b>をする(PCの名前、記録の保存先とフォルダ作りなど) <button' + (CM.setupDoneAt() ? '' : ' class="primary"') + ' data-act="setup">初期設定を' + (CM.setupDoneAt() ? '開く' : '始める') + '</button></li>' +
      '<li><b>「＋ カメラを追加」</b>(設定タブにもあります)で、カメラごとに写真が入っているフォルダを選ぶ。フォルダ名もファイル名も何でも構いません。中のいちばん新しい写真を使います <button class="primary" data-act="addcam">＋ カメラを追加</button></li>' +
      '</ol>' +
      '<p class="muted">写真は元のフォルダを読むだけで、コピーも削除もしません。記録はこのパソコンの中(ブラウザの中か、設定で選んだフォルダ)に残ります。</p>' +
      '<p class="muted">このページを閉じている間は取得しません。監視する間は開いたままにしてください。</p>' +
      '<p class="muted">どんな画面か先に見たいときは <a href="?demo">デモで試す</a>(作り物の写真で動きます)。</p></div>';
  }

  /* ---------- ライブタブ ---------- */
  function renderLive(view) {
    const cams = sortedCams().filter((c) => c.enabled);
    const splits = S.listNumbers(CM.settings.numbers.liveSplits, [1, 4, 9, 16]);
    if (splits.indexOf(ui.liveSplit) < 0) ui.liveSplit = splits[Math.min(1, splits.length - 1)];
    const per = ui.liveSplit;
    const pages = Math.max(1, Math.ceil(cams.length / per));
    if (ui.livePage >= pages) ui.livePage = 0;
    const items = cams.slice(ui.livePage * per, ui.livePage * per + per);
    const cols = Math.ceil(Math.sqrt(per));
    view.innerHTML =
      '<div class="row" style="margin-bottom:10px"><b>ライブ</b><span class="muted">各フォルダのいちばん新しい写真を ' + CM.settings.numbers.liveReload + '秒ごとに読み直します(記録はしません)</span><span class="grow"></span>' +
      '<label>分割 <select id="liveSplit">' + splits.map((s) => '<option value="' + s + '"' + (s === per ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></label>' +
      '<button class="icon" data-lp="-1"' + (ui.livePage === 0 ? ' disabled' : '') + '>' + ICON.left + '</button><span class="muted">' + (ui.livePage + 1) + ' / ' + pages + '</span>' +
      '<button class="icon" data-lp="1"' + (ui.livePage >= pages - 1 ? ' disabled' : '') + '>' + ICON.right + '</button></div>' +
      (cams.length ? '<div class="live-grid" style="grid-template-columns:repeat(' + cols + ',1fr)">' +
        items.map((c) => '<div class="live-cell" data-livecam="' + c.id + '" title="クリックで、このカメラの定期撮影を開きます"><div class="cap"><span>' + c.no + ' ' + esc(c.name) + '</span><span class="muted lt">-</span></div><div class="img"><div class="noimg">読み込み中…</div></div></div>').join('') + '</div>'
        : '<div class="noimg">取得中のカメラがありません</div>');
    refreshLive();
    clearInterval(ui.liveTimer);
    ui.liveTimer = setInterval(refreshLive, Math.max(1, CM.settings.numbers.liveReload) * 1000);
  }

  async function refreshLive() {
    if (ui.tab !== 'live') { clearInterval(ui.liveTimer); return; }
    for (const cell of $$('[data-livecam]')) {
      const cam = CM.camera(cell.dataset.livecam);
      const imgBox = $('.img', cell);
      try {
        const r = await CM.latestForLive(cam);
        if (!r) { imgBox.innerHTML = '<div class="noimg">フォルダに写真がありません</div>'; continue; }
        const old = $('img', imgBox);
        if (!old || old.dataset.name !== r.name) {
          imgBox.innerHTML = '<img src="' + r.url + '" data-name="' + esc(r.name) + '" alt="">';
          $('img', imgBox).onerror = () => { CM.forgetImage(cam, r.name); imgBox.innerHTML = GONE_HTML; };
        }
        $('.lt', cell).textContent = U.fmtDateTime(r.time);
      } catch (e) {
        // フォルダが一時的に読めないときは、知らせずに最後の写真のまま
        if ($('img', imgBox)) continue;
        const last = CM.runtime(cam.id).last;
        const url = last && last.file ? (await CM.imageUrl(cam, last.file).catch(() => null)) || (await CM.photoCopyUrl(cam, last.file).catch(() => null)) : null;
        if (url) {
          imgBox.innerHTML = '<img src="' + url + '" data-name="' + esc(last.file) + '" alt="">';
          $('.lt', cell).textContent = U.fmtDateTime(last.taken);
        } else imgBox.innerHTML = '<div class="noimg">まだ写真がありません</div>';
      }
    }
  }

  /* ---------- アラートタブ ---------- */
  function filteredAlerts(ignorePeriod) {
    const f = ui.alertFilter;
    // 消えたカメラ・エリア・段階で絞ったままだと、選ぶ欄は「すべて」に見えるのに何も出ないので外す(初期化やカメラの削除のあと)
    if (f.cam && !CM.camera(f.cam)) f.cam = '';
    if (f.area && !CM.area(f.area)) f.area = '';
    if (f.stage && f.stage !== 'open' && !CM.stage(f.stage)) f.stage = 'open';
    if (f.auto) { f.from = U.ymd(new Date(Date.now() - 6 * 86400000)); f.to = U.ymd(new Date()); }
    const from = f.from && !ignorePeriod ? U.parseYmd(f.from).getTime() : -Infinity;
    const to = f.to && !ignorePeriod ? U.parseYmd(f.to).getTime() + 86400000 : Infinity;
    return CM.alerts.filter((a) => {
      if (a.at < from || a.at >= to) return false;
      const cam = CM.camera(a.cameraId);
      if (f.cam && a.cameraId !== f.cam) return false;
      if (f.area && (!cam || cam.areaId !== f.area)) return false;
      if (f.type && a.type !== f.type) return false;
      if (f.stage === 'open' && !CM.isOpenAlert(a)) return false;
      if (f.stage && f.stage !== 'open' && a.stageId !== f.stage) return false;
      return true;
    });
  }

  async function renderAlert(view) {
    const f = ui.alertFilter;
    const list = filteredAlerts();
    // 期間の外にあって見えていないアラート(写真の時刻が古いと、期間の外に入る)
    const outside = filteredAlerts(true).filter((a) => !list.includes(a));
    const outsideHtml = outside.length ? '<div class="banner notice" style="margin:0 0 10px"><span class="grow">期間の外にアラートが <b>' + outside.length + ' 件</b>あります(写真の時刻で並ぶので、古い写真のアラートは期間の外に入ります。いちばん新しいもの ' +
      U.fmtDateTime(Math.max(...outside.map((a) => a.at))) + ')。</span><button data-alert-all="period">期間を外して見る</button></div>' : '';
    const sel = CM.alerts.find((a) => a.id === ui.alertSel) || null;
    const camOpts = sortedCams().map((c) => '<option value="' + c.id + '"' + (f.cam === c.id ? ' selected' : '') + '>' + c.no + ' ' + esc(c.name) + '</option>').join('');
    // 絞り込みで見えなくなった選択は外す
    // 上が古く、下が新しい(いちばん新しい500件)。一覧はふだん一番下(最新)を見せる
    const shownList = list.slice().sort((a, b) => b.at - a.at).slice(0, 500).reverse();
    { const vis = new Set(shownList.map((a) => a.id)); for (const id of [...ui.alertPick]) if (!vis.has(id)) ui.alertPick.delete(id); }
    const rows = shownList.map((a) => {
      const cam = CM.camera(a.cameraId);
      const last = a.history[a.history.length - 1];
      return '<tr class="click' + (a.id === ui.alertSel ? ' sel' : '') + '" data-alertrow="' + a.id + '"><td class="pick"><input type="checkbox" data-apick="' + a.id + '"' + (ui.alertPick.has(a.id) ? ' checked' : '') + ' title="一括更新に選ぶ" aria-label="選ぶ"></td><td>' + U.fmtDateTime(a.at) + '</td><td>' + (cam ? cam.no + ' ' + esc(cam.name) : '(削除したカメラ)') + '</td><td>' + esc(CM.typeName(a.type)) + '</td><td>' + (a.diff != null ? a.diff + '%' : esc(a.reason || '')) + '</td><td>' + stageChip(a.stageId) + '</td><td class="muted">' + esc(CM.whoText(last)) + '</td></tr>';
    }).join('');
    view.innerHTML =
      '<div class="panel alert-bar" style="margin-bottom:12px"><div class="row">' +
      '<label>期間 <input type="date" data-af="from" value="' + f.from + '"> 〜 <input type="date" data-af="to" value="' + f.to + '"></label>' +
      '<label>エリア <select data-af="area"><option value="">すべて</option>' + CM.settings.areas.map((a) => '<option value="' + a.id + '"' + (f.area === a.id ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') + '</select></label>' +
      '<label>カメラ <select data-af="cam"><option value="">すべて</option>' + camOpts + '</select></label>' +
      '<label>種類 <select data-af="type"><option value="">すべて</option>' + S.ALERT_TYPES.map((t) => '<option value="' + t.id + '"' + (f.type === t.id ? ' selected' : '') + '>' + t.name + '</option>').join('') + '</select></label>' +
      '<label>状態 <select data-af="stage"><option value="">すべて</option><option value="open"' + (f.stage === 'open' ? ' selected' : '') + '>対応が終わっていないもの</option>' + CM.settings.stages.map((s) => '<option value="' + s.id + '"' + (f.stage === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></label>' +
      '<span class="grow"></span><span class="sel-count">チェック ' + ui.alertPick.size + '件</span><button id="alertPickClear"' + (ui.alertPick.size ? '' : ' disabled') + '>チェックをすべて外す</button><button id="alertBulk"' + (ui.alertPick.size ? '' : ' disabled') + ' title="一覧のチェックで選んだアラートの対応状況をまとめて変えます">選んだアラートを一括更新(' + ui.alertPick.size + ')</button><button id="alertCsv">一覧をCSVで書き出す</button></div></div>' +
      outsideHtml +
      '<div class="split alert-split"><div class="panel alert-list" id="alertList">' +
      (list.length ? '<table class="list alist"><thead><tr><th class="pick"><input type="checkbox" id="alertPickAll" title="表示中をすべて選ぶ・外す" aria-label="すべて選ぶ"' + (shownList.length && shownList.every((a) => ui.alertPick.has(a.id)) ? ' checked' : '') + '></th><th title="上が古く、下が新しい順です">発生日時 ▲</th><th>カメラ</th><th>種類</th><th>差・理由</th><th>状態</th><th>最後に触った人</th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<div class="noimg" style="padding:30px">条件に合うアラートはありません</div>') +
      '</div><div class="panel" id="alertDetail">' + alertDetailHtml(sel, await alertLeds(sel)) + '</div></div>';
    alertListScroll($('#alertList', view));
    hydrate(view);
  }

  /* アラートの一覧の位置: ふだんは一番下(最新)に付いていく。自分で上へ動かしたらその場所を保ち、一番下へ戻すとまた付いていく */
  function alertListScroll(box) {
    if (!box) return;
    const st = ui.alertScroll;
    const bottom = () => Math.max(0, box.scrollHeight - box.clientHeight);
    box.scrollTop = st.follow ? bottom() : Math.min(st.top, bottom());
    if (st.reveal) {
      // 通知やほかの画面から開いたアラートは、一覧の見える所に出す
      st.reveal = false;
      const row = box.querySelector('tr.sel');
      if (row) {
        const head = box.querySelector('thead');
        const hh = head ? head.offsetHeight : 0;
        const top = row.offsetTop, h = row.offsetHeight;
        if (top - hh < box.scrollTop) box.scrollTop = Math.max(0, top - hh);
        else if (top + h > box.scrollTop + box.clientHeight) box.scrollTop = top + h - box.clientHeight;
      }
    }
    st.top = box.scrollTop;
    st.follow = bottom() - box.scrollTop < 4;
    box.addEventListener('scroll', () => {
      st.top = box.scrollTop;
      st.follow = bottom() - box.scrollTop < 4;
    }, { passive: true });
  }

  /* アラートの写真の横に出す監視範囲。アラートに測った結果がなければ、その写真の記録から、それもなければカメラの監視範囲の場所だけ */
  async function alertLeds(a) {
    if (!a) return null;
    const cam = CM.camera(a.cameraId);
    if (a.leds && a.leds.length) return { leds: a.leds, changes: a.ledChanges || null };
    if (!cam || !cam.leds || !cam.leds.length) return null;
    let rec = null;
    try {
      const day = a.recordDay || U.ymd(new Date(a.at));
      await CM.loadDay(day);
      rec = CM.recordsFor(cam.id, day).find((r) => r.id === a.recordId) || null;
    } catch (e) { rec = null; }
    if (rec && rec.leds && rec.leds.length) return { leds: rec.leds, changes: rec.ledChanges || null };
    return { leds: camLeds(cam).map((l) => Object.assign(l, { ev: (cam.leds.find((x) => x.id === l.id) || {}).ev })), changes: null, none: true };
  }

  /* 一括更新: いまの絞り込みで一覧に出ているアラートの対応状況をまとめて変える。実行の前に確かめる */
  async function bulkStageModal() {
    const list = CM.alerts.filter((a) => ui.alertPick.has(a.id));
    if (!list.length) { await tell('一覧のチェックで、更新するアラートを選んでください。'); return; }
    if (!(await requirePc('アラートの一括更新'))) return;
    const m = modal(
      '<h2>アラートの一括更新</h2>' +
      '<p class="muted">一覧のチェックで選んだアラート <b id="bkAll">' + list.length + '</b> 件の対応状況を、まとめて変えます。すでに選んだ状態のものは変えません。1件ずつのときと同じく、全部の履歴に名前とPC名が残ります。</p>' +
      '<div class="form">' +
      '<label>対応状況</label><select id="bkStage">' + CM.settings.stages.map((s) => '<option value="' + s.id + '">' + esc(s.name) + '</option>').join('') + '</select>' +
      '<label>対応した人</label><input type="text" id="bkUser" list="bkNames" value="' + esc(CM.user) + '" maxlength="40" placeholder="名前" style="width:180px">' +
      '<datalist id="bkNames">' + CM.recentNames().map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<label>このPC</label><span>' + esc(CM.pc) + '</span>' +
      '<label>メモ</label><textarea id="bkMemo" placeholder="メモ(全部の履歴に同じメモが付きます)"></textarea>' +
      '</div>' +
      '<p id="bkCount" class="muted"></p>' +
      '<div class="acts"><button id="bkCancel">やめる</button><button class="primary" id="bkRun">まとめて更新する</button></div>');
    const targets = () => { const st = $('#bkStage', m).value; return list.filter((a) => a.stageId !== st); };
    const stageName = () => { const s = CM.settings.stages.find((x) => x.id === $('#bkStage', m).value); return s ? s.name : ''; };
    const count = () => { $('#bkCount', m).textContent = '変わるのは ' + targets().length + ' 件です(「' + stageName() + '」にします)。'; };
    // ふだんは最後の段階(対応済など)を選んでおく
    const stages = CM.settings.stages;
    if (stages.length) $('#bkStage', m).value = stages[stages.length - 1].id;
    count();
    $('#bkStage', m).onchange = count;
    $('#bkCancel', m).onclick = closeModal;
    $('#bkRun', m).onclick = async () => {
      const user = $('#bkUser', m).value.trim();
      if (!user) { await tell('対応した人の名前を入れてください。'); $('#bkUser', m).focus(); return; }
      const pc = CM.pc;
      const tg = targets();
      if (!tg.length) { await tell('「' + stageName() + '」でないアラートはありません。変えるものはありません。'); return; }
      const ok = await ask('選んだ ' + tg.length + ' 件のアラートの対応状況を「' + stageName() + '」にします。\n対応した人: ' + user + '(' + pc + ')\n\nまとめて更新してよいですか。', tg.length + ' 件を更新する');
      if (!ok) return;
      const name = stageName();
      CM.setUser(user);
      const n = await CM.setAlertStages(tg.map((a) => a.id), $('#bkStage', m).value, $('#bkMemo', m).value.trim(), { user: user, pc: CM.pc });
      ui.alertPick.clear();
      closeModal();
      render();
      toast(n + ' 件のアラートを「' + name + '」にしました(' + user + '・' + CM.pc + ')', 'info');
    };
  }

  /* アラートの写真の記録。見つからなければアラートに残っている写真の名前と時刻で代わりを作る */
  async function alertRecord(a) {
    const cam = CM.camera(a.cameraId);
    if (!cam || !a.file) return null;
    let rec = null;
    try {
      const day = a.recordDay || U.ymd(new Date(a.at));
      await CM.loadDay(day);
      rec = CM.recordsFor(cam.id, day).find((r) => r.id === a.recordId) || null;
    } catch (e) { rec = null; }
    return rec || { id: a.recordId || a.id, cameraId: cam.id, file: a.file, taken: a.at, leds: a.leds || null };
  }
  /* アラートの写真と、同じカメラの1枚前の写真を見比べる */
  async function alertCompare(id) {
    const a = CM.alerts.find((x) => x.id === id);
    if (!a) return;
    const cam = CM.camera(a.cameraId);
    const rec = await alertRecord(a);
    if (!cam || !rec) { await tell('このアラートには写真がないので、見比べられません。'); return; }
    let prev = null;
    try { prev = await CM.recordBefore(cam, rec.taken); } catch (e) { prev = null; }
    if (!prev) { await tell('この写真より前の写真の記録がないので、見比べられません。'); return; }
    compareModal(prev, rec);
  }
  ui.alertCompare = alertCompare;

  function alertDetailHtml(a, al) {
    if (!a) return '<div class="muted">左の一覧からアラートを選ぶと、ここに写真と対応の記録が出ます。</div>';
    const cam = CM.camera(a.cameraId);
    // 写真は定期撮影と同じ見せ方: 決まった大きさの枠に元の写真、横に監視範囲の一覧(押すとその場所へ拡大)。
    // 写真の上には枠も文字も何も描かない(data-nodraw)。場所は一覧から拡大するときにだけ使う
    const imgBox = a.file && cam
      ? '<div class="detail-img" data-pzlink="alert-' + a.id + '"><div class="noimg" data-cam="' + cam.id + '" data-file="' + esc(a.file) + '" data-nodraw="1"' + (a.rect ? ' data-rect=\'' + esc(JSON.stringify(a.rect)) + '\'' : '') + (al ? ledAttr(al.leds, null) : '') + '>読み込み中…</div></div>'
      : '<div class="detail-img"><div class="noimg">' + (a.type === 'fail' ? '撮影失敗のため写真はありません' : '写真の記録がありません') + '</div></div>';
    const side = al
      ? areaSideHtml(al.leds, al.changes, null, 'この写真では判定していません').replace('<div class="area-side">', '<div class="area-side">' + (al.none ? '<div class="muted" style="margin-bottom:4px">この写真では測っていないので、場所だけです</div>' : ''))
      : '<div class="area-side"><div class="fe-count">監視範囲 0 個</div><div class="muted">' + (cam ? 'このカメラには監視範囲がありません。' : '') + '</div></div>';
    return '<h3>' + esc(CM.alertMessage(a)) + '</h3>' +
      '<div class="row al-head" style="margin-bottom:8px"><span class="muted grow">' + U.fmtDateTime(a.at) + (a.file ? '  ' + esc(a.file) : '') + '</span>' +
      (a.file && cam ? '<button id="alertCompare" data-id="' + a.id + '" title="この写真と、同じカメラの1枚前の写真を並べて見比べます">前の1枚と見比べる</button>' : '') + '</div>' +
      '<div class="al-photo"><div class="al-pcol">' + imgBox + '</div>' + side + '</div>' +
      '<div class="row" style="margin:10px 0"><label>対応状況 <select id="stageSel">' + CM.settings.stages.map((s) => '<option value="' + s.id + '"' + (s.id === a.stageId ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></label>' +
      '<label>対応した人 <input type="text" id="stageUser" list="nameList" value="' + esc(CM.user) + '" maxlength="40" placeholder="名前" style="width:140px"></label>' +
      '<datalist id="nameList">' + CM.recentNames().map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<span class="muted">PC: ' + (CM.pc ? esc(CM.pc) : 'まだ設定していません(記録するときに聞きます)') + '</span>' +
      '</div>' +
      '<textarea id="stageMemo" placeholder="メモ(したこと、気づいたこと)"></textarea>' +
      '<div class="row" style="margin:8px 0 12px"><span class="grow"></span><button class="primary" id="stageSave" data-id="' + a.id + '">記録する</button></div>' +
      '<h3>対応の履歴</h3><div class="hist">' + a.history.slice().reverse().map((h) => '<div>' + U.fmtDateTime(h.at) + ' ' + esc(CM.whoText(h)) + ' ' + stageChip(h.stageId) + ' ' + esc(h.memo || '') + '</div>').join('') + '</div>';
  }

  /* ---------- 履歴タブ ---------- */
  async function renderHistory(view) {
    const h = ui.hist;
    const camOpts = sortedCams().map((c) => '<option value="' + c.id + '"' + (h.cam === c.id ? ' selected' : '') + '>' + c.no + ' ' + esc(c.name) + '</option>').join('');
    const resOpts = [['', 'すべて'], ['ok', '正常'], ['alert', 'アラートあり(すべて)']].concat(S.ALERT_TYPES.map((t) => [t.id, 'アラート: ' + t.name]));
    if (!h.items) h.items = await CM.queryRecords(h.from, h.to, h.cam, h.result);
    // 並び順(新しい順・古い順・カメラ順。カメラ順のときは同じカメラの中で新しい順)
    const camNo = (r) => { const c = CM.camera(r.cameraId); return c ? c.no : 99999; };
    const sorted = h.items.slice().sort(h.order === 'old' ? (a, b) => a.taken - b.taken
      : h.order === 'cam' ? (a, b) => camNo(a) - camNo(b) || b.taken - a.taken
        : (a, b) => b.taken - a.taken);
    const items = sorted.slice(0, h.shown);
    h.sortedList = sorted;
    const cards = h.view === 'list' ? '' : items.map((r) => {
      const cam = CM.camera(r.cameraId);
      const sel = h.sel.has(r.id);
      const img = r.file && cam ? '<div class="noimg" data-cam="' + cam.id + '" data-file="' + esc(r.file) + '"></div>' : '<div class="noimg">撮影失敗<br><span class="muted">' + esc(r.reason || '') + '</span></div>';
      return '<div class="hcard' + (sel ? ' sel' : '') + '"><div class="img" data-view="' + r.id + '">' + img + '</div><div class="meta"><input type="checkbox" data-pick="' + r.id + '"' + (sel ? ' checked' : '') + (r.file ? '' : ' disabled') + ' title="選ぶ">' +
        '<span class="dot ' + r.result + '"></span><span>' + fmtShort(r.taken) + '</span><span class="muted grow" style="text-align:right">' + (cam ? cam.no + ' ' + esc(cam.name) : '') + '</span></div></div>';
    }).join('');
    const rowsHtml = h.view !== 'list' ? '' : items.map((r) => {
      const cam = CM.camera(r.cameraId);
      const sel = h.sel.has(r.id);
      return '<tr class="click' + (sel ? ' sel' : '') + '" data-view="' + r.id + '"><td><input type="checkbox" data-pick="' + r.id + '"' + (sel ? ' checked' : '') + (r.file ? '' : ' disabled') + ' title="選ぶ"></td>' +
        '<td>' + U.fmtDateTime(r.taken) + '</td><td>' + (cam ? cam.no + ' ' + esc(cam.name) : '(削除したカメラ)') + '</td>' +
        '<td>' + chip(r.result, CM.resultName(r.result)) + '</td>' +
        '<td>' + esc((r.alertTypes || []).map(CM.typeName).join(' / ') || (r.result === 'fail' ? CM.failText(r) + (r.missLimit && r.missCount < r.missLimit ? '(' + r.missLimit + '回で知らせる)' : '') : '')) + '</td>' +
        '<td>' + esc((r.leds || []).map((x) => x.name + ' ' + CM.ledStateName(x.on)).join('、')) + '</td>' +
        '<td class="muted">' + esc(r.file || '-') + '</td></tr>';
    }).join('');
    view.innerHTML =
      '<div class="hist-bar"><div class="panel" style="margin-bottom:8px"><div class="row">' +
      '<label>カメラ <select data-hf="cam"><option value="">すべて</option>' + camOpts + '</select></label>' +
      '<label>日付 <input type="date" data-hf="from" value="' + h.from + '"> 〜 <input type="date" data-hf="to" value="' + h.to + '"></label>' +
      '<label>結果 <select data-hf="result">' + resOpts.map(([v, t]) => '<option value="' + v + '"' + (h.result === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
      '<label>並び順 <select id="histOrder">' + [['new', '新しい順'], ['old', '古い順'], ['cam', 'カメラ順']].map(([v, t]) => '<option value="' + v + '"' + (h.order === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
      '<span class="seg" role="group" aria-label="表示のしかた"><button data-hview="cards" class="' + (h.view === 'cards' ? 'on' : '') + '">写真</button><button data-hview="list" class="' + (h.view === 'list' ? 'on' : '') + '">一覧</button></span>' +
      '<span class="grow"></span>' +
      '<span class="sel-count">チェック ' + h.sel.size + '枚</span>' +
      '<button id="histClear"' + (h.sel.size ? '' : ' disabled') + ' title="付けたチェックを全部外します(絞り込みで見えていないものも)">チェックをすべて外す</button>' +
      '<button id="histCompare"' + (h.sel.size === 2 ? '' : ' disabled') + ' title="2枚選ぶと押せます">選んだ2枚を見比べる</button>' +
      '<button id="histExport"' + (h.sel.size ? '' : ' disabled') + '>選んだ写真を書き出す(' + h.sel.size + ')</button>' +
      '<button id="histCsv">撮影記録をCSVで書き出す</button></div></div>' +
      '<div class="muted" style="padding-bottom:8px">' + h.items.length + '件' + (h.items.length > h.shown ? '(新しい順に' + h.shown + '件を表示)' : '') + '。写真を押すと大きく見られます。右クリックでチェック・見比べ・絞り込みができます。</div></div>' +
      (!items.length ? '<div class="noimg" style="padding:30px">条件に合う撮影記録はありません</div>'
        : h.view === 'list' ? '<div class="panel" style="padding:0"><table class="list hlist"><thead><tr><th></th><th>日時</th><th>カメラ</th><th>結果</th><th>アラート</th><th>監視範囲</th><th>ファイル名</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
          : '<div class="hgrid">' + cards + '</div>') +
      (h.items.length > h.shown ? '<div class="row" style="justify-content:center;margin-top:12px"><button id="histMore">もっと見る</button></div>' : '');
    const bar = $('.hist-bar', view);
    if (bar) view.style.setProperty('--hbar', Math.max(0, bar.offsetHeight - 14) + 'px'); // 一覧の見出しを帯のすぐ下に止める
    hydrate(view);
  }

  /* ---------- 集計 ----------
   * カメラを1台選び、今日・今週・今月の数を大きな数字と棒グラフで見せる(円グラフは使わない) */
  const STATS_PERIODS = [['day', '今日'], ['week', '今週'], ['month', '今月']];
  function statsPct(n, d) { return d ? (Math.round((n / d) * 1000) / 10).toFixed(1) + '%' : '-'; }
  /* 縦の棒グラフ。items は {label, count, future} */
  function vbarsHtml(items, color, unit) {
    const max = Math.max(1, ...items.map((x) => x.count));
    const dense = items.length > 24;
    return '<div class="vbars">' + items.map((x) => '<div class="vbar' + (x.future ? ' future' : '') + '" title="' + esc(x.label + ': ' + x.count + unit) + '">' +
      '<span class="n">' + (x.count ? x.count : '') + '</span><span class="b ' + color + '" style="height:' + Math.round((x.count / max) * 100) + '%"></span></div>').join('') + '</div>' +
      '<div class="vlabels' + (dense ? ' dense' : '') + '">' + items.map((x) => '<span>' + esc(x.label) + '</span>').join('') + '</div>';
  }
  /* 横の棒グラフ。rows は {name, ratio(0〜1), text, color} */
  function hbarsHtml(rows, emptyText) {
    if (!rows.length) return '<div class="muted">' + esc(emptyText) + '</div>';
    return '<div class="hbars">' + rows.map((r) => '<div class="hbar"><span class="nm" title="' + esc(r.name) + '">' + esc(r.name) + '</span>' +
      '<span class="track"><span class="fill ' + (r.color || '') + '" style="width:' + Math.round(Math.min(1, Math.max(0, r.ratio)) * 100) + '%"></span></span>' +
      '<span class="tx">' + esc(r.text) + '</span></div>').join('') + '</div>';
  }
  async function renderStats(view) {
    const cam = selectedCam();
    if (!cam) { view.innerHTML = '<div class="noimg" style="padding:40px">カメラがまだありません。設定タブでカメラを追加してください。</div>'; return; }
    let period = STATS_PERIODS.some((p) => p[0] === ui.statsPeriod) ? ui.statsPeriod : 'day';
    if (ui.statsPeriod === 'range' && U.parseYmd(ui.statsFrom) && U.parseYmd(ui.statsTo)) period = 'range';
    const st = await CM.stats(cam.id, period, null, period === 'range' ? { from: ui.statsFrom, to: ui.statsTo } : null);
    const wd = ['日', '月', '火', '水', '木', '金', '土'];
    const dt = (t) => { const d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + '(' + wd[d.getDay()] + ')'; };
    const range = st.days <= 1 ? dt(st.from) : dt(st.from) + ' 〜 ' + dt(st.to - 1) + '(' + st.days + '日)';
    const camOpts = sortedCams().map((c) => '<option value="' + c.id + '"' + (c.id === cam.id ? ' selected' : '') + '>' + c.no + ' ' + esc(c.name) + '</option>').join('');
    const pname = period === 'range' ? '期間' : STATS_PERIODS.find((p) => p[0] === period)[1];
    const today = U.ymd(new Date());
    const areaRate = st.areas.slice().sort((a, b) => b.rate - a.rate || b.alertPhotos - a.alertPhotos)
      .map((a) => ({ name: a.name, ratio: a.rate, text: statsPct(a.alertPhotos, st.photos) + '(' + a.alertPhotos + '枚)', color: 'yellow' }));
    const areaOn = st.areas.map((a) => ({ name: a.name, ratio: a.onRate, text: a.measured ? '点灯 ' + statsPct(a.onPhotos, a.measured) + '(' + a.measured + '枚中 ' + a.onPhotos + '枚)' : '測った写真なし', color: 'green' }));
    const k = st.kinds;
    const kindList = [['消灯 → 点灯', k.offOn, 'green'], ['点灯 → 消灯', k.onOff, 'gray'], ['点灯 → 点滅', k.onBlink, 'blue'], ['消灯 → 点滅', k.offBlink, 'blue'],
      ['点滅 → 点灯', k.blinkOn, 'blue'], ['点滅 → 消灯', k.blinkOff, 'blue']];
    if (k.blinkStart) kindList.push(['点滅の始まり(前の版の記録)', k.blinkStart, 'blue']); // 点滅の前の状態が分からない古い記録
    const kmax = Math.max(1, ...kindList.map((x) => x[1]));
    const kindRows = kindList
      .map(([n, c, col]) => ({ name: n, ratio: c / kmax, text: c + '回', color: col }));
    const hours = st.hours.map((c, h) => ({ label: String(h), count: c }));
    view.innerHTML =
      '<div class="stats">' +
      '<div class="panel"><div class="row">' +
      '<label>カメラ <select id="statsCam">' + camOpts + '</select></label>' +
      '<span class="seg" role="group" aria-label="期間">' + STATS_PERIODS.map(([v, t]) => '<button data-speriod="' + v + '" class="' + (v === period ? 'on' : '') + '">' + t + '</button>').join('') + '</span>' +
      '<label class="stats-dates' + (period === 'range' ? ' on' : '') + '">期間 <input type="date" id="statsFrom" value="' + U.ymd(new Date(st.from)) + '" max="' + today + '"> 〜 <input type="date" id="statsTo" value="' + U.ymd(new Date(st.to - 1)) + '" max="' + today + '"></label>' +
      '<span class="muted" id="statsRange">' + esc(pname + ': ' + range) + '</span></div></div>' +
      '<div class="stat-nums">' +
      '<div class="stat-num alert"><div class="lbl">アラートの件数</div><div class="val" id="statAlerts">' + st.alerts + '<small>件</small></div><div class="note">点滅の始まり・終わりも1件ずつ数えます</div></div>' +
      '<div class="stat-num"><div class="lbl">検査した写真</div><div class="val" id="statPhotos">' + st.photos + '<small>枚</small></div><div class="note">写真を取り込んで監視範囲を確かめた枚数</div></div>' +
      '<div class="stat-num alert"><div class="lbl">アラート率</div><div class="val" id="statRate">' + statsPct(st.alertPhotos, st.photos) + '</div><div class="note">アラートが出た写真 ' + st.alertPhotos + '枚 ÷ 検査した写真 ' + st.photos + '枚</div></div>' +
      '</div>' +
      '<div class="stats-grid">' +
      '<div class="panel wide" id="statsCount"><h3>アラートの件数(' + (st.days <= 1 ? '1時間ごと' : '1日ごと') + ')</h3>' + vbarsHtml(st.buckets, 'yellow', '件') + '</div>' +
      '<div class="panel" id="statsAreaRate"><h3>監視範囲ごとのアラート率</h3><div class="muted stats-help">その範囲でアラートが出た写真 ÷ 検査した写真。多い順</div>' + hbarsHtml(areaRate, 'このカメラには監視範囲がありません') + '</div>' +
      '<div class="panel" id="statsAreaOn"><h3>監視範囲ごとの点灯している割合</h3><div class="muted stats-help">点灯と判断した写真 ÷ 測った写真(写真の枚数で数えた割合です)</div>' + hbarsHtml(areaOn, 'このカメラには監視範囲がありません') + '</div>' +
      '<div class="panel" id="statsKinds"><h3>変わり方の内訳</h3><div class="muted stats-help">アラートになった変わり方の回数(点灯・消灯が何回変わったか)</div>' + hbarsHtml(kindRows, '') + '</div>' +
      (st.days <= 1 ? '' : '<div class="panel" id="statsHours"><h3>アラートが多い時間帯</h3><div class="muted stats-help">' + esc(pname) + 'のアラートを0〜23時に分けた合計</div>' + vbarsHtml(hours, 'yellow', '件') + '</div>') +
      '</div></div>';
  }
  ui.renderStats = renderStats;

  function findRecord(id) {
    return (ui.hist.items || []).find((r) => r.id === id);
  }

  /* list があれば、その中の写真(新しい順)を ←/→ で行き来できる */
  function showRecordModal(r, list) {
    const cam = CM.camera(r.cameraId);
    const steps = (list || []).filter((x) => x.file).sort((a, b) => b.taken - a.taken);
    const si = steps.findIndex((x) => x.id === r.id);
    const stepBtns = si < 0 ? '' : '<div class="row rec-steps"><button data-recstep="-1"' + (si <= 0 ? ' disabled' : '') + ' title="1つ新しい写真(←キー)">' + ICON.left + ' 新しい写真</button>' +
      '<span class="muted">' + (si + 1) + ' / ' + steps.length + '</span>' +
      '<button data-recstep="1"' + (si >= steps.length - 1 ? ' disabled' : '') + ' title="1つ古い写真(→キー)">古い写真 ' + ICON.right + '</button></div>';
    const m = modal('<h2>' + (cam ? cam.no + ' ' + esc(cam.name) : '') + '  ' + U.fmtDateTime(r.taken) + '</h2>' + stepBtns +
      '<div class="detail-img"><div class="noimg" data-cam="' + r.cameraId + '" data-file="' + esc(r.file || '') + '"' + ledAttr(r.leds, r.ledChanges) + '>読み込み中…</div></div>' +
      (r.leds && r.leds.length ? ledListHtml(r.leds, r.ledChanges) : cam && !(cam.leds && cam.leds.length) ? wholeDiffPanel(cam, r) : '') +
      '<div class="kv"><div>結果</div><div>' + chip(r.result, CM.resultName(r.result)) + '</div><div>ファイル名</div><div>' + esc(r.file || '-') + '</div>' +
      (r.file ? '<div>写真の時刻</div><div>' + U.fmtDateTime(r.taken) + '</div>' : '') +
      '<div>確認した時刻</div><div>' + U.fmtDateTime(r.checked || r.taken) + '</div>' +
      '<div>アラート</div><div>' + esc((r.alertTypes || []).map(CM.typeName).join(' / ') || 'なし') + '</div>' +
      '<div>前回との差</div><div>' + val(r.diffs, 'change') + '</div></div>' +
      '<div class="acts"><button data-close>閉じる</button></div>', true);
    m.classList.add('fixed-modal');
    $('[data-close]', m).onclick = closeModal;
    $$('[data-recstep]', m).forEach((b) => {
      b.onclick = () => { const nx = steps[si + parseInt(b.dataset.recstep, 10)]; if (nx) showRecordModal(nx, list); };
    });
    hydrate(m);
  }

  /* ---------- 見比べ ----------
     2枚を並べ、拡大・移動・回転はいっしょに動く。写真の上には何も描かず、違う所の数と点灯・消灯が違う監視範囲を文と一覧で示す */
  function ledDiffIds(a, b) {
    const mb = new Map((b.leds || []).map((x) => [x.id, x]));
    return (a.leds || []).filter((x) => mb.has(x.id) && x.on != null && mb.get(x.id).on != null && mb.get(x.id).on !== x.on);
  }
  async function compareDiff(a, b) {
    const ca = CM.camera(a.cameraId), cb = CM.camera(b.cameraId);
    const fa = ca && (await CM.readSourceFile(ca, a.file));
    const fb = cb && (await CM.readSourceFile(cb, b.file));
    if (!fa || !fb) return null;
    const ba = await createImageBitmap(fa), bb = await createImageBitmap(fb);
    const W = 320, H = Math.max(1, Math.min(640, Math.round(W * (ba.height || 9) / (ba.width || 16))));
    const gray = (bmp) => {
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, W, H);
      const d = ctx.getImageData(0, 0, W, H).data;
      const g = new Uint8Array(W * H);
      for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      return g;
    };
    const ga = gray(ba), gb = gray(bb);
    if (ba.close) ba.close();
    if (bb.close) bb.close();
    const n = CM.settings.numbers;
    return U.diffRegions(ga, gb, W, H, n.pixelThreshold, n.compareMinPct);
  }
  async function compareModal(a, b) {
    delete PZ_GROUPS.cmp;
    const ledIds = ledDiffIds(a, b);
    const box = (r) => {
      const c = CM.camera(r.cameraId);
      return '<div class="cmp-col"><div class="muted">' + (c ? c.no + ' ' + esc(c.name) : '') + '  ' + U.fmtDateTime(r.taken) + '</div>' +
        '<div class="detail-img" data-pzlink="cmp"><div class="noimg" data-cam="' + r.cameraId + '" data-file="' + esc(r.file) + '"' + ledAttr(r.leds, ledIds) + '></div></div>' +
        (r.leds && r.leds.length ? areaSideHtml(r.leds, null, ledIds.map((x) => x.id)) : '') + '</div>';
    };
    const m = modal('<h2>見比べる</h2><div class="compare">' + box(a) + box(b) + '</div>' +
      '<div class="cmp-info" id="cmpInfo">違う所を調べています…</div>' +
      '<div class="acts"><button data-close>閉じる</button></div>', true);
    m.classList.add('fixed-modal');
    $('[data-close]', m).onclick = closeModal;
    await hydrate(m);
    let regions = null;
    try { regions = await compareDiff(a, b); } catch (err) { regions = null; }
    const info = $('#cmpInfo', m);
    if (!info) return; // 閉じられた
    const ledText = ledIds.length ? '<br>点灯・消灯が違う監視範囲: <b>' + ledIds.map((x) => esc(x.name)).join('、') + '</b>(下の一覧に色が付きます)' : '';
    if (!regions) { info.innerHTML = '写真が読めないので、違う所は調べられませんでした。' + ledText; return; }
    // 写真の上には何も描かない。違う所は数だけ伝える
    info.innerHTML = (regions.length ? '違う所が <b>' + regions.length + ' か所</b>あります。' : '目立った違いはありませんでした。') +
      '<span class="muted">写真の ' + CM.settings.numbers.compareMinPct + '% より小さい違いは数えません(設定で変えられます)。ホイールで2枚いっしょに拡大できます。</span>' + ledText;
  }

  function val(o, k) { return o && o[k] != null ? o[k] + '%' : '-'; }

  /* ---------- 設定タブ ---------- */
  function renderSettings(view) {
    if (!ui.draft) ui.draft = JSON.parse(JSON.stringify(CM.settings));
    const d = ui.draft;
    const n = d.numbers;
    const nt = d.notify;
    const numRow = (key, label, unit, min, max, step) => '<label>' + label + '</label><div><input type="number" data-num="' + key + '" value="' + esc(n[key]) + '" min="' + min + '" max="' + max + '" step="' + (step || 1) + '"> <span class="muted">' + unit + '</span></div>';
    const textRow = (key, label, hint) => '<label>' + label + '</label><div><input type="text" data-num="' + key + '" value="' + esc(n[key]) + '" style="width:200px"> <span class="muted">' + hint + '</span></div>';
    view.innerHTML =
      '<div class="settings">' +
      // 全般
      '<div class="panel"><h3>全般</h3><div class="form">' +
      '<label>このPCの初期設定</label><div class="row"><span class="muted">' + (CM.setupDoneAt() ? U.fmtDateTime(CM.setupDoneAt()) + ' に済み' : 'まだです') + '</span><button data-act="setup">初期設定を開く</button><span class="muted">PCの名前、カメラの写真のフォルダ、記録の保存先とフォルダ作り、通知の許可を、まとめて確かめます</span></div>' +
      '<label>アプリ名</label><input type="text" data-f="appName" value="' + esc(d.appName) + '">' +
      '<label>記録の保存先</label><div class="row"><span>' + esc(CM.backend ? CM.backend.label : '未接続') + '</span>' +
      '<button data-act="store-browser"' + (CM.backendKind === 'browser' ? ' disabled' : '') + '>ブラウザの中にする</button>' +
      '<button data-act="store-folder">フォルダを選ぶ</button></div>' +
      '<div class="full muted">記録は操作しているパソコンの中にだけ書きます。ツールのフォルダや社内の共有フォルダは選ばないでください。保存先を変えると、今の記録を新しい保存先へ写します。</div>' +
      '<label>このPCの名前</label><div class="row"><input type="text" id="pcNameSet" value="' + esc(CM.pc) + '" maxlength="40" placeholder="例: 事務所PC-1" style="width:220px"><button data-act="pc-save">このPCに覚えさせる</button></div>' +
      '<div class="full muted">対応の記録に、名前といっしょに付きます。ブラウザはパソコンの名前を読み取れないので、PCごとに一度だけ入れてもらい、このPCのブラウザが覚えます。名前は対応を記録するたびに入れます。どちらも自己申告なので、なりすましは防げません。</div>' +
      '</div></div>' +
      // エリア
      '<div class="panel"><h3>エリア</h3>' +
      d.areas.map((a, i) => '<div class="area-row"><input type="text" data-area-name="' + i + '" value="' + esc(a.name) + '" class="grow">' +
        '<button class="icon" data-area-up="' + i + '"' + (i === 0 ? ' disabled' : '') + ' title="上へ">↑</button><button class="icon danger" data-area-del="' + i + '" title="削除">×</button></div>').join('') +
      '<button data-act="area-add">＋ エリアを追加</button></div>' +
      // カメラ
      '<div class="panel wide"><h3>カメラ<span class="grow"></span><button data-act="addcam">＋ カメラを追加</button></h3>' +
      (CM.settings.cameras.length ? '<div class="row" style="margin-bottom:6px"><input type="search" id="setCamFilter" value="' + esc(ui.setFilter) + '" placeholder="名前・番号で絞り込み" style="width:240px"></div>' : '') +
      (CM.settings.cameras.length ? '<table class="list"><thead><tr><th>番号</th><th>名前</th><th>エリア</th><th>フォルダ</th><th>間隔</th><th>アラート</th><th>知らせ方</th><th>状態</th><th></th></tr></thead><tbody id="setCamRows">' +
        camRowsHtml() + '</tbody></table>'
        : '<div class="muted">カメラはまだありません。</div>') +
      '<div class="muted" style="margin-top:6px">カメラの追加・編集・削除はすぐに保存されます。</div></div>' +
      // 知らせ方
      '<div class="panel"><h3>知らせ方(一括)</h3><div class="form">' +
      '<label class="full"><input type="checkbox" data-n="all.on"' + (nt.all.on ? ' checked' : '') + '> <b>アラートが出たら知らせる</b></label>' +
      '<div class="full muted">下で選んだ方法で、すべてのカメラのアラートを知らせます。カメラごとに「知らせない」「このカメラだけ方法を選ぶ」にもできます(カメラの編集で変えます)。カメラごとの設定があれば、そちらが優先です。知らせなくても、アラートは一覧と履歴に残ります。</div>' +
      '<label><input type="checkbox" data-n="screen.on"' + (nt.screen.on ? ' checked' : '') + '> 画面</label><div class="row"><select data-n="screen.mode"><option value="sticky"' + (nt.screen.mode === 'sticky' ? ' selected' : '') + '>確認を押すまで出し続ける</option><option value="auto"' + (nt.screen.mode === 'auto' ? ' selected' : '') + '>数秒で消える</option></select><button data-test="screen">テスト</button></div>' +
      '<label><input type="checkbox" data-n="sound.on"' + (nt.sound.on ? ' checked' : '') + '> 音</label><div class="row"><select data-n="sound.type"><option value="beep"' + sel(nt.sound.type, 'beep') + '>ピッ</option><option value="chime"' + sel(nt.sound.type, 'chime') + '>チャイム</option><option value="alarm"' + sel(nt.sound.type, 'alarm') + '>警報</option></select>' +
      '<label>大きさ <input type="range" min="0" max="100" data-n="sound.volume" value="' + nt.sound.volume + '"></label><button data-test="sound">テスト</button></div>' +
      '<label><input type="checkbox" data-n="desktop.on"' + (nt.desktop.on ? ' checked' : '') + '> パソコンの通知</label><div class="row"><span class="muted">初めて使うときはブラウザが許可を求めます</span><button data-test="desktop">テスト</button></div>' +
      '<label><input type="checkbox" data-n="mailDraft.on"' + (nt.mailDraft.on ? ' checked' : '') + '> メール(下書き)</label><div class="row"><input type="text" data-n="mailDraft.to" value="' + esc(nt.mailDraft.to) + '" placeholder="宛先(複数はカンマ区切り)" class="grow"><button data-test="mailDraft">テスト</button></div>' +
      '<div class="full muted">メールソフトに下書きを開きます。送るのは人が「送信」を押したときです。</div>' +
      '<label><input type="checkbox" data-n="webhook.on"' + (nt.webhook.on ? ' checked' : '') + '> 送信先URL</label><div class="row"><input type="url" data-n="webhook.url" value="' + esc(nt.webhook.url) + '" placeholder="https://..." class="grow"><button data-test="webhook">テスト</button></div>' +
      '<div class="full muted">アラートの内容をJSONでこのURLへ送ります(メール送信サービスやチャットの受け口など)。</div>' +
      '</div></div>' +
      // 対応状況
      '<div class="panel"><h3>対応状況の段階</h3>' +
      d.stages.map((s, i) => '<div class="stage-row"><input type="color" data-stage-color="' + i + '" value="' + esc(s.color) + '"><input type="text" data-stage-name="' + i + '" value="' + esc(s.name) + '" class="grow">' +
        '<label><input type="checkbox" data-stage-done="' + i + '"' + (s.done ? ' checked' : '') + '> 対応済として扱う</label>' +
        '<button class="icon" data-stage-up="' + i + '"' + (i === 0 ? ' disabled' : '') + '>↑</button><button class="icon danger" data-stage-del="' + i + '"' + (d.stages.length <= 1 ? ' disabled' : '') + '>×</button></div>').join('') +
      '<button data-act="stage-add">＋ 段階を追加</button><div class="muted" style="margin-top:6px">新しいアラートは、いちばん上の「対応済として扱う」でない段階から始まります。</div></div>' +
      // 数値
      '<div class="panel wide"><h3>数値</h3><div class="form" style="grid-template-columns:260px 1fr 260px 1fr">' +
      numRow('defaultInterval', '取得の間隔の初期値(新しいカメラ)', '分', 1, 1440) +
      numRow('liveReload', '画面の読み直し間隔(ライブ・定期撮影)', '秒', 1, 3600) +
      numRow('defaultSens', 'アラートの感度の初期値', '%', 0.1, 100, 0.1) +
      numRow('pixelThreshold', '1画素を「違う」とみなす明るさの差', '(0〜255)', 1, 255) +
      numRow('compareMinPct', '見比べで「違う所」と数える最小の大きさ', '%(写真の面積に対して。これより小さい違いは数えない)', 0, 100, 0.01) +
      numRow('renotifyMin', '同じアラートを再び知らせるまでの間', '分', 0, 1440) +
      numRow('blinkPhotos', '点滅を見る写真の枚数', '枚(直近の何枚で点灯・消灯の入れ替わりを数えるか、3〜50)', 3, 50) +
      numRow('blinkSwaps', '点滅とする入れ替わりの回数', '回以上(枚数より少なく。多すぎると枚数−1回として扱う)', 2, 49) +
      numRow('recentAlerts', '最近のアラートの表示件数', '件', 1, 50) +
      numRow('tickerCount', '上の帯で順に出す最新のアラート', '件(0は出さない)', 0, 20) +
      numRow('tickerSec', '上の帯のアラートを替える間隔', '秒', 1, 600) +
      numRow('thumbs', '時系列のサムネイル枚数(1ページ)', '枚', 1, 60) +
      textRow('thumbIntervals', '時系列の表示間隔の選択肢', '分、カンマ区切り。0はすべて') +
      numRow('timelineMin', 'タイムラインの1目盛り', '分', 5, 1440) +
      textRow('liveSplits', 'ライブの分割数の選択肢', 'カンマ区切り') +
      numRow('toastSeconds', '画面の知らせを消すまでの秒数', '秒', 1, 600) +
      numRow('catchupMax', 'さかのぼって調べる最大枚数(開き直したとき)', '枚(カメラごと、0は調べない)', 0, 100000) +
      numRow('lateSec', '「確認が遅れました」と出すまでの遅れ', '秒', 10, 86400) +
      numRow('sharedReloadSec', '設定ファイルを読み直す間隔', '秒', 10, 86400) +
      numRow('cachePhotos', '写真の控えをこのPCに覚える枚数', '枚(元の写真が読めないときだけ表示に使う。0は覚えない)', 0, 100000) +
      numRow('cachePhotoW', '写真の控えの横の大きさ', '画素(これより大きい写真は縮めて覚える)', 160, 8000) +
      '</div></div>' +
      // 書き出し
      sharedPanel() +
      // キャッシュ
      '<div class="panel wide"><h3>このPCのキャッシュ</h3><div class="row"><span id="cacheInfo" class="grow muted">調べています…</span><button data-act="clear-cache">キャッシュを消す</button></div>' +
      '<div class="muted" style="margin-top:6px">開くたび・数秒ごとの読み直しのたびに全部の写真と記録を読み直さないよう、記録した写真の一覧と写真の更新日時をこのPCのブラウザに覚えています。写真のフォルダには何も書きません。消しても記録は消えず、次の確認で作り直します。名前が同じで中身だけ替わった写真は、「今すぐ取得」かキャッシュを消すと見つけます。<br>写真は、元の写真が読めるときはいつも元の写真を表示します。元の写真がフォルダから消された・このPCでフォルダを開けないときだけ、覚えておいた縮めた控えを表示し、写真の下に「控えの写真(画質が落ちます)」と出します。監視範囲を測るときは控えを使いません。</div></div>' +
      // 初期化
      '<div class="panel wide"><h3>初期化</h3><div class="row">' +
      '<label><input type="checkbox" id="rsSettings"> 設定(カメラ・エリア・アラートの段階など)</label>' +
      '<label><input type="checkbox" id="rsRecords" checked> 撮影記録とアラート</label>' +
      '<span class="grow"></span><button class="danger" data-act="reset-data">選んだものを初期化する</button></div>' +
      '<div class="muted" style="margin-top:6px">選んだものを消して最初の状態に戻します。押すと確認が出ます。このPCのキャッシュも消します。元の写真フォルダの写真、カメラの写真のフォルダと記録の保存先の場所、このPCの名前はそのままです。</div></div>' +
      '</div>' +
      '<div class="save-bar"><button class="primary" id="saveSettings">保存</button><button id="resetSettings">変更を取り消す</button><span class="muted" id="dirtyNote">' + (ui.draftDirty ? '保存していない変更があります' : '') + '</span></div>';
    showCacheInfo();
  }
  async function showCacheInfo() {
    const el = $('#cacheInfo');
    if (!el) return;
    const c = await CM.cacheInfo();
    const box = $('#cacheInfo');
    if (!box) return;
    box.textContent = !c.on ? 'デモではキャッシュを使いません。'
      : c.cams ? 'カメラ ' + c.cams + ' 台ぶん(記録した写真 ' + c.records + ' 枚、更新日時 ' + c.photos + ' 枚、写真の控え ' + c.copies + ' 枚)を覚えています。'
        : 'まだ何も覚えていません。';
  }

  function sel(a, b) { return a === b ? ' selected' : ''; }

  function markDirty() {
    ui.draftDirty = true;
    const n = $('#dirtyNote');
    if (n) n.textContent = '保存していない変更があります';
  }

  function readDraftFromForm(view) {
    const d = ui.draft;
    $$('[data-f]', view).forEach((el) => {
      if (el.dataset.f === 'users') d.users = el.value.split(/\n/).map((x) => x.trim()).filter(Boolean);
      else d[el.dataset.f] = el.value;
    });
    $$('[data-num]', view).forEach((el) => {
      const k = el.dataset.num;
      d.numbers[k] = el.type === 'number' ? U.clampNum(el.value, Number(el.min), Number(el.max), d.numbers[k]) : el.value;
    });
    $$('[data-n]', view).forEach((el) => {
      const [g, k] = el.dataset.n.split('.');
      d.notify[g][k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
    });
    $$('[data-area-name]', view).forEach((el) => { d.areas[+el.dataset.areaName].name = el.value.trim() || 'エリア'; });
    $$('[data-stage-name]', view).forEach((el) => { d.stages[+el.dataset.stageName].name = el.value.trim() || '段階'; });
    $$('[data-stage-color]', view).forEach((el) => { d.stages[+el.dataset.stageColor].color = el.value; });
    $$('[data-stage-done]', view).forEach((el) => { d.stages[+el.dataset.stageDone].done = el.checked; });
  }

  /* ---------- カメラの追加・編集 ---------- */
  async function cameraModal(camId) {
    if (!(await requirePc(camId ? 'カメラの編集' : 'カメラの追加'))) return;
    const isNew = !camId;
    const cam = isNew ? S.newCamera(CM.settings) : JSON.parse(JSON.stringify(CM.camera(camId)));
    if (isNew) cam.alerts.change.on = true;
    const demo = !!(root.CMDemo && root.CMDemo.active);
    const demoDirs = [];
    if (demo) for await (const [name, h] of root.CMDemo.sourceRoot.entries()) if (h.kind === 'directory') demoDirs.push(name);
    delete CM.tempDirs[cam.id];
    const a = cam.alerts;
    const HELP = {
      change: 'ひとつ前の写真と比べて',
      led: '監視範囲の点灯・消灯が変わったとき(監視範囲は下で描きます)',
      blink: '「点滅」を選んだ監視範囲が、直近の写真で何回も入れ替わったとき。「終わりも」を選んだ範囲は、点滅が終わった時もその時の点灯・消灯を添えて(枚数と回数は設定タブ)',
    };
    const alertRow = (t) => '<label><input type="checkbox" data-al="' + t.id + '"' + (a[t.id].on ? ' checked' : '') + '> ' + t.name + '</label><div>' +
      (t.id === 'led' || t.id === 'blink' ? '<span class="muted">' + HELP[t.id] + '</span>' : '<span class="muted">' + HELP[t.id] + '、</span><input type="number" data-sens="' + t.id + '" value="' + a[t.id].sens + '" min="0.1" max="100" step="0.1" aria-label="感度(%)"> <span class="muted">% 以上が変わったら知らせる(小さいほど敏感)</span>') + '</div>';
    const m = modal(
      '<h2>' + (isNew ? 'カメラを追加' : 'カメラを編集') + '</h2>' +
      '<div class="form">' +
      '<label>番号</label><input type="number" id="cNo" value="' + cam.no + '" min="1" max="9999">' +
      '<label>名前</label><input type="text" id="cName" value="' + esc(cam.name) + '">' +
      '<label>エリア</label><select id="cArea">' + CM.settings.areas.map((x) => '<option value="' + x.id + '"' + sel(cam.areaId, x.id) + '>' + esc(x.name) + '</option>').join('') + '</select>' +
      '<label>写真のフォルダ</label><input type="text" id="cPath" value="' + esc(cam.path || '') + '" placeholder="例: \\\\server\\camera\\camera01 または D:\\写真\\camera01" spellcheck="false">' +
      '<label>このPCで</label><div class="row"><span id="cDirName">' + esc(CM.camHasFolder(cam) ? '選んであります(' + (CM.camDirs[cam.id] ? CM.camDirs[cam.id].name : CM.camFolderLabel(cam)) + ')' : 'まだ選んでいません') + '</span>' +
      (demo ? '<select id="cDemoDir" aria-label="デモのフォルダ"><option value="">デモのフォルダを選ぶ</option>' + demoDirs.map((d) => '<option value="' + esc(d) + '"' + (cam.folder === d ? ' selected' : '') + '>' + esc(d) + '</option>').join('') + '</select>'
        : '<button class="primary" id="cPickDir">' + ICON.folder + ' ' + (CM.camHasFolder(cam) ? 'フォルダを選び直す' : 'このフォルダを選ぶ') + '</button>') +
      '<button id="cTest">この設定で1枚読む</button></div>' +
      '<div class="full muted" id="cTestOut">写真が入っているフォルダの絶対パスを入れます(全員で同じ設定になります)。ブラウザはパスからフォルダを開けないので、各PCで一度だけ「このフォルダを選ぶ」でそのフォルダを選びます。選んだフォルダはそのPCが覚えます。ファイル名の決まりはなく、更新日時がいちばん新しい写真(jpg・png・bmp など)を使います。すぐ下に写真がなければ、中のフォルダ(日付ごとのフォルダなど)まで探します。</div>' +
      '<label>取得の間隔</label><div><input type="number" id="cInt" value="' + cam.interval + '" min="1" max="1440"> <span class="muted">分ごと(0時からの区切りで取得)</span></div>' +
      '<label>取得</label><label><input type="checkbox" id="cEnabled"' + (cam.enabled ? ' checked' : '') + '> 取得する(外すと一時停止)</label>' +
      '<div class="full"><h3 style="margin:12px 0 6px">アラート</h3></div>' +
      S.ALERT_TYPES.map(alertRow).join('') +
      '<div class="full"><h3 style="margin:12px 0 6px">このカメラの知らせ方</h3></div>' +
      '<label>知らせ方</label><div><select id="cNotify">' +
      '<option value="default"' + sel(cam.notify.mode, 'default') + '>一括の設定に従う(いまは ' + esc(globalNotifyText()) + ')</option>' +
      '<option value="off"' + sel(cam.notify.mode, 'off') + '>このカメラは知らせない(アラートは記録だけ)</option>' +
      '<option value="custom"' + sel(cam.notify.mode, 'custom') + '>このカメラだけ方法を選ぶ</option></select>' +
      '<div id="cNotifyWays" class="row" style="margin-top:6px' + (cam.notify.mode === 'custom' ? '' : ';display:none') + '">' +
      S.NOTIFY_WAYS.map((k) => '<label><input type="checkbox" data-cn="' + k + '"' + (cam.notify.ways[k] ? ' checked' : '') + '> ' + WAY_NAME[k] + '</label>').join('') +
      '<span class="muted">音の種類やメールの宛先などは、設定タブの「知らせ方」のものを使います。</span></div></div>' +
      '<label>マスター写真</label><div><div class="row"><span id="cMasterInfo"></span></div>' +
      '<div class="row" style="margin-top:4px"><button id="cMasterShown">表示中の写真にする</button><button id="cMasterFile">ファイルから選ぶ</button><input type="file" id="cMasterInput" accept="image/*" style="display:none"></div>' +
      '<div class="muted">監視範囲はこの写真で描きます。保存すると、ツールのフォルダの master フォルダにカメラ名のファイル名で写します。</div></div>' +
      '<label>監視範囲</label><div><div class="muted" style="margin-bottom:6px">LEDなどの明るさを見る場所です。いくつでも置けます。範囲の中の明るさ(0〜255)がしきい値より上なら「点灯」、以下なら「消灯」です。<br>' +
      '「確認」を押すと、マスター写真が大きな画面で開き、拡大しながら数画素の大きさまで描いたり直したりできます。一覧の行を右クリックすると消せます。</div>' +
      '<div class="row"><button class="primary" id="cLedEdit">確認</button>' + (isNew ? '' : '<button id="cRecheck">記録を検査し直す</button>') + '<span class="muted" id="cPhotoInfo">写真を読み込んでいます…</span></div>' +
      '<div id="ledTable" style="margin-top:6px"></div><div id="ledPrev"></div></div>' +
      '</div>' +
      '<div class="acts">' + (isNew ? '' : '<button class="danger" id="cDel">削除</button><span class="grow"></span>') + '<button id="cCancel">やめる</button><button class="primary" id="cSave">' + (isNew ? '追加する' : '保存する') + '</button></div>', true);

    const collect = () => {
      cam.no = parseInt($('#cNo', m).value, 10) || cam.no;
      cam.name = $('#cName', m).value.trim() || ('カメラ' + cam.no);
      cam.path = $('#cPath', m).value.trim();
      cam.areaId = $('#cArea', m).value;
      cam.interval = U.clampNum($('#cInt', m).value, 1, 1440, cam.interval);
      cam.enabled = $('#cEnabled', m).checked;
      $$('[data-al]', m).forEach((el) => { cam.alerts[el.dataset.al].on = el.checked; });
      $$('[data-sens]', m).forEach((el) => { cam.alerts[el.dataset.sens].sens = U.clampNum(el.value, 0.1, 100, cam.alerts[el.dataset.sens].sens); });
      cam.notify = { mode: $('#cNotify', m).value, ways: {} };
      $$('[data-cn]', m).forEach((el) => { cam.notify.ways[el.dataset.cn] = el.checked; });
      cam.leds = leds.map((l) => Object.assign({}, l, { name: (l.name || '').trim() || '監視範囲' }));
      return cam;
    };

    /* ---- 監視範囲 ---- */
    let leds = (cam.leds || []).map((l) => Object.assign({}, l, { rect: Object.assign({}, l.rect) }));
    let ledFile = null;
    let ledMeas = {};
    let ledLum = {}; // 監視範囲ごとの画素の明るさ(明るい所・暗い所の色分け用)
    let ledUrl = null, ledName = '';
    let masterPending = null; // 選んだがまだ写していないマスター写真 { blob, from }
    let masterMissing = false;
    const remeasure = async () => {
      ledMeas = {};
      ledLum = {};
      if (!ledFile || !leds.length) return;
      try { (await CM.measureLeds(ledFile, leds)).forEach((r) => { ledMeas[r.id] = r; }); } catch (e) { ledMeas = {}; }
      try { ledLum = await CM.ledLums(ledFile, leds); } catch (e) { ledLum = {}; }
    };
    const ledNow = (l) => {
      const ms = ledMeas[l.id];
      if (!ms) return { v: null, on: null };
      const v = S.applyEv(ms.raw != null ? ms.raw : ms.v, l.ev, l.ct); // 露出・コントラストを変えたら、測り直さずにすぐ出す
      return { v: v, on: v > l.threshold };
    };
    /* 監視範囲の部分だけを、露出とコントラストを掛けた明るさで見せる小さな見本。右は明るい所(緑)と暗い所(濃い灰色)の色分け */
    const evTile = (l) => {
      if (!ledUrl) return '<span class="muted">-</span>';
      const r = l.rect;
      const bx = r.w < 1 ? (r.x / (1 - r.w)) * 100 : 0, by = r.h < 1 ? (r.y / (1 - r.h)) * 100 : 0;
      return '<div class="ev-tile" data-ev-tile="' + l.id + '" style="background-image:url(' + ledUrl + ');background-size:' + (100 / Math.max(r.w, 0.001)) + '% ' + (100 / Math.max(r.h, 0.001)) + '%;background-position:' + bx + '% ' + by + '%;filter:' + S.lightCss(l.ev, l.ct) + '"></div>' +
        '<canvas class="ev-tile map-tile" data-lt-map="' + l.id + '" width="1" height="1" title="明るい所(緑)と暗い所(濃い灰色)。露出とコントラストを掛けた画素ごとの明るさを、しきい値と比べて塗っています"></canvas>';
    };
    const drawMap = (l) => {
      const cv = $('[data-lt-map="' + l.id + '"]', m), sh = $('[data-lt-share="' + l.id + '"]', m);
      const s = paintLightMap(cv, ledLum[l.id], l.ev, l.ct, l.threshold);
      if (sh) sh.textContent = shareText(s);
    };
    const renderLedTable = () => {
      const box = $('#ledTable', m);
      if (!leds.length) {
        const chOn = $('input[data-al="change"]', m) ? $('input[data-al="change"]', m).checked : cam.alerts.change.on;
        box.innerHTML = '<div class="muted">まだ監視範囲がありません。監視範囲を描かないときは、アラートの「前回からの大きな変化」で、前回の1枚と今回の1枚を写真全体で比べます。</div>' +
          (chOn ? '' : '<div class="chg-note" style="margin-top:4px">いまは「前回からの大きな変化」が外れています。監視範囲を使わないなら、上で選んでください。</div>');
        return;
      }
      box.innerHTML = '<table class="list led-edit"><thead><tr><th>名前</th><th>見え方・明暗</th><th>露出・コントラスト</th><th>いまの明るさ</th><th>しきい値</th><th>判定</th><th>アラーム</th></tr></thead><tbody>' +
        leds.map((l, i) => {
          const n = ledNow(l);
          return '<tr data-led-row="' + i + '" title="右クリックで消せます"><td><input type="text" data-led-name="' + i + '" value="' + esc(l.name) + '" maxlength="40" style="width:110px" aria-label="監視範囲の名前"></td>' +
            '<td><div class="lt-tiles">' + evTile(l) + '</div><div class="lt-share muted" data-lt-share="' + l.id + '"></div></td>' +
            '<td class="ev-cell">' + lightCtl('data-led', i, l.ev, l.ct, true) + '</td>' +
            '<td data-led-v="' + i + '">' + (n.v == null ? '<span class="muted">写真を出すと出ます</span>' : n.v) + '</td>' +
            '<td><input type="number" data-led-th="' + i + '" value="' + l.threshold + '" min="0" max="255" step="1" style="width:76px" aria-label="しきい値(0〜255)"></td>' +
            '<td data-led-on="' + i + '">' + ledChip(n.on) + '</td>' +
            '<td>' + alertWaySelect('data-led-way', i, l.alertOn) + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<div class="muted" style="margin-top:4px">露出を上げると暗い光も明るく測り、下げると明るすぎる所を抑えます。コントラストを上げると、明るい所はより明るく、暗い所はより暗く測ります(1.0 がそのまま)。点灯と消灯の明るさが離れるように露出とコントラストを決め、その間にしきい値を置いてください。写真そのものは変えません。</div>' +
        '<div class="muted" style="margin-top:4px">「見え方・明暗」の右の小さな絵は、範囲の中でしきい値より明るい所を緑、暗い所を濃い灰色で塗ったものです。判定は今までどおり範囲全体の平均の明るさで決めます。</div>' +
        '<div class="muted" style="margin-top:4px">アラームは、監視範囲ごとに「両方」「消灯→点灯」「点灯→消灯」から選べます。選んでいない変わり方では、アラートを出しません。「点滅」に印を付けた範囲は、直近の写真で何回も入れ替わったら「点滅」のアラームを1件出し、点滅している間は入れ替わりごとのアラートを出しません(枚数と回数は設定タブ)。保存すると、これまでの記録にも当てるか聞きます。</div>';
      leds.forEach(drawMap);
    };
    /* 露出・コントラストをつまみで動かす間は、表を作り直さずに数と見本だけ変える(つまみをつかんだままにする)。kind は ev / ct */
    const setEvLive = (i, val, fromRange, kind) => {
      const l = leds[i];
      if (!l) return;
      kind = kind || 'ev';
      if (kind === 'ct') l.ct = S.cleanCt(val); else l.ev = S.cleanEv(val);
      const n = ledNow(l);
      const t = $('[data-ev-tile="' + l.id + '"]', m);
      if (t) t.style.filter = S.lightCss(l.ev, l.ct);
      drawMap(l);
      const vc = $('[data-led-v="' + i + '"]', m);
      if (vc && n.v != null) vc.textContent = n.v;
      const oc = $('[data-led-on="' + i + '"]', m);
      if (oc) oc.innerHTML = ledChip(n.on);
      const other = $(fromRange ? '[data-led-' + kind + 'n="' + i + '"]' : '[data-led-' + kind + '="' + i + '"]', m);
      if (other) other.value = kind === 'ct' ? l.ct : l.ev;
      renderLedPrev();
    };
    /* 写真の上に監視範囲を重ねた小さな見本 */
    const renderLedPrev = () => {
      const box = $('#ledPrev', m);
      if (!ledUrl) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="fe-prev"><img src="' + ledUrl + '" alt=""></div><div class="muted" style="margin-top:4px">' + esc(ledName) + ' で測っています。</div>';
      const pv = $('.fe-prev', box);
      attachOverlay(pv, $('img', pv), null, leds.map((l) => { const n = ledNow(l); return { id: l.id, name: l.name, rect: l.rect, v: n.v, on: n.on }; }), null);
    };
    renderLedTable();
    m.addEventListener('input', (e) => {
      const el = e.target;
      if (el.dataset.ledName != null) { leds[+el.dataset.ledName].name = el.value; }
      if (el.dataset.ledEv != null) setEvLive(+el.dataset.ledEv, el.value, true);
      if (el.dataset.ledEvn != null && el.value !== '' && isFinite(+el.value)) setEvLive(+el.dataset.ledEvn, el.value, false);
      if (el.dataset.ledCt != null) setEvLive(+el.dataset.ledCt, el.value, true, 'ct');
      if (el.dataset.ledCtn != null && el.value !== '' && isFinite(+el.value)) setEvLive(+el.dataset.ledCtn, el.value, false, 'ct');
    });
    m.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.ledWay != null) {
        const l = leds[+el.dataset.ledWay];
        if (l) l.alertOn = S.cleanAlertOn(el.value);
      }
      if (el.dataset.ledTh != null) {
        const l = leds[+el.dataset.ledTh];
        l.threshold = U.clampNum(el.value, 0, 255, l.threshold);
        renderLedTable();
        renderLedPrev();
      }
      if (el.dataset.ledEv != null || el.dataset.ledEvn != null) {
        const i = +(el.dataset.ledEv != null ? el.dataset.ledEv : el.dataset.ledEvn);
        if (leds[i]) leds[i].ev = S.cleanEv(el.value);
        renderLedTable();
        renderLedPrev();
      }
      if (el.dataset.ledCt != null || el.dataset.ledCtn != null) {
        const i = +(el.dataset.ledCt != null ? el.dataset.ledCt : el.dataset.ledCtn);
        if (leds[i]) leds[i].ct = S.cleanCt(el.value);
        renderLedTable();
        renderLedPrev();
      }
    });
    m.addEventListener('change', (e) => {
      if (e.target.dataset.ledName != null) renderLedPrev();
      if (e.target.dataset.al === 'change' && !leds.length) renderLedTable();
    });
    // 一覧の行を右クリック: その監視範囲を消す
    m.addEventListener('contextmenu', (e) => {
      const tr = e.target.closest ? e.target.closest('[data-led-row]') : null;
      if (!tr) return;
      e.preventDefault();
      const i = +tr.dataset.ledRow;
      showCtx(e.clientX, e.clientY, [
        { label: '「' + leds[i].name + '」を消す', danger: true, run: () => { leds.splice(i, 1); renderLedTable(); renderLedPrev(); } },
      ]);
    });

    $('#cCancel', m).onclick = () => { delete CM.tempDirs[cam.id]; closeModal(); };
    /* フォルダを選んだら、その場で1枚読んで見せる(保存するまでは、このカメラには決めない) */
    const onDir = async (h, quiet) => {
      const path = $('#cPath', m).value.trim();
      if (!quiet && CM.leafDiffers(path, h) && !(await ask('選んだフォルダ「' + h.name + '」は、写真のフォルダのパスの最後「' + CM.pathLeaf(path) + '」と名前が違います。選び間違いかもしれません。このフォルダを使いますか。', '使う'))) return;
      CM.tempDirs[cam.id] = h;
      $('#cDirName', m).textContent = '選びました(' + h.name + ')' + (CM.leafDiffers(path, h) ? ' ※パスの最後と名前が違います' : '');
      const out = $('#cTestOut', m);
      out.textContent = '読み込み中…';
      out.textContent = folderTestText(await CM.inspectFolder(cam));
      ledFile = null;
      if (await loadPhoto()) await showLeds();
    };
    if ($('#cPickDir', m)) $('#cPickDir', m).onclick = async () => {
      try { await onDir(await CM.pickCamFolder()); } catch (e) { if (!(e && e.name === 'AbortError')) tell('フォルダを選べませんでした: ' + ((e && e.message) || e)); }
    };
    if ($('#cDemoDir', m)) $('#cDemoDir', m).onchange = async (e) => {
      if (!e.target.value) return;
      cam.folder = e.target.value; // デモは作り物のフォルダの名前で持つ
      $('#cPath', m).value = 'D:\\カメラ写真\\' + e.target.value;
      await onDir(await root.CMDemo.sourceRoot.getDirectoryHandle(e.target.value), true);
      delete CM.tempDirs[cam.id];
    };
    $('#cNotify', m).onchange = (e) => { $('#cNotifyWays', m).style.display = e.target.value === 'custom' ? '' : 'none'; };
    $('#cTest', m).onclick = async () => {
      const out = $('#cTestOut', m);
      out.textContent = '読み込み中…';
      try {
        out.textContent = folderTestText(await CM.inspectFolder(collect()));
      } catch (e) {
        out.textContent = 'フォルダが開けません(' + (e && e.message ? e.message : e) + ')。';
      }
    };
    $('#cSave', m).onclick = async () => {
      collect();
      if (!demo && !cam.path) { tell('写真のフォルダの絶対パスを入れてください(例: D:\\写真\\camera01)。'); return; }
      if (!/^([A-Za-z]:[\\/]|\\\\|\/)/.test(cam.path) && !demo) { tell('写真のフォルダは「D:\\写真\\camera01」や「\\\\サーバー名\\共有名\\camera01」のような絶対パスで入れてください。'); return; }
      if (!demo && !CM.tempDirs[cam.id] && !CM.camHasFolder(cam)) { tell('このPCで「このフォルダを選ぶ」を押して、そのパスのフォルダを選んでください。'); return; }
      const pickedDir = CM.tempDirs[cam.id];
      if (CM.settings.cameras.some((c) => c.no === cam.no && c.id !== cam.id)) { tell('番号 ' + cam.no + ' はほかのカメラが使っています。別の番号にしてください。'); return; }
      if (masterPending) {
        try { await CM.setMaster(cam, masterPending.blob, masterPending.from, CM.settings.cameras); masterPending = null; }
        catch (e) { tell('マスター写真を写せませんでした(' + ((e && e.message) || e) + ')。ツールのフォルダに書き込めるか確かめてください。'); return; }
      }
      const next = JSON.parse(JSON.stringify(CM.settings));
      const i = next.cameras.findIndex((c) => c.id === cam.id);
      const ledsBefore = i >= 0 ? ledKey(next.cameras[i].leds) : null;
      if (i >= 0) next.cameras[i] = cam; else next.cameras.push(cam);
      await CM.applySettings(next);
      if (pickedDir) await CM.setCamFolder(cam.id, pickedDir);
      if (ui.draft) ui.draft.cameras = JSON.parse(JSON.stringify(CM.settings.cameras));
      closeModal();
      if (isNew) {
        selectCam(cam.id); toast('「' + cam.name + '」を追加しました。', 'info', { seconds: 4 });
        // フォルダにある写真の取り込みを、すぐ始める(次の撮影の時刻を待たない)
        const added = CM.camera(cam.id);
        if (added && CM.camReady(added)) CM.check(added, Date.now()).catch((e) => console.error(e));
      }
      else render();
      // 監視範囲を変えたら、これまでの記録を検査し直すか聞く
      if (!isNew && ledsBefore !== ledKey(cam.leds)) await offerRecheck(cam.id, '監視範囲が変わりました。');
    };
    if ($('#cRecheck', m)) $('#cRecheck', m).onclick = async () => {
      const saved = CM.camera(cam.id);
      if (!saved) return;
      if (ledKey(saved.leds) !== ledKey(leds)) { tell('監視範囲を変えています。先に「保存する」を押してください。保存のあとで、検査し直すか聞きます。'); return; }
      closeModal();
      await offerRecheck(cam.id, '');
    };
    if ($('#cDel', m)) $('#cDel', m).onclick = async () => {
      if (!(await ask(DEL_MSG(cam.name), '削除する', { danger: true }))) return;
      await deleteCamera(cam.id);
      closeModal();
    };
    const useLedBlob = (blob, name) => {
      ledFile = blob;
      if (ledUrl) URL.revokeObjectURL(ledUrl);
      ledUrl = URL.createObjectURL(blob);
      ledName = name;
    };
    /* マスター写真の欄 */
    const showMaster = () => {
      const box = $('#cMasterInfo', m);
      if (!box) return;
      const c = collect();
      const store = CM.masterStore();
      $('#cMasterShown', m).disabled = $('#cMasterFile', m).disabled = !store;
      if (!store) { box.innerHTML = '<span class="warn-text">ツールのフォルダを選ぶと設定できます。</span>'; return; }
      if (masterPending) {
        const f = CM.masterFileName(c, CM.masterExt(masterPending.from, masterPending.blob.type), CM.settings.cameras);
        box.innerHTML = '<b>' + esc(masterPending.from) + '</b><span class="muted">(保存すると master/' + esc(f) + ' に写します)</span>';
        return;
      }
      if (!c.master) { box.innerHTML = '<span class="warn-text">未設定です。表示中の写真か、ファイルから選んでください。</span>'; return; }
      if (masterMissing) { box.innerHTML = '<span class="warn-text">master/' + esc(c.master.file) + ' が見つかりません。選び直してください。</span>'; return; }
      const f = CM.masterFileName(c, CM.masterExt(c.master.file), CM.settings.cameras);
      box.innerHTML = '<b>master/' + esc(c.master.file) + '</b>' + (f.toLowerCase() !== c.master.file.toLowerCase() ? '<span class="muted">(保存すると ' + esc(f) + ' に名前を変えます)</span>' : '') +
        (c.master.from ? '<span class="muted">(元: ' + esc(c.master.from) + ')</span>' : '');
    };
    /* 描くもとにする写真: マスター写真。未設定なら、定期撮影で表示中の写真(なければフォルダのいちばん新しい写真) */
    const loadPhoto = async () => {
      const c = collect();
      let note = '';
      if (masterPending) {
        useLedBlob(masterPending.blob, 'マスター写真にする写真 ' + masterPending.from);
        $('#cPhotoInfo', m).textContent = ledName;
        showMaster();
        return { blob: masterPending.blob };
      }
      masterMissing = false;
      if (c.master) {
        const b = await CM.readMaster(c);
        if (!m.isConnected) return null;
        if (b) {
          useLedBlob(b, 'マスター写真 ' + c.master.file);
          $('#cPhotoInfo', m).textContent = ledName;
          showMaster();
          return { blob: b };
        }
        masterMissing = true;
        note = 'マスター写真が見つからないので、';
      } else note = 'マスター写真が未設定なので、';
      showMaster();
      const got = await CM.shownPhoto(c, shownRecord(cam.id));
      if (!m.isConnected) return null;
      if (!got) { $('#cPhotoInfo', m).textContent = CM.camHasFolder(cam) || CM.tempDirs[cam.id] ? '写真を読めませんでした。「この設定で1枚読む」で理由を確かめられます。' : '写真のフォルダを選ぶと、ここに写真が出ます。'; return null; }
      useLedBlob(got.blob, (got.shown ? '定期撮影で表示中の写真 ' : 'フォルダのいちばん新しい写真 ') + got.name);
      $('#cPhotoInfo', m).textContent = note + ledName + (got.at ? '(' + U.fmtDateTime(got.at) + ')' : '') + ' で描きます。';
      return got;
    };
    const pickMaster = async (blob, from) => {
      masterPending = { blob: blob, from: from };
      await loadPhoto();
      await showLeds();
    };
    $('#cMasterShown', m).onclick = async () => {
      const got = await CM.shownPhoto(collect(), shownRecord(cam.id));
      if (!got) { tell('写真を読めませんでした。先に写真のフォルダを選んでください。'); return; }
      await pickMaster(got.blob, got.name);
    };
    $('#cMasterFile', m).onclick = () => $('#cMasterInput', m).click();
    $('#cMasterInput', m).onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      if (!/^image\//.test(f.type || '') && !U.isImageName(f.name)) { tell('写真のファイルを選んでください。'); return; }
      await pickMaster(f, f.name);
    };
    $('#cName', m).addEventListener('input', showMaster);
    const showLeds = async () => { await remeasure(); renderLedTable(); renderLedPrev(); };
    (async () => { if (await loadPhoto()) await showLeds(); })();
    $('#cLedEdit', m).onclick = async () => {
      if (!ledFile && !(await loadPhoto())) { tell('写真を読めませんでした。先に写真のフォルダを選んでください。'); return; }
      if (!masterPending && (!cam.master || masterMissing)) toast('マスター写真が' + (masterMissing ? '見つかりません' : '未設定です') + '。上の「マスター写真」で選んでください。', 'info', { seconds: 5 });
      const res = await frameEditor({ kind: 'led', title: '監視範囲の確認(' + cam.name + ')', url: ledUrl, name: ledName, frames: leds, makeNew: (list, r) => S.newLed(list, r) });
      if (res) leds = res;
      await showLeds();
    };
  }

  /* 監視範囲の比べる部分(場所・しきい値・数)。名前だけの変更では検査し直さない */
  function ledKey(list) { return JSON.stringify((list || []).map((l) => [l.id, l.rect, l.threshold, S.cleanEv(l.ev), S.cleanCt(l.ct), S.cleanAlertOn(l.alertOn)])); }
  /* これまでの記録を、今の監視範囲で検査し直すか聞いて、始める */
  async function offerRecheck(camId, lead) {
    const cam = CM.camera(camId);
    if (!cam) return;
    const n = await CM.recheckCount(camId);
    if (!n) { if (!lead) tell('このカメラには、検査し直す記録がまだありません。'); return; }
    if (!(await ask(lead + '「' + cam.name + '」のこれまでの記録 ' + n + ' 件を、今の監視範囲で古い順に検査し直しますか？' +
      '写真のフォルダは読むだけです。アラートの一覧と対応の記録は変えず、新しい知らせも出しません。', '検査し直す'))) return;
    CM.recheck(camId).then((res) => { if (res) render(); }).catch((e) => { console.error(e); toast('検査し直せませんでした: ' + e.message, 'fail', { seconds: 6 }); });
    render();
  }

  /* 写真を全部取得し直して、検査し直す(カメラの右クリック)。始める前に確かめる */
  async function offerReload(camId) {
    const cam = CM.camera(camId);
    if (!cam) return;
    if (!CM.camReady(cam)) { tell('「' + cam.name + '」の写真のフォルダを、このPCでまだ開けません。先にフォルダを選んでください。'); return; }
    if (CM.reloading[camId] || CM.rechecking[camId]) { tell('「' + cam.name + '」はいま取得し直し・検査し直しの途中です。終わるまでお待ちください。'); return; }
    if (!(await ask('「' + cam.name + '」のフォルダの写真を全部読み直し、記録を作り直してから、今の監視範囲で全部検査し直しますか？' +
      '同じ写真の記録は1件だけにします(2件以上あれば1件にまとめます)。記録のない写真だけ足します。写真のフォルダは読むだけで、何も書かず消しません。' +
      'アラートの一覧と対応の記録は消さず、新しいアラートはアラートタブに入れます(通知は出しません)。', '取得し直す'))) return;
    CM.reloadAll(camId).then((res) => {
      if (res && res.error === 'folder') toast('写真のフォルダを開けませんでした。', 'fail', { seconds: 6 });
      else if (!res) tell('「' + cam.name + '」はいま確認の途中です。少し待ってから、もう一度押してください。');
      render();
    }).catch((e) => { console.error(e); toast('取得し直せませんでした: ' + e.message, 'fail', { seconds: 6 }); });
    render();
  }

  /* 定期撮影でいま表示中の、このカメラの記録(写真があるもの) */
  function shownRecord(camId) {
    if (ui.camId !== camId) return null;
    const recs = CM.recordsFor(camId, ui.day).filter((r) => r.result !== 'fail' && r.file);
    return recs.find((r) => r.id === ui.recId) || (ui.recId ? null : recs.sort((a, b) => b.taken - a.taken)[0]) || null;
  }

  /* 小さな右クリックメニュー。items: [{ label, danger, run }] */
  function showCtx(x, y, items) {
    const menu = document.createElement('div');
    menu.className = 'ctx';
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    menu.innerHTML = items.map((it, i) => '<div data-ci="' + i + '"' + (it.danger ? ' style="color:#ffb3b5"' : '') + '>' + esc(it.label) + '</div>').join('');
    $('#ctxRoot').innerHTML = '';
    $('#ctxRoot').appendChild(menu);
    menu.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const it = items[+ev.target.dataset.ci];
      $('#ctxRoot').innerHTML = '';
      if (it) it.run();
    });
  }
  ui.showCtx = showCtx;
  ui.hydrate = hydrate;

  // ---- 一覧の列幅 ----
  // 見出しの右端をドラッグすると列の幅が変わる。このPCのブラウザが一覧ごとに覚える。
  // 右端をダブルクリックすると、その一覧は元の幅に戻る。
  const COLW_KEY = 'cm.colw';
  const COLW_MIN = 36;
  function colwAll() {
    try { const o = JSON.parse(localStorage.getItem(COLW_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  }
  function colwSave(key, ws) {
    const all = colwAll();
    if (ws) all[key] = ws; else delete all[key];
    try { localStorage.setItem(COLW_KEY, JSON.stringify(all)); } catch (e) {}
  }
  function colwKey(t) {
    const kind = [...t.classList].filter((c) => c !== 'list' && c !== 'colr-fixed').sort().join('.') || 'list';
    return kind + ':' + [...t.tHead.rows[0].cells].map((c) => c.textContent.trim()).join('|');
  }
  function colwApply(t, ws) {
    const ths = [...t.tHead.rows[0].cells];
    t.classList.add('colr-fixed');
    ths.forEach((th, i) => { th.style.width = ws[i] + 'px'; });
    t.style.width = ws.reduce((a, b) => a + b, 0) + 'px';
  }
  function colwClear(t) {
    t.classList.remove('colr-fixed');
    t.style.width = '';
    [...t.tHead.rows[0].cells].forEach((th) => { th.style.width = ''; });
  }
  function setupColResize(t) {
    if (!t.tHead || !t.tHead.rows[0] || t.dataset.colr) return;
    t.dataset.colr = '1';
    const ths = [...t.tHead.rows[0].cells];
    const key = colwKey(t);
    const saved = colwAll()[key];
    if (Array.isArray(saved) && saved.length === ths.length && saved.every((n) => typeof n === 'number' && n > 0)) colwApply(t, saved);
    ths.forEach((th, i) => {
      const h = document.createElement('span');
      h.className = 'colr';
      h.dataset.colr = String(i);
      h.title = 'ドラッグで幅を変える(ダブルクリックで元に戻す)';
      h.addEventListener('click', (e) => { e.stopPropagation(); });
      h.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); colwClear(t); colwSave(key, null); });
      h.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const ws = ths.map((c) => Math.max(COLW_MIN, Math.round(c.getBoundingClientRect().width) || Number(parseFloat(c.style.width)) || 80));
        colwApply(t, ws);
        const startX = e.clientX, startW = ws[i];
        document.body.classList.add('colr-drag');
        const move = (ev) => { ws[i] = Math.max(COLW_MIN, Math.round(startW + ev.clientX - startX)); colwApply(t, ws); };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          document.body.classList.remove('colr-drag');
          colwSave(key, ws.slice());
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
      th.appendChild(h);
    });
  }
  function scanTables(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.matches && node.matches('table.list')) setupColResize(node);
    if (node.querySelectorAll) node.querySelectorAll('table.list').forEach(setupColResize);
  }
  ui.setupColResize = setupColResize;
  new MutationObserver((muts) => { muts.forEach((m) => m.addedNodes.forEach(scanTables)); }).observe(document.documentElement, { childList: true, subtree: true });
  if (document.body) scanTables(document.body); else document.addEventListener('DOMContentLoaded', () => scanTables(document.body));

  /* ---------- パネルの幅・高さ ----------
   * パネルの境目(縦の細い帯)をドラッグすると幅、下の端をドラッグすると高さが変わる。ダブルクリックで元に戻す。
   * 大きさはこのPCのブラウザに覚える(写真や画面を切り替えても同じ大きさのまま)。
   * mode: grid は並んだ列の割合、left / right は target(左端・右端のパネル)の幅を変える。h は高さも変える */
  const PSZ_KEY = 'cm.panels';
  const PSZ = [
    { sel: '.layout', key: 'side', mode: 'left', target: '.side', min: 180, max: 560 },
    { sel: '.shoot-top', key: 'shootTop', mode: 'grid', h: true, hmin: 300, hmax: 1600 },
    { sel: '.shoot-top .main-row', key: 'mainRow', mode: 'right', target: '.area-side', min: 180, max: 900 },
    { sel: '.shoot-mid', key: 'shootMid', mode: 'grid' },
    { sel: '.split', key: 'split', mode: 'grid', narrow: 1280 },
    { sel: '.al-photo', key: 'alPhoto', mode: 'right', target: '.area-side', min: 180, max: 900, h: true, hmin: 240, hmax: 1600 },
    { sel: '.stats-grid', key: 'stats', mode: 'grid' },
    { sel: '.settings', key: 'settings', mode: 'grid' },
    { sel: '.compare', key: 'compare', mode: 'grid' },
    { sel: '.fe-body', key: 'fe', mode: 'right', target: '.fe-side', min: 240, max: 1000 },
  ];
  const PSZ_COL_MIN = 160;
  function pszAll() { try { return JSON.parse(localStorage.getItem(PSZ_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function pszSave(key, v) {
    const all = pszAll();
    if (v == null) delete all[key]; else all[key] = v;
    try { localStorage.setItem(PSZ_KEY, JSON.stringify(all)); } catch (e) { /* 覚えられなくてよい */ }
  }
  /* 並んだ列の幅(画素)。読めないときは null */
  function pszCols(c) {
    const t = (getComputedStyle(c).gridTemplateColumns || '').trim();
    if (!t || t === 'none') return null;
    const parts = [];
    let depth = 0, cur = '';
    for (const ch of t) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ' ' && depth === 0) { if (cur) parts.push(cur); cur = ''; } else cur += ch;
    }
    if (cur) parts.push(cur);
    const px = parts.map((p) => (/^-?[\d.]+px$/.test(p) ? parseFloat(p) : NaN));
    return { n: parts.length, px: px.every((n) => isFinite(n)) ? px : null };
  }
  function pszGap(c) { const g = parseFloat(getComputedStyle(c).columnGap); return isFinite(g) ? g : 0; }
  function pszKids(c) { return [...c.children].filter((k) => !k.classList.contains('psz-h')); }
  function pszKey(cfg, c, n) {
    if (cfg.mode !== 'grid') return cfg.key;
    return cfg.key + (c.classList.contains('alert-split') ? 'A' : '') + ':' + n;
  }
  function pszNarrow(cfg) { return cfg.narrow && (window.innerWidth || 9999) <= cfg.narrow; }
  function pszGridN(c) { const cs = pszCols(c); if (cs) return cs.n; const k = pszKids(c).length; return k <= 3 ? k : 2; } // 読めない時は、並びの数(3つまで)
  function pszApply(cfg, c) {
    const all = pszAll();
    if (cfg.mode === 'grid') {
      if (pszNarrow(cfg)) { c.style.gridTemplateColumns = ''; return; }
      const n = pszGridN(c);
      const ws = all[pszKey(cfg, c, n)];
      if (Array.isArray(ws) && ws.length === n && ws.every((x) => typeof x === 'number' && x > 0)) c.style.gridTemplateColumns = ws.map((x) => 'minmax(0, ' + x + 'fr)').join(' ');
    } else {
      const t = $(':scope > ' + cfg.target, c);
      const w = all[cfg.key];
      if (t && typeof w === 'number' && w > 0) t.style.width = w + 'px';
    }
    const h = cfg.h ? all[cfg.key + 'H'] : null;
    if (typeof h === 'number' && h > 0) c.style.height = h + 'px';
  }
  /* 並びの中で、横いっぱいに広がるパネル(設定や集計の wide)をまたがないよう、帯を上下に分ける。
   * 返すのは帯を置く高さの範囲 [{ top, h }](読めないときは1本で上から下まで) */
  function pszSegs(c, cr) {
    if (!cr.height) return [null];
    const segs = [];
    let cur = null;
    pszKids(c).forEach((k) => {
      const r = k.getBoundingClientRect();
      if (!r.height) return;
      const wide = r.width > cr.width * 0.75;
      if (wide) { if (cur) { segs.push(cur); cur = null; } return; }
      if (!cur) cur = { a: r.top, b: r.bottom };
      else { cur.a = Math.min(cur.a, r.top); cur.b = Math.max(cur.b, r.bottom); }
    });
    if (cur) segs.push(cur);
    return segs.length ? segs.map((s) => ({ top: s.a - cr.top, h: s.b - s.a })) : [null];
  }
  function pszPlace(cfg, c) {
    const cr = c.getBoundingClientRect();
    if (cfg.mode === 'grid') {
      // 縦の帯を、区切りごと・高さの範囲ごとに1本ずつそろえる
      const segs = pszSegs(c, cr);
      const bars = $$(':scope > .psz-h.psz-v', c);
      const nb = bars.length ? Math.max(...bars.map((h) => +h.dataset.i)) + 1 : 0;
      for (let i = 0; i < nb; i++) {
        const mine = bars.filter((h) => +h.dataset.i === i);
        while (mine.length > segs.length) mine.pop().remove();
        while (mine.length < segs.length) { mine.push(pszHandle(cfg, c, true, i)); }
        mine.forEach((h, j) => {
          const s = segs[j];
          h.style.top = s ? Math.round(s.top) + 'px' : '';
          h.style.height = s ? Math.round(s.h) + 'px' : '';
          h.style.bottom = s ? 'auto' : '';
        });
      }
    }
    $$(':scope > .psz-h.psz-v', c).forEach((hd) => {
      let x = 0;
      if (cfg.mode === 'grid') {
        const cs = pszCols(c), g = pszGap(c), i = +hd.dataset.i;
        if (cs && cs.px) { x = g * i + g / 2; for (let k = 0; k <= i; k++) x += cs.px[k]; }
        else x = (c.clientWidth || 0) * (i + 1) / ((cs && cs.n) || 2);
      } else {
        const t = $(':scope > ' + cfg.target, c);
        if (!t) return;
        const tr = t.getBoundingClientRect(), g = pszGap(c);
        x = cfg.mode === 'left' ? tr.right - cr.left + g / 2 : tr.left - cr.left - g / 2;
      }
      hd.style.left = Math.round(x) + 'px';
    });
  }
  function pszDrag(e, cfg, c, hd) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const vert = hd.classList.contains('psz-v');
    const sx = e.clientX, sy = e.clientY;
    let save = null;
    let move;
    if (!vert) {
      const h0 = c.getBoundingClientRect().height || parseFloat(c.style.height) || 400;
      move = (ev) => { const h = Math.round(Math.min(cfg.hmax || 1600, Math.max(cfg.hmin || 200, h0 + ev.clientY - sy))); c.style.height = h + 'px'; save = () => pszSave(cfg.key + 'H', h); };
    } else if (cfg.mode === 'grid') {
      const cs = pszCols(c), i = +hd.dataset.i;
      const n = cs ? cs.n : pszGridN(c);
      const g = pszGap(c);
      const ws = cs && cs.px ? cs.px.slice() : Array.from({ length: n }, () => Math.max(1, ((c.clientWidth || 0) - g * (n - 1)) / n));
      const a0 = ws[i], b0 = ws[i + 1];
      const key = pszKey(cfg, c, n);
      move = (ev) => {
        const pair = a0 + b0, mn = Math.min(PSZ_COL_MIN, pair / 2 - 1);
        const a = Math.min(pair - mn, Math.max(mn, a0 + ev.clientX - sx));
        ws[i] = Math.round(a); ws[i + 1] = Math.round(pair - a);
        c.style.gridTemplateColumns = ws.map((x) => 'minmax(0, ' + x + 'fr)').join(' ');
        save = () => pszSave(key, ws.slice());
      };
    } else {
      const t = $(':scope > ' + cfg.target, c);
      if (!t) return;
      const w0 = t.getBoundingClientRect().width || parseFloat(t.style.width) || parseFloat(getComputedStyle(t).width) || 300;
      const cw = c.getBoundingClientRect().width || 0;
      move = (ev) => {
        const dx = ev.clientX - sx;
        let w = cfg.mode === 'left' ? w0 + dx : w0 - dx;
        const mx = cw ? Math.min(cfg.max, cw - 240) : cfg.max;
        w = Math.round(Math.min(Math.max(cfg.min, mx), Math.max(cfg.min, w)));
        t.style.width = w + 'px';
        save = () => pszSave(cfg.key, w);
      };
    }
    hd.classList.add('drag');
    document.body.classList.add('psz-drag', vert ? 'psz-col' : 'psz-row');
    const mv = (ev) => { move(ev); pszPlaceAll(); };
    const up = () => {
      document.removeEventListener('mousemove', mv);
      document.removeEventListener('mouseup', up);
      hd.classList.remove('drag');
      document.body.classList.remove('psz-drag', 'psz-col', 'psz-row');
      if (save) save();
      pszPlaceAll();
      window.dispatchEvent(new Event('resize')); // 写真の箱などに、大きさが変わったことを知らせる
    };
    document.addEventListener('mousemove', mv);
    document.addEventListener('mouseup', up);
  }
  function pszReset(cfg, c, vert) {
    if (!vert) { c.style.height = ''; pszSave(cfg.key + 'H', null); }
    else if (cfg.mode === 'grid') { c.style.gridTemplateColumns = ''; pszSave(pszKey(cfg, c, pszGridN(c)), null); }
    else { const t = $(':scope > ' + cfg.target, c); if (t) t.style.width = ''; pszSave(cfg.key, null); }
    pszPlaceAll();
    window.dispatchEvent(new Event('resize'));
  }
  function pszHandle(cfg, c, vert, i) {
    const hd = document.createElement('div');
    hd.className = 'psz-h ' + (vert ? 'psz-v' : 'psz-b');
    hd.dataset.psz = cfg.key;
    if (vert) hd.dataset.i = String(i);
    hd.title = vert ? 'ドラッグで幅を変える(ダブルクリックで元に戻す)' : 'ドラッグで高さを変える(ダブルクリックで元に戻す)';
    hd.addEventListener('mousedown', (e) => pszDrag(e, cfg, c, hd));
    hd.addEventListener('click', (e) => { e.stopPropagation(); });
    hd.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); pszReset(cfg, c, vert); });
    c.appendChild(hd);
    return hd;
  }
  function pszSetup(cfg, c) {
    const n = cfg.mode === 'grid' ? (pszNarrow(cfg) ? 1 : pszGridN(c)) : 2;
    const sig = cfg.key + ':' + n;
    if (c.dataset.psz === sig) return;
    $$(':scope > .psz-h', c).forEach((h) => h.remove());
    c.dataset.psz = sig;
    c.classList.add('psz-on');
    pszApply(cfg, c);
    if (cfg.mode !== 'grid' && !$(':scope > ' + cfg.target, c)) return;
    for (let i = 0; i < n - 1; i++) pszHandle(cfg, c, true, i);
    if (cfg.h) pszHandle(cfg, c, false, 0);
  }
  function pszPlaceAll() {
    PSZ.forEach((cfg) => $$(cfg.sel).forEach((c) => { if (c.dataset.psz) pszPlace(cfg, c); }));
  }
  function pszScan() {
    PSZ.forEach((cfg) => $$(cfg.sel).forEach((c) => pszSetup(cfg, c)));
    pszPlaceAll();
  }
  let pszTimer = null;
  const pszLater = () => { if (pszTimer) return; pszTimer = setTimeout(() => { pszTimer = null; pszScan(); }, 30); };
  ui.panelScan = pszScan;

  /* 日付の欄(input type=date)は、打ち込みに加えてカレンダーからも選べる。欄の右にボタンを足し、押すと月の表を出す。
     画面を描き直しても付くように、ページの変化を見て足す。選ぶと欄の値を変え、打ち込んだ時と同じく input・change を起こす */
  const CAL_WEEK = ['日', '月', '火', '水', '木', '金', '土'];
  let calPop = null;
  function calClose() { if (calPop) { calPop.remove(); calPop = null; } }
  function calSetup() {
    $$('input[type="date"]').forEach((inp) => {
      if (inp.dataset.cal || inp.closest('.cal-pop')) return;
      inp.dataset.cal = '1';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cal-btn';
      b.title = 'カレンダーから選ぶ';
      b.setAttribute('aria-label', 'カレンダーから選ぶ');
      b.innerHTML = ICON.cal;
      if (inp.disabled) b.disabled = true;
      inp.insertAdjacentElement('afterend', b);
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); calOpen(inp, b); });
    });
    if (calPop && !document.contains(calPop.calInput)) calClose(); // 欄が描き直されて消えたら閉じる
  }
  function calOpen(inp, btn) {
    if (calPop && calPop.calInput === inp) { calClose(); return; }
    calClose();
    const ok = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
    const sel = ok(inp.value) ? inp.value : '';
    const start = sel || U.ymd(new Date());
    let y = +start.slice(0, 4), m = +start.slice(5, 7) - 1;
    const pop = document.createElement('div');
    pop.className = 'cal-pop';
    pop.calInput = inp;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'カレンダー');
    const pad = (n) => String(n).padStart(2, '0');
    const draw = () => {
      const today = U.ymd(new Date());
      const min = ok(inp.min) ? inp.min : '', max = ok(inp.max) ? inp.max : '';
      const out = (v) => (min && v < min) || (max && v > max);
      const first = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate();
      let h = '<div class="cal-head"><button type="button" data-cal-mon="-1" title="前の月" aria-label="前の月">' + ICON.left + '</button>' +
        '<b class="cal-title">' + y + '年' + (m + 1) + '月</b>' +
        '<button type="button" data-cal-mon="1" title="次の月" aria-label="次の月">' + ICON.right + '</button></div><div class="cal-grid">' +
        CAL_WEEK.map((d, i) => '<span class="cal-w' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') + '">' + d + '</span>').join('');
      for (let i = 0; i < first; i++) h += '<span></span>';
      for (let d = 1; d <= days; d++) {
        const v = y + '-' + pad(m + 1) + '-' + pad(d);
        const dow = (first + d - 1) % 7;
        const cls = [v === sel ? 'sel' : '', v === today ? 'today' : '', dow === 0 ? 'sun' : dow === 6 ? 'sat' : ''].filter(Boolean).join(' ');
        h += '<button type="button" data-cal-day="' + v + '"' + (cls ? ' class="' + cls + '"' : '') + (out(v) ? ' disabled' : '') + '>' + d + '</button>';
      }
      h += '</div><div class="cal-foot"><button type="button" data-cal-day="' + today + '"' + (out(today) ? ' disabled' : '') + '>今日</button>' +
        '<button type="button" data-cal-close="1">閉じる</button></div>';
      pop.innerHTML = h;
    };
    draw();
    pop.addEventListener('mousedown', (e) => e.stopPropagation());
    pop.addEventListener('click', (e) => {
      e.stopPropagation();
      const t = e.target.closest('button');
      if (!t || t.disabled) return;
      if (t.dataset.calMon) {
        m += +t.dataset.calMon;
        if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; }
        draw();
      } else if (t.dataset.calClose) calClose();
      else if (t.dataset.calDay) {
        inp.value = t.dataset.calDay;
        calClose();
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    document.body.appendChild(pop);
    calPop = pop;
    // ボタンの下に出す。画面からはみ出す時は上や左へずらす
    const r = btn.getBoundingClientRect();
    const pw = pop.offsetWidth || 260, ph = pop.offsetHeight || 300;
    let left = Math.min(r.left, window.innerWidth - pw - 8), top = r.bottom + 4;
    if (top + ph > window.innerHeight - 8 && r.top - ph - 4 > 0) top = r.top - ph - 4;
    pop.style.left = Math.max(8, left) + 'px';
    pop.style.top = Math.max(8, top) + 'px';
  }
  document.addEventListener('mousedown', (e) => { if (calPop && !calPop.contains(e.target)) calClose(); });
  document.addEventListener('keydown', (e) => { if (calPop && e.key === 'Escape') calClose(); });
  ui.calSetup = calSetup;
  new MutationObserver((muts) => {
    if (muts.some((m) => m.addedNodes.length || m.removedNodes.length)) calSetup();
  }).observe(document.documentElement, { childList: true, subtree: true });
  calSetup();
  new MutationObserver((muts) => {
    if (muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && !(n.classList && n.classList.contains('psz-h'))))) pszLater();
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('resize', () => {
    // 狭い画面で1列になる並び(アラート)は、列の数が変わったら作り直す
    PSZ.forEach((cfg) => $$(cfg.sel).forEach((c) => { if (cfg.narrow) pszSetup(cfg, c); }));
    pszPlaceAll();
  });
  if (document.body) pszLater();

  /* ---------- 範囲・枠を描く大きな画面 ----------
   * 写真を元の画素のまま拡大・縮小しながら、枠を描く・動かす・大きさを変える。
   * opts: { kind: 'area' | 'led', title, url, name, frames: [{id, name, rect, threshold?}], makeNew(frames, rect) }
   * 決定なら枠の一覧、やめるなら null を返す。 */
  function frameEditor(opts) {
    return new Promise((resolve) => {
      const isLed = opts.kind === 'led';
      const word = isLed ? '監視範囲' : '範囲';
      let frames = opts.frames.map((f) => JSON.parse(JSON.stringify(f)));
      let changed = false;
      const root = document.createElement('div');
      root.className = 'fe-root';
      root.innerHTML = '<div class="fe" role="dialog" aria-modal="true" aria-label="' + esc(opts.title) + '">' +
        '<div class="fe-head"><h2>' + esc(opts.title) + '</h2><span class="muted fe-file">' + esc(opts.name || '') + '</span><span class="grow"></span>' +
        '<div class="seg"><button data-fe-tool="draw" class="on" title="空いた所をドラッグすると' + word + 'が増えます">' + word + 'を描く</button><button data-fe-tool="pan" title="ドラッグで写真を動かします">手のひら</button></div>' +
        '<div class="fe-zoombox"><button data-fe="out" title="縮小(−キー)">−</button><span class="fe-zoom">100%</span><button data-fe="in" title="拡大(+キー)">+</button></div>' +
        '<button data-fe="fit" title="写真全体を出す(0キー)">全体</button><button data-fe="one" title="写真の1画素を画面の1画素で出す(1キー)">等倍</button>' +
        '<button data-fe="undo" title="ひとつ前に戻す(Ctrl+Z)">元に戻す</button>' +
        (isLed ? '<button data-fe="map" title="監視範囲の中で、しきい値より明るい所を緑、暗い所を濃い灰色で塗って見せます(もう一度押すと写真に戻ります)">明暗を見る</button>' : '') + '</div>' +
        '<div class="fe-body"><div class="fe-stage"><canvas tabindex="0" aria-label="写真"></canvas></div>' +
        '<div class="fe-side"><div class="fe-list"></div>' +
        '<div class="fe-help"><b>使い方</b><br>空いた所をドラッグ: ' + word + 'を増やす<br>' + word + 'をドラッグ: 動かす<br>角の四角をドラッグ: 大きさを変える<br>' +
        'マウスのホイール: 拡大・縮小<br>スペースを押しながらドラッグ、右ドラッグ: 写真を動かす<br>' +
        '矢印キー: 選んだ' + word + 'を1画素ずつ動かす(Shiftで10画素)<br>Ctrl+矢印キー: 大きさを1画素ずつ変える<br>一覧の行を右クリック: その' + word + 'を消す、大きく出す(Deleteキーでも消せます)<br>Ctrl+Z、「元に戻す」: 間違えた操作を戻す<br>Esc、「やめる」: 描いたものを捨てて閉じる<br>' +
        '大きく拡大すると、写真の1画素ずつに線が出ます。' + word + 'の端は画素の境目にそろいます。</div></div></div>' +
        '<div class="fe-foot"><span class="fe-info"></span><span class="grow"></span><button data-fe="cancel">やめる</button><button class="primary" data-fe="ok">決定</button></div></div>';
      document.body.appendChild(root);
      const cv = $('canvas', root);
      const stage = $('.fe-stage', root);
      const ctx = cv.getContext('2d');
      const img = new Image();
      let W = 640, H = 480, ready = false;
      let scale = 1, ox = 0, oy = 0, D = 1;
      let tool = 'draw', sel = frames.length ? frames.length - 1 : -1, drag = null, spaceDown = false, cursor = null;
      let pixCv = null, pixCtx = null;
      const ledCache = {};
      let showMap = false;
      const mapCache = {};
      /* 監視範囲の明るい所・暗い所を塗った小さな絵(範囲の画素の大きさ。大きな範囲は間引く) */
      const mapOf = (f) => {
        if (!pixCtx) return null;
        const p = pxOf(f);
        const key = p.x + ',' + p.y + ',' + p.w + ',' + p.h + ',' + S.cleanEv(f.ev) + ',' + S.cleanCt(f.ct) + ',' + f.threshold;
        if (mapCache[key] !== undefined) return mapCache[key];
        let out = null;
        try {
          const d = pixCtx.getImageData(p.x, p.y, p.w, p.h).data;
          const st = Math.max(1, Math.ceil(Math.max(p.w, p.h) / 400));
          const ow = Math.max(1, Math.floor(p.w / st)), oh = Math.max(1, Math.floor(p.h / st));
          const lum = new Array(ow * oh);
          for (let yy = 0; yy < oh; yy++) for (let xx = 0; xx < ow; xx++) {
            const i = ((yy * st) * p.w + xx * st) * 4;
            lum[yy * ow + xx] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
          }
          const mc = document.createElement('canvas');
          const share = paintLightMap(mc, { w: ow, h: oh, lum: lum }, f.ev, f.ct, f.threshold);
          out = { cv: mc, share: share };
        } catch (e) { out = null; }
        mapCache[key] = out;
        return out;
      };
      /* 元に戻すための控え(描く・消す・動かす・大きさを変える前の形) */
      const hist = [];
      const snap = () => { hist.push(JSON.stringify(frames)); if (hist.length > 200) hist.shift(); };
      const undo = () => {
        if (!hist.length) return;
        frames = JSON.parse(hist.pop());
        sel = Math.min(sel, frames.length - 1);
        changed = true;
        refresh();
      };
      const delSel = () => {
        if (sel < 0 || !frames[sel]) return;
        snap();
        frames.splice(sel, 1);
        sel = Math.min(sel, frames.length - 1);
        changed = true;
        refresh();
      };

      /* 写真の画素で表した枠(端は画素の境目) */
      const pxOf = (f) => {
        const x = Math.min(W - 1, Math.max(0, Math.round(f.rect.x * W)));
        const y = Math.min(H - 1, Math.max(0, Math.round(f.rect.y * H)));
        return { x: x, y: y, w: Math.max(1, Math.min(W - x, Math.round(f.rect.w * W))), h: Math.max(1, Math.min(H - y, Math.round(f.rect.h * H))) };
      };
      const setPx = (f, p) => {
        const x = Math.min(W - 1, Math.max(0, Math.round(p.x))), y = Math.min(H - 1, Math.max(0, Math.round(p.y)));
        const w = Math.max(1, Math.min(W - x, Math.round(p.w))), h = Math.max(1, Math.min(H - y, Math.round(p.h)));
        f.rect = { x: x / W, y: y / H, w: w / W, h: h / H };
        changed = true;
      };
      /* 枠の中の明るさ(0〜255の平均)。監視のときと同じ計算 */
      const brightness = (p) => {
        if (!pixCtx) return null;
        const key = p.x + ',' + p.y + ',' + p.w + ',' + p.h;
        if (ledCache[key] !== undefined) return ledCache[key];
        let v = null;
        try {
          const d = pixCtx.getImageData(p.x, p.y, p.w, p.h).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) sum += (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
          v = Math.round(sum / (p.w * p.h));
        } catch (e) { v = null; }
        ledCache[key] = v;
        return v;
      };

      const sizeCanvas = () => {
        D = window.devicePixelRatio || 1;
        const cw = stage.clientWidth || 800, ch = stage.clientHeight || 500;
        cv.width = Math.round(cw * D);
        cv.height = Math.round(ch * D);
      };
      const fitScale = () => Math.min(cv.width / W, cv.height / H) * 0.96;
      const center = (s) => { scale = s; ox = (cv.width - W * s) / 2; oy = (cv.height - H * s) / 2; };
      const zoomAt = (p, s) => {
        s = Math.min(64 * D, Math.max(Math.min(fitScale(), 1) / 4, s));
        const ix = (p.x - ox) / scale, iy = (p.y - oy) / scale;
        scale = s;
        ox = p.x - ix * s;
        oy = p.y - iy * s;
        draw();
      };
      const mid = () => ({ x: cv.width / 2, y: cv.height / 2 });
      const showFrame = (i) => {
        if (i < 0 || !frames[i]) return;
        const p = pxOf(frames[i]);
        const s = Math.min(64 * D, Math.max(fitScale(), Math.min(cv.width / (p.w * 4), cv.height / (p.h * 4))));
        scale = s;
        ox = cv.width / 2 - (p.x + p.w / 2) * s;
        oy = cv.height / 2 - (p.y + p.h / 2) * s;
        draw();
      };

      const cpos = (e) => {
        const b = cv.getBoundingClientRect();
        const bw = b.width || cv.width / D, bh = b.height || cv.height / D;
        return { x: (e.clientX - b.left) * (cv.width / bw), y: (e.clientY - b.top) * (cv.height / bh) };
      };
      const toImg = (p) => ({ x: (p.x - ox) / scale, y: (p.y - oy) / scale });
      const scr = (p) => ({ x: ox + p.x * scale, y: oy + p.y * scale, w: p.w * scale, h: p.h * scale });
      const HANDLES = ['nw', 'ne', 'sw', 'se'];
      const handlePos = (s, k) => ({ x: k[1] === 'w' ? s.x : s.x + s.w, y: k[0] === 'n' ? s.y : s.y + s.h });
      const hitHandle = (i, p) => {
        if (i < 0 || !frames[i]) return null;
        const s = scr(pxOf(frames[i]));
        const r = 7 * D;
        return HANDLES.find((k) => { const h = handlePos(s, k); return Math.abs(p.x - h.x) <= r && Math.abs(p.y - h.y) <= r; }) || null;
      };
      const hitFrame = (p) => {
        const q = toImg(p), tol = 3 * D / scale;
        let best = -1, area = Infinity;
        frames.forEach((f, i) => {
          const r = pxOf(f);
          if (q.x >= r.x - tol && q.x <= r.x + r.w + tol && q.y >= r.y - tol && q.y <= r.y + r.h + tol && r.w * r.h < area) { best = i; area = r.w * r.h; }
        });
        return best;
      };

      let pending = false;
      const raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : (f) => setTimeout(f, 16);
      function draw() {
        if (pending) return;
        pending = true;
        raf(() => { pending = false; paint(); });
      }
      function paint() {
        ctx.setLineDash([]);
        ctx.fillStyle = '#070d18';
        ctx.fillRect(0, 0, cv.width, cv.height);
        if (ready) {
          ctx.imageSmoothingEnabled = scale < 2;
          ctx.drawImage(img, ox, oy, W * scale, H * scale);
          // 露出を変えた監視範囲は、その範囲だけ露出を掛けた明るさで描く(写真そのものは変えない)
          if (isLed && !showMap && 'filter' in ctx) frames.forEach((f) => {
            const ev = S.cleanEv(f.ev), ct = S.cleanCt(f.ct);
            if (!ev && ct === 1) return;
            const p = pxOf(f);
            try {
              ctx.save();
              ctx.filter = S.lightCss(ev, ct);
              ctx.drawImage(img, p.x, p.y, p.w, p.h, ox + p.x * scale, oy + p.y * scale, p.w * scale, p.h * scale);
              ctx.restore();
            } catch (e) { ctx.restore(); }
          });
          // 「明暗を見る」: 監視範囲の中を、明るい所は緑、暗い所は濃い灰色で塗る
          if (isLed && showMap) frames.forEach((f) => {
            const mp = mapOf(f);
            if (!mp) return;
            const p = pxOf(f);
            try {
              const sm = ctx.imageSmoothingEnabled;
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(mp.cv, ox + p.x * scale, oy + p.y * scale, p.w * scale, p.h * scale);
              ctx.imageSmoothingEnabled = sm;
            } catch (e) { /* 描けなくてよい */ }
          });
        }
        // 大きく拡大したときは、写真の1画素ずつの境目に線を引く
        if (scale >= 10 * D) {
          const x0 = Math.max(0, Math.floor(-ox / scale)), x1 = Math.min(W, Math.ceil((cv.width - ox) / scale));
          const y0 = Math.max(0, Math.floor(-oy / scale)), y1 = Math.min(H, Math.ceil((cv.height - oy) / scale));
          ctx.strokeStyle = 'rgba(255,255,255,0.14)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let x = x0; x <= x1; x++) { const sx = Math.round(ox + x * scale) + 0.5; ctx.moveTo(sx, oy + y0 * scale); ctx.lineTo(sx, oy + y1 * scale); }
          for (let y = y0; y <= y1; y++) { const sy = Math.round(oy + y * scale) + 0.5; ctx.moveTo(ox + x0 * scale, sy); ctx.lineTo(ox + x1 * scale, sy); }
          ctx.stroke();
        }
        ctx.font = 'bold ' + Math.round(12 * D) + 'px sans-serif';
        frames.forEach((f, i) => {
          const p = pxOf(f), s = scr(p);
          let col = '#f5a524';
          let label = f.name;
          if (isLed) {
            const v = S.applyEv(brightness(p), f.ev, f.ct);
            col = ledColor(v, f.threshold);
            if (showMap) { const mp = mapOf(f); if (mp && mp.share != null) label += ' ' + shareText(mp.share); }
            if (v != null) label += ' ' + v;
          }
          if (i === sel) label += '  ' + p.w + '×' + p.h;
          ctx.lineWidth = (i === sel ? 3 : 2) * D;
          ctx.strokeStyle = i === sel ? '#ffffff' : col;
          if (!isLed) ctx.setLineDash(i === sel ? [] : [6 * D, 4 * D]);
          ctx.strokeRect(s.x, s.y, s.w, s.h);
          ctx.setLineDash([]);
          if (i === sel) {
            ctx.lineWidth = 1 * D;
            ctx.strokeStyle = col;
            ctx.strokeRect(s.x - 2 * D, s.y - 2 * D, s.w + 4 * D, s.h + 4 * D);
          }
          const tw = (ctx.measureText ? ctx.measureText(label).width : label.length * 7) + 8 * D;
          const th = 17 * D;
          const ty = s.y > th + 2 * D ? s.y - th - 2 * D : s.y + s.h + 2 * D;
          ctx.fillStyle = 'rgba(8,14,26,0.85)';
          ctx.fillRect(s.x, ty, tw, th);
          ctx.fillStyle = i === sel ? '#ffffff' : col;
          ctx.fillText(label, s.x + 4 * D, ty + 13 * D);
          if (i === sel) {
            HANDLES.forEach((k) => {
              const h = handlePos(s, k), r = 5 * D;
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(h.x - r, h.y - r, r * 2, r * 2);
              ctx.strokeStyle = '#0b1424';
              ctx.lineWidth = 1 * D;
              ctx.strokeRect(h.x - r, h.y - r, r * 2, r * 2);
            });
          }
        });
        if (drag && drag.mode === 'draw' && drag.cur) {
          const s = scr(drag.cur);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2 * D;
          ctx.setLineDash([5 * D, 3 * D]);
          ctx.strokeRect(s.x, s.y, s.w, s.h);
          ctx.setLineDash([]);
        }
        $('.fe-zoom', root).textContent = Math.round(scale / D * 100) + '%';
        $('[data-fe="undo"]', root).disabled = !hist.length;
        info();
      }

      function info() {
        const parts = [];
        if (cursor) {
          const q = toImg(cursor);
          const x = Math.floor(q.x), y = Math.floor(q.y);
          if (x >= 0 && y >= 0 && x < W && y < H) {
            const v = brightness({ x: x, y: y, w: 1, h: 1 });
            parts.push('カーソル: x ' + x + ', y ' + y + (v != null ? '(明るさ ' + v + ')' : ''));
          }
        }
        if (sel >= 0 && frames[sel]) {
          const p = pxOf(frames[sel]);
          parts.push('「' + frames[sel].name + '」 左上 x ' + p.x + ', y ' + p.y + '/ 幅 ' + p.w + ' × 高さ ' + p.h + ' 画素');
        }
        parts.push('写真 ' + W + ' × ' + H + ' 画素');
        $('.fe-info', root).textContent = parts.join('   ');
      }

      function renderList() {
        const box = $('.fe-list', root);
        if (!frames.length) { box.innerHTML = '<div class="muted">まだ' + word + 'がありません。写真の上をドラッグしてください。</div>'; return; }
        if (isLed) {
          box.innerHTML = '<div class="fe-count">' + word + ' ' + frames.length + ' 個</div>' +
            areaTableHtml(frames.map((f) => ({ id: f.id, name: f.name, ev: f.ev, ct: f.ct, v: S.applyEv(brightness(pxOf(f)), f.ev, f.ct), th: f.threshold, alertOn: f.alertOn })), { edit: true, sel: sel });
          return;
        }
        box.innerHTML = '<div class="fe-count">' + word + ' ' + frames.length + ' 個</div><table class="list fe-tbl"><thead><tr><th>名前</th></tr></thead><tbody>' +
          frames.map((f, i) => {
            let led = '';
            if (isLed) {
              const v = S.applyEv(brightness(pxOf(f)), f.ev);
              led = '<td class="ev-cell"><input type="range" data-fe-ev="' + i + '" value="' + S.cleanEv(f.ev) + '" min="' + S.LED_EV_MIN + '" max="' + S.LED_EV_MAX + '" step="0.1" style="width:70px" aria-label="露出(段)">' +
                '<span class="mono" data-fe-evt="' + i + '">' + S.evText(f.ev) + '</span></td>' +
                '<td data-fe-v="' + i + '">' + (v == null ? '-' : v) + ' ' + ledChip(v == null ? null : v > f.threshold) + '</td>' +
                '<td><input type="number" data-fe-th="' + i + '" value="' + f.threshold + '" min="0" max="255" step="1" style="width:64px" aria-label="しきい値(0〜255)"></td>';
            }
            return '<tr data-fe-row="' + i + '"' + (i === sel ? ' class="sel"' : '') + ' title="右クリックで消す・大きく出す"><td><input type="text" data-fe-name="' + i + '" value="' + esc(f.name) + '" maxlength="40" style="width:96px" aria-label="名前"></td>' + led + '</tr>';
          }).join('') + '</tbody></table>';
      }

      const refresh = () => { renderList(); draw(); };

      cv.onpointerdown = (e) => {
        const p = cpos(e);
        cv.focus && cv.focus();
        if (cv.setPointerCapture) { try { cv.setPointerCapture(e.pointerId); } catch (er) { /* なくてよい */ } }
        if (tool === 'pan' || spaceDown || e.button === 1 || e.button === 2) { drag = { mode: 'pan', p: p, ox: ox, oy: oy }; return; }
        const h = hitHandle(sel, p);
        if (h) { drag = { mode: 'resize', h: h, start: pxOf(frames[sel]), before: JSON.stringify(frames) }; return; }
        const i = hitFrame(p);
        if (i >= 0) { sel = i; drag = { mode: 'move', q: toImg(p), start: pxOf(frames[i]), before: JSON.stringify(frames) }; refresh(); return; }
        const q = toImg(p);
        drag = { mode: 'draw', a: { x: Math.min(W, Math.max(0, q.x)), y: Math.min(H, Math.max(0, q.y)) }, p0: p, cur: null };
      };
      cv.onpointermove = (e) => {
        const p = cpos(e);
        cursor = p;
        if (!drag) {
          cv.style.cursor = tool === 'pan' || spaceDown ? 'grab' : hitHandle(sel, p) ? 'nwse-resize' : hitFrame(p) >= 0 ? 'move' : 'crosshair';
          info();
          return;
        }
        if (drag.mode === 'pan') { ox = drag.ox + (p.x - drag.p.x); oy = drag.oy + (p.y - drag.p.y); draw(); return; }
        const q = toImg(p);
        if (drag.mode === 'move') {
          const s = drag.start;
          setPx(frames[sel], { x: Math.min(W - s.w, Math.max(0, s.x + Math.round(q.x - drag.q.x))), y: Math.min(H - s.h, Math.max(0, s.y + Math.round(q.y - drag.q.y))), w: s.w, h: s.h });
          draw();
          return;
        }
        if (drag.mode === 'resize') {
          const s = drag.start;
          let l = s.x, t = s.y, r = s.x + s.w, b = s.y + s.h;
          const qx = Math.min(W, Math.max(0, Math.round(q.x))), qy = Math.min(H, Math.max(0, Math.round(q.y)));
          if (drag.h[1] === 'w') l = Math.min(qx, r - 1); else r = Math.max(qx, l + 1);
          if (drag.h[0] === 'n') t = Math.min(qy, b - 1); else b = Math.max(qy, t + 1);
          setPx(frames[sel], { x: l, y: t, w: r - l, h: b - t });
          draw();
          return;
        }
        if (drag.mode === 'draw') {
          const bx = Math.min(W, Math.max(0, q.x)), by = Math.min(H, Math.max(0, q.y));
          const x0 = Math.floor(Math.min(drag.a.x, bx)), y0 = Math.floor(Math.min(drag.a.y, by));
          const x1 = Math.max(x0 + 1, Math.ceil(Math.max(drag.a.x, bx))), y1 = Math.max(y0 + 1, Math.ceil(Math.max(drag.a.y, by)));
          drag.cur = { x: x0, y: y0, w: Math.min(W, x1) - x0, h: Math.min(H, y1) - y0 };
          draw();
        }
      };
      cv.onpointerup = (e) => {
        if (!drag) return;
        const d = drag;
        drag = null;
        if (d.mode === 'draw') {
          const p = cpos(e);
          const moved = Math.abs(p.x - d.p0.x) + Math.abs(p.y - d.p0.y);
          if (!d.cur || moved < 4 * D) { sel = -1; refresh(); return; }
          const c = d.cur;
          snap();
          frames.push(opts.makeNew(frames, { x: c.x / W, y: c.y / H, w: c.w / W, h: c.h / H }));
          sel = frames.length - 1;
          changed = true;
        }
        if (d.before && d.before !== JSON.stringify(frames)) { hist.push(d.before); if (hist.length > 200) hist.shift(); }
        refresh();
      };
      cv.onpointercancel = () => { drag = null; draw(); };
      cv.onpointerleave = () => { cursor = null; info(); };
      cv.oncontextmenu = (e) => e.preventDefault();
      cv.onwheel = (e) => {
        e.preventDefault();
        zoomAt(cpos(e), scale * (e.deltaY < 0 ? 1.25 : 0.8));
      };

      const typing = (e) => e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT');
      const key = (e) => {
        if (asking || (dialogBox && dialogBox.firstChild)) return; // 確かめる画面が出ている間は、その画面にキーを渡す
        if (e.key === 'Escape') {
          // 下のカメラ編集画面まで閉じないようにする
          e.stopImmediatePropagation();
          e.preventDefault();
          if (drag) { drag = null; draw(); } else cancel(); // Esc は「やめる」と同じ
          return;
        }
        if (typing(e)) return;
        if (e.key === ' ') { spaceDown = true; cv.style.cursor = 'grab'; e.preventDefault(); return; }
        const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undo(); return; }
        if (arrows[e.key] && sel >= 0) {
          e.preventDefault();
          snap();
          const st = e.shiftKey ? 10 : 1, a = arrows[e.key], p = pxOf(frames[sel]);
          if (e.ctrlKey || e.metaKey || e.altKey) setPx(frames[sel], { x: p.x, y: p.y, w: Math.max(1, p.w + a[0] * st), h: Math.max(1, p.h + a[1] * st) });
          else setPx(frames[sel], { x: Math.min(W - p.w, Math.max(0, p.x + a[0] * st)), y: Math.min(H - p.h, Math.max(0, p.y + a[1] * st)), w: p.w, h: p.h });
          refresh();
          return;
        }
        if ((e.key === 'Delete' || e.key === 'Backspace') && sel >= 0) { e.preventDefault(); delSel(); return; }
        if (e.key === '+' || e.key === '=' || e.key === ';') { zoomAt(cursor || mid(), scale * 1.25); return; }
        if (e.key === '-') { zoomAt(cursor || mid(), scale * 0.8); return; }
        if (e.key === '0') { center(fitScale()); draw(); return; }
        if (e.key === '1') { zoomAt(mid(), D); return; }
        if (e.key === 'f' || e.key === 'F') { showFrame(sel); }
      };
      const keyUp = (e) => { if (e.key === ' ') { spaceDown = false; cv.style.cursor = tool === 'pan' ? 'grab' : 'crosshair'; } };
      document.addEventListener('keydown', key, true);
      document.addEventListener('keyup', keyUp, true);
      const onResize = () => { const c = { x: (cv.width / 2 - ox) / scale, y: (cv.height / 2 - oy) / scale }; sizeCanvas(); ox = cv.width / 2 - c.x * scale; oy = cv.height / 2 - c.y * scale; draw(); };
      window.addEventListener('resize', onResize);

      const dialogBox = document.getElementById('dialogRoot');
      let asking = false;
      /* やめる: 何か変えていたら確かめてから、変えた分を捨てて閉じる */
      const cancel = async () => {
        if (asking) return;
        if (changed) {
          asking = true;
          let ok = false;
          try { ok = await ask('描いた' + word + 'を捨てて閉じますか。', '捨てて閉じる', { danger: true, cancelLabel: '描き続ける' }); } finally { asking = false; }
          if (!ok) return;
        }
        close(null);
      };
      const close = (result) => {
        document.removeEventListener('keydown', key, true);
        document.removeEventListener('keyup', keyUp, true);
        window.removeEventListener('resize', onResize);
        root.remove();
        resolve(result);
      };

      root.addEventListener('click', async (e) => {
        const t = e.target.closest ? e.target.closest('button, tr[data-fe-row]') : null;
        if (!t) return;
        if (t.dataset.feTool) {
          tool = t.dataset.feTool;
          $$('[data-fe-tool]', root).forEach((b) => b.classList.toggle('on', b.dataset.feTool === tool));
          cv.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
          return;
        }
        if (t.dataset.feRow != null) {
          if (e.target.tagName === 'INPUT') { sel = +t.dataset.feRow; draw(); return; }
          sel = +t.dataset.feRow;
          renderList();
          showFrame(sel);
          return;
        }
        const act = t.dataset.fe;
        if (act === 'in') zoomAt(mid(), scale * 1.25);
        else if (act === 'out') zoomAt(mid(), scale * 0.8);
        else if (act === 'fit') { center(fitScale()); draw(); }
        else if (act === 'one') zoomAt(mid(), D);
        else if (act === 'undo') undo();
        else if (act === 'map') { showMap = !showMap; t.classList.toggle('on', showMap); t.textContent = showMap ? '写真に戻す' : '明暗を見る'; draw(); }
        else if (act === 'ok') close(frames.map((f) => Object.assign(f, { name: (f.name || '').trim() || word })));
        else if (act === 'cancel') cancel();
      });
      root.addEventListener('contextmenu', (e) => {
        const tr = e.target.closest ? e.target.closest('tr[data-fe-row]') : null;
        if (!tr) return;
        e.preventDefault();
        const i = +tr.dataset.feRow;
        sel = i;
        refresh();
        showCtx(e.clientX, e.clientY, [
          { label: 'この' + word + 'を大きく出す', run: () => showFrame(i) },
          { label: '「' + (frames[i].name || word) + '」を消す', danger: true, run: () => { sel = i; delSel(); } },
        ]);
      });
      root.addEventListener('input', (e) => {
        const el = e.target;
        if (el.dataset.feName != null) { frames[+el.dataset.feName].name = el.value; changed = true; draw(); }
        if (el.dataset.feEv != null || el.dataset.feCt != null) {
          // つまみを動かす間は表を作り直さず、数と写真の上の見え方だけ変える
          const isCt = el.dataset.feCt != null;
          const i = +(isCt ? el.dataset.feCt : el.dataset.feEv), f = frames[i];
          if (!evSnapped) { snap(); evSnapped = true; }
          if (isCt) f.ct = S.cleanCt(el.value); else f.ev = S.cleanEv(el.value);
          changed = true;
          const v = S.applyEv(brightness(pxOf(f)), f.ev, f.ct);
          const t = $('[data-fe-evt="' + i + '"]', root); if (t) t.textContent = S.evText(f.ev);
          const tc = $('[data-fe-ctt="' + i + '"]', root); if (tc) tc.textContent = S.ctText(f.ct);
          const c = $('[data-fe-v="' + i + '"]', root); if (c) c.innerHTML = (v == null ? '-' : v) + ' ' + ledChip(v == null ? null : v > f.threshold);
          draw();
        }
      });
      let evSnapped = false;
      root.addEventListener('change', (e) => {
        const el = e.target;
        if (el.dataset.feTh != null) {
          const f = frames[+el.dataset.feTh];
          snap();
          f.threshold = U.clampNum(el.value, 0, 255, f.threshold);
          changed = true;
          refresh();
        }
        if (el.dataset.feEv != null || el.dataset.feCt != null) { evSnapped = false; refresh(); }
        if (el.dataset.feWay != null) {
          const f = frames[+el.dataset.feWay];
          snap();
          f.alertOn = S.cleanAlertOn(el.value);
          changed = true;
          refresh();
        }
      });

      const start = () => {
        sizeCanvas();
        center(fitScale());
        refresh();
      };
      img.onload = () => {
        W = img.naturalWidth || W;
        H = img.naturalHeight || H;
        ready = true;
        try {
          pixCv = Object.assign(document.createElement('canvas'), { width: W, height: H });
          pixCtx = pixCv.getContext('2d', { willReadFrequently: true });
          pixCtx.drawImage(img, 0, 0, W, H);
        } catch (e) { pixCtx = null; }
        Object.keys(ledCache).forEach((k) => delete ledCache[k]);
        start();
        if (sel >= 0 && frames.length === 1) showFrame(sel);
      };
      img.src = opts.url;
      start();
      root.feDebug = { get scale() { return scale / D; }, get sel() { return sel; }, get size() { return [W, H]; }, frames: () => frames, paint: paint };
    });
  }

  /* 「この設定で1枚読む」の結果を言葉にする */
  function folderTestText(r) {
    if (r.noDir) return r.noDir + '。';
    if (!r.images) {
      const others = Object.keys(r.others).map((k) => k + ' が' + r.others[k] + '個').join('、');
      return '「' + r.folder + '」は開けましたが、写真(jpg・jpeg・png・bmp・gif・webp)がありません。' +
        (others ? '中にあるのは ' + others + ' です。' : 'フォルダは空です。') +
        (r.others.tif || r.others.tiff ? 'tif の写真はブラウザで表示できないため使えません。カメラの保存形式を jpg か png にしてください。' : '');
    }
    if (!r.best) return '写真は ' + r.images + '枚ありますが、どれも読めませんでした。使う許可を確かめてください。';
    return '読めました: ' + r.best.name + '(' + U.fmtDateTime(r.best.lastModified) + '、写真は ' + r.images + '枚)';
  }

  /* ---------- このPCの初期設定 ----------
   * PCごとに必要な準備をまとめて行う画面。何度開いてもよい */
  async function setupModal() {
    const demo = !!(root.CMDemo && root.CMDemo.active);
    const m = modal('<h2>このPCの初期設定</h2>' +
      '<p class="muted">このPCで使うときに、1回だけ行う準備です。設定タブからいつでも開き直せます。写真の元のフォルダには何も書きません。</p>' +
      '<div id="suBody">確かめています…</div>' +
      '<div class="acts"><span class="grow"></span><button id="suClose">閉じる</button><button class="primary" id="suDone">初期設定を終える</button></div>', true);
    let made = null;
    const row = (ok, what, body) => '<tr><td class="st ' + (ok === 'opt' ? 'opt' : ok ? 'ok' : 'todo') + '">' + (ok === 'opt' ? '−' : ok ? '✓' : '!') + '</td><td class="what">' + what + '</td><td>' + body + '</td></tr>';
    const draw = async () => {
      if (!m.isConnected) return;
      // 記録の保存先がフォルダなら、中に使うフォルダを作る(もうあれば何もしない)
      if (CM.backend && CM.backend.mkdir) { try { made = await CM.prepareStore(); } catch (e) { made = null; } }
      let masterDir = false;
      if (!demo) { try { masterDir = (await CM.prepareMaster()) || (await CM.hasMasterDir()); } catch (e) { masterDir = false; } }
      const hasN = typeof Notification !== 'undefined';
      const perm = hasN ? Notification.permission : 'none';
      const kind = CM.backend ? CM.backend.kind : null;
      const cams = CM.settings.cameras.slice().sort((x, y) => x.no - y.no);
      const rows = [
        row(demo ? true : CM.sharedRoot ? (CM.shared.status === 'applied' || CM.shared.status === 'same') : false, '設定ファイルの置き場所', '<div class="row"><span>' + esc(CM.sharedRoot ? CM.sharedRoot.name : 'まだ選んでいません') + '</span><button data-su="shared"' + (CM.sharedRoot ? '' : ' class="primary"') + '>' + ICON.folder + ' ' + (CM.sharedRoot ? '選び直す' : 'このHTMLがあるフォルダを選ぶ') + '</button></div>' +
          (CM.htmlFolderPath() ? '<div>このHTMLの場所: <b>' + esc(CM.htmlFolderPath()) + '</b></div>' : '') +
          (CM.sharedRoot && CM.shared.status === 'missing' ? '<div class="row" style="margin-top:6px"><b>この中に ' + CM.SHARED_FILE + ' がありません。</b><button class="primary" data-su="shared-create">今の設定で作る</button></div>' : '') +
          '<div class="muted">設定(カメラ、写真のフォルダのパス、アラートなど)は、このHTMLと同じフォルダの ' + CM.SHARED_FILE + ' に置き、全員で同じものを使います。ブラウザは自分の置き場所を開けないので、各PCで一度だけこのHTMLがあるフォルダを選んでください(書き込みの許可を聞かれます)。ファイルがなければ、今の画面の設定で作ります。PCの中には設定を置きません。</div>'),
        row(demo || !CM.sharedRoot ? 'opt' : masterDir, 'マスター写真のフォルダ', demo ? '<span class="muted">デモでは作りません。</span>'
          : masterDir ? '<span>ツールのフォルダの中に ' + CM.MASTER_DIR + ' フォルダがあります。カメラごとのマスター写真を置きます。</span>'
            : '<div class="row"><span class="muted">' + (CM.sharedRoot ? 'まだ作れていません(書き込みの許可が要ります)。' : 'ツールのフォルダを選ぶと作ります。') + '</span>' + (CM.sharedRoot ? '<button data-su="master">フォルダを作る</button>' : '') + '</div>'),
        row(!!CM.pc, 'このPCの名前', '<div class="row"><input type="text" id="suPc" value="' + esc(CM.pc) + '" maxlength="40" placeholder="例: 事務所PC-1" style="width:200px"><button data-su="pc">このPCに覚えさせる</button></div><div class="muted">対応の記録に名前といっしょに付きます。</div>'),
        row(cams.length ? cams.every((c) => CM.camReady(c)) : 'opt', 'カメラの写真のフォルダ', !cams.length
          ? '<span class="muted">カメラを追加するときに、写真のフォルダの絶対パスを入れて、そのフォルダを選びます。</span>'
          : '<table class="su-cams">' + cams.map((c) => '<tr><td>' + esc(c.no + ' ' + c.name) + '</td><td>' + (c.path ? esc(c.path) : '<span class="muted">パス未設定(カメラの編集で入れます)</span>') + '<br><span class="muted">' + (CM.camReady(c) ? 'このPCで選んであります' : CM.camHasFolder(c) ? '使う許可が必要です' : 'このPCでは未選択') + '</span></td><td>' +
            (demo ? '' : '<button data-su="camdir" data-cam="' + c.id + '">' + ICON.folder + ' ' + (CM.camHasFolder(c) ? '選び直す' : '選ぶ') + '</button>') + '</td></tr>').join('') + '</table>' +
            '<div class="muted">設定にあるパスのフォルダを、このPCで一度だけ選びます。選んだフォルダはこのPCが覚えます。</div>'),
        row(!!CM.backend, '記録の保存先', demo ? '<span class="muted">デモではページの中に置き、閉じると消えます。</span>'
          : '<div class="row"><span>' + esc(CM.backend ? CM.backend.label : '未接続') + '</span><button data-su="store-folder">' + ICON.folder + ' このPCのフォルダを選ぶ</button><button data-su="store-browser"' + (kind === 'browser' ? ' disabled' : '') + '>ブラウザの中にする</button></div><div class="muted">記録とアラートを置きます。このPCの中のフォルダを選んでください(ツールのフォルダは選ばないでください)。</div>'),
        row(kind !== 'folder' || !!made, '記録用のフォルダ', kind === 'folder'
          ? (made ? '<span>保存先の中に ' + made.map(esc).join('・') + ' のフォルダを作ってあります。</span>' : '<div class="row"><span class="muted">まだ作れていません。</span><button data-su="mkdir">フォルダを作る</button></div>')
          : '<span class="muted">' + (demo ? 'デモでは作りません。' : 'ブラウザの中に置くので、作るフォルダはありません。') + '</span>'),
        row(!hasN || perm === 'granted' || !CM.settings.notify.desktop.on, 'パソコンの通知', !hasN ? '<span class="muted">このブラウザは通知を出せません。</span>'
          : '<div class="row"><span>' + (perm === 'granted' ? '許可されています' : perm === 'denied' ? 'ブラウザで止められています(ブラウザのサイトの設定で変えられます)' : 'まだ許可していません') + '</span>' +
            (perm === 'default' ? '<button data-su="notify">通知を許可する</button>' : '') + '</div><div class="muted">知らせ方で「パソコンの通知」を使うときだけ必要です(いまは' + (CM.settings.notify.desktop.on ? '使う' : '使わない') + '設定)。</div>'),
      ];
      $('#suBody', m).innerHTML = '<table class="list su-list"><tbody>' + rows.join('') + '</tbody></table>';
    };
    m.addEventListener('click', async (e) => {
      const b = e.target.closest ? e.target.closest('[data-su]') : null;
      if (!b) return;
      const k = b.dataset.su;
      try {
        if (k === 'pc') {
          const v = $('#suPc', m).value.trim();
          if (!v) { tell('PCの名前を入れてください。'); return; }
          CM.setPc(v);
          toast('このPCの名前を「' + v + '」にしました', 'info');
        }
        if (k === 'camdir') {
          const h = await CM.pickCamFolder();
          const c = CM.camera(b.dataset.cam);
          if (c) {
            if (CM.leafDiffers(c.path, h) && !(await ask('選んだフォルダ「' + h.name + '」は、「' + c.name + '」のパス「' + c.path + '」の最後と名前が違います。選び間違いかもしれません。このフォルダを使いますか。', '使う'))) return;
            await CM.setCamFolder(c.id, h);
            toast('「' + c.name + '」のフォルダを選びました(' + h.name + ')', 'info');
          }
        }
        if (k === 'shared') { const res = await pickToolFolder(); if (res !== false) { ui.draft = null; sharedChosenToast(res); } }
        if (k === 'store-folder') { await CM.setStorage('folder'); ui.draft = null; }
        if (k === 'store-browser') { await CM.setStorage('browser'); ui.draft = null; }
        if (k === 'mkdir') await CM.prepareStore();
        if (k === 'master') { await ST.ensurePermission(CM.sharedRoot, 'readwrite', true); await CM.prepareMaster(); }
        if (k === 'shared-create') await createShared();
        if (k === 'notify') await Notification.requestPermission();
      } catch (err) {
        if (!(err && err.name === 'AbortError')) toast('うまくいきませんでした: ' + err.message, 'fail', { seconds: 6 });
      }
      await draw();
    });
    $('#suClose', m).onclick = () => { closeModal(); render(); };
    $('#suDone', m).onclick = () => { CM.markSetupDone(); closeModal(); render(); toast('このPCの初期設定を終えました', 'info'); };
    await draw();
  }

  async function deleteCamera(id) {
    if (!(await requirePc('カメラの削除'))) return;
    const next = JSON.parse(JSON.stringify(CM.settings));
    next.cameras = next.cameras.filter((c) => c.id !== id);
    await CM.applySettings(next);
    await CM.forgetCamFolder(id);
    await CM.forgetCache(id);
    if (ui.draft) ui.draft.cameras = JSON.parse(JSON.stringify(CM.settings.cameras));
    if (ui.camId === id) ui.camId = null;
    render();
  }

  async function togglePause(id) {
    if (!(await requirePc('カメラの一時停止・再開'))) return;
    const next = JSON.parse(JSON.stringify(CM.settings));
    const c = next.cameras.find((x) => x.id === id);
    c.enabled = !c.enabled;
    await CM.applySettings(next);
    if (ui.draft) ui.draft.cameras = JSON.parse(JSON.stringify(CM.settings.cameras));
    toast('「' + c.name + '」を' + (c.enabled ? '再開しました' : '一時停止しました'), 'info');
  }

  async function captureNow(id) {
    const cam = CM.camera(id);
    if (!CM.camReady(cam)) { toast('このPCで、このカメラの写真のフォルダを選んでください(編集から選べます)', 'fail', { seconds: 5 }); return; }
    const rec = await CM.check(cam, Date.now(), { full: true });
    if (!rec) { toast(cam.name + ': 新しい写真はありません(最後の写真のままです)', 'info', { seconds: 4 }); return; }
    if (ui.camId === id) { ui.day = U.ymd(new Date(rec.taken)); ui.recId = rec.id; ui.thumbPage = 0; }
    { const n = CM.runtime(id).lastBatch || 1; toast(cam.name + ': ' + (n > 1 ? '増えていた写真' + n + '枚を記録しました(最新: ' + rec.file + ')' : '取得しました(' + rec.file + ')'), 'info'); }
    render();
  }

  /* ---------- 全体の描き直し ---------- */
  let rendering = false, again = false;
  async function render() {
    if (rendering) { again = true; return; }
    rendering = true;
    try {
      renderHeader();
      renderBanners();
      renderSide();
      renderTabs();
      const view = $('#view');
      const scroll = view.scrollTop;
      if (ui.tab !== 'live') clearInterval(ui.liveTimer);
      if (!CM.backend) {
        view.innerHTML = '<div class="noimg" style="padding:40px">記録の保存先のフォルダにつながっていません。上の「許可する」を押してください。</div>';
      } else if (ui.tab === 'shoot') await renderShoot(view);
      else if (ui.tab === 'live') renderLive(view);
      else if (ui.tab === 'alert') await renderAlert(view);
      else if (ui.tab === 'history') await renderHistory(view);
      else if (ui.tab === 'stats') await renderStats(view);
      else if (ui.tab === 'settings') renderSettings(view);
      view.scrollTop = scroll;
    } catch (e) {
      console.error(e);
    } finally {
      rendering = false;
      if (again) { again = false; render(); }
    }
  }
  ui.render = render;

  /* 設定タブで入力中に、ほかの理由で描き直さない */
  let changeTimer = null;
  CM.on('change', () => {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      if (ui.tab === 'settings' || ui.tab === 'live' || $('#modalRoot').innerHTML) { renderHeader(); renderBanners(); renderSide(); renderTabs(); return; }
      if (ui.tab === 'history') { renderSide(); renderTabs(); return; }
      render();
    }, 150);
  });

  CM.on('toast', ({ alert: al, message }) => {
    const nt = CM.settings.notify.screen;
    toast(message + '  ' + U.hm(new Date(al.at)), al.type === 'fail' ? 'fail' : 'alert', nt.mode === 'auto' ? { seconds: CM.settings.numbers.toastSeconds } : { sticky: true, alertId: al.id === 'test' ? null : al.id });
  });
  CM.on('message', (m) => toast(m, 'fail', { seconds: 6 }));
  CM.on('info', (m) => toast(m, 'info', { seconds: 6 }));

  /* ---------- 操作 ---------- */
  function wire() {
    $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('.tab'); if (t) setTab(t.dataset.tab); });
    $('#areaSel').addEventListener('change', (e) => {
      const v = e.target.value;
      if (v === '*') { ui.closedAreas.clear(); renderSide(); return; }
      ui.closedAreas = new Set(CM.settings.areas.map((a) => a.id).concat(['']).filter((id) => id !== v));
      const first = sortedCams().find((c) => (CM.area(c.areaId) ? c.areaId : '') === v);
      if (first) { selectCamQuiet(first.id); render(); } else renderSide();
    });

    $('#camList').addEventListener('click', (e) => {
      const area = e.target.closest('.area-head');
      if (area) { const id = area.dataset.area; ui.closedAreas.has(id) ? ui.closedAreas.delete(id) : ui.closedAreas.add(id); renderSide(); return; }
      const item = e.target.closest('.cam-item');
      if (item) {
        selectCam(item.dataset.cam);
        if (ui.tab !== 'shoot') setTab('shoot'); // どのタブにいても、そのカメラの定期撮影へ移る
      }
    });
    $('#camList').addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.cam-item, .area-head')) { e.preventDefault(); e.target.click(); }
    });
    const camMenuOn = (root) => root.addEventListener('contextmenu', (e) => {
      const item = e.target.closest('.cam-item, .shoot-head[data-cam]');
      if (!item) return;
      e.preventDefault();
      const cam = CM.camera(item.dataset.cam);
      const menu = document.createElement('div');
      menu.className = 'ctx';
      menu.style.left = e.clientX + 'px';
      menu.style.top = e.clientY + 'px';
      menu.innerHTML = '<div data-c="edit">編集</div><div data-c="now">今すぐ取得</div><div data-c="pause">' + (cam.enabled ? '一時停止' : '再開') + '</div><div data-c="reload">写真を全部取得し直して検査し直す</div><div data-c="del" style="color:#ffb3b5">削除</div>';
      $('#ctxRoot').innerHTML = '';
      $('#ctxRoot').appendChild(menu);
      menu.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const c = ev.target.dataset.c;
        $('#ctxRoot').innerHTML = '';
        if (c === 'edit') cameraModal(cam.id);
        if (c === 'now') captureNow(cam.id);
        if (c === 'pause') togglePause(cam.id);
        if (c === 'reload') offerReload(cam.id);
        if (c === 'del' && (await ask(DEL_MSG(cam.name), '削除する', { danger: true }))) deleteCamera(cam.id);
      });
    });
    camMenuOn($('#camList'));
    camMenuOn($('#view'));
    // 履歴の行・写真を右クリック: 大きく見る・チェック・見比べ・絞り込み
    $('#view').addEventListener('contextmenu', (e) => {
      if (ui.tab !== 'history') return;
      const el = e.target.closest && e.target.closest('[data-view]');
      const r = el && findRecord(el.dataset.view);
      if (!r) return;
      e.preventDefault();
      const h = ui.hist;
      const cam = CM.camera(r.cameraId);
      const items = [{ label: '大きく見る', run: () => showRecordModal(r, h.sortedList) }];
      if (r.file) items.push({ label: h.sel.has(r.id) ? 'チェックを外す' : 'チェックを付ける', run: () => { h.sel.has(r.id) ? h.sel.delete(r.id) : h.sel.add(r.id); render(); } });
      const others = Array.from(h.sel).filter((id) => id !== r.id).map(findRecord).filter((x) => x && x.file);
      if (r.file && others.length === 1) items.push({ label: 'チェックした写真と見比べる', run: () => { const o = others[0]; compareModal(o.taken <= r.taken ? o : r, o.taken <= r.taken ? r : o); } });
      if (h.sel.size) items.push({ label: 'チェックをすべて外す(' + h.sel.size + ')', run: () => { h.sel.clear(); render(); } });
      if (cam && h.cam !== cam.id) items.push({ label: 'このカメラ(' + cam.name + ')だけにする', run: () => { h.cam = cam.id; h.items = null; h.shown = 120; render(); } });
      if (h.result !== r.result) items.push({ label: '結果が「' + CM.resultName(r.result) + '」のものだけにする', run: () => { h.result = r.result; h.items = null; h.shown = 120; render(); } });
      if (h.cam || h.result) items.push({ label: 'カメラと結果の絞り込みを外す', run: () => { h.cam = ''; h.result = ''; h.items = null; h.shown = 120; render(); } });
      showCtx(e.clientX, e.clientY, items);
    });

    document.body.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]');
      if (!act) return;
      const a = act.dataset.act;
      try {
        if (a === 'reconnect') await CM.reconnect();
        if (a === 'notice-close') CM.dismissNotice(act.dataset.nt);
        if (a === 'shared-export') await exportShared();
        if (a === 'shared-create') await createShared();
        if (a === 'shared-write') await writeShared();
        if (a === 'shared-retry') {
          if (!(await requirePc('設定ファイルへの書き込み'))) return;
          const r = await CM.syncShared({ prompt: true });
          if (r === 'written' || r === 'created') toast('設定ファイルに書きました', 'info');
          else if (r === 'conflict') toast('ほかのPCが先に書き換えていたので、書いていません', 'fail', { seconds: 6 });
          else if (r === 'same') { CM.shared.writeError = null; toast('設定ファイルと同じなので、書くことはありません', 'info'); }
          render();
        }
        if (a === 'shared-hide') { ui.diffHidden = act.dataset.key; renderBanners(); }
        if (a === 'shared-reload' || a === 'shared-revert') {
          if (a === 'shared-revert' && !(await requirePc('設定ファイルの内容に戻す'))) return;
          const res = await CM.loadShared(a === 'shared-revert');
          ui.draft = null;
          if (res === 'missing') toast('ツールのフォルダに ' + CM.SHARED_FILE + ' がありません', 'fail', { seconds: 6 });
          else if (res === 'error') toast('設定ファイルを読めませんでした', 'fail', { seconds: 6 });
          else if (res === 'same') toast('設定ファイルは変わっていません', 'info');
          else if (res === 'applied' && !CM.sharedDiffers()) toast('設定ファイルの内容にしました', 'info');
          render();
        }
        if (a === 'shared-choose') {
          const res = await pickToolFolder();
          if (res === false) return;
          ui.draft = null;
          sharedChosenToast(res);
          render();
        }
        if (a === 'notice-alerts') {
          const nt = (CM.notices || []).find((x) => x.id === act.dataset.nt);
          const newest = nt && nt.alerts.slice().sort((x, y) => y.at - x.at)[0];
          if (newest) ui.alertSel = newest.id;
          ui.alertFilter.stage = ''; ui.alertFilter.cam = ''; ui.alertFilter.area = ''; ui.alertFilter.type = ''; ui.alertFilter.from = ''; ui.alertFilter.to = ''; ui.alertFilter.auto = false;
          CM.dismissNotice(act.dataset.nt);
          setTab('alert', true);
        }
        if (a === 'addcam') guardSource(() => cameraModal(null));
        if (a === 'setup') setupModal();
        if (a === 'store-browser') { await CM.setStorage('browser'); toast('記録の保存先をブラウザの中にしました', 'info'); ui.draft = JSON.parse(JSON.stringify(CM.settings)); render(); }
        if (a === 'store-folder') { await CM.setStorage('folder'); toast('記録の保存先を「' + CM.backend.handle.name + '」にしました', 'info'); ui.draft = JSON.parse(JSON.stringify(CM.settings)); render(); }
      } catch (err) {
        if (err && err.name === 'AbortError') return; // フォルダ選びをやめたとき
        console.error(err);
        toast('うまくいきませんでした: ' + err.message, 'fail', { seconds: 6 });
      }
    });

    const view = $('#view');
    // 定期撮影の大きな写真: ホイールで拡大・縮小、ドラッグで動かす、ダブルクリックで元に戻す
    view.addEventListener('wheel', (e) => {
      const box = e.target.closest && e.target.closest('.shoot .mainimg');
      if (!box || !mainZoomBox()) return;
      e.preventDefault();
      const r = box.getBoundingClientRect();
      zoomMainAt(e.clientX - r.left, e.clientY - r.top, ui.zoom.s * (e.deltaY < 0 ? 1.25 : 0.8));
    }, { passive: false });
    view.addEventListener('dblclick', (e) => {
      const box = e.target.closest && e.target.closest('.shoot .mainimg');
      if (!box || e.target.closest('button')) return;
      ui.zoom = { s: 1, tx: 0, ty: 0 };
      applyMainZoom();
    });
    let pan = null;
    view.addEventListener('pointerdown', (e) => {
      const box = e.target.closest && e.target.closest('.shoot .mainimg');
      if (!box || e.target.closest('button') || ui.zoom.s <= 1 || e.button > 0) return;
      pan = { x: e.clientX, y: e.clientY, tx: ui.zoom.tx, ty: ui.zoom.ty };
      box.classList.add('panning');
      e.preventDefault();
    });
    window.addEventListener('pointermove', (e) => {
      if (!pan) return;
      ui.zoom.tx = pan.tx + e.clientX - pan.x;
      ui.zoom.ty = pan.ty + e.clientY - pan.y;
      applyMainZoom();
    });
    window.addEventListener('pointerup', () => {
      if (!pan) return;
      pan = null;
      const m = mainZoomBox();
      if (m) m.box.classList.remove('panning');
    });

    view.addEventListener('click', async (e) => {
      const t = e.target;
      const live = t.closest && t.closest('[data-livecam]');
      if (live) { // ライブのカメラをクリック: そのカメラの定期撮影へ
        selectCamQuiet(live.dataset.livecam);
        ui.day = U.ymd(new Date());
        await setTab('shoot');
        return;
      }
      if (t.matches && t.matches('input[data-pick], input[data-apick], #alertPickAll')) return; // 一覧のチェックは選ぶだけ(開かない)
      if (t.closest && t.closest('td.pick, th.pick')) return;
      const btn = t.closest('button, [data-rec], [data-recinfo], [data-seg], [data-alertrow], [data-view]');
      if (!btn) return;
      if (btn.dataset.mz) {
        const mz = btn.dataset.mz;
        if (mz === 'reset') { ui.zoom = { s: 1, tx: 0, ty: 0 }; ui.rot.deg = 0; applyMainZoom(); }
        else if (mz === 'rl' || mz === 'rr') {
          ui.rot.deg = ((ui.rot.deg || 0) + (mz === 'rr' ? 90 : 270)) % 360;
          // 監視範囲を選んで拡大しているときは、回した後もその範囲を真ん中に出す
          const m = mainZoomBox();
          if (!(m && keepAreaZoom(m.inner))) applyMainZoom();
        }
        else zoomMainCenter(mz === 'in' ? 1.25 : 0.8);
        return;
      }
      if (btn.dataset.hview) { ui.hist.view = btn.dataset.hview; localStorage.setItem('cm.histView', ui.hist.view); render(); return; }
      const cam = selectedCam();
      // 定期撮影
      if (btn.dataset.day) {
        if (btn.dataset.day === 'today') ui.day = U.ymd(new Date());
        else { const d = U.parseYmd(ui.day); d.setDate(d.getDate() + parseInt(btn.dataset.day, 10)); ui.day = U.ymd(d) > U.ymd(new Date()) ? U.ymd(new Date()) : U.ymd(d); }
        ui.recId = null; ui.thumbPage = 0; render(); return;
      }
      if (btn.dataset.step) {
        const recs = CM.recordsFor(cam.id, ui.day).slice().sort((a, b) => b.taken - a.taken);
        const i = recs.findIndex((r) => r.id === ui.recId) + parseInt(btn.dataset.step, 10);
        if (recs[i]) { ui.recId = recs[i].id; render(); }
        return;
      }
      if (btn.dataset.tp) { ui.thumbPage = Math.max(0, ui.thumbPage + parseInt(btn.dataset.tp, 10)); render(); return; }
      if (btn.dataset.rec) { ui.recId = btn.dataset.rec; render(); return; }
      if (btn.dataset.recinfo) { const dayRecs = CM.recordsFor(cam.id, ui.day); const r = dayRecs.find((x) => x.id === btn.dataset.recinfo); if (r) showRecordModal(r, dayRecs); return; }
      if (btn.dataset.seg) {
        const seg = Math.max(5, CM.settings.numbers.timelineMin) * 60000;
        const s = U.parseYmd(ui.day).getTime() + parseInt(btn.dataset.seg, 10) * seg;
        const inSeg = CM.recordsFor(cam.id, ui.day).filter((x) => x.taken >= s && x.taken < s + seg).sort((a, b) => b.taken - a.taken);
        const r = inSeg.find((x) => x.result !== 'fail');
        if (r) { ui.recId = r.id; render(); }
        else if (inSeg.length) toast('この時間は取得に失敗していて、写真がありません', 'info');
        return;
      }
      if (btn.id === 'captureNow') { btn.disabled = true; await captureNow(cam.id); return; }
      if (btn.id === 'togglePause') { await togglePause(cam.id); return; }
      if (btn.id === 'editCam') { cameraModal(cam.id); return; }
      if (btn.dataset.alert) { ui.alertSel = btn.dataset.alert; ui.alertFilter.stage = ''; ui.alertFilter.cam = ''; ui.alertFilter.from = ''; ui.alertFilter.auto = false; setTab('alert', true); return; }
      // ライブ
      if (btn.dataset.lp) { ui.livePage = Math.max(0, ui.livePage + parseInt(btn.dataset.lp, 10)); render(); return; }
      // アラート
      if (btn.dataset.alertrow) { ui.alertSel = btn.dataset.alertrow; render(); return; }
      if (btn.id === 'stageSave') {
        const user = $('#stageUser').value.trim();
        if (!user) { await tell('対応した人の名前を入れてください。'); $('#stageUser').focus(); return; }
        if (!(await requirePc('対応状況の記録'))) return;
        CM.setUser(user);
        await CM.setAlertStage(btn.dataset.id, $('#stageSel').value, $('#stageMemo').value.trim(), { user: user, pc: CM.pc });
        toast('対応状況を記録しました(' + user + '・' + CM.pc + ')', 'info');
        return;
      }
      if (btn.id === 'alertCompare') { alertCompare(btn.dataset.id); return; }
      if (btn.id === 'alertBulk') { bulkStageModal(); return; }
      if (btn.id === 'alertPickClear') { ui.alertPick.clear(); render(); return; }
      if (btn.id === 'alertCsv') { if (!(await requirePc('CSVの書き出し'))) return; CM.download('alerts_' + U.ymd(new Date()) + '.csv', CM.alertsCsv(filteredAlerts())); return; }
      // 集計
      if (btn.dataset.speriod) { ui.statsPeriod = btn.dataset.speriod; localStorage.setItem('cm.statsPeriod', ui.statsPeriod); render(); return; }
      // 履歴
      if (btn.dataset.view) { const r = findRecord(btn.dataset.view); if (r) showRecordModal(r, ui.hist.sortedList); return; }
      if (btn.id === 'histMore') { ui.hist.shown += 120; render(); return; }
      if (btn.id === 'histCsv') { if (!(await requirePc('CSVの書き出し'))) return; CM.download('records_' + ui.hist.from + '_' + ui.hist.to + '.csv', CM.recordsCsv(ui.hist.items || [])); return; }
      if (btn.id === 'histCompare') {
        const [a, b] = Array.from(ui.hist.sel).map(findRecord);
        if (a && b) compareModal(a.taken <= b.taken ? a : b, a.taken <= b.taken ? b : a);
        return;
      }
      if (btn.id === 'histClear') { ui.hist.sel.clear(); render(); return; }
      if (btn.id === 'histExport') {
        if (!(await requirePc('写真の書き出し'))) return;
        try {
          const res = await CM.exportImages(Array.from(ui.hist.sel).map(findRecord).filter(Boolean));
          toast(res.ok + '枚を書き出しました' + (res.missing ? '(元のフォルダから消された写真 ' + res.missing + '枚は飛ばしました)' : ''), 'info', { seconds: 6 });
        } catch (err) { if (err.name !== 'AbortError') toast('書き出せませんでした: ' + err.message, 'fail'); }
        return;
      }
      // 設定
      if (ui.tab === 'settings') await settingsClick(btn, view);
    });

    view.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'dayPick') { if (t.value) { ui.day = t.value > U.ymd(new Date()) ? U.ymd(new Date()) : t.value; ui.recId = null; ui.thumbPage = 0; render(); } return; }
      if (t.id === 'thumbInterval') { ui.thumbInterval = parseInt(t.value, 10); ui.thumbPage = 0; render(); return; }
      if (t.id === 'liveSplit') { ui.liveSplit = parseInt(t.value, 10); localStorage.setItem('cm.liveSplit', t.value); ui.livePage = 0; render(); return; }
      if (t.dataset.af) { ui.alertFilter[t.dataset.af] = t.value; if (t.dataset.af === 'from' || t.dataset.af === 'to') ui.alertFilter.auto = false; render(); return; }
      if (t.id === 'histOrder') { ui.hist.order = t.value; localStorage.setItem('cm.histOrder', t.value); render(); return; }
      if (t.id === 'statsFrom' || t.id === 'statsTo') {
        const f = $('#statsFrom'), g = $('#statsTo');
        if (!f || !g || !U.parseYmd(f.value) || !U.parseYmd(g.value)) return;
        let a = f.value, b = g.value;
        const td = U.ymd(new Date());
        if (a > td) a = td;
        if (b > td) b = td; // 今日より先は数えない
        if (a > b) { if (t.id === 'statsFrom') b = a; else a = b; } // 開始日が終了日より後なら、もう一方を合わせる
        ui.statsPeriod = 'range'; ui.statsFrom = a; ui.statsTo = b;
        localStorage.setItem('cm.statsPeriod', 'range'); localStorage.setItem('cm.statsFrom', a); localStorage.setItem('cm.statsTo', b);
        render(); return;
      }
      if (t.id === 'statsCam') { if (t.value) { ui.camId = t.value; localStorage.setItem('cm.cam', t.value); render(); } return; }
      if (t.dataset.hf) { ui.hist[t.dataset.hf] = t.value; ui.hist.items = null; ui.hist.shown = 120; ui.hist.sel.clear(); render(); return; }
      if (t.dataset.pick) {
        t.checked ? ui.hist.sel.add(t.dataset.pick) : ui.hist.sel.delete(t.dataset.pick);
        render();
        return;
      }
      if (t.dataset.apick) {
        t.checked ? ui.alertPick.add(t.dataset.apick) : ui.alertPick.delete(t.dataset.apick);
        render();
        return;
      }
      if (t.id === 'alertPickAll') {
        $$('[data-apick]', view).forEach((c) => { t.checked ? ui.alertPick.add(c.dataset.apick) : ui.alertPick.delete(c.dataset.apick); });
        render();
        return;
      }
      if (t.id === 'importFile') { importSettings(t.files[0]); return; }
      if (ui.tab === 'settings' && !NOT_SETTINGS.test(t.id || '')) markDirty();
    });
    // このPCの名前と初期化の選択は設定ファイルの変更ではないので「保存していない」にしない
    const NOT_SETTINGS = /^(pcNameSet|rsSettings|rsRecords|rsBase)$/;
    view.addEventListener('input', (e) => { if (ui.tab === 'settings' && e.target.matches('input, textarea, select') && !NOT_SETTINGS.test(e.target.id || '')) markDirty(); });

    setInterval(() => {
      const d = new Date();
      $('#clock').textContent = clockText(d);
    }, 1000);

    window.addEventListener('beforeunload', (e) => {
      if (ui.draftDirty) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  function guardSource(fn) {
    fn();
  }

  async function settingsClick(btn, view) {
    const d = ui.draft;
    readDraftFromForm(view);
    if (btn.dataset.test) { const saved = CM.settings.notify; CM.settings.notify = d.notify; CM.testNotify(btn.dataset.test); CM.settings.notify = saved; return; }
    if (btn.dataset.editcam) { cameraModal(btn.dataset.editcam); return; }
    if (btn.dataset.act === 'area-add') { d.areas.push({ id: U.uid('area'), name: 'エリア' + (d.areas.length + 1) }); markDirty(); renderSettings(view); return; }
    if (btn.dataset.areaUp) { const i = +btn.dataset.areaUp; [d.areas[i - 1], d.areas[i]] = [d.areas[i], d.areas[i - 1]]; markDirty(); renderSettings(view); return; }
    if (btn.dataset.areaDel) {
      const i = +btn.dataset.areaDel;
      const used = CM.settings.cameras.filter((c) => c.areaId === d.areas[i].id).length;
      if (used && !(await ask('このエリアには ' + used + '台のカメラがあります。削除すると、それらは「エリアなし」になります。削除しますか。', '削除する', { danger: true }))) return;
      d.areas.splice(i, 1); markDirty(); renderSettings(view); return;
    }
    if (btn.dataset.act === 'stage-add') { d.stages.splice(Math.max(0, d.stages.length - 1), 0, { id: U.uid('st'), name: '新しい段階', color: '#2f7cf6', done: false }); markDirty(); renderSettings(view); return; }
    if (btn.dataset.stageUp) { const i = +btn.dataset.stageUp; [d.stages[i - 1], d.stages[i]] = [d.stages[i], d.stages[i - 1]]; markDirty(); renderSettings(view); return; }
    if (btn.dataset.stageDel) {
      const i = +btn.dataset.stageDel;
      const used = CM.alerts.filter((a) => a.stageId === d.stages[i].id).length;
      if (used && !(await ask('この段階のアラートが ' + used + '件あります。削除すると、それらは「未対応」と同じ扱いで表示されます。削除しますか。', '削除する', { danger: true }))) return;
      d.stages.splice(i, 1); markDirty(); renderSettings(view); return;
    }
    if (btn.dataset.act === 'pc-save') {
      const v = $('#pcNameSet').value.trim();
      if (!v) { tell('PCの名前を入れてください。'); return; }
      CM.setPc(v);
      toast('このPCの名前を「' + v + '」にしました', 'info');
      return;
    }
    if (btn.dataset.act === 'reset-data') {
      if (!(await requirePc('初期化'))) return;
      const what = { settings: $('#rsSettings').checked, records: $('#rsRecords').checked };
      const names = [what.settings && '設定(カメラ・エリア・アラートの段階など)', what.records && '撮影記録とアラート'].filter(Boolean);
      if (!names.length) { tell('消すものを1つ以上選んでください。'); return; }
      const allPcs = what.settings && CM.sharedRoot ? '\n\n設定は設定ファイル(' + CM.SHARED_FILE + ')にあるので、全員のPCの設定が最初の状態になります。' : '';
      if (!(await ask('次のものを消して、最初の状態に戻しますか。\n\n・' + names.join('\n・') + allPcs + '\n\nこのPCのキャッシュも消します。消したものは元に戻せません。元の写真フォルダの写真には触りません。', '初期化する', { danger: true }))) return;
      await CM.resetData(what);
      ui.draft = JSON.parse(JSON.stringify(CM.settings));
      ui.draftDirty = false;
      ui.hist.items = null; ui.hist.sel = new Set();
      ui.recId = null; ui.alertSel = null; ui.alertPick = new Set();
      Object.assign(ui.alertFilter, { from: '', to: '', area: '', cam: '', type: '', stage: 'open', auto: false });
      if (what.settings) ui.camId = null;
      toast('初期化しました', 'info');
      render();
      return;
    }
    if (btn.dataset.act === 'clear-cache') {
      await CM.clearCache();
      toast('このPCのキャッシュを消しました。次の確認で作り直します。', 'info');
      showCacheInfo();
      return;
    }
    if (btn.dataset.act === 'export-settings') { await exportShared(); return; }
    if (btn.dataset.act === 'import-settings') { if (!(await requirePc('設定の読み込み'))) return; $('#importFile').click(); return; }
    if (btn.id === 'saveSettings') {
      if (!(await requirePc('設定の保存'))) return;
      if (!d.stages.some((s) => s.done)) { tell('「対応済として扱う」にチェックした段階を1つ以上作ってください。'); return; }
      if (!d.users.length) d.users = ['担当者1'];
      d.cameras = CM.settings.cameras; // カメラはその場で保存しているので、今のものを使う
      await CM.applySettings(d);
      ui.draft = JSON.parse(JSON.stringify(CM.settings));
      ui.draftDirty = false;
      toast('設定を保存しました', 'info');
      renderSettings(view);
      return;
    }
    if (btn.id === 'resetSettings') { ui.draft = JSON.parse(JSON.stringify(CM.settings)); ui.draftDirty = false; renderSettings(view); }
  }

  function sharedPanel() {
    const sh = CM.shared;
    const st = !CM.sharedRoot ? '<b>まだ選んでいません</b>(選ぶまで、設定は保存されません)'
      : CM.needSharedPermission ? 'ツールのフォルダの使用をもう一度許可してください(上の「許可する」)'
        : sh.status === 'missing' ? 'ツールのフォルダに ' + CM.SHARED_FILE + ' がありません'
          : sh.status === 'error' ? '設定ファイルを読めませんでした(' + esc(sh.error || '') + ')'
            : sh.writeError ? '<b>設定ファイルに書けませんでした</b>(' + esc(sh.writeError) + ')'
              : sh.conflict ? '<b>ほかのPCが先に書き換えていたので、このPCの変更は書いていません</b>'
                : CM.sharedDiffers() ? '<b>画面の設定が設定ファイルと違います(まだ保存されていません)</b>' : '設定ファイルと同じです(設定を変えると、このファイルに書きます)';
    return '<div class="panel wide" id="sharedPanel"><h3>設定ファイル(全員で同じ設定を使う)</h3><div class="form">' +
      '<label>ツールのフォルダ</label><div class="row"><span>' + esc(CM.sharedRoot ? CM.sharedRoot.name : '未選択') + '</span>' +
      '<button data-act="shared-choose"' + (CM.sharedRoot ? '' : ' class="primary"') + '>' + ICON.folder + ' ' + (CM.sharedRoot ? '選び直す' : 'このHTMLがあるフォルダを選ぶ') + '</button>' +
      (CM.sharedRoot && CM.shared.status === 'missing' ? '<button class="primary" data-act="shared-create">今の設定で作る</button>' : '') +
      (CM.sharedRoot && CM.shared.status !== 'missing' ? '<button data-act="shared-write">設定ファイルに書き込む</button>' : '') +
      (CM.sharedRoot ? '<button data-act="shared-reload">今すぐ読み直す</button><button data-act="shared-revert"' + (sh.settings ? '' : ' disabled') + '>設定ファイルの内容に戻す</button>' : '') + '</div>' +
      (CM.htmlFolderPath() ? '<label>このHTMLの場所</label><div>' + esc(CM.htmlFolderPath()) + '</div>' : '') +
      '<label>状態</label><div>' + st + (sh.readAt ? '<span class="muted">  最後に読んだ時刻 ' + U.fmtDateTime(sh.readAt) + (sh.fileTime ? '、ファイルの更新 ' + U.fmtDateTime(sh.fileTime) : '') + '</span>' : '') + '</div>' +
      '<div class="full muted">設定は、このHTMLと同じフォルダに置きます(PCの中には置きません)。' + CM.SHARED_FILE + ' に全体の設定とカメラの並び、' + CM.CAM_DIR + ' フォルダにカメラ1台ずつのファイル(カメラのID.json)があり、変えたファイルだけを書きます。前の版の1つのファイルは、読んだときに自動で分けます(分ける前のファイルは ' + CM.SHARED_BACKUP + ' に残ります)。起動のたびと ' + CM.settings.numbers.sharedReloadSec + ' 秒ごとに読み、どのPCで設定を変えてもここに書くので、全員が同じ設定になります。' +
      'ブラウザは自分の置き場所を開けないため、各PCで一度だけこのHTMLがあるフォルダを選びます。書く前に読み直し、ほかのPCが先に書き換えていたら上書きせずに知らせます。PC名・操作者名・記録は入りません。</div>' +
      '<label>設定を書き出す</label><div class="row"><button data-act="export-settings">設定を書き出す</button>' +
      '<span class="muted">全部の設定(カメラも)を1つにまとめた ' + CM.SHARED_FILE + ' をこのPCに保存します(控えや、書き込めないフォルダに手で置くとき用。置くと、書ける場所ならカメラごとのファイルに分け直します)。</span></div>' +
      '<label>ファイルから読み込む</label><div class="row"><button data-act="import-settings">ファイルから読み込む</button><input type="file" id="importFile" accept=".json,application/json" class="hidden">' +
      '<span class="muted">読み込んだ設定は「保存」を押すと反映されます。</span></div>' +
      '</div></div>';
  }

  /* ツールのフォルダ(このHTMLがあるフォルダ)を選ぶ。名前がこのHTMLの場所と違えば確かめる。やめたら false */
  async function pickToolFolder() {
    const demo = root.CMDemo && root.CMDemo.active;
    const h = demo ? root.CMDemo.sharedRoot : await root.showDirectoryPicker({ id: 'cm-shared', mode: 'readwrite' });
    const here = CM.htmlFolderPath();
    if (!demo && here && CM.leafDiffers(here, h) && !(await ask('選んだフォルダ「' + h.name + '」は、このHTMLがあるフォルダ「' + CM.pathLeaf(here) + '」と名前が違います。設定ファイルはこのHTMLと同じフォルダに置きます。このフォルダを使いますか。', '使う'))) return false;
    return CM.chooseSharedFolder(h);
  }

  /* ツールのフォルダを選んだ後の知らせ */
  function sharedChosenToast(res) {
    const name = CM.sharedRoot ? CM.sharedRoot.name : '';
    if (res === 'created') toast('ツールのフォルダ「' + name + '」に ' + CM.SHARED_FILE + ' を作りました(このPCの今の設定)', 'info', { seconds: 8 });
    else if (res === 'missing') toast('「' + name + '」に ' + CM.SHARED_FILE + ' を作れませんでした。' + (CM.shared.writeError || ''), 'fail', { seconds: 10 });
    else if (res === 'error') toast('設定ファイルを読めませんでした', 'fail', { seconds: 6 });
    else toast('ツールのフォルダ「' + name + '」の設定を使います', 'info');
  }

  /* ツールのフォルダに設定ファイルを作る(まだないとき) */
  async function createShared() {
    if (!(await requirePc('設定ファイルを作る'))) return;
    if (!(await ask('ツールのフォルダ「' + CM.sharedRoot.name + '」に ' + CM.SHARED_FILE + ' を、このPCの今の設定で作ります。PC名・操作者名・記録は入りません。この後、ブラウザが書き込みの許可を聞くので「変更を保存」などを選んでください。', '作る'))) return;
    try {
      await CM.writeSharedFile(false);
      toast(CM.SHARED_FILE + ' をツールのフォルダに作りました', 'info', { seconds: 6 });
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      await tell((e && e.message) || String(e));
    }
    ui.draft = null;
    render();
  }
  /* 設定ファイルを、このPCの今の設定で上書きする(全員に効く) */
  async function writeShared() {
    if (!(await requirePc('設定ファイルへの書き込み'))) return;
    if (ui.tab === 'settings' && ui.draftDirty) { tell('設定タブに保存していない変更があります。「保存」を押してから書き込んでください。'); return; }
    if (!(await ask('ツールのフォルダの ' + CM.SHARED_FILE + ' とカメラごとのファイルを、このPCの今の設定で上書きします。このファイルを読んでいる全員のPCの設定が、次に読み直したときにこの内容に変わります。PC名・操作者名・記録は入りません。', '書き込む'))) return;
    try {
      await CM.writeSharedFile(true);
      toast('設定ファイルを書き換えました。全員のPCに順に反映されます。', 'info', { seconds: 8 });
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      await tell((e && e.message) || String(e));
    }
    render();
  }

  /* 設定を書き出す。PC名・操作者名・記録・フォルダの場所は入らない */
  async function exportShared() {
    if (!(await requirePc('設定の書き出し'))) return;
    if (ui.tab === 'settings' && ui.draftDirty) { tell('設定タブに保存していない変更があります。「保存」を押してから書き出してください。'); return; }
    CM.download(CM.SHARED_FILE, CM.sharedExportText(), 'application/json');
    toast(CM.SHARED_FILE + ' を書き出しました。全員に反映するには、ツールのHTMLと同じツールのフォルダに置いてください(前のファイルは差し替えます)。', 'info', { seconds: 10 });
  }

  async function importSettings(file) {
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      if (obj && obj.format === 2) { toast('このファイルはカメラの並びだけで、カメラの中身が入っていません。「設定を書き出す」で作ったファイルを読み込んでください。', 'fail', { seconds: 10 }); return; }
      ui.draft = S.normalize(obj);
      markDirty();
      if (await ask('読み込んだ設定にはカメラが ' + ui.draft.cameras.length + '台あります。カメラの登録も入れ替えますか。', 'カメラも入れ替える', { cancelLabel: 'カメラ以外だけ' })) {
        await CM.applySettings(Object.assign({}, CM.settings, { cameras: ui.draft.cameras }));
      }
      ui.draft.cameras = CM.settings.cameras;
      renderSettings($('#view'));
      markDirty();
      toast('読み込みました。「保存」を押すと反映されます。', 'info', { seconds: 6 });
    } catch (e) {
      toast('設定のファイルを読めませんでした', 'fail');
    }
  }

  /* ---------- 起動 ---------- */
  async function start() {
    wire();
    if (ui.tab === 'settings') ui.draft = null;
    await CM.init();
    if (!CM.settings.cameras.length && ui.tab !== 'settings') ui.tab = 'shoot';
    render();
  }
  start().catch((e) => { console.error(e); toast('起動できませんでした: ' + e.message, 'fail', { sticky: true }); });
})(window);
