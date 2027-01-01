import { NextRequest, NextResponse } from "next/server";
import { accessTokenPattern, hanaAuthApiUrl, noStore, sessionCookieName } from "../../../../../lib/server-auth";

function unavailable() {
  return NextResponse.json({ message: "شماره تأییدشده در دسترس نیست." },
    { status: 503, headers: noStore });
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get(sessionCookieName)?.value;
  if (!token || !accessTokenPattern.test(token)) {
    return NextResponse.json({ authenticated: false }, { status: 401, headers: noStore });
  }
  if (request.nextUrl.search) {
    return NextResponse.json({ message: "درخواست نامعتبر است." }, { status: 400, headers: noStore });
  }
  const url = hanaAuthApiUrl("/api/v1/seller/registration/verified-contact");
  if (!url) return unavailable();
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` },
      cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (response.status === 401) {
      return NextResponse.json({ authenticated: false }, { status: 401, headers: noStore });
    }
    if (!response.ok) return unavailable();
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || !("phone" in result) ||
      typeof result.phone !== "string" || !/^09\d{9}$/.test(result.phone)) return unavailable();
    return NextResponse.json({ phone: result.phone }, { headers: noStore });
  } catch {
    return unavailable();
  }
}
