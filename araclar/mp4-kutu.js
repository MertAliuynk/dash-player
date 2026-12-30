export const KAPSAYICI_KUTULAR = new Set([
  'moov', 'trak', 'mdia', 'minf', 'stbl', 'mvex', 'moof', 'traf', 'edts', 'dinf',
]);

export function kutulariListele(veri, bas = 0, son = veri.length) {
  const kutular = [];
  let ofset = bas;

  while (ofset + 8 <= son) {
    let boyut = veri.readUInt32BE(ofset);

    const tip = veri.toString('latin1', ofset + 4, ofset + 8);
    let baslikBoyu = 8;

    if (boyut === 1) {
      boyut = Number(veri.readBigUInt64BE(ofset + 8));
      baslikBoyu = 16;
    } else if (boyut === 0) {
      boyut = son - ofset;
    }

    if (boyut < baslikBoyu || ofset + boyut > son) {
      throw new Error(`Bozuk kutu: '${tip}' ofset=${ofset} boyut=${boyut}`);
    }

    kutular.push({ tip, bas: ofset, son: ofset + boyut, boyut, icerikBas: ofset + baslikBoyu });

    ofset += boyut;
  }
  return kutular;
}

export function cocuklar(veri, kutu, icerikKaydirma = 0) {
  return kutulariListele(veri, kutu.icerikBas + icerikKaydirma, kutu.son);
}

export function cocukBul(veri, kutu, tip, icerikKaydirma = 0) {
  return cocuklar(veri, kutu, icerikKaydirma).find((k) => k.tip === tip) ?? null;
}

export function yolBul(veri, kutu, yol) {
  let simdiki = kutu;
  for (const tip of yol) {
    if (!simdiki) return null;
    simdiki = cocukBul(veri, simdiki, tip);
  }
  return simdiki;
}

function surumVeBayrak(veri, kutu) {
  const ilk4 = veri.readUInt32BE(kutu.icerikBas);
  return { surum: ilk4 >>> 24, bayraklar: ilk4 & 0x00ffffff };
}

const hex2 = (n) => n.toString(16).padStart(2, '0');

function videoGirdisiniCoz(veri, girdi) {
  const genislik = veri.readUInt16BE(girdi.icerikBas + 24);
  const yukseklik = veri.readUInt16BE(girdi.icerikBas + 26);
  const avcC = cocukBul(veri, girdi, 'avcC', 78);

  let kodek = girdi.tip;
  if (avcC) {
    const p = avcC.icerikBas;
    kodek = `${girdi.tip}.${hex2(veri[p + 1])}${hex2(veri[p + 2])}${hex2(veri[p + 3])}`;
  }
  return { kodek, genislik, yukseklik };
}

function sesGirdisiniCoz(veri, girdi) {
  const kanal = veri.readUInt16BE(girdi.icerikBas + 16);
  const orneklemeHizi = veri.readUInt32BE(girdi.icerikBas + 24) >>> 16;
  const esds = cocukBul(veri, girdi, 'esds', 28);
  const kodek = (esds && esdsCoz(veri, esds)) || 'mp4a.40.2';
  return { kodek, kanal, orneklemeHizi };
}

