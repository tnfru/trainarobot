import type { ReactNode } from "react";
import { ThemeControl } from "./theme-control";
import { CodeLink, LegalLinks, SIMULATION_NOTICE } from "./legal-links";
import { PageLink } from "./course/page-link";

type LegalPageProps = { title: string; eyebrow: string; children: ReactNode };

export function LegalPage({ title, eyebrow, children }: LegalPageProps) {
  return (
    <main className="legal-shell">
      <header className="topbar legal-topbar">
        <PageLink className="brand" href="/" aria-label="Back to Train a Robot">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" focusable="false">
              <path className="brand-scan" d="M16 4.5 24 14H8Z" />
              <path className="brand-wheels" d="M7.5 15v7.5M24.5 15v7.5" />
              <circle className="brand-robot" cx="16" cy="18" r="7" />
              <circle className="brand-ring" cx="16" cy="18" r="3.5" />
              <circle className="brand-sensor" cx="16" cy="18" r="1.25" />
            </svg>
          </span>
          <span><strong>TRAIN A ROBOT</strong><small>Reinforcement learning playground</small></span>
        </PageLink>
        <div className="topbar-actions">
          <a className="legal-back-link" href="/lab/">OPEN THE LAB</a>
          <ThemeControl />
        </div>
      </header>

      <article className="legal-content">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <div className="legal-prose">{children}</div>
      </article>

      <footer className="site-footer legal-footer">
        <span>TRAIN A ROBOT · A PROJECT OF BENNO UG (HAFTUNGSBESCHRÄNKT)</span>
        <span>{SIMULATION_NOTICE}</span>
        <nav className="site-legal-links" aria-label="Legal information and code">
          <CodeLink />
          <LegalLinks />
        </nav>
      </footer>
    </main>
  );
}
