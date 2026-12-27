const fs = require('node:fs');
const path = require('node:path');

const file = path.join(process.cwd(), 'dist', 'index.html');
if (!fs.existsSync(file)) {
  throw new Error('dist/index.html tidak ditemukan. Jalankan Expo export terlebih dahulu.');
}

let html = fs.readFileSync(file, 'utf8');
html = html.replace(/<html\b([^>]*)>/i, (tag, attrs) => {
  const withoutLang = attrs.replace(/\s+lang=(["']).*?\1/i, '');
  return '<html' + withoutLang + ' lang="id">';
});

const viewport = '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />';
if (/<meta\s+name=["']viewport["'][^>]*>/i.test(html)) {
  html = html.replace(/<meta\s+name=["']viewport["'][^>]*>/i, viewport);
} else {
  html = html.replace(/<head([^>]*)>/i, '<head$1>\n    ' + viewport);
}

const mobileLock = [
  '<style id="amora-mobile-viewport-lock">',
  'html, body, #root { width: 100%; max-width: 100%; height: 100%; margin: 0; overflow: hidden; overscroll-behavior: none; }',
  'html, body, #root, *, *::before, *::after { touch-action: none !important; }',
  'body { position: fixed; inset: 0; }',
  '#root { height: 100dvh; }',
  '*, *::before, *::after { box-sizing: border-box; }',
  '</style>',
  '<script id="amora-disable-pinch-zoom">',
  '(function () {',
  '  function blockMultiTouch(event) { if (event.touches && event.touches.length > 1) event.preventDefault(); }',
  "  document.addEventListener('touchstart', blockMultiTouch, { passive: false, capture: true });",
  "  document.addEventListener('touchmove', blockMultiTouch, { passive: false, capture: true });",
  "  document.addEventListener('gesturestart', function (event) { event.preventDefault(); }, { passive: false });",
  "  document.addEventListener('gesturechange', function (event) { event.preventDefault(); }, { passive: false });",
  '})();',
  '</script>'
].join('\n');

// Replace any previous lock block so every build receives the latest mobile rules.
html = html.replace(/<style id="amora-mobile-viewport-lock">[\\s\\S]*?<\\/script>/i, '');
html = html.replace(/<\\/head>/i, mobileLock + '\\n</head>');

fs.writeFileSync(file, html);
console.log('Patched dist/index.html for Amora mobile PWA.');
