import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform, pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';

const PROJE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ISTEMCI_KLASORU = path.join(PROJE, 'istemci');
const MEDYA_KLASORU = path.join(PROJE, 'medya');

const argumanAl = (ad, varsayilan) => {
  const i = process.argv.indexOf(`--${ad}`);
  return i > -1 ? process.argv[i + 1] : varsayilan;
};

const PORT = Number(argumanAl('port', 8080));
let hizSiniriKbps = Number(argumanAl('hiz', 0));
let gecikmeMs = Number(argumanAl('gecikme', 0));

const MIME_TURLERI = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mpd': 'application/dash+xml',
  '.mp4': 'video/mp4',
  '.m4s': 'video/iso.segment',
};

let hatninBosalacagiAn = 0;

function hattiRezerveEt(bayt) {
  const simdi = performance.now();
  const baytPerMs = (hizSiniriKbps * 1000) / 8 / 1000;
  const baslangic = hatninBosalacagiAn > simdi - 100 ? hatninBosalacagiAn : simdi;
  hatninBosalacagiAn = baslangic + bayt / baytPerMs;
  return hatninBosalacagiAn - simdi;
}

class HizSinirlayici extends Transform {
  _transform(parca, _kodlama, bitti) {
    if (!hizSiniriKbps) {
      this.push(parca);
      return bitti();
    }
    const DILIM = 16 * 1024;
    let ofset = 0;
    const sonrakiDilim = () => {
      if (this.destroyed) return;
      if (ofset >= parca.length) return bitti();
      const dilim = parca.subarray(ofset, ofset + DILIM);
      ofset += dilim.length;
      setTimeout(() => {
        this.push(dilim);
        sonrakiDilim();
      }, hattiRezerveEt(dilim.length));
    };
    sonrakiDilim();
  }
}

const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

function corsBasliklariniEkle(yanit) {
  yanit.setHeader('Access-Control-Allow-Origin', '*');
  yanit.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  yanit.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  yanit.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, ETag');
}

function metinGonder(yanit, durum, icerik, tur = 'text/plain; charset=utf-8', ekBasliklar = {}) {
  const govde = Buffer.from(icerik, 'utf8');
  yanit.writeHead(durum, { 'Content-Type': tur, 'Content-Length': govde.length, ...ekBasliklar });
  yanit.end(govde);
}

const jsonGonder = (yanit, durum, nesne) =>
  metinGonder(yanit, durum, JSON.stringify(nesne), MIME_TURLERI['.json'], { 'Cache-Control': 'no-store' });

async function govdeyiOku(istek, sinir = 64 * 1024) {
  const parcalar = [];
  let toplam = 0;
  for await (const parca of istek) {
    toplam += parca.length;
    if (toplam > sinir) throw Object.assign(new Error('Gövde çok büyük'), { durum: 413 });
    parcalar.push(parca);
  }
  return Buffer.concat(parcalar).toString('utf8');
}

function guvenliYol(kok, goreliYol) {
  if (goreliYol.includes('\0')) return null;
  const tamYol = path.resolve(kok, '.' + path.posix.normalize('/' + goreliYol));
  if (tamYol !== kok && !tamYol.startsWith(kok + path.sep)) return null;
  return tamYol;
}

function araligiCoz(baslik, dosyaBoyu) {
  const eslesme = /^bytes=(\d*)-(\d*)$/.exec(baslik.trim());
  if (!eslesme) return null;
  const [, a, b] = eslesme;
  let bas, son;

  if (a === '' && b === '') return 'gecersiz';
  if (a === '') {
    const n = Number(b);
    if (n === 0) return 'gecersiz';
    bas = Math.max(0, dosyaBoyu - n);
    son = dosyaBoyu - 1;
  } else {
    bas = Number(a);
    son = b === '' ? dosyaBoyu - 1 : Math.min(Number(b), dosyaBoyu - 1);
  }
  if (bas >= dosyaBoyu || bas > son) return 'gecersiz';
  return { bas, son };
}

async function dosyaGonder(istek, yanit, dosyaYolu) {
  let bilgi;
  try {
    bilgi = await fsp.stat(dosyaYolu);
  } catch {
    return metinGonder(yanit, 404, 'Bulunamadı');
  }
  if (!bilgi.isFile()) return metinGonder(yanit, 404, 'Bulunamadı');

  const uzanti = path.extname(dosyaYolu).toLowerCase();
  const tur = MIME_TURLERI[uzanti] ?? 'application/octet-stream';

  const etag = `"${bilgi.size.toString(16)}-${Math.floor(bilgi.mtimeMs).toString(16)}"`;

  const onbellek = uzanti === '.mpd' ? 'no-cache'
    : uzanti === '.m4s' || uzanti === '.mp4' ? 'public, max-age=3600'
    : 'no-cache';

  const ortakBasliklar = {
    'Content-Type': tur,
    'Accept-Ranges': 'bytes',
    'ETag': etag,
    'Last-Modified': bilgi.mtime.toUTCString(),
    'Cache-Control': onbellek,
  };

  if (istek.headers['if-none-match'] === etag) {
    yanit.writeHead(304, ortakBasliklar);
    return yanit.end();
  }

  let bas = 0;
  let son = bilgi.size - 1;
  let durum = 200;
  const aralikBasligi = istek.headers.range;

  if (aralikBasligi) {
    const aralik = araligiCoz(aralikBasligi, bilgi.size);
    if (aralik === 'gecersiz') {
      yanit.writeHead(416, { ...ortakBasliklar, 'Content-Range': `bytes */${bilgi.size}` });
      return yanit.end();
    }
    if (aralik) {
      ({ bas, son } = aralik);
      durum = 206;
      ortakBasliklar['Content-Range'] = `bytes ${bas}-${son}/${bilgi.size}`;
    }
  }

  yanit.writeHead(durum, { ...ortakBasliklar, 'Content-Length': son - bas + 1 });
  if (istek.method === 'HEAD') return yanit.end();

  pipeline(
    fs.createReadStream(dosyaYolu, { start: bas, end: son }),
    new HizSinirlayici(),
    yanit,
    () => {}
  );
}

