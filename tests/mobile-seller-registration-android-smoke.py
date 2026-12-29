#!/usr/bin/env python3
"""Installed seller APK: synthetic second account, no external provider or production calls."""
import glob,json,os,re,sys,time,subprocess
from pathlib import Path
from mobile_seller_android_smoke_import import execute,package_name,wait_screen,tap_text,tap_phone_input,hierarchy
ROOT=Path(__file__).resolve().parent.parent
APK=ROOT/"apps/mobile-seller/android/app/build/outputs/apk/release/app-release.apk"
FIXTURE=Path(sys.argv[1]);CONTROL=FIXTURE.with_suffix(".control")
OUT=ROOT/"artifacts/seller-registration-android";OUT.mkdir(parents=True,exist_ok=True)
def capture(name):(OUT/(name+".png")).write_bytes(subprocess.check_output(["adb","exec-out","screencap","-p"],timeout=20))
def bounds(n):return list(map(int,re.findall(r"\d+",n.attrib.get("bounds",""))))
def scroll(direction):
    dim=execute("adb","shell","wm","size")
    w,h=map(int,re.findall(r"(\d+)x(\d+)",dim)[-1]);x=str(int(w*.06))
    # Swipe in the scroll container gutter, not inside TextInput (which may consume drags).
    a,b=(int(h*.88),int(h*.24)) if direction=="down" else (int(h*.24),int(h*.88))
    execute("adb","shell","input","swipe",x,str(a),x,str(b),"380");time.sleep(.4)
def find(label,edit=False):
    for direction in ["down","up"]:
        for _ in range(10):
            root,screen=hierarchy()
            nodes=[n for n in root.iter() if ((n.attrib.get("content-desc")==label and "EditText" in n.attrib.get("class","")) if edit else (n.attrib.get("text")==label or n.attrib.get("content-desc")==label)) and len(bounds(n))==4 and bounds(n)[3]-bounds(n)[1]>15]
            if nodes:return nodes[0]
            scroll(direction)
    capture("failed-control")
    print("Final visible controls:",[(n.attrib.get("text"),n.attrib.get("content-desc"),n.attrib.get("bounds"),n.attrib.get("enabled")) for n in root.iter() if n.attrib.get("text") or n.attrib.get("content-desc")])
    raise AssertionError(f"Visible control missing: {label}")
def click(label):
    x1,y1,x2,y2=bounds(find(label));execute("adb","shell","input","tap",str((x1+x2)//2),str((y1+y2)//2));time.sleep(.4)
def entry(label,value):
    x1,y1,x2,y2=bounds(find(label,edit=True));execute("adb","shell","input","tap",str((x1+x2)//2),str((y1+y2)//2))
    execute("adb","shell","input","keyevent","KEYCODE_MOVE_END")
    for _ in range(30):execute("adb","shell","input","keyevent","KEYCODE_DEL")
    execute("adb","shell","input","text",value.replace(" ","%s"))
    execute("adb","shell","input","keyevent","4");time.sleep(.4)
def verify(**expected):
    deadline=time.monotonic()+30
    while time.monotonic()<deadline:
        state=json.loads(FIXTURE.read_text())
        if all(state.get(key)==value for key,value in expected.items()):return
        time.sleep(1)
    raise AssertionError(f"Fixture mismatch: {expected} vs {state}")
def top():
    for _ in range(5):scroll("up")
def advance(step):
    click("ذخیره و ادامه")
    verify(step=step,revision=step)
    top()
def main():
    sdk=os.environ.get("ANDROID_HOME") or os.environ["ANDROID_SDK_ROOT"]
    tools=glob.glob(sdk+"/build-tools/*/aapt");assert tools and APK.is_file()
    pkg=package_name(APK,sorted(tools)[-1])
    execute("adb","install","-r",str(APK),timeout=150);execute("adb","shell","pm","clear",pkg)
    execute("adb","shell","monkey","-p",pkg,"1",timeout=60)
    wait_screen("ورود به حساب فروشنده","دریافت کد تأیید");tap_phone_input();execute("adb","shell","input","text","09123456780");tap_text("دریافت کد تأیید")
    wait_screen("کد شش‌رقمی ارسال‌شده را وارد کنید.");tap_phone_input();execute("adb","shell","input","text","123456");tap_text("تأیید و ورود")
    wait_screen("درخواست همکاری فروشندگان حنا","اطلاعات اولیه");capture("01-initial")
    for label,value in [("نام فروشگاه","Registration CI"),("نام مسئول فروشگاه","Test Owner"),("شماره موبایل تأییدشده","09123456780"),("شهر یا منطقه","Tehran"),("نشانی اولیه فروشگاه","Fixture address"),("کدپستی","1234567890")]:entry(label,value)
    advance(1);wait_screen("نوع متقاضی","شخص حقیقی");capture("02-type")
    # Real process kill/restart restores confirmed server draft through the secure session.
    execute("adb","shell","am","force-stop",pkg);execute("adb","shell","monkey","-p",pkg,"1",timeout=60)
    wait_screen("نوع متقاضی","شخص حقیقی");verify(otp=1,step=1)
    click("شخص حقیقی");advance(2);wait_screen("احراز هویت","کد ملی");capture("03-identity")
    entry("کد ملی","0013549820");advance(3);wait_screen("اطلاعات کسب‌وکار","Fixture category");capture("04-business")
    click("Fixture category");entry("نام کسب‌وکار","Business CI");entry("شرح فعالیت","Fixture goods");entry("تلفن کسب‌وکار","02112345678");click("کالا");advance(4)
    wait_screen("محدوده فعالیت","Fixture province");capture("05-activity")
    click("Fixture province");click("Fixture city");entry("نشانی محل فعالیت","Activity address");entry("ساعات فعالیت","8-17");entry("محدوده ارائه خدمت","Fixture locality");click("○ تحویل حضوری");advance(5)
    wait_screen("اطلاعات تکمیلی","نام مسئول ثبت‌نام");capture("06-additional")
    # Exercise the lower contact hours input directly (including scroll and keyboard dismissal).
    entry("ساعات پاسخ‌گویی","8-17")
    advance(6);wait_screen("بازبینی و ثبت نهایی","خلاصه اطلاعات ثبت‌شده");capture("07-review")
    click("○ صحت اطلاعات ثبت‌شده را تأیید می‌کنم.");click("ثبت نهایی درخواست")
    verify(revision=7,submission=1,stages=[1,2,3,4,5,6]);top();wait_screen("در حال بررسی","کد پیگیری: HNA-0123456789ABCDEF");capture("08-status")
    CONTROL.write_text("NEEDS_INFORMATION");click("تازه‌سازی اطلاعات ثبت‌شده");tap_text("بازخوانی");top();wait_screen("نیازمند تکمیل اطلاعات","Please provide scope");capture("09-amendment")
    entry("پاسخ اصلاحی","Additional response");click("ذخیره پاسخ اصلاحی");verify(amendmentSave=1);click("ارسال مجدد برای بررسی");tap_text("ارسال");verify(amendmentSubmit=1,revision=8);top();wait_screen("در حال بررسی")
    CONTROL.write_text("APPROVED_ACTIVE");click("بررسی وضعیت فعال‌سازی پنل");wait_screen("Registration CI","سفارش‌های جدید","در حال پذیرش");capture("10-active")
    print("PASS: native registration from OTP to six persisted stages, secure restart, final submission, review amendment, and active seller transition.")
if __name__=="__main__":main()
