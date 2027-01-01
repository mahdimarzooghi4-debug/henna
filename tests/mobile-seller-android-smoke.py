#!/usr/bin/env python3
"""Install and exercise the separate Henna seller APK on a real Android Emulator.

The APK is CI-only debug-signed and built without an API origin or credentials.
This verifies native packaging, app separation, guest access gate, optional
local preview without OTP and no access to private seller data. It
does not claim real OTP delivery, seller activation or authenticated data.
"""
import glob
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUYER_APK = ROOT / "apps/mobile-consumer/android/app/build/outputs/apk/release/app-release.apk"
SELLER_APK = ROOT / "apps/mobile-seller/android/app/build/outputs/apk/release/app-release.apk"


def execute(*args, timeout=45, check=True):
    result = subprocess.run(
        args, text=True, capture_output=True, errors="replace", timeout=timeout
    )
    if check and result.returncode != 0:
        raise AssertionError(
            f"Command failed: {args!r}\n"
            f"stdout={result.stdout[-3500:]}\nstderr={result.stderr[-3500:]}"
        )
    return result.stdout + result.stderr


def package_name(apk: Path, aapt: str) -> str:
    output = execute(aapt, "dump", "badging", str(apk))
    match = re.search(r"package: name='([^']+)'", output)
    assert match, f"Cannot identify Android package in {apk}"
    return match.group(1)


def hierarchy():
    execute("adb", "shell", "uiautomator", "dump",
            "/sdcard/hana-seller-window.xml", timeout=45)
    raw = execute("adb", "exec-out", "cat",
                  "/sdcard/hana-seller-window.xml", timeout=20)
    root = ET.fromstring(raw)
    return root, "\n".join(
        value for node in root.iter() for key in ("text", "content-desc")
        if (value := node.attrib.get(key))
    )


