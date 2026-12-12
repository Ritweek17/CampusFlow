import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { Resvg } from '@resvg/resvg-js';
import QRCode from 'qrcode';

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;
const DURATION_SEC = 34;
const TOTAL_FRAMES = DURATION_SEC * FPS; // 1020 frames exact

const ROOT = process.cwd();
const FONTS_DIR = path.resolve(ROOT, 'scripts/brag/fonts');
const SKILL_DIR = path.resolve(ROOT, 'skills/brag');
const PUBLIC_BRAG_DIR = path.resolve(ROOT, 'public/brag');
const OUTPUT_BRAG_DIR = path.resolve(ROOT, 'brag-output');
const AUDIT_DIR = path.resolve(ROOT, 'scripts/brag/audit-stills');
const VOICEOVER_PATH = path.resolve(ROOT, 'scripts/brag/voiceover/voiceover-master.wav');

const MUSIC_PATH = path.join(
  SKILL_DIR,
  'assets/music/happy-beats-business-moves-vol-9-by-ende-dot-app.mp3'
);
const SFX_IMPACT_1 = path.join(SKILL_DIR, 'assets/sfx/impact/impactSoft_medium_001.ogg');
const SFX_IMPACT_4 = path.join(SKILL_DIR, 'assets/sfx/impact/impactSoft_medium_004.ogg');
const SFX_CLICK = path.join(SKILL_DIR, 'assets/sfx/interface/click_003.ogg');
const SFX_BONG = path.join(SKILL_DIR, 'assets/sfx/interface/bong_001.ogg');

const FONT_FILES = [
  'Outfit-Regular.ttf',
  'Outfit-SemiBold.ttf',
  'DMSans-Regular.ttf',
  'DMSans-Medium.ttf',
  'DMSans-SemiBold.ttf',
  'JetBrainsMono-Medium.ttf',
  'JetBrainsMono-SemiBold.ttf',
  'JetBrainsMono-Bold.ttf',
].map((f) => path.join(FONTS_DIR, f));

// Exact beat-locked scene boundary timestamps (114.84 BPM downbeats)
const T_S2 = 4.23;
const T_S3 = 9.5;
const T_S4 = 14.76;
const T_S5 = 19.48;
const T_S6 = 24.74;
const T_S7 = 30.01;
const TRANS_HALF = 0.34; // 0.68s smooth overlapping kinetic transition window

// ============================================================================
// Motion & Easing Toolkit
// ============================================================================
const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * clamp(t);
const progress = (t: number, start: number, end: number) =>
  end <= start ? (t >= start ? 1 : 0) : clamp((t - start) / (end - start));

const easeOutCubic = (t: number) => {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 3);
};
const easeOutQuart = (t: number) => {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 4);
};
const easeOutQuint = (t: number) => {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 5);
};
const easeInOutCubic = (t: number) => {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const easeInOutQuart = (t: number) => {
  const x = clamp(t);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
};
// Subtle tactile spring overshoot for motion graphics elements
const easeOutBack = (t: number, overshoot = 1.25) => {
  const x = clamp(t);
  const c1 = overshoot;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

// Real scannable QR code generator
function buildQrSvgModules(url: string, x: number, y: number, size: number): string {
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const count = qr.modules.size;
  const quiet = 3;
  const total = count + quiet * 2;
  const cell = size / total;
  let rects = `<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="#FFFFFF" rx="14" />`;
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.modules.get(r, c)) {
        const rx = (x + (c + quiet) * cell).toFixed(2);
        const ry = (y + (r + quiet) * cell).toFixed(2);
        const rw = (cell + 0.25).toFixed(2);
        rects += `<rect x="${rx}" y="${ry}" width="${rw}" height="${rw}" fill="#000000" />`;
      }
    }
  }
  return rects;
}

const QR_PORTAL_LARGE = buildQrSvgModules('https://campusflow.app/scan', 1300, 300, 380);
const QR_DISPLAY_COMPACT = buildQrSvgModules('https://campusflow.app/scan', 1480, 740, 224);

// Extract real per-frame RMS energy from music + voiceover for organic kinetic micro-motion
function extractPerFrameRms(audioPath: string): number[] {
  const sampleRate = 8000;
  const pcm = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    audioPath,
    '-t',
    String(DURATION_SEC),
    '-ac',
    '1',
    '-ar',
    String(sampleRate),
    '-f',
    's16le',
    'pipe:1',
  ]);

  const samplesPerFrame = Math.floor(sampleRate / FPS);
  const rawRms: number[] = [];
  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const startSample = f * samplesPerFrame;
    let sumSq = 0;
    let count = 0;
    for (let s = 0; s < samplesPerFrame; s++) {
      const byteOffset = (startSample + s) * 2;
      if (byteOffset + 1 < pcm.length) {
        const sample = pcm.readInt16LE(byteOffset) / 32768;
        sumSq += sample * sample;
        count++;
      }
    }
    rawRms.push(count > 0 ? Math.sqrt(sumSq / count) : 0);
  }

  const maxRms = Math.max(...rawRms, 0.001);
  const smoothed: number[] = [];
  let prev = 0;
  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const norm = rawRms[f] / maxRms;
    prev = prev * 0.7 + norm * 0.3;
    smoothed.push(prev);
  }
  return smoothed;
}

function brandMarkSvg(cx: number, cy: number, r: number, darkBg = false): string {
  const outerFill = darkBg ? '#FFFFFF' : '#141413';
  const innerStroke = darkBg ? '#141413' : '#FFFFFF';
  return `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${outerFill}" />
    <circle cx="${cx}" cy="${cy}" r="${(r * 0.38).toFixed(1)}" fill="none" stroke="${innerStroke}" stroke-width="${(r * 0.16).toFixed(1)}" />
  `;
}

function animatedGridSvg(drawP: number, opacity = 0.035, stroke = '#141413'): string {
  const lines: string[] = [];
  const p = easeOutQuart(drawP);
  const vLen = HEIGHT;
  const hLen = WIDTH;
  for (let x = 160; x < WIDTH; x += 160) {
    const offset = (vLen * (1 - p)).toFixed(1);
    lines.push(
      `<line x1="${x}" y1="0" x2="${x}" y2="${HEIGHT}" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="1" stroke-dasharray="${vLen}" stroke-dashoffset="${offset}" />`
    );
  }
  for (let y = 180; y < HEIGHT; y += 180) {
    const offset = (hLen * (1 - p)).toFixed(1);
    lines.push(
      `<line x1="0" y1="${y}" x2="${WIDTH}" y2="${y}" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="1" stroke-dasharray="${hLen}" stroke-dashoffset="${offset}" />`
    );
  }
  return lines.join('');
}

interface ScenePayload {
  defs: string;
  body: string;
}

// ============================================================================
// SCENE 1 (0.00s – 4.23s): Kinetic Architectural Hook
// ============================================================================
function renderScene1(t: number, rms: number, voRms: number): ScenePayload {
  const gridDraw = progress(t, 0.0, 1.15);
  const brandIn = easeOutCubic(progress(t, 0.12, 0.68));
  const line1P = easeOutQuint(progress(t, 0.25, 1.05));
  const line2P = easeOutQuint(progress(t, 0.72, 1.52));
  const subP = easeOutQuart(progress(t, 1.38, 2.02));
  const ruleP = easeOutCubic(progress(t, 0.2, 3.8));

  // Subtle living orbital rings on the right canvas
  const orbitRot = t * 14;
  const haloR = 540 + rms * 65 + voRms * 40;
  const deskTags = [
    { code: 'ADM', label: 'Admissions', angle: -52, delay: 1.55 },
    { code: 'FEE', label: 'Accounts', angle: -16, delay: 1.72 },
    { code: 'HST', label: 'Hostel', angle: 20, delay: 1.89 },
    { code: 'SCH', label: 'Scholarship', angle: 54, delay: 2.06 },
  ];

  const orbitBadgesSvg = deskTags
    .map((d) => {
      const p = easeOutBack(progress(t, d.delay, d.delay + 0.55), 1.35);
      const op = easeOutCubic(progress(t, d.delay, d.delay + 0.35));
      const rad = ((d.angle + Math.sin(t * 1.4 + d.delay) * 2.5) * Math.PI) / 180;
      const dist = lerp(220, 292, p);
      const bx = 1490 + Math.cos(rad) * dist;
      const by = 520 + Math.sin(rad) * dist;
      return `
        <g opacity="${op.toFixed(3)}" transform="translate(${bx.toFixed(1)}, ${by.toFixed(1)}) scale(${lerp(0.75, 1, p).toFixed(3)})">
          <rect x="-86" y="-26" width="172" height="52" rx="26" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
          <circle cx="-62" cy="0" r="5" fill="#2C5F4F" />
          <text x="-48" y="5" font-family="JetBrains Mono" font-size="14" font-weight="600" fill="#2C5F4F">${d.code}</text>
          <text x="-6" y="5" font-family="DM Sans" font-size="14" font-weight="500" fill="#141413">${d.label}</text>
        </g>
      `;
    })
    .join('');

  // Voice-reactive kinetic waveform bars along bottom rule
  const eqBars: string[] = [];
  for (let i = 0; i < 18; i++) {
    const wave = Math.abs(Math.sin(t * 7.5 + i * 0.55));
    const h = 4 + (voRms * 22 + rms * 8) * (0.35 + 0.65 * wave);
    const x = 1520 + i * 11;
    eqBars.push(
      `<rect x="${x}" y="${(956 - h / 2).toFixed(1)}" width="4" height="${h.toFixed(1)}" rx="2" fill="#2C5F4F" fill-opacity="${(0.35 + voRms * 0.55).toFixed(3)}" />`
    );
  }

  const defs = `
    <radialGradient id="s1Glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#2C5F4F" stop-opacity="${(0.09 + rms * 0.035).toFixed(4)}" />
      <stop offset="60%" stop-color="#2C5F4F" stop-opacity="${(0.025 + rms * 0.015).toFixed(4)}" />
      <stop offset="100%" stop-color="#2C5F4F" stop-opacity="0" />
    </radialGradient>
    <clipPath id="s1Line1Mask"><rect x="120" y="340" width="1300" height="145" /></clipPath>
    <clipPath id="s1Line2Mask"><rect x="120" y="472" width="1300" height="145" /></clipPath>
    <clipPath id="s1SubMask"><rect x="120" y="620" width="1200" height="72" /></clipPath>
  `;

  const body = `
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#F8F8F6" />
    ${animatedGridSvg(gridDraw, 0.035, '#141413')}
    <circle cx="1490" cy="520" r="${haloR.toFixed(1)}" fill="url(#s1Glow)" />

    <!-- Kinetic Orbital Ring Sculpture (Right Focal Geometry) -->
    <g opacity="${easeOutCubic(progress(t, 0.4, 1.3)).toFixed(3)}">
      <circle cx="1490" cy="520" r="292" fill="none" stroke="#E8E8E3" stroke-width="1.5" stroke-dasharray="6 10" transform="rotate(${orbitRot.toFixed(2)} 1490 520)" />
      <circle cx="1490" cy="520" r="${(204 + voRms * 18).toFixed(1)}" fill="none" stroke="#2C5F4F" stroke-opacity="0.22" stroke-width="1.5" />
      <circle cx="1490" cy="520" r="118" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
      ${brandMarkSvg(1490, 520, 42, false)}
      <circle cx="1526" cy="486" r="${(7 + rms * 3).toFixed(1)}" fill="#2C5F4F" />
    </g>
    ${orbitBadgesSvg}

    <!-- Top Brand Header -->
    <g opacity="${brandIn.toFixed(3)}" transform="translate(0, ${lerp(14, 0, brandIn).toFixed(2)})">
      ${brandMarkSvg(144, 118, 22, false)}
      <text x="184" y="128" font-family="Outfit" font-size="30" font-weight="600" letter-spacing="-0.6" fill="#141413">campus<tspan font-weight="400" fill="#6E6E68">flow</tspan></text>
      <text x="1780" y="126" text-anchor="end" font-family="JetBrains Mono" font-size="15" font-weight="500" letter-spacing="1.6" fill="#6E6E68">DIGITAL CAMPUS QUEUE SYSTEM</text>
      <line x1="120" y1="168" x2="${(120 + 1680 * easeOutQuart(progress(t, 0.15, 0.95))).toFixed(1)}" y2="168" stroke="#E8E8E3" stroke-width="1.5" />
    </g>

    <!-- Masked Kinetic Headline (Rises out of invisible baseline masks) -->
    <g clip-path="url(#s1Line1Mask)">
      <text x="140" y="${(458 + lerp(130, 0, line1P)).toFixed(2)}" font-family="Outfit" font-size="108" font-weight="600" letter-spacing="${lerp(2.5, -3.2, line1P).toFixed(2)}" fill="#141413">Campus queues,</text>
    </g>
    <g clip-path="url(#s1Line2Mask)">
      <text x="140" y="${(576 + lerp(130, 0, line2P)).toFixed(2)}" font-family="Outfit" font-size="108" font-weight="600" letter-spacing="${lerp(2.5, -3.2, line2P).toFixed(2)}" fill="#141413">without the <tspan fill="#2C5F4F">waiting room.</tspan></text>
    </g>
    <g clip-path="url(#s1SubMask)">
      <text x="144" y="${(664 + lerp(58, 0, subP)).toFixed(2)}" font-family="DM Sans" font-size="28" font-weight="400" fill="#6E6E68">Quick Join, Find My Pass, capacity meters, spoken lobby TV, and analytics.</text>
    </g>

    <!-- Bottom Architectural Timeline + Live Voice Waveform -->
    <line x1="140" y1="918" x2="1780" y2="918" stroke="#E8E8E3" stroke-width="1.5" />
    <line x1="140" y1="918" x2="${(140 + 1640 * ruleP).toFixed(1)}" y2="918" stroke="#2C5F4F" stroke-width="2.5" />
    <text x="140" y="962" font-family="JetBrains Mono" font-size="15" font-weight="500" fill="#6E6E68">01 / 07  ·  CAMPUSFLOW LAUNCH FILM</text>
    ${eqBars.join('')}
  `;

  return { defs, body };
}

