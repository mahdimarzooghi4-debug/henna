import {emptySellerFields,type SellerFields,type SellerPreflight} from "../../web-marketplace/lib/seller-draft-preflight.ts";
import {validateSellerDraft} from "../../web-marketplace/lib/seller-edit-safety.ts";
import {normalizeDigits} from "../../web-marketplace/lib/normalize-digits.ts";
import {validReferenceId} from "../../web-marketplace/lib/seller-location-reference.ts";
import type {RegistrationStage} from "./seller-registration.ts";
export type Draft=Extract<SellerPreflight,{status:"restored"|"submitted"}>;
export type RegistrationForm=SellerFields&{applicantType:string;nationalCode:string;legalNationalId:string;legalName:string;legalRegistrationNumber:string;legalEconomicCode:string;legalRepresentativeName:string;legalRepresentativePhone:string;businessCategoryId:string;businessName:string;businessDescription:string;businessPhone:string;offeringType:string;activityProvinceId:string;activityCityId:string;activityAddress:string;activityLatitude:number|null;activityLongitude:number|null;activityHours:string;sellerDelivery:boolean;pickup:boolean;serviceArea:string;registrationContactName:string;registrationContactRole:string;backupPhone:string;websiteOrSocial:string;businessEmail:string;responseHours:string};
export const blankRegistration:RegistrationForm={...emptySellerFields,applicantType:"",nationalCode:"",legalNationalId:"",legalName:"",legalRegistrationNumber:"",legalEconomicCode:"",legalRepresentativeName:"",legalRepresentativePhone:"",businessCategoryId:"",businessName:"",businessDescription:"",businessPhone:"",offeringType:"",activityProvinceId:"",activityCityId:"",activityAddress:"",activityLatitude:null,activityLongitude:null,activityHours:"",sellerDelivery:false,pickup:false,serviceArea:"",registrationContactName:"",registrationContactRole:"",backupPhone:"",websiteOrSocial:"",businessEmail:"",responseHours:""};
export const restoredRegistrationForm=(d:Draft|null):RegistrationForm=>{
 if(!d)return {...blankRegistration};
 const out={...blankRegistration,...d.fields};
 for(const k of Object.keys(blankRegistration) as (keyof RegistrationForm)[]){if(k in d&&k!=="nationalCode"){const v=d[k as keyof Draft];if(v!==null&&v!==undefined)Object.assign(out,{[k]:v});}}
 if(!out.registrationContactName)out.registrationContactName=d.fields.ownerName;
 if(!out.responseHours)out.responseHours=out.activityHours;
 return out;
};
const digit=(v:string)=>normalizeDigits(v.trim());
const clean=(v:string,max:number,optional=false)=>v.trim().length<=max&&(optional||!!v.trim())&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);
function validNational(v:string){const c=digit(v);if(!/^\d{10}$/.test(c)||/^(\d)\1{9}$/.test(c))return false;const rem=[...c.slice(0,9)].reduce((s,n,i)=>s+Number(n)*(10-i),0)%11;return Number(c[9])===(rem<2?rem:11-rem);}
export function registrationStageInput(step:number,f:RegistrationForm):{stage:RegistrationStage;body:Record<string,unknown>}|null{
 if(step===1){const result=validateSellerDraft(f);return result.firstInvalid?null:{stage:"initial",body:Object.fromEntries(Object.keys(emptySellerFields).map(k=>[k,result.values[k as keyof SellerFields]]))};}
 if(step===2)return ["NATURAL","LEGAL"].includes(f.applicantType)?{stage:"type",body:{applicantType:f.applicantType}}:null;
 if(step===3&&f.applicantType==="NATURAL")return validNational(f.nationalCode)?{stage:"natural",body:{nationalCode:digit(f.nationalCode)}}:null;
 if(step===3&&f.applicantType==="LEGAL"){
  const reg=digit(f.legalRegistrationNumber),eco=digit(f.legalEconomicCode),id=digit(f.legalNationalId),phone=digit(f.legalRepresentativePhone);
  if(!/^\d{11}$/.test(id)||!/^09\d{9}$/.test(phone)||!clean(f.legalName,180)||!clean(f.legalRepresentativeName,120)||(reg&&!/^\d{1,20}$/.test(reg))||(eco&&!/^\d{1,20}$/.test(eco)))return null;
  return {stage:"legal",body:{legalNationalId:id,legalName:f.legalName.trim(),...(reg?{legalRegistrationNumber:reg}:{}),...(eco?{legalEconomicCode:eco}:{}),representativeName:f.legalRepresentativeName.trim(),representativePhone:phone}};
 }
 if(step===4)return validReferenceId(f.businessCategoryId)&&clean(f.businessName,180)&&clean(f.businessDescription,500)&&/^0\d{10}$/.test(digit(f.businessPhone))&&["GOOD","SERVICE","BOTH"].includes(f.offeringType)?{stage:"business",body:{categoryId:f.businessCategoryId,businessName:f.businessName.trim(),description:f.businessDescription.trim(),businessPhone:digit(f.businessPhone),offeringType:f.offeringType}}:null;
 if(step===5)return validReferenceId(f.activityProvinceId)&&validReferenceId(f.activityCityId)&&clean(f.activityAddress,500)&&((f.activityLatitude===null&&f.activityLongitude===null)||(f.activityLatitude!==null&&f.activityLongitude!==null&&f.activityLatitude>=-90&&f.activityLatitude<=90&&f.activityLongitude>=-180&&f.activityLongitude<=180))&&clean(f.activityHours,180)&&clean(f.serviceArea,240)&&(f.sellerDelivery||f.pickup)?{stage:"activity",body:{provinceId:f.activityProvinceId,cityId:f.activityCityId,address:f.activityAddress.trim(),latitude:f.activityLatitude,longitude:f.activityLongitude,activityHours:f.activityHours.trim(),sellerDelivery:f.sellerDelivery,pickup:f.pickup,serviceArea:f.serviceArea.trim()}}:null;
 if(step===6){const backup=digit(f.backupPhone),email=f.businessEmail.trim();return clean(f.registrationContactName,120)&&clean(f.registrationContactRole,120,true)&&(!backup||/^09\d{9}$/.test(backup))&&clean(f.websiteOrSocial,300,true)&&clean(email,254,true)&&(!email||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))&&clean(f.responseHours,180)?{stage:"additional",body:{contactName:f.registrationContactName.trim(),contactRole:f.registrationContactRole.trim()||null,backupPhone:backup||null,websiteOrSocial:f.websiteOrSocial.trim()||null,businessEmail:email||null,responseHours:f.responseHours.trim()}}:null;}
 return null;
}
