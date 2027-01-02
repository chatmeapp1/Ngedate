import type { PkInvites, PkState } from '@/lib/pk';

export type Role = 'user' | 'host' | 'admin';

export interface User {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  gender: 'male' | 'female' | 'other' | null;
  age: number | null;
  role: Role;
  countryCode: string | null;
  verified: boolean;
  language: string;
  tags: string[];
  online: boolean;
  lastSeenAt: string | null;
  // hanya untuk profil sendiri
  email?: string | null;
  birthDate?: string | null;
  coins?: number;
  diamonds?: number;
  status?: string;
  profileCompleted?: boolean;
  hostStatus?: 'pending' | 'approved' | 'rejected' | null;
  pendingAvatarUrl?: string | null;
  agencyName?: string | null;
  verificationStatus?: 'none' | 'pending' | 'approved' | 'rejected';
  /** false = akun Login cepat yang belum pernah mengatur password */
  passwordSet?: boolean;
  /** akun Google sudah tertaut */
  googleLinked?: boolean;
  /** punya kode pemulihan untuk lupa password */
  hasRecoveryCode?: boolean;
  /** password sementara dari admin: wajib diganti */
  mustChangePassword?: boolean;
  /** seller koin: boleh TF Coin ke user lain */
  isSeller?: boolean;
  /** stok coin seller (terpisah dari saldo koin pribadi) */
  sellerCoins?: number;
  membership?: Membership;
}

/** Level (0-10) dan VIP (1-5) dari total top up koin */
export interface Membership {
  /** 'host': level dari total pendapatan diamond (topupTotal = pendapatan); 'user': dari total top up koin */
  kind?: 'user' | 'host';
  /** host: penghasilan diamond hari ini (WIB) */
  earnedToday?: number;
  topupTotal: number;
  level: number;
  maxLevel: number;
  levelThresholds: number[];
  /** ikon game di room live muncul mulai level ini (admin: game_min_level) */
  gameMinLevel?: number;
  nextLevelAt: number | null;
  levelProgress: number;
  vip: number;
  maxVip: number;
  vipThresholds: number[];
  nextVipAt: number | null;
  vipProgress: number;
  freeCardsPerDay: number;
  freeCardsLeft: number;
  /** sisa pesan gratis dari hadiah check-in */
  checkinCards?: number;
  /** model bingkai avatar hadiah check-in yang masih aktif (0 = tidak ada) */
  checkinFrame?: number;
  checkinFrameUntil?: string | null;
  /** bingkai check-in yang sudah kedaluwarsa (0 = tidak ada) */
  /** bingkai yang terpasang di avatar: hanya satu */
  frameWorn?: 'vip' | 'checkin' | null;
  frameChoice?: 'vip' | 'checkin' | null;
  checkinFrameExpired?: number;
  checkinFrameExpiredAt?: string | null;
}

/** pengguna yang dilihat host: level & VIP dari total top up */
export interface Member extends User {
  level?: number;
  vip?: number;
  /** bingkai avatar hadiah check-in yang aktif (0 = tidak ada) */
  checkinFrame?: number;
  /** pilihan bingkai bila punya VIP dan check-in */
  frameChoice?: 'vip' | 'checkin' | null;
  /** hanya pada profil lengkap (GET /api/members/:id) */
  followers?: number;
  following?: number;
  likes?: number;
  isFollowing?: boolean;
  isLiked?: boolean;
}

export interface Host extends User {
  /** level host (0-10) dari total pendapatan */
  level?: number;
  /** id siaran bila host sedang live (kartu menampilkan tanda live dan membuka siaran) */
  liveId?: number | null;
  /** judul siaran yang sedang berlangsung (kosong bila tanpa judul) */
  liveTitle?: string | null;
  /** room terkunci: harga tiket (koin) siaran yang sedang berlangsung, null = tidak dikunci */
  liveTicket?: number | null;
  /** Host Misteri: kartu tab Live disamarkan */
  mystery?: boolean;
  /** 1..N bila host termasuk yang penghasilannya terbesar (tampil di atas dengan kartu berkilau) */
  /** label kartu: banyak dilihat 24 jam terakhir / baru bergabung */
  hot?: boolean;
  isNew?: boolean;
  topRank?: number | null;
  chatPrice: number;
  waAvailable: boolean;
  waUnlockThreshold: number | null;
}

export interface Photo {
  id: number;
  url: string;
  status?: 'pending' | 'approved' | 'rejected';
  rejectReason?: string | null;
}

