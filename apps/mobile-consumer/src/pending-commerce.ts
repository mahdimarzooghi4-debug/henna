import { commerceId,withdrawalInput } from "../../../packages/buyer-commerce/contracts.ts";
import {
  mobileCommerceIntent, type MobileCommerceIntent,
} from "./mobile-commerce.ts";

export type PendingCommerceScope =
  "cart" | "checkout" | "orders" | "incidents" | "support" | "wallet";

export type PendingIncidentContext = {
  orderId: string;
  itemId: string;
  type: "DAMAGED_ITEM" | "MISSING_ITEM" | "EXPIRED_ITEM" | "COUNTERFEIT_ITEM";
  quantity: number;
  photoUri: string;
};

export type RestoredPendingCommerce = {
  scope: PendingCommerceScope;
  intent: MobileCommerceIntent;
  incident: PendingIncidentContext | null;
};

export type PendingCommerceRoute = {
  screen: PendingCommerceScope;
  selectedOrderId: string | null;
  incidentOrderId: string | null;
};

export interface PendingTextStore {
  read(accountId?:string): Promise<string | null>;
  write(value: string,accountId?:string): Promise<void>;
  remove(accountId?:string): Promise<void>;
}

export interface PendingPhotoStore {
  readBase64(uri: string): Promise<string>;
  remove(uri: string): Promise<void>;
  cleanup(keepUri: string | null): Promise<void>;
}

type StoredPending = {
  version: 1;
  scope: PendingCommerceScope;
  path: string;
  key: string;
  accountId?:string;
  body?: string;
  incident?: PendingIncidentContext;
};

const scopes = new Set<PendingCommerceScope>([
  "cart", "checkout", "orders", "incidents", "support", "wallet",
]);

function allowed(scope: PendingCommerceScope, path: string) {
  if (scope === "cart") return path === "cart-items";
  if (scope === "checkout")
    return ["addresses", "quotes", "orders","substitution","select-store"].includes(path);
  if (scope === "orders")
    return /^orders\/[0-9a-f-]+\/(cancel|pickup-confirmation)$/i.test(path);
  if (scope === "support")
    return path === "tickets" ||
      /^tickets\/[0-9a-f-]+\/messages$/i.test(path) ||
      /^notifications\/[0-9a-f-]+\/read$/i.test(path);
  if (scope === "wallet")
    return path === "withdrawals" ||
      /^withdrawals\/[0-9a-f-]+\/cancel$/i.test(path);
  return path === "evidence" ||
    /^evidence\/[0-9a-f-]+\/discard$/i.test(path) ||
    /^orders\/[0-9a-f-]+\/incidents$/i.test(path) ||
    /^item-returns\/[0-9a-f-]+\/confirm-collection$/i.test(path);
}

function incidentContext(value: unknown): PendingIncidentContext | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const x = value as Record<string, unknown>;
  if (!commerceId(x.orderId) || !commerceId(x.itemId) ||
      !["DAMAGED_ITEM", "MISSING_ITEM", "EXPIRED_ITEM", "COUNTERFEIT_ITEM"].includes(String(x.type)) ||
      !Number.isSafeInteger(x.quantity) || Number(x.quantity) < 1 ||
      Number(x.quantity) > 999 || typeof x.photoUri !== "string" ||
      x.photoUri.length < 8 || x.photoUri.length > 2048 ||
      !x.photoUri.startsWith("file://")) return null;
  return {
    orderId: x.orderId,
    itemId: x.itemId,
    type: x.type as PendingIncidentContext["type"],
    quantity: Number(x.quantity),
    photoUri: x.photoUri,
  };
}

