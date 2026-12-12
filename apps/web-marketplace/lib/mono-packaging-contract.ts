import { commerceId } from "../../../packages/buyer-commerce/contracts.ts";

type Row = Record<string, unknown>;
export type MonoPackagingFields = {
  shipmentModel: "BAG_BASED"; bagCount: number; loadClass: "S" | "M" | "L";
  estimatedWeightKg: number | null; fragile: boolean | null; liquid: boolean | null;
  keepUpright: boolean | null; packageCount: number | null;
  estimatedVolumeM3: number | null; temperatureClass: "AMBIENT" | "CHILLED" | "FROZEN" | null;
};
export type MonoPackagingCommand = MonoPackagingFields & { productId: string; expectedVersion: number };
export type StaffMonoPackagingProfile = MonoPackagingFields & {
  id: string; productId: string; version: number; updatedAtUtc: string;
};
const fields = ["shipmentModel","bagCount","loadClass","estimatedWeightKg","fragile","liquid",
  "keepUpright","packageCount","estimatedVolumeM3","temperatureClass"] as const;
function row(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
  return value as Row;
}
function id(v: unknown): string {
  if (!commerceId(v)) throw Error();
  return v;
}
function integer(v: unknown, min: number, max = 2147483647): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max) throw Error();
  return v;
}
function optionalPositive(v: unknown): number | null {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw Error();
  return v;
}
function optionalBoolean(v: unknown): boolean | null {
  if (v === null || typeof v === "boolean") return v;
  throw Error();
}
function parseFields(x: Row): MonoPackagingFields {
  if (x.shipmentModel !== "BAG_BASED" || (x.loadClass !== "S" && x.loadClass !== "M" && x.loadClass !== "L") ||
      (x.temperatureClass !== null && x.temperatureClass !== "AMBIENT" &&
       x.temperatureClass !== "CHILLED" && x.temperatureClass !== "FROZEN")) throw Error();
  return { shipmentModel: x.shipmentModel, bagCount: integer(x.bagCount,1), loadClass:x.loadClass,
    estimatedWeightKg:optionalPositive(x.estimatedWeightKg), fragile:optionalBoolean(x.fragile),
    liquid:optionalBoolean(x.liquid), keepUpright:optionalBoolean(x.keepUpright),
    packageCount:x.packageCount === null ? null : integer(x.packageCount,1),
    estimatedVolumeM3:optionalPositive(x.estimatedVolumeM3), temperatureClass:x.temperatureClass };
}
// Full replacement contract: every optional field must be explicitly present.
// Do not fill missing values with null or forward arbitrary caller keys.
export function parseMonoPackagingCommand(value: unknown): MonoPackagingCommand | null {
  try {
    const x=row(value);
    const keys=["productId","expectedVersion",...fields];
    if (Object.keys(x).length!==keys.length || keys.some(k=>!Object.hasOwn(x,k))) return null;
    return { productId:id(x.productId), expectedVersion:integer(x.expectedVersion,0,2147483646), ...parseFields(x) };
  } catch { return null; }
}
export function parseMonoPackagingProfile(value: unknown): StaffMonoPackagingProfile {
  const x=row(value);
  // Seller identity is validated as a UUID but not projected to the browser.
  // Ownership is established by the authenticated seller-scoped backend route.
  id(x.SellerId);
  const updated=x.UpdatedAtUtc;
  if (typeof updated!=="string" || updated.length>64 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(updated) ||
      !Number.isFinite(Date.parse(updated))) throw Error();
  const values=Object.fromEntries(fields.map(k=>[k,x[k[0].toUpperCase()+k.slice(1)]]));
  return { id:id(x.Id), productId:id(x.ProductId), version:integer(x.Version,1), updatedAtUtc:updated, ...parseFields(values) };
}
export function matchesMonoPackagingCommand(profile: StaffMonoPackagingProfile, command: MonoPackagingCommand): boolean {
  return profile.productId===command.productId && profile.version===command.expectedVersion+1 &&
    fields.every(k=>profile[k]===command[k]);
}

/** Browser-facing, allowlisted BFF response; never rely on a cast. */
export function parseMonoPackagingProjection(value: unknown): StaffMonoPackagingProfile | null {
  try {
    const x=row(value);
    const updated=x.updatedAtUtc;
    if(typeof updated!=="string"||updated.length>64||!Number.isFinite(Date.parse(updated))) return null;
    return {id:id(x.id),productId:id(x.productId),version:integer(x.version,1),updatedAtUtc:updated,...parseFields(x)};
  } catch {return null;}
}
