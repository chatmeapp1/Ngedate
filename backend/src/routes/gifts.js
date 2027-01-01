const express = require('express');
const db = require('../db');
const { getSettings } = require('../services/settings');
const { wrap } = require('../lib/errors');

const router = express.Router();

function mapGift(g) {
  return {
    id: g.id,
    name: g.name,
    price: Number(g.price),
    icon: g.icon,
    imageUrl: g.image_url,
    animationUrl: g.animation_url,
    animationBlend: !!g.animation_blend,
    animationAlphaUrl: g.animation_alpha_url || null,
    animationAlphaLayout: g.animation_alpha_layout || null,
    soundUrl: g.sound_url,
    category: g.category,
    sortOrder: g.sort_order,
    active: g.active,
    hostMultiplier: Number(g.host_multiplier) || 1,
    jackpot: !!g.jackpot,
    vipMin: Number(g.vip_min) || 0,
  };
}

router.get('/', wrap(async (req, res) => {
  // Versi Google Play: gift Lucky (jackpot) tidak ditampilkan
  const play = require('../middleware/playStore').isPlay(req);
  const { rows } = await db.query(`SELECT * FROM gifts WHERE active ${play ? 'AND NOT jackpot' : ''} ORDER BY sort_order, price`);
  // Host melihat diamond yang akan ia terima dari tiap gift (bukan harga koin)
  const st = req.user && req.user.role === 'host' ? await getSettings(db) : null;
  const share = st ? Number(st.gift_host_share) : null;
  const jpShare = st ? Number(st.jackpot_host_share) : 0;
  res.json(
    rows.map((g) => ({
      ...mapGift(g),
      ...(share != null ? { hostIncome: g.jackpot ? Math.floor(Number(g.price) * jpShare) : Math.floor(Number(g.price) * share * (Number(g.host_multiplier) || 1)) } : {}),
    }))
  );
}));

module.exports = router;
module.exports.mapGift = mapGift;
