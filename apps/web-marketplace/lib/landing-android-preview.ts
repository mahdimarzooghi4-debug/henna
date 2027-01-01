/** Pinned owner review release. The CI release tag targets the exact tested commit. */
const tag="hana-review-20270101-v1";
const release="https://github.com/mahdimarzooghi4-debug/henna/releases";
export const buyerAndroidPreview={apk:`${release}/download/${tag}/hana-buyer-preview.apk`,details:`${release}/tag/${tag}`,version:"0.1.1",releaseId:tag} as const;
export const sellerAndroidPreview={apk:`${release}/download/${tag}/hana-seller-preview.apk`,details:`${release}/tag/${tag}`,version:"0.1.1",releaseId:tag} as const;
