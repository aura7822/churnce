import { COMMERCIAL_SCENES, COMMERCIAL_TOTAL_DURATION, getSceneAtTime } from '../data/churnceStoryboard';
import { AudioSfxCue } from './audioEngine';

export interface RenderOptions {
  showCaptions: boolean;
}

const COLORS = {
  cream: '#F7F3EB',
  creamAlt: '#EFE7D8',
  creamCard: '#FBF8F2',
  gridLine: '#E6DEC9',
  espresso: '#231712',
  brownDark: '#34221B',
  brownMid: '#4D342A',
  brownMuted: '#6E5649',
  border: '#D5C7B2',
  borderStrong: '#8C7462',
  burgundy: '#7A1C2E',
  burgundyBright: '#9B243B',
  burgundySoft: '#F3E3E6',
  amber: '#9A5B13',
  white: '#FFFFFF',
};

// Single source of truth: exact global timestamps (seconds) for the 62.0s storyboard
// Synchronizes visual hover highlights, cursor clicks, and component reaction sounds.
export const VIDEO_AUDIO_SFX_CUES: AudioSfxCue[] = [
  // Scene 1: Problem (0.0 - 7.5)
  { id: 's1-hover', time: 1.0, type: 'hover', pitchStep: 0 },
  { id: 's1-click-1', time: 1.3, type: 'click' },
  { id: 's1-click-2', time: 2.5, type: 'click' },
  { id: 's1-error', time: 2.65, type: 'error' },
  { id: 's1-click-3', time: 3.7, type: 'click' },

  // Scene 2: Extension & Semantic Chunking (7.5 - 15.0)
  { id: 's2-chunk', time: 10.4, type: 'chunk' },
  { id: 's2-hover', time: 11.4, type: 'hover', pitchStep: 1 },
  { id: 's2-click', time: 11.8, type: 'click' },
  { id: 's2-approve', time: 11.86, type: 'approve' },

  // Scene 3: Ten-Second Review Gate (15.0 - 22.5)
  { id: 's3-tick-1', time: 16.0, type: 'tick' },
  { id: 's3-tick-2', time: 17.0, type: 'tick' },
  { id: 's3-tick-3', time: 18.0, type: 'tick' },
  { id: 's3-tick-4', time: 19.0, type: 'tick' },
  { id: 's3-hover', time: 19.4, type: 'hover', pitchStep: 2 },
  { id: 's3-click', time: 19.8, type: 'click' },
  { id: 's3-approve', time: 19.86, type: 'approve' },

  // Scene 4: RAG & Google Gemma Diagnosis (22.5 - 30.5)
  { id: 's4-hover', time: 26.2, type: 'hover', pitchStep: 1 },
  { id: 's4-click', time: 26.8, type: 'click' },
  { id: 's4-diagnose', time: 26.86, type: 'diagnose' },

  // Scene 5: KES Liquidity Engine (30.5 - 40.0)
  { id: 's5-hover', time: 34.4, type: 'hover', pitchStep: 3 },
  { id: 's5-click', time: 35.0, type: 'click' },
  { id: 's5-escrow', time: 35.06, type: 'escrow' },

  // Scene 6: Resolution-to-Reengagement (40.0 - 47.5)
  { id: 's6-verify-0', time: 40.4, type: 'verify', pitchStep: 0 },
  { id: 's6-verify-1', time: 41.0, type: 'verify', pitchStep: 1 },
  { id: 's6-verify-2', time: 41.65, type: 'verify', pitchStep: 2 },
  { id: 's6-verify-3', time: 42.3, type: 'verify', pitchStep: 3 },
  { id: 's6-hover', time: 44.1, type: 'hover', pitchStep: 2 },
  { id: 's6-click', time: 44.6, type: 'click' },
  { id: 's6-dispatch', time: 44.68, type: 'dispatch' },

  // Scene 7: Outcome & Liquidity Unlocked (47.5 - 55.0)
  { id: 's7-hover', time: 49.4, type: 'hover', pitchStep: 3 },
  { id: 's7-click', time: 49.9, type: 'click' },
  { id: 's7-unlock', time: 49.98, type: 'unlock' },

  // Scene 8: Brand Close (55.0 - 62.0)
  { id: 's8-resolve', time: 55.3, type: 'unlock' },
];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function formatTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const whole = Math.floor(s);
  const tenths = Math.floor((s - whole) * 10);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}.${tenths}`;
}

function drawSharpBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  stroke?: string,
  lineWidth = 1
) {
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, w, h);
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
  }
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
): number {
  const words = text.split(' ');
  let line = '';
  let curY = y;
  let linesDrawn = 0;

  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, curY);
      line = words[i];
      curY += lineHeight;
      linesDrawn++;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, x, curY);
    linesDrawn++;
  }
  return linesDrawn;
}

function drawLabelTag(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  bg: string,
  fg: string,
  border?: string
) {
  ctx.font = '600 17px "IBM Plex Mono", monospace';
  const padX = 14;
  const w = ctx.measureText(label).width + padX * 2;
  const h = 34;
  drawSharpBox(ctx, x, y, w, h, bg, border, 1);
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + padX, y + h / 2 + 1);
  return w;
}

function drawAnimatedCursor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  localTime: number,
  clickAtOffsets: number[]
) {
  let activeClickProgress = -1;
  for (const cOff of clickAtOffsets) {
    const dt = localTime - cOff;
    if (dt >= 0 && dt <= 0.55) {
      activeClickProgress = dt / 0.55;
      break;
    }
  }

  if (activeClickProgress >= 0) {
    const s1 = 16 + easeOutCubic(activeClickProgress) * 58;
    ctx.save();
    ctx.globalAlpha = 1 - activeClickProgress;
    ctx.strokeStyle = COLORS.burgundy;
    ctx.lineWidth = 3;
    ctx.strokeRect(x - s1 / 2, y - s1 / 2, s1, s1);

    if (activeClickProgress < 0.7) {
      const p2 = activeClickProgress / 0.7;
      const s2 = 8 + easeOutCubic(p2) * 32;
      ctx.globalAlpha = 1 - p2;
      ctx.strokeStyle = COLORS.espresso;
      ctx.lineWidth = 2;
      ctx.strokeRect(x - s2 / 2, y - s2 / 2, s2, s2);
    }
    ctx.restore();
  }

  const isPressed = activeClickProgress >= 0 && activeClickProgress < 0.28;
  const pressOffset = isPressed ? 3 : 0;

  ctx.save();
  ctx.translate(x + pressOffset, y + pressOffset);
  if (isPressed) {
    ctx.scale(0.88, 0.88);
  }

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 32);
  ctx.lineTo(8, 24);
  ctx.lineTo(15, 37);
  ctx.lineTo(20, 34);
  ctx.lineTo(13, 21);
  ctx.lineTo(24, 21);
  ctx.closePath();

  ctx.fillStyle = isPressed ? COLORS.burgundy : COLORS.white;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = COLORS.espresso;
  ctx.stroke();

  ctx.restore();
}

export function renderCommercialFrame(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  options: RenderOptions = { showCaptions: true }
) {
  const W = 1920;
  const H = 1080;
  const scene = getSceneAtTime(timeSec);
  const sceneElapsed = Math.max(0, timeSec - scene.startTime);
  const sceneDur = scene.endTime - scene.startTime;
  const p = clamp01(sceneElapsed / sceneDur);
  const isDarkFinale = scene.id === 'cta';

  ctx.fillStyle = isDarkFinale ? COLORS.espresso : COLORS.cream;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = isDarkFinale ? '#30201A' : COLORS.gridLine;
  ctx.lineWidth = 1;
  for (let gx = 120; gx < W; gx += 120) {
    ctx.beginPath();
    ctx.moveTo(gx + 0.5, 0);
    ctx.lineTo(gx + 0.5, H);
    ctx.stroke();
  }
  for (let gy = 120; gy < H; gy += 120) {
    ctx.beginPath();
    ctx.moveTo(0, gy + 0.5);
    ctx.lineTo(W, gy + 0.5);
    ctx.stroke();
  }

  // Top Broadcast Header Strip
  drawSharpBox(ctx, 0, 0, W, 74, COLORS.espresso);
  ctx.strokeStyle = COLORS.brownMid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 74.5);
  ctx.lineTo(W, 74.5);
  ctx.stroke();

  drawSharpBox(ctx, 64, 22, 12, 30, COLORS.burgundyBright);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '700 28px "Barlow Condensed", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('CHURNCE', 90, 38);

  ctx.fillStyle = '#C6B4A3';
  ctx.font = '500 18px "IBM Plex Mono", monospace';
  ctx.fillText('FOR DATA SCIENTISTS & BUSINESS ANALYSTS  ·  KES LIQUIDITY', 218, 38);

  const stageStr = `STAGE ${String(scene.index).padStart(2, '0')} / ${String(COMMERCIAL_SCENES.length).padStart(2, '0')}`;
  const timeStr = `${formatTimecode(timeSec)} / ${formatTimecode(COMMERCIAL_TOTAL_DURATION)}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 20px "IBM Plex Mono", monospace';
  ctx.fillText(timeStr, W - 64, 38);
  ctx.fillStyle = '#B8A696';
  ctx.fillText(stageStr, W - 290, 38);
  ctx.textAlign = 'left';

  const totalProgress = clamp01(timeSec / COMMERCIAL_TOTAL_DURATION);
  ctx.fillStyle = COLORS.burgundyBright;
  ctx.fillRect(0, 71, W * totalProgress, 4);

  if (!isDarkFinale) {
    const headAnim = easeOutExpo(clamp01(sceneElapsed / 0.5));
    const headOffsetY = (1 - headAnim) * 24;
    ctx.save();
    ctx.globalAlpha = headAnim;

    drawLabelTag(
      ctx,
      scene.subsystem.toUpperCase(),
      64,
      106 + headOffsetY,
      COLORS.burgundySoft,
      COLORS.burgundy,
      COLORS.burgundy
    );

    ctx.fillStyle = COLORS.espresso;
    ctx.font = '700 66px "Barlow Condensed", sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.broadcastHeadline, 64, 154 + headOffsetY);

    ctx.fillStyle = COLORS.brownMuted;
    ctx.font = '500 25px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(scene.broadcastSubhead, 64, 228 + headOffsetY);

    ctx.restore();
  }

  switch (scene.id) {
    case 'problem':
      renderProblemScene(ctx, sceneElapsed, p);
      break;
    case 'extension':
      renderExtensionScene(ctx, sceneElapsed, p);
      break;
    case 'review-gate':
      renderReviewGateScene(ctx, sceneElapsed, p);
      break;
    case 'rag-gemma':
      renderRagGemmaScene(ctx, sceneElapsed, p);
      break;
    case 'liquidity-engine':
      renderLiquidityEngineScene(ctx, sceneElapsed, p);
      break;
    case 'resolution':
      renderResolutionScene(ctx, sceneElapsed, p);
      break;
    case 'outcome':
      renderOutcomeScene(ctx, sceneElapsed, p);
      break;
    case 'cta':
      renderCtaScene(ctx, sceneElapsed, p);
      break;
  }

  if (options.showCaptions) {
    const capAnim = easeOutCubic(clamp01(sceneElapsed / 0.35));
    ctx.save();
    ctx.globalAlpha = capAnim;
    drawSharpBox(ctx, 64, 942, W - 128, 96, COLORS.espresso, COLORS.brownMid, 1);
    ctx.fillStyle = COLORS.burgundyBright;
    ctx.fillRect(64, 942, 8, 96);

    ctx.fillStyle = COLORS.cream;
    ctx.font = '500 26px "Plus Jakarta Sans", sans-serif';
    ctx.textBaseline = 'top';
    drawWrappedText(ctx, scene.voiceover, 98, 958, W - 210, 34);
    ctx.restore();
  }
}

