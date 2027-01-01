"""Generate the shipping commerce contract; --check detects stale output/action coverage."""
from pathlib import Path
import copy
import json
import re
import sys
ROOT = Path(__file__).resolve().parents[2]
S = {}
def obj(fields, optional=()):
    return {'type':'object','properties':fields,'required':[k for k in fields if k not in optional]}
def ref(name): return {'$ref':'#/components/schemas/'+name}
def arr(item, **kw): return {'type':'array','items':item,**kw}
def integer(minimum=0,maximum=None):
    return {'type':'integer','format':'int64','minimum':minimum,**({'maximum':maximum} if maximum is not None else {})}
def text(maximum=240): return {'type':'string','minLength':1,'maxLength':maximum}
def enum(*values): return {'type':'string','enum':list(values)}
uuid={'type':'string','format':'uuid'}
boolean={'type':'boolean'}
utc={'type':'string','format':'date-time','description':'UTC timestamp with zero offset.'}
version=integer(1,2147483647)
# JsonElement command/resource payloads retain record PascalCase. Public typed responses use HTTP camelCase.
models=(ROOT/'src/Hana.Infrastructure/Commerce/CommerceModels.cs').read_text()
records=re.findall(r'public sealed record (\w+)\((.*?)\);',models,re.S)
def cstype(t, camel=False):
    nullable=t.endswith('?'); t=t.rstrip('?')
    if t.startswith('List<'): result=arr(cstype(t[5:-1],camel))
    else: result=copy.deepcopy({'Guid':uuid,'string':{'type':'string'},'long':{'type':'integer','format':'int64'},'int':{'type':'integer','format':'int32'},'bool':boolean,'decimal':{'type':'number'},'DateTimeOffset':utc}.get(t,ref(('Public' if camel else '')+t)))
    return {'anyOf':[result,{'type':'null'}]} if nullable else result
for name,parameters in records:
    for camel in (False,True):
        fields={}
        for part in parameters.split(','):
            t,n=part.strip().split(' ',1);n=n.split('=')[0].strip()
            fields[n[0].lower()+n[1:] if camel else n]=cstype(t,camel)
        S[('Public' if camel else '')+name]=obj(fields)
for name,field in (('CreditGrant','FundKind'),('PublicCreditGrant','fundKind'),('Order','CreditFundKind'),('PublicOrder','creditFundKind')):
    S[name]['properties'][field]={'anyOf':[enum('SUPPORT','WELFARE'),{'type':'null'}]}
    S[name]['required'].remove(field)
for name in ('QuoteItem','PublicQuoteItem'):
    S[name]['required'].remove('CatalogRevision' if name=='QuoteItem' else 'catalogRevision')
for name in ('SupportTicket','PublicSupportTicket'):
    for field in ('CatalogRequestedName','CatalogRequestedDetails','CatalogCategoryId','CatalogReviewState','CatalogReviewNote','CatalogResolvedProductId','CatalogReviewedAtUtc','OriginRole'):
        S[name]['required'].remove(field if name=='SupportTicket' else field[0].lower()+field[1:])
for name,field in (('SupportTicket','OriginRole'),('PublicSupportTicket','originRole')):
    S[name]['properties'][field]={'anyOf':[enum('BUYER','SELLER'),{'type':'null'}]}
for name in ('CommerceContent','PublicCommerceContent'):
    for field in ('LiveTitle','LiveText','LiveVersion'):
        S[name]['required'].remove(field if name=='CommerceContent' else field[0].lower()+field[1:])
for name in ('Quote','PublicQuote'):
    S[name]['required'].remove('SellerAvailabilityVersion' if name=='Quote' else 'sellerAvailabilityVersion')
# Legacy unverified wallet holds predate the optional verified-destination snapshot.
for name in ('Withdrawal','PublicWithdrawal'):
    for field in ('VerifiedDestinationId','IbanLastFour','OwnershipVerifiedAtUtc'):
        key=field if name=='Withdrawal' else field[0].lower()+field[1:]
        S[name]['required'].remove(key)
for name in ('SellerDailyPayout','PublicSellerDailyPayout'):
    key='BankStatus' if name=='SellerDailyPayout' else 'bankStatus'
    S[name]['properties'][key]=enum('AWAITING_VERIFIED_BANK_DESTINATION','AWAITING_BANK_RECONCILIATION','FINANCE_REVIEW_REQUIRED','CONFIRMED_RECONCILED','NO_BANK_TRANSFER_REQUIRED')
# Finance-only projection enriches a batch with the display name linked to its exact seller ID.
S['SellerDailyPayout']['properties']['SellerName']={'anyOf':[text(200),{'type':'null'}]}
S['PublicOffer']['properties']['storeName']=text(200)
S['PublicOffer']['required'].append('storeName')
S['PublicOffer']['properties'].pop('commercialVersion',None)
S['PublicOffer']['required'].remove('commercialVersion')
S['PublicOffer']['properties'].update({'hennaSpecialOffer':boolean,'regularPriceRial':integer(1)})
S['PublicOffer']['required'].extend(['hennaSpecialOffer','regularPriceRial'])
S['PublicServiceListing']['properties']['storeName']=text(200)
S['PublicServiceListing']['required'].append('storeName')
S['SupportShippingRead']=obj({
    'orderId':uuid,'orderState':enum('PAID','PREPARING','READY_FOR_PICKUP','COLLECTED','CANCELLED','UNKNOWN'),
    'shippingState':enum('PICKUP','UNVERIFIED','NOT_RECORDED','NOT_CONFIRMED','UNAVAILABLE','RECEIVED','PROMISED','SEARCHING_COURIER','COURIER_ASSIGNED','ARRIVED_PICKUP','HANDED_TO_COURIER','PICKED_UP','IN_TRANSIT','ARRIVED_DROPOFF','DELIVERED','CANCELLED','FAILED')
})
S['BuyerCourierTrackingRead']=obj({
    'orderId':uuid,
    'state':enum('DISABLED','NOT_ACTIVE','UNAVAILABLE','AVAILABLE'),
    'missionStatus':{'anyOf':[enum('COURIER_ASSIGNED','ARRIVED_PICKUP','HANDED_TO_COURIER','PICKED_UP','IN_TRANSIT','ARRIVED_DROPOFF'),{'type':'null'}]},
    'location':{'anyOf':[obj({'latitude':{'type':'number','minimum':-90,'maximum':90},'longitude':{'type':'number','minimum':-180,'maximum':180},'accuracyMeters':{'anyOf':[{'type':'number','minimum':0},{'type':'null'}]},'observedAtUtc':utc}),{'type':'null'}]}
})
S['MonoSellerProductPackagingProfile']=obj({
    'Id':uuid,'SellerId':uuid,'ProductId':uuid,'ShipmentModel':enum('BAG_BASED'),
    'BagCount':{'type':'integer','format':'int32','minimum':1},'LoadClass':enum('S','M','L'),
    'EstimatedWeightKg':{'anyOf':[{'type':'number','exclusiveMinimum':0},{'type':'null'}]},
    'Fragile':{'anyOf':[boolean,{'type':'null'}]},
    'Liquid':{'anyOf':[boolean,{'type':'null'}]},
    'KeepUpright':{'anyOf':[boolean,{'type':'null'}]},
    'PackageCount':{'anyOf':[{'type':'integer','format':'int32','minimum':1},{'type':'null'}]},
    'EstimatedVolumeM3':{'anyOf':[{'type':'number','exclusiveMinimum':0},{'type':'null'}]},
    'TemperatureClass':{'anyOf':[enum('AMBIENT','CHILLED','FROZEN'),{'type':'null'}]},
    'Version':{'type':'integer','format':'int32','minimum':1,'maximum':2147483647},'UpdatedAtUtc':utc
})
comparison=obj({'storeName':text(200),'sellerId':uuid,'available':arr(ref('QuoteItem')),'unavailable':arr(ref('CartItem')),'itemsTotalRial':integer(),'distanceMeters':integer(0,4999),'pickupAvailable':boolean,'deliveryAvailable':{'const':False},'substitutes':arr(ref('SubstituteProposal'),maxItems=300),'selectionFingerprint':{'type':'string','pattern':'^[A-F0-9]{64}$','description':'Bound observation of current buyer cart, selected address, seller, offer versions, available and missing quantities. Not a reservation.'}})
commands={}
def command(action,fields,response,optional=(),permission='Authenticated owner'):
    S[action+'Input']=obj(fields,optional)
    commands[action]=(response,permission)
monthly_scores=obj({k:integer(0,3) for k in ('health','hardship','age','size','care','education')})
monthly_indicators=obj({k:text(240) for k in ('health','hardship','age','size','care','education')})
monthly_optional=lambda s:{'anyOf':[s,{'type':'null'}]}
monthly_row=obj({'membershipId':uuid,'provinceId':uuid,'cityId':monthly_optional(uuid),'scores':monthly_scores,'indicators':monthly_indicators,'evidenceReference':text(240),'expectedVersion':integer(0,2147483647)})
monthly_period={'organizationId':uuid,'year':integer(1300,1500),'month':integer(1,12)}
command('SAVE_MONTHLY_SUPPORT',{**monthly_period,'rows':arr(monthly_row,minItems=1,maxItems=100)},obj({'saved':integer(1,100),'year':integer(1300,1500),'month':integer(1,12)}),permission='Verified exact supportive organization manager; monthly declarations only')
command('CONFIRM_MONTHLY_SUPPORT',{**monthly_period,'digest':text(64)},obj({'confirmed':boolean,'ConfirmedAtUtc':utc,'year':integer(1300,1500),'month':integer(1,12)}),permission='Verified exact supportive organization manager; explicit attestation of complete current roster')
attested_plan={'programId':uuid,'poolRial':integer(1),'membershipIds':arr(uuid,minItems=1,maxItems=500)}
command('PREVIEW_ATTESTED_ALLOCATION',attested_plan,obj({'programId':uuid,'poolRial':integer(1),'allocatedRial':integer(),'unallocatedRial':integer(),'formulaVersion':text(),'items':arr(obj({'membershipId':uuid,'amountRial':integer()}),maxItems=500),'digest':text(64)}),permission='FINANCE or ADMIN; exact current monthly attested household data, no grant')
command('COMMIT_ATTESTED_ALLOCATION',{**attested_plan,'digest':text(64)},obj({'grants':arr(ref('CreditGrant')),'unallocatedRial':integer(),'formulaVersion':text()}),permission='FINANCE or ADMIN; reviewed exact preview and current monthly attestation')
sponsored_plan={**attested_plan,'contractId':uuid}
command('PREVIEW_SPONSORED_BNPL_ALLOCATION',sponsored_plan,obj({'programId':uuid,'poolRial':integer(1),'allocatedRial':integer(),'unallocatedRial':integer(),'formulaVersion':text(),'items':arr(obj({'membershipId':uuid,'amountRial':integer()}),maxItems=500),'digest':text(64),'contractId':uuid,'contractVersion':text(240),'mode':{'const':'SPONSORED_BNPL'}}),permission='ADMIN; exact current attestation and verified ready provider, no grant')
command('COMMIT_SPONSORED_BNPL_ALLOCATION',{**sponsored_plan,'digest':text(64)},obj({'reservedRial':integer(1),'items':arr(obj({'reservationId':uuid,'MembershipId':uuid,'MaximumRial':integer(1)}),maxItems=500),'providerOfferSubmitted':{'const':False}}),permission='ADMIN only; exact reviewed plan, verified provider and budget reservation; no live payment')
command('SET_ALLOCATION_TRAINING_MODE',{'mode':enum('MANUAL','AUTOMATIC'),'expectedVersion':integer(0,2147483647)},obj({'mode':enum('MANUAL','AUTOMATIC'),'version':version}),permission='ADMIN; training mode only, never activates a model')
command('SET_SELLER_AVAILABILITY',{'acceptingOrders':boolean,'expectedVersion':integer(0,2147483646)},ref('SellerAvailability'),permission='Own approved active seller only; pauses/resumes new orders, not existing orders or seller activation')
special_plan_terms=obj({'offerId':uuid,'sellerId':uuid,'sellerName':text(500),'productId':uuid,'productName':text(500),'offerVersion':version,'regularUnitPriceRial':integer(1,9007199254740991),'buyerUnitPriceRial':integer(1,9007199254740991),'quantityCap':integer(1,1000000)})
S['HennaSpecialOfferPlan']=obj({'planId':uuid,'version':version,'state':enum('DRAFT','APPROVED','DISABLED'),'name':text(120),'startUtc':utc,'endUtc':utc,'budgetRial':integer(1,9007199254740991),'reservedRial':integer(0,9007199254740991),'remainingRial':integer(0,9007199254740991),'payableRial':integer(0,9007199254740991),'bySeller':arr(obj({'sellerId':uuid,'sellerName':text(500),'reservedRial':integer(0,9007199254740991),'payableRial':integer(0,9007199254740991)}),maxItems=100),'terms':arr(special_plan_terms,minItems=1,maxItems=100),'approvalReference':{'anyOf':[text(240),{'type':'null'}]},'approvedAtUtc':{'anyOf':[utc,{'type':'null'}]},'updatedAtUtc':utc})
S['HennaSpecialOfferCandidate']=obj({'offerId':uuid,'sellerId':uuid,'sellerName':text(500),'productId':uuid,'productName':text(500),'regularUnitPriceRial':integer(1,9007199254740991),'offerVersion':version,'stock':integer(0,1000000)})
command('SAVE_HENNA_SPECIAL_OFFER',{'planId':uuid,'expectedVersion':integer(0,2147483646),'name':text(120),'startUtc':utc,'endUtc':utc,'budgetRial':integer(1,9007199254740991),'terms':arr(obj({'offerId':uuid,'expectedOfferVersion':version,'buyerUnitPriceRial':integer(1,9007199254740991),'quantityCap':integer(1,1000000)}),minItems=1,maxItems=100)},ref('HennaSpecialOfferPlan'),permission='FINANCE or ADMIN; exact negotiated seller/item commercial plan, separate from supportive credit and charity.')
command('APPROVE_HENNA_SPECIAL_OFFER',{'planId':uuid,'expectedVersion':version,'approvalReference':text(240)},ref('HennaSpecialOfferPlan'),permission='FINANCE or ADMIN; immutable approval of exact offer versions; does not initiate external payment.')
command('DISABLE_HENNA_SPECIAL_OFFER',{'planId':uuid,'expectedVersion':version},ref('HennaSpecialOfferPlan'),permission='FINANCE or ADMIN; stop future reservations, retain existing obligations.')
command('SAVE_OFFER',{'offerId':uuid,'productId':uuid,'priceRial':integer(1),'stock':integer(0,1000000),'expectedVersion':integer(0,2147483647)},ref('Offer'),permission='Active SELLER')
command('SAVE_SERVICE_LISTING',{'listingId':uuid,'productId':uuid,'priceRial':integer(1),'availabilityNote':text(500),'expectedVersion':integer(0,2147483647)},ref('ServiceListing'),permission='Active SERVICE/BOTH SELLER')
command('SAVE_MONO_PACKAGING_PROFILE',{
    'productId':uuid,'shipmentModel':enum('BAG_BASED'),'bagCount':integer(1),
    'loadClass':enum('S','M','L'),
    'estimatedWeightKg':{'anyOf':[{'type':'number','exclusiveMinimum':0},{'type':'null'}]},
    'fragile':{'anyOf':[boolean,{'type':'null'}]},
    'liquid':{'anyOf':[boolean,{'type':'null'}]},
    'keepUpright':{'anyOf':[boolean,{'type':'null'}]},
    'packageCount':{'anyOf':[integer(1),{'type':'null'}]},
    'estimatedVolumeM3':{'anyOf':[{'type':'number','exclusiveMinimum':0},{'type':'null'}]},
    'temperatureClass':{'anyOf':[enum('AMBIENT','CHILLED','FROZEN'),{'type':'null'}]},
    'expectedVersion':integer(0,2147483647)
},ref('MonoSellerProductPackagingProfile'),
('estimatedWeightKg','fragile','liquid','keepUpright','packageCount','estimatedVolumeM3','temperatureClass'),
permission='Active seller with own published good offer')
command('SET_CART_ITEM',{'productId':uuid,'quantity':integer(0,999),'expectedVersion':integer(0,2147483647)},ref('Cart'),('expectedVersion',))
comparison_sort=enum('CHEAPEST','COMPLETE','NEAREST','FASTEST')
comparison_sort['description']='FASTEST is unavailable until Mono ETA is verified; no ETA is inferred from physical distance.'
command('COMPARE_CART',{'addressId':uuid,'sort':comparison_sort},arr(comparison,maxItems=3),('addressId','sort'))
selection_item=obj({'productId':uuid,'quantity':integer(1,999)})
selection_hash={'type':'string','pattern':'^[A-F0-9]{64}$'}
command('SELECT_COMPARISON_SELLER',{'sellerId':uuid,'addressId':uuid,'cartId':uuid,'expectedVersion':integer(0,2147483646),'selectionFingerprint':selection_hash,'expectedMissing':arr(selection_item,minItems=1,maxItems=99),'expectedAvailable':arr(selection_item,minItems=1,maxItems=99)},obj({'cart':ref('Cart'),'comparison':comparison,'acceptedFingerprint':selection_hash}),permission='Authenticated buyer; explicit displayed partial-basket selection before quote, stale observation rejected, no payment or reservation')
command('SAVE_SUBSTITUTION_GROUP',{'groupId':uuid,'productIds':arr(uuid,minItems=2,maxItems=50,uniqueItems=True),'packLabel':text(120),'reviewReference':text(),'expectedVersion':integer(0,2147483646),'active':boolean},ref('SubstitutionGroup'),permission='ADMIN; reviewed same product type and pack')
command('REPLACE_CART_ITEM',{'sellerId':uuid,'addressId':uuid,'originalProductId':uuid,'offerId':uuid,'expectedVersion':integer(0,2147483646),'expectedPriceRial':integer(1),'expectedOfferVersion':version,'expectedPackLabel':text(120)},ref('Cart'))
profile_saved=obj({'saved':{'const':True},'version':version})
company_fields={'name':text(200),'nationalId':{'type':'string','pattern':'^[0-9]{11}$'},
 'registrationNumber':{'type':'string','pattern':'^[0-9]{1,20}$'},
 'economicCode':{'type':'string','maxLength':20},'postalCode':{'type':'string','maxLength':10},
 'address':{'type':'string','maxLength':500}}
