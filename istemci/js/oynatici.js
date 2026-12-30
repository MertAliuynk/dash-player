import { mpdCoz } from './mpd.js';
import { tekrarlayarakIndir } from './indirme.js';
import { BantGenisligiTahmincisi, kaliteSec } from './abr.js';

const HEDEF_ILERI_TAMPON_SN = 30;
const GERI_TAMPON_SN = 30;
const DONGU_BEKLEMESI_MS = 100;
const BAKIM_ARALIGI_MS = 250;

const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const olayiBekle = (hedef, olay) => new Promise((r) => hedef.addEventListener(olay, r, { once: true }));
const izAdi = (iz) => (iz.tur === 'video' ? 'görüntü' : 'ses');

export function tamponAraligiBul(araliklar, t, tolerans = 0.1) {
  for (let i = 0; i < araliklar.length; i++) {
    if (t >= araliklar.start(i) - tolerans && t < araliklar.end(i)) {
      return { bas: araliklar.start(i), son: araliklar.end(i) };
    }
  }
  return null;
}

class HatOlcer {
  constructor(tahminci) {
    this.tahminci = tahminci;
    this.aktifIndirme = 0;
    this.mesgulMs = 0;
    this.bayt = 0;
    this.sonAn = performance.now();
  }

  ilerlet() {
    const simdi = performance.now();
    if (this.aktifIndirme > 0) this.mesgulMs += simdi - this.sonAn;
    this.sonAn = simdi;
  }

  basladi() {
    this.ilerlet();
    this.aktifIndirme++;
  }

  veriGeldi(bayt) {
    this.ilerlet();
    this.bayt += bayt;
    if (this.mesgulMs >= 1000) this.olcumuVer();
  }

  bitti() {
    this.ilerlet();
    this.aktifIndirme--;
    if (this.aktifIndirme === 0 && this.mesgulMs >= 200) this.olcumuVer();
  }

  olcumuVer() {
    this.tahminci.ornekEkle(this.mesgulMs, this.bayt);
    this.mesgulMs = 0;
    this.bayt = 0;
  }
}

class Iz {
  constructor(tur, temsilciler) {
    this.tur = tur;
    this.temsilciler = temsilciler;
    this.sb = null;
    this.aktifIdx = -1;
    this.initIdx = -1;
    this.sonrakiIndeks = 0;
    this.nesil = 0;
    this.indirme = null;
    this.initOnbellek = new Map();
  }

  get aktif() {
    return this.temsilciler[this.aktifIdx];
  }
}

export class DashBenzeriOynatici extends EventTarget {
  constructor(video) {
    super();
    this.video = video;
    this.tahminci = new BantGenisligiTahmincisi();
    this.hatOlcer = new HatOlcer(this.tahminci);
    this.manuelKalite = null;
    this.oturum = null;
    this.ozellikleriSifirla();

    video.addEventListener('seeking', () => this.sarmaIsle());

    video.addEventListener('waiting', () => {
      if (this.oturum && !video.seeking && video.played.length) {
        this.donmaSayisi++;
        this.yay('bilgi', { mesaj: `⏸ Donma! Tampon boşaldı (toplam ${this.donmaSayisi})` });
      }
    });
  }

  ozellikleriSifirla() {
    this.manifest = null;
    this.izler = [];
    this.ms = null;
    this.donmaSayisi = 0;
    this.icSarmaHedefi = null;
    this.bitisBildirildi = false;
  }

  yay(ad, detay) {
    this.dispatchEvent(new CustomEvent(ad, { detail: detay }));
  }

  get videoIzi() {
    return this.izler.find((iz) => iz.tur === 'video') ?? null;
  }
  get videoTemsilcileri() {
    return this.videoIzi?.temsilciler ?? [];
  }

