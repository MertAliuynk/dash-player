class Ewma {
  constructor(yarilanmaOmruSn) {
    this.alfa = Math.exp(Math.log(0.5) / yarilanmaOmruSn);
    this.deger = 0;
    this.toplamAgirlik = 0;
  }

  ekle(agirlik, olcum) {
    const a = this.alfa ** agirlik;
    this.deger = olcum * (1 - a) + a * this.deger;
    this.toplamAgirlik += agirlik;
  }

  tahmin() {
    return this.deger / (1 - this.alfa ** this.toplamAgirlik);
  }
}

export class BantGenisligiTahmincisi {
  constructor() {
    this.hizli = new Ewma(2);
    this.yavas = new Ewma(5);
    this.ornekSayisi = 0;
    this.varsayilanBps = 600_000;
  }

  ornekEkle(sureMs, bayt, zorla = false) {
    if (bayt < 16_000 && !zorla) return;
    const sureSn = Math.max(sureMs, 1) / 1000;
    const bps = (bayt * 8) / sureSn;
    this.hizli.ekle(sureSn, bps);
    this.yavas.ekle(sureSn, bps);
    this.ornekSayisi++;
  }

  tahmin() {
    if (this.ornekSayisi === 0) return this.varsayilanBps;
    return Math.min(this.hizli.tahmin(), this.yavas.tahmin());
  }
}

const GUVENLIK_PAYI = 0.8;

const YUKSELTME_ICIN_TAMPON = 8;

const DUSURMEME_TAMPONU = 20;

export function kaliteSec({ varyantlar, tahminBps, ileriTamponSn, mevcutIdx }) {
  const kullanilabilir = tahminBps * GUVENLIK_PAYI;
  let hedef = 0;
  varyantlar.forEach((v, i) => {
    if (v.bant <= kullanilabilir) hedef = i;
  });

  if (mevcutIdx < 0) return hedef;

  if (hedef > mevcutIdx && ileriTamponSn < YUKSELTME_ICIN_TAMPON) {
    return mevcutIdx;
  }
  if (hedef < mevcutIdx && ileriTamponSn > DUSURMEME_TAMPONU) {
    return mevcutIdx;
  }
  return hedef;
}
