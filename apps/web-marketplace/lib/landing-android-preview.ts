/** Exact approved main commit preview-only assets (debug-signed, no production access). */
const tag="hana-review-1ee7945";
const release="https://github.com/mahdimarzooghi4-debug/henna/releases";
const sha="1ee7945202b6be9408123fa37df80d8bbdbdfce1";
export const buyerAndroidPreview={apk:`${release}/download/${tag}/hana-buyer-preview.apk`,details:`${release}/tag/${tag}`,sha} as const;
export const sellerAndroidPreview={apk:`${release}/download/${tag}/hana-seller-preview.apk`,details:`${release}/tag/${tag}`,sha} as const;
