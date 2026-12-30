import { spawn, spawnSync } from 'node:child_process';

export async function ffmpegYolunuBul() {
  if (process.env.FFMPEG_YOLU) return process.env.FFMPEG_YOLU;

  const deneme = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  if (deneme.status === 0) return 'ffmpeg';

  try {
    const modul = await import('ffmpeg-static');
    if (modul.default) return modul.default;
  } catch {
  }

  throw new Error(
    'ffmpeg bulunamadı!\n' +
      '  Çözüm 1: Proje klasöründe "npm install" çalıştır (ffmpeg-static paketini indirir)\n' +
      '  Çözüm 2: ffmpeg\'i kurup PATH\'e ekle (https://ffmpeg.org/download.html)\n' +
      '  Çözüm 3: FFMPEG_YOLU ortam değişkenine ffmpeg.exe yolunu yaz'
  );
}

export function ffmpegCalistir(ffmpegYolu, argumanlar) {
  return new Promise((coz, reddet) => {
    const surec = spawn(ffmpegYolu, argumanlar, { stdio: ['ignore', 'inherit', 'inherit'] });

    surec.on('error', reddet);

    surec.on('close', (kod) => {
      if (kod === 0) coz();
      else reddet(new Error(`ffmpeg ${kod} çıkış koduyla bitti`));
    });
  });
}

export function argumanAl(ad, varsayilan) {
  const i = process.argv.indexOf(`--${ad}`);
  return i > -1 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : varsayilan;
}
