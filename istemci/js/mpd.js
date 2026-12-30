export function isoSureyiCoz(metin) {
  if (!metin) return null;
  const e = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(metin.trim());
  if (!e) throw new Error(`Geçersiz ISO 8601 süre: ${metin}`);
  const [, gun = 0, saat = 0, dakika = 0, saniye = 0] = e.map((x) => (x === undefined ? undefined : Number(x)));
  return gun * 86400 + saat * 3600 + dakika * 60 + saniye;
}

function aralikCoz(metin) {
  if (!metin) return null;
  const [bas, son] = metin.split('-').map(Number);
  return { bas, son };
}

const cocuklar = (el, ad) => [...el.children].filter((c) => c.localName === ad);
const cocuk = (el, ad) => cocuklar(el, ad)[0] ?? null;

function temelAdres(el, ustAdres) {
  const b = cocuk(el, 'BaseURL');
  return b ? new URL(b.textContent.trim(), ustAdres).href : ustAdres;
}

export function mpdCoz(xmlMetni, mpdUrl) {
  const belge = new DOMParser().parseFromString(xmlMetni, 'application/xml');
  if (belge.getElementsByTagName('parsererror').length) throw new Error('MPD geçerli bir XML değil');

  const mpd = belge.documentElement;
  if (mpd.localName !== 'MPD') throw new Error('Kök eleman <MPD> değil');

  const tur = mpd.getAttribute('type') ?? 'static';
  if (tur !== 'static') throw new Error('Bu oynatıcı sadece type="static" (VOD) destekliyor');

  const sure = isoSureyiCoz(mpd.getAttribute('mediaPresentationDuration'));
  const minTamponSn = isoSureyiCoz(mpd.getAttribute('minBufferTime')) ?? 2;

  const period = cocuk(mpd, 'Period');
  if (!period) throw new Error('MPD içinde <Period> yok');

  const periodAdresi = temelAdres(period, temelAdres(mpd, mpdUrl));

  const sonuc = { tur, sure, minTamponSn, video: [], ses: [] };

  for (const set of cocuklar(period, 'AdaptationSet')) {
    const setMime = set.getAttribute('mimeType') ?? '';
    const icerik = set.getAttribute('contentType') ?? setMime.split('/')[0];
    const medyaTuru = icerik === 'video' ? 'video' : icerik === 'audio' ? 'ses' : null;
    if (!medyaTuru) continue;

    const setAdresi = temelAdres(set, periodAdresi);

    for (const rep of cocuklar(set, 'Representation')) {
      const repAdresi = temelAdres(rep, setAdresi);
      const yukseklik = Number(rep.getAttribute('height')) || null;
      const bant = Number(rep.getAttribute('bandwidth'));

      const liste = cocuk(rep, 'SegmentList') ?? cocuk(set, 'SegmentList');
      if (!liste) throw new Error(`${rep.getAttribute('id')}: SegmentList yok (SegmentTemplate/SegmentBase desteklenmiyor)`);

      const { init, segmentler } = segmentListesiniCoz(liste, repAdresi);

      sonuc[medyaTuru].push({
        id: rep.getAttribute('id'),
        tur: medyaTuru,
        bant,
        kodekler: rep.getAttribute('codecs') ?? set.getAttribute('codecs'),
        mime: rep.getAttribute('mimeType') ?? setMime,
        genislik: Number(rep.getAttribute('width')) || null,
        yukseklik,
        ad: yukseklik ? `${yukseklik}p` : rep.getAttribute('id') ?? `${Math.round(bant / 1000)}k`,
        url: repAdresi,
        init,
        segmentler,
      });
    }
  }

  sonuc.video.sort((a, b) => a.bant - b.bant);
  sonuc.ses.sort((a, b) => a.bant - b.bant);
  return sonuc;
}

function segmentListesiniCoz(liste, repAdresi) {
  const zamanOlcegi = Number(liste.getAttribute('timescale') ?? 1);

  const initEl = cocuk(liste, 'Initialization');
  const init = {
    url: initEl?.getAttribute('sourceURL') ? new URL(initEl.getAttribute('sourceURL'), repAdresi).href : repAdresi,
    aralik: aralikCoz(initEl?.getAttribute('range')),
  };

  const zamanlar = [];
  const cizelge = cocuk(liste, 'SegmentTimeline');
  if (cizelge) {
    let t = 0;
    for (const s of cocuklar(cizelge, 'S')) {
      if (s.hasAttribute('t')) t = Number(s.getAttribute('t'));
      const d = Number(s.getAttribute('d'));
      const r = Number(s.getAttribute('r') ?? 0);
      for (let i = 0; i <= r; i++) {
        zamanlar.push({ t, d });
        t += d;
      }
    }
  }

  const sabitSure = Number(liste.getAttribute('duration') ?? 0);

  const segmentler = cocuklar(liste, 'SegmentURL').map((el, i) => {
    const z = zamanlar[i] ?? { t: i * sabitSure, d: sabitSure };
    const media = el.getAttribute('media');
    return {
      indeks: i,
      baslangic: z.t / zamanOlcegi,
      sure: z.d / zamanOlcegi,
      url: media ? new URL(media, repAdresi).href : repAdresi,
      aralik: aralikCoz(el.getAttribute('mediaRange')),
    };
  });

  return { init, segmentler };
}
