import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCcw,
  Volume2,
} from 'lucide-react';
import { Layout } from '../components/Layout';
import { useToast } from '../components/Toast';
import { DEFAULT_SHARE_COPY, REEL_META, REEL_SCENES, type ReelScene } from '../../shared/reelManifest';

function formatClock(sec: number): string {
  const clamped = Math.max(0, Math.min(REEL_META.durationSec, sec));
  const whole = Math.floor(clamped);
  const tenths = Math.floor((clamped - whole) * 10);
  const ss = String(whole).padStart(2, '0');
  return `00:${ss}.${tenths}`;
}

const PIPELINE_STAGES = [
  {
    step: '01',
    name: 'Brag Beat & Brand Audit',
    detail: 'Locks 7 scenes to 114.84 BPM downbeats across every CampusFlow surface in Warm Alabaster, Charcoal, and Deep Sage.',
  },
  {
    step: '02',
    name: 'Kokoro-82M Natural Voice',
    detail: 'Synthesizes conversational narration locally with Kokoro v1.0 (af_heart, Grade A) and studio warmth EQ.',
  },
  {
    step: '03',
    name: 'Kinetic Vector Transitions',
    detail: 'Renders 1,020 deterministic frames using iris wipes, match-cut card morphs, diagonal blades, shutters, and spring charts.',
  },
  {
    step: '04',
    name: 'Broadcast Mix & Poster',
    detail: 'Sidechain-ducks the music bed underneath narration, layers subtle Kenney CC0 SFX, and bakes Frame 0 for instant previews.',
  },
] as const;

