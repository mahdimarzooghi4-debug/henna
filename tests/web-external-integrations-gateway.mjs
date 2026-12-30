import assert from "node:assert/strict";
import { createServer } from "node:https";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp=mkdtempSync(join(tmpdir(),"henna-integrations-"));
const base="http://127.0.0.1:3055";
const token="hn1_"+Buffer.alloc(32,9).toString("base64url");
let server,web,logs="",calls=0,mode="ok";
const orderId = "01234567-89ab-4cde-8fab-0123456789ab";
const requestId = "drq_0123456789abcdef0123456789abcdef";
const valid = {
  orderId, correlationState: "REQUEST_RECEIVED", deliveryRequestId: requestId,
  providerStatus: "RECEIVED", missionId: null, missionStatus: null, committedDeliveryAt: null,
  correlationUpdatedAtUtc: "2026-12-11T12:00:00Z", correlationRevision: 2,
  quote: { quote_id: "qte_test", delivery_request_id: requestId, version: 1,
    issued_at: "2026-12-11T12:00:00Z", expires_at: "2026-12-11T12:15:00Z",
    recorded_at: "2026-12-11T12:00:00Z", is_expired: false, distance_meters: 4999.999,
    hana_distance_meters_exact: "4999.999", hana_distance_eligible: true, hana_display_whole_kilometers: 4,
    fare_toman: 35000, buyer_share_toman: 17500, seller_share_toman: 17500 },
  promise: { promise_id: "prm_test", delivery_request_id: requestId, version: 1,
    committed_delivery_at: "2026-12-11T15:00:00Z", outcome: "ACCEPTED" },
};

async function main(){
  const cert=join(temp,"tls.crt"),key=join(temp,"tls.key");
  assert.equal(spawnSync("openssl",[
    "req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,
    "-days","1","-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1",
  ],{stdio:"ignore"}).status,0);

  server=createServer({key:readFileSync(key),cert:readFileSync(cert)},(req,res)=>{
    calls++;
    assert.equal(req.method,"GET");
    if(req.url === "/api/v1/admin/integrations/mono/orders/"+orderId+"/status") {
      assert.equal(req.headers.authorization,"Bearer "+token);
      assert.equal(req.headers.cookie,undefined);
      if(mode==="forbidden"){res.writeHead(403);res.end("secret");return;}
      if(mode==="missing"){res.writeHead(404);res.end("secret");return;}
      res.writeHead(200,{"Content-Type":"application/json"});
      if(mode==="oversize"){res.end(JSON.stringify({...valid,padding:"x".repeat(33000)}));return;}
      res.end(JSON.stringify({...valid,orderId:mode==="mismatch"?"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa":orderId,courierLocation:{latitude:35,longitude:51},providerPayload:"secret"}));return;
    }
    assert.equal(req.url,"/api/v1/admin/integrations/status");
    assert.equal(req.method,"GET");
    assert.equal(req.headers.authorization,"Bearer "+token);
    assert.equal(req.headers.cookie,undefined);
    res.writeHead(200,{"Content-Type":"application/json"});
    res.end(JSON.stringify({
      sms:{configured:false,requiredForPublicSignIn:true,secret:"hidden"},
      sellerIdentity:{configured:false,
        requiredForNaturalSellerVerification:true},
      payment:{configured:false,requiredForExternalPayment:true},
      ibanOwnership:{configured:false,requiredForWithdrawalOwnership:true},
      logistics:{configured:false,requiredForDelivery:true},
      allExternalReady:false,
      providerSecrets:"never-forward",
    }));
  });
  await new Promise(resolve=>server.listen(3485,"127.0.0.1",resolve));

  web=spawn("npm",["run","start","--workspace","@hana/web-marketplace",
    "--","-p","3055","-H","127.0.0.1"],{
      detached:true,stdio:["ignore","pipe","pipe"],
      env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",
        HANA_API_BASE_URL:"https://127.0.0.1:3485",NODE_EXTRA_CA_CERTS:cert},
    });
  web.stdout.on("data",v=>logs+=v);web.stderr.on("data",v=>logs+=v);
  for(let i=0;i<45;i++){
    if(web.exitCode!==null)throw Error(logs);
    try{if((await fetch(base+"/auth")).ok)break;}catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }

  assert.equal((await fetch(base+"/api/admin/integrations/status")).status,401);
  assert.equal(calls,0);
  assert.equal((await fetch(base+"/api/admin/integrations/status?x=1",{
    headers:{Cookie:"__Host-hana_session="+token},
  })).status,400);
  assert.equal(calls,0);

  const response=await fetch(base+"/api/admin/integrations/status",{
    headers:{Cookie:"__Host-hana_session="+token},
  });
  assert.equal(response.status,200);
  const body=await response.json();
  assert.deepEqual(body,{
    sms:{configured:false,requiredForPublicSignIn:true},
    sellerIdentity:{configured:false,
      requiredForNaturalSellerVerification:true},
    payment:{configured:false,requiredForExternalPayment:true},
    ibanOwnership:{configured:false,requiredForWithdrawalOwnership:true},
    logistics:{configured:false,requiredForDelivery:true},
    allExternalReady:false,
  });
  assert.equal(JSON.stringify(body).includes("secret"),false);
  assert.equal(calls,1);
  const path=base+"/api/admin/integrations/mono/order-status?orderId="+orderId;
  const auth={headers:{Cookie:"__Host-hana_session="+token}};
  assert.equal((await fetch(path)).status,401);
  assert.equal((await fetch(path+"&orderId="+orderId,auth)).status,400);
  assert.equal((await fetch(path+"&missionId=mis_test",auth)).status,400);
  assert.equal(calls,1);
  const status=await fetch(path,auth);
  assert.equal(status.status,200);
  assert.equal(status.headers.get("cache-control"),"no-store");
  const projection=await status.json();
  assert.equal(projection.orderId,orderId);
  assert.equal(projection.quote.fareToman,35000);
  assert.equal(projection.quote.distanceMeters,4999.999);
  assert.equal(projection.quote.hanaDistanceMetersExact,"4999.999");
  assert.equal(projection.quote.hanaDistanceEligible,true);
  assert.equal(projection.quote.hanaDisplayWholeKilometers,4);
  assert.equal(Object.hasOwn(projection,"courierLocation"),false);
  assert.equal(JSON.stringify(projection).includes("secret"),false);
  for(const [next,expected] of [["forbidden",403],["missing",404],["mismatch",503],["oversize",503]]){
    mode=next;
    const rejected=await fetch(path,auth);
    assert.equal(rejected.status,expected);
    assert.equal(rejected.headers.get("cache-control"),"no-store");
    assert.equal((await rejected.text()).includes("secret"),false);
  }
  assert.equal(calls,6);
  console.log("External integration and Mono order status BFF: auth, binding, no cookie leak and bounded DTO passed.");
}

try{await main();}finally{
  if(web?.pid){try{process.kill(-web.pid,"SIGTERM");}catch{}}
  if(server)await new Promise(resolve=>server.close(resolve));
  rmSync(temp,{recursive:true,force:true});
}
