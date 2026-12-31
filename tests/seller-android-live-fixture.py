#!/usr/bin/env python3
"""CI-only local HTTPS seller fixture, no real OTP, data, money, or provider."""
import datetime as dt
import json
import ssl
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ACTOR="60000000-0000-4000-8000-000000000022"
ORDER="60000000-0000-4000-8000-000000000021"
PRODUCT="60000000-0000-4000-8000-000000000024"
OFFER="60000000-0000-4000-8000-000000000025"
CHALLENGE="60000000-0000-4000-8000-000000000026"
TOKEN="hn1_"+"A"*43
PHONE="09123456789"
NOW="2026-12-29T10:00:00Z"
STATE=Path(sys.argv[3])
SELLER={"sellerAccess":True,"sellerPanelEnabled":True,"trackingCode":"HNA-0123456789ABCDEF","activatedAtUtc":NOW,"storeName":"فروشگاه آزمایشی اندروید","businessName":"فروشگاه آزمایشی اندروید","offeringType":"GOOD","capabilities":{"dashboard":True,"orders":True,"listings":True,"serviceListings":False,"inventory":True,"pricing":True,"settlements":True,"reports":True}}
ORDER_ROW={"Id":ORDER,"State":"PAID","Version":1,"FulfillmentMode":"PICKUP","RefundState":"NONE","TotalRial":350000,"CreatedAtUtc":NOW,"Items":[{"ProductId":PRODUCT,"ProductName":"پنیر آزمایشی اندروید","Quantity":1,"UnitPriceRial":350000,"RefundedQuantity":0}]}
OFFER_ROW={"Id":OFFER,"ProductId":PRODUCT,"CategoryId":ACTOR,"PriceRial":350000,"Stock":12,"Version":1,"Published":True}
INTAKE_ROW={"SellerId":ACTOR,"AcceptingOrders":True,"Version":0,"UpdatedAtUtc":None}
PRODUCT_ROW={"id":PRODUCT,"categoryId":ACTOR,"kind":"GOOD","name":"پنیر آزمایشی اندروید","description":None,"imageUrl":None}
INVOICE={"orderId":ORDER,"invoiceId":OFFER,"number":15,"issuedAtUtc":NOW,"buyerName":"مشتری آزمایشی","sellerName":"فروشگاه آزمایشی اندروید","purchaseType":"PERSONAL","issuer":{"legalName":"شرکت حنا (آزمایشی)","stampPngBase64":None},"seller":{"applicantType":"NATURAL","name":"فروشنده آزمایشی","storeName":"فروشگاه آزمایشی اندروید","legalNationalId":None,"registrationNumber":None,"economicCode":None,"address":"نشانی نمونه","postalCode":"1234567890","businessPhone":"02112345678"},"buyerAddress":"نشانی نمونه خریدار","company":None,"items":[{"productName":"پنیر آزمایشی اندروید","quantity":1,"unitPriceRial":350000}],"totalRial":350000,"cashPaidRial":350000,"creditPaidRial":0,"state":"ISSUED","taxRegistrationState":"NOT_RECORDED"}
PAYOUT_ID="60000000-0000-4000-8000-000000000033"
HISTORICAL_ORDER="60000000-0000-4000-8000-000000000034"
PAYOUT_AMOUNTS={"GrossRial":400000,"RefundRial":20000,"PenaltyRial":10000,"FixedFeeRial":10000,"NetRial":360000}
PAYOUT={**PAYOUT_AMOUNTS,"Id":PAYOUT_ID,"CycleId":"60000000-0000-4000-8000-000000000035","SellerId":ACTOR,"BusinessDate":"2026-12-28","CutoffUtc":"2026-12-28T20:30:00Z","PreparedAtUtc":"2026-12-28T20:31:00Z","State":"AWAITING_VERIFIED_BANK_DESTINATION","Lines":[{**PAYOUT_AMOUNTS,"SettlementId":"60000000-0000-4000-8000-000000000036","OrderId":HISTORICAL_ORDER,"FeeVersion":"fee-fixture"}]}
lock=threading.Lock()
auth=False
receipts={}
events={"intake":0,"otp":0,"orders":0,"offer":0,"invoice":0,"logout":0,"payouts":0}
def record():
    STATE.write_text(json.dumps(events|{"acceptingOrders":INTAKE_ROW["AcceptingOrders"],"intakeVersion":INTAKE_ROW["Version"],"orderVersion":ORDER_ROW["Version"],"stock":OFFER_ROW["Stock"],"offerVersion":OFFER_ROW["Version"]}))
