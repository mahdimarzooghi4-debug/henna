#!/usr/bin/env python3
"""Installed seller APK, synthetic TLS API fixture only. No real SMS/payment."""
import glob
import json
import os
import re
import sys
import time
from pathlib import Path
from mobile_seller_android_smoke_import import execute, package_name, wait_screen, tap_text, tap_phone_input, hierarchy

ROOT=Path(__file__).resolve().parent.parent
APK=ROOT/"apps/mobile-seller/android/app/build/outputs/apk/release/app-release.apk"
FIXTURE=Path(sys.argv[1])
OUT=ROOT/"artifacts/seller-live-android"
OUT.mkdir(parents=True,exist_ok=True)

def capture(name):
    import subprocess
    (OUT/(name+".png")).write_bytes(subprocess.check_output(["adb","exec-out","screencap","-p"],timeout=20))

def assert_navigation():
    root,_=hierarchy()
    labels=["حساب","اعلان‌ها","کالاها","سفارش‌ها","خانه"]
    positions=[]
    dim=execute("adb","shell","wm","size")
    width,height=map(int,re.findall(r"(\d+)x(\d+)",dim)[-1])
    for label in labels:
        candidates=[n for n in root.iter() if n.attrib.get("content-desc")==label and n.attrib.get("clickable")=="true"]
        assert candidates, f"Persistent navigation missing {label}"
        bounds=list(map(int,re.findall(r"\d+",candidates[-1].attrib["bounds"])))
        assert len(bounds)==4 and bounds[3]-bounds[1]>=90, f"Navigation touch target too small: {label}"
        assert bounds[3]>height*.91, f"Navigation is floating above bottom safe area: {label} {bounds}"
        positions.append(bounds)
    assert all(positions[i][0]<positions[i+1][0] for i in range(4)), "RTL navigation home must be rightmost"
    assert max(p[1] for p in positions)-min(p[1] for p in positions)<=3,"Navigation items not vertically aligned"

