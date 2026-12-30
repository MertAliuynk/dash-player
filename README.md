# dash-player

DASH'in nasıl çalıştığını anlamak için sıfırdan yazılmış küçük bir video akış sistemi. Paketleyici, HTTP sunucusu ve oynatıcı bir arada.

Burada video parçalara ayrılıp ayrı dosyalara yazılmıyor. Her kalite tek bir MP4 olarak duruyor, `manifest.mpd` de hangi parçanın dosyanın hangi baytlarında olduğunu söylüyor. Oynatıcı ihtiyacı olan kısmı `Range` isteğiyle alıyor. Ses ve görüntü de ayrı dosyalarda.

dash.js, Shaka, Express gibi kütüphaneler yok. Dışarıdan sadece ffmpeg kullanılıyor: videoyu kodlamak ve indirilen sesle görüntüyü birleştirmek için.

## Çalıştırma

Node.js 18 veya üstü yeterli. Bilgisayarda ffmpeg yoksa `npm install` ile gelen `ffmpeg-static` kullanılıyor.

```bash
git clone https://github.com/MertAliuynk/dash-player.git
cd dash-player
npm install
npm run ornek-video
npm run hazirla
npm run sunucu
```

Sonra tarayıcıda http://localhost:8080 adresini aç. Chrome, Edge veya Firefox'un güncel bir sürümü olsun.

`ornek-video` 60 saniyelik bir test videosu üretiyor. Kendi videonu denemek istersen o adımı atlayıp şunu çalıştır:

```bash
npm run hazirla -- --girdi "C:\Videolar\tatil.mp4"
```

Videolar repoda yok, hepsi bu komutlarla bilgisayarında oluşuyor.

### Ayarlar

```bash
npm run ornek-video -- --sure 120
npm run hazirla -- --segment 2
npm run sunucu -- --port 9000 --hiz 1500 --gecikme 100
npm run indir -- --kalite 480p
```

`--hiz` bağlantıyı kbps cinsinden sınırlıyor, `--gecikme` her isteğe milisaniye ekliyor. Başka bir ffmpeg kullanacaksan yolunu `FFMPEG_YOLU` ortam değişkenine yaz.

## Nasıl çalışıyor

`hazirla` komutu şunları üretiyor:

```
medya/
  manifest.mpd
  video-240p.mp4    sadece görüntü
  video-480p.mp4
  video-720p.mp4
  ses-128k.mp4      sadece ses
```

Manifestin içi kabaca böyle:

```xml
<Representation id="video-720p" bandwidth="2620000" codecs="avc1.4d401f" width="1280" height="720">
  <BaseURL>video-720p.mp4</BaseURL>
  <SegmentList timescale="15360">
    <Initialization range="0-790"/>
    <SegmentTimeline>
      <S t="0" d="61440" r="6"/>
      <S t="430080" d="30720"/>
    </SegmentTimeline>
    <SegmentURL mediaRange="791-1238121"/>
    ...
```

Oynatıcı 720p'nin ilk parçasını istediğinde sunucuya `Range: bytes=791-1238121` gönderiyor, sunucu da `206` ile sadece o kısmı döndürüyor.

Ses ve görüntü ayrı olduğu için tarayıcıda iki `SourceBuffer` var. Video ancak ikisinin de dolu olduğu yerde oynuyor. Parça sınırları da birebir aynı değil: AAC kareleri 1024 örnek olduğundan ses parçaları tam 4 saniyeye denk gelmiyor.

Hız ölçümünde de bir incelik var. Ses ve görüntü aynı anda inerken bağlantıyı paylaşıyor, her indirmeyi tek başına ölçersen internet olduğundan yavaş görünüyor. `oynatici.js` içindeki `HatOlcer` bunun için var, toplam trafiğe bakıyor.

## Kurcalarken bakılacak şeyler

- F12 > Network'te bir video isteğine tıkla. Aynı dosya her seferinde başka bir bayt aralığıyla isteniyor.
- Kaliteyi elle değiştir. Görüntü tamponu yenileniyor, sese dokunulmuyor.
- İnternet hızını 800 kbps yap. Görüntü kalitesi düşüyor, ses aynı kalıyor.
- Sunucu açıkken `npm run indir` çalıştır. Önce ses ve görüntü ayrı iniyor, sonra tek MP4 oluyor.

## Dosyalar

```
araclar/hazirla.js        kodlama, bayt aralıkları, MPD yazma
araclar/mp4-kutu.js       MP4 kutularını okuyan çözümleyici
araclar/ornek-video.js    test videosu
araclar/indirici.js       akışı indirip tek MP4 yapan araç
araclar/ffmpeg-bul.js     ffmpeg'i bulup çalıştırma
sunucu/sunucu.js          HTTP sunucusu, Range, ETag, hız sınırı
istemci/js/oynatici.js    oynatıcının kendisi
istemci/js/abr.js         hız tahmini ve kalite seçimi
istemci/js/mpd.js         MPD çözümleyici
istemci/js/indirme.js     indirme ve hız ölçümü
istemci/js/ana.js         arayüz ve grafikler
```

## Eksikler

- Canlı yayın (`type="dynamic"`) yok.
- `SegmentTemplate` ve `sidx` okunmuyor, sadece `SegmentList` destekleniyor.
- Tek ses kalitesi var, dil seçimi yok.

`indir` komutu, indirme araçlarının akışı nasıl yakaladığını göstermek için var. İzin almadığın içeriklerde kullanma.

## Kaynaklar

- [DASH-IF yönergeleri](https://dashif.org/guidelines/)
- [MDN, Media Source Extensions](https://developer.mozilla.org/en-US/docs/Web/API/Media_Source_Extensions_API)

HLS ile yapılmış hâli: [hls-player](https://github.com/MertAliuynk/hls-player)