export function LaunchReel() {
  const { pushToast } = useToast();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [shareCopy, setShareCopy] = useState<string>(DEFAULT_SHARE_COPY);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(REEL_META.shareCopyUrl)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error('not found'))))
      .then((text) => {
        if (active && text.trim()) {
          setShareCopy(text.trim());
        }
      })
      .catch(() => {
        // Keep DEFAULT_SHARE_COPY fallback cleanly
      });
    return () => {
      active = false;
    };
  }, []);

  const activeSceneId =
    REEL_SCENES.find((s, idx) =>
      idx === REEL_SCENES.length - 1
        ? currentTime >= s.startSec
        : currentTime >= s.startSec && currentTime < s.endSec
    )?.id ?? REEL_SCENES[0].id;

  const seekToScene = useCallback((scene: ReelScene) => {
    const video = videoRef.current;
    if (!video) return;
    const target = scene.startSec === 0 ? 0.05 : scene.startSec + 0.02;
    video.currentTime = target;
    setCurrentTime(target);
    video.play().catch(() => {
      // Autoplay may be gated if user hasn't interacted yet
    });
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (video.currentTime >= REEL_META.durationSec - 0.1) {
        video.currentTime = 0.05;
      }
      video.play().catch(() => {
        // Ignore browser autoplay gate
      });
    } else {
      video.pause();
    }
  }, []);

  const replayFromStart = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = 0.05;
    setCurrentTime(0.05);
    video.play().catch(() => {
      // Ignore browser autoplay gate
    });
  }, []);

  const handleCopyShare = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(shareCopy);
      setCopied(true);
      pushToast('Share copy copied', 'Includes required music & Kokoro voiceover credits.', 'success');
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      pushToast('Copy failed', 'Select the text manually to copy.', 'error');
    }
  }, [shareCopy, pushToast]);

  return (
    <Layout maxWidthClass="max-w-5xl">
      {/* Editorial Header */}
      <section className="space-y-3">
        <p className="font-mono text-xs font-medium tracking-[0.14em] uppercase text-[#2C5F4F]">
          Launch Reel · Built with brag + Kokoro-82M
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#141413] sm:text-4xl [text-wrap:balance]">
            Every CampusFlow feature in 34 kinetic seconds.
          </h1>
          <p className="font-mono text-xs text-[#6E6E68] tabular-nums shrink-0">
            {REEL_META.aspectRatio} · {REEL_META.resolution} · {REEL_META.fps} fps · {REEL_META.durationSec}s
          </p>
        </div>
        <p className="max-w-2xl text-sm leading-relaxed text-[#6E6E68]">
          Full-feature kinetic motion graphics with natural Kokoro-82M voiceover, sidechain-ducked
          music, and geometric transitions across Quick Join, Find My Pass, live capacity meters,
          perforated passes, staff workstations, spoken lobby TV displays, and admin analytics.
        </p>
      </section>

      {/* Primary 16:9 Architectural Video Stage */}
      <section aria-label="Launch video player" className="mt-8">
        <div className="overflow-hidden rounded-3xl border border-[#2C2C29] bg-[#141413] shadow-sm">
          <div className="relative aspect-video w-full bg-[#141413]">
            {videoError ? (
              <div className="relative flex h-full w-full flex-col items-center justify-center">
                <img
                  src={REEL_META.posterUrl}
                  alt="CampusFlow launch video poster frame"
                  className="h-full w-full object-cover opacity-85"
                />
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#141413]/70 p-6 text-center text-white">
                  <Film className="mb-3 h-7 w-7 text-[#8EC5B1]" />
                  <p className="font-display text-lg font-semibold">Inline playback unavailable</p>
                  <p className="mt-1 max-w-md text-xs text-[#D4D4CD]">
                    Download the rendered H.264 MP4 below to watch locally or publish directly.
                  </p>
                  <a
                    href={REEL_META.videoUrl}
                    download="campusflow-launch-reel.mp4"
                    className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#2C5F4F] px-5 py-2 text-xs font-medium text-white hover:bg-[#224B3E] transition-colors"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download MP4</span>
                  </a>
                </div>
              </div>
            ) : (
              <video
                ref={videoRef}
                src={REEL_META.videoUrl}
                poster={REEL_META.posterUrl}
                controls
                playsInline
                preload="metadata"
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onError={() => setVideoError(true)}
                className="h-full w-full object-contain"
              />
            )}
          </div>
        </div>

        {/* Hairline Action & Export Strip */}
        <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-[#E8E8E3] bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#141413] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#2A2A27] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2C5F4F]"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isPlaying ? 'Pause' : 'Play Film'}</span>
            </button>

            <button
              type="button"
              onClick={replayFromStart}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-[#F8F8F6] px-3.5 py-1.5 text-xs font-medium text-[#141413] transition-colors hover:bg-[#EFEFEA]"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#6E6E68]" />
              <span>Replay</span>
            </button>

            <a
              href={REEL_META.videoUrl}
              download="campusflow-launch-reel.mp4"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#2C5F4F] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#224B3E]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download MP4</span>
            </a>

            <a
              href={REEL_META.posterUrl}
              download="campusflow-poster.jpg"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#141413] transition-colors hover:bg-[#F8F8F6]"
            >
              <ImageIcon className="h-3.5 w-3.5 text-[#6E6E68]" />
              <span>Poster JPG</span>
            </a>

            <button
              type="button"
              onClick={handleCopyShare}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#141413] transition-colors hover:bg-[#F8F8F6]"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[#2C5F4F]" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-[#6E6E68]" />
              )}
              <span>{copied ? 'Copied Post' : 'Copy Share Post'}</span>
            </button>
          </div>

          <div className="flex items-center gap-3 font-mono text-xs text-[#6E6E68] tabular-nums">
            <span className="inline-flex items-center gap-1 text-[#2C5F4F]">
              <Volume2 className="h-3.5 w-3.5" />
              <span>Kokoro af_heart</span>
            </span>
            <span aria-hidden="true" className="text-[#D4D4CD]">
              ·
            </span>
            <span className="font-medium text-[#141413]">
              {formatClock(currentTime)} / {formatClock(REEL_META.durationSec)}
            </span>
          </div>
        </div>
      </section>

      {/* 01. Interactive 7-Scene Storyboard, Feature Coverage & Voice Script */}
      <section aria-labelledby="storyboard-heading" className="mt-12">
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h2
            id="storyboard-heading"
            className="font-display text-xl font-semibold tracking-tight text-[#141413]"
          >
            01. Full-Feature Storyboard & Voice Script
          </h2>
          <p className="text-xs text-[#6E6E68]">
            7 beat-locked chapters covering every screen — click any scene to jump directly there.
          </p>
        </div>

        <div className="overflow-hidden rounded-3xl border border-[#E8E8E3] bg-white divide-y divide-[#EFEFEA]">
          {REEL_SCENES.map((scene) => {
            const active = activeSceneId === scene.id;
            return (
              <button
                key={scene.id}
                type="button"
                onClick={() => seekToScene(scene)}
                className={`group flex w-full flex-col gap-2.5 px-5 py-4 text-left transition-colors sm:flex-row sm:items-center sm:justify-between sm:gap-6 ${
                  active ? 'bg-[#EDF3F0]/60' : 'hover:bg-[#F8F8F6]'
                }`}
              >
                <div className="flex items-start gap-4 min-w-0">
                  <span
                    className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                      active ? 'text-[#2C5F4F]' : 'text-[#9A9A92] group-hover:text-[#141413]'
                    }`}
                  >
                    {scene.index}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <span className="font-display text-base font-semibold text-[#141413]">
                        {scene.title}
                      </span>
                      <span className="font-mono text-[11px] text-[#2C5F4F]">
                        {scene.features.join(' · ')}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#6E6E68]">{scene.summary}</p>
                    <p className="mt-1.5 text-xs italic text-[#141413]/85">
                      “{scene.voiceLine}”
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 pl-8 sm:pl-0 shrink-0">
                  <span className="font-mono text-xs text-[#6E6E68] tabular-nums">
                    {scene.startSec.toFixed(2)}s – {scene.endSec.toFixed(2)}s
                  </span>
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-full border transition-colors ${
                      active
                        ? 'border-[#2C5F4F] bg-[#2C5F4F] text-white'
                        : 'border-[#E8E8E3] bg-white text-[#6E6E68] group-hover:border-[#141413] group-hover:text-[#141413]'
                    }`}
                  >
                    <Play className="h-3 w-3 ml-0.5" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 02. Share Copy & Installed Skills (brag + Kokoro) */}
      <section aria-labelledby="delivery-heading" className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="flex flex-col justify-between rounded-3xl border border-[#E8E8E3] bg-white p-6 lg:col-span-7">
          <div>
            <div className="flex items-center justify-between gap-4">
              <h2
                id="delivery-heading"
                className="font-display text-xl font-semibold tracking-tight text-[#141413]"
              >
                02. Launch Share Copy
              </h2>
              <button
                type="button"
                onClick={handleCopyShare}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-[#F8F8F6] px-3 py-1 text-xs font-medium text-[#141413] transition-colors hover:bg-[#EFEFEA]"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-[#2C5F4F]" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-[#6E6E68]" />
                )}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <p className="mt-1 text-xs text-[#6E6E68]">
              Ready-to-post launch summary covering all CampusFlow capabilities with required audio credits.
            </p>

            <div className="mt-4 rounded-2xl border border-[#EFEFEA] bg-[#F8F8F6] p-4">
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#141413]">
                {shareCopy}
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-2 border-t border-[#EFEFEA] pt-4 text-xs text-[#6E6E68] sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <p>
                {REEL_META.musicCredit} · {REEL_META.sfxCredit}
              </p>
              <p>{REEL_META.voiceCredit}</p>
            </div>
            <a
              href={REEL_META.planUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 font-medium text-[#2C5F4F] hover:underline shrink-0"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>View brag-plan.md</span>
            </a>
          </div>
        </div>

        <div className="rounded-3xl border border-[#E8E8E3] bg-white p-6 lg:col-span-5">
          <h3 className="font-display text-lg font-semibold tracking-tight text-[#141413]">
            Installed brag &amp; Kokoro Skills
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#6E6E68]">
            Combines <span className="font-mono text-[#141413]">brag</span> motion-graphics craft
            with local <span className="font-mono text-[#141413]">kokoro</span> neural narration.
          </p>

          <ol className="mt-5 space-y-4">
            {PIPELINE_STAGES.map((stage) => (
              <li key={stage.step} className="flex items-start gap-3">
                <span className="mt-0.5 font-mono text-xs font-semibold text-[#2C5F4F] tabular-nums">
                  {stage.step}
                </span>
                <div>
                  <p className="text-sm font-medium text-[#141413]">{stage.name}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#6E6E68]">{stage.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </Layout>
  );
}
