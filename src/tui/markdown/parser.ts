import {
  displayWidth,
  GLYPHS,
  padByWidth,
  sanitizeDisplayText,
  splitGraphemes,
  truncateByWidth,
} from '../design/tokens.js';

export type InlineSpanKind = 'text' | 'bold' | 'italic' | 'strike' | 'code' | 'link' | 'badge';

export interface InlineSpan {
  kind: InlineSpanKind;
  text: string;
}

export type RenderedMarkdownLine =
  | { kind: 'h1'; text: string }
  | { kind: 'h2'; text: string }
  | { kind: 'h3'; text: string }
  | { kind: 'hr'; text: string }
  | { kind: 'spacer' }
  | { kind: 'spans'; spans: readonly InlineSpan[]; prefix?: string; prefixTone?: 'accent' | 'success' | 'muted' | 'quote' }
  | { kind: 'code-header'; lang: string; lineCount: number }
  | { kind: 'code-line'; text: string }
  | { kind: 'table-border'; text: string }
  | { kind: 'table-row'; cells: readonly string[]; colWidths: readonly number[]; header?: boolean; noColor?: boolean }
  | { kind: 'raw'; text: string };

const INLINE_PATTERN =
  /!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*/g;

function cleanHtmlArtifacts(line: string): string {
  // Convert <img ... alt="foo" ...> into markdown-like badge text before stripping remaining tags
  let out = line.replace(/<img\b[^>]*>/gi, tag => {
    const altMatch = /\balt\s*=\s*["']([^"']*)["']/i.exec(tag);
    const alt = altMatch?.[1]?.trim();
    return alt ? `![${alt}](img)` : '';
  });
  out = out.replace(/<br\s*\/?>/gi, ' ');
  out = out.replace(/<\/?(?:p|div|span|a|h[1-6]|center|picture|source|details|summary|strong|em|b|i|code|pre|kbd|sub|sup)\b[^>]*>/gi, '');
  return out;
}

export function parseInlineSpans(raw: string, depth = 0): InlineSpan[] {
  const safe = sanitizeDisplayText(cleanHtmlArtifacts(raw));
  if (!safe) return [];

  const spans: InlineSpan[] = [];
  let lastIndex = 0;
  // Fresh per-call RegExp instance so recursive calls never clobber outer lastIndex (prevents OOM infinite loop)
  const pattern = new RegExp(INLINE_PATTERN.source, 'g');
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(safe)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ kind: 'text', text: safe.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined || match[2] !== undefined) {
      const alt = (match[1] ?? '').trim() || 'image';
      spans.push({ kind: 'badge', text: `[IMG: ${alt}]` });
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const label = match[3].trim();
      const url = match[4].trim();
      // For nested badge links like [![CI](img)](url), keep just the label
      if (depth < 4 && (label.startsWith('![') || label.startsWith('[IMG:'))) {
        spans.push(...parseInlineSpans(label, depth + 1));
      } else {
        spans.push({ kind: 'link', text: label || url });
      }
    } else if (match[5] !== undefined) {
      spans.push({ kind: 'code', text: match[5] });
    } else if (match[6] !== undefined || match[7] !== undefined) {
      spans.push({ kind: 'bold', text: match[6] ?? match[7] ?? '' });
    } else if (match[8] !== undefined) {
      spans.push({ kind: 'strike', text: match[8] });
    } else if (match[9] !== undefined) {
      spans.push({ kind: 'italic', text: match[9] });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < safe.length) {
    spans.push({ kind: 'text', text: safe.slice(lastIndex) });
  }

  return spans.filter(s => s.text.length > 0);
}

