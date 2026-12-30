# DASH Benzeri Akış (Sıfırdan)

Videoyu **bölmeden**, her kaliteyi tek bir MP4 dosyası olarak bırakan bir sistem. XML manifest (`.mpd`) her parçanın dosyanın **hangi baytlarında** olduğunu listeler. Oynatıcı parçaları `Range: bytes=…` isteğiyle alır, sunucu `206 Partial Content` döner. Ses ve görüntü **ayrı izler** olarak akar ve tarayıcıda iki ayrı SourceBuffer'a beslenir.

Hiçbir akış kütüphanesi (dash.js, Shaka, mp4box.js, Express) kullanılmadı. Üretilen MPD **gerçek DASH standardına uygundur**.

## Nasıl çalışıyor?

```
kaynak video ──► kodlama (ffmpeg) ──► paketleme ──► HTTP sunucusu ──► oynatıcı
                 240p / 480p / 720p   .mpd bayt haritası
```

1. **Paketleyici** görüntüyü üç kalitede, sesi ayrı bir iz olarak kodlar. MP4 kutularını okuyup her parçanın bayt aralığını MPD'ye yazar.
2. **Sunucu** `Range` isteklerine dosyanın yalnızca istenen kısmıyla yanıt verir.
3. **Oynatıcı** MPD'yi okur, indirme hızını ölçer, görüntü kalitesini seçer (ABR) ve ses ile görüntüyü ayrı `SourceBuffer`'lara ekler.

## Kurulum ve çalıştırma

Gereken: **Node.js 18+**. ffmpeg'i ayrıca kurman gerekmez; sistemde yoksa `ffmpeg-static` paketi kullanılır.

```bash
git clone https://github.com/MertAliuynk/dash-player.git
cd dash-player
npm install            # ffmpeg-static (tek bağımlılık, sadece kodlama için)
npm run ornek-video    # kaynak/ornek.mp4 test videosunu üretir
npm run hazirla        # 3 kalitede kodlar, medya/ klasörünü üretir
npm run sunucu         # http://localhost:8080
```

Tarayıcıda `http://localhost:8080` adresini aç ve ▶ düğmesine bas. Media Source Extensions destekleyen güncel bir masaüstü tarayıcı (Chrome, Edge, Firefox) gerekir.

Video dosyaları repoda yer almaz (`kaynak/`, `medya/`, `indirilenler/`); yukarıdaki komutlarla üretilir.

Kendi videonu kullanmak için `ornek-video` adımını atla:

```bash
npm run hazirla -- --girdi "C:\Videolar\tatil.mp4"
```

## Komutlar ve seçenekler

| Komut | Görevi | Seçenekler |
|---|---|---|
| `npm run ornek-video` | Test videosu üretir | `--sure` saniye (60) |
| `npm run hazirla` | Kodlar ve paketler | `--girdi` dosya, `--segment` saniye (4) |
| `npm run sunucu` | HTTP sunucusunu başlatır | `--port` (8080), `--hiz` kbps sınırı, `--gecikme` ms |
| `npm run indir` | Akışı indirip tek MP4 yapar (sunucu açıkken) | `--url` manifest adresi, `--kalite` ör. 480p |

Seçenekler `--` ile geçirilir: `npm run sunucu -- --port 9000 --hiz 1500 --gecikme 100`

Belirli bir ffmpeg kullanmak için `FFMPEG_YOLU` ortam değişkenine yolunu yaz.

## Neler üretiliyor?

```
medya/
├── manifest.mpd       ← XML: tüm temsilciler ve her parçanın bayt aralığı
├── video-240p.mp4     ← SESSİZ görüntü, tek dosya: [ftyp][moov][moof][mdat][moof][mdat]...
├── video-480p.mp4
├── video-720p.mp4
└── ses-128k.mp4       ← GÖRÜNTÜSÜZ ses, tek dosya
```

MPD'den bir kesit:

```xml
<Representation id="video-720p" bandwidth="2620000" codecs="avc1.4d401f" width="1280" height="720">
  <BaseURL>video-720p.mp4</BaseURL>
  <SegmentList timescale="15360">
    <Initialization range="0-790"/>            <!-- ftyp+moov -->
    <SegmentTimeline>
      <S t="0" d="61440" r="6"/>               <!-- 7 parça × 4 sn -->
      <S t="430080" d="30720"/>                <!-- son parça 2 sn -->
    </SegmentTimeline>
    <SegmentURL mediaRange="791-1238121"/>      <!-- 1. parça bu baytlarda -->
    ...
```

## Öne çıkan konular

