'use strict';
/* Panel admin Amora — tanpa library luar. Semua isi dibuat lewat DOM (textContent) agar aman dari XSS. */

// ---------------------------------------------------------------------------
// Util
// ---------------------------------------------------------------------------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const fmt = (n) => new Intl.NumberFormat('id-ID').format(Number(n) || 0);
const ago = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();

function toast(msg, err) {
  const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), err ? 5000 : 2600);
}

function lightbox(src) {
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const box = h('div', { class: 'lightbox', onclick: close }, h('img', { src }), h('button', { class: 'lightbox-x', onclick: close, 'aria-label': 'Tutup' }, '✕'));
  document.addEventListener('keydown', onKey);
  document.body.append(box);
}

function avatar(url, name, size) {
  const style = size ? `width:${size}px;height:${size}px;font-size:${Math.round(size / 2.4)}px` : null;
  return url
    ? h('img', { class: 'avatar', src: url, alt: '', style, onclick: () => lightbox(url) })
    : h('div', { class: 'avatar', style }, initial(name));
}

// ---------------------------------------------------------------------------
// API + sesi
// ---------------------------------------------------------------------------
const KEY = 'amora.admin.session';
let session = null;
try {
  session = JSON.parse(localStorage.getItem(KEY) || 'null');
} catch (e) {
  session = null;
}
const saveSession = (s) => {
  session = s;
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch (e) { /* abaikan */ }
};

async function raw(method, path, body, form) {
  const headers = {};
  if (session && session.accessToken) headers.authorization = 'Bearer ' + session.accessToken;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  return fetch(path, { method, headers, body: payload });
}

async function api(method, path, body, form) {
  let res = await raw(method, path, body, form);
  if (res.status === 401 && session && session.refreshToken) {
    const r = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
    if (r.ok) {
      const t = await r.json();
      saveSession({ ...session, accessToken: t.accessToken, refreshToken: t.refreshToken });
      res = await raw(method, path, body, form);
    } else {
      logout();
      throw new Error('Sesi berakhir, silakan masuk lagi');
    }
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error((json && json.error && json.error.message) || 'Terjadi kesalahan (' + res.status + ')');
  return json;
}
const get = (p) => api('GET', p);
const post = (p, b) => api('POST', p, b || {});
const patch = (p, b) => api('PATCH', p, b || {});
const put = (p, b) => api('PUT', p, b || {});
const del = (p) => api('DELETE', p);

async function act(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    toast(e.message, true);
    return undefined;
  }
}

// Unggah file dengan kemajuan (XHR). Satu kali coba ulang jika token kedaluwarsa.
function xhrUpload(path, file, onProgress, retry = true) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    if (session && session.accessToken) xhr.setRequestHeader('authorization', 'Bearer ' + session.accessToken);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new Error('Koneksi terputus saat mengunggah'));
    xhr.onload = async () => {
      let json = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch (e) { /* bukan JSON */ }
      if (xhr.status === 401 && retry) {
        try {
          await get('/api/me'); // memicu pembaruan token
          return resolve(await xhrUpload(path, file, onProgress, false));
        } catch (e) {
          return reject(e);
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(json);
      reject(new Error((json && json.error && json.error.message) || 'Gagal mengunggah (' + xhr.status + ')'));
    };
    const fd = new FormData();
    fd.append('file', file);
    xhr.send(fd);
  });
}

// Buat gambar gift (PNG 256x256) dari bingkai video yang paling "berisi".
// Video latar hitam (mode transparan): hitam dijadikan transparan, lalu dipotong rapat.
async function makeThumb(src, blend) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.crossOrigin = 'anonymous';
  v.src = src;
  await new Promise((resolve, reject) => {
    v.onloadeddata = resolve;
    v.onerror = () => reject(new Error('Browser tidak bisa membaca video ini. Pakai MP4 H.264.'));
  });
  const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 3;
  const seek = (t) => new Promise((resolve) => {
    const done = () => { v.removeEventListener('seeked', done); resolve(); };
    v.addEventListener('seeked', done);
    v.currentTime = Math.max(0, Math.min(dur - 0.05, t));
    setTimeout(done, 3000);
  });
  const W = 320;
  const H = Math.max(1, Math.round((W * (v.videoHeight || 1)) / (v.videoWidth || 1)));
  const grab = () => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(v, 0, 0, W, H);
    return { c, ctx, data: ctx.getImageData(0, 0, W, H) };
  };

  // Pilih bingkai: yang paling banyak bagian terangnya (latar hitam) atau tengah video
  let best = null;
  const fractions = blend ? [0.1, 0.2, 0.3, 0.45, 0.6, 0.75] : [0.3];
  for (const f of fractions) {
    await seek(dur * f);
    const g = grab();
    let score = 0;
    const d = g.data.data;
    for (let i = 0; i < d.length; i += 4) score += Math.max(d[i], d[i + 1], d[i + 2]);
    if (!best || score > best.score) best = { ...g, score };
  }
  const { data, ctx } = best;
  const d = data.data;
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  if (blend) {
    // Terang -> buram: alpha = kecerahan tertinggi, warna dikembalikan dari pra-kali
    for (let i = 0; i < d.length; i += 4) {
      const a = Math.min(255, Math.max(d[i], d[i + 1], d[i + 2]) * 1.35);
      if (a > 0) {
        const k = 255 / Math.max(d[i], d[i + 1], d[i + 2], 1);
        d[i] = Math.min(255, d[i] * k);
        d[i + 1] = Math.min(255, d[i + 1] * k);
        d[i + 2] = Math.min(255, d[i + 2] * k);
      }
      d[i + 3] = a;
      if (a > 40) {
        const px = (i / 4) % W;
        const py = Math.floor(i / 4 / W);
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (py < y0) y0 = py;
        if (py > y1) y1 = py;
      }
    }
    ctx.putImageData(data, 0, 0);
  }
  if (!blend || x1 <= x0 || y1 <= y0) {
    // Potong persegi di tengah
    const side = Math.min(W, H);
    x0 = Math.floor((W - side) / 2);
    y0 = Math.floor((H - side) / 2);
    x1 = x0 + side;
    y1 = y0 + side;
  }
  const pad = 8;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W, x1 + pad);
  y1 = Math.min(H, y1 + pad);
  const cw = x1 - x0;
  const ch = y1 - y0;
  const OUT = 256;
  const out = document.createElement('canvas');
  out.width = OUT;
  out.height = OUT;
  const octx = out.getContext('2d');
  const scale = Math.min(OUT / cw, OUT / ch);
  const dw = cw * scale;
  const dh = ch * scale;
  octx.drawImage(best.c, x0, y0, cw, ch, (OUT - dw) / 2, (OUT - dh) / 2, dw, dh);
  const blob = await new Promise((resolve) => out.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Gagal membuat gambar dari video');
  return new File([blob], 'gift.png', { type: 'image/png' });
}

function lightboxVideo(src) {
  const v = h('video', { src, autoplay: true, loop: true, muted: true, playsinline: true, controls: true, style: 'max-width:100%;max-height:100%;border-radius:12px' });
  v.muted = true;
  const box = h('div', { class: 'lightbox', onclick: (e) => e.target === box && box.remove() }, v);
  document.body.append(box);
}

// ---------------------------------------------------------------------------
// Modal formulir
// ---------------------------------------------------------------------------
// fields: [{ name, label, type: text|number|textarea|select|checkbox|file, value, options, hint,
//            accept, maxMB, preview: 'video'|'image', current }]
// onSubmit(values, ui): opsional. Jika ada, modal tetap terbuka selama proses (mis. unggah file),
// menampilkan kemajuan lewat ui.progress(teks, 0..1) dan pesan error jika gagal.
function fmtSize(bytes) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

// Pratinjau & validasi untuk input file
function wireFile(f, input, box) {
  const types = (f.accept || 'image/png,image/jpeg,image/webp').split(',');
  const note = (text, cls) => h('div', { class: cls || 'dim', style: 'margin-top:6px' }, text);
  if (f.current && f.preview === 'audio') {
    box.append(h('div', { class: 'dim', style: 'margin-top:6px' }, 'Suara saat ini:'), h('audio', { src: f.current, controls: true, style: 'width:100%' }));
  } else if (f.current && f.preview === 'video') {
    box.append(h('div', { class: 'dim', style: 'margin-top:6px' }, 'Efek saat ini:'),
      h('video', { class: 'pv', src: f.current, controls: true, muted: true, loop: true, playsinline: true }));
  } else if (f.current && f.preview === 'image') {
    box.append(h('img', { class: 'pv', src: f.current, alt: '' }));
  }
  input.addEventListener('change', () => {
    box.replaceChildren();
    const file = input.files[0];
    if (!file) return;
    if (!types.includes(file.type)) {
      input.value = '';
      box.append(note('Jenis file tidak didukung (' + (file.type || 'tidak dikenal') + '). Pakai: ' + types.map((t) => t.split('/')[1].toUpperCase()).join(', '), 'err-text'));
      return;
    }
    if (f.maxMB && file.size > f.maxMB * 1048576) {
      input.value = '';
      box.append(note('Ukuran ' + fmtSize(file.size) + ' melebihi batas ' + f.maxMB + ' MB. Kecilkan dulu videonya.', 'err-text'));
      return;
    }
    const url = URL.createObjectURL(file);
    const info = note(file.name + ' · ' + fmtSize(file.size));
    const warn = h('div', { class: 'warn-text' });
    let media;
    if (f.preview === 'audio') {
      media = h('audio', { src: url, controls: true, style: 'width:100%' });
    } else if (f.preview === 'video') {
      media = h('video', { class: 'pv', src: url, controls: true, muted: true, loop: true, playsinline: true });
      media.muted = true;
      media.addEventListener('loadedmetadata', () => {
        const d = media.duration;
        info.textContent += ' · ' + d.toFixed(1) + ' dtk';
        if (d > 30.05) warn.textContent = 'Video ' + d.toFixed(1) + ' detik: hanya 30 detik pertama yang diputar, lalu memudar.';
      });
      media.addEventListener('error', () => {
        warn.textContent = 'Browser tidak bisa memutar pratinjau ini. Pakai MP4 H.264 supaya aman di semua HP.';
      });
    } else {
      media = h('img', { class: 'pv', src: url, alt: '' });
    }
    box.append(media, info, warn);
  });
}

function formModal({ title, fields, submit = 'Simpan', danger = false, onSubmit = null }) {
  return new Promise((resolve) => {
    const inputs = {};
    const body = fields.map((f) => {
      let input;
      let extra = null;
      if (f.type === 'textarea') input = h('textarea', { rows: 3, value: f.value ?? '' });
      else if (f.type === 'select') {
        input = h('select', {}, f.options.map((o) => h('option', { value: o.value, selected: String(o.value) === String(f.value) }, o.label)));
      } else if (f.type === 'checkbox') input = h('input', { type: 'checkbox', checked: f.value });
      else if (f.type === 'file') {
        input = h('input', { type: 'file', accept: f.accept || 'image/png,image/jpeg,image/webp' });
        extra = h('div');
        wireFile(f, input, extra);
      } else input = h('input', {
        type: f.type || 'text',
        value: f.value ?? '',
        // Chrome mengabaikan autocomplete=off untuk pasangan username + password dan mengisinya dengan login admin yang tersimpan
        autocomplete: f.type === 'password' ? 'new-password' : 'off',
        name: 'f_' + f.name + '_' + Math.random().toString(36).slice(2, 7),
        autocapitalize: f.type === 'password' || f.name === 'username' ? 'none' : null,
        spellcheck: f.type === 'password' || f.name === 'username' ? 'false' : null,
        step: f.type === 'number' ? 'any' : null,
      });
      inputs[f.name] = input;
      if (f.type === 'checkbox') return h('label', { class: 'chk' }, input, f.label);
      return h('div', { class: 'f' }, h('label', { class: 'f', style: 'margin:0' }, h('span', {}, f.label), input, f.hint ? h('small', { class: 'hint' }, f.hint) : null), extra);
    });
    let busy = false;
    const close = (v) => {
      if (busy) return;
      wrap.remove();
      resolve(v);
    };
    const bar = h('i');
    const status = h('div', { style: 'display:none;margin:4px 0 12px' },
      h('div', { class: 'progress' }, bar),
      h('div', { class: 'dim', id: 'st', style: 'margin-top:6px' }));
    const stText = status.querySelector('#st');
    const errBox = h('p', { class: 'err-text', style: 'display:none' });
    const cancel = h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, 'Batal');
    const ok = h('button', { type: 'submit', class: 'btn ' + (danger ? 'bad' : 'pri') }, submit);
    const ui = {
      progress(text, frac) {
        status.style.display = 'block';
        stText.textContent = text;
        bar.style.width = Math.round(Math.max(0, Math.min(1, frac ?? 0)) * 100) + '%';
      },
    };
    const form = h(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          if (busy) return;
          const out = {};
          for (const f of fields) {
            const el = inputs[f.name];
            if (f.type === 'checkbox') out[f.name] = el.checked;
            else if (f.type === 'file') out[f.name] = el.files[0] || null;
            else if (f.type === 'number') out[f.name] = el.value === '' ? null : Number(el.value);
            else out[f.name] = el.value.trim();
          }
          if (!onSubmit) return close(out);
          busy = true;
          cancel.disabled = true;
          ok.disabled = true;
          errBox.style.display = 'none';
          try {
            const result = await onSubmit(out, ui);
            busy = false;
            close(result === undefined ? out : result);
          } catch (ex) {
            busy = false;
            cancel.disabled = false;
            ok.disabled = false;
            status.style.display = 'none';
            errBox.textContent = ex.message;
            errBox.style.display = 'block';
          }
        },
      },
      h('h3', {}, title),
      body,
      status,
      errBox,
      h('div', { class: 'acts' }, cancel, ok)
    );
    const wrap = h('div', { class: 'modal-wrap', onmousedown: (e) => e.target === wrap && close(null) }, h('div', { class: 'modal' }, form));
    document.body.append(wrap);
    const first = wrap.querySelector('input:not([type=checkbox]):not([type=file]),textarea,select');
    if (first) first.focus();
  });
}

const confirmModal = async (title, text, submit) => {
  const r = await formModal({ title, fields: [{ name: '_', type: 'checkbox', label: text, value: true }], submit });
  return !!r;
};

// ---------------------------------------------------------------------------
// Halaman
// ---------------------------------------------------------------------------
const view = { el: null };
let stats = null;
let isOwner = false; // diisi dari /api/admin/whoami; admin biasa tidak melihat menu uang & pengaturan

function pageHead(title, lead) {
  return [h('h1', {}, title), lead ? h('p', { class: 'lead' }, lead) : null];
}

const empty = (text) => h('div', { class: 'empty' }, text);

// Kartu "Cek untung/rugi per koin" (angka dari server: GET /api/admin/margin)
const rp2 = (n) => 'Rp ' + n.toFixed(2).replace('.', ',');
function marginCard(m) {
  const ok = m.worst.profit >= 0;
  const row = (k, v, strong) => h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;padding:3px 0' },
    h('span', { class: 'muted' }, k), h('span', { style: strong ? 'font-weight:800' : 'font-weight:600' }, v));
  const scenario = (label, sc) => h('div', { style: 'margin-top:8px;padding:8px 10px;border-radius:12px;background:' + (sc.profit >= 0 ? '#f0fdf4' : '#fef2f2') },
    row(label + ': bersih per koin', rp2(sc.net)),
    row('Untung / rugi per koin', (sc.profit >= 0 ? '+' : '−') + rp2(Math.abs(sc.profit)) + ' (' + sc.profitPct.toFixed(0) + '% dari harga jual)', true));
  return h('div', { class: 'card', style: 'max-width:620px;margin-bottom:18px;border-color:' + (ok ? '#bbf7d0' : '#fecaca') },
    h('div', { class: 'row', style: 'margin-bottom:8px' },
      h('b', { class: 'sp' }, 'Cek untung/rugi per koin'),
      h('span', { class: 'pill ' + (ok ? 'green' : 'red') }, ok ? '✔ Aman, tidak rugi' : '⚠ RUGI')),
    row('Harga jual terendah', rp2(m.pricePerCoin) + ' per koin'),
    row('Bagian host terbesar + komisi agency', Math.round(m.hostShare * 100) + '% + ' + Math.round(m.agencyRate * 100) + '% = ' + Math.round((m.hostShare + m.agencyRate) * 100) + '%' + (m.giftMultiplier > 1 ? ' (gift x' + m.giftMultiplier + ')' : '')),
    row('Nilai 1 diamond (Penarikan)', rp2(m.diamondRp)),
    row('Bayar host + agency per koin', rp2(m.worst.payout), true),
    m.infra && m.infra.livekit ? row('Biaya live per jam', 'Rp 0 (LiveKit server sendiri)') : m.infra ? row('Biaya Agora per jam live host', 'Rp ' + Math.round(m.infra.agoraRpPerHostHour).toLocaleString('id-ID') + ' (host + ' + m.infra.avgViewers + ' penonton)') : null,
    m.infra ? row('Biaya server per bulan', 'Rp ' + m.infra.serverRpMonth.toLocaleString('id-ID')) : null,
    scenario('Potongan Google Play 30% (terburuk)', m.worst),
    scenario('Potongan Google Play 15%', m.best),
    h('div', { class: 'dim', style: 'margin-top:8px' }, 'PPN 11% sudah dihitung (perkiraan). Biaya Agora dan server tidak masuk angka per koin; Agora dihitung oleh pengaman gaji pokok dan dua biaya itu bisa diubah di Pengaturan. Belum termasuk pajak penghasilan dan promosi. Server otomatis menolak pengaturan, harga paket, atau komisi agency yang membuat rugi pada skenario terburuk.'));
}


// ----- Dashboard -----
async function pageDashboard() {
  const s = await refreshStats();
  const sources = { chat: 'Pesan chat', gift: 'Gift' };
  const earn = Object.entries(s.platformEarnings);
  const totalEarn = earn.reduce((a, [, v]) => a + v, 0);
  const stat = (n, l, warn) => h('div', { class: 'card stat' + (warn ? ' warn' : '') }, h('div', { class: 'n' }, n), h('div', { class: 'l' }, l));
  const pend = s.pending.verifications + s.pending.photos + s.pending.avatars + s.pending.reports + s.pending.withdrawals;
  return [
    pageHead('Dashboard', 'Ringkasan Amora saat ini'),
    pend > 0
      ? h('div', { class: 'card stat warn', style: 'margin-bottom:12px' },
          h('div', { class: 'row wrap' },
            h('b', {}, pend + ' item menunggu tinjauan'),
            h('span', { class: 'sp' }),
            s.pending.verifications ? h('a', { class: 'btn pri sm', href: '#verifikasi' }, 'Verifikasi wajah (' + s.pending.verifications + ')') : null,
            s.pending.photos + s.pending.avatars ? h('a', { class: 'btn pri sm', href: '#foto' }, 'Foto host (' + (s.pending.photos + s.pending.avatars) + ')') : null,
            s.pending.reports ? h('a', { class: 'btn pri sm', href: '#laporan' }, 'Laporan (' + s.pending.reports + ')') : null,
            s.pending.withdrawals ? h('a', { class: 'btn pri sm', href: '#penarikan' }, 'Penarikan (' + s.pending.withdrawals + ' · ' + [s.pendingWithdrawIdr ? 'Rp ' + fmt(s.pendingWithdrawIdr) : null, s.pendingWithdrawUsdCents ? '$' + (s.pendingWithdrawUsdCents / 100).toFixed(2) : null].filter(Boolean).join(' + ') + ')') : null))
      : null,
    h('div', { class: 'grid g3' },
      stat(fmt(s.users.user || 0), 'Pengguna'),
      stat(fmt(s.users.host || 0), 'Host'),
      stat(fmt(s.newUsers24h), 'Pendaftar 24 jam'),
      stat(fmt(s.messages24h), 'Pesan 24 jam'),
      s.restricted ? null : stat(fmt(s.gifts24h), 'Koin gift 24 jam'),
      stat(fmt(s.agencies), 'Agency aktif'),
      s.restricted ? null : stat(fmt(s.coinsInWallets), 'Koin di dompet user'),
      stat(fmt(s.onlineNow || 0), 'Online sekarang'),
      s.restricted ? null : stat(fmt(s.heldCoins), 'Koin ditahan (menunggu balasan)')),
    s.restricted ? null : h('div', { class: 'sec' }, 'Pendapatan platform'),
    s.restricted ? null : h('div', { class: 'card' },
      earn.length
        ? [
            h('dl', { class: 'kv' }, earn.map(([k, v]) => [h('dt', {}, sources[k] || k), h('dd', {}, fmt(v) + ' koin')])),
            h('hr', { style: 'border:0;border-top:1px solid var(--border);margin:12px 0' }),
            h('div', { class: 'row' }, h('b', {}, 'Total'), h('span', { class: 'sp' }), h('b', {}, fmt(totalEarn) + ' koin')),
          ]
        : empty('Belum ada pendapatan')),
  ];
}

// ----- Verifikasi wajah -----
let vfTab = 'pending';
async function pageVerifikasi() {
  const list = await get('/api/admin/verifications?status=' + vfTab);
  const root = h('div');
  const tabs = h('div', { class: 'tabs' }, [['pending', 'Menunggu'], ['approved', 'Disetujui'], ['rejected', 'Ditolak']].map(([k, l]) =>
    h('button', { class: 'tab' + (vfTab === k ? ' on' : ''), onclick: () => { vfTab = k; render(); } }, l)));
  root.append(
    ...pageHead('Verifikasi wajah', 'Cocokkan foto dengan gerakan yang diminta, dan pastikan orangnya sama dengan foto profil.'),
    tabs
  );
  if (!list.length) root.append(empty('Tidak ada data'));
  const grid = h('div', { class: 'grid g2', style: 'grid-template-columns:repeat(auto-fill,minmax(320px,1fr))' });
  for (const v of list) {
    const secs = v.durationMs ? (v.durationMs / 1000).toFixed(1) + ' dtk' : null;
    grid.append(
      h('div', { class: 'card' },
        h('div', { class: 'row' },
          avatar(v.avatarUrl, v.displayName),
          h('div', { class: 'sp' }, h('b', {}, v.displayName), h('div', { class: 'dim' }, '@' + v.username + (v.agencyName ? ' · ' + v.agencyName : ''))),
          h('span', { class: 'dim' }, ago(v.createdAt))),
        h('div', { class: 'photos' }, v.photoUrls.map((u, i) =>
          h('figure', {}, h('img', { src: u, alt: '', onclick: () => lightbox(u) }), h('figcaption', {}, (i + 1) + '. ' + ((v.steps[i] && v.steps[i].text) || ''))))),
        h('div', { class: 'dim' }, [secs ? 'Durasi ' + secs : null, v.rejectReason ? ' · Alasan ditolak: ' + v.rejectReason : null]),
        v.status === 'pending'
          ? h('div', { class: 'row', style: 'margin-top:12px' },
              h('button', { class: 'btn ok sp', onclick: async () => {
                if (await act(() => post('/api/admin/verifications/' + v.id + '/approve'), 'Verifikasi disetujui')) render();
              } }, 'Setujui'),
              h('button', { class: 'btn bad sp', onclick: async () => {
                const r = await formModal({ title: 'Tolak verifikasi', submit: 'Tolak', danger: true,
                  fields: [{ name: 'reason', label: 'Alasan (dilihat host)', type: 'textarea', hint: 'Mis. wajah tidak jelas / gerakan tidak sesuai' }] });
                if (r && await act(() => post('/api/admin/verifications/' + v.id + '/reject', { reason: r.reason }), 'Verifikasi ditolak')) render();
              } }, 'Tolak'))
          : h('span', { class: 'pill ' + (v.status === 'approved' ? 'green' : 'red'), style: 'margin-top:10px' }, v.status === 'approved' ? 'Disetujui' : 'Ditolak'))
    );
  }
  root.append(grid);
  return root;
}

// ----- Foto host -----
async function pagePhotos() {
  const d = await get('/api/admin/photos/pending');
  const root = h('div', {}, pageHead('Foto host', 'Foto profil dan album baru harus disetujui sebelum tampil ke pengguna.'));

  const card = (item, kind) => {
    const key = kind === 'avatar' ? '/api/admin/users/' + item.userId + '/avatar' : '/api/admin/photos/' + item.id;
    return h('div', { class: 'card' },
      h('img', { class: 'thumb', src: item.url, alt: '', onclick: () => lightbox(item.url) }),
      h('div', { style: 'margin:8px 0' }, h('b', {}, item.displayName), h('div', { class: 'dim' }, kind === 'avatar' ? 'Foto profil · ID ' + item.userId : 'Album · ID ' + item.userId)),
      h('div', { class: 'row' },
        h('button', { class: 'btn ok sp sm', onclick: async () => { if (await act(() => post(key + '/approve'), 'Disetujui')) render(); } }, 'Setujui'),
        h('button', { class: 'btn bad sp sm', onclick: async () => {
          let body = {};
          if (kind !== 'avatar') {
            const r = await formModal({ title: 'Tolak foto', submit: 'Tolak', danger: true, fields: [{ name: 'reason', label: 'Alasan', type: 'textarea' }] });
            if (!r) return;
            body = { reason: r.reason };
          } else if (!(await confirmModal('Tolak foto profil', 'Foto profil baru akan dihapus', 'Tolak'))) return;
          if (await act(() => post(key + '/reject', body), 'Ditolak')) render();
        } }, 'Tolak')));
  };

  root.append(h('div', { class: 'sec' }, 'Foto profil baru (' + d.avatars.length + ')'));
  root.append(d.avatars.length ? h('div', { class: 'grid g3' }, d.avatars.map((a) => card(a, 'avatar'))) : empty('Tidak ada'));
  root.append(h('div', { class: 'sec' }, 'Foto album (' + d.album.length + ')'));
  root.append(d.album.length ? h('div', { class: 'grid g3' }, d.album.map((a) => card(a, 'album'))) : empty('Tidak ada'));
  return root;
}

// ----- Momen host -----
const momenFilt = { status: 'pending' };
async function pageMoments() {
  const list = await get('/api/admin/moments?status=' + momenFilt.status);
  const root = h('div', {}, ...pageHead('Momen host', 'Foto momen harus disetujui sebelum tampil ke pengguna. Menolak atau menghapus langsung membuang fotonya dari server.'));
  root.append(h('div', { class: 'tabs' }, [['pending', 'Menunggu'], ['approved', 'Disetujui'], ['rejected', 'Ditolak']].map(([k, l]) =>
    h('button', { class: 'tab' + (momenFilt.status === k ? ' on' : ''), onclick: () => { momenFilt.status = k; render(); } }, l))));
  if (!list.length) { root.append(empty('Tidak ada momen')); return root; }
  root.append(h('div', { class: 'grid g3' }, list.map((m) => h('div', { class: 'card' },
    m.imageUrl ? h('img', { class: 'thumb', src: m.imageUrl, alt: '', onclick: () => lightbox(m.imageUrl) }) : null,
    h('div', { style: 'margin:8px 0' },
      h('b', {}, m.displayName), h('span', { class: 'dim' }, ' · ID ' + m.hostId + ' · ' + new Date(m.createdAt).toLocaleString('id-ID')),
      m.body ? h('div', { style: 'margin-top:4px' }, m.body) : null,
      m.status === 'rejected' && m.rejectReason ? h('div', { class: 'dim' }, 'Alasan: ' + m.rejectReason) : null,
      m.status === 'approved' ? h('div', { class: 'dim' }, m.views + ' dilihat · ' + m.likes + ' suka') : null),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
      m.status !== 'approved' && m.imageUrl !== null ? h('button', { class: 'btn ok sm', onclick: async () => { if (await act(() => post('/api/admin/moments/' + m.id + '/approve'), 'Disetujui')) render(); } }, 'Setujui') : null,
      m.status === 'pending' ? h('button', { class: 'btn bad sm', onclick: async () => {
        const r = await formModal({ title: 'Tolak momen', submit: 'Tolak', danger: true, fields: [{ name: 'reason', label: 'Alasan', type: 'textarea' }] });
        if (r && (await act(() => post('/api/admin/moments/' + m.id + '/reject', { reason: r.reason }), 'Ditolak'))) render();
      } }, 'Tolak') : null,
      h('button', { class: 'btn bad sm', onclick: async () => {
        if (!(await confirmModal('Hapus momen', 'Momen dan fotonya dihapus permanen', 'Hapus'))) return;
        if (await act(() => del('/api/admin/moments/' + m.id), 'Dihapus')) render();
      } }, 'Hapus'))))));
  return root;
}

