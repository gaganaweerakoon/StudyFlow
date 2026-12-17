import React, { useEffect } from 'react';
import { ExternalLink, Sparkles, X } from 'lucide-react';
import { useUpdate } from './UpdateContext';
import { GITHUB_RELEASES_URL, RELEASE_CHANGELOG } from './updateLogic';

export const WhatsNewModal: React.FC = () => {
  const { whatsNewOpen, dismissWhatsNew, currentVersion, openExternalGitHubUrl } = useUpdate();

  useEffect(() => {
    if (!whatsNewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissWhatsNew();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [whatsNewOpen, dismissWhatsNew]);

  if (!whatsNewOpen) return null;

  const latest = RELEASE_CHANGELOG[0];

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(10, 15, 28, 0.72)', backdropFilter: 'blur(4px)' }}
      onClick={dismissWhatsNew}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="whats-new-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <div
          className="px-5 py-4 flex items-center justify-between gap-3"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 id="whats-new-title" className="font-display text-[15px] font-semibold">
                What’s New in StudyFlow v{currentVersion}
              </h2>
              <p className="text-[11.5px] text-[var(--text-muted)]">{latest.title}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissWhatsNew}
            aria-label="Close What's New dialog"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <ul className="space-y-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
            {latest.highlights.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <span
                  className="w-1.5 h-1.5 rounded-full mt-2 shrink-0"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div
          className="px-5 py-3.5 flex items-center justify-between gap-2"
          style={{ borderTop: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-subtle)' }}
        >
          <button
            type="button"
            onClick={() => void openExternalGitHubUrl(GITHUB_RELEASES_URL)}
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
          >
            <span>View release notes on GitHub</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={dismissWhatsNew}
            className="h-9 px-4 rounded-lg text-[12.5px] font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
};
