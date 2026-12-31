import {headers} from "next/headers";
/** Opt-in, backend-free review service; never authorizes real APIs. */
export async function canShowReviewBuyerFlow(){
 if(process.env.NEXT_PUBLIC_HANA_LANDING_CART_PREVIEW!=="true"||process.env.HANA_API_BASE_URL)return false;
 const host=(await headers()).get("host")?.toLowerCase()??"";
 return host==="henna-main-review.onrender.com"||host==="hennamarket.ir"||
 (process.env.HANA_BUYER_REVIEW_TEST==="1"&&/^(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/.test(host));
}
export async function canShowBuyerPanelPreview(mode:unknown){
 if(mode!=="preview")return false;
 if(await canShowReviewBuyerFlow())return true;
 const host=(await headers()).get("host")?.toLowerCase()??"";
 return host==="henna-stage.onrender.com"||/^(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/.test(host);
}