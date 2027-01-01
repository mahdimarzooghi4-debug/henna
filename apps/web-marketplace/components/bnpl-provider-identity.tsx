import Image from "next/image";
import type { BnplDirectoryProvider } from "../lib/bnpl-provider-directory";
import styles from "./bnpl-provider-identity.module.css";

// Local artwork only. A brand identity is informational, not authorization
// for payments, verified balances, merchant affiliation or an enable switch.
const providerArtwork: Record<BnplDirectoryProvider["id"], string> = {
  snapppay: "/landing/providers/snapppay.webp",
  digipay: "/landing/providers/digipay.png",
  tara: "/landing/providers/tara.png",
};

export function BnplProviderIdentity({provider}:{provider:BnplDirectoryProvider}) {
  return (
    <span className={styles.identity} data-testid="bnpl-provider-identity">
      <Image
        className={styles.logo}
        src={providerArtwork[provider.id]}
        alt=""
        width={48}
        height={32}
        unoptimized
      />
      <strong className={styles.name}>{provider.name}</strong>
    </span>
  );
}
