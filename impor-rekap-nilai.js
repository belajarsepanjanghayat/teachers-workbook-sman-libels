/*
  Impor Rekap Nilai dari Excel - Portal Terpadu SMAN 15 Bandung

  Pasang: taruh file ini di folder yang sama dengan index.html, lalu tambahkan
  satu baris ini tepat sebelum </body> di index.html:

      <script src="impor-rekap-nilai.js"></script>

  Fitur: di tab "Rekap & Data Siswa" muncul kartu "3. Impor Rekap Nilai dari Excel".
  Pilih file hasil unduhan Download Data > Rekap Nilai (.xlsx), lalu siswa, kolom
  Tugas/Ujian/Keaktifan, dan semua nilainya otomatis tercatat di database.
  Aman dijalankan berulang: kolom yang sama diperbarui, tidak dobel.
  Sel kosong di Excel tidak menghapus nilai yang sudah ada.
*/
(function () {
  'use strict';

  var MAP_KEY = { tugas: 'riwayatTugasMassal', ujian: 'riwayatUjianMassal', aktif: 'riwayatAktifMassal' };

  function teks(v) { return (v === null || v === undefined) ? '' : String(v).trim(); }

  function kategoriDariHeader(h) {
    var cp = h.codePointAt(0);
    if (cp === 0x1F4DD) return 'tugas';   // 📝
    if (cp === 0x1F3AF) return 'ujian';   // 🎯
    if (cp === 0x1F64B) return 'aktif';   // 🙋
    return null;
  }

  function bersihkanJudul(h) { return h.replace(/^[^\p{L}\p{N}]+/u, '').trim(); }

  function angka(v) {
    var s = teks(v).replace(',', '.');
    if (s === '' || s === '-') return NaN;
    return Number(s);
  }

  function tsDari(doc) { return Number(String(doc._id).split('_').pop()) || 0; }

  function hariIniISO() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // ---------------------------------------------------------------
  // 1) Baca isi sheet (array of array) menjadi daftar kolom & siswa
  // ---------------------------------------------------------------
  function parseRekap(rows) {
    var hIdx = -1;
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      var r = rows[i] || [];
      if (teks(r[0]).toLowerCase() === 'kelas' && teks(r[1]).toLowerCase() === 'nis' && teks(r[2]).toLowerCase() === 'nama') { hIdx = i; break; }
    }
    if (hIdx < 0) {
      throw new Error('Format file tidak dikenali. Pakai file "Rekap Nilai" hasil unduhan dari menu Download Data (tiga kolom pertama harus Kelas, NIS, Nama).');
    }

    var header = rows[hIdx];
    var kolom = [], dilewati = [], nilaiAkhirIdx = -1, hitungKunci = {};
    for (var c = 3; c < header.length; c++) {
      var h = teks(header[c]);
      var low = h.toLowerCase();
      if (low === 'kehadiran' || low === 'nilai akhir' || low === 'status') {
        for (var d = c; d < header.length; d++) {
          if (teks(header[d]).toLowerCase() === 'nilai akhir') nilaiAkhirIdx = d;
        }
        break; // kolom setelah ini bukan kolom penilaian
      }
      if (!h) continue;
      var kat = kategoriDariHeader(h);
      if (!kat) { dilewati.push(h); continue; }
      var judul = bersihkanJudul(h) || h;
      var kunci = kat + '|' + judul;
      var occ = hitungKunci[kunci] || 0;
      hitungKunci[kunci] = occ + 1;            // judul kembar tetap dianggap kolom berbeda
      kolom.push({ idx: c, kategori: kat, judul: judul, occ: occ });
    }
    if (!kolom.length) {
      throw new Error('Tidak ditemukan kolom penilaian (judul berawalan 📝 Tugas, 🎯 Ujian, atau 🙋 Keaktifan) di file ini.');
    }

    var siswa = [];
    for (var r2 = hIdx + 1; r2 < rows.length; r2++) {
      var row = rows[r2] || [];
      var kelas = teks(row[0]).toUpperCase(), nis = teks(row[1]), nama = teks(row[2]);
      if (!kelas || !nis || !nama) continue;
      var vals = {};
      kolom.forEach(function (k) {
        var n = angka(row[k.idx]);
        if (!isNaN(n)) vals[k.idx] = n;
      });
      siswa.push({ kelas: kelas, nis: nis, nama: nama, vals: vals, nilaiAkhirFile: nilaiAkhirIdx >= 0 ? angka(row[nilaiAkhirIdx]) : NaN });
    }
    if (!siswa.length) throw new Error('Tidak ada baris siswa yang terbaca (kolom Kelas, NIS, dan Nama harus terisi).');
    return { kolom: kolom, siswa: siswa, dilewati: dilewati };
  }

  // ---------------------------------------------------------------
  // 2) Simpan ke database dengan format yang sama seperti Buku Nilai
  // ---------------------------------------------------------------
  async function proses(rows) {
    if (typeof currentUser === 'undefined' || !currentUser || currentUser.role !== 'guru') {
      throw new Error('Fitur ini hanya untuk akun Guru. Silakan login sebagai guru dulu.');
    }
    var parsed = parseRekap(rows);
    var guruId = currentUser._id;

    var allSiswa = await dbSiswa.allDocs({ include_docs: true });
    var siswaMap = {};
    allSiswa.rows.forEach(function (r) { siswaMap[r.id] = r.doc; });

    var allNilai = await dbNilai.allDocs({ include_docs: true });
    var sesiAda = {};
    allNilai.rows.forEach(function (r) {
      var d = r.doc;
      if (d.guru_id !== guruId || !MAP_KEY[d.kategori]) return;
      var key = d.kelas + '|' + d.kategori + '|' + teks(d.judul);
      (sesiAda[key] = sesiAda[key] || []).push(d);
    });
    Object.keys(sesiAda).forEach(function (k) { sesiAda[k].sort(function (a, b) { return tsDari(a) - tsDari(b); }); });

    var perKelas = {};
    parsed.siswa.forEach(function (s) { (perKelas[s.kelas] = perKelas[s.kelas] || []).push(s); });
    var kelasList = Object.keys(perKelas);

    var base = Date.now();
    var sesiTulis = [];
    var siswaTulis = {};
    var rk = { siswaBaru: 0, siswaPerbarui: 0, sesiBaru: 0, sesiPerbarui: 0, nilai: 0, cekTotal: 0, cekCocok: 0 };

    kelasList.forEach(function (kelas) {
      var daftar = perKelas[kelas];

      daftar.forEach(function (s) {
        var id = guruId + '_' + s.nis;
        var doc = siswaMap[id];
        if (doc) { rk.siswaPerbarui++; } else { doc = {}; rk.siswaBaru++; }
        doc._id = id;
        doc.guru_id = guruId; doc.guruNama = currentUser.name; doc.mapel = currentUser.mapel || '';
        doc.kelas = kelas; doc.nis = s.nis; doc.nama = s.nama;
        doc.absensi = doc.absensi || { H: 0, S: 0, I: 0, D: 0, A: 0 };
        doc.nilai = doc.nilai || { rataTugas: 0, aktif: 0, rataUjian: 0 };
        if (typeof doc.nilaiAkhir !== 'number') doc.nilaiAkhir = 0;
        doc.status = doc.status || 'Belum Dinilai';
        s.id = id; s.doc = doc;
        siswaTulis[id] = doc;
      });

      var kategoriAda = {};
      parsed.kolom.forEach(function (k) {
        var adaNilai = daftar.some(function (s) { return s.vals[k.idx] !== undefined; });
        if (!adaNilai) return;                  // kolom milik kelas lain / kosong untuk kelas ini
        kategoriAda[k.kategori] = true;

        var sesi = (sesiAda[kelas + '|' + k.kategori + '|' + k.judul] || [])[k.occ];
        if (sesi) {
          rk.sesiPerbarui++;
        } else {
          sesi = { _id: guruId + '_' + kelas + '_' + k.kategori + '_' + (base + k.idx), guru_id: guruId, kelas: kelas, kategori: k.kategori, judul: k.judul, data: {} };
          if (k.kategori !== 'aktif') sesi.tanggal = hariIniISO();
          rk.sesiBaru++;
        }
        sesi.data = sesi.data || {};

        daftar.forEach(function (s) {
          var v = s.vals[k.idx];
          if (v === undefined) return;          // sel kosong = biarkan apa adanya
          sesi.data[s.id] = v;
          if (sesi.belum) delete sesi.belum[s.id];
          var n = s.doc.nilai;
          n[MAP_KEY[k.kategori]] = n[MAP_KEY[k.kategori]] || {};
          n[MAP_KEY[k.kategori]][sesi._id] = v;
          rk.nilai++;
        });
        sesiTulis.push(sesi);
      });

      daftar.forEach(function (s) {
        var n = s.doc.nilai;
        if (kategoriAda.tugas) n.rataTugas = hitungRataRata(gabungkanNilaiTugas(n));
        if (kategoriAda.ujian) n.rataUjian = hitungRataRata(gabungkanNilaiUjian(n));
        if (kategoriAda.aktif) n.aktif = hitungRataRata(gabungkanNilaiAktif(n));
        s.doc.nilaiAkhir = hitungNilaiAkhir(n.rataTugas, n.aktif, n.rataUjian, s.doc.absensi);
        s.doc.status = hitungStatusKKM(s.doc.nilaiAkhir, s.doc.absensi.A || 0, kelas);
        if (!isNaN(s.nilaiAkhirFile)) {
          rk.cekTotal++;
          if (Math.abs(Number(s.doc.nilaiAkhir.toFixed(1)) - s.nilaiAkhirFile) < 0.05) rk.cekCocok++;
        }
      });
    });

    // akun login siswa (password awal = NIS) hanya untuk yang belum punya
    var allUsers = await dbUsers.allDocs({});
    var adaUser = {};
    allUsers.rows.forEach(function (r) { adaUser[r.id] = true; });
    var userBaru = [];
    parsed.siswa.forEach(function (s) {
      if (adaUser[s.nis]) return;
      adaUser[s.nis] = true;
      userBaru.push({ _id: s.nis, role: 'siswa', name: s.nama, password: s.nis });
    });

    await dbNilai.putBulk(sesiTulis);
    await dbSiswa.putBulk(Object.keys(siswaTulis).map(function (id) { return siswaTulis[id]; }));
    if (userBaru.length) await dbUsers.putBulk(userBaru);

    rk.kelas = kelasList;
    rk.dilewati = parsed.dilewati;
    return rk;
  }

  // ---------------------------------------------------------------
  // 3) Tampilan: kartu di tab "Rekap & Data Siswa"
  // ---------------------------------------------------------------
  function pasangKartu() {
    if (typeof document === 'undefined' || document.getElementById('kartu-impor-rekap-nilai')) return;
    var area = document.getElementById('paste-pdf-area');
    var grid = area && area.closest ? area.closest('.grid') : null;
    var induk = document.getElementById('subtab-guru-siswa');
    if (!grid && !induk) return;

    var kartu = document.createElement('div');
    kartu.id = 'kartu-impor-rekap-nilai';
    kartu.className = 'bg-white p-6 rounded-3xl shadow-[0_2px_12px_rgba(0,0,0,0.03)] border border-slate-200/60';
    kartu.innerHTML =
      '<h3 class="font-extrabold text-sm text-slate-800 mb-2 flex items-center gap-2">' +
        '<span class="w-6 h-6 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center text-xs">3</span>' +
        'Impor Rekap Nilai dari Excel' +
      '</h3>' +
      '<p class="text-[11px] text-slate-500 mb-3 leading-relaxed">' +
        'Pilih file <strong>Rekap Nilai (.xlsx)</strong> hasil unduhan dari menu Download Data. ' +
        'Siswa, kolom Tugas/Ujian/Keaktifan, dan semua nilainya langsung tercatat dan muncul di tabel ini. ' +
        'Aman diulang: kolom yang sama diperbarui, tidak dobel.' +
      '</p>' +
      '<input type="file" id="input-impor-rekap-nilai" accept=".xlsx,.xls" ' +
        'class="w-full text-xs file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-emerald-600 file:text-white hover:file:bg-emerald-700 file:cursor-pointer">' +
      '<div id="status-impor-rekap-nilai" class="mt-3 text-xs font-semibold text-slate-600 leading-relaxed whitespace-pre-line"></div>';

    if (grid) grid.insertAdjacentElement('afterend', kartu); else induk.appendChild(kartu);

    var input = document.getElementById('input-impor-rekap-nilai');
    var statusEl = document.getElementById('status-impor-rekap-nilai');
    input.addEventListener('change', async function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var setStatus = function (t, warna) { statusEl.textContent = t; statusEl.style.color = warna || ''; };
      input.disabled = true;
      setStatus('⏳ Membaca file ' + file.name + '...', '#4f46e5');
      try {
        if (typeof XLSX === 'undefined') throw new Error('Pustaka Excel belum termuat. Periksa koneksi internet lalu muat ulang halaman.');
        var buf = await file.arrayBuffer();
        var wb = XLSX.read(buf, { type: 'array' });
        var ws = wb.Sheets[wb.SheetNames[0]];
        var rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });

        setStatus('⏳ Menyimpan ke database...', '#4f46e5');
        var rk = await proses(rows);

        var baris = [
          '✅ Selesai! ' + (rk.siswaBaru + rk.siswaPerbarui) + ' siswa (' + rk.siswaBaru + ' baru, ' + rk.siswaPerbarui + ' diperbarui) di kelas ' + rk.kelas.join(', ') + '.',
          '• ' + (rk.sesiBaru + rk.sesiPerbarui) + ' kolom penilaian tercatat (' + rk.sesiBaru + ' baru, ' + rk.sesiPerbarui + ' diperbarui), ' + rk.nilai + ' nilai disimpan.'
        ];
        if (rk.cekTotal) {
          baris.push('• Nilai Akhir sama dengan file: ' + rk.cekCocok + ' dari ' + rk.cekTotal + ' siswa.' +
            (rk.cekCocok < rk.cekTotal ? ' Sisanya berbeda karena absensi belum ikut terimpor, bobot nilai di pengaturan berbeda, atau angka ringkasan di file lama belum terhitung ulang.' : ''));
        }
        if (rk.dilewati.length) baris.push('• Kolom dilewati (judul tidak berawalan 📝/🎯/🙋): ' + rk.dilewati.join(', '));
        setStatus(baris.join('\n'), '#047857');

        try { if (rk.kelas.length === 1) filterKelasAktif = rk.kelas[0]; } catch (e) {}
        if (typeof renderTabelGuru === 'function') await renderTabelGuru();
      } catch (err) {
        setStatus('❌ Gagal mengimpor: ' + (err && err.message ? err.message : err), '#e11d48');
      } finally {
        input.disabled = false;
        input.value = '';
      }
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pasangKartu);
    else pasangKartu();
  }

  // dipakai juga untuk pengujian
  (typeof globalThis !== 'undefined' ? globalThis : window).imporRekapNilai = { parseRekap: parseRekap, proses: proses };
})();
