import {LandingFooter,LandingHeader} from "../../components/landing-chrome";
import {publishedContent} from "../../lib/server-public-content";
import {CooperationForm} from "./cooperation-form";
export const dynamic="force-dynamic";
export const metadata={title:"همکاری سازمانی | حنا"};
export default async function Page(){const live=await publishedContent("cooperation",3000);return <><LandingHeader/>{live.status==="ok"&&<section className="public-content" dir="rtl"><h2>{live.content.title}</h2><div className="public-content__body">{live.content.text.split(/\r?\n/).map((line,index)=><p key={index}>{line}</p>)}</div></section>}<CooperationForm/><LandingFooter/></>;}
