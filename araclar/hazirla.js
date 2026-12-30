import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpegYolunuBul, ffmpegCalistir, argumanAl } from './ffmpeg-bul.js';
import { parcaliMp4Coz } from './mp4-kutu.js';

const PROJE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GIRDI = path.resolve(argumanAl('girdi', path.join(PROJE, 'kaynak', 'ornek.mp4')));
const MEDYA = path.join(PROJE, 'medya');
const SEGMENT_SN = Number(argumanAl('segment', 4));

const VIDEO_KALITELERI = [
  { ad: '240p', yukseklik: 240, kbps: 400 },
  { ad: '480p', yukseklik: 480, kbps: 1000 },
  { ad: '720p', yukseklik: 720, kbps: 2500 },
];

const SES_KALITELERI = [{ ad: '128k', kbps: 128 }];

const PARCALI_MP4 = ['-movflags', '+empty_moov+default_base_moof'];

if (!fs.existsSync(GIRDI)) {
  console.error(`❌ Girdi videosu bulunamadı: ${GIRDI}\n   Önce "npm run ornek-video" çalıştır veya --girdi ver.`);
  process.exit(1);
}

const ffmpeg = await ffmpegYolunuBul();
fs.rmSync(MEDYA, { recursive: true, force: true });
fs.mkdirSync(MEDYA, { recursive: true });

const videoTemsilcileri = [];
for (const k of VIDEO_KALITELERI) videoTemsilcileri.push(await videoKodla(k));

const sesTemsilcileri = [];
if (await sesVarMi()) {
  for (const k of SES_KALITELERI) sesTemsilcileri.push(await sesKodla(k));
} else {
  console.log('ℹ️  Girdide ses yok, sadece görüntü paketlenecek.');
}

const mpd = mpdOlustur(videoTemsilcileri, sesTemsilcileri);
fs.writeFileSync(path.join(MEDYA, 'manifest.mpd'), mpd);

console.log('\n✅ Paketleme bitti! Özet:');
console.table(
  [...videoTemsilcileri, ...sesTemsilcileri].map((t) => ({
    id: t.id,
    dosya: t.dosya,
    kodek: t.kodek,
    parca: t.segmentler.length,
    'init baytları': `${t.init.bas}-${t.init.son}`,
    'bant (kbps)': Math.round(t.bant / 1000),
  }))
);
console.log('Manifest: medya/manifest.mpd');
console.log('Şimdi sunucuyu başlat:  npm run sunucu');

async function videoKodla(kalite) {
  const dosya = `video-${kalite.ad}.mp4`;
  console.log(`\n🎞️  Görüntü ${kalite.ad} kodlanıyor (${kalite.kbps} kbps, SESSİZ)...`);
  await ffmpegCalistir(ffmpeg, [
    '-y', '-hide_banner', '-loglevel', 'error', '-stats',
    '-i', GIRDI,
    '-map', '0:v:0',
    '-an',
    '-vf', `scale=-2:${kalite.yukseklik}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-bf', '0',
    '-b:v', `${kalite.kbps}k`, '-maxrate', `${Math.round(kalite.kbps * 1.1)}k`, '-bufsize', `${kalite.kbps * 2}k`,
    '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT_SN})`, '-sc_threshold', '0', '-g', '9999',
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', path.join(MEDYA, dosya),
  ]);
  return temsilciCikar(dosya, `video-${kalite.ad}`, 'video');
}

async function sesKodla(kalite) {
  const dosya = `ses-${kalite.ad}.mp4`;
  console.log(`\n🔊 Ses ${kalite.ad} kodlanıyor...`);
  await ffmpegCalistir(ffmpeg, [
    '-y', '-hide_banner', '-loglevel', 'error', '-stats',
    '-i', GIRDI,
    '-map', '0:a:0',
    '-vn',
    '-c:a', 'aac', '-b:a', `${kalite.kbps}k`, '-ac', '2', '-ar', '48000',
    '-frag_duration', String(SEGMENT_SN * 1_000_000),
    ...PARCALI_MP4,
    '-f', 'mp4', path.join(MEDYA, dosya),
  ]);
  return temsilciCikar(dosya, `ses-${kalite.ad}`, 'ses');
}

async function sesVarMi() {
  try {
    await ffmpegCalistir(ffmpeg, ['-hide_banner', '-loglevel', 'quiet', '-i', GIRDI, '-map', '0:a:0', '-t', '0.1', '-f', 'null', '-']);
    return true;
  } catch {
    return false;
  }
}

