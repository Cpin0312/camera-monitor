// node --test tests/ で動かす
const test = require('node:test');
const assert = require('node:assert');
const U = require('../js/util.js');
const S = require('../js/settings.js');

test('写真の選び方: 更新日時がいちばん新しいもの(ファイル名は見ない)', () => {
  const files = [
    { name: 'a_20261216_090000.jpg', lastModified: 300 },
    { name: 'b_20261216_100000.JPG', lastModified: 100 },
    { name: 'なんでも.jfif', lastModified: 500 },
    { name: 'note.txt', lastModified: 999 },
  ];
  assert.strictEqual(U.pickImage(files).file.name, 'なんでも.jfif');
  assert.strictEqual(U.pickImage([{ name: 'x.txt' }]), null);
  assert.strictEqual(U.isImageName('IMG_0001.JPG'), true);
});

test('フォルダの書き方をそろえる(前の版の設定)', () => {
  assert.strictEqual(U.normFolder('C:\\写真\\camera01', '写真'), 'camera01');
  assert.strictEqual(U.normFolder(' camera01/ ', 'x'), 'camera01');
  assert.strictEqual(U.normFolder('a\\b', ''), 'a/b');
});

test('画素の違いの割合と範囲', () => {
  const w = 10, h = 10;
  const a = new Uint8Array(100);
  const b = new Uint8Array(100);
  for (let i = 0; i < 20; i++) b[i] = 200; // 上の2行が変わる
  assert.strictEqual(U.diffPercent(a, b, w, h, 25), 20);
  assert.strictEqual(U.diffPercent(a, b, w, h, 25, { x: 0, y: 0.5, w: 1, h: 0.5 }), 0);
  assert.strictEqual(U.diffPercent(a, b, w, h, 25, { x: 0, y: 0, w: 1, h: 0.2 }), 100);
  assert.strictEqual(U.diffPercent(a, new Uint8Array(5), w, h, 25), null);
});

test('次の取得時刻は0時からの区切り', () => {
  const base = new Date(2026, 11, 16, 9, 7, 30).getTime();
  assert.strictEqual(U.nextSlot(base, 15), new Date(2026, 11, 16, 9, 15).getTime());
  assert.strictEqual(U.nextSlot(new Date(2026, 11, 16, 9, 15).getTime(), 15), new Date(2026, 11, 16, 9, 30).getTime());
});

test('表示間隔で間引く', () => {
  const t0 = new Date(2026, 11, 16, 9, 0).getTime();
  const recs = [0, 5, 10, 31, 45].map((m) => ({ taken: t0 + m * 60000 }));
  const out = U.thinRecords(recs, 30);
  assert.deepStrictEqual(out.map((r) => (r.taken - t0) / 60000), [45, 10]);
  assert.strictEqual(U.thinRecords(recs, 0).length, 5);
});

test('いちばん悪い結果とCSV', () => {
  assert.strictEqual(U.worstResult([{ result: 'ok' }, { result: 'fail' }, { result: 'alert' }]), 'fail');
  assert.strictEqual(U.worstResult([]), null);
  assert.strictEqual(U.toCsv([['a', 'b,c'], ['"x"', '']]), 'a,"b,c"\r\n"""x""",');
});

test('設定の補完', () => {
  const s = S.normalize({ cameras: [{ id: 'c1', no: 3, name: 'X', alerts: { change: { on: true } } }], stages: [{ id: 's', name: 'A', color: '#fff', done: false }] });
  assert.strictEqual(s.cameras[0].alerts.change.on, true);
  assert.strictEqual(s.cameras[0].alerts.change.sens, s.numbers.defaultSens);
  assert.strictEqual(s.cameras[0].alerts.baseline, undefined, '基準画像のアラートはない');
  assert.strictEqual(S.normalize({ cameras: [{ id: 'c', alerts: { region: { on: true } } }] }).cameras[0].alerts.region, undefined, '前の版の「指定範囲の変化」は読み込むと消える');
  assert.ok(s.stages.some((x) => x.done), '対応済の段階がひとつはある');
  assert.deepStrictEqual(S.listNumbers('0, 30、60 x', [1]), [0, 30, 60]);
  assert.strictEqual(S.defaultSettings().numbers.recordDays, undefined, '記録の保存期間の設定はない(自動では消さない)');
  assert.strictEqual(S.normalize({ numbers: { recordDays: 30, alertDays: 10 } }).numbers.recordDays, undefined, '前の版の保存期間は読み込むと消える');
});

