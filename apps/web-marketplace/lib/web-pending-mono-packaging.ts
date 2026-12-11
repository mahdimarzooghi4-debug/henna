import { commerceId, staffIntent, type StaffIntent } from "./staff-commerce.ts";
import { parseMonoPackagingCommand, type MonoPackagingCommand } from "./mono-packaging-contract.ts";
import { persistSellerCommerceIntent, restoreSellerCommerceIntent, sellerCommerceIntentArea } from "./web-pending-staff-commerce.ts";

export const monoPackagingPath = "mono-packaging-profiles";

/**
 * Prepare only; no network or automatic replay. The future UI must establish
 * the same authenticated seller context before using this tab-local intent.
 * Another area's pending command or changed payload must not be overwritten.
 */
export function prepareMonoPackagingIntent(input: unknown, accountId: string): StaffIntent {
  if (!commerceId(accountId)) throw Error("Invalid seller account.");
  accountId = accountId.toLowerCase();
  const command = parseMonoPackagingCommand(input);
  if (!command) throw Error("Invalid complete Mono packaging command.");
  const existing = restoreSellerCommerceIntent();
  if (existing && sellerCommerceIntentArea(existing) !== "packaging")
    throw Error("Another pending seller commerce intent must be resolved first.");
  // On recovery, keep the exact saved body and key rather than recreating them.
  if (existing) {
    if (existing.accountId !== accountId) throw Error("Pending packaging belongs to another account.");
    const saved = readMonoPackagingIntent(existing);
    if (!saved || JSON.stringify(saved) !== JSON.stringify(command))
      throw Error("Another pending seller commerce intent must be resolved first.");
    return existing;
  }
  const intent = {...staffIntent(null, monoPackagingPath, command),accountId};
  persistSellerCommerceIntent(intent);
  return intent;
}

/** For explicit retry only. This function does not clear or send the intent. */
export function readMonoPackagingIntent(intent: StaffIntent): MonoPackagingCommand | null {
  if (intent.path !== monoPackagingPath || !commerceId(intent.accountId)) return null;
  try {
    const value: unknown = JSON.parse(intent.body);
    if (JSON.stringify(value) !== intent.body) return null;
    return parseMonoPackagingCommand(value);
  } catch { return null; }
}

export function restoreMonoPackagingIntent(accountId: string): StaffIntent | null {
  const intent = restoreSellerCommerceIntent();
  if (intent?.path === monoPackagingPath && intent.accountId !== accountId.toLowerCase()) throw Error("Pending packaging belongs to another account.");
  return intent && readMonoPackagingIntent(intent) ? intent : null;
}