// ----- Media privat host -----
const mediaFilt = { status: 'approved' };
// File media privat dilindungi: ambil dengan token admin lalu tampilkan lewat blob
async function showPrivateMedia(m) {
  try {
    const res = await raw('GET', '/api/admin/private-media/' + m.id + '/file');
    if (!res.ok) throw new Error('File tidak ditemukan (status ' + res.status + ')');
    const blobUrl = URL.createObjectURL(await res.blob());
    if (m.type === 'video') lightboxVideo(blobUrl);
    else lightbox(blobUrl);
  } catch (e) {
    toast(e.message, true);
  }
}

async function pageMedia() {
  const list = await get('/api/admin/private-media?status=' + mediaFilt.status);
  const root = h('div', {}, ...pageHead('Media privat host', 'Foto dan video privat yang dikirim host di chat langsung sampai ke pengguna. Di sini admin bisa melihat 100 media terbaru dan menghapus yang melanggar: file dibuang dari server, hilang dari chat pengguna, dan host diberi tahu. Koin yang sudah dibayar pengguna tidak dikembalikan otomatis.'));
  root.append(h('div', { class: 'tabs' }, [['approved', 'Terkirim'], ['rejected', 'Dihapus']].map(([k, l]) =>
    h('button', { class: 'tab' + (mediaFilt.status === k ? ' on' : ''), onclick: () => { mediaFilt.status = k; render(); } }, l))));
  if (!list.length) { root.append(empty('Tidak ada media')); return root; }
  root.append(h('div', { class: 'grid g3' }, list.map((m) => h('div', { class: 'card' },
    h('div', { class: 'row' },
      h('b', { class: 'sp' }, m.type === 'video' ? '🎬 Video privat' : '🖼️ Foto privat'),
      h('span', { class: 'pill ' + (m.price > 0 ? 'amber' : '') }, m.price > 0 ? m.price.toLocaleString('id-ID') + ' koin' : 'Gratis')),
    h('div', { style: 'margin:8px 0' },
      h('div', {}, h('b', {}, m.host.displayName), h('span', { class: 'dim' }, ' · ID ' + m.host.id)),
      h('div', { class: 'dim' }, 'Untuk ' + m.userName + ' · ' + new Date(m.createdAt).toLocaleString('id-ID')),
      m.status === 'rejected' && m.reason ? h('div', { class: 'dim' }, 'Alasan: ' + m.reason) : null,
      m.status === 'approved' && m.unlocked ? h('div', { class: 'dim' }, 'Sudah dibuka pengguna') : null),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
      m.hasFile ? h('button', { class: 'btn pri sm', onclick: () => showPrivateMedia(m) }, 'Lihat') : null,
      m.status === 'approved' ? h('button', { class: 'btn bad sm', onclick: async () => {
        const r = await formModal({ title: 'Hapus media', submit: 'Hapus', danger: true, fields: [{ name: 'reason', label: 'Alasan (dikirim ke host)', type: 'textarea', value: 'Melanggar aturan konten' }] });
        if (r && (await act(() => post('/api/admin/private-media/' + m.id + '/reject', { reason: r.reason }), 'Dihapus'))) render();
      } }, 'Hapus') : null)))));
  return root;
}

// ----- Gaji pokok host -----
async function pageSalary() {
  const list = await get('/api/admin/salary');
  const levels = await get('/api/admin/salary-levels');
  const root = h('div', {}, ...pageHead('Gaji pokok host', 'Host yang ditambahkan di sini mendapat gaji pokok mingguan (Senin-Minggu, WIB) secara otomatis setelah cukup lama siaran live (atau online di app, sesuai pengaturan) dan target pendapatan chat + gift tercapai. Gaji dibayar dalam diamond.'));

  const levelOpts = [{ value: '', label: 'Manual (isi angka sendiri di bawah)' }, { value: 'A', label: 'Level A' }, { value: 'S', label: 'Level S' }, { value: 'SS', label: 'Level SS' }];
  const fields = (v) => [
    { name: 'level', label: 'Level gaji pokok', type: 'select', value: v.level || '', options: levelOpts, hint: 'Pilih A, S, atau SS: jam, target, dan gaji mengikuti pengaturan level (di bagian Level di atas) dan host naik/turun otomatis tiap Senin. Kalau Manual, angka di bawah dipakai.' },
    { name: 'minutesPerDay', label: 'Durasi live (atau online) per hari (menit)', type: 'number', value: v.minutesPerDay ?? 120 },
    { name: 'daysRequired', label: 'Jumlah hari yang harus terpenuhi per minggu (1-7)', type: 'number', value: v.daysRequired ?? 5 },
    { name: 'incomeTarget', label: 'Target pendapatan chat + gift per minggu (diamond)', type: 'number', value: v.incomeTarget ?? 70000, hint: 'Pesan gratis dan penghasilan lain tidak dihitung.' },
    { name: 'reward', label: 'Gaji pokok (diamond)', type: 'number', value: v.reward ?? 70000, hint: 'Diamond host bisa ditarik jadi uang. 1 diamond ≈ Rp 2,55.' },
  ];

  // Cek perkiraan risiko rugi dulu; kalau berisiko, minta konfirmasi sebelum disimpan
  const save = async (hostId, vals, create) => {
    const body = { hostId, minutesPerDay: +vals.minutesPerDay, daysRequired: +vals.daysRequired, incomeTarget: +vals.incomeTarget, reward: +vals.reward };
    if (vals.level) {
      body.level = vals.level;
      const lv = levels.find((l) => l.code === vals.level);
      if (lv) { body.incomeTarget = lv.incomeTarget; body.reward = lv.reward; }
    }
    const rk = await act(() => get('/api/admin/salary/risk?reward=' + body.reward + '&target=' + body.incomeTarget));
    if (!rk) return false;
    if (rk.risky) {
      const rp = (n) => 'Rp ' + Math.abs(n).toLocaleString('id-ID');
      const ok = await confirmModal('Berisiko rugi',
        'Gaji ' + body.reward.toLocaleString('id-ID') + ' diamond (± ' + rp(rk.salaryRp) + ') lebih besar dari untung app bila target dicapai hanya lewat CHAT: rugi ± ' + rp(rk.chatOnly.lossRp) + ' per host per minggu. ' +
        'Jika target dicapai lewat GIFT, app tetap untung ± ' + rp(rk.giftOnly.lossRp) + '. Tetap simpan?', 'Tetap simpan');
      if (!ok) return false;
      body.force = true;
    }
    return act(() => (create ? post('/api/admin/salary', body) : patch('/api/admin/salary/' + hostId, body)), 'Disimpan');
  };

  // Pengaturan level A / S / SS
  const levelCard = (l) => h('div', { class: 'card' },
    h('div', { class: 'row' }, h('b', { class: 'sp', style: 'font-size:18px' }, 'Level ' + l.code), h('button', { class: 'btn sm', onclick: async () => {
      const r = await formModal({ title: 'Ubah Level ' + l.code, fields: [
        { name: 'minutesPerDay', label: 'Durasi live per hari (menit)', type: 'number', value: l.minutesPerDay },
        { name: 'daysRequired', label: 'Jumlah hari per minggu (1-7)', type: 'number', value: l.daysRequired },
        { name: 'incomeTarget', label: 'Target pendapatan chat + gift per minggu (diamond)', type: 'number', value: l.incomeTarget, hint: 'Mencapai target = naik level minggu depan. Tidak mencapai = turun.' },
        { name: 'reward', label: 'Gaji pokok (diamond)', type: 'number', value: l.reward },
      ] });
      if (!r) return;
      const body = { minutesPerDay: +r.minutesPerDay, daysRequired: +r.daysRequired, incomeTarget: +r.incomeTarget, reward: +r.reward };
      const rk = await act(() => get('/api/admin/salary/risk?reward=' + body.reward + '&target=' + body.incomeTarget));
      if (!rk) return;
      if (rk.risky) {
        const rp = (n) => 'Rp ' + Math.abs(n).toLocaleString('id-ID');
        if (!(await confirmModal('Berisiko rugi', 'Gaji ' + body.reward.toLocaleString('id-ID') + ' diamond (± ' + rp(rk.salaryRp) + ') lebih besar dari untung app bila target dicapai hanya lewat CHAT: rugi ± ' + rp(rk.chatOnly.lossRp) + ' per host per minggu. Jika lewat GIFT, app tetap untung ± ' + rp(rk.giftOnly.lossRp) + '. Tetap simpan? Host yang sedang di level ini langsung memakai angka baru.', 'Tetap simpan'))) return;
        body.force = true;
      }
      if (await act(() => patch('/api/admin/salary-levels/' + l.code, body), 'Level disimpan')) render();
    } }, 'Ubah')),
    h('div', { class: 'dim', style: 'margin-top:8px' }, l.minutesPerDay + ' menit/hari × ' + l.daysRequired + ' hari/minggu'),
    h('div', {}, 'Target ' + l.incomeTarget.toLocaleString('id-ID') + ' diamond'),
    h('div', {}, 'Gaji ' + l.reward.toLocaleString('id-ID') + ' diamond'));
  root.append(h('div', { class: 'sec' }, 'Level (naik jika target minggu lalu tercapai, turun jika tidak; dievaluasi tiap Senin 01.00 WIB)'), h('div', { class: 'grid g3', style: 'margin-bottom:18px' }, levels.map(levelCard)));

  root.append(h('div', { class: 'row', style: 'margin-bottom:14px' },
    h('button', { class: 'btn pri', onclick: async () => {
      const r = await formModal({ title: 'Tambah host ke gaji pokok', submit: 'Tambah', fields: [{ name: 'hostId', label: 'ID host', type: 'number', hint: 'ID 6 digit host, mis. 100002 (lihat di menu Pengguna).' }, ...fields({})] });
      if (r && (await save(+r.hostId, r, true))) render();
    } }, '+ Tambah host')));

  if (!list.length) { root.append(empty('Belum ada host di program gaji pokok')); return root; }
  const bar = (v, max) => h('div', { class: 'progress', style: 'height:6px;margin:4px 0' }, h('i', { style: 'width:' + Math.min(100, max ? (v / max) * 100 : 0) + '%' }));
  root.append(h('div', { class: 'grid g3' }, list.map((e) => h('div', { class: 'card', style: e.active ? '' : 'opacity:.55' },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, e.displayName + (e.level ? ' · Level ' + e.level : '')), h('span', { class: 'pill ' + (e.paid ? 'green' : e.active ? 'purple' : '') }, e.paid ? 'Dibayar minggu ini' : e.active ? 'Berjalan' : 'Nonaktif')),
    h('div', { class: 'dim' }, '@' + e.username + ' · ID ' + e.hostId),
    h('div', { class: 'dim', style: 'margin:8px 0 4px' }, e.minutesPerDay + ' menit/hari × ' + e.daysRequired + ' hari · target ' + e.incomeTarget.toLocaleString('id-ID') + ' · gaji ' + e.reward.toLocaleString('id-ID')),
    h('div', {}, 'Hari valid ' + e.validDays + '/' + e.daysRequired), bar(e.validDays, e.daysRequired),
    h('div', {}, 'Pendapatan ' + e.income.toLocaleString('id-ID') + '/' + e.incomeTarget.toLocaleString('id-ID')), bar(e.income, e.incomeTarget),
    h('div', { class: 'dim' }, 'Online hari ini ' + e.todayMinutes + '/' + e.minutesPerDay + ' menit'),
    e.active ? h('div', { class: 'row', style: 'margin-top:10px;gap:6px' },
      h('button', { class: 'btn sm', onclick: async () => {
        const r = await formModal({ title: 'Ubah gaji pokok ' + e.displayName, fields: fields(e) });
        if (r && (await save(e.hostId, r, false))) render();
      } }, 'Ubah'),
      h('button', { class: 'btn bad sm', onclick: async () => {
        if (await confirmModal('Keluarkan dari gaji pokok', e.displayName + ' tidak lagi mengikuti program, menu Gaji pokok di app-nya hilang.', 'Keluarkan') && (await act(() => del('/api/admin/salary/' + e.hostId), 'Dikeluarkan'))) render();
      } }, 'Keluarkan')) : null))));
  return root;
}

// ----- Pengguna -----
const filts = { user: { q: '', status: '' }, host: { q: '', status: '' } };
// Daftar dipisah per peran: kind 'user' = Pengguna, 'host' = Host. Cari lewat ID (tautan #pengguna/<id>) mencari di semua peran.
async function pageUsers(param, kind = 'user') {
  const filt = filts[kind];
  const byId = !!(param && /^\d+$/.test(param));
  if (byId) Object.assign(filt, { q: param, status: '' });
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filt)) if (v) qs.set(k, v);
  if (!byId) qs.set('role', kind);
  const list = await get('/api/admin/users?' + qs.toString());
  const isHostPage = kind === 'host';
  const root = h('div', {}, pageHead(isHostPage ? 'Host' : 'Pengguna', 'Maksimal 100 hasil terbaru. Gunakan pencarian nama, username, email, atau ID.' + (isHostPage ? '' : ' Akun host ada di menu Host.')));
  const input = h('input', { type: 'search', placeholder: 'Cari…', value: filt.q, onkeydown: (e) => { if (e.key === 'Enter') go(); } });
  const status = h('select', {}, [['', 'Semua status'], ['active', 'Aktif'], ['suspended', 'Ditangguhkan'], ['deleted', 'Dihapus']].map(([v, l]) => h('option', { value: v, selected: filt.status === v }, l)));
  const go = () => { filt.q = input.value.trim(); filt.status = status.value; render(); };
  status.onchange = go;
  root.append(h('div', { class: 'search' }, input, status, h('button', { class: 'btn pri', onclick: go }, 'Cari')));
  if (!list.length) root.append(empty(isHostPage ? 'Tidak ada host' : 'Tidak ada pengguna'));

  const grid = h('div', { class: 'grid g2' });
  for (const u of list) {
    const isAdmin = u.role === 'admin' || u.status === 'deleted';
    grid.append(h('div', { class: 'card' },
      h('div', { class: 'row' },
        avatar(u.avatarUrl, u.displayName),
        h('div', { class: 'sp', style: 'min-width:0' },
          h('div', { class: 'row', style: 'gap:6px' }, h('b', {}, u.displayName), u.verified ? h('span', { class: 'pill purple' }, '✔ verified') : null),
          h('div', { class: 'dim' }, '@' + u.username + ' · ID ' + u.id)),
        h('span', { class: 'pill ' + (u.role === 'host' ? 'purple' : u.role === 'admin' ? 'amber' : '') }, u.role)),
      h('div', { class: 'row wrap', style: 'margin:10px 0;gap:6px' },
        h('span', { class: 'pill' }, u.gender === 'male' ? 'Pria' : u.gender === 'female' ? 'Wanita' : 'Gender -'),
        u.countryCode ? h('span', { class: 'pill' }, u.countryCode) : null,
        u.status === 'suspended' ? h('span', { class: 'pill red' }, 'Ditangguhkan') : null,
        u.status === 'deleted' ? h('span', { class: 'pill red' }, 'Akun dihapus') : null,
        u.role === 'host' && u.hostStatus !== 'approved' ? h('span', { class: 'pill amber' }, 'Host: ' + (u.hostStatus || '-')) : null,
        u.agencyName ? h('span', { class: 'pill' }, u.agencyName) : null,
        !u.profileCompleted && !isAdmin ? h('span', { class: 'pill amber' }, 'Profil belum lengkap') : null),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Email'), h('dd', { style: 'word-break:break-all' }, u.email || '-'),
        u.googleEmail && u.googleEmail !== u.email ? h('dt', {}, 'Email Google') : null,
        u.googleEmail && u.googleEmail !== u.email ? h('dd', { style: 'word-break:break-all' }, u.googleEmail) : null,
        h('dt', {}, 'Koin'), h('dd', {}, fmt(u.coins)),
        h('dt', {}, 'Diamond'), h('dd', {}, fmt(u.diamonds)),
        h('dt', {}, 'IP terakhir'), h('dd', {}, u.lastIp || '-'),
        h('dt', {}, 'Device ID'), h('dd', { style: 'word-break:break-all;font-size:12px' }, u.lastDeviceId || '-'),
        h('dt', {}, 'Login terakhir'), h('dd', {}, u.lastLoginAt ? ago(u.lastLoginAt) : '-')),
      u.deviceOthers ? h('div', { class: 'pill amber', style: 'margin-top:6px' }, '⚠ ' + u.deviceOthers + ' akun lain memakai device ini') : null,
      h('div', { class: 'row wrap', style: 'margin-top:8px;gap:6px' },
        h('button', { class: 'btn sm', onclick: () => showLogins(u) }, 'Riwayat login'),
        isOwner ? h('a', { class: 'btn sm', href: '#riwayat/' + u.id + (u.role === 'host' ? '-diamond' : ''), style: 'text-decoration:none' }, u.role === 'host' ? '📒 Riwayat penghasilan' : '📒 Riwayat transaksi') : null),
      isAdmin ? null : h('div', { class: 'row wrap', style: 'margin-top:12px;gap:6px' },
        u.role === 'host' && u.hostStatus !== 'approved' && u.status !== 'deleted' ? h('button', { class: 'btn ok sm', onclick: async () => {
          if (!(await confirmModal('Setujui host', u.displayName + ' akan tampil sebagai host di beranda. Jika ada verifikasi wajah yang menunggu, ikut disetujui (centang biru). Tanpa verifikasi wajah, host tampil tanpa centang biru.', 'Setujui'))) return;
          const r = await act(() => post('/api/admin/users/' + u.id + '/approve-host'));
          if (r) { toast(r.verified ? 'Host disetujui (dengan centang biru)' : 'Host disetujui'); render(); }
        } }, '✅ Setujui host') : null,
        isOwner ? h('a', { class: 'btn sm', href: '#topup/' + u.id, style: 'text-decoration:none' }, '💰 Top up koin') : null,
        !isOwner ? null : h('button', { class: 'btn sm', onclick: async () => {
          const to = u.role === 'host' ? 'user' : 'host';
          if (await confirmModal(to === 'host' ? 'Jadikan host' : 'Kembalikan ke user', u.displayName + (to === 'host' ? ' langsung disetujui sebagai host.' : ' tidak lagi tampil sebagai host.'), 'Ya')
            && await act(() => patch('/api/admin/users/' + u.id + '/role', { role: to }), 'Peran diubah')) render();
        } }, u.role === 'host' ? 'Jadi user' : 'Jadi host'),
        isOwner && u.role !== 'admin' ? h('button', { class: 'btn sm', onclick: async () => {
          if (!(await confirmModal('Atur ulang password', 'Password ' + u.displayName + ' diganti password sementara dan semua sesinya keluar. Lakukan hanya setelah memastikan yang meminta benar-benar pemilik akun (mis. tanyakan ID, tanggal lahir, riwayat top up, atau foto profil).', 'Atur ulang'))) return;
          const r = await act(() => post('/api/admin/users/' + u.id + '/reset-password'));
          if (r) await formModal({ title: 'Password sementara', submit: 'Tutup', fields: [{ name: 'p', label: 'Kirim password ini ke pemilik akun', value: r.tempPassword, hint: 'Hanya tampil sekali. Pengguna wajib menggantinya setelah masuk (Login via Akun dengan ID ' + u.id + ').' }] });
        } }, '🔑 Atur ulang password') : null,
        h('button', { class: 'btn sm ' + (u.status === 'suspended' ? 'ok' : 'bad'), onclick: async () => {
          const to = u.status === 'suspended' ? 'active' : 'suspended';
          if (await confirmModal(to === 'suspended' ? 'Tangguhkan akun' : 'Aktifkan akun', u.displayName, 'Ya')
            && await act(() => patch('/api/admin/users/' + u.id + '/status', { status: to }), 'Status diubah')) render();
        } }, u.status === 'suspended' ? 'Aktifkan' : 'Tangguhkan'))));
  }
  root.append(grid);
  return root;
}

// ----- Riwayat transaksi pengguna (koin) & penghasilan host (diamond) -----
// #riwayat/ID atau #riwayat/ID-diamond
const histFilt = { currency: 'coin', group: '', days: '30' };
const HIST_GROUPS = {
  coin: [['', 'Semua'], ['topup', 'Top up'], ['gift', 'Gift & Lucky'], ['game', 'Game (taruhan & menang)'], ['chat', 'Chat & media'], ['bonus', 'Bonus & hadiah'], ['other', 'Lainnya']],
  diamond: [['', 'Semua'], ['gift', 'Gift'], ['chat', 'Chat'], ['media', 'Foto/video'], ['bonus', 'Bonus & gaji'], ['withdraw', 'Penarikan'], ['admin', 'Admin'], ['other', 'Lainnya']],
};
async function pageHistory(param) {
  const m = /^(\d+)(?:-(coin|diamond))?$/.exec(param || '');
  const root = h('div', {}, pageHead('Riwayat transaksi', 'Koin: top up, gift, Lucky, game (taruhan & menang), chat, bonus. Diamond: riwayat penghasilan host dan penarikan. Waktu dalam WIB.'));
  const idInput = h('input', { type: 'search', placeholder: 'ID pengguna / host', value: m ? m[1] : '', onkeydown: (e) => { if (e.key === 'Enter') openId(); } });
  const openId = () => { const id = idInput.value.trim(); if (/^\d+$/.test(id)) location.hash = 'riwayat/' + id + (histFilt.currency === 'diamond' ? '-diamond' : ''); };
  root.append(h('div', { class: 'search' }, idInput, h('button', { class: 'btn pri', onclick: openId }, 'Buka')));
  if (!m) return [root, empty('Masukkan ID pengguna atau host. Bisa juga dari tombol Riwayat di menu Pengguna / Host.')];
  const id = m[1];
  if (m[2]) histFilt.currency = m[2];
  const cur = histFilt.currency;
  if (!HIST_GROUPS[cur].some(([k]) => k === histFilt.group)) histFilt.group = '';
  const box = h('div');
  const unit = cur === 'diamond' ? '💎' : '🪙';
  const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
  const load = async (before) => {
    const qs = new URLSearchParams({ currency: cur, group: histFilt.group, days: histFilt.days });
    if (before) qs.set('before', before);
    return get('/api/admin/users/' + id + '/history?' + qs.toString());
  };
  const r = await load();
  const u = r.user;
  root.append(h('div', { class: 'card', style: 'margin-bottom:12px' },
    h('div', { class: 'row wrap', style: 'gap:8px' },
      h('b', {}, u.displayName), h('span', { class: 'dim' }, '@' + u.username + ' · ID ' + u.id),
      h('span', { class: 'pill ' + (u.role === 'host' ? 'purple' : '') }, u.role),
      h('span', { class: 'sp' }),
      h('span', { class: 'pill' }, '🪙 ' + fmt(u.coins)), h('span', { class: 'pill purple' }, '💎 ' + fmt(u.diamonds)))));
  const tabs = h('div', { class: 'row wrap', style: 'gap:6px;margin-bottom:10px' },
    [['coin', '🪙 Transaksi koin'], ['diamond', '💎 Penghasilan diamond']].map(([k, l]) => h('a', { class: 'btn sm' + (cur === k ? ' pri' : ''), href: '#riwayat/' + id + '-' + k, style: 'text-decoration:none' }, l)));
  const grp = h('select', { onchange: () => { histFilt.group = grp.value; render(); } }, HIST_GROUPS[cur].map(([k, l]) => h('option', { value: k, selected: histFilt.group === k }, l)));
  const days = h('select', { onchange: () => { histFilt.days = days.value; render(); } }, [['1', 'Hari ini (24 jam)'], ['7', '7 hari'], ['30', '30 hari'], ['90', '90 hari'], ['0', 'Semua waktu']].map(([k, l]) => h('option', { value: k, selected: histFilt.days === k }, l)));
  root.append(tabs, h('div', { class: 'search' }, grp, days));

  // ringkasan per kelompok untuk periode terpilih
  const names = Object.fromEntries(HIST_GROUPS[cur]);
  const sum = Object.entries(r.summary);
  if (sum.length) {
    const tot = sum.reduce((a, [, s]) => ({ in: a.in + s.in, out: a.out + s.out }), { in: 0, out: 0 });
    root.append(h('div', { class: 'grid g2', style: 'margin-bottom:12px' },
      HIST_GROUPS[cur].filter(([k]) => k && r.summary[k]).map(([k]) => {
        const s = r.summary[k];
        return h('div', { class: 'card' },
          h('div', { class: 'dim' }, names[k] + ' · ' + fmt(s.count) + 'x'),
          h('div', { class: 'row wrap', style: 'gap:10px;margin-top:4px' },
            s.in ? h('b', { style: 'color:var(--ok,#16a34a)' }, 'Masuk ' + unit + ' ' + fmt(s.in)) : null,
            s.out ? h('b', { style: 'color:var(--bad,#dc2626)' }, 'Keluar ' + unit + ' ' + fmt(-s.out)) : null,
            k === 'game' ? h('span', { class: 'pill ' + (s.in + s.out >= 0 ? 'green' : 'red') }, 'Selisih ' + sign(s.in + s.out)) : null));
      }),
      h('div', { class: 'card' }, h('div', { class: 'dim' }, 'Total periode ini'),
        h('div', { class: 'row wrap', style: 'gap:10px;margin-top:4px' }, h('b', {}, 'Masuk ' + fmt(tot.in)), h('b', {}, 'Keluar ' + fmt(-tot.out)), h('span', { class: 'pill' }, 'Bersih ' + sign(tot.in + tot.out))))));
  }

  const rowOf = (x) => h('tr', {},
    h('td', { style: 'white-space:nowrap' }, new Date(x.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })),
    h('td', {}, h('b', {}, x.label),
      x.giftName ? h('div', { class: 'dim' }, '🎁 ' + x.giftName + (x.giftCount > 1 ? ' x' + x.giftCount : '')) : null,
      x.peer ? h('div', { class: 'dim' }, (x.amount < 0 ? 'ke ' : 'dari ') + x.peer.displayName + ' (ID ' + x.peer.id + ')') : null,
      x.note ? h('div', { class: 'dim', style: 'font-size:12px;word-break:break-all' }, x.note) : null),
    h('td', {}, x.place ? h('span', { class: 'pill' }, x.place === 'live' ? 'Live' : x.place === 'chat' ? 'Chat' : 'Game') : ''),
    h('td', { style: 'text-align:right;white-space:nowrap;font-weight:600;color:' + (x.amount >= 0 ? 'var(--ok,#16a34a)' : 'var(--bad,#dc2626)') }, sign(x.amount)),
    h('td', { style: 'text-align:right;white-space:nowrap' }, fmt(x.balanceAfter)));
  const tbody = h('tbody', {}, r.items.map(rowOf));
  if (!r.items.length) box.append(empty('Tidak ada transaksi pada periode ini'));
  else {
    const th = (t, right) => h('th', { style: 'text-align:' + (right ? 'right' : 'left') + ';padding:8px 10px;font-size:12px;color:var(--dim,#888);border-bottom:1px solid var(--border,#eee)' }, t);
    box.append(h('div', { class: 'card', style: 'overflow-x:auto;padding:6px' }, h('table', { class: 'tbl hist', style: 'width:100%;border-collapse:collapse;font-size:13px' },
      h('thead', {}, h('tr', {}, th('Waktu'), th('Transaksi'), th('Tempat'), th('Jumlah ' + unit, true), th('Saldo', true))), tbody)),
      h('style', {}, '.hist td{padding:8px 10px;border-bottom:1px solid var(--border,#eee);vertical-align:top}'));
    let last = r.items[r.items.length - 1].id;
    if (r.items.length >= 100) {
      const more = h('button', { class: 'btn', style: 'margin-top:10px', onclick: async () => {
        more.disabled = true;
        const n = await load(last);
        n.items.forEach((x) => tbody.append(rowOf(x)));
        if (n.items.length) last = n.items[n.items.length - 1].id;
        if (n.items.length < 100) more.remove(); else more.disabled = false;
      } }, 'Muat lebih banyak');
      box.append(more);
    }
  }
  root.append(box);
  return root;
}