| Konu | Nerede |
|---|---|
| **Bayt aralığı adresleme**: dosya bölünmez, sadece indekslenir | [`araclar/hazirla.js`](araclar/hazirla.js) → `temsilciCikar()` |
| **MPD hiyerarşisi**: Period › AdaptationSet › Representation, BaseURL kalıtımı, SegmentTimeline `r=` sıkıştırması | [`araclar/hazirla.js`](araclar/hazirla.js), [`istemci/js/mpd.js`](istemci/js/mpd.js) |
| **Range zorunluluğu**: sunucu 200 dönerse indirme durdurulur (200 MB'ı boşa indirmemek için) | [`istemci/js/indirme.js`](istemci/js/indirme.js) |
| **İki SourceBuffer**: `video.buffered` = iki tamponun kesişimi; en geride kalan iz belirler | [`istemci/js/oynatici.js`](istemci/js/oynatici.js) |
| **Ses parça sınırları farklı**: AAC karesi 1024 örnek, yani parçalar 4.000 değil ~4.011 sn | `konumuHesapla()` |
| **Ses için frag_keyframe kullanılmaz**: seste her kare anahtar karedir | [`araclar/hazirla.js`](araclar/hazirla.js) → `sesKodla()` |
| **Hat ölçer**: paralel ses+görüntü indirmesi hattı paylaşır. Tek tek ölçmek hızı yarı yarıya düşük gösterir | `HatOlcer` sınıfı |
| **Bant paylaşımı**: görüntü kalitesi seçilirken sesin kullandığı bant düşülür | `kaliteBelirle()` |
| **Mux**: indirici ses ve görüntüyü ayrı indirir, ffmpeg `-c copy` ile birleştirir | [`araclar/indirici.js`](araclar/indirici.js) |

## Dosya rehberi

| Dosya | Görevi |
|---|---|
| [`araclar/mp4-kutu.js`](araclar/mp4-kutu.js) | MP4 kutu çözümleyici |
| [`araclar/hazirla.js`](araclar/hazirla.js) | Kodlama, bayt aralıklarını çıkarma, MPD yazma |
| [`araclar/ffmpeg-bul.js`](araclar/ffmpeg-bul.js) | ffmpeg'i bulma ve çalıştırma, komut satırı argümanları |
| [`araclar/ornek-video.js`](araclar/ornek-video.js) | Test videosu üretimi |
| [`araclar/indirici.js`](araclar/indirici.js) | MPD → ses ve görüntü → birleştirilmiş MP4 |
| [`sunucu/sunucu.js`](sunucu/sunucu.js) | Framework'süz HTTP: Range/206/416, ETag/304, CORS, hız sınırlayıcı |
| [`istemci/js/mpd.js`](istemci/js/mpd.js) | MPD çözümleyici |
| [`istemci/js/indirme.js`](istemci/js/indirme.js) | Hız ölçümlü indirme, tekrar deneme |
| [`istemci/js/abr.js`](istemci/js/abr.js) | Bant tahmini ve kalite seçimi |
| [`istemci/js/oynatici.js`](istemci/js/oynatici.js) | MSE oynatıcı motoru |
| [`istemci/js/ana.js`](istemci/js/ana.js) | Arayüz: tablolar ve grafikler |

## Denemen gerekenler

| Dene | Ne göreceksin |
|---|---|
| ▶ Oynat, sonra F12 > Network'te bir isteğe tıkla | Request Headers'ta `Range: bytes=…`, yanıtta `206` ve `Content-Range` |
| Ağ istekleri tablosu | Aynı dosya (`video-720p.mp4`) her seferinde başka bir aralıkla isteniyor |
| Tampon şeritleri | Görüntü ve ses tamponları ayrı doluyor. Oynatılabilir kısım ikisinin kesişimi |
| Kaliteyi elle değiştir | Sadece görüntü tamponu yenileniyor, ses tamponuna hiç dokunulmuyor |
| İnternet hızı → 800 kbps | ABR görüntü kalitesini düşürüyor, ses aynı kalıyor |
| `npm run indir` | Önce iki ayrı dosya (sessiz video + ses), sonra birleştirilmiş MP4 |

## Kendin geliştirmek için alıştırmalar

1. **İkinci bir ses kalitesi ekle** (`SES_KALITELERI`'ne `{ ad: '64k', kbps: 64 }`). Oynatıcı ses için de ABR yapmaya hazır.
2. **SegmentTemplate desteği:** `mpd.js`'e `$Number$` / `$Time$` şablon çözümlemesi ekle ve ayrı segment dosyalarından oluşan bir akışı oynat.
3. **SegmentBase + sidx:** MPD'ye parça listesi yazmak yerine dosyanın başına `sidx` kutusu ekle. Oynatıcı önce onu indirip parçaları kendisi bulsun (YouTube'un eski yöntemi).
4. **Tek istekte birden çok parça:** Ardışık parçaları tek bir büyük Range isteğiyle almak istek sayısını azaltır. Hız ölçümü nasıl etkilenir?
5. **Canlı yayın:** `type="dynamic"` MPD üret ve `availabilityStartTime` ile zamana göre parça yayınla.
6. **Çoklu dil:** Farklı `lang` değerli ikinci bir ses AdaptationSet'i ekle, arayüze dil seçimi koy.

> ⚠️ İndirici öğrenme amaçlıdır. Yalnızca kendi sunucundaki veya indirme izni olan içeriklerde kullan.

## Kaynaklar

- DASH standardı: ISO/IEC 23009-1 · [DASH-IF yönergeleri](https://dashif.org/guidelines/)
- MP4 kutu formatı: ISO/IEC 14496-12
- [MDN: Media Source Extensions API](https://developer.mozilla.org/en-US/docs/Web/API/Media_Source_Extensions_API)
