import { useCallback, useEffect, useRef, useState } from "react";
import * as SecureStore from "expo-secure-store";
import {
  Alert,
  AppState,
  Image,
  Linking,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text as NativeText,
  type TextProps,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { useFonts } from "expo-font";
import { Estedad_400Regular, Estedad_600SemiBold, Estedad_700Bold, Estedad_800ExtraBold } from "@expo-google-fonts/estedad";
import { MobileCommerceClient } from "./src/mobile-commerce";
import { BuyerIncidentsScreen } from "./src/buyer-incidents-screen";
import { BuyerSocialReportsScreen } from "./src/buyer-social-reports-screen";
import { BuyerSupportScreen } from "./src/buyer-support-screen";
import { BuyerWalletScreen } from "./src/buyer-wallet-screen";
import { BuyerOrdersScreen } from "./src/buyer-orders-screen";
import { BuyerCheckoutScreen } from "./src/buyer-checkout-screen";
import { BuyerCartScreen } from "./src/buyer-cart-screen";
import { colors, space } from "./src/theme";
import { buyerPreviewLoginAllowed, offlineAndroidFigmaPreview } from "./src/buyer-figma-preview-mode.ts";
import {BuyerProfileScreen} from "./src/buyer-profile-screen";
import {BuyerAccountLists} from "./src/buyer-account-lists";
import {BuyerSavedAddresses} from "./src/buyer-saved-addresses";
import { BuyerBrowseScreen } from "./src/buyer-browse-screen";
import {
  parseBuyerLink, type BuyerLinkEvent, type BuyerLinkRoute,
} from "./src/buyer-link";
import { BuyerLinkInbox } from "./src/buyer-link-inbox";
import { isValidIranianMobile, normalizeIranianMobile, normalizeDigits } from "./src/phone";
import { MobileAuthClient } from "./src/mobile-auth";
import { otpRequestTransition } from "./src/otp-request-transition";
import { validateOtpEntry } from "./src/otp-form-input";
import {
  shouldRecheckOnForeground, type MobileAuthView,
} from "./src/session-foreground";
import { pendingCommerceStore,configurePendingCommerceAccountResolver,legacyNativePendingQuarantined } from "./src/native-pending-commerce";

type FormStatus = "idle" | "invalid" | "loading" | "unavailable" | "limited";
type ViewState = MobileAuthView;

const logo = require("./assets/figma/logo-badge.png");
const tokenKey = "hana.consumer.session.v1";
const previewSessionKey = "hana.consumer.preview-session.v1";
const previewLoginEnabled = buyerPreviewLoginAllowed(process.env.EXPO_PUBLIC_HANA_DEMO_LOGIN, process.env.EXPO_PUBLIC_HANA_API_BASE_URL);
// The owner-visible Figma APK is a separate offline walkthrough, never a
// production catalog build or authenticated commerce session.
const androidFigmaPreview = offlineAndroidFigmaPreview(
  Platform.OS,
  process.env.EXPO_PUBLIC_HANA_FIGMA_ANDROID_PREVIEW,
  process.env.EXPO_PUBLIC_HANA_API_BASE_URL,
);
const secureOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function Text(props: TextProps) {
  const fontWeight = StyleSheet.flatten(props.style)?.fontWeight;
  const family = fontWeight === "800" || fontWeight === "900" ? "Estedad_800ExtraBold"
    : fontWeight === "600" ? "Estedad_600SemiBold"
      : fontWeight === "700" || fontWeight === "bold" ? "Estedad_700Bold"
      : "Estedad_400Regular";
  return <NativeText {...props} style={[{ fontFamily: family }, props.style]} />;
}

const nativeBuyerLinkInbox = new BuyerLinkInbox();
// Subscribe before React mounts so an early valid native link is not lost
// before App's effect attaches its normal consumer.
Linking.addEventListener("url", ({ url }) => {
  nativeBuyerLinkInbox.offer(url);
});

// Expo SecureStore uses iOS Keychain / Android Keystore-backed encrypted storage.
// Keep the bearer OUT of React state, console, AsyncStorage and Expo public config.
const tokenStore = {
 read: () => SecureStore.getItemAsync(tokenKey, secureOptions),
 write: (token: string) => SecureStore.setItemAsync(tokenKey, token, secureOptions),
 remove: () => SecureStore.deleteItemAsync(tokenKey, secureOptions),
};
const commerce = new MobileCommerceClient(process.env.EXPO_PUBLIC_HANA_API_BASE_URL,tokenStore,fetch,__DEV__,true);
configurePendingCommerceAccountResolver(()=>commerce.currentAccount());
const auth = new MobileAuthClient(
  process.env.EXPO_PUBLIC_HANA_API_BASE_URL,
  tokenStore,
  fetch,
  Date.now,
  __DEV__,
);

let warnedLegacy=false;
async function warnUnknownPending(){
  if(!warnedLegacy&&await legacyNativePendingQuarantined().catch(()=>false)){
    warnedLegacy=true;
    Alert.alert("درخواست قدیمی","درخواست قدیمی با حساب نامشخص تکرار نمی‌شود؛ پیش از اقدام دوباره، سابقه سفارش یا کیف پول را بررسی کنید.");
  }
}

function ConsumerAuthScreen({ onAuthenticated, onBrowse }: {
  onAuthenticated: () => Promise<void>;
  onBrowse?: () => void;
}) {
  const [started, setStarted] = useState(false);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [view, setView] = useState<ViewState>("checking");
  const [status, setStatus] = useState<FormStatus>("idle");
  const [resendNotice, setResendNotice] = useState("");
  const [codeError, setCodeError] = useState("");
  const phoneInput = useRef<TextInput>(null);
  const codeInput = useRef<TextInput>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  const viewRef = useRef<ViewState>("checking");
  const appState = useRef(AppState.currentState);

  async function refreshSession() {
    if (pending.current) return;
    pending.current = true;
    setStatus("loading");
    setView("checking");
    try {
      const result = await auth.session();
      if (!mounted.current) return;
      if (result.status === "guest") {
        // After remote revocation/expiry, remove the last phone and OTP
        // from React memory; SecureStore deletion is done by auth.session.
        setPhone("");
        setCode("");
        setChallengeId(null);
        setResendNotice("");
        setCodeError("");
      }
      setView(result.status === "authenticated" ? "session"
        : result.status === "guest" ? "phone" : "offline");
      setStatus(result.status === "unavailable" ? "unavailable" : "idle");
      if (result.status === "authenticated") await onAuthenticated();
    } finally {
      pending.current = false;
    }
  }

  useEffect(() => {
    mounted.current = true;
    void refreshSession();
    return () => { mounted.current = false; };
  }, [onAuthenticated]);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      const previous = appState.current;
      appState.current = nextState;
      if (!mounted.current ||
        !shouldRecheckOnForeground(
          previous, nextState, viewRef.current, pending.current,
        )) return;
      // Hide an unverified old session immediately on return. The native
      // transport handles 401 vs network failure and SecureStore integrity.
      void refreshSession();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    // Focus the actual step only once it is mounted. An acknowledged resend
    // changes challengeId while remaining in "code", so it also refocuses
    // the cleared six-digit field. A throttled resend changes neither.
    if (view === "phone" && started) phoneInput.current?.focus();
    if (view === "code") codeInput.current?.focus();
  }, [view, challengeId, started]);

  async function requestCode(resend = false) {
    if (pending.current ||
      (resend && (view !== "code" || !challengeId)) ||
      (!resend && view !== "phone")) return;
    const normalized = normalizeIranianMobile(phone);
    if (!isValidIranianMobile(normalized)) {
      if (resend) {
        setChallengeId(null);
        setCode("");
        setView("phone");
      }
      setStatus("invalid");
      return;
    }
    const previous = { challengeId, code };
    setCodeError("");
    setPhone(normalized);
    pending.current = true;
    setStatus("loading");
    setResendNotice("");
    try {
      const result = await auth.requestOtp(normalized);
      if (!mounted.current) return;
      const next = otpRequestTransition(result, previous, resend);
      setChallengeId(next.challengeId);
      setCode(next.code);
      setView(next.view);
      setStatus(next.status);
      setResendNotice(next.notice);
    } finally {
      pending.current = false;
    }
  }

  async function verifyCode() {
    if (pending.current || view !== "code" || !challengeId) return;
    const checked = validateOtpEntry(code);
    setCode(checked.code);
    if (checked.error) {
      setStatus("invalid");
      setCodeError(checked.error);
      return;
    }
    setCodeError("");
    pending.current = true;
    setStatus("loading");
    try {
      const result = await auth.verifyOtp(phone, challengeId, checked.code);
      if (!mounted.current) return;
      if (result.status === "authenticated") {
        setPhone("");
        setCode("");
        setChallengeId(null);
        setView("session");
        setStatus("idle");
        setResendNotice("");
        setCodeError("");
        await onAuthenticated();
      } else {
        setStatus(result.status);
      }
    } finally {
      pending.current = false;
    }
  }

  async function logout() {
    if (pending.current) return;
    pending.current = true;
    setStatus("loading");
    try {
      const result = await auth.logout();
      if (!mounted.current) return;
      if (result.status === "signedOut") {
        setView("phone");
        setPhone("");
        setCode("");
        setChallengeId(null);
        setStatus("idle");
        setResendNotice("");
        setCodeError("");
      } else {
        // An outage is not proof of server-side revocation: retain SecureStore.
        setStatus("unavailable");
      }
    } finally {
      pending.current = false;
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.cream} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.intro}>
            <View style={styles.welcomeLogo}><Image source={logo} style={styles.welcomeLogoImage} resizeMode="contain" /></View>
            <Text style={styles.title}>به بازار اجتماعی حنا خوش آمدید</Text>
            <Text style={styles.subtitle}>برای خرید و مشارکت اجتماعی، وارد حساب کاربری خود شوید.</Text>
          </View>

          <View style={styles.card}>
            {view === "phone" && !started && (
              <Pressable accessibilityRole="button" accessibilityLabel="ورود" style={styles.primaryButton} onPress={() => setStarted(true)}><Text style={styles.primaryButtonText}>ورود</Text></Pressable>
            )}
            {view === "phone" && !started && onBrowse && <Pressable accessibilityRole="button" accessibilityLabel="مشاهده کالاها" onPress={onBrowse} style={styles.primaryButton}><Text style={styles.primaryButtonText}>مشاهده کالاها</Text></Pressable>}
            {view === "phone" && started && (
              <>
                <Text style={styles.cardHeading}>ورود با شماره موبایل</Text>
                <Text nativeID="mobile-phone-label" style={styles.fieldLabel}>شماره موبایل</Text>
                <TextInput
                  ref={phoneInput}
                  accessibilityLabel="شماره موبایل"
                  accessibilityHint={status === "invalid"
                    ? "شماره موبایل باید با ۰۹ شروع شود و ۱۱ رقم داشته باشد."
                    : undefined}
                  accessibilityState={{ disabled: status === "loading" }}
                  editable={status !== "loading"}
                  style={[styles.input, status === "invalid" && styles.invalidInput]}
                  placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                  placeholderTextColor={colors.muted}
                  textAlign="right"
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  maxLength={11}
                  value={phone}
                  onChangeText={(value) => {
                    if (pending.current) return;
                    setPhone(value);
                    setStatus("idle");
                    setResendNotice("");
                  }}
                />
                <Text style={styles.inputHint}>کد تأیید به این شماره پیامک خواهد شد.</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="دریافت کد تأیید"
                  style={({ pressed }) => [
                    styles.primaryButton,
                    pressed && styles.primaryButtonPressed,
                    status === "loading" && styles.primaryButtonLoading,
                  ]}
                  onPress={() => void requestCode(false)}
                  disabled={status === "loading"}
                >
                  <Text style={styles.primaryButtonText}>
                    {status === "loading" ? "در حال بررسی…" : "دریافت کد تأیید"}
                  </Text>
                </Pressable>
                {status !== "idle" && status !== "loading" && (
                  <Text accessibilityRole="alert" style={[
                    styles.formStatus, status === "invalid" && styles.formStatusError,
                  ]}>
                    {resendNotice || (status === "invalid"
                      ? "شماره موبایل باید با ۰۹ شروع شود و ۱۱ رقم داشته باشد."
                      : status === "limited"
                        ? "تعداد درخواست‌ها زیاد است. لطفاً کمی بعد تلاش کنید."
                        : "سرویس ارسال کد در دسترس نیست؛ دریافت کد تأیید نشده است.")}
                  </Text>
                )}

              </>
            )}

            {view === "code" && (
              <>
                {/* Technical OTP step only: its final visual frame needs approved Figma. */}
                <Text style={styles.fieldLabel}>کد تأیید برای {phone}</Text>
                <TextInput
                  ref={codeInput}
                  accessibilityLabel="کد شش رقمی تأیید"
                  accessibilityHint={status === "invalid"
                    ? codeError || "کد یا اطلاعات تأیید معتبر نیست."
                    : undefined}
                  accessibilityState={{ disabled: status === "loading" }}
                  editable={status !== "loading"}
                  style={[styles.input, status === "invalid" && styles.invalidInput]}
                  placeholder="xxxxxx"
                  placeholderTextColor={colors.muted}
                  textAlign="right"
                  keyboardType="number-pad"
                  maxLength={6}
                  value={code}
                  onChangeText={(value) => {
                    if (pending.current) return;
                    setCode(normalizeDigits(value));
                    setCodeError("");
                    setStatus("idle");
                    setResendNotice("");
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="تأیید کد"
                  style={({ pressed }) => [
                    styles.primaryButton,
                    pressed && styles.primaryButtonPressed,
                    status === "loading" && styles.primaryButtonLoading,
                  ]}
                  onPress={verifyCode}
                  disabled={status === "loading"}
                >
                  <Text style={styles.primaryButtonText}>
                    {status === "loading" ? "در حال تأیید…" : "تأیید کد"}
                  </Text>
                </Pressable>
                {status !== "idle" && status !== "loading" && (
                  <Text accessibilityRole="alert" style={[
                    styles.formStatus, status === "invalid" && styles.formStatusError,
                  ]}>
                    {resendNotice || (status === "invalid"
                      ? codeError || "کد یا اطلاعات تأیید معتبر نیست."
                      : status === "limited"
                        ? "تعداد تلاش‌ها زیاد است؛ بعداً دوباره تلاش کنید."
                        : "تأیید کد در دسترس نیست؛ ورود انجام نشد.")}
                  </Text>
                )}
                {resendNotice && status === "idle" && (
                  <Text accessibilityRole="alert" style={styles.formStatus}>
                    {resendNotice}
                  </Text>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="درخواست کد تأیید جدید"
                  onPress={() => void requestCode(true)}
                  disabled={status === "loading"}
                >
                  <Text style={[styles.sellerLink, styles.secondaryLink]}>
                    درخواست کد جدید
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="ویرایش شماره موبایل"
                  disabled={status === "loading"}
                  onPress={() => {
                    if (pending.current) return;
                    setChallengeId(null);
                    setCode("");
                    setStatus("idle");
                    setResendNotice("");
                    setCodeError("");
                    setView("phone");
                  }}
                >
                  <Text style={[styles.sellerLink, styles.secondaryLink]}>
                    ویرایش شماره موبایل
                  </Text>
                </Pressable>
              </>
            )}

            {view === "checking" && (
              <Text style={styles.formStatus}>در حال بررسی نشست در سرور…</Text>
            )}
            {view === "offline" && (
              <>
                <Text style={styles.formStatus}>
                  بررسی نشست ممکن نیست؛ اطلاعات امن دستگاه پاک نشده است.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="تلاش مجدد بررسی نشست"
                  style={styles.primaryButton}
                  onPress={refreshSession}
                >
                  <Text style={styles.primaryButtonText}>تلاش مجدد</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="خروج از نشست موجود"
                  onPress={logout}
                  disabled={status === "loading"}
                >
                  <Text style={[styles.sellerLink, styles.secondaryLink]}>خروج</Text>
                </Pressable>
              </>
            )}
            {view === "session" && (
              <>
                <Text style={styles.fieldLabel}>نشست شما فعال است.</Text>
                <Text style={styles.formStatus}>
                  اعتبار نشست از API حنا استعلام شده است. مرور کاتالوگ برای همه در صفحهٔ اصلی در دسترس است.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="بررسی دوباره اعتبار نشست"
                  disabled={status === "loading"}
                  onPress={() => void refreshSession()}
                >
                  <Text style={[styles.sellerLink, styles.secondaryLink]}>
                    بررسی دوباره اعتبار نشست
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="خروج از حساب"
                  style={({ pressed }) => [
                    styles.primaryButton,
                    pressed && styles.primaryButtonPressed,
                    status === "loading" && styles.primaryButtonLoading,
                  ]}
                  onPress={logout}
                  disabled={status === "loading"}
                >
                  <Text style={styles.primaryButtonText}>
                    {status === "loading" ? "در حال خروج…" : "خروج از حساب"}
                  </Text>
                </Pressable>
                {status === "unavailable" && (
                  <Text accessibilityRole="alert" style={styles.formStatus}>
                    خروج کامل نشد؛ نشست دستگاه تا تأیید و پاک‌سازی حفظ شده است.
                  </Text>
                )}
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// Isolated UI walkthrough: no OTP requests, real session, token or phone persistence.
function ConsumerPreviewAuthScreen({ onContinue }: { onContinue: () => Promise<void> }) {
  const [step, setStep] = useState<"welcome" | "phone" | "code">("welcome");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const phoneInput = useRef<TextInput>(null);
  const codeInput = useRef<TextInput>(null);
  const toPersian = (value: string) => normalizeDigits(value).replace(/[0-9]/g, digit => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
  useEffect(() => {
    if (step === "phone") phoneInput.current?.focus();
    if (step === "code") codeInput.current?.focus();
  }, [step]);
  async function continuePreview() {
    if (busy) return;
    const checked = validateOtpEntry(code);
    if (checked.error) { setError(checked.error); return; }
    setBusy(true);
    setError("");
    try { await onContinue(); }
    catch { setError("ورود آزمایشی انجام نشد؛ دوباره ورود را انتخاب کنید."); }
    finally { setBusy(false); }
  }
  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView style={styles.flex} contentContainerStyle={[styles.content, { justifyContent: "center" }]} keyboardShouldPersistTaps="handled">
          <View style={styles.intro}>
            <View style={styles.welcomeLogo}><Image source={logo} style={styles.welcomeLogoImage} resizeMode="contain" accessibilityLabel="حنا" /></View>
            <Text style={styles.title}>{step === "welcome" ? "به بازار اجتماعی حنا خوش آمدید" : step === "phone" ? "شماره موبایل خود را وارد کنید" : "کد تأیید را وارد کنید"}</Text>
            {step === "welcome" && <Text style={styles.subtitle}>برای خرید و مشارکت اجتماعی، وارد حساب کاربری خود شوید.</Text>}
          </View>
          <View style={styles.card}>
            {step === "welcome" && <Pressable accessibilityRole="button" accessibilityLabel="ورود" style={styles.primaryButton} onPress={() => setStep("phone")}><Text style={styles.primaryButtonText}>ورود</Text></Pressable>}
            {step === "phone" && <>
              <Text style={styles.fieldLabel}>شماره موبایل</Text>
              <TextInput ref={phoneInput} accessibilityLabel="شماره موبایل" style={[styles.input, !!error && styles.invalidInput]} placeholder="۰۹۱۲۳۴۵۶۷۸۹" placeholderTextColor={colors.muted} keyboardType="phone-pad" maxLength={11} value={toPersian(phone)} onChangeText={value => { setPhone(normalizeDigits(value).replace(/\D/g, "").slice(0, 11)); setError(""); }} />
              <Text style={styles.inputHint}>نسخه آزمایشی؛ پیامک واقعی ارسال نمی‌شود.</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="دریافت کد تأیید" style={styles.primaryButton} onPress={() => {
                if (!isValidIranianMobile(phone)) { setError("شماره موبایل باید با ۰۹ شروع شود و ۱۱ رقم داشته باشد."); return; }
                setError(""); setStep("code");
              }}><Text style={styles.primaryButtonText}>دریافت کد تأیید</Text></Pressable>
            </>}
            {step === "code" && <>
              <Text style={styles.fieldLabel}>کد تأیید برای {toPersian(phone)}</Text>
              <TextInput ref={codeInput} accessibilityLabel="کد شش رقمی تأیید" style={[styles.input, !!error && styles.invalidInput]} placeholder="شش رقم" placeholderTextColor={colors.muted} keyboardType="number-pad" maxLength={6} value={toPersian(code)} onChangeText={value => { setCode(normalizeDigits(value).replace(/\D/g, "").slice(0, 6)); setError(""); }} />
              <Text style={styles.inputHint}>برای بررسی صفحات، هر کد شش‌رقمی نمونه را وارد کنید. این کد احراز هویت نیست.</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="ورود" style={styles.primaryButton} disabled={busy} onPress={() => void continuePreview()}><Text style={styles.primaryButtonText}>ورود</Text></Pressable>
            </>}
            {!!error && <Text accessibilityRole="alert" style={[styles.formStatus, styles.formStatusError]}>{error}</Text>}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const blankBrowseLink: BuyerLinkRoute = {
  kind: "browse", browse: { categoryId: null, search: "", page: 1 },
};

export default function App() {
  const [screen, setScreen] = useState<"browse" | "auth" | "cart" | "checkout" | "orders" | "incidents" | "support" | "wallet"|"social"|"addresses"|"credits"|"profile">("auth");
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [isPreviewSession, setIsPreviewSession] = useState(false);
  const [fontsLoaded,fontError] = useFonts({Estedad_400Regular,Estedad_600SemiBold,Estedad_700Bold,Estedad_800ExtraBold});
  const [selectedProduct,setSelectedProduct] = useState<string|null>(null);
  const [selectedQuantity,setSelectedQuantity] = useState(1);
  const [accountRequest,setAccountRequest]=useState(0);
  const [selectedOrder,setSelectedOrder]=useState<string|null>(null);
  const [supportOrder,setSupportOrder]=useState<string|null>(null);
  const [incidentOrder,setIncidentOrder]=useState<string|null>(null);
  const incidentReturn=useRef<"browse"|"orders">("browse");
  const authReturn = useRef<"browse"|"cart"|"checkout"|"orders"|"incidents"|"support"|"wallet"|"addresses"|"credits"|"profile">("browse");
  // Defer starting public HTTP until getInitialURL settles. A cold detail
  // link must not first fetch page 1 and briefly paint unrelated content.
  const [link, setLink] = useState<BuyerLinkEvent | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    let active = true;
    let stopIncomingLinks = () => {};
    let incomingSequence = 0;

    // Only an explicitly flagged, API-less Android build may start in the
    // offline Figma journey. No phone, SecureStore session, provider request,
    // commerce retry, or implicit account authentication is performed here.
    if (androidFigmaPreview) {
      nativeBuyerLinkInbox.clear();
      setIsPreviewSession(true);
      setIsSignedIn(false);
      setLink({ token: ++sequence.current, route: blankBrowseLink });
      setScreen("browse");
      return () => { active = false; };
    }

    const apply = (url: string | null, incoming: boolean) => {
      const route = parseBuyerLink(url);
      if (incoming && route === null) return; // Never navigate on untrusted URL.
      setLink({ token: ++sequence.current, route: route ?? blankBrowseLink });
      if (incoming) setScreen("browse");
    };

    const applyPending = (pending: Awaited<ReturnType<typeof pendingCommerceStore.route>>) => {
      if (pending?.selectedOrderId) setSelectedOrder(pending.selectedOrderId);
      if (pending?.incidentOrderId) {
        setIncidentOrder(pending.incidentOrderId);
        incidentReturn.current = "orders";
      }
      if (pending) setScreen(pending.screen);
      setLink({ token: ++sequence.current, route: blankBrowseLink });
    };

    const handleIncoming = (url: string) => {
      const request = ++incomingSequence;
      void pendingCommerceStore.route()
        .then((pending) => {
          if (!active || request !== incomingSequence) return;
          if (pending) {
            applyPending(pending);
            return;
          }
          apply(url, true);
        })
        .catch(() => {
          // A storage failure cannot prove there is no financial retry.
          // Keep the current screen rather than letting a link hide it.
        });
    };

    void Promise.all([
      Linking.getInitialURL().catch(() => null),
      pendingCommerceStore.route(),
      auth.session(),
      SecureStore.getItemAsync(previewSessionKey, secureOptions).catch(() => null),
    ]).then(([initialUrl, pending, session, previewFlag]) => {
      if (!active) return;
      setIsSignedIn(session.status === "authenticated");
      if(session.status==="authenticated")void warnUnknownPending();
      if (pending) {
        nativeBuyerLinkInbox.clear();
        applyPending(pending);
      } else {
        // Prefer a valid OS URL buffered during JS bootstrap; otherwise use
        // React Native's initial URL. Shared mobile routing remains bounded
        // to the public buyer-link allowlist.
        const startupUrl = nativeBuyerLinkInbox.take() ?? initialUrl;
        const startupRoute = parseBuyerLink(startupUrl);
        setLink({ token: ++sequence.current, route: startupRoute ?? blankBrowseLink });
        if (startupRoute || session.status === "authenticated") {
          setScreen("browse");
        } else if (previewLoginEnabled && previewFlag === "v1") {
          setIsPreviewSession(true);
          setIsSignedIn(true);
          setScreen("browse");
        } else {
          setScreen("auth");
        }
      }
      stopIncomingLinks = nativeBuyerLinkInbox.subscribe(handleIncoming);
      void pendingCommerceStore.cleanupPhotos().catch(() => {});
    }).catch(() => {
      if (!active) return;
      // Public browsing remains usable, while commerce controllers fail
      // closed if SecureStore cannot prove whether a retry is pending.
      nativeBuyerLinkInbox.clear();
      setLink({ token: ++sequence.current, route: blankBrowseLink });
      setScreen("auth");
      stopIncomingLinks = nativeBuyerLinkInbox.subscribe(handleIncoming);
    });

    return () => {
      active = false;
      incomingSequence++;
      stopIncomingLinks();
    };
  }, []);

  // Only definite guest status clears the signed-in label. An identity outage
  // is not logout; each protected controller independently verifies its data.
  useEffect(()=>{
    if(screen!=="browse"||isPreviewSession||!isSignedIn)return;
    let active=true; let version=0;
    const sub=AppState.addEventListener("change",next=>{
      if(next!=="active")return;
      const request=++version;
      void auth.session().then(result=>{
        if(active&&request===version&&result.status==="guest")setIsSignedIn(false);
      }).catch(()=>{});
    });
    return()=>{active=false;version++;sub.remove();};
  },[screen,isPreviewSession,isSignedIn]);

  const handleAuthenticated = useCallback(async () => {
    await SecureStore.deleteItemAsync(previewSessionKey, secureOptions).catch(() => {});
    setIsPreviewSession(false);
    setIsSignedIn(true);void warnUnknownPending();
    try{
      const pending=await pendingCommerceStore.route();
      if(pending){
        if(pending.selectedOrderId)setSelectedOrder(pending.selectedOrderId);
        if(pending.incidentOrderId){setIncidentOrder(pending.incidentOrderId);incidentReturn.current="orders";}
        setScreen(pending.screen);return;
      }
    }catch{Alert.alert("درخواست قبلی","یک درخواست تأییدنشده به حساب دیگری وابسته است یا حساب قابل تأیید نیست. برای بازیابی، با همان حساب وارد شوید.");setScreen("browse");return;}
    setScreen(authReturn.current);
  }, []);

  const handleDemoLogin = useCallback(async () => {
    if (!previewLoginEnabled) return;
    if (Platform.OS !== "web") await SecureStore.setItemAsync(previewSessionKey, "v1", secureOptions);
    setIsPreviewSession(true);
    setIsSignedIn(true);
    setScreen("browse");
  }, []);

  const logoutBuyer = useCallback(async () => {
    if (isPreviewSession) {
      try {
        if (Platform.OS !== "web") await SecureStore.deleteItemAsync(previewSessionKey, secureOptions);
        setIsPreviewSession(false);
        setIsSignedIn(false);
        authReturn.current = "browse";
        setScreen("auth");
      } catch {
        Alert.alert("خروج انجام نشد", "پاک‌سازی نشست آزمایشی از دستگاه تأیید نشد.");
      }
      return;
    }
    try {
      await SecureStore.deleteItemAsync(previewSessionKey, secureOptions);
    } catch {
      Alert.alert("خروج انجام نشد", "پاک‌سازی وضعیت آزمایشی دستگاه تأیید نشد.");
      return;
    }
    const result = await auth.logout();
    if (result.status === "signedOut") {
      setIsSignedIn(false);
      authReturn.current = "browse";
      setScreen("auth");
    } else {
      Alert.alert("خروج انجام نشد", "ارتباط با سرور برای تأیید خروج برقرار نشد.");
    }
  }, [isPreviewSession]);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" backgroundColor={colors.cream} translucent={false} />
      {!fontsLoaded && !fontError ? <View style={styles.flex}><Text>در حال آماده‌سازی فونت…</Text></View> : fontError ? <View style={styles.flex}><Text>بارگذاری فونت انجام نشد؛ اپ را دوباره باز کنید.</Text></View> : link === null ? <View style={styles.flex} /> :
        <>
          <View style={{flex:1,display:screen === "browse" ? "flex" : "none"}}><BuyerBrowseScreen api={commerce} link={link} active={screen === "browse"} accountRequest={accountRequest}
            isSignedIn={isSignedIn}
            previewSession={isPreviewSession}
            onLogout={() => void logoutBuyer()}
            onLogin={() => {authReturn.current="browse";setScreen("auth");}}
            onIssues={()=>{setIncidentOrder(null);incidentReturn.current="browse";setScreen("incidents");}}
            onOrders={()=>{setSelectedOrder(null);setScreen("orders");}}
            onSupport={()=>{setSupportOrder(null);setScreen("support");}} onSocial={()=>setScreen("social")}
            onWallet={()=>setScreen("wallet")} onProfile={()=>setScreen("profile")} onAddresses={()=>setScreen("addresses")} onCredits={()=>setScreen("credits")}
            onCart={(id,quantity=1) => {
              if (isPreviewSession) {
                Alert.alert("نسخهٔ آزمایشی", "ورود بدون پیامک فقط برای مرور کاتالوگ است. ثبت سبد و سفارش به نشست واقعی خریدار نیاز دارد.");
                return;
              }
              setSelectedProduct(id??null);setSelectedQuantity(quantity);setScreen("cart");
            }} /></View>
          {screen === "cart" && <BuyerCartScreen api={commerce} onCheckout={()=>setScreen("checkout")} selectedProduct={selectedProduct} selectedQuantity={selectedQuantity} onSelectionHandled={()=>setSelectedProduct(null)} onBack={() => {setSelectedProduct(null);setScreen("browse");}} onLogin={() => {authReturn.current="cart";setScreen("auth");}} />}
          {screen === "checkout" && <BuyerCheckoutScreen onOrder={(id)=>{setSelectedOrder(id);setScreen("orders");}} onHome={()=>setScreen("browse")} onOrders={()=>{setSelectedOrder(null);setScreen("orders");}} onCart={()=>setScreen("cart")} onAccount={()=>{setAccountRequest(v=>v+1);setScreen("browse");}} api={commerce} onBack={()=>setScreen("cart")} onLogin={()=>{authReturn.current="checkout";setScreen("auth");}} />}
          {screen === "orders" && <BuyerOrdersScreen onSupportOrder={id=>{setSupportOrder(id);setScreen("support");}} onIssues={(id)=>{setIncidentOrder(id);incidentReturn.current="orders";setScreen("incidents");}} api={commerce} selectedId={selectedOrder} onBack={()=>setScreen("browse")} onLogin={()=>{authReturn.current="orders";setScreen("auth");}} />}
          {screen === "incidents" && <BuyerIncidentsScreen api={commerce} orderId={incidentOrder} onBack={()=>{if(incidentReturn.current==="orders")setSelectedOrder(incidentOrder);setScreen(incidentReturn.current);}} onLogin={()=>{authReturn.current="incidents";setScreen("auth");}} />}
          {screen === "support" && <BuyerSupportScreen api={commerce} orderId={supportOrder??undefined}
            onBack={()=>{if(supportOrder){setSelectedOrder(supportOrder);setScreen("orders");}else setScreen("browse");}}
            onLogin={()=>{authReturn.current="support";setScreen("auth");}} />}
          {screen==="addresses"&&<BuyerSavedAddresses api={commerce} onBack={()=>{setAccountRequest(v=>v+1);setScreen("browse");}} onLogin={()=>{authReturn.current="addresses";setScreen("auth");}} onCheckout={()=>setScreen("checkout")}/>}
          {screen==="credits"&&<BuyerAccountLists key={screen} kind={screen} api={commerce} onBack={()=>{setAccountRequest(v=>v+1);setScreen("browse");}} onLogin={()=>{authReturn.current=screen;setScreen("auth");}} onCheckout={()=>setScreen("checkout")}/>}
          {screen==="profile"&&<BuyerProfileScreen api={commerce} onBack={()=>{setAccountRequest(v=>v+1);setScreen("browse");}} onLogin={()=>{authReturn.current="profile";setScreen("auth");}}/>}
          {screen==="social"&&<BuyerSocialReportsScreen api={commerce} onBack={()=>setScreen("browse")}/>}
          {screen === "wallet" && <BuyerWalletScreen api={commerce}
            onBack={()=>setScreen("browse")}
            onLogin={()=>{authReturn.current="wallet";setScreen("auth");}} />}
          {screen === "auth" && (previewLoginEnabled
            ? <ConsumerPreviewAuthScreen onContinue={handleDemoLogin} />
            : <ConsumerAuthScreen onAuthenticated={handleAuthenticated} onBrowse={authReturn.current==="browse"?()=>setScreen("browse"):undefined} />)}
        </>}

    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.cream },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 0, paddingBottom: 32, width: "100%", maxWidth: 560, alignSelf: "center" },
  topBar: { height: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  topBarSpacer: { width: 40, height: 40 },
  topBarTitle: { color: colors.charcoal, fontSize: 18, fontWeight: "700", textAlign: "center" },
  logoBadge: { width: 80, height: 36, borderRadius: 12, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  logo: { width: 64, height: 30 },
  intro: { alignItems: "center", gap: 8, paddingTop: 24, paddingBottom: 18 },
  welcomeLogo: { width: 80, height: 80, borderRadius: 24, backgroundColor: colors.surface, borderWidth: 1, borderColor: "#F0E7DD", alignItems: "center", justifyContent: "center", marginBottom: 2 },
  welcomeLogoImage: { width: 60, height: 46 },
  title: { color: colors.teal, fontWeight: "800", fontSize: 20, textAlign: "center", writingDirection: "rtl", lineHeight: 30 },
  subtitle: { color: "#8E8E93", fontSize: 13, textAlign: "center", writingDirection: "rtl", lineHeight: 20 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: "#F0E7DD", borderRadius: 16, paddingHorizontal: 20, paddingVertical: 20, gap: 10 },
  cardHeading: { color: colors.charcoal, fontSize: 15, fontWeight: "700", textAlign: "right", writingDirection: "rtl", marginBottom: 3 },
  fieldLabel: { color: colors.charcoal, fontSize: 13, fontWeight: "600", textAlign: "right", writingDirection: "rtl", lineHeight: 20 },
  input: { height: 48, borderWidth: 1, borderColor: "#F0E7DD", borderRadius: 12, backgroundColor: colors.surface, paddingHorizontal: 16, fontFamily: "Estedad_400Regular", fontSize: 14, color: colors.charcoal, textAlign: "right", writingDirection: "rtl" },
  inputHint: { color: "#8E8E93", fontSize: 11, textAlign: "right", writingDirection: "rtl", marginTop: -5 },
  invalidInput: { borderColor: colors.terracotta },
  primaryButton: { height: 48, backgroundColor: colors.terracotta, marginTop: 2, borderRadius: 12, justifyContent: "center", alignItems: "center" },
  primaryButtonPressed: { opacity: 0.84 }, primaryButtonLoading: { opacity: 0.6 },
  primaryButtonText: { color: colors.surface, fontSize: 15, fontWeight: "800" },
  demoButton: { minHeight: 44, marginTop: 2, borderWidth: 1, borderColor: colors.teal, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  demoButtonText: { color: colors.teal, fontSize: 13, fontWeight: "700" },
  formStatus: { backgroundColor: colors.paleTeal, color: colors.teal, fontSize: 12, textAlign: "right", padding: 10, borderRadius: 10, lineHeight: 20, marginTop: 4, writingDirection: "rtl" },
  formStatusError: { backgroundColor: colors.errorSurface, color: colors.error },
  sellerLink: { color: colors.terracotta, fontWeight: "700", fontSize: 14, textAlign: "right", writingDirection: "rtl", lineHeight: 24 },
  secondaryLink: { marginTop: 12, textAlign: "center" },
});
