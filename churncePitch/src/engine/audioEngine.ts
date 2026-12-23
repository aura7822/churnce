import { CommercialScene } from '../data/churnceStoryboard';

export type VoiceMode = 'browser' | 'gemini-tts' | 'muted';

export type AudioSfxType =
  | 'hover'
  | 'click'
  | 'error'
  | 'chunk'
  | 'tick'
  | 'approve'
  | 'diagnose'
  | 'escrow'
  | 'verify'
  | 'dispatch'
  | 'unlock';

export interface AudioSfxCue {
  id: string;
  time: number;
  type: AudioSfxType;
  pitchStep?: number;
}

// Refined, warm executive corporate chord progression: Fmaj9 -> Em7 -> Dm9 -> Cmaj9
const EXECUTIVE_CHORDS = [
  { bass: 87.31, notes: [220.0, 261.63, 329.63, 392.0] }, // Fmaj9 (warm & confident)
  { bass: 82.41, notes: [196.0, 246.94, 293.66, 392.0] }, // Em7 (poised)
  { bass: 73.42, notes: [220.0, 261.63, 329.63, 349.23] }, // Dm9 (thoughtful analytical tension)
  { bass: 65.41, notes: [196.0, 246.94, 293.66, 329.63] }, // Cmaj9 (clean executive resolution)
];

const TEMPO_BPM = 92;
const EIGHTH_SEC = 60 / TEMPO_BPM / 2; // ~0.326s per eighth note
const SCHEDULE_AHEAD_SEC = 0.25;
const SCHEDULER_INTERVAL_MS = 60;