/* ---------------- SCENE 1: PROBLEM STATEMENT ---------------- */
function renderProblemScene(ctx: CanvasRenderingContext2D, t: number, p: number) {
  const enter = easeOutExpo(clamp01(t / 0.55));
  const leftX = 64;
  const rightX = 984;
  const topY = 298;
  const boxW = 872;
  const boxH = 594;

  ctx.save();
  ctx.globalAlpha = enter;

  drawSharpBox(ctx, leftX, topY, boxW, boxH, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, leftX, topY, boxW, 54, COLORS.espresso, COLORS.espresso, 1);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText('CONVENTIONAL RESPONSE  /  SILOED MARKETING', leftX + 24, topY + 27);

  const emails = [
    { sub: 'SUBJECT: 20% OFF — COME BACK NOW', stat: 'IGNORED · FRICTION UNRESOLVED', delay: 0.4 },
    { sub: 'SUBJECT: WE MISS YOU — EXTRA 15% CODE', stat: 'KES MARGIN ERODED · SESSION STALLED', delay: 1.1 },
    { sub: 'SUBJECT: FINAL REMINDER — FLASH SALE', stat: 'UNSUBSCRIBED · ROOT CAUSE UNKNOWN', delay: 1.9 },
  ];
  emails.forEach((em, idx) => {
    const eAnim = easeOutCubic(clamp01((t - em.delay) / 0.45));
    const ey = topY + 86 + idx * 140;
    ctx.save();
    ctx.globalAlpha = enter * eAnim;
    drawSharpBox(ctx, leftX + 28, ey, boxW - 56, 112, COLORS.creamAlt, COLORS.border, 1);
    ctx.fillStyle = COLORS.amber;
    ctx.fillRect(leftX + 28, ey, 6, 112);
    ctx.fillStyle = COLORS.espresso;
    ctx.font = '600 21px "IBM Plex Mono", monospace';
    ctx.fillText(em.sub, leftX + 54, ey + 38);
    ctx.fillStyle = COLORS.burgundy;
    ctx.font = '600 17px "IBM Plex Mono", monospace';
    ctx.fillText(em.stat, leftX + 54, ey + 78);
    ctx.restore();
  });

  drawSharpBox(ctx, leftX + 28, topY + 520, boxW - 56, 48, COLORS.burgundySoft, COLORS.burgundy, 1);
  ctx.fillStyle = COLORS.burgundy;
  ctx.font = '600 17px "IBM Plex Mono", monospace';
  ctx.fillText('BLIND TO DATA SCIENTISTS & ANALYSTS · FRICTION PERSISTS', leftX + 46, topY + 544);

  // Right Panel: Actual Customer Failure (/checkout timeout) with 3 clicks at 1.2, 2.4, 3.6
  drawSharpBox(ctx, rightX, topY, boxW, boxH, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, rightX, topY, boxW, 54, COLORS.brownDark, COLORS.brownDark, 1);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.fillText('ACTUAL CUSTOMER JOURNEY  /  ROUTE: /checkout', rightX + 24, topY + 27);

  drawSharpBox(ctx, rightX + 36, topY + 86, boxW - 72, 234, COLORS.cream, COLORS.borderStrong, 1);
  ctx.fillStyle = COLORS.brownMuted;
  ctx.font = '600 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Order Total: KES 62,400  ·  Enterprise Analytics Plan', rightX + 64, topY + 128);

  const clickOffsets = [1.3, 2.5, 3.7];
  const isBtnHover = t >= 1.0 && t < 4.5;
  const isBtnPressed = clickOffsets.some((co) => t >= co && t <= co + 0.22);
  const shift = isBtnPressed ? 2 : 0;
  const btnX = rightX + 64;
  const btnY = topY + 174;
  const btnBg = isBtnPressed
    ? COLORS.brownDark
    : t >= 2.65
      ? COLORS.burgundy
      : isBtnHover
        ? COLORS.brownMid
        : COLORS.espresso;
  const btnStroke = isBtnHover && !isBtnPressed ? COLORS.burgundyBright : COLORS.espresso;

  drawSharpBox(ctx, btnX + shift, btnY + shift, 356, 66, btnBg, btnStroke, isBtnHover ? 3 : 2);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '700 21px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(t >= 2.65 ? 'TIMEOUT ERROR (4,800ms)' : 'COMPLETE CHECKOUT', btnX + 26 + shift, btnY + 33 + shift);

  const attempts = t < 1.3 ? 0 : t < 2.5 ? 1 : t < 3.7 ? 2 : 3;
  ctx.fillStyle = COLORS.burgundy;
  ctx.font = '600 20px "IBM Plex Mono", monospace';
  ctx.fillText(`ATTEMPTS: ${attempts} / 3  ·  COMPLETED: FALSE`, rightX + 446, topY + 207);

  const latency = Math.round(clamp01(p * 1.25) * 4800);
  drawSharpBox(ctx, rightX + 36, topY + 346, boxW - 72, 138, COLORS.creamAlt, COLORS.border, 1);
  ctx.fillStyle = COLORS.brownMuted;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText('POST /api/checkout  RESPONSE LATENCY', rightX + 64, topY + 382);
  ctx.fillStyle = latency > 2200 ? COLORS.burgundy : COLORS.amber;
  ctx.font = '700 38px "IBM Plex Mono", monospace';
  ctx.fillText(`${latency.toLocaleString()} ms`, rightX + 64, topY + 432);

  drawSharpBox(ctx, rightX + 320, topY + 412, boxW - 384, 28, COLORS.cream, COLORS.borderStrong, 1);
  ctx.fillStyle = latency > 2200 ? COLORS.burgundy : COLORS.amber;
  ctx.fillRect(rightX + 320, topY + 412, (boxW - 384) * clamp01(latency / 5000), 28);

  drawSharpBox(ctx, rightX + 36, topY + 520, boxW - 72, 48, COLORS.espresso, COLORS.espresso, 1);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText('CHURNCE THESIS: FIX THE FRICTION BEFORE RE-ENGAGING', rightX + 54, topY + 544);

  const curProgress = easeInOutCubic(clamp01(t / 1.05));
  const curX = lerp(rightX + 660, btnX + 240, curProgress);
  const curY = lerp(topY + 420, btnY + 40, curProgress);
  drawAnimatedCursor(ctx, curX, curY, t, clickOffsets);

  ctx.restore();
}

