"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {hasPublishedHennaOffer} from "../lib/published-catalog-presentation";
import styles from "./buyer-marketplace.module.css";
import { BuyerCommerceError, buyerGet, buyerPost, commerceIntent, resolveBuyerAccount,retainBuyerIntent, type BuyerCart, type CommerceIntent } from "../lib/buyer-commerce";
import {restoreWebCommerceIntent,persistWebCommerceIntent,clearWebCommerceIntent} from "../lib/web-pending-commerce";
export function BuyerProductPurchase({ productId }: { productId: string }) {
  const [error, setError] = useState<Error | null>(null);
  const [quantity, setQuantity] = useState(1), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const pending = useRef<CommerceIntent | null>(null), lock = useRef(false),actor=useRef<string|null>(null);
  const [special,setSpecial]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    setSpecial(false);
    void buyerGet<unknown>("offers?productId="+encodeURIComponent(productId),controller.signal)
      .then(result=>{if(active)setSpecial(hasPublishedHennaOffer(result,productId));}).catch(()=>{if(active)setSpecial(false);});
    return ()=>{active=false;controller.abort();};
  },[productId]);
  async function add() {
    if (lock.current) return; lock.current = true; setBusy(true); setMessage("");
    try {
      const accountId=actor.current??await resolveBuyerAccount();
      actor.current=accountId;
      if(!pending.current){
        const restored=restoreWebCommerceIntent("cart",accountId);
        if(restored){const input=JSON.parse(restored.body);if(input.productId!==productId){setMessage("درخواست قبلی مربوط به کالای دیگری است؛ از سبد خرید بررسی کنید.");return;}pending.current=restored;}
      }
      if (!pending.current) {
        const cart = await buyerGet<BuyerCart>("cart");
        const next = (cart.items.find(i => i.productId === productId)?.quantity ?? 0) + quantity;
        if (next > 999) { setMessage("تعداد هر کالا در سبد نمی‌تواند بیشتر از ۹۹۹ باشد."); return; }
        pending.current = commerceIntent(null, "cart-items", { productId, quantity: next, expectedVersion: cart.version });
      }
      persistWebCommerceIntent("cart",pending.current,accountId);await buyerPost<BuyerCart>(pending.current,accountId);if(!clearWebCommerceIntent(pending.current.key,accountId))throw Error(); pending.current = null; setMessage("کالا به سبد اضافه شد.");
    } catch (e) {
      if(e instanceof BuyerCommerceError&&!retainBuyerIntent(e)&&pending.current&&actor.current&&clearWebCommerceIntent(pending.current.key,actor.current))pending.current=null;
      setError(e instanceof Error ? e : new BuyerCommerceError(503));
    } finally { lock.current = false; setBusy(false); }
  }
  return <section className="commerce-card commerce-offers" aria-label="پیشنهادهای فروشندگان">
    <h2>پیشنهادهای فروشندگان</h2>
    {special&&<div className={styles.specialEvidence} data-testid="published-henna-offer"><strong>طرح ویژه حنا</strong><span>برای این کالا دست‌کم یک پیشنهاد ویژه تأیید شده است؛ امکان دریافت آن در فروشگاه نزدیک پس از انتخاب نشانی بررسی می‌شود.</span></div>}
    <p>قیمت و موجودی فروشگاه‌های نزدیک پس از انتخاب نشانی مشخص می‌شود.</p>
    <p className="commerce-muted">افزودن به سبد، موجودی را رزرو نمی‌کند. پیش از ثبت سفارش، قیمت و موجودی دوباره بررسی می‌شود.</p>
    {error && <div role="alert"><p>{error.message}</p>{error instanceof BuyerCommerceError && error.status === 401 ? <Link href="/auth?returnTo=%2Fcart" className="commerce-button">ورود و ادامه خرید</Link> : null}</div>}
    <div className="commerce-actions"><label>تعداد <input type="number" min={1} max={999} value={quantity} disabled={busy || pending.current !== null} onChange={e => setQuantity(Number(e.target.value))}/></label><button className="commerce-button" disabled={busy || !Number.isInteger(quantity) || quantity < 1 || quantity > 999} onClick={() => { setError(null); void add(); }}>{busy ? "در حال ثبت…" : pending.current ? "بررسی ثبت قبلی" : "افزودن به سبد"}</button></div>
    {message && <p role="status">{message}</p>}
    <Link className="commerce-button commerce-button--secondary" href="/cart">مشاهده سبد خرید</Link>
  </section>;
}