async function showLogins(u) {
  const r = await get('/api/admin/users/' + u.id + '/logins');
  await formModal({
    title: 'Riwayat login ' + u.displayName,
    submit: 'Tutup',
    fields: [
      { name: 'l', label: 'Login terakhir (IP · device ID)', type: 'textarea', value: r.logins.length ? r.logins.map((x) => ago(x.at) + ' · ' + (x.ip || '-') + ' · ' + (x.deviceId || '-')).join('\n') : 'Belum ada catatan' },
      { name: 's', label: 'Akun lain di device yang sama', type: 'textarea', value: r.sameDevice.length ? r.sameDevice.map((x) => '#' + x.id + ' @' + x.username + ' (' + x.displayName + ')' + (x.status !== 'active' ? ' [' + x.status + ']' : '')).join('\n') : 'Tidak ada' },
    ],
  });
}

// ----- Agency -----
async function pageAgency() {
  const [list, settings, apps] = await Promise.all([get('/api/admin/agencies'), get('/api/admin/settings'), get('/api/admin/agency-applications?status=pending')]);
  const share = Number(settings.host_share); // admin biasa hanya melihat angka ini (baca saja)
  const subPct = +(Number(settings.sub_agency_rate ?? 0.02) * 100).toFixed(2);
  const root = h('div', {}, pageHead('Agency', 'Komisi agency adalah persen dari penghasilan host, dibayar dari bagian app (host tidak berkurang). Sub-agency: agency pengundang menerima ' + subPct + '% dari komisi sub-agency.'));
  if (apps.length) {
    root.append(h('div', { class: 'card', style: 'margin-bottom:14px' },
      h('b', {}, 'Pendaftaran sub-agency menunggu (' + apps.length + ')'),
      apps.map((ap) => h('div', { class: 'row wrap', style: 'padding:10px 0;border-top:1px solid var(--border);gap:8px' },
        h('div', { class: 'sp', style: 'min-width:200px' },
          h('b', {}, ap.name),
          h('div', { class: 'dim' }, 'Diundang: ' + ap.parent.name + ' (' + ap.parent.code + ') · WA ' + ap.contact + ' · username ' + ap.username + ' · ' + (ap.countryCode === 'ID' ? 'Rupiah' : 'USDT') + ' · ' + ago(ap.createdAt))),
        h('button', { class: 'btn sm pri', onclick: async () => {
          const r = await formModal({ title: 'Setujui: ' + ap.name, submit: 'Setujui', fields: [
            { name: 'commission', label: 'Komisi agency (% dari penghasilan host)', type: 'number', value: 10, hint: 'Agency pengundang menerima ' + subPct + '% dari komisi ini.' },
          ] });
          if (r && await act(() => post('/api/admin/agency-applications/' + ap.id + '/approve', { commissionRate: (r.commission ?? 10) / 100 }), 'Sub-agency dibuat')) render();
        } }, 'Setujui'),
        h('button', { class: 'btn sm', onclick: async () => {
          const r = await formModal({ title: 'Tolak: ' + ap.name, submit: 'Tolak', danger: true, fields: [{ name: 'note', label: 'Alasan (opsional, terlihat oleh agency pengundang)' }] });
          if (r && await act(() => post('/api/admin/agency-applications/' + ap.id + '/reject', { note: r.note || undefined }), 'Pendaftaran ditolak')) render();
        } }, 'Tolak')))));
  }
  const fields = (a) => [
    { name: 'name', label: 'Nama agency', value: a && a.name },
    ...(a ? [] : [{ name: 'code', label: 'Kode undangan', hint: 'Kosongkan untuk dibuat otomatis (4–16 huruf/angka)' }]),
    { name: 'commission', label: 'Komisi agency (% dari penghasilan host)', type: 'number', value: a ? +(a.commissionRate * 100).toFixed(2) : 10, hint: 'Dibayar dari bagian app, host tidak berkurang. Contoh: host dapat 100 diamond, komisi 10% = agency dapat 10 diamond.' },
    { name: 'contact', label: 'Kontak', value: a && a.contact },
    ...(a ? [{ name: 'active', label: 'Aktif (kode bisa dipakai)', type: 'checkbox', value: a.active }] : []),
  ];
  root.append(h('div', { class: 'row', style: 'margin-bottom:14px' }, h('button', { class: 'btn pri', onclick: async () => {
    const r = await formModal({ title: 'Agency baru', fields: fields(null), submit: 'Buat' });
    if (!r) return;
    const created = await act(() => post('/api/admin/agencies', { name: r.name, code: r.code || undefined, commissionRate: (r.commission ?? 10) / 100, contact: r.contact || undefined }), 'Agency dibuat');
    if (created) render();
  } }, '+ Agency baru')));
  if (!list.length) root.append(empty('Belum ada agency'));
  const grid = h('div', { class: 'grid g2' });
  for (const a of list) {
    grid.append(h('div', { class: 'card' },
      h('div', { class: 'row' }, h('b', { class: 'sp' }, a.name), h('span', { class: 'pill ' + (a.active ? 'green' : 'red') }, a.active ? 'Aktif' : 'Nonaktif')),
      h('div', { class: 'row', style: 'margin:10px 0' },
        h('span', { class: 'code' }, a.code),
        h('button', { class: 'btn sm', onclick: () => { (navigator.clipboard ? navigator.clipboard.writeText(a.code) : Promise.reject()).then(() => toast('Kode disalin'), () => toast('Salin manual: ' + a.code)); } }, 'Salin')),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Komisi'), h('dd', {}, +(a.commissionRate * 100).toFixed(2) + '%'),
        ...(a.parentName ? [h('dt', {}, 'Diundang oleh'), h('dd', {}, a.parentName + ' (sub-agency)')] : []),
        h('dt', {}, 'Host'), h('dd', {}, fmt(a.hosts)),
        h('dt', {}, 'Total pendapatan'), h('dd', {}, fmt(a.earningsTotal) + ' diamond'),
        h('dt', {}, 'Saldo belum ditarik'), h('dd', {}, fmt(a.balance) + ' diamond'),
        h('dt', {}, 'Login panel'), h('dd', {}, a.loginSet ? a.username : 'belum diatur'),
        h('dt', {}, 'Negara pembayaran'), h('dd', {}, (a.countryCode || 'ID') + ((a.countryCode || 'ID') === 'ID' ? ' (Rupiah)' : ' (USDT)')),
        h('dt', {}, 'Kontak'), h('dd', {}, a.contact || '-')),
      h('div', { class: 'row wrap', style: 'margin-top:12px;gap:6px' }, h('button', { class: 'btn sm', onclick: async () => {
        const r = await formModal({
          title: a.loginSet ? 'Atur login: ' + a.name : 'Buat login: ' + a.name,
          submit: 'Simpan login',
          // simpan langsung dari formulir: bila gagal, pesan tampil di formulir dan isian tidak hilang
          onSubmit: async (v) => {
            const username = v.username.trim();
            if (!/^[a-zA-Z0-9._-]{4,40}$/.test(username)) throw new Error('Username minimal 4 karakter: huruf, angka, titik, minus, atau garis bawah (tanpa spasi)');
            if (!a.loginSet && !v.password) throw new Error('Password awal wajib diisi');
            if (v.password && v.password.length < 8) throw new Error('Password minimal 8 karakter');
            await put('/api/admin/agencies/' + a.id + '/login', { username, password: v.password || undefined, countryCode: v.countryCode === 'XX' ? ((a.countryCode && a.countryCode !== 'ID') ? a.countryCode : 'US') : 'ID' });
            return true;
          },
          fields: [
            { name: 'username', label: 'Username', value: a.username || '', hint: 'Huruf, angka, titik, minus, garis bawah (min 4). Agency masuk di ' + location.origin + '/agency' },
            { name: 'password', label: a.loginSet ? 'Password baru (kosongkan jika tidak diganti)' : 'Password awal', type: 'password', hint: 'Minimal 8 karakter. Sampaikan ke agency lewat jalur aman; agency bisa menggantinya sendiri.' },
            { name: 'countryCode', label: 'Negara (menentukan metode penarikan)', type: 'select', value: (a.countryCode || 'ID') === 'ID' ? 'ID' : 'XX', options: [{ value: 'ID', label: 'Indonesia: bank / e-wallet (Rupiah)' }, { value: 'XX', label: 'Negara lain: USDT TRC20 (USD)' }] },
          ],
        });
        if (r) {
          toast('Login agency disimpan');
          render();
        }
      } }, a.loginSet ? 'Atur login' : 'Buat login'), h('button', { class: 'btn sm', onclick: async () => {
        const r = await formModal({ title: 'Ubah agency', fields: fields(a) });
        if (r && await act(() => patch('/api/admin/agencies/' + a.id, { name: r.name, commissionRate: (r.commission ?? 0) / 100, contact: r.contact || undefined, active: r.active }), 'Agency diperbarui')) render();
      } }, 'Ubah'))));
  }
  root.append(grid);
  return root;
}


// ----- Transfer diamond (host) -----
async function pageDiamond(param) {
  const root = h('div', {}, pageHead('Transfer diamond', 'Tambah atau kurangi diamond host (koreksi, hadiah, kompensasi). Tidak dihitung sebagai pendapatan, jadi tidak memicu komisi agency atau gaji pokok. Catatan wajib diisi dan semuanya tercatat.'));
  let selected = null;
  const results = h('div', { class: 'grid g2', style: 'margin-bottom:14px' });
  const formBox = h('div');
  const historyBox = h('div');
  const input = h('input', { type: 'search', placeholder: 'Cari nama, username, atau ID host…', onkeydown: (e) => { if (e.key === 'Enter') doSearch(); } });
  root.append(h('div', { class: 'search' }, input, h('button', { class: 'btn pri', onclick: () => doSearch() }, 'Cari')), results, formBox, historyBox);

  async function doSearch(q) {
    const text = (q ?? input.value).trim();
    if (!text) return;
    const list = await act(() => get('/api/admin/users?q=' + encodeURIComponent(text) + '&role=host'));
    if (!list) return;
    const found = list.slice(0, 8);
    results.replaceChildren(...(found.length ? found.map((u) => h('div', { class: 'card row' },
      avatar(u.avatarUrl, u.displayName),
      h('div', { class: 'sp', style: 'min-width:0' }, h('b', {}, u.displayName), h('div', { class: 'dim' }, '@' + u.username + ' · ID ' + u.id + ' · ' + fmt(u.diamonds) + ' diamond')),
      h('button', { class: 'btn sm pri', onclick: () => pick(u) }, 'Pilih'))) : [empty('Host tidak ditemukan')]));
    if (found.length === 1) pick(found[0]);
  }

  function pick(u) {
    selected = u;
    results.replaceChildren();
    drawForm();
    drawHistory();
  }

  function drawForm() {
    const u = selected;
    const amount = h('input', { type: 'number', min: 1, step: 1, placeholder: 'Jumlah diamond' });
    const note = h('input', { type: 'text', placeholder: 'Catatan wajib, mis. Kompensasi gangguan live 5 Des', maxlength: 200 });
    const mode = h('select', {}, h('option', { value: 'add' }, 'Tambah diamond'), h('option', { value: 'sub' }, 'Kurangi diamond'));
    const balance = h('b', {}, fmt(u.diamonds) + ' diamond');
    const submit = h('button', { class: 'btn pri', type: 'submit' }, 'Simpan');
    formBox.replaceChildren(h('form', { class: 'card', style: 'max-width:520px;margin-bottom:6px', onsubmit: async (e) => {
      e.preventDefault();
      const n = Math.trunc(Number(amount.value));
      if (!(n > 0)) return toast('Isi jumlah diamond lebih dari 0', true);
      if (note.value.trim().length < 3) return toast('Catatan wajib diisi', true);
      const sign = mode.value === 'sub' ? -1 : 1;
      const ok = await confirmModal(sign > 0 ? 'Tambah diamond' : 'Kurangi diamond',
        (sign > 0 ? 'Tambah ' : 'Kurangi ') + fmt(n) + ' diamond ' + (sign > 0 ? 'ke ' : 'dari ') + u.displayName + ' (@' + u.username + ')? Catatan: ' + note.value.trim(), sign > 0 ? 'Tambah' : 'Kurangi');
      if (!ok) return;
      submit.disabled = true;
      const r = await act(() => post('/api/admin/users/' + u.id + '/diamonds', { amount: sign * n, note: note.value.trim() }));
      submit.disabled = false;
      if (!r) return;
      u.diamonds = r.diamonds;
      balance.textContent = fmt(r.diamonds) + ' diamond';
      amount.value = '';
      note.value = '';
      toast('Tersimpan. Saldo sekarang ' + fmt(r.diamonds) + ' diamond');
      drawHistory();
    } },
      h('div', { class: 'row', style: 'margin-bottom:14px' },
        avatar(u.avatarUrl, u.displayName),
        h('div', { class: 'sp', style: 'min-width:0' }, h('b', {}, u.displayName), h('div', { class: 'dim' }, '@' + u.username + ' · ID ' + u.id)),
        h('div', { style: 'text-align:right' }, h('div', { class: 'dim' }, 'Saldo'), balance)),
      h('label', { class: 'f' }, h('span', {}, 'Jenis'), mode),
      h('label', { class: 'f' }, h('span', {}, 'Jumlah (maks 1.000.000 per transaksi)'), amount),
      h('label', { class: 'f' }, h('span', {}, 'Catatan'), note),
      submit));
    amount.focus();
  }

  async function drawHistory() {
    const list = await act(() => get('/api/admin/diamond-log' + (selected ? '?userId=' + selected.id : '')));
    if (!list) return;
    historyBox.replaceChildren(
      h('div', { class: 'sec' }, selected ? 'Riwayat ' + selected.displayName : 'Riwayat transfer diamond terbaru'),
      list.length
        ? h('div', { class: 'card', style: 'padding:6px 16px' }, list.map((r) =>
            h('div', { class: 'row', style: 'padding:10px 0;border-bottom:1px solid var(--border)' },
              h('div', { class: 'sp', style: 'min-width:0' },
                h('b', {}, r.displayName), h('span', { class: 'dim' }, ' @' + r.username),
                h('div', { class: 'dim' }, ago(r.createdAt) + (r.admin ? ' · oleh ' + r.admin : '') + (r.note ? ' · ' + r.note : ''))),
              h('div', { style: 'text-align:right' },
                h('b', { style: 'color:' + (r.amount > 0 ? '#15803d' : '#b91c1c') }, (r.amount > 0 ? '+' : '') + fmt(r.amount)),
                h('div', { class: 'dim' }, 'saldo ' + fmt(r.balanceAfter))))))
        : empty('Belum ada riwayat'));
  }

  if (param && /^\d+$/.test(param)) await doSearch(param);
  else await drawHistory();
  return root;
}


// ----- Top up koin -----
async function pageTopup(param) {
  const root = h('div', {}, pageHead('Top up koin', 'Kirim koin ke pengguna, atau kurangi jika salah kirim. Semuanya tercatat di riwayat.'));
  let selected = null;

  const results = h('div', { class: 'grid g2', style: 'margin-bottom:14px' });
  const formBox = h('div');
  const historyBox = h('div');

  const input = h('input', { type: 'search', placeholder: 'Cari nama, username, atau ID pengguna…', onkeydown: (e) => { if (e.key === 'Enter') doSearch(); } });
  const searchBtn = h('button', { class: 'btn pri', onclick: () => doSearch() }, 'Cari');
  root.append(h('div', { class: 'search' }, input, searchBtn), results, formBox, historyBox);

  async function doSearch(q) {
    const text = (q ?? input.value).trim();
    if (!text) return;
    const list = await act(() => get('/api/admin/users?q=' + encodeURIComponent(text)));
    if (!list) return;
    const found = list.filter((u) => u.role !== 'admin').slice(0, 8);
    results.replaceChildren(...(found.length ? found.map(userRow) : [empty('Pengguna tidak ditemukan')]));
    // Dibuka dari kartu pengguna (#topup/ID): pilih yang ID-nya persis sama
    const exact = found.find((u) => String(u.id) === text);
    if (q && exact) pick(exact);
    else if (found.length === 1) pick(found[0]);
  }

  function userRow(u) {
    return h('div', { class: 'card row' },
      avatar(u.avatarUrl, u.displayName),
      h('div', { class: 'sp', style: 'min-width:0' }, h('b', {}, u.displayName), h('div', { class: 'dim' }, '@' + u.username + ' · ID ' + u.id + ' · ' + fmt(u.coins) + ' koin')),
      h('button', { class: 'btn sm pri', onclick: () => pick(u) }, 'Pilih'));
  }

  function pick(u) {
    selected = u;
    results.replaceChildren();
    drawForm();
    drawHistory();
    formBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function drawForm() {
    const u = selected;
    const amount = h('input', { type: 'number', min: 1, step: 1, placeholder: 'Jumlah koin' });
    const note = h('input', { type: 'text', placeholder: 'Catatan (opsional), mis. Top up transfer bank', maxlength: 200 });
    const mode = h('select', {}, h('option', { value: 'add' }, 'Tambah koin'), h('option', { value: 'sub' }, 'Kurangi koin'));
    const chips = h('div', { class: 'row wrap', style: 'gap:6px;margin-bottom:12px' }, [1000, 5000, 10000, 50000, 100000, 500000].map((n) =>
      h('button', { type: 'button', class: 'tab', onclick: () => { amount.value = n; } }, fmt(n))));
    const balance = h('b', {}, fmt(u.coins) + ' koin');
    const submit = h('button', { class: 'btn pri', type: 'submit' }, 'Kirim koin');
    const bonusBox = h('label', { class: 'f', style: 'display:none' });
    const bonusCheck = h('input', { type: 'checkbox', checked: true });
    get('/api/admin/users/' + u.id + '/first-topup').then((fb) => {
      if (!fb.eligible) return;
      bonusBox.style.display = '';
      bonusBox.replaceChildren(h('span', {}, 'Bonus top up pertama'), h('div', { class: 'row', style: 'gap:8px' }, bonusCheck, h('span', { class: 'dim' }, 'Pengguna ini belum pernah top up: beri bonus +' + fb.percent + '% (maks ' + fmt(fb.max) + ' koin) otomatis')));
    }).catch(() => {});

    formBox.replaceChildren(h('form', { class: 'card', style: 'max-width:520px;margin-bottom:6px', onsubmit: async (e) => {
      e.preventDefault();
      const n = Math.trunc(Number(amount.value));
      if (!(n > 0)) return toast('Isi jumlah koin lebih dari 0', true);
      const sign = mode.value === 'sub' ? -1 : 1;
      const ok = await confirmModal(sign > 0 ? 'Kirim koin' : 'Kurangi koin',
        (sign > 0 ? 'Kirim ' : 'Kurangi ') + fmt(n) + ' koin ' + (sign > 0 ? 'ke ' : 'dari ') + u.displayName + ' (@' + u.username + ')?', sign > 0 ? 'Kirim' : 'Kurangi');
      if (!ok) return;
      submit.disabled = true;
      const r = await act(() => post('/api/admin/users/' + u.id + '/coins', { amount: sign * n, note: note.value.trim() || undefined, bonus: bonusCheck.checked }));
      submit.disabled = false;
      if (!r) return;
      u.coins = r.coins;
      balance.textContent = fmt(r.coins) + ' koin';
      amount.value = '';
      note.value = '';
      toast((sign > 0 ? 'Koin terkirim' + (r.bonus ? ' + bonus ' + fmt(r.bonus) : '') + '. ' : 'Koin dikurangi. ') + 'Saldo sekarang ' + fmt(r.coins));
      bonusBox.style.display = 'none';
      drawHistory();
    } },
      h('div', { class: 'row', style: 'margin-bottom:14px' },
        avatar(u.avatarUrl, u.displayName),
        h('div', { class: 'sp', style: 'min-width:0' }, h('b', {}, u.displayName), h('div', { class: 'dim' }, '@' + u.username + ' · ID ' + u.id)),
        h('div', { style: 'text-align:right' }, h('div', { class: 'dim' }, 'Saldo'), balance)),
      h('label', { class: 'f' }, h('span', {}, 'Jenis'), mode),
      h('label', { class: 'f' }, h('span', {}, 'Jumlah'), amount),
      chips,
      bonusBox,
      h('label', { class: 'f' }, h('span', {}, 'Catatan'), note),
      submit));
    amount.focus();
  }

  async function drawHistory() {
    const list = await act(() => get('/api/admin/coin-log' + (selected ? '?userId=' + selected.id : '')));
    if (!list) return;
    historyBox.replaceChildren(
      h('div', { class: 'sec' }, selected ? 'Riwayat ' + selected.displayName : 'Riwayat top up terbaru'),
      list.length
        ? h('div', { class: 'card', style: 'padding:6px 16px' }, list.map((r) =>
            h('div', { class: 'row', style: 'padding:10px 0;border-bottom:1px solid var(--border)' },
              h('div', { class: 'sp', style: 'min-width:0' },
                h('b', {}, r.displayName), h('span', { class: 'dim' }, ' @' + r.username),
                h('div', { class: 'dim' }, ago(r.createdAt) + (r.admin ? ' · oleh ' + r.admin : '') + (r.note ? ' · ' + r.note : ''))),
              h('div', { style: 'text-align:right' },
                h('b', { style: 'color:' + (r.amount > 0 ? '#15803d' : '#b91c1c') }, (r.amount > 0 ? '+' : '') + fmt(r.amount)),
                h('div', { class: 'dim' }, 'saldo ' + fmt(r.balanceAfter))))))
        : empty('Belum ada riwayat'));
  }

  if (param && /^\d+$/.test(param)) await doSearch(param);
  else await drawHistory();
  return root;
}

// ----- Laporan pengguna -----
let rpTab = 'pending';
async function pageReports() {
  const list = await get('/api/admin/reports?status=' + rpTab);
  const root = h('div');
  root.append(
    ...pageHead('Laporan pengguna', 'Tinjau laporan dan bukti chat. Tangguhkan akun jika terbukti melanggar.'),
    h('div', { class: 'tabs' }, [['pending', 'Menunggu'], ['resolved', 'Ditangani'], ['dismissed', 'Diabaikan']].map(([k, l]) =>
      h('button', { class: 'tab' + (rpTab === k ? ' on' : ''), onclick: () => { rpTab = k; render(); } }, l)))
  );
  if (!list.length) root.append(empty('Tidak ada laporan'));

  const person = (u, label) => h('div', { class: 'row', style: 'min-width:0' },
    avatar(u.avatarUrl, u.displayName, 38),
    h('div', { style: 'min-width:0' }, h('div', { class: 'dim' }, label), h('b', {}, u.displayName), h('div', { class: 'dim' }, '@' + u.username + ' · ID ' + u.id)));

  const grid = h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fill,minmax(340px,1fr))' });
  for (const r of list) {
    const t = r.target;
    const heavy = t.reporters >= 3;
    const evidence = r.evidence && r.evidence.length
      ? h('details', { style: 'margin:10px 0' },
          h('summary', { style: 'cursor:pointer;font-weight:700;color:var(--primary-dark)' }, 'Bukti chat (' + r.evidence.length + ' pesan terakhir)'),
          h('div', { class: 'chatlog' }, r.evidence.map((m) =>
            h('div', { class: 'msg ' + m.from },
              h('b', {}, m.from === 'pelapor' ? 'Pelapor' : m.from === 'terlapor' ? 'Terlapor' : 'Sistem'),
              ': ', m.type === 'gift' ? '🎁 ' : '', m.body || '', ' ', h('span', { class: 'dim' }, ago(m.at))))))
      : r.snapshot ? null : h('div', { class: 'dim', style: 'margin:8px 0' }, 'Tanpa bukti chat (dilaporkan dari profil).');
    // Momen / komentar yang dilaporkan (salinan saat dilaporkan)
    const snap = r.snapshot
      ? h('div', { class: 'quote', style: 'margin:10px 0' },
          h('b', {}, r.snapshot.kind === 'comment' ? 'Komentar yang dilaporkan' : 'Momen yang dilaporkan'),
          h('div', { style: 'margin-top:4px' }, r.snapshot.body || '(tanpa teks)'),
          (r.snapshot.imageUrl || r.snapshot.momentImageUrl)
            ? h('img', { class: 'thumb', style: 'margin-top:8px;max-width:160px', src: r.snapshot.imageUrl || r.snapshot.momentImageUrl, alt: '', onclick: () => lightbox(r.snapshot.imageUrl || r.snapshot.momentImageUrl) })
            : null,
          r.snapshot.kind === 'comment' && r.snapshot.momentBody ? h('div', { class: 'dim', style: 'margin-top:6px' }, 'Pada momen: ' + r.snapshot.momentBody) : null)
      : null;

    grid.append(h('div', { class: 'card' },
      h('div', { class: 'row wrap', style: 'gap:6px;margin-bottom:10px' },
        h('span', { class: 'pill red' }, r.reasonLabel),
        t.status === 'suspended' ? h('span', { class: 'pill red' }, 'Akun ditangguhkan') : null,
        heavy ? h('span', { class: 'pill amber' }, '⚠ ' + t.reporters + ' pelapor berbeda') : null,
        h('span', { class: 'sp' }),
        h('span', { class: 'dim' }, ago(r.createdAt))),
      person(t, 'Terlapor (' + t.role + ')'),
      h('div', { class: 'dim', style: 'margin:6px 0 10px' }, 'Total dilaporkan ' + t.totalReports + 'x oleh ' + t.reporters + ' orang · diblokir ' + t.blockedBy + ' orang'),
      person(r.reporter, 'Pelapor'),
      r.details ? h('div', { class: 'quote' }, '“' + r.details + '”') : null,
      evidence,
      snap,
      r.status === 'pending'
        ? h('div', { class: 'row wrap', style: 'gap:6px;margin-top:6px' },
            h('button', { class: 'btn sm', onclick: () => review(r, 'dismiss') }, 'Abaikan'),
            h('button', { class: 'btn sm ok', onclick: () => review(r, 'resolve') }, 'Tandai selesai'),
            (r.momentId || r.commentId) ? h('button', { class: 'btn sm bad', onclick: () => review(r, 'remove') }, r.commentId ? 'Hapus komentar' : 'Hapus momen') : null,
            t.status === 'suspended' ? null : h('button', { class: 'btn sm bad', onclick: () => review(r, 'suspend') }, 'Tangguhkan akun'),
            h('a', { class: 'btn sm', href: '#pengguna/' + t.id, style: 'text-decoration:none' }, 'Lihat pengguna'))
        : h('div', { class: 'dim' }, (r.action === 'suspend' ? 'Akun ditangguhkan' : r.action === 'resolve' ? 'Ditandai selesai' : r.action === 'remove' ? 'Konten dihapus' : 'Diabaikan') + (r.adminNote ? ' · ' + r.adminNote : ''))));
  }
  root.append(grid);

  async function review(r, decision) {
    const labels = { dismiss: 'Abaikan laporan', resolve: 'Tandai selesai', suspend: 'Tangguhkan akun ' + r.target.displayName, remove: r.commentId ? 'Hapus komentar yang dilaporkan' : 'Hapus momen yang dilaporkan' };
    const f = await formModal({
      title: labels[decision],
      submit: decision === 'suspend' ? 'Tangguhkan' : decision === 'remove' ? 'Hapus' : 'Simpan',
      danger: decision === 'suspend' || decision === 'remove',
      fields: [{ name: 'note', label: 'Catatan (opsional, hanya untuk admin)', type: 'textarea',
        hint: decision === 'suspend' ? 'Akun langsung keluar dan tidak bisa masuk lagi. Laporan lain terhadap akun ini ikut selesai.' : decision === 'remove' ? 'Konten dihapus permanen (foto ikut dibuang). Pemilik momen diberi tahu.' : null }],
    });
    if (f && await act(() => post('/api/admin/reports/' + r.id + '/review', { decision, note: f.note || undefined }), 'Laporan diperbarui')) render();
  }
  return root;
}