def dismiss_known_emulator_anr():
    """Dismiss only known emulator-system ANRs, never the Henna app's errors."""
    try:
        execute("adb", "shell", "uiautomator", "dump",
                "/sdcard/hana-system-window.xml", timeout=20)
        raw = execute("adb", "exec-out", "cat",
                      "/sdcard/hana-system-window.xml", timeout=20)
        root = ET.fromstring(raw)
        values = {
            value for node in root.iter()
            for key in ("text", "content-desc")
            if (value := node.attrib.get(key))
        }
        known = {
            "Pixel Launcher isn't responding",
            "Quickstep isn't responding",
            "com.google.android.googlesdksetup isn't responding",
        }
        observed = next((title for title in known if title in values), None)
        if observed is None:
            return False
        # If the emulator's own launcher is stuck, close only that
        # known system process so Android can restart it. Never dismiss
        # or mask an ANR belonging to the Henna application.
        preferred_action = (
            "Close app"
            if observed in {"Pixel Launcher isn't responding","Quickstep isn't responding"}
            else "Wait"
        )
        action = next(
            (node for node in root.iter()
             if node.attrib.get("text") == preferred_action or
             node.attrib.get("content-desc") == preferred_action),
            None,
        )
        if action is None and preferred_action != "Wait":
            action = next(
                (node for node in root.iter()
                 if node.attrib.get("text") == "Wait" or
                 node.attrib.get("content-desc") == "Wait"),
                None,
            )
        if action is None:
            return False
        bounds = action.attrib.get("bounds", "")
        coords = list(map(int, re.findall(r"\d+", bounds)))
        if len(coords) != 4:
            return False
        x1, y1, x2, y2 = coords
        execute("adb", "shell", "input", "tap",
                str((x1 + x2) // 2), str((y1 + y2) // 2))
        print(
            f"Handled known emulator system ANR ({observed}) via {preferred_action}; "
            "continuing strict app UI checks.",
            flush=True,
        )
        time.sleep(2)
        return True
    except (subprocess.TimeoutExpired, ET.ParseError, AssertionError,
            StopIteration):
        return False


def wait_screen(*phrases, timeout=110):
    end = time.monotonic() + timeout
    last = "<no UI hierarchy yet>"
    while time.monotonic() < end:
        try:
            _, last = hierarchy()
            if all(phrase in last for phrase in phrases):
                print("Observed seller UI: " + " / ".join(phrases), flush=True)
                return last
            if ("Pixel Launcher isn't responding" in last or
                    "Quickstep isn't responding" in last or
                    "com.google.android.googlesdksetup isn't responding" in last):
                dismiss_known_emulator_anr()
                continue
        except (subprocess.TimeoutExpired, ET.ParseError, AssertionError):
            pass
        time.sleep(2)
    raise AssertionError(
        f"Seller Android UI did not contain {phrases!r}. "
        f"Last accessibility hierarchy:\n{last[-7000:]}"
    )


def tap_text(label: str, timeout=30):
    end = time.monotonic() + timeout
    last = "<no UI hierarchy yet>"
    while time.monotonic() < end:
        dismiss_known_emulator_anr()
        try:
            root, last = hierarchy()
            # A clipped list child may still exist in the hierarchy with empty
            # bounds. Tap only an enabled, actually visible exact control.
            parents={child:parent for parent in root.iter() for child in parent}
            for node in root.iter():
                if label not in (node.attrib.get("text"),node.attrib.get("content-desc")):
                    continue
                target=node
                while target is not None and target.attrib.get("clickable")!="true":
                    target=parents.get(target)
                if target is None:
                    target=node
                coords=list(map(int,re.findall(r"\d+",target.attrib.get("bounds",""))))
                if len(coords)==4 and coords[2]>coords[0] and coords[3]>coords[1] and target.attrib.get("enabled")!="false":
                    x1,y1,x2,y2=coords
                    execute("adb","shell","input","tap",str((x1+x2)//2),str((y1+y2)//2))
                    return
        except (subprocess.TimeoutExpired, ET.ParseError, AssertionError):
            pass
        time.sleep(2)
    raise AssertionError(
        f"Seller UI control {label!r} not visible after system ANR recovery. "
        f"Last hierarchy:\n{last[-5000:]}"
    )


def tap_phone_input():
    root, _ = hierarchy()
    node = next(
        (item for item in root.iter()
         if "EditText" in item.attrib.get("class", "")),
        None,
    )
    assert node is not None, "Seller phone input is not exposed as a native EditText"
    coords = list(map(int, re.findall(r"\d+", node.attrib.get("bounds", ""))))
    assert len(coords) == 4, "Seller phone input has no screen bounds"
    x1, y1, x2, y2 = coords
    execute("adb", "shell", "input", "tap",
            str((x1 + x2) // 2), str((y1 + y2) // 2))



def screenshot(name):
    target=ROOT / ("tests/.hana-seller-review-"+name+".png")
    with target.open("wb") as out:
        subprocess.run(["adb","exec-out","screencap","-p"],stdout=out,check=True,timeout=30)
    assert target.stat().st_size>1000, f"Empty screenshot {name}"

def scroll_to(label, attempts=18):
    last="<no UI hierarchy yet>"
    raw=execute("adb","shell","wm","size")
    dims=re.findall(r"(\d+)x(\d+)",raw)
    w,h=map(int,dims[-1])
    # Re-entering a form can retain a nearby scroll offset. Traverse in both
    # directions rather than assuming the target must be below the current row.
    for direction in (1,-1):
        for attempt in range(attempts):
            root,last=hierarchy()
            nodes=[node for node in root.iter() if label in (node.attrib.get("text"),node.attrib.get("content-desc"))]
            def visible(node):
                bounds=list(map(int,re.findall(r"\d+",node.attrib.get("bounds",""))))
                return len(bounds)==4 and bounds[2]>bounds[0] and bounds[3]>bounds[1]
            if any(visible(node) for node in nodes):
                return
            scrolls=[node for node in root.iter() if node.attrib.get("scrollable")=="true" and visible(node)]
            viewport=max(scrolls,key=lambda node: int(re.findall(r"\d+",node.attrib["bounds"])[3])-int(re.findall(r"\d+",node.attrib["bounds"])[1]),default=None)
            if viewport is not None:
                x1,y1,x2,y2=map(int,re.findall(r"\d+",viewport.attrib["bounds"]))
            else:
                x1,y1,x2,y2=0,int(h*.16),w,int(h*.86)
            # Avoid dragging across disabled numeric fields; a narrow side
            # gutter stays inside the ScrollView but outside the text inputs.
            x=x1+int((x2-x1)*(.035 if attempt%2==0 else .12))
            high=y1+int((y2-y1)*.18)
            low=y1+int((y2-y1)*.78)
            start,end=(low,high) if direction==1 else (high,low)
            execute("adb","shell","input","swipe",str(x),str(start),str(x),str(end),"550")
            time.sleep(.6)
    try:
        screenshot("failure-scroll")
    except Exception:
        pass
    raise AssertionError(f"Cannot scroll to seller control {label}. Last hierarchy:\n{last[-9000:]}")

def assert_disabled(label):
    scroll_to(label)
    root,_=hierarchy()
    candidates=[node for node in root.iter() if label in (node.attrib.get("text"),node.attrib.get("content-desc"))]
    parents={child:parent for parent in root.iter() for child in parent}
    def disabled(n):
        while n is not None:
            if n.attrib.get("enabled")=="false":return True
            n=parents.get(n)
        return False
    assert any(disabled(n) for n in candidates),f"Preview mutation is not disabled: {label}"

def account_section(label):
    tap_text("حساب")
    wait_screen("حساب فروشنده")
    scroll_to(label)
    tap_text(label)

def main():
    assert BUYER_APK.is_file(), f"Buyer APK not built: {BUYER_APK}"
    assert SELLER_APK.is_file(), f"Seller APK not built: {SELLER_APK}"
    sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    assert sdk, "Android SDK not present"
    tools = glob.glob(sdk + "/build-tools/*/aapt")
    assert tools, "Android aapt not installed"
    aapt = max(tools, key=lambda path: tuple(
        int(part) for part in Path(path).parent.name.split(".")
    ))

    buyer_package = package_name(BUYER_APK, aapt)
    seller_package = package_name(SELLER_APK, aapt)
    assert buyer_package != seller_package, (
        f"Buyer and seller APKs must be separate apps, both use {buyer_package}"
    )
    print(
        f"Buyer package={buyer_package}; seller package={seller_package}",
        flush=True,
    )

    execute("adb", "install", "-r", str(SELLER_APK), timeout=150)
    installed_path = execute("adb", "shell", "pm", "path", seller_package)
    assert any(line.startswith("package:/") for line in installed_path.splitlines()), (
        f"Seller APK is not installed in Android package manager: {installed_path}"
    )
    registered_packages = execute("adb", "shell", "pm", "list", "packages")
    assert f"package:{seller_package}" in registered_packages.splitlines(), (
        "Installed seller APK is missing from package registry"
    )
    execute("adb", "shell", "monkey", "-p", seller_package, "1", timeout=60)

    # Preview has a separate local session, NOT seller authorization.
    ui = wait_screen(
        "پیشخوان فروشنده حنا",
        "ورود آزمایشی فروشنده بدون پیامک",
    )
    assert "پیشخوان کسب‌وکار" not in ui
    tap_text("ورود آزمایشی فروشنده بدون پیامک")
    ui = wait_screen("پیشخوان فروشنده حنا", "کسب‌وکار نمونه", "پذیرش سفارش جدید")
    assert "فروشنده فعال" not in ui
    assert "فروشگاه واقعی" not in ui
    # Preview survives restart, then exercise the actual approved views fully offline.
    execute("adb", "shell", "am", "force-stop", seller_package)
    execute("adb", "shell", "monkey", "-p", seller_package, "1", timeout=60)
    wait_screen("پیشخوان فروشنده حنا", "کسب‌وکار نمونه")
    execute("adb","shell","svc","wifi","disable")
    execute("adb","shell","svc","data","disable")
    try:
        wait_screen("پذیرش سفارش جدید")
        assert_disabled("توقف موقت سفارش‌های جدید")
        screenshot("01-dashboard")
        tap_text("سفارش‌ها")
        wait_screen("سفارش‌های فروشگاه","کسب‌وکار نمونه")
        scroll_to("دریافت PDF فاکتور")
        assert_disabled("دریافت PDF فاکتور")
        assert_disabled("شروع آماده‌سازی")
        screenshot("02-orders")
        # Switch modes uses approved orders/returns navigation.
        tap_text("بازگشت")
        tap_text("سفارش‌ها")
        wait_screen("مرجوعی‌ها")
        tap_text("مرجوعی‌ها")
        wait_screen("کالای آسیب‌دیده")
        assert_disabled("ثبت تماس اول")
        screenshot("03-returns")
        tap_text("کالاها")
        wait_screen("کالاهای فروشگاه")
        assert_disabled("ذخیره تغییرات")
        screenshot("04-products")
        scroll_to("مشخصات بسته‌بندی مونو")
        tap_text("مشخصات بسته‌بندی مونو")
        # The original closed button contains the title as a substring; require
        # its expanded/reload control and actual loaded field, not that substring.
        scroll_to("دریافت دوباره مشخصات بسته‌بندی")
        scroll_to("تعداد کیسه")
        screenshot("05-packaging-fields")
        scroll_to("ذخیره مشخصات")
        assert_disabled("ذخیره مشخصات")
        screenshot("05-packaging")
        # Open the approved catalog request form without access to photos or writes.
        tap_text("خانه")
        tap_text("کالاها")
        scroll_to("کالای موردنظر در کتابخانه نیست؟")
        tap_text("کالای موردنظر در کتابخانه نیست؟")
        scroll_to("انتخاب عکس واقعی کالا")
        assert_disabled("انتخاب عکس واقعی کالا")
        assert_disabled("ارسال برای بررسی")
        screenshot("06-catalog-request")
        account_section("موجودی و دسترس‌پذیری")
        wait_screen("موجودی و دسترس‌پذیری","پذیرش سفارش جدید")
        assert_disabled("توقف موقت سفارش‌های جدید")
        screenshot("07-inventory")
        account_section("قیمت‌گذاری")
        wait_screen("قیمت‌گذاری")
        assert_disabled("ذخیره تغییرات")
        screenshot("08-pricing")
        account_section("تسویه‌حساب‌ها")
        wait_screen("تسویه تجمیعی روزانه")
        screenshot("09-settlements")
        scroll_to("ریز فاکتورهای این تسویه")
        tap_text("ریز فاکتورهای این تسویه")
        assert_disabled("دریافت PDF فاکتور")
        screenshot("10-payout-detail")
        scroll_to("تأیید شرایط و نرخ قرارداد")
        assert_disabled("تأیید شرایط و نرخ قرارداد")
        screenshot("11-bnpl-contract")
        account_section("گزارش‌ها")
        wait_screen("گزارش‌ها")
        scroll_to("فروش و سفارش‌ها")
        screenshot("12-reports")
        tap_text("اعلان‌ها")
        wait_screen("اعلان‌ها","تغییر وضعیت سفارش")
        assert_disabled("علامت‌گذاری به عنوان خوانده شده")
        screenshot("13-notifications")
        tap_text("حساب")
        account_ui = wait_screen("حساب فروشنده", "حساب کسب‌وکار","فروشگاه نمونه حنا")
        assert "فروشگاه واقعی" not in account_ui
        screenshot("14-account")
        account_section("اطلاعات کسب‌وکار")
        wait_screen("اطلاعات کسب‌وکار","نام فروشگاه")
        screenshot("15-business")
        account_section("محدوده فعالیت")
        wait_screen("محدوده فعالیت","استان")
        screenshot("16-activity")
        account_section("پشتیبانی")
        wait_screen("پشتیبانی","تیکت جدید")
        assert_disabled("ثبت تیکت")
        screenshot("17-support")
    finally:
        execute("adb","shell","svc","wifi","enable",check=False)
        execute("adb","shell","svc","data","enable",check=False)

    print(
        "PASS: separate seller APK installed, preview entry without OTP, "
        "local persistence and approved seller views fully offline; mutations disabled",
        flush=True,
    )


if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        print(f"SELLER ANDROID SMOKE FAILED: {exc}", file=sys.stderr)
        try:
            logs = execute("adb", "logcat", "-d", "-s",
                           "ReactNativeJS:E", "AndroidRuntime:E",
                           timeout=30, check=False)
            print(logs[-11000:], file=sys.stderr)
        except Exception:
            pass
        raise