function parseStored(raw: string | null): StoredPending | null {
  if (raw === null || raw.length > 16384) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const x = value as Record<string, unknown>;
  if (x.version !== 1 || !scopes.has(x.scope as PendingCommerceScope) ||
      typeof x.path !== "string" || !allowed(x.scope as PendingCommerceScope, x.path) ||
      !commerceId(x.key)||(x.accountId!==undefined&&!commerceId(x.accountId))) return null;

  const incident = x.incident === undefined ? null : incidentContext(x.incident);
  if (x.incident !== undefined && incident === null) return null;

  if (x.path === "evidence") {
    if (x.scope !== "incidents" || incident === null || x.body !== undefined)
      return null;
  } else {
    if (typeof x.body !== "string" || x.body.length > 8192) return null;
    let input: unknown;
    try { input = JSON.parse(x.body); } catch { return null; }
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    if(x.path==="withdrawals"&&!withdrawalInput(input,true))return null;
    try {
      const rebuilt = mobileCommerceIntent(
        x.path, input as object, x.key as string);
      if (rebuilt.body !== x.body) return null;
    } catch { return null; }
  }
  return {
    version: 1,
    scope: x.scope as PendingCommerceScope,
    path: x.path,
    key: x.key as string,
    ...(x.accountId!==undefined?{accountId:(x.accountId as string).toLowerCase()}:{}),
    ...(x.body !== undefined ? { body: x.body as string } : {}),
    ...(incident ? { incident } : {}),
  };
}

export interface PendingKeyStore{get(key:string):Promise<string|null>;set(key:string,value:string):Promise<void>;remove(key:string):Promise<void>;}
export function accountScopedPendingTextStore(storage:PendingKeyStore,legacyKey:string):PendingTextStore{
  const path=(accountId?:string)=>{if(!commerceId(accountId))throw Error("Pending account not verified.");return legacyKey+"."+accountId.toLowerCase();};
  return{
    async read(accountId){
      if(!commerceId(accountId))return null;
      const key=path(accountId);let scoped=await storage.get(key);
      const legacy=await storage.get(legacyKey);const parsed=parseStored(legacy);
      if(parsed?.accountId===accountId.toLowerCase()){
        if(scoped!==null&&scoped!==legacy)throw Error("Multiple unresolved records for the same verified account.");
        if(scoped===null){await storage.set(key,legacy!);scoped=legacy;}
        if(await storage.get(legacyKey)===legacy)await storage.remove(legacyKey);
      }
      return scoped;
    },
    write:(value,accountId)=>storage.set(path(accountId),value),
    remove:accountId=>storage.remove(path(accountId)),
  };
}

function orderFromPath(path: string): string | null {
  const match = /^orders\/([0-9a-f-]+)\//i.exec(path);
  return match && commerceId(match[1]) ? match[1].toLowerCase() : null;
}

export class MobilePendingCommerceStore {
  private readonly text: PendingTextStore;
  private readonly photos: PendingPhotoStore;
  private readonly resolveAccount?:()=>Promise<string|null>;
  private queue:Promise<unknown>=Promise.resolve();
  constructor(text: PendingTextStore, photos: PendingPhotoStore,resolveAccount?:()=>Promise<string|null>) {
    this.text=text;
    this.photos=photos;this.resolveAccount=resolveAccount;
  }

  private serialize<T>(action:()=>Promise<T>):Promise<T>{
    const execution=this.queue.then(action,action);this.queue=execution.catch(()=>{});return execution;
  }
  private async account(required=true):Promise<string|undefined>{
    if(!this.resolveAccount)return undefined;
    const id=await this.resolveAccount();if(id===null&&!required)return undefined;if(!commerceId(id))throw Error("Pending account not verified.");return id.toLowerCase();
  }
  private async stored(account?:string): Promise<StoredPending | null> {
    const scopedAccount=this.resolveAccount?(account??await this.account(false)):undefined;if(this.resolveAccount&&!scopedAccount)return null;
    const raw=await this.text.read(scopedAccount);
    if(raw===null)return null;
    const parsed=parseStored(raw);
    if(!parsed)throw Error("Pending commerce state is invalid.");
    if(this.resolveAccount&&parsed.accountId!==scopedAccount)throw Error("Pending commerce belongs to a different or unverified account.");
    return parsed;
  }