/* ---------------- SCENE 2: BROWSER EXTENSION & CHUNKING ---------------- */
function renderExtensionScene(ctx: CanvasRenderingContext2D, t: number, p: number) {
  const enter = easeOutExpo(clamp01(t / 0.5));
  const y = 298;
  const h = 594;

  ctx.save();
  ctx.globalAlpha = enter;

  drawSharpBox(ctx, 64, y, 540, h, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, 64, y, 540, 52, COLORS.espresso);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText('01. MANIFEST V3 EXTENSION', 88, y + 26);

  const rawEvents = [
    { id: 'evt_000181', msg: 'ROUTE -> /checkout', time: '10:15:24Z' },
    { id: 'evt_000182', msg: 'CLICK -> primary_action', time: '10:15:25Z' },
    { id: 'evt_000183', msg: 'RETRY -> primary_action', time: '10:15:27Z' },
    { id: 'evt_000184', msg: 'TIMEOUT -> 4800ms ERROR', time: '10:15:30Z', err: true },
  ];
  rawEvents.forEach((ev, i) => {
    const evAnim = easeOutCubic(clamp01((t - i * 0.48) / 0.42));
    const ey = y + 84 + i * 112;
    ctx.save();
    ctx.globalAlpha = enter * evAnim;
    drawSharpBox(
      ctx,
      88,
      ey,
      492,
      88,
      ev.err ? COLORS.burgundySoft : COLORS.creamAlt,
      ev.err ? COLORS.burgundy : COLORS.borderStrong,
      ev.err ? 2 : 1
    );
    ctx.fillStyle = ev.err ? COLORS.burgundy : COLORS.espresso;
    ctx.font = '600 19px "IBM Plex Mono", monospace';
    ctx.fillText(`${ev.id} · ${ev.msg}`, 108, ey + 30);
    ctx.fillStyle = COLORS.brownMuted;
    ctx.font = '400 16px "IBM Plex Mono", monospace';
    ctx.fillText(`session_042 · ${ev.time} · consent: authorized`, 108, ey + 62);
    ctx.restore();
  });

  const arrow1 = easeOutCubic(clamp01((t - 1.3) / 0.6));
  ctx.fillStyle = COLORS.burgundy;
  ctx.fillRect(604, y + 290, 76 * arrow1, 4);

  drawSharpBox(ctx, 680, y, 500, h, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, 680, y, 500, 52, COLORS.brownDark);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText('02. PRIVACY FILTER & NORMALIZER', 704, y + 26);

  const filters = [
    { field: 'password_input', status: 'BLOCKED AT SOURCE', color: COLORS.burgundy },
    { field: 'payment_card_pan', status: 'NEVER RECORDED', color: COLORS.burgundy },
    { field: 'customer_email', status: 'REDACTED -> [PII]', color: COLORS.amber },
    { field: 'page_route & latency', status: 'NORMALIZED -> OK', color: COLORS.espresso },
  ];
  filters.forEach((f, i) => {
    const fAnim = easeOutCubic(clamp01((t - 1.5 - i * 0.35) / 0.4));
    const fy = y + 88 + i * 114;
    ctx.save();
    ctx.globalAlpha = enter * fAnim;
    drawSharpBox(ctx, 704, fy, 452, 92, COLORS.creamAlt, COLORS.border, 1);
    ctx.fillStyle = COLORS.brownMuted;
    ctx.font = '500 18px "IBM Plex Mono", monospace';
    ctx.fillText(f.field, 724, fy + 28);
    ctx.fillStyle = f.color;
    ctx.font = '700 20px "IBM Plex Mono", monospace';
    ctx.fillText(f.status, 724, fy + 62);
    ctx.restore();
  });

  const arrow2 = easeOutCubic(clamp01((t - 2.6) / 0.6));
  ctx.fillStyle = COLORS.burgundy;
  ctx.fillRect(1180, y + 290, 76 * arrow2, 4);

  // Scene 2 local click at 4.3s (= global 11.8s), hover at 3.9s (= global 11.4s)
  const chunkAnim = easeOutExpo(clamp01((t - 2.9) / 0.65));
  const hoverAt = 3.9;
  const clickAt = 4.3;
  const isBtnHover = t >= hoverAt && t < clickAt;
  const inspected = t >= clickAt;
  const isBtnPressed = t >= clickAt && t <= clickAt + 0.22;
  const shift = isBtnPressed ? 2 : 0;

  ctx.save();
  ctx.globalAlpha = enter * chunkAnim;
  drawSharpBox(ctx, 1256, y, 600, h, COLORS.espresso, COLORS.burgundy, 2);
  drawSharpBox(ctx, 1256, y, 600, 52, COLORS.burgundy);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText('03. SEMANTIC CHUNK  chk_000087', 1280, y + 26);

  const lines = [
    '{',
    '  "chunk_id": "chk_000087",',
    '  "session_id": "session_042",',
    '  "journey_stage": "checkout",',
    '  "summary": "Repeated checkout failures",',
    '  "attempt_count": 3,',
    '  "observed_response_ms": 4800,',
    '  "workflow_completed": false,',
    '  "sensitivity_status": "filtered",',
    '  "review_status": "pending"',
    '}',
  ];
  ctx.font = '500 20px "IBM Plex Mono", monospace';
  lines.forEach((ln, idx) => {
    const isHighlight = ln.includes('4800') || ln.includes('filtered') || ln.includes('pending');
    ctx.fillStyle = isHighlight ? '#F3B3BF' : COLORS.cream;
    ctx.fillText(ln, 1286, y + 96 + idx * 39);
  });

  const inspectBtnY = y + 522;
  drawSharpBox(
    ctx,
    1286 + shift,
    inspectBtnY + shift,
    540,
    46,
    inspected ? COLORS.burgundy : isBtnHover ? COLORS.brownMid : COLORS.brownDark,
    isBtnHover ? '#F3B3BF' : COLORS.cream,
    isBtnHover ? 2 : 1
  );
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText(
    inspected ? `SENT TO TEN-SECOND REVIEW GATE · ${Math.round(p * 100)}%` : 'INSPECT & QUEUE CHUNK chk_000087',
    1306 + shift,
    inspectBtnY + 23 + shift
  );

  if (t > 2.7) {
    const moveP = easeInOutCubic(clamp01((t - 2.7) / 1.25));
    const cx = lerp(420, 1520, moveP);
    const cy = lerp(y + 420, inspectBtnY + 24, moveP);
    drawAnimatedCursor(ctx, cx, cy, t, [clickAt]);
  }
  ctx.restore();

  ctx.restore();
}