  async yukle(mpdUrl) {
    this.durdur();
    const oturum = {};
    this.oturum = oturum;
    this.ozellikleriSifirla();
    mpdUrl = new URL(mpdUrl, location.href).href;

    const sonuc = await this.indirVeKaydet(null, mpdUrl, null, 'manifest', null, null);
    if (this.oturum !== oturum) return;
    const metin = new TextDecoder().decode(sonuc.veri);
    this.manifest = mpdCoz(metin, mpdUrl);
    this.yay('manifest', { metin, manifest: this.manifest });

    if (this.manifest.video.length) this.izler.push(new Iz('video', this.manifest.video));
    if (this.manifest.ses.length) this.izler.push(new Iz('ses', this.manifest.ses));
    if (!this.izler.length) throw new Error('Manifestte oynatılabilir görüntü/ses yok');

    if (!('MediaSource' in window)) throw new Error('Bu tarayıcı Media Source Extensions desteklemiyor');
    for (const iz of this.izler) {
      const mime = this.mimeTuru(iz, 0);
      if (!MediaSource.isTypeSupported(mime)) throw new Error(`Tarayıcı bu formatı çözemiyor: ${mime}`);
    }
    this.yay('temsilciler', { video: this.manifest.video, ses: this.manifest.ses });

    this.ms = new MediaSource();
    const nesneUrl = URL.createObjectURL(this.ms);
    this.video.src = nesneUrl;
    await olayiBekle(this.ms, 'sourceopen');
    URL.revokeObjectURL(nesneUrl);
    if (this.oturum !== oturum) return;

    for (const iz of this.izler) {
      iz.aktifIdx = this.kaliteBelirle(iz);
      iz.sb = this.ms.addSourceBuffer(this.mimeTuru(iz, iz.aktifIdx));
      iz.sb.mode = 'segments';
      this.yay('kalite', { iz: iz.tur, onceki: -1, yeni: iz.aktifIdx, sebep: 'başlangıç', temsilci: iz.aktif });
    }
    if (this.manifest.sure) this.ms.duration = this.manifest.sure;

    this.yay('bilgi', {
      mesaj: `🎬 MPD yüklendi: ${this.manifest.video.length} görüntü + ${this.manifest.ses.length} ses temsilcisi, ${this.manifest.sure?.toFixed(1)} sn`,
    });

    for (const iz of this.izler) this.izDongusu(iz, oturum);
    this.bakimZamanlayici = setInterval(() => this.bakim(), BAKIM_ARALIGI_MS);
  }

  durdur() {
    if (!this.oturum) return;
    this.oturum = null;
    clearInterval(this.bakimZamanlayici);
    for (const iz of this.izler) {
      iz.indirme?.abort();
      iz.sb = null;
    }
    this.video.removeAttribute('src');
    this.video.load();
    this.ms = null;
  }

  mimeTuru(iz, idx) {
    const t = iz.temsilciler[idx];
    return `${t.mime}; codecs="${t.kodekler}"`;
  }

  async izDongusu(iz, oturum) {
    while (this.oturum === oturum) {
      try {
        await this.izAdimi(iz, oturum);
      } catch (hata) {
        if (hata.name !== 'AbortError' && this.oturum === oturum) {
          console.error(hata);
          this.yay('hata', { mesaj: `[${izAdi(iz)}] ${hata.message}` });
          await bekle(1000);
        }
      }
      await bekle(DONGU_BEKLEMESI_MS);
    }
  }

  async izAdimi(iz, oturum) {
    if (!iz.sb || this.ms.readyState === 'closed' || iz.sb.updating) return;

    await this.eskiTamponuTemizle(iz);
    if (this.ileriTampon(iz) >= HEDEF_ILERI_TAMPON_SN) return;

    const nesil = iz.nesil;
    const gecerli = () => this.oturum === oturum && iz.nesil === nesil;

    const idx = this.kaliteBelirle(iz);
    if (idx !== iz.aktifIdx) this.kaliteDegisti(iz, idx, iz.tur === 'video' && this.manuelKalite !== null ? 'elle seçim' : 'ABR');
    const temsilci = iz.temsilciler[idx];

    if (iz.sonrakiIndeks >= temsilci.segmentler.length) {
      this.bitisKontrolu();
      return;
    }
    const segment = temsilci.segmentler[iz.sonrakiIndeks];

    if (iz.initIdx !== idx) {
      let init = iz.initOnbellek.get(idx);
      if (!init) {
        init = (await this.indirVeKaydet(iz, temsilci.init.url, temsilci.init.aralik, 'init', idx, null)).veri;
        if (!gecerli()) return;
        iz.initOnbellek.set(idx, init);
      }
      const yeniMime = this.mimeTuru(iz, idx);
      if (iz.initIdx >= 0 && yeniMime !== this.mimeTuru(iz, iz.initIdx) && iz.sb.changeType) iz.sb.changeType(yeniMime);
      await this.tampondaEkle(iz, init);
      if (!gecerli()) return;
      iz.initIdx = idx;
    }

    const sonuc = await this.indirVeKaydet(iz, segment.url, segment.aralik, 'segment', idx, segment.indeks, iz.tur === 'video');
    if (!gecerli()) return;

    await this.tampondaEkle(iz, sonuc.veri);
    if (!gecerli()) return;
    iz.sonrakiIndeks++;
    this.bitisKontrolu();
  }

  bitisKontrolu() {
    if (!this.ms || this.ms.readyState !== 'open') return;
    const hepsiBitti = this.izler.every((iz) => iz.aktifIdx >= 0 && iz.sonrakiIndeks >= iz.aktif.segmentler.length);
    const mesgul = this.izler.some((iz) => iz.sb?.updating);
    if (hepsiBitti && !mesgul) {
      this.ms.endOfStream();
      this.yay('bilgi', { mesaj: '🏁 Tüm izlerin tüm parçaları indirildi (endOfStream)' });
    }
  }