// ============================================================================
// SCENE 2 (4.23s – 9.50s): Portal, QR Scan Hub, Capacity & After-Hours Reserve
// ============================================================================
function renderScene2(t: number, rms: number): ScenePayload {
  const localT = t - (T_S2 - TRANS_HALF);
  const headIn = easeOutQuart(progress(localT, 0.02, 0.52));

  // Beat-synced selection on Accounts & Fee Desk at t = 6.34s (strong beat 1.00!)
  const cursorMoveP = easeInOutCubic(progress(t, 5.45, 6.26));
  const clickBeat = progress(t, 6.28, 6.48);
  const selected = t >= 6.34;
  const selectEase = easeOutCubic(progress(t, 6.34, 6.85));
  const clickScale = clickBeat > 0 && clickBeat < 1 ? 1 - Math.sin(clickBeat * Math.PI) * 0.024 : 1;

  // After-hours reserved highlight pops cleanly on Scholarship Cell at t = 7.40s
  const reservePop = easeOutBack(progress(t, 7.35, 7.95), 1.35);

  const cursorX = lerp(380, 955, cursorMoveP);
  const cursorY = lerp(700, 560, cursorMoveP);
  const cursorOp = easeOutCubic(progress(t, 5.2, 5.5)) * (1 - easeOutCubic(progress(t, 7.2, 7.65)));

  // Viewfinder reticle lock + sage scan laser sweep
  const reticleLock = easeOutBack(progress(localT, 0.45, 1.15), 1.4);
  const retInset = lerp(26, 0, reticleLock);
  const scanP = progress(t, 6.1, 8.75);
  const scanY = lerp(314, 666, 0.5 - 0.5 * Math.cos(scanP * Math.PI * 2));
  const scanOp = scanP > 0 && scanP < 1 ? Math.sin(Math.min(1, scanP * 4) * Math.PI * 0.5) * 0.9 : 0;

  // Subtle camera push toward QR card near end of Scene 2 to prep match-cut into Scene 3
  const pushP = easeInOutCubic(progress(t, 8.85, 9.5));
  const camScale = lerp(1, 1.035, pushP);

  const desks = [
    {
      name: 'Admission Office',
      prefix: 'ADM',
      wait: '~6 min',
      slotsUsed: 14,
      slotsMax: 40,
      status: 'OPEN',
      hours: '09:30 – 16:30',
      x: 120,
      y: 356,
      isTarget: false,
      isReserved: false,
    },
    {
      name: 'Accounts &amp; Fee Desk',
      prefix: 'FEE',
      wait: '~3 min',
      slotsUsed: selected ? 12 : 11,
      slotsMax: 30,
      status: 'OPEN',
      hours: '09:30 – 16:30',
      x: 612,
      y: 356,
      isTarget: true,
      isReserved: false,
    },
    {
      name: 'Hostel &amp; Housing',
      prefix: 'HST',
      wait: '~4 min',
      slotsUsed: 9,
      slotsMax: 35,
      status: 'OPEN',
      hours: '09:30 – 16:30',
      x: 120,
      y: 622,
      isTarget: false,
      isReserved: false,
    },
    {
      name: 'Scholarship Cell',
      prefix: 'SCH',
      wait: 'Next 09:30 AM',
      slotsUsed: 18,
      slotsMax: 25,
      status: t >= 7.35 ? 'RESERVE' : 'OPEN',
      hours: 'After-Hours Ready',
      x: 612,
      y: 622,
      isTarget: false,
      isReserved: t >= 7.35,
    },
  ];

  const deskCardsSvg = desks
    .map((d, idx) => {
      const cardIn = easeOutBack(progress(localT, 0.16 + idx * 0.09, 0.72 + idx * 0.09), 1.15);
      const cardOp = easeOutCubic(progress(localT, 0.16 + idx * 0.09, 0.52 + idx * 0.09));
      const cardY = d.y + lerp(30, 0, cardIn);
      const isActiveCard = d.isTarget && selected;
      const borderCol = isActiveCard ? '#2C5F4F' : d.isReserved ? '#8C5A14' : '#E8E8E3';
      const borderW = isActiveCard || d.isReserved ? 2.2 : 1.5;
      const bgCol = isActiveCard ? '#EDF3F0' : '#FFFFFF';
      const btnBg = isActiveCard ? '#2C5F4F' : d.isReserved ? '#8C5A14' : '#141413';
      const btnText = isActiveCard ? 'Booked · FEE-019' : d.isReserved ? 'Reserve Token →' : 'Quick Join →';
      const cx = d.x + 232;
      const cy = cardY + 118;
      const sc = d.isTarget ? clickScale : d.isReserved ? lerp(0.985, 1, reservePop) : 1;

      const pct = Math.round((d.slotsUsed / d.slotsMax) * 100);
      const avail = Math.max(0, d.slotsMax - d.slotsUsed);
      const capFillW = 408 * (d.slotsUsed / d.slotsMax) * easeOutQuart(progress(localT, 0.55 + idx * 0.08, 1.25 + idx * 0.08));

      return `
        <g opacity="${cardOp.toFixed(3)}" transform="translate(${cx}, ${cy}) scale(${sc.toFixed(4)}) translate(${-cx}, ${-cy})">
          ${isActiveCard ? `<rect x="${d.x - 6}" y="${cardY - 6}" width="476" height="248" rx="30" fill="#2C5F4F" fill-opacity="${(0.09 + rms * 0.06).toFixed(3)}" />` : ''}
          <rect x="${d.x}" y="${cardY}" width="464" height="236" rx="24" fill="${bgCol}" stroke="${borderCol}" stroke-width="${borderW}" />
          <text x="${d.x + 28}" y="${cardY + 42}" font-family="JetBrains Mono" font-size="14" font-weight="600" fill="${d.isReserved ? '#8C5A14' : '#2C5F4F'}">${d.prefix}</text>
          <circle cx="${d.x + 356}" cy="${cardY + 37}" r="4.5" fill="${d.isReserved ? '#A66E1B' : '#2C5F4F'}" />
          <text x="${d.x + 369}" y="${cardY + 42}" font-family="JetBrains Mono" font-size="13" font-weight="600" fill="${d.isReserved ? '#8C5A14' : '#2C5F4F'}">${d.status}</text>
          <text x="${d.x + 28}" y="${cardY + 84}" font-family="Outfit" font-size="27" font-weight="600" letter-spacing="-0.6" fill="#141413">${d.name}</text>

          <!-- Live Capacity Meter Header & Hairline Bar -->
          <text x="${d.x + 28}" y="${cardY + 118}" font-family="DM Sans" font-size="13" font-weight="500" fill="${d.isReserved ? '#8C5A14' : '#6E6E68'}">${d.isReserved ? 'Filling fast' : 'Desk capacity'} · ${d.wait}</text>
          <text x="${d.x + 436}" y="${cardY + 118}" text-anchor="end" font-family="JetBrains Mono" font-size="12" font-weight="600" fill="#3F3E3B">${avail} of ${d.slotsMax} open · ${pct}%</text>
          <rect x="${d.x + 28}" y="${cardY + 132}" width="408" height="5" rx="2.5" fill="#ECECE7" />
          <rect x="${d.x + 28}" y="${cardY + 132}" width="${capFillW.toFixed(1)}" height="5" rx="2.5" fill="${d.isReserved ? '#A66E1B' : '#2C5F4F'}" />

          <line x1="${d.x + 28}" y1="${cardY + 158}" x2="${d.x + 436}" y2="${cardY + 158}" stroke="${isActiveCard ? '#C9DBD3' : '#EFEFEA'}" stroke-width="1.5" />
          <rect x="${d.x + 258}" y="${cardY + 174}" width="178" height="40" rx="20" fill="${btnBg}" />
          <text x="${d.x + 347}" y="${cardY + 199}" text-anchor="middle" font-family="DM Sans" font-size="14" font-weight="600" fill="#FFFFFF">${btnText}</text>
          <text x="${d.x + 28}" y="${cardY + 199}" font-family="JetBrains Mono" font-size="13" font-weight="500" fill="#6E6E68">${d.hours}</text>
        </g>
      `;
    })
    .join('');

  const qrIn = easeOutQuart(progress(localT, 0.2, 0.85));

  // Corner viewfinder bracket path coordinates around QR (1282, 282, 416x416)
  const qx1 = 1282 - retInset;
  const qy1 = 282 - retInset;
  const qx2 = 1698 + retInset;
  const qy2 = 698 + retInset;
  const bLen = 32;

  const defs = `
    <clipPath id="s2TitleMask"><rect x="110" y="110" width="1020" height="72" /></clipPath>
  `;

  const body = `
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#F8F8F6" />
    ${animatedGridSvg(1, 0.028, '#141413')}

    <g transform="translate(1490, 530) scale(${camScale.toFixed(4)}) translate(-1490, -530)">
      <!-- Top Header, Desk Filter Tabs & Find Pass Pill -->
      <text x="120" y="102" font-family="JetBrains Mono" font-size="15" font-weight="600" letter-spacing="1.4" fill="#2C5F4F" opacity="${headIn.toFixed(3)}">02 / 07  ·  QUICK JOIN, FIND MY PASS &amp; LIVE CAPACITY</text>
      <g clip-path="url(#s2TitleMask)">
        <text x="120" y="${(164 + lerp(64, 0, headIn)).toFixed(2)}" font-family="Outfit" font-size="52" font-weight="600" letter-spacing="-1.6" fill="#141413">Quick Join. Instant Pass Lookup.</text>
      </g>

      <!-- Interactive Portal Action Bar (Find Pass + Segmented Filter Tabs) -->
      <g opacity="${headIn.toFixed(3)}" transform="translate(0, ${lerp(14, 0, headIn).toFixed(2)})">
        <rect x="1180" y="114" width="152" height="44" rx="22" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
        <circle cx="1207" cy="134" r="6" fill="none" stroke="#2C5F4F" stroke-width="2" />
        <line x1="1212" y1="139" x2="1216" y2="143" stroke="#2C5F4F" stroke-width="2" stroke-linecap="round" />
        <text x="1227" y="141" font-family="DM Sans" font-size="14" font-weight="600" fill="#141413">Find Pass</text>

        <rect x="1348" y="114" width="452" height="44" rx="22" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
        <rect x="1353" y="119" width="128" height="34" rx="17" fill="#141413" />
        <text x="1417" y="141" text-anchor="middle" font-family="DM Sans" font-size="13" font-weight="600" fill="#FFFFFF">All Desks</text>
        <text x="1552" y="141" text-anchor="middle" font-family="DM Sans" font-size="13" font-weight="500" fill="#6E6E68">Open Now (4)</text>
        <text x="1718" y="141" text-anchor="middle" font-family="DM Sans" font-size="13" font-weight="500" fill="#6E6E68">Shortest Wait</text>
      </g>

      <g opacity="${headIn.toFixed(3)}" transform="translate(0, ${lerp(18, 0, headIn).toFixed(2)})">
        <rect x="120" y="204" width="956" height="114" rx="22" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
        <line x1="438" y1="226" x2="438" y2="296" stroke="#EFEFEA" stroke-width="1.5" />
        <line x1="756" y1="226" x2="756" y2="296" stroke="#EFEFEA" stroke-width="1.5" />

        <text x="154" y="244" font-family="DM Sans" font-size="15" font-weight="500" fill="#6E6E68">Active in Queue</text>
        <text x="154" y="290" font-family="Outfit" font-size="36" font-weight="600" fill="#141413">${selected ? '53' : '52'}</text>

        <text x="472" y="244" font-family="DM Sans" font-size="15" font-weight="500" fill="#6E6E68">Remembered Autofill</text>
        <text x="472" y="290" font-family="JetBrains Mono" font-size="30" font-weight="600" fill="#2C5F4F">CS24B042</text>

        <text x="790" y="244" font-family="DM Sans" font-size="15" font-weight="500" fill="#6E6E68">Pass Recovery</text>
        <text x="790" y="290" font-family="Outfit" font-size="32" font-weight="600" fill="#141413">Roll / Token ID</text>
      </g>

      <!-- Equal 2x2 Service Desks -->
      ${deskCardsSvg}

      <!-- Right Architectural QR Check-In Card with Kinetic Viewfinder Reticle -->
      <g opacity="${qrIn.toFixed(3)}" transform="translate(0, ${lerp(28, 0, qrIn).toFixed(2)})">
        <rect x="1180" y="204" width="620" height="654" rx="30" fill="#FFFFFF" stroke="${selected ? '#2C5F4F' : '#E8E8E3'}" stroke-width="${selected ? 2.5 : 1.5}" />
        <text x="1490" y="256" text-anchor="middle" font-family="JetBrains Mono" font-size="15" font-weight="600" letter-spacing="1.4" fill="#2C5F4F">PRINTABLE QR POSTER · ZERO APP</text>

        ${QR_PORTAL_LARGE}

        <!-- Animated Viewfinder Corner Brackets -->
        <g fill="none" stroke="${selected ? '#2C5F4F' : '#141413'}" stroke-width="4" stroke-linecap="round">
          <path d="M ${qx1.toFixed(1)},${(qy1 + bLen).toFixed(1)} L ${qx1.toFixed(1)},${qy1.toFixed(1)} L ${(qx1 + bLen).toFixed(1)},${qy1.toFixed(1)}" />
          <path d="M ${(qx2 - bLen).toFixed(1)},${qy1.toFixed(1)} L ${qx2.toFixed(1)},${qy1.toFixed(1)} L ${qx2.toFixed(1)},${(qy1 + bLen).toFixed(1)}" />
          <path d="M ${qx1.toFixed(1)},${(qy2 - bLen).toFixed(1)} L ${qx1.toFixed(1)},${qy2.toFixed(1)} L ${(qx1 + bLen).toFixed(1)},${qy2.toFixed(1)}" />
          <path d="M ${(qx2 - bLen).toFixed(1)},${qy2.toFixed(1)} L ${qx2.toFixed(1)},${qy2.toFixed(1)} L ${qx2.toFixed(1)},${(qy2 - bLen).toFixed(1)}" />
        </g>

        <!-- Laser Scan Beam -->
        ${
          scanOp > 0.01
            ? `
              <rect x="1296" y="${(scanY - 26).toFixed(1)}" width="388" height="26" fill="#2C5F4F" fill-opacity="${(scanOp * 0.14).toFixed(3)}" />
              <line x1="1296" y1="${scanY.toFixed(1)}" x2="1684" y2="${scanY.toFixed(1)}" stroke="#2C5F4F" stroke-width="3.5" stroke-opacity="${scanOp.toFixed(3)}" />
            `
            : ''
        }

        <text x="1490" y="756" text-anchor="middle" font-family="Outfit" font-size="30" font-weight="600" letter-spacing="-0.6" fill="#141413">${selected ? 'Pass Issued · FEE-019' : 'Scan With Phone Camera'}</text>
        <text x="1490" y="794" text-anchor="middle" font-family="DM Sans" font-size="18" fill="#6E6E68">${selected ? 'Opening live digital pass &amp; turn tracker...' : 'Instant check-in or after-hours slot reserve'}</text>

        ${
          selected
            ? `
              <rect x="1330" y="818" width="320" height="6" rx="3" fill="#EFEFEA" />
              <rect x="1330" y="818" width="${(320 * selectEase).toFixed(1)}" height="6" rx="3" fill="#2C5F4F" />
            `
            : ''
        }
      </g>

      ${
        cursorOp > 0.01
          ? `
            <g opacity="${cursorOp.toFixed(3)}" transform="translate(${cursorX.toFixed(1)}, ${cursorY.toFixed(1)})">
              <path d="M0,0 L0,30 L8,23 L14,35 L19,32 L13,20 L23,20 Z" fill="#141413" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round" />
            </g>
          `
          : ''
      }
    </g>
  `;

  return { defs, body };
}

