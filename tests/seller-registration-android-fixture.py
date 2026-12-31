#!/usr/bin/env python3
"""CI-only synthetic second seller. Loopback TLS only, independent of active-seller fixture."""
import datetime as dt
import json
import ssl
import sys
import threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse,parse_qs
ACTOR="70000000-0000-4000-8000-000000000022"
CATEGORY="70000000-0000-4000-8000-000000000023"
PROVINCE="70000000-0000-4000-8000-000000000024"
CITY="70000000-0000-4000-8000-000000000025"
CHALLENGE="70000000-0000-4000-8000-000000000026"
AMENDMENT="70000000-0000-4000-8000-000000000027"
TOKEN="hn1_"+"B"*43
PHONE="09123456780"
TRACKING="HNA-0123456789ABCDEF"
NOW="2026-12-29T10:00:00Z"
ROOT="/api/v1/seller/registration"
STATE=Path(sys.argv[3])
CONTROL=STATE.with_suffix(".control")
if CONTROL.exists():CONTROL.unlink()
lock=threading.Lock()
auth=False
draft=None
amendment=None
review="UNDER_REVIEW"
submission_key=None
events={"otp":0,"stages":[],"submission":0,"amendmentSave":0,"amendmentSubmit":0,"logout":0}
def sync_control():
    global review
    if CONTROL.exists():
        requested=CONTROL.read_text().strip()
        if requested in ["NEEDS_INFORMATION","APPROVED_ACTIVE"] and draft and draft["status"]=="SUBMITTED":
            review=requested
        CONTROL.unlink()
def state():
    STATE.write_text(json.dumps(events|{"revision":draft["revision"] if draft else 0,"step":draft["completedStep"] if draft else 0,"review":review},ensure_ascii=False))
def seller():
    return {"sellerAccess":True,"sellerPanelEnabled":True,"trackingCode":TRACKING,"activatedAtUtc":NOW,"storeName":"Registration CI","businessName":"Business CI","offeringType":"GOOD","capabilities":{"dashboard":True,"orders":True,"listings":True,"serviceListings":False,"inventory":True,"pricing":True,"settlements":True,"reports":True}}
def report():
    return dict.fromkeys(["orders","paid","preparing","readyForPickup","collected","cancelled","grossRial","openIncidents","incidentRefundRial","preparedSettlements","settlementGrossRial","settlementRefundRial","settlementPenaltyRial","settlementFeeRial","settlementNetRial","financeReviewRequired"],0)
def status():
    result="APPROVED" if review=="APPROVED_ACTIVE" else review
    return {"trackingCode":TRACKING,"overallStatus":result,"applicantType":draft["applicantType"],"identityStatus":draft["identityStatus"],"submittedAtUtc":NOW,"accuracyConfirmedAtUtc":NOW,"reviewReason":"Please provide scope" if review=="NEEDS_INFORMATION" else None,"reviewedAtUtc":NOW if review!="UNDER_REVIEW" else None,"activatedAtUtc":NOW if review=="APPROVED_ACTIVE" else None,"sellerAccessEnabled":review=="APPROVED_ACTIVE","sellerPanelEnabled":review=="APPROVED_ACTIVE","steps":[{"key":k,"status":result if k=="REVIEW" else "COMPLETED"} for k in ["IDENTITY","BUSINESS","ACTIVITY","ADDITIONAL","REVIEW"]]}
