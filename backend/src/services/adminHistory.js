// Riwayat transaksi per pengguna untuk panel admin (dari tabel ledger), dikelompokkan:
// koin: top up, gift, game (taruhan & menang), chat, bonus, lainnya
// diamond (penghasilan host): gift, chat, media, bonus, penarikan, admin
const db = require('../db');

const GAMES = { park: 'Greedy Park', gem: 'Lucky Gem', patti: 'Teen Pati', luck: 'Luck 77', candy: 'Sweet Candy', slots: 'Slot 77' };

const LABELS = {
  topup: 'Top up', admin_topup: 'Top up oleh admin', seller_topup: 'Top up dari seller', first_topup_bonus: 'Bonus top up pertama',
  gift_send: 'Kirim gift', lucky_box: 'Buka Lucky Box', jackpot_win: 'Menang Lucky Gift',
  chat_hold: 'Bayar chat', chat_refund: 'Chat dikembalikan', media_unlock: 'Buka foto/video',
  checkin: 'Check-in harian', task_reward: 'Hadiah tugas', referral_reward: 'Hadiah undang teman', referral_welcome: 'Bonus diundang',
  weekly_rank_reward: 'Hadiah peringkat mingguan', salary_reward: 'Gaji host',
  admin_adjust: 'Koreksi admin', account_deleted: 'Akun dihapus', seller_stock: 'Stok seller',
  gift_income: 'Penghasilan gift', chat_income: 'Penghasilan chat', media_income: 'Penghasilan foto/video', free_card_income: 'Penghasilan kartu gratis',
  withdraw_hold: 'Penarikan', withdraw_refund: 'Penarikan dibatalkan', admin_diamond: 'Tambah diamond oleh admin', admin_diamond_adjust: 'Koreksi diamond admin',
};
for (const [k, n] of Object.entries(GAMES)) {
  LABELS[k + '_bet'] = 'Taruhan ' + n;
  LABELS[k + '_win'] = 'Menang ' + n;
}

const GROUPS = {
  coin: {
    topup: ['topup', 'admin_topup', 'seller_topup', 'first_topup_bonus'],
    gift: ['gift_send', 'lucky_box', 'jackpot_win'],
    game: Object.keys(GAMES).flatMap((k) => [k + '_bet', k + '_win']),
    chat: ['chat_hold', 'chat_refund', 'media_unlock'],
    bonus: ['checkin', 'task_reward', 'referral_reward', 'referral_welcome', 'weekly_rank_reward', 'salary_reward'],
  },
  diamond: {
    gift: ['gift_income'],
    chat: ['chat_income', 'free_card_income'],
    media: ['media_income'],
    bonus: ['task_reward', 'salary_reward', 'weekly_rank_reward'],
    withdraw: ['withdraw_hold', 'withdraw_refund'],
    admin: ['admin_diamond', 'admin_diamond_adjust'],
  },
};
const groupOf = (currency, reason) => (Object.entries(GROUPS[currency]).find(([, rs]) => rs.includes(reason)) || ['other'])[0];

// filter: { currency, group, days, before }
async function history(userId, { currency = 'coin', group = '', days = 0, before = null } = {}) {
  const params = [userId, currency];
  const where = ['l.user_id = $1', 'l.currency = $2'];
  if (days) {
    params.push(String(days));
    where.push(`l.created_at >= now() - ($${params.length} || ' days')::interval`);
  }
  const base = [...where];
  const baseParams = [...params];
  if (group === 'other') {
    params.push(Object.values(GROUPS[currency]).flat());
    where.push(`NOT (l.reason = ANY($${params.length}::text[]))`);
  } else if (group) {
    params.push(GROUPS[currency][group] || []);
    where.push(`l.reason = ANY($${params.length}::text[])`);
  }
  if (before) {
    params.push(before);
    where.push(`l.id < $${params.length}`);
  }
  const { rows } = await db.query(
    `SELECT l.*, COALESCE(g.name, lg.gift_name) AS gift_name, COALESCE(m.gift_count, lg.gift_count) AS gift_count,
            CASE WHEN l.ref_type = 'message' THEN (CASE WHEN c.user_id = l.user_id THEN c.host_id ELSE c.user_id END)
                 WHEN l.ref_type = 'live' AND ls.host_id = l.user_id THEN lg.sender_id
                 WHEN l.ref_type = 'live' THEN ls.host_id END AS peer_id
     FROM ledger l
     LEFT JOIN messages m ON l.ref_type = 'message' AND m.id = l.ref_id
     LEFT JOIN gifts g ON g.id = m.gift_id
     LEFT JOIN conversations c ON c.id = m.conversation_id
     LEFT JOIN live_streams ls ON l.ref_type = 'live' AND ls.id = l.ref_id
     -- gift live dicatat di live_gift_log dalam transaksi yang sama (created_at sama persis)
     LEFT JOIN LATERAL (
       SELECT x.user_id AS sender_id, x.gift_count, gg.name AS gift_name FROM live_gift_log x LEFT JOIN gifts gg ON gg.id = x.gift_id
       WHERE l.ref_type = 'live' AND x.stream_id = l.ref_id AND x.created_at = l.created_at
         AND (x.user_id = l.user_id OR ls.host_id = l.user_id)
       ORDER BY x.id LIMIT 1
     ) lg ON true
     WHERE ${where.join(' AND ')} ORDER BY l.id DESC LIMIT 100`,
    params
  );
  const peerIds = [...new Set(rows.map((r) => r.peer_id).filter((x) => x && Number(x) !== Number(userId)).map(String))];
  const peers = new Map();
  if (peerIds.length) {
    const { rows: ps } = await db.query(`SELECT id, username, display_name FROM users WHERE id = ANY($1::bigint[])`, [peerIds]);
    for (const p of ps) peers.set(String(p.id), p);
  }
  const { rows: sums } = await db.query(
    `SELECT l.reason, SUM(GREATEST(l.amount, 0))::bigint AS inn, SUM(LEAST(l.amount, 0))::bigint AS out, COUNT(*)::int AS n
     FROM ledger l WHERE ${base.join(' AND ')} GROUP BY l.reason`,
    baseParams
  );
  const summary = {};
  for (const s of sums) {
    const g = groupOf(currency, s.reason);
    const t = (summary[g] = summary[g] || { in: 0, out: 0, count: 0 });
    t.in += Number(s.inn);
    t.out += Number(s.out);
    t.count += s.n;
  }
  return {
    summary,
    items: rows.map((r) => {
      const peer = r.peer_id && peers.get(String(r.peer_id));
      const game = /^([a-z]+)_(bet|win)$/.exec(r.reason);
      return {
        id: Number(r.id),
        group: groupOf(currency, r.reason),
        reason: r.reason,
        label: LABELS[r.reason] || r.reason,
        amount: Number(r.amount),
        balanceAfter: Number(r.balance_after),
        note: r.note,
        giftName: r.gift_name || null,
        giftCount: r.gift_count ? Number(r.gift_count) : null,
        place: r.ref_type === 'live' ? 'live' : r.ref_type === 'message' ? 'chat' : game && GAMES[game[1]] ? 'game' : null,
        peer: peer ? { id: Number(peer.id), username: peer.username, displayName: peer.display_name } : null,
        createdAt: r.created_at,
      };
    }),
  };
}

module.exports = { history, GROUPS, LABELS };