// ============================================================================
// SCENE 3 (9.50s – 14.76s): Perforated Live Digital Pass, Alerts & 10m Grace
// ============================================================================
function renderScene3(t: number, rms: number): ScenePayload {
  const localT = t - (T_S3 - TRANS_HALF);
  const copyIn = easeOutQuart(progress(localT, 0.04, 0.56));
  const passIn = easeOutBack(progress(localT, 0.0, 0.56), 1.12);

  // Beat-aligned turn call at t = 11.60s (strong beat 0.99!)
  const isCalled = t >= 11.6;
  const callP = easeOutQuart(progress(t, 11.6, 12.22));
  const graceIn = easeOutBack(progress(t, 12.15, 12.78), 1.25);

  const passX = 870;
  const passY = 148 + lerp(32, 0, passIn);
  const passW = 890;
  const passH = 784;

  const barWidth = 766;
  const fillWidth = lerp(barWidth * 0.42, barWidth * 0.78, callP);

  // Concentric browser chime ripple radiating from status indicator on call beat
  const rippleP = progress(t, 11.6, 12.9);
  const rippleSvg =
    rippleP > 0 && rippleP < 1
      ? `
        <circle cx="${passX + passW - 216}" cy="${(passY + 70).toFixed(1)}" r="${(6 + rippleP * 64).toFixed(1)}" fill="none" stroke="#2C5F4F" stroke-width="2.5" stroke-opacity="${((1 - rippleP) * 0.7).toFixed(3)}" />
        <circle cx="${passX + passW - 216}" cy="${(passY + 70).toFixed(1)}" r="${(6 + Math.max(0, rippleP - 0.18) * 58).toFixed(1)}" fill="none" stroke="#2C5F4F" stroke-width="1.5" stroke-opacity="${((1 - rippleP) * 0.5).toFixed(3)}" />
      `
      : '';

  // Animated WebSocket live data packet moving along arc between left info and pass
  const wsCycle = (localT * 0.85) % 1;
  const pktX = lerp(695, 868, wsCycle);
  const pktY = 530 - Math.sin(wsCycle * Math.PI) * 34;

  const defs = `
    <clipPath id="s3Title1"><rect x="120" y="304" width="660" height="92" /></clipPath>
    <clipPath id="s3Title2"><rect x="120" y="394" width="660" height="92" /></clipPath>
  `;

  const body = `
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#F8F8F6" />
    ${animatedGridSvg(1, 0.03, '#141413')}

    <!-- Left Editorial Story & 10-Minute Grace Shield Card -->
    <g opacity="${copyIn.toFixed(3)}">
      <text x="136" y="274" font-family="JetBrains Mono" font-size="15" font-weight="600" letter-spacing="1.5" fill="#2C5F4F">03 / 07  ·  LIVE DIGITAL PASS</text>
      <g clip-path="url(#s3Title1)">
        <text x="136" y="${(374 + lerp(86, 0, copyIn)).toFixed(1)}" font-family="Outfit" font-size="74" font-weight="600" letter-spacing="-2.4" fill="#141413">Your turn,</text>
      </g>
      <g clip-path="url(#s3Title2)">
        <text x="136" y="${(458 + lerp(86, 0, easeOutQuart(progress(localT, 0.24, 0.86)))).toFixed(1)}" font-family="Outfit" font-size="74" font-weight="600" letter-spacing="-2.4" fill="#141413">tracked <tspan fill="#2C5F4F">live.</tspan></text>
      </g>

      <text x="136" y="528" font-family="DM Sans" font-size="23" fill="#6E6E68">WebSocket turn tracking, chime alerts,</text>
      <text x="136" y="562" font-family="DM Sans" font-size="23" fill="#6E6E68">and automatic grace-window protection.</text>

      <!-- Animated WebSocket Sync Arc Connecting Left Telemetry to Pass -->
      <path d="M 695 530 Q 782 480 868 530" fill="none" stroke="#2C5F4F" stroke-opacity="0.28" stroke-width="2" stroke-dasharray="5 6" />
      <circle cx="${pktX.toFixed(1)}" cy="${pktY.toFixed(1)}" r="5" fill="#2C5F4F" />

      <!-- Browser Chime Alert Card -->
      <rect x="136" y="612" width="600" height="106" rx="22" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
      <circle cx="176" cy="665" r="18" fill="#EDF3F0" />
      <circle cx="176" cy="665" r="6" fill="#2C5F4F" />
      <text x="212" y="655" font-family="Outfit" font-size="21" font-weight="600" fill="#141413">WebSocket &amp; Browser Chime Alerts</text>
      <text x="212" y="684" font-family="DM Sans" font-size="16" fill="#6E6E68">Instant audio alert the moment your counter calls.</text>

      <!-- Animated 10-Min Grace Protection Card -->
      <g opacity="${easeOutCubic(progress(t, 12.1, 12.5)).toFixed(3)}" transform="translate(436, 796) scale(${lerp(0.92, 1, graceIn).toFixed(4)}) translate(-436, -796)">
        <rect x="136" y="740" width="600" height="112" rx="22" fill="#EDF3F0" stroke="#2C5F4F" stroke-width="1.8" />
        <text x="170" y="782" font-family="JetBrains Mono" font-size="13" font-weight="600" letter-spacing="1.2" fill="#2C5F4F">10-MINUTE GRACE SHIELD</text>
        <text x="170" y="818" font-family="Outfit" font-size="22" font-weight="600" fill="#141413">Running late? Re-queue in one tap.</text>
      </g>
    </g>

    <!-- Right Perforated Digital Token Pass -->
    <g opacity="${easeOutCubic(progress(localT, 0.05, 0.45)).toFixed(3)}">
      ${
        isCalled
          ? `<rect x="${passX - 16}" y="${(passY - 16).toFixed(1)}" width="${passW + 32}" height="${passH + 32}" rx="44" fill="#2C5F4F" fill-opacity="${(callP * (0.08 + rms * 0.06)).toFixed(4)}" />`
          : ''
      }
      <rect x="${passX}" y="${passY.toFixed(1)}" width="${passW}" height="${passH}" rx="34" fill="#FFFFFF" stroke="${isCalled ? '#2C5F4F' : '#E8E8E3'}" stroke-width="${isCalled ? 2.5 : 1.5}" />

      <text x="${passX + 62}" y="${(passY + 74).toFixed(1)}" font-family="DM Sans" font-size="22" font-weight="600" fill="#141413">Accounts &amp; Fee Desk</text>
      <text x="${passX + 62}" y="${(passY + 106).toFixed(1)}" font-family="JetBrains Mono" font-size="15" font-weight="500" fill="#6E6E68">CS24B042  ·  Aarav Mehta</text>

      ${rippleSvg}
      <circle cx="${passX + passW - 216}" cy="${(passY + 70).toFixed(1)}" r="6" fill="${isCalled ? '#2C5F4F' : '#A66E1B'}" />
      <text x="${passX + passW - 200}" y="${(passY + 76).toFixed(1)}" font-family="JetBrains Mono" font-size="16" font-weight="600" fill="${isCalled ? '#2C5F4F' : '#8C5A14'}">${isCalled ? 'PROCEED NOW' : 'IN QUEUE'}</text>

      <text x="${passX + 62}" y="${(passY + 276).toFixed(1)}" font-family="JetBrains Mono" font-size="122" font-weight="700" letter-spacing="-4" fill="#141413">FEE-019</text>

      <rect x="${passX + 62}" y="${(passY + 324).toFixed(1)}" width="${passW - 124}" height="88" rx="20" fill="${isCalled ? '#EDF3F0' : '#F8F8F6'}" stroke="${isCalled ? '#C9DBD3' : '#EFEFEA'}" stroke-width="1.5" />
      <text x="${passX + 94}" y="${(passY + 377).toFixed(1)}" font-family="Outfit" font-size="27" font-weight="600" fill="${isCalled ? '#2C5F4F' : '#141413'}">${isCalled ? 'Now Called — Proceed to Counter 2' : 'Next in line · Estimated turn ~2 min'}</text>
      <text x="${passX + passW - 94}" y="${(passY + 376).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono" font-size="18" font-weight="600" fill="${isCalled ? '#2C5F4F' : '#6E6E68'}">${isCalled ? 'COUNTER 2' : '10:44 AM'}</text>

      <!-- Real Perforated Ticket Divider -->
      <line x1="${passX + 26}" y1="${(passY + 468).toFixed(1)}" x2="${passX + passW - 26}" y2="${(passY + 468).toFixed(1)}" stroke="#E8E8E3" stroke-width="2" stroke-dasharray="9 9" />
      <circle cx="${passX}" cy="${(passY + 468).toFixed(1)}" r="20" fill="#F8F8F6" stroke="${isCalled ? '#2C5F4F' : '#E8E8E3'}" stroke-width="${isCalled ? 2.5 : 1.5}" />
      <rect x="${passX - 24}" y="${(passY + 444).toFixed(1)}" width="23" height="48" fill="#F8F8F6" />
      <circle cx="${passX + passW}" cy="${(passY + 468).toFixed(1)}" r="20" fill="#F8F8F6" stroke="${isCalled ? '#2C5F4F' : '#E8E8E3'}" stroke-width="${isCalled ? 2.5 : 1.5}" />
      <rect x="${passX + passW + 1}" y="${(passY + 444).toFixed(1)}" width="23" height="48" fill="#F8F8F6" />

      <text x="${passX + 62}" y="${(passY + 530).toFixed(1)}" font-family="JetBrains Mono" font-size="14" font-weight="600" letter-spacing="1.2" fill="#6E6E68">QUEUE PROGRESS</text>
      <text x="${passX + passW - 62}" y="${(passY + 530).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono" font-size="14" font-weight="600" fill="#2C5F4F">${isCalled ? 'STEP 3 OF 4' : 'STEP 2 OF 4'}</text>

      <rect x="${passX + 62}" y="${(passY + 556).toFixed(1)}" width="${barWidth}" height="8" rx="4" fill="#EFEFEA" />
      <rect x="${passX + 62}" y="${(passY + 556).toFixed(1)}" width="${fillWidth.toFixed(1)}" height="8" rx="4" fill="#2C5F4F" />

      <text x="${passX + 62}" y="${(passY + 602).toFixed(1)}" font-family="DM Sans" font-size="18" font-weight="600" fill="#141413">Joined</text>
      <text x="${passX + 290}" y="${(passY + 602).toFixed(1)}" font-family="DM Sans" font-size="18" font-weight="600" fill="#141413">Waiting</text>
      <text x="${passX + 535}" y="${(passY + 602).toFixed(1)}" font-family="DM Sans" font-size="18" font-weight="${isCalled ? '600' : '500'}" fill="${isCalled ? '#2C5F4F' : '#9A9A92'}">Called</text>
      <text x="${passX + passW - 62}" y="${(passY + 602).toFixed(1)}" text-anchor="end" font-family="DM Sans" font-size="18" font-weight="500" fill="#9A9A92">Serving</text>

      <line x1="${passX + 62}" y1="${(passY + 650).toFixed(1)}" x2="${passX + passW - 62}" y2="${(passY + 650).toFixed(1)}" stroke="#EFEFEA" stroke-width="1.5" />
      <text x="${passX + 62}" y="${(passY + 694).toFixed(1)}" font-family="DM Sans" font-size="15" fill="#6E6E68">Position Ahead</text>
      <text x="${passX + 62}" y="${(passY + 736).toFixed(1)}" font-family="JetBrains Mono" font-size="30" font-weight="600" fill="#141413">${isCalled ? '0' : '1'}</text>

      <text x="${passX + 310}" y="${(passY + 694).toFixed(1)}" font-family="DM Sans" font-size="15" fill="#6E6E68">Assigned Counter</text>
      <text x="${passX + 310}" y="${(passY + 736).toFixed(1)}" font-family="JetBrains Mono" font-size="30" font-weight="600" fill="${isCalled ? '#2C5F4F' : '#141413'}">${isCalled ? 'Counter 2' : 'Pending'}</text>

      <!-- One-Tap Copy Pass Link Pill -->
      <rect x="${passX + passW - 236}" y="${(passY + 686).toFixed(1)}" width="174" height="48" rx="24" fill="${isCalled ? '#EDF3F0' : '#F8F8F6'}" stroke="${isCalled ? '#2C5F4F' : '#E8E8E3'}" stroke-width="1.5" />
      <text x="${passX + passW - 149}" y="${(passY + 716).toFixed(1)}" text-anchor="middle" font-family="DM Sans" font-size="15" font-weight="600" fill="${isCalled ? '#2C5F4F' : '#141413'}">${isCalled ? 'Link Copied ✓' : 'Copy Pass Link'}</text>
    </g>
  `;

  return { defs, body };
}