async function yonlendir(istek, yanit) {
  corsBasliklariniEkle(yanit);

  if (istek.method === 'OPTIONS') {
    yanit.writeHead(204);
    return yanit.end();
  }

  const url = new URL(istek.url, 'http://yerel');
  let yol;
  try {
    yol = decodeURIComponent(url.pathname);
  } catch {
    return metinGonder(yanit, 400, 'Hatalı adres');
  }

  if (gecikmeMs > 0) await bekle(gecikmeMs);

  if (yol === '/api/ag') {
    if (istek.method === 'POST') {
      const govde = JSON.parse((await govdeyiOku(istek)) || '{}');
      if (Number.isFinite(govde.hizKbps)) hizSiniriKbps = Math.max(0, govde.hizKbps);
      if (Number.isFinite(govde.gecikmeMs)) gecikmeMs = Math.max(0, govde.gecikmeMs);
      console.log(renk.sari(`⚙️  Ağ ayarı değişti: hız=${hizSiniriKbps || 'sınırsız'} kbps, gecikme=${gecikmeMs} ms`));
    }
    return jsonGonder(yanit, 200, { hizKbps: hizSiniriKbps, gecikmeMs });
  }

  if (istek.method !== 'GET' && istek.method !== 'HEAD') {
    return metinGonder(yanit, 405, 'İzin verilmeyen yöntem', undefined, { Allow: 'GET, HEAD, POST, OPTIONS' });
  }

  if (yol.startsWith('/medya/')) {
    const tam = guvenliYol(MEDYA_KLASORU, yol.slice('/medya/'.length));
    if (!tam) return metinGonder(yanit, 403, 'Yasak');
    return dosyaGonder(istek, yanit, tam);
  }

  const tam = guvenliYol(ISTEMCI_KLASORU, yol === '/' ? 'index.html' : yol);
  if (!tam) return metinGonder(yanit, 403, 'Yasak');
  return dosyaGonder(istek, yanit, tam);
}

const renk = {
  yesil: (m) => `\x1b[32m${m}\x1b[0m`,
  sari: (m) => `\x1b[33m${m}\x1b[0m`,
  kirmizi: (m) => `\x1b[31m${m}\x1b[0m`,
  mavi: (m) => `\x1b[36m${m}\x1b[0m`,
  gri: (m) => `\x1b[90m${m}\x1b[0m`,
};

function boyutYaz(bayt) {
  if (bayt == null) return '-';
  if (bayt < 1024) return `${bayt} B`;
  if (bayt < 1024 * 1024) return `${(bayt / 1024).toFixed(1)} KB`;
  return `${(bayt / 1024 / 1024).toFixed(2)} MB`;
}

function gunlugeYaz(istek, yanit, baslangic, iptalEdildi) {
  const sure = (performance.now() - baslangic).toFixed(0);
  const saat = new Date().toLocaleTimeString('tr-TR');
  const durum = yanit.statusCode;
  const durumMetni = iptalEdildi ? renk.kirmizi('İPTAL')
    : durum >= 400 ? renk.kirmizi(durum)
    : durum === 206 ? renk.mavi(durum)
    : durum === 304 ? renk.gri(durum)
    : renk.yesil(durum);
  const aralik = istek.headers.range ? renk.mavi(` [${istek.headers.range}]`) : '';
  const boyut = boyutYaz(Number(yanit.getHeader('content-length')) || null);
  const simge = istek.url.startsWith('/medya/') ? '📦' : '  ';
  console.log(`${renk.gri(saat)} ${simge} ${durumMetni} ${istek.method} ${istek.url}${aralik} ${boyut} ${sure}ms`);
}

const sunucu = http.createServer(async (istek, yanit) => {
  const baslangic = performance.now();

  yanit.on('close', () => gunlugeYaz(istek, yanit, baslangic, !yanit.writableFinished));

  try {
    await yonlendir(istek, yanit);
  } catch (hata) {
    console.error(renk.kirmizi(`💥 ${hata.stack}`));
    if (!yanit.headersSent) metinGonder(yanit, hata.durum ?? 500, 'Sunucu hatası');
    else yanit.destroy();
  }
});

sunucu.listen(PORT, () => {
  console.log(renk.yesil(`\n🚀 DASH benzeri sunucu çalışıyor:  http://localhost:${PORT}\n`));
  console.log(`   Manifest   : http://localhost:${PORT}/medya/manifest.mpd`);
  console.log(`   Hız sınırı : ${hizSiniriKbps ? hizSiniriKbps + ' kbps' : 'sınırsız'}`);
  console.log(`   Gecikme    : ${gecikmeMs} ms\n`);
  if (!fs.existsSync(path.join(MEDYA_KLASORU, 'manifest.mpd'))) {
    console.log(renk.sari('⚠️  medya/ klasörü boş! Önce: npm run ornek-video && npm run hazirla\n'));
  }
});