def exact(body,fields):
    return isinstance(body,dict) and set(body)==set(fields)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,status,value=None):
        data=json.dumps(value,ensure_ascii=False).encode() if value is not None else b""
        self.send_response(status);self.send_header("Content-Type","application/json");self.send_header("Cache-Control","no-store");self.send_header("Content-Length",str(len(data)));self.end_headers();self.wfile.write(data)
    def failed(self,status=400):self.send(status,{"error":"INVALID_FIXTURE_REQUEST"})
    def valid(self):return auth and self.headers.get("Authorization")=="Bearer "+TOKEN
    def do_GET(self):
        path=urlparse(self.path).path
        if path=="/health":return self.send(200,{"ok":True})
        if path=="/api/v1/geography/provinces":return self.send(200,{"items":[{"id":PROVINCE,"name":"Fixture province","slug":"fixture-province"}]})
        if path=="/api/v1/geography/cities":
            if parse_qs(urlparse(self.path).query)!={"provinceId":[PROVINCE]}:return self.failed()
            return self.send(200,{"items":[{"id":CITY,"provinceId":PROVINCE,"name":"Fixture city","slug":"fixture-city"}]})
        if not self.valid():return self.failed(401)
        with lock:
            sync_control();state()
            if path=="/api/v1/auth/session":return self.send(200,{"accountId":ACTOR})
            if path=="/api/v1/seller/access":return self.send(200,seller()) if review=="APPROVED_ACTIVE" else self.failed(403)
            if path=="/api/v1/seller/report" and review=="APPROVED_ACTIVE":return self.send(200,report())
            if path=="/api/v1/seller/bnpl-contracts" and review=="APPROVED_ACTIVE":return self.send(200,{"sellerId":ACTOR,"page":1,"pageSize":20,"providerAvailable":False,"policies":[],"items":[]})
            if path=="/api/v1/seller/availability" and review=="APPROVED_ACTIVE":return self.send(200,{"SellerId":ACTOR,"AcceptingOrders":True,"Version":0,"UpdatedAtUtc":None})
            if path==ROOT:return self.send(200,draft) if draft else self.failed(404)
            if path==ROOT+"/business-categories":return self.send(200,{"configured":True,"items":[{"id":CATEGORY,"name":"Fixture category"}]})
            if path==ROOT+"/status":return self.send(200,status()) if draft and draft["status"]=="SUBMITTED" else self.failed(409)
            if path==ROOT+"/amendment":return self.send(200,{"trackingCode":TRACKING,"revision":draft["revision"],"reviewerReason":"Please provide scope","amendment":amendment}) if review=="NEEDS_INFORMATION" else self.failed(409)
            return self.failed(404)
    def body(self):
        length=int(self.headers.get("Content-Length","0"))
        if not 0<length<=16000:raise ValueError()
        return json.loads(self.rfile.read(length))
    def write(self,method):
        global auth,draft,amendment,review,submission_key
        path=urlparse(self.path).path
        try:body=self.body()
        except Exception:return self.failed()
        with lock:
            if method=="POST" and path=="/api/v1/auth/otp/request":return self.send(202,{"challengeId":CHALLENGE}) if body=={"phone":PHONE} else self.failed()
            if method=="POST" and path=="/api/v1/auth/otp/verify":
                if body!={"phone":PHONE,"code":"123456","challengeId":CHALLENGE,"application":"seller"}:return self.failed()
                auth=True;events["otp"]+=1;state()
                return self.send(200,{"accessToken":TOKEN,"tokenType":"Bearer","accountId":ACTOR,"expiresAtUtc":(dt.datetime.now(dt.timezone.utc)+dt.timedelta(hours=1)).isoformat()})
            if not self.valid():return self.failed(401)
            sync_control()
            if path==ROOT and method=="POST":
                if draft and draft["status"]=="SUBMITTED" and body==submission_key:return self.send(200,{"status":"SUBMITTED","revision":draft["revision"],"trackingCode":TRACKING,"submittedAtUtc":NOW,"accuracyConfirmedAtUtc":NOW})
                if not exact(body,["revision","idempotencyKey","confirmed"]) or not draft or draft["completedStep"]!=6 or body["revision"]!=draft["revision"] or body["confirmed"] is not True:return self.failed(409)
                submission_key=body;draft.update(status="SUBMITTED",revision=draft["revision"]+1,trackingCode=TRACKING,submittedAtUtc=NOW,accuracyConfirmedAtUtc=NOW)
                events["submission"]+=1;state();return self.send(200,{"status":"SUBMITTED","revision":draft["revision"],"trackingCode":TRACKING,"submittedAtUtc":NOW,"accuracyConfirmedAtUtc":NOW})
            if path==ROOT+"/amendment" and review=="NEEDS_INFORMATION":
                if body.get("revision")!=draft["revision"]:return self.failed(409)
                if method=="PUT":
                    if not exact(body,["revision","responseText","referenceUrl"]) or body["responseText"]!="Additional response" or body["referenceUrl"] is not None:return self.failed()
                    amendment={"id":AMENDMENT,"baseRevision":draft["revision"],"responseText":body["responseText"],"referenceUrl":None,"updatedAtUtc":NOW}
                    events["amendmentSave"]+=1;state();return self.send(200,{"amendmentId":AMENDMENT})
                if method=="POST" and amendment and body=={"revision":draft["revision"],"amendmentId":AMENDMENT}:
                    review="UNDER_REVIEW";draft["revision"]+=1;events["amendmentSubmit"]+=1;state();return self.send(200,{"reviewStatus":"UNDER_REVIEW"})
                return self.failed()
            if path==ROOT and method=="PUT":
                expected={"storeName":"Registration CI","ownerName":"Test Owner","phone":PHONE,"city":"Tehran","address":"Fixture address","postalCode":"1234567890","revision":0}
                if body!=expected or draft:return self.failed(409)
                draft={k:v for k,v in body.items() if k!="revision"}|{"status":"DRAFT","revision":1,"completedStep":1,"documentsRequired":False}
            elif draft and draft["status"]=="DRAFT":
                step=draft["completedStep"]
                expected_by_step={
                    1:("PUT","/applicant-type",{"revision":1,"applicantType":"NATURAL"},{"applicantType":"NATURAL"}),
                    2:("POST","/identity/natural",{"revision":2,"nationalCode":"0013549820"},{"identityStatus":"VERIFIED","nationalCodeMasked":"******9820"}),
                    3:("PUT","/business-information",{"revision":3,"categoryId":CATEGORY,"businessName":"Business CI","description":"Fixture goods","businessPhone":"02112345678","offeringType":"GOOD"},{"businessCategoryId":CATEGORY,"businessCategoryName":"Fixture category","businessName":"Business CI","businessDescription":"Fixture goods","businessPhone":"02112345678","offeringType":"GOOD"}),
                    4:("PUT","/activity-area",{"revision":4,"provinceId":PROVINCE,"cityId":CITY,"address":"Activity address","latitude":None,"longitude":None,"activityHours":"8-17","sellerDelivery":False,"pickup":True,"serviceArea":"Fixture locality"},{"activityProvinceId":PROVINCE,"activityProvinceName":"Fixture province","activityCityId":CITY,"activityCityName":"Fixture city","activityAddress":"Activity address","activityLatitude":None,"activityLongitude":None,"activityHours":"8-17","sellerDelivery":False,"pickup":True,"serviceArea":"Fixture locality"}),
                    5:("PUT","/additional-information",{"revision":5,"contactName":"Test Owner","contactRole":None,"backupPhone":None,"websiteOrSocial":None,"businessEmail":None,"responseHours":"8-17"},{"registrationContactName":"Test Owner","responseHours":"8-17"}),
                }
                expected=expected_by_step.get(step)
                if expected is None or method!=expected[0] or path!=ROOT+expected[1] or body!=expected[2]:return self.failed(409)
                draft.update(expected[3]);draft["revision"]+=1;draft["completedStep"]+=1
            else:return self.failed(409)
            events["stages"].append(draft["completedStep"]);state()
            return self.send(200,{"status":"DRAFT","revision":draft["revision"],"completedStep":draft["completedStep"],"identityStatus":draft.get("identityStatus")})
    def do_PUT(self):return self.write("PUT")
    def do_POST(self):return self.write("POST")
    def do_DELETE(self):
        global auth
        if self.path!="/api/v1/auth/session" or not self.valid():return self.failed(401)
        auth=False;events["logout"]+=1;state();self.send(204)
server=ThreadingHTTPServer(("127.0.0.1",18443),Handler)
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(sys.argv[1],sys.argv[2]);server.socket=context.wrap_socket(server.socket,server_side=True)
state();server.serve_forever()
