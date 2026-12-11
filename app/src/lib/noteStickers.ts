/**
 * Sticker pengumuman host (menggantikan emoji). Teks yang dikirim ke server tetap berupa kalimat berawalan emoji
 * (kompatibel dengan versi app lama); app mengenali kalimatnya dan menampilkan sticker.
 */
export type NoteSticker = { key: string; text: string; match: RegExp; img: number };

export const NOTE_STICKERS: NoteSticker[] = [
  { key: 'toilet', text: '🚻 Ke toilet sebentar', match: /toilet/i, img: require('../../assets/note/toilet.webp') },
  { key: 'istirahat', text: '☕ Istirahat sebentar', match: /istirahat/i, img: require('../../assets/note/istirahat.webp') },
  { key: 'kembali', text: '⏳ Segera kembali', match: /segera kembali/i, img: require('../../assets/note/kembali.webp') },
  { key: 'minum', text: '🥤 Minum dulu ya', match: /minum dulu/i, img: require('../../assets/note/minum.webp') },
  { key: 'sinyal', text: '📶 Sinyal kurang bagus', match: /sinyal/i, img: require('../../assets/note/sinyal.webp') },
  { key: 'terima-kasih', text: '🙏 Terima kasih sudah mampir', match: /terima\s?kasih/i, img: require('../../assets/note/terima-kasih.webp') },
];

export const stickerForNote = (text: string): NoteSticker | undefined => NOTE_STICKERS.find((s) => s.match.test(text));
