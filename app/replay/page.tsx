import type { Metadata } from "next";
import { ReplayViewer } from "../../components/replay-viewer";

const TITLE = "A robot's replay · Train a Robot";
const DESCRIPTION = "Watch the replay, then train your own robot in the browser.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  // No og:url and no canonical link (null, else the layout's "/" applies): a crawler takes
  // either as the shared URL, and the bare path has no run in it.
  alternates: { canonical: null },
  robots: { index: false, follow: true },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    siteName: "Train a Robot",
    type: "website",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "Train a Robot training arena" }],
  },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: ["/og.png"] },
};

export default function ReplayPage() {
  return <ReplayViewer />;
}