// ============================================================================
// SCENE 4 (14.76s – 19.48s): PIN-Secured Staff Desk Workstation
// ============================================================================
function renderScene4(t: number, rms: number): ScenePayload {
  const localT = t - (T_S4 - TRANS_HALF);
  const headIn = easeOutQuart(progress(localT, 0.02, 0.52));
  const leftCardIn = easeOutBack(progress(localT, 0.06, 0.6), 1.1);
  const rightCardIn = easeOutBack(progress(localT, 0.14, 0.68), 1.1);

  // Beat-synced tactile [N] keycap press at t = 16.34s!
  const keyPress = progress(t, 16.25, 16.55);
  const keyDip = keyPress > 0 && keyPress < 1 ? Math.sin(keyPress * Math.PI) * 7 : 0;
  const advanced = t >= 16.36;
  const advEase = easeOutQuart(progress(t, 16.36, 16.9));

  // Animated cross-desk transfer pulse at t = 17.38s
  const transferP = easeInOutCubic(progress(t, 17.35, 18.25));
  const transferActive = t >= 17.35;

  // Counter On / Pause / Off toggle slides cleanly to Pause and back or highlights Open
  const toggleSlide = easeInOutCubic(progress(t, 18.1, 18.75));
  const toggleThumbX = lerp(1462, 1574, toggleSlide);

  const queueItems = [
    { code: advanced ? 'FEE-020' : 'FEE-019', name: advanced ? 'Diya Kapoor' : 'Aarav Mehta', tag: 'LIVE', y: 422 },
    { code: 'FEE-021', name: 'Rohan Iyer', tag: 'RESERVED', y: 526 },
    { code: 'FEE-022', name: 'Neha Verma', tag: 'LIVE', y: 630 },
  ];

  const defs = `
    <clipPath id="s4TitleMask"><rect x="110" y="108" width="1200" height="74" /></clipPath>
  `;

  const body = `
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#F3F3EE" />
    ${animatedGridSvg(1, 0.032, '#141413')}

    <!-- Header -->
    <text x="120" y="102" font-family="JetBrains Mono" font-size="15" font-weight="600" letter-spacing="1.4" fill="#2C5F4F" opacity="${headIn.toFixed(3)}">04 / 07  ·  PIN-SECURED STAFF WORKSTATION</text>
    <g clip-path="url(#s4TitleMask)">
      <text x="120" y="${(164 + lerp(64, 0, headIn)).toFixed(1)}" font-family="Outfit" font-size="52" font-weight="600" letter-spacing="-1.6" fill="#141413">Call, transfer, or pause with one key.</text>
    </g>

    <!-- PIN Auth & Live Counter Toggle Top Strip -->
    <g opacity="${headIn.toFixed(3)}">
      <rect x="1280" y="96" width="520" height="72" rx="36" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
      <circle cx="1318" cy="132" r="6" fill="#2C5F4F" />
      <text x="1336" y="138" font-family="JetBrains Mono" font-size="14" font-weight="600" fill="#141413">PIN OK</text>

      <!-- Sliding Segmented On / Pause / Off Counter Control -->
      <rect x="1456" y="108" width="330" height="48" rx="24" fill="#F8F8F6" stroke="#E8E8E3" stroke-width="1" />
      <rect x="${toggleThumbX.toFixed(1)}" y="113" width="104" height="38" rx="19" fill="${toggleSlide > 0.5 ? '#8C5A14' : '#2C5F4F'}" />
      <text x="1514" y="137" text-anchor="middle" font-family="DM Sans" font-size="14" font-weight="600" fill="${toggleSlide <= 0.5 ? '#FFFFFF' : '#6E6E68'}">On</text>
      <text x="1626" y="137" text-anchor="middle" font-family="DM Sans" font-size="14" font-weight="600" fill="${toggleSlide > 0.5 ? '#FFFFFF' : '#6E6E68'}">Pause</text>
      <text x="1736" y="137" text-anchor="middle" font-family="DM Sans" font-size="14" font-weight="600" fill="#6E6E68">Off</text>
    </g>

    <!-- Left Hero Serving Panel -->
    <g opacity="${easeOutCubic(progress(localT, 0.12, 0.52)).toFixed(3)}" transform="translate(0, ${lerp(24, 0, leftCardIn).toFixed(1)})">
      <rect x="120" y="216" width="1020" height="726" rx="32" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />

      <text x="172" y="276" font-family="JetBrains Mono" font-size="14" font-weight="600" letter-spacing="1.2" fill="#2C5F4F">COUNTER 2  ·  ACCOUNTS &amp; FEE DESK</text>
      <text x="1088" y="276" text-anchor="end" font-family="JetBrains Mono" font-size="14" font-weight="500" fill="#6E6E68">12 / 30 ACTIVE SLOTS</text>
      <line x1="172" y1="302" x2="1088" y2="302" stroke="#EFEFEA" stroke-width="1.5" />

      <!-- Active Student Token Display -->
      <rect x="172" y="336" width="916" height="252" rx="26" fill="${advanced ? '#EDF3F0' : '#F8F8F6'}" stroke="${advanced ? '#2C5F4F' : '#E8E8E3'}" stroke-width="${advanced ? 2 : 1.5}" />
      <text x="214" y="388" font-family="JetBrains Mono" font-size="14" font-weight="600" letter-spacing="1.2" fill="#2C5F4F">${advanced ? 'NOW CALLED · COUNTER 2' : 'CURRENTLY SERVING'}</text>
      <text x="214" y="494" font-family="JetBrains Mono" font-size="96" font-weight="700" letter-spacing="-3" fill="#141413">${advanced ? 'FEE-019' : 'FEE-018'}</text>
      <text x="214" y="548" font-family="DM Sans" font-size="22" font-weight="500" fill="#6E6E68">${advanced ? 'Aarav Mehta  ·  CS24B042  ·  Tuition Verification' : 'Kabir Sharma  ·  EC23B110  ·  Fee Receipt'}</text>

      <!-- Live Served Badge Bounce on Advance -->
      ${
        advanced
          ? `
            <g opacity="${advEase.toFixed(3)}" transform="translate(${lerp(18, 0, advEase).toFixed(1)}, 0)">
              <rect x="852" y="372" width="198" height="44" rx="22" fill="#2C5F4F" />
              <text x="951" y="400" text-anchor="middle" font-family="DM Sans" font-size="15" font-weight="600" fill="#FFFFFF">FEE-018 Served ✓</text>
            </g>
          `
          : ''
      }

      <!-- Tactile Action Bar with Mechanical [N] Keycap Animation -->
      <g transform="translate(0, ${keyDip.toFixed(2)})">
        <rect x="172" y="630" width="380" height="84" rx="24" fill="#141413" />
        <rect x="198" y="650" width="44" height="44" rx="10" fill="#2C2C29" stroke="#52524C" stroke-width="1.5" />
        <text x="220" y="679" text-anchor="middle" font-family="JetBrains Mono" font-size="20" font-weight="700" fill="#FFFFFF">N</text>
        <text x="262" y="679" font-family="Outfit" font-size="23" font-weight="600" fill="#FFFFFF">Served &amp; Call Next</text>
      </g>

      <rect x="572" y="630" width="248" height="84" rx="24" fill="#F8F8F6" stroke="#E8E8E3" stroke-width="1.5" />
      <text x="696" y="679" text-anchor="middle" font-family="DM Sans" font-size="19" font-weight="600" fill="#141413">Skip (10m Grace)</text>

      <rect x="840" y="630" width="248" height="84" rx="24" fill="${transferActive ? '#EDF3F0' : '#F8F8F6'}" stroke="${transferActive ? '#2C5F4F' : '#E8E8E3'}" stroke-width="${transferActive ? 2 : 1.5}" />
      <text x="964" y="679" text-anchor="middle" font-family="DM Sans" font-size="19" font-weight="600" fill="${transferActive ? '#2C5F4F' : '#141413'}">Transfer Desk →</text>

      <!-- Animated Cross-Desk Transfer Telemetry Bar -->
      <rect x="172" y="754" width="916" height="142" rx="24" fill="#F8F8F6" stroke="#EFEFEA" stroke-width="1.5" />
      <text x="208" y="798" font-family="JetBrains Mono" font-size="13" font-weight="600" letter-spacing="1.2" fill="#6E6E68">CROSS-DESK TRANSFER ROUTER</text>
      <text x="208" y="844" font-family="Outfit" font-size="24" font-weight="600" fill="#141413">Admission Office</text>
      <text x="1052" y="844" text-anchor="end" font-family="Outfit" font-size="24" font-weight="600" fill="#2C5F4F">Accounts &amp; Fee Desk</text>

      <!-- Animated transfer path & glowing packet -->
      <line x1="440" y1="836" x2="778" y2="836" stroke="#D8D8D1" stroke-width="2.5" stroke-dasharray="6 6" />
      ${
        transferActive
          ? `
            <line x1="440" y1="836" x2="${lerp(440, 778, transferP).toFixed(1)}" y2="836" stroke="#2C5F4F" stroke-width="3.5" />
            <circle cx="${lerp(440, 778, transferP).toFixed(1)}" cy="836" r="${(9 + rms * 3).toFixed(1)}" fill="#2C5F4F" />
            <text x="609" y="876" text-anchor="middle" font-family="JetBrains Mono" font-size="14" font-weight="600" fill="#2C5F4F">${transferP > 0.85 ? 'ADM-016 Transferred · Zero Re-Scan' : 'Routing ADM-016 live...'}</text>
          `
          : `<text x="609" y="876" text-anchor="middle" font-family="JetBrains Mono" font-size="14" font-weight="500" fill="#9A9A92">Keyboard Hotkeys: [N] Next · [S] Skip · [T] Transfer</text>`
      }
    </g>

    <!-- Right Waiting Roster Panel -->
    <g opacity="${easeOutCubic(progress(localT, 0.22, 0.62)).toFixed(3)}" transform="translate(0, ${lerp(28, 0, rightCardIn).toFixed(1)})">
      <rect x="1184" y="216" width="616" height="726" rx="32" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
      <text x="1232" y="276" font-family="JetBrains Mono" font-size="14" font-weight="600" letter-spacing="1.2" fill="#2C5F4F">LIVE WAITING ROSTER</text>
      <text x="1232" y="332" font-family="Outfit" font-size="36" font-weight="600" fill="#141413">Up Next at Desk</text>
      <line x1="1232" y1="364" x2="1752" y2="364" stroke="#EFEFEA" stroke-width="1.5" />

      ${queueItems
        .map(
          (q) => `
          <rect x="1232" y="${q.y - 34}" width="520" height="84" rx="20" fill="#F8F8F6" stroke="#EFEFEA" stroke-width="1.5" />
          <text x="1260" y="${q.y + 8}" font-family="JetBrains Mono" font-size="24" font-weight="600" fill="#141413">${q.code}</text>
          <text x="1260" y="${q.y + 34}" font-family="DM Sans" font-size="16" fill="#6E6E68">${q.name}</text>
          <rect x="1624" y="${q.y - 10}" width="104" height="32" rx="16" fill="${q.tag === 'RESERVED' ? '#F7EFE2' : '#EDF3F0'}" />
          <text x="1676" y="${q.y + 11}" text-anchor="middle" font-family="JetBrains Mono" font-size="12" font-weight="600" fill="${q.tag === 'RESERVED' ? '#8C5A14' : '#2C5F4F'}">${q.tag}</text>
        `
        )
        .join('')}

      <rect x="1232" y="754" width="520" height="142" rx="24" fill="#141413" />
      <text x="1268" y="802" font-family="JetBrains Mono" font-size="13" font-weight="600" letter-spacing="1.2" fill="#8EC5B1">SYNCED BROADCAST</text>
      <text x="1268" y="844" font-family="Outfit" font-size="24" font-weight="600" fill="#FFFFFF">Updates Student Pass &amp; Lobby TV</text>
      <text x="1268" y="874" font-family="DM Sans" font-size="15" fill="#9A9A92">Real-time push under 120ms across all connected devices.</text>
    </g>
  `;

  return { defs, body };
}

