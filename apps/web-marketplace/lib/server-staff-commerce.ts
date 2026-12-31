import {validBnplAcceptance,bnplAcceptanceAcknowledged,parseBnplContracts} from "../../../packages/seller-commerce/bnpl.ts";
import {availabilityAcknowledged,ownAvailability,parseSellerAvailabilityCommand} from "../../../packages/seller-commerce/availability.ts";
import {validCatalogRequest,catalogRequestAcknowledged} from "../../../packages/seller-commerce/catalog-request.ts";
import { NextRequest, NextResponse } from "next/server";
import {
  accessTokenPattern,
  hanaAuthApiUrl,
  isSameOrigin,
  noStore,
  sessionCookieName,
} from "./server-auth";
import {
  commerceId,
  parseStaffCommerce,
  staffMessages,
  type StaffScope,
} from "./staff-commerce";

import { parseSupportShipping } from "./support-shipping";
import { parseMonoPackagingCommand, matchesMonoPackagingCommand, type MonoPackagingCommand, type StaffMonoPackagingProfile } from "./mono-packaging-contract";

async function boundedText(response: Request | Response, max: number) {
  if (!response.body) throw Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let out = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) {
        await reader.cancel();
        throw Error();
      }
      out += decoder.decode(value, { stream: true });
    }
    return out + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

