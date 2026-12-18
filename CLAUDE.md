# Jawa Timur Sepekan: panduan kerja untuk sesi Claude

Situs: https://jatimsepekan.com (agregator berita Jawa Timur, GitHub Pages).
Repo: dityarysix/aggwebplan, cabang `main`. Pemilik adalah editor non-teknis berbahasa
Indonesia. **Berkomunikasi dengan pengguna dalam bahasa Indonesia, sederhana, tanpa jargon.**
Baca `README.md` untuk cara kerja teknis (sumber berita, build, kontrol).

## Aturan keras (jangan dilanggar)

1. **Jangan menerbitkan draf sebelum pengguna membalas "terbitkan".** Draf = file berawalan `_`.
2. **Jangan menulis nama atau inisial anak yang berhadapan dengan hukum**, dan jangan menyebut nama korban.
3. **Jangan membagikan kunci/token di chat.** `ANTHROPIC_API_KEY` hanya ada di GitHub secret dan cron-job.org.
4. **AdSense dan Search Console:** jangan klik apa pun atas nama pengguna ("Request review", pembayaran, dst).
   Pengguna sendiri yang bertindak. Bantu membaca status dari tangkapan layar.
5. **Jangan membahas lisensi foto.** Pakai foto resmi/berkredit dengan sumber yang disebut.
6. **Jangan menonaktifkan verifikasi TLS.** Bila host diblokir, minta izin jaringan (di cloud: `update_environment`),
   jangan mencari hal yang sama di host lain. Situs yang rantai TLS-nya rusak jangan dipaksa.
7. **Penghapusan cabang GitHub** (`jalankan-perbandingan`, `perbandingan`) urusan pengguna.
8. Verifikasi fakta dari isi artikel sumber, bukan hanya judul. Bila hanya judul/ringkasan yang tersedia, tulis
   seperlunya dan jangan menambah rincian.

## Tulisan

### Catatan Sepekan (`catatan/`)
- Terbit **2x seminggu: Jumat = rangkuman pekan, Senin = pembuka pekan.** **08.30 WIB adalah jam terbit** (Senin);
  draf harus sudah siap sebelumnya (Senin paling lambat 07.30, atau Minggu malam) dan sudah disunting pengguna.
  Jumat: draf sore (sekitar 15.00), terbit setelah pengguna menyunting. Pengingat AdSense 09.30 WIB menyusul bila masih relevan.
- Suara redaksi: "kita" boleh dipakai, terutama di penutup. Atribusi di tiap fakta ("Menurut …") dengan tautan sumber.
  Variasikan cara menyebut sumber; jangan monoton.
- **Jangan pakai Antara** (Antara Jatim, Antara English) sebagai sumber fakta, tautan, atau foto di Catatan dan Jelajah (keputusan pengguna, 18 Des 2026; situsnya melarang pengambilan isi oleh AI tanpa izin). Tulisan lama dibiarkan.
- Pilih tautan sumber yang alamat URL-nya **tidak memuat nama korban** bila ada pilihan lain. Tautan lama di edisi
  11 Des dibiarkan (keputusan pengguna).
- Tutup dengan `*Catatan ini disusun dengan bantuan AI.*`
- Alur: ambil berita dari https://jatimsepekan.com/edisi.json (atau `data/`), kelompokkan topik, baca artikel sumber,
  tulis draf `catatan/_YYYY-MM-DD-judul.md`, commit + push, **tampilkan draf lengkap di chat**, pengguna menyunting,
  tunggu "terbitkan".
- Front matter: `judul`, `tanggal`, `penulis: Redaksi`, `gambar`, `kredit`, `kredit-tautan`.
- **Setiap edisi wajib satu foto relevan.** Ambil dari og:image artikel sumber atau situs resmi .go.id; unduh ke
  `foto/` (lebar maks 1200 px), lihat dulu fotonya, hindari wajah anak yang berhadapan dengan hukum.
  `gambar: https://jatimsepekan.com/foto/NAMA.jpg`, `kredit: Foto: <pemilik> (via <media>)`, `kredit-tautan: <artikel sumber>`.
- Menerbitkan: `git pull --rebase`, `git mv catatan/_X.md catatan/X.md`, cek dengan `readColumns('catatan')` di
  `scripts/columns.mjs` (gambar + kredit terbaca, tidak ada penanda `[ISI]`/`[ANDA]`/`[TODO]`), commit, push ke `main`.
- Tulisan terbaru jadi Laporan Utama 2 jam pertama setelah terbit.
- Edisi 22 Nov belum punya foto.

### Jelajah Jatim (`jelajah/`)
- Tulisan wisata orisinal redaksi, ditampilkan di panel "Dari Redaksi" dengan foto kecil.
- **Sudut pandang ketiga**: tanpa "saya/Anda/kita", tanpa kalimat perintah. Fakta harus diperiksa ke sumber resmi
  (situs pemda/PPID/KSDAE); harga tiket sebut tanggal/sumbernya. Jangan menyalin klaim tak terverifikasi dari tulisan kiriman pengguna.

## Teknis singkat
- Node 22, `npm run build` (build penuh beberapa menit; jalankan di latar belakang). Workflow `.github/workflows/publish.yml`
  berjalan tiap jam dan saat push. `data/` disimpan di cache Actions dan dicadangkan di `jatimsepekan.com/data/`.
- Kontrol situs di `kontrol.json` (artikel AI, ringkasan, iklan, analitik, kata terlarang, sumber dijeda).
- Halaman rilis otomatis `/berita/…` bertanda `noindex` dan tidak masuk `sitemap.xml` (cara membatalkan: lihat README).
- Foto di `foto/` disalin ke `dist/foto`. File berawalan `_` tidak pernah terbit; `tanggal` di masa depan menunggu.
- Aksesibilitas: warna teks kecil ≥ 4,5:1 (pakai `--bata-teks`), judul daftar `/catatan/` adalah `<h2>`.
- Biaya: artikel rilis memakai Haiku, rangkuman harian/pekanan memakai Opus. Saldo Anthropic perlu dipantau
  (pengingat 5 Jan 2027).
- Pesan commit boleh bahasa Indonesia atau Inggris, jelas dan singkat.

## Status per 14 Des 2026
- AdSense: review diminta 7 Des 2026 08.43, status "Review requested" (menunggu, biasanya 2-4 minggu). Jangan minta ulang.
  Bila ditolak: minta alasan persis dari pengguna, perbaiki, baru ajukan lagi (pengguna yang mengklik). Bila disetujui:
  pasang iklan hati-hati lewat `kontrol.json`; `ads.txt` sudah ada; ingatkan melengkapi data pembayaran.
- Search Console: pantau halaman "tidak terindeks"; semuanya halaman otomatis `/berita/`.

## Pengingat rutin yang harus diadakan sesi baru
Pengingat lama tertaut ke sesi cloud lama dan **tidak otomatis ikut**. Setel ulang:
- Senin 08.30 WIB: siapkan draf Catatan Senin (pembuka pekan).
- Jumat 15.00 WIB: siapkan draf Catatan Jumat (rangkuman pekan).
- 5 Jan 2027: cek saldo Anthropic.
- Cek status AdSense berkala.