export interface VerificationChallenge {
  challengeId: number;
  steps: { key: string; text: string }[];
  expiresAt: string;
}

export interface HostProfile extends Host {
  followers: number;
  following: number;
  likes: number;
  isFollowing: boolean;
  isLiked: boolean;
  photos: Photo[];
  avgReplyMinutes: number | null;
  conversation: { id: number; giftTotal: number; waUnlocked: boolean } | null;
}

export interface CountryCount {
  code: string;
  count: number;
}

export interface GiftWall {
  gifts: { id: number; name: string; icon: string | null; imageUrl: string | null; price: number; count: number }[];
  topSenders: { user: User; total: number }[];
}

export interface Conversation {
  id: number;
  userId: number;
  hostId: number;
  role: 'user' | 'host';
  peer?: {
    id: number;
    displayName: string;
    avatarUrl: string | null;
    lastSeenAt: string | null;
    verified?: boolean;
    role?: Role;
    online?: boolean;
  };
  giftTotal: number;
  waUnlocked: boolean;
  unread: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
}

export interface Message {
  id: number;
  conversationId: number;
  senderId: number | null;
  type: 'text' | 'gift' | 'system' | 'image' | 'video' | 'giftreq';
  /** permintaan gift dari host: pending | done */
  giftRequest?: 'pending' | 'done' | null;
  body: string | null;
  gift: {
    id: number;
    name: string;
    icon: string | null;
    category: string | null;
    price: number | null;
    imageUrl: string | null;
    animationUrl: string | null;
    animationBlend: boolean;
    animationAlphaUrl?: string | null;
    animationAlphaLayout?: string | null;
    soundUrl: string | null;
    count: number;
  } | null;
  price: number;
  paymentStatus: 'free' | 'held' | 'paid' | 'refunded';
  /** gift: diamond yang diterima host (host melihat ini, bukan harga gift) */
  hostIncome?: number | null;
  /** media privat dari host: dibuka pengguna dengan koin (mediaUrl berupa path API terproteksi) */
  mediaPrivate?: boolean;
  mediaPrice?: number;
  mediaUnlocked?: boolean;
  /** media privat: status review admin (hanya host pengirim yang melihat yang belum disetujui) */
  mediaReview?: 'pending' | 'approved' | 'rejected' | null;
  mediaReviewReason?: string | null;
  /** foto/video di chat (VIP) */
  mediaUrl?: string | null;
  /** pesan memakai kartu gratis VIP */
  freeCard?: boolean;
  /** sumber pesan gratis: 'vip' atau 'checkin' */
  freeSource?: 'vip' | 'checkin' | null;
  createdAt: string;
  /** hanya di aplikasi: pesan yang sedang dikirim */
  pending?: boolean;
}

export interface WhatsappStatus {
  enabled: boolean;
  threshold: number | null;
  giftTotal: number;
  unlocked: boolean;
  number: string | null;
  link: string | null;
}

export interface Wallet {
  coins: number;
  diamonds: number;
  heldCoins: number;
}

export interface LedgerEntry {
  id: number;
  currency: 'coin' | 'diamond';
  amount: number;
  balanceAfter: number;
  reason: string;
  note: string | null;
  createdAt: string;
}

export interface HostSettings {
  chatPrice: number;
  waEnabled: boolean;
  waNumber: string | null;
  waUnlockThreshold: number;
  limits: { chatPriceMin: number; chatPriceMax: number; waThresholdMin: number; waThresholdMax: number };
}

export type HostTab = 'all' | 'live' | 'popular' | 'new' | 'online';

export type RegionKey = 'asia' | 'arab' | 'india' | 'latino' | 'afrika' | 'barat';

export interface RegionCount {
  key: RegionKey;
  count: number;
  coverUrl: string | null;
}

export interface Gift {
  id: number;
  name: string;
  price: number;
  icon: string | null;
  imageUrl: string | null;
  animationUrl: string | null;
  animationBlend: boolean;
    animationAlphaUrl?: string | null;
    animationAlphaLayout?: string | null;
  soundUrl: string | null;
  category: string;
  sortOrder: number;
  active: boolean;
  /** hanya untuk host: diamond yang akan diterima dari gift ini */
  hostIncome?: number;
  /** Lucky Gift: pengirim bisa menang koin kembali */
  jackpot?: boolean;
  /** pengali bagian host (2 = tanda x2) */
  hostMultiplier?: number;
  /** gift khusus VIP: level VIP minimum (0 = semua) */
  vipMin?: number;
}

export interface JackpotResult {
  winCoins: number;
  hits: number;
  bestMult: number;
}