async function boundedBytes(response: Response, max: number) {
  if (!response.body) throw Error();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw Error();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function failure(status: number, code = "") {
  const message = staffMessages[code] ??
    (status === 401 ? "برای ادامه وارد شوید." :
      status === 403 ? "مجوز لازم برای این پنل فعال نیست." :
        status === 404 ? "رکورد موردنظر پیدا نشد یا قابل مشاهده نیست." :
          status === 400 ? "درخواست نامعتبر است." :
            "دریافت یا ثبت اطلاعات تأیید نشد.");
  return NextResponse.json({ code, message }, { status, headers: noStore });
}

function listPage(request: NextRequest): number | null {
  if (request.nextUrl.searchParams.size === 0) return 1;
  if (request.nextUrl.searchParams.size !== 1) return null;
  const value = request.nextUrl.searchParams.get("page");
  if (!value || !/^[1-9][0-9]{0,3}$/.test(value) ||
      Number(value) > 10000) return null;
  return Number(value);
}

function routeFor(
  scope: StaffScope,
  segments: string[],
  method: "GET" | "POST",
): { upstream: string; parsePath: string; page: number } | null {
  const path = segments.join("/");
  if(scope==="seller"&&path==="bnpl-contracts")return {upstream:"/seller/bnpl-contracts",parsePath:path,page:1};
  if(scope==="seller"&&path==="availability")return {upstream:"/seller/availability",parsePath:path,page:1};
  if (method === "GET") {
    if(scope==="seller" && segments.length===3 && segments[0]==="orders" && commerceId(segments[1]) && segments[2]==="invoice")
      return {upstream:"/seller/"+path,parsePath:path,page:1};
    if (scope === "seller" && (path === "orders" || path === "returns"))
      return {
        upstream: path === "orders" ? "/seller/orders" : "/seller/incidents",
        parsePath: path,
        page: 1,
      };
    if (scope === "seller" &&
        ["offers", "service-listings", "settlements", "payout-batches", "notifications", "tickets"].includes(path))
      return {
        upstream: path === "offers" ? "/seller/offers" :
          path === "service-listings" ? "/seller/service-listings" :
          path === "settlements" ? "/seller/settlements" :
          path === "payout-batches" ? "/seller/payout-batches" :
            path === "notifications" ? "/seller/notifications" : "/me/tickets",
        parsePath: path,
        page: 1,
      };
    if (scope === "seller" && path === "mono-packaging-profiles")
      return { upstream: "/seller/mono-packaging-profiles", parsePath: path, page: 1 };
    if(scope==="seller"&&segments.length===3&&segments[0]==="tickets"&&commerceId(segments[1])&&segments[2]==="messages")
      return {upstream:"/me/"+path,parsePath:path,page:1};
    if (scope === "seller" && path === "report")
      return { upstream: "/seller/report", parsePath: path, page: 1 };
    if (scope === "support" && path === "incidents")
      return { upstream: "/support/incidents", parsePath: path, page: 1 };
    if(scope==="support"&&segments.length===3&&segments[0]==="tickets"&&commerceId(segments[1])&&segments[2]==="messages")
      return {upstream:"/support/"+path,parsePath:path,page:1};
    if (scope === "support" && path === "tickets")
      return { upstream: "/support/tickets", parsePath: path, page: 1 };
    if (scope === "support" && segments.length === 3 && segments[0] === "orders" &&
        commerceId(segments[1]) && segments[2] === "shipping")
      return { upstream: "/support/" + path, parsePath: path, page: 1 };
    if (scope === "support" && segments.length === 2 &&
        segments[0] === "evidence" && commerceId(segments[1]))
      return {
        upstream: "/evidence/" + segments[1],
        parsePath: path,
        page: 1,
      };
    return null;
  }

  if (scope === "seller" && path === "mono-packaging-profiles")
    return { upstream: "/seller/mono-packaging-profiles", parsePath: path, page: 1 };
  if (scope === "seller" && path === "catalog-requests")
    return { upstream: "/seller/catalog-requests", parsePath: path, page: 1 };
  if (scope === "seller" && path === "offers")
    return { upstream: "/seller/offers", parsePath: path, page: 1 };
  if (scope === "seller" && path === "service-listings")
    return { upstream: "/seller/service-listings", parsePath: path, page: 1 };
  if(scope==="seller"&&segments.length===3&&segments[0]==="tickets"&&commerceId(segments[1])&&segments[2]==="messages")
    return {upstream:"/me/"+path,parsePath:path,page:1};
  if (scope === "seller" && path === "tickets")
    return { upstream: "/seller/tickets", parsePath: path, page: 1 };
  if (scope === "seller" && segments.length === 3 &&
      segments[0] === "notifications" && commerceId(segments[1]) &&
      segments[2] === "read")
    return {
      upstream: "/me/notifications/" + segments[1] + "/read",
      parsePath: path,
      page: 1,
    };
  if (scope === "seller" && segments.length === 3 &&
      segments[0] === "orders" && commerceId(segments[1]) &&
      segments[2] === "state")
    return {
      upstream: "/seller/orders/" + segments[1] + "/state",
      parsePath: path,
      page: 1,
    };
  if (scope === "seller" && segments.length === 3 &&
      segments[0] === "returns" && commerceId(segments[1]) &&
      ["contact", "visit", "replacement"].includes(segments[2]))
    return {
      upstream: "/seller/item-returns/" + segments[1] + "/" + segments[2],
      parsePath: path,
      page: 1,
    };
  if (scope === "support" && segments.length === 3 &&
      segments[0] === "incidents" && commerceId(segments[1]) &&
      segments[2] === "decision")
    return {
      upstream: "/support/incidents/" + segments[1] + "/decision",
      parsePath: path,
      page: 1,
    };
  if (scope === "support" && segments.length === 3 &&
      segments[0] === "returns" && commerceId(segments[1]) &&
      segments[2] === "unavailability")
    return {
      upstream: "/support/item-returns/" + segments[1] +
        "/unavailability-decision",
      parsePath: path,
      page: 1,
    };
  if (scope === "support" && segments.length === 3 &&
      segments[0] === "tickets" && commerceId(segments[1]) &&
      segments[2] === "reply")
    return {
      upstream: "/support/tickets/" + segments[1] + "/reply",
      parsePath: path,
      page: 1,
    };
  if (scope === "support" && path === "return-sla")
    return {
      upstream: "/commerce/commands/ASSESS_RETURN_SLA",
      parsePath: path,
      page: 1,
    };
  return null;
}

export async function forwardStaffCommerce(
  request: NextRequest,
  scope: StaffScope,
  segments: string[],
  method: "GET" | "POST",
) {
  const route = routeFor(scope, segments, method);
  if (!route) return failure(404);

  const binaryEvidence = scope === "support" && method === "GET" &&
    segments[0] === "evidence";
  const supportShipping = scope === "support" && method === "GET" &&
    segments.length === 3 && segments[2] === "shipping";
  const ticketThread=(scope==="support"||scope==="seller")&&method==="GET"&&segments[0]==="tickets"&&segments[2]==="messages";
  const sellerInvoice=scope==="seller"&&method==="GET"&&segments[0]==="orders"&&segments[2]==="invoice";
  const nonPaged = sellerInvoice || ticketThread || supportShipping || (scope === "seller" && method === "GET" &&
    ["report","availability"].includes(route.parsePath));
  let page = 1;
  if(ticketThread){
    const cursor=request.nextUrl.searchParams.get("cursor");
    if(request.nextUrl.searchParams.size){
      if(request.nextUrl.searchParams.size!==1||!commerceId(cursor))return failure(400);
      route.upstream+="?cursor="+encodeURIComponent(cursor);
    }
  } else if (method === "GET" && !binaryEvidence && !nonPaged) {
    const requestedPage = listPage(request);
    if (requestedPage === null) return failure(400);
    page = requestedPage;
    route.upstream += "?page=" + page;
  } else if (request.nextUrl.searchParams.size) {
    return failure(400);
  }

  if (method === "POST" && !isSameOrigin(request)) return failure(403);
  const token = request.cookies.get(sessionCookieName)?.value;
  if (!token || !accessTokenPattern.test(token)) return failure(401);

  const packaging = scope === "seller" && route.parsePath === "mono-packaging-profiles";
  const expectedAccount = request.headers.get("X-Hana-Expected-Account");
  const boundOfferRead = scope === "seller" && method === "GET" && route.parsePath === "offers" && expectedAccount !== null;
  const boundPayoutRead=scope==="seller"&&method==="GET"&&route.parsePath==="payout-batches";
  const boundTicket=scope==="seller"&&segments[0]==="tickets"&&segments[2]==="messages";
  const catalogRequest=scope==="seller"&&route.parsePath==="catalog-requests";
  const availability=scope==="seller"&&route.parsePath==="availability";
  const bnpl=scope==="seller"&&route.parsePath==="bnpl-contracts";
  const boundSeller=scope==="seller"&&(expectedAccount!==null||catalogRequest||availability||boundPayoutRead||bnpl);
  if ((packaging || boundOfferRead || boundTicket || boundSeller) && !commerceId(expectedAccount)) return failure(400);
  let body: string | undefined;
  let key: string | undefined;
  let packagingCommand: MonoPackagingCommand | null = null;
  if (method === "POST") {
    key = request.headers.get("Idempotency-Key") ?? undefined;
    if (!commerceId(key) ||
        !request.headers.get("content-type")?.startsWith("application/json"))
      return failure(400);
    try {
      body = await boundedText(request, catalogRequest?65536:16384);
      const parsed: unknown = JSON.parse(body);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return failure(400);
      if(catalogRequest&&!validCatalogRequest(parsed))return failure(400);
      if(availability&&!parseSellerAvailabilityCommand(parsed))return failure(400);
      if(bnpl&&!validBnplAcceptance(parsed))return failure(400);
      const command=parsed as Record<string,unknown>;
      if(boundTicket&&(Object.keys(command).join(",")!=="message"||typeof command.message!=="string"||!command.message.trim()||command.message.length>2000))return failure(400);
      if(scope==="seller"&&segments[0]==="orders"&&segments[2]==="state"&&command.state==="CANCELLED"){
        if(Object.keys(command).sort().join(",")!=="expectedVersion,reason,state"||
           typeof command.expectedVersion!=="number"||!Number.isSafeInteger(command.expectedVersion)||command.expectedVersion<1||command.expectedVersion>2147483647||
           typeof command.reason!=="string"||!["STORE_CLOSED","STOCK_UNAVAILABLE","TECHNICAL_ISSUE","OTHER"].includes(command.reason))return failure(400);
      }
      if(scope==="support"&&segments[0]==="tickets"&&segments[2]==="reply"&&command.confirmNondelivery===true){
        if(Object.keys(command).sort().join(",")!=="confirmNondelivery,evidenceReference,outcomeConfirmed,reply"||
           command.outcomeConfirmed!==true||typeof command.reply!=="string"||!command.reply.trim()||command.reply.length>2000||
           typeof command.evidenceReference!=="string"||!/^[A-Za-z0-9._:-]{1,120}$/.test(command.evidenceReference))return failure(400);
      }
      if (scope === "seller" && route.parsePath === "mono-packaging-profiles") {
        packagingCommand = parseMonoPackagingCommand(parsed);
        if (!packagingCommand) return failure(400);
        // Forward the original validated bytes; do not reconstruct an idempotent command.
      }
      if (scope === "support" && route.parsePath === "return-sla") {
        if (Object.keys(parsed as Record<string, unknown>).length !== 0)
          return failure(400);
        body = "{}";
      }
    } catch {
      return failure(400);
    }
  }

  const target = hanaAuthApiUrl("/api/v1" + route.upstream);
  if (!target) return failure(503);

  try {
    if (packaging || boundOfferRead || boundTicket || boundSeller) {
      const identityTarget = hanaAuthApiUrl("/api/v1/auth/session");
      if (!identityTarget) return failure(503);
      // Same captured cookie/bearer is used for identity and the command. Do not trust caller identity.
      const identity = await fetch(identityTarget, {cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000),headers:{Accept:"application/json",Authorization:`Bearer ${token}`}});
      if (identity.status === 401) return failure(401);
      if (identity.status !== 200 || !identity.headers.get("content-type")?.includes("application/json")) return failure(503);
      const actor: unknown = JSON.parse(await boundedText(identity,4096));
      if (!actor || typeof actor !== "object" || !("accountId" in actor) || !commerceId(actor.accountId)) return failure(503);
      if (actor.accountId.toLowerCase() !== expectedAccount!.toLowerCase()) return failure(409,"PACKAGING_ACCOUNT_CHANGED");
    }
    const upstream = await fetch(target, {
      method,
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: binaryEvidence ? "image/*" : "application/json",
        Authorization: `Bearer ${token}`,
        ...((availability||bnpl)?{"X-Hana-Expected-Actor":expectedAccount!}:{}),
        ...(key ? {
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        } : {}),
      },
    });

    if (!upstream.ok) {
      const status = [400, 401, 403, 404, 409, 429].includes(upstream.status)
        ? upstream.status : 503;
      let code = "";
      if (upstream.headers.get("content-type")?.includes("application/json")) {
        try {
          const parsed: unknown = JSON.parse(await boundedText(upstream, 4096));
          if (parsed && typeof parsed === "object" &&
              "error" in parsed && typeof parsed.error === "string" &&
              Object.hasOwn(staffMessages, parsed.error))
            code = parsed.error;
        } catch {
          // Never forward arbitrary upstream detail.
        }
      }
      return failure(status, code);
    }

    if (binaryEvidence) {
      const contentType = upstream.headers.get("content-type")?.split(";")[0];
      if (!contentType ||
          !["image/png", "image/jpeg", "image/webp"].includes(contentType))
        return failure(503);
      const bytes = await boundedBytes(upstream, 40000);
      if (bytes.byteLength < 12) return failure(503);
      return new NextResponse(bytes, {
        status: 200,
        headers: {
          ...noStore,
          "Content-Type": contentType,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    }

    if (upstream.status !== 200 ||
        !upstream.headers.get("content-type")?.includes("application/json"))
      return failure(503);
    const parsed: unknown = JSON.parse(await boundedText(upstream, supportShipping ? 2048 : 512000));
    if (supportShipping) {
      const result = parseSupportShipping(parsed, segments[1]);
      return result ? NextResponse.json(result, { headers: noStore }) : failure(503);
    }
    if (packaging || boundOfferRead || boundPayoutRead) {
      const records = method === "POST" ? [parsed] : parsed && typeof parsed === "object" && "items" in parsed && Array.isArray(parsed.items) ? parsed.items : null;
      if (!records || !records.every(entry=>entry && typeof entry==="object" && "SellerId" in entry && commerceId(entry.SellerId) && entry.SellerId.toLowerCase()===expectedAccount!.toLowerCase())) return failure(503);
    }
    const result = parseStaffCommerce(
      scope, route.parsePath, method, parsed, page);
    if (result === null) return failure(503);
    if(bnpl&&(method==="GET"?parseBnplContracts(result,page,true)?.sellerId?.toLowerCase()!==expectedAccount!.toLowerCase():!bnplAcceptanceAcknowledged(result,JSON.parse(body??""),expectedAccount!)))return failure(503);
    if(availability&&(!ownAvailability(result,expectedAccount!)||(method==="POST"&&!availabilityAcknowledged(result,JSON.parse(body??""),expectedAccount!))))return failure(503);
    if(catalogRequest){const command=JSON.parse(body??"");if(!validCatalogRequest(command)||!catalogRequestAcknowledged(command,result))return failure(503);}
    if (scope === "seller" && method === "POST" &&
        segments[0] === "orders" && segments[2] === "state" &&
        (!result || typeof result !== "object" || !("id" in result) ||
          !commerceId(result.id) || result.id.toLowerCase() !== segments[1].toLowerCase()))
      return failure(503);
    if(scope==="seller"&&method==="POST"&&segments[0]==="orders"&&segments[2]==="state"&&body){const command=JSON.parse(body) as {state?:unknown;reason?:unknown};if(command.state==="CANCELLED"&&(!result||typeof result!=="object"||!("state" in result)||result.state!=="CANCELLED"||!("refundState" in result)||result.refundState!=="REFUNDED"||!("cancelledBy" in result)||result.cancelledBy!=="SELLER"||!("cancellationReason" in result)||result.cancellationReason!==command.reason))return failure(503);}
    if(scope==="support"&&method==="POST"&&segments[0]==="tickets"&&segments[2]==="reply"&&body){const command=JSON.parse(body) as {confirmNondelivery?:unknown};if(command.confirmNondelivery===true&&(!result||typeof result!=="object"||!("id" in result)||result.id!==segments[1]||!("resolution" in result)||result.resolution!=="NONDELIVERY_CONFIRMED"))return failure(503);}
    if (packagingCommand && !matchesMonoPackagingCommand(result as StaffMonoPackagingProfile, packagingCommand))
      return failure(503);
    return NextResponse.json(result, { headers: noStore });
  } catch {
    return failure(503);
  }
}
