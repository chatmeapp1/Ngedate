import { PolicyPage } from '@/components/PolicyPage';

// CATATAN untuk pemilik aplikasi: ini draf awal. Sesuaikan & minta tinjauan ahli hukum sebelum rilis.
export default function HostPolicy() {
  return (
    <PolicyPage
      title="Kebijakan Host"
      updated="6 Desember 2026"
      intro="Kebijakan ini berlaku untuk semua host Amora. Dengan menjadi host dan memakai fitur siaran, chat, dan penarikan, Anda menyetujui kebijakan ini bersama Ketentuan Layanan dan Kebijakan Privasi."
      sections={[
        {
                "title": "Syarat menjadi host",
                "body": "Host wajib berusia minimal 18 tahun, memakai identitas dan foto milik sendiri, dan lolos verifikasi wajah. Satu orang hanya boleh memiliki satu akun host. Data yang Anda isi harus benar dan selalu diperbarui. Akun yang memakai data palsu atau milik orang lain dapat ditutup."
        },
        {
                "title": "Konten dan perilaku saat siaran",
                "body": "Dilarang: ketelanjangan, konten seksual eksplisit, prostitusi atau penawaran jasa seksual, kekerasan, narkoba, judi, ujaran kebencian atau SARA, pelecehan, penipuan, serta konten yang melibatkan anak di bawah umur. Berpakaianlah sopan dan jaga ucapan. Dilarang menyiarkan konten milik pihak lain tanpa izin (musik, film, siaran televisi). Amora dapat memeriksa siaran, termasuk lewat tangkapan layar berkala, untuk menjaga keamanan."
        },
        {
                "title": "Interaksi dengan pengguna",
                "body": "Perlakukan pengguna dengan hormat. Dilarang memaksa atau memanipulasi pengguna agar mengirim gift atau koin, meminta uang di luar aplikasi, menjanjikan hubungan atau pertemuan berbayar, memeras, atau mengancam. Dilarang mengajak pengguna pindah ke aplikasi lain untuk menghindari sistem Amora, kecuali lewat fitur WhatsApp host yang tersedia di dalam aplikasi. Jangan membagikan data pribadi pengguna ke pihak mana pun."
        },
        {
                "title": "Pesan berbayar",
                "body": "Koin yang dikirim pengguna untuk pesan ditahan sampai host membalas. Bila host tidak membalas dalam waktu yang ditentukan, koin dikembalikan kepada pengguna dan host tidak menerima penghasilan dari pesan itu. Balaslah dengan jujur dan sopan."
        },
        {
                "title": "Penghasilan dan diamond",
                "body": "Penghasilan host berupa diamond yang berasal dari pesan berbayar, gift, media privat, dan fitur lain di aplikasi. Persentase bagi hasil dan nilai diamond yang berlaku ditampilkan di aplikasi dan dapat berubah; perubahan penting diumumkan lebih dulu. Penghasilan yang berasal dari pelanggaran atau kecurangan tidak dihitung dan dapat dibatalkan."
        },
        {
                "title": "Penarikan",
                "body": "Penarikan hanya ke rekening bank atau alamat USDT atas nama Anda sendiri. Berlaku jumlah minimum penarikan dan biaya (bila ada) yang tertera di halaman penarikan. Pengajuan diperiksa dan dibayar oleh tim admin; pembayaran dapat ditunda atau ditolak bila ada dugaan pelanggaran atau data rekening tidak cocok. Pajak atas penghasilan adalah tanggung jawab host."
        },
        {
                "title": "Tugas dan hadiah",
                "body": "Tugas harian dan mingguan memberi hadiah diamond sesuai syarat yang tertera. Hadiah yang diperoleh dengan cara curang atau lewat celah sistem dapat dibatalkan."
        },
        {
                "title": "Larangan curang",
                "body": "Dilarang: membuat akun ganda, mengirim gift atau top up ke diri sendiri atau lewat akun yang dikendalikan sendiri atau bersama, memakai bot atau penonton palsu, memanipulasi peringkat, tugas, atau hasil PK battle, dan memanfaatkan celah sistem. Pelanggaran dapat berakibat penahanan atau pembatalan penghasilan dan penutupan akun."
        },
        {
                "title": "Durasi dan keselamatan siaran",
                "body": "Siaran dibatasi durasi maksimal per sesi sesuai aturan aplikasi dan akan berakhir otomatis. Host wajib ada di tempat selama siaran; siaran yang ditinggalkan dapat dihentikan sistem. Jaga keselamatan diri: jangan menampilkan alamat, dokumen, atau data pribadi saat siaran."
        },
        {
                "title": "Sanksi",
                "body": "Pelanggaran dapat dikenai peringatan, penghapusan konten, pembatasan fitur, penahanan penghasilan, penangguhan, hingga penutupan akun permanen, tergantung tingkat pelanggaran. Pelanggaran berat, seperti yang melibatkan anak di bawah umur, dilaporkan kepada pihak berwenang. Host dapat mengajukan keberatan lewat tim dukungan Amora."
        },
        {
                "title": "Agency",
                "body": "Host boleh bergabung dengan agency lewat kode agency. Agency bukan perwakilan hukum Amora dan tidak berhak menahan penghasilan, meminta setoran, atau memaksa host. Penghasilan host dibayarkan langsung ke rekening host. Host bebas melapor ke Amora bila diperlakukan tidak wajar oleh agency."
        },
        {
                "title": "Perubahan kebijakan",
                "body": "Kebijakan ini dapat diperbarui. Perubahan penting diberitahukan di dalam aplikasi."
        }
]}
    />
  );
}
