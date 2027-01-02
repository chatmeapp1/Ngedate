const express = require('express');
const http = require('http');
const config = require('../config');
const v = require('../lib/validate');
const live = require('../services/live');
const liveSnap = require('../services/liveSnap');
const pk = require('../services/pk');
const settings = require('../services/settings');
const storage = require('../lib/storage');
const { wrap, forbidden, badRequest } = require('../lib/errors');
const realtime = require('../realtime');

/** Daftar & tonton live, obrolan live, dan kendali siaran host. Dipasang di /api/live (wajib login). */
const router = express.Router();

router.get('/', wrap(async (req, res) => {
  res.json(await live.listLive(req.user.id));
}));

// Host: siaran saya yang masih aktif (menunggu / live)
router.get('/mine', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  const gs = await settings.getSettings();
  const provider = live.providerForHost(req.user.id, req.query.lk === '1', live.lkAuto(gs));
  res.json({ current: await live.hostCurrent(req.user.id), provider, agoraAppId: provider === 'agora' ? config.agoraAppId : null, livekitUrl: provider === 'livekit' ? config.livekitUrl : null, beautyEngine: Number(gs.beauty_gpupixel) >= 1 ? 'nosmai' : 'agora' });
}));

// Host: gift yang boleh jadi tiket kunci room (sesuai aturan server)
router.get('/ticket-options', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  const db = require('../db');
  const { mapGift } = require('./gifts');
  const st = await settings.getSettings();
  const min = Number(st.ticket_min_price), max = Number(st.ticket_max_price);
  const { rows } = await db.query(`SELECT * FROM gifts WHERE active AND NOT jackpot AND host_multiplier <= 1 AND vip_min = 0 AND price BETWEEN $1 AND $2 ORDER BY sort_order, price`, [min, max]);
  const share = Number(st.gift_host_share);
  res.json({ min, max, gifts: rows.map((g) => ({ ...mapGift(g), hostIncome: Math.floor(Number(g.price) * share) })) });
}));

// Battle PK (sebelum rute '/:id' supaya 'pk' tidak dianggap id)
const hostOnly = (req) => { if (req.user.role !== 'host') throw forbidden('Hanya host'); };
router.get('/pk/candidates', wrap(async (req, res) => { hostOnly(req); res.json({ items: await pk.candidates(req.user.id) }); }));
router.post('/pk/invite', wrap(async (req, res) => { hostOnly(req); res.status(201).json(await pk.invite(req.user.id, v.id(req.body && req.body.hostId, 'hostId'))); }));
router.post('/pk/:id/respond', wrap(async (req, res) => { hostOnly(req); res.json(await pk.respond(req.user.id, v.id(req.params.id), !!(req.body && req.body.accept))); }));
router.post('/pk/:id/cancel', wrap(async (req, res) => { hostOnly(req); res.json(await pk.cancel(req.user.id, v.id(req.params.id))); }));
router.post('/pk/:id/stop', wrap(async (req, res) => { hostOnly(req); res.json(await pk.stop(req.user.id, v.id(req.params.id))); }));

// Riwayat siaran host (sebelum rute '/:id' supaya 'history' tidak dianggap id)
router.get('/history', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  res.json(await live.history(req.user.id));
}));

router.get('/history/:id', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  res.json(await live.historyDetail(req.user.id, v.id(req.params.id)));
}));

router.post('/start', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host yang bisa live');
  res.status(201).json(await live.start(req.user.id, req.body && req.body.title, !!(req.body && req.body.lk === true)));
}));

// Host mengirim detak tiap beberapa detik selama siaran berjalan (Agora)
router.post('/:id/heartbeat', wrap(async (req, res) => {
  res.json(await live.heartbeat(req.user.id, v.id(req.params.id)));
}));

router.post('/:id/end', wrap(async (req, res) => {
  const reason = req.body && req.body.reason === 'absent' ? 'absent' : 'host';
  res.json(await live.endByHost(req.user.id, v.id(req.params.id), reason));
}));

