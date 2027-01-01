"use client";

import { useEffect, useState } from "react";
import styles from "./landing-add-button.module.css";
import {
  addLandingPreviewProduct, readLandingPreviewCart, setLandingPreviewQuantity,
  removeLandingPreviewProduct, LANDING_CART_PRODUCTS, LANDING_PREVIEW_CART_EVENT,
} from "../lib/landing-preview-products";

const format=(value:number)=>new Intl.NumberFormat("fa-IR").format(value);

// Keep the past stayOnPage prop for existing callers. Review quantity changes
// never navigate away from the card; they update the same persisted cart.
export function LandingAddButton({ productId, className, messageClassName }: {
  productId:string;
  className?:string;
  messageClassName:string;
  stayOnPage?:boolean;
}) {
  const [message,setMessage]=useState("");
  const [quantity,setQuantity]=useState(0);
  const title=LANDING_CART_PRODUCTS.find(item=>item.id===productId)?.title??"کالا";
  useEffect(()=>{
    const sync=()=>setQuantity(readLandingPreviewCart().find(i=>i.productId===productId)?.quantity??0);
    sync();
    window.addEventListener(LANDING_PREVIEW_CART_EVENT,sync);
    window.addEventListener("storage",sync);
    return ()=>{window.removeEventListener(LANDING_PREVIEW_CART_EVENT,sync);window.removeEventListener("storage",sync);};
  },[productId]);
  const changed=()=>{
    setQuantity(readLandingPreviewCart().find(i=>i.productId===productId)?.quantity??0);
    window.dispatchEvent(new Event(LANDING_PREVIEW_CART_EVENT));
  };
  function increase(){
    setMessage("");
    const result=addLandingPreviewProduct(productId);
    if(result==="added")changed();
    else if(result==="limit")setMessage("حداکثر تعداد این کالا در سبد ۹۹ عدد است.");
    else setMessage("ذخیره سبد در این مرورگر ممکن نشد.");
  }
  function decrease(){
    setMessage("");
    const current=readLandingPreviewCart().find(i=>i.productId===productId)?.quantity??0;
    if(current===0){changed();return;}
    if(current===1?removeLandingPreviewProduct(productId):setLandingPreviewQuantity(productId,current-1))changed();
    else setMessage("ذخیره سبد در این مرورگر ممکن نشد.");
  }
  return <>
    {quantity===0?<button type="button" className={className} onClick={increase}
      data-testid="preview-product-add" data-product-id={productId}>افزودن +</button>:
      <div className={styles.stepper} dir="rtl" data-testid="preview-product-quantity" data-product-id={productId} role="group" aria-label={"تعداد "+title}>
        <button type="button" onClick={increase} disabled={quantity>=99} aria-label={"افزایش تعداد "+title}>+</button>
        <span aria-live="polite">{format(quantity)}</span>
        <button type="button" onClick={decrease} aria-label={"کاهش تعداد "+title}>−</button>
      </div>}
    {message&&<span role="status" className={messageClassName}>{message}</span>}
  </>;
}
