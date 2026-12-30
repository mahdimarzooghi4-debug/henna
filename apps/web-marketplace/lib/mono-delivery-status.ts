type Row = Record<string, unknown>;
export type MonoDeliveryStatusView = {
  orderId: string;
  correlationState: "PREPARED" | "REQUEST_RECEIVED" | "MISSION_LINKED";
  deliveryRequestId: string | null;
  providerStatus: string | null;
  missionId: string | null;
  missionStatus: string | null;
  committedDeliveryAt: string | null;
  correlationUpdatedAtUtc: string;
  correlationRevision: number;
  quote: null | { quoteId: string; version: number; expiresAt: string; isExpired: boolean;
    distanceMeters: number; hanaDistanceMetersExact: string; hanaDistanceEligible: boolean;
    hanaDisplayWholeKilometers: number | null; fareToman: number; buyerShareToman: number; sellerShareToman: number };
  promise: null | { promiseId: string; version: number; committedDeliveryAt: string; outcome: string };
};

function row(v: unknown): Row | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? v as Row : null;
}
function bounded(v: unknown, max: number): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= max;
}
function iso(v: unknown): v is string {
  return bounded(v, 64) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
}
function nullableIso(v: unknown): v is string | null { return v === null || iso(v); }
function status(v: unknown): v is string | null {
  return v === null || bounded(v, 32) && /^[A-Z][A-Z0-9_]*$/.test(v);
}
function integer(v: unknown, min = 0): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min;
}
function distance(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}
function wholeKilometers(v: unknown): v is number | null {
  return v === null || integer(v) && v <= 4;
}
// Compare the numeric field to the same decimal's JSON projection, then
// check the threshold using exact integer/fraction characters (not a double).
function exactDistance(v: unknown, meters: number): v is string {
  return typeof v === "string" && v.length <= 31 &&
    /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v) && Number(v) === meters;
}
function matchesHanaDistance(exact: string, eligible: boolean, display: number | null) {
  const [whole, fraction = ""] = exact.split(".");
  const integerPart = BigInt(whole);
  const expected = integerPart < BigInt(5000) && (integerPart > BigInt(0) || /[1-9]/.test(fraction));
  return eligible === expected &&
    display === (expected ? Number(integerPart / BigInt(1000)) : null);
}
function requestId(v: unknown): v is string | null {
  return v === null || typeof v === "string" && /^drq_[0-9a-f]{32}$/.test(v);
}
function missionId(v: unknown): v is string | null {
  return v === null || typeof v === "string" && /^mis_[0-9a-f]{32}$/.test(v);
}

// Outer DTO uses ASP.NET camelCase; nested provider records have JsonPropertyName
// attributes and use snake_case. Do not spread any upstream object.
export function parseMonoDeliveryStatusView(value: unknown): MonoDeliveryStatusView | null {
  const x = row(value);
  if (!x || typeof x.orderId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x.orderId) ||
      (x.correlationState !== "PREPARED" && x.correlationState !== "REQUEST_RECEIVED" && x.correlationState !== "MISSION_LINKED") ||
      !requestId(x.deliveryRequestId) || !missionId(x.missionId) ||
      !status(x.providerStatus) || !status(x.missionStatus) ||
      !nullableIso(x.committedDeliveryAt) || !iso(x.correlationUpdatedAtUtc) ||
      !integer(x.correlationRevision, 1)) return null;

  if (x.correlationState === "PREPARED" && (x.deliveryRequestId !== null ||
      x.providerStatus !== null || x.missionId !== null || x.missionStatus !== null ||
      x.committedDeliveryAt !== null || x.quote !== null || x.promise !== null)) return null;
  if (x.correlationState !== "PREPARED" && (x.deliveryRequestId === null || x.providerStatus === null)) return null;
  if (x.correlationState === "MISSION_LINKED" && x.missionId === null) return null;
  if (x.correlationState === "REQUEST_RECEIVED" && x.missionId !== null) return null;
  if (x.missionId === null && x.missionStatus !== null) return null;

  let quote: MonoDeliveryStatusView["quote"] = null;
  if (x.quote !== null) {
    const q = row(x.quote);
    if (!q || x.deliveryRequestId === null || q.delivery_request_id !== x.deliveryRequestId ||
        !bounded(q.quote_id, 128) || !integer(q.version, 1) ||
        !iso(q.issued_at) || !iso(q.expires_at) || Date.parse(q.expires_at) <= Date.parse(q.issued_at) ||
        !iso(q.recorded_at) || typeof q.is_expired !== "boolean" ||
        !distance(q.distance_meters) || !exactDistance(q.hana_distance_meters_exact, q.distance_meters) ||
        typeof q.hana_distance_eligible !== "boolean" ||
        !wholeKilometers(q.hana_display_whole_kilometers) ||
        !matchesHanaDistance(q.hana_distance_meters_exact, q.hana_distance_eligible, q.hana_display_whole_kilometers) ||
        !integer(q.fare_toman, 1) ||
        !integer(q.buyer_share_toman) || !integer(q.seller_share_toman) ||
        BigInt(q.buyer_share_toman) + BigInt(q.seller_share_toman) !== BigInt(q.fare_toman)) return null;
    quote = { quoteId: q.quote_id, version: q.version, expiresAt: q.expires_at, isExpired: q.is_expired,
      distanceMeters: q.distance_meters, hanaDistanceMetersExact: q.hana_distance_meters_exact,
      hanaDistanceEligible: q.hana_distance_eligible,
      hanaDisplayWholeKilometers: q.hana_display_whole_kilometers, fareToman: q.fare_toman,
      buyerShareToman: q.buyer_share_toman, sellerShareToman: q.seller_share_toman };
  }
  let promise: MonoDeliveryStatusView["promise"] = null;
  if (x.promise !== null) {
    const p = row(x.promise);
    if (!p || x.deliveryRequestId === null || p.delivery_request_id !== x.deliveryRequestId ||
        !bounded(p.promise_id, 128) || !integer(p.version, 1) ||
        !iso(p.committed_delivery_at) || !status(p.outcome) || p.outcome === null) return null;
    promise = { promiseId: p.promise_id, version: p.version, committedDeliveryAt: p.committed_delivery_at, outcome: p.outcome };
  }
  return { orderId: x.orderId.toLowerCase(), correlationState: x.correlationState,
    deliveryRequestId: x.deliveryRequestId, providerStatus: x.providerStatus,
    missionId: x.missionId, missionStatus: x.missionStatus, committedDeliveryAt: x.committedDeliveryAt,
    correlationUpdatedAtUtc: x.correlationUpdatedAtUtc, correlationRevision: x.correlationRevision,
    quote, promise };
}

