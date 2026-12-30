/** Explicit, isolated native Figma walkthrough. No provider/API/real orders.
 * Production and ordinary CI builds remain on their original real-catalog path.
 */
export function offlineAndroidFigmaPreview(
  platform: string,
  flag: string | undefined,
  apiBaseUrl: string | undefined,
): boolean {
  return platform === "android" && flag === "true" &&
    (apiBaseUrl === undefined || apiBaseUrl.trim() === "");
}

/** A configured API always uses real sign-in, even in a developer build.
 * A demo flag cannot take precedence over a server identity. */
export function buyerPreviewLoginAllowed(
  flag:string|undefined, apiBaseUrl:string|undefined,
):boolean {
  return flag === "true" && (apiBaseUrl === undefined || apiBaseUrl.trim() === "");
}