export interface JackpotConfig {
  table: { mult: number; chancePercent: number }[];
  maxWin: number;
  pity: number;
  dailySpendLimit: number;
  remainingSpend: number | null;
}

export interface SendGiftResult {
  message: Message;
  systemMessage: Message | null;
  giftTotal: number;
  waUnlocked: boolean;
  requestId?: number | null;
  jackpot?: JackpotResult | null;
}

export interface Withdrawal {
  id: number;
  diamonds: number;
  currency: 'IDR' | 'USD';
  diamondsPerUsd: number;
  usdIdr: number;
  /** satuan terkecil: Rupiah utuh (IDR) atau sen (USD) */
  gross: number;
  fee: number;
  net: number;
  kind: 'bank' | 'ewallet' | 'crypto';
  provider: string;
  accountNumber: string;
  accountName: string | null;
  status: 'pending' | 'paid' | 'rejected' | 'cancelled';
  adminNote: string | null;
  transferRef: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface WithdrawOptions {
  diamonds: number;
  /** idr = bank/e-wallet dalam Rupiah (Indonesia); usdt = USDT TRC20 dalam USD (negara lain) */
  method: 'idr' | 'usdt';
  currency: 'IDR' | 'USD';
  countryCode: string | null;
  diamondsPerUsd: number;
  usdIdr: number;
  minDiamonds: number;
  feePercent: number;
  usdtFeeUsd: number;
  passwordSet: boolean;
  cooldownHours: number;
  providers: { kind: 'bank' | 'ewallet' | 'crypto'; name: string }[];
  account: { kind: 'bank' | 'ewallet' | 'crypto'; provider: string; accountNumber: string; accountName: string | null; cooldownUntil: string | null } | null;
  pending: Withdrawal | null;
  /** sudah mengajukan penarikan hari ini (WIB): batas satu kali per hari */
  doneToday?: boolean;
}

export interface CoinPackage {
  id: number;
  coins: number;
  priceIdr: number;
  priceUsdCents: number;
  badge: string | null;
  /** ID produk Google Play (coins_<jumlah koin>) */
  productId?: string;
}

export interface TopupInfo {
  /** versi Play: true = pembelian Google Play aktif di server */
  playBilling?: boolean;
  /** IDR untuk pengguna di Indonesia, USD untuk negara lain */
  currency: 'IDR' | 'USD';
  /** nomor WhatsApp admin (angka saja), null jika belum diatur */
  contact: string | null;
  /** true = bayar otomatis lewat Midtrans tersedia */
  pay?: boolean;
  /** promo 3 hari (null bila tidak ada) */
  promo?: {
    id: number;
    title: string;
    priceIdr: number;
    originalPriceIdr: number;
    days: number[];
    purchased: boolean;
    status: ('locked' | 'claimable' | 'claimed')[];
  } | null;
  note: string;
  /** bonus top up pertama: eligible = pengguna ini belum pernah top up */
  firstBonus?: { percent: number; max: number; eligible: boolean };
  packages: CoinPackage[];
}

export interface Moment {
  id: number;
  body: string | null;
  imageUrl: string | null;
  views: number;
  likes: number;
  comments: number;
  liked: boolean;
  createdAt: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectReason: string | null;
  host: { id: number; displayName: string; avatarUrl: string | null; verified: boolean; checkinFrame?: number };
}

export interface MomentComment {
  id: number;
  body: string;
  createdAt: string;
  user: { id: number; displayName: string; avatarUrl: string | null; verified: boolean; role: Role; level: number | null };
}

export interface AppNotification {
  id: number;
  type: 'topup' | 'photo' | 'avatar' | 'moment' | 'agency' | 'withdraw' | string;
  title: string;
  body: string;
  /** data tambahan (mis. { liveId } untuk notifikasi live) */
  data?: { liveId?: number; hostId?: number } | null;
  read: boolean;
  createdAt: string;
}

export type CheckinReward = { type: 'coins'; amount: number } | { type: 'cards'; amount: number } | { type: 'frame'; frame: number; days: number };

export interface CheckinStatus {
  claimedToday: boolean;
  /** hari (1-7) yang sedang / baru saja diklaim */
  currentDay: number;
  /** jumlah kotak yang sudah bercentang pada siklus ini */
  claimedDays: number;
  rewards: CheckinReward[];
  reward: CheckinReward;
  /** hadiah yang baru diterima (hanya pada respons klaim) */
  granted?: CheckinReward;
}

export interface HostTask {
  key: 'moment' | 'photos' | 'checkin' | 'like' | string;
  group: 'beginner' | 'daily' | 'weekly';
  title: string;
  reward: number;
  currency?: 'diamond' | 'coin';
  /** tugas kustom dari admin (tampilkan bar progres + satuan) */
  custom?: boolean;
  unit?: string;
  progress: number;
  target: number;
  go: 'moment' | 'photos' | 'checkin' | 'like' | string;
  state: 'todo' | 'claimable' | 'done';
}

export interface SalaryStatus {
  enrolled: boolean;
  /** dasar hitung waktu harian: siaran live atau online di app */
  basis?: 'live' | 'online';
  minutesPerDay?: number;
  daysRequired?: number;
  incomeTarget?: number;
  reward?: number;
  todayMinutes?: number;
  validDays?: number;
  income?: number;
  weekEndsIn?: number;
  /** detik sampai 00:00 WIB berikutnya */
  dayEndsIn?: number;
  paid?: boolean;
  met?: boolean;
  /** level gaji pokok (A, S, SS); null = angka manual */
  level?: string | null;
  upLevel?: string | null;
  downLevel?: string | null;
}

// ---- Live stream ----
export interface LiveHost {
  id: number;
  displayName: string;
  avatarUrl: string | null;
  verified: boolean;
  countryCode: string | null;
  /** Host Misteri: data host disamarkan */
  mystery?: boolean;
}
/** Host Misteri: progres buka wajah host di room */
export interface LiveMystery {
  target: number;
  progress: number;
  stage: number;
  stages: number;
  revealed: boolean;
}
/** Banner beranda dari panel admin */
export interface Banner {
  id: number;
  title: string;
  imageUrl: string;
  linkType: 'none' | 'whatsapp' | 'route' | 'url';
  linkValue: string;
}

export interface LiveItem {
  id: number;
  title: string;
  startedAt: string | null;
  viewers: number;
  host: LiveHost;
  /** daftar live: host sedang dalam Host Misteri */
  mystery?: LiveMystery | boolean | null;
  /** room tiket: gift yang harus dikirim untuk masuk */
  ticket?: { name: string; price: number } | null;
}
export interface LiveViewer {
  id: number;
  displayName: string;
  avatarUrl: string | null;
  level?: number;
  vip?: number;
  checkinFrame?: number;
  frameChoice?: 'vip' | 'checkin' | null;
  /** kontribusi gift di siaran ini: host = diamond yang diterima (asli, setelah 10%), penonton = koin */
  contribution?: number;
}

/** Penonton baru masuk room; vip 0 = bukan VIP (tanpa efek masuk), 1-5 = tingkat VIP */
export interface LiveJoinEvent {
  key: string;
  user: { id: number; displayName: string; avatarUrl: string | null; vip: number; level?: number; /** efek masuk (video MP4) yang diatur admin untuk tingkat VIP ini */ fx?: { url: string; blend: boolean } | null };
}

export interface LiveChatMessage {
  id: string;
  at: string;
  body: string;
  /** baris gift (kiriman penonton) */
  gift?: boolean;
  /** baris "bergabung" saat penonton masuk room (hanya di layar, tidak disimpan server) */
  join?: boolean;
  /** disimpan untuk sinkron ulang tetapi tidak ditampilkan di daftar obrolan */
  quiet?: boolean;
  /** pesan ini membalas / men-tag pengguna lain */
  mention?: { id: number; displayName: string };
  /** Lucky Box: ucapan selamat (nama pemenang di user, gift yang keluar, dan nilainya dalam koin) */
  boxInfo?: { gift: { name: string; icon: string | null; imageUrl: string | null }; value: number; hostIncome?: number; boxes?: number; items?: { name: string; count: number }[] };
  /** Lucky Gift menang: baris ucapan selamat (teks hijau) */
  /** pengumuman sistem room (mis. Host Misteri) */
  system?: boolean;
  /** Game Taman: kemenangan pemain di room ini */
  parkWin?: { coins: number; game?: string };
  winInfo?: { coins: number; bestMult: number; giftName?: string; icon: string | null; imageUrl: string | null };
  /** rincian gift (untuk menampilkan gift yang terlewat) */
  giftInfo?: { id: number; name: string; icon: string | null; imageUrl: string | null; animationUrl: string | null; animationBlend: boolean; animationAlphaUrl?: string | null; animationAlphaLayout?: string | null; soundUrl: string | null; category: string; price: number; count: number; hostIncome?: number };
  user: { id: number; displayName: string; avatarUrl: string | null; role: string; isHost: boolean; level: number | null; vip?: number };
}
export interface AgoraJoinInfo {
  appId: string;
  channel: string;
  uid: number;
  token: string | null;
}
/** Data masuk room LiveKit (server sendiri). token null bila server belum diisi API key/secret. */
export interface LiveKitJoinInfo {
  url: string;
  room: string;
  identity: string;
  token: string | null;
}

/** Gift tantangan host: gift + teks, tampil di room live */
export interface LiveChallenge {
  id: number;
  giftId: number;
  text: string;
  name: string;
  icon: string | null;
  imageUrl: string | null;
  price: number;
}
export interface LiveDetail extends LiveItem {
  /** daftar gift tantangan host (kosong bila tidak ada) */
  challenges?: LiveChallenge[];
  /** Battle PK yang sedang berjalan di room ini (atau baru selesai) */
  pk?: PkState | null;
  /** kursi tamu suara (LiveKit) */
  guest?: { id: number; username: string; displayName: string; avatarUrl?: string | null; muted: boolean } | null;
  /** penonton yang baru bergabung (60 detik terakhir), untuk layar yang tersambung ulang */
  joins?: { key: string; at: string; user: { id: number; displayName: string; avatarUrl: string | null; vip: number; level?: number } }[];
  provider?: 'mediamtx' | 'agora' | 'livekit';
  /** data masuk channel Agora untuk penonton (hanya saat provider agora dan siaran live) */
  agora?: AgoraJoinInfo | null;
  /** data masuk room LiveKit untuk penonton (hanya saat provider livekit dan siaran live) */
  livekit?: LiveKitJoinInfo | null;
  /** room tiket: true = belum bayar tiket (hanya info tiket yang tersedia) */
  locked?: boolean;
  ticket?: { giftId: number; name: string; icon: string | null; imageUrl: string | null; price: number } | null;
  /** pengumuman host (pil di kanan atas), null bila tidak ada atau sudah habis */
  note?: { text: string; until: string | null } | null;
  /** Buka WA di room: target koin gift host untuk siaran ini (null = mati) */
  waTarget?: number | null;
  /** Host Misteri: progres buka wajah (null = tidak ada misteri di siaran ini) */
  mystery?: LiveMystery | null;
  status: 'waiting' | 'live' | 'ended';
  endedReason: string | null;
  playbackUrl: string | null;
  chat: LiveChatMessage[];
}
export interface LiveIngest {
  id: number;
  status: 'waiting' | 'live';
  title: string;
  publicId: string;
  provider?: 'mediamtx' | 'agora' | 'livekit';
  rtmpUrl: string | null;
  streamKey: string | null;
  agora?: AgoraJoinInfo | null;
  livekit?: LiveKitJoinInfo | null;
}
export interface LiveCurrent {
  id: number;
  status: 'waiting' | 'live';
  title: string;
  startedAt: string | null;
  viewers: number;
  disconnected: boolean;
  /** detik sejak siaran mulai live */
  elapsedSeconds?: number;
  /** batas durasi sekali siaran (detik, 0 = tanpa batas) dan sisanya */
  limitSeconds?: number;
  remainingSeconds?: number | null;
  /** room tiket yang sedang dipasang host */
  ticket?: { giftId: number; name: string; icon: string | null; imageUrl: string | null; price: number } | null;
  /** menit sunyi + tanpa sentuhan sebelum app menanyakan kehadiran host (0 = mati) */
  presenceMinutes?: number;
  pkInvites?: PkInvites;
  /** admin meminta foto bukti sekarang */
  snapshotRequested?: boolean;
}

export interface EarningsPeriod {
  today: number;
  week: number;
  month: number;
  total: number;
}

export interface Earnings extends EarningsPeriod {
  balance: number;
  groups: { chat: EarningsPeriod; gift: EarningsPeriod; media: EarningsPeriod; bonus: EarningsPeriod };
  daily: { day: string; diamonds: number; liveSeconds: number }[];
  liveSecondsToday: number;
  liveSecondsWeek: number;
}

export type LuckyConfig = {
  enabled: boolean;
  price: number;
  dailyLimit: number;
  openedToday: number;
  remainingToday: number | null;
  gifts: { id: number; name: string; icon: string; imageUrl: string | null; price: number; chancePercent: number }[];
};

/** Angka ringkas di atas room live: total diamond gift siaran dan peringkat host jam ini */
export interface LiveStats {
  giftDiamonds: number;
  hourDiamonds: number;
  hourRank: number | null;
}