// ============================================================================
// SCENE 5 (19.48s – 24.74s): Synchronized Lobby TV Display & Voice Chimes
// ============================================================================
function renderScene5(t: number, rms: number): ScenePayload {
  const localT = t - (T_S5 - TRANS_HALF);
  const enterP = easeOutQuart(progress(localT, 0.02, 0.45));

  // Counter 2 call flash + voice chime at beat t = 20.54s!
  const callHighlightP = easeOutQuart(progress(t, 20.54, 21.12));
  const isCalled = t >= 20.54;

  // Concentric Sound On voice-announcement wave pulses continuously after call
  const waveCycle1 = ((t - 20.54) * 0.75) % 1;
  const waveCycle2 = ((t - 20.54 + 0.45) * 0.75) % 1;
  const soundWavesSvg = isCalled
    ? `
      <circle cx="1836" cy="42" r="${(26 + waveCycle1 * 56).toFixed(1)}" fill="none" stroke="#5CC49A" stroke-width="2" stroke-opacity="${((1 - waveCycle1) * 0.75).toFixed(3)}" />
      <circle cx="1836" cy="42" r="${(26 + waveCycle2 * 56).toFixed(1)}" fill="none" stroke="#5CC49A" stroke-width="1.5" stroke-opacity="${((1 - waveCycle2) * 0.6).toFixed(3)}" />
    `
    : '';

  const counters = [
    {
      name: 'Counter 1',
      prefix: 'ADM',
      service: 'Admission Office',
      token: 'ADM-014',
      state: 'SERVING',
      active: '14 active · 3 wait',
      used: 14,
      max: 40,
      x: 68,
      y: 266,
      highlight: false,
    },
    {
      name: 'Counter 2',
      prefix: 'FEE',
      service: 'Accounts &amp; Fee Desk',
      token: isCalled ? 'FEE-019' : 'FEE-018',
      state: isCalled ? 'PROCEED NOW · ANNOUNCING' : 'SERVING',
      active: '12 active · 2 wait',
      used: 12,
      max: 30,
      x: 650,
      y: 266,
      highlight: isCalled,
    },
    {
      name: 'Counter 3',
      prefix: 'HST',
      service: 'Hostel &amp; Housing',
      token: 'HST-008',
      state: 'SERVING',
      active: '9 active · 2 wait',
      used: 9,
      max: 35,
      x: 68,
      y: 632,
      highlight: false,
    },
    {
      name: 'Counter 4',
      prefix: 'SCH',
      service: 'Scholarship Cell',
      token: 'SCH-011',
      state: 'SERVING',
      active: '19 active · 1 wait',
      used: 19,
      max: 25,
      x: 650,
      y: 632,
      highlight: false,
    },
  ];

  const cardsSvg = counters
    .map((c, idx) => {
      const cardIn = easeOutBack(progress(localT, 0.08 + idx * 0.06, 0.56 + idx * 0.06), 1.1);
      const y = c.y + lerp(24, 0, cardIn);
      const fill = c.highlight ? '#1B2E28' : '#1C1C1A';
      const stroke = c.highlight ? '#2C5F4F' : '#2C2C29';
      const stateColor = c.highlight ? '#8EC5B1' : '#5CC49A';
      const ratio = c.used / c.max;
      const pct = Math.round(ratio * 100);
      const openSlots = Math.max(0, c.max - c.used);
      const barCol = ratio >= 0.75 ? '#E3A64B' : '#4FA68B';
      const barW = 480 * ratio * easeOutQuart(progress(localT, 0.25 + idx * 0.06, 0.95 + idx * 0.06));

      return `
        <g opacity="${easeOutCubic(progress(localT, 0.08 + idx * 0.06, 0.42 + idx * 0.06)).toFixed(3)}">
          ${
            c.highlight
              ? `<rect x="${c.x - 8}" y="${(y - 8).toFixed(1)}" width="564" height="348" rx="34" fill="#2C5F4F" fill-opacity="${(callHighlightP * (0.2 + rms * 0.14)).toFixed(3)}" />`
              : ''
          }
          <rect x="${c.x}" y="${y.toFixed(1)}" width="548" height="332" rx="28" fill="${fill}" stroke="${stroke}" stroke-width="${c.highlight ? 2.5 : 1.5}" />
          <text x="${c.x + 34}" y="${(y + 50).toFixed(1)}" font-family="JetBrains Mono" font-size="16" font-weight="500" fill="#9A9A92">${c.name} · ${c.prefix}</text>
          <circle cx="${c.x + 448}" cy="${(y + 44).toFixed(1)}" r="4.5" fill="#5CC49A" />
          <text x="${c.x + 462}" y="${(y + 50).toFixed(1)}" font-family="JetBrains Mono" font-size="14" font-weight="600" fill="#5CC49A">OPEN</text>
          <text x="${c.x + 34}" y="${(y + 92).toFixed(1)}" font-family="Outfit" font-size="29" font-weight="600" fill="#FFFFFF">${c.service}</text>

          <text x="${c.x + 34}" y="${(y + 206).toFixed(1)}" font-family="JetBrains Mono" font-size="70" font-weight="600" letter-spacing="-2" fill="#FFFFFF">${c.token}</text>
          <text x="${c.x + 34}" y="${(y + 244).toFixed(1)}" font-family="JetBrains Mono" font-size="13" font-weight="600" letter-spacing="1.1" fill="${stateColor}">${c.state}</text>
          <text x="${c.x + 514}" y="${(y + 244).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono" font-size="13" font-weight="500" fill="#9A9A92">${c.active}</text>

          <!-- Dark-Theme Live CapacityMeter -->
          <text x="${c.x + 34}" y="${(y + 282).toFixed(1)}" font-family="DM Sans" font-size="12" font-weight="500" fill="${ratio >= 0.75 ? '#E9BE78' : '#8C8B84'}">${ratio >= 0.75 ? 'Filling fast' : 'Desk capacity'}</text>
          <text x="${c.x + 514}" y="${(y + 282).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono" font-size="12" font-weight="500" fill="#D4D4CD">${openSlots} of ${c.max} open · ${pct}%</text>
          <rect x="${c.x + 34}" y="${(y + 294).toFixed(1)}" width="480" height="5" rx="2.5" fill="#2C2C29" />
          <rect x="${c.x + 34}" y="${(y + 294).toFixed(1)}" width="${barW.toFixed(1)}" height="5" rx="2.5" fill="${barCol}" />
        </g>
      `;
    })
    .join('');

  const upNext = [
    { code: 'FEE-020', svc: 'Accounts &amp; Fee Desk', time: '10:48 AM', eta: '~4 min' },
    { code: 'ADM-015', svc: 'Admission Office', time: '10:50 AM', eta: '~6 min' },
    { code: 'HST-009', svc: 'Hostel &amp; Housing · Reserved', time: '10:52 AM', eta: '~8 min' },
    { code: 'SCH-012', svc: 'Scholarship Cell', time: '10:54 AM', eta: '~10 min' },
  ];

  const upNextSvg = upNext
    .map((u, idx) => {
      const y = 264 + idx * 96;
      return `
        <g>
          <text x="1312" y="${y}" font-family="JetBrains Mono" font-size="25" font-weight="600" fill="#141413">${u.code}</text>
          <text x="1312" y="${y + 28}" font-family="DM Sans" font-size="16" fill="#6E6E68">${u.svc}</text>
          <text x="1862" y="${y - 2}" text-anchor="end" font-family="JetBrains Mono" font-size="18" font-weight="600" fill="#141413">${u.time}</text>
          <text x="1862" y="${y + 24}" text-anchor="end" font-family="JetBrains Mono" font-size="15" font-weight="500" fill="#2C5F4F">${u.eta}</text>
          ${idx < upNext.length - 1 ? `<line x1="1312" y1="${y + 52}" x2="1862" y2="${y + 52}" stroke="#EFEFEA" stroke-width="1.5" />` : ''}
        </g>
      `;
    })
    .join('');

  const eq1 = (6 + Math.abs(Math.sin(t * 9.5)) * 12).toFixed(1);
  const eq2 = (6 + Math.abs(Math.sin(t * 9.5 + 1.4)) * 14).toFixed(1);
  const eq3 = (6 + Math.abs(Math.sin(t * 9.5 + 2.8)) * 11).toFixed(1);

  const body = `
    <rect width="1268" height="${HEIGHT}" fill="#141413" />
    <rect x="1268" y="0" width="652" height="${HEIGHT}" fill="#FFFFFF" />

    <g opacity="${enterP.toFixed(3)}">
      <rect width="${WIDTH}" height="84" fill="#141413" />
      <line x1="0" y1="84" x2="${WIDTH}" y2="84" stroke="#2C2C29" stroke-width="1.5" />
      ${brandMarkSvg(86, 42, 16, true)}
      <text x="116" y="51" font-family="Outfit" font-size="26" font-weight="600" letter-spacing="-0.5" fill="#FFFFFF">campus<tspan font-weight="400" fill="#9A9A92">flow</tspan></text>

      <circle cx="1222" cy="42" r="4.5" fill="#5CC49A" />
      <text x="1238" y="48" font-family="JetBrains Mono" font-size="14" font-weight="500" fill="#9A9A92">SYNCED LIVE · IST</text>
      <text x="1520" y="49" text-anchor="end" font-family="JetBrains Mono" font-size="19" font-weight="600" fill="#FFFFFF">10:42 AM</text>
      ${soundWavesSvg}

      <!-- Segmented Sound On | Voice | Chime | Test Bar -->
      <rect x="1548" y="21" width="336" height="42" rx="21" fill="#1B2E28" stroke="#2C5F4F" stroke-width="1.5" />
      <rect x="1553" y="26" width="102" height="32" rx="16" fill="#2C5F4F" />
      <text x="1604" y="47" text-anchor="middle" font-family="DM Sans" font-size="13" font-weight="600" fill="#FFFFFF">Sound On</text>
      <rect x="1663" y="26" width="144" height="32" rx="16" fill="#141413" />
      <rect x="1667" y="29" width="68" height="26" rx="13" fill="#FFFFFF" />
      <text x="1701" y="46" text-anchor="middle" font-family="DM Sans" font-size="12" font-weight="600" fill="#141413">Voice</text>
      <text x="1772" y="46" text-anchor="middle" font-family="DM Sans" font-size="12" font-weight="500" fill="#A8C8BC">Chime</text>
      <text x="1846" y="47" text-anchor="middle" font-family="DM Sans" font-size="13" font-weight="600" fill="#A8C8BC">Test</text>

      <text x="68" y="148" font-family="JetBrains Mono" font-size="14" font-weight="500" letter-spacing="1.4" fill="#9A9A92">05 / 07  ·  SYNCHRONIZED LOBBY TV &amp; SPOKEN CALLOUTS</text>
      <text x="68" y="210" font-family="Outfit" font-size="52" font-weight="600" letter-spacing="-1.6" fill="#FFFFFF">Now Serving</text>
      <line x1="68" y1="236" x2="1198" y2="236" stroke="#2C2C29" stroke-width="1.5" />

      ${
        isCalled
          ? `
            <g opacity="${callHighlightP.toFixed(3)}" transform="translate(${lerp(24, 0, callHighlightP).toFixed(1)}, 0)">
              <rect x="730" y="128" width="468" height="88" rx="22" fill="#1B2E28" stroke="#2C5F4F" stroke-width="2" />
              <!-- Live 3-Bar Speaking Equalizer (cleanly left of text) -->
              <rect x="910" y="${(160 - Number(eq1)).toFixed(1)}" width="3" height="${eq1}" rx="1.5" fill="#8EC5B1" />
              <rect x="916" y="${(160 - Number(eq2)).toFixed(1)}" width="3" height="${eq2}" rx="1.5" fill="#8EC5B1" />
              <rect x="922" y="${(160 - Number(eq3)).toFixed(1)}" width="3" height="${eq3}" rx="1.5" fill="#8EC5B1" />
              <text x="1172" y="160" text-anchor="end" font-family="JetBrains Mono" font-size="12" font-weight="600" letter-spacing="1.4" fill="#8EC5B1">ANNOUNCING · VOICE + CHIME</text>
              <text x="1172" y="196" text-anchor="end" font-family="JetBrains Mono" font-size="21" font-weight="600" fill="#FFFFFF">“Token F E E, 019 → Counter 2”</text>
            </g>
          `
          : ''
      }
    </g>

    ${cardsSvg}

    <g opacity="${enterP.toFixed(3)}">
      <line x1="1268" y1="84" x2="1268" y2="${HEIGHT}" stroke="#E8E8E3" stroke-width="1.5" />
      <text x="1312" y="144" font-family="DM Sans" font-size="16" font-weight="600" fill="#2C5F4F">Waiting Queue</text>
      <text x="1312" y="196" font-family="Outfit" font-size="40" font-weight="600" letter-spacing="-1" fill="#141413">Up Next</text>
      <text x="1862" y="192" text-anchor="end" font-family="JetBrains Mono" font-size="16" font-weight="500" fill="#6E6E68">4 queued</text>
      <line x1="1312" y1="216" x2="1862" y2="216" stroke="#EFEFEA" stroke-width="1.5" />

      ${upNextSvg}

      <rect x="1312" y="660" width="550" height="370" rx="28" fill="#F8F8F6" stroke="#E8E8E3" stroke-width="1.5" />
      <text x="1587" y="704" text-anchor="middle" font-family="JetBrains Mono" font-size="14" font-weight="600" letter-spacing="1.2" fill="#2C5F4F">WALK-UP QR CHECK-IN</text>
      <rect x="1468" y="728" width="248" height="248" rx="18" fill="#FFFFFF" stroke="#141413" stroke-width="2" />
      ${QR_DISPLAY_COMPACT}
      <text x="1587" y="1008" text-anchor="middle" font-family="Outfit" font-size="20" font-weight="600" fill="#141413">Scan to Pick Any Live Queue</text>
    </g>
  `;

  return { defs: '', body };
}

