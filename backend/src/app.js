const express = require('express');
const cors = require('cors');
const { ApiError } = require('./lib/errors');
const { authenticate, requireRole } = require('./middleware/auth');
const storage = require('./lib/storage');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(cors());
  // Webhook DOKU memeriksa tanda tangan dari isi mentah (Digest), jadi simpan salinannya
  app.use(express.json({ limit: '100kb', verify: (req, res, buf) => { if (req.originalUrl.startsWith('/api/payments/doku')) req.rawBody = buf; } }));

  app.get('/health', (req, res) => res.json({ ok: true }));

  // Panel admin dan /api/admin hanya boleh dibuka lewat domain yang ada di ADMIN_HOST (mis. api.amoralive.net).
  // Lewat domain lain (situs utama, www) dijawab 404 seolah tidak ada. Kosong = tidak dibatasi (pengembangan/tes).
  app.use((req, res, next) => {
    const allowed = (process.env.ADMIN_HOST || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!allowed.length || !/^\/(admin|api\/admin)(\/|$)/.test(req.path)) return next();
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    if (allowed.includes(host)) return next();
    res.status(404).type('text/plain').send('Not found');
  });
  app.use('/uploads', express.static(storage.UPLOAD_DIR, { maxAge: '30d', immutable: true }));
  // File yang tidak ada di disk (mis. disk dibersihkan) diambil dari S3 bila diaktifkan
  app.get('/uploads/:name', async (req, res, next) => {
    try {
      if (!(await storage.ensureUpload(req.params.name))) return next();
      res.set('Cache-Control', 'public, max-age=2592000, immutable');
      res.sendFile(require('path').join(storage.UPLOAD_DIR, require('path').basename(req.params.name)));
    } catch (e) {
      next(e);
    }
  });

  // Unduhan APK (publik) + unggahan otomatis dari GitHub Actions (token deploy; badan mentah, bukan JSON)
  app.use(require('./routes/apk').publicRouter);
  app.use('/api/apk', require('./routes/apk').deployRouter);

  // Situs publik Amora (halaman depan): tombol unduh memakai tautan dari pengaturan admin
  app.get('/', async (req, res, next) => {
    try {
      const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'site', 'index.html'), 'utf8');
      const url = String((await require('./services/settings').getSettings()).app_download_url || '').trim() || (require('./services/apk').info() ? '/amora.apk' : '');
      const safe = url.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      res.set('Cache-Control', 'no-cache').type('html').send(safe ? html.replace('href="#" id="dl"', `href="${safe}" id="dl"`) : html);
    } catch (e) {
      next(e);
    }
  });

  // Situs publik Amora (halaman depan)
  app.use(express.static(require('path').join(__dirname, '..', 'public', 'site'), { maxAge: '1h' }));

  // Tautan bagikan live (publik)
  app.use('/share', require('./routes/share'));

  // Halaman hukum publik (privasi, ketentuan, keselamatan anak): dibutuhkan Google Play
  for (const [slug, paths] of [['privacy', ['/privacy', '/kebijakan-privasi']], ['terms', ['/terms', '/ketentuan']], ['child-safety', ['/child-safety', '/keselamatan-anak']], ['host-policy', ['/host-policy', '/kebijakan-host']], ['agency-policy', ['/agency-policy', '/kebijakan-agency']], ['host', ['/fitur-host', '/untuk-host']]]) {
    const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'site', 'pages', slug + '.html'), 'utf8');
    app.get(paths, (req, res) => {
      const support = (process.env.SUPPORT_CONTACT || 'tim dukungan Amora').replace(/[<>&"]/g, '');
      res.type('html').send(html.replace(/\{\{SUPPORT\}\}/g, support));
    });
  }

  // Undangan host dari agency: /undang?code=KODE (tautan dibagikan dari panel agency)
  const invitePage = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'site', 'pages', 'undang.html'), 'utf8');
  app.get(['/undang', '/invite'], async (req, res, next) => {
    try {
      const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const raw = String(req.query.code || '').trim().toUpperCase().slice(0, 16);
      const { rows } = raw ? await require('./db').query(`SELECT name, code FROM agencies WHERE upper(code) = $1 AND active`, [raw]) : { rows: [] };
      const ag = rows[0];
      const dl = String((await require('./services/settings').getSettings()).app_download_url || '').trim() || (require('./services/apk').info() ? '/amora.apk' : '/#unduh');
      const inviter = ag
        ? `Kamu diundang oleh agency <b>${esc(ag.name)}</b>. Unduh aplikasinya dan masukkan kode agency di bawah saat melengkapi profil.`
        : raw
          ? '<span class="bad">Kode agency tidak ditemukan atau sudah tidak aktif. Tanyakan kode yang benar ke agency yang mengundangmu.</span>'
          : 'Unduh aplikasinya, lalu masukkan kode dari agency yang mengundangmu saat melengkapi profil.';
      res
        .set('Cache-Control', 'no-cache')
        .type('html')
        .send(
          invitePage
            .replace(/\{\{CODE\}\}/g, ag ? esc(ag.code) : '')
            .replace('{{INVITER}}', inviter)
            .replace('{{HIDE_IF_NO_CODE}}', ag ? '' : 'hidden')
            .replace('{{DL}}', esc(dl))
        );
    } catch (e) {
      next(e);
    }
  });

  // Pendaftaran sub-agency dari tautan undangan agency: /daftar-agency?ref=KODE (menunggu persetujuan admin)
  const agencyApplyPage = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'site', 'pages', 'daftar-agency.html'), 'utf8');
  app.get(['/daftar-agency', '/agency-signup'], async (req, res, next) => {
    try {
      const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const raw = String(req.query.ref || req.query.code || '').trim().toUpperCase().slice(0, 16);
      const parent = raw ? await require('./services/subAgency').parentByCode(raw) : null;
      const panel = esc(`${req.protocol}://${req.get('host')}`.replace('//amoralive.net', '//api.amoralive.net') + '/agency');
      const inviter = parent
        ? `Kamu diundang oleh agency <b>${esc(parent.name)}</b>. Isi formulir di bawah; pendaftaran aktif setelah disetujui admin.`
        : '<span class="bad">Tautan pendaftaran tidak valid. Minta tautan yang benar ke agency yang mengundangmu.</span>';
      res
        .set('Cache-Control', 'no-cache')
        .type('html')
        .send(
          agencyApplyPage
            .replace('{{INVITER}}', inviter)
            .replace('{{HIDE_IF_NO_REF}}', parent ? '' : 'hidden')
            .replace('{{REF}}', parent ? esc(parent.code) : '')
            .replace(/\{\{PANEL\}\}/g, panel)
        );
    } catch (e) {
      next(e);
    }
  });

  // Halaman publik cara menghapus akun (dibutuhkan formulir Data Safety Google Play)
  const deletePage = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'hapus-akun.html'), 'utf8');
  app.get(['/hapus-akun', '/delete-account'], (req, res) => {
    const support = (process.env.SUPPORT_CONTACT || 'tim dukungan Amora').replace(/[<>&"]/g, '');
    res.type('html').send(deletePage.replace(/\{\{SUPPORT\}\}/g, support));
  });
  // Panel admin web (halaman statis; semua data lewat /api/admin dengan login admin)
  app.use(
    '/admin',
    express.static(require('path').join(__dirname, '..', 'public', 'admin'), {
      setHeaders: (res) => res.setHeader('Cache-Control', 'no-store'),
    })
  );

  // Game HTML5 yang dimuat di dalam app (WebView); data lewat /api/park dengan token pengguna
  app.use(
    '/games',
    express.static(require('path').join(__dirname, '..', 'public', 'games'), {
      setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
    })
  );

  // Panel agency web (/agency): halaman statis; data lewat /api/agency dengan login agency
  app.use(
    '/agency',
    express.static(require('path').join(__dirname, '..', 'public', 'agency'), {
      setHeaders: (res) => res.setHeader('Cache-Control', 'no-store'),
    })
  );
  app.use('/api/agency', require('./routes/agency'));

  // Live stream: auth untuk media server (hanya localhost), HLS lewat proxy, lalu API aplikasi
  app.use('/api/live-media', require('./routes/live').mediaAuth);
  app.use('/live-hls', require('./routes/live').hls);

  app.use('/api', require('./middleware/playStore').playGate);
  app.use('/api/payments', require('./routes/payments'));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/me', authenticate, require('./routes/me'));
  app.use('/api/onboarding', authenticate, require('./routes/onboarding'));
  app.use('/api/hosts', authenticate, require('./routes/hosts'));
  app.use('/api/members', authenticate, requireRole('host'), require('./routes/members'));
  app.use('/api/packages', authenticate, require('./routes/packages'));
  app.use('/api/withdrawals', authenticate, requireRole('host'), require('./routes/withdrawals'));
  app.use('/api/account', authenticate, require('./routes/account'));
  app.use('/api/blocks', authenticate, require('./routes/safety').blocks);
  app.use('/api/reports', authenticate, require('./routes/safety').reports);
  app.use('/api/feedback', authenticate, require('./routes/feedback'));
  app.use('/api/users', authenticate, require('./routes/social'));
  app.use('/api/host/challenges', authenticate, requireRole('host'), require('./routes/challenges'));
  app.use('/api/host/settings', authenticate, requireRole('host'), require('./routes/hostSettings'));
  app.use('/api/wallet', authenticate, require('./routes/wallet'));
  app.use('/api/seller', authenticate, require('./routes/seller'));
  app.use('/api/gifts', authenticate, require('./routes/gifts'));
  app.use('/api/banners', authenticate, require('./routes/banners'));
  app.use('/api/lucky', authenticate, require('./routes/lucky'));
  app.use('/api/jackpot', authenticate, require('./routes/jackpot'));
  app.use('/api/park', authenticate, require('./routes/park'));
app.use('/api/patti', authenticate, require('./routes/patti'));
app.use('/api/luck', authenticate, require('./routes/luck'));
  app.use('/api/gem', authenticate, require('./routes/gem'));
  app.use('/api/slots', authenticate, require('./routes/slots'));
  app.use('/api/candy', authenticate, require('./routes/candy'));
  app.use('/api/referral', authenticate, require('./routes/referral'));
  app.use('/api/rankings', authenticate, require('./routes/rankings'));
  app.use('/api/presence', authenticate, require('./routes/presence'));
  app.use('/api/conversations', authenticate, require('./routes/conversations'));
  app.use('/api/media', authenticate, require('./routes/media'));
  app.use('/api/notifications', authenticate, require('./routes/notifications'));
  app.use('/api/translate', authenticate, require('./routes/translate'));
  app.use('/api/earnings', authenticate, requireRole('host'), require('./routes/earnings'));
  app.use('/api/salary', authenticate, requireRole('host'), require('./routes/salary'));
  app.use('/api/tasks', authenticate, requireRole('host'), require('./routes/tasks'));
  app.use('/api/user-tasks', authenticate, requireRole('user'), require('./routes/userTasks'));
  app.use('/api/live', authenticate, require('./routes/live'));
  app.use('/api/checkin', authenticate, require('./routes/checkin'));
  app.use('/api/match', authenticate, requireRole('user'), require('./routes/match'));
  app.use('/api/moments', authenticate, require('./routes/moments'));
  app.use('/api/admin', authenticate, requireRole('admin'), require('./routes/admin'));

  app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan' } }));

  // Format error seragam: { error: { code, message } }
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ApiError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.extra || {}) } });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Format JSON tidak valid' } });
    }
    console.error(err);
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Terjadi kesalahan di server' } });
  });

  return app;
}

module.exports = { createApp };
