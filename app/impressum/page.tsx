import type { Metadata } from "next";
import { IMPRINT_URL } from "../../components/legal-links";
import { MovedPage } from "../../components/moved-page";

export const metadata: Metadata = {
  title: "Imprint · Train a Robot",
  alternates: { canonical: null },
  robots: { index: false, follow: true },
};

export default function ImprintPage() {
  return <MovedPage title="Imprint" href={IMPRINT_URL} />;
}
