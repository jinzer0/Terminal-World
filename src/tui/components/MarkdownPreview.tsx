import { Box, Text } from 'ink';
import { GLYPHS, type SemanticTokens } from '../design/tokens.js';
import {
  formatTableRowText,
  type InlineSpan,
  type RenderedMarkdownLine,
} from '../markdown/parser.js';

export interface MarkdownLineViewProps {
  line: RenderedMarkdownLine;
  tokens: SemanticTokens;
}

function renderInlineSpans(spans: readonly InlineSpan[], tokens: SemanticTokens) {
  return spans.map((span, idx) => {
    switch (span.kind) {
      case 'bold':
        return (
          <Text key={idx} bold color={tokens.ink.ink1}>
            {span.text}
          </Text>
        );
      case 'italic':
        return (
          <Text key={idx} italic color={tokens.ink.ink2}>
            {span.text}
          </Text>
        );
      case 'strike':
        return (
          <Text key={idx} strikethrough color={tokens.ink.ink4}>
            {span.text}
          </Text>
        );
      case 'code':
        return (
          <Text
            key={idx}
            color={tokens.status.warning}
            backgroundColor={tokens.noColor ? undefined : tokens.surface.card}
          >
            {` ${span.text} `}
          </Text>
        );
      case 'link':
        return (
          <Text key={idx} underline color={tokens.accent.primary}>
            {span.text}
          </Text>
        );
      case 'badge':
        return (
          <Text
            key={idx}
            color={tokens.status.success}
            backgroundColor={tokens.noColor ? undefined : tokens.surface.card}
          >
            {span.text}
          </Text>
        );
      default:
        return (
          <Text key={idx} color={tokens.fg.primary}>
            {span.text}
          </Text>
        );
    }
  });
}

export function MarkdownLineView({ line, tokens }: MarkdownLineViewProps) {
  switch (line.kind) {
    case 'h1':
      return (
        <Text bold color={tokens.accent.primary} wrap="truncate-end">
          {line.text}
        </Text>
      );
    case 'h2':
      return (
        <Text bold color={tokens.accent.secondary} wrap="truncate-end">
          <Text color={tokens.accent.primary}>{GLYPHS.accentBar} </Text>
          {line.text}
        </Text>
      );
    case 'h3':
      return (
        <Text bold color={tokens.ink.ink1} wrap="truncate-end">
          {line.text}
        </Text>
      );
    case 'hr':
      return (
        <Text color={tokens.border.subtle} wrap="truncate-end">
          {line.text}
        </Text>
      );
    case 'spacer':
      return <Text> </Text>;
    case 'code-header':
      return (
        <Box
          paddingX={1}
          backgroundColor={tokens.noColor ? undefined : tokens.surface.rail}
          overflow="hidden"
        >
          <Text color={tokens.ink.ink3} wrap="truncate-end">
            {line.lang} {GLYPHS.dot} {line.lineCount} lines
          </Text>
        </Box>
      );
    case 'code-line':
      return (
        <Box
          paddingX={1}
          backgroundColor={tokens.noColor ? undefined : tokens.surface.card}
          overflow="hidden"
        >
          <Text color={tokens.ink.ink1} wrap="truncate-end">
            {line.text || ' '}
          </Text>
        </Box>
      );
    case 'table-border':
      return (
        <Text color={tokens.border.inactive} wrap="truncate-end">
          {line.text}
        </Text>
      );
    case 'table-row':
      return (
        <Text
          bold={line.header}
          color={line.header ? tokens.ink.ink1 : tokens.ink.ink2}
          wrap="truncate-end"
        >
          {formatTableRowText(line.cells, line.colWidths, line.noColor ?? tokens.noColor)}
        </Text>
      );
    case 'raw':
      return (
        <Text color={tokens.ink.ink2} wrap="truncate-end">
          {line.text || ' '}
        </Text>
      );
    case 'spans': {
      const prefixColor =
        line.prefixTone === 'accent'
          ? tokens.accent.primary
          : line.prefixTone === 'success'
            ? tokens.status.success
            : line.prefixTone === 'quote'
              ? tokens.accent.primary
              : tokens.ink.ink3;
      const isQuote = line.prefixTone === 'quote';
      return (
        <Text color={isQuote ? tokens.ink.ink3 : tokens.fg.primary} wrap="truncate-end">
          {line.prefix ? <Text color={prefixColor}>{line.prefix}</Text> : null}
          {isQuote
            ? line.spans.map((s, idx) => (
                <Text key={idx} color={s.kind === 'bold' ? tokens.ink.ink1 : tokens.ink.ink3} bold={s.kind === 'bold'}>
                  {s.text}
                </Text>
              ))
            : renderInlineSpans(line.spans, tokens)}
        </Text>
      );
    }
  }
}
