"use client";
import {useState} from "react";
import styles from "./organization-onboarding-panel.module.css";
// This is a public login destination, never a bearer token or access grant.
export const organizationOnboardingUrl="https://hennamarket.ir/organization/onboarding";
export function OrganizationOnboardingLink(){
 const [copied,setCopied]=useState(false);
 return <div className={styles.notice}><strong>پیوند تکمیل پرونده توسط نماینده</strong><p>این نشانی را به نماینده با شماره موبایل احراز‌شده اطلاع دهید. ارسال خودکار پیامک فعال نیست.</p><p dir="ltr"><a href={organizationOnboardingUrl} target="_blank" rel="noopener noreferrer">{organizationOnboardingUrl}</a></p><button type="button" className={styles.secondary} onClick={async()=>{try{await navigator.clipboard.writeText(organizationOnboardingUrl);setCopied(true);}catch{setCopied(false);}}}>کپی پیوند پنل</button>{copied&&<p role="status">پیوند کپی شد.</p>}</div>;
}