command('SAVE_BUYER_NAME',{'name':text(120),'expectedVersion':integer(0,2147483647)},profile_saved,permission='Verified phone account only; no personal national ID')
command('SAVE_BUYER_COMPANY',{**company_fields,'expectedVersion':integer(0,2147483647)},profile_saved,('economicCode','postalCode','address'),permission='Own verified account; company data not fiscal evidence')
S['BuyerProfileRead']=obj({'name':{'type':'string','maxLength':120},'version':integer(),'mobile':{'type':'string','pattern':'^09[0-9]{9}$'},
 'supportiveCreditIdentity':enum('VERIFIED','VERIFICATION_REQUIRED'),
 'company':{'anyOf':[obj({**company_fields,'version':version}),{'type':'null'}]}})
S['BuyerCompanyInvoiceRead']=obj({'orderId':uuid,'companyName':text(200),'totalRial':integer(1),'requestedAtUtc':utc,
 'state':enum('ISSUED','AWAITING_FISCAL_PROVIDER','CANCELLED','REFUND_REVIEW_REQUIRED')})
command('SAVE_ADDRESS',{'addressId':uuid,'cityId':uuid,'text':text(1000),'latitude':{'type':'number','minimum':-90,'maximum':90},'longitude':{'type':'number','minimum':-180,'maximum':180},'label':{'type':'string','maxLength':80},'expectedVersion':integer(0,2147483646)},ref('BuyerAddress'),('label','expectedVersion'))
command('SET_DEFAULT_ADDRESS',{'addressId':uuid,'expectedVersion':integer(0,2147483646)},ref('BuyerAddress'))
command('DELETE_ADDRESS',{'addressId':uuid,'expectedVersion':integer(0,2147483646)},ref('BuyerAddress'))
command('CREATE_QUOTE',{'sellerId':uuid,'addressId':uuid,'purchaseType':enum('PERSONAL','LEGAL'),'fulfillmentMode':enum('PICKUP')},ref('Quote'))
command('PLACE_ORDER',{'quoteId':uuid,'creditGrantId':{'anyOf':[uuid,{'type':'null'}]},'unavailableDisposition':enum('KEEP','REMOVE'),'confirmUnavailable':boolean,'creditAmountRial':integer(),'walletAmountRial':integer()},ref('Order'),('creditGrantId','confirmUnavailable','creditAmountRial','walletAmountRial'))
command('CANCEL_ORDER',{'orderId':uuid,'expectedVersion':version,'confirmCancellation':{'const':True},'cashRefundRial':integer(),'creditRefundRial':integer()},ref('Order'),permission='Exact buyer; pre-collection pickup; explicit final confirmation and exact internal refund split')
command('CONFIRM_PICKUP',{'orderId':uuid,'expectedVersion':version},ref('Order'))
command('SELLER_ORDER_STATE',{'orderId':uuid,'expectedVersion':version,'state':enum('PREPARING','READY_FOR_PICKUP','CANCELLED'),'reason':enum('STORE_CLOSED','STOCK_UNAVAILABLE','TECHNICAL_ISSUE','OTHER')},ref('Order'),('reason',),permission='Active seller of order; cancellation requires reason and pre-collection pickup')
S['OrganizationPlanRequest']=obj({'id':uuid,'organizationId':uuid,'name':text(120),'programKind':enum('SUPPORTIVE','WELFARE'),'fundingOrigin':enum('HANA','ORGANIZATION'),'allocationMode':enum('HANA_MODEL','ORGANIZATION_DEFINED'),'requestedRial':integer(1),'durationDays':integer(1,365),'categoryIds':arr(uuid,minItems=1,maxItems=100),'state':enum('DRAFT','SUBMITTED','WITHDRAWN','APPROVED_PENDING_FUNDING','REJECTED','FUNDED_RECORDED'),'version':version,'createdAtUtc':utc,'updatedAtUtc':utc,'expiresAtUtc':{'anyOf':[utc,{'type':'null'}]},'reviewNote':{'anyOf':[text(1000),{'type':'null'}]},'programId':{'anyOf':[uuid,{'type':'null'}]}})
S['OrganizationAllocationLine']=obj({'membershipId':uuid,'amountRial':integer(1)})
S['OrganizationPlanRequest']['properties']['fundingNote']={'anyOf':[text(1000),{'type':'null'}]}
S['OrganizationAllocationRequest']=obj({'id':uuid,'organizationId':uuid,'programId':uuid,'lines':arr(ref('OrganizationAllocationLine'),minItems=1,maxItems=500),'totalRial':integer(1),'state':enum('SUBMITTED','WITHDRAWN','REJECTED','ALLOCATED'),'version':version,'createdAtUtc':utc,'updatedAtUtc':utc,'reviewNote':{'anyOf':[text(1000),{'type':'null'}]}})
command('SAVE_ORGANIZATION_PLAN',{'organizationId':uuid,'requestId':{'anyOf':[uuid,{'type':'null'}]},'expectedVersion':integer(),'name':text(120),'programKind':enum('SUPPORTIVE','WELFARE'),'fundingOrigin':enum('HANA','ORGANIZATION'),'allocationMode':enum('HANA_MODEL','ORGANIZATION_DEFINED'),'requestedRial':integer(1),'durationDays':integer(1,365),'categoryIds':arr(uuid,minItems=1,maxItems=100,uniqueItems=True)},ref('OrganizationPlanRequest'),permission='Exact verified organization manager; draft only, no funds')
plan_transition={'organizationId':uuid,'requestId':uuid,'expectedVersion':version}
command('SUBMIT_ORGANIZATION_PLAN',plan_transition,ref('OrganizationPlanRequest'),permission='Exact organization manager')
command('WITHDRAW_ORGANIZATION_PLAN',plan_transition,ref('OrganizationPlanRequest'),permission='Exact organization manager before review')
command('REVIEW_ORGANIZATION_PLAN',{**plan_transition,'approve':boolean,'note':text(1000)},ref('OrganizationPlanRequest'),permission='FINANCE or ADMIN; approval is not funding')
command('FUND_ORGANIZATION_PLAN',{**plan_transition,'fundingReference':text(240),'fundingNote':{'anyOf':[text(1000),{'type':'null'}]}},ref('OrganizationPlanRequest'),('fundingNote',),permission='FINANCE or ADMIN; exact approved terms and verified unique funding reference; no bank transfer')
command('PREVIEW_ORGANIZATION_MODEL_ALLOCATION',{'organizationId':uuid,**attested_plan},obj({'programId':uuid,'poolRial':integer(1),'allocatedRial':integer(),'unallocatedRial':integer(),'formulaVersion':text(),'items':arr(obj({'membershipId':uuid,'amountRial':integer()}),maxItems=500),'digest':text(64)}),permission='Exact organization manager; own organization-funded HANA model program; current monthly evidence, no grant')
command('SUBMIT_ORGANIZATION_MODEL_ALLOCATION',{'organizationId':uuid,**attested_plan,'digest':text(64)},ref('OrganizationAllocationRequest'),permission='Exact organization manager; exact current model preview, finance approval required')
command('SUBMIT_ORGANIZATION_ALLOCATION',{'organizationId':uuid,'programId':uuid,'lines':arr(ref('OrganizationAllocationLine'),minItems=1,maxItems=500)},ref('OrganizationAllocationRequest'),permission='Exact organization manager; own eligible members, organization-defined program only; no allocation until finance review')
command('WITHDRAW_ORGANIZATION_ALLOCATION',plan_transition,ref('OrganizationAllocationRequest'),permission='Exact organization manager before review')
command('REVIEW_ORGANIZATION_ALLOCATION',{**plan_transition,'approve':boolean,'note':text(1000)},ref('OrganizationAllocationRequest'),permission='FINANCE or ADMIN; exact proposed amounts, current eligibility and funds; no HANA model bypass')
command('CREATE_PROGRAM',{'name':text(120),'fundingReference':text(),'fundedRial':integer(1),'expiresAtUtc':utc,'categoryIds':arr(uuid,minItems=1,maxItems=100,uniqueItems=True),'organizationId':{'anyOf':[uuid,{'type':'null'}]},'programKind':enum('SUPPORTIVE','WELFARE'),'fundingOrigin':enum('HANA','ORGANIZATION'),'allocationMode':enum('HANA_MODEL','ORGANIZATION_DEFINED')},ref('CreditProgram'),('organizationId','programKind',),'FINANCE or ADMIN')
scores=obj({k:integer(0,3) for k in ('health','hardship','age','size','care','education')})
beneficiary=obj({'accountId':uuid,'householdKey':uuid,'geographicFactor':{'type':'number','exclusiveMinimum':0},'scores':scores})
command('ALLOCATE_CREDIT',{'programId':uuid,'poolRial':integer(1),'beneficiaries':arr(beneficiary,minItems=1,maxItems=500)},obj({'grants':arr(ref('CreditGrant')),'unallocatedRial':integer(),'formulaVersion':text()}),permission='FINANCE or ADMIN; retired input for exact historic receipt replay; new calls require attested preview')
command('ALLOCATE_WELFARE_CREDIT',{'programId':uuid,'approvalReference':text(1000),'beneficiaries':arr(obj({'accountId':uuid,'amountRial':integer(1)}),minItems=1,maxItems=500)},obj({'grants':arr(ref('CreditGrant')),'unallocatedRial':integer(),'allocationMode':enum('ORGANIZATION_DEFINED'),'programKind':enum('WELFARE'),'approvalReference':text(1000)}),permission='FINANCE or ADMIN; organization-funded employee welfare only, verified membership, no support model or cash withdrawal')
command('ALLOCATE_ORGANIZATION_CREDIT',{'programId':uuid,'approvalReference':text(1000),'beneficiaries':arr(obj({'accountId':uuid,'householdKey':uuid,'amountRial':integer(1)}),minItems=1,maxItems=500)},obj({'grants':arr(ref('CreditGrant')),'unallocatedRial':integer(),'allocationMode':enum('ORGANIZATION_DEFINED'),'approvalReference':text(1000)}),permission='FINANCE or ADMIN; exact approved organization-funded supportive program, own recipients only; never HANA funds')
command('LINK_HOUSEHOLD',{'accountId':uuid,'householdKey':uuid,'evidenceReference':text()},ref('CommerceHouseholdLink'),permission='FINANCE or ADMIN')
command('REPORT_INCIDENT',{'orderId':uuid,'orderItemId':uuid,'type':enum('DAMAGED_ITEM','MISSING_ITEM','EXPIRED_ITEM','COUNTERFEIT_ITEM'),'quantity':integer(1,999),'evidenceId':uuid},ref('Incident'))
review=obj({'incident':ref('Incident'),'reason':text(1000)})
command('DECIDE_INCIDENT',{'incidentId':uuid,'decision':enum('APPROVE','REJECT'),'reason':text(1000)},review,permission='SUPPORT or ADMIN')
for action in ('RETURN_CONTACT','RETURN_VISIT','RECORD_QUALITY_REPLACEMENT'):
    command(action,{'incidentId':uuid,'evidenceReference':text()},obj({'incident':ref('Incident'),'evidence':text()}),permission='Active seller of incident')
