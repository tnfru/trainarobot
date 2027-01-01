import { LegalPage } from "./legal-page";

/** A static file cannot redirect; the meta tag can, also without JavaScript. */
export function MovedPage({ title, href }: { title: string; href: string }) {
  return (
    <>
      <meta httpEquiv="refresh" content={`0;url=${href}`} />
      <LegalPage eyebrow="MOVED" title={title}>
        <p>This page is now at <a href={href}>{href.replace("https://", "")}</a>.</p>
      </LegalPage>
    </>
  );
}
