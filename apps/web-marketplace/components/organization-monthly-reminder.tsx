"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
export function OrganizationMonthlyReminder({id,name}:{id:string;name:string}){
 const [status,setStatus]=useState<"loading"|"due"|"confirmed"|"unavailable">("loading");
 useEffect(()=>{let active=true;void fetch("/api/organization/roster/"+id+"/monthly-support?summary=true",{cache:"no-store"}).then(async r=>{if(!r.ok)throw Error();return r.json()}).then(v=>{if(active)setStatus(v.confirmed===true?"confirmed":v.confirmed===false?"due":"unavailable")}).catch(()=>{if(active)setStatus("unavailable")});return()=>{active=false}},[id]);
 if(status==="loading"||status==="confirmed")return null;
 return <section className="organization-portal__panel" role="status"><h2>بازبینی ماهانه مددجویان</h2><p>{name}: {status==="due"?"فهرست و اطلاعات این ماه نیاز به تأیید دارد. تخصیص جدید تا تأیید متوقف است.":"وضعیت تأیید ماهانه قابل بررسی نیست."}</p><Link className="primary-button" href={"/organization/roster?organization="+id}>بررسی و تأیید فهرست ←</Link></section>;
}
