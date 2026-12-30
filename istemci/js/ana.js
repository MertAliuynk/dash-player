import { DashBenzeriOynatici } from './oynatici.js';

const $ = (secici) => document.querySelector(secici);
const video = $('#video');
const oynatici = new DashBenzeriOynatici(video);

let olcumler = [];
let sonDurum = null;
let oturumBaslangici = performance.now();

$('#oynatBtn').addEventListener('click', async () => {
  $('#istekler').replaceChildren();
  $('#olaylar').replaceChildren();
  olcumler = [];
  oturumBaslangici = performance.now();
  olayYaz('Yükleniyor: /medya/manifest.mpd');
  try {
    await oynatici.yukle('/medya/manifest.mpd');
    video.play().catch(() => {});
  } catch (hata) {
    olayYaz(hata.message, 'hata');
    console.error(hata);
  }
});

$('#kaliteSec').addEventListener('change', (e) => {
  oynatici.kaliteAyarla(e.target.value === 'oto' ? null : Number(e.target.value));
});

async function agAyari(govde) {
  const yanit = await fetch('/api/ag', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(govde),
  });
  return yanit.json();
}
$('#hizSec').addEventListener('change', async (e) => {
  const kbps = Number(e.target.value);
  await agAyari({ hizKbps: kbps });
  olayYaz(`🌐 Sunucu hızı: ${kbps ? kbps + ' kbps' : 'sınırsız'}`);
});
$('#gecikmeSec').addEventListener('change', async (e) => {
  await agAyari({ gecikmeMs: Number(e.target.value) });
  olayYaz(`🌐 Ping: ${e.target.value} ms`);
});

fetch('/api/ag').then((y) => y.json()).then(({ hizKbps, gecikmeMs }) => {
  seciliYap($('#hizSec'), hizKbps);
  seciliYap($('#gecikmeSec'), gecikmeMs);
}).catch(() => {});

function seciliYap(select, deger) {
  if (![...select.options].some((o) => Number(o.value) === deger)) select.add(new Option(String(deger), String(deger)));
  select.value = String(deger);
}

oynatici.addEventListener('manifest', ({ detail }) => {
  $('#mpdMetni').textContent = detail.metin;
});

oynatici.addEventListener('temsilciler', ({ detail }) => {
  const sec = $('#kaliteSec');
  sec.replaceChildren(new Option('Otomatik (ABR)', 'oto'));
  detail.video.forEach((t, i) => sec.add(new Option(`${t.ad} · ${kbps(t.bant)}`, String(i))));
  sec.disabled = detail.video.length < 2;
});

oynatici.addEventListener('kalite', ({ detail: d }) => {
  const iz = d.iz === 'video' ? 'Görüntü' : 'Ses';
  const izler = d.iz === 'video' ? oynatici.manifest.video : oynatici.manifest.ses;
  const onceki = d.onceki >= 0 ? izler[d.onceki].ad : '-';
  olayYaz(`🎚 ${iz}: ${onceki} → ${d.temsilci.ad} (${d.sebep})`, 'kalite');
});

oynatici.addEventListener('bilgi', ({ detail }) => olayYaz(detail.mesaj));
oynatici.addEventListener('hata', ({ detail }) => olayYaz(detail.mesaj, 'hata'));

oynatici.addEventListener('istek', ({ detail: d }) => {
  istekSatiriEkle(d);
  if (d.tur === 'segment' && d.iz === 'video' && !d.iptal) {
    olcumler.push({
      t: (performance.now() - oturumBaslangici) / 1000,
      olculenBps: (d.bayt * 8) / (d.sureMs / 1000),
      tahminBps: d.tahminBps,
    });
    if (olcumler.length > 80) olcumler.shift();
  }
});

oynatici.addEventListener('durum', ({ detail }) => {
  sonDurum = detail;
  durumYaz(detail);
});

