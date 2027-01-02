'use client';

import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { useCallback, useEffect } from 'react';

import { useHeroPosters } from '@/hooks/useHeroPosters';
import { useIsMobile } from '@/hooks/useIsMobile';

// 8 cols × 5 rows = 40 cells on desktop (5 rows covers tall viewports after scale).
// Mobile uses 5 columns so 40 cells = 8 rows — more than enough coverage.
const CELL_COUNT = 40;
const DESKTOP_GRID_POSE = { rotate: -4, scale: 1.15 };
const MOBILE_GRID_POSE = { rotate: 0, scale: 1 };

interface PosterBackgroundProps {
  /** Pre-fetched poster URLs for SSR hydration (optional). */
  posters?: string[];
}

/** Cursor-driven 3D tilt in degrees. Stays at zero while disabled. */
function useCursorTilt(enabled: boolean) {
  // Normalised cursor position: 0 = left/top, 1 = right/bottom, 0.5 = center (no tilt)
  const cursorX = useMotionValue(0.5);
  const cursorY = useMotionValue(0.5);

  // Spring config: low stiffness = fluid lag, not instant tracking
  const springCfg = { stiffness: 50, damping: 18, mass: 1.2 };
  const smoothX = useSpring(cursorX, springCfg);
  const smoothY = useSpring(cursorY, springCfg);

  // Map normalised position → degrees. Asymmetric: Y tilt is gentler than X.
  const rotateY = useTransform(smoothX, [0, 1], [-5, 5]);
  const rotateX = useTransform(smoothY, [0, 1], [3, -3]);

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      cursorX.set(e.clientX / window.innerWidth);
      cursorY.set(e.clientY / window.innerHeight);
    },
    [cursorX, cursorY],
  );

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      cursorX.set(0.5);
      cursorY.set(0.5);
    };
  }, [enabled, handleMouseMove, cursorX, cursorY]);

  return { rotateX, rotateY };
}

/** Keyed by src in the grid, so a poster swap remounts the image and fades in again. */
function PosterImage({ src }: { src: string }) {
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      className="w-full h-full object-cover opacity-0 transition-opacity duration-700"
      onLoad={(e) => {
        (e.currentTarget as HTMLImageElement).style.opacity = '1';
      }}
    />
  );
}

/**
 * Full-viewport movie poster grid for the hero section background.
 *
 * Two absolutely-positioned layers:
 *  1. Grid layer   — animated (y drift + cursor-driven 3D tilt), no CSS filter (Safari GPU fix).
 *  2. Blur layer   — static backdrop-filter sibling; blurs/dims the grid at
 *                    compositing time so Safari never re-rasterises per frame.
 * HeroSection adds the theme-aware overlay above both.
 *
 * Cursor tilt: normalised mouse position drives rotateX/rotateY via spring-smoothed
 * motion values. Defaults to 0.5 (no tilt) — mobile and reduced-motion users never
 * see a tilt since the listener is never attached.
 */
export function PosterBackground({ posters: initialPosters }: PosterBackgroundProps) {
  const posters = useHeroPosters(initialPosters);
  // Null (pre-measurement) counts as desktop to avoid a rotation flash on mobile
  const mobile = useIsMobile() === true;
  const reducedMotion = useReducedMotion();

  const cells = Array.from({ length: CELL_COUNT }, (_, i) => posters[i % posters.length]);

  const { rotateX, rotateY } = useCursorTilt(!mobile && !reducedMotion);

  return (
    <>
      {/* Layer 1: grid — zero CSS filters on the animated element.
          Chrome/Safari can promote this to a GPU layer and move it without
          any per-frame rasterisation. perspective on the parent establishes
          the 3D context for cursor-driven tilt. */}
      <div
        aria-hidden="true"
        className="absolute -inset-5 pointer-events-none"
        style={{ perspective: '1200px' }}
      >
        <motion.div
          className="grid w-full grid-cols-5 gap-1.5 sm:grid-cols-8 sm:gap-2"
          style={{
            ...(mobile ? MOBILE_GRID_POSE : DESKTOP_GRID_POSE),
            rotateX,
            rotateY,
            willChange: 'transform',
          }}
          animate={reducedMotion ? undefined : { y: -20 }}
          transition={{
            duration: 30,
            ease: 'easeInOut',
            repeat: Infinity,
            repeatType: 'mirror',
          }}
        >
          {cells.map((src, i) => (
            <div key={i} className="aspect-2/3 overflow-hidden rounded-md">
              <PosterImage key={src} src={src} />
            </div>
          ))}
        </motion.div>
      </div>

      {/* Layer 2: backdrop-filter blur/dim — static sibling, not a parent/child
          of the animated grid. Applied at GPU compositing time, so Safari never
          has to re-rasterise the filtered content on every animation frame. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-5 backdrop-blur-[1px] backdrop-saturate-[0.85]"
      />
    </>
  );
}
