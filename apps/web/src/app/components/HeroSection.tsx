'use client';

import { ArrowDown, Play } from 'lucide-react';
import dynamic from 'next/dynamic';

import { Button } from '@/components/Button';
import { Mascot } from '@/components/Mascot';
import { useLanguage } from '@/i18n';
import { navigateToFreshQuiz } from '@/lib/quizNavigation';

import styles from './HeroSection.module.css';

const FilmParticles = dynamic(() => import('./FilmParticles'), { ssr: false });
const PosterBackground = dynamic(
  () => import('./PosterBackground').then((m) => m.PosterBackground),
  { ssr: false },
);

function scrollToProcess() {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document
    .getElementById('how-it-works')
    ?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth' });
}

export function HeroSection() {
  const { t } = useLanguage();

  return (
    <section className="relative flex min-h-[calc(100svh-4rem)] flex-col items-center justify-center overflow-hidden px-5 py-12">
      <PosterBackground />
      <div data-testid="poster-overlay" className={styles.scrim} aria-hidden="true" />
      <FilmParticles />

      <div className="relative flex w-full max-w-2xl flex-col items-center text-center">
        <Mascot width={124} height={124} />
        <h1 className={styles.wordmark}>PopChoice</h1>
        <p className="max-w-[44ch] text-balance text-lg leading-relaxed font-medium text-[var(--pc-t1)] sm:text-xl">
          {t.hero.description}
        </p>

        <div
          className={`${styles.actions} mt-8 flex w-full flex-col items-center gap-2 sm:w-auto sm:flex-row sm:gap-4`}
        >
          <Button
            variant="cta"
            size="lg"
            className="min-h-14 w-full max-w-72 sm:w-auto sm:min-w-52 sm:whitespace-nowrap"
            onClick={navigateToFreshQuiz}
          >
            <Play size={17} className="fill-current" />
            <span className="text-base font-bold">{t.hero.findMyMovie}</span>
          </Button>
          <button type="button" className={styles.process} onClick={scrollToProcess}>
            {t.hero.howItWorks}
            <ArrowDown size={16} aria-hidden="true" />
          </button>
        </div>
        <p className="mt-3 text-balance text-sm text-[var(--pc-chip-text)] sm:mt-6">
          {t.hero.noSignup}
        </p>
      </div>
    </section>
  );
}