/* ---------------- SCENE 3: TEN-SECOND REVIEW GATE ---------------- */
function renderReviewGateScene(ctx: CanvasRenderingContext2D, t: number, p: number) {
  const enter = easeOutExpo(clamp01(t / 0.5));
  const y = 298;
  const h = 594;

  ctx.save();
  ctx.globalAlpha = enter;

  drawSharpBox(ctx, 64, y, 1792, h, COLORS.creamCard, COLORS.borderStrong, 2);
  drawSharpBox(ctx, 64, y, 1792, 60, COLORS.espresso);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 20px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText('ANALYST CHUNK LABORATORY  /  TEN-SECOND REVIEW BUFFER', 94, y + 30);

  // Scene 3 local click at 4.8s (= global 19.8s), hover at 4.4s (= global 19.4s)
  const hoverAt = 4.4;
  const approvedAt = 4.8;
  const isBtnHover = t >= hoverAt && t < approvedAt;
  const isApproved = t >= approvedAt;
  const isBtnPressed = t >= approvedAt && t <= approvedAt + 0.24;
  const timerValue = isApproved ? 2.8 : Math.max(2.8, 10.0 - t * 1.5);

  ctx.textAlign = 'right';
  ctx.fillStyle = isApproved ? '#F3B3BF' : COLORS.cream;
  ctx.font = '700 26px "IBM Plex Mono", monospace';
  ctx.fillText(
    isApproved ? 'ANALYST APPROVED AT T+07.2s' : `AUTO-VALIDATION IN  ${timerValue.toFixed(1)}s`,
    1826,
    y + 30
  );
  ctx.textAlign = 'left';

  drawSharpBox(ctx, 94, y + 84, 1732, 22, COLORS.creamAlt, COLORS.borderStrong, 1);
  const barRatio = isApproved ? 1 : clamp01(timerValue / 10.0);
  ctx.fillStyle = isApproved ? COLORS.burgundy : COLORS.amber;
  ctx.fillRect(94, y + 84, 1732 * barRatio, 22);

  drawSharpBox(ctx, 94, y + 132, 1040, 312, COLORS.cream, COLORS.borderStrong, 1);
  ctx.fillStyle = COLORS.brownMuted;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText('CHUNK ID: chk_000087   ·   VERSION: 1   ·   PII STATUS: FILTERED', 124, y + 166);

  ctx.fillStyle = COLORS.espresso;
  ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Summary: Repeated checkout interaction failures on /checkout', 124, y + 216);

  const steps = [
    '01. Primary checkout action attempted (10:15:25Z)',
    '02. API request timed out after 4,800 ms (10:15:27Z)',
    '03. Checkout retried twice — KES 62,400 cart abandoned',
  ];
  ctx.font = '500 20px "IBM Plex Mono", monospace';
  steps.forEach((st, i) => {
    ctx.fillStyle = i === 1 ? COLORS.burgundy : COLORS.brownDark;
    ctx.fillText(st, 124, y + 276 + i * 44);
  });

  drawSharpBox(ctx, 1164, y + 132, 662, 312, COLORS.creamAlt, COLORS.borderStrong, 1);
  ctx.fillStyle = COLORS.brownMuted;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText('ANALYST & DATA STEWARD CONTROLS', 1194, y + 166);

  const buttons = [
    { label: 'EDIT SUMMARY', bg: COLORS.creamCard, border: COLORS.borderStrong, fg: COLORS.espresso },
    { label: 'REDACT FIELD', bg: COLORS.creamCard, border: COLORS.borderStrong, fg: COLORS.espresso },
    { label: 'DISCARD CHUNK', bg: COLORS.burgundySoft, border: COLORS.burgundy, fg: COLORS.burgundy },
    {
      label: isApproved ? 'APPROVED FOR RAG' : 'APPROVE CHUNK',
      bg: isApproved ? COLORS.burgundy : isBtnHover ? COLORS.brownMid : COLORS.espresso,
      border: isBtnHover ? COLORS.burgundyBright : COLORS.espresso,
      fg: COLORS.cream,
      depress: isBtnPressed,
      hover: isBtnHover,
    },
  ];
  buttons.forEach((b, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const shift = b.depress ? 3 : 0;
    const bx = 1194 + col * 310 + shift;
    const by = y + 206 + row * 102 + shift;
    drawSharpBox(ctx, bx, by, 290, 78, b.bg, b.border, b.hover ? 3 : idx === 3 ? 2 : 1);
    ctx.fillStyle = b.fg;
    ctx.font = '700 19px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(b.label, bx + 145, by + 39);
    ctx.textAlign = 'left';
  });

  const states = ['CREATED', 'PENDING_REVIEW', 'APPROVED', 'VALIDATING', 'QUEUED', 'INDEXED'];
  const activeIdx = !isApproved ? 1 : p < 0.82 ? 3 : 5;
  states.forEach((st, idx) => {
    const sx = 94 + idx * 292;
    const sy = y + 476;
    const reached = idx <= activeIdx;
    const current = idx === activeIdx;
    drawSharpBox(
      ctx,
      sx,
      sy,
      272,
      74,
      current ? COLORS.burgundy : reached ? COLORS.espresso : COLORS.creamAlt,
      reached ? COLORS.espresso : COLORS.borderStrong,
      current ? 2 : 1
    );
    ctx.fillStyle = reached ? COLORS.cream : COLORS.brownMuted;
    ctx.font = '600 18px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(st, sx + 136, sy + 37);
    ctx.textAlign = 'left';
  });

  const targetX = 1194 + 310 + 165;
  const targetY = y + 206 + 102 + 42;
  const moveP = easeInOutCubic(clamp01((t - 1.6) / 2.75));
  const cx = lerp(1280, targetX, moveP);
  const cy = lerp(y + 240, targetY, moveP);
  drawAnimatedCursor(ctx, cx, cy, t, [approvedAt]);

  ctx.restore();
}