  private record(
    scope: PendingCommerceScope,
    intent: MobileCommerceIntent,
    incident: PendingIncidentContext | null,accountId?:string,
  ): StoredPending {
    if (!scopes.has(scope) || !allowed(scope, intent.path) ||
        !commerceId(intent.key)) throw Error("Invalid pending commerce intent.");
    const parsedIncident = incident === null ? null : incidentContext(incident);
    if (incident !== null && parsedIncident === null)
      throw Error("Invalid incident recovery context.");

    if (intent.path === "evidence") {
      if (scope !== "incidents" || !parsedIncident)
        throw Error("Evidence recovery context required.");
      let input: unknown;
      try { input = JSON.parse(intent.body); } catch { throw Error(); }
      if (!input || typeof input !== "object" || Array.isArray(input) ||
          (input as Record<string, unknown>).contentType !== "image/jpeg" ||
          typeof (input as Record<string, unknown>).contentBase64 !== "string")
        throw Error("Invalid evidence intent.");
      return {
        version: 1, scope, path: intent.path, key: intent.key,...(accountId?{accountId}:{}),
        incident: parsedIncident,
      };
    }
    if (intent.body.length > 8192)
      throw Error("Pending commerce body too large.");
    const input=JSON.parse(intent.body) as object;
    if(intent.path==="withdrawals"&&!withdrawalInput(input,true))throw Error("Invalid withdrawal request.");
    const restored = mobileCommerceIntent(
      intent.path,input,intent.key);
    if (restored.body !== intent.body)
      throw Error("Pending commerce body is not stable.");
    return {
      version: 1, scope, path: intent.path, key: intent.key,...(accountId?{accountId}:{}),
      body: intent.body,
      ...(parsedIncident ? { incident: parsedIncident } : {}),
    };
  }

  async route(): Promise<PendingCommerceRoute | null> {
    const stored = await this.stored();
    if (!stored) return null;
    return {
      screen: stored.scope,
      selectedOrderId: stored.scope === "orders"
        ? orderFromPath(stored.path) : null,
      incidentOrderId: stored.scope === "incidents"
        ? stored.incident?.orderId ?? orderFromPath(stored.path) : null,
    };
  }

  async save(scope:PendingCommerceScope,intent:MobileCommerceIntent,incident:PendingIncidentContext|null=null):Promise<string|undefined>{
    return this.serialize(async()=>{
      const accountId=await this.account();
      const record=this.record(scope,intent,incident,accountId);
      const existing=await this.stored(accountId);
      if(existing){
        if(existing.key!==record.key||JSON.stringify(existing)!==JSON.stringify(record))throw Error("Another pending commerce intent must be resolved first.");
      }else await this.text.write(JSON.stringify(record),accountId);
      return accountId;
    });
  }
  async advance(expectedKey:string,scope:PendingCommerceScope,intent:MobileCommerceIntent,incident:PendingIncidentContext|null=null):Promise<void>{
    return this.serialize(async()=>{
      if(!commerceId(expectedKey))throw Error("Invalid prior intent key.");
      const accountId=await this.account(),existing=await this.stored(accountId);
      if(!existing||existing.key!==expectedKey)throw Error("Prior pending intent changed.");
      await this.text.write(JSON.stringify(this.record(scope,intent,incident,accountId)),accountId);
    });
  }

  async restore(
    expectedScope: PendingCommerceScope,
  ): Promise<RestoredPendingCommerce | null> {
    const stored = await this.stored();
    if (!stored || stored.scope !== expectedScope) return null;
    if (stored.path === "evidence") {
      const incident = stored.incident!;
      const base64 = await this.photos.readBase64(incident.photoUri);
      const intent = mobileCommerceIntent("evidence", {
        contentType: "image/jpeg",
        contentBase64: base64,
      }, stored.key);
      return { scope: stored.scope, intent, incident };
    }
    return {
      scope: stored.scope,
      intent: Object.freeze({
        path: stored.path, body: stored.body!, key: stored.key,
      }),
      incident: stored.incident ?? null,
    };
  }

  async clear(expectedKey:string):Promise<boolean>{
    return this.serialize(async()=>{
      if(!commerceId(expectedKey))return false;
      const accountId=await this.account();const stored=await this.stored(accountId);
      if(!stored)return true;
      if(stored.key!==expectedKey)return false;
      await this.text.remove(stored.accountId);
      if(stored.incident?.photoUri){try{await this.photos.remove(stored.incident.photoUri);}catch{/* startup cleanup handles local orphan */}}
      return true;
    });
  }

  async discardPhoto(uri: string): Promise<void> {
    await this.photos.remove(uri);
  }

  async cleanupPhotos(): Promise<void> {
    const stored = await this.stored();
    await this.photos.cleanup(stored?.incident?.photoUri ?? null);
  }
}
