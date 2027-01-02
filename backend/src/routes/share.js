const express = require('express');
const db = require('../db');
const { getSettings } = require('../services/settings');
const { wrap } = require('../lib/errors');

/** Halaman publik tautan bagikan live: /share/live?id=<id host>. Tanpa login. Membuka app Amora, atau mengarahkan ke unduhan. */
const router = express.Router();

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

router.get('/live', wrap(async (req, res) => {
  const hostId = Number.parseInt(String(req.query.id || ''), 10);
  const base = `${req.protocol}://${req.get('host')}`;
  let host = null;
  let liveId = null;
  if (Number.isSafeInteger(hostId) && hostId > 0) {
    const u = await db.query(`SELECT id, display_name, avatar_url FROM users WHERE id = $1 AND status = 'active'`, [hostId]);
    if (u.rows.length) {
      host = u.rows[0];
      const s = await db.query(`SELECT id FROM live_streams s WHERE host_id = $1 AND status = 'live' AND NOT (s.mystery_started_at IS NOT NULL AND s.mystery_revealed_at IS NULL) ORDER BY started_at DESC LIMIT 1`, [hostId]);
      if (s.rows.length) liveId = Number(s.rows[0].id);
    }
  }
  const name = host ? host.display_name : 'Amora';
  const avatar = host && host.avatar_url ? (/^https?:/.test(host.avatar_url) ? host.avatar_url : base + host.avatar_url) : `${base}/icon.png`;
  const deep = liveId ? `amora://live/${liveId}` : 'amora://';
  // Tombol: kalau app belum terpasang, Chrome membuka tautan unduh. Percobaan otomatis (tanpa sentuhan, sering diblokir Chrome) kembali ke halaman ini, bukan ke halaman depan.
  const mkIntent = (fallback) => `intent://${liveId ? 'live/' + liveId : ''}#Intent;scheme=amora;package=app.amora.chat;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
  const title = host ? (liveId ? `${name} sedang live di Amora` : `${name} di Amora`) : 'Amora Live';
  const desc = liveId ? `Nonton ${name} live sekarang di Amora.` : host ? `${name} sedang tidak live. Buka Amora untuk melihat profilnya.` : 'Live streaming dan chat di Amora.';
  const dl = String((await getSettings(db)).app_download_url || '').trim() || (require('../services/apk').info() ? `${base}/amora.apk` : `${base}/#unduh`);
  const ua = String(req.get('user-agent') || '');
  const android = /Android/i.test(ua);
  const intent = mkIntent(dl);
  const selfUrl = `${base}/share/live?id=${Number.isSafeInteger(hostId) && hostId > 0 ? hostId : ''}&noauto=1`;
  const auto = android && !req.query.noauto ? mkIntent(selfUrl) : null;
  res.set('Cache-Control', 'no-store');
  res.type('html').send(`<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${esc(avatar)}"><meta property="og:type" content="website">
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#17102e;color:#fff;font-family:system-ui,sans-serif;text-align:center}
.c{padding:28px;max-width:360px}.a{width:120px;height:120px;border-radius:60px;object-fit:cover;border:3px solid #a36bff}
.b{display:block;margin-top:22px;padding:14px;border-radius:14px;background:linear-gradient(90deg,#8a5cf6,#e0509b);color:#fff;font-weight:700;text-decoration:none}
.l{display:inline-block;background:#e0314b;border-radius:8px;padding:2px 10px;font-size:13px;font-weight:700;margin-left:6px}p{opacity:.8}</style></head>
<body><div class="c"><img class="a" src="${esc(avatar)}" alt="">
<h2>${esc(name)}${liveId ? '<span class="l">LIVE</span>' : ''}</h2><p>${esc(desc)}</p>
<a class="b" id="open" href="${esc(android ? intent : deep)}">Buka di Amora</a>
<a class="b" style="background:#2c2350" href="${esc(dl)}">Belum punya app? Unduh Amora</a></div>
${auto ? `<script>setTimeout(function(){location.href=${JSON.stringify(auto)}},300)</script>` : ''}</body></html>`);
}));

module.exports = router;
