import * as SecureStore from "expo-secure-store";
import * as FileSystem from "expo-file-system/legacy";
import type {PendingStore} from "./seller-commerce.ts";
const marker="catalog-pending-file:v1";
export function sellerPendingStore(key:string,options:SecureStore.SecureStoreOptions):PendingStore{
 const path=()=>{if(!FileSystem.documentDirectory)throw Error("Pending storage unavailable");return FileSystem.documentDirectory+"hana-seller-catalog-pending.json";};
 return {
  async read(){const raw=await SecureStore.getItemAsync(key,options);return raw===marker?FileSystem.readAsStringAsync(path()):raw;},
  async write(raw){if(raw.length>12000){const file=path();await FileSystem.writeAsStringAsync(file,raw);if(await FileSystem.readAsStringAsync(file)!==raw)throw Error("Pending storage failed");await SecureStore.setItemAsync(key,marker,options);}else await SecureStore.setItemAsync(key,raw,options);},
  async remove(){await SecureStore.deleteItemAsync(key,options);if(FileSystem.documentDirectory)await FileSystem.deleteAsync(path(),{idempotent:true}).catch(()=>{});}
 };
}
