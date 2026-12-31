"use client";

import { useCallback, useEffect, useState } from "react";
import {
  StaffCommerceError,
  staffGet,
  staffIntent,
  staffPost,
  staffTime,
  supportEvidenceUrl,
  type StaffIntent,
  type StaffTicket,
} from "../../lib/staff-commerce";
import {
  restoreSupportDecisionIntent,
  subscribeSupportDecisionIntent,
} from "../../lib/web-pending-support-decision";
import {
  clearSupportOperationIntent,
  persistSupportOperationIntent,
  restoreSupportOperationIntent,
  subscribeSupportOperationIntent,
  supportOperationIntentDetails,
} from "../../lib/web-pending-support-operations";

import { ticketStateLabels,type BuyerTicketThread } from "../../../../packages/buyer-commerce/contracts.ts";

type Load =
  | { kind: "loading" }
  | { kind: "ready"; items: StaffTicket[] }
  | { kind: "error"; message: string };

function failure(error: unknown) {
  return error instanceof Error ? error.message : "پاسخ سرور تأیید نشد.";
}

export function SupportTickets({onLookupOrder}:{onLookupOrder?:(id:string)=>void}={}) {
  const [page, setPage] = useState(1);
  const [state, setState] = useState<Load>({ kind: "loading" });
  const [thread,setThread]=useState<BuyerTicketThread|null>(null);
  const [threadBusy,setThreadBusy]=useState(false);
  const [finalOutcome,setFinalOutcome]=useState<Record<string,boolean>>({});
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [evidenceReferences,setEvidenceReferences]=useState<Record<string,string>>({});
  const [nonDelivery,setNonDelivery]=useState<Record<string,boolean>>({});
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [storageFailure, setStorageFailure] = useState<string | null>(null);
  const [pendingOperationIntent, setPendingOperationIntent] =
    useState<StaffIntent | null>(null);
  const [decisionLocked, setDecisionLocked] = useState(false);

  const load = useCallback(async (requestedPage: number, signal?: AbortSignal) => {
    setState({ kind: "loading" });
    try {
      const items = await staffGet<StaffTicket[]>(
        "support", "tickets?page=" + requestedPage, signal);
      setState({ kind: "ready", items });
    } catch (error) {
      if (!signal?.aborted)
        setState({ kind: "error", message: failure(error) });
    }
  }, []);

  useEffect(() => {
    try {
      const restored = restoreSupportOperationIntent();
      setDecisionLocked(restoreSupportDecisionIntent() !== null);
      if (!restored) return;
      const details = supportOperationIntentDetails(restored);
      if (!details) throw Error();
      setPendingOperationIntent(restored);
      if (details.kind === "ticket-reply") {
        setReplies({ [details.ticketId]: details.reply });
        if(details.outcomeConfirmed)setFinalOutcome({[details.ticketId]:true});
        if(details.evidenceReference){setNonDelivery({[details.ticketId]:true});setEvidenceReferences({[details.ticketId]:details.evidenceReference});}
        setNotice(
          "یک پاسخ پشتیبانی نتیجه قطعی ندارد. همان پاسخ، کلید و بدنه برای تکرار امن بازیابی شد.");
      } else {
        setNotice(
          "یک عملیات پشتیبانی دیگر نتیجه قطعی ندارد؛ تا تعیین تکلیف آن پاسخ جدید ارسال نمی‌شود.");
      }
    } catch {
      setStorageFailure(
        "وضعیت retry امن پاسخ پشتیبانی قابل اعتماد نیست. ارسال پاسخ جدید متوقف شد.");
    }
  }, []);

  useEffect(() => subscribeSupportOperationIntent(() => {
    try {
      setPendingOperationIntent(restoreSupportOperationIntent());
    } catch {
      setStorageFailure(
        "وضعیت retry امن پاسخ پشتیبانی قابل اعتماد نیست. ارسال پاسخ جدید متوقف شد.");
    }
  }), []);

  useEffect(() => subscribeSupportDecisionIntent(() => {
    try {
      setDecisionLocked(restoreSupportDecisionIntent() !== null);
    } catch {
      setStorageFailure(
        "وضعیت retry امن تصمیم پشتیبانی قابل اعتماد نیست. ارسال پاسخ جدید متوقف شد.");
    }
  }), []);

  useEffect(() => {
    const controller = new AbortController();
    void load(page, controller.signal);
    return () => controller.abort();
  }, [load, page]);

  async function loadThread(ticketId:string,cursor?:string){
    const previous=cursor?thread:null;
    setThreadBusy(true);if(!cursor)setThread(null);
    try{
      const data=await staffGet<BuyerTicketThread>("support","tickets/"+ticketId+"/messages"+(cursor?"?cursor="+encodeURIComponent(cursor):""));
      if(data.ticketId.toLowerCase()!==ticketId.toLowerCase()||cursor&&(!previous||previous.ticketId!==ticketId||previous.nextCursor!==cursor||data.items.some(m=>previous.items.some(old=>old.id===m.id))))throw new StaffCommerceError(503);
      setThread({...data,items:previous?[...previous.items,...data.items]:data.items});
    }catch(error){setNotice(failure(error));if(error instanceof StaffCommerceError&&error.status===401)setThread(null);}
    finally{setThreadBusy(false);}
  }

  async function reply(ticket: StaffTicket) {
    const path = `tickets/${ticket.id}/reply`;
    const text = replies[ticket.id]?.trim() ?? "";
    const evidence=nonDelivery[ticket.id]?evidenceReferences[ticket.id]?.trim():undefined;
    const confirmed=!!evidence||!!finalOutcome[ticket.id];
    if(nonDelivery[ticket.id]&&(!ticket.orderId||!evidence||!/^[A-Za-z0-9._:-]{1,120}$/.test(evidence))){setNotice("مرجع معتبر بررسی عدم تحویل الزامی است.");return;}
    if (!text) {
      setNotice("متن پاسخ الزامی است.");
      return;
    }
    if (decisionLocked) {
      setNotice(
        "ابتدا تصمیم پشتیبانی قبلی تعیین تکلیف شود؛ ارسال پاسخ جدید مجاز نیست.");
      return;
    }

    const restored = pendingOperationIntent
      ? supportOperationIntentDetails(pendingOperationIntent)
      : null;
    if (pendingOperationIntent &&
        (!restored || restored.kind !== "ticket-reply" ||
          restored.ticketId !== ticket.id || restored.reply !== text || restored.evidenceReference !== evidence || !!restored.outcomeConfirmed!==confirmed)) {
      setNotice(
        "ابتدا عملیات پشتیبانی قبلی با همان ورودی تعیین تکلیف شود.");
      return;
    }

    const intent = staffIntent(pendingOperationIntent, path, {
      reply: text,
      ...(evidence?{outcomeConfirmed:true,confirmNondelivery:true,evidenceReference:evidence}:confirmed?{outcomeConfirmed:true}:{}),
    });
    try {
      persistSupportOperationIntent(intent);
    } catch {
      setStorageFailure(
        "ذخیره retry امن پاسخ پشتیبانی تأیید نشد؛ هیچ پاسخی به سرور ارسال نشد.");
      return;
    }
    setPendingOperationIntent(intent);
    setBusyPath(path);
    setNotice(null);
    try {
      const result=await staffPost<StaffTicket>("support", intent);
      if(result.id!==ticket.id||confirmed&&result.state!=="RESOLVED"||evidence&&result.resolution!=="NONDELIVERY_CONFIRMED")throw new StaffCommerceError(503);
      if (!clearSupportOperationIntent(intent.key)) {
        setStorageFailure(
          "پاسخ سرور دریافت شد، اما پاک‌سازی retry پاسخ تأیید نشد. ارسال پاسخ جدید متوقف است.");
        return;
      }
      setPendingOperationIntent(null);
      setReplies(current => ({ ...current, [ticket.id]: "" }));
      setNotice("پاسخ پشتیبانی در سرور ثبت شد.");
      await load(page);
      if(thread?.ticketId===ticket.id)await loadThread(ticket.id);
    } catch (error) {
      if (error instanceof StaffCommerceError && [401,429,503].includes(error.status)) {
        setPendingOperationIntent(intent);
        setNotice(
          "نتیجه پاسخ هنوز قطعی نیست. همان پاسخ، کلید و بدنه در این تب حفظ شده‌اند و پس از reload نیز قابل تکرار امن هستند.");
      } else {
        if (!clearSupportOperationIntent(intent.key)) {
          setStorageFailure(
            "نتیجه سرور قطعی است، اما پاک‌سازی retry پاسخ تأیید نشد. ارسال پاسخ جدید متوقف است.");
          return;
        }
        setPendingOperationIntent(null);
        setNotice(failure(error));
        if (error instanceof StaffCommerceError && error.status === 409)
          await load(page);
      }
    } finally {
      setBusyPath(null);
    }
  }

  if (storageFailure) {
    return (
      <section className="support-panel__content"
        aria-labelledby="support-tickets-title">
        <p className="form-status form-status--error" role="alert">
          {storageFailure}
        </p>
      </section>
    );
  }

  const pendingDetails = pendingOperationIntent
    ? supportOperationIntentDetails(pendingOperationIntent)
    : null;
  const globalFrozen = decisionLocked || pendingOperationIntent !== null;

  return (
    <section className="support-panel__content" aria-labelledby="support-tickets-title">
      <div className="seller-commerce__section-title">
        <div>
          <h2 id="support-tickets-title">تیکت‌های پشتیبانی</h2>
          <p>پاسخ فقط در صندوق داخلی حنا ثبت می‌شود؛ پیامک ارسال‌شده فرض نمی‌شود.</p>
        </div>
        <span>صفحه {new Intl.NumberFormat("fa-IR").format(page)}</span>
      </div>
      {notice && <p className="form-status" role="status">{notice}</p>}
      {state.kind === "loading" &&
        <p className="form-status">در حال دریافت تیکت‌ها…</p>}
      {state.kind === "error" &&
        <p className="form-status form-status--error">{state.message}</p>}
      {state.kind === "ready" && state.items.length === 0 &&
        <p className="seller-commerce__empty">تیکتی در این صفحه نیست.</p>}
      {state.kind === "ready" && state.items.map(ticket => {
        const path = `tickets/${ticket.id}/reply`;
        const pendingHere = pendingDetails?.kind === "ticket-reply" &&
          pendingDetails.ticketId === ticket.id;
        return (
          <article className="support-ticket" key={ticket.id}>
            <div className="seller-commerce__card-head">
              <div>
                <strong>{ticket.subject}</strong>{ticket.orderId&&onLookupOrder&&<button type="button" onClick={()=>onLookupOrder(ticket.orderId!)}>پیگیری ارسال همین سفارش</button>}
                <p>{staffTime(ticket.createdAtUtc)}</p>
              </div>
              <span className="seller-commerce__state">
                {ticketStateLabels[ticket.state]}
              </span>
            </div>
            {thread?.ticketId!==ticket.id&&<p className="support-ticket__message">{ticket.message}</p>}
            {ticket.catalogEvidenceId&&<a href={supportEvidenceUrl(ticket.catalogEvidenceId)} target="_blank" rel="noopener noreferrer">مشاهده تصویر پیشنهادی فروشنده</a>}
            {thread?.ticketId!==ticket.id&&ticket.reply && (
              <div className="support-incident__result">
                <strong>پاسخ ثبت‌شده</strong>
                <p>{ticket.reply}</p>
              </div>
            )}
            <button type="button" className="auth-card__secondary" disabled={threadBusy||busyPath!==null} onClick={()=>void loadThread(ticket.id)}>مشاهده گفتگو</button>
            {thread?.ticketId===ticket.id&&<>
              {thread.items.map(m=><div key={m.id} className={m.sender==="SUPPORT"?"support-incident__result":"support-ticket__message"}><strong>{m.sender==="SUPPORT"?"پشتیبانی":"درخواست‌دهنده"}</strong><p>{m.message}</p>{m.createdAtUtc&&<small>{staffTime(m.createdAtUtc)}</small>}</div>)}
              {thread.nextCursor&&<button type="button" className="auth-card__secondary" disabled={threadBusy||busyPath!==null} onClick={()=>void loadThread(ticket.id,thread.nextCursor??undefined)}>پیام‌های بیشتر</button>}
            </>}
            {ticket.state!=="RESOLVED" && (
              <div className="support-ticket__reply">
                <label className="field">
                  <span className="field__label">پاسخ پشتیبانی</span>
                  <textarea className="field__input support-incident__reason"
                    maxLength={2000}
                    value={replies[ticket.id] ?? ""}
                    disabled={globalFrozen || busyPath !== null}
                    onChange={event => setReplies(current => ({
                      ...current,
                      [ticket.id]: event.target.value,
                    }))} />
                </label>
                <label><input type="checkbox" checked={!!finalOutcome[ticket.id]||!!nonDelivery[ticket.id]} disabled={globalFrozen||busyPath!==null||!!nonDelivery[ticket.id]} onChange={event=>setFinalOutcome(current=>({...current,[ticket.id]:event.target.checked}))}/>پایان رسیدگی و اعلام نتیجه</label>
                {ticket.orderId&&!ticket.resolution&&<div><label><input type="checkbox" checked={!!nonDelivery[ticket.id]} disabled={globalFrozen||busyPath!==null} onChange={event=>setNonDelivery(current=>({...current,[ticket.id]:event.target.checked}))}/>عدم تحویل سفارش بعد از بررسی تأیید شده است</label>{nonDelivery[ticket.id]&&<label>شناسه مستند بررسی<input value={evidenceReferences[ticket.id]??""} maxLength={120} disabled={globalFrozen||busyPath!==null} onChange={event=>setEvidenceReferences(current=>({...current,[ticket.id]:event.target.value}))}/></label>}</div>}
                <button type="button" className="primary-button"
                  disabled={!replies[ticket.id]?.trim() || busyPath !== null ||
                    decisionLocked ||
                    (pendingOperationIntent !== null && !pendingHere)}
                  onClick={() => {if(!nonDelivery[ticket.id]||pendingHere||window.confirm("عدم تحویل تأیید شده و بازپرداخت کامل سفارش ثبت خواهد شد. ادامه می‌دهید؟"))void reply(ticket);}}>
                  {busyPath === path
                    ? "در حال ثبت…"
                    : pendingHere
                      ? "تکرار امن همان پاسخ"
                      : "ثبت پاسخ"}
                </button>
              </div>
            )}
          </article>
        );
      })}
      <div className="seller-commerce__pager">
        <button type="button"
          disabled={page === 1 || busyPath !== null || globalFrozen}
          onClick={() => setPage(value => Math.max(1, value - 1))}>
          صفحه قبل
        </button>
        <button type="button"
          disabled={state.kind !== "ready" ||
            state.items.length < 20 || busyPath !== null || globalFrozen}
          onClick={() => setPage(value => value + 1)}>
          صفحه بعد
        </button>
      </div>
    </section>
  );
}