// ----- Umpan balik -----
let fbTab = 'open';
async function pageFeedback() {
  const list = await get('/api/admin/feedback?status=' + fbTab);
  const root = h('div');
  const CAT = { payment: 'Masalah pembayaran', video: 'Masalah video/live', account: 'Masalah akun', report: 'Lapor pengguna', bug: 'Error aplikasi', suggestion: 'Saran', other: 'Lainnya' };
  root.append(
    ...pageHead('Umpan balik', 'Pesan dari pengguna dan host. Balasan Anda tampil di aplikasi dan dikirim sebagai notifikasi.'),
    h('div', { class: 'tabs' }, [['open', 'Menunggu'], ['replied', 'Sudah dibalas']].map(([k, l]) =>
      h('button', { class: 'tab' + (fbTab === k ? ' on' : ''), onclick: () => { fbTab = k; render(); } }, l)))
  );
  if (!list.length) root.append(empty('Tidak ada umpan balik'));
  const grid = h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fill,minmax(340px,1fr))' });
  for (const f of list) {
    grid.append(h('div', { class: 'card' },
      h('div', { class: 'row wrap', style: 'gap:6px;margin-bottom:10px' },
        h('span', { class: 'pill amber' }, CAT[f.category] || f.category),
        h('span', { class: 'pill' }, f.user.role === 'host' ? 'Host' : 'Pengguna'),
        h('span', { class: 'sp' }),
        h('span', { class: 'dim' }, ago(f.createdAt))),
      h('div', { class: 'row', style: 'min-width:0' },
        avatar(f.user.avatarUrl, f.user.displayName, 38),
        h('div', { style: 'min-width:0' }, h('b', {}, f.user.displayName), h('div', { class: 'dim' }, '@' + f.user.username + ' · ID ' + f.user.id))),
      h('div', { class: 'quote', style: 'white-space:pre-wrap' }, f.message),
      f.reply ? h('div', { class: 'quote', style: 'white-space:pre-wrap;border-color:var(--primary)' }, h('b', {}, 'Balasan: '), f.reply) : null,
      h('div', { class: 'row wrap', style: 'gap:6px;margin-top:6px' },
        h('button', { class: 'btn sm ok', onclick: () => reply(f) }, f.reply ? 'Ubah balasan' : 'Balas'),
        h('a', { class: 'btn sm', href: '#pengguna/' + f.user.id, style: 'text-decoration:none' }, 'Lihat pengguna'))));
  }
  root.append(grid);
  async function reply(f) {
    const r = await formModal({ title: 'Balas ' + f.user.displayName, submit: 'Kirim balasan',
      fields: [{ name: 'reply', label: 'Balasan (maks 1000 karakter)', type: 'textarea', value: f.reply || '' }] });
    if (r && await act(() => post('/api/admin/feedback/' + f.id + '/reply', { reply: r.reply }), 'Balasan terkirim')) render();
  }
  return root;
}

// ----- Live stream -----
let liveTimer = null;
async function pageLive() {
  const list = await get('/api/admin/live');
  const root = h('div');
  root.append(...pageHead('Live stream', 'Pantau siaran yang sedang berlangsung dan hentikan yang melanggar (konten tidak pantas, nomor kontak, dll). Halaman memuat ulang sendiri tiap 10 detik.'));
  const active = list.filter((x) => x.status !== 'ended');
  const done = list.filter((x) => x.status === 'ended');
  const reasons = { host: 'Diakhiri host', admin: 'Dihentikan admin', dropped: 'Terputus', timeout: 'Tidak pernah mulai', limit: 'Batas durasi', absent: 'Host tidak ada di tempat' };
  const dur = (a, b) => { if (!a) return '-'; const m = Math.max(0, Math.round(((b ? new Date(b) : new Date()) - new Date(a)) / 60000)); return m < 60 ? m + ' mnt' : Math.floor(m / 60) + ' j ' + (m % 60) + ' mnt'; };

  root.append(h('h3', {}, 'Sedang berlangsung (' + active.length + ')'));
  if (!active.length) root.append(empty('Tidak ada siaran aktif'));
  const grid = h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fill,minmax(300px,1fr))' });
  for (const x of active) {
    grid.append(h('div', { class: 'card' },
      h('div', { class: 'row wrap', style: 'gap:6px;margin-bottom:8px' },
        h('span', { class: 'pill ' + (x.status === 'live' ? 'red' : 'amber') }, x.status === 'live' ? '● LIVE' : 'Menunggu video'),
        x.ticket ? h('span', { class: 'pill amber' }, '🔒 Tiket ' + x.ticket.name + ' · ' + fmt(x.ticket.price)) : null,
        h('span', { class: 'sp' }),
        h('span', { class: 'dim' }, '👁 ' + x.viewers + ' · puncak ' + x.peakViewers)),
      h('b', {}, x.hostName), h('span', { class: 'dim' }, ' @' + x.hostUsername + ' · ID ' + x.hostId),
      h('div', { style: 'margin:6px 0' }, x.title || '(tanpa judul)'),
      h('div', { class: 'dim' }, 'Durasi ' + dur(x.startedAt)),
      x.ticketsSold || x.ticket ? h('div', { class: 'dim' }, 'Tiket terjual ' + x.ticketsSold + ' · ' + fmt(x.ticketsCoins) + ' koin') : null,
      h('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
        h('a', { class: 'btn sm', href: '#daftarhost/' + x.hostId }, 'Lihat host'),
        x.ticket ? h('button', { class: 'btn sm', onclick: () => unlock(x) }, 'Buka kunci') : null,
        h('button', { class: 'btn sm', onclick: () => snapNow(x) }, '📸 Ambil foto'),
        h('button', { class: 'btn danger sm', onclick: () => stop(x) }, 'Hentikan live'))));
  }
  root.append(grid);

  if (done.length) {
    root.append(h('h3', { style: 'margin-top:22px' }, 'Riwayat 7 hari terakhir'));
    root.append(h('div', { class: 'card' }, h('table', { class: 'tbl', style: 'width:100%;border-collapse:collapse;font-size:13px' },
      h('thead', {}, h('tr', {}, ['Host', 'Judul', 'Mulai', 'Durasi', 'Puncak', 'Tiket', 'Berakhir'].map((c) => h('th', {}, c)))),
      h('tbody', {}, done.map((x) => h('tr', {},
        h('td', {}, x.hostName), h('td', {}, x.title || '-'), h('td', {}, x.startedAt ? ago(x.startedAt) : '-'),
        h('td', {}, dur(x.startedAt, x.endedAt)), h('td', {}, String(x.peakViewers)), h('td', {}, x.ticketsSold ? x.ticketsSold + ' · ' + fmt(x.ticketsCoins) : '-'), h('td', {}, (reasons[x.endedReason] || '-') + (x.endedNote ? ' · ' + x.endedNote : ''))))))));
  }

  // Bukti siaran: foto tangkapan layar host (diminta admin atau otomatis saat host sunyi/tidak aktif)
  const snaps = (await get('/api/admin/live/snapshots?limit=48')).items;
  const rl = { manual: 'Diminta admin', auto: 'Otomatis', prompt: 'Cek kehadiran' };
  root.append(h('h3', { style: 'margin-top:22px' }, 'Bukti siaran (' + snaps.length + ')'));
  root.append(h('div', { class: 'dim', style: 'margin-bottom:8px' }, 'Foto tangkapan layar host saat live. Tombol "Ambil foto" meminta app host mengambil foto sekarang; app juga mengambil otomatis saat host sunyi dan tanpa aktivitas. Dihapus otomatis sesuai pengaturan "Lama simpan foto bukti".'));
  if (!snaps.length) root.append(empty('Belum ada foto bukti'));
  else root.append(h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fill,minmax(140px,1fr))' }, snaps.map((n) =>
    h('div', { class: 'card', style: 'padding:8px' },
      h('img', { class: 'thumb', src: n.url, alt: '', style: 'aspect-ratio:.75', onclick: () => lightbox(n.url) }),
      h('div', { style: 'margin-top:6px;font-size:12px' }, h('b', {}, n.hostName), ' · ', rl[n.reason] || n.reason),
      h('div', { class: 'dim', style: 'font-size:11px' }, ago(n.createdAt)),
      h('button', { class: 'btn danger sm', style: 'margin-top:6px', onclick: async () => { if (await act(() => del('/api/admin/live/snapshots/' + n.id), 'Foto dihapus')) render(); } }, 'Hapus')))));

  // Battle PK: gambar tampilan (kosong = bawaan app); membaca pengaturan, jadi hanya Owner
  if (isOwner) {
  const pkSettings = await get('/api/admin/settings');
  const pkAssets = pkSettings.pk_assets || {};
  const slots = [['frame', 'Bingkai besar (1024×1536)'], ['vs', 'Lencana VS'], ['win', 'Banner MENANG'], ['lose', 'Banner KALAH'], ['draw', 'Banner SERI'], ['start', 'Banner PK DIMULAI'], ['crown', 'Mahkota pemimpin'], ['bar', 'Bingkai bar skor'], ['mvp', 'Lencana MVP'], ['n3', 'Hitung mundur 3'], ['n2', 'Hitung mundur 2'], ['n1', 'Hitung mundur 1']];
  root.append(h('h3', { style: 'margin-top:22px' }, 'Battle PK: gambar tampilan'));
  root.append(h('div', { class: 'dim', style: 'margin-bottom:8px' }, 'Gambar PNG/WEBP transparan (maks 5 MB). Kosong = memakai gambar bawaan app. Durasi, batas gift, dan nyala/mati PK ada di Pengaturan.'));
  root.append(h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fill,minmax(150px,1fr))' }, slots.map(([k, label]) => {
    const inp = h('input', { type: 'file', accept: 'image/png,image/webp,image/jpeg', style: 'display:none', onchange: async () => {
      const f = inp.files[0];
      if (!f) return;
      try { await xhrUpload('/api/admin/pk/assets/' + k, f, () => {}); toast('Gambar diganti'); render(); } catch (e) { toast(e.message, true); }
    } });
    return h('div', { class: 'card', style: 'padding:8px;text-align:center' },
      h('div', { style: 'height:90px;display:flex;align-items:center;justify-content:center;background:#222;border-radius:10px;margin-bottom:6px' },
        pkAssets[k] ? h('img', { src: pkAssets[k], alt: '', style: 'max-width:100%;max-height:86px', onclick: () => lightbox(pkAssets[k]) }) : h('span', { class: 'dim' }, 'Bawaan')),
      h('div', { style: 'font-size:12px;margin-bottom:6px' }, label),
      inp,
      h('button', { class: 'btn sm', onclick: () => inp.click() }, 'Ganti'),
      pkAssets[k] ? h('button', { class: 'btn danger sm', style: 'margin-left:4px', onclick: async () => { if (await act(() => del('/api/admin/pk/assets/' + k), 'Kembali ke bawaan')) render(); } }, 'Bawaan') : null);
  })));
  }

  async function snapNow(x) {
    if (await act(() => post('/api/admin/live/' + x.id + '/snapshot-request', {}), 'Permintaan terkirim, foto muncul sebentar lagi')) setTimeout(() => { if (current() === 'live') render(); }, 4000);
  }

  async function unlock(x) {
    if (!confirm('Buka kunci room ' + x.hostName + '? Penonton baru boleh masuk tanpa tiket. Tiket yang sudah dibeli tidak dikembalikan.')) return;
    if (await act(() => post('/api/admin/live/' + x.id + '/unlock', {}), 'Kunci dibuka')) render();
  }

  async function stop(x) {
    const r = await formModal({ title: 'Hentikan live ' + x.hostName, submit: 'Hentikan live', danger: true, fields: [
      { name: 'note', label: 'Alasan (dilihat host)', type: 'textarea', hint: 'Mis. konten tidak pantas / menyebut nomor kontak. Kosongkan bila tidak perlu.' },
      { name: 'ban', label: 'Larang host siaran lagi', type: 'select', value: '0', options: [{ value: '0', label: 'Tidak (boleh langsung live lagi)' }, { value: '10', label: '10 menit' }, { value: '60', label: '1 jam' }, { value: '1440', label: '1 hari' }, { value: '10080', label: '7 hari' }, { value: '43200', label: '30 hari' }], hint: 'Siaran langsung diputus dan penonton keluar. Larangan bisa dicabut dari halaman pengguna.' },
    ] });
    if (r && await act(() => post('/api/admin/live/' + x.id + '/end', { note: r.note || undefined, banMinutes: Number(r.ban) || 0 }), 'Live dihentikan')) render();
  }
  // Muat ulang sendiri selama masih di halaman ini
  clearInterval(liveTimer);
  liveTimer = setInterval(() => { if (current() === 'live') render(); else clearInterval(liveTimer); }, 10000);
  return root;
}

// ----- Penarikan diamond host -----
let wdTab = 'pending';
const rupiah = (n) => 'Rp ' + fmt(n);
// Jumlah dalam satuan terkecil: Rupiah utuh (IDR) atau sen (USD)
const money = (cur, n) => (cur === 'USD' ? '$' + (n / 100).toFixed(2) + ' USDT' : rupiah(n));

function copyText(text, label) {
  const done = () => toast((label || 'Teks') + ' disalin');
  const fail = () => toast('Salin manual: ' + text, true);
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fail);
  else fail();
}

async function pageWithdrawals() {
  const list = await get('/api/admin/withdrawals?status=' + wdTab);
  const root = h('div');
  root.append(
    ...pageHead('Penarikan diamond', 'Transfer manual ke rekening host, lalu tandai sudah dibayar. Jika ditolak, diamond otomatis dikembalikan ke host.'),
    h('div', { class: 'tabs' }, [['pending', 'Menunggu'], ['paid', 'Dibayar'], ['rejected', 'Ditolak'], ['cancelled', 'Dibatalkan']].map(([k, l]) =>
      h('button', { class: 'tab' + (wdTab === k ? ' on' : ''), onclick: () => { wdTab = k; render(); } }, l)))
  );
  if (wdTab === 'pending' && list.length) {
    const sum = (cur) => list.filter((w) => w.currency === cur).reduce((a, w) => a + w.net, 0);
    const parts = [sum('IDR') ? rupiah(sum('IDR')) : null, sum('USD') ? money('USD', sum('USD')) : null].filter(Boolean);
    root.append(h('div', { class: 'card stat warn', style: 'margin-bottom:14px' },
      h('div', { class: 'n' }, parts.join(' + ')),
      h('div', { class: 'l' }, list.length + ' pengajuan menunggu — total yang perlu ditransfer')));
  }
  if (!list.length) root.append(empty('Tidak ada penarikan'));

  const row = (k, v, copy) => h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;padding:4px 0' },
    h('span', { class: 'muted' }, k),
    h('span', { class: 'row', style: 'gap:6px' }, h('b', {}, v), copy ? h('button', { class: 'btn sm', onclick: () => copyText(copy, k) }, 'Salin') : null));

  const grid = h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fill,minmax(340px,1fr))' });
  for (const w of list) {
    grid.append(h('div', { class: 'card' },
      h('div', { class: 'row', style: 'margin-bottom:10px' },
        avatar(w.user.avatarUrl, w.user.displayName),
        h('div', { class: 'sp', style: 'min-width:0' }, h('b', {}, w.user.displayName), h('div', { class: 'dim' }, (w.owner === 'agency' ? 'AGENCY · ' : 'ID ' + w.user.id + ' · ') + ago(w.createdAt))),
        w.status !== 'pending' ? h('span', { class: 'pill ' + (w.status === 'paid' ? 'green' : 'red') }, { paid: 'Dibayar', rejected: 'Ditolak', cancelled: 'Dibatalkan' }[w.status]) : null),
      h('div', { class: 'quote', style: 'font-style:normal;background:#f5f3ff;border-color:var(--primary)' },
        h('div', { class: 'dim' }, w.owner === 'agency' ? 'Transfer ke agency (komisi)' : 'Transfer ke host'),
        h('div', { style: 'font-size:26px;font-weight:900;letter-spacing:-.5px' }, money(w.currency, w.net)),
        h('div', { class: 'dim' }, fmt(w.diamonds) + ' diamond ÷ ' + fmt(w.diamondsPerUsd) + ' = $' + (w.diamonds / w.diamondsPerUsd).toFixed(2)
          + (w.currency === 'IDR' ? ' × Rp ' + fmt(w.usdIdr) + ' = ' + rupiah(w.gross) : '')
          + (w.fee ? ' − biaya ' + (w.currency === 'USD' ? '$' + (w.fee / 100).toFixed(2) : rupiah(w.fee)) : ''))),
      h('div', { style: 'margin:8px 0' },
        w.kind === 'crypto'
          ? [row('Jaringan', 'USDT · TRC20 (Tron)'),
             h('div', { class: 'quote', style: 'font-style:normal;word-break:break-all;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;margin:6px 0' }, w.accountNumber),
             row('Alamat dompet', 'Salin alamat', w.accountNumber),
             w.status === 'pending' ? h('div', { class: 'warn-text' }, 'Periksa jaringan TRC20 sebelum mengirim. Kiriman ke jaringan lain tidak bisa ditarik kembali.') : null]
          : [row(w.kind === 'bank' ? 'Bank' : 'E-wallet', w.provider),
             row('Nomor', w.accountNumber, w.accountNumber),
             row('Atas nama', w.accountName, w.accountName)],
        row(w.owner === 'agency' ? 'Negara agency' : 'Negara host', w.user.countryCode || '-'),
        w.paidBefore ? row('Sudah dibayar sebelumnya', money(w.currency, w.paidBefore)) : null),
      w.status === 'pending'
        ? h('div', { class: 'row wrap', style: 'gap:6px;margin-top:10px' },
            h('button', { class: 'btn ok sp', onclick: () => pay(w) }, 'Tandai sudah dibayar'),
            h('button', { class: 'btn bad', onclick: () => reject(w) }, 'Tolak'))
        : h('div', { class: 'dim', style: 'margin-top:6px' },
            (w.transferRef ? 'Ref: ' + w.transferRef + ' · ' : '') + (w.adminNote || '') + (w.reviewedAt ? ' · ' + ago(w.reviewedAt) : ''))));
  }
  root.append(grid);

  async function pay(w) {
    const f = await formModal({
      title: 'Tandai sudah dibayar',
      submit: 'Sudah ditransfer',
      fields: [
        { name: 'ref', label: w.currency === 'USD' ? 'Hash transaksi / TXID (opsional)' : 'Nomor referensi transfer (opsional)', type: 'text', hint: w.currency === 'USD' ? 'Dari Tronscan atau dompetmu, untuk pembukuan' : 'Dari bukti transfer, untuk pembukuan' },
        { name: 'note', label: 'Catatan (opsional)', type: 'textarea' },
      ],
    });
    if (f && await act(() => post('/api/admin/' + (w.owner === 'agency' ? 'agency-withdrawals/' : 'withdrawals/') + w.id + '/pay', { ref: f.ref || undefined, note: f.note || undefined }), 'Ditandai sudah dibayar')) render();
  }

  async function reject(w) {
    const f = await formModal({
      title: 'Tolak penarikan',
      submit: w.owner === 'agency' ? 'Tolak & kembalikan saldo' : 'Tolak & kembalikan diamond',
      danger: true,
      fields: [{ name: 'reason', label: 'Alasan (dilihat host)', type: 'textarea', hint: 'Mis. nama rekening tidak cocok dengan nama akun, atau alamat dompet tidak bisa dipakai' }],
    });
    if (f && await act(() => post('/api/admin/' + (w.owner === 'agency' ? 'agency-withdrawals/' : 'withdrawals/') + w.id + '/reject', { reason: f.reason }), 'Ditolak, diamond dikembalikan')) render();
  }
  return root;
}

// ----- Paket koin (layar Top up di aplikasi) -----
async function pagePackages() {
  const [list, settings, margin] = await Promise.all([get('/api/admin/packages'), get('/api/admin/settings'), get('/api/admin/margin')]);
  const root = h('div', {}, pageHead('Paket koin', 'Daftar yang tampil di layar Top up aplikasi. Pemesanan lewat WhatsApp admin; koin ditambahkan manual di menu Top up koin setelah pembayaran masuk.'));

  root.append(marginCard(margin));

  // --- Pembayaran otomatis: Mati / Midtrans / DOKU ---
  const gw = settings._gateways || {};
  const cur = Number(settings.topup_gateway) || 0;
  const NAMES = ['Mati (WhatsApp)', 'Midtrans', 'DOKU'];
  const ready = [true, !!gw.midtrans, !!gw.doku];
  const choose = async (g) => {
    if (g === cur) return;
    if (!ready[g]) return toast(`Kunci ${NAMES[g]} belum dipasang di .env server`, true);
    if (g && !(await confirmModal('Aktifkan ' + NAMES[g], `Pengguna akan langsung membayar top up lewat ${NAMES[g]}. Pastikan akun ${NAMES[g]} sudah aktif dan alamat notifikasi sudah diisi di dashboard-nya.`, 'Aktifkan'))) return;
    if (await act(() => patch('/api/admin/settings', { topup_gateway: g }), g ? NAMES[g] + ' diaktifkan' : 'Pembayaran otomatis dimatikan')) render();
  };
  root.append(h('div', { class: 'card', style: 'max-width:620px;margin-bottom:18px' },
    h('b', {}, 'Pembayaran top up otomatis'),
    h('div', { class: 'dim', style: 'margin:4px 0 10px' }, cur
      ? `AKTIF lewat ${NAMES[cur]}: pengguna membayar (QRIS, e-wallet, VA) dan koin masuk otomatis.`
      : 'MATI: menu Top up di aplikasi memakai pesan WhatsApp ke admin.'),
    h('div', { class: 'row wrap', style: 'gap:8px' }, ...[0, 1, 2].map((g) =>
      h('button', { class: 'btn sm ' + (g === cur ? 'pri' : ''), onclick: () => choose(g) }, NAMES[g] + (g && !ready[g] ? ' (kunci belum ada)' : '') + (g === 2 && ready[2] && gw.dokuSandbox ? ' · sandbox' : '')))),
    h('small', { class: 'hint', style: 'display:block;margin-top:8px' }, 'Alamat notifikasi: Midtrans https://api.amoralive.net/api/payments/midtrans · DOKU https://api.amoralive.net/api/payments/doku')));

  // --- Kontak & catatan pembayaran ---
  const wa = h('input', { type: 'text', value: settings.topup_contact || '', placeholder: 'mis. 081234567890 atau +14155550100', inputmode: 'tel' });
  const note = h('textarea', { rows: 3, maxlength: 500, value: settings.topup_note || '' });
  root.append(h('form', { class: 'card', style: 'max-width:620px;margin-bottom:18px', onsubmit: async (e) => {
    e.preventDefault();
    if (await act(() => patch('/api/admin/settings', { topup_contact: wa.value.trim(), topup_note: note.value }), 'Kontak top up disimpan')) render();
  } },
    h('b', {}, 'Kontak pemesanan'),
    h('label', { class: 'f', style: 'margin-top:10px' }, h('span', {}, 'Nomor WhatsApp admin'), wa,
      h('small', { class: 'hint' }, 'Mengetuk sebuah paket di aplikasi membuka chat WhatsApp ke nomor ini, dengan pesan berisi paket dan ID akun pengguna. Awalan 08 otomatis diubah menjadi 628. Untuk nomor luar negeri tulis dengan kode negara.')),
    h('label', { class: 'f' }, h('span', {}, 'Catatan pembayaran (tampil di layar Top up)'), note,
      h('small', { class: 'hint' }, 'Mis. cara bayar yang diterima (transfer bank, e-wallet, QRIS, USDT) dan batas waktu konfirmasi.')),
    settings.topup_contact ? null : h('div', { class: 'warn-text', style: 'margin-bottom:10px' }, 'Nomor WhatsApp belum diisi: pengguna belum bisa memesan.'),
    h('button', { class: 'btn pri', type: 'submit' }, 'Simpan')));

  // --- Paket ---
  const fields = (pk) => [
    { name: 'coins', label: 'Jumlah koin', type: 'number', value: pk ? pk.coins : '', hint: 'Contoh: 18000' },
    { name: 'auto', label: 'Hitung harga otomatis dari harga jual per koin (Pengaturan)', type: 'checkbox', value: !pk,
      hint: null },
    { name: 'priceIdr', label: 'Harga Rupiah (Indonesia)', type: 'number', value: pk ? pk.priceIdr : '', hint: 'Diabaikan jika hitung otomatis dicentang' },
    { name: 'priceUsd', label: 'Harga USD (negara lain)', type: 'number', value: pk ? +(pk.priceUsdCents / 100).toFixed(2) : '', hint: 'Dalam dolar, mis. 2.70' },
    { name: 'badge', label: 'Label (opsional)', value: pk ? pk.badge || '' : '', hint: 'Mis. Populer, Hemat. Maks 20 karakter.' },
    { name: 'sortOrder', label: 'Urutan', type: 'number', value: pk ? pk.sortOrder : list.length + 1, hint: 'Angka kecil tampil lebih dulu' },
    { name: 'active', label: 'Aktif (tampil di aplikasi)', type: 'checkbox', value: pk ? pk.active : true },
  ];
  const coinPrice = Number(settings.coin_price_idr); // Rupiah per koin
  const usdIdr = Number(settings.withdraw_usd_idr);
  const body = (r) => {
    const coins = Math.trunc(r.coins || 0);
    let priceIdr = r.priceIdr;
    let usdCents = r.priceUsd === null ? null : Math.round(r.priceUsd * 100);
    if (r.auto) {
      // Harga jual per koin (Pengaturan); Rupiah dibulatkan ke 100 terdekat, USD dari kurs Rupiah/USD
      priceIdr = Math.round((coins * coinPrice) / 100) * 100;
      usdCents = Math.round(((coins * coinPrice) / usdIdr) * 100);
    }
    return { coins, priceIdr, priceUsdCents: usdCents, badge: r.badge || '', sortOrder: r.sortOrder ?? 0, active: r.active };
  };

  root.append(h('div', { class: 'row', style: 'margin-bottom:14px' }, h('button', { class: 'btn pri', onclick: async () => {
    const r = await formModal({ title: 'Paket koin baru', fields: fields(null), submit: 'Buat' });
    if (r && await act(() => post('/api/admin/packages', body(r)), 'Paket dibuat')) render();
  } }, '+ Paket baru')));
  if (!list.length) root.append(empty('Belum ada paket'));

  const grid = h('div', { class: 'grid g2' });
  for (const pk of list) {
    const perCoin = (pk.priceIdr / pk.coins).toFixed(2).replace('.', ',');
    grid.append(h('div', { class: 'card', style: pk.active ? '' : 'opacity:.6' },
      h('div', { class: 'row' },
        h('div', { class: 'sp' },
          h('div', { style: 'font-size:24px;font-weight:900;letter-spacing:-.5px' }, '🪙 ' + fmt(pk.coins) + ' koin'),
          h('div', { class: 'dim' }, 'Rp ' + perCoin + ' per koin · urutan ' + pk.sortOrder)),
        h('div', { style: 'text-align:right' },
          pk.badge ? h('span', { class: 'pill amber' }, pk.badge) : null,
          pk.active ? null : h('div', { style: 'margin-top:4px' }, h('span', { class: 'pill red' }, 'Nonaktif')))),
      h('dl', { class: 'kv', style: 'margin-top:10px' },
        h('dt', {}, 'Harga Rupiah'), h('dd', {}, 'Rp ' + fmt(pk.priceIdr)),
        h('dt', {}, 'Harga USD'), h('dd', {}, '$' + (pk.priceUsdCents / 100).toFixed(2)),
        h('dt', {}, 'ID produk Google Play'), h('dd', {}, h('code', {}, 'coins_' + pk.coins))),
      h('div', { class: 'row wrap', style: 'margin-top:12px;gap:6px' },
        h('button', { class: 'btn sm', onclick: async () => {
          const r = await formModal({ title: 'Ubah paket', fields: fields(pk) });
          if (r && await act(() => patch('/api/admin/packages/' + pk.id, body(r)), 'Paket diperbarui')) render();
        } }, 'Ubah'),
        h('button', { class: 'btn sm', onclick: async () => {
          if (await act(() => patch('/api/admin/packages/' + pk.id, { active: !pk.active }), pk.active ? 'Paket disembunyikan' : 'Paket ditampilkan')) render();
        } }, pk.active ? 'Sembunyikan' : 'Tampilkan'),
        h('button', { class: 'btn sm bad', onclick: async () => {
          if (await confirmModal('Hapus paket', fmt(pk.coins) + ' koin akan dihapus dari daftar.', 'Hapus')
            && await act(() => api('DELETE', '/api/admin/packages/' + pk.id), 'Paket dihapus')) render();
        } }, 'Hapus'))));
  }
  root.append(grid);
  return root;
}

