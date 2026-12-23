import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const ALLOWED_VOICES = new Set(['Charon', 'Fenrir', 'Puck', 'Orus', 'Kore', 'Zephyr']);

// Bounded in-memory + /tmp cache so reloads/restarts serve the identical studio male voiceover without burning quota
interface CachedTtsResult {
  mimeType: string;
  audioBase64: string;
  voice: string;
}

const TTS_CACHE = new Map<string, CachedTtsResult>();
const MAX_TTS_CACHE_ITEMS = 48;
const DISK_CACHE_DIR = path.join(os.tmpdir(), 'churnce-tts-cache');
const IN_FLIGHT_TTS = new Map<string, Promise<CachedTtsResult>>();

// Serialize upstream Gemini TTS calls to prevent concurrent burst 429 rate limits
let ttsQueueChain: Promise<unknown> = Promise.resolve();

const DEFAULT_MALE_VOICE = 'Charon';
const DEFAULT_MALE_STYLE =
  'Smooth, polished, warm baritone male commercial narrator, calm executive tone, crisp broadcast diction, consistent steady pace from start to finish with a clear natural pause between paragraphs';

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

try {
  fs.mkdirSync(DISK_CACHE_DIR, { recursive: true });
} catch {
  // Ignore if temp dir creation fails; in-memory cache still operates
}

function hasConfiguredKey(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 0 && key !== 'MY_GEMINI_API_KEY');
}

function makeCacheKey(voice: string, style: string, text: string): string {
  return crypto.createHash('sha256').update(`${voice}||${style}||${text}`).digest('hex');
}

function readDiskCache(key: string): CachedTtsResult | null {
  try {
    const file = path.join(DISK_CACHE_DIR, `${key}.json`);
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf-8');
    const parsed = JSON.parse(raw) as CachedTtsResult;
    if (parsed?.audioBase64 && parsed?.mimeType && parsed?.voice) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeDiskCache(key: string, value: CachedTtsResult): void {
  try {
    const file = path.join(DISK_CACHE_DIR, `${key}.json`);
    fs.writeFileSync(file, JSON.stringify(value), 'utf-8');
  } catch {
    // Non-fatal
  }
}

function storeCache(key: string, result: CachedTtsResult): void {
  if (TTS_CACHE.size >= MAX_TTS_CACHE_ITEMS) {
    const oldestKey = TTS_CACHE.keys().next().value;
    if (oldestKey) TTS_CACHE.delete(oldestKey);
  }
  TTS_CACHE.set(key, result);
  writeDiskCache(key, result);
}

function getCached(key: string): CachedTtsResult | null {
  const mem = TTS_CACHE.get(key);
  if (mem) return mem;
  const disk = readDiskCache(key);
  if (disk) {
    TTS_CACHE.set(key, disk);
    return disk;
  }
  return null;
}

function extractRetryDelayMs(err: unknown, attempt: number): number {
  const status = (err as { status?: number })?.status;
  if (status === 429) {
    // Generous exponential backoff for per-minute quota limits
    return Math.min(25000, 4500 * Math.pow(1.8, attempt));
  }
  return Math.min(8000, 800 * Math.pow(2, attempt));
}

function isRetryableTtsError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  // Never retry daily quota exhaustion — fail fast so client switches smoothly without hanging
  if (msg.includes('per day') || msg.includes('daily') || msg.includes('requests per day')) {
    return false;
  }
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  return msg.includes('rate') || msg.includes('quota') || msg.includes('timeout') || msg.includes('temporar');
}

function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = ttsQueueChain.then(fn, fn);
  ttsQueueChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function synthesizeMaleVoiceover(text: string, voice: string, style: string) {
  const cacheKey = makeCacheKey(voice, style, text);
  const cached = getCached(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  // Single-flight dedup: if the same request is already running, await it instead of burning extra quota
  const existing = IN_FLIGHT_TTS.get(cacheKey);
  if (existing) {
    const shared = await existing;
    return { ...shared, cached: true };
  }

  const job = runSerialized<CachedTtsResult>(async () => {
    const warm = getCached(cacheKey);
    if (warm) return warm;

    let lastError: unknown;
    const maxAttempts = 3;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const interaction = await audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text,
              annotations: [
                {
                  type: 'speech_metadata',
                  style,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: 'en-US',
                voice,
              },
            ],
          },
          store: false,
        });

        const audio = interaction.output_audio;
        if (!audio?.data) {
          throw new Error('No audio payload returned from Gemini TTS.');
        }

        const result: CachedTtsResult = {
          mimeType: audio.mime_type || 'audio/wav',
          audioBase64: audio.data,
          voice,
        };
        storeCache(cacheKey, result);
        return result;
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts - 1 && isRetryableTtsError(err)) {
          const waitMs = extractRetryDelayMs(err, attempt);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        break;
      }
    }

    throw lastError instanceof Error ? lastError : new Error('TTS generation failed.');
  });

  IN_FLIGHT_TTS.set(cacheKey, job);
  try {
    const result = await job;
    return { ...result, cached: false };
  } finally {
    IN_FLIGHT_TTS.delete(cacheKey);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      ttsConfigured: hasConfiguredKey(),
      defaultVoice: DEFAULT_MALE_VOICE,
    });
  });

  // Synthesize the entire commercial script in ONE single Gemini TTS call for 100% consistent male voice
  // from scene 1 through scene 8 with zero rate-limit dropoffs at scene 7/8.
  app.post('/api/tts-full', async (req, res) => {
    try {
      if (!hasConfiguredKey()) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured in Settings > Secrets. Using the built-in browser male voice fallback.',
        });
        return;
      }

      const rawScenes = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
      const scenes: string[] = rawScenes
        .map((s: unknown) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s: string) => s.length > 0);

      if (scenes.length === 0 || scenes.length > 16) {
        res.status(400).json({ error: 'Provide between 1 and 16 scene narration lines.' });
        return;
      }

      const combinedText = scenes.join('\n\n');
      if (combinedText.length > 4000) {
        res.status(400).json({ error: 'Combined script exceeds 4000 characters.' });
        return;
      }

      const requestedVoice =
        typeof req.body?.voice === 'string' ? req.body.voice.trim() : DEFAULT_MALE_VOICE;
      const style =
        typeof req.body?.style === 'string' && req.body.style.trim()
          ? req.body.style.trim().slice(0, 240)
          : DEFAULT_MALE_STYLE;

      const voice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : DEFAULT_MALE_VOICE;
      const data = await synthesizeMaleVoiceover(combinedText, voice, style);
      res.json({ ...data, sceneCount: scenes.length });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'TTS generation failed.';
      const statusCode =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
        error: message,
      });
    }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      if (!hasConfiguredKey()) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured in Settings > Secrets. Using the built-in browser male voice fallback.',
        });
        return;
      }

      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const requestedVoice =
        typeof req.body?.voice === 'string' ? req.body.voice.trim() : DEFAULT_MALE_VOICE;
      const style =
        typeof req.body?.style === 'string' && req.body.style.trim()
          ? req.body.style.trim().slice(0, 240)
          : DEFAULT_MALE_STYLE;

      if (!rawText || rawText.length > 1000) {
        res.status(400).json({ error: 'Text must be between 1 and 1000 characters.' });
        return;
      }

      const voice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : DEFAULT_MALE_VOICE;
      const data = await synthesizeMaleVoiceover(rawText, voice, style);
      res.json(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'TTS generation failed.';
      const statusCode =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
        error: message,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Churnce Commercial Studio listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
