import type { AnchorHTMLAttributes } from "react";

/**
 * A full page load. vinext 1.0.0-beta.3's `<Link>` client navigation throws in the built app
 * (`navigateClientSide` resolves to undefined), so course pages link with plain anchors.
 */
export function PageLink(props: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a {...props} />;
}
