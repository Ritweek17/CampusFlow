import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { KokoroTTS } from 'kokoro-js';

const ROOT = process.cwd();
const VO_DIR = path.resolve(ROOT, 'scripts/brag/voiceover');
const MASTER_VO_PATH = path.join(VO_DIR, 'voiceover-master.wav');
const TIMING_JSON_PATH = path.join(VO_DIR, 'voiceover-timing.json');

const TOTAL_DURATION_SEC = 34.0;
const VOICE_ID = 'af_heart'; // Grade A — Kokoro-82M's warmest, most natural conversational voice

interface VoiceCue {
  id: string;
  startSec: number;
  maxDurationSec: number;
  text: string;
  baseSpeed: number;
}

const VOICE_CUES: VoiceCue[] = [
  {
    id: '01-hook',
    startSec: 0.35,
    maxDurationSec: 3.65,
    text: 'Campus queues... without the waiting room.',
    baseSpeed: 0.95,
  },
  {
    id: '02-portal-qr',
    startSec: 4.48,
    maxDurationSec: 4.75,
    text: 'Scan one campus Q R code, pick a desk, or reserve ahead.',
    baseSpeed: 0.98,
  },
  {
    id: '03-digital-pass',
    startSec: 9.75,
    maxDurationSec: 4.75,
    text: 'Your live digital pass tracks every turn, with ten-minute grace protection.',
    baseSpeed: 0.98,
  },
  {
    id: '04-staff-desk',
    startSec: 14.98,
    maxDurationSec: 4.25,
    text: 'Staff call, transfer, or pause any counter with one keystroke.',
    baseSpeed: 0.98,
  },
  {
    id: '05-lobby-display',
    startSec: 19.72,
    maxDurationSec: 4.75,
    text: 'Lobby screens stay synced live, with voice chimes and walk-up check-in.',
    baseSpeed: 0.98,
  },
  {
    id: '06-admin-analytics',
    startSec: 24.98,
    maxDurationSec: 4.75,
    text: 'Admins monitor wait times, set queue limits, and manage every counter.',
    baseSpeed: 0.98,
  },
  {
    id: '07-outro',
    startSec: 30.28,
    maxDurationSec: 3.45,
    text: 'CampusFlow. Scan once, follow your turn from anywhere.',
    baseSpeed: 0.97,
  },
];

function probeDurationSec(filePath: string): number {
  const out = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ])
    .toString()
    .trim();
  return Number.parseFloat(out) || 0;
}

async function main() {
  fs.mkdirSync(VO_DIR, { recursive: true });

  console.log('[kokoro] loading onnx-community/Kokoro-82M-v1.0-ONNX (dtype=q8, device=cpu)...');
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
    dtype: 'q8',
    device: 'cpu',
  });

  const renderedClips: Array<{
    id: string;
    path: string;
    startSec: number;
    durationSec: number;
    endSec: number;
    speed: number;
  }> = [];

  for (const cue of VOICE_CUES) {
    const rawPath = path.join(VO_DIR, `${cue.id}.raw.wav`);
    const cleanPath = path.join(VO_DIR, `${cue.id}.wav`);
    let speed = cue.baseSpeed;

    for (let attempt = 0; attempt < 2; attempt++) {
      const audio = await tts.generate(cue.text, {
        voice: VOICE_ID,
        speed,
      });
      await audio.save(rawPath);

      // Trim leading/trailing silence cleanly and resample to 48kHz stereo
      execFileSync('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-i',
        rawPath,
        '-af',
        'silenceremove=start_periods=1:start_silence=0.04:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB,areverse,afade=t=in:st=0:d=0.015',
        '-ar',
        '48000',
        '-ac',
        '2',
        cleanPath,
      ]);

      const dur = probeDurationSec(cleanPath);
      console.log(
        `[kokoro] ${cue.id} (attempt ${attempt + 1}, speed=${speed.toFixed(2)}): ${dur.toFixed(2)}s / max ${cue.maxDurationSec.toFixed(2)}s`
      );

      if (dur <= cue.maxDurationSec || attempt === 1) {
        renderedClips.push({
          id: cue.id,
          path: cleanPath,
          startSec: cue.startSec,
          durationSec: dur,
          endSec: Number((cue.startSec + dur).toFixed(3)),
          speed,
        });
        break;
      }

      // Gentle Kokoro-native speed nudge (capped at 1.06 so voice stays 100% human)
      speed = Math.min(1.06, Number((speed * (dur / cue.maxDurationSec) * 1.01).toFixed(2)));
    }

    if (fs.existsSync(rawPath)) {
      fs.unlinkSync(rawPath);
    }
  }

  // Composite all 7 voiceover clips onto a single studio-mastered 34.0s 48kHz stereo WAV
  // Vocal chain: clean high-pass -> subtle warmth (230Hz) + vocal clarity (3.1kHz) -> gentle de-ess (7.6kHz) -> smooth compression
  const inputs: string[] = ['-f', 'lavfi', '-t', String(TOTAL_DURATION_SEC), '-i', 'anullsrc=r=48000:cl=stereo'];
  const filterParts: string[] = [];
  const mixLabels: string[] = ['[0:a]'];

  renderedClips.forEach((clip, idx) => {
    inputs.push('-i', clip.path);
    const delayMs = Math.round(clip.startSec * 1000);
    const label = `[v${idx}]`;
    filterParts.push(`[${idx + 1}:a]adelay=${delayMs}|${delayMs}${label}`);
    mixLabels.push(label);
  });

  const vocalChain = [
    `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=0:normalize=0`,
    'highpass=f=85',
    'equalizer=f=230:t=q:w=1.2:g=1.6',
    'equalizer=f=3100:t=q:w=1.4:g=1.3',
    'equalizer=f=7600:t=q:w=1.6:g=-1.8',
    'acompressor=threshold=-18dB:ratio=2.3:attack=14:release=140:makeup=2.2',
    'alimiter=limit=0.92',
  ].join(',');

  filterParts.push(`${vocalChain}[vout]`);

  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    ...inputs,
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vout]',
    '-t',
    String(TOTAL_DURATION_SEC),
    '-ar',
    '48000',
    '-ac',
    '2',
    MASTER_VO_PATH,
  ]);

  fs.writeFileSync(
    TIMING_JSON_PATH,
    JSON.stringify(
      {
        voice: VOICE_ID,
        model: 'onnx-community/Kokoro-82M-v1.0-ONNX',
        totalDurationSec: TOTAL_DURATION_SEC,
        clips: renderedClips.map(({ id, startSec, durationSec, endSec, speed }) => ({
          id,
          startSec,
          durationSec,
          endSec,
          speed,
        })),
      },
      null,
      2
    )
  );

  const totalDur = probeDurationSec(MASTER_VO_PATH);
  const sizeKb = (fs.statSync(MASTER_VO_PATH).size / 1024).toFixed(1);
  console.log(`[kokoro] master voiceover ready: ${MASTER_VO_PATH} (${totalDur.toFixed(2)}s, ${sizeKb} KB)`);
}

main().catch((err) => {
  console.error('[kokoro] error:', err);
  process.exit(1);
});
