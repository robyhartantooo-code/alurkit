/* Hartom – modul printer thermal Bluetooth (BLE) 58mm, perintah ESC/POS.
   Dipakai oleh Kasir. Sudah lolos uji di Iware C-5813 (RPP02N) lewat Chrome Android.
   Catatan: Web Bluetooth butuh HTTPS + Chrome/Edge; tidak tersedia di iPhone Safari. */
(function () {
  'use strict';
  const SERVICES = [
    0x18f0, 0xff00, 0xffe0, 0xfee7, 0xae30, 0xae3a, 0xff12,
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455'
  ];
  const COLS = 32, DOTS = 384;
  let dev = null, chr = null, prefChar = null, chunk = 100, queue = Promise.resolve();
  const listeners = [];
  const emit = () => listeners.forEach(f => { try { f(api.connected()); } catch (e) {} });
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function pickChar(server) {
    const services = await server.getPrimaryServices();
    let first = null;
    for (const s of services) {
      let cs = []; try { cs = await s.getCharacteristics(); } catch (e) { continue; }
      for (const c of cs) {
        if (!(c.properties.write || c.properties.writeWithoutResponse)) continue;
        if (prefChar && c.uuid === prefChar) return c;      // pakai saluran yang terakhir berhasil
        if (!first) first = c;
      }
    }
    if (!first) throw new Error('Saluran tulis tidak ditemukan (printer bukan BLE?)');
    return first;
  }
  async function attach(d) {
    dev = d;
    if (!d._hartom) { d._hartom = 1; d.addEventListener('gattserverdisconnected', () => { chr = null; emit(); }); }
    const server = await d.gatt.connect();
    chr = await pickChar(server);
    emit();
    return { name: d.name || 'Printer', id: d.id, char: chr.uuid };
  }

  const api = {
    supported: () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice),
    connected: () => !!(chr && dev && dev.gatt.connected),
    name: () => (dev && dev.name) || '',
    onChange: f => listeners.push(f),
    config(c) { if (c) { prefChar = c.char || null; chunk = +c.chunk || 100; } },
    // Wajib dipanggil dari ketukan tombol (aturan browser): memunculkan daftar perangkat
    async connect() {
      const d = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
      return attach(d);
    },
    // Sambung ulang tanpa memilih lagi, kalau browser masih mengingat perangkatnya
    async ensure(saved) {
      if (api.connected()) return true;
      try {
        if (dev) { await attach(dev); return true; }
        if (saved && saved.id && navigator.bluetooth && navigator.bluetooth.getDevices) {
          const list = await navigator.bluetooth.getDevices();
          const d = list.find(x => x.id === saved.id);
          if (d) { await attach(d); return true; }
        }
      } catch (e) { /* jatuh ke false */ }
      return false;
    },
    disconnect() { try { dev && dev.gatt.disconnect(); } catch (e) {} },
    // Kirim berurutan (antrean) supaya dua struk tidak tercampur
    send(bytes) {
      const job = queue.then(async () => {
        if (!api.connected()) throw new Error('Printer belum tersambung');
        const noResp = chr.properties.writeWithoutResponse && chr.writeValueWithoutResponse;
        for (let i = 0; i < bytes.length; i += chunk) {
          const part = bytes.slice(i, i + chunk);
          if (noResp) { await chr.writeValueWithoutResponse(part); await sleep(chunk >= 100 ? 25 : 8); }
          else await (chr.writeValueWithResponse ? chr.writeValueWithResponse(part) : chr.writeValue(part));
        }
      });
      queue = job.catch(() => {});
      return job;
    },
    // Cadangan tanpa Web Bluetooth: aplikasi RawBT (Android)
    rawbt(bytes) {
      let s = ''; bytes.forEach(x => s += String.fromCharCode(x));
      location.href = 'intent:base64,' + btoa(s) + '#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;';
    }
  };

  /* ===== Penyusun ESC/POS ===== */
  const ascii = s => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e\n]/g, '?');
  function wrap(s, w) {
    const out = [];
    for (const para of ascii(s).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        let wd = word;
        while (wd.length > w) { if (line) { out.push(line); line = ''; } out.push(wd.slice(0, w)); wd = wd.slice(w); }
        if (!line) line = wd; else if ((line + ' ' + wd).length <= w) line += ' ' + wd; else { out.push(line); line = wd; }
      }
      out.push(line);
    }
    return out;
  }
  function Esc() {
    const b = [];
    const e = {
      raw: (...x) => { b.push(...x); return e; },
      init: () => e.raw(0x1b, 0x40),
      align: n => e.raw(0x1b, 0x61, n),
      bold: on => e.raw(0x1b, 0x45, on ? 1 : 0),
      font: n => e.raw(0x1b, 0x4d, n), // 0 = huruf normal, 1 = Font B (kecil, ±42 huruf/baris)
      size: (w, h) => e.raw(0x1d, 0x21, ((w - 1) << 4) | (h - 1)),
      text: s => { for (const ch of ascii(s)) b.push(ch.charCodeAt(0)); return e; },
      line: s => e.text((s || '') + '\n'),
      wrapped: (s, w = COLS) => { wrap(s, w).forEach(l => e.line(l)); return e; },
      lr: (l, r) => { l = ascii(l); r = ascii(r); const room = COLS - r.length - 1; if (l.length > room) { e.line(l); l = ''; } return e.line(l + ' '.repeat(COLS - l.length - r.length) + r); },
      hr: () => e.line('-'.repeat(COLS)),
      feed: n => e.raw(0x1b, 0x64, n),
      logo: lg => { // lg = {w (titik, kelipatan 8), h, d (base64 1-bit)}
        if (!lg || !lg.d) return e;
        const bin = atob(lg.d), wb = lg.w / 8, BAND = 48;
        e.align(1);
        for (let y0 = 0; y0 < lg.h; y0 += BAND) {
          const h = Math.min(BAND, lg.h - y0);
          e.raw(0x1d, 0x76, 0x30, 0x00, wb & 255, wb >> 8, h & 255, h >> 8);
          for (let i = y0 * wb; i < (y0 + h) * wb; i++) b.push(bin.charCodeAt(i));
        }
        return e;
      },
      bytes: () => new Uint8Array(b)
    };
    return e;
  }
  const rp = n => (n < 0 ? '-' : '') + 'Rp' + Math.abs(Math.round(n || 0)).toLocaleString('id-ID');
  const pad = n => String(n).padStart(2, '0');
  const waktu = ts => { const d = new Date(ts); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };

  // Judul: huruf besar kalau muat 16 karakter, kalau lebih: tinggi saja & dibungkus 32 karakter
  function title(e, s) {
    s = ascii(s).trim();
    e.align(1).bold(true);
    if (s.length <= 16) e.size(2, 2).line(s); else { e.size(1, 2); wrap(s, COLS).forEach(l => e.line(l)); }
    return e.size(1, 1).bold(false);
  }

  /* Struk pembeli. st = {nama, penutup, logo, demo} */
  api.receipt = function (o, st, opt) {
    opt = opt || {};
    const e = Esc().init();
    if (st.logo) e.logo(st.logo);
    title(e, st.nama || 'Kasir');
    e.line(waktu(o.waktu));
    if (opt.ulang) e.line('(cetak ulang)');
    if (st.demo) e.bold(true).line('*** VERSI DEMO ***').bold(false);
    e.hr().line('No. Antrean').bold(true).size(3, 3).line(String(o.no)).size(1, 1).bold(false).align(0).hr();
    for (const it of o.items) { e.wrapped(it.nama); e.lr('  ' + it.qty + ' x ' + rp(it.harga), rp(it.qty * it.harga)); if (it.note) e.wrapped('  * ' + it.note); }
    if (o.catatan) e.wrapped('Catatan: ' + o.catatan);
    e.hr().bold(true).size(1, 2).lr('TOTAL', rp(o.total)).size(1, 1).bold(false);
    if (o.metode === 'tunai') e.lr('Tunai', rp(o.bayar)).lr('Kembali', rp(o.kembali)); else e.lr('Bayar', 'QRIS');
    if (o.status === 'batal') e.align(1).bold(true).line('*** DIBATALKAN ***').bold(false).align(0);
    e.hr().align(1);
    if (st.penutup) e.wrapped(st.penutup);
    if (st.demo) e.line('Struk dari versi demo Hartom POS');
    e.font(1).line('Powered by Hartom POS').font(0).feed(4);
    return e.bytes();
  };

  /* Garis potong + dorong kertas, supaya struk bisa disobek rapi sebelum tiket dapur keluar */
  api.cutLine = function () {
    return Esc().init().align(1).line('- - - - potong di sini - - - -').feed(3).bytes();
  };

  /* Tiket dapur: tanpa harga, nomor & menu besar */
  api.kitchen = function (o) {
    const e = Esc().init().align(1).bold(true).line('TIKET DAPUR').size(3, 3).line('#' + o.no).size(1, 1).bold(false)
      .line(waktu(o.waktu)).align(0).hr();
    for (const it of o.items) { e.bold(true).size(1, 2); wrap(it.qty + 'x ' + it.nama, COLS).forEach(l => e.line(l)); e.size(1, 1); if (it.note) wrap('  > ' + it.note, COLS).forEach(l => e.line(l)); e.bold(false); }
    if (o.catatan) { e.hr().bold(true); e.wrapped('CATATAN: ' + o.catatan); e.bold(false); }
    e.hr().feed(4);
    return e.bytes();
  };

  api.test = function (st) {
    const e = Esc().init();
    if (st.logo) e.logo(st.logo);
    title(e, st.nama || 'Kasir');
    return e.line('Printer tersambung').line(waktu(Date.now())).line('12345678901234567890123456789012').feed(4).bytes();
  };

  /* Gambar logo -> 1-bit untuk printer. Lebar maks 256 titik (±4cm), tinggi maks 160. */
  api.logoFromImage = function (img, maxW) {
    maxW = maxW || 256;
    let w = Math.min(maxW, img.naturalWidth || img.width), h = Math.round(w * (img.naturalHeight || img.height) / (img.naturalWidth || img.width));
    if (h > 160) { h = 160; w = Math.round(h * (img.naturalWidth || img.width) / (img.naturalHeight || img.height)); }
    w = Math.max(8, Math.floor(w / 8) * 8);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data, wb = w / 8; let s = '';
    for (let y = 0; y < h; y++) for (let xb = 0; xb < wb; xb++) {
      let v = 0;
      for (let bit = 0; bit < 8; bit++) {
        const i = (y * w + xb * 8 + bit) * 4;
        if (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] < 140) v |= 0x80 >> bit;
      }
      s += String.fromCharCode(v);
    }
    return { w, h, d: btoa(s) };
  };
  // Pratinjau logo 1-bit ke canvas (untuk ditampilkan di Pengaturan)
  api.drawLogo = function (cv, lg) {
    cv.width = lg.w; cv.height = lg.h;
    const g = cv.getContext('2d'), im = g.createImageData(lg.w, lg.h), bin = atob(lg.d), wb = lg.w / 8;
    for (let y = 0; y < lg.h; y++) for (let x = 0; x < lg.w; x++) {
      const on = bin.charCodeAt(y * wb + (x >> 3)) & (0x80 >> (x & 7)), i = (y * lg.w + x) * 4, c = on ? 0 : 255;
      im.data[i] = im.data[i + 1] = im.data[i + 2] = c; im.data[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
  };

  window.HartomPrinter = api;
})();
