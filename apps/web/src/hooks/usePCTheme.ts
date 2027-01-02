'use client';

import { useTheme } from 'next-themes';
import { useSyncExternalStore } from 'react';

// next-themes reads localStorage before hydration. Match the server's dark
// snapshot for the first render, then let the provider drive all updates.
const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export function usePCTheme() {
  const { resolvedTheme, setTheme } = useTheme();
  const hydrated = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  const theme: 'dark' | 'light' = hydrated && resolvedTheme === 'light' ? 'light' : 'dark';
  const isDark = theme === 'dark';
  const toggle = () => setTheme(isDark ? 'light' : 'dark');

  return { theme, isDark, toggle, setTheme };
}
