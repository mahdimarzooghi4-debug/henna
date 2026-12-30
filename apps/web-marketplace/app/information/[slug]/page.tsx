import {PublicContentPage} from "../../../components/public-content-page";
export const dynamic="force-dynamic";
export default async function Page({params}:{params:Promise<{slug:string}>}){const {slug}=await params;return <PublicContentPage slug={slug} fallbackTitle="اطلاعات حنا"/>;}