// Host: unggah foto bukti siaran (otomatis dari app atas permintaan admin / cek kehadiran)
router.post('/:id/snapshot', storage.single, wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  res.status(201).json(await liveSnap.add(req, req.user.id, v.id(req.params.id), req.body && req.body.reason));
}));

router.patch('/:id', wrap(async (req, res) => {
  res.json(await live.setTitle(req.user.id, v.id(req.params.id), req.body && req.body.title));
}));

// Host mengunci room dengan gift sebagai tiket (giftId) atau membuka kunci (giftId kosong)
router.put('/:id/ticket', wrap(async (req, res) => {
  res.json(await live.setTicket(req.user.id, v.id(req.params.id), req.body && req.body.giftId));
}));

// Penonton membeli tiket: mengirim gift tiket (gift biasa, host menerima bagian gift seperti biasa)
router.post('/:id/ticket', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  const t = await live.detail(id, req.user.id);
  if (!t.ticket) throw badRequest('Room ini tidak dikunci');
  res.status(201).json(await live.sendGift(req.user.id, id, t.ticket.giftId, 1));
}));

router.put('/:id/note', wrap(async (req, res) => {
  res.json(await live.setNote(req.user.id, v.id(req.params.id), req.body && req.body.text));
}));

// Buka WhatsApp host di room live
// Host Misteri: host memulai (target koin) / membuka lebih awal
router.post('/:id/mystery', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  res.json(await require('../services/liveMystery').start(req.user.id, v.id(req.params.id), req.body || {}));
}));
router.post('/:id/mystery/reveal', wrap(async (req, res) => {
  res.json(await require('../services/liveMystery').revealNow(req.user.id, v.id(req.params.id)));
}));

router.get('/:id/wa', wrap(async (req, res) => {
  res.json(await require('../services/liveWa').status(req.user.id, v.id(req.params.id)));
}));
router.put('/:id/wa', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  res.json(await require('../services/liveWa').set(req.user.id, v.id(req.params.id), req.body || {}));
}));

router.get('/:id/summary', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  res.json(await live.summary(req.user.id, v.id(req.params.id)));
}));

router.get('/:id/viewers/:userId', wrap(async (req, res) => {
  res.json(await live.viewerProfile(req.user.id, v.id(req.params.id), v.id(req.params.userId, 'userId')));
}));

// Host memblokir penonton dari room: diblokir (tidak bisa masuk live / chat host ini lagi) dan langsung dikeluarkan dari room
router.post('/:id/block', wrap(async (req, res) => {
  if (req.user.role !== 'host') throw forbidden('Hanya host');
  const id = v.id(req.params.id);
  const userId = v.id(req.body && req.body.userId, 'userId');
  const db = require('../db');
  const { rows } = await db.query(`SELECT 1 FROM live_streams WHERE id = $1 AND host_id = $2`, [id, req.user.id]);
  if (!rows.length) throw forbidden('Bukan siaran kamu');
  const { refund } = await require('../services/safety').blockUser(req.user.id, userId);
  if (refund) {
    realtime.emitTo(refund.userId, 'chat:refunded', { conversationId: refund.conversationId, amount: refund.amount, messageIds: refund.messageIds });
    await require('./conversations').pushBalances([refund.userId]);
  }
  await realtime.removeViewer(id, userId);
  await require('../services/liveGuest').onViewerGone(id, userId);
  res.status(201).json({ ok: true });
}));

