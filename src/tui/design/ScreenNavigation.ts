import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';

// Only the mounted stage owns this flag. Keep the registration independent of
// whether a palette or resize overlay has temporarily suspended stage input.
export const ScreenInputContext = createContext<RefObject<boolean> | null>(null);

/** Report local keyboard ownership and tell standalone screens when Tab belongs to the rail. */
export function useScreenNavigation(capturesInput = false): boolean {
  const captured = useContext(ScreenInputContext);
  useLayoutEffect(() => {
    if (!captured) return;
    captured.current = capturesInput;
    return () => {
      captured.current = false;
    };
  }, [captured, capturesInput]);
  return captured !== null && !capturesInput;
}