// ----- Tugas mingguan host (target pendapatan diamond, hadiah koin) -----
async function pageWeeklyTasks() {
  const [list, settings] = await Promise.all([get('/api/admin/host-tasks'), get('/api/admin/settings')]);
  const root = h('div', {}, ...pageHead('Tugas host', 'Tugas yang tampil di menu Tugas harian app host. Hadiah semuanya berupa DIAMOND (bisa ditarik jadi uang), jadi atur dengan hati-hati. Pemula: sekali seumur akun. Harian: reset 00:00 WIB. Mingguan: reset Senin 00:00 WIB.'));

  // --- Tugas pemula & harian: nilai hadiah dari Pengaturan ---
  const numInput = (v0) => h('input', { type: 'number', min: 0, value: String(v0 ?? 0) });
  const beginner = [['task_reward_moment', 'Sapa: posting 1 momen berfoto & lolos review'], ['task_reward_photos', 'Tampilkan dirimu: tambah 3 foto & lolos review']];
  const daily = [['task_reward_checkin', 'Check-in harian'], ['task_reward_like', 'Sukai pengguna (hadiah sekali per hari)']];
  const inputs = {};
  const row = ([k, label]) => {
    inputs[k] = numInput(settings[k]);
    return h('label', { class: 'f' }, h('span', {}, label + ' (diamond)'), inputs[k]);
  };
  inputs.task_like_target = numInput(settings.task_like_target);
  root.append(h('form', { class: 'card', style: 'max-width:620px;margin-bottom:18px', onsubmit: async (e) => {
    e.preventDefault();
    const body = {};
    for (const [k, el] of Object.entries(inputs)) body[k] = Math.trunc(Number(el.value) || 0);
    if (await act(() => patch('/api/admin/settings', body), 'Hadiah tugas disimpan')) render();
  } },
    h('b', {}, 'Tugas pemula (sekali)'),
    ...beginner.map(row),
    h('b', { style: 'display:block;margin-top:14px' }, 'Tugas harian'),
    ...daily.map(row),
    h('label', { class: 'f' }, h('span', {}, 'Target sukai per hari (jumlah pengguna)'), inputs.task_like_target),
    h('button', { class: 'btn pri', type: 'submit', style: 'margin-top:10px' }, 'Simpan')));

  root.append(h('h3', { style: 'margin:6px 0 4px' }, 'Tugas tambahan (harian & mingguan)'));
  root.append(h('p', { class: 'dim', style: 'margin-bottom:10px' }, 'Tambahkan tugas harian atau mingguan dengan syarat: pendapatan diamond (chat, gift, media privat; bonus gaji/tugas tidak dihitung), menit siaran live, atau momen berfoto yang lolos review. Progres dihitung sejak awal hari (00:00 WIB) atau awal minggu (Senin 00:00 WIB), klaim sekali per periode.'));
  const METRIC = { earnings: ['Pendapatan diamond (chat + gift + media)', 'diamond'], live_minutes: ['Menit siaran live', 'menit'], moments: ['Momen berfoto yang lolos review', 'momen'] };
  const fields = (t) => [
    { name: 'title', label: 'Judul tugas', value: t ? t.title : '', hint: 'Mis. Live 30 menit hari ini' },
    { name: 'period', label: 'Jenis tugas', type: 'select', value: t ? t.period : 'daily', options: [{ value: 'daily', label: 'Harian (reset 00:00 WIB)' }, { value: 'weekly', label: 'Mingguan (reset Senin 00:00 WIB)' }] },
    { name: 'metric', label: 'Syarat', type: 'select', value: t ? t.metric : 'live_minutes', options: Object.entries(METRIC).map(([k, v0]) => ({ value: k, label: v0[0] })) },
    { name: 'target', label: 'Target (sesuai syarat: diamond / menit / momen)', type: 'number', value: t ? t.target : 30 },
    { name: 'rewardDiamond', label: 'Hadiah (diamond)', type: 'number', value: t ? t.rewardDiamond : 50, hint: 'Diamond masuk ke saldo diamond host saat diklaim. Diamond bisa ditarik jadi uang, atur hati-hati.' },
    { name: 'sortOrder', label: 'Urutan', type: 'number', value: t ? t.sortOrder : list.length + 1, hint: 'Angka kecil tampil lebih dulu' },
    { name: 'active', label: 'Aktif (tampil di app host)', type: 'checkbox', value: t ? t.active : true },
  ];
  const body = (r) => ({ title: (r.title || '').trim(), period: r.period, metric: r.metric, target: Math.trunc(r.target || 0), rewardDiamond: Math.trunc(r.rewardDiamond || 0), sortOrder: r.sortOrder ?? 0, active: r.active });
  root.append(h('div', { class: 'row', style: 'margin-bottom:14px' }, h('button', { class: 'btn pri', onclick: async () => {
    const r = await formModal({ title: 'Tugas mingguan baru', fields: fields(null), submit: 'Buat' });
    if (r && await act(() => post('/api/admin/host-tasks', body(r)), 'Tugas dibuat')) render();
  } }, '+ Tugas harian / mingguan')));
  if (!list.length) root.append(empty('Belum ada tugas mingguan'));
  const grid = h('div', { class: 'grid g2' });
  for (const t of list) {
    grid.append(h('div', { class: 'card', style: t.active ? '' : 'opacity:.6' },
      h('div', { class: 'row' },
        h('div', { class: 'sp' }, h('b', {}, t.title), h('div', { class: 'dim' }, (t.period === 'daily' ? 'Harian' : 'Mingguan') + ' · urutan ' + t.sortOrder)),
        t.active ? null : h('span', { class: 'pill red' }, 'Nonaktif')),
      h('dl', { class: 'kv', style: 'margin-top:10px' },
        h('dt', {}, 'Syarat'), h('dd', {}, (METRIC[t.metric] || METRIC.earnings)[0]),
        h('dt', {}, 'Target'), h('dd', {}, fmt(t.target) + ' ' + (METRIC[t.metric] || METRIC.earnings)[1] + (t.period === 'daily' ? ' / hari' : ' / minggu')),
        h('dt', {}, 'Hadiah'), h('dd', {}, '💎 ' + fmt(t.rewardDiamond) + ' diamond')),
      h('div', { class: 'row wrap', style: 'margin-top:12px;gap:6px' },
        h('button', { class: 'btn sm', onclick: async () => {
          const r = await formModal({ title: 'Ubah tugas mingguan', fields: fields(t) });
          if (r && await act(() => patch('/api/admin/host-tasks/' + t.id, body(r)), 'Tugas diperbarui')) render();
        } }, 'Ubah'),
        h('button', { class: 'btn sm', onclick: async () => {
          if (await act(() => patch('/api/admin/host-tasks/' + t.id, { active: !t.active }), t.active ? 'Tugas disembunyikan' : 'Tugas ditampilkan')) render();
        } }, t.active ? 'Sembunyikan' : 'Tampilkan'),
        h('button', { class: 'btn sm bad', onclick: async () => {
          if (await confirmModal('Hapus tugas', t.title + ' akan dihapus beserta riwayat klaimnya.', 'Hapus')
            && await act(() => api('DELETE', '/api/admin/host-tasks/' + t.id), 'Tugas dihapus')) render();
        } }, 'Hapus'))));
  }
  root.append(grid);
  return root;
}

// ----- Promo top up 3 hari (banner di layar Top up) -----
async function pagePromo() {
  const list = await get('/api/admin/topup-promos');
  const root = h('div', {}, ...pageHead('Promo top up 3 hari', 'Banner promo di layar Top up: pengguna membayar sekali, koin diklaim per hari (hari 1 langsung, hari 2 dan 3 mulai tanggal berikutnya, WIB). Satu pengguna hanya bisa membeli satu kali. Yang tampil di app hanya promo AKTIF dengan nomor terkecil. Pembayaran lewat Midtrans, jadi kunci Midtrans harus sudah diisi.'));
  const fields = (t) => [
    { name: 'title', label: 'Judul', value: t ? t.title : 'Promo 3 hari' },
    { name: 'priceIdr', label: 'Harga bayar (Rupiah)', type: 'number', value: t ? t.priceIdr : 180000 },
    { name: 'originalPriceIdr', label: 'Harga coret (Rupiah)', type: 'number', value: t ? t.originalPriceIdr : 360000, hint: 'Hanya tampilan harga asli yang dicoret. 0 = tanpa harga coret.' },
    { name: 'day1', label: 'Koin hari 1', type: 'number', value: t ? t.days[0] : 90000 },
    { name: 'day2', label: 'Koin hari 2', type: 'number', value: t ? t.days[1] : 38000 },
    { name: 'day3', label: 'Koin hari 3', type: 'number', value: t ? t.days[2] : 52000 },
    { name: 'active', label: 'Aktif (tampil di app)', type: 'checkbox', value: t ? t.active : true },
  ];
  const body = (r) => ({ title: (r.title || '').trim(), priceIdr: Math.trunc(r.priceIdr || 0), originalPriceIdr: Math.trunc(r.originalPriceIdr || 0), days: [Math.trunc(r.day1 || 0), Math.trunc(r.day2 || 0), Math.trunc(r.day3 || 0)], active: r.active });
  root.append(h('div', { class: 'row', style: 'margin-bottom:14px' }, h('button', { class: 'btn pri', onclick: async () => {
    const r = await formModal({ title: 'Promo baru', fields: fields(null), submit: 'Buat' });
    if (r && await act(() => post('/api/admin/topup-promos', body(r)), 'Promo dibuat')) render();
  } }, '+ Promo baru')));
  if (!list.length) root.append(empty('Belum ada promo'));
  const grid = h('div', { class: 'grid g2' });
  for (const t of list) {
    const total = t.days.reduce((a, b) => a + b, 0);
    grid.append(h('div', { class: 'card', style: t.active ? '' : 'opacity:.6' },
      h('div', { class: 'row' }, h('div', { class: 'sp' }, h('b', {}, t.title)), t.active ? null : h('span', { class: 'pill red' }, 'Nonaktif')),
      h('dl', { class: 'kv', style: 'margin-top:10px' },
        h('dt', {}, 'Harga bayar'), h('dd', {}, 'Rp ' + fmt(t.priceIdr) + (t.originalPriceIdr ? ' (coret Rp ' + fmt(t.originalPriceIdr) + ')' : '')),
        h('dt', {}, 'Koin per hari'), h('dd', {}, t.days.map((d) => fmt(d)).join(' / ')),
        h('dt', {}, 'Total koin'), h('dd', {}, '🪙 ' + fmt(total) + ' · Rp ' + (t.priceIdr / Math.max(1, total)).toFixed(2).replace('.', ',') + ' per koin')),
      h('div', { class: 'row wrap', style: 'margin-top:12px;gap:6px' },
        h('button', { class: 'btn sm', onclick: async () => {
          const r = await formModal({ title: 'Ubah promo', fields: fields(t) });
          if (r && await act(() => patch('/api/admin/topup-promos/' + t.id, body(r)), 'Promo diperbarui')) render();
        } }, 'Ubah'),
        h('button', { class: 'btn sm', onclick: async () => {
          if (await act(() => patch('/api/admin/topup-promos/' + t.id, { active: !t.active }), t.active ? 'Promo dinonaktifkan' : 'Promo diaktifkan')) render();
        } }, t.active ? 'Nonaktifkan' : 'Aktifkan'))));
  }
  root.append(grid);
  return root;
}

// ----- Efek masuk VIP (video MP4 transparan per tingkat VIP) -----
async function pageVipFx() {
  const list = await get('/api/admin/vip-effects');
  const root = h('div', {}, pageHead('Efek masuk VIP', 'Video yang diputar di room live saat pengguna VIP 1-5 masuk. Kosong = memakai papan nama bawaan. Gunakan video berlatar hitam (mode transparan) atau video bermask; maksimal 15 MB.'));
  const fields = (cur) => [
    { name: 'video', label: 'Video MP4', type: 'file', accept: 'video/mp4', maxMB: 15, preview: 'video', current: cur && cur.url, hint: 'Disarankan portrait (mis. 720x1280), H.264, durasi 2–5 detik. Diputar penuh lalu memudar.' },
    { name: 'layout', label: 'Video bermask (alpha dikemas)', type: 'select', value: '', options: [{ value: '', label: 'Bukan — video biasa berlatar hitam' }, { value: 'half', label: 'Warna kiri, mask hitam-putih kanan (50/50)' }, { value: 'half-r', label: 'Mask hitam-putih kiri, warna kanan (50/50)' }, { value: 'vap', label: 'Warna 2/3 kiri, mask kecil di kanan atas (VAP)' }], hint: 'Pilih bila videomu dibuat dengan mask. Server mengubahnya jadi berlatar hitam bersih. Perlu ffmpeg.' },
    { name: 'blend', label: 'Latar hitam dijadikan transparan', type: 'checkbox', value: cur ? cur.blend : true },
  ];
  const grid = h('div', { class: 'grid g2' });
  list.forEach((fx, i) => {
    const vip = i + 1;
    const card = h('div', { class: 'card' }, h('b', {}, 'VIP ' + vip));
    if (fx) card.append(h('video', { src: fx.url, controls: true, muted: true, loop: true, style: 'width:100%;max-height:260px;background:#000;border-radius:10px;margin-top:10px' }));
    else card.append(h('div', { class: 'dim', style: 'margin:10px 0' }, 'Belum ada — memakai papan nama bawaan.'));
    card.append(h('div', { class: 'row wrap', style: 'margin-top:12px;gap:6px' },
      h('button', { class: 'btn sm pri', onclick: async () => {
        const r = await formModal({ title: 'Efek masuk VIP ' + vip, fields: fields(fx), submit: 'Simpan' });
        if (!r || !r.video) return;
        if (await act(async () => {
          const up = await xhrUpload('/api/admin/upload-video' + (r.layout ? '?layout=' + r.layout : ''), r.video, () => {});
          await put('/api/admin/vip-effects/' + vip, { url: up.url, blend: r.layout ? true : !!r.blend });
        }, 'Efek VIP ' + vip + ' disimpan')) render();
      } }, fx ? 'Ganti video' : 'Unggah video'),
      fx ? h('button', { class: 'btn sm bad', onclick: async () => {
        if (await confirmModal('Hapus efek', 'Efek masuk VIP ' + vip + ' dihapus; kembali ke papan nama bawaan.', 'Hapus')
          && await act(() => put('/api/admin/vip-effects/' + vip, { url: '' }), 'Efek dihapus')) render();
      } }, 'Hapus') : null));
    grid.append(card);
  });
  root.append(grid);
  return root;
}

// ----- Gift -----
function giftIcon(g) {
  return h('div', { class: 'gift-ic' }, g.imageUrl ? h('img', { src: g.imageUrl, alt: '' }) : (g.icon || '🎁'));
}

async function pageGifts() {
  const [list, lk, jp] = await Promise.all([get('/api/admin/gifts'), isOwner ? get('/api/admin/lucky') : null, isOwner ? get('/api/admin/jackpot') : null]);
  const root = h('div', {}, pageHead('Gift', 'Kelola gift yang bisa dikirim pengguna. Gift kategori "mewah" tampil dengan animasi layar penuh.'));
  if (isOwner) root.append(luckyCard(lk), jackpotCard(jp)); // kolam jackpot & Lucky = uang, hanya Owner

  const fields = (g) => [
    { name: 'name', label: 'Nama', value: g && g.name },
    { name: 'price', label: 'Harga (koin)', type: 'number', value: g ? g.price : '' },
    { name: 'icon', label: 'Ikon emoji', value: g ? g.icon : '🎁', hint: 'Dipakai jika tidak ada gambar' },
    { name: 'category', label: 'Kategori', type: 'select', value: g ? (g.jackpot ? 'lucky' : g.category) : 'normal', options: [{ value: 'normal', label: 'Populer' }, { value: 'luxury', label: 'Mewah (animasi layar penuh)' }, { value: 'lucky', label: 'Lucky (jackpot: pengirim bisa menang koin, hanya di live)' }], hint: 'Kategori Lucky punya tab sendiri di panel gift live. Tabel pengali & peluang diatur di Pengaturan.' },
    { name: 'hostMultiplier', label: 'Pengali bagian host', type: 'select', value: g ? String(g.hostMultiplier) : '1', options: [{ value: '1', label: 'x1 (normal, host 10%)' }, { value: '2', label: 'x2 (host 20%)' }, { value: '3', label: 'x3 (host 30%)' }], hint: 'Gift bertanda x2: host menerima dua kali bagian normal. Server menolak jika membuat app rugi.' },
    { name: 'sortOrder', label: 'Urutan', type: 'number', value: g ? g.sortOrder : 0, hint: 'Angka kecil tampil lebih dulu' },
    { name: 'luckyWeight', label: 'Bobot Lucky Box', type: 'number', value: g ? g.luckyWeight : 0, hint: '0 = tidak ikut Lucky Box. Peluang gift = bobot ÷ total bobot semua gift yang ikut. Gift mahal beri bobot sangat kecil (mis. 0.01). Server menolak bobot yang membuat rata-rata host melebihi batas.' },
    { name: 'image', label: 'Gambar gift (opsional)', type: 'file', maxMB: 5, preview: 'image', current: g && g.imageUrl, hint: 'PNG/WEBP transparan, maks 5 MB. Menggantikan emoji.' },
    ...(g && g.imageUrl ? [{ name: 'removeImage', label: 'Hapus gambar yang ada', type: 'checkbox', value: false }] : []),
    { name: 'video', label: 'Efek MP4 layar penuh (opsional)', type: 'file', accept: 'video/mp4', maxMB: 15, preview: 'video', current: g && g.animationUrl, hint: 'MP4 maks 15 MB, disarankan portrait (mis. 720x1280) dan H.264. Diputar sepanjang video (maksimal 30 detik) lalu memudar halus. Suara tidak diputar.' },
    ...(g && g.animationUrl ? [{ name: 'removeVideo', label: 'Hapus efek MP4 yang ada', type: 'checkbox', value: false }] : []),
    { name: 'sound', label: 'Suara gift (opsional)', type: 'file', accept: 'audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav', maxMB: 2, preview: 'audio', current: g && g.soundUrl, hint: 'MP3/M4A/AAC/OGG/WAV maks 2 MB, sebaiknya 1–4 detik. Diputar di HP penerima dan pengirim saat gift datang.' },
    ...(g && g.soundUrl ? [{ name: 'removeSound', label: 'Hapus suara yang ada', type: 'checkbox', value: false }] : []),
    { name: 'layout', label: 'Video bermask (alpha dikemas)', type: 'select', value: '', options: [{ value: '', label: 'Bukan — video biasa' }, { value: 'half', label: 'Warna kiri, mask hitam-putih kanan (sama besar, 50/50)' }, { value: 'half-r', label: 'Mask hitam-putih kiri, warna kanan (sama besar, 50/50)' }, { value: 'vap', label: 'Warna 2/3 kiri, mask kecil di kanan atas (format VAP / Baobab)' }], hint: 'Untuk video yang dibuat dengan mask. Server mengubahnya jadi video berlatar hitam yang bersih lalu otomatis memakai mode transparan. Pilihan 50/50 (kiri/kanan) dan VAP juga disimpan utuh untuk pemutar alpha di APK baru: transparan murni tanpa latar hitam (posisi warna/mask VAP dibaca otomatis dari file). Perlu ffmpeg di server. Pilih sesuai tata letak videomu.' },
    { name: 'blend', label: 'Latar video hitam → jadikan transparan', type: 'checkbox', value: g ? g.animationBlend : false },
    { name: 'autoThumb', label: 'Buat gambar gift otomatis dari video (jika gambar kosong)', type: 'checkbox', value: true },
    { name: 'vipMin', label: 'Khusus VIP', type: 'select', value: g ? String(g.vipMin || 0) : '0', options: [{ value: '0', label: 'Semua pengguna' }, { value: '1', label: 'VIP 1 ke atas' }, { value: '2', label: 'VIP 2 ke atas' }, { value: '3', label: 'VIP 3 ke atas' }, { value: '4', label: 'VIP 4 ke atas' }, { value: '5', label: 'VIP 5' }], hint: 'Gift bertanda VIP hanya bisa dikirim pengguna dengan level VIP ini atau lebih. Level VIP dihitung dari total top up.' },
    { name: 'active', label: 'Aktif (tampil di panel gift)', type: 'checkbox', value: g ? g.active : true },
  ];

  // Unggah file (dengan kemajuan) lalu simpan gift
  const save = async (g, r, ui) => {
    let imageUrl;
    if (r.image) {
      ui.progress('Mengunggah gambar…', 0);
      imageUrl = (await xhrUpload('/api/admin/upload', r.image, (p) => ui.progress('Mengunggah gambar… ' + Math.round(p * 100) + '%', p))).url;
    } else if (r.removeImage) imageUrl = '';
    let animationUrl;
    let alpha; // video dua sisi asli untuk pemutar alpha di app ('' = hapus)
    if (r.video) {
      ui.progress('Mengunggah efek MP4…', 0);
      const up = await xhrUpload('/api/admin/upload-video' + (r.layout ? '?layout=' + r.layout : ''), r.video, (p) => ui.progress('Mengunggah efek MP4… ' + Math.round(p * 100) + '%', p));
      animationUrl = up.url;
      alpha = up.alphaUrl ? { url: up.alphaUrl, layout: up.alphaLayout } : { url: '', layout: '' };
    } else if (r.removeVideo) {
      animationUrl = '';
      alpha = { url: '', layout: '' };
    }
    let soundUrl;
    if (r.sound) {
      ui.progress('Mengunggah suara…', 0);
      soundUrl = (await xhrUpload('/api/admin/upload-audio', r.sound, (p) => ui.progress('Mengunggah suara… ' + Math.round(p * 100) + '%', p))).url;
    } else if (r.removeSound) soundUrl = '';
    // Tidak ada gambar tapi ada video: ambil gambar dari video supaya daftar gift & chat tidak hanya emoji
    const hasImage = r.image || (g && g.imageUrl && !r.removeImage);
    if (r.video && r.autoThumb && !hasImage && imageUrl === undefined) {
      ui.progress('Membuat gambar dari video…', 0);
      // video dua sisi: gambar dibuat dari hasil konversi di server (bukan file asli yang berisi dua belahan)
      const thumb = await makeThumb(r.layout ? animationUrl : URL.createObjectURL(r.video), r.blend || !!r.layout);
      imageUrl = (await xhrUpload('/api/admin/upload', thumb, (p) => ui.progress('Mengunggah gambar… ' + Math.round(p * 100) + '%', p))).url;
    }
    ui.progress('Menyimpan…', 1);
    const body = { name: r.name, price: r.price, icon: r.icon || undefined, hostMultiplier: Number(r.hostMultiplier) || 1, category: r.category === 'lucky' ? 'normal' : r.category, jackpot: r.category === 'lucky', sortOrder: r.sortOrder ?? 0, luckyWeight: Number(r.luckyWeight) || 0, vipMin: Number(r.vipMin) || 0, active: r.active, animationBlend: r.blend || (!!r.layout && !!r.video) };
    if (imageUrl !== undefined) body.imageUrl = imageUrl;
    if (animationUrl !== undefined) body.animationUrl = animationUrl;
    if (alpha) {
      body.animationAlphaUrl = alpha.url;
      body.animationAlphaLayout = alpha.layout;
    }
    if (soundUrl !== undefined) body.soundUrl = soundUrl;
    return g ? patch('/api/admin/gifts/' + g.id, body) : post('/api/admin/gifts', body);
  };

  root.append(h('div', { class: 'row', style: 'margin-bottom:14px' }, h('button', { class: 'btn pri', onclick: async () => {
    const r = await formModal({ title: 'Gift baru', fields: fields(null), submit: 'Buat', onSubmit: (v, ui) => save(null, v, ui) });
    if (r) {
      toast('Gift dibuat');
      render();
    }
  } }, '+ Gift baru')));
  if (!list.length) root.append(empty('Belum ada gift'));
  const grid = h('div', { class: 'grid g2' });
  for (const g of list) {
    grid.append(h('div', { class: 'card', style: g.active ? '' : 'opacity:.6' },
      h('div', { class: 'row' },
        giftIcon(g),
        h('div', { class: 'sp' }, h('b', {}, g.name), h('div', { class: 'dim' }, fmt(g.price) + ' koin · urutan ' + g.sortOrder)),
        h('div', { style: 'text-align:right' },
          h('span', { class: 'pill ' + (g.jackpot ? 'green' : g.category === 'luxury' ? 'amber' : '') }, g.jackpot ? 'Lucky' : g.category === 'luxury' ? 'Mewah' : 'Populer'), g.hostMultiplier > 1 ? h('span', { class: 'pill green', style: 'margin-left:4px' }, 'host x' + g.hostMultiplier) : null,
          h('div', { style: 'margin-top:4px' }, g.active ? null : h('span', { class: 'pill red' }, 'Nonaktif'), g.animationUrl ? h('span', { class: 'pill purple', style: 'margin-left:4px' }, '🎬 MP4') : null, g.soundUrl ? h('span', { class: 'pill', style: 'margin-left:4px' }, '🔊') : null, g.animationUrl && !g.imageUrl ? h('span', { class: 'pill amber', style: 'margin-left:4px' }, 'tanpa gambar') : null))),
      h('div', { class: 'row wrap', style: 'margin-top:12px;gap:6px' }, h('button', { class: 'btn sm', onclick: async () => {
        const r = await formModal({ title: 'Ubah gift', fields: fields(g), onSubmit: (v, ui) => save(g, v, ui) });
        if (r) {
          toast('Gift diperbarui');
          render();
        }
      } }, 'Ubah'),
      g.animationUrl ? h('button', { class: 'btn sm', onclick: () => lightboxVideo(g.animationUrl) }, '▶ Putar efek MP4') : null,
      h('button', { class: 'btn danger sm', onclick: async () => {
        if (!(await confirmModal('Hapus gift "' + g.name + '"', 'Gift yang belum pernah dipakai dihapus permanen. Gift yang sudah punya riwayat (pernah dikirim, jadi tiket, atau ikut Lucky) tidak bisa dihapus, jadi hanya dinonaktifkan dan hilang dari panel gift.', 'Hapus'))) return;
        const r = await act(() => del('/api/admin/gifts/' + g.id));
        if (r) {
          toast(r.mode === 'deleted' ? 'Gift dihapus' : 'Gift sudah punya riwayat, jadi dinonaktifkan');
          render();
        }
      } }, 'Hapus'),
      g.animationUrl && !g.imageUrl ? h('button', { class: 'btn sm pri', onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Membuat gambar…';
        try {
          const file = await makeThumb(g.animationUrl, g.animationBlend);
          const up = await xhrUpload('/api/admin/upload', file, () => {});
          await patch('/api/admin/gifts/' + g.id, { imageUrl: up.url });
          toast('Gambar gift dibuat dari video');
          render();
        } catch (ex) {
          toast(ex.message, true);
          btn.disabled = false;
          btn.textContent = '🖼 Buat gambar dari video';
        }
      } }, '🖼 Buat gambar dari video') : null)));
  }
  root.append(grid);
  return root;
}

