'use client';

import { ArrowRight, Coffee, StarFour } from '@phosphor-icons/react';
import { Glyph, RiseText } from './ui';
import '../campus.css';

export default function Hero({
  t,
  onLoadCampus,
  campusDisabled,
}: {
  t: (key: string) => string;
  onLoadCampus?: () => void;
  campusDisabled?: boolean;
}) {
  return (
    <header className="launch-hero">
      <div className="launch-hero-orbit" aria-hidden="true"><span /></div>
      <div className="launch-hero-copy">
        <p className="launch-brand">
          <Glyph as={StarFour} size={16} className="text-accent" />
          {t('heroKicker')}
        </p>
        <h1 className="launch-hero-headline rise-run" aria-label={`${t('heroTitleLine1')} ${t('heroTitleLine2')}`}>
          <RiseText text={t('heroTitleLine1')} step={22} className="launch-hero-line" />
          <RiseText text={t('heroTitleLine2')} start={270} step={29} className="launch-hero-line launch-hero-line-emphasis" />
        </h1>
        <p className="launch-hero-use">{t('heroSub')}</p>
      </div>
      {onLoadCampus && (
        <div className="launch-campus-entry">
          <div className="launch-campus-description">
            <span className="launch-campus-icon">
              <Glyph as={Coffee} size={18} />
            </span>
            <div>
              <h2 className="launch-campus-title">{t('campusCaseTitle')}</h2>
              <p className="launch-campus-detail">{t('campusCaseHint')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onLoadCampus}
            disabled={campusDisabled}
            aria-controls="task"
            className="btn-primary launch-campus-action"
          >
            {t('campusCaseLoad')}
            <Glyph as={ArrowRight} size={16} />
          </button>
        </div>
      )}
    </header>
  );
}