const kbps = (bps) => (bps >= 1e6 ? `${(bps / 1e6).toFixed(2)} Mbps` : `${Math.round(bps / 1000)} kbps`);
const boyut = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${(b / 1024).toFixed(1)} KB`);

function olayYaz(mesaj, sinif = '') {
  const li = document.createElement('li');
  li.className = sinif;
  const zaman = document.createElement('time');
  zaman.textContent = new Date().toLocaleTimeString('tr-TR');
  li.append(zaman, mesaj);
  const liste = $('#olaylar');
  liste.prepend(li);
  while (liste.children.length > 100) liste.lastChild.remove();
}

function istekSatiriEkle(d) {
  const tr = document.createElement('tr');
  if (d.iptal) tr.className = 'iptal';
  const dosya = new URL(d.url, location.href).pathname.split('/').pop();
  const izEtiketi = d.iz === 'ses' ? 'ses' : d.iz === 'video' ? 'görüntü' : '-';
  const hucreler = [
    Object.assign(document.createElement('span'), { className: `etiket ${d.iz === 'ses' ? 'ses' : ''}`, textContent: izEtiketi }),
    Object.assign(document.createElement('span'), { className: `etiket ${d.tur}`, textContent: d.tur }),
    d.kalite ?? '-',
    dosya,
    d.aralik ? `bytes=${d.aralik.bas}-${d.aralik.son}` : '(tamamı)',
    d.iptal ? 'iptal' : boyut(d.bayt),
    `${Math.round(d.sureMs)} ms`,
    d.iptal ? '-' : kbps((d.bayt * 8) / (d.sureMs / 1000)),
  ];
  hucreler.forEach((icerik, i) => {
    const td = document.createElement('td');
    if (i >= 5) td.className = 'sayi';
    td.append(icerik);
    tr.append(td);
  });
  const govde = $('#istekler');
  govde.prepend(tr);
  while (govde.children.length > 60) govde.lastChild.remove();
}

function durumYaz(d) {
  const satirlar = [
    ['Ekrandaki görüntü', d.videoBoyutu],
    ['Tahmini bant', kbps(d.tahminBps)],
    ['Oynatma noktası', `${d.zaman.toFixed(1)} sn`],
    ['Oynatılabilir tampon', `${d.genelIleriSn.toFixed(1)} sn`],
  ];
  for (const iz of d.izler) {
    const ad = iz.tur === 'video' ? 'Görüntü' : 'Ses';
    satirlar.push([`${ad} kalitesi`, `${iz.ad}${iz.tur === 'video' ? (d.otomatik ? ' (oto)' : ' (elle)') : ''}`]);
    satirlar.push([`${ad} ön tampon`, `${iz.ileriSn.toFixed(1)} sn`]);
    satirlar.push([`${ad} sıradaki parça`, `#${iz.sonrakiIndeks} / ${iz.toplamParca}`]);
  }
  satirlar.push(['Donma sayısı', String(d.donmaSayisi)]);

  $('#durum').replaceChildren(
    ...satirlar.flatMap(([ad, deger]) => [
      Object.assign(document.createElement('dt'), { textContent: ad }),
      Object.assign(document.createElement('dd'), { textContent: deger }),
    ])
  );
}

function tuvalHazirla(tuval) {
  const oran = window.devicePixelRatio || 1;
  const genislik = tuval.clientWidth;
  const yukseklik = Number(tuval.getAttribute('height'));
  if (tuval.width !== Math.round(genislik * oran)) {
    tuval.width = Math.round(genislik * oran);
    tuval.height = Math.round(yukseklik * oran);
    tuval.style.height = `${yukseklik}px`;
  }
  const c = tuval.getContext('2d');
  c.setTransform(oran, 0, 0, oran, 0, 0);
  c.clearRect(0, 0, genislik, yukseklik);
  return { c, genislik, yukseklik };
}

const renk = (ad) => getComputedStyle(document.documentElement).getPropertyValue(ad).trim();

