export class HttpHatasi extends Error {
  constructor(durum, url) {
    super(`HTTP ${durum}: ${url}`);
    this.name = 'HttpHatasi';
    this.durum = durum;
  }
}

export async function indir(url, { sinyal, aralik, ilerleme } = {}) {
  const baslangic = performance.now();

  const basliklar = {};
  if (aralik) basliklar.Range = `bytes=${aralik.bas}-${aralik.son}`;

  const yanit = await fetch(url, {
    signal: sinyal,
    headers: basliklar,
    cache: 'no-store',
  });

  const ttfbMs = performance.now() - baslangic;

  if (!yanit.ok) throw new HttpHatasi(yanit.status, url);

  if (aralik && yanit.status !== 206) {
    yanit.body?.cancel();
    throw new Error(`Sunucu Range isteğini desteklemiyor (206 yerine ${yanit.status} döndü): ${url}`);
  }

  const beklenen = Number(yanit.headers.get('Content-Length')) || null;

  const okuyucu = yanit.body.getReader();
  const parcalar = [];
  let toplam = 0;
  for (;;) {
    const { done, value } = await okuyucu.read();
    if (done) break;
    parcalar.push(value);
    toplam += value.length;
    ilerleme?.({ indirilen: toplam, beklenen, gecenMs: performance.now() - baslangic });
  }

  const veri = new Uint8Array(toplam);
  let ofset = 0;
  for (const p of parcalar) {
    veri.set(p, ofset);
    ofset += p.length;
  }

  return { veri, bayt: toplam, sureMs: performance.now() - baslangic, ttfbMs, durum: yanit.status };
}

export async function tekrarlayarakIndir(url, secenekler = {}, denemeSayisi = 3) {
  for (let deneme = 1; ; deneme++) {
    try {
      return await indir(url, secenekler);
    } catch (hata) {
      const kaliciHata = hata.name === 'AbortError' || (hata instanceof HttpHatasi && hata.durum < 500);
      if (kaliciHata || deneme >= denemeSayisi) throw hata;
      const bekleme = 500 * 2 ** (deneme - 1);
      console.warn(`İndirme hatası (${hata.message}), ${bekleme} ms sonra tekrar denenecek...`);
      await new Promise((r) => setTimeout(r, bekleme));
    }
  }
}