// ----- Akun admin (Owner) -----
async function pageAdmins() {
  const list = await get('/api/admin/admins');
  const root = h('div', {}, pageHead('Akun admin', 'Owner boleh semua menu (uang, pengaturan, akun admin). Admin biasa hanya moderasi: verifikasi, foto, momen, laporan, live, banner, status akun. Aksi tiap akun tercatat di Catatan aktivitas.'));
  root.append(h('div', { style: 'margin-bottom:12px' }, h('button', { class: 'btn pri', onclick: async () => {
    const r = await formModal({ title: 'Admin baru', submit: 'Buat', fields: [
      { name: 'username', label: 'Username', hint: 'Huruf, angka, titik, garis bawah (min 3)' },
      { name: 'displayName', label: 'Nama tampilan' },
      { name: 'password', label: 'Password (min 8 karakter)', type: 'password' },
      { name: 'level', label: 'Level', type: 'select', value: 'admin', options: [{ value: 'admin', label: 'Admin biasa (moderasi)' }, { value: 'owner', label: 'Owner (semua akses)' }] },
    ], onSubmit: (v) => post('/api/admin/admins', { username: v.username, displayName: v.displayName || v.username, password: v.password, isOwner: v.level === 'owner' }) });
    if (r) { toast('Admin dibuat'); render(); }
  } }, '+ Admin baru')));
  const grid = h('div', { class: 'grid g2' });
  for (const a of list) {
    const self = session && session.user && Number(session.user.id) === a.id;
    grid.append(h('div', { class: 'card' },
      h('div', { class: 'row' }, h('div', { class: 'sp' }, h('b', {}, a.displayName), h('div', { class: 'dim' }, '@' + a.username + ' · ID ' + a.id + (self ? ' · (kamu)' : ''))),
        h('span', { class: 'pill ' + (a.isOwner ? 'amber' : '') }, a.isOwner ? 'Owner' : 'Admin'), a.status === 'suspended' ? h('span', { class: 'pill red' }, 'Nonaktif') : null),
      h('div', { class: 'dim', style: 'margin-top:6px' }, 'Login terakhir: ' + (a.lastLoginAt ? ago(a.lastLoginAt) : '-')),
      self ? null : h('div', { class: 'row wrap', style: 'margin-top:10px;gap:6px' },
        h('button', { class: 'btn sm', onclick: async () => {
          if (await confirmModal(a.isOwner ? 'Jadikan Admin biasa' : 'Jadikan Owner', a.displayName + (a.isOwner ? ' kehilangan akses uang & pengaturan.' : ' mendapat akses penuh termasuk uang & pengaturan.'), 'Ya')
            && await act(() => patch('/api/admin/admins/' + a.id, { isOwner: !a.isOwner }), 'Level diubah')) render();
        } }, a.isOwner ? 'Jadi Admin biasa' : 'Jadi Owner'),
        h('button', { class: 'btn sm', onclick: async () => {
          const r = await formModal({ title: 'Password baru untuk ' + a.username, submit: 'Simpan', fields: [{ name: 'password', label: 'Password baru (min 8 karakter)', type: 'password' }], onSubmit: (v) => patch('/api/admin/admins/' + a.id, { password: v.password }) });
          if (r) toast('Password diganti, sesi lamanya keluar');
        } }, '🔑 Ganti password'),
        h('button', { class: 'btn sm ' + (a.status === 'suspended' ? 'ok' : 'bad'), onclick: async () => {
          const to = a.status === 'suspended' ? 'active' : 'suspended';
          if (await confirmModal(to === 'suspended' ? 'Nonaktifkan admin' : 'Aktifkan admin', a.displayName, 'Ya')
            && await act(() => patch('/api/admin/admins/' + a.id, { status: to }), 'Status diubah')) render();
        } }, a.status === 'suspended' ? 'Aktifkan' : 'Nonaktifkan'))));
  }
  root.append(grid);
  return root;
}

// ----- Catatan aktivitas admin (Owner) -----
async function pageAudit() {
  const rows = await get('/api/admin/audit');
  const root = h('div', {}, pageHead('Catatan aktivitas', '100 aksi terbaru yang mengubah data (bukan sekadar melihat). Aksi yang ditolak juga tercatat. Password dan kunci disamarkan.'));
  if (!rows.length) return [root, empty('Belum ada aktivitas')];
  const table = h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, ['Waktu', 'Admin', 'Aksi', 'Status', 'IP', 'Rincian'].map((t) => h('th', {}, t)))),
    h('tbody', {}, rows.map((r) => h('tr', {},
      h('td', {}, new Date(r.createdAt).toLocaleString('id-ID')),
      h('td', {}, '@' + r.username),
      h('td', { style: 'word-break:break-all' }, r.method + ' ' + r.path.replace('/api/admin', '')),
      h('td', {}, h('span', { class: 'pill ' + (r.status < 400 ? 'green' : 'red') }, String(r.status))),
      h('td', {}, r.ip || '-'),
      h('td', { style: 'word-break:break-all;font-size:12px' }, r.detail || '')))));
  root.append(h('div', { style: 'overflow-x:auto' }, table));
  return root;
}

// ----- APK aplikasi -----
function xhrRaw(path, file, onProgress, retry = true) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.setRequestHeader('x-apk-version', 'manual');
    if (session && session.accessToken) xhr.setRequestHeader('authorization', 'Bearer ' + session.accessToken);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onerror = () => reject(new Error('Koneksi terputus saat mengunggah'));
    xhr.onload = async () => {
      let json = null;
      try { json = JSON.parse(xhr.responseText); } catch (e) { /* bukan JSON */ }
      if (xhr.status === 401 && retry) {
        try { await get('/api/me'); return resolve(await xhrRaw(path, file, onProgress, false)); } catch (e) { return reject(e); }
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(json);
      reject(new Error(xhr.status === 413 ? 'Ditolak server (413): naikkan client_max_body_size di nginx' : (json && json.error && json.error.message) || 'Gagal mengunggah (' + xhr.status + ')'));
    };
    xhr.send(file);
  });
}

async function pageApk() {
  const { apk, deployEnabled } = await get('/api/admin/apk');
  const link = location.origin + '/amora.apk';
  const root = h('div', {}, pageHead('APK aplikasi', 'APK terbaru yang diunduh pengguna lewat tautan tetap di bawah. Build GitHub dari main mengunggah otomatis; unggahan manual di sini menggantikan APK yang ada.'));
  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  root.append(
    h('div', { class: 'card' },
      h('div', { class: 'row', style: 'justify-content:space-between;gap:8px' }, h('b', {}, 'Tautan unduh'), h('button', { class: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(link); toast('Tautan disalin'); } catch (e) { toast(link); } } }, 'Salin')),
      h('p', {}, h('a', { href: link, target: '_blank' }, link))),
    h('div', { class: 'card' },
      h('b', {}, 'APK saat ini'),
      apk
        ? h('p', {}, `${mb(apk.size)} · ${new Date(apk.uploadedAt).toLocaleString('id-ID')} · sumber: ${apk.source === 'ci' ? 'build otomatis' : 'unggah manual'}${apk.version ? ' · ' + apk.version : ''}`, h('br'), h('span', { class: 'muted' }, 'SHA-256: ' + apk.sha256))
        : h('p', { class: 'muted' }, 'Belum ada APK.'),
      h('p', { class: 'muted' }, 'Unggah otomatis dari GitHub: ' + (deployEnabled ? 'aktif' : 'mati (isi APK_DEPLOY_TOKEN di .env server)'))),
    (() => {
      const input = h('input', { type: 'file', accept: '.apk,application/vnd.android.package-archive' });
      const status = h('p', { class: 'muted' }, 'Maks 300 MB.');
      const btn = h('button', { class: 'btn primary', onclick: async () => {
        const f = input.files[0];
        if (!f) return toast('Pilih berkas APK', true);
        if (!confirm('Ganti APK yang diunduh pengguna dengan ' + f.name + '?')) return;
        btn.disabled = true;
        try {
          await xhrRaw('/api/admin/apk', f, (p) => { status.textContent = 'Mengunggah… ' + Math.round(p * 100) + '%'; });
          toast('APK diperbarui');
          render();
        } catch (e) { toast(e.message, true); status.textContent = 'Gagal.'; btn.disabled = false; }
      } }, 'Unggah APK');
      return h('div', { class: 'card' }, h('b', {}, 'Unggah manual'), h('p', {}, input), status, btn);
    })()
  );
  return root;
}

// ----- Banner beranda -----
const LINK_LABEL = { none: 'Tanpa tautan', whatsapp: 'WhatsApp', route: 'Halaman app', url: 'Tautan web' };

async function pageBanners() {
  const list = await get('/api/admin/banners');
  const root = h('div', {}, pageHead('Banner beranda', 'Banner tampil di bagian atas Beranda app pengguna dan berganti otomatis tiap beberapa detik. Ukuran gambar yang disarankan 1200 x 360 px (10:3), maks 5 MB.'));

  const fields = (b) => [
    { name: 'image', label: b ? 'Ganti gambar (opsional)' : 'Gambar banner', type: 'file', maxMB: 5, preview: 'image', current: b && b.imageUrl, hint: 'JPG/PNG/WEBP, 1200 x 360 px (rasio 10:3).' },
    { name: 'title', label: 'Judul (catatan untuk admin)', value: b ? b.title : '' },
    { name: 'linkType', label: 'Saat banner diketuk', type: 'select', value: b ? b.linkType : 'none', options: Object.entries(LINK_LABEL).map(([value, label]) => ({ value, label })) },
    { name: 'linkValue', label: 'Tujuan', value: b ? b.linkValue : '', hint: 'WhatsApp: nomor, mis. 081310731314. Halaman app: /topup, /vip, atau /rankings. Tautan web: harus diawali https://. Kosongkan bila tanpa tautan.' },
    { name: 'sortOrder', label: 'Urutan', type: 'number', value: b ? b.sortOrder : list.length + 1, hint: 'Angka kecil tampil lebih dulu' },
    { name: 'active', label: 'Aktif (tampil di app)', type: 'checkbox', value: b ? b.active : true },
  ];

  const save = async (b, r, ui) => {
    if (!b && !r.image) throw new Error('Pilih gambar banner');
    let imageUrl;
    if (r.image) {
      ui.progress('Mengunggah gambar…', 0);
      imageUrl = (await xhrUpload('/api/admin/upload', r.image, (p) => ui.progress('Mengunggah gambar… ' + Math.round(p * 100) + '%', p))).url;
    }
    ui.progress('Menyimpan…', 1);
    const body = { title: r.title || '', linkType: r.linkType, linkValue: r.linkType === 'none' ? '' : r.linkValue || '', sortOrder: r.sortOrder ?? 0, active: r.active };
    if (imageUrl) body.imageUrl = imageUrl;
    return b ? patch('/api/admin/banners/' + b.id, body) : post('/api/admin/banners', body);
  };

  root.append(h('div', { class: 'row', style: 'margin-bottom:14px' }, h('button', { class: 'btn pri', onclick: async () => {
    const r = await formModal({ title: 'Banner baru', fields: fields(null), submit: 'Tambah', onSubmit: (v, ui) => save(null, v, ui) });
    if (r) {
      toast('Banner ditambahkan');
      render();
    }
  } }, '+ Banner baru')));
  if (!list.length) root.append(empty('Belum ada banner. Beranda app tidak menampilkan banner.'));
  const grid = h('div', { class: 'grid g2' });
  for (const b of list) {
    grid.append(h('div', { class: 'card', style: b.active ? '' : 'opacity:.6' },
      h('img', { src: b.imageUrl, alt: '', style: 'width:100%;border-radius:10px;display:block;aspect-ratio:10/3;object-fit:cover;background:#eee' }),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('div', { class: 'sp' }, h('b', {}, b.title || '(tanpa judul)'), h('div', { class: 'dim' }, LINK_LABEL[b.linkType] + (b.linkValue ? ' · ' + b.linkValue : '') + ' · urutan ' + b.sortOrder)),
        b.active ? h('span', { class: 'pill green' }, 'Aktif') : h('span', { class: 'pill red' }, 'Nonaktif')),
      h('div', { class: 'row wrap', style: 'margin-top:10px;gap:6px' },
        h('button', { class: 'btn sm', onclick: async () => {
          const r = await formModal({ title: 'Ubah banner', fields: fields(b), onSubmit: (v, ui) => save(b, v, ui) });
          if (r) {
            toast('Banner diperbarui');
            render();
          }
        } }, 'Ubah'),
        h('button', { class: 'btn sm', onclick: async () => {
          await patch('/api/admin/banners/' + b.id, { active: !b.active });
          toast(b.active ? 'Banner dinonaktifkan' : 'Banner diaktifkan');
          render();
        } }, b.active ? 'Nonaktifkan' : 'Aktifkan'),
        h('button', { class: 'btn sm bad', onclick: async () => {
          if (!confirm('Hapus banner ini? Banner hilang dari Beranda app pengguna.')) return;
          await del('/api/admin/banners/' + b.id);
          toast('Banner dihapus');
          render();
        } }, 'Hapus'))));
  }
  root.append(grid);
  return root;
}

// Ringkasan Lucky Box: peluang tiap gift dan rata-rata bagian host terhadap harga kotak
function luckyCard(lk) {
  const color = { ok: 'green', warn: 'amber', blocked: 'red', empty: '' }[lk.status];
  const label = { ok: 'Aman', warn: 'Hati-hati', blocked: 'Ditutup (terlalu besar)', empty: 'Belum ada gift ikut' }[lk.status];
  const rows = lk.gifts.map((g) => h('div', { class: 'row', style: 'gap:8px;font-size:13px' }, giftIcon(g), h('span', { class: 'sp' }, g.name + ' · ' + fmt(g.price) + ' koin'), h('b', {}, (g.chance * 100).toFixed(2) + '%'), h('span', { class: 'dim' }, 'host ' + fmt(g.hostDiamonds) + '💎')));
  return h('div', { class: 'card', style: 'margin-bottom:14px' },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, '🎁 Lucky Box'), h('span', { class: 'pill ' + color }, label)),
    h('div', { class: 'dim', style: 'margin:6px 0' }, 'Harga kotak ' + fmt(lk.price) + ' koin · ' + (lk.dailyLimit > 0 ? 'batas ' + fmt(lk.dailyLimit) + ' bukaan/hari/pengguna' : 'tanpa batas harian') + ' · rata-rata nilai gift ' + fmt(lk.expectedValue) + ' koin · rata-rata host ' + lk.expectedHost + '💎 = ' + lk.hostPercent + '% dari harga kotak (peringatan > ' + lk.warnPercent + '%, ditutup > ' + lk.maxPercent + '%). Atur bobot di tombol Ubah tiap gift; harga & batas di Pengaturan.'),
    h('div', { style: 'display:grid;gap:6px' }, ...(rows.length ? rows : [h('div', { class: 'dim' }, 'Isi bobot lebih dari 0 pada minimal satu gift.')])));
}

// Kartu kolam hadiah Lucky Gift: saldo, total masuk/keluar, modal awal (di Pengaturan → Lucky Gift)
function poolCard(ps, rerender) {
  const amount = h('input', { type: 'number', placeholder: 'Jumlah koin (minus = kurangi)', style: 'width:220px' });
  return h('div', { class: 'card', style: 'max-width:520px;margin-bottom:14px' },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, '🏦 Kolam hadiah Lucky Gift'), h('span', { class: 'pill ' + (ps.enabled ? 'green' : '') }, ps.enabled ? 'Aktif' : 'Mati')),
    h('div', { class: 'dim', style: 'margin:6px 0' }, 'Saldo ' + fmt(ps.balance) + ' koin · masuk total ' + fmt(ps.inTotal) + ' · keluar total ' + fmt(ps.outTotal) + ' · modal awal ' + fmt(ps.seedTotal) + ' · ' + ps.percent + '% kiriman masuk kolam' + (ps.hot > 0 ? ' · wangi mulai ' + fmt(ps.hot) + ' koin (peluang ' + ps.boost + '%)' : '')),
    h('div', { class: 'row', style: 'gap:8px' }, amount, h('button', { class: 'btn sm', onclick: async () => {
      if (await act(() => post('/api/admin/jackpot/pool', { amount: Number(amount.value) }), 'Saldo kolam diubah')) rerender();
    } }, 'Tambah / kurangi saldo')),
    ps.roomMode ? h('div', { style: 'margin-top:8px' },
      h('b', {}, 'Room live dengan kolam sendiri (' + ps.rooms.length + ')'),
      ps.rooms.length ? ps.rooms.map((r) => h('div', { class: 'dim', style: 'padding:2px 0' }, r.host + ' · saldo ' + fmt(r.balance) + ' · masuk ' + fmt(r.inTotal) + ' · keluar ' + fmt(r.outTotal) + (r.seedTotal ? ' · modal ' + fmt(r.seedTotal) : '')))
        : h('div', { class: 'dim' }, 'Belum ada room dengan gift Lucky.')) : null,
    h('div', { class: 'dim', style: 'margin-top:6px' }, 'Modal awal adalah koin hadiah, bukan uang tunai. Isi supaya penonton awal tidak selalu kosong.'));
}

// Ringkasan Lucky Gift (jackpot): RTP per harga, peluang menang, bagian host kasus terburuk
function jackpotCard(jp) {
  const color = { ok: 'green', warn: 'amber', blocked: 'red', empty: '' }[jp.status];
  const label = { ok: 'Aman', warn: 'Hati-hati', blocked: 'Ditutup', empty: 'Belum ada gift Lucky' }[jp.status];
  const card = h('div', { class: 'card', style: 'margin-bottom:14px' },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, '🍀 Lucky Gift (jackpot)'), h('span', { class: 'pill ' + color }, label)),
    h('div', { class: 'dim', style: 'margin:6px 0' }, 'RTP ' + jp.rtp + '% (maks ' + jp.rtpMax + '%) · peluang menang ' + jp.hitChance + '% per undian · host ' + jp.hostShare + '% dari harga · bagian host kasus terburuk ' + jp.worstHost + '% (maks ' + jp.worstMax + '%) · kemenangan maks ' + fmt(jp.maxWin) + ' koin/undian · jaminan menang tiap ' + (jp.pity || 'nonaktif') + ' undian kosong. Tabel & angka diubah di Pengaturan.'),
    h('div', { class: 'dim', style: 'margin-bottom:6px' }, 'Tabel: ' + jp.table.map((t) => 'x' + t.mult + ' ' + t.chance + '%').join(' · ')),
    h('div', { class: 'dim' }, 'RTP per harga (setelah batas kemenangan): ' + jp.prices.map((p) => fmt(p.price) + ' → ' + p.rtp + '%' + (p.maxMult != null && p.maxMult < 500 ? ' (maks x' + p.maxMult + ')' : '')).join(' · ')));
  if (jp.bigToday) {
    const b = jp.bigToday;
    card.append(h('div', { class: 'dim', style: 'margin-top:8px' }, '🎯 Jatah menang besar hari ini: ' + b.claimed + ' dari ' + b.total + ' sudah keluar · total dibayar ' + fmt(b.paid) + ' koin.'));
  }
  const ps = jp.poolState;
  if (ps) {
    card.append(h('div', { class: 'dim', style: 'margin-top:8px' }, '🏦 Kolam hadiah: ' + (ps.enabled ? 'aktif' : 'mati') + ' · saldo ' + fmt(ps.balance) + ' koin. Atur saldo dan aktifkan di Pengaturan → Lucky Gift.'));
  }
  card.append(h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn sm', onclick: async () => {
    if (await act(() => post('/api/admin/jackpot/seed', {}), 'Gift Lucky dibuat (harga 50, 100, 200, 300, 500, 1000)')) render();
  } }, 'Buat 6 gift Lucky bawaan')));
  return card;
}

// ----- Pengaturan -----
const SETTING_GROUPS = {
  keuangan: { title: 'Keuangan & bagi hasil', keys: ['gift_host_share', 'host_share', 'sub_agency_rate', 'chat_price_min', 'chat_price_max', 'wa_threshold_min', 'wa_threshold_max', 'mystery_target_min', 'mystery_target_max', 'reply_window_hours', 'coin_price_idr', 'first_topup_bonus_percent', 'first_topup_bonus_max', 'infra_agora_rp_per_min', 'infra_avg_viewers', 'infra_server_rp_month'] },
  penarikan: { title: 'Kurs & biaya penarikan', keys: ['withdraw_diamonds_per_usd', 'withdraw_usd_idr', 'withdraw_min_diamonds', 'withdraw_fee_percent', 'withdraw_usdt_fee_usd'] },
  level: { title: 'Level, VIP & check-in', keys: ['level_thresholds', 'checkin_rewards', 'host_level_thresholds', 'vip_thresholds', 'free_cards_per_day', 'vip_media_per_day', 'free_card_host_diamonds'] },
  host: { title: 'Host & Beranda', keys: ['host_media_price_max', 'host_media_per_day', 'host_video_max_seconds', 'salary_require_live', 'top_host_count', 'host_hot_count', 'host_hot_min_views', 'host_new_days', 'task_reward_moment', 'task_reward_photos', 'task_reward_checkin', 'task_reward_like', 'task_like_target'] },
  tugas: { title: 'Tugas pengguna', keys: ['utask_reward_avatar', 'utask_reward_match', 'utask_reward_follow', 'utask_reward_topup', 'utask_reward_vip', 'utask_reward_beginner_all', 'utask_reward_checkin', 'utask_reward_match_day', 'utask_reward_chat', 'utask_reward_gift', 'utask_reward_momlike', 'utask_reward_daily_all'] },
  rank: { title: 'Peringkat mingguan', keys: ['weekly_rank_enabled', 'weekly_rank_senders_1', 'weekly_rank_senders_2', 'weekly_rank_senders_3', 'weekly_rank_hosts_1', 'weekly_rank_hosts_2', 'weekly_rank_hosts_3', 'weekly_rank_min_senders', 'weekly_rank_min_hosts'] },
  undangan: { title: 'Undangan & bonus', keys: ['referral_reward_referee', 'referral_reward_referrer', 'referral_min_topup', 'referral_max_rewards', 'referral_redeem_days'] },
  live: { title: 'Aturan live', keys: ['live_max_minutes', 'presence_check_minutes', 'snapshot_keep_days', 'live_note_minutes', 'live_notify_max', 'live_notify_cooldown_min', 'ticket_min_price', 'ticket_max_price', 'announce_gift_min', 'announce_lucky_min', 'lucky_ticker_min', 'lucky_chat_min', 'beauty_gpupixel', 'livekit_auto', 'live_bots'] },
  slots: { title: 'Game Slot 77', keys: ['slots_enabled', 'slots_max_win', 'slots_win_notify_min'] },
  candy: { title: 'Game Sweet Candy', keys: ['candy_enabled', 'candy_max_win', 'candy_win_notify_min'] },
  gem: { title: 'Game Lucky Gem', keys: ['gem_enabled', 'gem_max_win', 'gem_win_notify_min'] },
  luck: { title: 'Game Luck 77', keys: ['luck_enabled', 'luck_bet_seconds', 'luck_max_bet_round', 'luck_max_exposure', 'luck_win_notify_min'] },
  patti: { title: 'Game Teen Patti', keys: ['patti_enabled', 'patti_bet_seconds', 'patti_max_bet_round', 'patti_max_exposure', 'patti_win_notify_min'] },
  luckday: { title: 'Hari wangi / hari bau game', basic: [], keys: ['game_luck_enabled', 'game_luck_days', 'game_luck_good_rtp', 'game_luck_good_rolls', 'game_luck_good_max_profit', 'game_luck_bad_rtp', 'game_luck_bad_chance'] },
  game: { title: 'Game Taman', keys: ['game_min_level', 'park_enabled', 'park_bet_seconds', 'park_max_bet_round', 'park_max_exposure', 'park_win_notify_min', 'park_max_slots'] },
  situs: { title: 'Situs & unduhan', keys: ['app_download_url'] },
  pk: { title: 'Battle PK', keys: ['pk_enabled', 'pk_minutes', 'pk_invite_seconds', 'pk_reward_hours', 'pk_user_daily_limit'] },
  luckybox: { title: 'Lucky Box', keys: ['lucky_box_price', 'lucky_daily_limit', 'lucky_warn_percent', 'lucky_max_percent'] },
  // basic = yang tampil langsung; sisanya di 'Pengaturan lanjutan' (tertutup)
  lucky: { title: 'Lucky Gift', basic: [], keys: ['jackpot_host_share', 'jackpot_table', 'jackpot_max_win', 'jackpot_pity', 'jackpot_rtp_max', 'jackpot_worst_max', 'jackpot_daily_spend_limit', 'jackpot_luck_enabled', 'jackpot_luck_good', 'jackpot_luck_bad', 'jackpot_big_enabled', 'jackpot_big_mult', 'jackpot_big_daily', 'jackpot_big_per_user', 'jackpot_big_min_price', 'jackpot_big_price_ref', 'jackpot_big_max_win', 'jackpot_pool_enabled', 'jackpot_pool_percent', 'jackpot_pool_hot', 'jackpot_pool_boost', 'jackpot_room_enabled', 'jackpot_room_global_share', 'jackpot_room_seed', 'jackpot_room_seed_daily', 'jackpot_room_new_minutes', 'jackpot_room_new_boost', 'jackpot_room_hot'] },
};