def page(items): return {"page":1,"pageSize":20,"items":items}
def report():
    state=ORDER_ROW["State"]
    return {"orders":1,"paid":int(state=="PAID"),"preparing":int(state=="PREPARING"),"readyForPickup":0,"collected":0,"cancelled":0,"grossRial":350000,"openIncidents":0,"incidentRefundRial":0,"preparedSettlements":0,"settlementGrossRial":0,"settlementRefundRial":0,"settlementPenaltyRial":0,"settlementFeeRial":0,"settlementNetRial":0,"financeReviewRequired":0}
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def send(self,status,value=None):
        data=json.dumps(value,ensure_ascii=False).encode() if value is not None else b""
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers();self.wfile.write(data)
    def failed(self,status=400):self.send(status,{"error":"INVALID_COMMERCE_INPUT"})
    def valid(self):return auth and self.headers.get("Authorization")=="Bearer "+TOKEN
    def do_GET(self):
        path=urlparse(self.path).path
        if path=="/health":return self.send(200,{"ok":True})
        if path=="/api/v1/catalog/products/"+PRODUCT:return self.send(200,PRODUCT_ROW)
        if path=="/api/v1/catalog/products":return self.send(200,{"page":1,"pageSize":20,"total":1,"items":[PRODUCT_ROW]})
        if not self.valid():return self.failed(401)
        with lock:
            if path=="/api/v1/auth/session":return self.send(200,{"accountId":ACTOR})
            if path=="/api/v1/seller/access":return self.send(200,SELLER)
            if path=="/api/v1/seller/availability":return self.send(200,INTAKE_ROW)
            if path=="/api/v1/seller/report":return self.send(200,report())
            if path=="/api/v1/seller/bnpl-contracts":return self.send(200,{"sellerId":ACTOR,"page":1,"pageSize":20,"providerAvailable":False,"policies":[{"policyId":OFFER,"providerCode":"ci-bnpl","providerName":"تأمین‌کننده نمونه","version":1,"rateBasisPoints":1100,"approvalReference":"قرارداد نمونه","approvedAtUtc":NOW,"accepted":False}],"items":[]})
            if path=="/api/v1/seller/orders":return self.send(200,page([ORDER_ROW]))
            if path=="/api/v1/seller/offers":return self.send(200,page([OFFER_ROW]))
            if path=="/api/v1/seller/orders/"+ORDER+"/invoice":
                events["invoice"]+=1;record();return self.send(200,INVOICE)
            if path=="/api/v1/seller/payout-batches":
                events["payouts"]+=1;record();return self.send(200,page([PAYOUT]))
            if path in ["/api/v1/seller/incidents","/api/v1/seller/settlements","/api/v1/seller/notifications","/api/v1/me/tickets","/api/v1/seller/mono-packaging-profiles"]:return self.send(200,page([]))
            return self.failed(404)
    def do_POST(self):
        global auth
        path=urlparse(self.path).path
        try:
            length=int(self.headers.get("Content-Length","0"))
            if not 0<length<=16000:return self.failed()
            raw=self.rfile.read(length);body=json.loads(raw)
        except Exception:return self.failed()
        with lock:
            if path=="/api/v1/auth/otp/request":
                return self.send(202,{"challengeId":CHALLENGE}) if body=={"phone":PHONE} else self.failed()
            if path=="/api/v1/auth/otp/verify":
                if body!={"phone":PHONE,"code":"123456","challengeId":CHALLENGE,"application":"seller"}:return self.failed()
                auth=True;events["otp"]+=1;record()
                return self.send(200,{"accessToken":TOKEN,"tokenType":"Bearer","accountId":ACTOR,"expiresAtUtc":(dt.datetime.now(dt.timezone.utc)+dt.timedelta(hours=1)).isoformat()})
            if not self.valid():return self.failed(401)
            key=self.headers.get("Idempotency-Key")
            if not key:return self.failed()
            if key in receipts:
                old_path,old_raw,result=receipts[key]
                return self.send(200,result) if (old_path,old_raw)==(path,raw) else self.failed(409)
            if path=="/api/v1/seller/availability":
                if self.headers.get("X-Hana-Expected-Actor")!=ACTOR or set(body)!={"acceptingOrders","expectedVersion"} or type(body["acceptingOrders"]) is not bool or body["expectedVersion"]!=INTAKE_ROW["Version"] or body["acceptingOrders"]==INTAKE_ROW["AcceptingOrders"]:return self.failed(409)
                INTAKE_ROW.update(AcceptingOrders=body["acceptingOrders"],Version=INTAKE_ROW["Version"]+1,UpdatedAtUtc=NOW);events["intake"]+=1;result=dict(INTAKE_ROW)
            elif path=="/api/v1/seller/orders/"+ORDER+"/state":
                if body!={"expectedVersion":1,"state":"PREPARING"} or ORDER_ROW["Version"]!=1:return self.failed(409)
                ORDER_ROW.update(State="PREPARING",Version=2);events["orders"]+=1;result=dict(ORDER_ROW)
            elif path=="/api/v1/seller/offers":
                if body!={"offerId":OFFER,"productId":PRODUCT,"priceRial":350000,"stock":17,"expectedVersion":1} or OFFER_ROW["Version"]!=1:return self.failed(409)
                OFFER_ROW.update(Stock=17,Version=2);events["offer"]+=1;result=dict(OFFER_ROW)
            else:return self.failed(404)
            receipts[key]=(path,raw,result);record();return self.send(200,result)
    def do_DELETE(self):
        global auth
        if self.path!="/api/v1/auth/session" or not self.valid():return self.failed(401)
        auth=False;events["logout"]+=1;record();return self.send(204)

server=ThreadingHTTPServer(("127.0.0.1",18443),Handler)
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(sys.argv[1],sys.argv[2])
server.socket=context.wrap_socket(server.socket,server_side=True)
record()
server.serve_forever()
