import test from "node:test";
import assert from "node:assert/strict";
import {SellerRegistrationClient,registrationPending,parseRegistrationPending,parseRegistrationStatus,parseRegistrationAmendment} from "../apps/mobile-seller/src/seller-registration.ts";
import {blankRegistration,registrationStageInput,restoredRegistrationForm} from "../apps/mobile-seller/src/seller-registration-form.ts";
const actor="87b90ef6-415e-4485-8c61-4e9311fa6054",id="adcc2c87-328c-4658-a064-9cacdffdf084",item="550e8400-e29b-41d4-a716-446655440000",key="550e8400-e29b-41d4-a716-446655440001";
const api="https://hana.test",token="hn1_"+"A".repeat(43),root="/api/v1/seller/registration",trackingCode="HNA-0123456789ABCDEF",when="2026-10-05T11:00:00Z";
const f={...blankRegistration,storeName:"فروشگاه",ownerName:"نام",phone:"۰۹۱۲۳۴۵۶۷۸۹",city:"تهران",address:"آدرس",postalCode:"۱۲۳۴۵۶۷۸۹۰",applicantType:"NATURAL",nationalCode:"۰۰۱۳۵۴۹۸۲۰",businessCategoryId:id,businessName:"کسب‌وکار",businessDescription:"شرح",businessPhone:"۰۲۱۱۲۳۴۵۶۷۸",offeringType:"GOOD",activityProvinceId:id,activityCityId:item,activityAddress:"نشانی محل فعالیت",activityLatitude:35,activityLongitude:51,activityHours:"۸-۱۷",pickup:true,serviceArea:"تهران",registrationContactName:"نام",responseHours:"۸-۱۷"};
const response=(body,status=200)=>new Response(body===null?null:JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
const memory=(v=null)=>({read:async()=>v,write:async x=>{v=x},remove:async()=>{v=null}});
const st={trackingCode,overallStatus:"NEEDS_INFORMATION",applicantType:"NATURAL",identityStatus:"VERIFIED",submittedAtUtc:when,accuracyConfirmedAtUtc:when,reviewReason:"اطلاعات بیشتر لازم است",reviewedAtUtc:when,activatedAtUtc:null,sellerAccessEnabled:false,sellerPanelEnabled:false,steps:["IDENTITY","BUSINESS","ACTIVITY","ADDITIONAL","REVIEW"].map(key=>({key,status:key==="REVIEW"?"NEEDS_INFORMATION":"COMPLETED"}))};
test("validation and payload parity for six stages, natural and legal, optional map pair",()=>{
 for(let i=1;i<=6;i++)assert.ok(registrationStageInput(i,f),"stage "+i);
 assert.deepEqual(registrationStageInput(1,f).body,{storeName:f.storeName,ownerName:f.ownerName,phone:"09123456789",city:f.city,address:f.address,postalCode:"1234567890"});
 assert.equal(registrationStageInput(3,f).body.nationalCode,"0013549820");
 assert.equal(registrationStageInput(3,{...f,nationalCode:"1111111111"}),null);
 assert.deepEqual(registrationStageInput(3,{...f,applicantType:"LEGAL",legalNationalId:"12345678901",legalName:"شرکت",legalRepresentativeName:"نماینده",legalRepresentativePhone:"09123456789",legalRegistrationNumber:"۱۲",legalEconomicCode:"۳۴"}).body,{legalNationalId:"12345678901",legalName:"شرکت",legalRegistrationNumber:"12",legalEconomicCode:"34",representativeName:"نماینده",representativePhone:"09123456789"});
 assert.ok(registrationStageInput(5,{...f,activityLatitude:null,activityLongitude:null}));
 assert.equal(registrationStageInput(5,{...f,activityLongitude:null}),null);
 assert.equal(registrationStageInput(5,{...f,pickup:false}),null);
 assert.equal(registrationStageInput(4,{...f,businessCategoryId:"fake"}),null);
 assert.equal(registrationStageInput(6,{...f,businessEmail:"bad"}),null);
});
function rawDraft(step){
 const initial=registrationStageInput(1,f).body;
 return {...initial,status:"DRAFT",revision:step,completedStep:step,documentsRequired:false,...(step>=2?{applicantType:"NATURAL"}:{}),...(step>=3?{identityStatus:"VERIFIED",nationalCodeMasked:"******9820"}:{}),...(step>=4?{businessCategoryId:id,businessCategoryName:"دسته",businessName:f.businessName,businessDescription:f.businessDescription,businessPhone:"02112345678",offeringType:"GOOD"}:{}),...(step>=5?{activityProvinceId:id,activityProvinceName:"تهران",activityCityId:item,activityCityName:"تهران",activityAddress:f.activityAddress,activityLatitude:35,activityLongitude:51,activityHours:f.activityHours,sellerDelivery:false,pickup:true,serviceArea:f.serviceArea}:{}),...(step>=6?{registrationContactName:f.registrationContactName,responseHours:f.responseHours}:{}),};
}
test("native registration uses exact real endpoints, revisions, OTP-backed scope, resume, idempotent final retry, status and amendment",async()=>{
 let step=0,submitted=false,finalAttempts=0,amendment=null,afterReview=false;const store=memory(token),pending=memory();const paths=["","/applicant-type","/identity/natural","/business-information","/activity-area","/additional-information"];
 const client=new SellerRegistrationClient(api,store,pending,async(url,opt)=>{
  const path=url.slice(api.length);
  assert.equal(opt.redirect,"error");
  if(path==="/api/v1/auth/session")return response({accountId:actor});
  assert.equal(opt.headers.Authorization,"Bearer "+token);
  if(path===root&&opt.method==="GET")return step===0?response(null,404):response({...rawDraft(step),...(submitted?{status:"SUBMITTED",revision:7,submittedAtUtc:when,trackingCode}: {})});
  if(path===root+"/status")return response(afterReview?{...st,overallStatus:"UNDER_REVIEW",reviewReason:null,reviewedAtUtc:null,steps:st.steps.map(x=>x.key==="REVIEW"?{...x,status:"UNDER_REVIEW"}:x)}:st);
  if(path===root+"/amendment"){
   if(opt.method==="GET")return response({trackingCode,revision:7,reviewerReason:st.reviewReason,amendment});
   if(opt.method==="PUT"){assert.deepEqual(JSON.parse(opt.body),{revision:7,responseText:"پاسخ",referenceUrl:null});amendment={id:item,baseRevision:7,responseText:"پاسخ",referenceUrl:null,updatedAtUtc:when};return response({amendmentId:item});}
   assert.deepEqual(JSON.parse(opt.body),{revision:7,amendmentId:item});afterReview=true;return response({reviewStatus:"UNDER_REVIEW"});
  }
  if(path===root&&opt.method==="POST"){finalAttempts++;assert.equal(opt.body,registrationPending(actor,6,key).body);submitted=true;return finalAttempts===1?response({},503):response({status:"SUBMITTED",revision:7,trackingCode,submittedAtUtc:when,accuracyConfirmedAtUtc:when});}
  const next=step+1;assert.equal(path,root+paths[step]);assert.equal(opt.method,next===3?"POST":"PUT");assert.deepEqual(JSON.parse(opt.body),{...registrationStageInput(next,f).body,revision:step});step=next;
  return response({status:"DRAFT",revision:step,completedStep:step,...(step===3?{identityStatus:"VERIFIED"}:{})});
 });
 assert.equal((await client.draft(actor)).status,"new");
 for(let i=1;i<=6;i++){const {stage,body}=registrationStageInput(i,f);const restored=await client.save(actor,stage,i-1,body);assert.equal(restored.completedStep,i);}
 const full=await client.draft(actor);assert.equal(full.completedStep,6);assert.equal(restoredRegistrationForm(full).nationalCode,"");
 const intent=registrationPending(actor,6,key);
 await assert.rejects(client.submit(intent));assert.deepEqual(await client.pendingSubmission(),intent);
 await assert.rejects(client.submit(registrationPending(actor,6,item)));assert.equal(finalAttempts,1);
 assert.equal((await client.submit(intent)).status,"submitted");assert.equal(await client.pendingSubmission(),null);
 assert.equal((await client.status(actor)).overallStatus,"NEEDS_INFORMATION");
 assert.equal((await client.amendment(actor)).amendment,null);
 assert.equal((await client.saveAmendment(actor,7,"پاسخ",null)).amendment.id,item);
 assert.equal((await client.submitAmendment(actor,7,item)).overallStatus,"UNDER_REVIEW");
});
test("account change, malformed response and registration pending tampering fail closed",async()=>{
 let calls=0;const store=memory(token);
 const client=new SellerRegistrationClient(api,store,memory(),async(url)=>{calls++;assert.ok(url.endsWith("/auth/session"));return response({accountId:item});});
 await assert.rejects(client.draft(actor));await assert.rejects(client.save(actor,"initial",0,registrationStageInput(1,f).body));assert.equal(calls,2);
 assert.throws(()=>parseRegistrationPending(JSON.stringify({...registrationPending(actor,6,key),body:"{}"})));
 assert.equal(parseRegistrationStatus({...st,sellerPanelEnabled:true}),null);
 assert.equal(parseRegistrationAmendment({trackingCode,revision:7,reviewerReason:"تکمیل",amendment:{id:item,baseRevision:6,responseText:"x",referenceUrl:null,updatedAtUtc:when}}),null);
 const wrong=new SellerRegistrationClient(api,store,memory(),async(url)=>url.endsWith("/auth/session")?response({accountId:actor}):response({status:"DRAFT",revision:2}));
 await assert.rejects(wrong.save(actor,"initial",0,registrationStageInput(1,f).body));
});
