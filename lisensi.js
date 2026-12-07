/* Hartom — verifikasi kode lisensi (offline).
   Kode = "HTM-" + base64url(JSON {t: nama toko, n: no. lisensi, i: tgl terbit, e: tgl habis | null}) + "." + base64url(tanda tangan ECDSA P-256).
   Aplikasi hanya menyimpan KUNCI PUBLIK (untuk memeriksa). Kunci privat (untuk membuat kode) hanya ada di alat generator milik penjual.
   Catatan jujur: ini pencegah, bukan pengaman mutlak — orang yang paham teknis bisa mengakali kode di browser. */
(function(){
  const PUB = {kty:'EC', crv:'P-256', x:'fmgQUBoCQlPXEFWdly2EE2aFQ5yzc4OlsqEqSXFXrEc', y:'R5JB6kZzWgkG-E7ePzni4LatlHEOfl4PKyO_ICP4No0'};
  const b64d = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while(s.length % 4) s += '='; const b = atob(s); const u = new Uint8Array(b.length); for(let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  let keyP = null;
  const key = () => keyP || (keyP = crypto.subtle.importKey('jwk', PUB, {name:'ECDSA', namedCurve:'P-256'}, false, ['verify']));
  const clean = c => String(c || '').replace(/\s+/g, '').replace(/^HTM-/i, '');
  async function verify(code){
    try{
      const [p, s] = clean(code).split('.');
      if(!p || !s) return null;
      const data = b64d(p);
      const ok = await crypto.subtle.verify({name:'ECDSA', hash:'SHA-256'}, await key(), b64d(s), data);
      if(!ok) return null;
      const d = JSON.parse(new TextDecoder().decode(data));
      if(!d || typeof d.t !== 'string' || !d.t.trim()) return null;
      if(d.e && new Date().toISOString().slice(0, 10) > d.e) return Object.assign(d, {habis:true});
      return d;
    }catch(e){ return null; }
  }
  window.HartomLic = {verify, DEMO_TRX:20, DEMO_MENU:3};
})();
