import { headers } from "next/headers";

/** Fixture buyer panels are an explicit visual-review route, never a live account. */
export async function canShowBuyerPanelPreview(mode: unknown) {
  if (mode !== "preview") return false;
  const host = (await headers()).get("host")?.toLowerCase() ?? "";
  return host === "henna-stage.onrender.com" ||
    /^(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/.test(host);
}