  kaliteBelirle(iz) {
    if (iz.temsilciler.length === 1) return 0;
    if (iz.tur === 'video' && this.manuelKalite !== null) return this.manuelKalite;

    const digerIzlerinIhtiyaci = this.izler
      .filter((d) => d !== iz && d.aktifIdx >= 0)
      .reduce((toplam, d) => toplam + d.aktif.bant, 0);

    return kaliteSec({
      varyantlar: iz.temsilciler,
      tahminBps: Math.max(0, this.tahminci.tahmin() - digerIzlerinIhtiyaci),
      ileriTamponSn: this.ileriTampon(iz),
      mevcutIdx: iz.aktifIdx,
    });
  }

  kaliteDegisti(iz, yeniIdx, sebep) {
    const onceki = iz.aktifIdx;
    iz.aktifIdx = yeniIdx;
    this.yay('kalite', { iz: iz.tur, onceki, yeni: yeniIdx, sebep, temsilci: iz.aktif });
  }

  async kaliteAyarla(idx) {
    this.manuelKalite = idx;
    const iz = this.videoIzi;
    if (idx === null || !iz?.sb) return;

    iz.nesil++;
    iz.indirme?.abort();
    await this.guncellemeyiBekle(iz);
    if (!iz.sb) return;

    const b = iz.sb.buffered;
    const silmeBas = this.video.currentTime + 1;
    if (b.length && b.end(b.length - 1) > silmeBas) await this.tampondanSil(iz, silmeBas, b.end(b.length - 1));
    this.konumuHesapla(iz);
    this.yay('bilgi', { mesaj: `Anında kalite geçişi: ${iz.aktif ? iz.temsilciler[idx].ad : idx}` });
  }

  sarmaIsle() {
    if (!this.oturum || !this.izler.length) return;
    if (this.icSarmaHedefi !== null && Math.abs(this.video.currentTime - this.icSarmaHedefi) < 0.001) {
      this.icSarmaHedefi = null;
      return;
    }
    for (const iz of this.izler) {
      iz.nesil++;
      iz.indirme?.abort();
      this.konumuHesapla(iz);
    }
    const ozet = this.izler.map((iz) => `${izAdi(iz)} #${iz.sonrakiIndeks}`).join(', ');
    this.yay('bilgi', { mesaj: `⏩ ${this.video.currentTime.toFixed(1)}. saniyeye sarıldı -> ${ozet}` });
  }

  konumuHesapla(iz) {
    if (!iz.aktif || !iz.sb) return;
    const t = this.video.currentTime;
    const aralik = tamponAraligiBul(iz.sb.buffered, t);
    const hedef = aralik ? aralik.son + 0.05 : t;
    const segmentler = iz.aktif.segmentler;
    const s = segmentler.find((p) => hedef >= p.baslangic && hedef < p.baslangic + p.sure);
    iz.sonrakiIndeks = s ? s.indeks : segmentler.length;
  }

  icSar(zaman) {
    this.icSarmaHedefi = zaman;
    this.video.currentTime = zaman;
    this.icSarmaHedefi = this.video.currentTime;
  }

  bakim() {
    if (!this.ms) return;
    const { video } = this;
    const b = video.buffered;
    if (b.length && !video.seeking && !tamponAraligiBul(b, video.currentTime, 0)) {
      for (let i = 0; i < b.length; i++) {
        const fark = b.start(i) - video.currentTime;
        if (fark > 0 && fark < 1) {
          this.icSar(b.start(i) + 0.01);
          this.yay('bilgi', { mesaj: `↷ ${fark.toFixed(3)} sn'lik boşluk atlandı` });
          break;
        }
      }
    }
    this.yay('durum', this.durumOzeti());
  }

  durumOzeti() {
    const araliklariAl = (b) => {
      const a = [];
      for (let i = 0; i < b.length; i++) a.push([b.start(i), b.end(i)]);
      return a;
    };
    return {
      tahminBps: this.tahminci.tahmin(),
      otomatik: this.manuelKalite === null,
      sure: this.ms?.duration,
      zaman: this.video.currentTime,
      donmaSayisi: this.donmaSayisi,
      videoBoyutu: this.video.videoWidth ? `${this.video.videoWidth}x${this.video.videoHeight}` : '-',
      genelIleriSn: this.genelIleriTampon(),
      araliklar: araliklariAl(this.video.buffered),
      izler: this.izler.map((iz) => ({
        tur: iz.tur,
        ad: iz.aktif?.ad ?? '-',
        aktifIdx: iz.aktifIdx,
        ileriSn: this.ileriTampon(iz),
        sonrakiIndeks: iz.sonrakiIndeks,
        toplamParca: iz.aktif?.segmentler.length ?? 0,
        araliklar: iz.sb ? araliklariAl(iz.sb.buffered) : [],
      })),
    };
  }