// ============================================================================
// SCENE 6 (24.74s – 30.01s): Admin Operations, Live Analytics & Queue Limits
// ============================================================================
function renderScene6(t: number, rms: number): ScenePayload {
  const localT = t - (T_S6 - TRANS_HALF);
  const headIn = easeOutQuart(progress(localT, 0.02, 0.5));
  const countP = easeOutQuart(progress(localT, 0.18, 1.55));
  const donutP = easeOutQuart(progress(localT, 0.45, 1.95));
  const sliderP = easeInOutCubic(progress(localT, 1.85, 3.15));

  const servedCount = Math.round(lerp(0, 148, countP));
  const avgWait = lerp(0, 3.4, countP).toFixed(1);
  const compRate = lerp(0, 96.4, donutP).toFixed(1);
  const capVal = Math.round(lerp(25, 40, sliderP));

  const kpis = [
    { label: 'Served Today', value: String(servedCount), sub: '+18% vs yesterday', accent: false, x: 120 },
    { label: 'Average Wait', value: `${avgWait}m`, sub: 'Target under 5m', accent: true, x: 550 },
    { label: 'Completion Rate', value: `${compRate}%`, sub: '3.6% no-show', accent: false, x: 980 },
    { label: 'Active Desks', value: '4 / 4', sub: 'All counters live', accent: true, x: 1410 },
  ];

  const kpiSvg = kpis
    .map((k, idx) => {
      const p = easeOutBack(progress(localT, 0.14 + idx * 0.08, 0.72 + idx * 0.08), 1.12);
      const op = easeOutCubic(progress(localT, 0.14 + idx * 0.08, 0.48 + idx * 0.08));
      return `
        <g opacity="${op.toFixed(3)}" transform="translate(0, ${lerp(24, 0, p).toFixed(1)})">
          <rect x="${k.x}" y="206" width="390" height="148" rx="26" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
          <text x="${k.x + 30}" y="246" font-family="DM Sans" font-size="16" font-weight="500" fill="#6E6E68">${k.label}</text>
          <text x="${k.x + 30}" y="302" font-family="Outfit" font-size="46" font-weight="600" fill="${k.accent ? '#2C5F4F' : '#141413'}">${k.value}</text>
          <text x="${k.x + 30}" y="332" font-family="JetBrains Mono" font-size="13" font-weight="500" fill="#9A9A92">${k.sub}</text>
        </g>
      `;
    })
    .join('');

  // Spring-overshoot animated bar chart
  const bars = [
    { code: 'ADM', label: 'Admissions', val: 46, maxH: 260, x: 224, fill: '#141413' },
    { code: 'FEE', label: 'Accounts', val: 42, maxH: 238, x: 398, fill: '#2C5F4F' },
    { code: 'HST', label: 'Hostel', val: 34, maxH: 192, x: 572, fill: '#5B8A79' },
    { code: 'SCH', label: 'Scholarship', val: 26, maxH: 148, x: 746, fill: '#9AB8AC' },
  ];

  const barsSvg = bars
    .map((b, idx) => {
      const bp = easeOutBack(progress(localT, 0.45 + idx * 0.12, 1.32 + idx * 0.12), 1.35);
      const bh = Math.max(8, b.maxH * bp);
      const by = 842 - bh;
      return `
        <rect x="${b.x}" y="${by.toFixed(1)}" width="108" height="${bh.toFixed(1)}" rx="16" fill="${b.fill}" />
        <text x="${b.x + 54}" y="${(by - 14).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono" font-size="18" font-weight="600" fill="#141413">${Math.round(b.val * clamp(bp))}</text>
        <text x="${b.x + 54}" y="878" text-anchor="middle" font-family="JetBrains Mono" font-size="15" font-weight="600" fill="#141413">${b.code}</text>
        <text x="${b.x + 54}" y="902" text-anchor="middle" font-family="DM Sans" font-size="14" fill="#6E6E68">${b.label}</text>
      `;
    })
    .join('');

  // Self-drawing SVG Completion Donut Ring
  const donutR = 98;
  const donutC = 2 * Math.PI * donutR;
  const donutDash = (donutC * (1 - 0.964 * donutP)).toFixed(2);

  // Live capacity slider thumb X
  const thumbX = lerp(1110, 1460, sliderP);

  const defs = `
    <clipPath id="s6TitleMask"><rect x="110" y="108" width="1280" height="72" /></clipPath>
  `;

  const body = `
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#F8F8F6" />
    ${animatedGridSvg(1, 0.028, '#141413')}

    <text x="120" y="102" font-family="JetBrains Mono" font-size="15" font-weight="600" letter-spacing="1.4" fill="#2C5F4F" opacity="${headIn.toFixed(3)}">06 / 07  ·  ADMIN OPERATIONS &amp; ANALYTICS</text>
    <g clip-path="url(#s6TitleMask)">
      <text x="120" y="${(164 + lerp(64, 0, headIn)).toFixed(1)}" font-family="Outfit" font-size="52" font-weight="600" letter-spacing="-1.6" fill="#141413">Live analytics and full counter control.</text>
    </g>

    ${kpiSvg}

    <!-- Bottom Left: Service Throughput Bar Chart -->
    <g opacity="${easeOutCubic(progress(localT, 0.25, 0.7)).toFixed(3)}">
      <rect x="120" y="388" width="840" height="568" rx="30" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
      <text x="164" y="444" font-family="JetBrains Mono" font-size="14" font-weight="600" letter-spacing="1.2" fill="#2C5F4F">SERVICE THROUGHPUT</text>
      <text x="164" y="492" font-family="Outfit" font-size="30" font-weight="600" fill="#141413">Tokens Served by Desk</text>
      <text x="916" y="488" text-anchor="end" font-family="JetBrains Mono" font-size="14" font-weight="500" fill="#6E6E68">TODAY · LIVE SYNC</text>

      <!-- Clean Horizontal Guidelines -->
      <line x1="164" y1="582" x2="916" y2="582" stroke="#EFEFEA" stroke-width="1.5" stroke-dasharray="5 5" />
      <line x1="164" y1="668" x2="916" y2="668" stroke="#EFEFEA" stroke-width="1.5" stroke-dasharray="5 5" />
      <line x1="164" y1="755" x2="916" y2="755" stroke="#EFEFEA" stroke-width="1.5" stroke-dasharray="5 5" />
      <line x1="164" y1="842" x2="916" y2="842" stroke="#E8E8E3" stroke-width="2" />

      ${barsSvg}
    </g>

    <!-- Bottom Right Top: Completion Donut Ring -->
    <g opacity="${easeOutCubic(progress(localT, 0.35, 0.8)).toFixed(3)}">
      <rect x="996" y="388" width="804" height="278" rx="30" fill="#FFFFFF" stroke="#E8E8E3" stroke-width="1.5" />
      <circle cx="1142" cy="527" r="${donutR}" fill="none" stroke="#EFEFEA" stroke-width="18" />
      <circle cx="1142" cy="527" r="${donutR}" fill="none" stroke="#2C5F4F" stroke-width="18" stroke-linecap="round"
        stroke-dasharray="${donutC.toFixed(2)}" stroke-dashoffset="${donutDash}" transform="rotate(-90 1142 527)" />
      <text x="1142" y="534" text-anchor="middle" font-family="Outfit" font-size="34" font-weight="600" fill="#141413">${compRate}%</text>
      <text x="1142" y="560" text-anchor="middle" font-family="JetBrains Mono" font-size="12" font-weight="600" fill="#2C5F4F">SERVED</text>

      <text x="1294" y="468" font-family="JetBrains Mono" font-size="14" font-weight="600" letter-spacing="1.2" fill="#2C5F4F">QUEUE EFFICIENCY</text>
      <text x="1294" y="514" font-family="Outfit" font-size="29" font-weight="600" fill="#141413">Zero Bottlenecks</text>
      <text x="1294" y="554" font-family="DM Sans" font-size="17" fill="#6E6E68">Track wait trends, completion rates,</text>
      <text x="1294" y="582" font-family="DM Sans" font-size="17" fill="#6E6E68">and counter throughput in real time.</text>
    </g>

    <!-- Bottom Right Bottom: Live Queue Capacity (1–999) & Counter Provisioning -->
    <g opacity="${easeOutCubic(progress(localT, 0.45, 0.9)).toFixed(3)}">
      <rect x="996" y="698" width="804" height="258" rx="30" fill="#141413" />
      <text x="1044" y="752" font-family="JetBrains Mono" font-size="14" font-weight="600" letter-spacing="1.2" fill="#8EC5B1">QUEUE CAPACITY &amp; SERVICE HOURS</text>
      <text x="1752" y="752" text-anchor="end" font-family="JetBrains Mono" font-size="22" font-weight="600" fill="#FFFFFF">${capVal} / 999 slots</text>

      <!-- Animated Capacity Slider Track -->
      <rect x="1044" y="794" width="708" height="10" rx="5" fill="#2C2C29" />
      <rect x="1044" y="794" width="${(thumbX - 1044).toFixed(1)}" height="10" rx="5" fill="#5CC49A" />
      <circle cx="${thumbX.toFixed(1)}" cy="799" r="${(15 + rms * 2.5).toFixed(1)}" fill="#FFFFFF" stroke="#2C5F4F" stroke-width="4" />

      <text x="1044" y="868" font-family="DM Sans" font-size="18" fill="#D4D4CD">Service Hours: 09:30 AM – 04:30 PM IST</text>
      <text x="1044" y="902" font-family="DM Sans" font-size="16" fill="#9A9A92">Add counters, edit hours, or reset daily queues in one click.</text>
      <rect x="1570" y="852" width="182" height="52" rx="26" fill="#2C5F4F" />
      <text x="1661" y="884" text-anchor="middle" font-family="DM Sans" font-size="16" font-weight="600" fill="#FFFFFF">+ Add Counter</text>
    </g>
  `;

  return { defs, body };
}