/* ---------------- SCENE 4: REAL-TIME RAG & GOOGLE GEMMA ---------------- */
function renderRagGemmaScene(ctx: CanvasRenderingContext2D, t: number, p: number) {
  const enter = easeOutExpo(clamp01(t / 0.5));
  const y = 298;
  const h = 594;

  ctx.save();
  ctx.globalAlpha = enter;

  drawSharpBox(ctx, 64, y, 520, h, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, 64, y, 520, 52, COLORS.espresso);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText('PGVECTOR KNOWLEDGE COLLECTIONS', 88, y + 26);

  const collections = [
    { name: 'A. Customer Journey Evidence', score: '0.96' },
    { name: 'B. Product Knowledge & Docs', score: '0.88' },
    { name: 'C. Engineering Error Logs', score: '0.94' },
    { name: 'D. Redacted Support Tickets', score: '0.85' },
    { name: 'E. Intervention Memory', score: '0.82' },
    { name: 'F. Business & Consent Policies', score: '0.91' },
  ];
  collections.forEach((c, i) => {
    const cy = y + 76 + i * 82;
    const cAnim = easeOutCubic(clamp01((t - i * 0.2) / 0.4));
    ctx.save();
    ctx.globalAlpha = enter * cAnim;
    drawSharpBox(ctx, 88, cy, 472, 66, COLORS.creamAlt, COLORS.border, 1);
    ctx.fillStyle = COLORS.espresso;
    ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(c.name, 108, cy + 33);
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.burgundy;
    ctx.font = '600 18px "IBM Plex Mono", monospace';
    ctx.fillText(`SIM ${c.score}`, 540, cy + 33);
    ctx.textAlign = 'left';
    ctx.restore();
  });

  drawSharpBox(ctx, 624, y, 480, h, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, 624, y, 480, 52, COLORS.brownDark);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText('NVIDIA EMBEDDINGS + RERANKING', 648, y + 26);

  const evidence = [
    { id: 'chk_000087', desc: '3 failed checkout clicks · 4800ms', rank: 0.96 },
    { id: 'log_000219', desc: 'POST /checkout gateway timeout', rank: 0.93 },
    { id: 'doc_pay_04', desc: 'Checkout SLA max 1,200ms threshold', rank: 0.87 },
    { id: 'mem_000018', desc: 'Prior fix: +29% checkout recovery', rank: 0.81 },
  ];
  evidence.forEach((ev, i) => {
    const eAnim = easeOutCubic(clamp01((t - 1.0 - i * 0.32) / 0.45));
    const ey = y + 84 + i * 116;
    ctx.save();
    ctx.globalAlpha = enter * eAnim;
    drawSharpBox(ctx, 648, ey, 432, 96, COLORS.cream, COLORS.burgundy, 1);
    ctx.fillStyle = COLORS.burgundy;
    ctx.font = '600 18px "IBM Plex Mono", monospace';
    ctx.fillText(`${ev.id}  ·  RERANK ${ev.rank.toFixed(2)}`, 668, ey + 30);
    ctx.fillStyle = COLORS.espresso;
    ctx.font = '500 19px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(ev.desc, 668, ey + 64);
    ctx.restore();
  });

  // Scene 4 local click at 4.3s (= global 26.8s), hover at 3.7s (= global 26.2s)
  const gemAnim = easeOutExpo(clamp01((t - 1.8) / 0.65));
  const hoverAt = 3.7;
  const clickAt = 4.3;
  const isRowHover = t >= hoverAt && t < clickAt;
  const clicked = t >= clickAt;
  const pressed = t >= clickAt && t <= clickAt + 0.22;

  ctx.save();
  ctx.globalAlpha = enter * gemAnim;
  drawSharpBox(ctx, 1144, y, 712, h, COLORS.espresso, COLORS.burgundy, 2);
  drawSharpBox(ctx, 1144, y, 712, 52, COLORS.burgundy);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText('GOOGLE GEMMA  /  DATA SCIENCE DIAGNOSTIC OUTPUT', 1170, y + 26);

  const diagRows = [
    { k: 'LIFECYCLE STAGE', v: 'CONVERSION (Checkout Friction)', c: COLORS.cream },
    { k: 'OBSERVED FACTS', v: '3 attempts recorded · 2 server timeouts', c: COLORS.cream },
    { k: 'ROOT-CAUSE HYPOTHESIS', v: 'Gateway timeout blocking completion (0.84)', c: '#FCD34D', highlight: true },
    { k: 'NEXT-BEST ACTION', v: 'ENGINEERING INVESTIGATION · HIGH PRIORITY', c: COLORS.cream },
    { k: 'CUSTOMER EMAIL ELIGIBLE', v: 'FALSE — HALT PROMOS UNTIL FIXED', c: '#F3B3BF' },
  ];
  diagRows.forEach((row, i) => {
    const ry = y + 82 + i * 94;
    const isH = row.highlight && clicked;
    const isHov = row.highlight && isRowHover;
    const sh = row.highlight && pressed ? 2 : 0;
    drawSharpBox(
      ctx,
      1170 + sh,
      ry + sh,
      660,
      78,
      isH ? COLORS.burgundy : isHov ? COLORS.brownMid : COLORS.brownDark,
      isH ? COLORS.cream : isHov ? '#FCD34D' : COLORS.brownMid,
      isH || isHov ? 2 : 1
    );
    ctx.fillStyle = '#B8A696';
    ctx.font = '600 15px "IBM Plex Mono", monospace';
    ctx.fillText(row.k, 1192 + sh, ry + 24 + sh);
    ctx.fillStyle = row.c;
    ctx.font = '600 21px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(row.v, 1192 + sh, ry + 54 + sh);
  });

  ctx.fillStyle = COLORS.burgundyBright;
  ctx.fillRect(1170, y + 562, 660 * clamp01(p * 1.2), 6);

  if (t > 2.2) {
    const moveP = easeInOutCubic(clamp01((t - 2.2) / 1.5));
    const cx = lerp(860, 1480, moveP);
    const cy = lerp(y + 220, y + 82 + 2 * 94 + 44, moveP);
    drawAnimatedCursor(ctx, cx, cy, t, [clickAt]);
  }
  ctx.restore();

  ctx.restore();
}

