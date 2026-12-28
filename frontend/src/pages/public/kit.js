// Constants and hooks shared by the public website pages.
import { useEffect } from 'react';
import { useReducedMotion } from 'framer-motion';
import Lenis from 'lenis';

export const EASE = [0.16, 1, 0.3, 1];
const TONES = ['lime', 'sky', 'peach', 'lilac'];
export const tone = (i) => `tone-${TONES[i % TONES.length]}`;
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Weighted, smooth page scrolling (not for people who asked for less motion).
export function useSmoothScroll() {
  const still = useReducedMotion();
  useEffect(() => {
    if (still) return undefined;
    const lenis = new Lenis({ lerp: 0.12 });
    let frame = requestAnimationFrame(function step(time) { lenis.raf(time); frame = requestAnimationFrame(step); });
    return () => { cancelAnimationFrame(frame); lenis.destroy(); };
  }, [still]);
}
