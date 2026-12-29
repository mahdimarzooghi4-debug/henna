"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BuyerCommerceError,
  buyerGet,
  buyerPost,resolveBuyerAccount,retainBuyerIntent,
  commerceIntent,
  checkoutMoney,withdrawalPending,withdrawalStateLabel,withdrawalResponseMatchesIntent,commerceId,
  type BuyerWallet,
  type BuyerWithdrawal,type BuyerWithdrawalDestinations,
  type CommerceIntent,
} from "../lib/buyer-commerce";
import {
  clearWebCommerceIntent,
  persistWebCommerceIntent,
  restoreWebCommerceIntent,legacyBuyerPendingQuarantined,
} from "../lib/web-pending-commerce";

type Load<T> =
  | { kind:"loading" }
  | { kind:"ready"; value:T }
  | { kind:"error"; message:string };

function message(error:unknown){
  return error instanceof Error?error.message:"دریافت اطلاعات کیف پول تأیید نشد.";
}

export function BuyerWalletCenter(){
  const [wallet,setWallet]=useState<Load<BuyerWallet>>({kind:"loading"});
  const [withdrawals,setWithdrawals]=useState<
    Load<{items:BuyerWithdrawal[];page:number}>
  >({kind:"loading"});
  const [page,setPage]=useState(1);
  const [amount,setAmount]=useState("");
  const [destination,setDestination]=useState("");
  const [destinations,setDestinations]=useState<BuyerWithdrawalDestinations|null>(null);
  const [pending,setPending]=useState<CommerceIntent|null>(null);
  const [busy,setBusy]=useState(true);
  const [notice,setNotice]=useState("");
  const mounted=useRef(true),actor=useRef<string|null>(null);

  const load=useCallback(async(signal?:AbortSignal)=>{
    setWallet({kind:"loading"});
    setWithdrawals({kind:"loading"});
    setDestinations(null);
    try{
      const [walletValue,items,verified]=await Promise.all([
        buyerGet<BuyerWallet>("wallet",signal),
        buyerGet<BuyerWithdrawal[]>("withdrawals?page="+page,signal),
        buyerGet<BuyerWithdrawalDestinations>("withdrawal-destinations",signal).catch(error=>{if(error instanceof BuyerCommerceError&&error.status===401)throw error;return {available:false,destinations:[]};}),
      ]);
      if(signal?.aborted)return;
      setWallet({kind:"ready",value:walletValue});
      setWithdrawals({kind:"ready",value:{items,page}});
      setDestinations(verified);
      setDestination(value=>verified.destinations.some(item=>item.id===value)?value:"");
    }catch(error){
      if(signal?.aborted)return;
      const text=message(error);
      setWallet({kind:"error",message:text});
      setWithdrawals({kind:"error",message:text});
    }
  },[page]);

  useEffect(()=>{
    mounted.current=true;
    const abort=new AbortController();
    void (async()=>{try{
      const accountId=await resolveBuyerAccount(abort.signal);if(abort.signal.aborted)return;
      const restored=restoreWebCommerceIntent("wallet",accountId);actor.current=accountId;
      if(restored){
        setPending(restored);
        if(restored.path==="withdrawals"){
          const body=JSON.parse(restored.body) as Record<string,unknown>;
          if(typeof body.amountRial==="number")setAmount(body.amountRial%10===0?String(body.amountRial/10):"");
          if(commerceId(body.verifiedDestinationId))setDestination(body.verifiedDestinationId);
        }
        setNotice(
          "یک درخواست برداشت با نتیجه نامشخص از همین تب بازیابی شد؛ فقط همان درخواست قابل تکرار است.");
      }else if(legacyBuyerPendingQuarantined())setNotice("درخواست قدیمی با حساب نامشخص تکرار نمی‌شود؛ پیش از اقدام دوباره، سابقه درخواست‌ها را بررسی کنید.");
      setBusy(false);
    }catch{
      if(abort.signal.aborted)return;
      setBusy(true);
      setNotice(
        "وضعیت درخواست قبلی قابل تأیید نیست؛ برای جلوگیری از جابه‌جایی تکراری وجه، عملیات نوشتنی قفل شده است.");
    }
    })();return()=>{abort.abort();mounted.current=false;actor.current=null;};
  },[]);

  useEffect(()=>{
    const controller=new AbortController();
    void load(controller.signal);
    return()=>controller.abort();
  },[load]);

  const mutate=useCallback(async(intent:CommerceIntent,success:string)=>{
    const accountId=actor.current;if(!accountId)return;
    setBusy(true);setNotice("");
    try{
      persistWebCommerceIntent("wallet",intent,accountId);
      setPending(intent);
      const result=await buyerPost(intent,accountId);
      if(!withdrawalResponseMatchesIntent(result,intent.path,intent.body))throw new BuyerCommerceError(503);
      if(!clearWebCommerceIntent(intent.key,accountId))throw Error();
      if(!mounted.current)return;
      setPending(null);
      setNotice(success);
      if(intent.path==="withdrawals"){setAmount("");setDestination("");}
      await load();
    }catch(error){
      if(!mounted.current)return;
      const normalized=error instanceof BuyerCommerceError
        ?error:new BuyerCommerceError(503);
      if(retainBuyerIntent(normalized)){
        setPending(intent);
        setNotice(
          "نتیجه درخواست قطعی نیست؛ همان درخواست را دوباره بزنید تا کلید و بدنه بدون تغییر تکرار شوند.");
      }else{
        if(!clearWebCommerceIntent(intent.key,accountId)){setNotice("درخواست قبلی قابل پاک‌سازی نیست.");return;}
        setPending(null);
        setNotice(normalized.message);
        if(normalized.status===409)await load();
      }
    }finally{
      if(mounted.current)setBusy(false);
    }
  },[load]);

  const balance=wallet.kind==="ready"?wallet.value.balanceRial:null;
  const amountRial=Number(amount)*10;
  const canRequest=!pending&&!busy&&balance!==null&&
    /^[0-9]{1,14}$/.test(amount)&&Number.isSafeInteger(amountRial)&&amountRial>0&&amountRial<=balance&&
    destinations?.available===true&&destinations.destinations.some(item=>item.id===destination);
  const requestWithdrawal=()=>{
    if(!canRequest)return;
    void mutate(commerceIntent(null,"withdrawals",{
      amountRial,verifiedDestinationId:destination,
    }),
    "درخواست برداشت برای بررسی واحد مالی ثبت شد؛ انتقال بانکی هنوز انجام نشده است.");
  };

  const cancel=(item:BuyerWithdrawal)=>{
    if(pending||busy||!withdrawalPending(item.state))return;
    void mutate(
      commerceIntent(null,"withdrawals/"+item.id+"/cancel",{}),
      "درخواست برداشت لغو شد و مبلغ به کیف پول نقدی برگشت.",
    );
  };

  const retry=()=>{
    if(!pending||busy)return;
    void mutate(pending,pending.path==="withdrawals"
      ?"درخواست برداشت ثبت شد؛ وضعیت آن را در سابقه برداشت‌ها پیگیری کنید. انتقال بانکی هنوز انجام نشده است."
      :"درخواست برداشت لغو شد و مبلغ به کیف پول نقدی برگشت.");
  };

  return(
    <main className="buyer-wallet">
      <header className="buyer-wallet__header">
        <div>
          <p className="seller-panel__eyebrow">حساب خریدار</p>
          <h1>کیف پول و درخواست برداشت</h1>
          <p>
            موجودی نقدی خود را ببینید و درخواست برداشت به شبای تأییدشده خودتان ثبت کنید.
          </p>
        </div>
        <div className="buyer-wallet__actions">
          <Link href="/account" className="auth-card__secondary">
            اعلان‌ها و پشتیبانی
          </Link>
          <Link href="/" className="auth-card__secondary">فروشگاه</Link>
        </div>
      </header>

      {notice&&<p role="status" className="form-status buyer-wallet__notice">
        {notice}
      </p>}

      {pending&&(
        <section className="buyer-account__pending">
          <strong>یک عملیات مالی با نتیجه نامشخص دارید.</strong>
          <p>
            تا تعیین نتیجه، عملیات مالی دیگری ارسال نمی‌شود.
          </p>
          <button type="button" className="primary-button"
            disabled={busy} onClick={retry}>
            {busy?"در حال بررسی…":"تکرار امن همان درخواست"}
          </button>
        </section>
      )}

      <section className="buyer-wallet__grid">
        <article className="buyer-wallet__panel">
          <h2>موجودی نقدی</h2>
          {wallet.kind==="loading"&&
            <p className="form-status">در حال دریافت موجودی…</p>}
          {wallet.kind==="error"&&
            <p className="form-status form-status--error" role="alert">
              {wallet.message}{" "}
              <Link href="/auth?returnTo=/wallet">ورود به حنا</Link>
            </p>}
          {balance!==null&&(
            <strong className="buyer-wallet__balance">{checkoutMoney(balance)}</strong>
          )}

          <h3>درخواست برداشت</h3>
          <label className="field">
            <span className="field__label">مبلغ، تومان</span>
            <input className="field__input" inputMode="numeric"
              value={amount} maxLength={14}
              disabled={busy||pending!==null||!destinations?.available||!destinations.destinations.length}
              onChange={event=>{const digits=event.target.value.replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632));if(/^[0-9]{0,14}$/.test(digits))setAmount(digits);}}
              placeholder="مثلاً ۵۰٬۰۰۰"/>
          </label>
          <label className="field">
            <span className="field__label">شبای تأییدشده متعلق به شما</span>
            <select className="field__input" value={destination}
              disabled={busy||pending!==null||!destinations?.available||!destinations.destinations.length}
              onChange={event=>setDestination(event.target.value)}>
              <option value="">شبای مقصد را انتخاب کنید</option>
              {destinations?.destinations.map(item=><option key={item.id} value={item.id}>شبا، چهار رقم آخر: {Number(item.ibanLastFour).toLocaleString("fa-IR",{minimumIntegerDigits:4,useGrouping:false})}</option>)}
            </select>
          </label>
          {!destinations?<p className="buyer-wallet__boundary">در حال بررسی حساب‌های بانکی…</p>:
            !destinations.available?<p className="buyer-wallet__boundary">ثبت و تأیید مالکیت شبا فعلاً در دسترس نیست. تا زمان تأیید، برداشتی ثبت نمی‌شود و موجودی نقدی شما محفوظ است.</p>:
            !destinations.destinations.length?<p className="buyer-wallet__boundary">شبای تأییدشده‌ای ندارید. برای برداشت، ابتدا مالکیت حساب بانکی شما باید تأیید شود.</p>:null}
          <p className="buyer-wallet__boundary">
            فقط موجودی نقدی قابل برداشت است، نه اعتبار حمایتی. پس از تأیید شبا و ثبت درخواست، مبلغ برای بررسی واحد مالی کنار گذاشته می‌شود.
          </p>
          <button type="button" className="primary-button"
            disabled={!canRequest}
            onClick={requestWithdrawal}>
            ثبت درخواست برداشت
          </button>
        </article>

        <article className="buyer-wallet__panel">
          <div className="seller-commerce__section-title">
            <h2>سابقه برداشت</h2>
            <span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span>
          </div>
          {withdrawals.kind==="loading"&&
            <p className="form-status">در حال دریافت درخواست‌ها…</p>}
          {withdrawals.kind==="error"&&
            <p className="form-status form-status--error" role="alert">
              {withdrawals.message}
            </p>}
          {withdrawals.kind==="ready"&&!withdrawals.value.items.length&&
            <p className="seller-commerce__empty">درخواست برداشتی ندارید.</p>}
          {withdrawals.kind==="ready"&&withdrawals.value.items.map(item=>(
            <article className="buyer-wallet__withdrawal" key={item.id}>
              <div>
                <strong>{checkoutMoney(item.amountRial)}</strong>
                <p>
                  {withdrawalStateLabel(item.state)}
                  {item.slaEscalated?" · نیازمند پیگیری":""}
                </p>
              </div>
              <dl>
                <div><dt>ثبت درخواست</dt><dd>
                  {new Intl.DateTimeFormat("fa-IR",{
                    dateStyle:"medium",timeStyle:"short",
                  }).format(new Date(item.requestedAtUtc))}
                </dd></div>
                <div><dt>مهلت بررسی</dt><dd>
                  {new Intl.DateTimeFormat("fa-IR",{
                    dateStyle:"medium",timeStyle:"short",
                  }).format(new Date(item.dueAtUtc))}
                </dd></div>
              </dl>
              {item.ibanLastFour&&<p>شبا، چهار رقم آخر: {Number(item.ibanLastFour).toLocaleString("fa-IR",{minimumIntegerDigits:4,useGrouping:false})}</p>}
              {withdrawalPending(item.state)&&(
                <button type="button" className="seller-commerce__refresh"
                  disabled={busy||pending!==null}
                  onClick={()=>cancel(item)}>
                  لغو درخواست و آزادسازی مبلغ
                </button>
              )}
            </article>
          ))}
          <div className="seller-commerce__pager">
            <button type="button"
              disabled={page===1||busy||pending!==null}
              onClick={()=>setPage(value=>value-1)}>صفحه قبل</button>
            <button type="button"
              disabled={withdrawals.kind!=="ready"||
                withdrawals.value.items.length<20||busy||pending!==null}
              onClick={()=>setPage(value=>value+1)}>صفحه بعد</button>
          </div>
        </article>
      </section>
    </main>
  );
}