// ============================================================================
// SCENE 7 (30.01s – 34.00s): Concentric Aperture Resolve & Full-Suite Outro
// ============================================================================
function renderScene7(t: number, rms: number, voRms: number): ScenePayload {
  const localT = t - (T_S7 - TRANS_HALF);
  const markIn = easeOutBack(progress(localT, 0.02, 0.62), 1.3);
  const titleIn = easeOutQuint(progress(localT, 0.16, 0.86));
  const tagIn = easeOutQuart(progress(localT, 0.56, 1.18));
  const ribbonIn = easeOutCubic(progress(localT, 0.92, 1.48));
  const tailFade = 1 - easeInOutCubic(progress(t, 33.62, 34.0));

  const haloR = 640 + rms * 70 + voRms * 50;
  const orbitRot = localT * 18;

  const defs = `
    <radialGradient id="s7Glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#2C5F4F" stop-opacity="${(0.085 + rms * 0.035).toFixed(4)}" />
      <stop offset="58%" stop-color="#2C5F4F" stop-opacity="${(0.025 + rms * 0.015).toFixed(4)}" />
      <stop offset="100%" stop-color="#2C5F4F" stop-opacity="0" />
    </radialGradient>
    <clipPath id="s7WordMask"><rect x="300" y="408" width="1320" height="162" /></clipPath>
    <clipPath id="s7TagMask"><rect x="300" y="582" width="1320" height="62" /></clipPath>
  `;

  const body = `
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#F8F8F6" />
    ${animatedGridSvg(1, 0.028, '#141413')}
    <circle cx="960" cy="490" r="${haloR.toFixed(1)}" fill="url(#s7Glow)" />

    <g opacity="${tailFade.toFixed(3)}">
      <!-- Living Concentric Orbital Rings Around Brand Mark -->
      <g opacity="${easeOutCubic(progress(localT, 0.06, 0.6)).toFixed(3)}">
        <circle cx="960" cy="340" r="${(78 + voRms * 12).toFixed(1)}" fill="none" stroke="#2C5F4F" stroke-opacity="0.28" stroke-width="1.5" />
        <circle cx="960" cy="340" r="108" fill="none" stroke="#E8E8E3" stroke-width="1.5" stroke-dasharray="5 9" transform="rotate(${orbitRot.toFixed(2)} 960 340)" />
      </g>

      <!-- Architectural Brand Mark -->
      <g transform="translate(960, 340) scale(${lerp(0.6, 1, markIn).toFixed(4)}) translate(-960, -340)">
        ${brandMarkSvg(960, 340, 44, false)}
        <circle cx="998" cy="306" r="8" fill="#2C5F4F" />
      </g>

      <!-- Masked Kinetic Wordmark -->
      <g clip-path="url(#s7WordMask)">
        <text x="960" y="${(538 + lerp(142, 0, titleIn)).toFixed(1)}" text-anchor="middle" font-family="Outfit" font-size="138" font-weight="600" letter-spacing="${lerp(4, -4.4, titleIn).toFixed(2)}" fill="#141413">campus<tspan font-weight="400" fill="#6E6E68">flow</tspan></text>
      </g>

      <!-- Masked Calm Tagline -->
      <g clip-path="url(#s7TagMask)">
        <text x="960" y="${(626 + lerp(56, 0, tagIn)).toFixed(1)}" text-anchor="middle" font-family="DM Sans" font-size="36" font-weight="400" fill="#141413">Scan once. Follow your turn from anywhere.</text>
      </g>

      <!-- Full 6-Feature Capability Ribbon -->
      <g opacity="${ribbonIn.toFixed(3)}">
        <line x1="420" y1="696" x2="1500" y2="696" stroke="#E8E8E3" stroke-width="1.5" />
        <text x="960" y="750" text-anchor="middle" font-family="JetBrains Mono" font-size="16" font-weight="600" letter-spacing="1.4" fill="#2C5F4F">QUICK JOIN  ·  FIND MY PASS  ·  CAPACITY METERS  ·  STAFF DESK  ·  SPOKEN LOBBY TV  ·  ANALYTICS</text>
      </g>
    </g>
  `;

  return { defs, body };
}