function wrapSpansToWidth(spans: readonly InlineSpan[], maxWidth: number): InlineSpan[][] {
  const budget = Math.max(8, maxWidth);
  if (spans.length === 0) return [[]];

  const lines: InlineSpan[][] = [];
  let currentLine: InlineSpan[] = [];
  let currentWidth = 0;

  const pushSpanPiece = (kind: InlineSpanKind, piece: string) => {
    if (!piece) return;
    const prev = currentLine[currentLine.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += piece;
    } else {
      currentLine.push({ kind, text: piece });
    }
  };

  const flushLine = () => {
    if (currentLine.length > 0) {
      lines.push(currentLine);
      currentLine = [];
      currentWidth = 0;
    }
  };

  for (const span of spans) {
    const tokens = span.text.split(/( +)/);
    for (const token of tokens) {
      if (!token) continue;
      const tokenWidth = displayWidth(token);
      if (currentWidth + tokenWidth <= budget) {
        pushSpanPiece(span.kind, token);
        currentWidth += tokenWidth;
        continue;
      }

      if (currentWidth > 0) {
        flushLine();
      }
      const trimmed = token.trimStart();
      if (!trimmed) continue;

      const trimmedWidth = displayWidth(trimmed);
      if (trimmedWidth <= budget) {
        pushSpanPiece(span.kind, trimmed);
        currentWidth = trimmedWidth;
        continue;
      }

      // Break long word/CJK sequence by grapheme width
      for (const g of splitGraphemes(trimmed)) {
        const gw = displayWidth(g);
        if (currentWidth + gw > budget && currentWidth > 0) {
          flushLine();
        }
        pushSpanPiece(span.kind, g);
        currentWidth += gw;
      }
    }
  }

  if (currentLine.length > 0 || lines.length === 0) {
    lines.push(currentLine);
  }
  return lines;
}

function wrapPlainLine(raw: string, maxWidth: number): string[] {
  const budget = Math.max(8, maxWidth);
  const safe = sanitizeDisplayText(raw);
  if (!safe) return [''];
  const out: string[] = [];
  let current = '';
  let currentWidth = 0;
  for (const g of splitGraphemes(safe)) {
    const gw = displayWidth(g);
    if (currentWidth + gw > budget && current.length > 0) {
      out.push(current);
      current = g;
      currentWidth = gw;
    } else {
      current += g;
      currentWidth += gw;
    }
  }
  if (current.length > 0 || out.length === 0) {
    out.push(current);
  }
  return out;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableCells(trimmed);
  if (cells.length === 0) return false;
  return cells.every(cell => /^:?-{2,}:?$/.test(cell.trim()));
}

function splitTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map(cell => sanitizeDisplayText(cleanHtmlArtifacts(cell)).trim());
}

export function computeTableColumnWidths(
  rows: readonly (readonly string[])[],
  maxWidth: number,
): number[] {
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (colCount === 0) return [];

  // Border overhead: `│ ` + cells separated by ` │ ` + ` │` => 3 * colCount + 1
  const overhead = colCount * 3 + 1;
  const available = Math.max(colCount * 3, maxWidth - overhead);

  const naturalWidths = Array.from({ length: colCount }, (_, colIdx) => {
    let w = 3;
    for (const row of rows) {
      const cell = row[colIdx] ?? '';
      w = Math.max(w, displayWidth(cell));
    }
    return w;
  });

  const totalNatural = naturalWidths.reduce((sum, w) => sum + w, 0);
  if (totalNatural <= available) {
    return naturalWidths;
  }

  // Proportionally shrink columns while keeping at least 3 cells per column
  const widths = naturalWidths.map(w => Math.max(3, Math.floor((w / totalNatural) * available)));
  let currentTotal = widths.reduce((sum, w) => sum + w, 0);
  while (currentTotal > available) {
    let maxIdx = 0;
    for (let i = 1; i < widths.length; i++) {
      if (widths[i]! > widths[maxIdx]!) maxIdx = i;
    }
    if (widths[maxIdx]! <= 3) break;
    widths[maxIdx]! -= 1;
    currentTotal -= 1;
  }
  return widths;
}

function buildTableBorder(
  colWidths: readonly number[],
  position: 'top' | 'mid' | 'bottom',
  noColor: boolean,
): string {
  const left = noColor ? '+' : position === 'top' ? '┌' : position === 'mid' ? '├' : '└';
  const mid = noColor ? '+' : position === 'top' ? '┬' : position === 'mid' ? '┼' : '┴';
  const right = noColor ? '+' : position === 'top' ? '┐' : position === 'mid' ? '┤' : '┘';
  const horiz = noColor ? '-' : '─';
  return left + colWidths.map(w => horiz.repeat(w + 2)).join(mid) + right;
}

