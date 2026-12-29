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
  'html, body, #root { width: 100%; max-width: 100%; min-height: 100%; margin: 0; overscroll-behavior: none; }',
  'html, body { overflow-x: hidden; overflow-y: auto; -webkit-overflow-scrolling: touch; }',
  'body { min-height: 100vh; min-height: 100dvh; }',
  '#root { min-height: 100vh; min-height: 100dvh; overflow-x: hidden; }',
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
html = html.replace(/<style id="amora-mobile-viewport-lock">[\s\S]*?<\/script>/i, '');
html = html.replace(/<\/head>/i, mobileLock + '\n</head>');


// Amora Live PWA metadata and service worker registration.
const distDir = path.dirname(file);
const sourceIcon = path.join(process.cwd(), 'assets', 'icon.png');
if (!fs.existsSync(sourceIcon)) {
  throw new Error('Ikon Amora tidak ditemukan: assets/icon.png');
}

// Generate real-size PNG icons from the 1024px source using Expo's
// already-installed Jimp image utility dependency.
const Jimp = require('jimp-compact');
(async () => {
  const image = await Jimp.read(sourceIcon);
  await image.clone().resize(192, 192).writeAsync(path.join(distDir, 'amora-icon-192.png'));
  await image.clone().resize(512, 512).writeAsync(path.join(distDir, 'amora-icon-512.png'));
})().catch((error) => {
  console.error('Gagal membuat ikon PWA Amora:', error);
  process.exitCode = 1;
});

const pwaHead = [
  '<meta name="theme-color" content="#10091B" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  '<meta name="apple-mobile-web-app-title" content="Amora Live" />',
  '<link rel="manifest" href="/manifest.webmanifest" />',
  '<link rel="icon" type="image/png" href="/amora-icon.png" />',
  '<link rel="apple-touch-icon" href="/amora-icon.png" />'
].join('\n');

html = html.replace(/<!-- amora-pwa-head-start -->[\s\S]*?<!-- amora-pwa-head-end -->/i, '');
html = html.replace(/<head([^>]*)>/i, '<head$1>\n<!-- amora-pwa-head-start -->\n' + pwaHead + '\n<!-- amora-pwa-head-end -->');

const swRegistration = [
  '<script id="amora-pwa-sw-registration">',
  "if ('serviceWorker' in navigator && location.protocol === 'https:') {",
  "  window.addEventListener('load', function () {",
  "    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function (error) {",
  "      console.error('Amora PWA service worker registration failed:', error);",
  '    });',
  '  });',
  '}',
  '</script>'
].join('\n');
html = html.replace(/<script id="amora-pwa-sw-registration">[\s\S]*?<\/script>/i, '');
html = html.replace(/<\/body>/i, swRegistration + '\n</body>');

fs.writeFileSync(file, html);
console.log('Patched dist/index.html for Amora mobile PWA.');
