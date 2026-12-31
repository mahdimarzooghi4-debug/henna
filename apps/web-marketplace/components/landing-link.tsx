import NextLink from "next/link";
import type { ComponentProps } from "react";

// Landing links are numerous. Don't fetch route bundles ahead of the artwork;
// actual navigation works normally when a visitor clicks.
export default function LandingLink(props: ComponentProps<typeof NextLink>) {
  return <NextLink {...props} prefetch={false} />;
}
