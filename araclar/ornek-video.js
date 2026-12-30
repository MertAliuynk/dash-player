import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpegYolunuBul, ffmpegCalistir, argumanAl } from './ffmpeg-bul.js';

const proje = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const sure = Number(argumanAl('sure', 60));
const cikti = path.join(proje, 'kaynak', 'ornek.mp4');

fs.mkdirSync(path.dirname(cikti), { recursive: true });

const ffmpeg = await ffmpegYolunuBul();
console.log(`🎬 ${sure} saniyelik test videosu üretiliyor -> ${cikti}`);

await ffmpegCalistir(ffmpeg, [
  '-y',
  '-hide_banner',
  '-loglevel', 'error',
  '-stats',

  '-f', 'lavfi', '-i', `testsrc=size=1280x720:rate=30:duration=${sure}`,

  '-f', 'lavfi', '-i', `sine=frequency=440:beep_factor=4:sample_rate=48000:duration=${sure}`,

  '-vf', 'noise=alls=10:allf=t',

  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',

  '-c:a', 'aac', '-b:a', '192k',

  cikti,
]);

console.log('✅ Hazır! Şimdi: npm run hazirla');
