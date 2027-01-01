export function combineEnrollmentName(givenName: string, familyName: string): string {
  return givenName.trim() + (familyName.trim() ? " " + familyName.trim() : "");
}
export function splitEnrollmentName(value: string) {
  const name = value.trim();
  const space = name.search(/\s/);
  return space < 0 ? { givenName: name, familyName: "" }
    : { givenName: name.slice(0, space), familyName: name.slice(space).trim() };
}
export function combineEnrollmentPlace(province: string, cityName: string): string {
  return cityName.trim() + (province.trim() ? "، " + province.trim() : "");
}
export function splitEnrollmentPlace(value: string) {
  const separator = value.lastIndexOf("،");
  return separator < 0 ? { province: "", cityName: value.trim() } :
    { province: value.slice(separator + 1).trim(), cityName: value.slice(0, separator).trim() };
}
export async function loadVerifiedSellerContact(fetchFn: typeof fetch = fetch, signal?: AbortSignal):
  Promise<{ status: "verified"; phone: string } | { status: "signedOut" | "unavailable" }> {
  try {
    const response = await fetchFn("/api/seller/registration/verified-contact", { cache: "no-store", signal });
    if (response.status === 401) return { status: "signedOut" };
    if (!response.ok) return { status: "unavailable" };
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || !("phone" in result) ||
      typeof result.phone !== "string" || !/^09\d{9}$/.test(result.phone)) return { status: "unavailable" };
    return { status: "verified", phone: result.phone };
  } catch {
    return { status: "unavailable" };
  }
}