export function formatTableRowText(
  cells: readonly string[],
  colWidths: readonly number[],
  noColor = false,
): string {
  const sep = noColor ? '|' : '│';
  const padded = colWidths.map((w, idx) => {
    const rawCell = cells[idx] ?? '';
    return ` ${padByWidth(truncateByWidth(rawCell, w), w)} `;
  });
  return `${sep}${padded.join(sep)}${sep}`;
}

export function parseMarkdownToLines(
  markdown: string,
  maxWidth: number,
  options: { noColor?: boolean } = {},
): RenderedMarkdownLine[] {
  const budget = Math.max(16, maxWidth);
  const noColor = Boolean(options.noColor);
  const rawLines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: RenderedMarkdownLine[] = [];

  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i] ?? '';
    const trimmed = line.trim();

    // Blank line (collapse consecutive spacers)
    if (trimmed.length === 0) {
      if (out.length > 0 && out[out.length - 1]!.kind !== 'spacer') {
        out.push({ kind: 'spacer' });
      }
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```([^\s`]*)/.exec(trimmed);
    if (fenceMatch) {
      const lang = sanitizeDisplayText(fenceMatch[1] ?? '').trim() || 'code';
      const codeLines: string[] = [];
      i += 1;
      while (i < rawLines.length) {
        const nextLine = rawLines[i] ?? '';
        if (/^```\s*$/.test(nextLine.trim())) {
          i += 1;
          break;
        }
        codeLines.push(sanitizeDisplayText(nextLine.replace(/\t/g, '  ')));
        i += 1;
      }
      out.push({ kind: 'code-header', lang, lineCount: codeLines.length });
      const codeBudget = Math.max(8, budget - 2);
      if (codeLines.length === 0) {
        out.push({ kind: 'code-line', text: '' });
      } else {
        for (const cl of codeLines) {
          out.push({ kind: 'code-line', text: truncateByWidth(cl, codeBudget) });
        }
      }
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push({ kind: 'hr', text: (noColor ? '-' : GLYPHS.hairlineH).repeat(budget) });
      i += 1;
      continue;
    }

    // Headings (#, ##, ###+)
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = sanitizeDisplayText(cleanHtmlArtifacts(headingMatch[2]!)).replace(/\s+#+\s*$/, '').trim();
      if (level === 1) {
        out.push({ kind: 'h1', text: truncateByWidth(text, budget) });
        out.push({ kind: 'hr', text: (noColor ? '=' : GLYPHS.hairlineH).repeat(Math.min(budget, Math.max(8, displayWidth(text)))) });
      } else if (level === 2) {
        out.push({ kind: 'h2', text: truncateByWidth(text, Math.max(8, budget - 2)) });
      } else {
        out.push({ kind: 'h3', text: truncateByWidth(text, budget) });
      }
      i += 1;
      continue;
    }

    // GFM Table (header row + separator row)
    if (trimmed.includes('|') && i + 1 < rawLines.length && isTableSeparatorLine(rawLines[i + 1] ?? '')) {
      const headerCells = splitTableCells(trimmed);
      const bodyRows: string[][] = [];
      i += 2;
      while (i < rawLines.length) {
        const rowLine = rawLines[i] ?? '';
        if (!rowLine.trim() || !rowLine.includes('|')) break;
        bodyRows.push(splitTableCells(rowLine));
        i += 1;
      }
      const allRows = [headerCells, ...bodyRows];
      const colWidths = computeTableColumnWidths(allRows, budget);
      if (colWidths.length > 0) {
        out.push({ kind: 'table-border', text: buildTableBorder(colWidths, 'top', noColor) });
        out.push({ kind: 'table-row', cells: headerCells, colWidths, header: true, noColor });
        out.push({ kind: 'table-border', text: buildTableBorder(colWidths, 'mid', noColor) });
        for (const row of bodyRows) {
          out.push({ kind: 'table-row', cells: row, colWidths, header: false, noColor });
        }
        out.push({ kind: 'table-border', text: buildTableBorder(colWidths, 'bottom', noColor) });
      }
      continue;
    }

    // Blockquote
    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      const spans = parseInlineSpans(quoteMatch[1] ?? '');
      const wrapped = wrapSpansToWidth(spans, Math.max(8, budget - 2));
      for (const lineSpans of wrapped) {
        out.push({
          kind: 'spans',
          spans: lineSpans,
          prefix: `${GLYPHS.accentBar} `,
          prefixTone: 'quote',
        });
      }
      i += 1;
      continue;
    }

    // Task list (- [x] / - [ ])
    const taskMatch = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (taskMatch) {
      const indent = ' '.repeat(Math.min(6, Math.floor((taskMatch[1]?.length ?? 0) / 2) * 2));
      const checked = taskMatch[2]!.toLowerCase() === 'x';
      const prefix = `${indent}${checked ? '☑' : '☐'} `;
      const contPrefix = ' '.repeat(displayWidth(prefix));
      const spans = parseInlineSpans(taskMatch[3] ?? '');
      const wrapped = wrapSpansToWidth(spans, Math.max(8, budget - displayWidth(prefix)));
      wrapped.forEach((lineSpans, idx) => {
        out.push({
          kind: 'spans',
          spans: lineSpans,
          prefix: idx === 0 ? prefix : contPrefix,
          prefixTone: idx === 0 ? (checked ? 'success' : 'muted') : undefined,
        });
      });
      i += 1;
      continue;
    }

    // Unordered list (- / * / +)
    const ulMatch = /^(\s*)[-*+]\s+(.+)$/.exec(line);
    if (ulMatch) {
      const indent = ' '.repeat(Math.min(6, Math.floor((ulMatch[1]?.length ?? 0) / 2) * 2));
      const prefix = `${indent}${GLYPHS.bullet} `;
      const contPrefix = ' '.repeat(displayWidth(prefix));
      const spans = parseInlineSpans(ulMatch[2] ?? '');
      const wrapped = wrapSpansToWidth(spans, Math.max(8, budget - displayWidth(prefix)));
      wrapped.forEach((lineSpans, idx) => {
        out.push({
          kind: 'spans',
          spans: lineSpans,
          prefix: idx === 0 ? prefix : contPrefix,
          prefixTone: idx === 0 ? 'accent' : undefined,
        });
      });
      i += 1;
      continue;
    }

    // Ordered list (1. )
    const olMatch = /^(\s*)(\d+)\.\s+(.+)$/.exec(line);
    if (olMatch) {
      const indent = ' '.repeat(Math.min(6, Math.floor((olMatch[1]?.length ?? 0) / 2) * 2));
      const prefix = `${indent}${olMatch[2]}. `;
      const contPrefix = ' '.repeat(displayWidth(prefix));
      const spans = parseInlineSpans(olMatch[3] ?? '');
      const wrapped = wrapSpansToWidth(spans, Math.max(8, budget - displayWidth(prefix)));
      wrapped.forEach((lineSpans, idx) => {
        out.push({
          kind: 'spans',
          spans: lineSpans,
          prefix: idx === 0 ? prefix : contPrefix,
          prefixTone: idx === 0 ? 'accent' : undefined,
        });
      });
      i += 1;
      continue;
    }

    // Plain paragraph line
    const spans = parseInlineSpans(line);
    if (spans.length > 0) {
      const wrapped = wrapSpansToWidth(spans, budget);
      for (const lineSpans of wrapped) {
        out.push({ kind: 'spans', spans: lineSpans });
      }
    }
    i += 1;
  }

  // Trim trailing spacers
  while (out.length > 0 && out[out.length - 1]!.kind === 'spacer') {
    out.pop();
  }

  return out.length > 0 ? out : [{ kind: 'spans', spans: [{ kind: 'text', text: '(내용 없음)' }] }];
}

export function buildRawMarkdownLines(markdown: string, maxWidth: number): RenderedMarkdownLine[] {
  const budget = Math.max(16, maxWidth);
  const rawLines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: RenderedMarkdownLine[] = [];
  for (const line of rawLines) {
    for (const wrapped of wrapPlainLine(line.replace(/\t/g, '  '), budget)) {
      out.push({ kind: 'raw', text: wrapped });
    }
  }
  return out.length > 0 ? out : [{ kind: 'raw', text: '(내용 없음)' }];
}