/* ---------------- SCENE 5: THE LIQUIDITY ENGINE (KES) ---------------- */
function renderLiquidityEngineScene(ctx: CanvasRenderingContext2D, t: number, p: number) {
  const enter = easeOutExpo(clamp01(t / 0.5));
  const y = 298;
  const h = 594;

  ctx.save();
  ctx.globalAlpha = enter;

  const colW = 576;
  const gap = 32;
  const x1 = 64;
  const x2 = x1 + colW + gap;
  const x3 = x2 + colW + gap;

  // Column 1: Trapped Checkout Liquidity in KES
  const trappedVal = Math.round(18600000 * easeOutCubic(clamp01(t / 2.2)));
  drawSharpBox(ctx, x1, y, colW, h, COLORS.creamCard, COLORS.amber, 2);
  drawSharpBox(ctx, x1, y, colW, 56, COLORS.espresso);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText('01. TRAPPED CHECKOUT LIQUIDITY', x1 + 24, y + 28);

  ctx.fillStyle = COLORS.brownMuted;
  ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('At-risk KES cart value locked in failed sessions', x1 + 28, y + 104);

  ctx.fillStyle = COLORS.espresso;
  ctx.font = '700 54px "IBM Plex Mono", monospace';
  ctx.fillText(`KES ${trappedVal.toLocaleString()}`, x1 + 28, y + 176);

  const pools = [
    { label: 'Enterprise Checkout Timeouts', amt: 'KES 11,620,000', ratio: 0.63 },
    { label: 'Payment Retry Failures', amt: 'KES 4,700,000', ratio: 0.25 },
    { label: 'Onboarding Plan Drop-offs', amt: 'KES 2,280,000', ratio: 0.12 },
  ];
  pools.forEach((pl, i) => {
    const py = y + 266 + i * 96;
    drawSharpBox(ctx, x1 + 28, py, colW - 56, 76, COLORS.creamAlt, COLORS.border, 1);
    ctx.fillStyle = COLORS.espresso;
    ctx.font = '600 17px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(pl.label, x1 + 44, py + 24);
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.amber;
    ctx.font = '700 17px "IBM Plex Mono", monospace';
    ctx.fillText(pl.amt, x1 + colW - 44, py + 24);
    ctx.textAlign = 'left';

    drawSharpBox(ctx, x1 + 44, py + 46, colW - 88, 12, COLORS.cream);
    ctx.fillStyle = COLORS.amber;
    ctx.fillRect(x1 + 44, py + 46, (colW - 88) * pl.ratio * easeOutCubic(clamp01((t - 0.8) / 1.4)), 12);
  });

  // Column 2: Promo & Ad Liquidity Guard in KES
  const savedVal = Math.round(2418000 * easeOutCubic(clamp01((t - 1.0) / 1.6)));
  drawSharpBox(ctx, x2, y, colW, h, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, x2, y, colW, 56, COLORS.brownDark);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.fillText('02. PROMO & AD LIQUIDITY GUARD', x2 + 24, y + 28);

  ctx.fillStyle = COLORS.brownMuted;
  ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Wasted discount spend automatically suppressed', x2 + 28, y + 104);

  ctx.fillStyle = COLORS.burgundy;
  ctx.font = '700 54px "IBM Plex Mono", monospace';
  ctx.fillText(`+KES ${savedVal.toLocaleString()}`, x2 + 28, y + 176);

  const rules = [
    { rule: 'SUPPRESS 20% WIN-BACK COUPONS', state: 'ENFORCED' },
    { rule: 'PAUSE PAID RETARGETING ON /checkout', state: 'ENFORCED' },
    { rule: 'PROTECT CONTRIBUTION MARGIN', state: '+14.2% PRESERVED' },
  ];
  rules.forEach((r, i) => {
    const ry = y + 266 + i * 96;
    drawSharpBox(ctx, x2 + 28, ry, colW - 56, 76, COLORS.creamAlt, COLORS.borderStrong, 1);
    ctx.fillStyle = COLORS.espresso;
    ctx.font = '600 18px "IBM Plex Mono", monospace';
    ctx.fillText(r.rule, x2 + 46, ry + 26);
    ctx.fillStyle = COLORS.burgundy;
    ctx.font = '600 17px "IBM Plex Mono", monospace';
    ctx.fillText(`POLICY STATUS: ${r.state}`, x2 + 46, ry + 54);
  });

  // Column 3: Recovery Liquidity Reserve + Mouse Click at 4.5s (= global 35.0s), hover at 3.9s (= global 34.4s)
  const hoverAt = 3.9;
  const clickAt = 4.5;
  const isBtnHover = t >= hoverAt && t < clickAt;
  const isArmed = t >= clickAt;
  const pressed = t >= clickAt && t <= clickAt + 0.22;
  const shift = pressed ? 3 : 0;

  drawSharpBox(ctx, x3, y, colW, h, COLORS.espresso, COLORS.burgundy, 2);
  drawSharpBox(ctx, x3, y, colW, 56, COLORS.burgundy);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.fillText('03. RECOVERY LIQUIDITY RESERVE', x3 + 24, y + 28);

  ctx.fillStyle = '#C6B4A3';
  ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('KES capital held in escrow until release verified', x3 + 28, y + 104);

  const btnX = x3 + 28 + shift;
  const btnY = y + 148 + shift;
  drawSharpBox(
    ctx,
    btnX,
    btnY,
    colW - 56,
    92,
    isArmed ? COLORS.burgundy : isBtnHover ? COLORS.brownMid : COLORS.brownDark,
    isBtnHover ? '#F3B3BF' : COLORS.cream,
    isBtnHover ? 3 : 2
  );
  ctx.fillStyle = '#F3B3BF';
  ctx.font = '600 16px "IBM Plex Mono", monospace';
  ctx.fillText('ESCROW RELEASE TRIGGER  ·  KES 2,232,000', btnX + 20, btnY + 28);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '700 22px "IBM Plex Mono", monospace';
  ctx.fillText(
    isArmed ? 'ARMED · AWAITING RESOLUTION' : 'CLICK TO ARM ESCROW RESERVE',
    btnX + 20,
    btnY + 64
  );

  const alloc = [
    '• Instant Payment Retry Routing: Ready',
    '• Analyst Margin-Protected Recovery Queue',
    '• Real-Time KES Liquidity Attribution Ledger',
  ];
  ctx.fillStyle = COLORS.cream;
  ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
  alloc.forEach((a, i) => {
    ctx.fillText(a, x3 + 32, y + 294 + i * 52);
  });

  const escAnim = easeOutCubic(clamp01((t - 2.0) / 1.9));
  drawSharpBox(ctx, x3 + 28, y + 486, colW - 56, 54, COLORS.brownDark, COLORS.brownMid, 1);
  ctx.fillStyle = COLORS.burgundy;
  ctx.fillRect(x3 + 28, y + 486, (colW - 56) * escAnim, 54);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.fillText('LIQUIDITY ENGINE: KES CAPITAL SYNCHRONIZED', x3 + 48, y + 513);

  if (t > 2.2) {
    const moveP = easeInOutCubic(clamp01((t - 2.2) / 1.7));
    const cx = lerp(x2 + 280, x3 + 280, moveP);
    const cy = lerp(y + 380, y + 196, moveP);
    drawAnimatedCursor(ctx, cx, cy, t, [clickAt]);
  }

  ctx.restore();
}