// Kursi tamu suara: penonton minta naik / batal; host lihat daftar, terima, tolak, bisukan, turunkan; tamu turun sendiri
const liveGuest = require('../services/liveGuest');
router.post('/:id/guest/request', wrap(async (req, res) => res.status(201).json(await liveGuest.request(req.user.id, v.id(req.params.id)))));
router.delete('/:id/guest/request', wrap(async (req, res) => res.json(await liveGuest.cancel(req.user.id, v.id(req.params.id)))));
router.get('/:id/guest/requests', wrap(async (req, res) => res.json(await liveGuest.requests(req.user.id, v.id(req.params.id)))));
router.post('/:id/guest/accept', wrap(async (req, res) => res.json(await liveGuest.accept(req.user.id, v.id(req.params.id), v.id(req.body && req.body.userId, 'userId')))));
router.post('/:id/guest/reject', wrap(async (req, res) => res.json(await liveGuest.reject(req.user.id, v.id(req.params.id), v.id(req.body && req.body.userId, 'userId')))));
router.post('/:id/guest/mute', wrap(async (req, res) => res.json(await liveGuest.mute(req.user.id, v.id(req.params.id), !!(req.body && req.body.muted)))));
router.post('/:id/guest/leave', wrap(async (req, res) => res.json(await liveGuest.leave(req.user.id, v.id(req.params.id)))));

router.get('/:id/viewers', wrap(async (req, res) => {
  res.json(await live.viewerList(req.user.id, v.id(req.params.id)));
}));

router.get('/:id/stats', wrap(async (req, res) => {
  res.json(await live.stats(req.user.id, v.id(req.params.id)));
}));

router.get('/:id', wrap(async (req, res) => {
  res.json(await live.detail(v.id(req.params.id), req.user.id));
}));

router.post('/:id/gift', wrap(async (req, res) => {
  res.status(201).json(await live.sendGift(req.user.id, v.id(req.params.id), req.body && req.body.giftId, req.body && req.body.count));
}));

// Buka Lucky Box di live; body.count (1-99) = buka beruntun (combo)
router.post('/:id/lucky', wrap(async (req, res) => {
  res.status(201).json(await live.openLuckyBoxes(req.user.id, v.id(req.params.id), req.body && req.body.count));
}));

router.post('/:id/chat', wrap(async (req, res) => {
  const message = await live.sendChat(req.user.id, v.id(req.params.id), req.body && req.body.body, req.body && req.body.replyTo);
  res.status(201).json({ message });
}));

/**
 * Dipanggil MediaMTX (authMethod http) untuk setiap publish/read. Hanya dari localhost
 * (atau IP di LIVE_AUTH_ALLOW) dan tidak boleh lewat proxy publik.
 */
const mediaAuth = express.Router();
mediaAuth.post('/auth', wrap(async (req, res) => {
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const local = ip === '127.0.0.1' || ip === '::1' || config.liveAuthAllow.includes(ip);
  if (!local || req.headers['x-forwarded-for']) return res.status(403).json({ error: 'forbidden' });
  const ok = await live.authorize(req.body || {});
  res.status(ok ? 200 : 401).json({ ok });
}));

/**
 * Meneruskan HLS dari MediaMTX lewat alamat API yang sama, supaya penonton tidak butuh port tambahan
 * (satu terowongan/domain cukup). Hanya path siaran: /live-hls/live/<16 hex>/<file>.
 */
const hls = express.Router();
hls.get('/live/:pid/:file', (req, res) => {
  if (!/^[a-f0-9]{16}$/.test(req.params.pid) || !/^[\w.\-]+$/.test(req.params.file)) return res.status(404).end();
  const up = new URL(config.liveHlsUpstream);
  const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  const upReq = http.request(
    { hostname: up.hostname, port: up.port || 80, path: `/live/${req.params.pid}/${req.params.file}${qs}`, method: 'GET', headers: { accept: req.headers.accept || '*/*' } },
    (upRes) => {
      res.status(upRes.statusCode || 502);
      for (const h of ['content-type', 'cache-control', 'content-length']) if (upRes.headers[h]) res.setHeader(h, upRes.headers[h]);
      upRes.pipe(res);
    }
  );
  upReq.on('error', () => (res.headersSent ? res.end() : res.status(502).json({ error: 'media server tidak tersedia' })));
  req.on('close', () => upReq.destroy());
  upReq.end();
});

module.exports = router;
module.exports.mediaAuth = mediaAuth;
module.exports.hls = hls;
