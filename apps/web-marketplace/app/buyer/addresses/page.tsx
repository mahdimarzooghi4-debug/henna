import {redirect} from "next/navigation";
import {canShowReviewBuyerFlow} from "../../../lib/server-buyer-panel-preview";
import {LandingHeader,LandingFooter} from "../../../components/landing-chrome";
import {BuyerAccountNav} from "../../../components/buyer-account-nav";
import {ReviewBuyerGate} from "../../../components/review-buyer-gate";
import {ReviewAddressPicker} from "../../../components/review-address-picker";
import styles from "../../../components/figma-buyer-account.module.css";
export default async function Page(){if(!await canShowReviewBuyerFlow())redirect("/account/addresses");return <><LandingHeader/><ReviewBuyerGate enabled returnTo="/buyer/addresses?mode=preview"><main dir="rtl" className={styles.page}><div className={styles.layout}><BuyerAccountNav active="addresses" preview/><section className={styles.content}><article className={styles.legalCard}><h1>آدرس‌های من</h1><ReviewAddressPicker manage/></article></section></div></main></ReviewBuyerGate><LandingFooter accountPage/></>}