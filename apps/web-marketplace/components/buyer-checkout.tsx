"use client";
import Link from "next/link";
import {readAllBuyerAddresses,selectedAddressId,addressTitle,addressDraft,addressSaveInput,addressResponseMatches} from "../../../packages/buyer-commerce/saved-addresses";
import { useCallback, useEffect, useRef, useState } from "react";
import { BuyerCommerceError, checkoutRetryableStatus, checkoutThrottleMessage, buyerGet, buyerPost, commerceId, commerceIntent, buyerCheckoutPolicy, buyerAddressPoint, checkoutMoney, rankBuyerComparisons, buyerComparisonLabel,buyerComparisonQuery,buyerStoreSelectionInput,buyerStoreSelectionMatchesIntent,type BuyerComparisonSort,type BuyerStoreSelection, buyerQuoteChanged, checkoutInvalidatesQuote, checkoutQuoteMatchesRequest, type BuyerAddress, type BuyerCart, type BuyerComparison, type BuyerCredit, type BuyerOrder, type BuyerQuote, type SubstituteProposal, type CommerceIntent } from "../lib/buyer-commerce";
import { parseBuyerProduct, type BuyerProduct } from "../lib/buyer-catalog";
import { BuyerCommerceStatus } from "./buyer-commerce-status";
import { CoordinateMapPicker } from "./coordinate-map-picker";
import { AddressEditIcon } from "./address-edit-icon";
import addressStyles from "./checkout-address.module.css";
import {normalizeDigits,toPersianDigits} from "../lib/normalize-digits";
import type { MapPoint } from "../../../packages/buyer-commerce/map-tiles";
import {
  clearWebCommerceIntent,
  persistWebCommerceIntent,
  restoreWebCommerceIntent,legacyBuyerPendingQuarantined,
} from "../lib/web-pending-commerce";
type Reference = { id: string; name: string };
type CheckoutData = { cart: BuyerCart; comparisons: BuyerComparison[]; addresses: BuyerAddress[]; credits: BuyerCredit[]; balanceRial: number };
export function BuyerCheckout() {
  const [sortMode,setSortMode]=useState<BuyerComparisonSort>("CHEAPEST");
  const selectedComparisonContext=useRef<{cartId:string|null;version:number;addressId:string;sortMode:BuyerComparisonSort}|null>(null);
  const [comparisonBusy,setComparisonBusy]=useState(false),[comparisonError,setComparisonError]=useState(""),[comparisonRevision,setComparisonRevision]=useState(0);
  const [quoteReviewRequired,setQuoteReviewRequired]=useState(false),[quoteReviewConfirmed,setQuoteReviewConfirmed]=useState(false),[previousTotalRial,setPreviousTotalRial]=useState<number|null>(null);
  const [data, setData] = useState<CheckoutData | null>(null), [error, setError] = useState<Error | null>(null);
  const [products, setProducts] = useState<Record<string, BuyerProduct>>({}), [seller, setSeller] = useState(""), [addressId, setAddressId] = useState(""), [purchaseType, setPurchaseType] = useState<"PERSONAL" | "LEGAL">("PERSONAL");
  const [requestedCredit,setRequestedCredit]=useState<number|null>(null),[requestedWallet,setRequestedWallet]=useState<number|null>(null);
  const [quote, setQuote] = useState<BuyerQuote | null>(null), [creditId, setCreditId] = useState(""), [disposition, setDisposition] = useState(""), [confirmed, setConfirmed] = useState(false), [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""); const intent = useRef<CommerceIntent | null>(null), lock = useRef(false);
  const [provinces, setProvinces] = useState<Reference[]>([]), [cities, setCities] = useState<Reference[]>([]), [province, setProvince] = useState(""), [city, setCity] = useState(""), [addressText, setAddressText] = useState(""), [latitude, setLatitude] = useState(""), [longitude, setLongitude] = useState(""), [locationMessage, setLocationMessage] = useState("");
  const actor = useRef<string | null>(null);
  const [identityBlocked, setIdentityBlocked] = useState("");
  const addressIdentity = useRef<string | null>(null);
  const [addressOpen,setAddressOpen]=useState(false),[addressEditing,setAddressEditing]=useState(false),[addressVersion,setAddressVersion]=useState(0),[addressLabel,setAddressLabel]=useState("");
  const locating=useRef(0);
  const load = useCallback(async (preserveSelection=false) => {
    selectedComparisonContext.current=null;setData(null); setError(null); setQuote(null);setAddressEditing(false);locating.current++;
    try {
      const [cart, addresses, credits, wallet] = await Promise.all([buyerGet<BuyerCart>("cart"), readAllBuyerAddresses(page=>buyerGet<BuyerAddress[]>(page===1?"addresses":"addresses?page="+page)), buyerGet<BuyerCredit[]>("credits"), buyerGet<{ balanceRial: number }>("wallet")]);
      const comparisons:BuyerComparison[]=[];
      setData({ cart, comparisons, addresses, credits, balanceRial: wallet.balanceRial }); if(!preserveSelection)setSeller("");setAddressId(current=>selectedAddressId(addresses,current));if(preserveSelection)setComparisonRevision(v=>v+1);
    } catch (e) { setError(e instanceof Error ? e : new BuyerCommerceError(503)); }
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    async function initialize() {
      try {
        const response = await fetch("/api/auth/session", {cache:"no-store",credentials:"same-origin",redirect:"error",signal:abort.signal});
        if(response.status === 401){if(!abort.signal.aborted)setError(new BuyerCommerceError(401));return;}
        if(!response.ok)throw Error();
        const x: unknown=await response.json();
        if(abort.signal.aborted)return;
        if(!x || typeof x!=="object" || !("authenticated" in x) || x.authenticated!==true || !("accountId" in x) || !commerceId(x.accountId))throw Error();
        const id=x.accountId.toLowerCase();
        const restored=restoreWebCommerceIntent("checkout",id);
        actor.current=id;
        if(restored){
          intent.current=restored;
          setMessage("درخواست خریدِ تأییدنشده از قبل بازیابی شد؛ همان درخواست را بررسی کنید.");
        }else if(legacyBuyerPendingQuarantined())setMessage("درخواست قدیمی با حساب نامشخص تکرار نمی‌شود؛ پیش از خرید دوباره، سابقه سفارش را بررسی کنید.");
        void load();
      } catch {
        if(!abort.signal.aborted)setIdentityBlocked("هویت حساب یا درخواست قبلی تأیید نشد. هیچ درخواست خریدی ارسال نمی‌شود. با همان حساب قبلی وارد شوید و صفحه را دوباره باز کنید.");
      }
    }
    void initialize();
    return () => { abort.abort(); actor.current=null; };
  }, [load]);
  useEffect(()=>{
    const selected=selectedComparisonContext.current;
    if(selected&&selected.cartId===data?.cart.id&&selected.version===data?.cart.version&&selected.addressId===addressId&&selected.sortMode===sortMode)return;
    selectedComparisonContext.current=null;
    setQuote(null);setComparisonError("");setData(d=>d?{...d,comparisons:[]}:d);
    if(!addressId){setSeller("");setComparisonBusy(false);return;}
    const abort=new AbortController();setComparisonBusy(true);
    void buyerGet<BuyerComparison[]>("comparison?"+buyerComparisonQuery(addressId,sortMode),abort.signal)
      .then(comparisons=>{if(!abort.signal.aborted){setData(d=>d?{...d,comparisons}:d);setSeller(current=>comparisons.some(c=>c.sellerId===current&&c.pickupAvailable&&c.available.length)?current:"");}})
      .catch(e=>{if(!abort.signal.aborted)setComparisonError(e instanceof Error?e.message:"پیشنهادها دریافت نشد.");})
      .finally(()=>{if(!abort.signal.aborted)setComparisonBusy(false);});
    return()=>abort.abort();
  },[addressId,data?.cart.id,data?.cart.version,comparisonRevision,sortMode]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (!data) return; const abort = new AbortController();
    void Promise.all(data.cart.items.map(async i => { try { const r = await fetch("/api/catalog/products/" + i.productId, { cache: "no-store", credentials: "omit", signal: abort.signal }); const p = r.ok ? parseBuyerProduct(await r.json(), i.productId) : null; return p; } catch { return null; } })).then(items => { if (!abort.signal.aborted) setProducts(Object.fromEntries(items.filter((p): p is BuyerProduct => p !== null).map(p => [p.id, p]))); });
    return () => abort.abort();
  }, [data?.cart]);
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/geography/provinces", { cache: "no-store", credentials: "omit", signal: abort.signal }).then(async r => { if (!r.ok) throw Error(); const x = await r.json(); if (!Array.isArray(x.items)) throw Error(); if (!abort.signal.aborted) setProvinces(x.items); }).catch(() => { if (!abort.signal.aborted) setLocationMessage("فهرست استان‌ها دریافت نشد؛ می‌توانید از نشانی ثبت‌شده استفاده کنید یا صفحه را دوباره دریافت کنید."); });
    return () => abort.abort();
  }, []);
  useEffect(() => {
    setCities([]); if (!province) return; const abort = new AbortController();
    void fetch("/api/geography/cities?provinceId=" + province, { cache: "no-store", credentials: "omit", signal: abort.signal }).then(async r => { if (!r.ok) throw Error(); const x = await r.json(); if (!Array.isArray(x.items)) throw Error(); if (!abort.signal.aborted) setCities(x.items); }).catch(() => { if (!abort.signal.aborted) setLocationMessage("فهرست شهرها دریافت نشد؛ استان را دوباره انتخاب کنید."); });
    return () => abort.abort();
  }, [province]);
  function resetQuote(keepReview=false) { setRequestedCredit(null);setRequestedWallet(null);setCreditId("");setQuote(null);setConfirmed(false);setDisposition("");setMessage("");setQuoteReviewConfirmed(false);if(!keepReview){setQuoteReviewRequired(false);setPreviousTotalRial(null);} }
  function invalidateQuote(){const prior=quote?.itemsTotalRial??previousTotalRial;resetQuote(true);setPreviousTotalRial(prior);setQuoteReviewRequired(true);void load(true);}
  async function run(path: string, body: unknown, onSuccess: (x: unknown) => void|Promise<void>) {
    const accountId = actor.current;
    if (!accountId || lock.current || identityBlocked) return; lock.current = true; setBusy(true); setMessage("");
    intent.current = commerceIntent(intent.current, path, body);
    try {
      persistWebCommerceIntent("checkout",intent.current,accountId);
      const result = await buyerPost(intent.current,accountId);
      if(intent.current.path==="quotes"&&!checkoutQuoteMatchesRequest(result,JSON.parse(intent.current.body)))throw new BuyerCommerceError(503);
      if(intent.current.path==="select-store"&&!buyerStoreSelectionMatchesIntent(result,JSON.parse(intent.current.body)))throw new BuyerCommerceError(503);
      if(intent.current.path==="addresses"){const input=JSON.parse(intent.current.body);if(input.expectedVersion!==undefined&&!addressResponseMatches("addresses",input,result as BuyerAddress))throw new BuyerCommerceError(503);}
      if (!clearWebCommerceIntent(intent.current.key,accountId)) throw Error();
      intent.current = null;
      await onSuccess(result);
    }
    catch (e) {
      if (e instanceof BuyerCommerceError && (e.status===401 || e.code==="CHECKOUT_ACCOUNT_CHANGED" || e.code==="CHECKOUT_ACCOUNT_REQUIRED")) {
        actor.current=null;
        setIdentityBlocked("حساب خرید تأیید نشد. درخواست قبلی حذف نشد؛ برای ادامه با همان حساب وارد شوید و صفحه را دوباره باز کنید.");
      } else if (e instanceof BuyerCommerceError && !checkoutRetryableStatus(e.status)) {
        if (intent.current && clearWebCommerceIntent(intent.current.key,accountId)) {intent.current=null;if(checkoutInvalidatesQuote(e))invalidateQuote();}
        else setIdentityBlocked("وضعیت درخواست قبلی قابل تأیید نیست؛ درخواست تازه‌ای ارسال نمی‌شود.");
      } else if (!(e instanceof BuyerCommerceError)) {
        setIdentityBlocked("وضعیت درخواست قبلی قابل تأیید نیست؛ درخواست تازه‌ای ارسال نمی‌شود.");
      }
      setMessage(e instanceof BuyerCommerceError && e.status === 429 ? checkoutThrottleMessage :
        e instanceof Error ? e.message : "ثبت درخواست تأیید نشد؛ همان درخواست را دوباره بررسی کنید.");
      if (e instanceof BuyerCommerceError && e.status === 401) setError(e);
    } finally { lock.current = false; setBusy(false); }
  }
  function beginAddressEdit(address:BuyerAddress|null){
    if(lock.current||intent.current)return;
    const draft=addressDraft(address,crypto.randomUUID());addressIdentity.current=draft.addressId;
    locating.current++;setAddressEditing(true);setAddressOpen(true);setAddressVersion(draft.expectedVersion);setAddressLabel(draft.label);
    setProvince("");setCity(draft.cityId);setAddressText(draft.text);setLatitude(draft.latitude);setLongitude(draft.longitude);setLocationMessage("");
  }
  function closeAddressEditor(){locating.current++;setAddressEditing(false);addressIdentity.current=null;setLocationMessage("");}
  function selectCheckoutAddress(next:string){
    if(lock.current||intent.current)return;
    if(next===addressId){setAddressOpen(false);return;}
    closeAddressEditor();setAddressOpen(false);selectedComparisonContext.current=null;setSeller("");resetQuote();
    setData(d=>d?{...d,comparisons:[]}:d);setComparisonBusy(true);setAddressId(next);
  }
  function locate() {
    if (!navigator.geolocation) { setLocationMessage("دریافت موقعیت در این مرورگر در دسترس نیست؛ مختصات را دستی وارد کنید."); return; }
    const request=++locating.current;
    setLocationMessage("در حال دریافت موقعیت…"); navigator.geolocation.getCurrentPosition(p => {
      if(locating.current!==request)return;setLatitude(String(p.coords.latitude)); setLongitude(String(p.coords.longitude)); setLocationMessage("موقعیت دریافت شد؛ آن را همراه نشانی بررسی کنید.");
    }, () => {if(locating.current===request)setLocationMessage("موقعیت دریافت نشد؛ اجازه موقعیت را بررسی کنید یا مختصات را دستی وارد کنید.");}, { timeout: 10000, maximumAge: 0 });
  }
  function receiveAddress(a:BuyerAddress){
    // Same-ID edits may move a location. Drop all stale comparisons and quotes,
    // and increment the revision even when addressId itself hasn't changed.
    selectedComparisonContext.current=null;closeAddressEditor();setAddressOpen(false);
    setData(d=>d?{...d,addresses:[a,...d.addresses.filter(v=>v.id!==a.id)],comparisons:[]}:d);
    setAddressId(a.id);setSeller("");resetQuote();setComparisonBusy(true);setComparisonRevision(v=>v+1);setMessage("نشانی ذخیره شد؛ فروشگاه‌ها دوباره مقایسه می‌شوند.");
  }
  function saveAddress() {
    if(!addressIdentity.current)return;
    const input=addressSaveInput({addressId:addressIdentity.current,cityId:city,text:addressText,label:addressLabel,latitude,longitude,expectedVersion:addressVersion});
    if(!input||lock.current||intent.current)return;locating.current++;
    void run("addresses",input,x=>receiveAddress(x as BuyerAddress));
  }
  function changeStore(){selectedComparisonContext.current=null;setSeller("");resetQuote();setComparisonRevision(v=>v+1);}
  function chooseStore(c:BuyerComparison){
    if(!data||!addressId||!c.available.length||!c.pickupAvailable)return;
    if(c.unavailable.length&&c.selectionFingerprint){
      const input=buyerStoreSelectionInput(data.cart,addressId,c);
      if(!input){setMessage("سبد یا پیشنهاد فروشگاه تغییر کرده است؛ دوباره مقایسه کنید.");return;}
      void run("select-store",input,x=>receiveStoreSelection(x as BuyerStoreSelection,input.addressId));
      return;
    }
    // Old servers may not return the selection fingerprint. Keep the legacy quote confirmation guard.
    setSeller(c.sellerId);resetQuote(seller===c.sellerId);document.getElementById("checkout-options")?.scrollIntoView({behavior:"smooth",block:"start"});
  }
  async function receiveStoreSelection(result:BuyerStoreSelection,selectedAddress:string){
    try{
      const current=await buyerGet<BuyerCart>("cart");
      const key=(cart:BuyerCart)=>cart.items.map(i=>i.productId+":"+i.quantity).sort().join("|");
      if(current.id!==result.cart.id||current.version!==result.cart.version||key(current)!==key(result.cart)||!data?.addresses.some(a=>a.id===selectedAddress)){
        await load();setMessage("سبد یا نشانی پس از انتخاب تغییر کرده است؛ دوباره مقایسه کنید.");return;
      }
      // The buyer has already selected this exact partial basket. Don't lose that selection because re-ranking
      // the newly reduced basket may have different top stores. A new comparison invalidates this snapshot.
      selectedComparisonContext.current={cartId:current.id,version:current.version,addressId:selectedAddress,sortMode};
      setData(d=>d?{...d,cart:current,comparisons:[result.comparison]}:d);setSeller(result.comparison.sellerId);setAddressId(selectedAddress);resetQuote();
      setMessage("فروشگاه انتخاب شد؛ اقلام ناموجود از سبد حذف شدند.");
    }catch{await load();setMessage("انتخاب ثبت شد، اما سبد تازه تأیید نشد؛ دوباره مقایسه کنید.");}
  }
  function receiveSubstitution(x:unknown,sellerId:string) {const cart=x as BuyerCart;setData(d=>d?{...d,cart,comparisons:[]}:d);setSeller(sellerId);resetQuote(true);setMessage("جایگزین با انتخاب شما به سبد اضافه شد.");}
  function chooseSubstitute(c:BuyerComparison,s:SubstituteProposal){if(!data||!addressId)return;void run("substitution",{sellerId:c.sellerId,addressId,originalProductId:s.originalProductId,offerId:s.candidate.offerId,expectedVersion:data.cart.version,expectedPriceRial:s.candidate.unitPriceRial,expectedOfferVersion:s.candidate.offerVersion,expectedPackLabel:s.packLabel},x=>receiveSubstitution(x,c.sellerId));}
  function receiveQuote(x: unknown) {const q=x as BuyerQuote;const comparison=data?.comparisons.find(c=>c.sellerId===q.sellerId);const baseline=quote??(comparison?{items:comparison.available,unavailable:comparison.unavailable,itemsTotalRial:comparison.itemsTotalRial}:null);const review=quoteReviewRequired||!baseline||buyerQuoteChanged(baseline,q);setSeller(q.sellerId);setQuoteReviewRequired(review);setQuoteReviewConfirmed(false);setPreviousTotalRial(review?(previousTotalRial??baseline?.itemsTotalRial??null):null);setRequestedCredit(null);setRequestedWallet(null);setCreditId("");setQuote(q);setDisposition(q.unavailable.length?"":"KEEP");setConfirmed(false);setNow(Date.now());}
  function placeOrder() {
    if (!quote||!policy.canPlace||addressEditing) return;
    void run("orders", { quoteId: quote.id, creditGrantId: creditId || null, unavailableDisposition: disposition, confirmUnavailable: confirmed, creditAmountRial:creditAmount,walletAmountRial:cashAmount }, x => window.location.assign("/orders/" + (x as BuyerOrder).id));
  }
  async function retryPending() {
    const pending = intent.current; if (!pending || lock.current) return;
    // Retain the exact body/key after an ambiguous response, even if the quote timer has expired.
    await run(pending.path, JSON.parse(pending.body), async x => {
      if (pending.path === "orders") window.location.assign("/orders/" + (x as BuyerOrder).id);
      else if (pending.path === "quotes") receiveQuote(x);
      else if(pending.path==="substitution")receiveSubstitution(x,JSON.parse(pending.body).sellerId);
      else if(pending.path==="select-store")await receiveStoreSelection(x as BuyerStoreSelection,JSON.parse(pending.body).addressId);
      else if(pending.path==="addresses")receiveAddress(x as BuyerAddress);
    });
  }
  const name = (id: string) => products[id]?.name ?? "نام کالا در دسترس نیست";
  const expirySeconds = quote ? Math.max(0, Math.ceil((Date.parse(quote.expiresAtUtc) - now) / 1000)) : 0;
  const policy=buyerCheckoutPolicy({quote,purchaseType,credits:data?.credits??[],products,balanceRial:data?.balanceRial??0,creditId,requestedCredit,requestedWallet,disposition,confirmed,now,quoteReviewRequired,quoteReviewConfirmed});
  const {credits:eligibleCredits,selectedCredit,creditLimit,credit:creditAmount,cash:cashAmount,gateway,valid:splitValid}=policy;
  const creditLabel=selectedCredit?.fundKind==="WELFARE"?"اعتبار رفاهی":"اعتبار حمایتی";const hasWelfare=eligibleCredits.some(c=>c.fundKind==="WELFARE");
  const coordinateInput=(raw:string)=>normalizeDigits(raw).replaceAll("٫",".");
  const parseAmount=(raw:string)=>raw===""?null:/^[0-9]+$/.test(raw)?Number(raw)*10:Number.NaN;
  const locked = busy || intent.current !== null;
  const mapPoint:MapPoint|null=buyerAddressPoint(latitude,longitude);
  const addressValid=addressIdentity.current!==null&&!!addressSaveInput({addressId:addressIdentity.current,cityId:city,text:addressText,label:addressLabel,latitude,longitude,expectedVersion:addressVersion});
  const currentAddress=data?.addresses.find(a=>a.id===addressId);
  return <main className="commerce-main" dir="rtl" data-node-id="723:2"><p className="commerce-eyebrow">خرید از حنا</p><h1>مقایسهٔ پیشنهادهای فروشندگان</h1><p className="commerce-muted">برای خرید، یک فروشگاه و نشانی را انتخاب کنید.</p><p className="commerce-notice">هر سفارش از یک فروشگاه است. فعلاً فقط دریافت حضوری فعال است؛ مقایسه و پیش‌فاکتور، موجودی را رزرو نمی‌کنند.</p>
    {identityBlocked ? <p role="alert">{identityBlocked}</p> : error ? <BuyerCommerceStatus error={error} returnTo="/checkout" retry={() => void load()}/> : !data ? <p role="status">در حال دریافت سبد و پیشنهادها…</p> : <>
      <div className="commerce-comparison-layout"><section className="commerce-card"><h2>اقلام سبد مرجع</h2>{data.cart.items.length === 0 ? <p>سبد شما خالی است.</p> : data.cart.items.map(i => <p key={i.productId}>{name(i.productId)} · تعداد: {new Intl.NumberFormat("fa-IR").format(i.quantity)}</p>)}</section><section className="commerce-card"><h2>قواعد خرید</h2><p>اقلام ناموجود فقط با تصمیم شما از سبد حذف می‌شوند.</p><p>اعتبار حمایتی برای خرید شخصی و دسته‌های مجاز قابل استفاده است.</p></section></div>
      {<section className="commerce-card" id="checkout-address"><h2>نشانی و نوع خرید</h2>
        <div className={addressStyles.summaryRow}><div className={addressStyles.summaryText} data-testid="checkout-selected-address">
          <strong>{currentAddress?addressTitle(currentAddress):"نشانی خرید را انتخاب کنید"}</strong>
          {!currentAddress&&<p>برای مقایسه فروشگاه‌های اطراف، نشانی جدید ثبت کنید.</p>}</div>
          {currentAddress&&<AddressEditIcon label="ویرایش یا تغییر نشانی" disabled={locked} expanded={addressOpen} controls="checkout-address-choices" onClick={()=>{if(addressOpen)closeAddressEditor();setAddressOpen(v=>!v);}}/>}
        </div>
        <div className={addressStyles.choices} id="checkout-address-choices" hidden={!addressOpen&&!!currentAddress}>
          {!addressEditing&&<>
           {data.addresses.map(a=><div className={addressStyles.row} key={a.id}>
             <label><input type="radio" name="checkout-saved-address" value={a.id} checked={a.id===addressId} disabled={locked} onChange={()=>selectCheckoutAddress(a.id)}/><span>{addressTitle(a)}</span></label>
             <AddressEditIcon label={"ویرایش نشانی "+(a.label||a.text)} disabled={locked||a.version===undefined} onClick={()=>beginAddressEdit(a)}/>
           </div>)}
           <button type="button" className={addressStyles.textAction} disabled={locked} onClick={()=>beginAddressEdit(null)}>+ ثبت نشانی جدید</button>
          </>}
          {addressEditing&&<div className={addressStyles.editor} data-testid="checkout-address-editor">
           <h3>{addressVersion>0?"ویرایش نشانی":"ثبت نشانی جدید"}</h3>
           <label>عنوان نشانی<input maxLength={80} value={addressLabel} disabled={locked} onChange={e=>setAddressLabel(e.target.value)}/></label>
           <div className={addressStyles.fields}><label>استان<select value={province} disabled={locked} onChange={e=>{setProvince(e.target.value);setCity("");}}><option value="">انتخاب استان</option>{provinces.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
           <label>شهر<select value={city} disabled={locked||!province} onChange={e=>setCity(e.target.value)}><option value="">انتخاب شهر</option>{city&&!cities.some(c=>c.id===city)&&<option value={city}>شهر ذخیره‌شده</option>}{cities.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
           <label className={addressStyles.full}>نشانی کامل<textarea maxLength={1000} value={addressText} disabled={locked} onChange={e=>setAddressText(e.target.value)}/></label></div>
           <button type="button" className="commerce-button commerce-button--secondary" disabled={locked} onClick={locate}>دریافت موقعیت فعلی</button>
           <CoordinateMapPicker key={addressIdentity.current} value={mapPoint} disabled={locked} label="انتخاب موقعیت نشانی خریدار روی نقشه" onChange={point=>{locating.current++;setLatitude(String(point.latitude));setLongitude(String(point.longitude));setLocationMessage("مختصات از روی نقشه انتخاب شد؛ نشانی متنی را نیز بررسی کنید.");}}/>
           <div className={addressStyles.fields}><label>عرض جغرافیایی<input dir="ltr" type="text" inputMode="decimal" value={toPersianDigits(latitude)} disabled={locked} onChange={e=>{locating.current++;const input=coordinateInput(e.target.value);if(/^-?\d*(?:\.\d*)?$/.test(input))setLatitude(input);}}/></label><label>طول جغرافیایی<input dir="ltr" type="text" inputMode="decimal" value={toPersianDigits(longitude)} disabled={locked} onChange={e=>{locating.current++;const input=coordinateInput(e.target.value);if(/^-?\d*(?:\.\d*)?$/.test(input))setLongitude(input);}}/></label></div>
           {locationMessage&&<p role="status">{locationMessage}</p>}
           <div className={addressStyles.formActions}><button type="button" className="commerce-button" disabled={locked||!addressValid} onClick={saveAddress}>ذخیره نشانی</button><button type="button" className={addressStyles.textAction} disabled={locked} onClick={closeAddressEditor}>انصراف</button></div>
          </div>}
        </div>
        <Link href="/buyer/profile">اطلاعات حساب و شرکت</Link><label>نوع خرید<select value={purchaseType} disabled={locked} onChange={e => { setPurchaseType(e.target.value as "PERSONAL" | "LEGAL"); setCreditId(""); resetQuote(); }}><option value="PERSONAL">شخصی</option><option value="LEGAL">سازمانی / حقوقی</option></select></label>
      </section>}
      {addressId && !comparisonBusy && !comparisonError && data.cart.items.length > 0 && data.comparisons.length === 0 && <section className="commerce-card"><h2>پیشنهاد قابل تأمین پیدا نشد</h2><p>در حال حاضر فروشگاهی با موجودی کافی برای اقلام سبد پیدا نشد؛ می‌توانید تعداد یا کالاها را تغییر دهید.</p></section>}
      {!addressId&&<p>ابتدا نشانی خرید را انتخاب کنید.</p>}{comparisonBusy&&<p role="status">در حال پیدا کردن فروشگاه‌های نزدیک…</p>}{comparisonError&&<p role="alert">{comparisonError}</p>}
      {addressId&&<section className="commerce-card" aria-label="معیار مقایسه فروشگاه‌ها"><div className="commerce-actions">{([["CHEAPEST","ارزان‌ترین سبد"],["COMPLETE","کامل‌ترین سبد"],["NEAREST","نزدیک‌ترین"],["FASTEST","زمان تحویل"]] as const).map(([mode,label])=><button key={mode} className="commerce-button commerce-button--secondary" disabled={locked||mode==="FASTEST"} aria-pressed={sortMode===mode} onClick={()=>{changeStore();setSortMode(mode);}}>{label}</button>)}</div><p className="commerce-muted">زمان تحویل پس از اتصال و تأیید مونو فعال می‌شود؛ سه فروشگاه برتر برای معیار انتخابی نمایش داده می‌شوند.</p></section>}
      {seller&&selectedComparisonContext.current&&<button className="commerce-button commerce-button--secondary" disabled={locked} onClick={changeStore}>تغییر فروشگاه</button>}
      {rankBuyerComparisons(data.comparisons,sortMode).map((c,index) => <section className="commerce-card" key={c.sellerId}><h2>{c.storeName}</h2><p>{new Intl.NumberFormat("fa-IR").format(c.distanceMeters/1000)} کیلومتر فاصله مستقیم</p>{c.available.map(i => <article className="commerce-item" key={i.productId}><h3>{name(i.productId)}</h3><p>تعداد: {new Intl.NumberFormat("fa-IR").format(i.quantity)} · قیمت هر عدد: {checkoutMoney(i.unitPriceRial)}</p></article>)}{c.unavailable.length > 0 && <p className="commerce-muted">ناموجود: {c.unavailable.map(i => name(i.productId)).join("، ")}</p>}{c.substitutes?.map(s=><article className="commerce-item" key={s.originalProductId+s.candidate.offerId}><h3>جایگزین پیشنهادی برای {name(s.originalProductId)}</h3><p>{s.productName} · {s.packLabel} · تعداد {new Intl.NumberFormat("fa-IR").format(s.candidate.quantity)} · {checkoutMoney(s.candidate.unitPriceRial)} هر عدد</p><button className="commerce-button commerce-button--secondary" disabled={locked||comparisonBusy||!c.pickupAvailable} onClick={()=>chooseSubstitute(c,s)}>تأیید جایگزینی با این کالا</button></article>)}{c.unavailable.length>0&&c.selectionFingerprint&&<p className="commerce-muted">با انتخاب این فروشگاه، اقلام ناموجودی که جایگزین نشده‌اند از سبد حذف می‌شوند.</p>}<p>{buyerComparisonLabel(c,index,sortMode)}: <strong>{checkoutMoney(c.itemsTotalRial)}</strong></p><button className="commerce-button" disabled={locked || comparisonBusy || !c.pickupAvailable || !c.available.length} aria-pressed={seller === c.sellerId} onClick={() => chooseStore(c)}>{!c.pickupAvailable?"دریافت حضوری فعال نیست":seller === c.sellerId ? "فروشگاه انتخاب شده" : "انتخاب این فروشگاه"}</button></section>)}
      {seller&&<section className="commerce-card" id="checkout-options"><h2>روش دریافت</h2><p>حضوری از فروشگاه</p><button className="commerce-button" disabled={locked || addressEditing || comparisonBusy || !seller || !addressId || !data.comparisons.some(c=>c.sellerId===seller&&c.pickupAvailable&&c.available.length)} onClick={() => void run("quotes", { sellerId: seller, addressId, purchaseType, fulfillmentMode: "PICKUP" }, receiveQuote)}>دریافت پیش‌فاکتور</button></section>}
      {quote && <section className="commerce-card commerce-quote"><h2>بازبینی و ثبت سفارش</h2>{quote.items.map(i => <p key={i.productId}>{name(i.productId)} · {new Intl.NumberFormat("fa-IR").format(i.quantity)} عدد · {checkoutMoney(i.quantity * i.unitPriceRial)}</p>)}<p>جمع سفارش: <strong>{checkoutMoney(quote.itemsTotalRial)}</strong></p><p role="status">{expirySeconds > 0 ? `اعتبار پیش‌فاکتور: ${new Intl.NumberFormat("fa-IR").format(expirySeconds)} ثانیه` : "پیش‌فاکتور منقضی شده؛ پیش‌فاکتور تازه بگیرید."}</p>
        {quoteReviewRequired&&<div className="commerce-notice"><p>پیش‌فاکتور به‌روز شد؛ قیمت و اقلام جدید را بررسی کنید.{previousTotalRial!==null?` جمع قبلی: ${checkoutMoney(previousTotalRial)}`:""}</p><label><input type="checkbox" checked={quoteReviewConfirmed} disabled={locked} onChange={e=>setQuoteReviewConfirmed(e.target.checked)}/>قیمت و اقلام جدید را تأیید می‌کنم</label></div>}
        {purchaseType === "PERSONAL" && <label>{hasWelfare?"اعتبار خرید":"اعتبار حمایتی"}<select aria-label={hasWelfare?"اعتبار خرید":"اعتبار حمایتی"} disabled={locked} value={creditId} onChange={e => {setCreditId(e.target.value);setRequestedCredit(null);setRequestedWallet(null);}}><option value="">{hasWelfare?"بدون استفاده از اعتبار":"بدون استفاده از اعتبار حمایتی"}</option>{eligibleCredits.map(c => <option value={c.id} key={c.id}>{c.fundKind==="WELFARE"?"رفاهی · ":hasWelfare?"حمایتی · ":""}{checkoutMoney(c.availableRial)} · تا {new Date(c.expiresAtUtc).toLocaleDateString("fa-IR")}</option>)}</select></label>}
        <p className="commerce-muted">کد تخفیف و کالابرگ فعلاً قابل استفاده نیستند.</p>
        {selectedCredit&&<label>مبلغ {creditLabel} (تومان)<input type="number" dir="ltr" min={0} step={1} max={Math.floor(creditLimit/10)} disabled={locked} placeholder={checkoutMoney(creditLimit)} value={requestedCredit===null?"":requestedCredit/10} onChange={e=>{setRequestedCredit(parseAmount(e.target.value));setRequestedWallet(null);}}/></label>}
        <p>سهم {creditLabel}: {checkoutMoney(creditAmount)}</p><p>موجودی کیف پول نقدی: {checkoutMoney(data.balanceRial)}</p>
        <label>مبلغ از کیف پول (تومان)<input type="number" min={0} step={1} dir="ltr" max={Math.floor(Math.min(data.balanceRial,quote.itemsTotalRial-creditAmount)/10)} disabled={locked} placeholder={checkoutMoney(cashAmount)} value={requestedWallet===null?"":requestedWallet/10} onChange={e=>setRequestedWallet(parseAmount(e.target.value))}/></label>
        <p>سهم کیف پول: {checkoutMoney(cashAmount)}</p><p>پرداخت اعتباری (BNPL): در دسترس نیست</p><p>مانده برای درگاه: {checkoutMoney(gateway)}</p>{(!splitValid||gateway>0)&&<p role="alert">{!splitValid?"مبالغ انتخابی معتبر نیستند.":"مانده پرداخت نشده؛ درگاه هنوز فعال نیست."}</p>}
        {quote.unavailable.length>0&&<button className="commerce-button commerce-button--secondary" disabled={locked} onClick={invalidateQuote}>بررسی جایگزین همین فروشگاه</button>}
        {quote.unavailable.length > 0 && <fieldset disabled={locked}><legend>اقلام ناموجود</legend><p>{quote.unavailable.map(i => name(i.productId)).join("، ")}</p><label><input type="radio" name="unavailable" checked={disposition === "KEEP"} onChange={() => {setDisposition("KEEP");setConfirmed(false);}}/>در سبد بمانند</label><label><input type="radio" name="unavailable" checked={disposition === "REMOVE"} onChange={() => {setDisposition("REMOVE");setConfirmed(false);}}/>بعد از خرید از سبد حذف شوند</label><label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>خرید فقط اقلام موجود را تأیید می‌کنم</label></fieldset>}
        <button className="commerce-button" disabled={locked || addressEditing || !policy.canPlace} onClick={placeOrder}>ثبت سفارش و کسر مبلغ</button>
      </section>}
      {message && <p className="commerce-notice" role="alert">{message}</p>}{intent.current && <section className="commerce-card"><p>نتیجه درخواست قبلی هنوز تأیید نشده است. برای جلوگیری از ثبت دوباره، همان درخواست را بررسی کنید.</p><button className="commerce-button" disabled={busy} onClick={() => void retryPending()}>بررسی نتیجه درخواست قبلی</button><Link href="/orders" className="commerce-button commerce-button--secondary">سفارش‌های من</Link></section>}
    </>}
    {!intent.current &&
      <Link href="/cart" className="commerce-button commerce-button--secondary">بازگشت به سبد مرجع</Link>}
  </main>;
}