/* ---------------- SCENE 6: RESOLUTION-TO-REENGAGEMENT ---------------- */
function renderResolutionScene(ctx: CanvasRenderingContext2D, t: number, p: number) {
  const enter = easeOutExpo(clamp01(t / 0.5));
  const y = 298;
  const h = 594;

  ctx.save();
  ctx.globalAlpha = enter;

  drawSharpBox(ctx, 64, y, 860, h, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, 64, y, 860, 56, COLORS.espresso);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText('RESOLUTION VERIFICATION  /  res_000031', 92, y + 28);

  const checks = [
    { label: 'Approved Engineering Fix Deployed', ref: 'release_000014', delay: 0.4 },
    { label: 'Automated Regression Suite Passed', ref: 'test_run_000029', delay: 1.0 },
    { label: 'Checkout Latency Telemetry Restored', ref: '4,800 ms -> 180 ms', delay: 1.65 },
    { label: 'Consent & Suppression Policy Cleared', ref: 'email_eligible: true', delay: 2.3 },
  ];
  checks.forEach((ck, i) => {
    const cAnim = easeOutCubic(clamp01((t - ck.delay) / 0.45));
    const cy = y + 88 + i * 116;
    ctx.save();
    ctx.globalAlpha = enter * cAnim;
    drawSharpBox(ctx, 92, cy, 804, 92, COLORS.creamAlt, COLORS.borderStrong, 1);
    drawSharpBox(ctx, 114, cy + 24, 102, 44, COLORS.espresso);
    ctx.fillStyle = COLORS.cream;
    ctx.font = '700 16px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('VERIFIED', 165, cy + 46);
    ctx.textAlign = 'left';

    ctx.fillStyle = COLORS.espresso;
    ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(ck.label, 238, cy + 32);
    ctx.fillStyle = COLORS.burgundy;
    ctx.font = '600 18px "IBM Plex Mono", monospace';
    ctx.fillText(ck.ref, 238, cy + 66);
    ctx.restore();
  });

  // Scene 6 local click at 4.6s (= global 44.6s), hover at 4.1s (= global 44.1s)
  const mailAnim = easeOutExpo(clamp01((t - 2.0) / 0.65));
  const hoverAt = 4.1;
  const clickAt = 4.6;
  const isBtnHover = t >= hoverAt && t < clickAt;
  const approved = t >= clickAt;
  const pressed = t >= clickAt && t <= clickAt + 0.22;
  const shift = pressed ? 3 : 0;

  ctx.save();
  ctx.globalAlpha = enter * mailAnim;
  drawSharpBox(ctx, 964, y, 892, h, COLORS.espresso, COLORS.burgundy, 2);
  drawSharpBox(ctx, 964, y, 892, 56, COLORS.burgundy);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.fillText(
    approved ? 'RE-ENGAGEMENT DRAFT  /  APPROVED & DISPATCHED' : 'RE-ENGAGEMENT DRAFT  /  AWAITING APPROVAL',
    994,
    y + 28
  );

  drawSharpBox(ctx, 994, y + 88, 832, 376, COLORS.creamCard, COLORS.borderStrong, 1);
  ctx.fillStyle = COLORS.brownMuted;
  ctx.font = '600 17px "IBM Plex Mono", monospace';
  ctx.fillText('SUBJECT:', 1026, y + 128);
  ctx.fillStyle = COLORS.espresso;
  ctx.font = '700 26px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Your next checkout could be easier', 1134, y + 128);

  ctx.strokeStyle = COLORS.border;
  ctx.beginPath();
  ctx.moveTo(1026, y + 162);
  ctx.lineTo(1794, y + 162);
  ctx.stroke();

  ctx.fillStyle = COLORS.brownDark;
  ctx.font = '400 24px "Plus Jakarta Sans", sans-serif';
  ctx.textBaseline = 'top';
  drawWrappedText(
    ctx,
    "We're always working to make your experience smoother. When you're ready, come back and pick up right where you left off—your order is waiting.",
    1026,
    y + 190,
    760,
    38
  );

  const ctaX = 1026 + shift;
  const ctaY = y + 364 + shift;
  drawSharpBox(
    ctx,
    ctaX,
    ctaY,
    316,
    62,
    approved ? COLORS.burgundy : isBtnHover ? COLORS.brownMid : COLORS.espresso,
    isBtnHover ? COLORS.burgundyBright : COLORS.espresso,
    isBtnHover ? 3 : 1
  );
  ctx.fillStyle = COLORS.cream;
  ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(approved ? 'DISPATCHED TO ELIGIBLE USERS' : 'APPROVE & SEND OUTREACH', ctaX + 22, ctaY + 31);

  drawSharpBox(ctx, 994, y + 492, 832, 64, COLORS.brownDark, COLORS.brownMid, 1);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText(
    `POLICY CHECK PASSED · ZERO INTERNAL ERROR DISCLOSURE · ${Math.round(p * 100)}%`,
    1018,
    y + 524
  );

  if (t > 2.7) {
    const moveP = easeInOutCubic(clamp01((t - 2.7) / 1.4));
    const cx = lerp(1520, 1184, moveP);
    const cy = lerp(y + 180, y + 395, moveP);
    drawAnimatedCursor(ctx, cx, cy, t, [clickAt]);
  }
  ctx.restore();

  ctx.restore();
}

