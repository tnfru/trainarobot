import type { Metadata } from "next";
import { LegalPage } from "../components/legal-page";
import { PageLink } from "../components/course/page-link";
import { oldReplayLinkScript } from "../lib/replay-link";

export const metadata: Metadata = {
  title: "Page not found · Train a Robot",
  alternates: { canonical: null },
  robots: { index: false, follow: true },
};

/** Exported as 404.html, which GitHub Pages serves for every path without a file. */
export default function NotFound() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: oldReplayLinkScript() }} />
      <LegalPage eyebrow="ERROR 404" title="Page not found">
        <p>There is no page at this address. <PageLink href="/">Go to the start page</PageLink>, <PageLink href="/learn/">take a lesson</PageLink> or <PageLink href="/lab/">open the lab</PageLink>.</p>
      </LegalPage>
    </>
  );
}
