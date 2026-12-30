"use client";
import type {ReactNode} from "react";
import Link from "next/link";
import {usePathname} from "next/navigation";
import styles from "./organization-shell.module.css";
import {OrganizationSignOut} from "./organization-sign-out";
const tabs=[
 {label:"داشبورد",short:"داشبورد",href:"/organization",icon:"M3 10 12 3l9 7v11H3z M9 21v-7h6v7"},
 {label:"افراد سازمان",short:"افراد",href:"/organization/roster",icon:"M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M2 21v-3a7 7 0 0 1 14 0v3 M17 5a3 3 0 0 1 0 6m5 10v-3a6 6 0 0 0-5-6"},
 {label:"طرح‌های اعتبار",short:"طرح‌ها",href:"/organization/programs",icon:"M5 3h14v18H5z M8 8h8M8 12h8M8 16h6"},
 {label:"امور مالی",short:"مالی",href:"/organization/finance",icon:"M3 5h18v14H3z M3 10h18M7 15h4"},
 {label:"گزارش‌ها",short:"گزارش‌ها",href:"/organization/reports",icon:"M3 3v18h18M8 17v-6m5 6V7m5 10V4"},
 {label:"پشتیبانی",short:"پشتیبانی",href:"/organization/support",icon:"M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01"},
] as const;
const icon=(d:string)=><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg>;
function current(path:string,href:string){
 if(href==="/organization")return path===href;
 if(href==="/organization/reports"&&path.startsWith("/organization/usage"))return true;
 if(href==="/organization/programs"&&path.startsWith("/organization/status"))return true;
 return path===href||path.startsWith(href+"/");
}
export function OrganizationShell({children}:{children:ReactNode}){
 const path=usePathname();
 const nav=(mobile:boolean)=><nav aria-label="مسیرهای پنل سازمان" className={mobile?styles.mobileNav:styles.nav}>{tabs.map(tab=><Link className={current(path,tab.href)?styles.active:undefined} key={tab.href} href={tab.href} aria-current={current(path,tab.href)?"page":undefined} aria-label={tab.label}>{icon(tab.icon)}<span>{mobile?tab.short:tab.label}</span></Link>)}</nav>;
 const brand=<Link href="/organization" className={styles.brand} aria-label="داشبورد حنا"><img src="/hana-logo.png" alt="حنا"/><span>پنل سازمان</span></Link>;
 const bell=<Link className={styles.action} href="/organization/notifications" aria-label="اعلان‌ها">{icon("M5 8a7 7 0 0 1 14 0c0 5 2 7 2 8H3c0-1 2-3 2-8M9 20h6")}</Link>;
 const account=<Link className={styles.action} href="/organization/account" aria-label="اطلاعات و دسترسی‌ها">{icon("M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8z M3 21v-3a9 9 0 0 1 18 0v3")}</Link>;
 return <div dir="rtl" className={styles.shell}><aside className={styles.sidebar}>{brand}<div className={styles.sidebarActions}>{bell}{account}</div><span className={styles.group}>مدیریت سازمان</span>{nav(false)}<OrganizationSignOut sidebar/></aside><div className={styles.content}><header className={styles.mobileHeader}>{brand}<div className={styles.sidebarActions}>{bell}{account}</div></header>{children}</div>{nav(true)}</div>;
}