/** Browser-facing BFF projection, not the upstream Mono wire DTO. */
export function parseMonoDeliveryStatusProjection(value: unknown, expectedOrderId: string): MonoDeliveryStatusView | null {
  const x = row(value);
  if (!x || typeof x.orderId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x.orderId) ||
      x.orderId.toLowerCase() !== expectedOrderId.toLowerCase() ||
      (x.correlationState !== "PREPARED" && x.correlationState !== "REQUEST_RECEIVED" && x.correlationState !== "MISSION_LINKED") ||
      !requestId(x.deliveryRequestId) || !missionId(x.missionId) ||
      !status(x.providerStatus) || !status(x.missionStatus) ||
      !nullableIso(x.committedDeliveryAt) || !iso(x.correlationUpdatedAtUtc) ||
      !integer(x.correlationRevision, 1)) return null;
  if (x.correlationState === "PREPARED" && (x.deliveryRequestId !== null ||
      x.providerStatus !== null || x.missionId !== null || x.missionStatus !== null ||
      x.committedDeliveryAt !== null || x.quote !== null || x.promise !== null)) return null;
  if (x.correlationState !== "PREPARED" && (x.deliveryRequestId === null || x.providerStatus === null)) return null;
  if (x.correlationState === "MISSION_LINKED" && x.missionId === null) return null;
  if (x.correlationState === "REQUEST_RECEIVED" && x.missionId !== null) return null;
  if (x.missionId === null && x.missionStatus !== null) return null;
  let quote: MonoDeliveryStatusView["quote"] = null;
  if (x.quote !== null) {
    const q = row(x.quote);
    if (!q || !bounded(q.quoteId,128) || !integer(q.version,1) || !iso(q.expiresAt) ||
        typeof q.isExpired !== "boolean" || !distance(q.distanceMeters) ||
        !exactDistance(q.hanaDistanceMetersExact, q.distanceMeters) ||
        typeof q.hanaDistanceEligible !== "boolean" || !wholeKilometers(q.hanaDisplayWholeKilometers) ||
        !matchesHanaDistance(q.hanaDistanceMetersExact, q.hanaDistanceEligible, q.hanaDisplayWholeKilometers) ||
        !integer(q.fareToman,1) || !integer(q.buyerShareToman) || !integer(q.sellerShareToman) ||
        BigInt(q.buyerShareToman) + BigInt(q.sellerShareToman) !== BigInt(q.fareToman)) return null;
    quote = { quoteId:q.quoteId,version:q.version,expiresAt:q.expiresAt,isExpired:q.isExpired,
      distanceMeters:q.distanceMeters,hanaDistanceMetersExact:q.hanaDistanceMetersExact,hanaDistanceEligible:q.hanaDistanceEligible,
      hanaDisplayWholeKilometers:q.hanaDisplayWholeKilometers,fareToman:q.fareToman,buyerShareToman:q.buyerShareToman,
      sellerShareToman:q.sellerShareToman };
  }
  let promise: MonoDeliveryStatusView["promise"] = null;
  if (x.promise !== null) {
    const p = row(x.promise);
    if (!p || !bounded(p.promiseId,128) || !integer(p.version,1) ||
        !iso(p.committedDeliveryAt) || !status(p.outcome) || p.outcome === null) return null;
    promise = {promiseId:p.promiseId,version:p.version,committedDeliveryAt:p.committedDeliveryAt,outcome:p.outcome};
  }
  return {orderId:x.orderId.toLowerCase(),correlationState:x.correlationState,
    deliveryRequestId:x.deliveryRequestId,providerStatus:x.providerStatus,missionId:x.missionId,
    missionStatus:x.missionStatus,committedDeliveryAt:x.committedDeliveryAt,
    correlationUpdatedAtUtc:x.correlationUpdatedAtUtc,correlationRevision:x.correlationRevision,quote,promise};
}