command('CONFIRM_RETURN',{'incidentId':uuid},ref('Incident'))
command('CONFIRM_QUALITY_REPLACEMENT',{'incidentId':uuid},ref('Incident'),permission='Buyer of incident; requires timely seller evidence, actual safe replacement confirmation')
command('SUPPORT_CONFIRM_QUALITY_REPLACEMENT',{'incidentId':uuid,'reason':text(1000)},ref('Incident'),permission='Explicit support; documented collection and replacement')
command('RESOLVE_QUALITY_FAILURE',{'incidentId':uuid,'reason':text(1000)},ref('Incident'),permission='Explicit support; after replacement deadline, exact refund and zero additional late-return penalty')
command('CREATE_SELLER_OVERSIGHT_CASE',{'sellerId':uuid,'category':enum('LOW_RATING','REPEATED_COMPLAINT','VERIFIED_FRAUD'),'reason':text(1000),'evidenceReference':text(240)},obj({'caseId':uuid,'sellerId':uuid,'state':enum('PENDING'),'version':version}),permission='Explicit support; creates documented review, no automatic suspension')
command('DECIDE_SELLER_OVERSIGHT_CASE',{'caseId':uuid,'expectedVersion':version,'expectedHoldVersion':integer(0,2147483647),'decision':enum('WARNING','SUSPEND','DISMISS'),'reason':text(1000)},obj({'caseId':uuid,'sellerId':uuid,'state':enum('WARNING','SUSPEND','DISMISS'),'version':version}),permission='Explicit operations manager distinct from maker; suspension is new-sales hold, not identity revocation')
command('RESTORE_SELLER_QUALITY_SALES',{'sellerId':uuid,'expectedHoldVersion':version,'reason':text(1000)},obj({'sellerId':uuid,'state':enum('CLEAR'),'version':version}),permission='Explicit operations manager; pending oversight and unresolved quality cases block restoration')
command('VERIFY_UNAVAILABILITY',{'incidentId':uuid,'reason':text(1000)},review,permission='SUPPORT or ADMIN')
command('ASSESS_RETURN_SLA',{},obj({'assessed':integer()}),permission='SUPPORT or ADMIN')
S['MonoPartnershipPolicyRead']=obj({'version':version,'rateBasisPoints':integer(0,10000),'approvalReference':text(240),'approvedAtUtc':utc})
S['MonoPartnershipIntentRead']=obj({'orderId':uuid,'orderReference':text(8),'policyVersion':version,'rateBasisPoints':integer(0,10000),'fareRial':integer(1),'buyerRial':integer(),'sellerRial':integer(),'hanaRevenueRial':integer(),'monoPayableRial':integer(),'deliveredAtUtc':utc,'preparedAtUtc':utc,'bankFeeRial':{'type':'null'},'bankState':enum('AWAITING_VERIFIED_BANK_DESTINATION','FINANCE_REVIEW_REQUIRED')})
S['MonoPartnershipRead']=obj({'page':integer(1),'pageSize':{'const':20},'policy':{'anyOf':[ref('MonoPartnershipPolicyRead'),{'type':'null'}]},'suggestedRateBasisPoints':{'const':100},'bankTransferAvailable':{'const':False},'items':arr(ref('MonoPartnershipIntentRead'))})
command('SET_MONO_PARTNERSHIP_POLICY',{'expectedVersion':integer(0,2147483646),'rateBasisPoints':integer(0,10000),'approvalReference':text(240)},ref('MonoPartnershipPolicyRead'),permission='ADMIN; versioned Mono partnership rate, not a bank fee')
S['BnplSellerPolicyRead']=obj({'policyId':uuid,'providerCode':{'type':'string','pattern':'^[a-z0-9][a-z0-9_-]{0,39}$'},'providerName':text(120),'version':version,'rateBasisPoints':integer(0,10000),'approvalReference':text(240),'approvedAtUtc':utc,'accepted':boolean})
S['BnplSellerAcceptanceRead']=obj({'sellerId':uuid,'policyId':uuid,'version':version,'accepted':{'const':True}})
S['BnplSellerFeeRead']=obj({'orderId':uuid,'orderReference':text(8),'sellerId':uuid,'providerCode':{'type':'string','pattern':'^[a-z0-9][a-z0-9_-]{0,39}$'},'policyVersion':version,'rateBasisPoints':integer(0,10000),'principalRial':integer(1),'commissionRial':integer(),'refundedPrincipalRial':integer(),'returnedCommissionRial':integer(),'netCommissionRial':integer(),'state':enum('AWAITING_EXTERNAL_SETTLEMENT'),'assessedAtUtc':utc})
S['BnplContractsRead']=obj({'sellerId':{'anyOf':[uuid,{'type':'null'}]},'page':integer(1),'pageSize':{'const':20},'providerAvailable':{'const':False},'policies':arr(ref('BnplSellerPolicyRead'),maxItems=100),'items':arr(ref('BnplSellerFeeRead'),maxItems=20)})
command('SET_BNPL_SELLER_POLICY',{'providerCode':{'type':'string','pattern':'^[a-z0-9][a-z0-9_-]{0,39}$'},'providerName':text(120),'expectedVersion':integer(0,2147483646),'rateBasisPoints':integer(0,10000),'approvalReference':text(240)},ref('BnplSellerPolicyRead'),permission='ADMIN; versioned external BNPL seller commission')
command('ACCEPT_BNPL_SELLER_POLICY',{'policyId':uuid,'expectedVersion':version,'accepted':{'const':True}},ref('BnplSellerAcceptanceRead'),permission='Active own seller; explicit current contractual rate acceptance')
command('SET_FEE_POLICY',{'version':text(120),'fixedInvoiceFeeRial':integer(),'approvalReference':text()},ref('FeePolicy'),permission='FINANCE or ADMIN')
command('BUILD_SETTLEMENTS',{},arr(ref('Settlement')),permission='FINANCE or ADMIN')
command('REQUEST_WITHDRAWAL',{'amountRial':integer(1),'verifiedDestinationId':uuid},ref('Withdrawal'),permission='Authenticated verified owner; fresh trusted IBAN evidence required before cash-only hold for finance; no bank transfer')
S['REQUEST_WITHDRAWALInput']['additionalProperties']=False
command('CANCEL_WITHDRAWAL',{'withdrawalId':uuid},ref('Withdrawal'))
command('ASSESS_WITHDRAWAL_SLA',{},obj({'escalated':integer()}),permission='FINANCE or ADMIN')
command('PUBLISH_MONTHLY_REPORT',{'year':integer(1300,1500),'month':integer(1,12)},ref('MonthlyImpactReport'),permission='FINANCE or ADMIN; closed Persian month, derived actual records')
command('SELLER_CATALOG_REQUEST',{'productId':{'anyOf':[uuid,{'type':'null'}]},'name':text(120),'details':text(500),'photoBase64':{'type':'string','maxLength':55000,'contentEncoding':'base64'},'categoryId':{'anyOf':[uuid,{'type':'null'}]}},ref('SupportTicket'),('categoryId',),permission='Active goods seller; private photo and ticket for catalog review; never publishes')
command('REVIEW_CATALOG_REQUEST',{'requestId':uuid,'expectedVersion':version,'decision':enum('LINK_EXISTING','CORRECTION','REJECT'),'productId':{'anyOf':[uuid,{'type':'null'}]},'note':text(1000)},obj({'requestId':uuid,'version':version,'state':enum('APPROVED','CORRECTION','REJECTED'),'linkedProductId':{'anyOf':[uuid,{'type':'null'}]}}),permission='ADMIN or explicit OPERATIONS manager; review exact seller request, no price or stock amendment')
command('OPEN_ORGANIZATION_TICKET',{'organizationId':uuid,'subject':text(120),'message':text(2000)},ref('OrganizationSupportTicket'),permission='Exact verified organization manager')
command('FOLLOWUP_ORGANIZATION_TICKET',{'organizationId':uuid,'ticketId':uuid,'expectedMessageCount':integer(1,10000),'message':text(2000)},ref('OrganizationSupportTicket'),permission='Exact verified organization manager; unresolved thread')
command('REPLY_ORGANIZATION_TICKET',{'organizationId':uuid,'ticketId':uuid,'expectedMessageCount':integer(1,10000),'message':text(2000),'resolve':boolean},ref('OrganizationSupportTicket'),permission='SUPPORT or ADMIN; organization-scoped notice, no SMS')
command('READ_ORGANIZATION_NOTIFICATION',{'organizationId':uuid,'noticeId':uuid},obj({'organizationId':uuid,'noticeId':uuid,'read':{'const':True}}),permission='Exact verified organization manager; per-account read state')
command('OPEN_TICKET',{'subject':text(120),'message':text(2000),'orderId':{'anyOf':[uuid,{'type':'null'}]}},ref('SupportTicket'),('orderId',))
command('FOLLOWUP_TICKET',{'ticketId':uuid,'message':text(2000)},ref('SupportTicket'),permission='Exact buyer owner; unresolved ticket only')
command('REPLY_TICKET',{'ticketId':uuid,'reply':text(2000),'outcomeConfirmed':boolean,'confirmNondelivery':boolean,'evidenceReference':{'type':'string','pattern':'^[A-Za-z0-9._:-]{1,120}$'},'expectedMessageCount':integer(1,2147483647)},ref('SupportTicket'),('outcomeConfirmed','confirmNondelivery','evidenceReference','expectedMessageCount'),permission='SUPPORT or ADMIN; SMS intent only for explicit confirmed outcome once; verified post-handoff non-delivery limited to internally posted refunds')
command('CREATE_ORGANIZATION',{'name':text(200),'registrationReference':text(),'cooperationType':enum('SUPPORTIVE','COMMERCIAL','BOTH')},ref('CommerceOrganization'),permission='Deprecated direct creation: all new requests conflict; only exact historical receipt replay allowed')
command('CLASSIFY_ORGANIZATION',{'organizationId':uuid,'cooperationType':enum('SUPPORTIVE','COMMERCIAL','BOTH')},ref('CommerceOrganization'),permission='ADMIN; unknown legacy organization only')
command('GRANT_ORGANIZATION_MEMBER',{'organizationId':uuid,'accountId':uuid,'role':enum('MANAGER','BENEFICIARY'),'memberGroup':enum('EMPLOYEE','SUPPORT_RECIPIENT'),'enrollmentId':uuid,'approvalReference':text(1000)},ref('OrganizationMembership'),('memberGroup','enrollmentId','approvalReference'),permission='ADMIN; beneficiary requires group; pending declarations require exact enrollment and review; manager must not supply group or enrollment')
command('REVOKE_ORGANIZATION_MEMBER',{'membershipId':uuid},ref('OrganizationMembership'),permission='ADMIN')
command('SET_STAFF_PERMISSION',{'accountId':uuid,'permission':enum('FINANCE','SUPPORT','OPERATIONS'),'active':boolean},ref('CommerceStaffPermission'),permission='ADMIN')
staff_permissions=arr(enum('FINANCE','OPERATIONS','SUPPORT'),maxItems=3,uniqueItems=True)
command('SET_WORKFORCE_ACCESS',{'accountId':uuid,'expectedPermissions':staff_permissions,'permissions':staff_permissions},obj({'accountId':uuid,'permissions':staff_permissions}),permission='ADMIN; target is verified non-admin account, expected active grants checked')
command('SET_WORKFORCE_PROFILE_ACCESS',{'accountId':uuid,'expectedPermissions':staff_permissions,'permissions':staff_permissions,'firstName':text(60),'lastName':text(60),'jobTitle':text(120),'operationsManager':boolean,'expectedProfileVersion':integer(0,2147483646)},obj({'accountId':uuid,'permissions':staff_permissions,'profileVersion':version}),permission='ADMIN only; verified non-admin target; atomic identity and permissions update; operations manager requires explicit OPERATIONS grant')
command('REQUEST_BUYER_RESTRICTION',{'accountId':uuid,'kind':enum('RESTRICT','RESTORE'),'durationHours':integer(0,8760),'reason':text(1000),'caseReference':text(120),'expectedStateVersion':integer(0,2147483647)},obj({'requestId':uuid,'accountId':uuid,'status':enum('PENDING')}),permission='Explicit SUPPORT grant, not administrator; verified target. No purchase restriction applied until distinct operations manager approves.')
command('DECIDE_BUYER_RESTRICTION',{'requestId':uuid,'decision':enum('APPROVE','REJECT'),'reason':text(1000)},obj({'requestId':uuid,'accountId':uuid,'status':enum('APPROVED','REJECTED')}),permission='Explicit operations manager and current OPERATIONS grant; not administrator, no self approval.')
command('UPDATE_ORGANIZATION_LEAD',{'leadId':uuid,'expectedVersion':version,'status':enum('NEW','FOLLOW_UP','AGREED','REJECTED'),'note':text(1000)},obj({'leadId':uuid,'status':enum('NEW','FOLLOW_UP','AGREED','REJECTED'),'version':version}),('note',),permission='SUPPORT or ADMIN; allowed state transition and scoped review note history')
command('CREATE_ORGANIZATION_FROM_LEAD',{'leadId':uuid,'expectedVersion':version,'registrationReference':text(1000)},obj({'leadId':uuid,'organizationId':uuid,'version':version}),permission='Deprecated direct creation: all new requests conflict; only exact historical receipt replay allowed')
org_onboarding_state=enum('DRAFT','SUBMITTED','CORRECTION','APPROVED','REJECTED')
org_document_kind=enum('REGISTRATION','REPRESENTATIVE','ADDITIONAL')
org_onboarding_receipt=obj({'onboardingId':uuid,'state':org_onboarding_state,'version':version,'organizationId':{'anyOf':[uuid,{'type':'null'}]}})
org_onboarding_mutation={'onboardingId':uuid,'expectedVersion':version}
org_onboarding_file={**org_onboarding_mutation,'kind':org_document_kind,'contentType':enum('application/pdf','image/jpeg','image/png'),'contentBase64':{'type':'string','maxLength':2800000,'contentEncoding':'base64'}}
command('CREATE_MANUAL_ORGANIZATION_ONBOARDING',{'organizationName':text(200),'cooperationType':enum('SUPPORTIVE','COMMERCIAL','BOTH'),'coveredPeople':integer(1,1000000),'representativeName':text(120),'representativeMobile':text(32),'agreementReference':text(1000)},org_onboarding_receipt,permission='ADMIN; create an agreed lead and exact verified representative restricted case atomically; no active organization or membership until final approval')
command('OPEN_ORGANIZATION_ONBOARDING',{'leadId':uuid,'expectedVersion':version},org_onboarding_receipt,permission='ADMIN preliminary approval; exact verified lead representative, no organization or membership grant')
command('SAVE_ORGANIZATION_ONBOARDING_DETAILS',{**org_onboarding_mutation,'organizationName':text(200),'representativeName':text(120),'nationalIdentifier':{'anyOf':[{'type':'string','pattern':'^[0-9]{11}$'},{'type':'null'}]},'contactDetails':{'type':'string','maxLength':1000}},org_onboarding_receipt,permission='Exact verified representative; editable draft/correction only')
command('UPLOAD_ORGANIZATION_ONBOARDING_FILE',org_onboarding_file,org_onboarding_receipt,permission='Exact verified representative; bounded encrypted PDF or image, approved evidence retained; use dedicated upload route for larger files')
command('SUBMIT_ORGANIZATION_ONBOARDING',org_onboarding_mutation,org_onboarding_receipt,permission='Exact verified representative; all required files present, no unresolved requested corrections')
command('DECIDE_ORGANIZATION_ONBOARDING',{**org_onboarding_mutation,'decision':enum('APPROVE','CORRECTION','REJECT'),'note':text(1000),'additionalRequired':boolean,'documentDecisions':arr(obj({'kind':org_document_kind,'fileId':uuid,'decision':enum('APPROVE','CORRECTION'),'note':text(1000)}),maxItems=3)},org_onboarding_receipt,permission='ADMIN final review; explicit current file decisions, verified representative and full approval before atomic organization/manager activation')
command('SEND_ORGANIZATION_ONBOARDING_MESSAGE',{**org_onboarding_mutation,'message':text(2000)},org_onboarding_receipt,permission='Exact verified representative; restricted case thread')
command('REPLY_ORGANIZATION_ONBOARDING',{**org_onboarding_mutation,'message':text(2000)},org_onboarding_receipt,permission='ADMIN; same restricted case thread')
command('SAVE_CONTENT',{'slug':{'type':'string','maxLength':100,'pattern':'^[a-z0-9]+(?:-[a-z0-9]+)*$'},'title':text(200),'text':text(10000),'expectedVersion':integer(0,2147483647)},ref('CommerceContent'),permission='ADMIN')
command('PUBLISH_CONTENT',{'contentId':uuid,'published':boolean,'expectedVersion':version},ref('CommerceContent'),permission='ADMIN')
issuer_optional={'nationalId':{'anyOf':[{'type':'string','pattern':'^[0-9]{11}$'},{'type':'null'}]},'registrationNumber':{'anyOf':[text(40),{'type':'null'}]},'address':{'anyOf':[text(500),{'type':'null'}]},'economicCode':{'anyOf':[text(40),{'type':'null'}]},'phone':{'anyOf':[text(40),{'type':'null'}]}}
issuer_tax={'anyOf':[text(500),{'type':'null'}]}
S['AdminIssuerSettings']=obj({'version':integer(0,2147483647),'legalName':{'anyOf':[text(240),{'type':'null'}]},**issuer_optional,'taxInformation':issuer_tax,'stampConfigured':boolean,'updatedAtUtc':{'anyOf':[utc,{'type':'null'}]},'source':enum('UNCONFIGURED','SERVER_CONFIG','ADMIN')})
command('SAVE_INVOICE_ISSUER',{'expectedVersion':integer(0,2147483646),'legalName':text(240),**issuer_optional,'taxInformation':issuer_tax,'stampAction':enum('KEEP','REMOVE','REPLACE'),'stampPngBase64':{'anyOf':[{'type':'string','maxLength':60000,'contentEncoding':'base64'},{'type':'null'}]},'confirmed':{'const':True}},ref('AdminIssuerSettings'),permission='ADMIN; confirmed current legal issuer, checked PNG, versioned and snapshotted for future invoices only')
command('READ_NOTIFICATION',{'notificationId':uuid},ref('CommerceNotification'))
command('SAVE_EVIDENCE',{'contentType':enum('image/png','image/jpeg','image/webp'),'contentBase64':{'type':'string','maxLength':55000,'contentEncoding':'base64','description':'Decoded image 12..40000 bytes; file signature checked.'}},obj({'evidenceId':uuid,'sha256':{'type':'string','pattern':'^[A-F0-9]{64}$'},'contentType':text(40),'size':integer(12,40000)}))
command('DELETE_EVIDENCE',{'evidenceId':uuid},obj({'evidenceId':uuid,'deleted':boolean}))
service=(ROOT/'src/Hana.Infrastructure/Commerce/CommerceService.cs').read_text()
actual=set(re.findall(r'"([A-Z_]+)"=>await',service))
assert actual==set(commands), f'Action mismatch: {actual ^ set(commands)}'
errors={str(n):{'description':d} for n,d in ((400,'Invalid input or missing UUID Idempotency-Key'),(401,'Missing/invalid/expired session'),(403,'Current role or ownership denied'),(404,'Missing or concealed resource'),(409,'State, balance, inventory, version or idempotency conflict'),(429,'New command limit exceeded'),(503,'Backend/integration unconfigured or temporarily unavailable'))}
paths={}
def operation(method,response,description,fields=None,parameters=(),public=False):
    op={'description':description,'security':[] if public else [{'session':[]}],'parameters':list(parameters),'responses':{'200':{'description':'Success','content':{'application/json':{'schema':response}}},**copy.deepcopy(errors)}}
    if method=='post':
        op['parameters'].append({'name':'Idempotency-Key','in':'header','required':True,'schema':uuid})
        op['requestBody']={'required':True,'content':{'application/json':{'schema':fields}}}
    return op