export class BroadcastAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private voiceBus: GainNode | null = null;
  private mediaDest: MediaStreamAudioDestinationNode | null = null;
  private softNoiseBuffer: AudioBuffer | null = null;

  private schedulerTimer: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private isPlaying = false;
  private isMuted = false;

  private ttsBuffers: Map<string, AudioBuffer> = new Map();
  private activeVoiceSource: AudioBufferSourceNode | null = null;
  private activeVoiceGain: GainNode | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private speakTimer: number | null = null;
  private duckReleaseTimer: number | null = null;
  private queuedCue: { scene: CommercialScene; voiceMode: VoiceMode; playbackRate: number } | null = null;
  private lastSpokenSceneId: string | null = null;
  private triggeredCueIds: Set<string> = new Set();
  private isNarratorSpeaking = false;
  private lockedMaleVoice: SpeechSynthesisVoice | null = null;

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // Master bus with gentle studio limiter/compressor for smooth, broadcast-consistent loudness
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 14;
      compressor.ratio.value = 3.5;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.isMuted ? 0 : 0.94;

      // Music bus -> duckGain (smoothly lowers under voiceover) -> master
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.34;
      this.duckGain = this.ctx.createGain();
      this.duckGain.gain.value = 1.0;

      // SFX bus for cursor clicks and component reaction sounds
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.56;

      // Voice bus (clean front-and-center presence)
      this.voiceBus = this.ctx.createGain();
      this.voiceBus.gain.value = 1.08;

      this.musicBus.connect(this.duckGain);
      this.duckGain.connect(compressor);
      this.sfxBus.connect(compressor);
      this.voiceBus.connect(compressor);
      compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.mediaDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this.mediaDest);

      // Short white noise buffer for delicate brushed percussion and mouse switch transients
      const len = Math.floor(this.ctx.sampleRate * 0.18);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.softNoiseBuffer = buf;

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.getVoices();
        window.speechSynthesis.onvoiceschanged = () => {
          if (!this.lockedMaleVoice) {
            this.lockedMaleVoice = this.pickMaleVoice() ?? null;
          }
        };
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public getMediaStreamAudioTrack(): MediaStreamTrack | null {
    this.ensureContext();
    return this.mediaDest?.stream.getAudioTracks()[0] ?? null;
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.94, this.ctx.currentTime, 0.04);
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && muted) {
      window.speechSynthesis.pause();
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window && !muted && this.isPlaying) {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }
  }

  private setDucking(speaking: boolean, immediateRelease = false) {
    if (this.duckReleaseTimer !== null) {
      clearTimeout(this.duckReleaseTimer);
      this.duckReleaseTimer = null;
    }

    if (speaking) {
      this.isNarratorSpeaking = true;
      if (this.duckGain && this.ctx) {
        this.duckGain.gain.setTargetAtTime(0.46, this.ctx.currentTime, 0.14);
      }
      return;
    }

    const release = () => {
      this.isNarratorSpeaking = false;
      if (this.duckGain && this.ctx) {
        this.duckGain.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.42);
      }
    };

    if (immediateRelease) {
      release();
    } else {
      // Hold ducking steady across inter-scene pauses so the music bed never pumps between sections
      this.duckReleaseTimer = window.setTimeout(release, 750);
    }
  }

  private sliceAndTrimBuffer(
    ctx: AudioContext,
    source: AudioBuffer,
    startSample: number,
    endSample: number
  ): AudioBuffer {
    const channels = source.numberOfChannels;
    const sr = source.sampleRate;
    const safeStart = Math.max(0, Math.min(source.length - 1, Math.floor(startSample)));
    const safeEnd = Math.max(safeStart + 1, Math.min(source.length, Math.floor(endSample)));

    const ch0 = source.getChannelData(0);
    let peak = 0;
    for (let i = safeStart; i < safeEnd; i++) {
      const a = Math.abs(ch0[i]);
      if (a > peak) peak = a;
    }

    const threshold = Math.max(0.0025, peak * 0.015);
    let trimStart = safeStart;
    while (trimStart < safeEnd - 1 && Math.abs(ch0[trimStart]) < threshold) {
      trimStart++;
    }
    let trimEnd = safeEnd - 1;
    while (trimEnd > trimStart && Math.abs(ch0[trimEnd]) < threshold) {
      trimEnd--;
    }

    // Keep clean head/tail breathing room around trimmed speech
    const headPad = Math.floor(sr * 0.03);
    const tailPad = Math.floor(sr * 0.075);
    const finalStart = Math.max(safeStart, trimStart - headPad);
    const finalEnd = Math.min(safeEnd, trimEnd + tailPad);
    const outLen = Math.max(1, finalEnd - finalStart);

    const out = ctx.createBuffer(channels, outLen, sr);
    const fadeInSamples = Math.min(Math.floor(sr * 0.016), Math.floor(outLen * 0.15));
    const fadeOutSamples = Math.min(Math.floor(sr * 0.045), Math.floor(outLen * 0.2));

    for (let c = 0; c < channels; c++) {
      const srcData = source.getChannelData(c);
      const dstData = out.getChannelData(c);
      for (let i = 0; i < outLen; i++) {
        let sample = srcData[finalStart + i];
        if (i < fadeInSamples) {
          sample *= i / Math.max(1, fadeInSamples);
        } else if (i >= outLen - fadeOutSamples) {
          sample *= (outLen - 1 - i) / Math.max(1, fadeOutSamples);
        }
        dstData[i] = sample;
      }
    }
    return out;
  }

  private findSceneBoundaries(decoded: AudioBuffer, scenes: CommercialScene[]): number[] {
    const numSplits = scenes.length - 1;
    const sr = decoded.sampleRate;
    const data = decoded.getChannelData(0);

    // 10ms RMS energy envelope
    const frameSize = Math.max(1, Math.floor(sr * 0.01));
    const numFrames = Math.floor(data.length / frameSize);
    const rms = new Float32Array(numFrames);
    let maxRms = 0;
    for (let f = 0; f < numFrames; f++) {
      let sum = 0;
      const base = f * frameSize;
      for (let j = 0; j < frameSize; j++) {
        const v = data[base + j];
        sum += v * v;
      }
      const val = Math.sqrt(sum / frameSize);
      rms[f] = val;
      if (val > maxRms) maxRms = val;
    }

    // Locate overall active speech bounds (skip leading/trailing file silence)
    const activeThresh = Math.max(0.002, maxRms * 0.035);
    let firstFrame = 0;
    while (firstFrame < numFrames - 1 && rms[firstFrame] < activeThresh) firstFrame++;
    let lastFrame = numFrames - 1;
    while (lastFrame > firstFrame && rms[lastFrame] < activeThresh) lastFrame--;
    const activeFrames = Math.max(1, lastFrame - firstFrame);

    // Expected cumulative boundary fractions weighted by narration character counts
    const weights = scenes.map((s) => Math.max(10, s.voiceover.length));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const expectedFrames: number[] = [];
    let acc = 0;
    for (let i = 0; i < numSplits; i++) {
      acc += weights[i];
      expectedFrames.push(firstFrame + Math.round((acc / totalWeight) * activeFrames));
    }

    // Collect quiet valleys (natural inter-paragraph pauses >= 180ms)
    interface PauseCandidate {
      midFrame: number;
      durFrames: number;
    }
    const collectPauses = (threshMult: number, minFrames: number): PauseCandidate[] => {
      const thresh = Math.max(0.0018, maxRms * threshMult);
      const list: PauseCandidate[] = [];
      let i = firstFrame;
      while (i <= lastFrame) {
        if (rms[i] < thresh) {
          const start = i;
          while (i <= lastFrame && rms[i] < thresh) i++;
          const dur = i - start;
          if (dur >= minFrames && start > firstFrame + 60 && i < lastFrame - 60) {
            list.push({ midFrame: Math.floor((start + i) / 2), durFrames: dur });
          }
        } else {
          i++;
        }
      }
      return list;
    };

    let candidates = collectPauses(0.055, 22);
    if (candidates.length < numSplits) {
      candidates = collectPauses(0.08, 16);
    }
    if (candidates.length < numSplits) {
      candidates = collectPauses(0.11, 11);
    }

    // Dynamic programming to pick the 7 pauses that best match expected sentence lengths AND longest silences
    if (candidates.length >= numSplits) {
      const M = candidates.length;
      const INF = 1e12;
      const dp: number[][] = Array.from({ length: numSplits }, () => Array(M).fill(INF));
      const parent: number[][] = Array.from({ length: numSplits }, () => Array(M).fill(-1));

      const scoreCandidate = (splitIdx: number, cand: PauseCandidate): number => {
        const exp = expectedFrames[splitIdx];
        const distNorm = Math.abs(cand.midFrame - exp) / (activeFrames / scenes.length);
        // Strong reward for longer pauses (paragraph breaks > comma pauses) and proximity to expected cut
        const pauseBonus = Math.min(2.2, cand.durFrames / 32);
        return distNorm * distNorm * 2.4 - pauseBonus * 0.9;
      };

      for (let j = 0; j < M; j++) {
        dp[0][j] = scoreCandidate(0, candidates[j]);
      }

      for (let k = 1; k < numSplits; k++) {
        for (let j = k; j < M; j++) {
          const localCost = scoreCandidate(k, candidates[j]);
          for (let prev = k - 1; prev < j; prev++) {
            const gap = candidates[j].midFrame - candidates[prev].midFrame;
            if (gap < 150) continue; // enforce minimum ~1.5s between scene cuts
            const total = dp[k - 1][prev] + localCost;
            if (total < dp[k][j]) {
              dp[k][j] = total;
              parent[k][j] = prev;
            }
          }
        }
      }

      let bestJ = -1;
      let bestCost = INF;
      for (let j = numSplits - 1; j < M; j++) {
        if (dp[numSplits - 1][j] < bestCost) {
          bestCost = dp[numSplits - 1][j];
          bestJ = j;
        }
      }

      if (bestJ >= 0) {
        const chosenFrames = new Array<number>(numSplits);
        let cur = bestJ;
        for (let k = numSplits - 1; k >= 0; k--) {
          chosenFrames[k] = candidates[cur].midFrame;
          cur = parent[k][cur];
        }
        return [
          0,
          ...chosenFrames.map((f) => f * frameSize),
          data.length,
        ];
      }
    }

    // Fallback: pick minimum-energy point near each expected split boundary
    const boundaries = [0];
    for (let k = 0; k < numSplits; k++) {
      const exp = expectedFrames[k];
      const searchRadius = Math.floor((activeFrames / scenes.length) * 0.3);
      const lo = Math.max(boundaries[k] / frameSize + 150, exp - searchRadius);
      const hi = Math.min(lastFrame - 120, exp + searchRadius);
      let bestF = Math.min(lastFrame - 120, Math.max(Math.floor(lo), exp));
      let minVal = Infinity;
      for (let f = Math.floor(lo); f <= Math.floor(hi); f++) {
        if (rms[f] < minVal) {
          minVal = rms[f];
          bestF = f;
        }
      }
      boundaries.push(bestF * frameSize);
    }
    boundaries.push(data.length);
    return boundaries;
  }

  public async loadFullTtsCommercial(base64Wav: string, scenes: CommercialScene[]): Promise<number> {
    const ctx = this.ensureContext();
    const binary = atob(base64Wav);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
    const boundaries = this.findSceneBoundaries(decoded, scenes);

    for (let i = 0; i < scenes.length; i++) {
      const slice = this.sliceAndTrimBuffer(ctx, decoded, boundaries[i], boundaries[i + 1]);
      this.ttsBuffers.set(scenes[i].id, slice);
    }
    return scenes.length;
  }

  public async loadTtsSceneAudio(sceneId: string, base64Wav: string): Promise<number> {
    const ctx = this.ensureContext();
    const binary = atob(base64Wav);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
    const trimmed = this.sliceAndTrimBuffer(ctx, decoded, 0, decoded.length);
    this.ttsBuffers.set(sceneId, trimmed);
    return trimmed.duration;
  }

  public hasSceneTts(sceneId: string): boolean {
    return this.ttsBuffers.has(sceneId);
  }

  public getSceneTtsDuration(sceneId: string): number | null {
    return this.ttsBuffers.get(sceneId)?.duration ?? null;
  }

  // Professional corporate executive underscore using drift-free Web Audio lookahead scheduling
  public startMusicBed() {
    const ctx = this.ensureContext();
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.currentStep = 0;
    this.nextStepTime = ctx.currentTime + 0.04;

    if (this.musicBus) {
      this.musicBus.gain.cancelScheduledValues(ctx.currentTime);
      this.musicBus.gain.setValueAtTime(0.01, ctx.currentTime);
      this.musicBus.gain.linearRampToValueAtTime(0.34, ctx.currentTime + 0.65);
    }

    this.schedulerTimer = window.setInterval(() => {
      if (!this.isPlaying || !this.ctx) return;
      while (this.nextStepTime < this.ctx.currentTime + SCHEDULE_AHEAD_SEC) {
        this.scheduleScoreStep(this.currentStep, this.nextStepTime);
        this.nextStepTime += EIGHTH_SEC;
        this.currentStep++;
      }
    }, SCHEDULER_INTERVAL_MS);
  }

  private scheduleScoreStep(step: number, when: number) {
    if (!this.ctx || !this.musicBus) return;
    const stepInBar = step % 8;
    const barIdx = Math.floor(step / 8) % EXECUTIVE_CHORDS.length;
    const chord = EXECUTIVE_CHORDS[barIdx];

    // 1. Warm Rhodes / Soft Electric-Piano Pad Chord on downbeat (pure executive tone, zero harsh honk)
    if (stepInBar === 0) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.7;
      lp.frequency.setValueAtTime(620, when);
      lp.frequency.linearRampToValueAtTime(980, when + 0.45);
      lp.frequency.exponentialRampToValueAtTime(480, when + EIGHTH_SEC * 7.8);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.18, when + 0.08);
      g.gain.exponentialRampToValueAtTime(0.06, when + EIGHTH_SEC * 6.5);
      g.gain.exponentialRampToValueAtTime(0.0001, when + EIGHTH_SEC * 8.1);

      lp.connect(g);
      g.connect(this.musicBus);

      chord.notes.forEach((freq, i) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const overtone = this.ctx.createOscillator();
        const overGain = this.ctx.createGain();

        osc.type = 'sine';
        overtone.type = 'triangle';
        osc.frequency.setValueAtTime(freq, when);
        overtone.frequency.setValueAtTime(freq * 2, when);
        osc.detune.setValueAtTime((i - 1.5) * 2.5, when);
        overGain.gain.value = 0.14;

        osc.connect(lp);
        overtone.connect(overGain);
        overGain.connect(lp);

        osc.start(when);
        overtone.start(when);
        osc.stop(when + EIGHTH_SEC * 8.2);
        overtone.stop(when + EIGHTH_SEC * 8.2);
      });
    }

    // 2. Refined Felt-Piano / Muted Arpeggio Pulse (keeps forward momentum subtle and authoritative)
    if (stepInBar === 2 || stepInBar === 5 || stepInBar === 7) {
      const noteIdx = stepInBar === 2 ? 1 : stepInBar === 5 ? 3 : 2;
      const freq = chord.notes[noteIdx] * (stepInBar === 5 ? 2 : 1);
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, when);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.075, when + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.42);
      osc.connect(g);
      g.connect(this.musicBus);
      osc.start(when);
      osc.stop(when + 0.45);
    }

    // 3. Velvety Warm Acoustic-Style Sub Bass on 1 & 4.5
    if (stepInBar === 0 || stepInBar === 4) {
      const bass = this.ctx.createOscillator();
      const bLp = this.ctx.createBiquadFilter();
      bLp.type = 'lowpass';
      bLp.frequency.value = 260;

      const bGain = this.ctx.createGain();
      bGain.gain.setValueAtTime(0.0001, when);
      bGain.gain.linearRampToValueAtTime(stepInBar === 0 ? 0.34 : 0.2, when + 0.025);
      bGain.gain.exponentialRampToValueAtTime(0.0001, when + EIGHTH_SEC * 3.4);

      bass.type = 'triangle';
      bass.frequency.setValueAtTime(chord.bass, when);
      bass.connect(bLp);
      bLp.connect(bGain);
      bGain.connect(this.musicBus);
      bass.start(when);
      bass.stop(when + EIGHTH_SEC * 3.5);
    }

    // 4. Soft Muted Heartbeat Kick (deep & restrained, modern editorial commercial feel)
    if (stepInBar === 0 || stepInBar === 4) {
      const kick = this.ctx.createOscillator();
      const kGain = this.ctx.createGain();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(92, when);
      kick.frequency.exponentialRampToValueAtTime(40, when + 0.09);
      kGain.gain.setValueAtTime(0.24, when);
      kGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.16);
      kick.connect(kGain);
      kGain.connect(this.musicBus);
      kick.start(when);
      kick.stop(when + 0.18);
    }

    // 5. Delicate Brushed Shaker on off-beats
    if (stepInBar % 2 === 1 && this.softNoiseBuffer) {
      const sh = this.ctx.createBufferSource();
      sh.buffer = this.softNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 5400;
      bp.Q.value = 1.6;
      const sGain = this.ctx.createGain();
      sGain.gain.setValueAtTime(0.0001, when);
      sGain.gain.linearRampToValueAtTime(0.032, when + 0.008);
      sGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.055);
      sh.connect(bp);
      bp.connect(sGain);
      sGain.connect(this.musicBus);
      sh.start(when);
      sh.stop(when + 0.06);
    }
  }

  /* ---------------- TACTILE CURSOR & COMPONENT REACTION SFX ---------------- */

  public playSfx(type: AudioSfxType, pitchStep = 0) {
    if (!this.ctx || !this.sfxBus || this.isMuted) return;
    const now = this.ctx.currentTime;

    switch (type) {
      case 'hover': {
        // Ultra-subtle tactile navigation micro-tick as cursor moves over a component
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1180 + pitchStep * 60, now);
        osc.frequency.exponentialRampToValueAtTime(680, now + 0.025);
        g.gain.setValueAtTime(0.08, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(now);
        osc.stop(now + 0.036);
        break;
      }

      case 'click': {
        // Crisp two-stage mechanical mouse click (press transient + warm body release)
        const body = this.ctx.createOscillator();
        const bGain = this.ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(480, now);
        body.frequency.exponentialRampToValueAtTime(135, now + 0.022);
        bGain.gain.setValueAtTime(0.38, now);
        bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
        body.connect(bGain);
        bGain.connect(this.sfxBus);
        body.start(now);
        body.stop(now + 0.032);

        if (this.softNoiseBuffer) {
          const snap = this.ctx.createBufferSource();
          snap.buffer = this.softNoiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2800, now);
          bp.Q.value = 2.0;
          const nGain = this.ctx.createGain();
          nGain.gain.setValueAtTime(0.45, now);
          nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.015);
          snap.connect(bp);
          bp.connect(nGain);
          nGain.connect(this.sfxBus);
          snap.start(now);
          snap.stop(now + 0.02);

          // Tiny subtle mouse button rebound 45ms later
          const rel = this.ctx.createBufferSource();
          rel.buffer = this.softNoiseBuffer;
          const rbp = this.ctx.createBiquadFilter();
          rbp.type = 'bandpass';
          rbp.frequency.setValueAtTime(1900, now + 0.045);
          rbp.Q.value = 2.2;
          const rGain = this.ctx.createGain();
          rGain.gain.setValueAtTime(0.18, now + 0.045);
          rGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.058);
          rel.connect(rbp);
          rbp.connect(rGain);
          rGain.connect(this.sfxBus);
          rel.start(now + 0.045);
          rel.stop(now + 0.064);
        }
        break;
      }

      case 'error': {
        // Restrained corporate double low thud on timeout error
        [0, 0.09].forEach((offset, i) => {
          if (!this.ctx || !this.sfxBus) return;
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(i === 0 ? 195 : 155, now + offset);
          g.gain.setValueAtTime(0.24, now + offset);
          g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.11);
          osc.connect(g);
          g.connect(this.sfxBus);
          osc.start(now + offset);
          osc.stop(now + offset + 0.12);
        });
        break;
      }

      case 'chunk': {
        // Crisp digital card snap when normalized events form chk_000087
        [523.25, 659.25].forEach((f, i) => {
          if (!this.ctx || !this.sfxBus) return;
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, now + i * 0.055);
          g.gain.setValueAtTime(0.0001, now + i * 0.055);
          g.gain.linearRampToValueAtTime(0.16, now + i * 0.055 + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.055 + 0.16);
          osc.connect(g);
          g.connect(this.sfxBus);
          osc.start(now + i * 0.055);
          osc.stop(now + i * 0.055 + 0.18);
        });
        break;
      }

      case 'tick': {
        // Delicate precision chronometer tick during the 10-second review gate
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1650, now);
        g.gain.setValueAtTime(0.055, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(now);
        osc.stop(now + 0.03);
        break;
      }

      case 'approve': {
        // Warm authoritative major-fifth confirmation tone
        [523.25, 783.99].forEach((f, i) => {
          if (!this.ctx || !this.sfxBus) return;
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, now + i * 0.07);
          g.gain.setValueAtTime(0.0001, now + i * 0.07);
          g.gain.linearRampToValueAtTime(0.2, now + i * 0.07 + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.07 + 0.34);
          osc.connect(g);
          g.connect(this.sfxBus);
          osc.start(now + i * 0.07);
          osc.stop(now + i * 0.07 + 0.36);
        });
        break;
      }

      case 'diagnose': {
        // Clean analytical lock harmonic ping for Google Gemma diagnosis
        [392.0, 587.33, 783.99].forEach((f, i) => {
          if (!this.ctx || !this.sfxBus) return;
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'triangle';
          const lp = this.ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 1800;
          osc.frequency.setValueAtTime(f, now + i * 0.06);
          g.gain.setValueAtTime(0.0001, now + i * 0.06);
          g.gain.linearRampToValueAtTime(0.14, now + i * 0.06 + 0.01);
          g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.06 + 0.28);
          osc.connect(lp);
          lp.connect(g);
          g.connect(this.sfxBus);
          osc.start(now + i * 0.06);
          osc.stop(now + i * 0.06 + 0.3);
        });
        break;
      }

      case 'escrow': {
        // Deep polished metallic lock chime for KES Liquidity Engine Escrow
        [261.63, 392.0, 523.25].forEach((f, i) => {
          if (!this.ctx || !this.sfxBus) return;
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = i === 0 ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(f, now + i * 0.05);
          g.gain.setValueAtTime(0.0001, now + i * 0.05);
          g.gain.linearRampToValueAtTime(0.2, now + i * 0.05 + 0.014);
          g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.05 + 0.45);
          osc.connect(g);
          g.connect(this.sfxBus);
          osc.start(now + i * 0.05);
          osc.stop(now + i * 0.05 + 0.48);
        });
        break;
      }

      case 'verify': {
        // Ascending subtle harmonic step chime as each verification badge turns VERIFIED
        const baseNotes = [523.25, 587.33, 659.25, 783.99];
        const f = baseNotes[pitchStep % baseNotes.length];
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.14, now + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(now);
        osc.stop(now + 0.24);
        break;
      }

      case 'dispatch': {
        // Subtle filtered air swoosh when approved outreach dispatches
        if (this.softNoiseBuffer) {
          const src = this.ctx.createBufferSource();
          src.buffer = this.softNoiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.Q.value = 1.4;
          bp.frequency.setValueAtTime(900, now);
          bp.frequency.exponentialRampToValueAtTime(3400, now + 0.16);
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.22, now + 0.04);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
          src.connect(bp);
          bp.connect(g);
          g.connect(this.sfxBus);
          src.start(now);
          src.stop(now + 0.18);
        }
        this.playSfx('approve');
        break;
      }

      case 'unlock': {
        // Warm executive resolving chord when KES 15.4M unlocks and indexes into memory
        [261.63, 329.63, 392.0, 523.25].forEach((f, i) => {
          if (!this.ctx || !this.sfxBus) return;
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, now + i * 0.045);
          g.gain.setValueAtTime(0.0001, now + i * 0.045);
          g.gain.linearRampToValueAtTime(0.15, now + i * 0.045 + 0.018);
          g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.045 + 0.72);
          osc.connect(g);
          g.connect(this.sfxBus);
          osc.start(now + i * 0.045);
          osc.stop(now + i * 0.045 + 0.75);
        });
        break;
      }
    }
  }

  public syncSfxCues(timeSec: number, cues: AudioSfxCue[]) {
    for (let i = 0; i < cues.length; i++) {
      const cue = cues[i];
      if (timeSec >= cue.time && timeSec < cue.time + 0.2 && !this.triggeredCueIds.has(cue.id)) {
        this.triggeredCueIds.add(cue.id);
        this.playSfx(cue.type, cue.pitchStep ?? 0);
      }
    }
  }

  private cancelSpeechSafely() {
    if (this.speakTimer !== null) {
      clearTimeout(this.speakTimer);
      this.speakTimer = null;
    }
    this.activeUtterance = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  public stopVoiceOnly(immediateRelease = false) {
    this.queuedCue = null;
    if (this.speakTimer !== null) {
      clearTimeout(this.speakTimer);
      this.speakTimer = null;
    }
    if (this.activeVoiceSource) {
      const src = this.activeVoiceSource;
      const gain = this.activeVoiceGain;
      this.activeVoiceSource = null;
      this.activeVoiceGain = null;
      src.onended = null;

      if (gain && this.ctx) {
        // Soft 65ms fade-out eliminates any abrupt digital click or cut
        const now = this.ctx.currentTime;
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
          src.stop(now + 0.075);
        } catch {
          try {
            src.stop();
          } catch {
            // ignore
          }
        }
      } else {
        try {
          src.stop();
        } catch {
          // ignore
        }
      }
    }
    this.cancelSpeechSafely();
    this.setDucking(false, immediateRelease);
  }

  public stopAll() {
    this.isPlaying = false;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.musicBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.musicBus.gain.cancelScheduledValues(now);
      this.musicBus.gain.setTargetAtTime(0.0001, now, 0.05);
    }
    this.stopVoiceOnly(true);
    this.lastSpokenSceneId = null;
    this.triggeredCueIds.clear();
  }

  private pickMaleVoice(): SpeechSynthesisVoice | undefined {
    if (this.lockedMaleVoice) return this.lockedMaleVoice;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return undefined;

    const english = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
    const preferredMale =
      /\b(Daniel|Arthur|Aaron|Ryan|Guy|George|Alex|Andrew|Brian|Christopher|Eric|Steffan|Oliver|James|Thomas|David|Mark|Matthew|Microsoft David|Microsoft Mark|Microsoft George|Microsoft Guy|Google UK English Male|Male)\b/i;
    const knownFemale =
      /\b(Samantha|Victoria|Karen|Moira|Tessa|Zira|Hazel|Susan|Libby|Sonia|Jenny|Aria|Sara|Ava|Allison|Serena|Kate|Google US English|Google UK English Female|Female)\b/i;

    const exact = english.find((v) => preferredMale.test(v.name) && !knownFemale.test(v.name));
    const chosen = exact || english.find((v) => !knownFemale.test(v.name)) || english[0];
    if (chosen) {
      this.lockedMaleVoice = chosen;
    }
    return chosen;
  }

  private startSceneVoiceNow(scene: CommercialScene, voiceMode: VoiceMode, playbackRate: number) {
    if (!this.isPlaying) return;

    // 1. Prefer Studio Gemini TTS WAV buffer ('Charon' consistent warm baritone male voice)
    const ttsBuf = this.ttsBuffers.get(scene.id);
    if (ttsBuf && this.ctx && this.voiceBus && (voiceMode === 'gemini-tts' || voiceMode === 'browser')) {
      const src = this.ctx.createBufferSource();
      const clipGain = this.ctx.createGain();
      src.buffer = ttsBuf;

      // Keep speech natural while gently preventing overflow into the next scene cut
      const sceneWindow = Math.max(2.0, scene.endTime - scene.startTime - 0.35);
      const naturalFitRate = ttsBuf.duration > sceneWindow ? Math.min(1.07, ttsBuf.duration / sceneWindow) : 1.0;
      src.playbackRate.value = Math.max(0.95, Math.min(1.3, playbackRate * naturalFitRate));

      const now = this.ctx.currentTime;
      clipGain.gain.setValueAtTime(0.0001, now);
      clipGain.gain.linearRampToValueAtTime(1.0, now + 0.025);

      src.connect(clipGain);
      clipGain.connect(this.voiceBus);
      this.setDucking(true);

      src.onended = () => {
        if (this.activeVoiceSource === src) {
          this.activeVoiceSource = null;
          this.activeVoiceGain = null;

          // If the next scene arrived right as this sentence was finishing, transition seamlessly
          if (this.queuedCue && this.isPlaying) {
            const next = this.queuedCue;
            this.queuedCue = null;
            this.speakTimer = window.setTimeout(() => {
              this.startSceneVoiceNow(next.scene, next.voiceMode, next.playbackRate);
            }, 130);
          } else {
            this.setDucking(false);
          }
        }
      };

      src.start(now);
      this.activeVoiceSource = src;
      this.activeVoiceGain = clipGain;
      return;
    }

    // 2. Fallback: Consistent polished male browser SpeechSynthesis (only when TTS WAV is not loaded)
    if (voiceMode === 'browser' && !this.isMuted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(scene.voiceover);
      utter.rate = Math.min(1.22, 0.99 * playbackRate);
      utter.pitch = 0.86;
      utter.volume = 1.0;

      const chosen = this.pickMaleVoice();
      if (chosen) {
        utter.voice = chosen;
      }

      utter.onstart = () => this.setDucking(true);
      utter.onend = () => {
        if (this.activeUtterance === utter) {
          this.activeUtterance = null;
          if (this.queuedCue && this.isPlaying) {
            const next = this.queuedCue;
            this.queuedCue = null;
            this.speakTimer = window.setTimeout(() => {
              this.startSceneVoiceNow(next.scene, next.voiceMode, next.playbackRate);
            }, 130);
          } else {
            this.setDucking(false);
          }
        }
      };
      utter.onerror = () => {
        if (this.activeUtterance === utter) {
          this.activeUtterance = null;
          this.setDucking(false);
        }
      };

      this.activeUtterance = utter;
      window.speechSynthesis.speak(utter);
    }
  }

  public triggerSceneCue(
    scene: CommercialScene,
    voiceMode: VoiceMode,
    forceSpeak = false,
    playbackRate = 1
  ) {
    if (!forceSpeak && this.lastSpokenSceneId === scene.id) return;
    this.lastSpokenSceneId = scene.id;

    if (voiceMode === 'muted') {
      this.stopVoiceOnly(true);
      return;
    }

    // During smooth linear playback, NEVER cut off the previous sentence mid-word:
    // queue the next scene so it starts gracefully right after the previous tail finishes.
    const isCurrentlySpeaking = Boolean(this.activeVoiceSource || this.activeUtterance);
    if (!forceSpeak && isCurrentlySpeaking) {
      this.queuedCue = { scene, voiceMode, playbackRate };
      return;
    }

    if (forceSpeak) {
      this.stopVoiceOnly(false);
    } else if (this.speakTimer !== null) {
      clearTimeout(this.speakTimer);
      this.speakTimer = null;
    }

    // Small cinematic lead-in delay (110ms on seek/start, 80ms after pause) so visual cuts breathe cleanly
    const delayMs = forceSpeak ? 110 : 80;
    this.speakTimer = window.setTimeout(() => {
      this.startSceneVoiceNow(scene, voiceMode, playbackRate);
    }, delayMs);
  }

  public resetTracking(afterTimeSec = -1, cues?: AudioSfxCue[]) {
    this.lastSpokenSceneId = null;
    this.queuedCue = null;
    this.triggeredCueIds.clear();
    if (afterTimeSec >= 0 && cues) {
      for (let i = 0; i < cues.length; i++) {
        if (cues[i].time < afterTimeSec - 0.05) {
          this.triggeredCueIds.add(cues[i].id);
        }
      }
    }
  }

  public getIsNarratorSpeaking(): boolean {
    return this.isNarratorSpeaking;
  }
}
