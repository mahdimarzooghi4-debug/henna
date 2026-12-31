import * as SecureStore from "expo-secure-store";
import * as FileSystem from "expo-file-system/legacy";
import {BuyerCommerceError,commerceId} from "../../../packages/buyer-commerce/contracts.ts";
import {
  MobilePendingCommerceStore,accountScopedPendingTextStore,
  type PendingPhotoStore,
  type PendingTextStore,
} from "./pending-commerce.ts";

const pendingKey = "hana.consumer.pending-commerce.v1";
const secureOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function evidenceDirectory(): string {
  if (!FileSystem.documentDirectory)
    throw Error("Document storage unavailable.");
  return FileSystem.documentDirectory + "hana-evidence/";
}

async function ensureEvidenceDirectory() {
  const directory = evidenceDirectory();
  const info = await FileSystem.getInfoAsync(directory);
  if (!info.exists)
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  return directory;
}

function ownedEvidenceUri(uri: string) {
  try { return uri.startsWith(evidenceDirectory()); }
  catch { return false; }
}

const keyStorage={
  get:(key:string)=>SecureStore.getItemAsync(key,secureOptions),
  set:(key:string,value:string)=>SecureStore.setItemAsync(key,value,secureOptions),
  remove:(key:string)=>SecureStore.deleteItemAsync(key,secureOptions),
};
const textStore:PendingTextStore=accountScopedPendingTextStore(keyStorage,pendingKey);
const photoStore: PendingPhotoStore = {
  async readBase64(uri) {
    if (!ownedEvidenceUri(uri)) throw Error("Evidence file is not owned.");
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || info.isDirectory ||
        typeof info.size !== "number" || info.size < 12 || info.size > 40000)
      throw Error("Evidence file unavailable.");
    return FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
  },
  async remove(uri) {
    if (!ownedEvidenceUri(uri)) return;
    await FileSystem.deleteAsync(uri, { idempotent: true });
  },
  // Photo paths predate account-specific pending records. Never sweep another
  // account's still-pending evidence. Exact referenced files are removed by
  // the owning record's successful clear; a future per-account directory can
  // restore orphan sweeping without risking a different customer's evidence.
  async cleanup(_keepUri) {},

};

let accountResolver:(()=>Promise<string>)|undefined;
export function configurePendingCommerceAccountResolver(resolver:()=>Promise<string>){accountResolver=resolver;}
export const pendingCommerceStore=new MobilePendingCommerceStore(textStore,photoStore,async()=>{
  if(!accountResolver)throw Error("Pending account not configured.");
  try{return await accountResolver();}catch(e){if(e instanceof BuyerCommerceError&&e.status===401)return null;throw e;}
});

export async function legacyNativePendingQuarantined():Promise<boolean>{
  const raw=await keyStorage.get(pendingKey);if(!raw)return false;
  try{const x=JSON.parse(raw);return !commerceId(x?.accountId);}
  catch{return true;}
}

export async function persistIncidentPhoto(
  sourceUri: string,
  id: string,
): Promise<string> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(id))
    throw Error("Evidence file id invalid.");
  const source = await FileSystem.getInfoAsync(sourceUri);
  if (!source.exists || source.isDirectory ||
      typeof source.size !== "number" || source.size < 12 ||
      source.size > 40000)
    throw Error("Evidence file is outside the allowed size.");

  const destination = (await ensureEvidenceDirectory()) +
    id.toLowerCase() + ".jpg";
  await FileSystem.deleteAsync(destination, { idempotent: true });
  await FileSystem.copyAsync({ from: sourceUri, to: destination });
  const copied = await FileSystem.getInfoAsync(destination);
  if (!copied.exists || copied.isDirectory ||
      typeof copied.size !== "number" || copied.size !== source.size) {
    await FileSystem.deleteAsync(destination, { idempotent: true });
    throw Error("Evidence file could not be persisted.");
  }
  return destination;
}

export async function deleteTransientIncidentPhoto(uri: string) {
  if (!FileSystem.cacheDirectory || !uri.startsWith(FileSystem.cacheDirectory))
    return;
  await FileSystem.deleteAsync(uri, { idempotent: true });
}
