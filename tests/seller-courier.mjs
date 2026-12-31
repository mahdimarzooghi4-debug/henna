import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSellerCourier,courierAssignmentNotice,courierPollable,sellerCourierLabels} from '../packages/seller-commerce/courier.ts';
const id='ceda271a-f21b-4c54-86a8-360c040d9475';
test('exact order and known verified status; no surplus personal data',()=>{
 for(const state of Object.keys(sellerCourierLabels)) assert.deepEqual(parseSellerCourier({orderId:id,state},id),{orderId:id,state});
 assert.equal(parseSellerCourier({orderId:id,state:'COURIER_ASSIGNED',phone:'0000'},id),null);
 assert.equal(parseSellerCourier({orderId:id,state:'not_real'},id),null);
 assert.equal(parseSellerCourier({orderId:id,state:'COURIER_ASSIGNED'},'eedf271a-f21b-4c54-86a8-360c040d9475'),null);
});
test('assignment notice and polling distinguish confirmation and terminal states',()=>{
 for(const state of Object.keys(sellerCourierLabels)) assert.equal(courierAssignmentNotice(state),['COURIER_ASSIGNED','ARRIVED_PICKUP'].includes(state));
 for(const state of ['DISABLED','PICKUP','NOT_ACTIVE','FAILED','DELIVERED','CANCELLED']) assert.equal(courierPollable(state),false);
 for(const state of ['NOT_RECORDED','NOT_CONFIRMED','UNAVAILABLE','COURIER_ASSIGNED','ARRIVED_PICKUP']) assert.equal(courierPollable(state),true);
});