/** Satu halaman pengaturan per kelompok (menu terpisah di sidebar). */
async function settingsGroup(gk) {
  const grp = SETTING_GROUPS[gk];
  const [s, margin, jpState] = await Promise.all([get('/api/admin/settings'), gk === 'keuangan' || gk === 'penarikan' || gk === 'luckybox' ? get('/api/admin/margin') : null, gk === 'lucky' ? get('/api/admin/jackpot') : null]);
  const root = h('div', {}, pageHead('Pengaturan: ' + grp.title, 'Berlaku langsung untuk semua pengguna.'));
  if (margin) root.append(marginCard(margin));
  if (jpState && jpState.poolState && jpState.poolState.enabled) root.append(poolCard(jpState.poolState, render));
  if (gk === 'luckday') {
    // Mode simpel game (Lucky Gem, Slot 77, Sweet Candy): satu pilihan mengatur hari wangi/bau dan batas menang
    const GMODES = [
      { k: 'wangi', icon: '🌸', label: 'Wangi', desc: '4 hari wangi/minggu, sering menang. Menang maks 300.000/putaran.',
        v: { game_luck_days: 4, game_luck_good_rtp: 1.2, game_luck_good_rolls: 2, game_luck_good_max_profit: 200000, game_luck_bad_rtp: 0.7, game_luck_bad_chance: 0.4 }, max: 300000 },
      { k: 'normal', icon: '🙂', label: 'Normal', desc: '3 hari wangi/minggu, seimbang. Menang maks 200.000/putaran.',
        v: { game_luck_days: 3, game_luck_good_rtp: 1, game_luck_good_rolls: 1, game_luck_good_max_profit: 100000, game_luck_bad_rtp: 0.6, game_luck_bad_chance: 0.5 }, max: 200000 },
      { k: 'bau', icon: '😐', label: 'Bau', desc: '2 hari wangi/minggu, jarang menang. Menang maks 100.000/putaran.',
        v: { game_luck_days: 2, game_luck_good_rtp: 0.9, game_luck_good_rolls: 1, game_luck_good_max_profit: 50000, game_luck_bad_rtp: 0.5, game_luck_bad_chance: 0.7 }, max: 100000 },
      { k: 'sangatbau', icon: '💀', label: 'Sangat bau', desc: '1 hari wangi/minggu, sangat jarang menang. Menang maks 50.000/putaran.',
        v: { game_luck_days: 1, game_luck_good_rtp: 0.8, game_luck_good_rolls: 1, game_luck_good_max_profit: 20000, game_luck_bad_rtp: 0.3, game_luck_bad_chance: 0.85 }, max: 50000 },
    ];
    const gcur = GMODES.find((m) => Number(s.game_luck_enabled) === 1 && Number(s.gem_max_win) === m.max && Object.entries(m.v).every(([k, v]) => Math.abs(Number(s[k]) - v) < 1e-9));
    root.append(h('div', { class: 'card', style: 'max-width:520px;margin-bottom:14px' },
      h('b', {}, 'Mode game (Lucky Gem, Slot 77, Sweet Candy)'),
      h('div', { class: 'dim', style: 'margin:6px 0 10px' }, gcur ? 'Sekarang: ' + gcur.icon + ' ' + gcur.label : 'Sekarang: pengaturan manual (lihat Pengaturan lanjutan)'),
      h('div', { class: 'grid', style: 'grid-template-columns:1fr 1fr;gap:8px' }, GMODES.map((m) =>
        h('button', { class: 'btn' + (gcur && gcur.k === m.k ? ' pri' : ''), style: 'flex-direction:column;align-items:flex-start;height:auto;padding:10px;text-align:left;white-space:normal', onclick: async () => {
          if (!(await confirmModal('Mode game ' + m.label, m.desc + ' Berlaku untuk Lucky Gem, Slot 77 dan Sweet Candy.', 'Terapkan'))) return;
          const body = { game_luck_enabled: 1, ...m.v, gem_max_win: m.max, slots_max_win: m.max, candy_max_win: m.max };
          if (await act(() => patch('/api/admin/settings', body), 'Mode game ' + m.label + ' diterapkan')) render();
        } }, h('b', {}, m.icon + ' ' + m.label), h('small', { class: gcur && gcur.k === m.k ? '' : 'dim' }, m.desc))))));
  }
  if (gk === 'lucky') {
    // Mode simpel: satu pilihan mengatur semua angka Lucky Gift (tetap lewat pengaman RTP server)
    const COMMON = {
      jackpot_luck_enabled: 0, jackpot_max_win: 50000, jackpot_pool_enabled: 1, jackpot_pool_hot: 0, jackpot_pool_boost: 100,
      jackpot_room_new_minutes: 0, jackpot_room_new_boost: 100, jackpot_room_hot: 0, jackpot_big_daily: 0,
    };
    const MODES = [
      { k: 'wangi', icon: '🌸', label: 'Wangi', desc: 'Sering menang. Kembali ke pengguna maks 75%.', table: '2:12.72, 3:4.24, 5:2.12, 10:0.848, 50:0.212, 100:0.0424, 500:0.0051', pool: 75 },
      { k: 'normal', icon: '🙂', label: 'Normal', desc: 'Seimbang. Kembali maks 65%.', table: '2:11.04, 3:3.68, 5:1.84, 10:0.736, 50:0.184, 100:0.0368, 500:0.0044', pool: 65 },
      { k: 'bau', icon: '😐', label: 'Bau', desc: 'Jarang menang. Kembali maks 50%.', table: '2:8.52, 3:2.84, 5:1.42, 10:0.568, 50:0.142, 100:0.0284, 500:0.0034', pool: 50 },
      { k: 'sangatbau', icon: '💀', label: 'Sangat bau', desc: 'Sangat jarang menang. Kembali maks 35%.', table: '2:6, 3:2, 5:1, 10:0.4, 50:0.1, 100:0.02, 500:0.0024', pool: 35 },
    ];
    const curTable = (s.jackpot_table || []).map((p) => p.join(':')).join(', ');
    const cur = MODES.find((m) => m.table === curTable && Number(s.jackpot_pool_percent) === m.pool);
    root.append(h('div', { class: 'card', style: 'max-width:520px;margin-bottom:14px' },
      h('b', {}, 'Mode Lucky Gift'),
      h('div', { class: 'dim', style: 'margin:6px 0 10px' }, cur ? 'Sekarang: ' + cur.icon + ' ' + cur.label : 'Sekarang: pengaturan manual (lihat Pengaturan lanjutan)'),
      h('div', { class: 'grid', style: 'grid-template-columns:1fr 1fr;gap:8px' }, MODES.map((m) =>
        h('button', { class: 'btn' + (cur && cur.k === m.k ? ' pri' : ''), style: 'flex-direction:column;align-items:flex-start;height:auto;padding:10px;text-align:left;white-space:normal', onclick: async () => {
          if (!(await confirmModal('Mode ' + m.label, m.desc + ' Kemenangan per undian maks 50.000 koin, menang besar harian mati.', 'Terapkan'))) return;
          if (await act(() => patch('/api/admin/settings', { ...COMMON, jackpot_table: m.table, jackpot_pool_percent: m.pool }), 'Mode ' + m.label + ' diterapkan')) render();
        } }, h('b', {}, m.icon + ' ' + m.label), h('small', { class: cur && cur.k === m.k ? '' : 'dim' }, m.desc))))));
  }
  const allDefs = [
    { k: 'gift_host_share', label: 'Bagian host dari gift (%)', hint: 'Host menerima persen ini dari harga gift (gift bertanda x2 = dua kalinya, diatur di halaman Gift). 10 = harga 1 juta koin → 100 ribu koin ke host.', conv: (v) => v * 100, back: (v) => v / 100, min: 0, max: 100 },
    { k: 'host_share', label: 'Bagian host dari pesan chat (%)', hint: 'Host menerima persen ini dari tiap koin pesan berbayar. Komisi agency (per agency) dibayar dari bagian app, bukan dari host.', conv: (v) => v * 100, back: (v) => v / 100, min: 0, max: 100 },
    { k: 'chat_price_min', label: 'Harga pesan minimum (koin)', min: 0 },
    { k: 'chat_price_max', label: 'Harga pesan maksimum (koin)', min: 0 },
    { k: 'wa_threshold_min', label: 'Syarat total gift untuk buka WA — minimum (koin)', min: 0 },
    { k: 'wa_threshold_max', label: 'Syarat total gift untuk buka WA — maksimum (koin)', min: 0 },
    { k: 'mystery_target_min', label: 'Host Misteri: target koin minimum', hint: 'Batas terkecil target buka wajah yang boleh diisi host. Bawaan 10.000.', min: 1 },
    { k: 'mystery_target_max', label: 'Host Misteri: target koin maksimum', hint: 'Batas terbesar target buka wajah yang boleh diisi host. Bawaan 10.000.000.', min: 1 },
    { k: 'reply_window_hours', label: 'Batas balas sebelum koin dikembalikan (jam)', min: 1 },
    { k: 'coin_price_idr', label: 'Harga jual 1 koin (Rupiah)', hint: 'Dipakai untuk menghitung harga otomatis paket koin. Tidak mengubah paket yang sudah ada.', min: 0.01 },
    { k: 'withdraw_diamonds_per_usd', label: 'Penarikan: diamond per 1 USD', hint: 'Makin besar angkanya, makin kecil nilai 1 diamond (Rp 17.000 ÷ angka ini). Awal 6.667 = Rp 2,55 per diamond. Server menolak nilai yang membuat app rugi.', min: 1 },
    { k: 'withdraw_usd_idr', label: 'Penarikan: Rupiah per 1 USD (host Indonesia)', hint: 'Host Indonesia dibayar Rupiah memakai kurs ini; host negara lain dibayar USDT.', min: 1000 },
    { k: 'level_thresholds', list: true, label: 'Batas level (total top up, koin)', hint: '11 angka dipisah koma untuk Level 0 sampai 10 (Level 0 = 0). Level naik dari TOTAL top up koin.' },
    { k: 'checkin_rewards', list: true, label: 'Hadiah check-in harian (hari 1 sampai 7)', hint: '7 hadiah dipisah koma. coins:10 = 10 koin; cards:5 = 5 pesan gratis (host dibayar app); frame:1:3 = bingkai avatar model 1 selama 3 hari. Semua dibiayai app, jadi buat kecil. Lewat satu hari: mulai lagi dari hari 1.' },
    { k: 'host_level_thresholds', list: true, label: 'Batas level host (penghasilan 7 hari terakhir, diamond)', hint: '11 angka dipisah koma untuk Level 0 sampai 10. Level host dihitung dari total penghasilan diamond 7 hari terakhir (bergulir, bisa naik dan turun).' },
    { k: 'vip_thresholds', list: true, label: 'Batas VIP (total top up, koin)', hint: '5 angka dipisah koma untuk VIP 1 sampai 5. VIP bisa kirim foto/video dan memakai kartu pesan gratis.' },
    { k: 'free_cards_per_day', label: 'Kartu pesan gratis per hari (VIP)', hint: 'Pengguna VIP mengirim pesan ke host berbayar tanpa dipotong koin sebanyak ini per hari.', min: 0, max: 100 },
    { k: 'vip_media_per_day', label: 'Foto/video VIP per hari', hint: 'Batas kiriman foto + video di chat per pengguna VIP per hari.', min: 0, max: 1000 },
    { k: 'host_media_price_max', label: 'Foto/video privat host: harga buka maksimum (koin)', hint: 'Host menentukan harga buka tiap foto/video privat, tidak boleh melebihi ini.', min: 0 },
    { k: 'host_media_per_day', label: 'Foto/video privat host: batas kirim per hari', min: 0, max: 1000 },
    { k: 'host_video_max_seconds', label: 'Video privat: panjang maksimum (detik)', hint: '300 = 5 menit.', min: 10, max: 3600 },
    { k: 'free_card_host_diamonds', label: 'Diamond host per pesan gratis', hint: 'Dibayar oleh app (bukan pengguna). Awal 5 diamond.', min: 0, max: 1000 },
    { k: 'task_reward_moment', label: 'Tugas host: hadiah posting momen (diamond)', hint: 'Tugas pemula, sekali. Diamond host bisa ditarik jadi uang, jadi atur dengan hati-hati.', min: 0, max: 10000 },
    { k: 'task_reward_photos', label: 'Tugas host: hadiah 3 foto album (diamond)', hint: 'Tugas pemula, sekali.', min: 0, max: 10000 },
    { k: 'task_reward_checkin', label: 'Tugas host: hadiah check-in harian (diamond)', min: 0, max: 10000 },
    { k: 'task_reward_like', label: 'Tugas host: hadiah menyukai pengguna (diamond)', hint: 'Harian: dapat jika host menyukai target pengguna dalam sehari.', min: 0, max: 10000 },
    { k: 'utask_reward_avatar', label: 'Imbalan tugas pengguna: unggah avatar (koin)', min: 0, max: 100000, hint: 'Koin gratis yang nanti dibelanjakan ke host menjadi biaya app, jadi atur kecil.' },
    { k: 'utask_reward_match', label: 'Imbalan tugas pengguna: cocokkan 3 kali (pemula) (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_follow', label: 'Imbalan tugas pengguna: ikuti 3 host (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_topup', label: 'Imbalan tugas pengguna: isi ulang pertama (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_vip', label: 'Imbalan tugas pengguna: jadi VIP (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_beginner_all', label: 'Imbalan tugas pengguna: semua tugas pemula (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_checkin', label: 'Imbalan tugas pengguna: check-in harian (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_match_day', label: 'Imbalan tugas pengguna: cocokkan 10 kali per hari (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_chat', label: 'Imbalan tugas pengguna: chat 3 teman baru per hari (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_gift', label: 'Imbalan tugas pengguna: berikan 1 hadiah per hari (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_momlike', label: 'Imbalan tugas pengguna: sukai 3 momen per hari (koin)', min: 0, max: 100000 },
    { k: 'utask_reward_daily_all', label: 'Imbalan tugas pengguna: semua tugas harian (koin)', min: 0, max: 100000 },
    { k: 'salary_require_live', label: 'Gaji pokok: waktu dihitung dari siaran live (1) atau online di app (0)', hint: '1 = menit harian hanya bertambah saat host sedang siaran live. 0 = cukup membuka app. Berlaku untuk semua host program gaji pokok.', min: 0, max: 1 },
    { k: 'top_host_count', label: 'Beranda: jumlah host teratas (kartu berkilau di urutan atas)', hint: 'Host dengan penghasilan diamond 7 hari terbesar tampil paling atas dengan label TOP HOST dan bingkai berkilau. 0 = dimatikan.', min: 0, max: 10 },
    { k: 'live_max_minutes', label: 'Live: batas durasi sekali siaran (menit)', hint: 'Siaran diputus otomatis saat durasinya mencapai batas ini. Host boleh langsung mulai siaran baru. 0 = tanpa batas. Bawaan 120 menit.', min: 0, max: 1440 },
    { k: 'host_hot_count', label: 'Beranda: jumlah host berlabel HOT', hint: 'Host dengan pengunjung profil (orang berbeda) terbanyak dalam 24 jam terakhir mendapat label HOT di kartunya. 0 = label HOT dimatikan. Bawaan 6.', min: 0, max: 30 },
    { k: 'host_hot_min_views', label: 'Beranda: minimal pengunjung untuk label HOT', hint: 'Host baru berlabel HOT bila dilihat sedikitnya sebanyak ini dalam 24 jam, supaya label tidak muncul saat sepi. Bawaan 3.', min: 1, max: 1000 },
    { k: 'host_new_days', label: 'Beranda: lama label NEW (hari)', hint: 'Host yang bergabung dalam N hari terakhir mendapat label NEW. 0 = dimatikan. Bawaan 7 hari. Label TOP HOST selalu didahulukan, lalu HOT, lalu NEW.', min: 0, max: 90 },
    { k: 'pk_enabled', label: 'Battle PK: nyala (1) atau mati (0)', hint: 'Bila mati, host tidak bisa mengajak PK. PK yang sedang berjalan tetap selesai.', min: 0, max: 1 },
    { k: 'pk_minutes', label: 'Battle PK: durasi sekali PK (menit)', hint: 'Bawaan 5 menit. Selama PK penonton menonton dua video sekaligus, jadi biaya menit Agora kira-kira dua kali lipat.', min: 1, max: 30 },
    { k: 'pk_invite_seconds', label: 'Battle PK: waktu menjawab undangan (detik)', hint: 'Undangan hangus bila tidak dijawab. Bawaan 30 detik.', min: 10, max: 120 },
    { k: 'pk_reward_hours', label: 'Battle PK: lama bingkai avatar Juara PK (jam)', hint: 'Pemenang PK mendapat bingkai avatar "Juara PK" selama N jam. Seri atau skor 0 tidak mendapat hadiah. 0 = tanpa hadiah. Bawaan 24 jam.', min: 0, max: 720 },
    { k: 'pk_user_daily_limit', label: 'Battle PK: batas gift per pengguna per hari (koin)', hint: 'Batas koin yang bisa dikirim satu pengguna ke host yang sedang PK dalam sehari, untuk mencegah belanja berlebihan. 0 = tanpa batas.', min: 0, max: 100000000 },
    { k: 'presence_check_minutes', label: 'Live: cek kehadiran host (menit)', hint: 'Bila host sunyi dan tidak menyentuh layar selama N menit, app host mengambil foto bukti dan menanyakan "Kamu masih di sana?". Tidak dijawab dalam 30 detik, siaran diakhiri. 0 = mati. Bawaan 5 menit.', min: 0, max: 60 },
    { k: 'snapshot_keep_days', label: 'Live: lama simpan foto bukti siaran (hari)', hint: 'Foto bukti dihapus otomatis setelah N hari. Bawaan 7 hari.', min: 1, max: 90 },
    { k: 'lucky_box_price', label: 'Lucky Box: harga satu kotak (koin)', min: 1, max: 1000000 },
    { k: 'lucky_daily_limit', label: 'Lucky Box: batas bukaan per pengguna per hari', hint: '0 = tanpa batas. Reset 00:00 WIB.', min: 0, max: 100000 },
    { k: 'lucky_warn_percent', label: 'Lucky Box: peringatan jika rata-rata host melebihi (% harga kotak)', min: 1, max: 100 },
    { k: 'lucky_max_percent', label: 'Lucky Box: tolak jika rata-rata host melebihi (% harga kotak)', min: 1, max: 100 },
    { k: 'gem_enabled', label: 'Lucky Gem: nyala (1) atau mati (0)', hint: 'Slot 3x3 di ruang live untuk penonton. Taruhan 500, 10.000, 30.000, 50.000.', min: 0, max: 1 },
    { k: 'gem_max_win', label: 'Lucky Gem: kemenangan maksimal per putaran (koin)', hint: 'Pengaman: hadiah di atas angka ini dipotong. Roda Keberuntungan bisa memberi sampai 1000x (Roda Super sampai 15.000x).', min: 1000 },
    { k: 'gem_win_notify_min', label: 'Lucky Gem: kemenangan yang diumumkan (koin)', hint: 'Baris obrolan di room tempat bermain dan pil hijau di semua room. 0 = nonaktif.', min: 0 },
    { k: 'candy_enabled', label: 'Sweet Candy: nyala (1) atau mati (0)', hint: 'Slot kombo 5x4 di ruang live untuk penonton. Taruhan 100, 500, 1.000, 10.000, 30.000, 50.000. RTP sekitar 95%.', min: 0, max: 1 },
    { k: 'candy_max_win', label: 'Sweet Candy: kemenangan maksimal per ronde (koin)', hint: 'Pengaman: hadiah di atas angka ini dipotong.', min: 1000 },
    { k: 'candy_win_notify_min', label: 'Sweet Candy: kemenangan yang diumumkan (koin)', hint: 'Baris obrolan di room tempat bermain dan pil hijau di semua room. 0 = nonaktif.', min: 0 },
    { k: 'slots_enabled', label: 'Slot 77: nyala (1) atau mati (0)', hint: 'Slot 3 gulungan di ruang live untuk penonton. Taruhan 100, 500, 1.000, 10.000, 30.000, 50.000. RTP sekitar 96%.', min: 0, max: 1 },
    { k: 'slots_max_win', label: 'Slot 77: kemenangan maksimal per putaran (koin)', hint: 'Pengaman: hadiah di atas angka ini dipotong. Hadiah terbesar 70x taruhan.', min: 1000 },
    { k: 'slots_win_notify_min', label: 'Slot 77: kemenangan yang diumumkan (koin)', hint: 'Baris obrolan di room tempat bermain dan pil hijau di semua room. 0 = nonaktif.', min: 0 },
    { k: 'luck_enabled', label: 'Luck 77: nyala (1) atau mati (0)', hint: 'Roda buah di ruang live untuk penonton. Bila mati, game tidak bisa dimainkan.', min: 0, max: 1 },
    { k: 'luck_bet_seconds', label: 'Luck 77: lama taruhan per ronde (detik)', hint: 'Ditambah sekitar 10 detik untuk putar roda dan tampil hasil. Bawaan 25.', min: 10, max: 120 },
    { k: 'luck_max_bet_round', label: 'Luck 77: batas taruhan per pengguna per ronde (koin)', min: 500 },
    { k: 'luck_win_notify_min', label: 'Luck 77: kemenangan yang diumumkan (koin)', hint: 'Baris obrolan di room tempat bermain dan pil hijau di semua room. 0 = tidak diumumkan.', min: 0 },
    { k: 'luck_max_exposure', label: 'Luck 77: batas pembayaran per kotak per ronde (koin)', hint: 'Taruhan ditolak bila total yang harus dibayar di satu kotak melewati angka ini.', min: 10000 },
    { k: 'patti_enabled', label: 'Teen Patti: nyala (1) atau mati (0)', hint: '3 tangan kartu di ruang live untuk penonton. Bila mati, game tidak bisa dimainkan.', min: 0, max: 1 },
    { k: 'patti_bet_seconds', label: 'Teen Patti: lama taruhan per ronde (detik)', hint: 'Ditambah sekitar 10 detik untuk bagi kartu dan tampil hasil. Bawaan 25.', min: 10, max: 120 },
    { k: 'patti_max_bet_round', label: 'Teen Patti: batas taruhan per pengguna per ronde (koin)', min: 500 },
    { k: 'patti_win_notify_min', label: 'Teen Patti: kemenangan yang diumumkan (koin)', hint: 'Baris obrolan di room tempat bermain dan pil hijau di semua room. 0 = tidak diumumkan.', min: 0 },
    { k: 'patti_max_exposure', label: 'Teen Patti: batas pembayaran per tangan per ronde (koin)', hint: 'Taruhan ditolak bila total yang harus dibayar di satu tangan melewati angka ini.', min: 10000 },
    { k: 'game_min_level', label: 'Semua game: level minimal penonton', hint: 'Ikon game di room live muncul mulai level ini, dan semua game bisa dimainkan mulai level ini. Bawaan 2. Level dihitung dari total top up.', min: 0, max: 10 },
    { k: 'park_enabled', label: 'Game Taman: nyala (1) atau mati (0)', hint: 'Roda 8 slot di ruang live untuk penonton. Bila mati, tombol game tidak muncul.', min: 0, max: 1 },
    { k: 'park_bet_seconds', label: 'Game Taman: lama taruhan per ronde (detik)', hint: 'Ditambah sekitar 10 detik untuk putar roda dan tampil hasil. Bawaan 25.', min: 10, max: 120 },
    { k: 'park_max_bet_round', label: 'Game Taman: batas taruhan per pengguna per ronde (koin)', min: 500 },
    { k: 'game_luck_enabled', label: 'Hari wangi/bau: nyala (1) atau mati (0)', hint: 'Berlaku untuk Lucky Gem, Slot 77 dan Sweet Candy. Tiap pemain dapat beberapa hari wangi acak per minggu (beda tiap orang, tidak bisa ditebak); hari lainnya hari bau. Kemenangan tetap muncul di dalam permainan.', min: 0, max: 1 },
    { k: 'game_luck_days', label: 'Jumlah hari wangi per minggu', hint: 'Bawaan 3 (sisanya 4 hari bau). Hari dipilih acak per pemain tiap minggu (Senin–Minggu, WIB).', min: 0, max: 7 },
    { k: 'game_luck_good_rtp', label: 'Hari wangi: kemenangan dibantu sampai (% dari taruhan hari itu)', conv: (v) => Math.round(v * 100), back: (v) => v / 100, hint: 'Bawaan 120%. Selama kemenangan hari itu di bawah angka ini, putaran zonk diberi kesempatan ulang.', min: 0, max: 300 },
    { k: 'game_luck_good_rolls', label: 'Hari wangi: kesempatan ulang per putaran zonk', hint: 'Bawaan 2. Makin besar, makin sering menang di hari wangi.', min: 0, max: 5 },
    { k: 'game_luck_good_max_profit', label: 'Hari wangi: untung bersih maksimal pemain per hari (koin)', hint: 'Bawaan 300.000. Setelah pemain untung sebanyak ini hari itu, game kembali normal.', min: 0 },
    { k: 'game_luck_bad_rtp', label: 'Hari bau: kemenangan ditekan bila di atas (% dari taruhan hari itu)', conv: (v) => Math.round(v * 100), back: (v) => v / 100, hint: 'Bawaan 50%.', min: 0, max: 200 },
    { k: 'game_luck_bad_chance', label: 'Hari bau: peluang putaran menang diundi ulang (%)', conv: (v) => Math.round(v * 100), back: (v) => v / 100, hint: 'Bawaan 60%. Makin besar, makin jarang menang di hari bau.', min: 0, max: 100 },
    { k: 'park_max_slots', label: 'Game Taman: maksimal gambar yang boleh dipasang per ronde', hint: 'Dari 8 gambar, pemain hanya boleh bertaruh di sebanyak ini per ronde. Bawaan 6.', min: 1, max: 8 },
    { k: 'park_win_notify_min', label: 'Game Taman: kemenangan yang diumumkan (koin)', hint: 'Kemenangan sebesar ini atau lebih tampil sebagai baris obrolan (hanya di room tempat pemain bermain) dan pil hijau (di semua room live). 0 = nonaktif.', min: 0 },
    { k: 'park_max_exposure', label: 'Game Taman: batas pembayaran per slot per ronde (koin)', hint: 'Taruhan ditolak bila total kemenangan yang harus dibayar di satu slot melebihi angka ini. Pengaman supaya app tidak rugi besar.', min: 10000 },
    { k: 'announce_gift_min', label: 'Pengumuman global: gift bernilai minimal (koin)', hint: 'Gift live sebesar ini atau lebih muncul sebagai pil berjalan di SEMUA ruang live. 0 = nonaktif.', min: 0 },
    { k: 'weekly_rank_enabled', label: 'Hadiah peringkat mingguan: aktif (1) atau mati (0)', hint: 'Setiap Senin pagi (WIB), 3 pengirim gift terbesar dan 3 host berpenghasilan terbesar minggu lalu mendapat hadiah otomatis.', min: 0, max: 1 },
    { k: 'weekly_rank_senders_1', text: true, label: 'Hadiah pengirim gift peringkat 1', hint: 'Daftar dipisah koma: coins:N (koin), cards:N (kartu pesan gratis), frame:MODEL(1-2):HARI (bingkai avatar). Contoh: frame:1:7, cards:5' },
    { k: 'weekly_rank_senders_2', text: true, label: 'Hadiah pengirim gift peringkat 2' },
    { k: 'weekly_rank_senders_3', text: true, label: 'Hadiah pengirim gift peringkat 3' },
    { k: 'weekly_rank_hosts_1', text: true, label: 'Hadiah host peringkat 1', hint: 'Untuk host: diamonds:N. Contoh: diamonds:1000' },
    { k: 'weekly_rank_hosts_2', text: true, label: 'Hadiah host peringkat 2' },
    { k: 'weekly_rank_hosts_3', text: true, label: 'Hadiah host peringkat 3' },
    { k: 'weekly_rank_min_senders', label: 'Hadiah peringkat: skor minimal pengirim gift (koin dibelanjakan)', hint: 'Di bawah angka ini tidak mendapat hadiah, walau peringkat 1. 0 = siapa saja.', min: 0 },
    { k: 'weekly_rank_min_hosts', label: 'Hadiah peringkat: skor minimal host (diamond)', min: 0 },
    { k: 'referral_reward_referee', label: 'Kode undangan: koin sambutan untuk teman baru', hint: 'Diberikan langsung saat teman baru memasukkan kode undangan. 0 = tidak ada.', min: 0 },
    { k: 'referral_reward_referrer', label: 'Kode undangan: koin hadiah untuk pengundang', hint: 'Dibayar saat teman yang diundang top up pertama (lewat admin). 0 = tidak ada.', min: 0 },
    { k: 'referral_min_topup', label: 'Kode undangan: minimal top up pertama teman (koin)', hint: 'Top up pertama yang lebih kecil dari ini tidak memberi hadiah ke pengundang (mencegah akun palsu).', min: 0 },
    { k: 'referral_max_rewards', label: 'Kode undangan: maksimal hadiah per pengundang', min: 0 },
    { k: 'referral_redeem_days', label: 'Kode undangan: batas hari memakai kode setelah mendaftar', min: 0, max: 365 },
    { k: 'first_topup_bonus_percent', label: 'Bonus top up pertama (%)', hint: 'Saat admin mengirim koin ke pengguna yang BELUM PERNAH top up, koin bonus ditambahkan otomatis sebesar persen ini dari jumlah top up. 0 = nonaktif. Bonus tidak menambah total top up (level/VIP).', min: 0, max: 200 },
    { k: 'first_topup_bonus_max', label: 'Bonus top up pertama: maksimal (koin)', min: 0 },
    { k: 'ticket_min_price', label: 'Room tiket: harga tiket minimal (koin)', hint: 'Host mengunci room dengan satu gift sebagai tiket. Gift tiket harus punya harga dalam rentang ini.', min: 1 },
    { k: 'ticket_max_price', label: 'Room tiket: harga tiket maksimal (koin)', min: 1 },
    { k: 'live_note_minutes', label: 'Pengumuman host di layar live: hilang otomatis (menit)', hint: 'Pil pengumuman host (mis. "Ke toilet sebentar") di kanan atas layar live hilang sendiri setelah waktu ini. 0 = tetap sampai host menghapusnya.', min: 0, max: 1440 },
    { k: 'live_notify_max', label: 'Notifikasi live ke pengikut: maksimal penerima per siaran', hint: 'Saat host mulai live, pengikutnya diberi notifikasi (dalam app dan push). 0 = nonaktif.', min: 0 },
    { k: 'live_notify_cooldown_min', label: 'Notifikasi live ke pengikut: jeda per host (menit)', hint: 'Host yang live lagi dalam jeda ini tidak mengirim notifikasi lagi (mencegah spam saat siaran putus-nyambung).', min: 0, max: 1440 },
    { k: 'lucky_ticker_min', label: 'Layar live: tampilkan kemenangan Lucky kecil minimal (koin)', hint: 'Kemenangan di bawah batas obrolan tapi sebesar ini atau lebih tampil sebagai pil kecil sementara (hilang sendiri, tidak masuk obrolan) di layar host dan penonton. 0 = semua kemenangan.', min: 0 },
    { k: 'app_download_url', text: true, label: 'Tautan unduh Amora (Play Store atau APK)', hint: 'Dipakai tombol "Unduh Amora" di halaman share live dan halaman depan. Harus diawali https://. Kosong = tombol menuju bagian Unduh di halaman depan.' },
    { k: 'livekit_auto', label: 'LiveKit otomatis: 1 = semua host APK baru, 0 = hanya host uji', hint: '1 = setiap host yang memakai APK dengan LiveKit siaran lewat server LiveKit sendiri (APK lama tetap Agora). 0 = hanya host di LIVEKIT_TEST_HOSTS. Berlaku untuk siaran berikutnya, tanpa restart. Penonton dengan APK lama tidak bisa melihat video siaran LiveKit dan diminta memperbarui aplikasi.', min: 0, max: 1 },
    { k: 'live_bots', label: 'Penonton bot per room live (0 = mati)', hint: 'Jumlah penonton bot yang ditampilkan di tiap room live (jumlah penonton, daftar penonton, profil mini). Bot hanya tampilan: tidak chat, tidak kirim gift, tidak memengaruhi pendapatan atau statistik. Room terkunci (tiket) tidak diberi bot.', min: 0, max: 50 },
    { k: 'beauty_gpupixel', label: 'Mesin Beauty host: 0 = Agora, 1 = Nosmai', hint: '0 = Agora: host memakai Kecantikan bawaan Agora (sederhana, ringan). 1 = Nosmai: menu Kecantikan memakai Nosmai dengan saklar aktif/nonaktif, tab Perawatan Kulit, Bentuk Wajah, dan Filter. Nosmai butuh APK yang memuat kunci lisensi dan paket Growth; HP yang tidak mendukung otomatis kembali ke Agora. Bila siaran atau gift mewah terasa lag di HP host, set 0 tanpa build ulang.', min: 0, max: 1 },
    { k: 'lucky_chat_min', label: 'Obrolan live: tampilkan kemenangan Lucky minimal (koin)', hint: 'Kemenangan di bawah angka ini tidak ditampilkan sebagai baris di obrolan (pengirim tetap melihat ringkasan pribadinya). 0 = tampilkan semua.', min: 0 },
    { k: 'announce_lucky_min', label: 'Pengumuman global: menang Lucky minimal (koin)', hint: 'Kemenangan Lucky sebesar ini atau lebih diumumkan ke semua ruang live. 0 = nonaktif.', min: 0 },
    { k: 'sub_agency_rate', label: 'Sub-agency: bagian agency pengundang (% dari komisi sub-agency)', hint: 'Agency yang mengundang agency lain menerima persen ini dari setiap komisi sub-agency. Dipotong dari komisi sub-agency, jadi host dan app tidak berkurang. Bawaan 2: komisi sub-agency 100 diamond → pengundang 2, sub-agency 98.', conv: (v) => v * 100, back: (v) => v / 100, min: 0, max: 50 },
    { k: 'jackpot_host_share', label: 'Lucky Gift: bagian host dari harga gift (%)', hint: 'Host selalu menerima persen ini dari harga gift Lucky (bawaan 1, supaya kemenangan besar pengirim yang diputar ulang ke gift Lucky tidak menggelembungkan penghasilan host). 1 = gift 1000 koin → 10 diamond; dibulatkan ke bawah per kiriman.', conv: (v) => v * 100, back: (v) => v / 100, min: 0, max: 100 },
    { k: 'jackpot_table', list: true, table: true, label: 'Lucky Gift: tabel pengali dan peluang', hint: 'Format pengali:peluang% dipisah koma, mis. 2:12, 3:4, 5:2. Pengirim menang koin = harga gift × pengali. Jumlah peluang maks 100%. Server menolak tabel yang membuat RTP / bagian host kasus terburuk melewati batas.' },
    { k: 'jackpot_max_win', label: 'Batas kemenangan per undian (koin)', hint: 'Kemenangan satu undian dipotong sampai batas ini. 0 = tanpa batas.', min: 0 },
    { k: 'jackpot_pity', label: 'Lucky Gift: jaminan menang setelah N undian kosong', hint: 'Setelah N undian kosong berturut-turut, undian berikutnya pasti menang pengali terkecil. 0 = nonaktif.', min: 0, max: 100000 },
    { k: 'jackpot_rtp_max', label: 'Lucky Gift: RTP maksimal yang diizinkan (%)', hint: 'RTP = rata-rata koin kembali ke pengirim. Tabel dengan RTP di atas ini ditolak.', min: 1, max: 99 },
    { k: 'jackpot_worst_max', label: 'Lucky Gift: batas bagian host kasus terburuk (%)', hint: 'Bagian host ÷ (1 − RTP): total bagian host bila semua kemenangan diputar ulang jadi gift. Di atas batas ini ditolak.', min: 1, max: 100 },
    { k: 'jackpot_pool_enabled', label: 'Kolam hadiah Lucky Gift (1 = aktif, 0 = mati)', hint: 'Aktif: kemenangan dibayar dari kolam yang diisi tiap kiriman, jadi total hadiah tidak pernah melebihi yang masuk. Kolam sepi = menang kecil atau kosong, kolam penuh = peluang naik. Isi modal awal kolam di halaman Gift.', min: 0, max: 1 },
    { k: 'jackpot_pool_percent', label: 'Kolam: persen kiriman yang masuk kolam (%)', hint: 'Ini batas RTP sebenarnya (hadiah rata-rata tidak bisa melebihi persen ini). 85 = penonton paling banyak mendapat kembali 85%. Harus tidak melebihi "RTP maksimal".', min: 1, max: 99 },
    { k: 'jackpot_pool_hot', label: 'Kolam: saldo untuk "wangi" (koin)', hint: 'Saat saldo kolam sudah sebesar ini, semua peluang menang dikali pengali di bawah. 0 = tanpa efek wangi.', min: 0 },
    { k: 'jackpot_luck_enabled', label: 'Lucky Gift hari wangi/bau: nyala (1) atau mati (0)', hint: 'Hari wangi pemain sama dengan game slot (jumlahnya diatur di menu Hari wangi / hari bau game). Di hari wangi peluang menang Lucky Gift naik, di hari bau turun.', min: 0, max: 1 },
    { k: 'jackpot_luck_good', label: 'Peluang menang hari wangi (%)', hint: 'Bawaan 140 = peluang 1,4 kali lipat. Rata-rata seminggu ikut dicek batas RTP maksimal; bila lewat, pengaturan ditolak.', min: 0, max: 1000 },
    { k: 'jackpot_luck_bad', label: 'Peluang menang hari bau (%)', hint: 'Bawaan 70 = peluang tinggal 0,7 kali. Dengan 3 hari wangi: (3 x 140 + 4 x 70) / 7 = 100%, jadi rata-rata seminggu sama seperti tabel.', min: 0, max: 1000 },
    { k: 'jackpot_big_enabled', label: 'Menang besar harian: nyala (1) / mati (0)', hint: 'Tiap hari server membuat jadwal di jam acak. Kiriman Lucky Gift x1 pertama setelah jam itu langsung menang dengan pengali di bawah (tidak dipotong batas kemenangan per undian).', min: 0, max: 1 },
    { k: 'jackpot_big_mult', label: 'Menang besar: pengali (x)', hint: 'Bawaan 500. Contoh gift 50 x 500 = 25.000 koin; gift 1.000 x 500 = 500.000 koin.', min: 2, max: 10000 },
    { k: 'jackpot_big_daily', label: 'Menang besar: berapa kali per hari', hint: 'Bawaan 3. Jadwal disebar acak sepanjang hari (WIB). Jatah yang tidak terambil hangus di tengah malam.', min: 0, max: 1000 },
    { k: 'jackpot_big_per_user', label: 'Menang besar: maksimal per orang per hari', hint: 'Bawaan 1 (0 = tanpa batas) supaya jatah tersebar ke banyak orang.', min: 0, max: 1000 },
    { k: 'jackpot_big_price_ref', label: 'Menang besar: harga acuan (gift mahal lebih susah)', hint: 'Bawaan 100. Peluang mengambil jatah = acuan / harga gift: gift 100 ke bawah selalu, gift 1.000 = 10%, gift 5.000 = 2%. Jatah yang gagal diambil tetap menunggu kiriman berikutnya. 0 = semua harga sama.', min: 0 },
    { k: 'jackpot_big_max_win', label: 'Menang besar: batas koin per jatah', hint: 'Bawaan 0 = tanpa batas. Contoh 100.000: gift 1.000 paling tinggi x100 (100.000 koin), gift 50 tetap x500 (25.000).', min: 0 },
    { k: 'jackpot_big_min_price', label: 'Jatah menang besar: harga gift minimal (koin)', hint: 'Bawaan 0 = semua harga gift Lucky. Isi 1000 bila hanya gift 1.000 ke atas.', min: 0 },
    { k: 'jackpot_pool_boost', label: 'Kolam: pengali peluang saat wangi (%)', hint: '150 = peluang menang 1,5 kali lipat selama saldo kolam di atas batas wangi.', min: 100, max: 1000 },
    { k: 'jackpot_room_enabled', label: 'Kolam per room (1 = aktif, 0 = kolam bersama)', hint: 'Aktif: tiap siaran punya saldo kolam sendiri. Room ramai makin wangi, room sepi makin bau, penonton bisa pindah room. Butuh "Kolam hadiah" aktif. Saldo room kembali ke kolam bersama saat siaran berakhir. Chat 1-1 tetap memakai kolam bersama.', min: 0, max: 1 },
    { k: 'jackpot_room_global_share', label: 'Kolam per room: persen isi kolam yang ke kolam bersama (%)', hint: 'Sisanya masuk ke saldo room. Kolam bersama dipakai sebagai modal awal room baru. 20 = seperlima dari isi kolam.', min: 0, max: 100 },
    { k: 'jackpot_room_seed', label: 'Kolam per room: modal awal room baru (koin)', hint: 'Diambil dari kolam bersama saat gift Lucky pertama di room. Sekali per host per hari. 0 = tanpa modal awal.', min: 0 },
    { k: 'jackpot_room_seed_daily', label: 'Kolam per room: batas total modal awal per hari (koin)', hint: 'Pengaman agar modal awal tidak terkuras oleh host palsu.', min: 0 },
    { k: 'jackpot_room_new_minutes', label: 'Kolam per room: menit pertama room baru lebih wangi', hint: '0 = tanpa efek room baru.', min: 0, max: 1440 },
    { k: 'jackpot_room_new_boost', label: 'Kolam per room: pengali peluang room baru (%)', hint: '200 = peluang menang 2 kali lipat di menit pertama siaran.', min: 100, max: 1000 },
    { k: 'jackpot_room_hot', label: 'Kolam per room: saldo room untuk "wangi" (koin)', hint: 'Saat saldo room sebesar ini, peluang dikali pengali kolam (di atas). 0 = tanpa efek.', min: 0 },
    { k: 'jackpot_daily_spend_limit', label: 'Lucky Gift: batas belanja per pengguna per hari (koin)', hint: '0 = tanpa batas. Reset 00:00 WIB.', min: 0 },
    { k: 'task_like_target', label: 'Tugas host: target pengguna yang disukai per hari', min: 1, max: 500 },
    { k: 'infra_agora_rp_per_min', label: 'Biaya Agora per orang per menit (Rp)', hint: 'Tidak dihitung bila LiveKit otomatis = 1. Dihitung untuk host dan tiap penonton. Video HD sekitar US$3,99 per 1.000 menit = sekitar Rp68 per menit. Cek angka sebenarnya di konsol Agora.', min: 0 },
    { k: 'infra_avg_viewers', label: 'Rata-rata penonton per host saat live', hint: 'Dipakai pengaman gaji pokok untuk menghitung biaya Agora. Isi 0 bila tidak ingin dihitung.', min: 0 },
    { k: 'infra_server_rp_month', label: 'Biaya server per bulan (Rp)', hint: 'EC2, S3, domain. Hanya ditampilkan di kartu margin sebagai pengingat biaya tetap.', min: 0 },
    { k: 'withdraw_min_diamonds', label: 'Penarikan: minimal diamond per pengajuan', min: 1 },
    { k: 'withdraw_fee_percent', label: 'Penarikan: biaya (%)', hint: 'Dipotong dari jumlah penarikan. 0 = tanpa biaya.', min: 0, max: 50 },
    { k: 'withdraw_usdt_fee_usd', label: 'Penarikan USDT: biaya jaringan TRC20 (USD)', hint: 'Dipotong dari tiap penarikan USDT untuk menutup biaya kirim di jaringan Tron.', min: 0, max: 50 },
  ];
  const defs = allDefs.filter((d) => grp.keys.includes(d.k));
  const inputs = {};
  const form = h('form', { class: 'card', style: 'max-width:520px', onsubmit: async (e) => {
    e.preventDefault();
    const body = {};
    for (const d of defs) {
      if (d.list || d.text) { body[d.k] = inputs[d.k].value; continue; }
      const raw = Number(inputs[d.k].value);
      if (!Number.isFinite(raw)) return toast(d.label + ' harus angka', true);
      body[d.k] = d.back ? d.back(raw) : raw;
    }
    if (await act(() => patch('/api/admin/settings', body), 'Pengaturan disimpan')) render();
  } },
    (() => {
      const field = (d) => {
      const input = d.text
        ? h('input', { type: 'text', value: s[d.k] ?? '' })
        : d.list
        ? h('input', { type: 'text', value: d.table ? (s[d.k] || []).map((p) => p.join(':')).join(', ') : (s[d.k] || []).join(', ') })
        : h('input', { type: 'number', step: 'any', min: d.min, max: d.max, value: d.conv ? d.conv(Number(s[d.k])) : s[d.k] });
      inputs[d.k] = input;
      return h('label', { class: 'f' }, h('span', {}, d.label), input, d.hint ? h('small', { class: 'hint' }, d.hint) : null);
      };
      if (!grp.basic) return defs.map(field);
      const basic = grp.basic.map((k) => defs.find((d) => d.k === k)).filter(Boolean);
      const rest = defs.filter((d) => !grp.basic.includes(d.k));
      return [
        ...basic.map(field),
        rest.length ? h('details', { style: 'margin:10px 0' }, h('summary', { style: 'cursor:pointer;font-weight:600;margin-bottom:8px' }, 'Pengaturan lanjutan (jarang diubah)'), ...rest.map(field)) : null,
      ];
    })(),
    h('button', { class: 'btn pri', type: 'submit' }, 'Simpan'));
  root.append(form);
  return root;
}

