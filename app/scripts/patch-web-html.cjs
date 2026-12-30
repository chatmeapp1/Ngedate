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
const sourceIcon = path.join(process.cwd(), 'public', 'amora-icon-192.png');
if (!fs.existsSync(sourceIcon)) {
  throw new Error('Ikon PWA Amora tidak ditemukan: public/amora-icon-192.png');
}

// Use the dedicated Amora Live brand icon from public assets.
// Expo copies public assets into dist, so no asynchronous image generation is needed.
fs.copyFileSync(sourceIcon, path.join(distDir, 'amora-icon-192.png'));
fs.copyFileSync(sourceIcon, path.join(distDir, 'amora-icon.png'));

const pwaHead = [
  '<meta name="theme-color" content="#10091B" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  '<meta name="apple-mobile-web-app-title" content="Amora Live" />',
  '<link rel="manifest" href="/manifest.webmanifest" />',
  '<link rel="icon" type="image/png" sizes="192x192" href="/amora-icon-192.png" />',
  '<link rel="apple-touch-icon" sizes="192x192" href="/amora-icon-192.png" />'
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

const updateBanner = [
  '<style id="amora-pwa-update-style">',
  '#amora-pwa-update { position: fixed; left: 12px; right: 12px; top: calc(10px + env(safe-area-inset-top)); z-index: 2147483002; display: none; align-items: center; gap: 9px; padding: 9px 10px 9px 12px; border: 1px solid rgba(205,166,255,.34); border-radius: 13px; background: rgba(25,14,39,.96); color: #fff; box-shadow: 0 5px 20px rgba(0,0,0,.34); font: 600 12px/1.3 system-ui,-apple-system,sans-serif; }',
  '#amora-pwa-update.is-visible { display: flex; }',
  '#amora-pwa-update .amora-update-copy { flex: 1; min-width: 0; }',
  '#amora-pwa-update .amora-update-title { font-size: 12px; font-weight: 750; }',
  '#amora-pwa-update .amora-update-subtitle { margin-top: 2px; color: #cfc2df; font-size: 10px; font-weight: 400; }',
  '#amora-pwa-update button { min-height: 32px; border: 0; border-radius: 9px; padding: 0 11px; background: linear-gradient(135deg,#f6d66b,#d6a52e); color: #24152e; font: 800 11px system-ui,-apple-system,sans-serif; white-space: nowrap; }',
  '#amora-pwa-update .amora-update-later { min-height: 30px; padding: 0 7px; background: transparent; color: #d7cce2; font-weight: 600; }',
  '</style>',
  '<aside id="amora-pwa-update" role="status" aria-live="polite">',
  '  <div class="amora-update-copy"><div class="amora-update-title">Update Amora Live tersedia</div><div class="amora-update-subtitle">Versi terbaru siap digunakan.</div></div>',
  '  <button type="button" id="amora-update-now">UPDATE</button>',
  '  <button type="button" class="amora-update-later" id="amora-update-later">Nanti</button>',
  '</aside>',
  '<script id="amora-pwa-update-handler">',
  '(function () {',
  "  if (!('serviceWorker' in navigator)) return;",
  "  var banner = document.getElementById('amora-pwa-update');",
  "  var updateButton = document.getElementById('amora-update-now');",
  "  var laterButton = document.getElementById('amora-update-later');",
  '  var waitingWorker = null;',
  '  var refreshing = false;',
  '  if (!banner || !updateButton) return;',
  "  function showUpdate(worker) { waitingWorker = worker || waitingWorker; banner.classList.add('is-visible'); }",
  "  function watchRegistration(registration) {",
  "    if (registration.waiting && navigator.serviceWorker.controller) showUpdate(registration.waiting);",
  "    registration.addEventListener('updatefound', function () {",
  '      var worker = registration.installing;',
  '      if (!worker) return;',
  "      worker.addEventListener('statechange', function () {",
  "        if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdate(registration.waiting || worker);",
  '      });',
  '    });',
  '  }',
  "  navigator.serviceWorker.addEventListener('message', function (event) {",
  "    if (event.data && event.data.type === 'AMORA_UPDATE_READY') {",
  "      navigator.serviceWorker.getRegistration('/').then(function (registration) { if (registration && registration.waiting) showUpdate(registration.waiting); });",
  '    }',
  '  });',
  "  navigator.serviceWorker.addEventListener('controllerchange', function () {",
  "    if (refreshing) return;",
  '    refreshing = true;',
  '    window.location.reload();',
  '  });',
  "  updateButton.addEventListener('click', function () {",
  '    if (!waitingWorker) return;',
  "    updateButton.disabled = true;",
  "    updateButton.textContent = '...';",
  "    waitingWorker.postMessage({ type: 'AMORA_SKIP_WAITING' });",
  '  });',
  "  if (laterButton) laterButton.addEventListener('click', function () { banner.classList.remove('is-visible'); });",
  "  navigator.serviceWorker.getRegistration('/').then(function (registration) {",
  '    if (!registration) return;',
  '    watchRegistration(registration);',
  "    registration.update().catch(function () {});",
  '    window.setInterval(function () { if (document.visibilityState === "visible") registration.update().catch(function () {}); }, 60 * 60 * 1000);',
  '  });',
  '})();',
  '</script>'
].join('\n');
html = html.replace(/<style id="amora-pwa-update-style">[\s\S]*?<\/script>/i, '');
html = html.replace(/<\/body>/i, updateBanner + '\n</body>');


const installBanner = [
  '<style id="amora-pwa-install-style">',
  '#amora-pwa-install { position: fixed; left: 12px; right: 12px; top: calc(8px + env(safe-area-inset-top)); z-index: 2147483000; display: none; align-items: center; gap: 8px; padding: 7px 8px 7px 12px; border: 1px solid rgba(205,166,255,.34); border-radius: 13px; background: rgba(25,14,39,.96); color: #fff; box-shadow: 0 5px 20px rgba(0,0,0,.34); font: 600 12px/1.3 system-ui,-apple-system,sans-serif; }',
  '#amora-pwa-install.is-visible { display: flex; }',
  '#amora-pwa-install .amora-install-copy { flex: 1; min-width: 0; }',
  '#amora-pwa-install .amora-install-title { font-size: 12px; font-weight: 750; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
  '#amora-pwa-install .amora-install-subtitle { display: none; }',
  '#amora-pwa-install button { min-height: 32px; border: 0; border-radius: 9px; padding: 0 12px; background: linear-gradient(135deg,#f6d66b,#d6a52e); color: #24152e; font: 800 11px system-ui,-apple-system,sans-serif; white-space: nowrap; }',
  '#amora-pwa-install .amora-install-close { width: 30px; min-width: 30px; min-height: 30px; padding: 0; border-radius: 50%; background: rgba(255,255,255,.12); color: #fff; font-size: 17px; }',
  '</style>',
  '<aside id="amora-pwa-install" role="region" aria-label="Install Amora Live">',
  '  <div class="amora-install-copy"><div class="amora-install-title">Install Amora Live</div><div class="amora-install-subtitle">Pasang aplikasi agar Host mudah membuka Amora Live dari layar utama.</div></div>',
  '  <button type="button" id="amora-install-button">INSTALL</button>',
  '  <button type="button" class="amora-install-close" id="amora-install-close" aria-label="Tutup">×</button>',
  '<div id="amora-install-toast" role="status" aria-live="polite" style="display:none;position:fixed;left:20px;right:20px;bottom:calc(92px + env(safe-area-inset-bottom));z-index:2147483001;padding:12px 16px;border-radius:12px;background:#292333;color:#fff;text-align:center;font:13px/1.4 system-ui;box-shadow:0 4px 20px #0008"></div>',
  '</aside>',
  '<script id="amora-pwa-install-prompt">',
  '(function () {',
  "  var deferredPrompt = null;",
  "  var banner = document.getElementById('amora-pwa-install');",
  "  var installButton = document.getElementById('amora-install-button');",
  "  var closeButton = document.getElementById('amora-install-close');",
  "  var toast = document.getElementById('amora-install-toast');",
  "  if (!banner || !installButton) return;",
  "  var DISMISS_KEY = 'amora.installDismissedAt';",
  "  var DISMISS_MS = 3 * 24 * 60 * 60 * 1000;",
  "  var wanted = false;",
  "  function dismissedRecently() { try { return Date.now() - Number(localStorage.getItem(DISMISS_KEY) || 0) < DISMISS_MS; } catch (e) { return false; } }",
  "  // Jangan tutupi layar Live (host/penonton): banner hanya di halaman lain",
  "  function onLivePage() { return /^\\/live(\\/|$)/.test(window.location.pathname); }",
  "  function refresh() { if (wanted && !onLivePage() && !dismissedRecently()) banner.classList.add('is-visible'); else banner.classList.remove('is-visible'); }",
  "  function showBanner() { wanted = true; refresh(); }",
  "  window.setInterval(refresh, 800);",
  "  function hideBanner() { wanted = false; banner.classList.remove('is-visible'); }",
  "  function showToast(message) { if (!toast) return; toast.textContent = message; toast.style.display = 'block'; window.setTimeout(function () { toast.style.display = 'none'; }, 4500); }",
  "  if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) return;",
  "  window.addEventListener('load', function () { window.setTimeout(showBanner, 1200); });",
  "  window.addEventListener('beforeinstallprompt', function (event) {",
  "    event.preventDefault();",
  "    deferredPrompt = event;",
  "    showBanner();",
  "  });",
  "  window.addEventListener('appinstalled', function () { deferredPrompt = null; hideBanner(); });",
  "  installButton.addEventListener('click', async function () {",
  "    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent);",
  "    if (!deferredPrompt) { showToast(ios ? 'Di Safari: ketuk tombol Bagikan (kotak dengan panah ke atas) lalu pilih Tambahkan ke Layar Utama.' : 'Install otomatis belum tersedia di browser ini. Buka menu Chrome ⋮ lalu pilih Install app atau Tambahkan ke layar utama.'); return; }",
  "    var promptEvent = deferredPrompt;",
  "    deferredPrompt = null;",
  "    hideBanner();",
  "    promptEvent.prompt();",
  "    await promptEvent.userChoice;",
  "  });",
  "  if (closeButton) closeButton.addEventListener('click', function () { try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (e) {} hideBanner(); });",
  "})();",
  '</script>'
].join('\n');
html = html.replace(/<style id="amora-pwa-install-style">[\s\S]*?<\/script>/i, '');
html = html.replace(/<\/body>/i, installBanner + '\n</body>');

fs.writeFileSync(file, html);
console.log('Patched dist/index.html for Amora mobile PWA.');
