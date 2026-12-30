import type { Metadata } from "next";
import { BuyerSavedAddresses } from "../../../components/buyer-saved-addresses";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "نشانی‌های من | حنا",
  robots: { index: false, follow: false },
};

export default function BuyerSavedAddressesPage() {
  return <BuyerSavedAddresses />;
}