function temsilciCikar(dosya, id, tur) {
  const veri = fs.readFileSync(path.join(MEDYA, dosya));
  const { init, izler, fragmanlar } = parcaliMp4Coz(veri);
  const iz = [...izler.values()][0];

  const segmentler = fragmanlar.map((f) => {
    const bilgi = f.izler.find((b) => b.izId === iz.id);
    return {
      t: bilgi.baslangic,
      d: bilgi.sure,
      bas: f.bas,
      son: f.son - 1,
    };
  });

  const tepe = Math.max(
    ...segmentler
      .filter((s) => s.d / iz.zamanOlcegi >= SEGMENT_SN / 2)
      .map((s) => ((s.son - s.bas + 1) * 8) / (s.d / iz.zamanOlcegi))
  );

  console.log(`   -> ${segmentler.length} parça indekslendi (dosya bölünmedi!)`);
  return {
    id,
    tur,
    dosya,
    kodek: iz.kodek,
    genislik: iz.genislik,
    yukseklik: iz.yukseklik,
    kanal: iz.kanal,
    orneklemeHizi: iz.orneklemeHizi,
    zamanOlcegi: iz.zamanOlcegi,
    bant: Math.round(tepe),
    init: { bas: init.bas, son: init.son - 1 },
    segmentler,
  };
}

function isoSure(sn) {
  const dk = Math.floor(sn / 60);
  const kalan = (sn - dk * 60).toFixed(3);
  return dk ? `PT${dk}M${kalan}S` : `PT${kalan}S`;
}

function xmlKacis(m) {
  return String(m).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
}

function zamanCizelgesi(segmentler, girinti) {
  const satirlar = [];
  let i = 0;
  while (i < segmentler.length) {
    const s = segmentler[i];
    let tekrar = 0;
    while (
      i + tekrar + 1 < segmentler.length &&
      segmentler[i + tekrar + 1].d === s.d &&
      segmentler[i + tekrar + 1].t === segmentler[i + tekrar].t + s.d
    ) tekrar++;
    satirlar.push(`${girinti}<S t="${s.t}" d="${s.d}"${tekrar ? ` r="${tekrar}"` : ''}/>`);
    i += tekrar + 1;
  }
  return satirlar.join('\n');
}

function temsilciXml(t, girinti) {
  const g = girinti;
  const ozellikler = [`id="${xmlKacis(t.id)}"`, `bandwidth="${t.bant}"`, `codecs="${xmlKacis(t.kodek)}"`];
  if (t.tur === 'video') ozellikler.push(`width="${t.genislik}"`, `height="${t.yukseklik}"`);
  if (t.tur === 'ses') ozellikler.push(`audioSamplingRate="${t.orneklemeHizi}"`);

  return [
    `${g}<Representation ${ozellikler.join(' ')}>`,
    t.tur === 'ses'
      ? `${g}  <AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="${t.kanal}"/>`
      : null,
    `${g}  <!-- Bu kalitenin tüm parçaları bu TEK dosyanın içinde -->`,
    `${g}  <BaseURL>${xmlKacis(t.dosya)}</BaseURL>`,
    `${g}  <SegmentList timescale="${t.zamanOlcegi}">`,
    `${g}    <!-- init: ftyp + moov kutuları (kodek bilgisi) -->`,
    `${g}    <Initialization range="${t.init.bas}-${t.init.son}"/>`,
    `${g}    <SegmentTimeline>`,
    zamanCizelgesi(t.segmentler, `${g}      `),
    `${g}    </SegmentTimeline>`,
    ...t.segmentler.map((s) => `${g}    <SegmentURL mediaRange="${s.bas}-${s.son}"/>`),
    `${g}  </SegmentList>`,
    `${g}</Representation>`,
  ].filter((s) => s !== null).join('\n');
}

function mpdOlustur(videolar, sesler) {
  const bitis = (t) => {
    const son = t.segmentler.at(-1);
    return (son.t + son.d) / t.zamanOlcegi;
  };
  const toplamSure = Math.max(...[...videolar, ...sesler].map(bitis));

  const setler = [
    `    <!-- GÖRÜNTÜ: oynatıcı bunlardan BİRİNİ seçer, internet hızına göre değiştirir -->`,
    `    <AdaptationSet id="1" contentType="video" mimeType="video/mp4" segmentAlignment="true" startWithSAP="1">`,
    ...videolar.map((t) => temsilciXml(t, '      ')),
    `    </AdaptationSet>`,
  ];
  if (sesler.length) {
    setler.push(
      `    <!-- SES: ayrı bir uyarlama kümesi. Farklı diller için bunun gibi başka kümeler eklenebilir -->`,
      `    <AdaptationSet id="2" contentType="audio" mimeType="audio/mp4" lang="und" segmentAlignment="true">`,
      ...sesler.map((t) => temsilciXml(t, '      ')),
      `    </AdaptationSet>`
    );
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!--`,
    `  Bu dosya dash-benzeri-akis/araclar/hazirla.js tarafından üretildi.`,
    `  type="static"  -> isteğe bağlı video (VOD). Canlı yayında "dynamic" olur.`,
    `  minBufferTime  -> oynatmaya başlamadan önce önerilen en az tampon.`,
    `-->`,
    `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"`,
    `     profiles="urn:mpeg:dash:profile:full:2011"`,
    `     type="static"`,
    `     mediaPresentationDuration="${isoSure(toplamSure)}"`,
    `     minBufferTime="${isoSure(SEGMENT_SN)}">`,
    `  <Period id="0" start="PT0S">`,
    ...setler,
    `  </Period>`,
    `</MPD>`,
    '',
  ].join('\n');
}
