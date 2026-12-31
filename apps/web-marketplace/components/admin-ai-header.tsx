import Link from "next/link";
import shell from "./admin-shell.module.css";
import tab from "./admin-order-directory.module.css";
import styles from "./admin-users.module.css";
export type AiTab="overview"|"credit"|"evidence"|"outcomes"|"training"|"proposals"|"retention";
const links:{id:AiTab;label:string;href:string}[]=[{id:"overview",label:"نمای کلی",href:"/admin/allocation-ai"},{id:"credit",label:"تخصیص اعتبار",href:"/admin/allocation-credit"},{id:"evidence",label:"داده و ارزیابی",href:"/admin/allocation-assessments"},{id:"outcomes",label:"نتیجه حمایت",href:"/admin/allocation-outcomes"},{id:"training",label:"آموزش و مدل‌ها",href:"/admin/allocation-training"},{id:"proposals",label:"پیشنهادها",href:"/admin/allocation-proposals"},{id:"retention",label:"نگهداری داده",href:"/admin/allocation-retention"}];
export function AdminAiHeader({active,subtitle}:{active:AiTab;subtitle:string}){return <><header className={shell.card+" "+styles.header}><div><h1>هوش حنا</h1><p>{subtitle}</p></div></header><nav className={tab.tabs} aria-label="بخش‌های هوش حنا">{links.map(l=><Link key={l.id} href={l.href} aria-current={active===l.id?"page":undefined}>{l.label}</Link>)}</nav></>}