for action,(response,permission) in commands.items():
    paths['/api/v1/commerce/commands/'+action]={'post':operation('post',response,permission+'; persisted idempotency, all monetary values in IRR.',ref(action+'Input'))}
endpoints=(ROOT/'apps/api/Hana.Api/CommerceEndpoints.cs').read_text()
# REST writes are fixed aliases, including the route identifier merged by the server.
for path,action,key in re.findall(r'\("(/[^"]+)","([A-Z_]+)"(?:,"([a-zA-Z]+)")?\)',endpoints):
    path=path.replace(':guid','')
    if action not in commands: continue
    fields=copy.deepcopy(S[action+'Input']);params=[]
    if key:
        fields['required'].remove(key)
        params=[{'name':'id','in':'path','required':True,'schema':uuid}]
    response,permission=commands[action]
    paths.setdefault('/api/v1'+path,{})['post']=operation('post',response,permission+'; alias of '+action+'. A supplied body ID must match the route ID.',fields,params)
resource_models={'OFFER':'Offer','SERVICE_LISTING':'ServiceListing','MONO_PACKAGING_PROFILE':'MonoSellerProductPackagingProfile','CART':'Cart','ADDRESS':'BuyerAddress','QUOTE':'Quote','ORDER':'Order','WALLET':'CashWallet','CREDIT':'CreditGrant','PROGRAM':'CreditProgram','INCIDENT':'Incident','SETTLEMENT':'Settlement','SELLER_DAILY_PAYOUT':'SellerDailyPayout','WITHDRAWAL':'Withdrawal','TICKET':'SupportTicket','NOTIFICATION':'CommerceNotification','CONTENT':'CommerceContent','ORGANIZATION':'CommerceOrganization','MEMBERSHIP':'OrganizationMembership','PERMISSION':'CommerceStaffPermission','FEE_VERSION':'FeePolicy','HOUSEHOLD':'CommerceHouseholdLink','SUBSTITUTION_GROUP':'SubstitutionGroup','MONTHLY_IMPACT_REPORT':'MonthlyImpactReport'}
page={'name':'page','in':'query','schema':integer(1,10000)}
def envelope(model): return obj({'items':arr(ref(model)),'page':integer(1),'pageSize':{'const':20}})
for path,kind in re.findall(r'\("(/[^"]+)","([A-Z_]+)"\)',endpoints):
    if kind not in resource_models: continue
    paths.setdefault('/api/v1'+path,{})['get']=operation('get',envelope(resource_models[kind]),'Scoped before pagination. /me and /orders show the buyer; /seller requires active SELLER.',parameters=[page])