test('監視範囲ごとの露出', () => {
  assert.strictEqual(S.applyEv(100, 0), 100);
  assert.strictEqual(S.applyEv(100, 1), 200);
  assert.strictEqual(S.applyEv(100, -1), 50);
  assert.strictEqual(S.applyEv(200, 2), 255);
  assert.strictEqual(S.cleanEv(5), 3);
  assert.strictEqual(S.cleanEv('-0.44'), -0.4);
  assert.strictEqual(S.cleanEv('x'), 0);
  const l = S.cleanLed({ id: 'a', name: 'n', rect: { x: 0, y: 0, w: 0.1, h: 0.1 }, threshold: 100, ev: 1.25 });
  assert.strictEqual(l.ev, 1.3);
  assert.strictEqual(S.cleanLed({ rect: { x: 0, y: 0, w: 0.1, h: 0.1 } }).ev, 0);
  assert.strictEqual(S.newLed([], { x: 0, y: 0, w: 0.1, h: 0.1 }).ev, 0);
});

test('監視範囲ごとのコントラスト', () => {
  assert.strictEqual(S.applyEv(100, 0, 1), 100, '1.0 はそのまま');
  assert.strictEqual(S.applyEv(100, 0, 2), 72, '真ん中(128)から離れた分を2倍');
  assert.strictEqual(S.applyEv(200, 0, 2), 255);
  assert.strictEqual(S.applyEv(100, 1, 2), 255, '露出を掛けてからコントラスト(200→272→255)');
  assert.strictEqual(S.applyEv(100, 0, 0.5), 114);
  assert.strictEqual(S.applyEv(150, 2), 255, 'コントラストを渡さなければ今までどおり');
  assert.strictEqual(S.cleanCt(9), 3);
  assert.strictEqual(S.cleanCt(0.1), 0.5);
  assert.strictEqual(S.cleanCt('x'), 1);
  assert.strictEqual(S.cleanCt(undefined), 1);
  assert.strictEqual(S.ctText(1.25), '×1.3');
  assert.strictEqual(S.lightCss(1, 2), 'brightness(2) contrast(2)');
  assert.strictEqual(S.cleanLed({ rect: { x: 0, y: 0, w: 0.1, h: 0.1 } }).ct, 1, '前の版の設定はコントラスト1');
  assert.strictEqual(S.cleanLed({ rect: { x: 0, y: 0, w: 0.1, h: 0.1 }, ct: 1.75 }).ct, 1.8);
  assert.strictEqual(S.newLed([], { x: 0, y: 0, w: 0.1, h: 0.1 }).ct, 1);
});

test('カメラ名をファイル名に使える形にする(マスター写真)', () => {
  assert.strictEqual(U.safeFileName('入口カメラ'), '入口カメラ');
  assert.strictEqual(U.safeFileName('A/B:C*D?"E"<F>|G\\H'), 'A_B_C_D__E__F__G_H');
  assert.strictEqual(U.safeFileName('  前後の空白とおわりの点. . '), '前後の空白とおわりの点');
  assert.strictEqual(U.safeFileName('CON'), 'CON_');
  assert.strictEqual(U.safeFileName('nul.txt'), 'nul_.txt');
  assert.strictEqual(U.safeFileName('a\tb'), 'a_b');
  assert.strictEqual(U.safeFileName('あ'.repeat(100)).length, 80);
  assert.strictEqual(U.safeFileName(''), '');
  const n = S.normalize({ cameras: [
    { id: 'a', name: 'A', master: { file: 'A.jpg', from: 'x.jpg', at: 5 } },
    { id: 'b', name: 'B', master: { file: '../B.jpg' } },
    { id: 'c', name: 'C', master: { file: 'sub\\C.jpg' } },
    { id: 'd', name: 'D', master: 'D.jpg' },
  ] });
  assert.deepStrictEqual(n.cameras[0].master, { file: 'A.jpg', from: 'x.jpg', at: 5 });
  assert.strictEqual(n.cameras[1].master, undefined, 'フォルダをまたぐ名前は使わない');
  assert.strictEqual(n.cameras[2].master, undefined);
  assert.strictEqual(n.cameras[3].master, undefined);
});

test('見比べの違う所の枠', () => {
  const W = 64, H = 32;
  const a = new Uint8Array(W * H), b = new Uint8Array(W * H);
  for (let y = 4; y < 12; y++) for (let x = 8; x < 20; x++) b[y * W + x] = 200; // 大きな違い
  b[30 * W + 60] = 200; // 1画素だけの違い(小さすぎる)
  const r = U.diffRegions(a, b, W, H, 25, 1);
  assert.strictEqual(r.length, 1);
  assert.ok(r[0].x <= 8 / W && r[0].x + r[0].w >= 20 / W && r[0].y <= 4 / H && r[0].y + r[0].h >= 12 / H);
  assert.strictEqual(U.diffRegions(a, b, W, H, 25, 0, 8, 0.01).length, 2);
  assert.strictEqual(U.diffRegions(a, a, W, H, 25, 0).length, 0);
});
