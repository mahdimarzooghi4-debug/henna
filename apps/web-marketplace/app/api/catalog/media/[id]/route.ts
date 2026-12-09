import { hanaAuthApiUrl } from "../../../../../lib/server-auth";
import { validCatalogId } from "../../../../../lib/server-catalog";

const limit = 5 * 1024 * 1024;
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};
const status = (code: number) => new Response(null, { status: code, headers });

/** Anonymous, same-origin gateway to the existing public media read boundary.
 * Never forward credentials, external URLs, redirects or unbounded bodies.
 */
export async function GET(
  request: Request, context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (id.length !== 36 || !validCatalogId(id)) return status(404);
  if (new URL(request.url).search) return status(400);
  const target = hanaAuthApiUrl("/api/v1/catalog/media/" + id);
  if (!target) return status(503);
  const controller = new AbortController();
  const abort = () => controller.abort();
  request.signal.addEventListener("abort", abort, { once: true });
  if (request.signal.aborted) abort();
  const timeout = setTimeout(abort, 8000);
  try {
    const response = await fetch(target, {
      method: "GET", credentials: "omit", cache: "no-store", redirect: "error",
      headers: { Accept: "image/png, image/jpeg, image/webp" },
      signal: controller.signal,
    });
    if (response.status === 404) { abort(); return status(404); }
    const mime = response.headers.get("content-type");
    const declared = response.headers.get("content-length");
    const size = declared === null ? null : Number(declared);
    if (response.status !== 200 || !response.body ||
      (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp") ||
      (size !== null && (!Number.isSafeInteger(size) || size < 1 || size > limit))) {
      abort(); return status(503);
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > limit) { abort(); return status(503); }
      chunks.push(result.value);
    }
    if (length === 0 || (size !== null && length !== size)) return status(503);
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    // The backend verifies digest and full decode. This gateway independently
    // refuses a mismatched media signature instead of relaying arbitrary bytes.
    const starts = (prefix: number[], at = 0) =>
      prefix.every((byte, index) => bytes[at + index] === byte);
    if (!(mime === "image/png" ? starts([137,80,78,71,13,10,26,10])
      : mime === "image/jpeg" ? starts([255,216,255])
      : starts([82,73,70,70]) && starts([87,69,66,80],8)))
      return status(503);
    return new Response(bytes, { headers: { ...headers, "Content-Type": mime,
      "Content-Length": String(length) } });
  } catch {
    return status(503);
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", abort);
  }
}
