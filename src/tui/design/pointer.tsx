import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Box, useStdin, useStdout, type DOMElement } from 'ink';
import { getBoundingClientRect } from '@ink-tools/ink-mouse';
import { Mouse, type MouseEvent, type ReadableStreamWithEncoding } from 'xterm-mouse';
import type { TerminalStream } from '../../ui/terminal-input.js';

interface PointerTarget {
  ref: RefObject<DOMElement | null>;
  enabled: boolean;
  onClick?: () => void;
  onWheel?: (direction: -1 | 1) => void;
}

interface MouseControlApi {
  acquirePause: () => () => void;
}

const TuiPointerContext = createContext<Set<PointerTarget> | null>(null);
const TuiMouseControlContext = createContext<MouseControlApi | null>(null);

/**
 * Copy text to the user's terminal clipboard over SSH/local TTY using OSC 52.
 */
export function copyToTerminalClipboard(
  stdout: { write(chunk: string): unknown } | undefined,
  text: string,
): boolean {
  if (!stdout || !text) return false;
  try {
    const b64 = Buffer.from(text, 'utf8').toString('base64');
    stdout.write(`\x1b]52;c;${b64}\x07`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Temporarily pauses terminal mouse tracking while `paused` is true so users
 * can freely drag-select text (e.g. 32-char recovery codes) with their mouse.
 */
export function usePauseMouseCapture(paused: boolean): void {
  const control = useContext(TuiMouseControlContext);
  useEffect(() => {
    if (!paused || !control) return;
    return control.acquirePause();
  }, [paused, control]);
}

export interface TuiMouseRootProps {
  children?: ReactNode;
  input: TerminalStream;
  enabled?: boolean;
}

/**
 * Optional mouse event root for SSH PTY and interactive terminals.
 * Safely enables SGR mouse click and scroll wheel routing to ClickableBox targets,
 * and supports temporary pause (e.g. for native text drag-selection of recovery codes).
 */
export function TuiMouseRoot({ children, input, enabled = true }: TuiMouseRootProps) {
  const registryRef = useRef<Set<PointerTarget> | null>(null);
  registryRef.current ??= new Set();
  const targets = registryRef.current;
  const [pauseCount, setPauseCount] = useState(0);
  const { setRawMode } = useStdin();
  const { stdout } = useStdout();

  const acquirePause = useCallback(() => {
    setPauseCount(c => c + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setPauseCount(c => Math.max(0, c - 1));
    };
  }, []);

  const controlApi = useMemo<MouseControlApi>(() => ({ acquirePause }), [acquirePause]);
  const active = enabled && pauseCount === 0;

  useEffect(() => {
    if (!active) return;
    const mouse = new Mouse({
      inputStream: input as unknown as ReadableStreamWithEncoding,
      outputStream: stdout as NodeJS.WriteStream,
      setRawMode,
    });

    const deliver = (event: MouseEvent, kind: 'click' | 'wheel') => {
      if (kind === 'click' && event.button !== 'left') return;
      const direction =
        event.button === 'wheel-up' ? -1 : event.button === 'wheel-down' ? 1 : undefined;
      if (kind === 'wheel' && direction === undefined) return;

      // Deliver to the innermost (last-registered) matching target first
      const list = Array.from(targets).reverse();
      for (const target of list) {
        if (!target.enabled || !(kind === 'click' ? target.onClick : target.onWheel)) continue;
        const bounds = getBoundingClientRect(target.ref.current);
        if (
          !bounds ||
          event.x < bounds.left ||
          event.x >= bounds.right ||
          event.y < bounds.top ||
          event.y >= bounds.bottom
        ) {
          continue;
        }
        if (kind === 'click') target.onClick?.();
        else target.onWheel?.(direction!);
        break;
      }
    };

    mouse.on('click', event => deliver(event, 'click'));
    mouse.on('wheel', event => deliver(event, 'wheel'));

    try {
      mouse.enable();
    } catch {
      try {
        mouse.destroy();
      } catch {
        // Ignore cleanup errors on unsupported terminals
      }
      return;
    }

    return () => {
      try {
        mouse.destroy();
      } catch {
        // Ignore cleanup errors on disconnect
      }
    };
  }, [active, input, setRawMode, stdout, targets]);

  return (
    <TuiMouseControlContext.Provider value={controlApi}>
      <TuiPointerContext.Provider value={targets}>{children}</TuiPointerContext.Provider>
    </TuiMouseControlContext.Provider>
  );
}

export interface ClickableBoxProps {
  children: ReactNode;
  enabled?: boolean;
  onClick?: () => void;
  onWheel?: (direction: -1 | 1) => void;
  width?: number | string;
  height?: number | string;
  flexGrow?: number;
  flexShrink?: number;
  flexDirection?: 'row' | 'column';
  paddingX?: number;
  paddingY?: number;
  borderStyle?: 'round' | 'single' | 'bold' | 'double';
  borderColor?: string;
  borderBackgroundColor?: string;
  backgroundColor?: string;
  justifyContent?: 'flex-start' | 'center' | 'flex-end' | 'space-between' | 'space-around';
  alignItems?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
  gap?: number;
  overflow?: 'visible' | 'hidden';
}

/**
 * Clickable & wheel-scrollable Box primitive.
 * Works seamlessly both inside TuiMouseRoot (mouse enabled) and standalone (keyboard-only / tests).
 */
export function ClickableBox({
  children,
  enabled = true,
  onClick,
  onWheel,
  width,
  height,
  flexGrow,
  flexShrink,
  flexDirection = 'column',
  paddingX,
  paddingY,
  borderStyle,
  borderColor,
  borderBackgroundColor,
  backgroundColor,
  justifyContent,
  alignItems,
  gap,
  overflow,
}: ClickableBoxProps) {
  const registry = useContext(TuiPointerContext);
  const ref = useRef<DOMElement | null>(null);
  const targetRef = useRef<PointerTarget | null>(null);
  targetRef.current ??= { ref, enabled, onClick, onWheel };
  const target = targetRef.current;
  target.enabled = enabled;
  target.onClick = onClick;
  target.onWheel = onWheel;

  useEffect(() => {
    if (!registry) return;
    registry.add(target);
    return () => {
      registry.delete(target);
    };
  }, [registry, target]);

  return (
    <Box
      ref={ref}
      width={width}
      height={height}
      flexGrow={flexGrow}
      flexShrink={flexShrink}
      flexDirection={flexDirection}
      paddingX={paddingX}
      paddingY={paddingY}
      borderStyle={borderStyle}
      borderColor={borderColor}
      borderBackgroundColor={borderBackgroundColor}
      backgroundColor={backgroundColor}
      justifyContent={justifyContent}
      alignItems={alignItems}
      gap={gap}
      overflow={overflow}
    >
      {children}
    </Box>
  );
}