// ---------------------------------------------------------------------------
// Router & kerangka
// ---------------------------------------------------------------------------
async function pageSellers() {
  const root = h('div', {}, pageHead('Seller koin', 'Seller adalah akun user yang boleh mengirim koin ke user lain lewat menu TF Coin di app. Koin yang dikirim diambil dari STOK SELLER, terpisah dari saldo koin pribadi seller (koin game/gift tidak bisa dijual, stok tidak bisa dipakai main). Isi stok di sini. Bagi penerima, transfer seller dihitung sebagai top up (level/VIP naik).'));
  const addId = h('input', { type: 'number', min: 1, placeholder: 'User ID calon seller' });
  const listBox = h('div');
  const historyBox = h('div');
  root.append(
    h('form', { class: 'card row', style: 'max-width:520px;margin-bottom:14px;gap:8px', onsubmit: async (e) => {
      e.preventDefault();
      const id = Math.trunc(Number(addId.value));
      if (!(id > 0)) return toast('Isi User ID', true);
      if (!(await confirmModal('Tambah seller', 'Jadikan User ID ' + id + ' sebagai seller?', 'Tambah'))) return;
      if (!(await act(() => post('/api/admin/sellers', { userId: id })))) return;
      addId.value = '';
      toast('Seller ditambahkan');
      load();
    } }, h('div', { class: 'sp' }, addId), h('button', { class: 'btn pri', type: 'submit' }, 'Tambah seller')),
    listBox, historyBox);

  async function load() {
    const list = await act(() => get('/api/admin/sellers'));
    if (!list) return;
    listBox.replaceChildren(h('div', { class: 'sec' }, 'Daftar seller (' + list.length + ')'),
      list.length ? h('div', { class: 'grid g2' }, list.map(card)) : empty('Belum ada seller'));
    drawHistory();
  }

  function card(s) {
    const amount = h('input', { type: 'number', min: 1, step: 1, placeholder: 'Jumlah koin' });
    const note = h('input', { type: 'text', placeholder: 'Catatan (mis. bayar transfer BCA 13 Des)', maxlength: 200 });
    const mode = h('select', {}, h('option', { value: 'add' }, 'Tambah stok'), h('option', { value: 'sub' }, 'Kurangi stok'));
    const bal = h('b', {}, fmt(s.stock) + ' koin');
    return h('div', { class: 'card' },
      h('div', { class: 'row', style: 'margin-bottom:10px' },
        avatar(s.avatarUrl, s.displayName),
        h('div', { class: 'sp', style: 'min-width:0' }, h('b', {}, s.displayName), h('div', { class: 'dim' }, '@' + s.username + ' · ID ' + s.id + (s.status !== 'active' ? ' · ' + s.status : ''))),
        h('div', { style: 'text-align:right' }, h('div', { class: 'dim' }, 'Stok'), bal)),
      h('div', { class: 'dim', style: 'margin-bottom:10px' }, 'Sudah dikirim ' + fmt(s.sent) + ' koin dalam ' + fmt(s.count) + ' transfer'),
      h('form', { onsubmit: async (e) => {
        e.preventDefault();
        const n = Math.trunc(Number(amount.value));
        if (!(n > 0)) return toast('Isi jumlah koin lebih dari 0', true);
        const sign = mode.value === 'sub' ? -1 : 1;
        if (!(await confirmModal(sign > 0 ? 'Tambah stok' : 'Kurangi stok', (sign > 0 ? 'Tambah ' : 'Kurangi ') + fmt(n) + ' koin stok ' + s.displayName + '?', 'Ya'))) return;
        const r = await act(() => post('/api/admin/sellers/' + s.id + '/stock', { amount: sign * n, note: note.value.trim() || undefined }));
        if (!r) return;
        s.stock = r.stock;
        bal.textContent = fmt(r.stock) + ' koin';
        amount.value = '';
        note.value = '';
        toast('Stok sekarang ' + fmt(r.stock) + ' koin');
      } },
        h('div', { class: 'row', style: 'gap:8px' }, mode, amount),
        h('div', { style: 'margin-top:8px' }, note),
        h('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
          h('button', { class: 'btn pri sm', type: 'submit' }, 'Simpan stok'),
          h('button', { class: 'btn sm', type: 'button', onclick: () => drawHistory(s) }, 'Riwayat'),
          h('span', { class: 'sp' }),
          h('button', { class: 'btn sm danger', type: 'button', onclick: async () => {
            if (!(await confirmModal('Cabut seller', 'Cabut status seller ' + s.displayName + '? Sisa stok tetap tersimpan dan kembali bisa dipakai jika dijadikan seller lagi.', 'Cabut'))) return;
            if (await act(() => del('/api/admin/sellers/' + s.id))) { toast('Status seller dicabut'); load(); }
          } }, 'Cabut'))));
  }

  async function drawHistory(s) {
    const list = await act(() => get('/api/admin/seller-transfers' + (s ? '?sellerId=' + s.id : '')));
    if (!list) return;
    historyBox.replaceChildren(
      h('div', { class: 'sec' }, s ? 'Riwayat transfer ' + s.displayName : 'Transfer seller terbaru'),
      list.length
        ? h('div', { class: 'card', style: 'padding:6px 16px' }, list.map((r) =>
            h('div', { class: 'row', style: 'padding:10px 0;border-bottom:1px solid var(--border)' },
              h('div', { class: 'sp', style: 'min-width:0' },
                h('b', {}, r.seller.displayName), h('span', { class: 'dim' }, ' → '), h('b', {}, r.to.displayName), h('span', { class: 'dim' }, ' (ID ' + r.to.id + ')'),
                h('div', { class: 'dim' }, ago(r.createdAt))),
              h('b', { style: 'color:#15803d' }, fmt(r.amount)))))
        : empty('Belum ada transfer'));
  }

  await load();
  return root;
}

const pages = {
  dashboard: { title: 'Dashboard', icon: '📊', fn: pageDashboard },
  verifikasi: { title: 'Verifikasi wajah', icon: '🪪', fn: pageVerifikasi, badge: () => stats && stats.pending.verifications },
  foto: { title: 'Foto host', icon: '🖼️', fn: pagePhotos, badge: () => stats && stats.pending.photos + stats.pending.avatars },
  momen: { title: 'Momen host', icon: '📸', fn: pageMoments, badge: () => stats && stats.pending.moments },
  media: { title: 'Media privat', icon: '🔒', fn: pageMedia },
  gaji: { title: 'Gaji pokok host', icon: '🧾', fn: pageSalary },
  pengguna: { title: 'Pengguna', icon: '👥', fn: (p) => pageUsers(p, 'user') },
  daftarhost: { title: 'Host', icon: '🎤', fn: (p) => pageUsers(p, 'host') },
  riwayat: { title: 'Riwayat transaksi', icon: '📒', fn: pageHistory },
  topup: { title: 'Top up koin', icon: '💰', fn: pageTopup },
  diamond: { title: 'Transfer diamond', icon: '💎', fn: pageDiamond },
  seller: { title: 'Seller koin', icon: '🏪', fn: pageSellers },
  paket: { title: 'Paket koin', icon: '🪙', fn: pagePackages },
  promo: { title: 'Promo top up', icon: '🎉', fn: pagePromo },
  tugasmingguan: { title: 'Tugas host', icon: '🏆', fn: pageWeeklyTasks },
  penarikan: { title: 'Penarikan', icon: '💸', fn: pageWithdrawals, badge: () => stats && stats.pending.withdrawals },
  live: { title: 'Live stream', icon: '📡', fn: pageLive },
  laporan: { title: 'Laporan', icon: '🚩', fn: pageReports, badge: () => stats && stats.pending.reports },
  umpanbalik: { title: 'Umpan balik', icon: '💬', fn: pageFeedback, badge: () => stats && stats.pending.feedback },
  agency: { title: 'Agency', icon: '🏢', fn: pageAgency },
  gift: { title: 'Gift', icon: '🎁', fn: pageGifts },
  vipfx: { title: 'Efek masuk VIP', icon: '👑', fn: pageVipFx },
  banner: { title: 'Banner', icon: '🖼️', fn: pageBanners },
  apk: { title: 'APK aplikasi', icon: '📲', fn: pageApk },
  admins: { title: 'Akun admin', icon: '🛡️', fn: pageAdmins },
  audit: { title: 'Catatan aktivitas', icon: '📜', fn: pageAudit },
  set_keuangan: { title: SETTING_GROUPS.keuangan.title, icon: '💵', fn: () => settingsGroup('keuangan'), head: 'Pengaturan' },
  set_penarikan: { title: SETTING_GROUPS.penarikan.title, icon: '💱', fn: () => settingsGroup('penarikan') },
  set_level: { title: SETTING_GROUPS.level.title, icon: '🏅', fn: () => settingsGroup('level') },
  set_host: { title: SETTING_GROUPS.host.title, icon: '🎤', fn: () => settingsGroup('host') },
  set_tugas: { title: SETTING_GROUPS.tugas.title, icon: '✅', fn: () => settingsGroup('tugas') },
  set_rank: { title: SETTING_GROUPS.rank.title, icon: '🏆', fn: () => settingsGroup('rank') },
  set_undangan: { title: SETTING_GROUPS.undangan.title, icon: '🎟️', fn: () => settingsGroup('undangan') },
  set_live: { title: SETTING_GROUPS.live.title, icon: '📡', fn: () => settingsGroup('live') },
  set_situs: { title: SETTING_GROUPS.situs.title, icon: '🌐', fn: () => settingsGroup('situs') },
  set_pk: { title: SETTING_GROUPS.pk.title, icon: '⚔️', fn: () => settingsGroup('pk') },
  set_lucky: { title: SETTING_GROUPS.lucky.title, icon: '🍀', fn: () => settingsGroup('lucky') },
  set_luckybox: { title: SETTING_GROUPS.luckybox.title, icon: '🎁', fn: () => settingsGroup('luckybox') },
  set_luckday: { title: SETTING_GROUPS.luckday.title, icon: '🍀', fn: () => settingsGroup('luckday') },
  set_game: { title: SETTING_GROUPS.game.title, icon: '🌻', fn: () => settingsGroup('game') },
  set_patti: { title: SETTING_GROUPS.patti.title, icon: '🃏', fn: () => settingsGroup('patti') },
  set_luck: { title: SETTING_GROUPS.luck.title, icon: '7️⃣', fn: () => settingsGroup('luck') },
  set_gem: { title: SETTING_GROUPS.gem.title, icon: '💠', fn: () => settingsGroup('gem') },
  set_slots: { title: SETTING_GROUPS.slots.title, icon: '🎰', fn: () => settingsGroup('slots') },
  set_candy: { title: SETTING_GROUPS.candy.title, icon: '🍬', fn: () => settingsGroup('candy') },
};
// Menu khusus Owner (uang, pengaturan, akun admin); admin biasa tidak melihatnya dan servernya juga menolak
for (const k of ['riwayat', 'topup', 'diamond', 'seller', 'paket', 'promo', 'tugasmingguan', 'penarikan', 'apk', 'admins', 'audit']) if (pages[k]) pages[k].owner = true;
// Pengaturan hanya Owner, kecuali "Host & Beranda" (admin biasa boleh)
for (const k of Object.keys(pages)) if (k.startsWith('set_') && k !== 'set_host') pages[k].owner = true;
// Umpan balik ditangani admin biasa, tidak masuk ke Owner
pages.umpanbalik.staffOnly = true;


async function refreshStats() {
  stats = await get('/api/admin/stats');
  drawNav();
  return stats;
}

// Owner melihat semua menu kecuali yang khusus staf (Umpan balik); admin biasa tidak melihat menu Owner
const visibleFor = (p) => (isOwner ? !p.staffOnly : !p.owner);

function current() {
  const k = location.hash.replace('#', '').split('/')[0];
  if (k === 'pengaturan') return 'set_keuangan'; // tautan lama
  return pages[k] && visibleFor(pages[k]) ? k : 'dashboard';
}
const hashParam = () => location.hash.replace('#', '').split('/')[1] || '';

function drawNav() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  const cur = current();
  let headShown = false;
  nav.replaceChildren(...Object.entries(pages).filter(([, p]) => visibleFor(p)).flatMap(([k, p]) => {
    const b = p.badge && p.badge();
    const needHead = k.startsWith('set_') && !p.head && !headShown; // admin biasa: menu Pengaturan pertama yang terlihat
    if (p.head || needHead) headShown = true;
    return [p.head || needHead ? h('div', { class: 'navhead' }, p.head || 'Pengaturan') : null, h('a', { href: '#' + k, class: k === cur ? 'on' : '' }, h('span', {}, p.icon + '  ' + p.title), b ? h('span', { class: 'badge' }, b) : null)].filter(Boolean);
  }));
}

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const k = current();
  drawNav();
  const el = document.getElementById('content');
  if (!el) return;
  document.getElementById('side').classList.remove('open');
  const scrim = document.querySelector('.scrim');
  if (scrim) scrim.remove();
  document.getElementById('toptitle').textContent = pages[k].title;
  try {
    const out = await pages[k].fn(hashParam());
    if (seq !== renderSeq) return;
    el.replaceChildren(...[out].flat(Infinity).filter(Boolean));
    if (k !== 'dashboard') refreshStats().catch(() => {});
  } catch (e) {
    if (seq !== renderSeq) return;
    el.replaceChildren(empty(e.message));
  }
}

function logout() {
  saveSession(null);
  showLogin();
}

async function showApp() {
  try { isOwner = !!(await get('/api/admin/whoami')).isOwner; } catch (e) { isOwner = false; }
  const app = document.getElementById('app');
  const side = h('aside', { class: 'side', id: 'side' },
    h('div', { class: 'logo' }, h('i'), 'Amora Admin'),
    h('nav', { class: 'nav', id: 'nav' }),
    h('div', { class: 'foot' }, session && session.user ? '@' + session.user.username + (isOwner ? ' · Owner' : ' · Admin') : '', h('br'),
      h('a', { href: '#', onclick: (e) => { e.preventDefault(); logout(); } }, 'Keluar')));
  const top = h('div', { class: 'top' },
    h('button', { class: 'btn sm', onclick: () => {
      side.classList.toggle('open');
      const old = document.querySelector('.scrim');
      if (old) old.remove();
      else if (side.classList.contains('open')) document.body.append(h('div', { class: 'scrim', onclick: () => { side.classList.remove('open'); document.querySelector('.scrim')?.remove(); } }));
    } }, '☰'),
    h('b', { id: 'toptitle' }, ''));
  app.replaceChildren(h('div', { class: 'shell' }, side, h('div', { style: 'flex:1;min-width:0' }, top, h('main', { class: 'main', id: 'content' }))));
  render();
}

function showLogin(message) {
  const app = document.getElementById('app');
  const err = h('p', { class: 'err-text' }, message || '');
  const user = h('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none' });
  const pass = h('input', { type: 'password', autocomplete: 'current-password' });
  const btn = h('button', { class: 'btn pri', type: 'submit', style: 'width:100%;padding:12px' }, 'Masuk');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true;
    err.textContent = '';
    try {
      const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: user.value.trim(), password: pass.value }) });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error((json && json.error && json.error.message) || 'Gagal masuk');
      if (json.user.role !== 'admin') throw new Error('Akun ini bukan admin');
      saveSession({ accessToken: json.accessToken, refreshToken: json.refreshToken, user: json.user });
      showApp();
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
    }
  } },
    h('label', { class: 'f' }, h('span', {}, 'Username'), user),
    h('label', { class: 'f' }, h('span', {}, 'Password'), pass),
    err, btn);
  app.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'card' }, h('h1', {}, 'Amora Admin'), h('p', { class: 'lead' }, 'Masuk dengan akun admin'), form)));
  user.focus();
}

window.addEventListener('hashchange', () => { if (session) render(); });

if (session && session.accessToken) {
  // Pastikan sesi masih berlaku & benar-benar admin
  get('/api/me').then((u) => {
    if (u.role !== 'admin') throw new Error('bukan admin');
    showApp();
  }).catch(() => {
    saveSession(null);
    showLogin();
  });
} else {
  showLogin();
}
