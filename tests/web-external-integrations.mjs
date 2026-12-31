import assert from "node:assert/strict";
import test from "node:test";
import {
  parseExternalIntegrationStatus,
} from "../apps/web-marketplace/lib/external-integration-status.ts";

test("external integration readiness is bounded and internally consistent",()=>{
  const parsed=parseExternalIntegrationStatus({
    sms:{configured:false,requiredForPublicSignIn:true,secret:"x"},
    sellerIdentity:{configured:true,
      requiredForNaturalSellerVerification:true,provider:"x"},
    payment:{configured:false,requiredForExternalPayment:true},
    ibanOwnership:{configured:false,requiredForWithdrawalOwnership:true},
    logistics:{configured:false,requiredForDelivery:true},
    allExternalReady:false,
    extra:"hidden",
  });
  assert.deepEqual(parsed,{
    sms:{configured:false,requiredForPublicSignIn:true},
    sellerIdentity:{configured:true,
      requiredForNaturalSellerVerification:true},
    payment:{configured:false,requiredForExternalPayment:true},
    ibanOwnership:{configured:false,requiredForWithdrawalOwnership:true},
    logistics:{configured:false,requiredForDelivery:true},
    allExternalReady:false,
  });
  assert.equal(JSON.stringify(parsed).includes("secret"),false);
  assert.equal(parseExternalIntegrationStatus({
    sms:{configured:true,requiredForPublicSignIn:true},
    sellerIdentity:{configured:true,
      requiredForNaturalSellerVerification:true},
    payment:{configured:true,requiredForExternalPayment:true},
    ibanOwnership:{configured:true,requiredForWithdrawalOwnership:true},
    logistics:{configured:true,requiredForDelivery:true},
    allExternalReady:false,
  }),null);
  assert.equal(parseExternalIntegrationStatus({
    sms:{configured:false,requiredForPublicSignIn:false},
    sellerIdentity:{configured:false,
      requiredForNaturalSellerVerification:true},
    payment:{configured:false,requiredForExternalPayment:true},
    ibanOwnership:{configured:false,requiredForWithdrawalOwnership:true},
    logistics:{configured:false,requiredForDelivery:true},
    allExternalReady:false,
  }),null);
});

import { parseMonoDeliveryStatusView } from "../apps/web-marketplace/lib/mono-delivery-status.ts";
const orderId = "01234567-89ab-4cde-8fab-0123456789ab";
const requestId = "drq_0123456789abcdef0123456789abcdef";
const valid = {
  orderId, correlationState: "REQUEST_RECEIVED", deliveryRequestId: requestId,
  providerStatus: "RECEIVED", missionId: null, missionStatus: null, committedDeliveryAt: null,
  correlationUpdatedAtUtc: "2026-12-11T12:00:00Z", correlationRevision: 2,
  quote: { quote_id: "qte_test", delivery_request_id: requestId, version: 1,
    issued_at: "2026-12-11T12:00:00Z", expires_at: "2026-12-11T12:15:00Z",
    recorded_at: "2026-12-11T12:00:00Z", is_expired: false, distance_meters: 1500,
    hana_distance_meters_exact: "1500", hana_distance_eligible: true, hana_display_whole_kilometers: 1,
    fare_toman: 35000, buyer_share_toman: 17500, seller_share_toman: 17500 },
  promise: { promise_id: "prm_test", delivery_request_id: requestId, version: 1,
    committed_delivery_at: "2026-12-11T15:00:00Z", outcome: "ACCEPTED" },
};
test("Mono status projection honors actual nested JSON names and strips coordinates, identity and provider payload", () => {
  const result = parseMonoDeliveryStatusView({...valid, courierLocation:{latitude:35,longitude:51},
    quote:{...valid.quote, contact_phone:"secret"}, promise:{...valid.promise, providerPayload:"secret"}});
  assert.equal(result?.quote?.fareToman,35000);
  assert.equal(result?.promise?.outcome,"ACCEPTED");
  assert.equal(Object.hasOwn(result,"courierLocation"),false);
  assert.equal(JSON.stringify(result).includes("secret"),false);
});
test("Mono status rejects mismatched nested request, invalid mission, invalid share and absent required fields", () => {
  for (const bad of [
    {...valid, quote:{...valid.quote, delivery_request_id:"drq_ffffffffffffffffffffffffffffffff"}},
    {...valid, promise:{...valid.promise, delivery_request_id:"drq_ffffffffffffffffffffffffffffffff"}},
    {...valid, quote:{...valid.quote,seller_share_toman:1}},
    {...valid, correlationState:"MISSION_LINKED",missionId:"bad"},
    {...valid, promise:undefined},
    {...valid, correlationState:"PREPARED"},
    {...valid, missionStatus:"IN_TRANSIT"},
  ]) assert.equal(parseMonoDeliveryStatusView(bad),null);
});
test("Mono status recognizes local preparation without invented provider status", () => {
  const prepared = {...valid,correlationState:"PREPARED",deliveryRequestId:null,providerStatus:null,quote:null,promise:null};
  assert.deepEqual(parseMonoDeliveryStatusView(prepared),prepared);
});

import { parseMonoDeliveryStatusProjection } from "../apps/web-marketplace/lib/mono-delivery-status.ts";
test("browser projection binds the requested order and never projects private fields",()=>{
  const projected=parseMonoDeliveryStatusView(valid);
  assert.deepEqual(parseMonoDeliveryStatusProjection(projected,orderId),projected);
  assert.equal(parseMonoDeliveryStatusProjection(projected,"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),null);
  assert.equal(parseMonoDeliveryStatusProjection({...projected,quote:{...projected.quote,sellerShareToman:0}},orderId),null);
  assert.equal(parseMonoDeliveryStatusProjection({...projected,missionStatus:"IN_TRANSIT"},orderId),null);
  const clean=parseMonoDeliveryStatusProjection({...projected,courierLocation:{latitude:35,longitude:51},quote:{...projected.quote,phone:"secret"}},orderId);
  assert.deepEqual(clean,projected);
  assert.equal(JSON.stringify(clean).includes("secret"),false);
});

{
  const asDistance = (exact, hana_distance_eligible, hana_display_whole_kilometers) =>
    ({...valid, quote:{...valid.quote, distance_meters:Number(exact),
      hana_distance_meters_exact:exact, hana_distance_eligible, hana_display_whole_kilometers}});
  for(const [exact, eligible, display] of [["0",false,null],["0.001",true,0],
      ["999.999",true,0],["1000",true,1],["4999.999",true,4],
      ["4999.99999999999999",true,4],["5000",false,null],["5000.001",false,null]]) {
    const parsed=parseMonoDeliveryStatusView(asDistance(exact,eligible,display));
    assert.equal(parsed?.quote?.hanaDistanceMetersExact,exact);
    assert.equal(parsed?.quote?.hanaDistanceEligible,eligible);
    assert.equal(parsed?.quote?.hanaDisplayWholeKilometers,display);
    assert.deepEqual(parseMonoDeliveryStatusProjection(parsed,orderId),parsed);
    assert.equal(parseMonoDeliveryStatusView(asDistance(exact,!eligible,display)),null);
  }
  assert.equal(parseMonoDeliveryStatusView(asDistance("5e3",false,null)),null);
  assert.equal(parseMonoDeliveryStatusView(asDistance("05000",false,null)),null);
}
