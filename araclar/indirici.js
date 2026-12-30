import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argumanAl, ffmpegYolunuBul, ffmpegCalistir } from './ffmpeg-bul.js';

const PROJE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MPD_URL = argumanAl('url', 'http://localhost:8080/medya/manifest.mpd');
const ISTENEN_KALITE = argumanAl('kalite', null);
const CIKTI_KLASORU = path.join(PROJE, 'indirilenler');

function ozellik(etiket, ad) {
  return new RegExp(`\\b${ad}="([^"]*)"`).exec(etiket)?.[1] ?? null;
}

function mpdOku(xml, mpdUrl) {
  const temsilciler = [];

  for (const [setBlogu] of xml.matchAll(/<AdaptationSet\b[\s\S]*?<\/AdaptationSet>/g)) {
    const setEtiketi = /<AdaptationSet\b[^>]*>/.exec(setBlogu)[0];
    const tur = ozellik(setEtiketi, 'contentType') ?? ozellik(setEtiketi, 'mimeType')?.split('/')[0];

    for (const [blok] of setBlogu.matchAll(/<Representation\b[\s\S]*?<\/Representation>/g)) {
      const etiket = /<Representation\b[^>]*>/.exec(blok)[0];
      const baseUrl = /<BaseURL>([^<]+)<\/BaseURL>/.exec(blok)?.[1];
      const aralikAl = (m) => m.split('-').map(Number);
      temsilciler.push({
        tur,
        id: ozellik(etiket, 'id'),
        bant: Number(ozellik(etiket, 'bandwidth')),
        yukseklik: Number(ozellik(etiket, 'height')) || null,
        url: new URL(baseUrl, mpdUrl).href,
        init: aralikAl(ozellik(/<Initialization\b[^>]*>/.exec(blok)[0], 'range')),
        parcalar: [...blok.matchAll(/<SegmentURL\b[^>]*mediaRange="([^"]+)"/g)].map((m) => aralikAl(m[1])),
      });
    }
  }
  return temsilciler;
}

async function aralikIndir(url, [bas, son]) {
  const yanit = await fetch(url, { headers: { Range: `bytes=${bas}-${son}` } });
  if (yanit.status !== 206) throw new Error(`Range desteklenmiyor (HTTP ${yanit.status}): ${url}`);
  return Buffer.from(await yanit.arrayBuffer());
}

async function temsilciIndir(t, dosyaAdi) {
  const ciktiYolu = path.join(CIKTI_KLASORU, dosyaAdi);
  const parcalar = [await aralikIndir(t.url, t.init)];
  for (let i = 0; i < t.parcalar.length; i++) {
    parcalar.push(await aralikIndir(t.url, t.parcalar[i]));
    process.stdout.write(`\r⬇️  ${t.id}: ${i + 1}/${t.parcalar.length} parça`);
  }
  console.log();
  fs.writeFileSync(ciktiYolu, Buffer.concat(parcalar));
  return ciktiYolu;
}

console.log(`🔎 MPD okunuyor: ${MPD_URL}`);
const yanit = await fetch(MPD_URL);
if (!yanit.ok) throw new Error(`HTTP ${yanit.status}: ${MPD_URL}`);
const temsilciler = mpdOku(await yanit.text(), MPD_URL);

console.log('   Bulunan temsilciler:');
for (const t of temsilciler) {
  console.log(`     • ${t.tur.padEnd(6)} ${t.id.padEnd(12)} ${String(Math.round(t.bant / 1000)).padStart(5)} kbps  ${t.parcalar.length} parça`);
}

const enIyisi = (liste) => liste.reduce((a, b) => (b.bant > a.bant ? b : a), liste[0]);
const videolar = temsilciler.filter((t) => t.tur === 'video');
const sesler = temsilciler.filter((t) => t.tur === 'audio');

const video = ISTENEN_KALITE ? videolar.find((t) => `${t.yukseklik}p` === ISTENEN_KALITE) : enIyisi(videolar);
if (videolar.length && !video) throw new Error(`"${ISTENEN_KALITE}" kalitesi yok`);
const ses = enIyisi(sesler);

fs.mkdirSync(CIKTI_KLASORU, { recursive: true });
const videoDosyasi = video && (await temsilciIndir(video, `${video.id}.mp4`));
const sesDosyasi = ses && (await temsilciIndir(ses, `${ses.id}.mp4`));

console.log(`\n📁 Ayrı ayrı indirildi:`);
if (videoDosyasi) console.log(`   ${videoDosyasi}  (SESSİZ görüntü)`);
if (sesDosyasi) console.log(`   ${sesDosyasi}  (GÖRÜNTÜSÜZ ses)`);

if (videoDosyasi && sesDosyasi) {
  const birlesik = path.join(CIKTI_KLASORU, `birlesik-${video.id}.mp4`);
  try {
    const ffmpeg = await ffmpegYolunuBul();
    console.log('\n🔗 Ses ve görüntü birleştiriliyor (yeniden kodlama yok, -c copy)...');
    await ffmpegCalistir(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', videoDosyasi,
      '-i', sesDosyasi,
      '-map', '0:v', '-map', '1:a',
      '-c', 'copy',
      birlesik,
    ]);
    console.log(`✅ Kaydedildi: ${birlesik}`);
  } catch (hata) {
    console.log(`\n⚠️  Birleştirilemedi (${hata.message.split('\n')[0]}).`);
    console.log(`   Elle birleştirmek için:\n   ffmpeg -i "${videoDosyasi}" -i "${sesDosyasi}" -c copy birlesik.mp4`);
  }
}