  ileriTampon(iz) {
    if (!iz.sb) return 0;
    const aralik = tamponAraligiBul(iz.sb.buffered, this.video.currentTime);
    return aralik ? Math.max(0, aralik.son - this.video.currentTime) : 0;
  }

  genelIleriTampon() {
    const aralik = tamponAraligiBul(this.video.buffered, this.video.currentTime);
    return aralik ? Math.max(0, aralik.son - this.video.currentTime) : 0;
  }

  sbIslemi(iz, islem) {
    return new Promise((coz, reddet) => {
      const sb = iz.sb;
      if (!sb) return reddet(new Error('SourceBuffer yok'));
      const temizle = () => {
        sb.removeEventListener('updateend', bitti);
        sb.removeEventListener('error', hata);
      };
      const bitti = () => { temizle(); coz(); };
      const hata = () => { temizle(); reddet(new Error(`[${izAdi(iz)}] SourceBuffer işlemi başarısız`)); };
      sb.addEventListener('updateend', bitti);
      sb.addEventListener('error', hata);
      try {
        islem(sb);
      } catch (h) {
        temizle();
        reddet(h);
      }
    });
  }

  async tampondaEkle(iz, veri) {
    try {
      await this.sbIslemi(iz, (sb) => sb.appendBuffer(veri));
    } catch (hata) {
      if (hata.name !== 'QuotaExceededError') throw hata;
      this.yay('bilgi', { mesaj: `[${izAdi(iz)}] Tampon kotası doldu, eski veriler siliniyor` });
      const t = this.video.currentTime;
      if (t > 5) await this.tampondanSil(iz, 0, t - 5);
      await this.sbIslemi(iz, (sb) => sb.appendBuffer(veri));
    }
  }

  tampondanSil(iz, bas, son) {
    if (son <= bas) return Promise.resolve();
    return this.sbIslemi(iz, (sb) => sb.remove(bas, son));
  }

  async guncellemeyiBekle(iz) {
    while (iz.sb?.updating) await olayiBekle(iz.sb, 'updateend');
  }

  async eskiTamponuTemizle(iz) {
    const b = iz.sb.buffered;
    const sinir = this.video.currentTime - GERI_TAMPON_SN;
    if (b.length && b.start(0) < sinir - 5) await this.tampondanSil(iz, 0, sinir);
  }

  async indirVeKaydet(iz, url, aralik, tur, idx, indeks, acilFren = false) {
    const iptal = new AbortController();
    if (iz) iz.indirme = iptal;
    const baslangic = performance.now();
    const kalite = iz && idx !== null ? iz.temsilciler[idx].ad : '-';

    let oncekiIndirilen = 0;
    const ilerleme = ({ indirilen, beklenen, gecenMs }) => {
      if (indirilen < oncekiIndirilen) oncekiIndirilen = 0;
      this.hatOlcer.veriGeldi(indirilen - oncekiIndirilen);
      oncekiIndirilen = indirilen;

      if (!acilFren || !beklenen || gecenMs < 500 || this.manuelKalite !== null || idx <= 0) return;
      if (this.video.paused) return;
      const anlikBps = (indirilen * 8) / (gecenMs / 1000);
      const kalanSn = ((beklenen - indirilen) * 8) / Math.max(anlikBps, 1);
      const tampon = this.genelIleriTampon();
      if (kalanSn > tampon + 1 && tampon < HEDEF_ILERI_TAMPON_SN / 3) {
        this.tahminci.ornekEkle(gecenMs, indirilen, true);
        this.yay('bilgi', { mesaj: `🚨 Acil fren: parça ${kalanSn.toFixed(1)} sn'de bitecekti, tampon ${tampon.toFixed(1)} sn. İptal!` });
        iptal.abort();
      }
    };

    const kayit = { iz: iz?.tur ?? '-', tur, url, aralik, kalite, indeks };
    this.hatOlcer.basladi();
    try {
      const sonuc = await tekrarlayarakIndir(url, { sinyal: iptal.signal, aralik, ilerleme });
      this.yay('istek', { ...kayit, bayt: sonuc.bayt, sureMs: sonuc.sureMs, durum: sonuc.durum, tahminBps: this.tahminci.tahmin() });
      return sonuc;
    } catch (hata) {
      if (hata.name === 'AbortError') this.yay('istek', { ...kayit, iptal: true, sureMs: performance.now() - baslangic });
      throw hata;
    } finally {
      this.hatOlcer.bitti();
      if (iz && iz.indirme === iptal) iz.indirme = null;
    }
  }
}
