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
    liveTimer: null,
    filter: '',
    closedAreas: new Set(),
    alertFilter: { from: U.ymd(new Date(Date.now() - 6 * 86400000)), to: U.ymd(new Date()), area: '', cam: '', type: '', stage: 'open' },
    alertSel: null,
    hist: { cam: '', from: U.ymd(new Date()), to: U.ymd(new Date()), result: '', items: null, shown: 120, sel: new Set() },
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

  function sortedCams() {
    return CM.settings.cameras.slice().sort((a, b) => a.no - b.no);
  }

  function selectCam(id) {
    ui.camId = id;
    localStorage.setItem('cm.cam', id);
    ui.recId = null;
    ui.thumbPage = 0;
    render();
  }

  async function setTab(t) {
    if (ui.tab === 'settings' && t !== 'settings' && ui.draftDirty) {
      if (!(await ask('設定の変更をまだ保存していません。保存せずにほかの画面へ移りますか。', '保存せずに移る', { danger: true }))) return;
    }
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

  function stageChip(stageId) {
    const s = CM.stage(stageId) || { name: '-', color: '#5b6b86' };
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
      if (act === 'open') { el.remove(); ui.alertSel = opts.alertId; ui.alertFilter.stage = ''; setTab('alert'); }
    });
    if (!opts.sticky) setTimeout(() => el.remove(), (opts.seconds || 4) * 1000);
  }
  ui.toast = toast;

  function modal(html, wide) {
    const root2 = $('#modalRoot');
    root2.innerHTML = '<div class="modal-back"><div class="modal' + (wide ? ' wide' : '') + '">' + html + '</div></div>';
    const back = $('.modal-back', root2);
    back.addEventListener('mousedown', (e) => { if (e.target === back) closeModal(); });
    return $('.modal', root2);
  }
  function closeModal() { $('#modalRoot').innerHTML = ''; }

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
  const DEL_MSG = (name) => '「' + name + '」を削除しますか。\n撮影記録とアラートの記録は残ります。元のフォルダの写真には触りません。';

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModal(); $('#ctxRoot').innerHTML = ''; }
  });
  document.addEventListener('click', () => { $('#ctxRoot').innerHTML = ''; });
  document.addEventListener('pointerdown', () => CM.unlockAudio(), { once: true });

  /* 写真の読み込み。data-cam と data-file を持つ箱に画像を入れる */
  async function hydrate(scope) {
    for (const box of $$('[data-file]', scope)) {
      if (box.dataset.done) continue;
      box.dataset.done = '1';
      const cam = CM.camera(box.dataset.cam);
      const url = await CM.imageUrl(cam, box.dataset.file);
      if (url) {
        const img = new Image();
        img.src = url;
        img.alt = box.dataset.file;
        box.innerHTML = '';
        box.appendChild(img);
        if (box.dataset.rect) {
          const r = JSON.parse(box.dataset.rect);
          const d = document.createElement('div');
          d.className = 'rect-box';
          Object.assign(d.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
          box.appendChild(d);
        }
      } else {
        box.innerHTML = '<div class="noimg">元の写真がありません</div>';
      }
    }
  }

  /* ---------- 上の帯・注意の帯・左の列・タブ ---------- */
  function renderHeader() {
    $('#appName').textContent = CM.settings.appName;
    document.title = CM.settings.appName;
    const label = CM.backend ? '記録の保存先: ' + CM.backend.label : '記録の保存先: 未接続';
    $('#storeLabel').textContent = label;
    $('#storeLabel').title = label;
    const sel = $('#userSelect');
    sel.innerHTML = CM.settings.users.map((u) => '<option' + (u === CM.user ? ' selected' : '') + '>' + esc(u) + '</option>').join('');
  }

  function renderBanners() {
    const out = [];
    if (root.CMDemo && root.CMDemo.active) {
      out.push('<div class="banner demo">デモで動いています。写真は作り物で、記録はページを閉じると消えます。' + (root.CM_FORCE_DEMO ? '' : '<a class="btn" href="' + location.pathname + '">デモを終えて自分のフォルダで使う</a>') + '</div>');
    } else if (!ST.supported) {
      out.push('<div class="banner error">このブラウザではフォルダを読めません。Google Chrome か Microsoft Edge で開いてください。<a class="btn" href="?demo">デモで試す</a></div>');
    } else {
      if (CM.needRecordPermission || CM.needSourcePermission) {
        out.push('<div class="banner">ブラウザを開き直したので、フォルダの使用をもう一度許可してください。許可するまで写真の取得は止まっています。<button class="primary" data-act="reconnect">許可する</button></div>');
      } else if (!CM.sourceRoot) {
        out.push('<div class="banner">まず、カメラの写真が入っている親フォルダを選んでください。<button class="primary" data-act="source">' + ICON.folder + ' 親フォルダを選ぶ</button><a class="btn" href="?demo">先にデモで試す</a></div>');
      }
      out.push('<div class="banner hidden" id="closedNote"></div>');
    }
    $('#banners').innerHTML = out.join('');
  }

  function renderSide() {
    const cams = sortedCams();
    $('#camCount').textContent = cams.length + '台';
    const f = ui.filter.trim().toLowerCase();
    const shown = cams.filter((c) => !f || (c.name + ' ' + c.no).toLowerCase().indexOf(f) >= 0);
    const groups = CM.settings.areas.map((a) => ({ area: a, cams: shown.filter((c) => c.areaId === a.id) }));
    const orphan = shown.filter((c) => !CM.area(c.areaId));
    if (orphan.length) groups.push({ area: { id: '', name: 'エリアなし' }, cams: orphan });
    let html = '';
    if (!cams.length) {
      html = '<div class="noimg">カメラがまだありません。<br>下の「＋ 追加」から登録します。</div>';
    }
    for (const g of groups) {
      if (!g.cams.length && f) continue;
      const closed = ui.closedAreas.has(g.area.id);
      html += '<div class="area-head" tabindex="0" role="button" data-area="' + esc(g.area.id) + '">' + (closed ? ICON.right : ICON.down) + esc(g.area.name) + '<span class="count">' + g.cams.length + '</span></div>';
      if (closed) continue;
      for (const c of g.cams) {
        const st = CM.cameraState(c);
        html += '<div tabindex="0" role="button" class="cam-item' + (c.id === ui.camId ? ' sel' : '') + '" data-cam="' + c.id + '" title="' + esc(stateText(st)) + '(右クリックで編集・一時停止・削除)">' +
          '<span class="no">' + c.no + '</span><span class="name">' + esc(c.name) + '</span><span class="dot ' + st + '"></span></div>';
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
    const recs = CM.recordsFor(cam.id, ui.day).slice().sort((a, b) => b.taken - a.taken);
    let rec = recs.find((r) => r.id === ui.recId) || recs[0] || null;
    if (rec) ui.recId = rec.id;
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

    const mainBox = !rec ? '<div class="noimg">' + (isToday ? 'この日はまだ写真を取得していません。<br>右の「今すぐ取得」で1枚読み込めます。' : 'この日の記録はありません') + '</div>'
      : rec.result === 'fail' ? '<div class="noimg">撮影失敗<br><span class="muted">' + esc(rec.reason || '') + '</span></div>'
        : '<div class="noimg" data-cam="' + cam.id + '" data-file="' + esc(rec.file) + '">読み込み中…</div>';

    let thumbs = '';
    pageItems.forEach((r) => {
      const latest = r === thinned[0];
      const sel = r.id === ui.recId ? ' sel' : '';
      if (r.result === 'fail') {
        thumbs += '<div class="thumb failbox' + sel + '" data-rec="' + r.id + '"><div class="noimg">撮影失敗</div><span class="t">' + U.hm(new Date(r.taken)) + '</span>' + (latest ? '<span class="mark">最新</span>' : '') + '</div>';
      } else {
        thumbs += '<div class="thumb' + sel + '" data-rec="' + r.id + '"><div class="noimg" data-cam="' + cam.id + '" data-file="' + esc(r.file) + '"></div><span class="t">' + U.hm(new Date(r.taken)) + '</span>' +
          (latest ? '<span class="mark">最新</span>' : '') + '<span class="r" style="background:var(--' + (r.result === 'alert' ? 'yellow' : 'green') + ')"></span></div>';
      }
    });
    if (!pageItems.length) thumbs = '<div class="noimg" style="grid-column:1/-1">表示できる写真がありません</div>';

    // 最近のアラート
    const recent = CM.alerts.filter((a) => a.cameraId === cam.id).slice(0, n.recentAlerts);
    const recentHtml = recent.length ? recent.map((a) => '<div class="alert-mini"><span class="when">' + fmtShort(a.at) + '</span><span class="grow">' + esc(CM.typeName(a.type)) + '</span>' + stageChip(a.stageId) + '<button class="icon" data-alert="' + a.id + '" title="アラートタブで開く">詳細</button></div>').join('')
      : '<div class="muted">このカメラのアラートはありません</div>';

    const next = CM.nextDue(cam);
    view.innerHTML =
      '<div class="shoot"><div>' +
      '<div class="panel">' +
      '<div class="band"><span class="cam-title">' + cam.no + ' ' + esc(cam.name) + '</span>' + chip(st) +
      '<span class="grow"></span>' +
      '<button class="icon" data-day="-1" title="前の日">' + ICON.left + '</button>' +
      '<input type="date" id="dayPick" value="' + ui.day + '">' +
      '<button class="icon" data-day="1" title="次の日"' + (isToday ? ' disabled' : '') + '>' + ICON.right + '</button>' +
      (isToday ? '' : '<button data-day="today">今日</button>') + '</div>' +
      '<div class="mainimg">' + mainBox +
      (rec ? '<span class="stamp">' + U.fmtDateTime(rec.taken) + (rec.file ? '  ' + esc(rec.file) : '') + '</span>' : '') +
      '<button class="icon nav l" data-step="1" title="1つ前の写真"' + (idx < 0 || idx >= recs.length - 1 ? ' disabled' : '') + '>' + ICON.left + '</button>' +
      '<button class="icon nav r" data-step="-1" title="1つ後の写真"' + (idx <= 0 ? ' disabled' : '') + '>' + ICON.right + '</button>' +
      '</div>' +
      '<div class="thumbs-head"><b>時系列</b><span class="muted">' + thinned.length + '枚</span><span class="grow"></span>' +
      '<label>表示間隔 <select id="thumbInterval">' + intervals.map((v) => '<option value="' + v + '"' + (v === ui.thumbInterval ? ' selected' : '') + '>' + (v === 0 ? 'すべて' : v >= 60 && v % 60 === 0 ? (v / 60) + '時間' : v + '分') + '</option>').join('') + '</select></label>' +
      '<button class="icon" data-tp="-1" title="新しい方へ"' + (ui.thumbPage === 0 ? ' disabled' : '') + '>' + ICON.left + '</button>' +
      '<button class="icon" data-tp="1" title="古い方へ"' + (ui.thumbPage >= pages - 1 ? ' disabled' : '') + '>' + ICON.right + '</button></div>' +
      '<div class="thumbs">' + thumbs + '</div>' +
      '<div class="pager-dots">' + Array.from({ length: Math.min(pages, 12) }, (_, i) => '<span class="' + (i === ui.thumbPage ? 'on' : '') + '"></span>').join('') + '</div>' +
      '</div>' +
      timelineHtml(recs, isToday) +
      '</div><div>' +
      '<div class="panel"><h3>撮影状況</h3><div class="kv">' +
      '<div>状態</div><div>' + chip(st) + '</div>' +
      '<div>最後の取得</div><div>' + (CM.runtime(cam.id).last ? U.fmtDateTime(CM.runtime(cam.id).last.taken) : '-') + '</div>' +
      '<div>次の取得</div><div>' + (next ? U.fmtDateTime(next) : '一時停止中') + '</div>' +
      '<div>取得の間隔</div><div>' + cam.interval + '分</div>' +
      '<div>フォルダ</div><div title="' + esc(cam.folder || '(親フォルダそのもの)') + '">' + esc(cam.folder || '(親フォルダそのもの)') + '</div>' +
      '<div>今日の取得</div><div>' + recsSummary(CM.recordsFor(cam.id, U.ymd(new Date()))) + '</div>' +
      '</div><div class="row">' +
      '<button class="primary" id="captureNow"' + (CM.sourceOk ? '' : ' disabled title="先に親フォルダを選んでください"') + '>' + ICON.refresh + ' 今すぐ取得</button>' +
      '<button id="togglePause">' + (cam.enabled ? ICON.pause + ' 一時停止' : ICON.play + ' 再開') + '</button>' +
      '<button id="editCam">編集</button></div></div>' +
      '<div class="panel" style="margin-top:12px"><h3>最近のアラート</h3>' + recentHtml + '</div>' +
      '</div></div>';
    hydrate(view);
  }

  function recsSummary(recs) {
    const c = { ok: 0, alert: 0, fail: 0 };
    recs.forEach((r) => { c[r.result]++; });
    return '正常 ' + c.ok + ' / アラート ' + c.alert + ' / 失敗 ' + c.fail;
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
    let bars = '';
    for (let i = 0; i < count; i++) {
      const s = day0 + i * seg * 60000;
      const e = s + seg * 60000;
      const inSeg = recs.filter((r) => r.taken >= s && r.taken < e);
      const w = U.worstResult(inSeg);
      const future = isToday && s > now;
      const isCur = cur && cur.taken >= s && cur.taken < e;
      const title = U.hm(new Date(s)) + '〜' + U.hm(new Date(Math.min(e, day0 + 86400000) - 60000)) + (inSeg.length ? '  ' + inSeg.length + '件 ' + stateText(w) : future ? '  まだ来ていない時刻' : '  記録なし');
      bars += '<div class="tl-seg ' + (future ? 'future' : w || '') + (isCur ? ' cur' : '') + '" data-seg="' + i + '" title="' + esc(title) + '"></div>';
    }
    const labels = [];
    for (let h = 0; h <= 24; h += 3) labels.push('<span>' + h + '時</span>');
    return '<div class="panel timeline"><div class="row" style="margin-bottom:8px"><b>撮影タイムライン</b><span class="muted">' + ui.day.replace(/-/g, '/') + '</span><span class="grow"></span>' +
      '<div class="legend"><span><i style="background:var(--green)"></i>正常撮影</span><span><i style="background:var(--yellow)"></i>アラートあり</span><span><i style="background:var(--red)"></i>撮影失敗</span><span><i style="background:#2a3650"></i>まだ来ていない時刻</span></div></div>' +
      '<div class="tl-bar">' + bars + '</div><div class="tl-axis">' + labels.join('') + '</div></div>';
  }

  function firstSteps() {
    const srcDone = !!CM.sourceRoot;
    return '<div class="panel" style="max-width:720px;margin:30px auto">' +
      '<h3 style="font-size:16px;color:var(--text)">はじめに3つだけ設定します</h3>' +
      '<ol style="line-height:2.2;padding-left:20px">' +
      '<li>' + (srcDone ? '✓ ' : '') + 'カメラの写真が入っている<b>親フォルダ</b>を選ぶ ' + (srcDone ? '<span class="muted">(選択済み: ' + esc(CM.sourceRoot.name) + ')</span>' : '<button class="primary" data-act="source">' + ICON.folder + ' 親フォルダを選ぶ</button>') + '</li>' +
      '<li>左下の<b>「＋ 追加」</b>で、カメラごとにその中のフォルダを割り当てる <button data-act="addcam"' + (srcDone ? '' : ' disabled') + '>＋ カメラを追加</button></li>' +
      '<li>カメラの編集画面で<b>「いまの写真を基準にする」</b>を押す(基準画像との違いを見張るため)</li>' +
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
        items.map((c) => '<div class="live-cell" data-livecam="' + c.id + '"><div class="cap"><span>' + c.no + ' ' + esc(c.name) + '</span><span class="muted lt">-</span></div><div class="img"><div class="noimg">読み込み中…</div></div></div>').join('') + '</div>'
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
        if (!old || old.dataset.name !== r.name) imgBox.innerHTML = '<img src="' + r.url + '" data-name="' + esc(r.name) + '" alt="">';
        $('.lt', cell).textContent = U.fmtDateTime(r.time);
      } catch (e) {
        imgBox.innerHTML = '<div class="noimg">フォルダが開けません</div>';
      }
    }
  }

  /* ---------- アラートタブ ---------- */
  function filteredAlerts() {
    const f = ui.alertFilter;
    const from = f.from ? U.parseYmd(f.from).getTime() : -Infinity;
    const to = f.to ? U.parseYmd(f.to).getTime() + 86400000 : Infinity;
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
    const sel = CM.alerts.find((a) => a.id === ui.alertSel) || null;
    const camOpts = sortedCams().map((c) => '<option value="' + c.id + '"' + (f.cam === c.id ? ' selected' : '') + '>' + c.no + ' ' + esc(c.name) + '</option>').join('');
    const rows = list.slice(0, 500).map((a) => {
      const cam = CM.camera(a.cameraId);
      const last = a.history[a.history.length - 1];
      return '<tr class="click' + (a.id === ui.alertSel ? ' sel' : '') + '" data-alertrow="' + a.id + '"><td>' + U.fmtDateTime(a.at) + '</td><td>' + (cam ? cam.no + ' ' + esc(cam.name) : '(削除したカメラ)') + '</td><td>' + esc(CM.typeName(a.type)) + '</td><td>' + (a.diff != null ? a.diff + '%' : esc(a.reason || '')) + '</td><td>' + stageChip(a.stageId) + '</td><td class="muted">' + esc(last.user) + '</td></tr>';
    }).join('');
    view.innerHTML =
      '<div class="panel" style="margin-bottom:12px"><div class="row">' +
      '<label>期間 <input type="date" data-af="from" value="' + f.from + '"> 〜 <input type="date" data-af="to" value="' + f.to + '"></label>' +
      '<label>エリア <select data-af="area"><option value="">すべて</option>' + CM.settings.areas.map((a) => '<option value="' + a.id + '"' + (f.area === a.id ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') + '</select></label>' +
      '<label>カメラ <select data-af="cam"><option value="">すべて</option>' + camOpts + '</select></label>' +
      '<label>種類 <select data-af="type"><option value="">すべて</option>' + S.ALERT_TYPES.map((t) => '<option value="' + t.id + '"' + (f.type === t.id ? ' selected' : '') + '>' + t.name + '</option>').join('') + '</select></label>' +
      '<label>状態 <select data-af="stage"><option value="">すべて</option><option value="open"' + (f.stage === 'open' ? ' selected' : '') + '>対応が終わっていないもの</option>' + CM.settings.stages.map((s) => '<option value="' + s.id + '"' + (f.stage === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></label>' +
      '<span class="grow"></span><button id="alertCsv">一覧をCSVで書き出す</button></div></div>' +
      '<div class="split"><div class="panel" style="padding:0;max-height:calc(100vh - 230px);overflow:auto">' +
      (list.length ? '<table class="list"><thead><tr><th>発生日時</th><th>カメラ</th><th>種類</th><th>差・理由</th><th>状態</th><th>最後に触った人</th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<div class="noimg" style="padding:30px">条件に合うアラートはありません</div>') +
      '</div><div class="panel" id="alertDetail">' + alertDetailHtml(sel) + '</div></div>';
    hydrate(view);
    if (sel && sel.type === 'baseline') {
      const cam = CM.camera(sel.cameraId);
      const url = cam ? await CM.baselineUrl(cam) : null;
      const bx = $('#baseBox');
      if (bx) bx.innerHTML = url ? '<img src="' + url + '" alt="基準画像">' : '<div class="noimg">基準画像がありません</div>';
    }
  }

  function alertDetailHtml(a) {
    if (!a) return '<div class="muted">左の一覧からアラートを選ぶと、ここに写真と対応の記録が出ます。</div>';
    const cam = CM.camera(a.cameraId);
    const imgBox = a.file && cam
      ? '<div class="detail-img"><div class="noimg" data-cam="' + cam.id + '" data-file="' + esc(a.file) + '"' + (a.rect ? ' data-rect=\'' + esc(JSON.stringify(a.rect)) + '\'' : '') + '>読み込み中…</div></div>'
      : '<div class="detail-img"><div class="noimg">' + (a.type === 'fail' ? '撮影失敗のため写真はありません' : '写真の記録がありません') + '</div></div>';
    const base = a.type === 'baseline' ? '<div class="muted" style="margin:4px 0">基準画像</div><div class="detail-img" id="baseBox"><div class="noimg">読み込み中…</div></div>' : '';
    return '<h3>' + esc(CM.alertMessage(a)) + '</h3>' +
      '<div class="muted" style="margin-bottom:8px">' + U.fmtDateTime(a.at) + (a.file ? '  ' + esc(a.file) : '') + '</div>' +
      imgBox + base +
      '<div class="row" style="margin:10px 0"><label>対応状況 <select id="stageSel">' + CM.settings.stages.map((s) => '<option value="' + s.id + '"' + (s.id === a.stageId ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></label>' +
      '<span class="muted">記録する人: ' + esc(CM.user) + '</span></div>' +
      '<textarea id="stageMemo" placeholder="メモ(したこと、気づいたこと)"></textarea>' +
      '<div class="row" style="margin:8px 0 12px"><span class="grow"></span><button class="primary" id="stageSave" data-id="' + a.id + '">記録する</button></div>' +
      '<h3>対応の履歴</h3><div class="hist">' + a.history.slice().reverse().map((h) => '<div>' + U.fmtDateTime(h.at) + ' ' + esc(h.user) + ' ' + stageChip(h.stageId) + ' ' + esc(h.memo || '') + '</div>').join('') + '</div>';
  }

  /* ---------- 履歴タブ ---------- */
  async function renderHistory(view) {
    const h = ui.hist;
    const camOpts = sortedCams().map((c) => '<option value="' + c.id + '"' + (h.cam === c.id ? ' selected' : '') + '>' + c.no + ' ' + esc(c.name) + '</option>').join('');
    const resOpts = [['', 'すべて'], ['ok', '正常'], ['fail', '撮影失敗'], ['alert', 'アラートあり(すべて)']].concat(S.ALERT_TYPES.filter((t) => t.id !== 'fail').map((t) => [t.id, 'アラート: ' + t.name]));
    if (!h.items) h.items = await CM.queryRecords(h.from, h.to, h.cam, h.result);
    const items = h.items.slice(0, h.shown);
    const cards = items.map((r) => {
      const cam = CM.camera(r.cameraId);
      const sel = h.sel.has(r.id);
      const img = r.file && cam ? '<div class="noimg" data-cam="' + cam.id + '" data-file="' + esc(r.file) + '"></div>' : '<div class="noimg">撮影失敗<br><span class="muted">' + esc(r.reason || '') + '</span></div>';
      return '<div class="hcard' + (sel ? ' sel' : '') + '"><div class="img" data-view="' + r.id + '">' + img + '</div><div class="meta"><input type="checkbox" data-pick="' + r.id + '"' + (sel ? ' checked' : '') + (r.file ? '' : ' disabled') + ' title="選ぶ">' +
        '<span class="dot ' + r.result + '"></span><span>' + fmtShort(r.taken) + '</span><span class="muted grow" style="text-align:right">' + (cam ? cam.no + ' ' + esc(cam.name) : '') + '</span></div></div>';
    }).join('');
    view.innerHTML =
      '<div class="panel" style="margin-bottom:12px"><div class="row">' +
      '<label>カメラ <select data-hf="cam"><option value="">すべて</option>' + camOpts + '</select></label>' +
      '<label>日付 <input type="date" data-hf="from" value="' + h.from + '"> 〜 <input type="date" data-hf="to" value="' + h.to + '"></label>' +
      '<label>結果 <select data-hf="result">' + resOpts.map(([v, t]) => '<option value="' + v + '"' + (h.result === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
      '<span class="grow"></span>' +
      '<button id="histCompare"' + (h.sel.size === 2 ? '' : ' disabled') + ' title="2枚選ぶと押せます">選んだ2枚を見比べる</button>' +
      '<button id="histExport"' + (h.sel.size ? '' : ' disabled') + '>選んだ写真を書き出す(' + h.sel.size + ')</button>' +
      '<button id="histCsv">撮影記録をCSVで書き出す</button></div></div>' +
      '<div class="muted" style="margin-bottom:8px">' + h.items.length + '件' + (h.items.length > h.shown ? '(新しい順に' + h.shown + '件を表示)' : '') + '。写真を押すと大きく見られます。</div>' +
      (items.length ? '<div class="hgrid">' + cards + '</div>' : '<div class="noimg" style="padding:30px">条件に合う撮影記録はありません</div>') +
      (h.items.length > h.shown ? '<div class="row" style="justify-content:center;margin-top:12px"><button id="histMore">もっと見る</button></div>' : '');
    hydrate(view);
  }

  function findRecord(id) {
    return (ui.hist.items || []).find((r) => r.id === id);
  }

  function showRecordModal(r) {
    const cam = CM.camera(r.cameraId);
    const m = modal('<h2>' + (cam ? cam.no + ' ' + esc(cam.name) : '') + '  ' + U.fmtDateTime(r.taken) + '</h2>' +
      '<div class="detail-img"><div class="noimg" data-cam="' + r.cameraId + '" data-file="' + esc(r.file || '') + '">読み込み中…</div></div>' +
      '<div class="kv"><div>結果</div><div>' + chip(r.result, CM.resultName(r.result)) + '</div><div>ファイル名</div><div>' + esc(r.file || '-') + '</div>' +
      '<div>アラート</div><div>' + esc((r.alertTypes || []).map(CM.typeName).join(' / ') || 'なし') + '</div>' +
      '<div>差</div><div>前回 ' + val(r.diffs, 'change') + ' / 基準 ' + val(r.diffs, 'baseline') + ' / 範囲 ' + val(r.diffs, 'region') + '</div></div>' +
      '<div class="acts"><button data-close>閉じる</button></div>', true);
    $('[data-close]', m).onclick = closeModal;
    hydrate(m);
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
      '<label>アプリ名</label><input type="text" data-f="appName" value="' + esc(d.appName) + '">' +
      '<label>写真の親フォルダ</label><div class="row"><span>' + esc(CM.sourceRoot ? CM.sourceRoot.name : '未選択') + '</span><button data-act="source">' + ICON.folder + ' 選び直す</button></div>' +
      '<label>記録の保存先</label><div class="row"><span>' + esc(CM.backend ? CM.backend.label : '未接続') + '</span>' +
      '<button data-act="store-browser"' + (CM.backendKind === 'browser' ? ' disabled' : '') + '>ブラウザの中にする</button>' +
      '<button data-act="store-folder">フォルダを選ぶ</button></div>' +
      '<div class="full muted">記録は操作しているパソコンの中にだけ書きます。共有フォルダは選ばないでください。保存先を変えると、今の記録を新しい保存先へ写します。</div>' +
      '<label>使う人の名前</label><textarea data-f="users" placeholder="1行に1人">' + esc(d.users.join('\n')) + '</textarea>' +
      '<div class="full muted">名前を選ぶだけの仕組みなので、ほかの人になりすますことは防げません。</div>' +
      '</div></div>' +
      // エリア
      '<div class="panel"><h3>エリア</h3>' +
      d.areas.map((a, i) => '<div class="area-row"><input type="text" data-area-name="' + i + '" value="' + esc(a.name) + '" class="grow">' +
        '<button class="icon" data-area-up="' + i + '"' + (i === 0 ? ' disabled' : '') + ' title="上へ">↑</button><button class="icon danger" data-area-del="' + i + '" title="削除">×</button></div>').join('') +
      '<button data-act="area-add">＋ エリアを追加</button></div>' +
      // カメラ
      '<div class="panel wide"><h3>カメラ<span class="grow"></span><button data-act="addcam">＋ カメラを追加</button></h3>' +
      (CM.settings.cameras.length ? '<table class="list"><thead><tr><th>番号</th><th>名前</th><th>エリア</th><th>フォルダ</th><th>間隔</th><th>画像の選び方</th><th>アラート</th><th>状態</th><th></th></tr></thead><tbody>' +
        sortedCams().map((c) => '<tr><td>' + c.no + '</td><td>' + esc(c.name) + '</td><td>' + esc((CM.area(c.areaId) || { name: '-' }).name) + '</td><td>' + esc(c.folder || '(親フォルダ)') + '</td><td>' + c.interval + '分</td><td>' + (c.pick === 'filename' ? 'ファイル名の日時' : '最新') + '</td><td>' +
          S.ALERT_TYPES.filter((t) => c.alerts[t.id].on).map((t) => t.name).join('、') + '</td><td>' + (c.enabled ? '取得中' : '一時停止') + '</td><td><button data-editcam="' + c.id + '">編集</button></td></tr>').join('') + '</tbody></table>'
        : '<div class="muted">カメラはまだありません。</div>') +
      '<div class="muted" style="margin-top:6px">カメラの追加・編集・削除はすぐに保存されます。</div></div>' +
      // 知らせ方
      '<div class="panel"><h3>知らせ方</h3><div class="form">' +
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
      numRow('recordDays', '撮影記録の保存期間', '日(0は消さない)', 0, 3650) +
      numRow('alertDays', 'アラートの記録の保存期間', '日(0は消さない)', 0, 3650) +
      numRow('liveReload', 'ライブの読み直し間隔', '秒', 1, 3600) +
      numRow('failCount', '取得失敗とみなすまでの連続回数', '回', 1, 100) +
      numRow('defaultSens', 'アラートの感度の初期値', '%', 0.1, 100, 0.1) +
      numRow('pixelThreshold', '1画素を「違う」とみなす明るさの差', '(0〜255)', 1, 255) +
      numRow('renotifyMin', '同じアラートを再び知らせるまでの間', '分', 0, 1440) +
      numRow('recentAlerts', '最近のアラートの表示件数', '件', 1, 50) +
      numRow('thumbs', '時系列のサムネイル枚数(1ページ)', '枚', 1, 60) +
      textRow('thumbIntervals', '時系列の表示間隔の選択肢', '分、カンマ区切り。0はすべて') +
      numRow('timelineMin', 'タイムラインの1目盛り', '分', 5, 1440) +
      textRow('liveSplits', 'ライブの分割数の選択肢', 'カンマ区切り') +
      numRow('toastSeconds', '画面の知らせを消すまでの秒数', '秒', 1, 600) +
      '</div></div>' +
      // 書き出し
      '<div class="panel wide"><h3>設定の書き出しと読み込み</h3><div class="row"><button data-act="export-settings">設定をファイルに書き出す</button>' +
      '<button data-act="import-settings">ファイルから読み込む</button><input type="file" id="importFile" accept=".json,application/json" class="hidden">' +
      '<span class="muted">ほかのパソコンへ設定を移すときに使います。読み込んだ設定は「保存」を押すと反映されます。</span></div></div>' +
      '</div>' +
      '<div class="save-bar"><button class="primary" id="saveSettings">保存</button><button id="resetSettings">変更を取り消す</button><span class="muted" id="dirtyNote">' + (ui.draftDirty ? '保存していない変更があります' : '') + '</span></div>';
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
    const isNew = !camId;
    const cam = isNew ? S.newCamera(CM.settings) : JSON.parse(JSON.stringify(CM.camera(camId)));
    const subs = await CM.listSubfolders('');
    const a = cam.alerts;
    const HELP = {
      fail: 'フォルダが開けない、または新しい写真が来ていないとき',
      change: 'ひとつ前の写真と比べて',
      baseline: '登録した基準画像(ふだんの様子)と比べて',
      region: '下で囲んだ範囲だけを、ひとつ前の写真と比べて',
    };
    const alertRow = (t) => '<label><input type="checkbox" data-al="' + t.id + '"' + (a[t.id].on ? ' checked' : '') + '> ' + t.name + '</label><div>' +
      (t.id === 'fail' ? '<span class="muted">' + HELP.fail + '</span>' : '<span class="muted">' + HELP[t.id] + '、</span><input type="number" data-sens="' + t.id + '" value="' + a[t.id].sens + '" min="0.1" max="100" step="0.1" aria-label="感度(%)"> <span class="muted">% 以上が変わったら知らせる(小さいほど敏感)</span>') + '</div>';
    const m = modal(
      '<h2>' + (isNew ? 'カメラを追加' : 'カメラを編集') + '</h2>' +
      '<div class="form">' +
      '<label>番号</label><input type="number" id="cNo" value="' + cam.no + '" min="1" max="9999">' +
      '<label>名前</label><input type="text" id="cName" value="' + esc(cam.name) + '">' +
      '<label>エリア</label><select id="cArea">' + CM.settings.areas.map((x) => '<option value="' + x.id + '"' + sel(cam.areaId, x.id) + '>' + esc(x.name) + '</option>').join('') + '</select>' +
      '<label>写真を取得するフォルダ</label><div class="row"><input type="text" id="cFolder" list="subList" value="' + esc(cam.folder) + '" placeholder="親フォルダの中のフォルダ名(空なら親フォルダそのもの)" class="grow">' +
      '<datalist id="subList">' + subs.map((s) => '<option value="' + esc(s) + '">').join('') + '</datalist><button id="cTest">この設定で1枚読む</button></div>' +
      '<div class="full muted" id="cTestOut">親フォルダ「' + esc(CM.sourceRoot ? CM.sourceRoot.name : '未選択') + '」の中のフォルダを選びます。深い場所は「A/B」のように書きます。' + (subs.length ? '' : (CM.sourceRoot ? '(中にフォルダがありません)' : '')) + '</div>' +
      '<label>画像の選び方</label><select id="cPick"><option value="latest"' + sel(cam.pick, 'latest') + '>最新(更新日時がいちばん新しい写真)</option><option value="filename"' + sel(cam.pick, 'filename') + '>ファイル名の日時がいちばん新しい写真</option></select>' +
      '<label>ファイル名の日時の形式</label><div><input type="text" id="cFmt" value="' + esc(cam.nameFormat) + '" style="width:220px"> <span class="muted">YYYY 年、MM 月、DD 日、HH 時、mm 分、ss 秒</span></div>' +
      '<label>取得の間隔</label><div><input type="number" id="cInt" value="' + cam.interval + '" min="1" max="1440"> <span class="muted">分ごと(0時からの区切りで取得)</span></div>' +
      '<label>取得</label><label><input type="checkbox" id="cEnabled"' + (cam.enabled ? ' checked' : '') + '> 取得する(外すと一時停止)</label>' +
      '<div class="full"><h3 style="margin:12px 0 6px">アラート</h3></div>' +
      S.ALERT_TYPES.map(alertRow).join('') +
      '<label>基準画像</label><div class="row"><span class="muted" id="cBaseInfo">' + (cam.baselineFile ? '登録済み(' + U.fmtDateTime(cam.baselineAt) + ')' : '未登録') + '</span><button id="cBase"' + (isNew ? ' disabled title="先に保存してください"' : '') + '>いまの写真を基準にする</button></div>' +
      '<label>見張る範囲</label><div><div class="muted" style="margin-bottom:6px">写真の上をなぞって囲みます。「指定範囲の変化」で使います。</div><div id="regionArea"><button id="cRegionLoad">いまの写真を出す</button></div>' +
      '<div class="row" style="margin-top:6px"><span class="muted" id="cRegionInfo">' + (a.region.rect ? '範囲あり' : '範囲なし') + '</span><button id="cRegionClear">範囲を消す</button></div></div>' +
      '</div>' +
      '<div class="acts">' + (isNew ? '' : '<button class="danger" id="cDel">削除</button><span class="grow"></span>') + '<button id="cCancel">やめる</button><button class="primary" id="cSave">' + (isNew ? '追加する' : '保存する') + '</button></div>', true);

    let rect = a.region.rect;
    const collect = () => {
      cam.no = parseInt($('#cNo', m).value, 10) || cam.no;
      cam.name = $('#cName', m).value.trim() || ('カメラ' + cam.no);
      cam.areaId = $('#cArea', m).value;
      cam.folder = $('#cFolder', m).value.trim().replace(/^\/+|\/+$/g, '');
      cam.pick = $('#cPick', m).value;
      cam.nameFormat = $('#cFmt', m).value.trim() || 'YYYYMMDD_HHmmss';
      cam.interval = U.clampNum($('#cInt', m).value, 1, 1440, cam.interval);
      cam.enabled = $('#cEnabled', m).checked;
      $$('[data-al]', m).forEach((el) => { cam.alerts[el.dataset.al].on = el.checked; });
      $$('[data-sens]', m).forEach((el) => { cam.alerts[el.dataset.sens].sens = U.clampNum(el.value, 0.1, 100, cam.alerts[el.dataset.sens].sens); });
      cam.alerts.region.rect = rect;
      return cam;
    };

    $('#cCancel', m).onclick = closeModal;
    $('#cTest', m).onclick = async () => {
      const out = $('#cTestOut', m);
      out.textContent = '読み込み中…';
      try {
        const f = await CM.pickFromFolder(collect());
        out.textContent = f ? '読めました: ' + f.name + '(' + U.fmtDateTime(f.lastModified) + ')' : 'フォルダは開けましたが、条件に合う写真がありません。画像の選び方や日時の形式を見直してください。';
      } catch (e) {
        out.textContent = 'フォルダが開けません。フォルダ名を見直してください。';
      }
    };
    $('#cSave', m).onclick = async () => {
      collect();
      if (CM.settings.cameras.some((c) => c.no === cam.no && c.id !== cam.id)) { tell('番号 ' + cam.no + ' はほかのカメラが使っています。別の番号にしてください。'); return; }
      const next = JSON.parse(JSON.stringify(CM.settings));
      const i = next.cameras.findIndex((c) => c.id === cam.id);
      if (i >= 0) next.cameras[i] = cam; else next.cameras.push(cam);
      await CM.applySettings(next);
      if (ui.draft) ui.draft.cameras = JSON.parse(JSON.stringify(CM.settings.cameras));
      closeModal();
      if (isNew) { selectCam(cam.id); toast('「' + cam.name + '」を追加しました。編集画面で基準画像を登録できます。', 'info', { seconds: 6 }); }
      else render();
    };
    if ($('#cDel', m)) $('#cDel', m).onclick = async () => {
      if (!(await ask(DEL_MSG(cam.name), '削除する', { danger: true }))) return;
      await deleteCamera(cam.id);
      closeModal();
    };
    $('#cBase', m).onclick = async () => {
      try {
        const real = CM.camera(cam.id);
        Object.assign(real, { folder: collect().folder, pick: cam.pick, nameFormat: cam.nameFormat });
        await CM.setBaselineFromLatest(real);
        cam.baselineFile = real.baselineFile;
        cam.baselineAt = real.baselineAt;
        $('#cBaseInfo', m).textContent = '登録済み(' + U.fmtDateTime(real.baselineAt) + ')';
      } catch (e) {
        tell('基準画像を登録できませんでした: ' + e.message);
      }
    };
    $('#cRegionClear', m).onclick = () => {
      rect = null;
      $('#cRegionInfo', m).textContent = '範囲なし';
      const cv = $('#regionArea canvas', m);
      if (cv) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
    };
    $('#cRegionLoad', m).onclick = async () => {
      let f = null;
      try { f = await CM.pickFromFolder(collect()); } catch (e) { f = null; }
      if (!f) { tell('写真を読めませんでした。フォルダ名を確かめてください。'); return; }
      const url = URL.createObjectURL(f.file);
      $('#regionArea', m).innerHTML = '<div class="region-wrap"><img src="' + url + '" alt=""><canvas></canvas></div>';
      const img = $('#regionArea img', m);
      img.onload = () => setupRegion($('#regionArea canvas', m), img, rect, (r) => { rect = r; $('#cRegionInfo', m).textContent = r ? '範囲あり' : '範囲なし'; });
    };
  }

  function setupRegion(cv, img, rect, onChange) {
    cv.width = img.clientWidth;
    cv.height = img.clientHeight;
    const ctx = cv.getContext('2d');
    const draw = (r) => {
      ctx.clearRect(0, 0, cv.width, cv.height);
      if (!r) return;
      ctx.fillStyle = 'rgba(245,165,36,0.18)';
      ctx.strokeStyle = '#f5a524';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.fillRect(r.x * cv.width, r.y * cv.height, r.w * cv.width, r.h * cv.height);
      ctx.strokeRect(r.x * cv.width, r.y * cv.height, r.w * cv.width, r.h * cv.height);
    };
    draw(rect);
    let start = null;
    const pos = (e) => {
      const b = cv.getBoundingClientRect();
      return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) };
    };
    const toRect = (p, q) => ({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) });
    cv.onpointerdown = (e) => { start = pos(e); cv.setPointerCapture(e.pointerId); };
    cv.onpointermove = (e) => { if (start) draw(toRect(start, pos(e))); };
    cv.onpointerup = (e) => {
      if (!start) return;
      const r = toRect(start, pos(e));
      start = null;
      if (r.w < 0.01 || r.h < 0.01) { draw(rect); return; }
      rect = r;
      draw(r);
      onChange(r);
    };
  }

  async function deleteCamera(id) {
    const next = JSON.parse(JSON.stringify(CM.settings));
    next.cameras = next.cameras.filter((c) => c.id !== id);
    await CM.applySettings(next);
    if (ui.draft) ui.draft.cameras = JSON.parse(JSON.stringify(CM.settings.cameras));
    if (ui.camId === id) ui.camId = null;
    render();
  }

  async function togglePause(id) {
    const next = JSON.parse(JSON.stringify(CM.settings));
    const c = next.cameras.find((x) => x.id === id);
    c.enabled = !c.enabled;
    await CM.applySettings(next);
    if (ui.draft) ui.draft.cameras = JSON.parse(JSON.stringify(CM.settings.cameras));
    toast('「' + c.name + '」を' + (c.enabled ? '再開しました' : '一時停止しました'), 'info');
  }

  async function captureNow(id) {
    const cam = CM.camera(id);
    if (!CM.sourceOk) { toast('先に写真の親フォルダを選んでください', 'fail'); return; }
    const rec = await CM.capture(cam, Date.now());
    if (!rec) return;
    if (ui.camId === id) { ui.day = U.ymd(new Date()); ui.recId = rec.id; ui.thumbPage = 0; }
    if (rec.result === 'fail') toast(cam.name + ': 撮影失敗(' + rec.reason + ')', 'fail', { seconds: 6 });
    else toast(cam.name + ': 取得しました(' + rec.file + ')', 'info');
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
    $('#userSelect').addEventListener('change', (e) => CM.setUser(e.target.value));
    $('#camFilter').addEventListener('input', (e) => { ui.filter = e.target.value; renderSide(); });
    $('#addCam').addEventListener('click', () => guardSource(() => cameraModal(null)));

    $('#camList').addEventListener('click', (e) => {
      const area = e.target.closest('.area-head');
      if (area) { const id = area.dataset.area; ui.closedAreas.has(id) ? ui.closedAreas.delete(id) : ui.closedAreas.add(id); renderSide(); return; }
      const item = e.target.closest('.cam-item');
      if (item) {
        selectCam(item.dataset.cam);
        if (ui.tab !== 'shoot' && ui.tab !== 'live') setTab('shoot');
      }
    });
    $('#camList').addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.cam-item, .area-head')) { e.preventDefault(); e.target.click(); }
    });
    $('#camList').addEventListener('contextmenu', (e) => {
      const item = e.target.closest('.cam-item');
      if (!item) return;
      e.preventDefault();
      const cam = CM.camera(item.dataset.cam);
      const menu = document.createElement('div');
      menu.className = 'ctx';
      menu.style.left = e.clientX + 'px';
      menu.style.top = e.clientY + 'px';
      menu.innerHTML = '<div data-c="edit">編集</div><div data-c="now">今すぐ取得</div><div data-c="pause">' + (cam.enabled ? '一時停止' : '再開') + '</div><div data-c="del" style="color:#ffb3b5">削除</div>';
      $('#ctxRoot').innerHTML = '';
      $('#ctxRoot').appendChild(menu);
      menu.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const c = ev.target.dataset.c;
        $('#ctxRoot').innerHTML = '';
        if (c === 'edit') cameraModal(cam.id);
        if (c === 'now') captureNow(cam.id);
        if (c === 'pause') togglePause(cam.id);
        if (c === 'del' && (await ask(DEL_MSG(cam.name), '削除する', { danger: true }))) deleteCamera(cam.id);
      });
    });

    document.body.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]');
      if (!act) return;
      const a = act.dataset.act;
      try {
        if (a === 'reconnect') await CM.reconnect();
        if (a === 'source') { await CM.chooseSourceFolder(); toast('親フォルダ「' + CM.sourceRoot.name + '」を選びました', 'info'); render(); }
        if (a === 'addcam') guardSource(() => cameraModal(null));
        if (a === 'store-browser') { await CM.setStorage('browser'); toast('記録の保存先をブラウザの中にしました', 'info'); ui.draft = JSON.parse(JSON.stringify(CM.settings)); render(); }
        if (a === 'store-folder') { await CM.setStorage('folder'); toast('記録の保存先を「' + CM.backend.handle.name + '」にしました', 'info'); ui.draft = JSON.parse(JSON.stringify(CM.settings)); render(); }
      } catch (err) {
        if (err && err.name === 'AbortError') return; // フォルダ選びをやめたとき
        console.error(err);
        toast('うまくいきませんでした: ' + err.message, 'fail', { seconds: 6 });
      }
    });

    const view = $('#view');
    view.addEventListener('click', async (e) => {
      const t = e.target;
      const btn = t.closest('button, [data-rec], [data-seg], [data-alertrow], [data-view]');
      if (!btn) return;
      const cam = selectedCam();
      // 定期撮影
      if (btn.dataset.day) {
        if (btn.dataset.day === 'today') ui.day = U.ymd(new Date());
        else { const d = U.parseYmd(ui.day); d.setDate(d.getDate() + parseInt(btn.dataset.day, 10)); ui.day = U.ymd(d); }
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
      if (btn.dataset.seg) {
        const seg = Math.max(5, CM.settings.numbers.timelineMin) * 60000;
        const s = U.parseYmd(ui.day).getTime() + parseInt(btn.dataset.seg, 10) * seg;
        const r = CM.recordsFor(cam.id, ui.day).filter((x) => x.taken >= s && x.taken < s + seg).sort((a, b) => b.taken - a.taken)[0];
        if (r) { ui.recId = r.id; render(); }
        return;
      }
      if (btn.id === 'captureNow') { btn.disabled = true; await captureNow(cam.id); return; }
      if (btn.id === 'togglePause') { await togglePause(cam.id); return; }
      if (btn.id === 'editCam') { cameraModal(cam.id); return; }
      if (btn.dataset.alert) { ui.alertSel = btn.dataset.alert; ui.alertFilter.stage = ''; ui.alertFilter.cam = ''; ui.alertFilter.from = ''; setTab('alert'); return; }
      // ライブ
      if (btn.dataset.lp) { ui.livePage = Math.max(0, ui.livePage + parseInt(btn.dataset.lp, 10)); render(); return; }
      // アラート
      if (btn.dataset.alertrow) { ui.alertSel = btn.dataset.alertrow; render(); return; }
      if (btn.id === 'stageSave') {
        await CM.setAlertStage(btn.dataset.id, $('#stageSel').value, $('#stageMemo').value.trim());
        toast('対応状況を記録しました', 'info');
        return;
      }
      if (btn.id === 'alertCsv') { CM.download('alerts_' + U.ymd(new Date()) + '.csv', CM.alertsCsv(filteredAlerts())); return; }
      // 履歴
      if (btn.dataset.view) { const r = findRecord(btn.dataset.view); if (r) showRecordModal(r); return; }
      if (btn.id === 'histMore') { ui.hist.shown += 120; render(); return; }
      if (btn.id === 'histCsv') { CM.download('records_' + ui.hist.from + '_' + ui.hist.to + '.csv', CM.recordsCsv(ui.hist.items || [])); return; }
      if (btn.id === 'histCompare') {
        const [a, b] = Array.from(ui.hist.sel).map(findRecord);
        const box = (r) => { const c = CM.camera(r.cameraId); return '<div><div class="muted">' + (c ? c.no + ' ' + esc(c.name) : '') + '  ' + U.fmtDateTime(r.taken) + '</div><div class="detail-img"><div class="noimg" data-cam="' + r.cameraId + '" data-file="' + esc(r.file) + '"></div></div></div>'; };
        const m = modal('<h2>見比べる</h2><div class="compare">' + box(a) + box(b) + '</div><div class="acts"><button data-close>閉じる</button></div>', true);
        $('[data-close]', m).onclick = closeModal;
        hydrate(m);
        return;
      }
      if (btn.id === 'histExport') {
        try {
          const res = await CM.exportImages(Array.from(ui.hist.sel).map(findRecord).filter(Boolean));
          toast(res.ok + '枚を書き出しました' + (res.missing ? '(元の写真がない ' + res.missing + '枚は飛ばしました)' : ''), 'info', { seconds: 6 });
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
      if (t.dataset.af) { ui.alertFilter[t.dataset.af] = t.value; render(); return; }
      if (t.dataset.hf) { ui.hist[t.dataset.hf] = t.value; ui.hist.items = null; ui.hist.shown = 120; ui.hist.sel.clear(); render(); return; }
      if (t.dataset.pick) {
        t.checked ? ui.hist.sel.add(t.dataset.pick) : ui.hist.sel.delete(t.dataset.pick);
        render();
        return;
      }
      if (t.id === 'importFile') { importSettings(t.files[0]); return; }
      if (ui.tab === 'settings') markDirty();
    });
    view.addEventListener('input', (e) => { if (ui.tab === 'settings' && e.target.matches('input, textarea, select')) markDirty(); });

    setInterval(() => {
      const d = new Date();
      $('#clock').textContent = d.getFullYear() + '/' + U.pad(d.getMonth() + 1) + '/' + U.pad(d.getDate()) + ' ' + U.hms(d);
    }, 1000);

    window.addEventListener('beforeunload', (e) => {
      if (ui.draftDirty) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  function guardSource(fn) {
    if (!CM.sourceRoot) { toast('先に写真の親フォルダを選んでください', 'fail', { seconds: 5 }); return; }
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
    if (btn.dataset.act === 'export-settings') { CM.download('camera-monitor-settings.json', JSON.stringify(CM.settings, null, 2), 'application/json'); return; }
    if (btn.dataset.act === 'import-settings') { $('#importFile').click(); return; }
    if (btn.id === 'saveSettings') {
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

  async function importSettings(file) {
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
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
