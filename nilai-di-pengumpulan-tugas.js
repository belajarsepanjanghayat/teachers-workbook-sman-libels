/*
  Nilai langsung di menu "Pengumpulan Tugas"  ->  otomatis masuk Buku Nilai
  Portal Terpadu SMAN 15 Bandung

  Pasang: taruh file ini sejajar index.html, lalu tambahkan SATU baris ini
  (setelah baris impor-rekap-nilai.js, tepat sebelum </body>):

      <script src="nilai-di-pengumpulan-tugas.js"></script>

  Cara kerja:
  - Di setiap tugas, tiap siswa punya kotak nilai (0-100). Begitu diisi (Enter / pindah kotak),
    nilai tersimpan otomatis dan langsung muncul sebagai kolom di tab "Buku Nilai" kelasnya,
    ikut masuk rata-rata Tugas, Nilai Akhir, dan Status siswa.
  - Tugas dari "Materi & GDrive" otomatis dibuatkan kolom Buku Nilai berjudul sama
    (satu kolom per kelas). Nilai lama yang dulu disimpan lewat tombol "Simpan" ikut dipindahkan.
  - Siswa yang mengumpulkan di kertas / belum upload juga bisa diberi nilai di sini.
  - Mengosongkan kotak nilai = menghapus nilainya dari Buku Nilai.
  - "Kembalikan" juga mengosongkan nilai tugas itu di Buku Nilai.
*/
(function () {
  'use strict';

  var MAP_KEY = { tugas: 'riwayatTugasMassal', ujian: 'riwayatUjianMassal', aktif: 'riwayatAktifMassal' };
  var reg = {};          // key baris -> konteks (tipe, materi/sesi, siswa, sub, nilai)
  var seq = 0;
  var cacheSesi = {};    // id sesi Buku Nilai -> dokumen
  var antrian = Promise.resolve();

  // Semua penyimpanan dijalankan berurutan supaya dua nilai yang diisi cepat-cepat tidak saling menimpa
  function enqueue(fn) {
    var p = antrian.then(fn);
    antrian = p.catch(function () {});
    return p;
  }

  function esc(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function tsDari(id) {
    var n = Number(String(id).split('_').pop());
    return isNaN(n) ? Date.now() : n;
  }

  function hariIniISO() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // ---------- kolom Buku Nilai untuk tugas dari Materi & GDrive ----------
  function idSesiMateri(m, kelas) {
    return currentUser._id + '_' + kelas + '_tugas_' + tsDari(m._id);   // deterministik: tidak pernah dobel
  }

  function sesiBaruMateri(m, kelas) {
    var tgl = /^\d{4}-\d{2}-\d{2}/.test(String(m.buka || '')) ? String(m.buka).slice(0, 10) : hariIniISO();
    return { _id: idSesiMateri(m, kelas), guru_id: currentUser._id, kelas: kelas, kategori: 'tugas',
             judul: m.judul, tanggal: tgl, data: {}, materiId: m._id };
  }

  function sesiUntuk(r, boleBuat) {
    if (r.tipe === 'sesi') return r.sesi;
    var id = idSesiMateri(r.materi, r.siswa.kelas);
    if (!cacheSesi[id] && boleBuat) cacheSesi[id] = sesiBaruMateri(r.materi, r.siswa.kelas);
    return cacheSesi[id] || null;
  }

  function hitungUlang(s, kategori) {
    var n = s.nilai;
    if (kategori === 'ujian') n.rataUjian = hitungRataRata(gabungkanNilaiUjian(n));
    else if (kategori === 'aktif') n.aktif = hitungRataRata(gabungkanNilaiAktif(n));
    else n.rataTugas = hitungRataRata(gabungkanNilaiTugas(n));
    s.nilaiAkhir = hitungNilaiAkhir(n.rataTugas, n.aktif, n.rataUjian, s.absensi);
    s.status = hitungStatusKKM(s.nilaiAkhir, s.absensi.A || 0, s.kelas);
  }

  // Menerapkan nilai (angka, atau null = kosongkan) ke sesi Buku Nilai + dokumen siswa, di memori saja
  function terapkanMem(r, val) {
    var s = r.siswa, sid = s._id;
    s.nilai = s.nilai || { rataTugas: 0, aktif: 0, rataUjian: 0 };
    s.absensi = s.absensi || { H: 0, S: 0, I: 0, D: 0, A: 0 };
    var sesi = sesiUntuk(r, val !== null);
    var kunciUpload = r.tipe === 'materi' ? r.materi._id : (sesi && sesi._id);

    if (sesi) {
      sesi.data = sesi.data || {};
      if (val === null) delete sesi.data[sid]; else sesi.data[sid] = val;
      if (sesi.belum) delete sesi.belum[sid];
      var mk = MAP_KEY[sesi.kategori];
      s.nilai[mk] = s.nilai[mk] || {};
      if (val === null) delete s.nilai[mk][sesi._id]; else s.nilai[mk][sesi._id] = val;
    }
    // nilai lama format "riwayatTugasUpload" dicabut supaya tidak terhitung dua kali
    if (kunciUpload && s.nilai.riwayatTugasUpload) delete s.nilai.riwayatTugasUpload[kunciUpload];
    hitungUlang(s, sesi ? sesi.kategori : 'tugas');
    return sesi;
  }

  function invalidasiBukuNilai() {
    try { spreadsheetSiswaCache = {}; spreadsheetSesiCache = {}; } catch (e) {}
  }

  // ---------- tampilan ----------
  function badgeHtml(sub, nilai) {
    if (nilai !== null && nilai !== undefined) {
      return '<span class="text-[10px] font-extrabold bg-emerald-50 text-emerald-600 px-2.5 py-1 rounded-full border border-emerald-200 shrink-0">✅ Sudah Dinilai</span>';
    }
    if (sub) return badgeStatusSub(sub);
    return '<span class="text-[10px] font-extrabold bg-slate-100 text-slate-400 px-2.5 py-1 rounded-full border border-slate-200 shrink-0">Belum upload</span>';
  }

  function barisHtml(key, namaTampil, sub, nilai) {
    var fileHtml = sub
      ? '<button onclick="bukaFileTugas(\'' + sub._id + '\')" class="text-[11px] text-[#1a73e8] hover:underline font-semibold truncate block text-left max-w-full">📎 ' + esc(sub.fileName || 'Lihat file') + '</button>'
      : '<p class="text-[11px] text-slate-400 font-semibold">Belum ada file diupload</p>';
    var catatan = (sub && sub.status === 'Dikembalikan' && sub.catatanGuru)
      ? '<p class="text-[10px] text-amber-700 font-semibold mt-0.5">Catatan: ' + esc(sub.catatanGuru) + '</p>' : '';
    var tombolKembali = sub
      ? '<button onclick="ptKembalikan(\'' + key + '\', this)" class="px-2.5 py-1.5 bg-white hover:bg-amber-50 text-amber-700 text-[10px] font-bold rounded-lg border border-amber-300 transition">↩️ Kembalikan</button>'
      : '';
    var adaNilai = nilai !== null && nilai !== undefined;
    return '' +
      '<div class="p-3 rounded-xl border border-slate-100 space-y-2 ' + (sub ? 'bg-white' : 'bg-slate-50/60') + '">' +
        '<div class="flex items-start justify-between gap-2">' +
          '<div class="min-w-0"><p class="font-bold text-xs text-slate-800 truncate">' + namaTampil + '</p>' + fileHtml + catatan + '</div>' +
          '<span id="pt-badge-' + key + '">' + badgeHtml(sub, nilai) + '</span>' +
        '</div>' +
        '<div class="flex flex-wrap items-center gap-2">' +
          '<span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Nilai</span>' +
          '<input type="number" min="0" max="100" step="any" id="pt-in-' + key + '" value="' + (adaNilai ? nilai : '') + '" placeholder="0-100" ' +
            'onchange="ptSimpan(\'' + key + '\', this)" onkeydown="if(event.key===\'Enter\'){this.blur();}" ' +
            'class="w-20 p-1.5 text-center border rounded-lg text-xs font-bold bg-slate-50 focus:bg-white focus:ring-2 focus:ring-[#1a73e8]/20 focus:outline-none">' +
          tombolKembali +
          '<span id="pt-info-' + key + '" class="text-[10px] font-semibold ' + (adaNilai ? 'text-emerald-600' : 'text-slate-400') + '">' + (adaNilai ? '✓ Tercatat di Buku Nilai' : '') + '</span>' +
        '</div>' +
      '</div>';
  }

  function setInfo(key, teksInfo, warna) {
    var el = document.getElementById('pt-info-' + key);
    if (!el) return;
    el.textContent = teksInfo;
    el.className = 'text-[10px] font-semibold ' + (warna === 'ok' ? 'text-emerald-600' : (warna === 'err' ? 'text-rose-600' : 'text-indigo-500'));
  }

  // ---------- aksi: simpan nilai ----------
  window.ptSimpan = function (key, el) {
    var r = reg[key];
    if (!r) return;
    var raw = String(el.value).trim().replace(',', '.');
    var val = raw === '' ? null : Number(raw);
    if (val !== null && (isNaN(val) || val < 0 || val > 100)) {
      alert('Nilai harus angka 0-100.');
      el.value = (r.nilai === null || r.nilai === undefined) ? '' : r.nilai;
      return;
    }
    if (val === r.nilai) return;
    setInfo(key, '⏳ Menyimpan...', 'wait');

    return enqueue(async function () {
      try {
        var sesi = terapkanMem(r, val);
        if (sesi) await dbNilai.put(sesi);
        await dbSiswa.put(r.siswa);
        if (r.sub) {
          r.sub.nilai = val;
          if (val !== null) r.sub.status = 'Sudah Dinilai';
          else if (r.sub.status === 'Sudah Dinilai') r.sub.status = 'Belum Dinilai';
          await dbTugas.put(r.sub);
        }
        r.nilai = val;
        invalidasiBukuNilai();
        var b = document.getElementById('pt-badge-' + key);
        if (b) b.innerHTML = badgeHtml(r.sub, val);
        var jam = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        setInfo(key, val === null ? '✓ Nilai dikosongkan (' + jam + ')' : '✓ Tersimpan & tampil di Buku Nilai (' + jam + ')', 'ok');
      } catch (err) {
        setInfo(key, '❌ Gagal menyimpan — periksa koneksi internet', 'err');
        await muat();   // sinkronkan ulang dari database
      }
    });
  };

  window.ptKembalikan = function (key, btn) {
    var r = reg[key];
    if (!r || !r.sub) return;
    var catatan = prompt('Kembalikan tugas ' + (r.sub.namaSiswa || r.sub.nis) + ' untuk diperbaiki?\n\nNilainya di Buku Nilai akan dikosongkan. Tulis catatan untuk siswa (boleh dikosongkan):', r.sub.catatanGuru || '');
    if (catatan === null) return;
    btn.disabled = true;
    enqueue(async function () {
      try {
        var sub = r.sub;
        sub.status = 'Dikembalikan'; sub.nilai = null;
        sub.catatanGuru = catatan.trim(); sub.waktuDikembalikan = new Date().toISOString();
        var sesi = terapkanMem(r, null);
        if (sesi) await dbNilai.put(sesi);
        await dbSiswa.put(r.siswa);
        await dbTugas.put(sub);
        invalidasiBukuNilai();
        alert('↩️ Tugas dikembalikan. Siswa akan melihat catatanmu dan bisa mengirim ulang.');
      } catch (err) {
        alert('❌ Gagal mengembalikan tugas. Detail: ' + (err && err.message ? err.message : err));
      }
      await muat();
    });
  };

  // ---------- memuat daftar ----------
  async function muat() {
    var cont = document.getElementById('list-pengumpulan-tugas');
    if (!cont) return;
    cont.innerHTML = '<p class="text-xs text-slate-400 font-semibold py-4">Memuat...</p>';
    reg = {}; seq = 0; cacheSesi = {};

    var guruId = currentUser._id;
    var hasil = await Promise.all([
      dbMateri.allDocs({ include_docs: true }), dbSiswa.allDocs({ include_docs: true }),
      dbTugas.allDocs({ include_docs: true }), dbNilai.allDocs({ include_docs: true })
    ]);
    var materiTugas = hasil[0].rows.map(function (r) { return r.doc; }).filter(function (d) { return d.guru_id === guruId && d.perluDikumpulkan; });
    var siswaGuru = hasil[1].rows.map(function (r) { return r.doc; }).filter(function (d) { return d.guru_id === guruId; });
    var subs = hasil[2].rows.map(function (r) { return r.doc; });
    var siswaMap = {};
    siswaGuru.forEach(function (s) { siswaMap[s._id] = s; });
    subs.forEach(function (s) { tugasFileCache[s._id] = s; });
    hasil[3].rows.map(function (r) { return r.doc; })
      .filter(function (d) { return d.guru_id === guruId && MAP_KEY[d.kategori]; })
      .forEach(function (d) { cacheSesi[d._id] = d; });

    var subMateri = {};
    subs.forEach(function (s) { (subMateri[s.materiId] = subMateri[s.materiId] || {})[s.nis] = s; });

    function siswaTerkait(m) {
      var kt = m.kelasTarget || ['SEMUA'];
      var daftar = kt.indexOf('SEMUA') >= 0 ? siswaGuru : siswaGuru.filter(function (s) { return kt.indexOf(s.kelas) >= 0; });
      return daftar.slice().sort(function (a, b) { return a.nama.localeCompare(b.nama); });
    }

    // 1) nilai lama (format riwayatTugasUpload) dipindahkan ke kolom Buku Nilai
    var sesiUbah = {}, siswaUbah = {}, dipindah = 0, notice = '';
    materiTugas.forEach(function (m) {
      siswaTerkait(m).forEach(function (s) {
        var up = s.nilai && s.nilai.riwayatTugasUpload;
        if (!up || up[m._id] === undefined) return;
        var r = { tipe: 'materi', materi: m, siswa: s, sub: (subMateri[m._id] || {})[s.nis] || null };
        var sesi = terapkanMem(r, Number(up[m._id]));
        sesiUbah[sesi._id] = sesi; siswaUbah[s._id] = s; dipindah++;
      });
    });
    if (dipindah) {
      try {
        await dbNilai.putBulk(Object.keys(sesiUbah).map(function (k) { return sesiUbah[k]; }));
        await dbSiswa.putBulk(Object.keys(siswaUbah).map(function (k) { return siswaUbah[k]; }));
        invalidasiBukuNilai();
        notice = '<div class="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-700">🔄 ' + dipindah + ' nilai tugas lama otomatis dipindahkan ke Buku Nilai.</div>';
      } catch (err) {
        notice = '<div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-700">⚠️ Gagal memindahkan nilai lama ke Buku Nilai — coba buka ulang tab ini.</div>';
      }
    }

    // 2) kartu per tugas dari Materi & GDrive
    var html = '';
    materiTugas.sort(function (a, b) { return String(b._id).localeCompare(String(a._id)); });
    materiTugas.forEach(function (m) {
      var terkait = siswaTerkait(m), subMap = subMateri[m._id] || {};
      var jmlUpload = 0, jmlNilai = 0, kelasSet = {};
      var rows = terkait.map(function (s) {
        var sub = subMap[s.nis] || null;
        var sesi = cacheSesi[idSesiMateri(m, s.kelas)];
        var nilai = (sesi && sesi.data && sesi.data[s._id] !== undefined) ? sesi.data[s._id] : null;
        if (sub) jmlUpload++;
        if (nilai !== null) jmlNilai++;
        kelasSet[s.kelas] = true;
        var key = 'r' + (++seq);
        reg[key] = { tipe: 'materi', materi: m, siswa: s, sub: sub, nilai: nilai };
        var nama = esc(s.nama) + (Object.keys(kelasSet).length > 1 || (m.kelasTarget || ['SEMUA']).length > 1 ? ' <span class="text-[10px] text-slate-400 font-semibold">(' + esc(s.kelas) + ')</span>' : '');
        return barisHtml(key, nama, sub, nilai);
      }).join('');
      var kt = m.kelasTarget || ['SEMUA'];
      var tombolBuku = Object.keys(kelasSet).sort().map(function (k) {
        return '<button onclick="keBukuNilai(this.dataset.k)" data-k="' + esc(k) + '" class="px-2.5 py-1.5 bg-[#1a73e8] hover:bg-[#1557b0] text-white text-[10px] font-bold rounded-lg transition">📊 Buku Nilai ' + esc(k) + '</button>';
      }).join(' ');
      html += '' +
        '<div class="border border-slate-200/70 rounded-2xl p-4">' +
          '<div class="flex flex-wrap justify-between items-start gap-2 mb-1">' +
            '<div><h4 class="font-extrabold text-sm text-slate-800">' + esc(m.judul) + '</h4>' +
              '<p class="text-[10px] text-indigo-500 font-bold mt-0.5">🏫 ' + (kt.indexOf('SEMUA') >= 0 ? 'Semua Kelas' : esc(kt.join(', '))) + '</p></div>' +
            '<span class="text-[10px] font-extrabold bg-blue-50 text-blue-600 px-2.5 py-1 rounded-full border border-blue-100 shrink-0">' + jmlUpload + '/' + terkait.length + ' sudah upload • ' + jmlNilai + ' dinilai</span>' +
          '</div>' +
          '<p class="text-[10px] text-slate-400 font-semibold mb-3">Nilai yang diisi di sini otomatis masuk ke kolom “' + esc(m.judul) + '” di Buku Nilai.</p>' +
          '<div class="space-y-2">' + (rows || '<p class="text-xs text-slate-400 font-semibold py-2">Belum ada siswa di kelas ini.</p>') + '</div>' +
          (tombolBuku ? '<div class="flex flex-wrap gap-1.5 mt-3">' + tombolBuku + '</div>' : '') +
        '</div>';
    });

    // 3) upload yang menempel pada kolom Buku Nilai buatan guru sendiri
    var perSesi = {};
    subs.filter(function (t) { return t.guru_id === guruId && cacheSesi[t.materiId] && !cacheSesi[t.materiId].materiId; })
        .forEach(function (t) { (perSesi[t.materiId] = perSesi[t.materiId] || []).push(t); });
    var idSesiList = Object.keys(perSesi);
    if (idSesiList.length) html += '<h4 class="font-extrabold text-xs text-slate-500 uppercase tracking-wider pt-2">Upload dari Kolom Buku Nilai</h4>';
    idSesiList.forEach(function (sid) {
      var sesi = cacheSesi[sid];
      var rows = perSesi[sid].sort(function (a, b) { return String(a.namaSiswa || '').localeCompare(String(b.namaSiswa || '')); }).map(function (t) {
        var s = siswaMap[guruId + '_' + t.nis];
        if (!s) {
          return '<div class="p-3 rounded-xl bg-white border border-slate-100 text-[11px] font-semibold text-slate-400">' + esc(t.namaSiswa || t.nis) + ' — data siswa sudah dihapus dari rekap</div>';
        }
        var nilai = (sesi.data && sesi.data[s._id] !== undefined) ? sesi.data[s._id] : null;
        var key = 'r' + (++seq);
        reg[key] = { tipe: 'sesi', sesi: sesi, siswa: s, sub: t, nilai: nilai };
        return barisHtml(key, esc(s.nama), t, nilai);
      }).join('');
      html += '' +
        '<div class="border border-amber-200 bg-amber-50/40 rounded-2xl p-4">' +
          '<div class="flex justify-between items-center mb-3 gap-3">' +
            '<div><h4 class="font-extrabold text-sm text-slate-800">' + esc(sesi.judul) + '</h4>' +
              '<p class="text-[10px] text-indigo-500 font-bold mt-0.5">🏫 ' + esc(sesi.kelas) + ' • ' + esc(sesi.kategori) + '</p></div>' +
            '<button onclick="keBukuNilai(this.dataset.k)" data-k="' + esc(sesi.kelas) + '" class="shrink-0 px-3 py-1.5 bg-[#1a73e8] hover:bg-[#1557b0] text-white text-[10px] font-bold rounded-lg transition">📊 Buka Buku Nilai</button>' +
          '</div>' +
          '<div class="space-y-2">' + rows + '</div>' +
        '</div>';
    });

    if (!html) {
      html = '<p class="text-xs text-slate-400 font-semibold py-4">Belum ada tugas yang perlu dikumpulkan. Centang “📥 Ini tugas” saat menerbitkan materi baru di tab Materi &amp; GDrive.</p>';
    }
    cont.innerHTML = notice + html;
  }

  // ---------- pasang ke aplikasi ----------
  if (typeof loadPengumpulanTugas === 'function') loadPengumpulanTugas = muat;

  // Tampilan siswa/ortu: kolom Buku Nilai yang tertaut ke tugas GDrive disembunyikan,
  // supaya tugas yang sama tidak muncul dua kali (tugasnya sudah tampil dari Materi & GDrive).
  if (typeof buildChecklistItems === 'function') {
    var asliBuild = buildChecklistItems;
    buildChecklistItems = function (mapelDoc, nilaiDocs, materiDocs, submissionMap) {
      return asliBuild(mapelDoc, (nilaiDocs || []).filter(function (d) { return !d.materiId; }), materiDocs, submissionMap);
    };
  }

  // untuk pengujian
  (typeof globalThis !== 'undefined' ? globalThis : window).nilaiPengumpulan = { muat: muat, reg: function () { return reg; } };
})();
