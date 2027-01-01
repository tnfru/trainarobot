import type { Metadata } from "next";
import { IMPRINT_URL } from "../../components/legal-links";
import { MovedPage } from "../../components/moved-page";

export const metadata: Metadata = {
  title: "Contact · Train a Robot",
  alternates: { canonical: null },
  robots: { index: false, follow: true },
};

export default function ContactPage() {
  return <MovedPage title="Contact" href={IMPRINT_URL} />;
}
