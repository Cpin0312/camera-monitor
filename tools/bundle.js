// 1つのHTMLファイルにまとめる(配りやすくするため)
//   node tools/bundle.js            -> dist/camera-monitor.html
//   node tools/bundle.js --demo     -> dist/camera-monitor-demo.html(開くとすぐデモ)
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
const demo = process.argv.includes('--demo');
let html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href) =>
  '<style>\n' + fs.readFileSync(path.join(rootDir, href), 'utf8') + '\n</style>');
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, src) =>
  '<script>\n' + fs.readFileSync(path.join(rootDir, src), 'utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>');
if (demo) {
  html = html.replace('<script>', '<script>window.CM_FORCE_DEMO = true;</script>\n  <script>');
  html = html.replace('</title>', '</title>\n  <meta name="claude:search" content="複数のカメラの写真フォルダを定期的に読み、変化があればアラートを出す監視画面のデモです。作り物の写真で、定期撮影のタイムライン、ライブ、アラートの対応記録、履歴を試せます。暗い紺色の職場向けの画面です。">');
}
fs.mkdirSync(path.join(rootDir, 'dist'), { recursive: true });
const out = path.join(rootDir, 'dist', demo ? 'camera-monitor-demo.html' : 'camera-monitor.html');
fs.writeFileSync(out, html);
console.log(out, Math.round(html.length / 1024) + 'KB');
