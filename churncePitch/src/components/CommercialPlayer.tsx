import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Captions,
  Maximize2,
  Mic,
  Download,
  AlertCircle,
  Check,
} from 'lucide-react';
import {
  COMMERCIAL_SCENES,
  COMMERCIAL_TOTAL_DURATION,
  CommercialScene,
  DEFAULT_NARRATOR_STYLE,
  DEFAULT_NARRATOR_VOICE,
  getSceneAtTime,
} from '../data/churnceStoryboard';
import {
  renderCommercialFrame,
  VIDEO_AUDIO_SFX_CUES,
} from '../engine/commercialRenderer';
import { BroadcastAudioEngine, VoiceMode } from '../engine/audioEngine';

interface CommercialPlayerProps {
  currentTime: number;
  onTimeChange: (t: number) => void;
  seekRequest: { time: number; seq: number } | null;
  exportRequestSeq: number;
}

function formatClock(sec: number): string {
  const s = Math.max(0, sec);
  const whole = Math.floor(s);
  const tenths = Math.floor((s - whole) * 10);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}.${tenths}`;
}

export const CommercialPlayer: React.FC<CommercialPlayerProps> = ({
  currentTime,
  onTimeChange,
  seekRequest,
  exportRequestSeq,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<BroadcastAudioEngine | null>(null);
  const scrubVoiceTimerRef = useRef<number | null>(null);
  const pendingWavsRef = useRef<Map<string, string>>(new Map());
  const pendingFullWavRef = useRef<string | null>(null);
  const ttsLoadingRef = useRef<boolean>(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.25>(1);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('browser');
  const [ttsAvailable, setTtsAvailable] = useState<boolean | null>(null);
  const [ttsProgress, setTtsProgress] = useState<{ active: boolean; done: number; total: number }>({
    active: false,
    done: 0,
    total: COMMERCIAL_SCENES.length,
  });
  const [ttsReady, setTtsReady] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [exportState, setExportState] = useState<{
    active: boolean;
    progress: number;
    error: string | null;
  }>({ active: false, progress: 0, error: null });

  const timeRef = useRef<number>(currentTime);
  const playingRef = useRef<boolean>(false);
  const mutedRef = useRef<boolean>(false);
  const rateRef = useRef<number>(1);
  const captionsRef = useRef<boolean>(true);
  const voiceModeRef = useRef<VoiceMode>('browser');
  const exportAbortRef = useRef<boolean>(false);

  useEffect(() => {
    rateRef.current = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    mutedRef.current = isMuted;
    audioRef.current?.setMuted(isMuted);
  }, [isMuted]);

  useEffect(() => {
    captionsRef.current = showCaptions;
    const canvas = canvasRef.current;
    if (canvas && !playingRef.current) {
      const ctx = canvas.getContext('2d');
      if (ctx) renderCommercialFrame(ctx, timeRef.current, { showCaptions });
    }
  }, [showCaptions]);

  useEffect(() => {
    voiceModeRef.current = voiceMode;
  }, [voiceMode]);

  const flushPendingWavs = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (pendingFullWavRef.current) {
      try {
        await audio.loadFullTtsCommercial(pendingFullWavRef.current, COMMERCIAL_SCENES);
        pendingFullWavRef.current = null;
        setTtsReady(true);
        setVoiceMode('gemini-tts');
      } catch {
        // Retry once user gesture unlocks AudioContext
      }
    }

    if (pendingWavsRef.current.size > 0) {
      const entries = Array.from(pendingWavsRef.current.entries());
      for (const [sceneId, b64] of entries) {
        if (audio.hasSceneTts(sceneId)) {
          pendingWavsRef.current.delete(sceneId);
          continue;
        }
        try {
          await audio.loadTtsSceneAudio(sceneId, b64);
          pendingWavsRef.current.delete(sceneId);
        } catch {
          // Retry on next gesture
        }
      }
    }
  }, []);

  const loadStudioMaleVoiceover = useCallback(
    async (manualTrigger = false) => {
      if (ttsLoadingRef.current) return;
      ttsLoadingRef.current = true;
      if (manualTrigger) setTtsError(null);

      const total = COMMERCIAL_SCENES.length;
      const audio = audioRef.current ?? new BroadcastAudioEngine();
      audioRef.current = audio;

      if (COMMERCIAL_SCENES.every((sc) => audio.hasSceneTts(sc.id))) {
        setTtsReady(true);
        setVoiceMode('gemini-tts');
        setTtsProgress({ active: false, done: total, total });
        ttsLoadingRef.current = false;
        return;
      }

      setTtsProgress({ active: true, done: 0, total });

      try {
        // Generate ALL 8 scenes in ONE single Gemini TTS call so the exact same male voice
        // continues seamlessly from scene 1 through scene 8 with zero 7/8 rate-limit dropouts.
        const resp = await fetch('/api/tts-full', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scenes: COMMERCIAL_SCENES.map((sc) => sc.voiceover),
            voice: DEFAULT_NARRATOR_VOICE,
            style: DEFAULT_NARRATOR_STYLE,
          }),
        });
        const data = (await resp.json()) as { audioBase64?: string; error?: string };
        if (!resp.ok || !data.audioBase64) {
          throw new Error(data.error || 'Failed to synthesize full studio male voiceover.');
        }

        try {
          await audio.loadFullTtsCommercial(data.audioBase64, COMMERCIAL_SCENES);
          pendingFullWavRef.current = null;
        } catch {
          // Hold master WAV until user gesture unlocks AudioContext
          pendingFullWavRef.current = data.audioBase64;
        }

        setTtsReady(true);
        setVoiceMode('gemini-tts');
        setTtsProgress({ active: false, done: total, total });
      } catch (err: unknown) {
        if (manualTrigger) {
          const msg = err instanceof Error ? err.message : 'Unable to generate Studio AI Voiceover.';
          setTtsError(msg);
        }
        setTtsProgress({ active: false, done: 0, total });
      } finally {
        ttsLoadingRef.current = false;
      }
    },
    []
  );

  useEffect(() => {
    audioRef.current = new BroadcastAudioEngine();
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        renderCommercialFrame(ctx, 0, { showCaptions: true });
      }
    }

    let cancelled = false;
    // Automatically check server TTS health and silently preload consistent male AI voiceover
    void (async () => {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) return;
        const data = (await res.json()) as { ttsConfigured?: boolean };
        if (cancelled) return;
        const available = Boolean(data.ttsConfigured);
        setTtsAvailable(available);
        if (available) {
          void loadStudioMaleVoiceover(false);
        }
      } catch {
        if (!cancelled) setTtsAvailable(false);
      }
    })();

    return () => {
      cancelled = true;
      if (scrubVoiceTimerRef.current !== null) {
        clearTimeout(scrubVoiceTimerRef.current);
      }
      audioRef.current?.stopAll();
    };
  }, [loadStudioMaleVoiceover]);

  useEffect(() => {
    if (!seekRequest) return;
    const target = Math.max(0, Math.min(COMMERCIAL_TOTAL_DURATION, seekRequest.time));
    timeRef.current = target;
    onTimeChange(target);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) renderCommercialFrame(ctx, target, { showCaptions: captionsRef.current });
    }
    if (playingRef.current && audioRef.current) {
      audioRef.current.resetTracking(target, VIDEO_AUDIO_SFX_CUES);
      const sc = getSceneAtTime(target);
      audioRef.current.triggerSceneCue(sc, voiceModeRef.current, true, rateRef.current);
    }
  }, [seekRequest, onTimeChange]);

  useEffect(() => {
    if (exportRequestSeq > 0) {
      void handleExportWebm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportRequestSeq]);

  // Note: isMuted is intentionally omitted from deps so toggling mute NEVER stops/restarts music or voiceover.
  useEffect(() => {
    if (!isPlaying) {
      playingRef.current = false;
      audioRef.current?.stopAll();
      return;
    }

    playingRef.current = true;
    const audio = audioRef.current;
    if (audio) {
      audio.ensureContext();
      audio.setMuted(mutedRef.current);
      void flushPendingWavs();
      audio.resetTracking(timeRef.current, VIDEO_AUDIO_SFX_CUES);
      audio.startMusicBed();
      const startScene = getSceneAtTime(timeRef.current);
      audio.triggerSceneCue(startScene, voiceModeRef.current, true, rateRef.current);
    }

    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSync = 0;

    const tick = (now: number) => {
      if (!playingRef.current) return;
      const dt = ((now - lastTs) / 1000) * rateRef.current;
      lastTs = now;

      let nextTime = timeRef.current + dt;
      if (nextTime >= COMMERCIAL_TOTAL_DURATION) {
        nextTime = COMMERCIAL_TOTAL_DURATION;
        timeRef.current = nextTime;
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) renderCommercialFrame(ctx, nextTime, { showCaptions: captionsRef.current });
        }
        onTimeChange(nextTime);
        setIsPlaying(false);
        return;
      }

      timeRef.current = nextTime;
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) renderCommercialFrame(ctx, nextTime, { showCaptions: captionsRef.current });
      }

      const activeScene = getSceneAtTime(nextTime);
      audioRef.current?.triggerSceneCue(activeScene, voiceModeRef.current, false, rateRef.current);
      audioRef.current?.syncSfxCues(nextTime, VIDEO_AUDIO_SFX_CUES);

      if (now - lastUiSync > 50) {
        lastUiSync = now;
        onTimeChange(nextTime);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      playingRef.current = false;
    };
  }, [isPlaying, onTimeChange, flushPendingWavs]);

  const playUiClick = () => {
    audioRef.current?.playSfx('click');
  };

  const playUiHover = () => {
    audioRef.current?.playSfx('hover', 1);
  };

  const togglePlay = () => {
    if (exportState.active) return;
    if (!isPlaying) {
      if (timeRef.current >= COMMERCIAL_TOTAL_DURATION - 0.1) {
        timeRef.current = 0;
        onTimeChange(0);
      }
      // Prime AudioContext synchronously inside user click gesture
      audioRef.current?.ensureContext();
      void flushPendingWavs();
      audioRef.current?.playSfx('click');
    } else {
      audioRef.current?.playSfx('click');
    }
    setIsPlaying((prev) => !prev);
  };

  const handleRestart = () => {
    if (exportState.active) return;
    if (scrubVoiceTimerRef.current !== null) {
      clearTimeout(scrubVoiceTimerRef.current);
      scrubVoiceTimerRef.current = null;
    }
    timeRef.current = 0;
    onTimeChange(0);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) renderCommercialFrame(ctx, 0, { showCaptions: captionsRef.current });
    }
    audioRef.current?.ensureContext();
    void flushPendingWavs();
    audioRef.current?.playSfx('click');
    audioRef.current?.resetTracking(0, VIDEO_AUDIO_SFX_CUES);
    if (isPlaying && audioRef.current) {
      audioRef.current.triggerSceneCue(COMMERCIAL_SCENES[0], voiceModeRef.current, true, rateRef.current);
    } else {
      setIsPlaying(true);
    }
  };

  const handleScrub = (val: number, immediateVoice = false) => {
    if (exportState.active) return;
    const clamped = Math.max(0, Math.min(COMMERCIAL_TOTAL_DURATION, val));
    timeRef.current = clamped;
    onTimeChange(clamped);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) renderCommercialFrame(ctx, clamped, { showCaptions: captionsRef.current });
    }

    if (playingRef.current && audioRef.current) {
      if (scrubVoiceTimerRef.current !== null) {
        clearTimeout(scrubVoiceTimerRef.current);
        scrubVoiceTimerRef.current = null;
      }
      const fireCue = () => {
        if (!playingRef.current || !audioRef.current) return;
        audioRef.current.resetTracking(timeRef.current, VIDEO_AUDIO_SFX_CUES);
        audioRef.current.triggerSceneCue(
          getSceneAtTime(timeRef.current),
          voiceModeRef.current,
          true,
          rateRef.current
        );
      };
      if (immediateVoice) {
        audioRef.current.playSfx('click');
        fireCue();
      } else {
        // Debounce voiceover restart while user drags the scrubber smoothly
        audioRef.current.stopVoiceOnly();
        scrubVoiceTimerRef.current = window.setTimeout(fireCue, 180);
      }
    }
  };

  const toggleMute = () => {
    const next = !isMuted;
    if (!next) {
      audioRef.current?.ensureContext();
    }
    setIsMuted(next);
    if (!next) {
      window.setTimeout(() => audioRef.current?.playSfx('click'), 20);
    }
  };

  const handleFullscreen = () => {
    playUiClick();
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      void el.requestFullscreen();
    } else {
      void document.exitFullscreen();
    }
  };

  const handleGenerateStudioVoiceover = async () => {
    playUiClick();
    audioRef.current?.ensureContext();
    await loadStudioMaleVoiceover(true);
  };

  const handleExportWebm = async () => {
    if (exportState.active) return;
    const canvas = canvasRef.current;
    if (!canvas || typeof MediaRecorder === 'undefined') {
      setExportState({
        active: false,
        progress: 0,
        error: 'MediaRecorder video export is not supported in this browser.',
      });
      return;
    }

    setIsPlaying(false);
    exportAbortRef.current = false;
    setExportState({ active: true, progress: 0, error: null });

    const audio = audioRef.current ?? new BroadcastAudioEngine();
    audioRef.current = audio;
    audio.ensureContext();
    await flushPendingWavs();
    audio.setMuted(false);

    const videoStream = canvas.captureStream(30);
    const combinedStream = new MediaStream();
    videoStream.getVideoTracks().forEach((tr) => combinedStream.addTrack(tr));
    const audioTrack = audio.getMediaStreamAudioTrack();
    if (audioTrack) {
      combinedStream.addTrack(audioTrack);
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    const recorder = new MediaRecorder(
      combinedStream,
      chosenMime ? { mimeType: chosenMime, videoBitsPerSecond: 6_000_000 } : undefined
    );
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });

    recorder.start(250);
    audio.resetTracking(0, VIDEO_AUDIO_SFX_CUES);
    audio.startMusicBed();

    const startTimeMs = performance.now();
    const ctx = canvas.getContext('2d');

    await new Promise<void>((resolve) => {
      const stepExport = () => {
        if (exportAbortRef.current) {
          resolve();
          return;
        }
        const elapsedSec = (performance.now() - startTimeMs) / 1000;
        const clamped = Math.min(COMMERCIAL_TOTAL_DURATION, elapsedSec);

        if (ctx) {
          renderCommercialFrame(ctx, clamped, { showCaptions: captionsRef.current });
        }
        const sc = getSceneAtTime(clamped);
        audio.triggerSceneCue(sc, voiceModeRef.current, false, 1);
        audio.syncSfxCues(clamped, VIDEO_AUDIO_SFX_CUES);

        timeRef.current = clamped;
        onTimeChange(clamped);
        setExportState({
          active: true,
          progress: Math.min(100, Math.round((clamped / COMMERCIAL_TOTAL_DURATION) * 100)),
          error: null,
        });

        if (elapsedSec >= COMMERCIAL_TOTAL_DURATION) {
          resolve();
          return;
        }
        requestAnimationFrame(stepExport);
      };
      requestAnimationFrame(stepExport);
    });

    audio.stopAll();
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await donePromise;

    if (!exportAbortRef.current && chunks.length > 0) {
      const blob = new Blob(chunks, { type: chosenMime || 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'churnce-commercial-workflow.webm';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    setExportState({ active: false, progress: 0, error: null });
  };

  const cancelExport = () => {
    playUiClick();
    exportAbortRef.current = true;
  };

  const activeScene: CommercialScene = getSceneAtTime(currentTime);

  const voiceButtonLabel = ttsProgress.active
    ? 'Loading Male AI Voice...'
    : ttsReady
      ? 'Male AI Voice (8/8)'
      : ttsAvailable === false
        ? 'Male Browser Voice'
        : 'Enable Male AI Voice';

  return (
    <div ref={containerRef} className="bg-[#EFE7D8] border border-[#231712]">
      {/* 16:9 Broadcast Cinema Viewport */}
      <div className="relative w-full aspect-video bg-[#231712] overflow-hidden">
        <canvas
          ref={canvasRef}
          width={1920}
          height={1080}
          onClick={togglePlay}
          className="w-full h-full block cursor-pointer"
        />

        {!isPlaying && !exportState.active && (
          <button
            type="button"
            onClick={togglePlay}
            onMouseEnter={playUiHover}
            aria-label="Play Churnce Commercial Video"
            className="absolute inset-0 flex items-center justify-center bg-[#231712]/35 hover:bg-[#231712]/20 transition-colors focus-visible:outline-2 focus-visible:outline-[#7A1C2E]"
          >
            <span className="sharp-press flex items-center gap-3 px-7 py-4 bg-[#7A1C2E] border-2 border-[#F7F3EB] text-[#F7F3EB] font-semibold tracking-wide text-sm uppercase whitespace-nowrap">
              <Play className="w-5 h-5 fill-current" />
              {currentTime > 0.2 && currentTime < COMMERCIAL_TOTAL_DURATION - 0.2
                ? 'Resume Commercial'
                : `Play Commercial (${COMMERCIAL_TOTAL_DURATION.toFixed(0)}s)`}
            </span>
          </button>
        )}

        {exportState.active && (
          <div className="absolute inset-0 bg-[#231712]/85 flex flex-col items-center justify-center p-8">
            <div className="w-full max-w-md bg-[#F7F3EB] border-2 border-[#231712] p-6">
              <div className="flex items-center justify-between text-xs font-mono-tabular text-[#4D342A] mb-3">
                <span>RENDERING BROADCAST VIDEO (.WEBM)</span>
                <span className="text-[#7A1C2E] font-semibold">{exportState.progress}%</span>
              </div>
              <div className="w-full h-3 bg-[#EFE7D8] border border-[#231712] mb-5">
                <div
                  className="h-full bg-[#7A1C2E] transition-all duration-150"
                  style={{ width: `${exportState.progress}%` }}
                />
              </div>
              <p className="text-xs text-[#4D342A] mb-4">
                Recording 1920×1080 workflow frames, executive corporate underscore, male narration, and cursor click &amp; component reaction sounds in real time.
              </p>
              <button
                type="button"
                onClick={cancelExport}
                className="sharp-press px-4 py-2 text-xs font-semibold bg-[#231712] text-[#F7F3EB] hover:bg-[#34221B] whitespace-nowrap"
              >
                Cancel Export
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Segmented 8-Scene Broadcast Timeline Scrubber */}
      <div className="border-t border-[#231712] bg-[#EFE7D8] px-4 pt-3 pb-2">
        <div className="flex items-center gap-1 w-full mb-2">
          {COMMERCIAL_SCENES.map((scene) => {
            const sceneDur = scene.endTime - scene.startTime;
            const widthPct = (sceneDur / COMMERCIAL_TOTAL_DURATION) * 100;
            const fillPct =
              currentTime <= scene.startTime
                ? 0
                : currentTime >= scene.endTime
                  ? 100
                  : ((currentTime - scene.startTime) / sceneDur) * 100;
            const isCurrent = activeScene.id === scene.id;

            return (
              <button
                key={scene.id}
                type="button"
                onMouseEnter={playUiHover}
                onClick={() => handleScrub(scene.startTime + 0.05, true)}
                title={`${scene.chapterTitle} (${formatClock(scene.startTime)})`}
                style={{ width: `${widthPct}%` }}
                className={`sharp-press group relative h-6 bg-[#FBF8F2] border text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#7A1C2E] ${
                  isCurrent ? 'border-[#7A1C2E]' : 'border-[#C7B8A2] hover:border-[#231712]'
                }`}
              >
                <span
                  className="block h-full bg-[#7A1C2E]"
                  style={{ width: `${fillPct}%` }}
                />
                <span
                  className={`absolute inset-0 flex items-center px-2 text-[11px] font-mono-tabular truncate pointer-events-none ${
                    fillPct > 35 ? 'text-[#F7F3EB]' : 'text-[#231712]'
                  }`}
                >
                  {String(scene.index).padStart(2, '0')}
                </span>
              </button>
            );
          })}
        </div>

        <input
          type="range"
          min={0}
          max={COMMERCIAL_TOTAL_DURATION}
          step={0.1}
          value={currentTime}
          aria-label="Seek commercial timeline"
          onChange={(e) => handleScrub(parseFloat(e.target.value), false)}
          className="sharp-slider w-full cursor-pointer"
        />
      </div>

      {/* Primary Transport & Audio Studio Toolbar */}
      <div className="border-t border-[#D5C7B2] bg-[#FBF8F2] px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={togglePlay}
            onMouseEnter={playUiHover}
            disabled={exportState.active}
            className="sharp-press flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#7A1C2E] hover:bg-[#962339] text-[#F7F3EB] border border-[#231712] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
            {isPlaying ? 'Pause' : 'Play'}
          </button>

          <button
            type="button"
            onClick={handleRestart}
            onMouseEnter={playUiHover}
            disabled={exportState.active}
            title="Restart Commercial"
            className="sharp-press flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#EFE7D8] hover:bg-[#E5DAC6] text-[#231712] border border-[#C7B8A2] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restart
          </button>

          <div className="px-3 py-2 bg-[#231712] text-xs font-mono-tabular text-[#F7F3EB] whitespace-nowrap shrink-0">
            {formatClock(currentTime)} <span className="text-[#9D8574]">/</span>{' '}
            {formatClock(COMMERCIAL_TOTAL_DURATION)}
          </div>

          <span className="hidden xl:inline-block text-xs font-medium text-[#4D342A] pl-2 truncate max-w-[220px]">
            {activeScene.chapterTitle}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleMute}
            onMouseEnter={playUiHover}
            className={`sharp-press flex items-center gap-1.5 px-3 py-2 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
              isMuted
                ? 'bg-[#F3E3E6] border-[#7A1C2E] text-[#7A1C2E]'
                : 'bg-[#EFE7D8] border-[#C7B8A2] text-[#231712] hover:bg-[#E5DAC6]'
            }`}
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {isMuted ? 'Muted' : 'Audio On'}
          </button>

          <button
            type="button"
            onClick={() => {
              playUiClick();
              setShowCaptions((c) => !c);
            }}
            onMouseEnter={playUiHover}
            className={`sharp-press flex items-center gap-1.5 px-3 py-2 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
              showCaptions
                ? 'bg-[#231712] border-[#231712] text-[#F7F3EB]'
                : 'bg-[#EFE7D8] border-[#C7B8A2] text-[#4D342A] hover:text-[#231712]'
            }`}
          >
            <Captions className="w-3.5 h-3.5" />
            Captions
          </button>

          <button
            type="button"
            onClick={() => {
              playUiClick();
              setPlaybackRate((r) => (r === 1 ? 1.25 : 1));
            }}
            onMouseEnter={playUiHover}
            className="sharp-press px-3 py-2 text-xs font-mono-tabular bg-[#EFE7D8] hover:bg-[#E5DAC6] text-[#231712] border border-[#C7B8A2] whitespace-nowrap shrink-0"
          >
            {playbackRate}x
          </button>

          <button
            type="button"
            onClick={handleGenerateStudioVoiceover}
            onMouseEnter={playUiHover}
            disabled={ttsProgress.active || exportState.active}
            className={`sharp-press flex items-center gap-1.5 px-3 py-2 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
              ttsReady
                ? 'bg-[#7A1C2E] border-[#231712] text-[#F7F3EB]'
                : 'bg-[#EFE7D8] border-[#8C7462] text-[#231712] hover:bg-[#E5DAC6]'
            } disabled:opacity-60`}
          >
            {ttsReady ? <Check className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            {voiceButtonLabel}
          </button>

          <button
            type="button"
            onClick={() => {
              playUiClick();
              void handleExportWebm();
            }}
            onMouseEnter={playUiHover}
            disabled={exportState.active}
            className="sharp-press flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#EFE7D8] hover:bg-[#E5DAC6] text-[#231712] border border-[#C7B8A2] whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export .WebM
          </button>

          <button
            type="button"
            onClick={handleFullscreen}
            onMouseEnter={playUiHover}
            title="Fullscreen"
            className="sharp-press p-2 bg-[#EFE7D8] hover:bg-[#E5DAC6] text-[#231712] border border-[#C7B8A2] shrink-0"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {(ttsError || exportState.error) && (
        <div className="border-t border-[#7A1C2E] bg-[#F3E3E6] px-4 py-2.5 flex items-center justify-between gap-4 text-xs text-[#7A1C2E]">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-[#7A1C2E]" />
            <span>{ttsError || exportState.error}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              playUiClick();
              setTtsError(null);
              setExportState((s) => ({ ...s, error: null }));
            }}
            className="sharp-press px-2 py-1 border border-[#7A1C2E] text-[#7A1C2E] hover:bg-[#E9CDD3] whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
};
