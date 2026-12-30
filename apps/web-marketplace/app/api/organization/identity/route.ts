import {NextRequest,NextResponse} from "next/server";
import {accessTokenPattern,hanaAuthApiUrl,noStore,sessionCookieName} from "../../../../lib/server-auth";
import {row,uuid} from "../../../../lib/workforce-contract";
export async function GET(request:NextRequest){
 const fail=(status:number)=>NextResponse.json({message:"دریافت مشخصات حساب تأیید نشد."},{status,headers:noStore});
 if(request.nextUrl.searchParams.size)return fail(400);
 const token=request.cookies.get(sessionCookieName)?.value;if(!token||!accessTokenPattern.test(token))return fail(401);
 const url=hanaAuthApiUrl("/api/v1/organization/identity");if(!url)return fail(503);
 try{const r=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000),headers:{Authorization:"Bearer "+token,Accept:"application/json"}});if(!r.ok)return fail([401,403,404].includes(r.status)?r.status:503);
 const raw=await r.text();if(raw.length>4096)return fail(503);const x=row(JSON.parse(raw));if(!x||!uuid(x.accountId)||!(x.displayName===null||typeof x.displayName==="string"&&x.displayName.trim()&&x.displayName.length<=120&&!/[\u0000-\u001f\u007f]/.test(x.displayName))||x.jobTitle!=="مدیر سازمان")return fail(503);
 return NextResponse.json({accountId:x.accountId,displayName:x.displayName,jobTitle:x.jobTitle},{headers:noStore});
 }catch{return fail(503);}
}
