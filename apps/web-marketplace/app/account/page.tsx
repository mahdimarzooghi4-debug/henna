import type { Metadata } from "next";
import { commerceId } from "../../lib/buyer-commerce";
import { BuyerAccountCenter } from "../../components/buyer-account-center";

export const metadata: Metadata = {
  title: "اعلان‌ها و پشتیبانی | حنا",
  description: "اعلان‌ها و تیکت‌های پشتیبانی حساب خریدار حنا",
};

export default async function BuyerAccountPage({searchParams}:{searchParams:Promise<{orderId?:string|string[]}>}) {
  const {orderId}=await searchParams;return <BuyerAccountCenter orderId={commerceId(orderId)?orderId:undefined} />;
}