S['TicketThreadRead']=obj({'ticketId':uuid,'state':enum('OPEN','ANSWERED','RESOLVED'),'items':arr(obj({'id':uuid,'sender':enum('BUYER','SUPPORT'),'message':text(2000),'createdAtUtc':{'anyOf':[utc,{'type':'null'}]}}),maxItems=20),'nextCursor':{'anyOf':[uuid,{'type':'null'}]}})
for scope in ('/me/tickets/','/support/tickets/'):
    paths.setdefault('/api/v1'+scope+'{id}/messages',{})['get']=operation('get',ref('TicketThreadRead'),'Exact owner or authorized support scope; opaque ticket-scoped cursor.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},{'name':'cursor','in':'query','schema':uuid}])
S['WithdrawalDestinationsRead']=obj({'available':boolean,'destinations':arr(obj({'id':uuid,'ibanLastFour':{'type':'string','pattern':'^[0-9]{4}$'}}),maxItems=20)})
paths['/api/v1/me/withdrawal-destinations']={'get':operation('get',ref('WithdrawalDestinationsRead'),'Exact authenticated owner; approved verified destinations only, masked suffix and internal opaque ID. Unconfigured adapter returns available=false and no destinations. No buyer-provided proof and no transfer.')}
paths.setdefault('/api/v1/me/profile',{})['get']=operation('get',ref('BuyerProfileRead'),'Own verified phone account. No raw personal ID or organization evidence exposed.')
paths['/api/v1/me/company-invoices']={'get':operation('get',envelope('BuyerCompanyInvoiceRead'),'Own order-time invoice history; Hana issues invoices internally, registration in tax system is external.',parameters=[page])}
S['PurchaseInvoiceRead']=obj({'orderId':uuid,'invoiceId':uuid,'number':integer(1),'issuedAtUtc':utc,'buyerName':text(120),'sellerName':text(500),'purchaseType':enum('PERSONAL','LEGAL'),'issuer':obj({'legalName':text(240),'stampPngBase64':{'anyOf':[{'type':'string','maxLength':65536},{'type':'null'}]}}),'seller':obj({'applicantType':enum('NATURAL','LEGAL'),'name':text(240),'storeName':text(500),'legalNationalId':{'anyOf':[{'type':'string','pattern':'^[0-9]{11}$'},{'type':'null'}]},'registrationNumber':{'anyOf':[text(20),{'type':'null'}]},'economicCode':{'anyOf':[text(20),{'type':'null'}]},'address':text(1000),'postalCode':{'anyOf':[text(20),{'type':'null'}]},'businessPhone':{'anyOf':[text(40),{'type':'null'}]}}),'buyerAddress':text(1000),'company':{'anyOf':[obj({**company_fields,'version':version}),{'type':'null'}]},'items':arr(obj({'productName':text(200),'quantity':integer(1),'unitPriceRial':integer(1)}),maxItems=500),'totalRial':integer(1),'cashPaidRial':integer(),'creditPaidRial':integer(),'creditFundKind':{'anyOf':[enum('SUPPORT','WELFARE'),{'type':'null'}]},'state':enum('ISSUED','CANCELLED','REFUND_REVIEW_REQUIRED'),'taxRegistrationState':{'const':'NOT_RECORDED'}},('creditFundKind',))
S['PurchaseInvoiceRead']['properties']['issuer']['properties'].update(issuer_optional)
paths['/api/v1/orders/{id}/invoice']={'get':operation('get',ref('PurchaseInvoiceRead'),'Exact owner; immutable invoice issued with paid order, current cancellation/refund status. Tax registration performed outside Hana and not claimed registered.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
paths['/api/v1/seller/orders/{id}/invoice']={'get':operation('get',ref('PurchaseInvoiceRead'),'Activated seller and exact owned sale; immutable invoice issued with paid order, current cancellation/refund status. Tax registration performed outside Hana and not claimed registered.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
paths['/api/v1/orders/{id}']={'get':operation('get',ref('Order'),'Exact authenticated buyer owner; other users receive 404.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
paths['/api/v1/support/orders/{id}/shipping']={'get':operation('get',ref('SupportShippingRead'),'SUPPORT, OPERATIONS or ADMIN; exact order lookup, no-store. Mono inspection is off by default and never writes a mission. Returns no contact, address, provider IDs or location.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
paths['/api/v1/orders/{id}/shipping']={'get':operation('get',ref('SupportShippingRead'),'Exact authenticated buyer owner; provider inspection off by default, read only. No cancellation authorization or delivery promise.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
S['SellerCourierRead']=obj({'orderId':uuid,'state':enum('PICKUP','NOT_ACTIVE','DISABLED','NOT_RECORDED','NOT_CONFIRMED','UNAVAILABLE','RECEIVED','PROMISED','SEARCHING_COURIER','COURIER_ASSIGNED','ARRIVED_PICKUP','HANDED_TO_COURIER','PICKED_UP','IN_TRANSIT','ARRIVED_DROPOFF','DELIVERED','CANCELLED','FAILED')})
paths['/api/v1/seller/orders/{id}/courier']={'get':operation('get',ref('SellerCourierRead'),'Active seller and exact owned sale only; read-only default-off verified Mono mission status, no identity/contact/location/ETA or dispatch.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
paths['/api/v1/seller/notifications']={'get':operation('get',envelope('CommerceNotification'),'Active seller and exact account only, newest first; durable in-app notices.',parameters=[page])}
# Refresh is bodyless and naturally idempotent by verified order/mission/stage, not a commerce command.
paths['/api/v1/seller/orders/{id}/courier']['post']=operation('get',ref('SellerCourierRead'),'Bodyless authenticated refresh; verifies Mono mission and records an in-app assignment/arrival notice once per owned order, mission and observed stage. No dispatch or external notification.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])
paths['/api/v1/orders/{id}/tracking']={'get':operation('get',ref('BuyerCourierTrackingRead'),'Exact authenticated buyer owner and active linked delivery mission, read-only and default-off. Point strictly younger than 60 seconds; absent or invalid point unavailable. No provider identifiers, courier contact, address, route, ETA or history.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
S['LocalCatalogItem']=obj({'id':uuid,'categoryId':uuid,'name':text(200),'kind':enum('GOOD'),'description':{'anyOf':[text(2000),{'type':'null'}]},'imageUrl':{'anyOf':[text(200),{'type':'null'}]},'priceRial':integer(1,9007199254740991),'inStock':boolean})
S['LocalCatalogPage']=obj({'addressId':uuid,'page':integer(1,10000),'pageSize':{'const':20},'total':integer(0,20000),'discountAvailable':{'const':False},'items':arr(ref('LocalCatalogItem'),maxItems=20)})
paths['/api/v1/me/local-catalog']={'get':operation('get',ref('LocalCatalogPage'),'Exact buyer-owned saved address. Only activated nearby stores and published goods; offer price and stock, no delivery promise or unverified discount.',parameters=[{'name':'addressId','in':'query','required':True,'schema':uuid},{'name':'categoryId','in':'query','schema':uuid},{'name':'search','in':'query','schema':text(80)},{'name':'minRial','in':'query','schema':integer(0,9007199254740991)},{'name':'maxRial','in':'query','schema':integer(0,9007199254740991)},{'name':'inStock','in':'query','schema':boolean},{'name':'sort','in':'query','schema':enum('name','cheapest','expensive')},page])}
paths['/api/v1/carts/current/comparison']={'get':operation('get',arr(comparison,maxItems=3),'Top three eligible stores with actual requested stock, complete first, within physical distance strictly below 5km; not a reservation or Mono route prediction.',parameters=[{'name':'addressId','in':'query','schema':uuid},{'name':'sort','in':'query','schema':comparison_sort}])}
paths['/api/v1/offers']={'get':operation('get',envelope('PublicOffer'),'Published offers belonging to currently activated sellers.',parameters=[{'name':'productId','in':'query','schema':uuid},page],public=True)}
paths['/api/v1/service-listings']={'get':operation('get',envelope('PublicServiceListing'),'Published service listings belonging to currently activated sellers. This is not a booking or logistics promise.',parameters=[{'name':'productId','in':'query','schema':uuid},page],public=True)}
S['MonthlyImpactPublicRead']=copy.deepcopy(S['MonthlyImpactReport'])
S['MonthlyImpactPublicRead']['properties'].pop('PublishedBy')
S['MonthlyImpactPublicRead']['required'].remove('PublishedBy')
paths['/api/v1/social/reports']={'get':operation('get',obj({'items':arr(ref('MonthlyImpactPublicRead'),maxItems=12)}),'Published exact actual ledger snapshots; no beneficiary identities, donation attribution or publisher account.',public=True)}
paths['/api/v1/content/{slug}']={'get':operation('get',ref('PublicCommerceContent'),'Only explicitly published content.',parameters=[{'name':'slug','in':'path','required':True,'schema':text(100)}],public=True)}
S['OrganizationSupportTicket']=obj({'id':uuid,'organizationId':uuid,'subject':text(120),'state':enum('OPEN','ANSWERED','RESOLVED'),'messageCount':integer(1,10000),'openedAtUtc':utc,'updatedAtUtc':utc})
S['OrganizationSupportNotice']=obj({'id':uuid,'organizationId':uuid,'ticketId':{'anyOf':[uuid,{'type':'null'}]},'resourceId':{'anyOf':[uuid,{'type':'null'}]},'code':enum('TICKET_REPLY','TICKET_RESOLVED','PLAN_APPROVED','PLAN_REJECTED','PLAN_FUNDED','ALLOCATION_APPROVED','ALLOCATION_REJECTED','ENROLLMENT_LINKED','ENROLLMENT_REVOKED'),'createdAtUtc':utc,'read':boolean},('resourceId',))
S['OrganizationSupportWorkspace']=obj({'organizationId':uuid,'page':integer(1),'pageSize':{'const':20},'tickets':arr(ref('OrganizationSupportTicket'),maxItems=20),'notices':arr(ref('OrganizationSupportNotice'),maxItems=20),'openTickets':integer(),'unreadNotifications':integer()})
S['OrganizationSupportThread']=obj({'organizationId':uuid,'ticket':ref('OrganizationSupportTicket'),'page':integer(1),'pageSize':{'const':20},'items':arr(obj({'id':uuid,'sequence':integer(1,10000),'sender':enum('ORGANIZATION','SUPPORT'),'message':text(2000),'createdAtUtc':utc}),maxItems=20)})
S['OrganizationSupportQueue']=obj({'page':integer(1),'pageSize':{'const':20},'items':arr(obj({'ticket':ref('OrganizationSupportTicket'),'organizationName':text(200)}),maxItems=20)})
org_id_path={'name':'id','in':'path','required':True,'schema':uuid}
org_ticket_path={'name':'ticketId','in':'path','required':True,'schema':uuid}
paths['/api/v1/organization/{id}/support']={'get':operation('get',ref('OrganizationSupportWorkspace'),'Current exact organization manager; organization-only tickets and per-manager notification state.',parameters=[org_id_path,page])}
paths['/api/v1/organization/{id}/support/{ticketId}/messages']={'get':operation('get',ref('OrganizationSupportThread'),'Current exact organization manager and exact ticket scope.',parameters=[org_id_path,org_ticket_path,page])}
paths['/api/v1/support/organization-tickets']={'get':operation('get',ref('OrganizationSupportQueue'),'SUPPORT or ADMIN organization ticket queue.',parameters=[page])}
paths['/api/v1/support/organization-tickets/{id}/{ticketId}/messages']={'get':operation('get',ref('OrganizationSupportThread'),'SUPPORT or ADMIN; exact organization and ticket correspondence.',parameters=[org_id_path,org_ticket_path,page])}
S['OrganizationCreditRequestsRead']=obj({'organizationId':{'anyOf':[uuid,{'type':'null'}]},'page':integer(1),'pageSize':{'const':20},'plans':arr(obj({'organizationName':text(200),'request':ref('OrganizationPlanRequest')}),maxItems=20),'allocations':arr(obj({'organizationName':text(200),'request':ref('OrganizationAllocationRequest'),'members':arr(obj({'membershipId':uuid,'displayName':{'anyOf':[text(120),{'type':'null'}]},'mobileMasked':text(11),'amountRial':integer(1)}),maxItems=500)}),maxItems=20)})
S['OrganizationAllocationCandidatesRead']=obj({'organizationId':uuid,'programId':uuid,'page':integer(1),'pageSize':{'const':20},'hasMore':boolean,'items':arr(obj({'membershipId':uuid,'displayName':{'anyOf':[text(120),{'type':'null'}]},'mobileMasked':text(11),'memberGroup':enum('EMPLOYEE','SUPPORT_RECIPIENT'),'eligible':boolean}),maxItems=20)})
paths['/api/v1/organization/{id}/credit-requests']={'get':operation('get',ref('OrganizationCreditRequestsRead'),'Exact organization manager; nonfinancial plan requests and allocation review states.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},page])}
paths['/api/v1/finance/organization-credit-requests']={'get':operation('get',ref('OrganizationCreditRequestsRead'),'FINANCE or ADMIN; only submitted requests, no unpublished drafts.',parameters=[page])}
paths['/api/v1/organization/{id}/allocation-candidates']={'get':operation('get',ref('OrganizationAllocationCandidatesRead'),'Exact organization manager and exact eligible organization-defined program; masked member identifiers.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},{'name':'programId','in':'query','required':True,'schema':uuid},page])}
S['OrganizationMemberUsageRead']=obj({'organizationId':uuid,'programId':uuid,'programName':text(120),'page':integer(1),'pageSize':integer(),'total':integer(0,10000),'all':boolean,'items':arr(obj({'id':uuid,'displayName':{'anyOf':[text(120),{'type':'null'}]},'mobileMasked':{'anyOf':[text(11),{'type':'null'}]},'fundKind':enum('SUPPORT','WELFARE'),'grantedRial':integer(1),'availableRial':integer(),'consumedRial':integer()}),maxItems=10000)})
paths['/api/v1/organization/{id}/member-usage/{programId}']={'get':operation('get',ref('OrganizationMemberUsageRead'),'Exact organization manager and exact funded program; verified grant balance and ledger; only masked own program members, no order details; all=true bounded complete export.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},{'name':'programId','in':'path','required':True,'schema':uuid},page,{'name':'all','in':'query','schema':boolean}])}
paths['/api/v1/organization/dashboard']={'get':operation('get',ref('OrganizationDashboard'),'Organization manager only. No beneficiary identities, funding references or unrelated organization data are returned.')}
paths.setdefault('/api/v1/seller/availability',{})['get']=operation('get',ref('SellerAvailability'),'Own approved seller only. Version 0/default acceptingOrders true; pause keeps existing orders and seller approval intact.')
paths['/api/v1/seller/report']={'get':operation('get',ref('SellerOperationalReport'),'Active seller only. Aggregate order, incident and prepared-settlement metrics scoped to the current seller; no buyer identities.')}
S['LeadIntake']=obj({'organizationName':text(200),'cooperationType':enum('SUPPORTIVE','COMMERCIAL','BOTH'),'coveredPeople':integer(1,100000000),'representativeName':text(120),'representativeMobile':text(11)})
S['OrganizationLeadRead']=obj({**S['LeadIntake']['properties'],'id':uuid,'status':enum('NEW','FOLLOW_UP','AGREED','REJECTED'),'version':version,'createdAtUtc':utc,'updatedAtUtc':utc,'organizationId':{'anyOf':[uuid,{'type':'null'}]},'onboardingId':{'anyOf':[uuid,{'type':'null'}]},'onboardingState':{'anyOf':[org_onboarding_state,{'type':'null'}]},'agreementReference':{'anyOf':[text(1000),{'type':'null'}]},'followUpNote':{'anyOf':[text(1000),{'type':'null'}]},'history':arr(obj({'status':enum('NEW','FOLLOW_UP','AGREED','REJECTED'),'note':{'anyOf':[text(1000),{'type':'null'}]},'atUtc':utc}),maxItems=3)})
S['WorkforceProfile']=obj({'firstName':text(60),'lastName':text(60),'jobTitle':text(120),'operationsManager':boolean,'version':version})
S['WorkforceStaff']=obj({'accountId':uuid,'permissions':staff_permissions,'administrator':boolean,'name':{'anyOf':[text(121),{'type':'null'}]},'profile':{'anyOf':[ref('WorkforceProfile'),{'type':'null'}]}},optional=('name','profile'))
S['WorkforceStaffList']=obj({**S['WorkforceStaff']['properties'],'mobileMasked':text(11),'verified':boolean},optional=('name','profile'))
S['WorkforceOrder']=obj({'orderId':uuid,'sellerId':uuid,'orderState':text(48),'fulfillmentMode':text(48)})
public_intake=operation('post',obj({'accepted':{'const':True}}),'Anonymous contact request; no OTP, account or membership; persistent rate limits; exact retries accepted, no status disclosure.',ref('LeadIntake'),public=True)
public_intake['responses']['202']=public_intake['responses'].pop('200')
paths['/api/v1/cooperation-requests']={'post':public_intake}
S['AdminDashboard']=obj({**{k:integer() for k in ('users','activeSellers','activeOrganizations','orders','cancelled','collected','openIncidents','preparedSettlements','grossRial')},'supportConsumedRial':{'anyOf':[integer(),{'type':'null'}]},'fixedFeeRial':{'anyOf':[integer(),{'type':'null'}]},'receivedRevenueRial':{'type':'null'},'checkedAtUtc':utc})
paths['/api/v1/workforce/dashboard']={'get':operation('get',ref('AdminDashboard'),'ADMIN only; persisted counters, reconciled internal support credit and prepared fee; bank revenue is not verified.')}
paths['/api/v1/workforce/capabilities']={'get':operation('get',obj({'accountId':uuid,'admin':boolean,'support':boolean,'operations':boolean,'finance':boolean,'displayName':{'anyOf':[text(121),{'type':'null'}]},'jobTitle':text(120),'operationsManager':boolean}),'Current scoped workforce capability flags and own staff identity; no other customer identity details.')}
paths['/api/v1/workforce/staff']={'get':operation('get',envelope('WorkforceStaffList'),'ADMIN only; masked staff accounts, active grants.',parameters=[page])}
lookup=operation('post',ref('WorkforceStaff'),'ADMIN only; exact verified mobile lookup; no public account search.',obj({'mobile':text(11)}))
lookup['parameters']=[]
paths['/api/v1/workforce/find-account']={'post':lookup}
S['WorkforceCustomer']=obj({'accountId':uuid,'name':{'anyOf':[text(121),{'type':'null'}]},'mobileMasked':text(11),'verified':boolean,'createdAtUtc':utc,'restrictedUntilUtc':{'anyOf':[utc,{'type':'null'}]},'administrator':boolean,'seller':boolean,'corporate':boolean,'organizationManager':boolean,'organizationMember':boolean,'permissions':staff_permissions})
paths['/api/v1/workforce/accounts']={'get':operation('get',envelope('WorkforceCustomer'),'ADMIN only; globally filtered paginated masked account directory, no national IDs or private addresses.',parameters=[page,{'name':'role','in':'query','schema':enum('ALL','REGULAR','SELLER','STAFF','ORGANIZATION','CORPORATE','ADMIN')},{'name':'verification','in':'query','schema':enum('ALL','VERIFIED','PENDING')},{'name':'purchaseState','in':'query','schema':enum('ALL','ACTIVE','RESTRICTED')}])}
paths['/api/v1/workforce/find-customer']={'post':operation('post',ref('WorkforceCustomer'),'ADMIN only; exact mobile lookup with masked response.',obj({'mobile':text(11)}))}
S['RestrictionTarget']=obj({'accountId':uuid,'name':{'anyOf':[text(121),{'type':'null'}]},'mobileMasked':text(11),'stateVersion':integer(0,2147483647),'restrictedUntilUtc':{'anyOf':[utc,{'type':'null'}]}})
S['RestrictionRequest']=obj({'requestId':uuid,'accountId':uuid,'name':{'anyOf':[text(121),{'type':'null'}]},'mobileMasked':text(11),'kind':enum('RESTRICT','RESTORE'),'durationHours':integer(0,8760),'reason':text(1000),'caseReference':text(120),'createdAtUtc':utc,'status':enum('PENDING','APPROVED','REJECTED'),'requestedByName':{'anyOf':[text(121),{'type':'null'}]},'decidedByName':{'anyOf':[text(121),{'type':'null'}]},'decisionReason':{'anyOf':[text(1000),{'type':'null'}]},'decidedAtUtc':{'anyOf':[utc,{'type':'null'}]},'restrictedUntilUtc':{'anyOf':[utc,{'type':'null'}]},'mayDecide':boolean})
paths['/api/v1/workforce/find-restriction-target']={'post':operation('post',ref('RestrictionTarget'),'Explicit support only; exact verified mobile lookup for purchase restriction review.',obj({'mobile':text(11)}))}
paths['/api/v1/workforce/buyer-restrictions']={'get':operation('get',envelope('RestrictionRequest'),'Scoped history: admin read-only, explicit support own requests, operations manager all requests; no raw phone.',parameters=[page,{'name':'accountId','in':'query','schema':uuid},{'name':'view','in':'query','schema':enum('ALL','PENDING','HISTORY')}])}
S['SellerOversightStore']=obj({'sellerId':uuid,'name':text(500),'holdState':enum('CLEAR','STOPPED','SUSPENDED'),'holdVersion':integer(),'acceptingOrders':boolean,'sellerPaused':boolean,'openCases':integer(),'reason':{'anyOf':[text(1000),{'type':'null'}]}})
S['SellerOversightCase']=obj({'caseId':uuid,'sellerId':uuid,'sellerName':text(500),'category':enum('LOW_RATING','REPEATED_COMPLAINT','VERIFIED_FRAUD','EXPIRED_ITEM','COUNTERFEIT_ITEM'),'incidentId':{'anyOf':[uuid,{'type':'null'}]},'reason':text(1000),'evidenceReference':text(240),'state':enum('PENDING','WARNING','SUSPEND','DISMISS'),'version':version,'createdAtUtc':utc,'createdByName':{'anyOf':[text(121),{'type':'null'}]},'decidedByName':{'anyOf':[text(121),{'type':'null'}]},'decisionReason':{'anyOf':[text(1000),{'type':'null'}]},'decidedAtUtc':{'anyOf':[utc,{'type':'null'}]},'holdState':enum('CLEAR','STOPPED','SUSPENDED'),'holdVersion':integer(),'incidentState':{'anyOf':[text(40),{'type':'null'}]},'orderId':{'anyOf':[uuid,{'type':'null'}]},'returnDueAtUtc':{'anyOf':[utc,{'type':'null'}]},'replacementOfferedAtUtc':{'anyOf':[utc,{'type':'null'}]},'refundRial':{'anyOf':[integer(),{'type':'null'}]},'mayDecide':boolean})
paths['/api/v1/workforce/seller-oversight-stores']={'get':operation('get',obj({**envelope('SellerOversightStore')['properties'],'summary':obj({'accepting':integer(),'needsReview':integer(),'stopped':integer()})}),'Admin read-only; explicit support and operations manager. Seller preference separate from quality stop.',parameters=[page,{'name':'search','in':'query','schema':text(200)},{'name':'area','in':'query','schema':text(120)},{'name':'status','in':'query','schema':enum('ALL','ACTIVE','STOPPED','SUSPENDED','PAUSED')}])}
paths['/api/v1/workforce/seller-oversight-cases']={'get':operation('get',envelope('SellerOversightCase'),'Scoped oversight cases and verified incident summary.',parameters=[page,{'name':'search','in':'query','schema':text(200)},{'name':'category','in':'query','schema':enum('ALL','LOW_RATING','REPEATED_COMPLAINT','VERIFIED_FRAUD','EXPIRED_ITEM','COUNTERFEIT_ITEM')},{'name':'status','in':'query','schema':enum('ALL','PENDING','WARNING','SUSPEND','DISMISS')}])}
paths['/api/v1/workforce/shipments']={'get':operation('get',envelope('WorkforceOrder'),'OPERATIONS or ADMIN; delivery orders only, no location or contact data.',parameters=[page])}

paths['/api/v1/workforce/organization-leads']={'get':operation('get',envelope('OrganizationLeadRead'),'SUPPORT or ADMIN; private contact request list.',parameters=[page,{'name':'search','in':'query','schema':{'type':'string','maxLength':200}},{'name':'type','in':'query','schema':enum('ALL','SUPPORTIVE','COMMERCIAL','BOTH')},{'name':'status','in':'query','schema':enum('ALL','NEW','FOLLOW_UP','AGREED','REJECTED')}])}
paths['/api/v1/organization/identity']={'get':operation('get',obj({'accountId':uuid,'displayName':{'anyOf':[text(120),{'type':'null'}]},'jobTitle':{'const':'مدیر سازمان'}}),'Verified exact current organization manager; real account name or approved representative name, no phone.')}
S['OrganizationOnboardingCase']=obj({**org_onboarding_receipt['properties'],'leadId':uuid,'organizationName':text(200),'cooperationType':enum('SUPPORTIVE','COMMERCIAL','BOTH'),'representativeName':text(120),'representativeMobileMasked':text(11),'createdAtUtc':utc,'updatedAtUtc':utc,'nationalIdentifier':{'anyOf':[{'type':'string','pattern':'^[0-9]{11}$'},{'type':'null'}]},'nationalIdentifierRegistered':boolean,'contactDetails':{'type':'string','maxLength':1000},'documents':arr(obj({'kind':org_document_kind,'fileId':{'anyOf':[uuid,{'type':'null'}]},'state':enum('MISSING','PENDING','APPROVED','CORRECTION'),'uploadedAtUtc':{'anyOf':[utc,{'type':'null'}]},'note':{'anyOf':[text(1000),{'type':'null'}]}}),minItems=3,maxItems=3),'additionalRequired':boolean,'reviewNote':{'anyOf':[text(1000),{'type':'null'}]},'messages':arr(obj({'id':uuid,'sender':enum('HANA','REPRESENTATIVE'),'message':text(2000),'createdAtUtc':utc}),maxItems=100)})
for base_path,permission in [('/api/v1/organization/onboarding','Exact current verified representative only'),('/api/v1/workforce/organization-onboarding','ADMIN reviewer only; national identifier masked')]:
    paths[base_path]={'get':operation('get',obj({'accountId':uuid,'items':arr(ref('OrganizationOnboardingCase'),maxItems=20),'page':integer(1),'pageSize':{'const':20}}),permission+'; restricted case listing, no financial actions.',parameters=[page])}
    paths[base_path+'/{id}']={'get':operation('get',ref('OrganizationOnboardingCase'),permission+'; exact case scope.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
    paths[base_path+'/{id}/files/{fileId}']={'get':operation('get',{},permission+'; current attached document only, decrypted at read, no-store and attachment.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},{'name':'fileId','in':'path','required':True,'schema':uuid}])}
    paths[base_path+'/{id}/files/{fileId}']['get']['responses']['200']['content']={mime:{'schema':{'type':'string','format':'binary'}} for mime in ('application/pdf','image/png','image/jpeg')}
paths['/api/v1/organization/onboarding/files']={'post':operation('post',org_onboarding_receipt,'Exact verified representative; encrypted attached evidence, max 2 MiB decoded.',org_onboarding_file)}
S['OrganizationDirectoryItem']=obj({'organizationId':uuid,'name':text(200),'cooperationType':{'anyOf':[enum('SUPPORTIVE','COMMERCIAL','BOTH'),{'type':'null'}]},'managerCount':integer(),'managers':arr(obj({'name':{'anyOf':[text(200),{'type':'null'}]},'verified':boolean,'mobileMasked':{'anyOf':[text(11),{'type':'null'}]}}),maxItems=5),'employeeCount':integer(),'supportRecipientCount':integer(),'pendingCount':integer()})
paths['/api/v1/workforce/organization-directory']={'get':operation('get',obj({**envelope('OrganizationDirectoryItem')['properties'],'summary':obj({'supportive':integer(),'commercial':integer(),'both':integer(),'unmanaged':integer()})}),'ADMIN only; actual registered organizations, bounded masked manager summary, active memberships and organization-wide counts.',parameters=[page,{'name':'search','in':'query','schema':{'type':'string','maxLength':200}},{'name':'type','in':'query','schema':enum('ALL','SUPPORTIVE','COMMERCIAL','BOTH','UNCLASSIFIED')},{'name':'managerState','in':'query','schema':enum('ALL','MANAGED','UNMANAGED')}])}
S['OrganizationAdminMember']=obj({'recordId':uuid,'membershipId':{'anyOf':[uuid,{'type':'null'}]},'enrollmentId':{'anyOf':[uuid,{'type':'null'}]},'accountId':{'anyOf':[uuid,{'type':'null'}]},'name':{'anyOf':[text(200),{'type':'null'}]},'mobileMasked':{'anyOf':[text(11),{'type':'null'}]},'group':enum('MANAGER','EMPLOYEE','SUPPORT_RECIPIENT','UNCLASSIFIED'),'state':enum('ACTIVE','PENDING','REVOKED'),'verified':boolean})
paths['/api/v1/workforce/organization-members/{id}']={'get':operation('get',obj({'organizationId':uuid,**envelope('OrganizationAdminMember')['properties']}),'ADMIN only; exact organization, pending declarations distinct from active/revoked member records; masked identifiers, exact mobile or name search.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},page,{'name':'group','in':'query','schema':enum('ALL','MANAGER','EMPLOYEE','SUPPORT_RECIPIENT')},{'name':'state','in':'query','schema':enum('ALL','ACTIVE','PENDING','REVOKED')},{'name':'search','in':'query','schema':{'type':'string','maxLength':200}}])}
S['OrganizationAdminProgram']=obj({'programId':uuid,'name':text(120),'programKind':enum('SUPPORTIVE','WELFARE'),'fundingOrigin':{'anyOf':[enum('HANA','ORGANIZATION'),{'type':'null'}]},'allocationMode':{'anyOf':[enum('HANA_MODEL','ORGANIZATION_DEFINED'),{'type':'null'}]},'fundedRial':integer(),'unallocatedRial':integer(),'expiresAtUtc':utc})
paths['/api/v1/workforce/organization-programs/{id}']={'get':operation('get',obj({'organizationId':uuid,**envelope('OrganizationAdminProgram')['properties']}),'ADMIN only; exact organization and real program attributes, no allocation or funding writes.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},page])}
S['AdminOrderDirectoryItem']=obj({'orderId':uuid,'orderReference':{'type':'string','pattern':'^[A-F0-9]{8}$'},'sellerName':{'anyOf':[text(500),{'type':'null'}]},'buyerName':{'anyOf':[text(120),{'type':'null'}]},'invoiceNumber':{'anyOf':[integer(1),{'type':'null'}]},'orderState':enum('PAID','PREPARING','READY_FOR_PICKUP','COLLECTED','CANCELLED'),'fulfillmentMode':enum('DELIVERY','PICKUP'),'totalRial':integer(1),'refundState':text(40),'createdAtUtc':utc,'handoffRecorded':boolean})
paths['/api/v1/workforce/order-directory']={'get':operation('get',obj({**envelope('AdminOrderDirectoryItem')['properties'],'summary':obj({'preparing':integer(),'handedOff':integer(),'collected':integer(),'attention':integer()})}),'OPERATIONS or ADMIN; actual filtered order list, immutable invoice names where available, no addresses or live location. Handed-off metric is recorded handoff, not a live transit claim.',parameters=[page,{'name':'search','in':'query','schema':{'type':'string','maxLength':36}},{'name':'sellerSearch','in':'query','schema':{'type':'string','maxLength':200}},{'name':'state','in':'query','schema':enum('ALL','PAID','PREPARING','READY_FOR_PICKUP','COLLECTED','CANCELLED')},{'name':'mode','in':'query','schema':enum('ALL','DELIVERY','PICKUP')}])}
S['AdminOrderDetail']=obj({'order':ref('AdminOrderDirectoryItem'),'items':arr(obj({'productName':{'anyOf':[text(200),{'type':'null'}]},'quantity':integer(1),'unitPriceRial':integer(1),'refundedQuantity':integer()}),maxItems=500),'history':arr(obj({'code':enum('ORDER_CREATED','PREPARING','READY_FOR_PICKUP','COLLECTED','CANCELLED','HANDOFF_RECORDED','RECEIVED_RECORDED'),'atUtc':utc}),maxItems=103),'incidents':arr(obj({'incidentId':uuid,'type':text(40),'state':text(40),'quantity':integer(1),'refundRial':integer()}),maxItems=100),'cancelledBy':{'anyOf':[text(40),{'type':'null'}]},'cancellationReason':{'anyOf':[text(240),{'type':'null'}]},'invoiceAvailable':boolean,'deliveryResolution':{'anyOf':[text(80),{'type':'null'}]}})
paths['/api/v1/workforce/order-directory/{id}']={'get':operation('get',ref('AdminOrderDetail'),'OPERATIONS or ADMIN; exact order, actual recorded event timeline and incident summaries, never invented provider data.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
paths['/api/v1/workforce/order-directory/{id}/invoice']={'get':operation('get',ref('PurchaseInvoiceRead'),'ADMIN, explicit OPERATIONS manager or FINANCE; exact original paid-order invoice, no external tax registration claim.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
paths['/api/v1/workforce/orders']={'get':operation('get',envelope('WorkforceOrder'),'OPERATIONS or ADMIN; status-only order projection, no financial or contact data.',parameters=[page])}
S['WorkforceStore']=obj({'sellerId':uuid,'name':text(500),'active':boolean})
paths['/api/v1/workforce/stores']={'get':operation('get',envelope('WorkforceStore'),'OPERATIONS or ADMIN; store identity and activation status only.',parameters=[page])}
S['OrganizationRosterItem']=obj({'membershipId':uuid,'role':enum('MANAGER','BENEFICIARY'),'memberGroup':{'anyOf':[enum('EMPLOYEE','SUPPORT_RECIPIENT'),{'type':'null'}]},'mobileMasked':text(11),'verified':boolean})
paths['/api/v1/organization/{id}/roster']={'get':operation('get',obj({'organizationId':uuid,'items':arr(ref('OrganizationRosterItem')),'page':integer(1),'pageSize':{'const':20}}),'Current verified manager of exact organization only; masked membership list without account identifiers or financial information.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},page])}
S['OrganizationEnrollmentItem']=obj({'id':uuid,'displayName':text(120),'memberGroup':enum('EMPLOYEE','SUPPORT_RECIPIENT'),'mobileMasked':text(11),'state':enum('PENDING_VERIFICATION','LINKED','REVOKED'),'createdAtUtc':utc})
S['OrganizationEnrollmentError']=obj({'row':integer(),'field':text(100),'code':text(100),'message':text(500)})
S['OrganizationEnrollmentPreview']=obj({'organizationId':uuid,'memberGroup':enum('EMPLOYEE','SUPPORT_RECIPIENT'),'totalRows':integer(1,500),'valid':boolean,'previewToken':{'anyOf':[{'type':'string','pattern':'^[a-f0-9]{64}$'},{'type':'null'}]},'rows':arr(obj({'row':integer(1),'displayName':text(120),'mobileMasked':text(11)}),maxItems=500),'errors':arr(ref('OrganizationEnrollmentError'))})
S['OrganizationEnrollmentCommit']=obj({'organizationId':uuid,'createdCount':integer(1,500),'items':arr(ref('OrganizationEnrollmentItem'),maxItems=500)})
paths['/api/v1/organization/{id}/enrollments']={'get':operation('get',obj({'organizationId':uuid,'items':arr(ref('OrganizationEnrollmentItem'),maxItems=10000),'page':integer(1),'pageSize':integer(),'total':integer(),'all':boolean}),'Verified manager of exact organization or ADMIN reviewer; declarations and reviewed membership states, masked identifiers. all=true returns one complete bounded export snapshot, otherwise 20/page.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},page,{'name':'all','in':'query','schema':boolean}])}
enrollment_op=operation('post',{'anyOf':[ref('OrganizationEnrollmentPreview'),ref('OrganizationEnrollmentCommit')]},'Verified manager of exact organization; preview and atomic confirmed commit, one group per import; no identity or credit activation. Commit requires preview token and idempotency key.',obj({'memberGroup':enum('EMPLOYEE','SUPPORT_RECIPIENT'),'displayName':text(120),'reference':text(100),'mobile':text(32),'previewToken':text(64)},('previewToken',)),parameters=[{'name':'id','in':'path','required':True,'schema':uuid},{'name':'operation','in':'path','required':True,'schema':enum('preview','commit')}])
enrollment_op['parameters'][-1]['required']=False
enrollment_op['parameters'][-1]['description']='Required for commit; not used for preview.'
enrollment_op['requestBody']['content']['multipart/form-data']={'schema':obj({'memberGroup':enum('EMPLOYEE','SUPPORT_RECIPIENT'),'file':{'type':'string','format':'binary'},'previewToken':text(64)},('previewToken',))}
paths['/api/v1/organization/{id}/enrollments/{operation}']={'post':enrollment_op}
paths['/api/v1/evidence/{id}']={'get':operation('get',{},'Private evidence download; owner, current SUPPORT or active seller of the referenced incident. no-store, attachment, nosniff, CSP sandbox.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])}
paths['/api/v1/evidence/{id}']['get']['responses']['200']['content']={mime:{'schema':{'type':'string','format':'binary'}} for mime in ('image/png','image/jpeg','image/webp')}
# Resources expose heterogeneous aggregates; summary and audit have distinct envelopes.
S['SellerSettlementCycle']=obj({
 'Id':uuid,'BusinessDate':{'type':'string','format':'date'},'CutoffUtc':utc,'RecordedAtUtc':utc,
 'State':enum('PREPARED_INTERNAL','FINANCE_REVIEW_REQUIRED'),
 'Reason':{'anyOf':[enum('CUTOFF_CHECKPOINT_MISSING','CUTOFF_EVIDENCE_CHANGED_OR_INVALID','FEE_POLICY_UNCONFIGURED'),{'type':'null'}]},
 'CheckpointId':{'anyOf':[uuid,{'type':'null'}]},'Fingerprint':{'anyOf':[{'type':'string','pattern':'^[0-9A-F]{64}$'},{'type':'null'}]},
 'SettlementIds':arr(uuid)
})
S['OperationalSummary']=obj({k:integer() for k in ('orders','cancelled','collected','openIncidents','preparedSettlements','grossRial')})
S['SellerOperationalReport']=obj({
 'orders':integer(),'paid':integer(),'preparing':integer(),'readyForPickup':integer(),
 'collected':integer(),'cancelled':integer(),'grossRial':integer(),
 'openIncidents':integer(),'incidentRefundRial':integer(),
 'preparedSettlements':integer(),'settlementGrossRial':integer(),
 'settlementRefundRial':integer(),'settlementPenaltyRial':integer(),
 'settlementFeeRial':integer(),'settlementNetRial':{'type':'integer','format':'int64'},
 'financeReviewRequired':integer(),'hennaSpecialReviewRequired':integer(),
 'settlementHennaSpecialDifferenceRial':integer(),'hennaSpecialHeldPositiveNetRial':integer(),
 'settlementReadiness':obj({k:integer() for k in ('awaitingIssueWindow','incidentHold','awaitingDailyCycle','feeUnconfigured','awaitingPreparation','deliveryEvidenceMissing','receiptEvidenceMissing')})
}, optional=('settlementReadiness',))
S['AuditPage']=obj({'items':arr(obj({'id':uuid,'actorId':uuid,'commandId':uuid,'resourceId':uuid,'event':text(64),'createdAtUtc':utc})),'page':integer(1)})
S['CommerceIntegrityViolation']=obj({'code':text(80),'resourceKind':text(40),'resourceId':uuid})
S['CommerceIntegrityCounts']=obj({k:integer() for k in ('wallets','credits','programs','orders','incidents','settlements','withdrawals','evidence')})
S['CommerceIntegrity']=obj({
 'healthy':boolean,'checkedAtUtc':utc,'violationCount':integer(),
 'truncated':boolean,'violations':arr(ref('CommerceIntegrityViolation'),maxItems=200),
 'counts':ref('CommerceIntegrityCounts')
})
S['OrganizationDashboard']=obj({
 'organizations':arr(obj({'id':uuid,'name':text(200),'cooperationType':{'anyOf':[enum('COMMERCIAL','SUPPORTIVE','BOTH'),{'type':'null'}]},'employeeCount':integer(),'supportRecipientCount':integer(),'enrollmentPendingCount':integer(),'enrollmentLinkedCount':integer(),'enrollmentRevokedCount':integer(),'managerCount':integer(),'beneficiaryCount':integer(),'programCount':integer()})),
 'programs':arr(obj({'id':uuid,'organizationId':uuid,'name':text(120),'programKind':enum('SUPPORTIVE','WELFARE'),'fundingOrigin':{'anyOf':[enum('HANA','ORGANIZATION'),{'type':'null'}]},'allocationMode':{'anyOf':[enum('HANA_MODEL','ORGANIZATION_DEFINED'),{'type':'null'}]},'fundedRial':integer(),'unallocatedRial':integer(),'usage':{'anyOf':[obj({'allocatedRial':integer(),'availableRial':integer(),'consumedRial':integer(),'chargedRial':integer(),'refundedRial':integer(),'grantCount':integer(),'orderCount':integer(),'months':arr(obj({'year':integer(1300,1500),'month':integer(1,12),'fundedRial':integer(),'allocatedRial':integer(),'chargedRial':integer(),'refundedRial':integer()}))}),{'type':'null'}]},'expiresAtUtc':utc,'categoryCount':integer(1,100)})),
 'unreadNotifications':integer(),'openTickets':integer()
})
paths['/api/v1/commerce/resources/{kind}']={'get':operation('get',{'anyOf':[envelope(n) for n in resource_models.values()]+[ref('OperationalSummary'),ref('AuditPage'),ref('CommerceIntegrity'),envelope('SellerSettlementCycle')]},'Kind-specific scoped aggregates; AUDIT, SUMMARY and INTEGRITY require ADMIN; SETTLEMENT_CYCLE requires FINANCE or ADMIN and is a preparation/audit record, not bank transfer. INTEGRITY checks internal persisted invariants only and is not external bank/logistics reconciliation.',parameters=[{'name':'kind','in':'path','required':True,'schema':enum(*resource_models,'AUDIT','SUMMARY','INTEGRITY','SETTLEMENT_CYCLE')},{'name':'id','in':'query','schema':uuid},page])}
# Reference catalog reads and explicitly manager-gated metadata mutations.
catalog_state=enum('DRAFT','PUBLISHED','DISABLED')
catalog_request_state=enum('PENDING','CORRECTION','APPROVED','REJECTED','CLOSED_UNCLASSIFIED')
nullable=lambda schema:{'anyOf':[schema,{'type':'null'}]}
S['CatalogAdminCategory']=obj({'categoryId':uuid,'name':text(120),'parentId':nullable(uuid),'parentName':nullable(text(120)),'sortOrder':integer(0,10000),'state':catalog_state,'revision':version})
S['CatalogAdminProduct']=obj({'productId':uuid,'name':text(200),'brand':nullable(text(120)),'barcode':nullable(text(64)),'packLabel':nullable(text(80)),'unitName':nullable(text(40)),'quantityScale':nullable(integer(0)),'description':nullable({'type':'string','maxLength':2000}),'kind':enum('GOOD','SERVICE'),'state':catalog_state,'revision':version,'categoryId':uuid,'categoryName':text(120),'primaryMediaAssetId':nullable(uuid)})
S['CatalogAdminMedia']=obj({'assetId':uuid,'reviewStatus':enum('PENDING_REVIEW','APPROVED','REJECTED'),'revision':version,'contentType':enum('image/png','image/jpeg','image/webp'),'lengthBytes':integer(1),'isPrimary':boolean})
S['CatalogAdminRequest']=obj({'requestId':uuid,'version':version,'sellerName':nullable(text(500)),'requestedName':nullable(text(120)),'details':{'type':'string','maxLength':3000},'categoryId':nullable(uuid),'categoryName':nullable(text(120)),'state':catalog_request_state,'requestedAtUtc':utc,'linkedProductId':nullable(uuid),'originalProductId':nullable(uuid),'reviewNote':nullable(text(2000)),'reviewedAtUtc':nullable(utc),'messages':arr(obj({'sequence':integer(1),'sender':enum('BUYER','SUPPORT'),'message':text(3000),'createdAtUtc':nullable(utc)}),maxItems=10)})
catalog_filters=[page,{'name':'search','in':'query','schema':{'type':'string','maxLength':200}},{'name':'state','in':'query','schema':enum('ALL','DRAFT','PUBLISHED','DISABLED')}]
catalog_id={'name':'id','in':'path','required':True,'schema':uuid}
catalog_access='OPERATIONS or ADMIN; reference data only.'
paths['/api/v1/workforce/catalog/products']={'get':operation('get',envelope('CatalogAdminProduct'),catalog_access,parameters=catalog_filters+[{'name':'categoryId','in':'query','schema':uuid}])}
paths['/api/v1/workforce/catalog/categories']={'get':operation('get',envelope('CatalogAdminCategory'),catalog_access,parameters=catalog_filters)}
paths['/api/v1/workforce/catalog/products/{id}/media']={'get':operation('get',obj({**envelope('CatalogAdminMedia')['properties'],'productId':uuid}),catalog_access,parameters=[catalog_id,page])}
paths['/api/v1/workforce/catalog/requests']={'get':operation('get',envelope('CatalogAdminRequest'),catalog_access,parameters=[page,{'name':'state','in':'query','schema':enum('ALL','PENDING','CORRECTION','APPROVED','REJECTED','CLOSED_UNCLASSIFIED')}])}
ev=operation('get',{},'ADMIN or explicit OPERATIONS manager; exact private JPEG evidence only.',parameters=[catalog_id])
ev['responses']['200']['content']={'image/jpeg':{'schema':{'type':'string','format':'binary'}}}
paths['/api/v1/workforce/catalog/requests/{id}/evidence']={'get':ev}
catalog_commands={
 'SAVE_REFERENCE_CATEGORY':(obj({'categoryId':nullable(uuid),'expectedRevision':integer(0),'name':text(120),'parentId':nullable(uuid),'sortOrder':integer(0,10000),'state':catalog_state}),ref('CatalogAdminCategory')),
 'SAVE_REFERENCE_PRODUCT':(obj({'productId':nullable(uuid),'expectedRevision':integer(0),'categoryId':uuid,'name':text(200),'brand':text(120),'barcode':nullable(text(64)),'packLabel':nullable(text(80)),'unitName':nullable(text(40)),'description':nullable(text(2000)),'kind':enum('GOOD','SERVICE'),'state':catalog_state}),ref('CatalogAdminProduct')),
 'SELECT_REFERENCE_PRODUCT_IMAGE':(obj({'productId':uuid,'expectedRevision':version,'expectedPrimaryAssetId':nullable(uuid),'assetId':uuid}),ref('CatalogAdminProduct'))}
for action,(fields,response) in catalog_commands.items():
    paths['/api/v1/workforce/catalog/commands/'+action]={'post':operation('post',response,'ADMIN or explicit OPERATIONS manager; reference metadata only; exact revision and idempotency; no payment or stock mutation.',fields)}
# Approved financial workspace. Read projections never issue bank instructions.
finance_access='FINANCE or ADMIN; read-only actual persisted financial evidence; no external transfer.'
finance_payout_states=enum('AWAITING_VERIFIED_BANK_DESTINATION','AWAITING_BANK_RECONCILIATION','FINANCE_REVIEW_REQUIRED','CONFIRMED_RECONCILED','NO_BANK_TRANSFER_REQUIRED')
finance_case_states=enum('REFUNDED','FINANCE_REVIEW_PENDING','OWNERSHIP_VERIFICATION_PENDING','CANCELLED')
finance_org_states=enum('SUBMITTED','APPROVED_PENDING_FUNDING','FUNDED_RECORDED','REJECTED','ALLOCATED')
finance_amounts={k:integer() for k in ('grossRial','refundRial','penaltyRial','fixedFeeRial','netRial')}
finance_id={'name':'id','in':'path','required':True,'schema':uuid}
finance_reference={'type':'string','pattern':'^[A-F0-9]{8}$'}
S['SponsoredBnplScheduleRow']=obj({'dueAtUtc':utc,'principalRial':integer(),'paidRial':integer(),'remainingRial':integer()})
S['SponsoredBnplRow']=obj({'reservationId':uuid,'reference':text(8),'householdReference':text(8),'providerName':text(240),'reservedAtUtc':utc,'expiresAtUtc':utc,'maximumRial':integer(),'unusedRial':integer(),'consumedRial':integer(),'dueRial':integer(),'paidRial':integer(),'releasedRial':integer(),'overdueRial':integer(),'state':enum('OFFER_CLOSED','PURCHASE_CONFIRMED','RESERVED_ONLY'),'installments':arr(ref('SponsoredBnplScheduleRow'))})
S['SponsoredBnplContractRow']=obj({'contractId':uuid,'providerName':text(240),'version':text(240),'available':{'type':'boolean'}})
S['SponsoredBnplContracts']=obj({'providerAvailable':{'type':'boolean'},'items':arr(ref('SponsoredBnplContractRow'))})
S['SponsoredBnplPage']=obj({'page':integer(1),'pageSize':{'const':20},'providerAvailable':{'type':'boolean'},'items':arr(ref('SponsoredBnplRow'))})
S['FinanceOverview']=obj({'days':enum(1,7,30),'startUtc':utc,'endUtc':utc,'grossRial':integer(),'recordedFeeRial':integer(),'preparedSellerNetRial':integer(-9007199254740991),'hennaSpecialPayableRial':integer(),'hennaSpecialReviewNetRial':integer(-9007199254740991),'refundRial':integer(),'preparedAwaitingBankRial':integer(),'confirmedBankRial':integer(),'bankTransferAvailable':{'const':False},'operatingFeeRial':integer(),'charityRecognizedRial':integer(),'charityCollectedRial':integer(),'charityReservedRial':integer(),'charityAvailableRial':integer()})
S['FinancePayoutItem']=obj({'payoutId':uuid,'sellerName':nullable(text(500)),'businessDate':{'type':'string','format':'date'},'preparedAtUtc':utc,**finance_amounts,'invoiceCount':integer(1),'bankStatus':finance_payout_states,'bankConfirmedAtUtc':nullable(utc)})
S['FinancePayoutLine']=obj({'orderId':uuid,'orderReference':finance_reference,'invoiceNumber':nullable(integer(1)),**finance_amounts,'feeVersion':text(120)})
S['FinanceUnbatchedReview']=obj({'orderId':uuid,'orderReference':finance_reference,'sellerName':nullable(text(500)),'invoiceNumber':nullable(integer(1)),**finance_amounts,'netRial':integer(-9007199254740991,9007199254740991),'state':{'const':'FINANCE_REVIEW_REQUIRED'},'hennaSpecialDifferenceRial':integer(),'reviewReason':enum('NEGATIVE_NET','HENNA_SPECIAL_COMMERCIAL_RECONCILIATION')})
S['FinancePayoutDetail']=obj({'batch':ref('FinancePayoutItem'),**envelope('FinancePayoutLine')['properties']})
S['FinanceCaseRow']=obj({'caseId':uuid,'caseReference':finance_reference,'kind':enum('REFUND','WITHDRAWAL'),'buyerName':nullable(text(500)),'amountRial':integer(1),'state':finance_case_states,'atUtc':utc})
S['FinanceRefundDetail']=obj({'orderId':uuid,'caseReference':finance_reference,'orderReference':finance_reference,'buyerName':nullable(text(500)),'sellerName':nullable(text(500)),'reason':enum('SELLER_CANCELLED','BUYER_CANCELLED','DELIVERY_RESOLUTION','ITEM_REFUND'),'incidentTypes':arr(text(64),maxItems=20),'refundRial':integer(1),'cashRial':integer(),'supportRial':integer(),'welfareRial':integer(),'refundedAtUtc':utc,'couponState':enum('NONE','CONSUMED','RESTORATION_RECORDED'),'settlementState':enum('NOT_PREPARED','REFUND_RECORDED','REVIEW_REQUIRED'),'settlementRefundRial':nullable(integer()),'settlementOtherDeductionsRial':nullable(integer()),'invoiceNumber':nullable(integer(1))})
S['FinanceWithdrawalDetail']=obj({'caseId':uuid,'caseReference':finance_reference,'buyerName':nullable(text(500)),'amountRial':integer(1),'state':enum('FINANCE_REVIEW_PENDING','OWNERSHIP_VERIFICATION_PENDING','CANCELLED'),'requestedAtUtc':utc,'dueAtUtc':utc,'slaEscalated':boolean,'ibanLastFour':nullable({'type':'string','pattern':'^[0-9]{4}$'}),'ownershipVerifiedAtUtc':nullable(utc),'bankConfirmed':{'const':False}})
S['FinanceOrgRow']=obj({'requestId':uuid,'organizationId':uuid,'organizationName':text(200),'kind':enum('PLAN','ALLOCATION'),'name':text(120),'programKind':enum('SUPPORTIVE','WELFARE'),'fundingOrigin':enum('HANA','ORGANIZATION'),'allocationMode':enum('HANA_MODEL','ORGANIZATION_DEFINED'),'amountRial':integer(1),'state':finance_org_states,'version':version,'updatedAtUtc':utc})
S['FinanceOrgDetail']=obj({'summary':ref('FinanceOrgRow'),'durationDays':nullable(integer(1,365)),'categoryNames':arr(text(120),maxItems=100),'expiresAtUtc':nullable(utc),'reviewNote':nullable(text(1000)),'fundingNote':nullable(text(1000)),'fundedRial':nullable(integer()),'unallocatedRial':nullable(integer()),'members':arr(obj({'membershipId':uuid,'displayName':nullable(text(500)),'memberGroup':nullable(enum('EMPLOYEE','SUPPORT_RECIPIENT')),'amountRial':integer(1),'eligible':boolean}),maxItems=500)})
S['FinancePolicy']=obj({'fee':nullable(obj({'version':text(120),'fixedInvoiceFeeRial':integer(),'approvalReference':text(240)})),'issuer':nullable(obj({'legalName':text(240),'stampConfigured':boolean}))})
paths['/api/v1/finance/sponsored-bnpl-contracts']={'get':operation('get',ref('SponsoredBnplContracts'),'ADMIN; scoped verified contract readiness without agreement references or secrets.')}
paths['/api/v1/finance/sponsored-bnpl']={'get':operation('get',ref('SponsoredBnplPage'),finance_access+' Hena charity sponsored BNPL reservations and verified obligations; no live provider.',parameters=[page])}
paths['/api/v1/finance/henna-special-offer-plans']={'get':operation('get',obj({'items':arr(ref('HennaSpecialOfferPlan'),maxItems=20),'page':integer(1,10000),'pageSize':{'const':20},'operationallyAvailable':boolean}),finance_access+' Commercial special offers for all buyers, independent of charity.',parameters=[page]) ,**paths.get('/api/v1/finance/henna-special-offer-plans',{})}
paths['/api/v1/finance/henna-special-offer-candidates']={'get':operation('get',obj({'items':arr(ref('HennaSpecialOfferCandidate'),maxItems=20),'page':integer(1,10000),'pageSize':{'const':20}}),finance_access+' Exact current seller offers.',parameters=[page,{'name':'search','in':'query','schema':{'type':'string','maxLength':80}}])}
paths['/api/v1/finance/overview']={'get':operation('get',ref('FinanceOverview'),finance_access+' Tehran reporting range; invoice gross, recorded fees, refunds and prepared/confirmed amounts use their own actual timestamps.',parameters=[{'name':'days','in':'query','schema':enum(1,7,30)}])}
paths['/api/v1/finance/payout-directory']={'get':operation('get',envelope('FinancePayoutItem'),finance_access,parameters=[page,{'name':'sellerSearch','in':'query','schema':{'type':'string','maxLength':200}},{'name':'businessDate','in':'query','schema':{'type':'string'}},{'name':'state','in':'query','schema':enum('ALL',*finance_payout_states['enum'])}])}
paths['/api/v1/finance/payout-directory/{id}']={'get':operation('get',ref('FinancePayoutDetail'),finance_access+' Exact batch and original invoice line.',parameters=[finance_id,page])}
paths['/api/v1/finance/unbatched-review']={'get':operation('get',envelope('FinanceUnbatchedReview'),finance_access+' Negative and Hena commercial review settlements remain separate and are never offset against another batch.',parameters=[page])}
paths['/api/v1/finance/cases']={'get':operation('get',envelope('FinanceCaseRow'),finance_access,parameters=[page,{'name':'search','in':'query','schema':{'type':'string','maxLength':36}},{'name':'kind','in':'query','schema':enum('ALL','REFUND','WITHDRAWAL')},{'name':'state','in':'query','schema':enum('ALL',*finance_case_states['enum'])}])}
paths['/api/v1/finance/cases/{id}/refund']={'get':operation('get',ref('FinanceRefundDetail'),finance_access+' Exact recorded order-fund reversal, coupon receipt and settlement effect.',parameters=[finance_id])}
paths['/api/v1/finance/cases/{id}/withdrawal']={'get':operation('get',ref('FinanceWithdrawalDetail'),finance_access+' No full bank account or unverified payout.',parameters=[finance_id])}
paths['/api/v1/finance/organization-directory']={'get':operation('get',envelope('FinanceOrgRow'),finance_access,parameters=[page,{'name':'organizationSearch','in':'query','schema':{'type':'string','maxLength':200}},{'name':'kind','in':'query','schema':enum('ALL','PLAN','ALLOCATION')},{'name':'state','in':'query','schema':enum('ALL',*finance_org_states['enum'])}])}
paths['/api/v1/finance/organization-directory/{id}']={'get':operation('get',ref('FinanceOrgDetail'),finance_access+' Current authorized plan and exact roster review, never raw national ID.',parameters=[finance_id])}
paths['/api/v1/finance/mono-partnership']={'get':operation('get',ref('MonoPartnershipRead'),'ADMIN or FINANCE; prepared Mono settlement intent only, no actual bank transfer or inferred fee.',parameters=[page])}
paths.setdefault('/api/v1/seller/bnpl-contracts',{})['get']=operation('get',ref('BnplContractsRead'),'Active seller; own provider contract acceptance and verified assessed fee evidence; no provider activation.',parameters=[page])
paths['/api/v1/finance/bnpl-contracts']={'get':operation('get',ref('BnplContractsRead'),'ADMIN or FINANCE; provider policy and assessed fees, not bank settlement.',parameters=[page])}
paths['/api/v1/finance/policy']={'get':operation('get',ref('FinancePolicy'),'ADMIN; current fee and actual server issuer readiness, not a taxpayer-system registration.')}
# Scoped support administration; route provenance does not change idempotency.
for route,description in (('/api/v1/me/tickets','Buyer-origin ticket with exact linked order ownership.'),('/api/v1/seller/tickets','Seller-origin ticket, assigned and activated seller only; no buyer order link.')):
    paths.setdefault(route,{})['post']=operation('post',ref('SupportTicket'),description+' Same OPEN_TICKET receipt across legacy route replay.',ref('OPEN_TICKETInput'))
ticket_origins=enum('BUYER','SELLER','ORGANIZATION','UNKNOWN')
ticket_queue_states=enum('NEW','IN_PROGRESS','WAITING','RESOLVED')
incident_types=enum('DAMAGED_ITEM','MISSING_ITEM','EXPIRED_ITEM','COUNTERFEIT_ITEM')
incident_states=enum('UNDER_REVIEW','REJECTED','AWAITING_REPLACEMENT','AWAITING_RETURN','RESOLVED','COLLECTED','CUSTOMER_UNAVAILABLE_VERIFIED')
short_ref={'type':'string','pattern':'^[A-F0-9]{8}$'}
S['AdminSupportTicket']=obj({'ticketId':uuid,'ticketReference':short_ref,'origin':ticket_origins,'organizationId':nullable(uuid),'userName':nullable(text(500)),'subject':text(120),'state':ticket_queue_states,'createdAtUtc':utc,'lastReplyAtUtc':nullable(utc),'orderId':nullable(uuid),'orderReference':nullable(short_ref),'messageCount':integer(1,2147483647),'catalogRequest':boolean})
S['AdminSupportIncident']=obj({'incidentId':uuid,'orderId':uuid,'orderReference':short_ref,'sellerName':nullable(text(500)),'type':incident_types,'state':incident_states,'productName':nullable(text(500)),'quantity':integer(1),'relatedRial':integer(1),'refundRial':integer(),'reportedAtUtc':utc,'returnDueAtUtc':nullable(utc),'firstContactAtUtc':nullable(utc),'doorVisitAtUtc':nullable(utc),'collectedAtUtc':nullable(utc),'replacementOfferedAtUtc':nullable(utc),'replacementConfirmedAtUtc':nullable(utc),'penaltyApplied':boolean,'evidenceId':nullable(uuid)})
support_ref={'name':'search','in':'query','schema':{'type':'string','maxLength':36}}
paths['/api/v1/support/directory/tickets']={'get':operation('get',obj({**envelope('AdminSupportTicket')['properties'],'summary':obj({'new':integer(),'inProgress':integer(),'waiting':integer(),'resolved':integer()})}),'SUPPORT or ADMIN; real personal and organization tickets, unknown legacy source remains unknown, no fabricated reply time.',parameters=[page,support_ref,{'name':'origin','in':'query','schema':enum('ALL',*ticket_origins['enum'])},{'name':'subject','in':'query','schema':{'type':'string','maxLength':120}},{'name':'state','in':'query','schema':enum('ALL',*ticket_queue_states['enum'])}])}
paths['/api/v1/support/directory/incidents']={'get':operation('get',envelope('AdminSupportIncident'),'SUPPORT or ADMIN; exact order and item linkage, actual return deadlines and related amount.',parameters=[page,support_ref,{'name':'type','in':'query','schema':enum('ALL',*incident_types['enum'])},{'name':'state','in':'query','schema':enum('ALL',*incident_states['enum'])},{'name':'returnsOnly','in':'query','schema':boolean}])}
paths['/api/v1/support/directory/orders']={'get':operation('get',envelope('AdminOrderDirectoryItem'),'SUPPORT or ADMIN; reference prefix of at least four hexadecimal characters, ambiguous matches are not auto-selected, no addresses or live position.',parameters=[page,support_ref])}
S['AdminCreditProgram']=obj({'programId':uuid,'name':text(120),'organizationName':nullable(text(200)),'fundingOrigin':enum('HANA','ORGANIZATION','UNKNOWN'),'programKind':enum('SUPPORTIVE','WELFARE','UNKNOWN'),'allocationMode':nullable(enum('HANA_MODEL','ORGANIZATION_DEFINED')),'unallocatedRial':integer(),'fundedRial':integer(1),'expiresAtUtc':utc,'state':enum('PREVIEW','FINANCE','CLOSED','REVIEW')})
S['AdminCreditCandidate']=obj({'membershipId':uuid,'householdKey':nullable(uuid),'householdReference':short_ref,'organizationName':text(200),'state':enum('IDENTITY_INCOMPLETE','EVIDENCE_INCOMPLETE','DOCUMENTED_RESEARCH','ALREADY_ALLOCATED'),'assessmentId':nullable(uuid),'assessedAtUtc':nullable(utc),'monthlyReady':boolean},('monthlyReady',))
S['AdminCreditPreview']=obj({'programId':uuid,'poolRial':integer(1),'allocatedRial':integer(),'unallocatedRial':integer(),'formulaVersion':text(120),'items':arr(obj({'membershipId':uuid,'householdReference':short_ref,'organizationName':text(200),'assessmentId':uuid,'amountRial':integer(),'state':{'const':'RESEARCH_ONLY'}}),maxItems=20),'active':{'const':False}})
paths['/api/v1/workforce/credit/programs']={'get':operation('get',envelope('AdminCreditProgram'),'ADMIN; funded program list and allocation-policy classification, no grants.',parameters=[page,{'name':'origin','in':'query','schema':enum('ALL','HANA','ORGANIZATION','UNKNOWN')},{'name':'kind','in':'query','schema':enum('ALL','SUPPORTIVE','WELFARE')},{'name':'state','in':'query','schema':enum('ALL','PREVIEW','FINANCE','CLOSED','REVIEW')}])}
paths['/api/v1/workforce/credit/candidates']={'get':operation('get',envelope('AdminCreditCandidate'),'ADMIN; actual current support recipients, verified mobile and linked pseudonymous household, no national ID. Research evidence is not allocation authorization.',parameters=[page,{'name':'programId','in':'query','schema':uuid}])}
paths['/api/v1/workforce/credit/preview']={'get':operation('get',ref('AdminCreditPreview'),'ADMIN; baseline-only read-only simulation of explicit documented organization research, not a decision or actual grant.',parameters=[{'name':'programId','in':'query','required':True,'schema':uuid},{'name':'poolRial','in':'query','required':True,'schema':integer(1)},{'name':'memberships','in':'query','required':True,'schema':{'type':'string','maxLength':739}}])}
S['AdminContentRow']=obj({'contentId':uuid,'slug':{'type':'string','maxLength':100,'pattern':'^[a-z0-9]+(?:-[a-z0-9]+)*$'},'title':text(200),'text':text(10000),'published':boolean,'version':version,'liveVersion':nullable(version)})
S['AdminAuditRow']=obj({'eventId':uuid,'atUtc':utc,'actorName':nullable(text(500)),'role':enum('ADMIN','SUPPORT','OPERATIONS','FINANCE','UNKNOWN'),'action':text(80),'result':{'const':'RECORDED'}})
paths['/api/v1/workforce/settings/issuer']={'get':operation('get',ref('AdminIssuerSettings'),'ADMIN; current configured issuer details, no reusable stamp bytes or tax-registration claim.')}
paths['/api/v1/workforce/settings/audit']={'get':operation('get',obj({**envelope('AdminAuditRow')['properties'],'learningAuditAvailable':boolean}),'ADMIN; committed staff action metadata from commerce, seller, catalog and configured learning stores; historical role unknown unless recorded.',parameters=[page,{'name':'days','in':'query','schema':enum(1,7,30)},{'name':'search','in':'query','schema':{'type':'string','maxLength':200}},{'name':'role','in':'query','schema':enum('ALL','ADMIN','SUPPORT','OPERATIONS','FINANCE','UNKNOWN')},{'name':'action','in':'query','schema':text(80)}])}
paths['/api/v1/workforce/content']={'get':operation('get',envelope('AdminContentRow'),'ADMIN; actual content list with current draft and preserved last live version.',parameters=[page,{'name':'search','in':'query','schema':{'type':'string','maxLength':200}},{'name':'state','in':'query','schema':enum('ALL','DRAFT','PUBLISHED')}])}
S['MonthlySupportSnapshot']=obj({'year':integer(1300,1500),'month':integer(1,12),'digest':text(64),'total':integer(0,10000),'ready':integer(0,10000),'confirmed':boolean,'confirmedAtUtc':monthly_optional(utc),'confirmedByName':monthly_optional(text(120)),'rows':arr(obj({'membershipId':uuid,'name':monthly_optional(text(120)),'version':integer(0,2147483647),'ready':boolean,'provinceId':monthly_optional(uuid),'cityId':monthly_optional(uuid),'scores':monthly_optional(monthly_scores),'indicators':monthly_optional(monthly_indicators),'evidenceReference':monthly_optional(text(240))}),maxItems=10000)})
paths['/api/v1/organization/{id}/monthly-support']={'get':operation('get',{'anyOf':[ref('MonthlySupportSnapshot'),obj({'year':integer(1300,1500),'month':integer(1,12),'total':integer(0,10000),'ready':integer(0,10000),'confirmed':boolean})]},'Verified exact supportive organization manager; current Persian month roster and attestation status.',parameters=[{'name':'id','in':'path','required':True,'schema':uuid},{'name':'summary','in':'query','schema':boolean}])}
monthly_import=operation('post',obj({'year':integer(1300,1500),'month':integer(1,12),'count':integer(1,100),'rows':arr(monthly_row,maxItems=100)}),'Exact supportive organization manager; bounded XLSX or CSV preview, no mutation.',{},parameters=[{'name':'id','in':'path','required':True,'schema':uuid}])
monthly_import['parameters']=[p for p in monthly_import['parameters'] if p['name']!='Idempotency-Key']
monthly_import['requestBody']['content']={'multipart/form-data':{'schema':obj({'file':{'type':'string','format':'binary'}})}}
paths['/api/v1/organization/{id}/monthly-support/import']={'post':monthly_import}
spec={'openapi':'3.1.0','info':{'title':'Henna internal pilot commerce API','version':'2026-10-04','description':'Backend contract only; SMS, PSP and external delivery dispatch are not configured. Seller Mono packaging profiles are metadata only and do not create delivery requests. Command and stored resource records retain PascalCase; public typed records use camelCase. Runtime OpenAPI can remain generic for JsonElement endpoints.'},'paths':paths,'components':{'securitySchemes':{'session':{'type':'http','scheme':'bearer','description':'Current server-backed opaque session; not a user-provided account ID.'}},'schemas':S}}
output=json.dumps(spec,ensure_ascii=False,indent=2)+'\n'
target=ROOT/'docs/api/HANA-COMMERCE-OPENAPI.json'
if '--check' in sys.argv:
    actual=json.loads(target.read_text())
    if actual != spec:
        def differences(left, right, path='root'):
            if type(left) is not type(right):
                yield (path, left, right)
            elif isinstance(left, dict):
                for key in sorted(set(left) | set(right)):
                    if key not in left:
                        yield (path+'.'+key, '<missing>', right[key])
                    elif key not in right:
                        yield (path+'.'+key, left[key], '<missing>')
                    else:
                        yield from differences(left[key], right[key], path+'.'+key)
            elif isinstance(left, list):
                if len(left) != len(right):
                    yield (path+'.length', len(left), len(right))
                for index, (left_item, right_item) in enumerate(zip(left, right)):
                    yield from differences(left_item, right_item, path+'['+str(index)+']')
            elif left != right:
                yield (path, left, right)
        for mismatch in list(differences(actual, spec))[:30]:
            print('OpenAPI mismatch:', mismatch)
        raise AssertionError('Commerce OpenAPI is stale; run tools/contracts/commerce_openapi.py')
    print(f'Commerce contract matches {len(commands)} shipping commands and {len(paths)} routes.')
else:
    target.write_text(output)
