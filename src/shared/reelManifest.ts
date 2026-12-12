export interface ReelScene {
  id: string;
  index: string;
  title: string;
  startSec: number;
  endSec: number;
  beatCueSec: number;
  summary: string;
  visualFocus: string;
  voiceLine: string;
  features: string[];
}

export const REEL_META = {
  title: 'CampusFlow Launch Film',
  tone: 'Polished Kinetic Motion Graphics',
  aspectRatio: '16:9',
  resolution: '1920 × 1080',
  fps: 30,
  durationSec: 34,
  totalFrames: 1020,
  tempoBpm: 114.84,
  musicTrack: 'Happy Beats / Business Moves Vol. 9',
  musicCredit: 'Music: Sascha Ende, ende.app (CC BY 4.0)',
  sfxCredit: 'SFX: Kenney.nl (CC0)',
  voiceCredit: 'Voiceover: Kokoro-82M v1.0 (af_heart, Apache-2.0)',
  videoUrl: '/brag/brag.mp4',
  posterUrl: '/brag/brag.jpg',
  shareCopyUrl: '/brag/share-copy.txt',
  planUrl: '/brag/brag-plan.md',
} as const;

export const REEL_SCENES: ReelScene[] = [
  {
    id: 'hook',
    index: '01',
    title: 'Kinetic Architectural Hook',
    startSec: 0,
    endSec: 4.23,
    beatCueSec: 0,
    summary: 'Self-drawing grid hairlines, masked kinetic typography, and orbiting counter tokens set the minimalist stage.',
    visualFocus: '"Campus queues, without the waiting room."',
    voiceLine: 'Campus queues... without the waiting room.',
    features: ['Minimalist Portal', '4 Live Campus Desks'],
  },
  {
    id: 'portal-qr',
    index: '02',
    title: 'Portal, QR Scan Hub & Reserved Slots',
    startSec: 4.23,
    endSec: 9.5,
    beatCueSec: 4.23,
    summary: 'Iris wipe unveils all four equal service desks, live slot capacities, zero-app QR viewfinder scan, and after-hours reservation.',
    visualFocus: 'QR viewfinder lock · 4 equal desks · After-hours reserve',
    voiceLine: 'Scan one campus QR code, pick a desk, or reserve ahead.',
    features: ['Zero-App QR Scan', 'Equal Desk Grid', 'Capacity Limits', 'After-Hours Reserve'],
  },
  {
    id: 'digital-pass',
    index: '03',
    title: 'Live Digital Pass & 10m Grace Shield',
    startSec: 9.5,
    endSec: 14.76,
    beatCueSec: 9.5,
    summary: 'Match-cut card morph transforms the QR booking into a perforated FEE-019 pass with live WebSocket sync, chime alerts, and 10-minute grace protection.',
    visualFocus: 'Token FEE-019 · WebSocket sync · 10m Grace Re-Queue',
    voiceLine: 'Your live digital pass tracks every turn, with ten-minute grace protection.',
    features: ['Perforated Token Pass', 'WebSocket Sync', 'Browser Chime Alerts', '10m Grace Re-Queue'],
  },
  {
    id: 'staff-desk',
    index: '04',
    title: 'PIN-Secured Staff Workstation',
    startSec: 14.76,
    endSec: 19.48,
    beatCueSec: 14.76,
    summary: 'Diagonal split wipe introduces the staff desk with animated [N] Call Next keycap, queue transfer arc, skip grace handling, and On/Pause/Off counter controls.',
    visualFocus: '[N] Call Next · Transfer Desk · On / Pause / Off toggle',
    voiceLine: 'Staff call, transfer, or pause any counter with one keystroke.',
    features: ['PIN Security', '[N] Call Next Hotkey', 'Cross-Desk Transfer', 'Pause & Resume'],
  },
  {
    id: 'lobby-display',
    index: '05',
    title: 'Synchronized Lobby TV & Voice Chimes',
    startSec: 19.48,
    endSec: 24.74,
    beatCueSec: 19.48,
    summary: 'Charcoal shutter reveal unveils the 2×2 Now Serving kiosk, concentric Sound On audio waves, Up Next queue rail, and walk-up QR check-in.',
    visualFocus: 'Counter 2 calls FEE-019 · Sound On voice wave · Up Next rail',
    voiceLine: 'Lobby screens stay synced live, with voice chimes and walk-up check-in.',
    features: ['Split Kiosk Display', 'Voice & Audio Chimes', 'Up Next Queue', 'Walk-Up QR'],
  },
  {
    id: 'admin-analytics',
    index: '06',
    title: 'Admin Operations & Live Analytics',
    startSec: 24.74,
    endSec: 30.01,
    beatCueSec: 24.74,
    summary: 'Inverse pane wipe opens the operations dashboard with live counting KPIs, spring-animated throughput bars, completion donut ring, and 1–999 queue capacity slider.',
    visualFocus: '148 served · 3.4m avg wait · 96.4% completion · Capacity control',
    voiceLine: 'Admins monitor wait times, set queue limits, and manage every counter.',
    features: ['Throughput Charts', 'Wait-Time Metrics', 'Capacity Slider (1–999)', 'Counter Provisioning'],
  },
  {
    id: 'outro',
    index: '07',
    title: 'Aperture Resolve & Brand Promise',
    startSec: 30.01,
    endSec: 34.0,
    beatCueSec: 30.01,
    summary: 'Concentric aperture convergence collapses the workspace into the CampusFlow mark with audio-reactive orbital rings and full-suite capability ribbon.',
    visualFocus: 'CampusFlow · Scan once. Follow your turn from anywhere.',
    voiceLine: 'CampusFlow. Scan once, follow your turn from anywhere.',
    features: ['Full Campus Suite', 'Instant Deployment'],
  },
];

export const DEFAULT_SHARE_COPY = `Meet CampusFlow — a complete digital campus queue system with zero-app QR check-in, after-hours slot reservations, live perforated digital passes with 10-minute grace protection, keyboard-driven staff workstations, synchronized voice-chime lobby displays, and real-time admin analytics.

Music: Sascha Ende, ende.app (CC BY 4.0) · Voice: Kokoro-82M (Apache-2.0)`;
