---
name: kokoro
description: Local neural text-to-speech skill powered by hexgrad/kokoro (Kokoro-82M v1.0 ONNX via kokoro-js). Use for generating warm, natural, studio-grade narration and voiceovers synced to motion graphics videos without robotic artifacts.
---

# Kokoro-82M Natural Voiceover Skill

This project integrates **Kokoro-82M v1.0** (`https://github.com/hexgrad/kokoro`) via the official `kokoro-js` runtime (`onnx-community/Kokoro-82M-v1.0-ONNX`).

## Voice Selection for Natural, Non-Robotic Narration

Per Kokoro's official voice grading (`VOICES.md` / `src/voices.js`):

- **`af_heart` (Grade A — Primary Default)**: Warm, conversational American English female voice with natural prosody, breath cadence, and human phrasing.
- **`af_bella` (Grade A-)**: Expressive, smooth American English female voice.
- **`bf_emma` (Grade B-)**: Crisp, calm British English editorial voice.
- **`am_michael` / `am_fenrir` (Grade C+)**: Grounded American English male narrator voices.

## Natural Voiceover Best Practices

1. **Write for the ear, not a slide deck**: Use short natural clauses, contractions, and conversational pauses (commas and ellipses) instead of stiff corporate bullet copy.
2. **Use `dtype: "q8"` (or `"fp32"`) on CPU**: Preserves natural vocal timbre and sibilance without metallic quantization artifacts.
3. **Slightly relaxed speed (`0.94`–`0.98`)**: Gives narration calm confidence and prevents rushed synthetic delivery.
4. **Master vocal chain in `ffmpeg`**:
   - Subtle high-pass (`highpass=f=85`) to remove rumble.
   - Gentle warmth + presence EQ (`equalizer=f=240:t=q:w=1.2:g=1.8`, `equalizer=f=3200:t=q:w=1.4:g=1.2`, gentle de-ess around `7500 Hz`).
   - Soft compression (`acompressor=threshold=-18dB:ratio=2.4:attack=15:release=140`) and loudness normalization.
   - **Sidechain / Volume Ducking** on the music bed while narration speaks so the voice always sits clearly in front without harsh clipping.
5. **Exact scene alignment**: Synthesize each scene's cue individually, measure its exact duration with `ffprobe`, place it cleanly inside its scene window with breathing room at cuts, and never overlap dialogue across transitions.

## Local Generation Workflow

```bash
# Generate per-scene Kokoro-82M voiceover clips and composite master narration track
npx tsx scripts/brag/generate-voiceover.ts
```

Attribution & License: Kokoro-82M weights and `kokoro-js` are Apache-2.0 licensed (`hexgrad/kokoro`).
