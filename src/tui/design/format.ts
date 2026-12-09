import { KST_OFFSET_MS } from '../../core/clock.js';
import {
  displayWidth,
  sanitizeDisplayText,
  sliceByWidth,
  splitGraphemes,
} from './tokens.js';

const KOREAN_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export function toKstDate(iso: string): Date | null {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  return new Date(ms + KST_OFFSET_MS);
}

/** Format ISO timestamp as `MM-DD HH:MM` in KST. */
export function formatKstShort(iso: string): string {
  const kst = toKstDate(iso);
  if (!kst) return iso;
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const min = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

/** Format ISO timestamp as `HH:MM` in KST. */
export function formatKstHm(iso: string): string {
  const kst = toKstDate(iso);
  if (!kst) return iso;
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const min = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

/** Format ISO timestamp as `YYYY-MM-DD` in KST. */
export function formatKstDate(iso: string): string {
  const kst = toKstDate(iso);
  if (!kst) return iso.slice(0, 10);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Format ISO timestamp as `YYYY-MM-DD (요일)` for chat date dividers. */
export function formatKstDateHeader(iso: string): string {
  const kst = toKstDate(iso);
  if (!kst) return iso.slice(0, 10);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  const day = KOREAN_WEEKDAYS[kst.getUTCDay()] ?? '';
  return `${yyyy}-${mm}-${dd} (${day})`;
}

/** Format ISO timestamp as compact KST date or relative time when recent. */
export function formatRelativeKst(iso: string, nowMs = Date.now()): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return iso;
  const diffSec = Math.floor((nowMs - ms) / 1000);
  if (diffSec >= 0 && diffSec < 60) return '방금 전';
  if (diffSec >= 60 && diffSec < 3600) return `${Math.floor(diffSec / 60)}분 전`;
  if (diffSec >= 3600 && diffSec < 86400) return `${Math.floor(diffSec / 3600)}시간 전`;
  return formatKstShort(iso);
}

/** Format deadline ISO or YYYY-MM-DD as KST D-day badge (e.g. `D-3`, `D-Day`, `마감`). */
export function formatDdayKst(deadlineRaw: string, nowMs = Date.now()): {
  label: string;
  tone: 'warning' | 'error' | 'muted' | 'success';
} {
  const targetKst = /^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw)
    ? new Date(`${deadlineRaw}T23:59:59+09:00`).getTime()
    : new Date(deadlineRaw).getTime();
  if (Number.isNaN(targetKst)) {
    return { label: deadlineRaw, tone: 'muted' };
  }
  const nowKst = new Date(nowMs + KST_OFFSET_MS);
  const todayUtc = Date.UTC(nowKst.getUTCFullYear(), nowKst.getUTCMonth(), nowKst.getUTCDate());
  const dKst = new Date(targetKst + KST_OFFSET_MS);
  const targetUtc = Date.UTC(dKst.getUTCFullYear(), dKst.getUTCMonth(), dKst.getUTCDate());
  const diffDays = Math.round((targetUtc - todayUtc) / 86_400_000);

  if (diffDays < 0) return { label: '마감', tone: 'muted' };
  if (diffDays === 0) return { label: 'D-Day', tone: 'error' };
  if (diffDays <= 3) return { label: `D-${diffDays}`, tone: 'warning' };
  return { label: `D-${diffDays}`, tone: 'success' };
}

/** Wrap text on grapheme boundaries to fit `maxWidth` terminal columns. */
export function wrapLinesByWidth(raw: string, maxWidth: number): string[] {
  const safe = sanitizeDisplayText(raw);
  const budget = Math.max(4, maxWidth);
  const out: string[] = [];
  for (const paragraph of safe.replace(/\r\n?/g, '\n').split('\n')) {
    if (!paragraph) {
      out.push('');
      continue;
    }
    let line = '';
    let used = 0;
    for (const seg of splitGraphemes(paragraph)) {
      const w = displayWidth(seg);
      if (used + w > budget && line) {
        out.push(line);
        line = seg;
        used = w;
      } else {
        line += seg;
        used += w;
      }
    }
    out.push(line);
  }
  return out.length > 0 ? out : [''];
}

/** Keep the trailing tail of a single-line string within `maxWidth` terminal columns. */
export function tailByWidth(raw: string, maxWidth: number): string {
  const safe = sanitizeDisplayText(raw);
  if (maxWidth <= 0) return '';
  if (displayWidth(safe) <= maxWidth) return safe;
  if (maxWidth === 1) return '…';
  const budget = maxWidth - 1;
  const segments = splitGraphemes(safe);
  let used = 0;
  let keptCount = 0;
  for (let i = segments.length - 1; i >= 0; i--) {
    const w = displayWidth(segments[i]!);
    if (used + w > budget) break;
    used += w;
    keptCount++;
  }
  const droppedWidth = segments
    .slice(0, segments.length - keptCount)
    .reduce((sum, seg) => sum + displayWidth(seg), 0);
  return `…${sliceByWidth(safe, droppedWidth, budget)}`;
}