function tamponCiz() {
  const { c, genislik, yukseklik } = tuvalHazirla($('#tamponCizim'));
  if (!sonDurum || !Number.isFinite(sonDurum.sure)) return;
  const d = sonDurum;
  const solBosluk = 70;
  const x = (t) => solBosluk + (t / d.sure) * (genislik - solBosluk - 4);

  const seritler = [
    ...d.izler.map((iz) => ({ ad: iz.tur === 'video' ? 'görüntü' : 'ses', araliklar: iz.araliklar, renk: iz.tur === 'video' ? '--vurgu-acik' : '--iyi' })),
    { ad: 'oynatılabilir', araliklar: d.araliklar, renk: '--mor' },
  ];
  c.font = '11px system-ui';
  seritler.forEach((s, i) => {
    const y = 4 + i * 26;
    c.fillStyle = renk('--soluk');
    c.fillText(s.ad, 2, y + 13);
    c.fillStyle = renk('--cizgi');
    c.fillRect(solBosluk, y, genislik - solBosluk - 4, 18);
    c.fillStyle = renk(s.renk);
    for (const [a, b] of s.araliklar) c.fillRect(x(a), y, Math.max(1, x(b) - x(a)), 18);
  });
  c.fillStyle = renk('--vurgu');
  c.fillRect(x(d.zaman) - 1, 0, 3, yukseklik);
}

function bantCiz() {
  const { c, genislik, yukseklik } = tuvalHazirla($('#bantCizim'));
  const temsilciler = oynatici.videoTemsilcileri;
  const solBosluk = 70;
  const ustBosluk = 8;
  const altBosluk = 18;
  const alan = { g: genislik - solBosluk - 8, y: yukseklik - ustBosluk - altBosluk };

  const enYuksek = Math.max(0, ...temsilciler.map((t) => t.bant));
  const enYuksekOlcum = Math.max(0, ...olcumler.map((o) => o.olculenBps));
  const ust = Math.max(enYuksek * 1.4, Math.min(enYuksekOlcum, enYuksek * 4), 1e6);
  const y = (bps) => ustBosluk + alan.y - (Math.min(bps, ust) / ust) * alan.y;
  const aktifIdx = oynatici.videoIzi?.aktifIdx ?? -1;

  c.setLineDash([4, 4]);
  c.lineWidth = 1;
  c.font = '11px system-ui';
  temsilciler.forEach((t, i) => {
    const aktif = i === aktifIdx;
    c.strokeStyle = aktif ? renk('--mor') : renk('--cizgi');
    c.beginPath();
    c.moveTo(solBosluk, y(t.bant));
    c.lineTo(genislik - 8, y(t.bant));
    c.stroke();
    c.fillStyle = aktif ? renk('--mor') : renk('--soluk');
    c.fillText(`${t.ad} ${kbps(t.bant)}`, 2, y(t.bant) + 4);
  });
  c.setLineDash([]);

  if (!olcumler.length) return;
  const t0 = olcumler[0].t;
  const t1 = Math.max(olcumler.at(-1).t, t0 + 10);
  const x = (t) => solBosluk + ((t - t0) / (t1 - t0)) * alan.g;

  c.strokeStyle = renk('--iyi');
  c.lineWidth = 2;
  c.beginPath();
  olcumler.forEach((o, i) => (i ? c.lineTo(x(o.t), y(o.tahminBps)) : c.moveTo(x(o.t), y(o.tahminBps))));
  c.stroke();

  c.fillStyle = renk('--vurgu');
  for (const o of olcumler) {
    c.beginPath();
    c.arc(x(o.t), y(o.olculenBps), 3, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = renk('--soluk');
  c.fillText(`${(t1 - t0).toFixed(0)} sn'lik geçmiş`, solBosluk, yukseklik - 4);
}

(function cizimDongusu() {
  tamponCiz();
  bantCiz();
  requestAnimationFrame(cizimDongusu);
})();