// ============================================================================
// Kinetic Overlapping Transition Compositor (Zero dull fade-out / slide-in!)
// ============================================================================
function buildFrameSvg(t: number, rms: number, voRms: number): string {
  // 1) Transition S1 -> S2: Radial Botanical Iris Wipe (centered on 4.23s)
  if (t >= T_S2 - TRANS_HALF && t < T_S2 + TRANS_HALF) {
    const p = easeInOutQuart(progress(t, T_S2 - TRANS_HALF, T_S2 + TRANS_HALF));
    const s1 = renderScene1(t, rms, voRms);
    const s2 = renderScene2(t, rms);
    const r = p * 2350;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
      <defs>
        ${s1.defs}
        ${s2.defs}
        <clipPath id="transIris"><circle cx="1526" cy="486" r="${r.toFixed(1)}" /></clipPath>
      </defs>
      ${s1.body}
      <g clip-path="url(#transIris)">${s2.body}</g>
      <circle cx="1526" cy="486" r="${r.toFixed(1)}" fill="none" stroke="#2C5F4F" stroke-width="${lerp(8, 2, p).toFixed(1)}" stroke-opacity="${(1 - p * 0.85).toFixed(3)}" />
    </svg>`;
  }

  // 2) Transition S2 -> S3: Match-Cut Expanding Card Morph (centered on 9.50s)
  if (t >= T_S3 - TRANS_HALF && t < T_S3 + TRANS_HALF) {
    const p = easeInOutQuart(progress(t, T_S3 - TRANS_HALF, T_S3 + TRANS_HALF));
    const s2 = renderScene2(t, rms);
    const s3 = renderScene3(t, rms);
    const x = lerp(1180, 0, p);
    const y = lerp(204, 0, p);
    const w = lerp(620, WIDTH, p);
    const h = lerp(654, HEIGHT, p);
    const rx = lerp(30, 0, p);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
      <defs>
        ${s2.defs}
        ${s3.defs}
        <clipPath id="transCard"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx.toFixed(1)}" /></clipPath>
      </defs>
      ${s2.body}
      <g clip-path="url(#transCard)">${s3.body}</g>
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx.toFixed(1)}" fill="none" stroke="#2C5F4F" stroke-width="3" stroke-opacity="${(1 - p).toFixed(3)}" />
    </svg>`;
  }

  // 3) Transition S3 -> S4: Diagonal Architectural Blade Wipe (centered on 14.76s)
  if (t >= T_S4 - TRANS_HALF && t < T_S4 + TRANS_HALF) {
    const p = easeInOutQuart(progress(t, T_S4 - TRANS_HALF, T_S4 + TRANS_HALF));
    const s3 = renderScene3(t, rms);
    const s4 = renderScene4(t, rms);
    const skew = 320;
    const xTop = lerp(-skew, WIDTH + skew, p);
    const xBot = xTop - skew;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
      <defs>
        ${s3.defs}
        ${s4.defs}
        <clipPath id="transBlade"><polygon points="0,0 ${xTop.toFixed(1)},0 ${xBot.toFixed(1)},${HEIGHT} 0,${HEIGHT}" /></clipPath>
      </defs>
      ${s3.body}
      <g clip-path="url(#transBlade)">${s4.body}</g>
      <line x1="${xTop.toFixed(1)}" y1="0" x2="${xBot.toFixed(1)}" y2="${HEIGHT}" stroke="#2C5F4F" stroke-width="6" />
      <line x1="${(xTop + 10).toFixed(1)}" y1="0" x2="${(xBot + 10).toFixed(1)}" y2="${HEIGHT}" stroke="#141413" stroke-width="2" stroke-opacity="0.4" />
    </svg>`;
  }

  // 4) Transition S4 -> S5: Dual Center Charcoal Shutter Curtain Reveal (centered on 19.48s)
  if (t >= T_S5 - TRANS_HALF && t < T_S5 + TRANS_HALF) {
    const p = easeInOutQuart(progress(t, T_S5 - TRANS_HALF, T_S5 + TRANS_HALF));
    const s4 = renderScene4(t, rms);
    const s5 = renderScene5(t, rms);
    const halfW = p * (WIDTH / 2);
    const leftX = WIDTH / 2 - halfW;
    const rightX = WIDTH / 2 + halfW;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
      <defs>
        ${s4.defs}
        ${s5.defs}
        <clipPath id="transShutter"><rect x="${leftX.toFixed(1)}" y="0" width="${(halfW * 2).toFixed(1)}" height="${HEIGHT}" /></clipPath>
      </defs>
      ${s4.body}
      <g clip-path="url(#transShutter)">${s5.body}</g>
      <line x1="${leftX.toFixed(1)}" y1="0" x2="${leftX.toFixed(1)}" y2="${HEIGHT}" stroke="#5CC49A" stroke-width="4" stroke-opacity="${(1 - p * 0.6).toFixed(3)}" />
      <line x1="${rightX.toFixed(1)}" y1="0" x2="${rightX.toFixed(1)}" y2="${HEIGHT}" stroke="#5CC49A" stroke-width="4" stroke-opacity="${(1 - p * 0.6).toFixed(3)}" />
    </svg>`;
  }

  // 5) Transition S5 -> S6: Inverse White Pane Expansion (centered on 24.74s)
  if (t >= T_S6 - TRANS_HALF && t < T_S6 + TRANS_HALF) {
    const p = easeInOutQuart(progress(t, T_S6 - TRANS_HALF, T_S6 + TRANS_HALF));
    const s5 = renderScene5(t, rms);
    const s6 = renderScene6(t, rms);
    const revealX = lerp(1268, 0, p);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
      <defs>
        ${s5.defs}
        ${s6.defs}
        <clipPath id="transPane"><rect x="${revealX.toFixed(1)}" y="0" width="${(WIDTH - revealX).toFixed(1)}" height="${HEIGHT}" /></clipPath>
      </defs>
      ${s5.body}
      <g clip-path="url(#transPane)">${s6.body}</g>
      <line x1="${revealX.toFixed(1)}" y1="0" x2="${revealX.toFixed(1)}" y2="${HEIGHT}" stroke="#2C5F4F" stroke-width="4" stroke-opacity="${(1 - p * 0.7).toFixed(3)}" />
    </svg>`;
  }

  // 6) Transition S6 -> S7: Concentric Aperture Reveal (centered on 30.01s)
  if (t >= T_S7 - TRANS_HALF && t < T_S7 + TRANS_HALF) {
    const p = easeInOutQuart(progress(t, T_S7 - TRANS_HALF, T_S7 + TRANS_HALF));
    const s6 = renderScene6(t, rms);
    const s7 = renderScene7(t, rms, voRms);
    const r = p * 1280;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
      <defs>
        ${s6.defs}
        ${s7.defs}
        <clipPath id="transAperture"><circle cx="960" cy="490" r="${r.toFixed(1)}" /></clipPath>
      </defs>
      ${s6.body}
      <g clip-path="url(#transAperture)">${s7.body}</g>
      <circle cx="960" cy="490" r="${r.toFixed(1)}" fill="none" stroke="#2C5F4F" stroke-width="5" stroke-opacity="${(1 - p * 0.8).toFixed(3)}" />
    </svg>`;
  }

  // Standard active scene frame
  let scene: ScenePayload;
  if (t < T_S2) {
    scene = renderScene1(t, rms, voRms);
  } else if (t < T_S3) {
    scene = renderScene2(t, rms);
  } else if (t < T_S4) {
    scene = renderScene3(t, rms);
  } else if (t < T_S5) {
    scene = renderScene4(t, rms);
  } else if (t < T_S6) {
    scene = renderScene5(t, rms);
  } else if (t < T_S7) {
    scene = renderScene6(t, rms);
  } else {
    scene = renderScene7(t, rms, voRms);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    ${scene.defs ? `<defs>${scene.defs}</defs>` : ''}
    ${scene.body}
  </svg>`;
}

function renderSvg(svg: string) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: WIDTH },
    font: {
      fontFiles: FONT_FILES,
      loadSystemFonts: false,
      defaultFontFamily: 'DM Sans',
    },
  });
  return resvg.render();
}

function renderSvgToPng(svg: string): Buffer {
  return renderSvg(svg).asPng();
}

function renderSvgToRgba(svg: string): Uint8Array {
  return renderSvg(svg).pixels;
}

async function runAudit(rmsArray: number[], voRmsArray: number[]) {
  fs.mkdirSync(AUDIT_DIR, { recursive: true });
  const timestamps = [
    { name: '01-hook-2.60s.png', t: 2.6 },
    { name: '02-trans-iris-4.23s.png', t: 4.23 },
    { name: '03-portal-qr-7.60s.png', t: 7.6 },
    { name: '04-pass-12.50s.png', t: 12.5 },
    { name: '05-trans-blade-14.76s.png', t: 14.76 },
    { name: '06-staff-desk-17.85s.png', t: 17.85 },
    { name: '07-lobby-display-21.60s.png', t: 21.6 },
    { name: '08-admin-analytics-27.80s.png', t: 27.8 },
    { name: '09-outro-32.20s.png', t: 32.2 },
  ];

  for (const item of timestamps) {
    const idx = Math.min(TOTAL_FRAMES - 1, Math.max(0, Math.round(item.t * FPS)));
    const svg = buildFrameSvg(item.t, rmsArray[idx] ?? 0.3, voRmsArray[idx] ?? 0.2);
    const png = renderSvgToPng(svg);
    fs.writeFileSync(path.join(AUDIT_DIR, item.name), png);
    console.log(`[brag audit] wrote ${item.name} (${(png.length / 1024).toFixed(1)} KB)`);
  }
}

async function runFullRender(rmsArray: number[], voRmsArray: number[]) {
  if (!fs.existsSync(VOICEOVER_PATH)) {
    throw new Error(`Missing Kokoro voiceover master: ${VOICEOVER_PATH}. Run generate-voiceover.ts first.`);
  }

  fs.mkdirSync(PUBLIC_BRAG_DIR, { recursive: true });
  fs.mkdirSync(OUTPUT_BRAG_DIR, { recursive: true });
  fs.mkdirSync(AUDIT_DIR, { recursive: true });

  // Strongest settled poster frame: Live Digital Pass FEE-019 Called + 10m Grace Shield (12.60s)
  const posterTimeSec = 12.6;
  const posterIdx = Math.round(posterTimeSec * FPS);
  const posterRendered = renderSvg(
    buildFrameSvg(posterTimeSec, rmsArray[posterIdx] ?? 0.35, voRmsArray[posterIdx] ?? 0.3)
  );
  const posterPng = posterRendered.asPng();
  const posterRgba = posterRendered.pixels;

  const tmpPosterPng = path.join(AUDIT_DIR, 'poster-frame0.png');
  fs.writeFileSync(tmpPosterPng, posterPng);

  const posterJpgPath = path.join(PUBLIC_BRAG_DIR, 'brag.jpg');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', tmpPosterPng, '-q:v', '2', posterJpgPath]);
  fs.copyFileSync(posterJpgPath, path.join(OUTPUT_BRAG_DIR, 'brag.jpg'));
  console.log(`[brag] saved poster ${posterJpgPath}`);

  const outMp4Path = path.join(PUBLIC_BRAG_DIR, 'brag.mp4');

  // Broadcast audio mix:
  // - Music bed smoothly sidechain-ducked under Kokoro-82M voiceover so speech stays crystal clear & natural
  // - Subtle low-HF-risk Kenney.nl CC0 SFX on kinetic wipes & interactions
  const filterComplex = [
    `[1:a]atrim=0:${DURATION_SEC},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.4,afade=t=out:st=32.5:d=1.5,volume=0.44[mus_raw]`,
    `[2:a]atrim=0:${DURATION_SEC},asetpts=PTS-STARTPTS,volume=1.18,asplit=2[vo_mix][vo_sc]`,
    `[mus_raw][vo_sc]sidechaincompress=threshold=0.022:ratio=4.8:attack=35:release=320:makeup=1[mus_ducked]`,
    `[3:a]adelay=4230|4230,volume=0.18[s1]`,
    `[4:a]adelay=6340|6340,volume=0.22[s2]`,
    `[3:a]adelay=9500|9500,volume=0.18[s3]`,
    `[5:a]adelay=11600|11600,volume=0.20[s4]`,
    `[6:a]adelay=14760|14760,volume=0.18[s5]`,
    `[4:a]adelay=16340|16340,volume=0.24[s6]`,
    `[6:a]adelay=19480|19480,volume=0.20[s7]`,
    `[5:a]adelay=20540|20540,volume=0.18[s8]`,
    `[3:a]adelay=24740|24740,volume=0.18[s9]`,
    `[6:a]adelay=30010|30010,volume=0.16[s10]`,
    `[mus_ducked][vo_mix][s1][s2][s3][s4][s5][s6][s7][s8][s9][s10]amix=inputs=12:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.93[aout]`,
  ].join(';');

  const ffmpegArgs = [
    '-y',
    '-v',
    'error',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    `${WIDTH}x${HEIGHT}`,
    '-r',
    String(FPS),
    '-i',
    'pipe:0',
    '-i',
    MUSIC_PATH,
    '-i',
    VOICEOVER_PATH,
    '-i',
    SFX_IMPACT_1,
    '-i',
    SFX_CLICK,
    '-i',
    SFX_BONG,
    '-i',
    SFX_IMPACT_4,
    '-filter_complex',
    filterComplex,
    '-map',
    '0:v:0',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-level',
    '4.1',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(FPS),
    '-crf',
    '19',
    '-preset',
    'fast',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-movflags',
    '+faststart',
    '-t',
    String(DURATION_SEC),
    outMp4Path,
  ];

  const ffmpeg = spawn('ffmpeg', ffmpegArgs, { stdio: ['pipe', 'inherit', 'inherit'] });

  const startMs = Date.now();
  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const rgba =
      f === 0
        ? posterRgba
        : renderSvgToRgba(buildFrameSvg(f / FPS, rmsArray[f] ?? 0.25, voRmsArray[f] ?? 0));

    const ok = ffmpeg.stdin.write(rgba);
    if (!ok) {
      await new Promise<void>((resolve) => ffmpeg.stdin.once('drain', resolve));
    }
    if ((f + 1) % 150 === 0 || f === TOTAL_FRAMES - 1) {
      const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);
      console.log(`[brag] rendered frame ${f + 1}/${TOTAL_FRAMES} (${elapsed}s)`);
    }
  }
  ffmpeg.stdin.end();

  await new Promise<void>((resolve, reject) => {
    ffmpeg.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}`));
    });
  });

  // Mirror deliverables to brag-output/
  fs.copyFileSync(outMp4Path, path.join(OUTPUT_BRAG_DIR, 'brag.mp4'));
  fs.copyFileSync(
    path.join(PUBLIC_BRAG_DIR, 'share-copy.txt'),
    path.join(OUTPUT_BRAG_DIR, 'share-copy.txt')
  );
  fs.copyFileSync(
    path.join(PUBLIC_BRAG_DIR, 'brag-plan.md'),
    path.join(OUTPUT_BRAG_DIR, 'brag-plan.md')
  );

  const stats = fs.statSync(outMp4Path);
  console.log(`[brag] complete: ${outMp4Path} (${(stats.size / (1024 * 1024)).toFixed(2)} MB)`);
}

async function main() {
  const mode = process.argv.includes('--audit') ? 'audit' : 'render';
  console.log(`[brag] extracting music & voiceover RMS envelopes (${DURATION_SEC}s @ ${FPS}fps)...`);
  const rmsArray = extractPerFrameRms(MUSIC_PATH);
  const voRmsArray = fs.existsSync(VOICEOVER_PATH)
    ? extractPerFrameRms(VOICEOVER_PATH)
    : new Array(TOTAL_FRAMES).fill(0);

  if (mode === 'audit') {
    await runAudit(rmsArray, voRmsArray);
  } else {
    await runFullRender(rmsArray, voRmsArray);
  }
}

main().catch((err) => {
  console.error('[brag] error:', err);
  process.exit(1);
});