function esdsCoz(veri, esds) {
  let o = esds.icerikBas + 4;

  const tanimlayiciOku = () => {
    const etiket = veri[o++];
    let boyut = 0;
    for (let i = 0; i < 4; i++) {
      const b = veri[o++];
      boyut = (boyut << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return { etiket, boyut };
  };

  if (tanimlayiciOku().etiket !== 0x03) return null;
  o += 2;
  const bayrak = veri[o++];
  if (bayrak & 0x80) o += 2;
  if (bayrak & 0x40) o += 1 + veri[o];
  if (bayrak & 0x20) o += 2;

  if (tanimlayiciOku().etiket !== 0x04) return null;
  const nesneTipi = veri[o];
  o += 13;

  if (tanimlayiciOku().etiket !== 0x05) return `mp4a.${hex2(nesneTipi)}`;
  const sesNesneTipi = veri[o] >>> 3;
  return `mp4a.${nesneTipi.toString(16)}.${sesNesneTipi}`;
}

function izleriCoz(veri, moov) {
  const izler = new Map();

  for (const trak of cocuklar(veri, moov).filter((k) => k.tip === 'trak')) {
    const tkhd = cocukBul(veri, trak, 'tkhd');
    const { surum: tkhdSurum } = surumVeBayrak(veri, tkhd);
    const id = veri.readUInt32BE(tkhd.icerikBas + (tkhdSurum === 1 ? 20 : 12));

    const mdhd = yolBul(veri, trak, ['mdia', 'mdhd']);
    const { surum: mdhdSurum } = surumVeBayrak(veri, mdhd);
    const zamanOlcegi = veri.readUInt32BE(mdhd.icerikBas + (mdhdSurum === 1 ? 20 : 12));

    const hdlr = yolBul(veri, trak, ['mdia', 'hdlr']);
    const isleyici = veri.toString('latin1', hdlr.icerikBas + 8, hdlr.icerikBas + 12);
    const tur = isleyici === 'vide' ? 'video' : isleyici === 'soun' ? 'ses' : 'diger';

    const stsd = yolBul(veri, trak, ['mdia', 'minf', 'stbl', 'stsd']);
    const girdi = kutulariListele(veri, stsd.icerikBas + 8, stsd.son)[0];

    let ayrinti = { kodek: girdi?.tip ?? 'bilinmiyor' };
    if (girdi && (girdi.tip === 'avc1' || girdi.tip === 'avc3')) ayrinti = videoGirdisiniCoz(veri, girdi);
    else if (girdi && girdi.tip === 'mp4a') ayrinti = sesGirdisiniCoz(veri, girdi);

    izler.set(id, { id, tur, zamanOlcegi, varsayilanSure: 0, ...ayrinti });
  }

  const mvex = cocukBul(veri, moov, 'mvex');
  if (mvex) {
    for (const trex of cocuklar(veri, mvex).filter((k) => k.tip === 'trex')) {
      const izId = veri.readUInt32BE(trex.icerikBas + 4);
      const iz = izler.get(izId);
      if (iz) iz.varsayilanSure = veri.readUInt32BE(trex.icerikBas + 12);
    }
  }
  return izler;
}

function trafCoz(veri, traf, izler) {
  const tfhd = cocukBul(veri, traf, 'tfhd');
  const { bayraklar: tfhdBayrak } = surumVeBayrak(veri, tfhd);
  const izId = veri.readUInt32BE(tfhd.icerikBas + 4);
  let o = tfhd.icerikBas + 8;
  if (tfhdBayrak & 0x000001) o += 8;
  if (tfhdBayrak & 0x000002) o += 4;

  let varsayilanSure = izler.get(izId)?.varsayilanSure ?? 0;
  if (tfhdBayrak & 0x000008) varsayilanSure = veri.readUInt32BE(o);

  const tfdt = cocukBul(veri, traf, 'tfdt');
  let baslangic = 0;
  if (tfdt) {
    const { surum } = surumVeBayrak(veri, tfdt);
    baslangic = surum === 1
      ? Number(veri.readBigUInt64BE(tfdt.icerikBas + 4))
      : veri.readUInt32BE(tfdt.icerikBas + 4);
  }

  let sure = 0;
  let ornekSayisi = 0;
  for (const trun of cocuklar(veri, traf).filter((k) => k.tip === 'trun')) {
    const { bayraklar } = surumVeBayrak(veri, trun);
    const adet = veri.readUInt32BE(trun.icerikBas + 4);
    let p = trun.icerikBas + 8;
    if (bayraklar & 0x001) p += 4;
    if (bayraklar & 0x004) p += 4;

    const sureVar = (bayraklar & 0x100) !== 0;
    const ornekKaydiBoyu =
      (sureVar ? 4 : 0) +
      (bayraklar & 0x200 ? 4 : 0) +
      (bayraklar & 0x400 ? 4 : 0) +
      (bayraklar & 0x800 ? 4 : 0);

    for (let i = 0; i < adet; i++) {
      sure += sureVar ? veri.readUInt32BE(p) : varsayilanSure;
      p += ornekKaydiBoyu;
    }
    ornekSayisi += adet;
  }

  return { izId, baslangic, sure, ornekSayisi };
}

export function parcaliMp4Coz(veri) {
  const ustKutular = kutulariListele(veri);

  const moov = ustKutular.find((k) => k.tip === 'moov');
  if (!moov) throw new Error('moov kutusu yok — geçerli bir MP4 değil');
  if (!cocukBul(veri, moov, 'mvex')) {
    throw new Error('Bu dosya parçalı (fragmented) MP4 değil (mvex kutusu yok)');
  }

  const izler = izleriCoz(veri, moov);
  const fragmanlar = [];

  for (let i = 0; i < ustKutular.length; i++) {
    const kutu = ustKutular[i];
    if (kutu.tip !== 'moof') continue;

    const mdat = ustKutular[i + 1];
    if (!mdat || mdat.tip !== 'mdat') throw new Error(`moof'tan sonra mdat bekleniyordu (ofset ${kutu.bas})`);

    const izBilgileri = cocuklar(veri, kutu)
      .filter((k) => k.tip === 'traf')
      .map((traf) => trafCoz(veri, traf, izler));

    fragmanlar.push({ bas: kutu.bas, son: mdat.son, izler: izBilgileri });
  }

  return { init: { bas: 0, son: moov.son }, izler, fragmanlar };
}