def native_input(label,value):
    root, _=hierarchy()
    nodes=[n for n in root.iter() if "EditText" in n.attrib.get("class","") and n.attrib.get("content-desc")==label]
    assert len(nodes)==1, f"Expected one native input {label!r}"
    coords=list(map(int,re.findall(r"\d+",nodes[0].attrib["bounds"])))
    assert len(coords)==4
    x1,y1,x2,y2=coords;execute("adb","shell","input","tap",str((x1+x2)//2),str((y1+y2)//2))
    execute("adb","shell","input","keyevent","KEYCODE_MOVE_END")
    for _ in range(24):execute("adb","shell","input","keyevent","KEYCODE_DEL")
    execute("adb","shell","input","text",value)

def verify_state(**expected):
    deadline=time.monotonic()+20
    while time.monotonic()<deadline:
        state=json.loads(FIXTURE.read_text())
        if all(state.get(key)==value for key,value in expected.items()):return
        time.sleep(1)
    raise AssertionError(f"Fixture state mismatch: expected {expected}, got {state}")

def main():
    sdk=os.environ.get("ANDROID_HOME") or os.environ["ANDROID_SDK_ROOT"]
    tools=glob.glob(sdk+"/build-tools/*/aapt")
    assert tools and APK.is_file()
    pkg=package_name(APK,sorted(tools)[-1])
    execute("adb","install","-r",str(APK),timeout=150)
    execute("adb","shell","pm","clear",pkg)
    # Optional AOSP keyboard contacts are unrelated; pre-deny as in buyer smoke.
    keyboard=execute("adb","shell","settings","get","secure","default_input_method").strip().split("/",1)[0]
    if keyboard=="com.android.inputmethod.latin":
        execute("adb","shell","pm","revoke","--user","0",keyboard,"android.permission.READ_CONTACTS",check=False)
        execute("adb","shell","pm","set-permission-flags","--user","0",keyboard,"android.permission.READ_CONTACTS","user-set","user-fixed",check=False)
    execute("adb","shell","am","start","-W","-n",pkg+"/.MainActivity",timeout=60)
    screen=wait_screen("ورود به حساب فروشنده","دریافت کد تأیید")
    assert "ورود آزمایشی فروشنده بدون پیامک" not in screen
    tap_phone_input()
    execute("adb","shell","input","text","09123456789")
    tap_text("دریافت کد تأیید")
    wait_screen("کد شش‌رقمی ارسال‌شده را وارد کنید.")
    tap_phone_input()
    execute("adb","shell","input","text","123456")
    tap_text("تأیید و ورود")
    wait_screen("فروشگاه آزمایشی اندروید","سفارش‌های جدید")
    verify_state(otp=1)
    assert_navigation()
    capture("dashboard")
    tap_text("سفارش‌ها")
    wait_screen("پنیر آزمایشی اندروید","بازگشت")
    assert_navigation()
    tap_text("بازگشت")
    wait_screen("فروشگاه آزمایشی اندروید","سفارش‌های جدید")
    assert_navigation()
    tap_text("کالاها")
    wait_screen("پنیر آزمایشی اندروید","بازگشت")
    assert_navigation()
    execute("adb","shell","input","keyevent","4")
    wait_screen("فروشگاه آزمایشی اندروید","سفارش‌های جدید")
    wait_screen("توقف موقت سفارش‌های جدید")
    tap_text("توقف موقت سفارش‌های جدید")
    tap_text("تأیید")
    wait_screen("پذیرش موقتاً متوقف است","از سرگیری پذیرش سفارش‌ها")
    verify_state(intake=1,acceptingOrders=False,intakeVersion=1,orderVersion=1)
    capture("intake-paused")
    tap_text("سفارش‌ها")
    wait_screen("پنیر آزمایشی اندروید","پرداخت‌شده","شروع آماده‌سازی")
    tap_text("شروع آماده‌سازی")
    wait_screen("در حال آماده‌سازی","اعلام آماده دریافت")
    verify_state(orders=1,orderVersion=2)
    assert_navigation()
    capture("orders")
    tap_text("خانه")
    wait_screen("از سرگیری پذیرش سفارش‌ها")
    tap_text("از سرگیری پذیرش سفارش‌ها");tap_text("تأیید")
    wait_screen("توقف موقت سفارش‌های جدید")
    verify_state(intake=2,acceptingOrders=True,intakeVersion=2,orderVersion=2)
    # Exercise the actual daily settlement read and per-invoice proof before the
    # existing native Android PDF chooser (which is separately required).
    tap_text("حساب")
    wait_screen("حساب فروشنده")
    for _ in range(6):
        _,screen=hierarchy()
        if "تسویه‌حساب‌ها" in screen:break
        execute("adb","shell","input","swipe","500","1450","500","500","300")
    tap_text("تسویه‌حساب‌ها")
    wait_screen("تسویه تجمیعی روزانه","در انتظار اتصال و تأیید بانکی","۷ دی ۱۴۰۵")
    verify_state(payouts=1)
    assert_navigation()
    capture("daily-payout")
    for _ in range(6):
        _,screen=hierarchy()
        if "ریز فاکتورهای این تسویه" in screen:break
        execute("adb","shell","input","swipe","500","1450","500","500","300")
    tap_text("ریز فاکتورهای این تسویه")
    for _ in range(6):
        _,screen=hierarchy()
        if "فاکتور ۶۰۰۰۰۰۰۰" in screen:break
        execute("adb","shell","input","swipe","500","1450","500","500","300")
    wait_screen("فاکتور ۶۰۰۰۰۰۰۰")
    for _ in range(5):
        _,screen=hierarchy()
        if "دریافت PDF فاکتور" in screen:break
        execute("adb","shell","input","swipe","500","1450","500","500","300")
    wait_screen("دریافت PDF فاکتور")
    capture("daily-payout-detail")
    tap_text("سفارش‌ها")
    wait_screen("دریافت PDF فاکتور")
    tap_text("دریافت PDF فاکتور")
    # Sharing is delegated to the real Android OS chooser, not a JS mock.
    try:
        wait_screen("Sharing 1 file",".pdf",timeout=90)
    except AssertionError:
        print("PDF fixture evidence:",FIXTURE.read_text(),flush=True)
        print(execute("adb","logcat","-d","-t","300",check=False),flush=True)
        capture("invoice-share-failure")
        raise
    verify_state(invoice=1)
    capture("invoice-share")
    execute("adb","shell","input","keyevent","4")
    wait_screen("پنیر آزمایشی اندروید")
    tap_text("کالاها")
    wait_screen("پنیر آزمایشی اندروید","موجودی","ذخیره تغییرات")
    native_input("موجودی","17")
    execute("adb","shell","input","keyevent","4")
    tap_text("ذخیره تغییرات")
    wait_screen("تغییر ثبت و تأیید شد.")
    verify_state(offer=1,stock=17,offerVersion=2)
    assert_navigation()
    capture("inventory")
    execute("adb","shell","am","force-stop",pkg)
    execute("adb","shell","monkey","-p",pkg,"1",timeout=60)
    wait_screen("فروشگاه آزمایشی اندروید","سفارش‌های جدید")
    verify_state(otp=1)
    tap_text("حساب")
    wait_screen("حساب فروشنده")
    # Button is below long account panel; scroll within native view.
    for _ in range(5):
        _,screen=hierarchy()
        if "خروج از حساب" in screen:break
        execute("adb","shell","input","swipe","500","1450","500","500","300")
    tap_text("خروج از حساب")
    wait_screen("ورود به حساب فروشنده","دریافت کد تأیید")
    verify_state(logout=1)
    print("PASS: genuine installed seller APK exercised TLS fixture login, active seller dashboard, order mutation, PDF share, inventory, persisted session and logout.")

if __name__=="__main__":main()