/* ---------------- SCENE 7: OUTCOME & LIQUIDITY UNLOCK (KES) ---------------- */
function renderOutcomeScene(ctx: CanvasRenderingContext2D, t: number, p: number) {
  const enter = easeOutExpo(clamp01(t / 0.5));
  const y = 298;

  ctx.save();
  ctx.globalAlpha = enter;

  // Scene 7 local click at 2.4s (= global 49.9s), hover at 1.9s (= global 49.4s)
  const hoverAt = 1.9;
  const clickAt = 2.4;
  const isNodeHover = t >= hoverAt && t < clickAt;
  const clicked = t >= clickAt;
  const kpiW = 576;
  const kpiGap = 32;
  const recovered = Math.round(15419400 * easeOutCubic(clamp01(t / 2.4)));
  const kpis = [
    {
      label: 'RECOVERED LIQUIDITY UNLOCKED',
      val: `KES ${recovered.toLocaleString()}`,
      sub: '82.9% of trapped checkout value recovered',
      dark: true,
    },
    {
      label: 'CHECKOUT COMPLETION LIFT',
      val: '+31.4%',
      sub: 'Measured vs. randomized holdout cohort',
      dark: false,
    },
    {
      label: 'POST-FIX RESPONSE TIME',
      val: '180 ms',
      sub: 'Down from 4,800 ms · Zero retry failures',
      dark: false,
    },
  ];
  kpis.forEach((k, i) => {
    const kx = 64 + i * (kpiW + kpiGap);
    drawSharpBox(
      ctx,
      kx,
      y,
      kpiW,
      244,
      k.dark ? COLORS.espresso : COLORS.creamCard,
      k.dark ? COLORS.burgundy : COLORS.borderStrong,
      k.dark ? 2 : 1
    );
    ctx.fillStyle = k.dark ? '#F3B3BF' : COLORS.brownMuted;
    ctx.font = '600 18px "IBM Plex Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(k.label, kx + 28, y + 42);

    ctx.fillStyle = k.dark ? COLORS.cream : COLORS.burgundy;
    ctx.font = i === 0 ? '700 50px "IBM Plex Mono", monospace' : '700 74px "IBM Plex Mono", monospace';
    ctx.fillText(k.val, kx + 28, y + 124);

    ctx.fillStyle = k.dark ? '#C6B4A3' : COLORS.brownDark;
    ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(k.sub, kx + 28, y + 200);
  });

  drawSharpBox(ctx, 64, y + 276, 1792, 318, COLORS.creamCard, COLORS.borderStrong, 1);
  drawSharpBox(ctx, 64, y + 276, 1792, 52, COLORS.espresso);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 19px "IBM Plex Mono", monospace';
  ctx.fillText('CLOSED-LOOP INTERVENTION MEMORY  /  DATA SCIENCE HOLDOUT ATTRIBUTION', 92, y + 302);

  const loopNodes = [
    '01. FRICTION CAPTURED',
    '02. 10s REVIEW GATE',
    '03. GEMMA DIAGNOSIS',
    '04. KES LIQUIDITY ESCROW',
    '05. VERIFIED OUTREACH',
    '06. OUTCOME INDEXED',
  ];
  const nodeW = 272;
  const nodeGap = 20;
  loopNodes.forEach((lbl, idx) => {
    const nAnim = easeOutCubic(clamp01((t - idx * 0.28) / 0.4));
    const nx = 92 + idx * (nodeW + nodeGap);
    const ny = y + 364;
    const isHighlight = idx === 3 || (idx === 5 && clicked);
    const isHov = idx === 5 && isNodeHover;
    ctx.save();
    ctx.globalAlpha = enter * nAnim;
    drawSharpBox(
      ctx,
      nx,
      ny,
      nodeW,
      110,
      isHighlight ? COLORS.burgundy : isHov ? COLORS.brownDark : COLORS.creamAlt,
      isHighlight ? COLORS.espresso : isHov ? COLORS.burgundyBright : COLORS.borderStrong,
      isHighlight || isHov ? 2 : 1
    );
    ctx.fillStyle = isHighlight || isHov ? '#F3B3BF' : COLORS.burgundy;
    ctx.font = '600 16px "IBM Plex Mono", monospace';
    ctx.fillText(lbl.slice(0, 3), nx + 20, ny + 32);
    ctx.fillStyle = isHighlight || isHov ? COLORS.cream : COLORS.espresso;
    ctx.font = '700 20px "Barlow Condensed", sans-serif';
    ctx.fillText(lbl.slice(4), nx + 20, ny + 72);
    ctx.restore();
  });

  const loopProgress = easeOutCubic(clamp01(p * 1.15));
  drawSharpBox(ctx, 92, y + 512, 1734, 44, COLORS.creamAlt, COLORS.espresso, 1);
  ctx.fillStyle = COLORS.espresso;
  ctx.fillRect(92, y + 512, 1734 * loopProgress, 44);
  ctx.fillStyle = COLORS.cream;
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.fillText(
    'FUTURE RAG RETRIEVAL UPDATED  ·  EVERY VERIFIED RESOLUTION ACCELERATES NEXT DIAGNOSIS',
    116,
    y + 534
  );

  if (t > 0.7) {
    const moveP = easeInOutCubic(clamp01((t - 0.7) / 1.2));
    const cx = lerp(350, 92 + 5 * (nodeW + nodeGap) + 140, moveP);
    const cy = lerp(y + 130, y + 364 + 58, moveP);
    drawAnimatedCursor(ctx, cx, cy, t, [clickAt]);
  }

  ctx.restore();
}

/* ---------------- SCENE 8: BRAND LOCKUP & CTA ---------------- */
function renderCtaScene(ctx: CanvasRenderingContext2D, t: number, _p: number) {
  const enter = easeOutExpo(clamp01(t / 0.65));
  const lineW = easeOutExpo(clamp01(t / 0.75)) * 1792;

  ctx.save();
  ctx.globalAlpha = enter;

  ctx.fillStyle = COLORS.burgundyBright;
  ctx.fillRect(64, 210, lineW, 8);

  ctx.fillStyle = COLORS.cream;
  ctx.font = '700 184px "Barlow Condensed", sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText('CHURNCE', 64, 252);

  ctx.fillStyle = '#D5C7B2';
  ctx.font = '600 22px "IBM Plex Mono", monospace';
  ctx.fillText('BUILT FOR DATA SCIENTISTS & BUSINESS ANALYSTS', 64, 446);

  ctx.fillStyle = '#F3B3BF';
  ctx.font = '600 42px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(
    'Understand the friction. Improve the experience. Bring customers back.',
    64,
    494
  );

  const pillars = [
    { title: 'OBSERVATION & 10s GATE', desc: 'Authorized Manifest V3 capture with analyst-controlled chunk review' },
    { title: 'NVIDIA RAG + GEMMA AI', desc: 'Causal root-cause diagnosis & holdout rigor for data science teams' },
    { title: 'KES LIQUIDITY ENGINE', desc: 'Suppresses wasted promo spend & unlocks trapped KES checkout revenue' },
    { title: 'VERIFIED RE-ENGAGEMENT', desc: 'Benefit-focused customer return triggered strictly by telemetry proof' },
  ];
  const pw = 424;
  const pgap = 32;
  pillars.forEach((pl, i) => {
    const pAnim = easeOutCubic(clamp01((t - 0.45 - i * 0.22) / 0.45));
    const px = 64 + i * (pw + pgap);
    ctx.save();
    ctx.globalAlpha = enter * pAnim;
    drawSharpBox(ctx, px, 626, pw, 204, COLORS.brownDark, COLORS.brownMid, 1);
    ctx.fillStyle = COLORS.burgundyBright;
    ctx.fillRect(px, 626, pw, 5);
    ctx.fillStyle = COLORS.cream;
    ctx.font = '700 26px "Barlow Condensed", sans-serif';
    ctx.fillText(pl.title, px + 24, 662);
    ctx.fillStyle = '#D5C7B2';
    ctx.font = '400 20px "Plus Jakarta Sans", sans-serif';
    drawWrappedText(ctx, pl.desc, px + 24, 708, pw - 48, 30);
    ctx.restore();
  });

  ctx.restore();
}
