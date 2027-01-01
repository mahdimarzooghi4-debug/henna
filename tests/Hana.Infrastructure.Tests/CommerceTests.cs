using System.Security.Cryptography;
using System.Text.Json;
using Hana.Application.Time;
using Hana.Domain.Credit;
using Hana.Infrastructure.Catalog;
using Hana.Infrastructure.Commerce;
using Hana.Infrastructure.CreditLearning;
using Hana.Infrastructure.Geography;
using Hana.Infrastructure.Identity;
using Hana.Infrastructure.External;
using Microsoft.Extensions.Options;
using Hana.Infrastructure.Seller;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Xunit;
using Npgsql;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
namespace Hana.Infrastructure.Tests;
public sealed class CommerceTests
{
 [Fact] public void MonoPartnershipRevenueAndTransportSharesReconcileInRial(){
  var a=MonoPartnershipAmounts.Calculate(500000,100);
  Assert.Equal(250000L,a.BuyerRial);Assert.Equal(250000L,a.SellerRial);Assert.Equal(5000L,a.HanaRevenueRial);Assert.Equal(495000L,a.MonoPayableRial);
  Assert.Equal(2500L,MonoPartnershipAmounts.Calculate(500000,50).HanaRevenueRial);
  Assert.Equal(10000L,MonoPartnershipAmounts.Calculate(500000,200).HanaRevenueRial);
  var odd=MonoPartnershipAmounts.Calculate(101,100);Assert.Equal(50L,odd.BuyerRial);Assert.Equal(51L,odd.SellerRial);Assert.Equal(1L,odd.HanaRevenueRial);Assert.Equal(100L,odd.MonoPayableRial);
  var largest=MonoPartnershipAmounts.Calculate(long.MaxValue,10000);Assert.Equal(long.MaxValue,largest.HanaRevenueRial);Assert.Equal(0L,largest.MonoPayableRial);
  Assert.Throws<ArgumentException>(()=>MonoPartnershipAmounts.Calculate(0,100));Assert.Throws<ArgumentException>(()=>MonoPartnershipAmounts.Calculate(1,-1));
 }
 [Fact] public async Task MonoIntentRequiresExactFrozenFareDeliveryAndFundsAndNeverPaysBank(){
 var connection=Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");if(string.IsNullOrWhiteSpace(connection))return;
 var database="mono_finance_test_"+Guid.NewGuid().ToString("N");
 await using(var c=new NpgsqlConnection(connection)){await c.OpenAsync();await using var sql=new NpgsqlCommand("CREATE DATABASE "+database,c);await sql.ExecuteNonQueryAsync();}
 connection=new NpgsqlConnectionStringBuilder(connection){Database=database}.ConnectionString;
 await using var db=Context(connection);await db.Database.MigrateAsync();
 await using var identity=new HanaIdentityDbContext(new DbContextOptionsBuilder<HanaIdentityDbContext>().UseNpgsql(connection).Options);
 await using var catalog=new HanaCatalogDbContext(new DbContextOptionsBuilder<HanaCatalogDbContext>().UseNpgsql(connection).Options);
 await using var sellers=new HanaSellerDbContext(new DbContextOptionsBuilder<HanaSellerDbContext>().UseNpgsql(connection).Options);
 await using var geo=new HanaGeographyDbContext(new DbContextOptionsBuilder<HanaGeographyDbContext>().UseNpgsql(connection).Options);
 await identity.Database.MigrateAsync();
 var clock=new Clock{UtcNow=DateTimeOffset.UtcNow};var admin=Guid.NewGuid();var buyer=Guid.NewGuid();var seller=Guid.NewGuid();
 identity.Accounts.Add(new(){Id=admin,NormalizedPhone="09123456789",CreatedAtUtc=clock.UtcNow,PhoneVerifiedAtUtc=clock.UtcNow});identity.RoleAssignments.Add(new(){AccountId=admin,Role=HanaRoles.Admin,GrantedAtUtc=clock.UtcNow});await identity.SaveChangesAsync();
 var service=new CommerceService(db,catalog,sellers,geo,identity,new RoleAuthorizationService(identity,new AuthSessionService(identity,clock)),clock,new BaselineAllocationRuntimeProfileProvider());
 await service.ExecuteAsync(admin,Guid.NewGuid(),"SET_MONO_PARTNERSHIP_POLICY",JsonSerializer.SerializeToElement(new{expectedVersion=0,rateBasisPoints=100,approvalReference="CI contract"}));
 clock.UtcNow=clock.UtcNow.AddMinutes(1);var accepted=clock.UtcNow;var address=new BuyerAddress(Guid.NewGuid(),buyer,Guid.NewGuid(),"CI",35m,51m);
 var quote=new Quote(Guid.NewGuid(),buyer,seller,address.Id,"PERSONAL","DELIVERY",new(),new(),1000000,accepted.AddMinutes(5),true,address);
 var deliveryAt=accepted.AddMinutes(3);var order=new Order(Guid.NewGuid(),buyer,seller,"PERSONAL","DELIVERY",address,new(),1000000,1000000,0,null,"COLLECTED","NONE",1,accepted,deliveryAt,accepted.AddMinutes(1));
 clock.UtcNow=deliveryAt.AddMinutes(1);
 void Seed(Guid id,Guid owner,string kind,object value)=>db.Documents.Add(new(){Id=id,OwnerId=owner,Kind=kind,Body=JsonSerializer.Serialize(value),Revision=1});
 Seed(quote.Id,buyer,"QUOTE",quote);Seed(order.Id,buyer,"ORDER",order);await db.SaveChangesAsync();
 await Assert.ThrowsAsync<CommerceConflict>(()=>service.PrepareMonoPartnershipIntentAsync(order.Id,default));
 const string request="drq_2e23456789abcdef0123456789abcdef",mission="mis_2e23456789abcdef0123456789abcdef";
 Seed(Guid.NewGuid(),order.Id,"MONO_FARE_EVIDENCE",new MonoFareEvidence(order.Id,quote.Id,seller,buyer,request,500000,1,100,accepted));
 Seed(Guid.NewGuid(),order.Id,"MONO_DELIVERY_EVIDENCE",new MonoDeliveryEvidence(order.Id,request,mission,"CI delivered",deliveryAt));
 await db.SaveChangesAsync();await Assert.ThrowsAsync<CommerceConflict>(()=>service.PrepareMonoPartnershipIntentAsync(order.Id,default));
 Seed(Guid.NewGuid(),order.Id,"MONO_FUNDING_EVIDENCE",new MonoFundingEvidence(order.Id,request,250000,250000,accepted));
 db.MonoDeliveryCorrelations.Add(new(){OrderId=order.Id,IdempotencyKey=MonoDeliveryCorrelationStore.CreateIdempotencyKey(order.Id),State=MonoDeliveryCorrelationStates.MissionLinked,DeliveryRequestId=request,MissionId=mission,RequestFingerprint=new string('a',64),PreparedAtUtc=accepted,UpdatedAtUtc=deliveryAt,Revision=3});await db.SaveChangesAsync();
 await service.ExecuteAsync(admin,Guid.NewGuid(),"SET_MONO_PARTNERSHIP_POLICY",JsonSerializer.SerializeToElement(new{expectedVersion=1,rateBasisPoints=200,approvalReference="CI changed contract"}));
 var intent=await service.PrepareMonoPartnershipIntentAsync(order.Id,default);Assert.Equal(1,intent.PolicyVersion);Assert.Equal(5000L,intent.Amounts.HanaRevenueRial);Assert.Equal(495000L,intent.Amounts.MonoPayableRial);
 Assert.Equal(intent,await service.PrepareMonoPartnershipIntentAsync(order.Id,default));
 Assert.Single(await db.Documents.AsNoTracking().Where(x=>x.Kind=="MONO_PARTNERSHIP_INTENT").ToListAsync());Assert.False(await db.Journal.AnyAsync(x=>x.Event=="MONEY_TRANSFER"));
 var report=JsonSerializer.SerializeToElement(await service.FinanceMonoPartnershipAsync(admin,1,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));var row=Assert.Single(report.GetProperty("items").EnumerateArray());Assert.Equal(JsonValueKind.Null,row.GetProperty("bankFeeRial").ValueKind);
 var persisted=await db.Documents.SingleAsync(x=>x.Id==order.Id);persisted.Body=JsonSerializer.Serialize(order with{RefundState="REFUNDED"});persisted.Revision++;await db.SaveChangesAsync();
 await Assert.ThrowsAsync<CommerceConflict>(()=>service.PrepareMonoPartnershipIntentAsync(order.Id,default));
 var after=JsonSerializer.SerializeToElement(await service.FinanceMonoPartnershipAsync(admin,1,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));Assert.Equal("FINANCE_REVIEW_REQUIRED",after.GetProperty("items")[0].GetProperty("bankState").GetString());
 }
 [Fact] public void BnplSellerCommissionUsesOnlyExternalPrincipalAndKeepsAllFeesSeparate(){
  var fee=BnplSellerFeeAmounts.Calculate(30000000,1100);
  Assert.Equal(3300000L,fee.CommissionRial);
  Assert.Equal(26350000L,BnplSellerFeeAmounts.SellerNet(30000000,0,0,100000,250000,fee.CommissionRial));
  Assert.Equal(0L,BnplSellerFeeAmounts.Calculate(0,1100).CommissionRial);
  Assert.Equal(11000L,BnplSellerFeeAmounts.Calculate(100000,1100).CommissionRial);
  Assert.Equal(1L,BnplSellerFeeAmounts.Calculate(101,100).CommissionRial);
  Assert.Throws<ArgumentException>(()=>BnplSellerFeeAmounts.Calculate(-1,1100));
 }
 [Fact] public async Task BnplExternalFeeRequiresSellerContractAndExactProviderEvidence(){
 var connection=Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");if(string.IsNullOrWhiteSpace(connection))return;
 var database="bnpl_fee_test_"+Guid.NewGuid().ToString("N");
 await using(var c=new NpgsqlConnection(connection)){await c.OpenAsync();await using var sql=new NpgsqlCommand("CREATE DATABASE "+database,c);await sql.ExecuteNonQueryAsync();}
 connection=new NpgsqlConnectionStringBuilder(connection){Database=database}.ConnectionString;
 await using var db=Context(connection);await db.Database.MigrateAsync();
 await using var identity=new HanaIdentityDbContext(new DbContextOptionsBuilder<HanaIdentityDbContext>().UseNpgsql(connection).Options);
 await using var catalog=new HanaCatalogDbContext(new DbContextOptionsBuilder<HanaCatalogDbContext>().UseNpgsql(connection).Options);
 await using var sellers=new HanaSellerDbContext(new DbContextOptionsBuilder<HanaSellerDbContext>().UseNpgsql(connection).Options);
 await using var geo=new HanaGeographyDbContext(new DbContextOptionsBuilder<HanaGeographyDbContext>().UseNpgsql(connection).Options);
 await identity.Database.MigrateAsync();await sellers.Database.MigrateAsync();
 var clock=new Clock{UtcNow=DateTimeOffset.UtcNow};var admin=Guid.NewGuid();var seller=Guid.NewGuid();var other=Guid.NewGuid();var buyer=Guid.NewGuid();
 foreach(var (account,phone) in new[]{(admin,"09123456789"),(seller,"09123456780"),(other,"09123456781"),(buyer,"09123456782")})
  identity.Accounts.Add(new(){Id=account,NormalizedPhone=phone,CreatedAtUtc=clock.UtcNow,PhoneVerifiedAtUtc=clock.UtcNow});
 identity.RoleAssignments.Add(new(){AccountId=admin,Role=HanaRoles.Admin,GrantedAtUtc=clock.UtcNow});foreach(var account in new[]{seller,other})identity.RoleAssignments.Add(new(){AccountId=account,Role=HanaRoles.Seller,GrantedAtUtc=clock.UtcNow});await identity.SaveChangesAsync();
 foreach(var account in new[]{seller,other}){sellers.RegistrationDrafts.Add(new(){AccountId=account,StoreName="CI",OwnerName="CI",Phone=identity.Accounts.Local.Single(a=>a.Id==account).NormalizedPhone,City="CI",Address="CI",PostalCode="1234567890",UpdatedAtUtc=clock.UtcNow});sellers.SellerActivations.Add(new(){Id=Guid.NewGuid(),ApplicationAccountId=account,ActivatedByAccountId=admin,ActivationKey=Guid.NewGuid(),ExpectedRevision=1,CreatedAtUtc=clock.UtcNow});}await sellers.SaveChangesAsync();
 var service=new CommerceService(db,catalog,sellers,geo,identity,new RoleAuthorizationService(identity,new AuthSessionService(identity,clock)),clock,new BaselineAllocationRuntimeProfileProvider());
 Task<JsonElement> Command(Guid actor,string action,object input,Guid? key=null)=>service.ExecuteAsync(actor,key??Guid.NewGuid(),action,JsonSerializer.SerializeToElement(input));
 var config=new{providerCode="ci-provider",providerName="CI provider",expectedVersion=0,rateBasisPoints=1100,approvalReference="CI contract"};
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(seller,"SET_BNPL_SELLER_POLICY",config));
 var p=await Command(admin,"SET_BNPL_SELLER_POLICY",config);var policyId=p.GetProperty("policyId").GetGuid();
 var accept=new{policyId,expectedVersion=1,accepted=true};await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(buyer,"ACCEPT_BNPL_SELLER_POLICY",accept));
 var key=Guid.NewGuid();var accepted=await Command(seller,"ACCEPT_BNPL_SELLER_POLICY",accept,key);Assert.True(JsonElement.DeepEquals(accepted,await Command(seller,"ACCEPT_BNPL_SELLER_POLICY",accept,key)));
 clock.UtcNow=clock.UtcNow.AddMinutes(1);var created=clock.UtcNow;
 var address=new BuyerAddress(Guid.NewGuid(),buyer,Guid.NewGuid(),"CI",35m,51m);var quote=new Quote(Guid.NewGuid(),buyer,seller,address.Id,"PERSONAL","PICKUP",new(),new(),40000000,created.AddMinutes(5),true,address);
 var order=new Order(Guid.NewGuid(),buyer,seller,"PERSONAL","PICKUP",address,new(),40000000,1000000,9000000,Guid.NewGuid(),"COLLECTED","NONE",1,created,created.AddMinutes(2),null);
 clock.UtcNow=created.AddMinutes(3);
 void Seed(Guid id,Guid owner,string kind,object value)=>db.Documents.Add(new(){Id=id,OwnerId=owner,Kind=kind,Body=JsonSerializer.Serialize(value),Revision=1});
 Seed(quote.Id,buyer,"QUOTE",quote);Seed(order.Id,buyer,"ORDER",order);await db.SaveChangesAsync();
 await Assert.ThrowsAsync<CommerceConflict>(()=>service.AssessBnplSellerFeeAsync(order.Id,default));
 var proof=new BnplPaymentEvidence(Guid.NewGuid(),order.Id,quote.Id,seller,buyer,policyId,"ci-provider","CI_PAYMENT",30000000,3300000,clock.UtcNow);Seed(proof.Id,order.Id,"BNPL_PAYMENT_EVIDENCE",proof);await db.SaveChangesAsync();
 await Command(admin,"SET_BNPL_SELLER_POLICY",new{providerCode="ci-provider",providerName="CI provider",expectedVersion=1,rateBasisPoints=1200,approvalReference="CI amended"});
 var fee=await service.AssessBnplSellerFeeAsync(order.Id,default);Assert.Equal(3300000L,fee.CommissionRial);Assert.Equal(1,fee.PolicyVersion);Assert.Equal(fee,await service.AssessBnplSellerFeeAsync(order.Id,default));
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(other,"ACCEPT_BNPL_SELLER_POLICY",accept));
 var report=JsonSerializer.SerializeToElement(await service.SellerBnplContractsAsync(seller,1,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));Assert.Single(report.GetProperty("items").EnumerateArray());Assert.False(report.GetProperty("policies")[0].GetProperty("accepted").GetBoolean());
 var foreign=JsonSerializer.SerializeToElement(await service.SellerBnplContractsAsync(other,1,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));Assert.Empty(foreign.GetProperty("items").EnumerateArray());
 clock.UtcNow=clock.UtcNow.AddMinutes(1);var refund=new BnplRefundEvidence(Guid.NewGuid(),order.Id,proof.Id,"CI_REFUND",10000000,1100000,clock.UtcNow);Seed(refund.Id,order.Id,"BNPL_REFUND_EVIDENCE",refund);await db.SaveChangesAsync();
 var reversal=await service.RecordBnplFeeReversalAsync(order.Id,refund.Id,default);Assert.Equal(1100000L,reversal.ReturnedCommissionRial);Assert.Equal(reversal,await service.RecordBnplFeeReversalAsync(order.Id,refund.Id,default));
 var final=JsonSerializer.SerializeToElement(await service.FinanceBnplContractsAsync(admin,1,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));Assert.Equal(2200000L,final.GetProperty("items")[0].GetProperty("netCommissionRial").GetInt64());Assert.False(final.GetProperty("providerAvailable").GetBoolean());
 clock.UtcNow=clock.UtcNow.AddDays(2);await Command(admin,"SET_FEE_POLICY",new{version="CI-FEE",fixedInvoiceFeeRial=100000,approvalReference="CI"});
 await Command(admin,"BUILD_SETTLEMENTS",new{});Assert.False(await db.Documents.AnyAsync(d=>d.Kind=="SETTLEMENT"));
 Assert.False(await db.Journal.AnyAsync(j=>j.Event=="MONEY_TRANSFER"));Assert.Single(await db.Documents.AsNoTracking().Where(d=>d.Kind=="BNPL_FEE_REVERSAL").ToListAsync());
 }
 [Fact] public void PhysicalRadiusRejectsUnknownAndOutsideWithoutRounding() {
  Assert.Null(BuyerNearbyStores.DistanceMeters(35m,51m,null,51m));
  Assert.Null(BuyerNearbyStores.DistanceMeters(35m,51m,35m,null));
  Assert.Null(BuyerNearbyStores.DistanceMeters(35m,51m,91m,51m));
  Assert.NotNull(BuyerNearbyStores.DistanceMeters(35m,51m,35.04496m,51m));
  Assert.Null(BuyerNearbyStores.DistanceMeters(35m,51m,35.04497m,51m));
  Assert.Equal(0d,BuyerNearbyStores.DistanceMeters(35m,51m,35m,51m));
 }
 [Fact] public void OrderedPaymentPlanUsesExactRialAndNeverOverAllocates() {
  var plan=BuyerPaymentPlan.Calculate(5000000,200000,1000000,500000,800000,2000000);
  Assert.Equal(500000L,plan.GatewayRial);
  Assert.Equal(plan.TotalRial,plan.DiscountRial+plan.KalabargRial+plan.SupportRial+plan.WalletRial+plan.BnplRial+plan.GatewayRial);
  Assert.Equal(0L,BuyerPaymentPlan.Calculate(long.MaxValue,0,0,long.MaxValue,0,0).GatewayRial);
  Assert.Throws<CommerceConflict>(()=>BuyerPaymentPlan.Calculate(100,50,51,0,0,0));
  Assert.Throws<CommerceConflict>(()=>BuyerPaymentPlan.Calculate(100,0,0,0,-1,0));
  Assert.Throws<CommerceConflict>(()=>BuyerPaymentPlan.Calculate(100,0,0,0,10,91));
 }
 [Fact] public void CouponAllocationIsStableExactAndCannotRefundDiscountAsCash() {
  var a=Guid.Parse("00000000-0000-0000-0000-000000000001");
  var b=Guid.Parse("00000000-0000-0000-0000-000000000002");
  var c=Guid.Parse("00000000-0000-0000-0000-000000000003");
  var lines=new BuyerCouponAllocation.EligibleLine[]{new(b,10,true),new(c,100,false),new(a,10,true)};
  var allocated=BuyerCouponAllocation.Allocate(lines,3);
  Assert.Equal(3L,allocated.Sum(l=>l.DiscountRial));
  Assert.Equal(2L,allocated.Single(l=>l.Id==a).DiscountRial);
  Assert.Equal(1L,allocated.Single(l=>l.Id==b).DiscountRial);
  Assert.Equal(0L,allocated.Single(l=>l.Id==c).DiscountRial);
  Assert.Equal(allocated.OrderBy(l=>l.Id).ToArray(),BuyerCouponAllocation.Allocate(lines.Reverse().ToArray(),3).OrderBy(l=>l.Id).ToArray());
  Assert.Throws<CommerceConflict>(()=>BuyerCouponAllocation.Allocate(lines,21));
  Assert.Throws<CommerceConflict>(()=>BuyerCouponAllocation.Allocate(new[]{lines[0],lines[0]},1));
  Assert.Equal(long.MaxValue,BuyerCouponAllocation.Allocate(new[]{new BuyerCouponAllocation.EligibleLine(a,long.MaxValue,true)},long.MaxValue)[0].DiscountRial);
  var refund=Enumerable.Range(0,3).Sum(n=>BuyerCouponAllocation.RefundableNet(10,3,3,n,1));
  Assert.Equal(7L,refund);
  Assert.Equal(0L,BuyerCouponAllocation.RefundableNet(10,10,1,0,1));
  Assert.Throws<CommerceConflict>(()=>BuyerCouponAllocation.RefundableNet(10,3,3,3,1));
 }
 [Fact] public async Task CouponConsumptionIsTransactionalAndOnlySellerCancellationRestores() {
  var connection=Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");if(string.IsNullOrWhiteSpace(connection))return;
  var database="coupon_test_"+Guid.NewGuid().ToString("N");
  await using(var adminConnection=new NpgsqlConnection(connection)){await adminConnection.OpenAsync();await using var create=new NpgsqlCommand("CREATE DATABASE "+database,adminConnection);await create.ExecuteNonQueryAsync();}
  await using var db=Context(new NpgsqlConnectionStringBuilder(connection){Database=database}.ConnectionString);
  await db.Database.MigrateAsync();
  var now=DateTimeOffset.UtcNow;var buyerId=Guid.NewGuid();var sellerId=Guid.NewGuid();
  var offerId=Guid.NewGuid();var productId=Guid.NewGuid();var quoteId=Guid.NewGuid();var orderId=Guid.NewGuid();
  var approval=new ApprovedCouponQuote(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),buyerId,sellerId,quoteId,100,new[]{productId},"CI-approved-funding-fixture-only",now.AddMinutes(5));
  var address=new BuyerAddress(Guid.NewGuid(),buyerId,Guid.NewGuid(),"CI",35,51);
  var quote=new Quote(quoteId,buyerId,sellerId,address.Id,"PERSONAL","PICKUP",new(){new(offerId,productId,1,1000,1)},new(),1000,now.AddMinutes(5),true,address,1);
  var order=new Order(orderId,buyerId,sellerId,"PERSONAL","PICKUP",address,new(){new(Guid.NewGuid(),offerId,productId,1,1000,900,0,0,"CI")},900,900,0,null,"PAID","NONE",1,now,null,null);
  async Task Seed(bool placed,bool exactQuote=true) {
   db.Documents.Add(new(){Id=approval.Id,OwnerId=buyerId,Kind="COUPON_APPROVED_QUOTE",Body=JsonSerializer.Serialize(approval),Revision=1});
   db.Documents.Add(new(){Id=quoteId,OwnerId=buyerId,Kind="QUOTE",Body=JsonSerializer.Serialize(quote with{Used=placed}),Revision=1});
   if(placed) {
    db.Documents.Add(new(){Id=orderId,OwnerId=buyerId,Kind="ORDER",Body=JsonSerializer.Serialize(order),Revision=1});
    var commandId=Guid.NewGuid();
    db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=buyerId,CommandId=commandId,ResourceId=orderId,Event="MONEY_TRANSFER",Body=JsonSerializer.Serialize(new{debitAccount="BUYER_CASH:"+buyerId,creditAccount="ORDER_CASH:"+orderId,amountRial=900,currency="IRR",fundKind="CASH"}),CreatedAtUtc=now});
    db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=buyerId,CommandId=commandId,ResourceId=commandId,Event="PLACE_ORDER",Body=JsonSerializer.Serialize(new{input=new{quoteId=exactQuote?quoteId:Guid.NewGuid()},result=order}),CreatedAtUtc=now});
    db.Receipts.Add(new(){ActorId=buyerId,CommandId=commandId,Fingerprint="CI-placement-fixture",ResultJson=JsonSerializer.Serialize(order),CreatedAtUtc=now});
   }
   await db.SaveChangesAsync();
  }
  await Assert.ThrowsAsync<InvalidOperationException>(()=>CouponConsumptionLedger.RecordSuccessfulPlacementAsync(db,approval.Id,orderId,now));
  await using(var tx=await db.Database.BeginTransactionAsync()){
   await Seed(false);
   Assert.Equal("COUPON_PLACEMENT_UNVERIFIED",(await Assert.ThrowsAsync<CommerceConflict>(()=>CouponConsumptionLedger.RecordSuccessfulPlacementAsync(db,approval.Id,orderId,now))).Message);
   await tx.RollbackAsync();
  }
  db.ChangeTracker.Clear();
  Assert.False(await db.Documents.AnyAsync(d=>d.Id==approval.CouponInstanceId));
  await using(var tx=await db.Database.BeginTransactionAsync()){
   await Seed(true,false);
   Assert.Equal("COUPON_PLACEMENT_UNVERIFIED",(await Assert.ThrowsAsync<CommerceConflict>(()=>CouponConsumptionLedger.RecordSuccessfulPlacementAsync(db,approval.Id,orderId,now))).Message);
   await tx.RollbackAsync();
  }
  db.ChangeTracker.Clear();
  Assert.False(await db.Documents.AnyAsync(d=>d.Id==approval.CouponInstanceId));
  await using(var tx=await db.Database.BeginTransactionAsync()){
   await Seed(true);
   var used=await CouponConsumptionLedger.RecordSuccessfulPlacementAsync(db,approval.Id,orderId,now);
   Assert.Equal(approval.CouponInstanceId,used.CouponInstanceId);
   await tx.RollbackAsync(); // placing order and consuming code both abort
  }
  db.ChangeTracker.Clear();
  Assert.False(await db.Documents.AnyAsync(d=>d.Id==approval.CouponInstanceId));
  await using(var tx=await db.Database.BeginTransactionAsync()){
   await Seed(true);
   var used=await CouponConsumptionLedger.RecordSuccessfulPlacementAsync(db,approval.Id,orderId,now);
   Assert.Equal(orderId,used.OrderId);
   await tx.CommitAsync();
  }
  db.ChangeTracker.Clear();
  await using(var tx=await db.Database.BeginTransactionAsync()){
   var stored=await db.Documents.SingleAsync(d=>d.Id==orderId);
   stored.Body=JsonSerializer.Serialize(order with{State="CANCELLED",RefundState="REFUNDED",Version=2,CancelledBy="BUYER"});
   stored.Revision++;
   await db.SaveChangesAsync();
   var replay=await CouponConsumptionLedger.RecordSuccessfulPlacementAsync(db,approval.Id,orderId,now.AddMinutes(10));
   Assert.Equal(100L,replay.DiscountRial);
   Assert.Equal("COUPON_RESTORATION_UNVERIFIED",(await Assert.ThrowsAsync<CommerceConflict>(()=>CouponConsumptionLedger.RecordSellerCancellationAsync(db,sellerId,Guid.NewGuid(),orderId,now.AddMinutes(1)))).Message);
   Assert.False(await db.Documents.AnyAsync(d=>d.Kind=="COUPON_RESTORATION"));
   Assert.Equal("COUPON_ALREADY_CONSUMED",(await Assert.ThrowsAsync<CommerceConflict>(()=>CouponConsumptionLedger.RecordSuccessfulPlacementAsync(db,approval.Id,Guid.NewGuid(),now.AddMinutes(10)))).Message);
   await tx.CommitAsync();
  }
  db.ChangeTracker.Clear();
  var customerCoupon=approval.CouponInstanceId;
  // New coupon and paid fixture for an authorized seller cancellation.
  quoteId=Guid.NewGuid();orderId=Guid.NewGuid();approval=approval with{Id=Guid.NewGuid(),CouponInstanceId=Guid.NewGuid(),QuoteId=quoteId};
  quote=quote with{Id=quoteId};order=order with{Id=orderId};
  await using(var tx=await db.Database.BeginTransactionAsync()){
   await Seed(true);await CouponConsumptionLedger.RecordSuccessfulPlacementAsync(db,approval.Id,orderId,now);await tx.CommitAsync();
  }
  db.ChangeTracker.Clear();var cancelCommand=Guid.NewGuid();var cancelAt=now.AddMinutes(1);
  async Task SeedSellerCancellation(){
   var stored=await db.Documents.SingleAsync(d=>d.Id==orderId);
   var cancelled=order with{State="CANCELLED",RefundState="REFUNDED",Version=2,CancelledBy="SELLER",CancellationReason="STORE_CLOSED"};
   stored.Body=JsonSerializer.Serialize(cancelled);stored.Revision++;
   db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=sellerId,CommandId=cancelCommand,ResourceId=orderId,Event="MONEY_TRANSFER",Body=JsonSerializer.Serialize(new{debitAccount="ORDER_CASH:"+orderId,creditAccount="BUYER_CASH:"+buyerId,amountRial=900,currency="IRR",fundKind="CASH"}),CreatedAtUtc=cancelAt});
   db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=sellerId,CommandId=cancelCommand,ResourceId=cancelCommand,Event="SELLER_ORDER_STATE",Body=JsonSerializer.Serialize(new{input=new{orderId,state="CANCELLED",reason="STORE_CLOSED"},result=cancelled}),CreatedAtUtc=cancelAt});
   db.Receipts.Add(new(){ActorId=sellerId,CommandId=cancelCommand,Fingerprint="CI-cancellation-fixture",ResultJson=JsonSerializer.Serialize(cancelled),CreatedAtUtc=cancelAt});
   await db.SaveChangesAsync();
  }
  await using(var tx=await db.Database.BeginTransactionAsync()){
   await SeedSellerCancellation();var restored=await CouponConsumptionLedger.RecordSellerCancellationAsync(db,sellerId,cancelCommand,orderId,cancelAt);
   Assert.NotNull(restored);Assert.NotEqual(approval.CouponInstanceId,restored.ReplacementCouponInstanceId);await tx.RollbackAsync();
  }
  db.ChangeTracker.Clear();Assert.False(await db.Documents.AnyAsync(d=>d.Kind=="COUPON_RESTORATION"));
  await using(var tx=await db.Database.BeginTransactionAsync()){
   await SeedSellerCancellation();Assert.Null(await CouponConsumptionLedger.RecordSellerCancellationAsync(db,sellerId,cancelCommand,orderId,now.AddMinutes(6)));await tx.RollbackAsync();
  }
  db.ChangeTracker.Clear();Guid restorationId;
  await using(var tx=await db.Database.BeginTransactionAsync()){
   await SeedSellerCancellation();var first=await CouponConsumptionLedger.RecordSellerCancellationAsync(db,sellerId,cancelCommand,orderId,cancelAt);
   Assert.NotNull(first);Assert.Equal(approval.CouponInstanceId,first.OriginalCouponInstanceId);Assert.Equal(approval.FundingApprovalReference,first.FundingApprovalReference);Assert.Equal(approval.ExpiresAtUtc,first.ExpiresAtUtc);
   var replayRestoration=await CouponConsumptionLedger.RecordSellerCancellationAsync(db,sellerId,cancelCommand,orderId,cancelAt);
   Assert.Equal(first.ReplacementCouponInstanceId,replayRestoration!.ReplacementCouponInstanceId);
   restorationId=(await db.Documents.SingleAsync(d=>d.Kind=="COUPON_RESTORATION")).Id;
   await tx.CommitAsync();
  }
  db.ChangeTracker.Clear();Assert.True(await db.Documents.AnyAsync(d=>d.Id==customerCoupon&&d.Kind=="COUPON_CONSUMPTION"));
  Assert.True(await db.Documents.AnyAsync(d=>d.Id==approval.CouponInstanceId&&d.Kind=="COUPON_CONSUMPTION"));
  var restoration=await db.Documents.SingleAsync(d=>d.Id==restorationId);db.Documents.Remove(restoration);
  await Assert.ThrowsAsync<InvalidOperationException>(()=>db.SaveChangesAsync());db.ChangeTracker.Clear();
  var immutable=await db.Documents.SingleAsync(d=>d.Id==approval.CouponInstanceId);
  Assert.Equal("COUPON_CONSUMPTION",immutable.Kind);
  db.Documents.Remove(immutable);
  await Assert.ThrowsAsync<InvalidOperationException>(()=>db.SaveChangesAsync());
 }
 [Fact] public void SnapshotMatchesModel() {
  using var db=Context("Host=localhost;Database=check");var snapshot=db.GetService<IMigrationsAssembly>().ModelSnapshot!;
  var prior=db.GetService<IModelRuntimeInitializer>().Initialize(snapshot.Model,true);
  Assert.Empty(db.GetService<IMigrationsModelDiffer>().GetDifferences(prior.GetRelationalModel(),db.GetService<IDesignTimeModel>().Model.GetRelationalModel()));
 }
 [Fact] public void SettlementAutomationUsesTehranMidnightAndDailyStableKey() {
  var zone=TimeZoneInfo.FindSystemTimeZoneById("Asia/Tehran");
  DateTimeOffset AtLocal(int hour,int minute,int second) {
   var local=new DateTime(2026,10,6,hour,minute,second,DateTimeKind.Unspecified);
   return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(local,zone));
  }
  Assert.Equal(new DateOnly(2026,10,5),
   CommerceAutomationSchedule.SettlementBusinessDate(AtLocal(0,0,27)));
  Assert.Null(CommerceAutomationSchedule.SettlementBusinessDate(AtLocal(0,1,0)));
  Assert.Null(CommerceAutomationSchedule.SettlementBusinessDate(AtLocal(12,0,0)));
  var a=CommerceAutomationSchedule.Key("BUILD_SETTLEMENTS","2026-10-05");
  Assert.Equal(a,CommerceAutomationSchedule.Key("BUILD_SETTLEMENTS","2026-10-05"));
  Assert.NotEqual(a,CommerceAutomationSchedule.Key("BUILD_SETTLEMENTS","2026-10-06"));
 }
 [Fact] public async Task CreditPurchaseCancellationAndDamageAreAtomicAuditedAndIdempotent() {
 var connection=Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");if(string.IsNullOrWhiteSpace(connection))return;
 var database="commerce_test_"+Guid.NewGuid().ToString("N");
 await using(var adminConnection=new NpgsqlConnection(connection)) {await adminConnection.OpenAsync();await using var command=new NpgsqlCommand("CREATE DATABASE "+database,adminConnection);await command.ExecuteNonQueryAsync();}
 var isolated=new NpgsqlConnectionStringBuilder(connection){Database=database};connection=isolated.ConnectionString;
 await using var db=Context(connection);await db.Database.MigrateAsync();
 await using var identity=new HanaIdentityDbContext(new DbContextOptionsBuilder<HanaIdentityDbContext>().UseNpgsql(connection).Options);
 await using var catalog=new HanaCatalogDbContext(new DbContextOptionsBuilder<HanaCatalogDbContext>().UseNpgsql(connection).Options);
 await using var sellers=new HanaSellerDbContext(new DbContextOptionsBuilder<HanaSellerDbContext>().UseNpgsql(connection).Options);
 await using var geo=new HanaGeographyDbContext(new DbContextOptionsBuilder<HanaGeographyDbContext>().UseNpgsql(connection).Options);
 await identity.Database.MigrateAsync();await sellers.Database.MigrateAsync();await catalog.Database.MigrateAsync();await geo.Database.MigrateAsync();
 var province=Guid.NewGuid();var city=Guid.NewGuid();
 var clock=new Clock{UtcNow=DateTimeOffset.UtcNow};var admin=Guid.NewGuid();var seller=Guid.NewGuid();var buyer=Guid.NewGuid();var stranger=Guid.NewGuid();
 foreach(var account in new[]{admin,seller,buyer,stranger})identity.Accounts.Add(new(){Id=account,NormalizedPhone="09"+RandomNumberGenerator.GetInt32(1000000000).ToString("D9"),CreatedAtUtc=clock.UtcNow,PhoneVerifiedAtUtc=clock.UtcNow});
 identity.RoleAssignments.Add(new(){AccountId=admin,Role=HanaRoles.Admin,GrantedAtUtc=clock.UtcNow});identity.RoleAssignments.Add(new(){AccountId=seller,Role=HanaRoles.Seller,GrantedAtUtc=clock.UtcNow});await identity.SaveChangesAsync();
 // Isolated approved seller receipt: no application bypass in production.
 sellers.RegistrationDrafts.Add(new(){AccountId=seller,StoreName="CI",OwnerName="CI",Phone=identity.Accounts.Local.Single(a=>a.Id==seller).NormalizedPhone,City="CI",Address="CI",PostalCode="1234567890",UpdatedAtUtc=clock.UtcNow});await sellers.SaveChangesAsync();
 sellers.SellerActivations.Add(new(){Id=Guid.NewGuid(),ApplicationAccountId=seller,ActivatedByAccountId=admin,ActivationKey=Guid.NewGuid(),ExpectedRevision=1,CreatedAtUtc=clock.UtcNow});await sellers.SaveChangesAsync();
 var category=Guid.NewGuid();var product=Guid.NewGuid();var serviceProduct=Guid.NewGuid();
 catalog.Categories.Add(new(){Id=category,Name="CI food",Slug="ci-"+category,State=PublicationStates.Published,CreatedAtUtc=clock.UtcNow});
 catalog.Products.Add(new(){Id=product,CategoryId=category,Name="CI product",Kind=CatalogProductKinds.Good,State=PublicationStates.Published,CreatedAtUtc=clock.UtcNow});
 catalog.Products.Add(new(){Id=serviceProduct,CategoryId=category,Name="CI service",Kind=CatalogProductKinds.Service,State=PublicationStates.Published,CreatedAtUtc=clock.UtcNow});
 await catalog.SaveChangesAsync();
 geo.Provinces.Add(new(){Id=province,Name="تهران",Slug="ci-"+province,State=GeographyStates.Selectable});geo.Cities.Add(new(){Id=city,ProvinceId=province,Name="تهران",Slug="ci-"+city,State=GeographyStates.Selectable});var otherProvince=Guid.NewGuid();geo.Provinces.Add(new(){Id=otherProvince,Name="سیستان و بلوچستان",Slug="ci-"+otherProvince,State=GeographyStates.Selectable});await geo.SaveChangesAsync();
 var draft=await sellers.RegistrationDrafts.SingleAsync(d=>d.AccountId==seller);
 draft.CompletedStep=6;draft.ApplicantType="NATURAL";draft.NaturalNationalCode="0013549829";draft.IdentityStatus="VERIFIED";
 draft.BusinessCategoryId=Guid.NewGuid();sellers.BusinessCategories.Add(new(){Id=draft.BusinessCategoryId.Value,Name="CI",IsActive=true,UpdatedAtUtc=clock.UtcNow});
 draft.BusinessName="CI";draft.BusinessDescription="CI";draft.BusinessPhone="02112345678";draft.ServiceArea="CI city";draft.OfferingType="BOTH";draft.ActivityProvinceId=province;draft.ActivityCityId=city;draft.ActivityAddress="CI";draft.ActivityLatitude=35.01m;draft.ActivityLongitude=51m;draft.ActivityHours="CI";draft.Pickup=true;draft.SellerDelivery=false;
 draft.RegistrationContactName="CI owner";draft.ResponseHours="CI";draft.Status="SUBMITTED";draft.Revision=2;
 draft.SubmissionKey=Guid.NewGuid();draft.SubmissionExpectedRevision=1;draft.SubmittedAtUtc=clock.UtcNow.AddMinutes(-30);
 draft.AccuracyConfirmedAtUtc=clock.UtcNow.AddMinutes(-30);draft.TrackingCode="HNA-A1B2C3D4E5F60718";
 draft.ReviewStatus="APPROVED";draft.ReviewReason=null;draft.ReviewedByAccountId=admin;draft.ReviewedAtUtc=clock.UtcNow.AddMinutes(-20);
 draft.ActivatedAtUtc=clock.UtcNow.AddMinutes(-10);draft.ActivatedByAccountId=admin;draft.UpdatedAtUtc=clock.UtcNow.AddMinutes(-10);
 await sellers.SaveChangesAsync();
 var roles=new RoleAuthorizationService(identity,new AuthSessionService(identity,clock));var service=new CommerceService(db,catalog,sellers,geo,identity,roles,clock,new BaselineAllocationRuntimeProfileProvider(),invoiceIssuer:new InvoiceIssuerOptions("CI Hana legal issuer"));
 Task<JsonElement> Command(Guid actor,string action,object input,Guid? key=null)=>service.ExecuteAsync(actor,key??Guid.NewGuid(),action,JsonSerializer.SerializeToElement(input));
 var offerId=Guid.NewGuid();
 var initialOfferKey=Guid.NewGuid();var initialOffer=new{offerId,productId=product,priceRial=1000,stock=5,expectedVersion=0};
 var initialOfferResult=await Command(seller,"SAVE_OFFER",initialOffer,initialOfferKey);
 Assert.Equal(1,initialOfferResult.GetProperty("Version").GetInt32());
 Assert.True(JsonElement.DeepEquals(initialOfferResult,await Command(seller,"SAVE_OFFER",initialOffer,initialOfferKey)));
 Assert.Equal("IDEMPOTENCY_PAYLOAD_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SAVE_OFFER",
  new{offerId,productId=product,priceRial=1001,stock=5,expectedVersion=0},initialOfferKey))).Message);
 Assert.Equal("OFFER_VERSION_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SAVE_OFFER",initialOffer))).Message);
 Assert.Single(await db.Receipts.AsNoTracking().Where(x=>x.ActorId==seller&&x.CommandId==initialOfferKey).ToListAsync());
 Assert.Single(await db.Journal.AsNoTracking().Where(x=>x.ActorId==seller&&x.CommandId==initialOfferKey&&x.Event=="SAVE_OFFER").ToListAsync());

 var packagingKey=Guid.NewGuid();
 var packagingInput=new{productId=product,shipmentModel="BAG_BASED",bagCount=1,loadClass="S",
  estimatedWeightKg=1.25m,packageCount=1,expectedVersion=0};
 var packaging=await Command(seller,"SAVE_MONO_PACKAGING_PROFILE",packagingInput,packagingKey);
 Assert.Equal(1,packaging.GetProperty("Version").GetInt32());
 Assert.True(JsonElement.DeepEquals(packaging,
  await Command(seller,"SAVE_MONO_PACKAGING_PROFILE",packagingInput,packagingKey)));
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SAVE_MONO_PACKAGING_PROFILE",
  new{productId=product,shipmentModel="BAG_BASED",bagCount=2,loadClass="M",
   estimatedWeightKg=2.5m,packageCount=2,expectedVersion=0},packagingKey));
 var packagingUpdate=new{productId=product,shipmentModel="BAG_BASED",bagCount=2,loadClass="M",
  estimatedWeightKg=2.5m,packageCount=2,expectedVersion=1};
 var updatedPackaging=await Command(seller,"SAVE_MONO_PACKAGING_PROFILE",packagingUpdate);
 Assert.Equal(2,updatedPackaging.GetProperty("Version").GetInt32());
 var packagingRead=JsonSerializer.SerializeToElement(
  await service.ReadAsync(seller,"MONO_PACKAGING_PROFILE",null,1,view:"SELLER"));
 Assert.Equal(product,packagingRead.GetProperty("items")[0].GetProperty("ProductId").GetGuid());
 var stalePackaging=await Assert.ThrowsAsync<CommerceConflict>(()=>
  Command(seller,"SAVE_MONO_PACKAGING_PROFILE",packagingUpdate));
 Assert.Equal("PACKAGING_PROFILE_VERSION_CHANGED",stalePackaging.Message);
 await Assert.ThrowsAsync<ArgumentException>(()=>Command(seller,"SAVE_MONO_PACKAGING_PROFILE",
  new{productId=product,shipmentModel="BAG_BASED",bagCount=1,loadClass="XL",expectedVersion=2}));
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(buyer,"SAVE_MONO_PACKAGING_PROFILE",packagingInput));
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(buyer,"SAVE_OFFER",new{}));
 var serviceListingId=Guid.NewGuid();
 var serviceListing=await Command(seller,"SAVE_SERVICE_LISTING",new{
  listingId=serviceListingId,productId=serviceProduct,priceRial=2500,
  availabilityNote="CI weekdays by coordination",expectedVersion=0});
 Assert.Equal(1,serviceListing.GetProperty("Version").GetInt32());
 var serviceReplayKey=Guid.NewGuid();var serviceUpdate=new{
  listingId=serviceListingId,productId=serviceProduct,priceRial=2600,
  availabilityNote="CI weekdays 9-17",expectedVersion=1};
 var updatedService=await Command(seller,"SAVE_SERVICE_LISTING",serviceUpdate,serviceReplayKey);
 Assert.Equal(2,updatedService.GetProperty("Version").GetInt32());
 Assert.Equal(2,(await Command(seller,"SAVE_SERVICE_LISTING",serviceUpdate,serviceReplayKey)).GetProperty("Version").GetInt32());
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(buyer,"SAVE_SERVICE_LISTING",new{}));

 // Legacy offer contracts require stable identity, version and current authorization.
 // Exercise these on the authoritative Commerce store, not an obsolete second ledger.
 var otherGood=Guid.NewGuid();var otherService=Guid.NewGuid();
 catalog.Products.Add(new(){Id=otherGood,CategoryId=category,Name="CI second good",Kind=CatalogProductKinds.Good,State=PublicationStates.Published,CreatedAtUtc=clock.UtcNow});
 catalog.Products.Add(new(){Id=otherService,CategoryId=category,Name="CI second service",Kind=CatalogProductKinds.Service,State=PublicationStates.Published,CreatedAtUtc=clock.UtcNow});
 await catalog.SaveChangesAsync();
 var goodsCollisionKey=Guid.NewGuid();var serviceCollisionKey=Guid.NewGuid();
 Assert.Equal("RESOURCE_ID_COLLISION",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SAVE_OFFER",
  new{offerId,productId=otherGood,priceRial=1,stock=1,expectedVersion=0},goodsCollisionKey))).Message);
 Assert.Equal("RESOURCE_ID_COLLISION",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SAVE_SERVICE_LISTING",
  new{listingId=serviceListingId,productId=otherService,priceRial=1,availabilityNote="CI collision",expectedVersion=0},serviceCollisionKey))).Message);
 Assert.Equal("RESOURCE_ID_COLLISION",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SAVE_OFFER",
  new{offerId=serviceListingId,productId=otherGood,priceRial=1,stock=1,expectedVersion=0}))).Message);
 Assert.True(JsonElement.DeepEquals(initialOfferResult,await Command(seller,"SAVE_OFFER",initialOffer,initialOfferKey)));
 var storedGoods=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 var storedService=JsonSerializer.Deserialize<ServiceListing>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==serviceListingId)).Body)!;
 Assert.Equal(product,storedGoods.ProductId);Assert.Equal(1,storedGoods.Version);Assert.Equal(5,storedGoods.Stock);
 Assert.Equal(serviceProduct,storedService.ProductId);Assert.Equal(2,storedService.Version);
 Assert.False(await db.Receipts.AsNoTracking().AnyAsync(x=>x.CommandId==goodsCollisionKey||x.CommandId==serviceCollisionKey));
 Assert.False(await db.Journal.AsNoTracking().AnyAsync(x=>x.CommandId==goodsCollisionKey||x.CommandId==serviceCollisionKey));
 // A replay must not bypass the same current goods/service authorization as a new command.
 // This isolated test changes the authoritative persisted offering type, not a new product workflow.
 draft.OfferingType="SERVICE";await sellers.SaveChangesAsync();
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(seller,"SAVE_OFFER",initialOffer,initialOfferKey));
 draft.OfferingType="GOOD";await sellers.SaveChangesAsync();
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(seller,"SAVE_SERVICE_LISTING",serviceUpdate,serviceReplayKey));
 draft.OfferingType="BOTH";await sellers.SaveChangesAsync();
 Assert.Equal(2,(await Command(seller,"SAVE_SERVICE_LISTING",serviceUpdate,serviceReplayKey)).GetProperty("Version").GetInt32());

 var addressId=Guid.NewGuid();await Command(buyer,"SAVE_ADDRESS",new{addressId,cityId=city,text="CI only",latitude=35m,longitude=51m});
 var ownAddresses=JsonSerializer.SerializeToElement(await service.ReadAsync(buyer,"ADDRESS",null,1,view:"BUYER"));
 Assert.Equal(addressId,Assert.Single(ownAddresses.GetProperty("items").EnumerateArray()).GetProperty("Id").GetGuid());
 foreach(var otherAccount in new[]{stranger,admin}) {
  var otherAddresses=JsonSerializer.SerializeToElement(await service.ReadAsync(otherAccount,"ADDRESS",null,1,view:"BUYER"));
  Assert.Empty(otherAddresses.GetProperty("items").EnumerateArray());
 }
 // Address management shares the purchase transaction and never authorizes foreign IDs.
 var home=(await Command(buyer,"SET_DEFAULT_ADDRESS",new{addressId,expectedVersion=1}));
 Assert.True(home.GetProperty("IsDefault").GetBoolean());
 var officeId=Guid.NewGuid();
 var officeInput=new{addressId=officeId,cityId=city,text="CI office",label="work",latitude=35m,longitude=51m,expectedVersion=0};
 var office=await Command(buyer,"SAVE_ADDRESS",officeInput);
 Assert.False(office.GetProperty("IsDefault").GetBoolean());
 await Assert.ThrowsAsync<CommerceMissing>(()=>Command(stranger,"SET_DEFAULT_ADDRESS",new{addressId=officeId,expectedVersion=1}));
 await Assert.ThrowsAsync<CommerceMissing>(()=>Command(stranger,"DELETE_ADDRESS",new{addressId=officeId,expectedVersion=1}));
 await Assert.ThrowsAsync<CommerceMissing>(()=>Command(stranger,"SAVE_ADDRESS",officeInput));
 var officeDefault=await Command(buyer,"SET_DEFAULT_ADDRESS",new{addressId=officeId,expectedVersion=1});
 Assert.True(officeDefault.GetProperty("IsDefault").GetBoolean());
 Assert.Equal("ADDRESS_VERSION_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"SAVE_ADDRESS",officeInput))).Message);
 var extraAddresses=Enumerable.Range(0,20).Select(i=>new BuyerAddress(Guid.NewGuid(),buyer,city,"CI page "+i,35m,51m)).ToArray();
 // Seed only synthetic legacy address rows, so pagination can exercise >20 without spending the command rate budget.
 db.Documents.AddRange(extraAddresses.Select(a=>new CommerceDocument{Id=a.Id,OwnerId=buyer,Kind="ADDRESS",Body=JsonSerializer.Serialize(a),Revision=1}));
 await db.SaveChangesAsync();
 var pageOne=JsonSerializer.SerializeToElement(await service.ReadAsync(buyer,"ADDRESS",null,1,view:"BUYER")).GetProperty("items").EnumerateArray().ToArray();
 var pageTwo=JsonSerializer.SerializeToElement(await service.ReadAsync(buyer,"ADDRESS",null,2,view:"BUYER")).GetProperty("items").EnumerateArray().ToArray();
 Assert.Equal(20,pageOne.Length);Assert.Equal(2,pageTwo.Length);
 Assert.Equal(22,pageOne.Concat(pageTwo).Select(v=>v.GetProperty("Id").GetGuid()).Distinct().Count());
 var extraAddressIds=extraAddresses.Select(a=>a.Id).ToArray();
 db.Documents.RemoveRange(await db.Documents.Where(d=>extraAddressIds.Contains(d.Id)).ToListAsync());await db.SaveChangesAsync();
 var deleteKey=Guid.NewGuid();
 var deleted=await Command(buyer,"DELETE_ADDRESS",new{addressId=officeId,expectedVersion=1},deleteKey);
 Assert.True(JsonElement.DeepEquals(deleted,await Command(buyer,"DELETE_ADDRESS",new{addressId=officeId,expectedVersion=1},deleteKey)));
 await Assert.ThrowsAsync<CommerceMissing>(()=>Command(buyer,"SAVE_ADDRESS",officeInput));
 var afterDelete=Assert.Single(JsonSerializer.SerializeToElement(await service.ReadAsync(buyer,"ADDRESS",null,1,view:"BUYER")).GetProperty("items").EnumerateArray());
 Assert.Equal(addressId,afterDelete.GetProperty("Id").GetGuid());Assert.True(afterDelete.GetProperty("IsDefault").GetBoolean());
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=2});
 Assert.Empty(JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,null)).EnumerateArray());
 await Assert.ThrowsAsync<CommerceMissing>(()=>service.ComparisonAsync(stranger,addressId));
 await Assert.ThrowsAsync<CommerceMissing>(()=>service.LocalCatalogAsync(stranger,addressId,null,null,null,null,true,"name",1,CancellationToken.None));
 var localCatalogRead=JsonSerializer.SerializeToElement(await service.LocalCatalogAsync(buyer,addressId,category,null,null,null,true,"cheapest",1,CancellationToken.None));
 Assert.False(localCatalogRead.GetProperty("discountAvailable").GetBoolean());
 var localItem=Assert.Single(localCatalogRead.GetProperty("items").EnumerateArray());
 Assert.Equal(product,localItem.GetProperty("Id").GetGuid());
 Assert.Equal(storedGoods.PriceRial,localItem.GetProperty("priceRial").GetInt64());
 Assert.True(localItem.GetProperty("inStock").GetBoolean());
 Assert.Empty(JsonSerializer.SerializeToElement(await service.LocalCatalogAsync(buyer,addressId,category,null,storedGoods.PriceRial+1,null,true,"name",1,CancellationToken.None)).GetProperty("items").EnumerateArray());
 var compare=JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId));
 var storeComparison=Assert.Single(compare.EnumerateArray());
 Assert.Equal(seller,storeComparison.GetProperty("sellerId").GetGuid());
 Assert.InRange(storeComparison.GetProperty("distanceMeters").GetInt32(),1100,1130);
 Assert.True(storeComparison.GetProperty("pickupAvailable").GetBoolean());
 Assert.False(storeComparison.GetProperty("deliveryAvailable").GetBoolean());
 draft.ActivityLatitude=35.05m;await sellers.SaveChangesAsync();
 Assert.Empty(JsonSerializer.SerializeToElement(await service.LocalCatalogAsync(buyer,addressId,null,null,null,null,true,"name",1,CancellationToken.None)).GetProperty("items").EnumerateArray());
 Assert.Empty(JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId)).EnumerateArray());
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"}));
 draft.ActivityLatitude=35.01m;await sellers.SaveChangesAsync();
 draft.Pickup=false;draft.SellerDelivery=true;await sellers.SaveChangesAsync();
 compare=JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId));
 Assert.False(Assert.Single(compare.EnumerateArray()).GetProperty("pickupAvailable").GetBoolean());
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"}));
 draft.Pickup=true;draft.SellerDelivery=false;await sellers.SaveChangesAsync();
 // A reviewed equivalence group is required; a broad category never implies substitution.
 var samePack=await catalog.Products.Where(p=>p.Id==product||p.Id==otherGood).ToListAsync();
 foreach(var p in samePack){p.UnitName="CI pack";p.QuantityScale=0;}await catalog.SaveChangesAsync();
 await Command(buyer,"SET_CART_ITEM",new{productId=otherGood,quantity=1});
 compare=JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId));
 Assert.Empty(Assert.Single(compare.EnumerateArray()).GetProperty("substitutes").EnumerateArray());
 var groupId=Guid.NewGuid();
 var groupInput=new{groupId,productIds=new[]{product,otherGood},expectedVersion=0,packLabel="CI 12 pack",reviewReference="CI approved identical product type and pack",active=true};
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(buyer,"SAVE_SUBSTITUTION_GROUP",groupInput));
 await Command(admin,"SAVE_SUBSTITUTION_GROUP",groupInput);
 compare=JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId));
 var proposal=Assert.Single(Assert.Single(compare.EnumerateArray()).GetProperty("substitutes").EnumerateArray());
 Assert.Equal(otherGood,proposal.GetProperty("OriginalProductId").GetGuid());
 Assert.Equal(product,proposal.GetProperty("Candidate").GetProperty("ProductId").GetGuid());
 var cartVersion=JsonSerializer.Deserialize<Cart>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Kind=="CART"&&d.OwnerId==buyer)).Body)!.Version;
 var replacementInput=new{sellerId=seller,addressId,originalProductId=otherGood,offerId,expectedVersion=cartVersion,expectedPriceRial=1000,expectedOfferVersion=1,expectedPackLabel="CI 12 pack"};
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"REPLACE_CART_ITEM",new{sellerId=seller,addressId,originalProductId=otherGood,offerId,expectedVersion=cartVersion,expectedPriceRial=1001,expectedOfferVersion=1,expectedPackLabel="CI 12 pack"}));
 var replaceKey=Guid.NewGuid();
 var replaced=await Command(buyer,"REPLACE_CART_ITEM",replacementInput,replaceKey);
 Assert.Equal(3,Assert.Single(replaced.GetProperty("Items").EnumerateArray()).GetProperty("Quantity").GetInt32());
 Assert.True(JsonElement.DeepEquals(replaced,await Command(buyer,"REPLACE_CART_ITEM",replacementInput,replaceKey)));
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=2});
 // Select a partial basket only with an exact current comparison observation; no quote/payment is made.
 await Command(buyer,"SET_CART_ITEM",new{productId=otherGood,quantity=1});
 var selectionCart=JsonSerializer.Deserialize<Cart>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Kind=="CART"&&d.OwnerId==buyer)).Body)!;
 var selectionCandidate=Assert.Single(JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId,sort:"NEAREST")).EnumerateArray());
 var selectionFingerprint=selectionCandidate.GetProperty("selectionFingerprint").GetString()!;
 var selectionInput=new{sellerId=seller,addressId,cartId=selectionCart.Id,expectedVersion=selectionCart.Version,selectionFingerprint,
  expectedMissing=new[]{new{productId=otherGood,quantity=1}},expectedAvailable=new[]{new{productId=product,quantity=2}}};
 var badFingerprint=(selectionFingerprint[0]=='A'?"B":"A")+selectionFingerprint[1..];
 var changed=await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"SELECT_COMPARISON_SELLER",new{sellerId=seller,addressId,cartId=selectionCart.Id,expectedVersion=selectionCart.Version,selectionFingerprint=badFingerprint,expectedMissing=selectionInput.expectedMissing,expectedAvailable=selectionInput.expectedAvailable}));
 Assert.Equal("COMPARISON_CHANGED",changed.Message);
 await Assert.ThrowsAsync<CommerceMissing>(()=>Command(stranger,"SELECT_COMPARISON_SELLER",selectionInput));
 var chooseKey=Guid.NewGuid();var chosen=await Command(buyer,"SELECT_COMPARISON_SELLER",selectionInput,chooseKey);
 Assert.Equal(selectionCart.Version+1,chosen.GetProperty("cart").GetProperty("Version").GetInt32());
 Assert.Equal(product,Assert.Single(chosen.GetProperty("cart").GetProperty("Items").EnumerateArray()).GetProperty("ProductId").GetGuid());
 Assert.Equal(2,Assert.Single(chosen.GetProperty("cart").GetProperty("Items").EnumerateArray()).GetProperty("Quantity").GetInt32());
 Assert.Empty(chosen.GetProperty("comparison").GetProperty("unavailable").EnumerateArray());
 Assert.True(JsonElement.DeepEquals(chosen,await Command(buyer,"SELECT_COMPARISON_SELLER",selectionInput,chooseKey)));
 Assert.Equal("CART_VERSION_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"SELECT_COMPARISON_SELLER",selectionInput))).Message);
 // Replacement-only store does not qualify for the requested basket.
 await Command(buyer,"SET_CART_ITEM",new{productId=otherGood,quantity=1});
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=0});
 Assert.Empty(JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId)).EnumerateArray());
 Assert.Equal("DELIVERY_ETA_UNAVAILABLE",(await Assert.ThrowsAsync<CommerceConflict>(()=>service.ComparisonAsync(buyer,addressId,sort:"FASTEST"))).Message);
 await Command(buyer,"SET_CART_ITEM",new{productId=otherGood,quantity=0});
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=2});
 var staleCart=await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=9,expectedVersion=0}));Assert.Equal("CART_VERSION_CHANGED",staleCart.Message);
 Assert.Equal(2,JsonSerializer.Deserialize<Cart>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Kind=="CART"&&d.OwnerId==buyer)).Body)!.Items[0].Quantity);
 var periodInput=new{year=1400,month=1};
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(buyer,"PUBLISH_MONTHLY_REPORT",periodInput));
 var published=await Command(admin,"PUBLISH_MONTHLY_REPORT",periodInput);
 Assert.Equal(0,published.GetProperty("CompletedOrders").GetInt32());
 var publicReports=JsonSerializer.SerializeToElement(await service.PublicMonthlyReports(CancellationToken.None));
 var publicReport=Assert.Single(publicReports.GetProperty("items").EnumerateArray());
 Assert.False(publicReport.TryGetProperty("PublishedBy",out _));
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"PUBLISH_MONTHLY_REPORT",periodInput));
 var publishedKey=published.GetProperty("Id").GetGuid();
 Assert.Single(await db.Journal.AsNoTracking().Where(j=>j.ResourceId==publishedKey&&j.Event=="CUSTOMER_SMS_INTENT").ToListAsync());
 var households=new Dictionary<Guid,Guid>{{buyer,Guid.NewGuid()},{stranger,Guid.NewGuid()}};
 foreach(var pair in households)await Command(admin,"LINK_HOUSEHOLD",new{accountId=pair.Key,householdKey=pair.Value,evidenceReference="CI verified household mapping"});
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"CREATE_PROGRAM",new{name="CI uncollected",fundingReference="uncollected-denied-ci",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=1,expiresAtUtc=clock.UtcNow.AddDays(10),categoryIds=new[]{category}}));
 // Synthetic trusted collection records are confined to this disposable DB fixture.
 var feeProofSettlement=Guid.NewGuid();var feeProofOrder=Guid.NewGuid();
 var proofTime=clock.UtcNow.AddDays(-30);
 db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=admin,CommandId=Guid.NewGuid(),ResourceId=feeProofSettlement,Event=HanaFeeAllocation.Recognition,Body=JsonSerializer.Serialize(new HanaFeeRecognition(feeProofSettlement,feeProofOrder,"ci-historical-fee",100000,50000,50000)),CreatedAtUtc=proofTime});
 db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=admin,CommandId=Guid.NewGuid(),ResourceId=feeProofSettlement,Event=HanaFeeAllocation.Collection,Body=JsonSerializer.Serialize(new VerifiedHanaFeeCollection(feeProofSettlement,"ci-historical-fee",100000,"ci-verified-collection",proofTime)),CreatedAtUtc=proofTime});
 await db.SaveChangesAsync();
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"CREATE_PROGRAM",new{name="CI overcommitted",fundingReference="overcommitted-denied-ci",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=50001,expiresAtUtc=clock.UtcNow.AddDays(10),categoryIds=new[]{category}}));
 // Explicitly synthetic trusted proof fixture, not a production verification API.
 var proofOrg=new CommerceOrganization(Guid.NewGuid(),"CI verified-source fixture","CI registered","SUPPORTIVE");
 db.Documents.Add(new(){Id=proofOrg.Id,OwnerId=admin,Kind="ORGANIZATION",Body=JsonSerializer.Serialize(proofOrg),Revision=1});
 foreach(var pair in households){
  var membership=new OrganizationMembership(Guid.NewGuid(),proofOrg.Id,pair.Key,"BENEFICIARY","SUPPORT_RECIPIENT");
  var proof=new SupportIdentityProof(Guid.NewGuid(),pair.Key,proofOrg.Id,pair.Value,"CI opaque verification fixture",clock.UtcNow.AddMinutes(-1),clock.UtcNow.AddDays(90));
  db.Documents.Add(new(){Id=membership.Id,OwnerId=pair.Key,Kind="MEMBERSHIP",Body=JsonSerializer.Serialize(membership),Revision=1});
  db.Documents.Add(new(){Id=proof.Id,OwnerId=pair.Key,Kind="SUPPORT_IDENTITY_PROOF",Body=JsonSerializer.Serialize(proof),Revision=1});
 }
 var proofManagerAccount=Guid.NewGuid();identity.Accounts.Add(new(){Id=proofManagerAccount,NormalizedPhone="09"+RandomNumberGenerator.GetInt32(1000000000).ToString("D9"),CreatedAtUtc=clock.UtcNow,PhoneVerifiedAtUtc=clock.UtcNow});await identity.SaveChangesAsync();
 var proofManager=new OrganizationMembership(Guid.NewGuid(),proofOrg.Id,proofManagerAccount,"MANAGER");db.Documents.Add(new(){Id=proofManager.Id,OwnerId=proofManagerAccount,Kind="MEMBERSHIP",Body=JsonSerializer.Serialize(proofManager),Revision=1});
 await db.SaveChangesAsync();

 decimal buyerGeography=GeographicAllocationDatasetV1.ForCity("تهران","تهران").Factor,otherGeography=GeographicAllocationDatasetV1.ForNonCity("سیستان و بلوچستان").Factor;
 async Task AttestFixture(Guid org,Guid manager,Func<Guid,(Guid Province,Guid? City,HouseholdNeedScores Scores)> values,bool confirm=true){
  var snapshot=JsonSerializer.SerializeToElement(await service.MonthlySupportAsync(manager,org,default));
  var monthlyRows=snapshot.GetProperty("rows").EnumerateArray().Select(row=>{
   var member=row.GetProperty("membershipId").GetGuid();
   var d=db.Documents.AsNoTracking().Single(d=>d.Kind=="MEMBERSHIP"&&d.Id==member);
   var membership=JsonSerializer.Deserialize<OrganizationMembership>(d.Body)!;var v=values(membership.AccountId);
   return new{membershipId=member,provinceId=v.Province,cityId=v.City,scores=new{health=v.Scores.Health,hardship=v.Scores.EconomicHardship,age=v.Scores.AgeAndDependency,size=v.Scores.HouseholdSize,care=v.Scores.CareAndSupport,education=v.Scores.Education},indicators=new{health="CI",hardship="CI",age="CI",size="CI",care="CI",education="CI"},evidenceReference="CI monthly verified declaration",expectedVersion=row.GetProperty("version").GetInt32()};
  }).ToArray();
  var yr=snapshot.GetProperty("year").GetInt32();var mo=snapshot.GetProperty("month").GetInt32();
  await Command(manager,"SAVE_MONTHLY_SUPPORT",new{organizationId=org,year=yr,month=mo,rows=monthlyRows});
  var preview=JsonSerializer.SerializeToElement(await service.MonthlySupportAsync(manager,org,default));
  Assert.Equal(monthlyRows.Length,preview.GetProperty("ready").GetInt32());
  if(!confirm){Assert.False(preview.GetProperty("confirmed").GetBoolean());return;}
  await Command(manager,"CONFIRM_MONTHLY_SUPPORT",new{organizationId=org,year=yr,month=mo,digest=preview.GetProperty("digest").GetString()});
  Assert.True(JsonSerializer.SerializeToElement(await service.MonthlySupportAsync(manager,org,default)).GetProperty("confirmed").GetBoolean());
 }
 Task AttestUniform(int score=1)=>AttestFixture(proofOrg.Id,proofManagerAccount,_=>(province,(Guid?)city,new HouseholdNeedScores(score,score,score,score,score,score)));

 Guid FixtureMember(Guid account)=>db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==account).ToList().Select(d=>JsonSerializer.Deserialize<OrganizationMembership>(d.Body)!).Single(m=>m.OrganizationId==proofOrg.Id&&m.Role=="BENEFICIARY").Id;
 async Task<JsonElement> CommitFixture(CommerceService target,Guid programId,long poolRial,params Guid[] accounts){
  var ids=accounts.Select(FixtureMember).ToArray();
  var preview=await target.ExecuteAsync(admin,Guid.NewGuid(),"PREVIEW_ATTESTED_ALLOCATION",JsonSerializer.SerializeToElement(new{programId,poolRial,membershipIds=ids}));
  return await target.ExecuteAsync(admin,Guid.NewGuid(),"COMMIT_ATTESTED_ALLOCATION",JsonSerializer.SerializeToElement(new{programId,poolRial,membershipIds=ids,digest=preview.GetProperty("digest").GetString()}));
 }
 var program=await Command(admin,"CREATE_PROGRAM",new{name="CI funded source",fundingReference="approved-ci-instruction",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=10000,expiresAtUtc=clock.UtcNow.AddDays(10),categoryIds=new[]{category}});
 Assert.Equal("MONTHLY_SUPPORT_ATTESTATION_REQUIRED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"PREVIEW_ATTESTED_ALLOCATION",new{programId=program.GetProperty("Id").GetGuid(),poolRial=10000,membershipIds=new[]{FixtureMember(buyer)}}))).Message);
 await AttestUniform();
 // Integrated proof test: collected charity money, exact organization month,
 // administrator-selected sponsored path and one reservation. No provider calls.
 var sponsorPlanProgram=await Command(admin,"CREATE_PROGRAM",new{name="CI day-one sponsor plan",fundingReference="ci-sponsored-attested-exact",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=2000,expiresAtUtc=clock.UtcNow.AddDays(10),categoryIds=new[]{category}});
 var sponsorPlanProgramId=sponsorPlanProgram.GetProperty("Id").GetGuid();
 var sponsorPlanContract=new SponsoredBnplContract(Guid.NewGuid(),"CI contract","v1","CI synthetic contract",clock.UtcNow.AddDays(30),false,true);
 db.Documents.Add(new(){Id=sponsorPlanContract.Id,OwnerId=Guid.Empty,Kind=HanaSponsoredBnpl.ContractKind,Body=JsonSerializer.Serialize(sponsorPlanContract),Revision=1});await db.SaveChangesAsync();
 var sponsorPlanInput=new{programId=sponsorPlanProgramId,poolRial=1000L,membershipIds=new[]{FixtureMember(buyer)},contractId=sponsorPlanContract.Id};
 Assert.False(JsonSerializer.SerializeToElement(await service.AdminSponsoredBnplContractsAsync(admin,default)).GetProperty("providerAvailable").GetBoolean());
 Assert.Equal("SPONSORED_BNPL_PROVIDER_UNAVAILABLE",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"PREVIEW_SPONSORED_BNPL_ALLOCATION",sponsorPlanInput))).Message);
 var sponsorReadyService=new CommerceService(db,catalog,sellers,geo,identity,roles,clock,new BaselineAllocationRuntimeProfileProvider(),sponsoredBnplReadiness:new CiSponsoredReadiness(sponsorPlanContract.Id));
 Assert.True(JsonSerializer.SerializeToElement(await sponsorReadyService.AdminSponsoredBnplContractsAsync(admin,default)).GetProperty("providerAvailable").GetBoolean());
 var sponsorPreview=await sponsorReadyService.ExecuteAsync(admin,Guid.NewGuid(),"PREVIEW_SPONSORED_BNPL_ALLOCATION",JsonSerializer.SerializeToElement(sponsorPlanInput));
 var sponsorCommit=JsonSerializer.SerializeToElement(new{sponsorPlanInput.programId,sponsorPlanInput.poolRial,sponsorPlanInput.membershipIds,sponsorPlanInput.contractId,digest=sponsorPreview.GetProperty("digest").GetString()});var sponsorKey=Guid.NewGuid();
 var sponsorOutcome=await sponsorReadyService.ExecuteAsync(admin,sponsorKey,"COMMIT_SPONSORED_BNPL_ALLOCATION",sponsorCommit);
 Assert.Equal(1000L,sponsorOutcome.GetProperty("reservedRial").GetInt64());Assert.False(sponsorOutcome.GetProperty("providerOfferSubmitted").GetBoolean());
 Assert.True(JsonElement.DeepEquals(sponsorOutcome,await sponsorReadyService.ExecuteAsync(admin,sponsorKey,"COMMIT_SPONSORED_BNPL_ALLOCATION",sponsorCommit)));
 Assert.Equal("PREVIEW_HOUSEHOLD_NOT_ELIGIBLE",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"PREVIEW_ATTESTED_ALLOCATION",new{programId=sponsorPlanProgramId,poolRial=1L,membershipIds=new[]{FixtureMember(buyer)}}))).Message);
 var sponsorProgramDoc=await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==sponsorPlanProgramId);Assert.Equal(1000L,JsonSerializer.Deserialize<CreditProgram>(sponsorProgramDoc.Body)!.UnallocatedRial);
 // No customer grant or payable installment until a real purchase proof.
 var sponsorPlanReservationId=sponsorOutcome.GetProperty("items")[0].GetProperty("reservationId").GetGuid();
 var sponsorPlanRead=JsonSerializer.SerializeToElement(await service.FinanceSponsoredBnplAsync(admin,1,default)).GetProperty("items").EnumerateArray().Single(r=>r.GetProperty("reservationId").GetGuid()==sponsorPlanReservationId);
 Assert.Equal(1000L,sponsorPlanRead.GetProperty("unusedRial").GetInt64());Assert.Equal(0L,sponsorPlanRead.GetProperty("dueRial").GetInt64());
 var readyInput=new{programId=program.GetProperty("Id").GetGuid(),poolRial=10000,membershipIds=new[]{FixtureMember(buyer)}};
 var staleAttestedPreview=await Command(admin,"PREVIEW_ATTESTED_ALLOCATION",readyInput);
 var beforeAttestationClock=clock.UtcNow;clock.UtcNow=new DateTimeOffset(new System.Globalization.PersianCalendar().AddMonths(clock.UtcNow.UtcDateTime,1),TimeSpan.Zero);
 var nextMonth=JsonSerializer.SerializeToElement(await service.MonthlySupportAsync(proofManagerAccount,proofOrg.Id,default));
 Assert.False(nextMonth.GetProperty("confirmed").GetBoolean());
 Assert.Equal(nextMonth.GetProperty("total").GetInt32(),nextMonth.GetProperty("ready").GetInt32());
 Assert.All(nextMonth.GetProperty("rows").EnumerateArray(),r=>Assert.Equal(0,r.GetProperty("version").GetInt32()));
 await Command(proofManagerAccount,"CONFIRM_MONTHLY_SUPPORT",new{organizationId=proofOrg.Id,year=nextMonth.GetProperty("year").GetInt32(),month=nextMonth.GetProperty("month").GetInt32(),digest=nextMonth.GetProperty("digest").GetString()});
 Assert.True(JsonSerializer.SerializeToElement(await service.MonthlySupportAsync(proofManagerAccount,proofOrg.Id,default)).GetProperty("confirmed").GetBoolean());clock.UtcNow=beforeAttestationClock;
 await AttestFixture(proofOrg.Id,proofManagerAccount,_=>(province,(Guid?)city,new HouseholdNeedScores(2,2,2,2,2,2)),confirm:false);
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"COMMIT_ATTESTED_ALLOCATION",new{readyInput.programId,readyInput.poolRial,readyInput.membershipIds,digest=staleAttestedPreview.GetProperty("digest").GetString()}));
 await AttestUniform();
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"COMMIT_ATTESTED_ALLOCATION",new{readyInput.programId,readyInput.poolRial,readyInput.membershipIds,digest=staleAttestedPreview.GetProperty("digest").GetString()}));
 var allocation=await CommitFixture(service,program.GetProperty("Id").GetGuid(),10000,buyer);
 Assert.Equal(AllocationWeightProfile.Baseline.Version,allocation.GetProperty("formulaVersion").GetString());
 Assert.Equal(JsonValueKind.Null,allocation.GetProperty("runtimeProposalId").ValueKind);
 Assert.Equal(0L,allocation.GetProperty("runtimeProfileSequence").GetInt64());
 var creditId=allocation.GetProperty("grants")[0].GetProperty("Id").GetGuid();

 var promotedProfile=new AllocationWeightProfile("ci-promoted-profile-v1",.35m,.20m,.18m,.12m,.10m,.05m);
 var promotedProposalId=Guid.NewGuid();
 var promotedService=new CommerceService(db,catalog,sellers,geo,identity,roles,clock,
  new FixedRuntimeProfileProvider(promotedProposalId,promotedProfile));
 Task<JsonElement> PromotedCommand(Guid actor,string action,object input,Guid? key=null)=>promotedService.ExecuteAsync(actor,key??Guid.NewGuid(),action,JsonSerializer.SerializeToElement(input));
 var promotedProgram=await PromotedCommand(admin,"CREATE_PROGRAM",new{name="CI promoted runtime",fundingReference="approved-promoted-ci",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=10000,expiresAtUtc=clock.UtcNow.AddDays(10),categoryIds=new[]{category}});
 // The approved source pool formula continues to apply promoted household
 // weights and unchanged, non-identical geographic factors independently.

 var buyerNeed=new HouseholdNeedScores(3,0,0,0,0,0);
 var otherNeed=new HouseholdNeedScores(0,3,0,0,0,0);
 await AttestFixture(proofOrg.Id,proofManagerAccount,account=>account==buyer?(province,(Guid?)city,buyerNeed):(otherProvince,(Guid?)null,otherNeed));
 var promotedAllocation=await CommitFixture(promotedService,promotedProgram.GetProperty("Id").GetGuid(),10000,buyer,stranger);


 Assert.Equal(promotedProfile.Version,promotedAllocation.GetProperty("formulaVersion").GetString());
 Assert.Equal(promotedProposalId,promotedAllocation.GetProperty("runtimeProposalId").GetGuid());
 Assert.Equal(7L,promotedAllocation.GetProperty("runtimeProfileSequence").GetInt64());
 var promotedGrants=promotedAllocation.GetProperty("grants").EnumerateArray().ToArray();
 var buyerWeight=buyerGeography*promotedProfile.Factor(buyerNeed);
 var otherWeight=otherGeography*promotedProfile.Factor(otherNeed);
 var denominator=buyerWeight+otherWeight;
 var expectedBuyer=checked((long)decimal.Floor(10000m*buyerWeight/denominator));
 var expectedOther=checked((long)decimal.Floor(10000m*otherWeight/denominator));
 Assert.Equal(4637L,expectedBuyer);
 Assert.Equal(5362L,expectedOther);
 Assert.Equal(expectedBuyer,promotedGrants.Single(g=>g.GetProperty("AccountId").GetGuid()==buyer).GetProperty("GrantedRial").GetInt64());
 Assert.Equal(expectedOther,promotedGrants.Single(g=>g.GetProperty("AccountId").GetGuid()==stranger).GetProperty("GrantedRial").GetInt64());
 Assert.Equal(10000L-expectedBuyer-expectedOther,
  promotedAllocation.GetProperty("unallocatedRial").GetInt64());

 // Ordinary customer profile needs only a verified mobile and name. Personal ID cannot enter this command.
 Assert.Equal("BUYER_NAME_REQUIRED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"}))).Message);
 await Assert.ThrowsAsync<ArgumentException>(()=>Command(buyer,"SAVE_BUYER_NAME",new{name="CI Buyer",nationalId="not-accepted",expectedVersion=0}));
 foreach(var account in new[]{buyer,stranger})await Command(account,"SAVE_BUYER_NAME",new{name="CI Customer",expectedVersion=0});
 Assert.Equal("BUYER_COMPANY_REQUIRED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="LEGAL",fulfillmentMode="PICKUP"}))).Message);
 var expiredProof=await db.Documents.SingleAsync(d=>d.Kind=="SUPPORT_IDENTITY_PROOF"&&d.OwnerId==buyer);var originalProof=expiredProof.Body;var originalIdentityProof=JsonSerializer.Deserialize<SupportIdentityProof>(originalProof)!;expiredProof.Body=JsonSerializer.Serialize(originalIdentityProof with{ExpiresAtUtc=clock.UtcNow});expiredProof.Revision++;await db.SaveChangesAsync();
 var initialBuyerProfile=JsonSerializer.SerializeToElement(await service.BuyerProfileAsync(buyer,CancellationToken.None));
 Assert.Equal("VERIFICATION_REQUIRED",initialBuyerProfile.GetProperty("supportiveCreditIdentity").GetString());
 Assert.DoesNotContain("nationalId",initialBuyerProfile.GetRawText());
 var tempAddressId=Guid.NewGuid();
 await Command(buyer,"SAVE_ADDRESS",new{addressId=tempAddressId,cityId=city,text="CI temporary",latitude=35m,longitude=51m});
 var tempQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId=tempAddressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 await Command(buyer,"SAVE_ADDRESS",new{addressId=tempAddressId,cityId=city,text="CI changed",latitude=35m,longitude=51m,expectedVersion=1});
 var staleAddressOrder=new{quoteId=tempQuote.GetProperty("Id").GetGuid(),creditGrantId=creditId,unavailableDisposition="KEEP"};
 Assert.Equal("QUOTE_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",staleAddressOrder))).Message);
 var freshTempQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId=tempAddressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 await Command(buyer,"DELETE_ADDRESS",new{addressId=tempAddressId,expectedVersion=2});
 Assert.Equal("QUOTE_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=freshTempQuote.GetProperty("Id").GetGuid(),creditGrantId=creditId,unavailableDisposition="KEEP"}))).Message);
 var q=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 // A temporary intake pause is owned by the approved seller, independently
 // versioned, idempotent and distinct from admin suspension and publication.
 var initialIntake=await service.SellerAvailabilityAsync(seller);
 Assert.True(initialIntake.AcceptingOrders);Assert.Equal(0,initialIntake.Version);
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.SellerAvailabilityAsync(stranger));
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(stranger,"SET_SELLER_AVAILABILITY",new{acceptingOrders=false,expectedVersion=0}));
 await Assert.ThrowsAsync<ArgumentException>(()=>Command(seller,"SET_SELLER_AVAILABILITY",new{sellerId=stranger,acceptingOrders=false,expectedVersion=0}));
 var pauseIntakeKey=Guid.NewGuid();var pauseIntakeBody=new{acceptingOrders=false,expectedVersion=0};
 var pausedIntake=await Command(seller,"SET_SELLER_AVAILABILITY",pauseIntakeBody,pauseIntakeKey);
 Assert.False(pausedIntake.GetProperty("AcceptingOrders").GetBoolean());
 Assert.True(JsonElement.DeepEquals(pausedIntake,await Command(seller,"SET_SELLER_AVAILABILITY",pauseIntakeBody,pauseIntakeKey)));
 Assert.Equal("IDEMPOTENCY_PAYLOAD_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SET_SELLER_AVAILABILITY",new{acceptingOrders=true,expectedVersion=0},pauseIntakeKey))).Message);
 Assert.Equal("SELLER_AVAILABILITY_VERSION_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SET_SELLER_AVAILABILITY",new{acceptingOrders=true,expectedVersion=0}))).Message);
 Assert.Empty(JsonSerializer.SerializeToElement(await service.PublicOffers(product,1,CancellationToken.None)).GetProperty("items").EnumerateArray());
 Assert.Empty(JsonSerializer.SerializeToElement(await service.PublicServiceListings(serviceProduct,1,CancellationToken.None)).GetProperty("items").EnumerateArray());
 Assert.Empty(JsonSerializer.SerializeToElement(await service.ComparisonAsync(buyer,addressId)).EnumerateArray());
 Assert.Empty(JsonSerializer.SerializeToElement(await service.LocalCatalogAsync(buyer,addressId,null,null,null,null,false,null,1,CancellationToken.None)).GetProperty("items").EnumerateArray());
 Assert.Single(JsonSerializer.SerializeToElement(await service.ReadAsync(seller,"OFFER",null,1,view:"SELLER")).GetProperty("items").EnumerateArray());
 Assert.Single(JsonSerializer.SerializeToElement(await service.ReadAsync(seller,"SERVICE_LISTING",null,1,view:"SELLER")).GetProperty("items").EnumerateArray());
 Assert.Equal("SELLER_NOT_ACCEPTING_ORDERS",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"}))).Message);
 var prePauseQuote=q.GetProperty("Id").GetGuid();
 Assert.Equal("SELLER_NOT_ACCEPTING_ORDERS",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=prePauseQuote,creditGrantId=creditId,unavailableDisposition="KEEP"}))).Message);
 var resumedIntake=await Command(seller,"SET_SELLER_AVAILABILITY",new{acceptingOrders=true,expectedVersion=1});
 Assert.True(resumedIntake.GetProperty("AcceptingOrders").GetBoolean());Assert.Equal(2,resumedIntake.GetProperty("Version").GetInt32());
 Assert.Equal("QUOTE_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=prePauseQuote,creditGrantId=creditId,unavailableDisposition="KEEP"}))).Message);
 Assert.Single(JsonSerializer.SerializeToElement(await service.PublicOffers(product,1,CancellationToken.None)).GetProperty("items").EnumerateArray());
 q=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 // Client-supplied identity assertions cannot enable a supportive grant after proof expiry.
 Assert.Equal("SUPPORT_IDENTITY_REQUIRED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=q.GetProperty("Id").GetGuid(),creditGrantId=creditId,unavailableDisposition="KEEP",confirmUnavailable=true,nationalId="not-accepted",verified=true}))).Message);
 Assert.Empty(JsonSerializer.SerializeToElement(await service.ReadAsync(buyer,"CREDIT",null,1,view:"BUYER")).GetProperty("items").EnumerateArray());
 expiredProof=await db.Documents.SingleAsync(d=>d.Kind=="SUPPORT_IDENTITY_PROOF"&&d.OwnerId==buyer);expiredProof.Body=originalProof;expiredProof.Revision++;await db.SaveChangesAsync();
 Assert.Equal("VERIFIED",JsonSerializer.SerializeToElement(await service.BuyerProfileAsync(buyer,CancellationToken.None)).GetProperty("supportiveCreditIdentity").GetString());
 // Requests claiming unavailable payment sources cannot change funds, stock or order state.
 var creditBefore=JsonSerializer.Deserialize<CreditGrant>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==creditId)).Body)!.AvailableRial;
 var quoteBefore=q.GetProperty("Id").GetGuid();
 Assert.Equal("KALABARG_UNAVAILABLE",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=quoteBefore,creditGrantId=creditId,unavailableDisposition="KEEP",kalabargAmountRial=100}))).Message);
 Assert.Equal("KALABARG_UNAVAILABLE",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=quoteBefore,creditGrantId=creditId,unavailableDisposition="KEEP",kalabargCode="test-code"}))).Message);
 Assert.Equal("BNPL_UNAVAILABLE",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=quoteBefore,creditGrantId=creditId,unavailableDisposition="KEEP",bnplAmountRial=100}))).Message);
 Assert.Equal("DISCOUNT_UNAVAILABLE",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=quoteBefore,creditGrantId=creditId,unavailableDisposition="KEEP",discountCode="UNVERIFIED"}))).Message);
 Assert.Equal("PAYMENT_REQUIRED_PROVIDER_UNCONFIGURED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=quoteBefore,creditGrantId=creditId,unavailableDisposition="KEEP",creditAmountRial=100,walletAmountRial=0}))).Message);
 Assert.Equal(creditBefore,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==creditId)).Body)!.AvailableRial);
 var key=Guid.NewGuid();var input=new{quoteId=q.GetProperty("Id").GetGuid(),creditGrantId=creditId,unavailableDisposition="KEEP",confirmUnavailable=true};
 var publishedProduct=await catalog.Products.SingleAsync(p=>p.Id==product);publishedProduct.State=PublicationStates.Draft;await catalog.SaveChangesAsync();
 Assert.Empty(JsonSerializer.SerializeToElement(
  await service.PublicOffers(product,1,CancellationToken.None))
  .GetProperty("items").EnumerateArray());
 var unpublishedConflict=await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",input,key));Assert.Equal("PRODUCT_NOT_PUBLISHED",unpublishedConflict.Message);
 Assert.Equal(10000,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==creditId)).Body)!.AvailableRial);
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=0});
 publishedProduct.State=PublicationStates.Published;await catalog.SaveChangesAsync();
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=2});
 Assert.Equal("QUOTE_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",input,key))).Message);
 // Price or stock changes after a quote are never silently accepted or charged.
 var stalePriceQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 var oldOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 await Command(seller,"SAVE_OFFER",new{offerId,productId=product,priceRial=1200,stock=oldOffer.Stock,expectedVersion=oldOffer.Version});
 var stalePriceId=stalePriceQuote.GetProperty("Id").GetGuid();
 Assert.Equal("QUOTE_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=stalePriceId,creditGrantId=creditId,unavailableDisposition="KEEP"}))).Message);
 Assert.Equal(creditBefore,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==creditId)).Body)!.AvailableRial);
 var repricedOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 Assert.Equal(oldOffer.Stock,repricedOffer.Stock);
 var newPriceQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 Assert.Equal(2400L,newPriceQuote.GetProperty("ItemsTotalRial").GetInt64());
 await Command(seller,"SAVE_OFFER",new{offerId,productId=product,priceRial=1000,stock=oldOffer.Stock,expectedVersion=repricedOffer.Version});
 q=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 input=new{quoteId=q.GetProperty("Id").GetGuid(),creditGrantId=creditId,unavailableDisposition="KEEP",confirmUnavailable=true};
 var issuerMissingService=new CommerceService(db,catalog,sellers,geo,identity,roles,clock,new BaselineAllocationRuntimeProfileProvider());
 Assert.Equal("INVOICE_ISSUER_UNCONFIGURED",(await Assert.ThrowsAsync<CommerceConflict>(()=>issuerMissingService.ExecuteAsync(buyer,Guid.NewGuid(),"PLACE_ORDER",JsonSerializer.SerializeToElement(input)))).Message);
 Assert.Equal(creditBefore,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==creditId)).Body)!.AvailableRial);
 Assert.Empty(await db.Documents.AsNoTracking().Where(d=>d.OwnerId==buyer&&d.Kind=="PURCHASE_INVOICE").ToListAsync());
 var order=await Command(buyer,"PLACE_ORDER",input,key);var retry=await Command(buyer,"PLACE_ORDER",input,key);Assert.Equal(order.GetProperty("Id").GetGuid(),retry.GetProperty("Id").GetGuid());
 Assert.Matches("^[1-9][0-9]{11}$",order.GetProperty("TrackingCode").GetString()!);Assert.Equal(1000L,order.GetProperty("InvoiceNumber").GetInt64());Assert.True(JsonElement.DeepEquals(order,retry));
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=input.quoteId,creditGrantId=creditId,unavailableDisposition="REMOVE"},key));
 Assert.Equal("CI product",order.GetProperty("Items")[0].GetProperty("ProductName").GetString());
 // A later address edit must leave the order's historical address unchanged.
 var editedAddress=await Command(buyer,"SAVE_ADDRESS",new{addressId,cityId=city,text="CI updated address",label="home",latitude=35m,longitude=51m,expectedVersion=1});
 Assert.Equal(2,editedAddress.GetProperty("Version").GetInt32());
 var historical=JsonSerializer.Deserialize<Order>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==order.GetProperty("Id").GetGuid())).Body)!;
 Assert.Equal("CI only",historical.Address.Text);

 var smsOrderId=order.GetProperty("Id").GetGuid();
 var receiptPersonal=JsonSerializer.SerializeToElement(await service.PurchaseInvoiceAsync(buyer,smsOrderId,CancellationToken.None));
 Assert.Equal("ISSUED",receiptPersonal.GetProperty("state").GetString());
 Assert.Equal(order.GetProperty("TrackingCode").GetString(),receiptPersonal.GetProperty("trackingCode").GetString());Assert.Equal(1000L,receiptPersonal.GetProperty("number").GetInt64());
 Assert.Equal("PERSONAL",receiptPersonal.GetProperty("purchaseType").GetString());
 Assert.Equal("NOT_RECORDED",receiptPersonal.GetProperty("taxRegistrationState").GetString());
 Assert.Equal("CI Hana legal issuer",receiptPersonal.GetProperty("issuer").GetProperty("legalName").GetString());
 Assert.Equal(JsonValueKind.Null,receiptPersonal.GetProperty("issuer").GetProperty("stampPngBase64").ValueKind);
 Assert.Equal("CI",receiptPersonal.GetProperty("seller").GetProperty("name").GetString());
 Assert.Equal("CI",receiptPersonal.GetProperty("seller").GetProperty("address").GetString());
 Assert.Equal(JsonValueKind.Null,receiptPersonal.GetProperty("seller").GetProperty("legalNationalId").ValueKind);
 Assert.DoesNotContain("0013549829",receiptPersonal.GetRawText());
 Assert.Equal("CI only",receiptPersonal.GetProperty("buyerAddress").GetString());
 Assert.Equal(JsonValueKind.Null,receiptPersonal.GetProperty("company").ValueKind);
 Assert.Equal(order.GetProperty("TotalRial").GetInt64(),receiptPersonal.GetProperty("totalRial").GetInt64());
 await Assert.ThrowsAsync<CommerceMissing>(()=>service.PurchaseInvoiceAsync(stranger,smsOrderId,CancellationToken.None));
 var receiptSeller=JsonSerializer.SerializeToElement(await service.SellerPurchaseInvoiceAsync(seller,smsOrderId,CancellationToken.None));
 Assert.Equal(receiptPersonal.GetRawText(),receiptSeller.GetRawText());
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.SellerPurchaseInvoiceAsync(stranger,smsOrderId,CancellationToken.None));
 await Assert.ThrowsAsync<CommerceMissing>(()=>service.SellerPurchaseInvoiceAsync(seller,Guid.NewGuid(),CancellationToken.None));
 await Assert.ThrowsAsync<CommerceMissing>(()=>service.PurchaseInvoiceAsync(seller,smsOrderId,CancellationToken.None));

 var thankYou=Assert.Single(await db.Journal.AsNoTracking().Where(j=>j.ResourceId==smsOrderId&&j.Event=="CUSTOMER_SMS_INTENT").ToListAsync());
 var sms=JsonSerializer.Deserialize<JsonElement>(thankYou.Body);
 Assert.Equal("PURCHASE_THANK_YOU",sms.GetProperty("purpose").GetString());
 Assert.Equal("NOT_SENT_PROVIDER_DISABLED",sms.GetProperty("state").GetString());
 Assert.Equal(buyer,sms.GetProperty("recipientAccountId").GetGuid());
 var orderId=order.GetProperty("Id").GetGuid();await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(stranger,"CANCEL_ORDER",new{orderId,expectedVersion=1}));
 Assert.Equal("CANCELLATION_CONFIRMATION_REQUIRED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CANCEL_ORDER",new{orderId,expectedVersion=1}))).Message);
 var cancellation=new{orderId,expectedVersion=1,confirmCancellation=true,cashRefundRial=order.GetProperty("CashPaidRial").GetInt64(),creditRefundRial=order.GetProperty("CreditPaidRial").GetInt64()};
 Assert.Equal("CANCELLATION_REFUND_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CANCEL_ORDER",new{orderId,expectedVersion=1,confirmCancellation=true,cashRefundRial=cancellation.cashRefundRial+1,creditRefundRial=cancellation.creditRefundRial}))).Message);
 var cancelKey=Guid.NewGuid();await Command(buyer,"CANCEL_ORDER",cancellation,cancelKey);await Command(buyer,"CANCEL_ORDER",cancellation,cancelKey);
 var credit=JsonSerializer.Deserialize<CreditGrant>((await db.Documents.SingleAsync(d=>d.Id==creditId)).Body)!;Assert.Equal(10000,credit.AvailableRial);
 // Store-initiated cancellation uses the same atomic refund transaction, but not a customer authorization.
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=1});
 var sellerCancelQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 var sellerCancelOrder=await Command(buyer,"PLACE_ORDER",new{quoteId=sellerCancelQuote.GetProperty("Id").GetGuid(),creditGrantId=creditId,unavailableDisposition="KEEP"});
 var sellerCancelId=sellerCancelOrder.GetProperty("Id").GetGuid();
 await Command(seller,"SET_SELLER_AVAILABILITY",new{acceptingOrders=false,expectedVersion=2});
 Assert.Equal("PAID",JsonSerializer.Deserialize<Order>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==sellerCancelId)).Body)!.State);
 Assert.Contains(JsonSerializer.SerializeToElement(await service.ReadAsync(seller,"ORDER",null,1,view:"SELLER")).GetProperty("items").EnumerateArray(),o=>o.GetProperty("Id").GetGuid()==sellerCancelId);
 var sellerCancellation=new{orderId=sellerCancelId,expectedVersion=1,state="CANCELLED",reason="STORE_CLOSED"};
 var cancelOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(stranger,"SELLER_ORDER_STATE",sellerCancellation));
 await Assert.ThrowsAsync<ArgumentException>(()=>Command(seller,"SELLER_ORDER_STATE",new{orderId=sellerCancelId,expectedVersion=1,state="CANCELLED"}));
 var sellerCancelKey=Guid.NewGuid();
 var sellerCancelled=await Command(seller,"SELLER_ORDER_STATE",sellerCancellation,sellerCancelKey);
 Assert.Equal("CANCELLED",sellerCancelled.GetProperty("State").GetString());
 Assert.Equal("SELLER",sellerCancelled.GetProperty("CancelledBy").GetString());
 Assert.Equal("STORE_CLOSED",sellerCancelled.GetProperty("CancellationReason").GetString());
 Assert.Equal("REFUNDED",sellerCancelled.GetProperty("RefundState").GetString());
 Assert.True(JsonElement.DeepEquals(sellerCancelled,await Command(seller,"SELLER_ORDER_STATE",sellerCancellation,sellerCancelKey)));
 Assert.Equal("CANCEL_CUTOFF_PASSED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SELLER_ORDER_STATE",new{orderId=sellerCancelId,expectedVersion=2,state="CANCELLED",reason="STORE_CLOSED"}))).Message);
 Assert.Equal("CANCEL_CUTOFF_PASSED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CANCEL_ORDER",new{orderId=sellerCancelId,expectedVersion=2}))).Message);
 Assert.Equal(cancelOffer.Stock+1,JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!.Stock);
 Assert.Equal(10000L,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==creditId)).Body)!.AvailableRial);
 var sellerCancelledNotifications=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="NOTIFICATION"&&d.OwnerId==buyer).ToListAsync()).Select(d=>JsonSerializer.Deserialize<CommerceNotification>(d.Body)!);
 Assert.Single(sellerCancelledNotifications,n=>n.ResourceId==sellerCancelId&&n.Code=="SELLER_ORDER_CANCELLED");
 await Command(seller,"SET_SELLER_AVAILABILITY",new{acceptingOrders=true,expectedVersion=3});
 // New paid pickup, then confirmed receipt and support-approved damage.
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=1});q=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});order=await Command(buyer,"PLACE_ORDER",new{quoteId=q.GetProperty("Id").GetGuid(),creditGrantId=creditId,unavailableDisposition="KEEP"});orderId=order.GetProperty("Id").GetGuid();
 await Command(seller,"SET_SELLER_AVAILABILITY",new{acceptingOrders=false,expectedVersion=4});
 var sellerStateKey=Guid.NewGuid();var sellerStateInput=new{orderId,expectedVersion=1,state="PREPARING"};await Command(seller,"SELLER_ORDER_STATE",sellerStateInput,sellerStateKey);await Command(seller,"SELLER_ORDER_STATE",sellerStateInput,sellerStateKey);await Command(seller,"SELLER_ORDER_STATE",new{orderId,expectedVersion=2,state="READY_FOR_PICKUP"});await Command(buyer,"CONFIRM_PICKUP",new{orderId,expectedVersion=3});
 await Command(seller,"SET_SELLER_AVAILABILITY",new{acceptingOrders=true,expectedVersion=5});
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CANCEL_ORDER",new{orderId,expectedVersion=4}));
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(seller,"SELLER_ORDER_STATE",new{orderId,expectedVersion=4,state="CANCELLED",reason="OTHER"}));
 var image=await Command(buyer,"SAVE_EVIDENCE",new{contentType="image/png",contentBase64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII="});
 var evidenceId=image.GetProperty("evidenceId").GetGuid();
 await Assert.ThrowsAsync<CommerceMissing>(()=>service.EvidenceAsync(stranger,evidenceId,default));

 // An unreferenced owner image can be discarded idempotently, but another account cannot.
 var orphanImage=await Command(buyer,"SAVE_EVIDENCE",new{contentType="image/png",contentBase64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII="});
 var orphanEvidenceId=orphanImage.GetProperty("evidenceId").GetGuid();
 await Assert.ThrowsAsync<CommerceMissing>(()=>Command(stranger,"DELETE_EVIDENCE",new{evidenceId=orphanEvidenceId}));
 var discardKey=Guid.NewGuid();var discardInput=new{evidenceId=orphanEvidenceId};
 Assert.True((await Command(buyer,"DELETE_EVIDENCE",discardInput,discardKey)).GetProperty("deleted").GetBoolean());
 Assert.True((await Command(buyer,"DELETE_EVIDENCE",discardInput,discardKey)).GetProperty("deleted").GetBoolean());
 Assert.False(await db.Documents.AsNoTracking().AnyAsync(d=>d.Id==orphanEvidenceId&&d.Kind=="EVIDENCE"));

 var incident=await Command(buyer,"REPORT_INCIDENT",new{orderId,orderItemId=order.GetProperty("Items")[0].GetProperty("Id").GetGuid(),type="DAMAGED_ITEM",quantity=1,evidenceId});var incidentId=incident.GetProperty("Id").GetGuid();
 var evidenceInUse=await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"DELETE_EVIDENCE",new{evidenceId}));
 Assert.Equal("EVIDENCE_IN_USE",evidenceInUse.Message);
 await Command(admin,"DECIDE_INCIDENT",new{incidentId,decision="APPROVE",reason="CI reviewed evidence"});
 var contactKey=Guid.NewGuid();var contactInput=new{incidentId,evidenceReference="CI first-call log"};await Command(seller,"RETURN_CONTACT",contactInput,contactKey);await Command(seller,"RETURN_CONTACT",contactInput,contactKey);
 var visitKey=Guid.NewGuid();var visitInput=new{incidentId,evidenceReference="CI door-visit log"};await Command(seller,"RETURN_VISIT",visitInput,visitKey);await Command(seller,"RETURN_VISIT",visitInput,visitKey);
 var stored=JsonSerializer.Deserialize<CreditGrant>((await db.Documents.SingleAsync(d=>d.Id==creditId)).Body)!;Assert.Equal(10000,stored.AvailableRial);
 clock.UtcNow=clock.UtcNow.AddHours(2);
 Assert.Equal(1,(await Command(admin,"ASSESS_RETURN_SLA",new{})).GetProperty("assessed").GetInt32());
 Assert.Equal(0,(await Command(admin,"ASSESS_RETURN_SLA",new{})).GetProperty("assessed").GetInt32());
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(stranger,"ASSESS_RETURN_SLA",new{}));
 var late=JsonSerializer.Deserialize<Incident>((await db.Documents.SingleAsync(d=>d.Id==incidentId)).Body)!;Assert.True(late.PenaltyApplied);Assert.Null(late.CollectedAtUtc);
 Assert.True(await db.Journal.AnyAsync(j=>j.ActorId==buyer&&j.Event=="PLACE_ORDER"));
 // Content moderation and permission revocation must not be bypassed by cached results.
 var content=await Command(admin,"SAVE_CONTENT",new{slug="ci-policy",title="Policy",text="CI text",expectedVersion=0});
 Assert.Null(await service.PublicContent("ci-policy",default));
 await Command(admin,"PUBLISH_CONTENT",new{contentId=content.GetProperty("Id").GetGuid(),expectedVersion=1,published=true});Assert.NotNull(await service.PublicContent("ci-policy",default));
 await Command(admin,"SET_STAFF_PERMISSION",new{accountId=stranger,permission="FINANCE",active=true});
 var feeKey=Guid.NewGuid();var feeInput=new{version="ci-fee-v1",fixedInvoiceFeeRial=0,approvalReference="ci-approved-policy"};await Command(stranger,"SET_FEE_POLICY",feeInput,feeKey);
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(stranger,"REPLY_TICKET",new{}));
 await Command(admin,"SET_STAFF_PERMISSION",new{accountId=stranger,permission="FINANCE",active=false});
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(stranger,"SET_FEE_POLICY",feeInput,feeKey));

 // Exercise shipping HTTP authorization and independent DB contexts for the last-stock race.
 var tokens=new Dictionary<Guid,string>();foreach(var account in new[]{admin,seller,buyer,stranger}) {
  var token=SessionTokenCodec.Generate();SessionTokenCodec.TryComputeDigest(token,out var digest);tokens[account]=token;
  identity.AuthSessions.Add(new(){Id=Guid.NewGuid(),AccountId=account,TokenDigest=digest,IssuedAtUtc=DateTimeOffset.UtcNow.AddMinutes(-1),ExpiresAtUtc=DateTimeOffset.UtcNow.AddHours(1)});
 }await identity.SaveChangesAsync();
 using var factory=new WebApplicationFactory<Program>().WithWebHostBuilder(b=>{
  b.ConfigureServices(services=>{
   services.RemoveAll<HanaIdentityDbContext>();services.AddScoped(_=>new HanaIdentityDbContext(new DbContextOptionsBuilder<HanaIdentityDbContext>().UseNpgsql(connection).Options));
   services.RemoveAll<HanaCatalogDbContext>();services.AddScoped(_=>new HanaCatalogDbContext(new DbContextOptionsBuilder<HanaCatalogDbContext>().UseNpgsql(connection).Options));
   services.RemoveAll<HanaSellerDbContext>();services.AddScoped(_=>new HanaSellerDbContext(new DbContextOptionsBuilder<HanaSellerDbContext>().UseNpgsql(connection).Options));
   services.RemoveAll<HanaGeographyDbContext>();services.AddScoped(_=>new HanaGeographyDbContext(new DbContextOptionsBuilder<HanaGeographyDbContext>().UseNpgsql(connection).Options));
   services.RemoveAll<HanaCommerceDbContext>();services.AddScoped(_=>Context(connection));
   services.RemoveAll<Hana.Infrastructure.Organization.OrganizationRecipientCryptography>();services.AddSingleton(new Hana.Infrastructure.Organization.OrganizationRecipientCryptography(Enumerable.Repeat((byte)39,32).ToArray()));
  });
  b.UseEnvironment("Development");b.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:IdentityDb"]=connection,["ConnectionStrings:CommerceDb"]=connection,["Commerce:InvoiceIssuer:LegalName"]="CI Hana legal issuer",["Organization:RecipientKeyBase64"]=Convert.ToBase64String(Enumerable.Repeat((byte)39,32).ToArray())}));
 });
 using var anonymous=factory.CreateClient();using var customer=factory.CreateClient();using var other=factory.CreateClient();using var operatorClient=factory.CreateClient();using var storeClient=factory.CreateClient();
 customer.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",tokens[buyer]);other.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",tokens[stranger]);operatorClient.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",tokens[admin]);storeClient.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",tokens[seller]);
 async Task<HttpResponseMessage> Post(HttpClient client,string action,object body,Guid? commandId=null){using var request=new HttpRequestMessage(HttpMethod.Post,"/api/v1/commerce/commands/"+action){Content=JsonContent.Create(body)};request.Headers.Add("Idempotency-Key",(commandId??Guid.NewGuid()).ToString());return await client.SendAsync(request);}
 async Task<HttpResponseMessage> PostPath(HttpClient client,string path,object body,Guid? commandId=null){using var request=new HttpRequestMessage(HttpMethod.Post,path){Content=JsonContent.Create(body)};request.Headers.Add("Idempotency-Key",(commandId??Guid.NewGuid()).ToString());return await client.SendAsync(request);}
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync("/api/v1/commerce/resources/ORDER")).StatusCode);
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync("/api/v1/orders")).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await anonymous.GetAsync("/api/v1/content/ci-policy")).StatusCode);
 var publicOffers=await anonymous.GetAsync("/api/v1/offers?productId="+product);Assert.Equal(HttpStatusCode.OK,publicOffers.StatusCode);Assert.Single((await publicOffers.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Equal(HttpStatusCode.BadRequest,(await anonymous.GetAsync("/api/v1/offers?page=0")).StatusCode);
 var publicServices=await anonymous.GetAsync("/api/v1/service-listings?productId="+serviceProduct);
 Assert.Equal(HttpStatusCode.OK,publicServices.StatusCode);
 var publicServiceBody=await publicServices.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Single(publicServiceBody.GetProperty("items").EnumerateArray());
 Assert.Equal("CI weekdays 9-17",publicServiceBody.GetProperty("items")[0].GetProperty("availabilityNote").GetString());
 Assert.Equal(HttpStatusCode.BadRequest,(await anonymous.GetAsync("/api/v1/service-listings?page=0")).StatusCode);
 var sellerServices=await storeClient.GetAsync("/api/v1/seller/service-listings?page=1");
 Assert.Equal(HttpStatusCode.OK,sellerServices.StatusCode);
 Assert.Contains((await sellerServices.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),
  x=>x.GetProperty("Id").GetGuid()==serviceListingId);
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(customer,"SAVE_SERVICE_LISTING",new{
  listingId=Guid.NewGuid(),productId=serviceProduct,priceRial=1,
  availabilityNote="bad",expectedVersion=0})).StatusCode);

 // Seller catalog proposals are private support documents, not public catalog mutations.
 using(var photoSurface=SkiaSharp.SKSurface.Create(new SkiaSharp.SKImageInfo(16,16))){
  photoSurface.Canvas.Clear(SkiaSharp.SKColors.Coral);
  using var photoImage=photoSurface.Snapshot();using var photoData=photoImage.Encode(SkiaSharp.SKEncodedImageFormat.Jpeg,85);
  var photoBase64=Convert.ToBase64String(photoData.ToArray());
  var catalogProposal=new{productId=product,name="CI product",details="Photo of real package",photoBase64};
  var catalogPath="/api/v1/seller/catalog-requests";var catalogKey=Guid.NewGuid();
  var catalogProductCount=await catalog.Products.CountAsync();
  Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(customer,catalogPath,catalogProposal)).StatusCode);
  var catalogReply=await PostPath(storeClient,catalogPath,catalogProposal,catalogKey);
  Assert.Equal(HttpStatusCode.OK,catalogReply.StatusCode);
  var catalogTicket=await catalogReply.Content.ReadFromJsonAsync<JsonElement>();
  Assert.Equal("OPEN",catalogTicket.GetProperty("State").GetString());
  Assert.Equal(product,catalogTicket.GetProperty("CatalogProductId").GetGuid());
  var photoId=catalogTicket.GetProperty("CatalogEvidenceId").GetGuid();var proposalId=catalogTicket.GetProperty("Id").GetGuid();
  var repeated=await PostPath(storeClient,catalogPath,catalogProposal,catalogKey);
  Assert.Equal(HttpStatusCode.OK,repeated.StatusCode);
  Assert.True(JsonElement.DeepEquals(catalogTicket,await repeated.Content.ReadFromJsonAsync<JsonElement>()));
  Assert.Equal(catalogProductCount,await catalog.Products.CountAsync());
  Assert.Single(await db.Documents.AsNoTracking().Where(d=>d.Id==photoId&&d.OwnerId==seller&&d.Kind=="EVIDENCE").ToListAsync());
  Assert.Single(await db.Documents.AsNoTracking().Where(d=>d.Id==proposalId&&d.OwnerId==seller&&d.Kind=="TICKET").ToListAsync());
  Assert.Equal(HttpStatusCode.OK,(await storeClient.GetAsync("/api/v1/evidence/"+photoId)).StatusCode);
  Assert.Equal(HttpStatusCode.OK,(await operatorClient.GetAsync("/api/v1/evidence/"+photoId)).StatusCode);
  Assert.Equal(HttpStatusCode.NotFound,(await other.GetAsync("/api/v1/evidence/"+photoId)).StatusCode);
  Assert.Equal(HttpStatusCode.Conflict,(await Post(storeClient,"DELETE_EVIDENCE",new{evidenceId=photoId})).StatusCode);
  var missingProduct=await PostPath(storeClient,catalogPath,new{productId=(Guid?)null,name="New CI item",details="New reviewed identity",photoBase64});
  Assert.Equal(HttpStatusCode.OK,missingProduct.StatusCode);
  Assert.Equal(JsonValueKind.Null,(await missingProduct.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("CatalogProductId").ValueKind);
  Assert.Equal(catalogProductCount,await catalog.Products.CountAsync());
  var invalid=await PostPath(storeClient,catalogPath,new{productId=product,name="CI product",details="Invalid image",photoBase64="AAAAAAAABBBBBBBBBBBB"});
  Assert.Equal(HttpStatusCode.BadRequest,invalid.StatusCode);
  Assert.DoesNotContain(photoBase64,(await db.Journal.AsNoTracking().SingleAsync(j=>j.ActorId==seller&&j.CommandId==catalogKey)).Body);
  // Catalog review preserves the original seller support thread, requires a
  // current manager and an exact published reference, not a generic outcome.
  Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/workforce/catalog/requests")).StatusCode);
  Assert.Equal(HttpStatusCode.OK,(await operatorClient.GetAsync("/api/v1/workforce/catalog/requests/"+proposalId+"/evidence")).StatusCode);
  Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/workforce/catalog/requests/"+proposalId+"/evidence")).StatusCode);
  var pendingRequests=await (await operatorClient.GetAsync("/api/v1/workforce/catalog/requests?state=PENDING")).Content.ReadFromJsonAsync<JsonElement>();
  var listed=Assert.Single(pendingRequests.GetProperty("items").EnumerateArray().Where(x=>x.GetProperty("requestId").GetGuid()==proposalId));
  var reviewVersion=listed.GetProperty("version").GetInt32();
  Assert.Equal("CI product",listed.GetProperty("requestedName").GetString());
  Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"REPLY_TICKET",new{ticketId=proposalId,reply="Generic close",outcomeConfirmed=true})).StatusCode);
  Assert.Equal(HttpStatusCode.Forbidden,(await Post(customer,"REVIEW_CATALOG_REQUEST",new{requestId=proposalId,expectedVersion=reviewVersion,decision="CORRECTION",productId=(Guid?)null,note="CI correction"})).StatusCode);
  var correction=await Post(operatorClient,"REVIEW_CATALOG_REQUEST",new{requestId=proposalId,expectedVersion=reviewVersion,decision="CORRECTION",productId=(Guid?)null,note="CI correction"});
  Assert.Equal(HttpStatusCode.OK,correction.StatusCode);
  Assert.Equal("CORRECTION",(await correction.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
  Assert.Equal(HttpStatusCode.OK,(await Post(storeClient,"FOLLOWUP_TICKET",new{ticketId=proposalId,message="CI corrected details"})).StatusCode);
  var currentRequest=await db.Documents.AsNoTracking().SingleAsync(d=>d.Kind=="TICKET"&&d.Id==proposalId);
  Assert.Equal("PENDING",JsonSerializer.Deserialize<SupportTicket>(currentRequest.Body)!.CatalogReviewState);
  Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"REVIEW_CATALOG_REQUEST",new{requestId=proposalId,expectedVersion=currentRequest.Revision,decision="LINK_EXISTING",productId=serviceProduct,note="Wrong product"})).StatusCode);
  var linked=await Post(operatorClient,"REVIEW_CATALOG_REQUEST",new{requestId=proposalId,expectedVersion=currentRequest.Revision,decision="LINK_EXISTING",productId=product,note="Verified existing reference"});
  Assert.Equal(HttpStatusCode.OK,linked.StatusCode);
  Assert.Equal("APPROVED",(await linked.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
  Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"REVIEW_CATALOG_REQUEST",new{requestId=proposalId,expectedVersion=currentRequest.Revision,decision="REJECT",productId=(Guid?)null,note="Stale"})).StatusCode);
  Assert.Equal(catalogProductCount,await catalog.Products.CountAsync());

 }

 // Suspension changes SELLER RBAC atomically, keeps activation/history, and
 // removes both goods/services from public browse until explicit reactivation.
 var suspensionKey=Guid.NewGuid();
 var currentSellerRevision=(await sellers.RegistrationDrafts.AsNoTracking()
  .SingleAsync(x=>x.AccountId==seller)).Revision;
 var suspensionPath="/api/v1/admin/seller-applications/"+seller+"/suspend";
 var suspensionBody=new{revision=currentSellerRevision,reason="CI compliance suspension"};
 var suspended=await PostPath(operatorClient,suspensionPath,suspensionBody,suspensionKey);
 Assert.Equal(HttpStatusCode.OK,suspended.StatusCode);
 Assert.True((await suspended.Content.ReadFromJsonAsync<JsonElement>())
  .GetProperty("sellerSuspended").GetBoolean());
 var suspendedReplay=await PostPath(operatorClient,suspensionPath,suspensionBody,suspensionKey);
 Assert.Equal(HttpStatusCode.OK,suspendedReplay.StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await storeClient.GetAsync("/api/v1/seller/access")).StatusCode);
 identity.ChangeTracker.Clear();
 Assert.False(await identity.RoleAssignments.AsNoTracking().AnyAsync(
  x=>x.AccountId==seller&&x.Role==HanaRoles.Seller));
 // A mistaken RBAC re-grant must not bypass the independent open-suspension
 // boundary in seller access, public browse, or commerce mutations.
 identity.RoleAssignments.Add(new(){
  AccountId=seller,Role=HanaRoles.Seller,GrantedAtUtc=clock.UtcNow});
 await identity.SaveChangesAsync();
 Assert.Equal(HttpStatusCode.Forbidden,(await storeClient.GetAsync("/api/v1/seller/access")).StatusCode);
 Assert.Empty((await (await anonymous.GetAsync("/api/v1/offers?productId="+product))
  .Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Empty((await (await anonymous.GetAsync("/api/v1/service-listings?productId="+serviceProduct))
  .Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(storeClient,"SAVE_SERVICE_LISTING",new{
  listingId=serviceListingId,productId=serviceProduct,priceRial=2700,
  availabilityNote="suspended",expectedVersion=2})).StatusCode);
 Assert.Single(await sellers.SellerActivations.AsNoTracking()
  .Where(x=>x.ApplicationAccountId==seller).ToListAsync());

 var reactivateKey=Guid.NewGuid();
 var restoreRevision=(await sellers.RegistrationDrafts.AsNoTracking()
  .SingleAsync(x=>x.AccountId==seller)).Revision;
 var reactivated=await PostPath(operatorClient,
  "/api/v1/admin/seller-applications/"+seller+"/restore",
  new{revision=restoreRevision},reactivateKey);
 Assert.Equal(HttpStatusCode.OK,reactivated.StatusCode);
 Assert.False((await reactivated.Content.ReadFromJsonAsync<JsonElement>())
  .GetProperty("sellerSuspended").GetBoolean());
 var sellerPanelIdentityResponse=await storeClient.GetAsync("/api/v1/seller/access");Assert.Equal(HttpStatusCode.OK,sellerPanelIdentityResponse.StatusCode);var sellerPanelIdentity=await sellerPanelIdentityResponse.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("CI",sellerPanelIdentity.GetProperty("displayName").GetString());Assert.Equal("مدیر فروشگاه",sellerPanelIdentity.GetProperty("jobTitle").GetString());Assert.DoesNotContain("0013549829",sellerPanelIdentity.GetRawText());
 Assert.Single((await (await anonymous.GetAsync("/api/v1/offers?productId="+product))
  .Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Single((await (await anonymous.GetAsync("/api/v1/service-listings?productId="+serviceProduct))
  .Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Single(await sellers.SellerActivations.AsNoTracking()
  .Where(x=>x.ApplicationAccountId==seller).ToListAsync());
 const string intakePath="/api/v1/seller/availability";
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(intakePath)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(intakePath)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(other,intakePath,new{acceptingOrders=false,expectedVersion=4},Guid.NewGuid())).StatusCode);
 var intakeRead=await (await storeClient.GetAsync(intakePath)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.True(intakeRead.GetProperty("AcceptingOrders").GetBoolean());
 var intakeReadVersion=intakeRead.GetProperty("Version").GetInt32();
 var intakePauseResponse=await PostPath(storeClient,intakePath,new{acceptingOrders=false,expectedVersion=intakeReadVersion},Guid.NewGuid());
 Assert.Equal(HttpStatusCode.OK,intakePauseResponse.StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await storeClient.GetAsync("/api/v1/seller/access")).StatusCode);
 Assert.Empty((await (await anonymous.GetAsync("/api/v1/offers?productId="+product)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Equal(HttpStatusCode.OK,(await storeClient.GetAsync("/api/v1/seller/orders")).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await PostPath(storeClient,intakePath,new{acceptingOrders=true,expectedVersion=intakeReadVersion+1},Guid.NewGuid())).StatusCode);
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync("/api/v1/me/incidents")).StatusCode);
 var buyerIncidents=await customer.GetAsync("/api/v1/me/incidents?page=1");Assert.Equal(HttpStatusCode.OK,buyerIncidents.StatusCode);
 Assert.Single((await buyerIncidents.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 foreach(var client in new[]{other,operatorClient,storeClient}) {var ownIncidents=await client.GetAsync("/api/v1/me/incidents");Assert.Equal(HttpStatusCode.OK,ownIncidents.StatusCode);Assert.Empty((await ownIncidents.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());}
 var photoKey=Guid.NewGuid();var photoBody=new{contentType="image/png",contentBase64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII="};
 async Task<HttpResponseMessage> UploadPhoto(object body) {using var request=new HttpRequestMessage(HttpMethod.Post,"/api/v1/me/evidence"){Content=JsonContent.Create(body)};request.Headers.Add("Idempotency-Key",photoKey.ToString());return await customer.SendAsync(request);}
 var photoResponse=await UploadPhoto(photoBody);Assert.Equal(HttpStatusCode.OK,photoResponse.StatusCode);var savedPhoto=(await photoResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("evidenceId").GetGuid();
 var repeatedPhoto=await UploadPhoto(photoBody);Assert.Equal(HttpStatusCode.OK,repeatedPhoto.StatusCode);Assert.Equal(savedPhoto,(await repeatedPhoto.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("evidenceId").GetGuid());
 Assert.Equal(HttpStatusCode.Conflict,(await UploadPhoto(new{contentType="image/jpeg",contentBase64=photoBody.contentBase64})).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await other.GetAsync("/api/v1/evidence/"+savedPhoto)).StatusCode);
 var discardHttp=await PostPath(customer,"/api/v1/me/evidence/"+savedPhoto+"/discard",new{});
 Assert.Equal(HttpStatusCode.OK,discardHttp.StatusCode);
 Assert.True((await discardHttp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("deleted").GetBoolean());
 Assert.False(await db.Documents.AsNoTracking().AnyAsync(d=>d.Id==savedPhoto&&d.Kind=="EVIDENCE"));
 var ownCredits=await customer.GetAsync("/api/v1/me/credits");Assert.Equal(HttpStatusCode.OK,ownCredits.StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(customer,"CREATE_PROGRAM",new{})).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await other.GetAsync("/api/v1/commerce/resources/ORDER?id="+orderId)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync("/api/v1/support/incidents?page=1")).StatusCode);
 var buyerShippingPath="/api/v1/orders/"+orderId+"/shipping";
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(buyerShippingPath)).StatusCode);
 foreach(var outsider in new[]{other,operatorClient,storeClient})Assert.Equal(HttpStatusCode.NotFound,(await outsider.GetAsync(buyerShippingPath)).StatusCode);
 using var buyerShipping=await customer.GetAsync(buyerShippingPath);
 Assert.Equal(HttpStatusCode.OK,buyerShipping.StatusCode);
 Assert.True(buyerShipping.Headers.CacheControl?.NoStore==true);
 var buyerShippingBody=await buyerShipping.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal(orderId,buyerShippingBody.GetProperty("orderId").GetGuid());
 Assert.Equal("PICKUP",buyerShippingBody.GetProperty("shippingState").GetString());
 Assert.Equal(3,buyerShippingBody.EnumerateObject().Count());

 // Buyer tracking tests exercise the real HTTP entry point, session resolution,
 // PostgreSQL exact-order/mission scope and actual Mono transport over a local
 // synthetic handler. No dispatch, provider credential or external network.
 var deliveryId=Guid.NewGuid();
 var original=JsonSerializer.Deserialize<Order>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==orderId)).Body)!;
 var trackingOrder=original with{Id=deliveryId,FulfillmentMode="DELIVERY",State="PAID",RefundState="NONE",Version=1,ReceivedAtUtc=null,HandoffAtUtc=null,TrackingCode=null,InvoiceNumber=null};
 var trackingDoc=new CommerceDocument{Id=deliveryId,OwnerId=buyer,Kind="ORDER",Revision=1,Body=JsonSerializer.Serialize(trackingOrder)};
 const string trackingRequest="drq_2e23456789abcdef0123456789abcdef";
 const string trackingMission="mis_2e23456789abcdef0123456789abcdef";
 var trackingCorrelation=new MonoDeliveryCorrelation{OrderId=deliveryId,IdempotencyKey=MonoDeliveryCorrelationStore.CreateIdempotencyKey(deliveryId),State=MonoDeliveryCorrelationStates.MissionLinked,DeliveryRequestId=trackingRequest,MissionId=trackingMission,RequestFingerprint=new string('a',64),PreparedAtUtc=DateTimeOffset.UtcNow,UpdatedAtUtc=DateTimeOffset.UtcNow,Revision=3};
 db.Documents.Add(trackingDoc);db.MonoDeliveryCorrelations.Add(trackingCorrelation);await db.SaveChangesAsync();
 var sellerCourierPath="/api/v1/seller/orders/"+deliveryId+"/courier";
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(sellerCourierPath)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync(sellerCourierPath)).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await storeClient.GetAsync("/api/v1/seller/orders/"+Guid.NewGuid()+"/courier")).StatusCode);
 Assert.Equal(HttpStatusCode.BadRequest,(await storeClient.GetAsync(sellerCourierPath+"?missionId=foreign")).StatusCode);
 using(var sellerDisabled=await storeClient.GetAsync(sellerCourierPath)){
  Assert.Equal(HttpStatusCode.OK,sellerDisabled.StatusCode);Assert.True(sellerDisabled.Headers.CacheControl?.NoStore==true);
  Assert.Equal("DISABLED",(await sellerDisabled.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
 }
 var trackingPath="/api/v1/orders/"+deliveryId+"/tracking";
 using(var disabled=await customer.GetAsync(trackingPath)){
  Assert.Equal(HttpStatusCode.OK,disabled.StatusCode);Assert.True(disabled.Headers.CacheControl?.NoStore==true);
  Assert.Equal("DISABLED",(await disabled.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
 }
 int providerCalls=0,locationCalls=0,ageSeconds=1;
 string providerStage="IN_TRANSIT",providerReference=deliveryId.ToString("N");bool trackingPointUnavailable=false,providerError=false,cancelDuringRead=false;
 using var fakeTransport=new HttpClient(new TrackingHttpHandler(async request=>{
  providerCalls++;Assert.Equal(HttpMethod.Get,request.Method);
  Assert.Equal("synthetic-key",Assert.Single(request.Headers.GetValues("X-Mono-API-Key")));
  if(request.RequestUri!.AbsolutePath=="/v1/delivery-requests/"+trackingRequest)
   return new HttpResponseMessage(HttpStatusCode.OK){Content=JsonContent.Create(new{delivery_request_id=trackingRequest,external_reference=providerReference,status="RECEIVED",created_at=DateTimeOffset.UtcNow.AddMinutes(-1),mission_id=trackingMission,mission_status=providerStage})};
  Assert.Equal("/v1/missions/"+trackingMission+"/courier-location",request.RequestUri.AbsolutePath);locationCalls++;
  if(cancelDuringRead){
   await using var racing=Context(connection);
   var cancelledBody=JsonSerializer.Serialize(trackingOrder with{State="CANCELLED",Version=2});
   await racing.Documents.Where(d=>d.Id==deliveryId).ExecuteUpdateAsync(u=>u.SetProperty(d=>d.Body,cancelledBody).SetProperty(d=>d.Revision,2));
  }
  if(providerError)return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable){Content=JsonContent.Create(new{error=new{code="PROVIDER_UNAVAILABLE"}})};
  if(trackingPointUnavailable)return new HttpResponseMessage(HttpStatusCode.NotFound){Content=JsonContent.Create(new{error=new{code="COURIER_LOCATION_UNAVAILABLE"}})};
  return new HttpResponseMessage(HttpStatusCode.OK){Content=JsonContent.Create(new{latitude=35.7,longitude=51.4,accuracy_meters=12,observed_at=DateTimeOffset.UtcNow.AddSeconds(-ageSeconds),courier_phone="not-disclosed",courier_name="not-disclosed"})};
 }));
 using var trackingFactory=factory.WithWebHostBuilder(b=>{
  b.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(new Dictionary<string,string?>{["MonoLogistics:BuyerCourierTrackingEnabled"]="true",["MonoLogistics:SellerCourierStatusEnabled"]="true"}));
  b.ConfigureServices(services=>{
   services.RemoveAll<IMonoLogisticsReadClient>();
   services.AddSingleton<IMonoLogisticsReadClient>(new MonoLogisticsClient(fakeTransport,Options.Create(new MonoLogisticsOptions{Enabled=true,BaseUrl="https://mono-tracking.invalid",ApiKey="synthetic-key"})));
   services.RemoveAll<IMonoCourierLocationReadClient>();
   services.AddSingleton<IMonoCourierLocationReadClient>(new MonoLogisticsClient(fakeTransport,Options.Create(new MonoLogisticsOptions{Enabled=true,BaseUrl="https://mono-tracking.invalid",ApiKey="synthetic-key"})));
  });
 });
 using var trackingBuyer=trackingFactory.CreateClient();using var trackingOther=trackingFactory.CreateClient();using var trackingAnonymous=trackingFactory.CreateClient();
 trackingBuyer.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",tokens[buyer]);
 trackingOther.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",tokens[stranger]);
 Assert.Equal(HttpStatusCode.Unauthorized,(await trackingAnonymous.GetAsync(trackingPath)).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await trackingOther.GetAsync(trackingPath)).StatusCode);
 Assert.Equal(HttpStatusCode.BadRequest,(await trackingBuyer.GetAsync(trackingPath+"?missionId=foreign")).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await trackingBuyer.GetAsync("/api/v1/orders/"+Guid.NewGuid()+"/tracking")).StatusCode);
 var pickupTracking=await trackingBuyer.GetAsync("/api/v1/orders/"+orderId+"/tracking");
 Assert.Equal("NOT_ACTIVE",(await pickupTracking.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
 Assert.Equal(0,providerCalls);
 using var trackingSeller=trackingFactory.CreateClient();
 trackingSeller.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",tokens[seller]);
 providerStage="COURIER_ASSIGNED";
 using(var assigned=await trackingSeller.GetAsync(sellerCourierPath)){
  Assert.Equal(HttpStatusCode.OK,assigned.StatusCode);
  var notice=await assigned.Content.ReadFromJsonAsync<JsonElement>();
  Assert.Equal(deliveryId,notice.GetProperty("orderId").GetGuid());
  Assert.Equal("COURIER_ASSIGNED",notice.GetProperty("state").GetString());
  Assert.Equal(2,notice.EnumerateObject().Count());
 }
 Assert.Equal(1,providerCalls);Assert.Equal(0,locationCalls);
 var noticeSelector=JsonSerializer.Serialize(new{ResourceId=deliveryId});
 var courierNotices=db.Documents.AsNoTracking().Where(d=>d.Kind=="NOTIFICATION"&&EF.Functions.JsonContains(d.Body,noticeSelector));
 Assert.Empty(await courierNotices.ToListAsync()); // GET must never write.
 Assert.Equal(HttpStatusCode.Forbidden,(await trackingBuyer.PostAsync(sellerCourierPath,null)).StatusCode);
 Assert.Equal(HttpStatusCode.BadRequest,(await trackingSeller.PostAsJsonAsync(sellerCourierPath,new{state="ARRIVED_PICKUP"})).StatusCode);
 // Concurrent/replayed refreshes record one durable verified notice, not one per request.
 var repeats=await Task.WhenAll(trackingSeller.PostAsync(sellerCourierPath,null),trackingSeller.PostAsync(sellerCourierPath,null));
 foreach(var repeat in repeats){Assert.Equal(HttpStatusCode.OK,repeat.StatusCode);repeat.Dispose();}
 var assignment=Assert.Single(await courierNotices.ToListAsync());
 Assert.Equal(seller,assignment.OwnerId);
 var assignmentBody=JsonSerializer.Deserialize<CommerceNotification>(assignment.Body)!;
 Assert.Equal("MONO_COURIER_ASSIGNED",assignmentBody.Code);Assert.Equal(deliveryId,assignmentBody.ResourceId);
 Assert.DoesNotContain(trackingMission,assignment.Body,StringComparison.Ordinal);
 var readAssignment=await PostPath(trackingSeller,"/api/v1/me/notifications/"+assignment.Id+"/read",new{});
 Assert.Equal(HttpStatusCode.OK,readAssignment.StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await trackingSeller.PostAsync(sellerCourierPath,null)).StatusCode);
 Assert.True(JsonSerializer.Deserialize<CommerceNotification>(Assert.Single(await courierNotices.ToListAsync()).Body)!.Read);
 providerStage="ARRIVED_PICKUP";
 Assert.Equal(HttpStatusCode.OK,(await trackingSeller.PostAsync(sellerCourierPath,null)).StatusCode);
 Assert.Equal(2,await courierNotices.CountAsync());
 Assert.Contains(await courierNotices.ToListAsync(),d=>d.Body.Contains("MONO_COURIER_ARRIVED_PICKUP"));
 var sellerAlerts=await trackingSeller.GetAsync("/api/v1/seller/notifications?page=1");
 Assert.Equal(HttpStatusCode.OK,sellerAlerts.StatusCode);
 Assert.Contains((await sellerAlerts.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),n=>n.GetProperty("Code").GetString()=="MONO_COURIER_ARRIVED_PICKUP"&&n.GetProperty("ResourceId").GetGuid()==deliveryId);
 Assert.Equal(HttpStatusCode.Forbidden,(await trackingBuyer.GetAsync("/api/v1/seller/notifications?page=1")).StatusCode);
 providerReference=Guid.NewGuid().ToString("N");
 using(var mismatch=await trackingSeller.PostAsync(sellerCourierPath,null)){
  Assert.Equal(HttpStatusCode.OK,mismatch.StatusCode);
  Assert.Equal("UNAVAILABLE",(await mismatch.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
 }
 Assert.Equal(2,await courierNotices.CountAsync());Assert.Equal(0,locationCalls);
 providerReference=deliveryId.ToString("N");providerStage="IN_TRANSIT";providerCalls=0;
 async Task<JsonElement> Tracking(){
  using var response=await trackingBuyer.GetAsync(trackingPath);
  Assert.Equal(HttpStatusCode.OK,response.StatusCode);Assert.True(response.Headers.CacheControl?.NoStore==true);
  var body=await response.Content.ReadFromJsonAsync<JsonElement>();
  Assert.Equal(deliveryId,body.GetProperty("orderId").GetGuid());Assert.Equal(4,body.EnumerateObject().Count());
  Assert.DoesNotContain("not-disclosed",body.GetRawText(),StringComparison.Ordinal);Assert.DoesNotContain(trackingMission,body.GetRawText(),StringComparison.Ordinal);
  return body;
 }
 var live=await Tracking();Assert.Equal("AVAILABLE",live.GetProperty("state").GetString());
 Assert.Equal("IN_TRANSIT",live.GetProperty("missionStatus").GetString());
 Assert.Equal(35.7,live.GetProperty("location").GetProperty("latitude").GetDouble());
 Assert.Equal(4,live.GetProperty("location").EnumerateObject().Count());Assert.Equal(2,providerCalls);
 for(int i=0;i<3;i++){
  if(i==0){ageSeconds=61;}else if(i==1){ageSeconds=-1;}else{ageSeconds=1;trackingPointUnavailable=true;}
  var hidden=await Tracking();Assert.Equal("UNAVAILABLE",hidden.GetProperty("state").GetString());Assert.Equal(JsonValueKind.Null,hidden.GetProperty("location").ValueKind);
 }
 trackingPointUnavailable=false;providerError=true;Assert.Equal("UNAVAILABLE",(await Tracking()).GetProperty("state").GetString());providerError=false;
 providerStage="DELIVERED";var beforeLocation=locationCalls;Assert.Equal("NOT_ACTIVE",(await Tracking()).GetProperty("state").GetString());Assert.Equal(beforeLocation,locationCalls);
 providerStage="IN_TRANSIT";providerReference=Guid.NewGuid().ToString("N");Assert.Equal("UNAVAILABLE",(await Tracking()).GetProperty("state").GetString());Assert.Equal(beforeLocation,locationCalls);
 providerReference=deliveryId.ToString("N");cancelDuringRead=true;
 Assert.Equal(HttpStatusCode.Conflict,(await trackingBuyer.GetAsync(trackingPath)).StatusCode);
 var beforeTerminal=providerCalls;Assert.Equal("NOT_ACTIVE",(await Tracking()).GetProperty("state").GetString());Assert.Equal(beforeTerminal,providerCalls);
 // Synthetic fixture cleanup before checking the real commerce ledger.
 db.ChangeTracker.Clear();
 await db.MonoDeliveryCorrelations.Where(d=>d.OrderId==deliveryId).ExecuteDeleteAsync();
 await courierNotices.ExecuteDeleteAsync();
 await db.Documents.Where(d=>d.Id==deliveryId).ExecuteDeleteAsync();

 Assert.Equal(HttpStatusCode.NotFound,(await Post(other,"OPEN_TICKET",new{orderId,subject="CI",message="Foreign order"})).StatusCode);
 var linkedTicket=await Post(customer,"OPEN_TICKET",new{orderId,subject="CI",message="Exact order"});
 Assert.Equal(HttpStatusCode.OK,linkedTicket.StatusCode);
 var ticketRecord=await linkedTicket.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal(orderId,ticketRecord.GetProperty("OrderId").GetGuid());
 var linkedId=ticketRecord.GetProperty("Id").GetGuid();
 // Unified support directory is source-scoped, including legacy tickets, and
 // exact aliases preserve the original idempotency receipt across upgrades.
 var buyerOriginKey=Guid.NewGuid();var buyerOriginInput=new{subject="CI buyer origin",message="Buyer origin evidence"};
 var legacyOriginResponse=await PostPath(customer,"/api/v1/support/tickets",buyerOriginInput,buyerOriginKey);
 Assert.Equal(HttpStatusCode.OK,legacyOriginResponse.StatusCode);var legacyOriginRecord=await legacyOriginResponse.Content.ReadFromJsonAsync<JsonElement>();
 var originReplay=await PostPath(customer,"/api/v1/me/tickets",buyerOriginInput,buyerOriginKey);Assert.Equal(HttpStatusCode.OK,originReplay.StatusCode);
 Assert.True(JsonElement.DeepEquals(legacyOriginRecord,await originReplay.Content.ReadFromJsonAsync<JsonElement>()));
 var buyerNewOrigin=await PostPath(customer,"/api/v1/me/tickets",new{subject="CI verified buyer route",message="Buyer support"});
 Assert.Equal(HttpStatusCode.OK,buyerNewOrigin.StatusCode);var buyerNewOriginId=(await buyerNewOrigin.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 var sellerOriginInput=new{subject="CI seller origin",message="Seller support"};
 Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(customer,"/api/v1/seller/tickets",sellerOriginInput)).StatusCode);
 var sellerOriginResponse=await PostPath(storeClient,"/api/v1/seller/tickets",sellerOriginInput);Assert.Equal(HttpStatusCode.OK,sellerOriginResponse.StatusCode);
 var sellerOriginId=(await sellerOriginResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 string SupportDirectory="/api/v1/support/directory/tickets";
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync(SupportDirectory)).StatusCode);
 async Task<JsonElement> SupportLookup(Guid id,string origin){
  var r=await operatorClient.GetAsync(SupportDirectory+"?search="+id.ToString("N")[..8]+"&origin="+origin);
  Assert.True(r.StatusCode==HttpStatusCode.OK,await r.Content.ReadAsStringAsync());
  return Assert.Single((await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 }
 Assert.Equal("UNKNOWN",(await SupportLookup(legacyOriginRecord.GetProperty("Id").GetGuid(),"UNKNOWN")).GetProperty("origin").GetString());
 Assert.Equal("BUYER",(await SupportLookup(buyerNewOriginId,"BUYER")).GetProperty("origin").GetString());
 Assert.Equal("SELLER",(await SupportLookup(sellerOriginId,"SELLER")).GetProperty("origin").GetString());
 Assert.Equal("BUYER",(await SupportLookup(linkedId,"BUYER")).GetProperty("origin").GetString());
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"REPLY_TICKET",new{ticketId=buyerNewOriginId,reply="Stale thread",expectedMessageCount=2})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REPLY_TICKET",new{ticketId=buyerNewOriginId,reply="Current thread",expectedMessageCount=1})).StatusCode);
 var afterSupport=await SupportLookup(buyerNewOriginId,"BUYER");Assert.Equal("WAITING",afterSupport.GetProperty("state").GetString());Assert.Equal(2,afterSupport.GetProperty("messageCount").GetInt32());Assert.NotEqual(JsonValueKind.Null,afterSupport.GetProperty("lastReplyAtUtc").ValueKind);
 var supportOrdersPath="/api/v1/support/directory/orders?search="+orderId.ToString("N");
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync(supportOrdersPath)).StatusCode);
 var exactSupportOrder=await operatorClient.GetAsync(supportOrdersPath);Assert.True(exactSupportOrder.StatusCode==HttpStatusCode.OK,await exactSupportOrder.Content.ReadAsStringAsync());
 Assert.Equal(orderId,Assert.Single((await exactSupportOrder.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray()).GetProperty("orderId").GetGuid());
 Assert.Equal(HttpStatusCode.BadRequest,(await operatorClient.GetAsync("/api/v1/support/directory/orders?search=1")).StatusCode);

 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REPLY_TICKET",new{ticketId=linkedId,reply="CI ordinary reply"})).StatusCode);
 Assert.Empty(await db.Journal.AsNoTracking().Where(j=>j.ResourceId==linkedId&&j.Event=="CUSTOMER_SMS_INTENT").ToListAsync());
 var buyerThreadPath="/api/v1/me/tickets/"+linkedId+"/messages";
 var supportThreadPath="/api/v1/support/tickets/"+linkedId+"/messages";
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(buyerThreadPath)).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await other.GetAsync(buyerThreadPath)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(supportThreadPath)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(customer,"OPEN_TICKET",new{orderId,subject="CI",message="Duplicate same issue"})).StatusCode);
 var firstThread=await (await customer.GetAsync(buyerThreadPath)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal("ANSWERED",firstThread.GetProperty("state").GetString());
 Assert.Equal(2,firstThread.GetProperty("items").GetArrayLength());
 Assert.Equal("Exact order",firstThread.GetProperty("items")[0].GetProperty("message").GetString());
 Assert.Equal("CI ordinary reply",firstThread.GetProperty("items")[1].GetProperty("message").GetString());
 Assert.DoesNotContain("accountId",firstThread.GetRawText(),StringComparison.OrdinalIgnoreCase);
 var followKey=Guid.NewGuid();var followInput=new{message="Still waiting"};
 Assert.Equal(HttpStatusCode.NotFound,(await PostPath(other,buyerThreadPath,followInput)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await PostPath(customer,buyerThreadPath,followInput,followKey)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await PostPath(customer,buyerThreadPath,followInput,followKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(customer,buyerThreadPath,new{message="Changed payload"},followKey)).StatusCode);
 // More than one page: stable message cursor while new messages append.
 for(int i=0;i<18;i++)Assert.Equal(HttpStatusCode.OK,(await PostPath(customer,buyerThreadPath,new{message="Continuation "+i})).StatusCode);
 var pageOneResponse=await customer.GetAsync(buyerThreadPath);Assert.Equal(HttpStatusCode.OK,pageOneResponse.StatusCode);
 var threadPageOne=await pageOneResponse.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal("OPEN",threadPageOne.GetProperty("state").GetString());Assert.Equal(20,threadPageOne.GetProperty("items").GetArrayLength());
 Assert.Equal("Still waiting",threadPageOne.GetProperty("items")[2].GetProperty("message").GetString());
 var messageCursor=threadPageOne.GetProperty("nextCursor").GetGuid();
 Assert.Equal(threadPageOne.GetProperty("items")[19].GetProperty("id").GetGuid(),messageCursor);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REPLY_TICKET",new{ticketId=linkedId,reply="Another ordinary reply"})).StatusCode);
 var threadPageTwo=await (await operatorClient.GetAsync(supportThreadPath+"?cursor="+messageCursor)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal(2,threadPageTwo.GetProperty("items").GetArrayLength());Assert.Equal("Another ordinary reply",threadPageTwo.GetProperty("items")[1].GetProperty("message").GetString());
 Assert.Equal(JsonValueKind.Null,threadPageTwo.GetProperty("nextCursor").ValueKind);
 var differentTicket=(await (await Post(customer,"OPEN_TICKET",new{subject="Other topic",message="Other ticket"})).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync("/api/v1/me/tickets/"+differentTicket+"/messages?cursor="+messageCursor)).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync(buyerThreadPath+"?cursor="+Guid.NewGuid())).StatusCode);
 Assert.Empty(await db.Journal.AsNoTracking().Where(j=>j.ResourceId==linkedId&&j.Event=="CUSTOMER_SMS_INTENT").ToListAsync());
 var resolution=new{ticketId=linkedId,reply="CI confirmed outcome",outcomeConfirmed=true};
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REPLY_TICKET",resolution)).StatusCode);
 Assert.Single(await db.Journal.AsNoTracking().Where(j=>j.ResourceId==linkedId&&j.Event=="CUSTOMER_SMS_INTENT").ToListAsync());
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"REPLY_TICKET",resolution)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(customer,buyerThreadPath,new{message="Closed thread"})).StatusCode);
 Assert.Equal("RESOLVED",(await (await customer.GetAsync(buyerThreadPath)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
 var supportShippingPath="/api/v1/support/orders/"+orderId+"/shipping";
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(supportShippingPath)).StatusCode);
 foreach(var nonSupport in new[]{customer,storeClient,other})
  Assert.Equal(HttpStatusCode.Forbidden,(await nonSupport.GetAsync(supportShippingPath)).StatusCode);
 var grantSupport=await Post(operatorClient,"SET_STAFF_PERMISSION",new{accountId=stranger,permission="SUPPORT",active=true});Assert.Equal(HttpStatusCode.OK,grantSupport.StatusCode);
 var refundPath="/api/v1/finance/cases/"+sellerCancelId+"/refund";
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync(refundPath)).StatusCode);
 var refundHttp=await operatorClient.GetAsync(refundPath);Assert.True(refundHttp.StatusCode==HttpStatusCode.OK,await refundHttp.Content.ReadAsStringAsync());
 var financeRefund=await refundHttp.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("SELLER_CANCELLED",financeRefund.GetProperty("reason").GetString());
 Assert.Equal(sellerCancelOrder.GetProperty("CashPaidRial").GetInt64(),financeRefund.GetProperty("cashRial").GetInt64());
 Assert.Equal(sellerCancelOrder.GetProperty("TotalRial").GetInt64(),financeRefund.GetProperty("refundRial").GetInt64());Assert.Equal("NOT_PREPARED",financeRefund.GetProperty("settlementState").GetString());
 var financeCaseHttp=await operatorClient.GetAsync("/api/v1/finance/cases?kind=REFUND&state=REFUNDED&search="+sellerCancelId.ToString("N")[..8]);
 Assert.True(financeCaseHttp.StatusCode==HttpStatusCode.OK,await financeCaseHttp.Content.ReadAsStringAsync());Assert.Equal(sellerCancelId,Assert.Single((await financeCaseHttp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray()).GetProperty("caseId").GetGuid());
 var opsOrderListPath="/api/v1/workforce/order-directory?search="+sellerCancelId.ToString("N")[..8]+"&sellerSearch=CI&state=CANCELLED&mode=PICKUP";
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(opsOrderListPath)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync(opsOrderListPath)).StatusCode);Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(opsOrderListPath)).StatusCode);
 var adminOrderListResponse=await operatorClient.GetAsync(opsOrderListPath);Assert.Equal(HttpStatusCode.OK,adminOrderListResponse.StatusCode);
 var adminOrderListBody=await adminOrderListResponse.Content.ReadFromJsonAsync<JsonElement>();
 var adminOrderRow=Assert.Single(adminOrderListBody.GetProperty("items").EnumerateArray());Assert.Equal(sellerCancelId,adminOrderRow.GetProperty("orderId").GetGuid());Assert.Equal("CANCELLED",adminOrderRow.GetProperty("orderState").GetString());Assert.Equal(sellerCancelId.ToString("N")[..8].ToUpperInvariant(),adminOrderRow.GetProperty("orderReference").GetString());Assert.Equal(sellerCancelOrder.GetProperty("TrackingCode").GetString(),adminOrderRow.GetProperty("trackingCode").GetString());
 var numericSearch=await operatorClient.GetAsync("/api/v1/workforce/order-directory?search="+sellerCancelOrder.GetProperty("TrackingCode").GetString());Assert.Equal(HttpStatusCode.OK,numericSearch.StatusCode);Assert.Equal(sellerCancelId,Assert.Single((await numericSearch.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray()).GetProperty("orderId").GetGuid());
 Assert.Equal(sellerCancelOrder.GetProperty("TotalRial").GetInt64(),adminOrderRow.GetProperty("totalRial").GetInt64());Assert.DoesNotContain("buyerAddress",adminOrderRow.GetRawText());
 var opsOrderDetailPath="/api/v1/workforce/order-directory/"+sellerCancelId;
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(opsOrderDetailPath)).StatusCode);
 var adminOrderDetailResponse=await operatorClient.GetAsync(opsOrderDetailPath);Assert.Equal(HttpStatusCode.OK,adminOrderDetailResponse.StatusCode);
 var adminOrderDetail=await adminOrderDetailResponse.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("STORE_CLOSED",adminOrderDetail.GetProperty("cancellationReason").GetString());
 Assert.Contains(adminOrderDetail.GetProperty("history").EnumerateArray(),h=>h.GetProperty("code").GetString()=="CANCELLED");Assert.NotEmpty(adminOrderDetail.GetProperty("items").EnumerateArray());
 Assert.Equal(HttpStatusCode.NotFound,(await operatorClient.GetAsync("/api/v1/workforce/order-directory/"+Guid.NewGuid())).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(opsOrderDetailPath+"/invoice")).StatusCode);

 // Cooperation requests are anonymous leads, not account registration. Exact
 // replay, duplicate payload, rate bounds and current role checks are exercised
 // through the real HTTP entry points and disposable PostgreSQL.
 var leadKey=Guid.NewGuid();var mobile="09"+RandomNumberGenerator.GetInt32(1000000000).ToString("D9");
 var leadInput=new{organizationName="CI both lead",cooperationType="BOTH",coveredPeople=100,representativeName="CI representative",representativeMobile=mobile};
 var accountCount=await identity.Accounts.AsNoTracking().CountAsync();
 using var leadAccepted=await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput,leadKey);
 Assert.Equal(HttpStatusCode.Accepted,leadAccepted.StatusCode);
 Assert.True(leadAccepted.Headers.CacheControl?.NoStore==true);
 var acceptedBody=await leadAccepted.Content.ReadFromJsonAsync<JsonElement>();
 Assert.True(acceptedBody.GetProperty("accepted").GetBoolean());Assert.Single(acceptedBody.EnumerateObject());
 Assert.Equal(HttpStatusCode.Accepted,(await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput,leadKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput with{coveredPeople=101},leadKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Accepted,(await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput)).StatusCode);
 Assert.Equal(HttpStatusCode.BadRequest,(await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput with{representativeMobile="123"})).StatusCode);
 Assert.Equal(HttpStatusCode.Accepted,(await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput with{organizationName="CI second",cooperationType="COMMERCIAL"})).StatusCode);
 Assert.Equal(HttpStatusCode.Accepted,(await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput with{organizationName="CI third",cooperationType="SUPPORTIVE"})).StatusCode);
 Assert.Equal(HttpStatusCode.TooManyRequests,(await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput with{organizationName="CI fourth"})).StatusCode);
 Assert.Equal(accountCount,await identity.Accounts.AsNoTracking().CountAsync());
 Assert.Equal("BOTH",JsonSerializer.Deserialize<OrganizationLead>(Assert.Single(await db.Documents.AsNoTracking().Where(d=>d.Id==leadKey&&d.Kind=="ORGANIZATION_LEAD").ToListAsync()).Body)!.CooperationType);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(anonymous,"/api/v1/cooperation-requests",leadInput with{cooperationType="COMMERCIAL"},leadKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync("/api/v1/workforce/organization-leads")).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await storeClient.GetAsync("/api/v1/workforce/organization-leads")).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/workforce/organization-leads")).StatusCode);
 var supportLeadPage=await other.GetAsync("/api/v1/workforce/organization-leads");Assert.Equal(HttpStatusCode.OK,supportLeadPage.StatusCode);
 Assert.Contains((await supportLeadPage.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),l=>l.GetProperty("id").GetGuid()==leadKey);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_ORGANIZATION_FROM_LEAD",new{leadId=leadKey,expectedVersion=1,registrationReference="CI agreement"})).StatusCode);
 var statusKey=Guid.NewGuid();var followup=new{leadId=leadKey,expectedVersion=1,status="FOLLOW_UP",note="CI follow-up note"};
 Assert.Equal(HttpStatusCode.OK,(await Post(other,"UPDATE_ORGANIZATION_LEAD",followup,statusKey)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(other,"UPDATE_ORGANIZATION_LEAD",followup,statusKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(other,"UPDATE_ORGANIZATION_LEAD",followup)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(other,"UPDATE_ORGANIZATION_LEAD",new{leadId=leadKey,expectedVersion=2,status="AGREED",note="CI agreement note"})).StatusCode);
 var leadHistoryResponse=await other.GetAsync("/api/v1/workforce/organization-leads?search=CI%20both%20lead&type=BOTH&status=AGREED");Assert.Equal(HttpStatusCode.OK,leadHistoryResponse.StatusCode);var agreedLead=Assert.Single((await leadHistoryResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());Assert.Equal("BOTH",agreedLead.GetProperty("cooperationType").GetString());Assert.Equal(2,agreedLead.GetProperty("history").GetArrayLength());Assert.Equal("CI agreement note",agreedLead.GetProperty("agreementReference").GetString());
 var orgFromLead=new{leadId=leadKey,expectedVersion=3,registrationReference="CI agreement"};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"CREATE_ORGANIZATION_FROM_LEAD",orgFromLead)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_ORGANIZATION_FROM_LEAD",orgFromLead)).StatusCode);
 var preliminary=new{leadId=leadKey,expectedVersion=3};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"OPEN_ORGANIZATION_ONBOARDING",preliminary)).StatusCode);
 var unverifiedOpenAttempt=Guid.NewGuid();
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"OPEN_ORGANIZATION_ONBOARDING",preliminary,unverifiedOpenAttempt)).StatusCode);
 Assert.False(await db.Journal.AsNoTracking().AnyAsync(j=>j.CommandId==unverifiedOpenAttempt));
 // A new representative must first prove ownership through the same OTP sign-in
 // primitive used by the shipping endpoint. An isolated accepted challenge is
 // seeded solely in the disposable test database; no actual message is sent.
 var representativeId=Guid.NewGuid();
 var loginClock=new Clock{UtcNow=DateTimeOffset.UtcNow};
 identity.Accounts.Add(new(){Id=representativeId,NormalizedPhone=mobile,CreatedAtUtc=loginClock.UtcNow,PhoneVerifiedAtUtc=null});
 var challenge=Guid.NewGuid();var otpCrypto=new OtpCodeCryptography(RandomNumberGenerator.GetBytes(32));
 const string representativeCode="012345";
 identity.OtpChallenges.Add(new(){Id=challenge,NormalizedPhone=mobile,CodeDigest=otpCrypto.ComputeDigest(challenge,mobile,representativeCode),IssuedAtUtc=loginClock.UtcNow.AddMinutes(-1),ExpiresAtUtc=loginClock.UtcNow.AddMinutes(2),DeliveryStatus=OtpDeliveryStates.Accepted,ProviderMessageReference="ci-isolated"});
 await identity.SaveChangesAsync();
 var existingUnverifiedAttempt=Guid.NewGuid();
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"OPEN_ORGANIZATION_ONBOARDING",preliminary,existingUnverifiedAttempt)).StatusCode);
 Assert.False(await db.Journal.AsNoTracking().AnyAsync(j=>j.CommandId==existingUnverifiedAttempt));
 Assert.True(Hana.Domain.Identity.IranianMobileNumber.TryParse(mobile,out var representativePhone));
 var verifiedSignIn=await new OtpSignInService(identity,otpCrypto,loginClock).SignInAsync(challenge,representativePhone!,representativeCode);
 Assert.True(verifiedSignIn.Authenticated);Assert.Equal(representativeId,verifiedSignIn.AccountId);
 using var representativeClient=factory.CreateClient();representativeClient.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",verifiedSignIn.BearerToken);
 Assert.Equal(HttpStatusCode.Forbidden,(await representativeClient.GetAsync("/api/v1/organization/dashboard")).StatusCode);
 var openOnboardingKey=Guid.NewGuid();
 var initialOrganizationResponse=await Post(operatorClient,"OPEN_ORGANIZATION_ONBOARDING",preliminary,openOnboardingKey);Assert.Equal(HttpStatusCode.OK,initialOrganizationResponse.StatusCode);
 var initialOrganization=await initialOrganizationResponse.Content.ReadFromJsonAsync<JsonElement>();var onboardingId=initialOrganization.GetProperty("onboardingId").GetGuid();
 Assert.Equal("DRAFT",initialOrganization.GetProperty("state").GetString());Assert.Equal(JsonValueKind.Null,initialOrganization.GetProperty("organizationId").ValueKind);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"OPEN_ORGANIZATION_ONBOARDING",preliminary,openOnboardingKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"OPEN_ORGANIZATION_ONBOARDING",preliminary)).StatusCode);
 var smsIntent=Assert.Single(await db.Journal.AsNoTracking().Where(j=>j.Event=="CUSTOMER_SMS_INTENT"&&j.ResourceId==onboardingId).ToListAsync());
 var smsBody=JsonSerializer.Deserialize<JsonElement>(smsIntent.Body);Assert.Equal("ORGANIZATION_ONBOARDING_APPROVED",smsBody.GetProperty("purpose").GetString());Assert.Equal("NOT_SENT_PROVIDER_DISABLED",smsBody.GetProperty("state").GetString());Assert.Equal(representativeId,smsBody.GetProperty("recipientAccountId").GetGuid());Assert.Contains("https://hennamarket.ir/organization/onboarding",smsBody.GetProperty("template").GetString());Assert.DoesNotContain(mobile,smsIntent.Body);
 Assert.False(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==representativeId));
 Assert.False(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="ORGANIZATION"&&EF.Functions.JsonContains(d.Body,"{\"Name\":\"CI both lead\"}")));
 Assert.Equal(HttpStatusCode.NotFound,(await representativeClient.GetAsync("/api/v1/organization/"+onboardingId+"/roster")).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await representativeClient.GetAsync("/api/v1/organization/"+onboardingId+"/credit-requests")).StatusCode);

 Assert.Equal(HttpStatusCode.Forbidden,(await representativeClient.GetAsync("/api/v1/organization/dashboard")).StatusCode);
 var ownOnboarding="/api/v1/organization/onboarding/"+onboardingId;var reviewOnboarding="/api/v1/workforce/organization-onboarding/"+onboardingId;
 Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync(ownOnboarding)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(reviewOnboarding)).StatusCode);
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(ownOnboarding)).StatusCode);
 var ownOnboardingList=await representativeClient.GetAsync("/api/v1/organization/onboarding");Assert.Equal(HttpStatusCode.OK,ownOnboardingList.StatusCode);
 Assert.Equal(representativeId,(await ownOnboardingList.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accountId").GetGuid());
 async Task<JsonElement> OwnOnboarding(){var r=await representativeClient.GetAsync(ownOnboarding);Assert.Equal(HttpStatusCode.OK,r.StatusCode);return await r.Content.ReadFromJsonAsync<JsonElement>();}
 async Task<JsonElement> OnboardingWrite(HttpClient client,string action,object body,Guid? key=null){var r=await Post(client,action,body,key);Assert.Equal(HttpStatusCode.OK,r.StatusCode);return await r.Content.ReadFromJsonAsync<JsonElement>();}
 Assert.Equal("BOTH",(await OwnOnboarding()).GetProperty("cooperationType").GetString());
 var onboardingDetailPayload=new{onboardingId,expectedVersion=1,organizationName="CI registered organization",representativeName="CI verified representative",nationalIdentifier="10000123456",contactDetails="CI official address"};
 Assert.Equal(HttpStatusCode.NotFound,(await Post(customer,"SAVE_ORGANIZATION_ONBOARDING_DETAILS",onboardingDetailPayload)).StatusCode);
 var savedOnboarding=await OnboardingWrite(representativeClient,"SAVE_ORGANIZATION_ONBOARDING_DETAILS",onboardingDetailPayload);Assert.Equal(2,savedOnboarding.GetProperty("version").GetInt32());
 Assert.Equal(HttpStatusCode.Conflict,(await Post(representativeClient,"SUBMIT_ORGANIZATION_ONBOARDING",new{onboardingId,expectedVersion=2})).StatusCode);
 var orgPdf=System.Text.Encoding.ASCII.GetBytes("%PDF-1.4\\nCI organization document\\n%%EOF");var orgPdfBase64=Convert.ToBase64String(orgPdf);
 async Task<JsonElement> OrgUpload(int version,string kind){var r=await PostPath(representativeClient,"/api/v1/organization/onboarding/files",new{onboardingId,expectedVersion=version,kind,contentType="application/pdf",contentBase64=orgPdfBase64});Assert.Equal(HttpStatusCode.OK,r.StatusCode);return await r.Content.ReadFromJsonAsync<JsonElement>();}
 await OrgUpload(2,"REGISTRATION");await OrgUpload(3,"REPRESENTATIVE");
 var onboardingDocuments=(await OwnOnboarding()).GetProperty("documents").EnumerateArray().ToArray();
 var registrationFile=onboardingDocuments.Single(d=>d.GetProperty("kind").GetString()=="REGISTRATION").GetProperty("fileId").GetGuid();
 var firstRepresentativeFile=onboardingDocuments.Single(d=>d.GetProperty("kind").GetString()=="REPRESENTATIVE").GetProperty("fileId").GetGuid();
 Assert.Equal(orgPdf,await (await representativeClient.GetAsync(ownOnboarding+"/files/"+registrationFile)).Content.ReadAsByteArrayAsync());
 Assert.Equal(orgPdf,await (await operatorClient.GetAsync(reviewOnboarding+"/files/"+registrationFile)).Content.ReadAsByteArrayAsync());
 Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync(ownOnboarding+"/files/"+registrationFile)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(reviewOnboarding+"/files/"+registrationFile)).StatusCode);
 var encryptedDocument=await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==registrationFile);Assert.DoesNotContain(orgPdfBase64,encryptedDocument.Body);
 Assert.DoesNotContain("10000123456",(await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==onboardingId)).Body);
 var adminOnboardingView=await (await operatorClient.GetAsync(reviewOnboarding)).Content.ReadFromJsonAsync<JsonElement>();Assert.Equal(JsonValueKind.Null,adminOnboardingView.GetProperty("nationalIdentifier").ValueKind);Assert.True(adminOnboardingView.GetProperty("nationalIdentifierRegistered").GetBoolean());
 await OnboardingWrite(representativeClient,"SUBMIT_ORGANIZATION_ONBOARDING",new{onboardingId,expectedVersion=4});
 Assert.Equal(HttpStatusCode.Forbidden,(await representativeClient.GetAsync("/api/v1/organization/dashboard")).StatusCode);
 var correctionPayload=new{onboardingId,expectedVersion=5,decision="CORRECTION",note="CI representative letter needs correction",additionalRequired=false,documentDecisions=new[]{new{kind="REGISTRATION",fileId=registrationFile,decision="APPROVE",note="CI verified registration"},new{kind="REPRESENTATIVE",fileId=firstRepresentativeFile,decision="CORRECTION",note="CI update letter"}}};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(representativeClient,"DECIDE_ORGANIZATION_ONBOARDING",correctionPayload)).StatusCode);
 await OnboardingWrite(operatorClient,"DECIDE_ORGANIZATION_ONBOARDING",correctionPayload);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(representativeClient,"/api/v1/organization/onboarding/files",new{onboardingId,expectedVersion=6,kind="REGISTRATION",contentType="application/pdf",contentBase64=orgPdfBase64})).StatusCode);
 var correctionView=await OwnOnboarding();Assert.Equal("CORRECTION",correctionView.GetProperty("state").GetString());Assert.Contains(correctionView.GetProperty("documents").EnumerateArray(),d=>d.GetProperty("kind").GetString()=="REGISTRATION"&&d.GetProperty("state").GetString()=="APPROVED"&&d.GetProperty("fileId").GetGuid()==registrationFile);
 await OrgUpload(6,"REPRESENTATIVE");
 Assert.Equal(HttpStatusCode.NotFound,(await representativeClient.GetAsync(ownOnboarding+"/files/"+firstRepresentativeFile)).StatusCode);
 var correctedView=await OwnOnboarding();var correctedFile=correctedView.GetProperty("documents").EnumerateArray().Single(d=>d.GetProperty("kind").GetString()=="REPRESENTATIVE").GetProperty("fileId").GetGuid();
 await OnboardingWrite(representativeClient,"SEND_ORGANIZATION_ONBOARDING_MESSAGE",new{onboardingId,expectedVersion=7,message="CI correction uploaded"});
 await OnboardingWrite(operatorClient,"REPLY_ORGANIZATION_ONBOARDING",new{onboardingId,expectedVersion=8,message="CI review continues"});
 Assert.Equal(2,(await OwnOnboarding()).GetProperty("messages").GetArrayLength());
 await OnboardingWrite(representativeClient,"SUBMIT_ORGANIZATION_ONBOARDING",new{onboardingId,expectedVersion=9});
 var finalOnboardingPayload=new{onboardingId,expectedVersion=10,decision="APPROVE",note="CI final verification",additionalRequired=false,documentDecisions=new[]{new{kind="REPRESENTATIVE",fileId=correctedFile,decision="APPROVE",note="CI verified letter"}}};
 var finalOnboardingKey=Guid.NewGuid();var finalOrganization=await OnboardingWrite(operatorClient,"DECIDE_ORGANIZATION_ONBOARDING",finalOnboardingPayload,finalOnboardingKey);
 var orgFromLeadId=finalOrganization.GetProperty("organizationId").GetGuid();Assert.Equal("APPROVED",finalOrganization.GetProperty("state").GetString());
 Assert.Equal(orgFromLeadId,(await OnboardingWrite(operatorClient,"DECIDE_ORGANIZATION_ONBOARDING",finalOnboardingPayload,finalOnboardingKey)).GetProperty("organizationId").GetGuid());
 Assert.Single(await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==representativeId&&EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{OrganizationId=orgFromLeadId,Role="MANAGER"}))).ToListAsync());
 Assert.Equal(HttpStatusCode.OK,(await representativeClient.GetAsync("/api/v1/organization/dashboard")).StatusCode);
 var representativeIdentity=await (await representativeClient.GetAsync("/api/v1/organization/identity")).Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("CI verified representative",representativeIdentity.GetProperty("displayName").GetString());Assert.Equal("مدیر سازمان",representativeIdentity.GetProperty("jobTitle").GetString());
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_ORGANIZATION_FROM_LEAD",orgFromLead)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_ORGANIZATION",new{name="CI bypass",registrationReference="unaudited direct create",cooperationType="COMMERCIAL"})).StatusCode);
 var manualOnboardInput=new{organizationName="CI manual draft",cooperationType="SUPPORTIVE",coveredPeople=200,representativeName="CI verified representative",representativeMobile=mobile,agreementReference="CI manual initial review"};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"CREATE_MANUAL_ORGANIZATION_ONBOARDING",manualOnboardInput)).StatusCode);
 var manualStartKey=Guid.NewGuid();var manualStart=await OnboardingWrite(operatorClient,"CREATE_MANUAL_ORGANIZATION_ONBOARDING",manualOnboardInput,manualStartKey);
 Assert.Equal("DRAFT",manualStart.GetProperty("state").GetString());Assert.Equal(JsonValueKind.Null,manualStart.GetProperty("organizationId").ValueKind);
 var manualCaseId=manualStart.GetProperty("onboardingId").GetGuid();
 Assert.Equal(manualCaseId,(await OnboardingWrite(operatorClient,"CREATE_MANUAL_ORGANIZATION_ONBOARDING",manualOnboardInput,manualStartKey)).GetProperty("onboardingId").GetGuid());
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_MANUAL_ORGANIZATION_ONBOARDING",manualOnboardInput)).StatusCode);
 var manualCaseRead=await (await representativeClient.GetAsync("/api/v1/organization/onboarding/"+manualCaseId)).Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("CI manual draft",manualCaseRead.GetProperty("organizationName").GetString());
 Assert.False(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="ORGANIZATION"&&EF.Functions.JsonContains(d.Body,"{\"Name\":\"CI manual draft\"}")));
 Assert.Single(await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP"&&d.OwnerId==representativeId).ToListAsync());
 var adminOrgPath="/api/v1/workforce/organization-directory?search=CI%20registered&type=BOTH&managerState=MANAGED";
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(adminOrgPath)).StatusCode);
 var directoryResponse=await operatorClient.GetAsync(adminOrgPath);Assert.Equal(HttpStatusCode.OK,directoryResponse.StatusCode);
 var directoryOrg=Assert.Single((await directoryResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Equal(orgFromLeadId,directoryOrg.GetProperty("organizationId").GetGuid());Assert.Equal("BOTH",directoryOrg.GetProperty("cooperationType").GetString());Assert.Equal("BOTH",JsonSerializer.Deserialize<CommerceOrganization>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==orgFromLeadId)).Body)!.CooperationType);Assert.Equal(1,directoryOrg.GetProperty("managerCount").GetInt32());
 Assert.Equal("CI verified representative",directoryOrg.GetProperty("managers")[0].GetProperty("name").GetString());
 Assert.DoesNotContain(mobile,directoryOrg.GetRawText());
 var orgMemberPath="/api/v1/workforce/organization-members/"+orgFromLeadId+"?group=MANAGER&state=ACTIVE&search="+mobile;
 Assert.Equal(HttpStatusCode.Forbidden,(await representativeClient.GetAsync(orgMemberPath)).StatusCode);
 var orgMembersResponse=await operatorClient.GetAsync(orgMemberPath);Assert.Equal(HttpStatusCode.OK,orgMembersResponse.StatusCode);
 var directoryManager=Assert.Single((await orgMembersResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Equal(representativeId,directoryManager.GetProperty("accountId").GetGuid());Assert.True(directoryManager.GetProperty("verified").GetBoolean());Assert.DoesNotContain(mobile,directoryManager.GetRawText());
 var orgProgramsResponse=await operatorClient.GetAsync("/api/v1/workforce/organization-programs/"+orgFromLeadId);Assert.Equal(HttpStatusCode.OK,orgProgramsResponse.StatusCode);
 Assert.Empty((await orgProgramsResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 var manualLeadPage=await other.GetAsync("/api/v1/workforce/organization-leads?search=CI%20manual%20draft&type=SUPPORTIVE&status=AGREED");Assert.Equal(HttpStatusCode.OK,manualLeadPage.StatusCode);
 var manualLeadRow=Assert.Single((await manualLeadPage.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Equal(manualCaseId,manualLeadRow.GetProperty("onboardingId").GetGuid());Assert.Equal("DRAFT",manualLeadRow.GetProperty("onboardingState").GetString());
 var onboardingAudit=await db.Journal.AsNoTracking().Where(j=>j.Event.Contains("ORGANIZATION_ONBOARDING")).Select(j=>j.Body).ToListAsync();
 Assert.All(onboardingAudit,b=>{Assert.DoesNotContain(orgPdfBase64,b);Assert.DoesNotContain("10000123456",b);});
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"SET_WORKFORCE_ACCESS",new{accountId=stranger,expectedPermissions=new[]{"SUPPORT"},permissions=new[]{"FINANCE"}})).StatusCode);
 var opsGrant=new{accountId=stranger,expectedPermissions=new[]{"SUPPORT"},permissions=new[]{"OPERATIONS"}};
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"SET_WORKFORCE_ACCESS",opsGrant)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await other.GetAsync(opsOrderListPath)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(opsOrderDetailPath+"/invoice")).StatusCode);
 var namedStaff=new{accountId=stranger,expectedPermissions=new[]{"OPERATIONS"},permissions=new[]{"OPERATIONS"},firstName="نام",lastName="خانوادگی",jobTitle="مدیر عملیات حنا",operationsManager=true,expectedProfileVersion=0};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"SET_WORKFORCE_PROFILE_ACCESS",namedStaff)).StatusCode);
 var staffProfileKey=Guid.NewGuid();
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"SET_WORKFORCE_PROFILE_ACCESS",namedStaff,staffProfileKey)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"SET_WORKFORCE_PROFILE_ACCESS",namedStaff,staffProfileKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"SET_WORKFORCE_PROFILE_ACCESS",namedStaff)).StatusCode);
 var staffCaps=await other.GetAsync("/api/v1/workforce/capabilities");Assert.Equal(HttpStatusCode.OK,staffCaps.StatusCode);
 var staffIdentity=await staffCaps.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("نام خانوادگی",staffIdentity.GetProperty("displayName").GetString());Assert.True(staffIdentity.GetProperty("operationsManager").GetBoolean());
 Assert.Equal(HttpStatusCode.OK,(await other.GetAsync(opsOrderDetailPath+"/invoice")).StatusCode);
 var managerCaps=await operatorClient.GetAsync("/api/v1/workforce/capabilities");Assert.False((await managerCaps.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("operationsManager").GetBoolean());
 // Restriction is a purchase-only maker/checker workflow, never an administrator action.
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"SET_STAFF_PERMISSION",new{accountId=seller,permission="SUPPORT",active=true})).StatusCode);
 var restrictBuyer=new{accountId=buyer,kind="RESTRICT",durationHours=24,reason="CI documented review",caseReference="CI-RESTRICT",expectedStateVersion=0};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(operatorClient,"REQUEST_BUYER_RESTRICTION",restrictBuyer)).StatusCode);
 var requestRestrictKey=Guid.NewGuid();var submittedRestrict=await Post(storeClient,"REQUEST_BUYER_RESTRICTION",restrictBuyer,requestRestrictKey);Assert.Equal(HttpStatusCode.OK,submittedRestrict.StatusCode);
 var buyerRestrictionRequest=(await submittedRestrict.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("requestId").GetGuid();
 Assert.Equal(HttpStatusCode.OK,(await Post(storeClient,"REQUEST_BUYER_RESTRICTION",restrictBuyer,requestRestrictKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(storeClient,"REQUEST_BUYER_RESTRICTION",restrictBuyer)).StatusCode);
 var decisionRestrict=new{requestId=buyerRestrictionRequest,decision="APPROVE",reason="CI manager reviewed"};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(operatorClient,"DECIDE_BUYER_RESTRICTION",decisionRestrict)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(storeClient,"DECIDE_BUYER_RESTRICTION",decisionRestrict)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(other,"DECIDE_BUYER_RESTRICTION",decisionRestrict)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(customer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"})).StatusCode);
 Assert.Equal("BUYER_PURCHASE_TEMPORARILY_RESTRICTED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",input))).Message);
 var restrictedReplay=await Command(buyer,"PLACE_ORDER",input,key);Assert.Equal(retry.GetProperty("Id").GetGuid(),restrictedReplay.GetProperty("Id").GetGuid());
 Assert.Equal(HttpStatusCode.OK,(await customer.GetAsync("/api/v1/orders/"+orderId)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await customer.GetAsync("/api/v1/me/profile")).StatusCode);
 var restrictedPage=await operatorClient.GetAsync("/api/v1/workforce/accounts?purchaseState=RESTRICTED");Assert.Equal(HttpStatusCode.OK,restrictedPage.StatusCode);
 Assert.Contains((await restrictedPage.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),x=>x.GetProperty("accountId").GetGuid()==buyer);
 var history=await operatorClient.GetAsync("/api/v1/workforce/buyer-restrictions?accountId="+buyer);Assert.Equal(HttpStatusCode.OK,history.StatusCode);
 Assert.All((await history.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),x=>Assert.False(x.GetProperty("mayDecide").GetBoolean()));
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/workforce/buyer-restrictions")).StatusCode);
 var restoreBuyer=new{accountId=buyer,kind="RESTORE",durationHours=0,reason="CI reviewed correction",caseReference="CI-RESTORE",expectedStateVersion=1};
 var submittedRestore=await Post(storeClient,"REQUEST_BUYER_RESTRICTION",restoreBuyer);Assert.Equal(HttpStatusCode.OK,submittedRestore.StatusCode);
 var restoreRequestId=(await submittedRestore.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("requestId").GetGuid();
 Assert.Equal(HttpStatusCode.OK,(await Post(other,"DECIDE_BUYER_RESTRICTION",new{requestId=restoreRequestId,decision="APPROVE",reason="CI restored purchase"})).StatusCode);
 var restrictionNotices=await db.Documents.AsNoTracking().Where(d=>d.Kind=="NOTIFICATION"&&d.OwnerId==buyer).ToListAsync();
 Assert.Contains(restrictionNotices,d=>JsonSerializer.Deserialize<CommerceNotification>(d.Body)!.Code=="BUYER_PURCHASE_RESTRICTED");
 Assert.Contains(restrictionNotices,d=>JsonSerializer.Deserialize<CommerceNotification>(d.Body)!.Code=="BUYER_PURCHASE_RESTORED");
 var restoredDirectory=await operatorClient.GetAsync("/api/v1/workforce/accounts?purchaseState=RESTRICTED");Assert.DoesNotContain((await restoredDirectory.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),x=>x.GetProperty("accountId").GetGuid()==buyer);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"SET_STAFF_PERMISSION",new{accountId=seller,permission="SUPPORT",active=false})).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync("/api/v1/workforce/organization-leads")).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"UPDATE_ORGANIZATION_LEAD",followup,statusKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"BUILD_SETTLEMENTS",new{})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await other.GetAsync(supportShippingPath)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync("/api/v1/workforce/accounts")).StatusCode);
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync("/api/v1/workforce/accounts")).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync("/api/v1/workforce/dashboard")).StatusCode);
 var dashResponse=await operatorClient.GetAsync("/api/v1/workforce/dashboard");Assert.Equal(HttpStatusCode.OK,dashResponse.StatusCode);
 var dash=await dashResponse.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal(await identity.Accounts.AsNoTracking().CountAsync(),dash.GetProperty("users").GetInt32());Assert.Equal(JsonValueKind.Null,dash.GetProperty("receivedRevenueRial").ValueKind);
 Assert.True(dash.GetProperty("activeSellers").GetInt32()>0);Assert.True(dash.GetProperty("orders").GetInt32()>0);
 Assert.True(dash.GetProperty("supportConsumedRial").ValueKind is JsonValueKind.Null or JsonValueKind.Number);
 Assert.Equal(HttpStatusCode.BadRequest,(await operatorClient.GetAsync("/api/v1/workforce/accounts?role=INVALID")).StatusCode);
 var sellerAccountFilter=await operatorClient.GetAsync("/api/v1/workforce/accounts?page=1&role=SELLER&verification=VERIFIED");Assert.Equal(HttpStatusCode.OK,sellerAccountFilter.StatusCode);
 Assert.All((await sellerAccountFilter.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),a=>{Assert.True(a.GetProperty("seller").GetBoolean());Assert.True(a.GetProperty("verified").GetBoolean());});
 var staffAccountFilter=await operatorClient.GetAsync("/api/v1/workforce/accounts?page=1&role=STAFF");Assert.Equal(HttpStatusCode.OK,staffAccountFilter.StatusCode);
 Assert.All((await staffAccountFilter.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),a=>Assert.True(a.GetProperty("permissions").GetArrayLength()>0));
 var adminAccountPage=await operatorClient.GetAsync("/api/v1/workforce/accounts?page=1");Assert.Equal(HttpStatusCode.OK,adminAccountPage.StatusCode);
 var adminAccountItems=(await adminAccountPage.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray().ToArray();Assert.InRange(adminAccountItems.Length,1,20);
 Assert.All(adminAccountItems,a=>{Assert.Contains("••••",a.GetProperty("mobileMasked").GetString()!);Assert.False(a.TryGetProperty("normalizedPhone",out _));Assert.False(a.TryGetProperty("nationalId",out _));});
 var buyerPhoneForAdmin=(await identity.Accounts.AsNoTracking().SingleAsync(a=>a.Id==buyer)).NormalizedPhone;
 var findBuyerForAdmin=await PostPath(operatorClient,"/api/v1/workforce/find-customer",new{mobile=buyerPhoneForAdmin});Assert.Equal(HttpStatusCode.OK,findBuyerForAdmin.StatusCode);
 var foundBuyerForAdmin=await findBuyerForAdmin.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal(buyer,foundBuyerForAdmin.GetProperty("accountId").GetGuid());Assert.Equal(buyerPhoneForAdmin[..3]+"••••"+buyerPhoneForAdmin[^4..],foundBuyerForAdmin.GetProperty("mobileMasked").GetString());
 Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(other,"/api/v1/workforce/find-customer",new{mobile=buyerPhoneForAdmin})).StatusCode);
 var shipListForOps=await other.GetAsync("/api/v1/workforce/shipments");Assert.Equal(HttpStatusCode.OK,shipListForOps.StatusCode);
 Assert.All((await shipListForOps.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),o=>Assert.Equal("DELIVERY",o.GetProperty("fulfillmentMode").GetString()));
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/workforce/shipments")).StatusCode);
 var ordersForOps=await other.GetAsync("/api/v1/workforce/orders");Assert.Equal(HttpStatusCode.OK,ordersForOps.StatusCode);
 Assert.All((await ordersForOps.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),o=>Assert.Equal(4,o.EnumerateObject().Count()));
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"SET_WORKFORCE_ACCESS",new{accountId=stranger,expectedPermissions=new[]{"OPERATIONS"},permissions=Array.Empty<string>()})).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync("/api/v1/workforce/orders")).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync("/api/v1/workforce/capabilities")).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync(supportShippingPath)).StatusCode);
 // Restore prior fixture's SUPPORT access for the existing incident tests.
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"SET_WORKFORCE_ACCESS",new{accountId=stranger,expectedPermissions=Array.Empty<string>(),permissions=new[]{"SUPPORT"}})).StatusCode);
 var restoredStaffCaps=await other.GetAsync("/api/v1/workforce/capabilities");Assert.False((await restoredStaffCaps.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("operationsManager").GetBoolean());
 using var supportShipping=await other.GetAsync(supportShippingPath);
 Assert.Equal(HttpStatusCode.OK,supportShipping.StatusCode);
 Assert.True(supportShipping.Headers.CacheControl?.NoStore==true);
 var supportShippingBody=await supportShipping.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal(orderId,supportShippingBody.GetProperty("orderId").GetGuid());
 Assert.Equal("PICKUP",supportShippingBody.GetProperty("shippingState").GetString());
 Assert.Equal(3,supportShippingBody.EnumerateObject().Count());
 Assert.Equal(HttpStatusCode.NotFound,(await other.GetAsync("/api/v1/support/orders/"+Guid.NewGuid()+"/shipping")).StatusCode);
 var supportIncidents=await other.GetAsync("/api/v1/support/incidents?page=1");Assert.Equal(HttpStatusCode.OK,supportIncidents.StatusCode);Assert.Contains((await supportIncidents.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),x=>x.GetProperty("Id").GetGuid()==incidentId);
 var unavailable=await PostPath(other,"/api/v1/support/item-returns/"+incidentId+"/unavailability-decision",new{reason="CI verified timely call and visit"});
 Assert.Equal(HttpStatusCode.OK,unavailable.StatusCode);
 Assert.Equal("CUSTOMER_UNAVAILABLE_VERIFIED",(await unavailable.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("incident").GetProperty("State").GetString());
 var sellerIncidents=await storeClient.GetAsync("/api/v1/seller/incidents?page=1");Assert.Equal(HttpStatusCode.OK,sellerIncidents.StatusCode);Assert.Contains((await sellerIncidents.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),x=>x.GetProperty("Id").GetGuid()==incidentId);
 Assert.Equal(HttpStatusCode.OK,(await other.GetAsync("/api/v1/evidence/"+evidenceId)).StatusCode);
 // The exact HTTP routes test customer-visible seller cancellation and reviewed non-delivery.
 // Production still has no delivery placement/handoff write. This isolated fixture explicitly
 // simulates the future provider's verified persisted handoff without adding a production bypass.
 using(var cancelledRead=await customer.GetAsync("/api/v1/orders/"+sellerCancelId)) {
  Assert.Equal(HttpStatusCode.OK,cancelledRead.StatusCode);
  var cancelledBody=await cancelledRead.Content.ReadFromJsonAsync<JsonElement>();
  Assert.Equal("SELLER",cancelledBody.GetProperty("CancelledBy").GetString());
  Assert.Equal("STORE_CLOSED",cancelledBody.GetProperty("CancellationReason").GetString());
 }
 var ndOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 Assert.Equal(HttpStatusCode.OK,(await Post(storeClient,"SAVE_OFFER",new{offerId,productId=product,priceRial=1000,stock=4,expectedVersion=ndOffer.Version})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(customer,"SET_CART_ITEM",new{productId=product,quantity=1})).StatusCode);
 var ndQuoteResponse=await Post(customer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 Assert.Equal(HttpStatusCode.OK,ndQuoteResponse.StatusCode);
 var ndQuote=await ndQuoteResponse.Content.ReadFromJsonAsync<JsonElement>();
 var ndOrderResponse=await Post(customer,"PLACE_ORDER",new{quoteId=ndQuote.GetProperty("Id").GetGuid(),creditGrantId=creditId,unavailableDisposition="KEEP"});
 Assert.Equal(HttpStatusCode.OK,ndOrderResponse.StatusCode);
 var ndOrder=await ndOrderResponse.Content.ReadFromJsonAsync<JsonElement>();
 var ndOrderId=ndOrder.GetProperty("Id").GetGuid();
 var ndTicket=await Post(customer,"OPEN_TICKET",new{orderId=ndOrderId,subject="CI non-delivery",message="Missing delivery"});
 Assert.Equal(HttpStatusCode.OK,ndTicket.StatusCode);
 var ndTicketId=(await ndTicket.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 var ndPath="/api/v1/support/tickets/"+ndTicketId+"/reply";
 var ndReview=new{reply="CI confirmed non-delivery",outcomeConfirmed=true,confirmNondelivery=true,evidenceReference="CI-MONO-EVIDENCE"};
 Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(customer,ndPath,ndReview)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(other,ndPath,ndReview)).StatusCode);
 db.ChangeTracker.Clear();
 var simulated=await db.Documents.SingleAsync(d=>d.Id==ndOrderId);
 var persistedNd=JsonSerializer.Deserialize<Order>(simulated.Body)!;
 simulated.Body=JsonSerializer.Serialize(persistedNd with{FulfillmentMode="DELIVERY",HandoffAtUtc=persistedNd.CreatedAtUtc});
 await db.SaveChangesAsync();
 db.ChangeTracker.Clear();
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(customer,"/api/v1/orders/"+ndOrderId+"/cancel",new{expectedVersion=1})).StatusCode);
 var ndReviewKey=Guid.NewGuid();
 var ndConfirmed=await PostPath(other,ndPath,ndReview,ndReviewKey);
 Assert.True(ndConfirmed.StatusCode==HttpStatusCode.OK,await ndConfirmed.Content.ReadAsStringAsync());
 Assert.Equal("NONDELIVERY_CONFIRMED",(await ndConfirmed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Resolution").GetString());
 Assert.Equal(HttpStatusCode.OK,(await PostPath(other,ndPath,ndReview,ndReviewKey)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(other,ndPath,ndReview)).StatusCode);
 var ndFinal=JsonSerializer.Deserialize<Order>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==ndOrderId)).Body)!;
 Assert.Equal("NONDELIVERY_CONFIRMED",ndFinal.DeliveryResolution);
 Assert.Equal("REFUNDED",ndFinal.RefundState);
 Assert.Equal("PAID",ndFinal.State); // no fabricated pre-handoff cancellation or receipt
 Assert.False((await BuyerCourierTrackingScope.ReadAsync(db,buyer,ndOrderId,CancellationToken.None)).Active);
 Assert.True((await service.BuyerOrderShippingAsync(buyer,ndOrderId,CancellationToken.None)).Terminal);
 var beforeResolvedProviderCalls=providerCalls;
 var resolvedTracking=await trackingBuyer.GetAsync("/api/v1/orders/"+ndOrderId+"/tracking");
 Assert.Equal(HttpStatusCode.OK,resolvedTracking.StatusCode);
 var resolvedTrackingBody=await resolvedTracking.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal("NOT_ACTIVE",resolvedTrackingBody.GetProperty("state").GetString());
 Assert.Equal(JsonValueKind.Null,resolvedTrackingBody.GetProperty("location").ValueKind);
 Assert.Equal(JsonValueKind.Null,resolvedTrackingBody.GetProperty("missionStatus").ValueKind);
 Assert.Equal(beforeResolvedProviderCalls,providerCalls);
 Assert.Null(ndFinal.ReceivedAtUtc);
 Assert.Equal(3,JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!.Stock);
 Assert.Equal(2,await db.Journal.AsNoTracking().CountAsync(j=>j.ResourceId==ndOrderId&&j.Event=="MONEY_TRANSFER"));
 Assert.Equal(10000L,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==creditId)).Body)!.AvailableRial);
 var currentOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 Assert.Equal(HttpStatusCode.OK,(await Post(storeClient,"SAVE_OFFER",new{offerId,productId=product,priceRial=1000,stock=1,expectedVersion=currentOffer.Version})).StatusCode);
 var p2=await Post(operatorClient,"CREATE_PROGRAM",new{name="Race CI",fundingReference="race-approved",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=4000,expiresAtUtc=DateTimeOffset.UtcNow.AddDays(1),categoryIds=new[]{category}});Assert.Equal(HttpStatusCode.OK,p2.StatusCode);
 var program2=(await p2.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 await AttestUniform();
 var racePreview=await Post(operatorClient,"PREVIEW_ATTESTED_ALLOCATION",new{programId=program2,poolRial=4000,membershipIds=new[]{FixtureMember(buyer),FixtureMember(stranger)}});Assert.Equal(HttpStatusCode.OK,racePreview.StatusCode);
 var raceDigest=(await racePreview.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("digest").GetString();
 var allocationResponse=await Post(operatorClient,"COMMIT_ATTESTED_ALLOCATION",new{programId=program2,poolRial=4000,membershipIds=new[]{FixtureMember(buyer),FixtureMember(stranger)},digest=raceDigest});
 Assert.Equal(HttpStatusCode.OK,allocationResponse.StatusCode);var grants=(await allocationResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("grants").EnumerateArray().ToDictionary(g=>g.GetProperty("AccountId").GetGuid(),g=>g.GetProperty("Id").GetGuid());
 var quotes=new Dictionary<Guid,Guid>();foreach(var pair in new[]{(buyer,customer),(stranger,other)}) {
  var address=Guid.NewGuid();Assert.Equal(HttpStatusCode.OK,(await Post(pair.Item2,"SAVE_ADDRESS",new{addressId=address,cityId=city,text="Race CI",latitude=35,longitude=51})).StatusCode);
  Assert.Equal(HttpStatusCode.OK,(await Post(pair.Item2,"SET_CART_ITEM",new{productId=product,quantity=1})).StatusCode);
  var qr=await Post(pair.Item2,"CREATE_QUOTE",new{sellerId=seller,addressId=address,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});Assert.Equal(HttpStatusCode.OK,qr.StatusCode);quotes[pair.Item1]=(await qr.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 }

 // Before any synthetic wallet funding, neither a delivery quote nor an
 // unfunded pickup order may appear to succeed through the public HTTP routes.
 // The valid pickup quote is reused by the later funded race below.
 var beforeUnavailableDocs=await db.Documents.AsNoTracking().OrderBy(d=>d.Id)
  .Select(d=>new {d.Id,d.Kind,d.OwnerId,d.Body,d.Revision}).ToArrayAsync();
 var beforeUnavailableJournal=await db.Journal.AsNoTracking().CountAsync();
 var beforeUnavailableReceipts=await db.Receipts.AsNoTracking().CountAsync();
 var beforeUnavailableCorrelations=await db.MonoDeliveryCorrelations.AsNoTracking().CountAsync();
 var sellerOrdersBefore=await storeClient.GetAsync("/api/v1/seller/orders");
 var buyerOrdersBefore=await customer.GetAsync("/api/v1/orders");
 Assert.Equal(HttpStatusCode.OK,sellerOrdersBefore.StatusCode);
 Assert.Equal(HttpStatusCode.OK,buyerOrdersBefore.StatusCode);
 var sellerOrdersJson=await sellerOrdersBefore.Content.ReadAsStringAsync();
 var buyerOrdersJson=await buyerOrdersBefore.Content.ReadAsStringAsync();

 using var unavailableDelivery=await PostPath(customer,"/api/v1/quotes",new{
  sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="DELIVERY"});
 Assert.Equal(HttpStatusCode.Conflict,unavailableDelivery.StatusCode);
 Assert.Equal("DELIVERY_INTEGRATION_UNCONFIGURED",
  (await unavailableDelivery.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
 var unfundedKey=Guid.NewGuid();
 for(var attempt=0;attempt<2;attempt++) {
  using var unfunded=await PostPath(customer,"/api/v1/orders",new{
   quoteId=quotes[buyer],creditGrantId=(Guid?)null,unavailableDisposition="KEEP"},unfundedKey);
  Assert.Equal(HttpStatusCode.Conflict,unfunded.StatusCode);
  Assert.Equal("PAYMENT_REQUIRED_PROVIDER_UNCONFIGURED",
   (await unfunded.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
 }
 var afterUnavailableDocs=await db.Documents.AsNoTracking().OrderBy(d=>d.Id)
  .Select(d=>new {d.Id,d.Kind,d.OwnerId,d.Body,d.Revision}).ToArrayAsync();
 Assert.Equal(beforeUnavailableDocs,afterUnavailableDocs);
 Assert.Equal(beforeUnavailableJournal,await db.Journal.AsNoTracking().CountAsync());
 Assert.Equal(beforeUnavailableReceipts,await db.Receipts.AsNoTracking().CountAsync());
 Assert.Equal(beforeUnavailableCorrelations,await db.MonoDeliveryCorrelations.AsNoTracking().CountAsync());
 Assert.False(JsonSerializer.Deserialize<Quote>(afterUnavailableDocs.Single(d=>d.Id==quotes[buyer]).Body)!.Used);
 using var sellerOrdersAfter=await storeClient.GetAsync("/api/v1/seller/orders");
 using var buyerOrdersAfter=await customer.GetAsync("/api/v1/orders");
 Assert.Equal(HttpStatusCode.OK,sellerOrdersAfter.StatusCode);
 Assert.Equal(HttpStatusCode.OK,buyerOrdersAfter.StatusCode);
 Assert.Equal(sellerOrdersJson,await sellerOrdersAfter.Content.ReadAsStringAsync());
 Assert.Equal(buyerOrdersJson,await buyerOrdersAfter.Content.ReadAsStringAsync());

 var race=await Task.WhenAll(Post(customer,"PLACE_ORDER",new{quoteId=quotes[buyer],creditGrantId=grants[buyer],unavailableDisposition="KEEP"}),Post(other,"PLACE_ORDER",new{quoteId=quotes[stranger],creditGrantId=grants[stranger],unavailableDisposition="KEEP"}));
 Assert.Single(race,r=>r.StatusCode==HttpStatusCode.OK);Assert.Single(race,r=>r.StatusCode==HttpStatusCode.Conflict);
 db.ChangeTracker.Clear();Assert.Equal(0,JsonSerializer.Deserialize<Offer>((await db.Documents.SingleAsync(d=>d.Id==offerId)).Body)!.Stock);
 // Only the isolated fixture seeds provider-confirmed cash; production has no cash-mint endpoint.
 db.ChangeTracker.Clear();var walletDoc=await db.Documents.SingleAsync(d=>d.Kind=="WALLET"&&d.OwnerId==buyer);walletDoc.Body=JsonSerializer.Serialize(new CashWallet(buyer,100));walletDoc.Revision++;await db.SaveChangesAsync();

 // Burst replay across independent HTTP scopes: one financial intent with one
 // idempotency key must create exactly one order and consume stock/cash once.
 currentOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 Assert.Equal(HttpStatusCode.OK,(await Post(storeClient,"SAVE_OFFER",new{
  offerId,productId=product,priceRial=1,stock=2,expectedVersion=currentOffer.Version})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(customer,"SET_CART_ITEM",new{
  productId=product,quantity=1})).StatusCode);
 var burstQuoteResponse=await Post(customer,"CREATE_QUOTE",new{
  sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 Assert.Equal(HttpStatusCode.OK,burstQuoteResponse.StatusCode);
 var burstQuoteId=(await burstQuoteResponse.Content.ReadFromJsonAsync<JsonElement>())
  .GetProperty("Id").GetGuid();
 var burstKey=Guid.NewGuid();
 var beforeBurstOrders=(await db.Documents.AsNoTracking()
  .Where(d=>d.Kind=="ORDER"&&d.OwnerId==buyer).ToListAsync()).Count;
 var burstResponses=await Task.WhenAll(Enumerable.Range(0,16).Select(_=>
  Post(customer,"PLACE_ORDER",new{
   quoteId=burstQuoteId,creditGrantId=(Guid?)null,
   unavailableDisposition="KEEP"},burstKey)));
 Assert.All(burstResponses,r=>Assert.Equal(HttpStatusCode.OK,r.StatusCode));
 var burstBodies=await Task.WhenAll(burstResponses.Select(r=>
  r.Content.ReadFromJsonAsync<JsonElement>()));
 var burstOrderIds=burstBodies.Select(x=>x.GetProperty("Id").GetGuid())
  .Distinct().ToArray();
 Assert.Single(burstOrderIds);
 db.ChangeTracker.Clear();
 Assert.Equal(beforeBurstOrders+1,(await db.Documents.AsNoTracking()
  .Where(d=>d.Kind=="ORDER"&&d.OwnerId==buyer).ToListAsync()).Count);
 Assert.Equal(1,JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking()
  .SingleAsync(d=>d.Id==offerId)).Body)!.Stock);
 Assert.Equal(99,JsonSerializer.Deserialize<CashWallet>((await db.Documents.AsNoTracking()
  .SingleAsync(d=>d.Kind=="WALLET"&&d.OwnerId==buyer)).Body)!.BalanceRial);
 Assert.Single(await db.Receipts.AsNoTracking()
  .Where(r=>r.ActorId==buyer&&r.CommandId==burstKey).ToListAsync());


 // Follow the same persisted order through buyer and seller HTTP routes. The
 // source purchase above was backed by only the isolated fixture's wallet.
 var fulfilledId=burstOrderIds[0];
 var fulfillmentOrderPath="/api/v1/orders/"+fulfilledId;
 var fulfillmentStatePath="/api/v1/seller/orders/"+fulfilledId+"/state";
 var fulfillmentPickupPath=fulfillmentOrderPath+"/pickup-confirmation";
 async Task CheckFulfillmentState(string state,int version) {
  using var buyerRead=await customer.GetAsync(fulfillmentOrderPath);
  Assert.Equal(HttpStatusCode.OK,buyerRead.StatusCode);
  var buyerBody=await buyerRead.Content.ReadFromJsonAsync<JsonElement>();
  Assert.Equal(fulfilledId,buyerBody.GetProperty("Id").GetGuid());
  Assert.Equal(state,buyerBody.GetProperty("State").GetString());
  Assert.Equal(version,buyerBody.GetProperty("Version").GetInt32());

  using var sellerRead=await storeClient.GetAsync("/api/v1/seller/orders");
  Assert.Equal(HttpStatusCode.OK,sellerRead.StatusCode);
  var sellerBody=(await sellerRead.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items")
   .EnumerateArray().Single(o=>o.GetProperty("Id").GetGuid()==fulfilledId);
  Assert.Equal(state,sellerBody.GetProperty("State").GetString());
  Assert.Equal(version,sellerBody.GetProperty("Version").GetInt32());

  var storedOrder=JsonSerializer.Deserialize<Order>((await db.Documents.AsNoTracking()
   .SingleAsync(d=>d.Id==fulfilledId&&d.OwnerId==buyer&&d.Kind=="ORDER")).Body)!;
  Assert.Equal(seller,storedOrder.SellerId);
  Assert.Equal("PICKUP",storedOrder.FulfillmentMode);
  Assert.Equal(state,storedOrder.State);
  Assert.Equal(version,storedOrder.Version);
  if(state=="COLLECTED")Assert.NotNull(storedOrder.ReceivedAtUtc);
  else Assert.Null(storedOrder.ReceivedAtUtc);
 }
 await CheckFulfillmentState("PAID",1);
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(fulfillmentOrderPath)).StatusCode);
 var fulfillmentOtherOrders=await other.GetAsync("/api/v1/orders");
 Assert.Equal(HttpStatusCode.OK,fulfillmentOtherOrders.StatusCode);
 Assert.DoesNotContain((await fulfillmentOtherOrders.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items")
  .EnumerateArray(),o=>o.GetProperty("Id").GetGuid()==fulfilledId);
 Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(customer,fulfillmentStatePath,
  new{expectedVersion=1,state="PREPARING"})).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(storeClient,fulfillmentStatePath,
  new{expectedVersion=1,state="READY_FOR_PICKUP"})).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(customer,fulfillmentPickupPath,
  new{expectedVersion=1})).StatusCode);
 await CheckFulfillmentState("PAID",1);

 var fulfillmentPrepKey=Guid.NewGuid();
 var fulfillmentPrepBody=new{expectedVersion=1,state="PREPARING"};
 Assert.Equal(HttpStatusCode.OK,(await PostPath(storeClient,fulfillmentStatePath,
  fulfillmentPrepBody,fulfillmentPrepKey)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await PostPath(storeClient,fulfillmentStatePath,
  fulfillmentPrepBody,fulfillmentPrepKey)).StatusCode);
 await CheckFulfillmentState("PREPARING",2);
 using var fulfillmentStale=await PostPath(storeClient,fulfillmentStatePath,
  new{expectedVersion=1,state="READY_FOR_PICKUP"});
 Assert.Equal(HttpStatusCode.Conflict,fulfillmentStale.StatusCode);
 Assert.Equal("ORDER_VERSION_CHANGED",
  (await fulfillmentStale.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
 Assert.Equal(HttpStatusCode.OK,(await PostPath(storeClient,fulfillmentStatePath,
  new{expectedVersion=2,state="READY_FOR_PICKUP"})).StatusCode);
 await CheckFulfillmentState("READY_FOR_PICKUP",3);

 Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(storeClient,fulfillmentPickupPath,
  new{expectedVersion=3})).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(other,fulfillmentPickupPath,
  new{expectedVersion=3})).StatusCode);
 var fulfillmentPickupKey=Guid.NewGuid();var fulfillmentPickupBody=new{expectedVersion=3};
 Assert.Equal(HttpStatusCode.OK,(await PostPath(customer,fulfillmentPickupPath,
  fulfillmentPickupBody,fulfillmentPickupKey)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await PostPath(customer,fulfillmentPickupPath,
  fulfillmentPickupBody,fulfillmentPickupKey)).StatusCode);
 await CheckFulfillmentState("COLLECTED",4);

 // Persisted in-app notifications are role-scoped and replay does not
 // duplicate them. This is not an SMS, courier or paid-provider assertion.
 var fulfillmentNotifications=await db.Documents.AsNoTracking().Where(d=>d.Kind=="NOTIFICATION"&&
  EF.Functions.JsonContains(d.Body,JsonSerializer.Serialize(new{ResourceId=fulfilledId}))).ToListAsync();
 var fulfillmentEvents=fulfillmentNotifications.Select(n=>JsonSerializer.Deserialize<CommerceNotification>(n.Body)!).ToArray();
 Assert.Equal(2,fulfillmentEvents.Count(n=>n.Code=="SELLER_ORDER_STATE"&&n.AccountId==buyer));
 Assert.Single(fulfillmentEvents,n=>n.Code=="CONFIRM_PICKUP"&&n.AccountId==seller);
 Assert.Equal(4,fulfillmentEvents.Length); // one original placement, two seller states and one confirmation

 var tinyProgram=await Command(admin,"CREATE_PROGRAM",new{name="Rounding CI",fundingReference="rounding-approved",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=1,expiresAtUtc=clock.UtcNow.AddDays(1),categoryIds=new[]{category}});
 await AttestUniform(0);
 var tinyAllocation=await CommitFixture(service,tinyProgram.GetProperty("Id").GetGuid(),1,buyer);var tinyCredit=tinyAllocation.GetProperty("grants")[0].GetProperty("Id").GetGuid();
 currentOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 await Command(seller,"SAVE_OFFER",new{offerId,productId=product,priceRial=1,stock=3,expectedVersion=currentOffer.Version});await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=3});
 q=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});order=await Command(buyer,"PLACE_ORDER",new{quoteId=q.GetProperty("Id").GetGuid(),creditGrantId=tinyCredit,unavailableDisposition="KEEP"});orderId=order.GetProperty("Id").GetGuid();
 await Command(seller,"SELLER_ORDER_STATE",new{orderId,expectedVersion=1,state="PREPARING"});await Command(seller,"SELLER_ORDER_STATE",new{orderId,expectedVersion=2,state="READY_FOR_PICKUP"});await Command(buyer,"CONFIRM_PICKUP",new{orderId,expectedVersion=3});
 for(var n=0;n<3;n++) {
  var issue=await Command(buyer,"REPORT_INCIDENT",new{orderId,orderItemId=order.GetProperty("Items")[0].GetProperty("Id").GetGuid(),type="MISSING_ITEM",quantity=1,evidenceId});
  var shortageIncidentId=issue.GetProperty("Id").GetGuid();var decisionKey=Guid.NewGuid();var decisionBody=new{decision="APPROVE",reason="CI verified shortage"};var supportDecision=await PostPath(other,"/api/v1/support/incidents/"+shortageIncidentId+"/decision",decisionBody,decisionKey);Assert.Equal(HttpStatusCode.OK,supportDecision.StatusCode);var supportReplay=await PostPath(other,"/api/v1/support/incidents/"+shortageIncidentId+"/decision",decisionBody,decisionKey);Assert.Equal(HttpStatusCode.OK,supportReplay.StatusCode);
 }
 db.ChangeTracker.Clear();
 // The earlier concurrent idempotency scenario permanently bought one rial.
 // The tiny three-item order refunds only its own two cash rials plus its
 // single credit rial, so cash must return to 99, not the pre-burst 100.
 Assert.Equal(99,JsonSerializer.Deserialize<CashWallet>((await db.Documents.SingleAsync(d=>d.Kind=="WALLET"&&d.OwnerId==buyer)).Body)!.BalanceRial);
 Assert.Equal(1,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.SingleAsync(d=>d.Id==tinyCredit)).Body)!.AvailableRial);
 // The shipping default never reserves funds from an unverified or
 // customer-supplied reference, even if a customer has enough cash.
 var destinationId=Guid.NewGuid();var evidenceReference=Guid.NewGuid();
 const string destinationsPath="/api/v1/me/withdrawal-destinations";
 const string withdrawalPath="/api/v1/me/withdrawals";
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(destinationsPath)).StatusCode);
 var disabledDestinations=await (await customer.GetAsync(destinationsPath)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.False(disabledDestinations.GetProperty("available").GetBoolean());
 Assert.Empty(disabledDestinations.GetProperty("destinations").EnumerateArray());
 Assert.Equal(HttpStatusCode.BadRequest,(await PostPath(customer,withdrawalPath,
  new{amountRial=70,ibanVerificationRequestReference="buyer-provided-fake"})).StatusCode);
 var requestInput=new{amountRial=70,verifiedDestinationId=destinationId};var deniedKey=Guid.NewGuid();
 var denied=await PostPath(customer,withdrawalPath,requestInput,deniedKey);
 Assert.Equal(HttpStatusCode.Conflict,denied.StatusCode);
 Assert.Equal("IBAN_OWNERSHIP_UNAVAILABLE",(await denied.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
 Assert.False(await db.Receipts.AsNoTracking().AnyAsync(r=>r.CommandId==deniedKey));
 Assert.False(await db.Documents.AsNoTracking().AnyAsync(d=>d.Kind=="WITHDRAWAL"));
 db.ChangeTracker.Clear();Assert.Equal(99,JsonSerializer.Deserialize<CashWallet>((await db.Documents.SingleAsync(d=>d.Kind=="WALLET"&&d.OwnerId==buyer)).Body)!.BalanceRial);

 // A synthetic adapter is injected ONLY into this disposable test, never the
 // shipping runtime. It is intentionally capable of returning contaminated
 // results to prove that even a provider mistake cannot leak another owner.
 var trustedDestination=new VerifiedWithdrawalDestination(destinationId,buyer,evidenceReference,"0042",DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddHours(1));
 var verifier=new TestIbanOwnershipVerifier{Destinations=new[]{trustedDestination}};
 using var verifiedFactory=factory.WithWebHostBuilder(b=>b.ConfigureServices(services=>{
  services.RemoveAll<IExternalIbanOwnershipVerifier>();
  services.AddSingleton<IExternalIbanOwnershipVerifier>(verifier);
 }));
 using var verifiedCustomer=verifiedFactory.CreateClient();using var verifiedOther=verifiedFactory.CreateClient();
 verifiedCustomer.DefaultRequestHeaders.Authorization=customer.DefaultRequestHeaders.Authorization;
 verifiedOther.DefaultRequestHeaders.Authorization=other.DefaultRequestHeaders.Authorization;
 var foreignRead=await (await verifiedOther.GetAsync(destinationsPath)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.Empty(foreignRead.GetProperty("destinations").EnumerateArray());
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(verifiedOther,withdrawalPath,requestInput)).StatusCode);
 verifier.Destinations=new[]{trustedDestination with{ExpiresAtUtc=trustedDestination.VerifiedAtUtc.AddSeconds(1)}};
 var expired=await PostPath(verifiedCustomer,withdrawalPath,requestInput);
 Assert.Equal(HttpStatusCode.Conflict,expired.StatusCode);
 Assert.Equal("IBAN_OWNERSHIP_NOT_VERIFIED",(await expired.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
 verifier.Destinations=new[]{trustedDestination,trustedDestination};
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(verifiedCustomer,withdrawalPath,requestInput)).StatusCode);
 verifier.Destinations=new[]{trustedDestination};
 var visibleDestinations=await (await verifiedCustomer.GetAsync(destinationsPath)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.True(visibleDestinations.GetProperty("available").GetBoolean());
 var visibleDestination=Assert.Single(visibleDestinations.GetProperty("destinations").EnumerateArray());
 Assert.Equal(destinationId,visibleDestination.GetProperty("id").GetGuid());
 Assert.Equal("0042",visibleDestination.GetProperty("ibanLastFour").GetString());
 Assert.Equal(2,visibleDestination.EnumerateObject().Count()); // no provider evidence, owner or full IBAN
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(verifiedCustomer,withdrawalPath,new{amountRial=100,verifiedDestinationId=destinationId})).StatusCode); // available credit cannot be withdrawn
 Assert.Equal(HttpStatusCode.BadRequest,(await PostPath(verifiedCustomer,withdrawalPath,new{amountRial=70,verifiedDestinationId=destinationId,proof="forged"})).StatusCode);
 var withdrawalKey=Guid.NewGuid();
 var accepted=await PostPath(verifiedCustomer,withdrawalPath,requestInput,withdrawalKey);
 Assert.Equal(HttpStatusCode.OK,accepted.StatusCode);
 var withdrawal=await accepted.Content.ReadFromJsonAsync<JsonElement>();
 var financeWithdrawal=await operatorClient.GetAsync("/api/v1/finance/cases/"+withdrawal.GetProperty("Id").GetGuid()+"/withdrawal");Assert.True(financeWithdrawal.StatusCode==HttpStatusCode.OK,await financeWithdrawal.Content.ReadAsStringAsync());
 var wd=await financeWithdrawal.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("0042",wd.GetProperty("ibanLastFour").GetString());Assert.False(wd.GetProperty("bankConfirmed").GetBoolean());Assert.False(wd.TryGetProperty("verifiedDestinationId",out _));

 Assert.Equal("FINANCE_REVIEW_PENDING",withdrawal.GetProperty("State").GetString());
 Assert.Equal(destinationId,withdrawal.GetProperty("VerifiedDestinationId").GetGuid());
 Assert.Equal(evidenceReference.ToString(),withdrawal.GetProperty("IbanVerificationRequestReference").GetString());
 Assert.Equal("0042",withdrawal.GetProperty("IbanLastFour").GetString());
 Assert.Equal(72d,(DateTimeOffset.Parse(withdrawal.GetProperty("DueAtUtc").GetString()!)-DateTimeOffset.Parse(withdrawal.GetProperty("RequestedAtUtc").GetString()!)).TotalHours);
 verifier.IsAvailable=false; // receipt replay does not reserve a second time
 Assert.True(JsonElement.DeepEquals(withdrawal,await (await PostPath(verifiedCustomer,withdrawalPath,requestInput,withdrawalKey)).Content.ReadFromJsonAsync<JsonElement>()));
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(verifiedCustomer,withdrawalPath,requestInput)).StatusCode);
 db.ChangeTracker.Clear();Assert.Equal(29,JsonSerializer.Deserialize<CashWallet>((await db.Documents.SingleAsync(d=>d.Kind=="WALLET"&&d.OwnerId==buyer)).Body)!.BalanceRial);
 var releaseKey=Guid.NewGuid();var release=new{withdrawalId=withdrawal.GetProperty("Id").GetGuid()};
 var releasePath=withdrawalPath+"/"+release.withdrawalId+"/cancel";
 Assert.Equal(HttpStatusCode.Forbidden,(await PostPath(verifiedOther,releasePath,new{})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await PostPath(verifiedCustomer,releasePath,new{},releaseKey)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await PostPath(verifiedCustomer,releasePath,new{},releaseKey)).StatusCode);
 db.ChangeTracker.Clear();Assert.Equal(99,JsonSerializer.Deserialize<CashWallet>((await db.Documents.SingleAsync(d=>d.Kind=="WALLET"&&d.OwnerId==buyer)).Body)!.BalanceRial);
 Assert.Equal(1,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.SingleAsync(d=>d.Id==tinyCredit)).Body)!.AvailableRial);

 // Timed jobs escalate once without pretending to transfer funds, and settlement preparation does not fabricate payment.
 verifier.IsAvailable=true;
 withdrawal=await (await PostPath(verifiedCustomer,withdrawalPath,requestInput)).Content.ReadFromJsonAsync<JsonElement>();
 var lateWithdrawalId=withdrawal.GetProperty("Id").GetGuid();clock.UtcNow=clock.UtcNow.AddHours(73);
 Assert.Equal(1,(await Command(admin,"ASSESS_WITHDRAWAL_SLA",new{})).GetProperty("escalated").GetInt32());
 Assert.Equal(0,(await Command(admin,"ASSESS_WITHDRAWAL_SLA",new{})).GetProperty("escalated").GetInt32());
 var overdue=JsonSerializer.Deserialize<Withdrawal>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==lateWithdrawalId)).Body)!;
 Assert.True(overdue.SlaEscalated);Assert.Equal("FINANCE_REVIEW_PENDING",overdue.State);
 var afterWindow=await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"REPORT_INCIDENT",new{orderId,orderItemId=order.GetProperty("Items")[0].GetProperty("Id").GetGuid(),type="MISSING_ITEM",quantity=1,evidenceId}));Assert.Equal("INCIDENT_WINDOW_EXPIRED",afterWindow.Message);
 var settlementRun=await Command(admin,"BUILD_SETTLEMENTS",new{});Assert.NotEmpty(settlementRun.EnumerateArray());
 Assert.All(settlementRun.EnumerateArray(),s=>Assert.Contains(s.GetProperty("State").GetString(),new[]{"READY_FOR_BANK_TRANSFER","FINANCE_REVIEW_REQUIRED"}));
 Assert.Empty((await Command(admin,"BUILD_SETTLEMENTS",new{})).EnumerateArray());

 // Seller report is server-scoped and aggregate-only.
 var sellerReportResponse=await storeClient.GetAsync("/api/v1/seller/report");
 Assert.Equal(HttpStatusCode.OK,sellerReportResponse.StatusCode);
 var sellerReport=await sellerReportResponse.Content.ReadFromJsonAsync<JsonElement>();
 var reportOrders=sellerReport.GetProperty("orders").GetInt32();
 Assert.True(reportOrders>0);
 Assert.Equal(reportOrders,
  sellerReport.GetProperty("paid").GetInt32()+
  sellerReport.GetProperty("preparing").GetInt32()+
  sellerReport.GetProperty("readyForPickup").GetInt32()+
  sellerReport.GetProperty("collected").GetInt32()+
  sellerReport.GetProperty("cancelled").GetInt32());
 Assert.True(sellerReport.GetProperty("grossRial").GetInt64()>=0);
 Assert.True(sellerReport.GetProperty("preparedSettlements").GetInt32()>=1);
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/seller/report")).StatusCode);

 // Organization portal is scoped to explicit MANAGER membership and omits sensitive source/member identities.
 // The remaining cross-tenant/credit tests start from explicitly historical,
 // already approved organization records. New creation is exercised above.
 async Task<Guid> HistoricalOrganization(string name,string reference,string type){
  var id=Guid.NewGuid();db.Documents.Add(new CommerceDocument{Id=id,OwnerId=admin,Kind="ORGANIZATION",Revision=1,Body=JsonSerializer.Serialize(new CommerceOrganization(id,name,reference,type))});await db.SaveChangesAsync();return id;
 }
 var organizationId=await HistoricalOrganization("CI organization","private-registration-ref","SUPPORTIVE");
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/organization/dashboard")).StatusCode);
 var managerResponse=await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId,accountId=stranger,role="MANAGER"});
 Assert.Equal(HttpStatusCode.OK,managerResponse.StatusCode);
 var beneficiaryResponse=await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId,accountId=buyer,role="BENEFICIARY",memberGroup="SUPPORT_RECIPIENT"});
 Assert.Equal(HttpStatusCode.OK,beneficiaryResponse.StatusCode);
 Assert.Equal("SUPPORT_RECIPIENT",(await beneficiaryResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("MemberGroup").GetString());
 Assert.Equal(HttpStatusCode.BadRequest,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId,accountId=seller,role="BENEFICIARY"})).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_PROGRAM",new{name="CI welfare",fundingReference="no-hana-welfare-funding",fundingOrigin="HANA",allocationMode="ORGANIZATION_DEFINED",fundedRial=5000,expiresAtUtc=DateTimeOffset.UtcNow.AddDays(30),categoryIds=new[]{category},organizationId,programKind="WELFARE"})).StatusCode);
 var rosterPath="/api/v1/organization/"+organizationId+"/roster";
 Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync(rosterPath)).StatusCode);
 var managerRoster=await other.GetAsync(rosterPath);Assert.Equal(HttpStatusCode.OK,managerRoster.StatusCode);
 var rosterBody=await managerRoster.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal(organizationId,rosterBody.GetProperty("organizationId").GetGuid());
 Assert.Equal(2,rosterBody.GetProperty("items").GetArrayLength());
 Assert.All(rosterBody.GetProperty("items").EnumerateArray(),m=>Assert.Equal(5,m.EnumerateObject().Count()));
 Assert.Equal(HttpStatusCode.NotFound,(await other.GetAsync("/api/v1/organization/"+Guid.NewGuid()+"/roster")).StatusCode);
 // Enrollment declarations through the actual API are organization-scoped,
 // remain pending verification, and never leak a raw phone or national ID.
 var enrollmentPath="/api/v1/organization/"+organizationId+"/enrollments";
 var enrollmentInput=new{memberGroup="SUPPORT_RECIPIENT",displayName="CI declared recipient",reference="0012345679",mobile="09129999123"};
 Assert.Equal(HttpStatusCode.NotFound,(await PostPath(customer,enrollmentPath+"/preview",enrollmentInput)).StatusCode);
 var previewResponse=await PostPath(other,enrollmentPath+"/preview",enrollmentInput);Assert.True(previewResponse.StatusCode==HttpStatusCode.OK,await previewResponse.Content.ReadAsStringAsync());
 var preview=await previewResponse.Content.ReadFromJsonAsync<JsonElement>();Assert.True(preview.GetProperty("valid").GetBoolean());
 var previewKey=preview.GetProperty("previewToken").GetString()!;
 var enrollmentCommit=new{enrollmentInput.memberGroup,enrollmentInput.displayName,enrollmentInput.reference,enrollmentInput.mobile,previewToken=previewKey};
 var enrollmentCommand=Guid.NewGuid();
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(other,enrollmentPath+"/commit",enrollmentCommit with{displayName="modified"},enrollmentCommand)).StatusCode);
 var enrolled=await PostPath(other,enrollmentPath+"/commit",enrollmentCommit,enrollmentCommand);Assert.Equal(HttpStatusCode.OK,enrolled.StatusCode);
 var enrolledJson=await enrolled.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal(1,enrolledJson.GetProperty("createdCount").GetInt32());
 Assert.Equal("PENDING_VERIFICATION",enrolledJson.GetProperty("items")[0].GetProperty("state").GetString());
 Assert.DoesNotContain("0012345679",enrolledJson.GetRawText());Assert.DoesNotContain("09129999123",enrolledJson.GetRawText());
 var retryEnrollment=await PostPath(other,enrollmentPath+"/commit",enrollmentCommit,enrollmentCommand);Assert.Equal(HttpStatusCode.OK,retryEnrollment.StatusCode);
 Assert.Equal(enrolledJson.GetProperty("items")[0].GetProperty("id").GetGuid(),(await retryEnrollment.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items")[0].GetProperty("id").GetGuid());
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(other,enrollmentPath+"/commit",enrollmentCommit)).StatusCode);
 var duplicatePreview=await PostPath(other,enrollmentPath+"/preview",enrollmentInput);Assert.False((await duplicatePreview.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("valid").GetBoolean());
 async Task<HttpResponseMessage> ImportEnrollment(string operation,byte[] bytes,string fileName,string? token=null,Guid? command=null)
 {
  using var form=new MultipartFormDataContent();form.Add(new StringContent("EMPLOYEE"),"memberGroup");form.Add(new ByteArrayContent(bytes),"file",fileName);
  if(token!=null)form.Add(new StringContent(token),"previewToken");
  using var req=new HttpRequestMessage(HttpMethod.Post,enrollmentPath+"/"+operation){Content=form};if(command is Guid key)req.Headers.Add("Idempotency-Key",key.ToString());
  return await other.SendAsync(req);
 }
 var excelRows=OrganizationImportFoundationTests.RosterXlsxForIntegration();
 var excelPreviewResponse=await ImportEnrollment("preview",excelRows,"people.xlsx");Assert.Equal(HttpStatusCode.OK,excelPreviewResponse.StatusCode);
 var excelPreview=await excelPreviewResponse.Content.ReadFromJsonAsync<JsonElement>();Assert.True(excelPreview.GetProperty("valid").GetBoolean());Assert.Equal(2,excelPreview.GetProperty("totalRows").GetInt32());
 var excelCommit=await ImportEnrollment("commit",excelRows,"people.xlsx",excelPreview.GetProperty("previewToken").GetString(),Guid.NewGuid());Assert.Equal(HttpStatusCode.OK,excelCommit.StatusCode);
 Assert.Equal(2,(await excelCommit.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("createdCount").GetInt32());
 var listedEnrollments=await other.GetAsync(enrollmentPath);Assert.Equal(HttpStatusCode.OK,listedEnrollments.StatusCode);
 Assert.Equal(3,(await listedEnrollments.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").GetArrayLength());
 Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync(enrollmentPath)).StatusCode);
 var storedEnrollment=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="ORGANIZATION_ENROLLMENT"&&d.OwnerId==organizationId).ToListAsync());
 Assert.Equal(3,storedEnrollment.Count);Assert.All(storedEnrollment,d=>{Assert.DoesNotContain("0012345679",d.Body);Assert.DoesNotContain("09129999123",d.Body);});

 var orgProgram=await Post(operatorClient,"CREATE_PROGRAM",new{name="CI organization program",fundingReference="private-funding-ref",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=5000,expiresAtUtc=DateTimeOffset.UtcNow.AddDays(30),categoryIds=new[]{category},organizationId});
 Assert.Equal(HttpStatusCode.OK,orgProgram.StatusCode);
 var organizationDashboard=await other.GetAsync("/api/v1/organization/dashboard");
 Assert.Equal(HttpStatusCode.OK,organizationDashboard.StatusCode);
 var organizationBody=await organizationDashboard.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal("CI organization",organizationBody.GetProperty("organizations")[0].GetProperty("name").GetString());
 Assert.Equal(1,organizationBody.GetProperty("organizations")[0].GetProperty("beneficiaryCount").GetInt32());
 Assert.Equal("CI organization program",organizationBody.GetProperty("programs")[0].GetProperty("name").GetString());
 var organizationJson=organizationBody.GetRawText();
 Assert.DoesNotContain("private-registration-ref",organizationJson);
 Assert.DoesNotContain("private-funding-ref",organizationJson);
 Assert.DoesNotContain(buyer.ToString(),organizationJson,StringComparison.OrdinalIgnoreCase);
 // A separate organization, manager and program are never exposed via the first tenant.
 var foreignOrganizationId=await HistoricalOrganization("CI foreign organization","foreign-private-registration","SUPPORTIVE");
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId=foreignOrganizationId,accountId=seller,role="MANAGER"})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId=foreignOrganizationId,accountId=buyer,role="BENEFICIARY",memberGroup="SUPPORT_RECIPIENT"})).StatusCode);
 var foreignProgramResponse=await Post(operatorClient,"CREATE_PROGRAM",new{name="CI foreign program",fundingReference="foreign-private-funding",fundingOrigin="ORGANIZATION",allocationMode="HANA_MODEL",fundedRial=7000,expiresAtUtc=DateTimeOffset.UtcNow.AddDays(40),categoryIds=new[]{category},organizationId=foreignOrganizationId});
 Assert.Equal(HttpStatusCode.OK,foreignProgramResponse.StatusCode);
 var foreignProgramId=(await foreignProgramResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 Assert.Equal(HttpStatusCode.Forbidden,(await operatorClient.GetAsync("/api/v1/organization/dashboard")).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/organization/dashboard")).StatusCode);
 async Task<JsonElement> Dashboard(HttpClient client) {
  var response=await client.GetAsync("/api/v1/organization/dashboard");
  Assert.Equal(HttpStatusCode.OK,response.StatusCode);
  Assert.Equal("no-store",response.Headers.CacheControl?.ToString());
  return await response.Content.ReadFromJsonAsync<JsonElement>();
 }
 var local=await Dashboard(other);
 Assert.Equal(organizationId,Assert.Single(local.GetProperty("organizations").EnumerateArray()).GetProperty("id").GetGuid());
 Assert.Single(local.GetProperty("programs").EnumerateArray());
 Assert.DoesNotContain(foreignOrganizationId.ToString(),local.GetRawText(),StringComparison.OrdinalIgnoreCase);
 Assert.DoesNotContain(foreignProgramId.ToString(),local.GetRawText(),StringComparison.OrdinalIgnoreCase);
 var foreign=await Dashboard(storeClient);
 Assert.Equal(foreignOrganizationId,Assert.Single(foreign.GetProperty("organizations").EnumerateArray()).GetProperty("id").GetGuid());
 Assert.Equal(foreignProgramId,Assert.Single(foreign.GetProperty("programs").EnumerateArray()).GetProperty("id").GetGuid());
 Assert.DoesNotContain(organizationId.ToString(),foreign.GetRawText(),StringComparison.OrdinalIgnoreCase);
 // Current multi-organization managers see both only after explicit membership.
 var additionalManager=await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId=foreignOrganizationId,accountId=stranger,role="MANAGER"});
 Assert.Equal(HttpStatusCode.OK,additionalManager.StatusCode);
 var additionalMembershipId=(await additionalManager.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 var combined=await Dashboard(other);
 Assert.Equal(2,combined.GetProperty("organizations").GetArrayLength());
 Assert.Equal(2,combined.GetProperty("programs").GetArrayLength());
 Assert.All(combined.GetProperty("organizations").EnumerateArray(),o=>Assert.Equal(1,o.GetProperty("beneficiaryCount").GetInt32()));
 Assert.DoesNotContain(buyer.ToString(),combined.GetRawText(),StringComparison.OrdinalIgnoreCase);
 Assert.DoesNotContain("private-funding",combined.GetRawText());
 var membershipId=(await managerResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REVOKE_ORGANIZATION_MEMBER",new{membershipId})).StatusCode);
 var remainingOrganization=await Dashboard(other);
 Assert.Equal(foreignOrganizationId,Assert.Single(remainingOrganization.GetProperty("organizations").EnumerateArray()).GetProperty("id").GetGuid());
 Assert.Equal(foreignProgramId,Assert.Single(remainingOrganization.GetProperty("programs").EnumerateArray()).GetProperty("id").GetGuid());
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REVOKE_ORGANIZATION_MEMBER",new{membershipId=additionalMembershipId})).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync("/api/v1/organization/dashboard")).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await other.GetAsync(rosterPath)).StatusCode);
 // One supportive organization has BOTH a staff member and an aid recipient.
 // A commercial organization cannot sponsor support credit. Funding origin
 // is independent of organization type and cannot be bypassed by selecting
 // organization-defined allocation for Hena funds.
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId,accountId=stranger,role="BENEFICIARY",memberGroup="EMPLOYEE"})).StatusCode);
 var bothGroups=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP").ToListAsync()).Select(d=>JsonSerializer.Deserialize<OrganizationMembership>(d.Body)!).Where(m=>m.OrganizationId==organizationId&&m.Role=="BENEFICIARY").ToList();
 Assert.Contains(bothGroups,m=>m.MemberGroup=="EMPLOYEE"&&m.AccountId==stranger);
 Assert.Contains(bothGroups,m=>m.MemberGroup=="SUPPORT_RECIPIENT"&&m.AccountId==buyer);
 var manualProposal=new{name="اختصاص سازمان",fundingReference="organization-approved-manual-ci",fundedRial=5000,expiresAtUtc=clock.UtcNow.AddDays(30),categoryIds=new[]{category},organizationId,programKind="SUPPORTIVE",fundingOrigin="ORGANIZATION",allocationMode="ORGANIZATION_DEFINED"};
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_PROGRAM",manualProposal with{fundingOrigin="HANA"})).StatusCode);
 var commercialId=await HistoricalOrganization("CI commercial","commercial-ci","COMMERCIAL");
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId=commercialId,accountId=buyer,role="BENEFICIARY",memberGroup="SUPPORT_RECIPIENT"})).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_PROGRAM",manualProposal with{organizationId=commercialId})).StatusCode);
 var manualProgramResponse=await Post(operatorClient,"CREATE_PROGRAM",manualProposal);
 Assert.Equal(HttpStatusCode.OK,manualProgramResponse.StatusCode);
 var manualProgramId=(await manualProgramResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 var hanaProgramId=(await orgProgram.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 // Organization-bound attributed evidence can be used for a read-only
 // baseline scenario, never a new grant or a training-eligible snapshot.
 await using(var learningPreviewDb=new HanaAllocationLearningDbContext(new DbContextOptionsBuilder<HanaAllocationLearningDbContext>().UseNpgsql(connection,pg=>pg.MigrationsHistoryTable("__EFMigrationsHistory","allocation_learning")).Options)){
  await learningPreviewDb.Database.MigrateAsync();
  var eligibleMember=bothGroups.Single(m=>m.AccountId==buyer&&m.MemberGroup=="SUPPORT_RECIPIENT");
  var employeeMember=bothGroups.Single(m=>m.AccountId==stranger&&m.MemberGroup=="EMPLOYEE");
  var eligibleProgram=await service.AdminCreditProgramsAsync(admin,1,"ALL","SUPPORTIVE","PREVIEW",default);
  Assert.NotEmpty(JsonSerializer.SerializeToElement(eligibleProgram).GetProperty("items").EnumerateArray());
  await Assert.ThrowsAsync<CommerceForbidden>(()=>service.AdminCreditProgramsAsync(buyer,1,"ALL","SUPPORTIVE","ALL",default));
  await Assert.ThrowsAsync<CommerceForbidden>(()=>service.BindOrganizationResearchSourceAsync(admin,employeeMember.Id,households[stranger],"CI document",default));
  await Assert.ThrowsAsync<ArgumentException>(()=>service.BindOrganizationResearchSourceAsync(admin,eligibleMember.Id,Guid.NewGuid(),"CI document",default));
  var researchSource=await service.BindOrganizationResearchSourceAsync(admin,eligibleMember.Id,households[buyer],"CI support organization",default);
  var record=new AllocationAssessmentRecord{Id=Guid.NewGuid(),HouseholdKey=households[buyer],RecordedByAccountId=admin,EvidenceReference="CI documented source",FormulaVersion=AllocationWeightProfile.Baseline.Version,DatasetVersion="CI-ORG",SourceInstructionReference=researchSource,GeographicFactor=1m,Health=2,Hardship=1,Age=1,Size=1,Care=1,Education=1,AllocatedRial=0,AssessedAtUtc=clock.UtcNow.AddMinutes(-1),RecordedAtUtc=clock.UtcNow};
  learningPreviewDb.Assessments.Add(record);await learningPreviewDb.SaveChangesAsync();
  Assert.Empty(await AllocationTrainingLineageResolver.ResolveEligibleAsync(learningPreviewDb,new[]{record},default));
  var scenarioId=hanaProgramId;
  var beforeProgram=(await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==scenarioId)).Body;
  var beforeGrantCount=await db.Documents.CountAsync(d=>d.Kind=="CREDIT");
  var creditScenarioPreview=JsonSerializer.SerializeToElement(await service.AdminCreditPreviewAsync(admin,scenarioId,1234,new[]{eligibleMember.Id},learningPreviewDb,default));
  Assert.False(creditScenarioPreview.GetProperty("active").GetBoolean());Assert.Equal(1234L,creditScenarioPreview.GetProperty("allocatedRial").GetInt64());Assert.Equal("RESEARCH_ONLY",creditScenarioPreview.GetProperty("items")[0].GetProperty("state").GetString());
  Assert.Equal(beforeProgram,(await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==scenarioId)).Body);
  Assert.Equal(beforeGrantCount,await db.Documents.CountAsync(d=>d.Kind=="CREDIT"));
  await Assert.ThrowsAsync<CommerceConflict>(()=>service.AdminCreditPreviewAsync(admin,manualProgramId,100,new[]{eligibleMember.Id},learningPreviewDb,default));
  await Assert.ThrowsAsync<ArgumentException>(()=>service.AdminCreditPreviewAsync(admin,scenarioId,100,new[]{eligibleMember.Id,eligibleMember.Id},learningPreviewDb,default));
  var candidatePage=JsonSerializer.SerializeToElement(await service.AdminCreditCandidatesAsync(admin,scenarioId,1,learningPreviewDb,default));
  Assert.Equal("DOCUMENTED_RESEARCH",Assert.Single(candidatePage.GetProperty("items").EnumerateArray()).GetProperty("state").GetString());
 }

 var approvedManual=new{programId=manualProgramId,approvalReference="verified organizational amounts CI",beneficiaries=new[]{new{accountId=buyer,householdKey=households[buyer],amountRial=1200}}};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"ALLOCATE_ORGANIZATION_CREDIT",approvedManual)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"ALLOCATE_ORGANIZATION_CREDIT",approvedManual with{programId=hanaProgramId})).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(operatorClient,"ALLOCATE_ORGANIZATION_CREDIT",approvedManual with{beneficiaries=new[]{new{accountId=stranger,householdKey=households[stranger],amountRial=1200}}})).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"ALLOCATE_CREDIT",new{programId=manualProgramId,poolRial=1200,beneficiaries=new[]{new{accountId=buyer,householdKey=households[buyer],geographicFactor=buyerGeography,scores=new{health=1,hardship=1,age=1,size=1,care=1,education=1}}}})).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"ALLOCATE_ORGANIZATION_CREDIT",approvedManual)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId,accountId=stranger,role="MANAGER"})).StatusCode);
 // Controlled trusted identity fixture for this specific organization. No user
 // submitted national ID is accepted as evidence.
 var organizationProof=new SupportIdentityProof(Guid.NewGuid(),buyer,organizationId,households[buyer],"CI organization verified evidence",DateTimeOffset.UtcNow.AddMinutes(-1),clock.UtcNow.AddDays(90));
 db.Documents.Add(new(){Id=organizationProof.Id,OwnerId=buyer,Kind="SUPPORT_IDENTITY_PROOF",Body=JsonSerializer.Serialize(organizationProof),Revision=1});await db.SaveChangesAsync();
 var priorOrgFixtureClock=clock.UtcNow;clock.UtcNow=DateTimeOffset.UtcNow;await AttestFixture(organizationId,stranger,_=>(province,(Guid?)city,new HouseholdNeedScores(1,1,1,1,1,1)));clock.UtcNow=priorOrgFixtureClock;
 var scopedModelProgramResponse=await Post(operatorClient,"CREATE_PROGRAM",manualProposal with{name="CI organization own model",fundingReference="organization-model-test",allocationMode="HANA_MODEL"});
 Assert.Equal(HttpStatusCode.OK,scopedModelProgramResponse.StatusCode);
 var scopedModelProgramId=(await scopedModelProgramResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 var modelInput=new{organizationId,programId=scopedModelProgramId,poolRial=333,membershipIds=new[]{bothGroups.Single(m=>m.AccountId==buyer&&m.MemberGroup=="SUPPORT_RECIPIENT").Id}};
 Assert.Equal(HttpStatusCode.NotFound,(await Post(customer,"PREVIEW_ORGANIZATION_MODEL_ALLOCATION",modelInput)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"PREVIEW_ORGANIZATION_MODEL_ALLOCATION",modelInput with{programId=hanaProgramId})).StatusCode);
 var modelPreviewResponse=await Post(other,"PREVIEW_ORGANIZATION_MODEL_ALLOCATION",modelInput);Assert.True(modelPreviewResponse.StatusCode==HttpStatusCode.OK,await modelPreviewResponse.Content.ReadAsStringAsync());
 var modelPreviewResult=await modelPreviewResponse.Content.ReadFromJsonAsync<JsonElement>();
 var modelSubmitInput=new{modelInput.organizationId,modelInput.programId,modelInput.poolRial,modelInput.membershipIds,digest=modelPreviewResult.GetProperty("digest").GetString()};
 Assert.Equal(HttpStatusCode.Conflict,(await Post(other,"SUBMIT_ORGANIZATION_MODEL_ALLOCATION",modelSubmitInput with{digest=new string('0',64)})).StatusCode);
 var priorModelGrantCount=await db.Documents.CountAsync(d=>d.Kind=="CREDIT");
 var modelSubmitResponse=await Post(other,"SUBMIT_ORGANIZATION_MODEL_ALLOCATION",modelSubmitInput);Assert.True(modelSubmitResponse.StatusCode==HttpStatusCode.OK,await modelSubmitResponse.Content.ReadAsStringAsync());
 var modelPending=await modelSubmitResponse.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("SUBMITTED",modelPending.GetProperty("state").GetString());Assert.Equal(priorModelGrantCount,await db.Documents.CountAsync(d=>d.Kind=="CREDIT"));
 var modelReview=new{organizationId,requestId=modelPending.GetProperty("id").GetGuid(),expectedVersion=1,approve=true,note="CI model review"};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"REVIEW_ORGANIZATION_ALLOCATION",modelReview)).StatusCode);
 var modelApproved=await Post(operatorClient,"REVIEW_ORGANIZATION_ALLOCATION",modelReview);Assert.True(modelApproved.StatusCode==HttpStatusCode.OK,await modelApproved.Content.ReadAsStringAsync());Assert.Equal(priorModelGrantCount+1,await db.Documents.CountAsync(d=>d.Kind=="CREDIT"));

 var manualAllocated=await Post(operatorClient,"ALLOCATE_ORGANIZATION_CREDIT",approvedManual);
 Assert.Equal(HttpStatusCode.OK,manualAllocated.StatusCode);
 var manualResult=await manualAllocated.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal("ORGANIZATION_DEFINED",manualResult.GetProperty("allocationMode").GetString());
 Assert.Equal(1200L,manualResult.GetProperty("grants")[0].GetProperty("GrantedRial").GetInt64());
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"ALLOCATE_ORGANIZATION_CREDIT",approvedManual)).StatusCode);

 async Task<JsonElement> ManualUsage(){
  var report=await Dashboard(other);
  Assert.DoesNotContain(buyer.ToString(),report.GetRawText(),StringComparison.OrdinalIgnoreCase);
  return report.GetProperty("programs").EnumerateArray().Single(p=>p.GetProperty("id").GetGuid()==manualProgramId).GetProperty("usage");
 }
 var usageBefore=await ManualUsage();
 Assert.Equal(1200L,usageBefore.GetProperty("allocatedRial").GetInt64());
 Assert.Equal(1200L,usageBefore.GetProperty("availableRial").GetInt64());
 Assert.Equal(0L,usageBefore.GetProperty("consumedRial").GetInt64());
 var usageOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 await Command(seller,"SAVE_OFFER",new{offerId,productId=product,priceRial=10,stock=4,expectedVersion=usageOffer.Version});
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=1});
 var usageQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 var usageOrder=await Command(buyer,"PLACE_ORDER",new{quoteId=usageQuote.GetProperty("Id").GetGuid(),creditGrantId=manualResult.GetProperty("grants")[0].GetProperty("Id").GetGuid(),unavailableDisposition="KEEP"});
 var usagePaid=await ManualUsage();Assert.Equal(10L,usagePaid.GetProperty("consumedRial").GetInt64());Assert.Equal(1190L,usagePaid.GetProperty("availableRial").GetInt64());
 await Command(buyer,"CANCEL_ORDER",new{orderId=usageOrder.GetProperty("Id").GetGuid(),expectedVersion=1,confirmCancellation=true,cashRefundRial=usageOrder.GetProperty("CashPaidRial").GetInt64(),creditRefundRial=usageOrder.GetProperty("CreditPaidRial").GetInt64()});
 var usageReturned=await ManualUsage();Assert.Equal(0L,usageReturned.GetProperty("consumedRial").GetInt64());Assert.Equal(10L,usageReturned.GetProperty("refundedRial").GetInt64());Assert.Equal(1200L,usageReturned.GetProperty("availableRial").GetInt64());
 Assert.Equal(10L,usageReturned.GetProperty("months").EnumerateArray().Sum(m=>m.GetProperty("refundedRial").GetInt64()));Assert.Equal(5000L,usageReturned.GetProperty("months").EnumerateArray().Sum(m=>m.GetProperty("fundedRial").GetInt64()));
 var memberUsagePath="/api/v1/organization/"+organizationId+"/member-usage/"+manualProgramId;
 Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync(memberUsagePath)).StatusCode);
 var memberUsageResponse=await other.GetAsync(memberUsagePath+"?all=true");Assert.True(memberUsageResponse.StatusCode==HttpStatusCode.OK,await memberUsageResponse.Content.ReadAsStringAsync());
 var memberUsage=await memberUsageResponse.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal(1,memberUsage.GetProperty("total").GetInt32());var usageItem=Assert.Single(memberUsage.GetProperty("items").EnumerateArray());Assert.Equal(1200L,usageItem.GetProperty("availableRial").GetInt64());Assert.DoesNotContain(buyer.ToString(),memberUsage.GetRawText(),StringComparison.OrdinalIgnoreCase);

 // Admin review joins an exact pending declaration only to a verified account.
 var employeePhone=await identity.Accounts.AsNoTracking().Where(a=>a.Id==seller).Select(a=>a.NormalizedPhone).SingleAsync();
 var employeeInput=new{memberGroup="EMPLOYEE",displayName="CI employee review",reference="employee-0001",mobile=employeePhone};
 var employeePreview=await (await PostPath(other,enrollmentPath+"/preview",employeeInput)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.True(employeePreview.GetProperty("valid").GetBoolean());
 var employeeCommit=await PostPath(other,enrollmentPath+"/commit",new{employeeInput.memberGroup,employeeInput.displayName,employeeInput.reference,employeeInput.mobile,previewToken=employeePreview.GetProperty("previewToken").GetString()});
 Assert.Equal(HttpStatusCode.OK,employeeCommit.StatusCode);var employeeEnrollment=(await employeeCommit.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items")[0].GetProperty("id").GetGuid();
 var reviewedEmployee=new{organizationId,accountId=seller,role="BENEFICIARY",memberGroup="EMPLOYEE",enrollmentId=employeeEnrollment,approvalReference="CI employee verification review"};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"GRANT_ORGANIZATION_MEMBER",reviewedEmployee)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId,accountId=seller,role="BENEFICIARY",memberGroup="EMPLOYEE"})).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",reviewedEmployee with{accountId=buyer})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await operatorClient.GetAsync(enrollmentPath)).StatusCode);
 var reviewed=await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",reviewedEmployee);Assert.Equal(HttpStatusCode.OK,reviewed.StatusCode);
 var employeeMembership=(await reviewed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 async Task<string?> EnrollmentState(Guid id)=>(await (await other.GetAsync(enrollmentPath)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray().Single(x=>x.GetProperty("id").GetGuid()==id).GetProperty("state").GetString();
 Assert.Equal("LINKED",await EnrollmentState(employeeEnrollment));
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REVOKE_ORGANIZATION_MEMBER",new{membershipId=employeeMembership})).StatusCode);
 Assert.Equal("REVOKED",await EnrollmentState(employeeEnrollment));
 // A checksum-valid national code and a verified mobile alone are not a
 // trusted identity match. Only a scoped, fresh trusted proof may link aid.
 var declaredAccount=Guid.NewGuid();var declaredHousehold=Guid.NewGuid();
 identity.Accounts.Add(new(){Id=declaredAccount,NormalizedPhone=enrollmentInput.mobile,PhoneVerifiedAtUtc=clock.UtcNow,CreatedAtUtc=clock.UtcNow});await identity.SaveChangesAsync();
 await Command(admin,"LINK_HOUSEHOLD",new{accountId=declaredAccount,householdKey=declaredHousehold,evidenceReference="CI household verification"});
 var declaredId=enrolledJson.GetProperty("items")[0].GetProperty("id").GetGuid();
 var declaredEntry=JsonSerializer.Deserialize<OrganizationEnrollment>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==declaredId)).Body)!;
 var reviewedRecipient=new{organizationId,accountId=declaredAccount,role="BENEFICIARY",memberGroup="SUPPORT_RECIPIENT",enrollmentId=declaredId,approvalReference="CI recipient review"};
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",reviewedRecipient)).StatusCode);
 var declaredProof=new SupportIdentityProof(Guid.NewGuid(),declaredAccount,organizationId,declaredHousehold,"CI trusted national verification",DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddDays(1),declaredEntry.ReferenceFingerprint);
 db.Documents.Add(new(){Id=declaredProof.Id,OwnerId=declaredAccount,Kind="SUPPORT_IDENTITY_PROOF",Body=JsonSerializer.Serialize(declaredProof),Revision=1});await db.SaveChangesAsync();
 var linkedRecipient=await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",reviewedRecipient);Assert.True(linkedRecipient.StatusCode==HttpStatusCode.OK,await linkedRecipient.Content.ReadAsStringAsync());
 Assert.Equal("LINKED",await EnrollmentState(declaredId));
 Assert.DoesNotContain(declaredEntry.ReferenceFingerprint,await (await other.GetAsync(enrollmentPath)).Content.ReadAsStringAsync());
 var rosterExportResponse=await other.GetAsync(enrollmentPath+"?all=true");Assert.Equal(HttpStatusCode.OK,rosterExportResponse.StatusCode);
 var rosterExport=await rosterExportResponse.Content.ReadFromJsonAsync<JsonElement>();Assert.True(rosterExport.GetProperty("all").GetBoolean());Assert.Equal(4,rosterExport.GetProperty("total").GetInt32());Assert.Equal(4,rosterExport.GetProperty("items").GetArrayLength());
 Assert.DoesNotContain(declaredEntry.ReferenceFingerprint,rosterExport.GetRawText());Assert.DoesNotContain(enrollmentInput.reference,rosterExport.GetRawText());Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync(enrollmentPath+"?all=true")).StatusCode);

 // Organization support is separate from all personal buyer/seller tickets.
 var orgSupportPath="/api/v1/organization/"+organizationId+"/support";
 var orgOpen=new{organizationId,subject="CI organization support",message="Initial organization request"};
 var orgTicketKey=Guid.NewGuid();var unreadBeforeSupport=(await (await other.GetAsync(orgSupportPath)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("unreadNotifications").GetInt32();
 Assert.Equal(HttpStatusCode.NotFound,(await Post(customer,"OPEN_ORGANIZATION_TICKET",orgOpen)).StatusCode);
 var orgTicketResp=await Post(other,"OPEN_ORGANIZATION_TICKET",orgOpen,orgTicketKey);
 Assert.Equal(HttpStatusCode.OK,orgTicketResp.StatusCode);
 var orgTicket=await orgTicketResp.Content.ReadFromJsonAsync<JsonElement>();var orgTicketId=orgTicket.GetProperty("id").GetGuid();
 var orgDirectoryTicket=await SupportLookup(orgTicketId,"ORGANIZATION");Assert.Equal(organizationId,orgDirectoryTicket.GetProperty("organizationId").GetGuid());Assert.Equal("NEW",orgDirectoryTicket.GetProperty("state").GetString());
 var sameOrgTicket=await Post(other,"OPEN_ORGANIZATION_TICKET",orgOpen,orgTicketKey);
 Assert.True(JsonElement.DeepEquals(orgTicket,await sameOrgTicket.Content.ReadFromJsonAsync<JsonElement>()));
 Assert.Equal(HttpStatusCode.Conflict,(await Post(other,"OPEN_ORGANIZATION_TICKET",orgOpen)).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await storeClient.GetAsync(orgSupportPath)).StatusCode);
 Assert.Equal(HttpStatusCode.Forbidden,(await customer.GetAsync("/api/v1/support/organization-tickets")).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await operatorClient.GetAsync("/api/v1/support/organization-tickets")).StatusCode);
 var orgReply=new{organizationId,ticketId=orgTicketId,expectedMessageCount=1,message="Support answer",resolve=false};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(customer,"REPLY_ORGANIZATION_TICKET",orgReply)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REPLY_ORGANIZATION_TICKET",orgReply)).StatusCode);
 var workspaceOrg=await (await other.GetAsync(orgSupportPath)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal(unreadBeforeSupport+1,workspaceOrg.GetProperty("unreadNotifications").GetInt32());
 var orgNoticeId=Assert.Single(workspaceOrg.GetProperty("notices").EnumerateArray().Where(x=>x.GetProperty("code").GetString()=="TICKET_REPLY")).GetProperty("id").GetGuid();
 Assert.Equal(HttpStatusCode.NotFound,(await Post(storeClient,"READ_ORGANIZATION_NOTIFICATION",new{organizationId,noticeId=orgNoticeId})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(other,"READ_ORGANIZATION_NOTIFICATION",new{organizationId,noticeId=orgNoticeId})).StatusCode);
 Assert.Equal(unreadBeforeSupport,(await (await other.GetAsync(orgSupportPath)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("unreadNotifications").GetInt32());
 var secondManager=await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId,accountId=seller,role="MANAGER"});Assert.Equal(HttpStatusCode.OK,secondManager.StatusCode);
 var secondManagerNotices=await (await storeClient.GetAsync(orgSupportPath)).Content.ReadFromJsonAsync<JsonElement>();Assert.False(secondManagerNotices.GetProperty("notices").EnumerateArray().Single(n=>n.GetProperty("id").GetGuid()==orgNoticeId).GetProperty("read").GetBoolean());
 var secondManagerId=(await secondManager.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("Id").GetGuid();
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REVOKE_ORGANIZATION_MEMBER",new{membershipId=secondManagerId})).StatusCode);
 var orgFollow=new{organizationId,ticketId=orgTicketId,expectedMessageCount=2,message="Further organization question"};
 Assert.Equal(HttpStatusCode.OK,(await Post(other,"FOLLOWUP_ORGANIZATION_TICKET",orgFollow)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(other,"FOLLOWUP_ORGANIZATION_TICKET",orgFollow)).StatusCode);
 var orgResolve=orgReply with{expectedMessageCount=3,message="Resolved",resolve=true};
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REPLY_ORGANIZATION_TICKET",orgResolve)).StatusCode);
 var orgThread=await (await other.GetAsync(orgSupportPath+"/"+orgTicketId+"/messages")).Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal("RESOLVED",orgThread.GetProperty("ticket").GetProperty("state").GetString());Assert.Equal(4,orgThread.GetProperty("items").GetArrayLength());
 Assert.Equal(HttpStatusCode.Conflict,(await Post(other,"FOLLOWUP_ORGANIZATION_TICKET",orgFollow with{expectedMessageCount=4})).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await storeClient.GetAsync(orgSupportPath+"/"+orgTicketId+"/messages")).StatusCode);
 Assert.DoesNotContain(orgTicketId.ToString(),await (await other.GetAsync("/api/v1/me/tickets")).Content.ReadAsStringAsync(),StringComparison.OrdinalIgnoreCase);
 // Welfare is organization-funded, separately posted, and available to a
 // verified employee with no national-ID/household aid proof.
 var welfareAccount=Guid.NewGuid();var welfareAddress=Guid.NewGuid();
 identity.Accounts.Add(new(){Id=welfareAccount,NormalizedPhone="09129999889",PhoneVerifiedAtUtc=clock.UtcNow,CreatedAtUtc=clock.UtcNow});await identity.SaveChangesAsync();
 var welfareMember=await Command(admin,"GRANT_ORGANIZATION_MEMBER",new{organizationId=commercialId,accountId=welfareAccount,role="BENEFICIARY",memberGroup="EMPLOYEE"});
 var welfareProgram=await Command(admin,"CREATE_PROGRAM",new{name="رفاه کارکنان آزمون",fundingReference="CI employer approved funding",fundedRial=5000,expiresAtUtc=clock.UtcNow.AddDays(30),categoryIds=new[]{category},organizationId=commercialId,programKind="WELFARE",fundingOrigin="ORGANIZATION",allocationMode="ORGANIZATION_DEFINED"});
 var welfareProgramId=welfareProgram.GetProperty("Id").GetGuid();var welfareInput=new{programId=welfareProgramId,approvalReference="CI employer approved employee amounts",beneficiaries=new[]{new{accountId=welfareAccount,amountRial=1000}}};
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(stranger,"ALLOCATE_WELFARE_CREDIT",welfareInput));
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(admin,"ALLOCATE_WELFARE_CREDIT",welfareInput with{beneficiaries=new[]{new{accountId=buyer,amountRial=1000}}}));
 var welfareAllocation=await Command(admin,"ALLOCATE_WELFARE_CREDIT",welfareInput);var welfareGrant=welfareAllocation.GetProperty("grants")[0].GetProperty("Id").GetGuid();
 Assert.Equal("WELFARE",welfareAllocation.GetProperty("grants")[0].GetProperty("FundKind").GetString());
 Assert.Equal(JsonValueKind.Null,welfareAllocation.GetProperty("grants")[0].GetProperty("HouseholdKey").ValueKind);
 Assert.Equal("VERIFICATION_REQUIRED",JsonSerializer.SerializeToElement(await service.BuyerProfileAsync(welfareAccount,CancellationToken.None)).GetProperty("supportiveCreditIdentity").GetString());
 Assert.Single(JsonSerializer.SerializeToElement(await service.ReadAsync(welfareAccount,"CREDIT",null,1,view:"BUYER")).GetProperty("items").EnumerateArray());
 await Command(welfareAccount,"SAVE_BUYER_NAME",new{name="CI employee",expectedVersion=0});
 await Command(welfareAccount,"SAVE_ADDRESS",new{addressId=welfareAddress,cityId=city,text="CI employee address",latitude=35m,longitude=51m});
 var welfareOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 await Command(seller,"SAVE_OFFER",new{offerId,productId=product,priceRial=20,stock=4,expectedVersion=welfareOffer.Version});
 await Command(welfareAccount,"SET_CART_ITEM",new{productId=product,quantity=1});
 var welfareQuote=await Command(welfareAccount,"CREATE_QUOTE",new{sellerId=seller,addressId=welfareAddress,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 var welfareOrder=await Command(welfareAccount,"PLACE_ORDER",new{quoteId=welfareQuote.GetProperty("Id").GetGuid(),creditGrantId=welfareGrant,unavailableDisposition="KEEP"});
 var welfareOrderId=welfareOrder.GetProperty("Id").GetGuid();Assert.Equal("WELFARE",welfareOrder.GetProperty("CreditFundKind").GetString());Assert.Equal(20L,welfareOrder.GetProperty("CreditPaidRial").GetInt64());
 var employeeInvoice=JsonSerializer.SerializeToElement(await service.PurchaseInvoiceAsync(welfareAccount,welfareOrderId,CancellationToken.None));Assert.Equal("WELFARE",employeeInvoice.GetProperty("creditFundKind").GetString());
 await Command(admin,"REVOKE_ORGANIZATION_MEMBER",new{membershipId=welfareMember.GetProperty("Id").GetGuid()});
 Assert.Empty(JsonSerializer.SerializeToElement(await service.ReadAsync(welfareAccount,"CREDIT",null,1,view:"BUYER")).GetProperty("items").EnumerateArray());
 await Command(welfareAccount,"CANCEL_ORDER",new{orderId=welfareOrderId,expectedVersion=1,confirmCancellation=true,cashRefundRial=0,creditRefundRial=20});
 Assert.Equal(1000L,JsonSerializer.Deserialize<CreditGrant>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==welfareGrant)).Body)!.AvailableRial);
 var welfareLedger=await db.Journal.AsNoTracking().Where(j=>j.ResourceId==welfareOrderId&&j.Event=="MONEY_TRANSFER").ToListAsync();
 Assert.Equal(2,welfareLedger.Count);Assert.All(welfareLedger,j=>Assert.Equal("WELFARE",JsonSerializer.Deserialize<JsonElement>(j.Body).GetProperty("fundKind").GetString()));
 Assert.DoesNotContain(welfareLedger,j=>j.Body.Contains("HOUSEHOLD_CREDIT:")||j.Body.Contains("BUYER_CASH:"));
 // Organization manager defines and submits a nonfinancial plan; finance
 // reviews and records its funding, then approves exact employer-selected amounts.
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId=commercialId,accountId=stranger,role="MANAGER"})).StatusCode);
 var renewedMember=await Command(admin,"GRANT_ORGANIZATION_MEMBER",new{organizationId=commercialId,accountId=welfareAccount,role="BENEFICIARY",memberGroup="EMPLOYEE"});
 var renewedMemberId=renewedMember.GetProperty("Id").GetGuid();
 var orgPlanDraft=new{organizationId=commercialId,requestId=(Guid?)null,expectedVersion=0,name="CI organization welfare proposal",programKind="WELFARE",fundingOrigin="ORGANIZATION",allocationMode="ORGANIZATION_DEFINED",requestedRial=8000L,durationDays=30,categoryIds=new[]{category}};
 Assert.Equal(HttpStatusCode.NotFound,(await Post(customer,"SAVE_ORGANIZATION_PLAN",orgPlanDraft)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(other,"SAVE_ORGANIZATION_PLAN",orgPlanDraft with{fundingOrigin="HANA"})).StatusCode);
 var planDraftResp=await Post(other,"SAVE_ORGANIZATION_PLAN",orgPlanDraft);Assert.True(planDraftResp.StatusCode==HttpStatusCode.OK,await planDraftResp.Content.ReadAsStringAsync());
 var planProposal=await planDraftResp.Content.ReadFromJsonAsync<JsonElement>();var planRequestId=planProposal.GetProperty("id").GetGuid();Assert.Equal("DRAFT",planProposal.GetProperty("state").GetString());
 Assert.DoesNotContain(planRequestId.ToString(),await (await operatorClient.GetAsync("/api/v1/finance/organization-credit-requests")).Content.ReadAsStringAsync());
 var planSubmit=new{organizationId=commercialId,requestId=planRequestId,expectedVersion=1};
 Assert.Equal(HttpStatusCode.OK,(await Post(other,"SUBMIT_ORGANIZATION_PLAN",planSubmit)).StatusCode);
 var planReview=new{organizationId=commercialId,requestId=planRequestId,expectedVersion=2,approve=true,note="CI terms approved"};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"REVIEW_ORGANIZATION_PLAN",planReview)).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REVIEW_ORGANIZATION_PLAN",planReview)).StatusCode);
 var planFunding=new{organizationId=commercialId,requestId=planRequestId,expectedVersion=3,fundingReference="CI employer plan verified funding",fundingNote="CI documented fund review"};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"FUND_ORGANIZATION_PLAN",planFunding)).StatusCode);
 var fundedPlan=await Post(operatorClient,"FUND_ORGANIZATION_PLAN",planFunding);Assert.True(fundedPlan.StatusCode==HttpStatusCode.OK,await fundedPlan.Content.ReadAsStringAsync());
 var financePlan=await operatorClient.GetAsync("/api/v1/finance/organization-directory/"+planRequestId);Assert.True(financePlan.StatusCode==HttpStatusCode.OK,await financePlan.Content.ReadAsStringAsync());
 var financePlanDetail=await financePlan.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal(8000L,financePlanDetail.GetProperty("fundedRial").GetInt64());Assert.Equal("CI documented fund review",financePlanDetail.GetProperty("fundingNote").GetString());Assert.NotEmpty(financePlanDetail.GetProperty("categoryNames").EnumerateArray());

 var fundedPlanJson=await fundedPlan.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal("FUNDED_RECORDED",fundedPlanJson.GetProperty("state").GetString());var fundedProgramId=fundedPlanJson.GetProperty("programId").GetGuid();
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"FUND_ORGANIZATION_PLAN",planFunding)).StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await Post(operatorClient,"CREATE_PROGRAM",new{name="Duplicate funding CI",fundingReference=planFunding.fundingReference,fundedRial=8000,expiresAtUtc=DateTimeOffset.UtcNow.AddDays(1),categoryIds=new[]{category},organizationId=commercialId,programKind="WELFARE",fundingOrigin="ORGANIZATION",allocationMode="ORGANIZATION_DEFINED"})).StatusCode);
 var candidatePath="/api/v1/organization/"+commercialId+"/allocation-candidates?programId="+fundedProgramId;
 Assert.Equal(HttpStatusCode.NotFound,(await customer.GetAsync(candidatePath)).StatusCode);
 var candidatesResp=await other.GetAsync(candidatePath);Assert.True(candidatesResp.StatusCode==HttpStatusCode.OK,await candidatesResp.Content.ReadAsStringAsync());
 var candidate=Assert.Single((await candidatesResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());Assert.Equal(renewedMemberId,candidate.GetProperty("membershipId").GetGuid());Assert.True(candidate.GetProperty("eligible").GetBoolean());Assert.DoesNotContain(welfareAccount.ToString(),candidate.GetRawText());
 var amountProposal=new{organizationId=commercialId,programId=fundedProgramId,lines=new[]{new{membershipId=renewedMemberId,amountRial=2500L}}};
 var allocationRequestResponse=await Post(other,"SUBMIT_ORGANIZATION_ALLOCATION",amountProposal);Assert.True(allocationRequestResponse.StatusCode==HttpStatusCode.OK,await allocationRequestResponse.Content.ReadAsStringAsync());
 var allocationRequest=await allocationRequestResponse.Content.ReadFromJsonAsync<JsonElement>();var allocationRequestId=allocationRequest.GetProperty("id").GetGuid();
 var financeAllocationHttp=await operatorClient.GetAsync("/api/v1/finance/organization-directory/"+allocationRequestId);Assert.True(financeAllocationHttp.StatusCode==HttpStatusCode.OK,await financeAllocationHttp.Content.ReadAsStringAsync());
 var faDetail=await financeAllocationHttp.Content.ReadFromJsonAsync<JsonElement>();Assert.Equal(8000L,faDetail.GetProperty("fundedRial").GetInt64());
 var financeMember=Assert.Single(faDetail.GetProperty("members").EnumerateArray());Assert.Equal("EMPLOYEE",financeMember.GetProperty("memberGroup").GetString());Assert.True(financeMember.GetProperty("eligible").GetBoolean());
 Assert.Equal(HttpStatusCode.Forbidden,(await other.GetAsync("/api/v1/finance/organization-directory/"+allocationRequestId)).StatusCode);
 var financeOrgFiltered=await operatorClient.GetAsync("/api/v1/finance/organization-directory?kind=ALLOCATION&state=SUBMITTED");
 Assert.True(financeOrgFiltered.StatusCode==HttpStatusCode.OK,await financeOrgFiltered.Content.ReadAsStringAsync());Assert.Contains((await financeOrgFiltered.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray(),x=>x.GetProperty("requestId").GetGuid()==allocationRequestId);

 Assert.Equal(HttpStatusCode.Conflict,(await Post(other,"SUBMIT_ORGANIZATION_ALLOCATION",amountProposal)).StatusCode);
 var employerReview=new{organizationId=commercialId,requestId=allocationRequestId,expectedVersion=1,approve=true,note="CI employer approved 2500 Rial"};
 Assert.Equal(HttpStatusCode.Forbidden,(await Post(other,"REVIEW_ORGANIZATION_ALLOCATION",employerReview)).StatusCode);
 var reviewKey=Guid.NewGuid();var approvedAmounts=await Post(operatorClient,"REVIEW_ORGANIZATION_ALLOCATION",employerReview,reviewKey);Assert.True(approvedAmounts.StatusCode==HttpStatusCode.OK,await approvedAmounts.Content.ReadAsStringAsync());
 Assert.Equal("ALLOCATED",(await approvedAmounts.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"REVIEW_ORGANIZATION_ALLOCATION",employerReview,reviewKey)).StatusCode);
 var finalFunded=JsonSerializer.Deserialize<CreditProgram>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==fundedProgramId)).Body)!;Assert.Equal(5500L,finalFunded.UnallocatedRial);
 var requestList=await other.GetAsync("/api/v1/organization/"+commercialId+"/credit-requests");Assert.Equal(HttpStatusCode.OK,requestList.StatusCode);
 var requestBody=await requestList.Content.ReadFromJsonAsync<JsonElement>();Assert.Single(requestBody.GetProperty("allocations").EnumerateArray());Assert.DoesNotContain(welfareAccount.ToString(),requestBody.GetRawText());
 var planNoticeResponse=await other.GetAsync("/api/v1/organization/"+commercialId+"/support");Assert.Equal(HttpStatusCode.OK,planNoticeResponse.StatusCode);var planNotices=(await planNoticeResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("notices").EnumerateArray().ToArray();Assert.Contains(planNotices,n=>n.GetProperty("code").GetString()=="PLAN_FUNDED"&&n.GetProperty("resourceId").GetGuid()==planRequestId);Assert.Contains(planNotices,n=>n.GetProperty("code").GetString()=="ALLOCATION_APPROVED"&&n.GetProperty("resourceId").GetGuid()==allocationRequestId);





 // Legal quote is bound to the exact company revision; the stored invoice request
 // is private, not issued by a fiscal provider, and retains the original snapshot.
 var companyInput=new{name="CI company original",nationalId="10000123456",registrationNumber="123",economicCode="",postalCode="",address="",expectedVersion=0};
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync("/api/v1/me/profile")).StatusCode);
 var companySave=await PostPath(customer,"/api/v1/me/company",companyInput);Assert.Equal(HttpStatusCode.OK,companySave.StatusCode);
 Assert.Equal(HttpStatusCode.Conflict,(await PostPath(customer,"/api/v1/me/company",companyInput)).StatusCode);
 var ownProfile=await customer.GetAsync("/api/v1/me/profile");Assert.Equal(HttpStatusCode.OK,ownProfile.StatusCode);
 Assert.Equal(companyInput.name,(await ownProfile.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("company").GetProperty("name").GetString());
 var strangerProfile=await other.GetAsync("/api/v1/me/profile");Assert.Equal(HttpStatusCode.OK,strangerProfile.StatusCode);
 Assert.Equal(JsonValueKind.Null,(await strangerProfile.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("company").ValueKind);
 var legalOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 await Command(seller,"SAVE_OFFER",new{offerId,productId=product,priceRial=1,stock=4,expectedVersion=legalOffer.Version});
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=1});
 var legalQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="LEGAL",fulfillmentMode="PICKUP"});
 await Command(buyer,"SAVE_BUYER_COMPANY",companyInput with{name="CI company updated",expectedVersion=1});
 Assert.Equal("QUOTE_CHANGED",(await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=legalQuote.GetProperty("Id").GetGuid(),unavailableDisposition="KEEP",confirmUnavailable=true}))).Message);
 legalQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="LEGAL",fulfillmentMode="PICKUP"});
 var legalInput=new{quoteId=legalQuote.GetProperty("Id").GetGuid(),unavailableDisposition="KEEP",confirmUnavailable=true};
 var legalKey=Guid.NewGuid();
 var legalOrder=await Command(buyer,"PLACE_ORDER",legalInput,legalKey);
 Assert.True(JsonElement.DeepEquals(legalOrder,await Command(buyer,"PLACE_ORDER",legalInput,legalKey)));
 await Command(buyer,"SAVE_BUYER_COMPANY",companyInput with{name="CI company later",expectedVersion=2});
 var invoiceRead=await customer.GetAsync("/api/v1/me/company-invoices");Assert.Equal(HttpStatusCode.OK,invoiceRead.StatusCode);
 var invoice=Assert.Single((await invoiceRead.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 Assert.Equal("CI company updated",invoice.GetProperty("companyName").GetString());
 Assert.Equal("ISSUED",invoice.GetProperty("state").GetString());
 Assert.Equal(legalOrder.GetProperty("Id").GetGuid(),invoice.GetProperty("orderId").GetGuid());
 Assert.DoesNotContain("10000123456",invoice.GetRawText());
 var invoicePath="/api/v1/orders/"+legalOrder.GetProperty("Id").GetGuid()+"/invoice";
 Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync(invoicePath)).StatusCode);
 Assert.Equal(HttpStatusCode.NotFound,(await other.GetAsync(invoicePath)).StatusCode);
 var actualInvoiceResponse=await customer.GetAsync(invoicePath);
 Assert.Equal(HttpStatusCode.OK,actualInvoiceResponse.StatusCode);
 Assert.Equal("no-store",actualInvoiceResponse.Headers.CacheControl?.ToString());
 var actualInvoice=await actualInvoiceResponse.Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal("ISSUED",actualInvoice.GetProperty("state").GetString());
 Assert.Equal("NOT_RECORDED",actualInvoice.GetProperty("taxRegistrationState").GetString());
 Assert.Equal("CI Hana legal issuer",actualInvoice.GetProperty("issuer").GetProperty("legalName").GetString());
 Assert.Equal("CI company updated",actualInvoice.GetProperty("company").GetProperty("name").GetString());
 Assert.Equal("10000123456",actualInvoice.GetProperty("company").GetProperty("nationalId").GetString());
 var adminLegalInvoice=await operatorClient.GetAsync("/api/v1/workforce/order-directory/"+legalOrder.GetProperty("Id").GetGuid()+"/invoice");Assert.Equal(HttpStatusCode.OK,adminLegalInvoice.StatusCode);Assert.True(JsonElement.DeepEquals(actualInvoice,await adminLegalInvoice.Content.ReadFromJsonAsync<JsonElement>()));
 Assert.Equal(legalOrder.GetProperty("TotalRial").GetInt64(),actualInvoice.GetProperty("totalRial").GetInt64());
 Assert.True(actualInvoice.GetProperty("number").GetInt64()>receiptPersonal.GetProperty("number").GetInt64());
 Assert.Equal(legalOrder.GetProperty("InvoiceNumber").GetInt64(),actualInvoice.GetProperty("number").GetInt64());Assert.Equal(legalOrder.GetProperty("TrackingCode").GetString(),actualInvoice.GetProperty("trackingCode").GetString());Assert.NotEqual(order.GetProperty("TrackingCode").GetString(),legalOrder.GetProperty("TrackingCode").GetString());
 Assert.True(JsonElement.DeepEquals(actualInvoice,await (await customer.GetAsync(invoicePath)).Content.ReadFromJsonAsync<JsonElement>()));

 Assert.Empty((await (await other.GetAsync("/api/v1/me/company-invoices")).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
 await Command(buyer,"CANCEL_ORDER",new{orderId=legalOrder.GetProperty("Id").GetGuid(),expectedVersion=1,confirmCancellation=true,cashRefundRial=legalOrder.GetProperty("CashPaidRial").GetInt64(),creditRefundRial=legalOrder.GetProperty("CreditPaidRial").GetInt64()});
 var afterCancelInvoice=await customer.GetAsync("/api/v1/me/company-invoices");
 Assert.Equal("CANCELLED",Assert.Single((await afterCancelInvoice.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray()).GetProperty("state").GetString());
 var cancelledInvoice=await (await customer.GetAsync(invoicePath)).Content.ReadFromJsonAsync<JsonElement>();
 Assert.Equal("CANCELLED",cancelledInvoice.GetProperty("state").GetString());
 Assert.Equal(actualInvoice.GetProperty("number").GetInt64(),cancelledInvoice.GetProperty("number").GetInt64());
 Assert.Equal(actualInvoice.GetProperty("totalRial").GetInt64(),cancelledInvoice.GetProperty("totalRial").GetInt64());

 // Public offers must disappear when the seller loses activation; cached mutation replay must also fail.
 var savedOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 var offerKey=Guid.NewGuid();var offerPayload=new{offerId,productId=product,priceRial=1,stock=0,expectedVersion=savedOffer.Version};
 await Command(seller,"SAVE_OFFER",offerPayload,offerKey);
 sellers.SellerActivations.Remove(await sellers.SellerActivations.SingleAsync(s=>s.ApplicationAccountId==seller));await sellers.SaveChangesAsync();
 Assert.Empty(JsonSerializer.SerializeToElement(await service.PublicOffers(product,1,CancellationToken.None)).GetProperty("items").EnumerateArray());
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(seller,"SAVE_OFFER",offerPayload,offerKey));

 // Admin-only release integrity validates the persisted commerce graph without
 // pretending that external bank/logistics reconciliation has happened.
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.IntegrityAsync(buyer));
 var healthyIntegrity=JsonSerializer.SerializeToElement(await service.IntegrityAsync(admin));
 Assert.True(
  healthyIntegrity.GetProperty("healthy").GetBoolean(),
  healthyIntegrity.GetRawText());
 Assert.Equal(0,healthyIntegrity.GetProperty("violationCount").GetInt32());

 var corruptAccount=Guid.NewGuid();
 db.Documents.Add(new CommerceDocument{
  Id=Guid.NewGuid(),OwnerId=corruptAccount,Kind="WALLET",Revision=1,
  Body=JsonSerializer.Serialize(new CashWallet(corruptAccount,-1))
 });
 await db.SaveChangesAsync();
 var brokenIntegrity=JsonSerializer.SerializeToElement(await service.IntegrityAsync(admin));
 Assert.False(brokenIntegrity.GetProperty("healthy").GetBoolean());
 Assert.Contains(brokenIntegrity.GetProperty("violations").EnumerateArray(),
  x=>x.GetProperty("code").GetString()=="WALLET_NEGATIVE");

 // Durable cycle restart: a missed midnight with unchanged pre-cutoff
 // evidence may be recovered; subsequent mutations require manual review.
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.RunSettlementCyclesAsync(buyer));
 var cycleDay=SellerSettlementCycleEvidence.LocalDate(clock.UtcNow).AddDays(1);
 var cycleCutoff=SellerSettlementCycleEvidence.Cutoff(cycleDay);
 // A new synthetic collected order uses the existing checkout-generated order
 // shape. Only the payout cycle's independent persistence is exercised here.
 var payoutOrderTemplate=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="ORDER").ToListAsync()).Select(d=>JsonSerializer.Deserialize<Order>(d.Body)!).First(o=>o.State=="COLLECTED"&&o.FulfillmentMode=="PICKUP");
 var payoutOrderA=payoutOrderTemplate with{Id=Guid.NewGuid(),TotalRial=1000000,CashPaidRial=1000000-payoutOrderTemplate.CreditPaidRial,ReceivedAtUtc=cycleCutoff.AddHours(-2),TrackingCode=null,InvoiceNumber=null};
 var payoutOrderB=payoutOrderTemplate with{Id=Guid.NewGuid(),TotalRial=2000000,CashPaidRial=2000000-payoutOrderTemplate.CreditPaidRial,ReceivedAtUtc=cycleCutoff.AddHours(-2),TrackingCode=null,InvoiceNumber=null};
 db.Documents.AddRange(new CommerceDocument{Id=payoutOrderA.Id,OwnerId=payoutOrderA.BuyerId,Kind="ORDER",Revision=1,Body=JsonSerializer.Serialize(payoutOrderA)},new CommerceDocument{Id=payoutOrderB.Id,OwnerId=payoutOrderB.BuyerId,Kind="ORDER",Revision=1,Body=JsonSerializer.Serialize(payoutOrderB)});
 await db.SaveChangesAsync();
 clock.UtcNow=cycleCutoff.AddMinutes(-1);
 var initialCycles=await service.RunSettlementCyclesAsync(admin);
 Assert.Contains(initialCycles,c=>c.State=="FINANCE_REVIEW_REQUIRED"&&c.Reason=="CUTOFF_CHECKPOINT_MISSING");
 clock.UtcNow=cycleCutoff.AddHours(8);
 var recovered=Assert.Single(await service.RunSettlementCyclesAsync(admin));
 Assert.Equal(cycleDay,recovered.BusinessDate);Assert.Equal(cycleCutoff,recovered.CutoffUtc);
 Assert.Equal("PREPARED_INTERNAL",recovered.State);Assert.NotNull(recovered.CheckpointId);
 Assert.Empty(await service.RunSettlementCyclesAsync(admin));
 Assert.Equal(1,await db.Documents.CountAsync(d=>d.Id==recovered.Id&&d.Kind==SellerSettlementCycleEvidence.CycleKind));
 var payoutId=SellerDailyPayoutEngine.BatchId(cycleDay,payoutOrderA.SellerId);
 var persistedPayout=JsonSerializer.Deserialize<SellerDailyPayout>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==payoutId&&d.Kind==SellerDailyPayoutEngine.Kind)).Body)!;
 Assert.Equal(recovered.Id,persistedPayout.CycleId);Assert.Equal(SellerDailyPayoutEngine.AwaitingBank,persistedPayout.State);
 Assert.Contains(persistedPayout.Lines,l=>l.OrderId==payoutOrderA.Id);
 Assert.Contains(persistedPayout.Lines,l=>l.OrderId==payoutOrderB.Id);
 Assert.Equal(persistedPayout.Lines.Sum(l=>l.NetRial),persistedPayout.NetRial);
 var financePayout=JsonSerializer.SerializeToElement(await service.ReadAsync(admin,SellerDailyPayoutEngine.Kind,payoutId,1));
 Assert.Equal(payoutId,Assert.Single(financePayout.GetProperty("items").EnumerateArray()).GetProperty("Id").GetGuid());
 Assert.True(financePayout.GetProperty("items")[0].TryGetProperty("SellerName",out var sellerName));
 Assert.True(sellerName.ValueKind is JsonValueKind.String or JsonValueKind.Null);
 Assert.Equal("AWAITING_VERIFIED_BANK_DESTINATION",financePayout.GetProperty("items")[0].GetProperty("BankStatus").GetString());
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.ReadAsync(buyer,SellerDailyPayoutEngine.Kind,null,1));
 Assert.Equal(1,await db.Documents.CountAsync(d=>d.Id==payoutId));
 // Only synthetic provider contracts here: no real bank transport, destination,
 // or payment. Verify the reservation survives a lost response and replay can
 // only query, never re-submit.
 var disabledResolver=new DisabledSellerPayoutDestinationResolver();
 var fakeBank=new TestSellerPayoutProvider();
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.ProcessSellerBankPayoutAsync(buyer,payoutId,fakeBank,disabledResolver));
 Assert.Equal("BANK_PROVIDER_DISABLED",await service.ProcessSellerBankPayoutAsync(admin,payoutId,new DisabledSellerBankPayoutProvider(),disabledResolver));
 Assert.Equal("AWAITING_VERIFIED_BANK_DESTINATION",await service.ProcessSellerBankPayoutAsync(admin,payoutId,fakeBank,disabledResolver));
 var attemptKey=SellerPayoutAttemptPolicy.AttemptId(payoutId);
 Assert.False(await db.Documents.AnyAsync(d=>d.Id==attemptKey));
 var approvedDestination=new TestSellerPayoutResolver(new(persistedPayout.SellerId,"verified-ci-destination",clock.UtcNow.AddMinutes(-1),clock.UtcNow.AddHours(1)));
 bool reservationSeen=false;
 fakeBank.OnSubmit=async request=>{
  reservationSeen=request.PayoutId==payoutId&&request.AmountRial==persistedPayout.NetRial&&await db.Documents.AsNoTracking().AnyAsync(d=>d.Id==attemptKey&&d.Kind==SellerPayoutAttemptPolicy.AttemptKind);
  throw new IOException("Synthetic lost bank response");
 };
 Assert.Equal("FINANCE_REVIEW_REQUIRED",await service.ProcessSellerBankPayoutAsync(admin,payoutId,fakeBank,approvedDestination));
 Assert.True(reservationSeen);Assert.Equal(1,fakeBank.Submissions);Assert.Equal(0,fakeBank.Lookups);
 var confirmedKey=SellerPayoutAttemptPolicy.ConfirmationId(payoutId);
 Assert.False(await db.Documents.AnyAsync(d=>d.Id==confirmedKey));
 var reviewRead=JsonSerializer.SerializeToElement(await service.ReadAsync(admin,SellerDailyPayoutEngine.Kind,payoutId,1));
 Assert.Equal("FINANCE_REVIEW_REQUIRED",reviewRead.GetProperty("items")[0].GetProperty("BankStatus").GetString());
 Assert.Equal(JsonValueKind.Null,reviewRead.GetProperty("items")[0].GetProperty("BankConfirmedAtUtc").ValueKind);
 // New provider object models worker restart; should have no submissions.
 var restartedBank=new TestSellerPayoutProvider{Evidence=new(payoutId,persistedPayout.SellerId,persistedPayout.NetRial+1,"verified-ci-destination","ci-receipt","CONFIRMED_RECONCILED")};
 Assert.Equal("FINANCE_REVIEW_REQUIRED",await service.ProcessSellerBankPayoutAsync(admin,payoutId,restartedBank,disabledResolver));
 Assert.Equal(0,restartedBank.Submissions);Assert.Equal(1,restartedBank.Lookups);
 Assert.False(await db.Documents.AnyAsync(d=>d.Id==confirmedKey));
 restartedBank.Evidence=restartedBank.Evidence! with{AmountRial=persistedPayout.NetRial};
 Assert.Equal("CONFIRMED_RECONCILED",await service.ProcessSellerBankPayoutAsync(admin,payoutId,restartedBank,disabledResolver));
 Assert.Equal(0,restartedBank.Submissions);Assert.Equal(2,restartedBank.Lookups);
 Assert.Equal("CONFIRMED_RECONCILED",await service.ProcessSellerBankPayoutAsync(admin,payoutId,restartedBank,disabledResolver));
 Assert.Equal(2,restartedBank.Lookups);
 Assert.Equal(1,await db.Documents.CountAsync(d=>d.Id==attemptKey));
 Assert.Equal(1,await db.Documents.CountAsync(d=>d.Id==confirmedKey));
 var confirmedRead=JsonSerializer.SerializeToElement(await service.ReadAsync(admin,SellerDailyPayoutEngine.Kind,payoutId,1));
 var confirmedItem=Assert.Single(confirmedRead.GetProperty("items").EnumerateArray());
 Assert.Equal("CONFIRMED_RECONCILED",confirmedItem.GetProperty("BankStatus").GetString());Assert.Equal(clock.UtcNow,confirmedItem.GetProperty("BankConfirmedAtUtc").GetDateTimeOffset());
 Assert.DoesNotContain("verified-ci-destination",confirmedItem.GetRawText());Assert.DoesNotContain("ci-receipt",confirmedItem.GetRawText());
 var originalSnapshot=JsonSerializer.Deserialize<SellerDailyPayout>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==payoutId)).Body)!;Assert.Null(originalSnapshot.BankStatus);Assert.Equal(SellerDailyPayoutEngine.AwaitingBank,originalSnapshot.State);
 var actualFinancePayout=JsonSerializer.SerializeToElement(await service.FinancePayoutDetailAsync(admin,payoutId,1,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));
 Assert.Equal("CONFIRMED_RECONCILED",actualFinancePayout.GetProperty("batch").GetProperty("bankStatus").GetString());
 Assert.Equal(persistedPayout.NetRial,actualFinancePayout.GetProperty("batch").GetProperty("netRial").GetInt64());Assert.Equal(Math.Min(20,persistedPayout.Lines.Count),actualFinancePayout.GetProperty("items").GetArrayLength());
 var filteredFinancePayouts=JsonSerializer.SerializeToElement(await service.FinancePayoutsAsync(admin,1,null,persistedPayout.BusinessDate,"CONFIRMED_RECONCILED",default));
 Assert.Contains(filteredFinancePayouts.GetProperty("items").EnumerateArray(),x=>x.GetProperty("payoutId").GetGuid()==payoutId);
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.FinancePayoutDetailAsync(buyer,payoutId,1,default));

 Assert.Equal(1,await db.Journal.CountAsync(j=>j.ResourceId==payoutId&&j.Event=="SELLER_PAYOUT_BANK_REVIEW_REQUIRED"));
 Assert.Equal(1,await db.Journal.CountAsync(j=>j.ResourceId==payoutId&&j.Event=="SELLER_PAYOUT_BANK_RECONCILED"));
 db.ChangeTracker.Clear();
 var attemptRow=await db.Documents.SingleAsync(d=>d.Id==attemptKey);attemptRow.Body="{}";
 await Assert.ThrowsAsync<InvalidOperationException>(()=>db.SaveChangesAsync());db.ChangeTracker.Clear();


 var auditCycles=JsonSerializer.SerializeToElement(await service.ReadAsync(admin,SellerSettlementCycleEvidence.CycleKind,null,1));
 Assert.Contains(auditCycles.GetProperty("items").EnumerateArray(),c=>c.GetProperty("Id").GetGuid()==recovered.Id);
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.ReadAsync(buyer,SellerSettlementCycleEvidence.CycleKind,null,1));
 clock.UtcNow=cycleCutoff.AddDays(1).AddMinutes(-1);
 await service.RunSettlementCyclesAsync(admin);
 clock.UtcNow=cycleCutoff.AddDays(1).AddMinutes(1);
 await Command(admin,"SET_FEE_POLICY",new{version="ci-cutoff-change",fixedInvoiceFeeRial=99,approvalReference="ci approval"});
 var changedCycle=Assert.Single(await service.RunSettlementCyclesAsync(admin));
 Assert.Equal("FINANCE_REVIEW_REQUIRED",changedCycle.State);Assert.Equal("CUTOFF_EVIDENCE_CHANGED_OR_INVALID",changedCycle.Reason);
 Assert.Empty(changedCycle.SettlementIds);Assert.Empty(await service.RunSettlementCyclesAsync(admin));
 db.ChangeTracker.Clear();
 var persisted=await db.Documents.SingleAsync(d=>d.Id==changedCycle.Id);persisted.Body="{}";
 await Assert.ThrowsAsync<InvalidOperationException>(()=>db.SaveChangesAsync());
 db.ChangeTracker.Clear();
 // Quality replacement-first workflow: use a freshly funded real pickup purchase
 // after earlier settlement/cutoff assertions, with no bank or delivery fixture bypass.
 // Re-activate the disposable fixture removed by the preceding deactivation test.
 sellers.SellerActivations.Add(new(){Id=Guid.NewGuid(),ApplicationAccountId=seller,ActivatedByAccountId=admin,ActivationKey=Guid.NewGuid(),ExpectedRevision=1,CreatedAtUtc=clock.UtcNow});await sellers.SaveChangesAsync();
 var qualitySupport=Guid.NewGuid();
 identity.Accounts.Add(new(){Id=qualitySupport,NormalizedPhone="09"+RandomNumberGenerator.GetInt32(1000000000).ToString("D9"),CreatedAtUtc=clock.UtcNow,PhoneVerifiedAtUtc=clock.UtcNow});await identity.SaveChangesAsync();
 await Command(admin,"SET_STAFF_PERMISSION",new{accountId=qualitySupport,permission="SUPPORT",active=true});
 var currentManagerPermissions=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="PERMISSION"&&d.OwnerId==stranger).ToListAsync()).Select(d=>JsonSerializer.Deserialize<CommerceStaffPermission>(d.Body)!).Where(x=>x.Active).Select(x=>x.Permission).Order().ToArray();
 var currentManagerProfile=await db.Documents.AsNoTracking().SingleAsync(d=>d.Kind=="WORKFORCE_PROFILE"&&d.OwnerId==stranger);
 var currentManagerProfileVersion=JsonSerializer.Deserialize<JsonElement>(currentManagerProfile.Body).GetProperty("Version").GetInt32();
 await Command(admin,"SET_WORKFORCE_PROFILE_ACCESS",new{accountId=stranger,expectedPermissions=currentManagerPermissions,permissions=new[]{"OPERATIONS"},firstName="مدیر",lastName="نمونه",jobTitle="مدیر عملیات",operationsManager=true,expectedProfileVersion=currentManagerProfileVersion});
 var qualityProgram=await Command(admin,"CREATE_PROGRAM",new{name="CI quality",fundingReference="quality-fixture",organizationId=proofOrg.Id,fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=5000,expiresAtUtc=clock.UtcNow.AddDays(10),categoryIds=new[]{category}});
 await AttestUniform();
 await AttestUniform();
 var qualityGrantAllocation=await CommitFixture(service,qualityProgram.GetProperty("Id").GetGuid(),5000,buyer);
 var qualityCreditId=qualityGrantAllocation.GetProperty("grants")[0].GetProperty("Id").GetGuid();
 var currentQualityOffer=JsonSerializer.Deserialize<Offer>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body)!;
 await Command(seller,"SAVE_OFFER",new{offerId,productId=product,priceRial=1000,stock=5,expectedVersion=currentQualityOffer.Version});
 var qualityCartDocument=await db.Documents.AsNoTracking().SingleOrDefaultAsync(d=>d.Kind=="CART"&&d.OwnerId==buyer);
 if(qualityCartDocument is not null)foreach(var oldItem in JsonSerializer.Deserialize<Cart>(qualityCartDocument.Body)!.Items.Where(i=>i.ProductId!=product))await Command(buyer,"SET_CART_ITEM",new{productId=oldItem.ProductId,quantity=0});
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=2});
 var qualityQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 var qualityOrder=await Command(buyer,"PLACE_ORDER",new{quoteId=qualityQuote.GetProperty("Id").GetGuid(),creditGrantId=qualityCreditId,unavailableDisposition="KEEP",confirmUnavailable=true});
 var qualityOrderId=qualityOrder.GetProperty("Id").GetGuid();var qualityItemId=qualityOrder.GetProperty("Items").EnumerateArray().Single(x=>x.GetProperty("ProductId").GetGuid()==product).GetProperty("Id").GetGuid();
 await Command(seller,"SELLER_ORDER_STATE",new{orderId=qualityOrderId,expectedVersion=1,state="PREPARING"});
 await Command(seller,"SELLER_ORDER_STATE",new{orderId=qualityOrderId,expectedVersion=2,state="READY_FOR_PICKUP"});
 await Command(buyer,"CONFIRM_PICKUP",new{orderId=qualityOrderId,expectedVersion=3});
 var qualityReport=await Command(buyer,"REPORT_INCIDENT",new{orderId=qualityOrderId,orderItemId=qualityItemId,type="EXPIRED_ITEM",quantity=1,evidenceId});
 var qualityIncidentId=qualityReport.GetProperty("Id").GetGuid();
 var qualityDecision=new{incidentId=qualityIncidentId,decision="APPROVE",reason="CI verified expired item"};
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(admin,"DECIDE_INCIDENT",qualityDecision));
 await Command(qualitySupport,"DECIDE_INCIDENT",qualityDecision);
 Assert.Equal("STOPPED",(await service.SellerAvailabilityAsync(seller)).QualityHoldState);
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"}));
 var liveCaseList=JsonSerializer.SerializeToElement(await service.SellerOversightCasesAsync(stranger,1,CancellationToken.None));
 var qualityCase=Assert.Single(liveCaseList.GetProperty("items").EnumerateArray().Where(x=>x.GetProperty("IncidentId").ValueKind==JsonValueKind.String&&x.GetProperty("IncidentId").GetGuid()==qualityIncidentId));
 var qualityCaseId=qualityCase.GetProperty("caseId").GetGuid();
 await Command(stranger,"DECIDE_SELLER_OVERSIGHT_CASE",new{caseId=qualityCaseId,expectedVersion=1,expectedHoldVersion=1,decision="SUSPEND",reason="CI verified quality stop"});
 Assert.Equal("SUSPENDED",(await service.SellerAvailabilityAsync(seller)).QualityHoldState);
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(stranger,"RESTORE_SELLER_QUALITY_SALES",new{sellerId=seller,expectedHoldVersion=2,reason="premature restore"}));
 // Existing seller aftercare continues while new sales are stopped.
 await Command(seller,"RETURN_CONTACT",new{incidentId=qualityIncidentId,evidenceReference="CI contact"});
 await Command(seller,"RETURN_VISIT",new{incidentId=qualityIncidentId,evidenceReference="CI visit"});
 await Command(seller,"RECORD_QUALITY_REPLACEMENT",new{incidentId=qualityIncidentId,evidenceReference="CI replacement delivered"});
 await Command(buyer,"CONFIRM_RETURN",new{incidentId=qualityIncidentId});
 var qualityReplacementResult=JsonSerializer.Deserialize<Incident>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==qualityIncidentId)).Body)!;Assert.NotNull(qualityReplacementResult.ReplacementConfirmedAtUtc);Assert.Equal(0L,qualityReplacementResult.RefundRial);
 // Second item is a separate unsafe report and remains held until new review.
 var secondQuality=await Command(buyer,"REPORT_INCIDENT",new{orderId=qualityOrderId,orderItemId=qualityItemId,type="COUNTERFEIT_ITEM",quantity=1,evidenceId});
 var secondQualityId=secondQuality.GetProperty("Id").GetGuid();
 await Command(qualitySupport,"DECIDE_INCIDENT",new{incidentId=secondQualityId,decision="APPROVE",reason="CI counterfeit evidence"});
 var secondCasePage=JsonSerializer.SerializeToElement(await service.SellerOversightCasesAsync(stranger,1,CancellationToken.None));
 var secondCase=Assert.Single(secondCasePage.GetProperty("items").EnumerateArray().Where(x=>x.GetProperty("IncidentId").ValueKind==JsonValueKind.String&&x.GetProperty("IncidentId").GetGuid()==secondQualityId));
 await Command(stranger,"DECIDE_SELLER_OVERSIGHT_CASE",new{caseId=secondCase.GetProperty("caseId").GetGuid(),expectedVersion=1,expectedHoldVersion=2,decision="SUSPEND",reason="CI quality decision"});
 var failureBody=new{incidentId=secondQualityId,reason="CI seller failed to act"};await Assert.ThrowsAsync<CommerceConflict>(()=>Command(qualitySupport,"RESOLVE_QUALITY_FAILURE",failureBody));
 clock.UtcNow=clock.UtcNow.AddHours(2);
 var failureKey=Guid.NewGuid();await Command(qualitySupport,"RESOLVE_QUALITY_FAILURE",failureBody,failureKey);await Command(qualitySupport,"RESOLVE_QUALITY_FAILURE",failureBody,failureKey);
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(qualitySupport,"RESOLVE_QUALITY_FAILURE",failureBody));
 var refundedQuality=JsonSerializer.Deserialize<Incident>((await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==secondQualityId)).Body)!;Assert.Equal(1000L,refundedQuality.RefundRial);Assert.False(refundedQuality.PenaltyApplied);
 await Command(stranger,"RESTORE_SELLER_QUALITY_SALES",new{sellerId=seller,expectedHoldVersion=2,reason="CI documented resolved quality"});
 Assert.Equal("CLEAR",(await service.SellerAvailabilityAsync(seller)).QualityHoldState);

 // Actual reference catalog columns, revision, hierarchy and idempotency in PostgreSQL.
 Task<JsonElement> CatalogCommand(Guid actor,string action,object input,Guid? key=null)=>service.ExecuteReferenceCatalogAsync(actor,key??Guid.NewGuid(),action,JsonSerializer.SerializeToElement(input),default);
 var catInput=new{categoryId=(Guid?)null,expectedRevision=0,name="CI reference parent",parentId=(Guid?)null,sortOrder=2,state="PUBLISHED"};
 await Assert.ThrowsAsync<CommerceForbidden>(()=>CatalogCommand(buyer,"SAVE_REFERENCE_CATEGORY",catInput));
 await Assert.ThrowsAsync<CommerceForbidden>(()=>CatalogCommand(qualitySupport,"SAVE_REFERENCE_CATEGORY",catInput));
 var catKey=Guid.NewGuid();var parent=await CatalogCommand(stranger,"SAVE_REFERENCE_CATEGORY",catInput,catKey);
 Assert.True(JsonElement.DeepEquals(parent,await CatalogCommand(stranger,"SAVE_REFERENCE_CATEGORY",catInput,catKey)));
 Assert.Equal(1,parent.GetProperty("revision").GetInt32());var parentId=parent.GetProperty("categoryId").GetGuid();
 await Assert.ThrowsAsync<CommerceConflict>(()=>CatalogCommand(stranger,"SAVE_REFERENCE_CATEGORY",catInput));
 var child=await CatalogCommand(stranger,"SAVE_REFERENCE_CATEGORY",catInput with{name="CI reference child",parentId=parentId,sortOrder=1});
 var childId=child.GetProperty("categoryId").GetGuid();
 await Assert.ThrowsAsync<CommerceConflict>(()=>CatalogCommand(stranger,"SAVE_REFERENCE_CATEGORY",catInput with{categoryId=parentId,expectedRevision=1,parentId=childId}));
 await Assert.ThrowsAsync<CommerceConflict>(()=>CatalogCommand(stranger,"SAVE_REFERENCE_CATEGORY",catInput with{categoryId=parentId,expectedRevision=1,state="DISABLED"}));
 var productInput=new{productId=(Guid?)null,expectedRevision=0,categoryId=childId,name="CI reference tea",brand="CI brand",barcode="123456789",packLabel="100 g",unitName="pack",description="CI reference",kind="GOOD",state="PUBLISHED"};
 var reference=await CatalogCommand(stranger,"SAVE_REFERENCE_PRODUCT",productInput);var referenceId=reference.GetProperty("productId").GetGuid();
 Assert.Equal(1,reference.GetProperty("revision").GetInt32());
 await Assert.ThrowsAsync<CommerceConflict>(()=>CatalogCommand(stranger,"SAVE_REFERENCE_PRODUCT",productInput with{name="CI duplicate barcode"}));
 await Assert.ThrowsAsync<CommerceConflict>(()=>CatalogCommand(stranger,"SAVE_REFERENCE_PRODUCT",productInput with{barcode="987654321"}));
 var listRef=JsonSerializer.SerializeToElement(await service.AdminCatalogProductsAsync(stranger,1,"CI brand",childId,"PUBLISHED",default));
 Assert.Single(listRef.GetProperty("items").EnumerateArray());
 var catalogChanged=await CatalogCommand(stranger,"SAVE_REFERENCE_PRODUCT",productInput with{productId=referenceId,expectedRevision=1,name="CI revised tea"});
 Assert.Equal(2,catalogChanged.GetProperty("revision").GetInt32());
 await Assert.ThrowsAsync<CommerceConflict>(()=>CatalogCommand(stranger,"SAVE_REFERENCE_PRODUCT",productInput with{productId=referenceId,expectedRevision=1,name="stale"}));
 await Assert.ThrowsAsync<CommerceConflict>(()=>CatalogCommand(stranger,"SELECT_REFERENCE_PRODUCT_IMAGE",new{productId=referenceId,expectedRevision=2,expectedPrimaryAssetId=(Guid?)null,assetId=Guid.NewGuid()}));
 var catalogDisabled=await CatalogCommand(stranger,"SAVE_REFERENCE_PRODUCT",productInput with{productId=referenceId,expectedRevision=2,name="CI revised tea",state="DISABLED"});Assert.Equal("DISABLED",catalogDisabled.GetProperty("state").GetString());
 Assert.Equal(3,catalogDisabled.GetProperty("revision").GetInt32());
 Assert.Equal(0,(await catalog.Products.AsNoTracking().CountAsync(p=>p.Id==referenceId&&p.State==PublicationStates.Published)));
 Assert.Empty(await db.Documents.AsNoTracking().Where(x=>x.Kind=="OFFER"&&EF.Functions.JsonContains(x.Body,JsonSerializer.Serialize(new{ProductId=referenceId}))).ToListAsync());
 Assert.Equal(5,await catalog.AdminReceipts.AsNoTracking().CountAsync(r=>r.ActorId==stranger&&(r.ResourceId==parentId||r.ResourceId==childId||r.ResourceId==referenceId)));
 var plainOps=Guid.NewGuid();identity.Accounts.Add(new(){Id=plainOps,NormalizedPhone="09"+RandomNumberGenerator.GetInt32(1000000000).ToString("D9"),CreatedAtUtc=clock.UtcNow,PhoneVerifiedAtUtc=clock.UtcNow});await identity.SaveChangesAsync();
 await Command(admin,"SET_STAFF_PERMISSION",new{accountId=plainOps,permission="OPERATIONS",active=true});
 await service.AdminCatalogProductsAsync(plainOps,1,"CI",null,"ALL",default);
 await Assert.ThrowsAsync<CommerceForbidden>(()=>CatalogCommand(plainOps,"SAVE_REFERENCE_CATEGORY",catInput));
 // A reference edit after a pre-invoice forces a new quote even when seller
 // price and available stock have not changed. No order or offer is rewritten.
 await Command(buyer,"SET_CART_ITEM",new{productId=product,quantity=1});
 var revisionQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 var persistedReference=await catalog.Products.AsNoTracking().SingleAsync(p=>p.Id==product);
 var offerSnapshot=(await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body;
 var referenceEdit=new{productId=(Guid?)product,expectedRevision=persistedReference.Revision,categoryId=persistedReference.CategoryId,name=persistedReference.Name,brand="CI revised brand",barcode=(string?)null,packLabel=persistedReference.PackLabel,unitName=persistedReference.UnitName??"pack",description=persistedReference.Description,kind=persistedReference.Kind,state=persistedReference.State};
 await CatalogCommand(stranger,"SAVE_REFERENCE_PRODUCT",referenceEdit);
 var changedQuote=await Assert.ThrowsAsync<CommerceConflict>(()=>Command(buyer,"PLACE_ORDER",new{quoteId=revisionQuote.GetProperty("Id").GetGuid(),creditGrantId=qualityCreditId,unavailableDisposition="KEEP",confirmUnavailable=true}));
 Assert.Equal("QUOTE_CHANGED",changedQuote.Message);
 Assert.Equal(offerSnapshot,(await db.Documents.AsNoTracking().SingleAsync(d=>d.Id==offerId)).Body);
 var financeOverview=JsonSerializer.SerializeToElement(await service.FinanceOverviewAsync(admin,30,default));
 Assert.False(financeOverview.GetProperty("bankTransferAvailable").GetBoolean());Assert.True(financeOverview.GetProperty("grossRial").GetInt64()>0);Assert.True(financeOverview.GetProperty("refundRial").GetInt64()>=sellerCancelOrder.GetProperty("TotalRial").GetInt64());
 var financePolicy=JsonSerializer.SerializeToElement(await service.FinancePolicyReadAsync(admin,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));Assert.Equal("CI Hana legal issuer",financePolicy.GetProperty("issuer").GetProperty("legalName").GetString());
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.FinancePolicyReadAsync(plainOps,default));
 var monoInitial=JsonSerializer.SerializeToElement(await service.FinanceMonoPartnershipAsync(admin,1,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));
 Assert.Equal(100,monoInitial.GetProperty("suggestedRateBasisPoints").GetInt32());Assert.False(monoInitial.GetProperty("bankTransferAvailable").GetBoolean());Assert.Empty(monoInitial.GetProperty("items").EnumerateArray());
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.FinanceMonoPartnershipAsync(plainOps,1,default));
 var monoKey=Guid.NewGuid();var monoInput=JsonSerializer.SerializeToElement(new{expectedVersion=0,rateBasisPoints=100,approvalReference="CI partnership contract"});
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.ExecuteAsync(plainOps,Guid.NewGuid(),"SET_MONO_PARTNERSHIP_POLICY",monoInput));
 var monoSaved=await service.ExecuteAsync(admin,monoKey,"SET_MONO_PARTNERSHIP_POLICY",monoInput);
 Assert.Equal(1,monoSaved.GetProperty("version").GetInt32());Assert.Equal(100,monoSaved.GetProperty("rateBasisPoints").GetInt32());
 Assert.True(JsonElement.DeepEquals(monoSaved,await service.ExecuteAsync(admin,monoKey,"SET_MONO_PARTNERSHIP_POLICY",monoInput)));
 await Assert.ThrowsAsync<CommerceConflict>(()=>service.ExecuteAsync(admin,Guid.NewGuid(),"SET_MONO_PARTNERSHIP_POLICY",monoInput));
 var monoChanged=await service.ExecuteAsync(admin,Guid.NewGuid(),"SET_MONO_PARTNERSHIP_POLICY",JsonSerializer.SerializeToElement(new{expectedVersion=1,rateBasisPoints=50,approvalReference="CI version two"}));
 Assert.Equal(2,monoChanged.GetProperty("version").GetInt32());
 var monoCurrent=JsonSerializer.SerializeToElement(await service.FinanceMonoPartnershipAsync(admin,1,default),new JsonSerializerOptions(JsonSerializerDefaults.Web));
 Assert.Equal(50,monoCurrent.GetProperty("policy").GetProperty("rateBasisPoints").GetInt32());Assert.Empty(monoCurrent.GetProperty("items").EnumerateArray());
 await service.FinanceUnbatchedReviewAsync(admin,1,default);
 var supportIncidentList=JsonSerializer.SerializeToElement(await service.AdminSupportIncidentsAsync(admin,1,null,"ALL","ALL",false,default));
 Assert.NotEmpty(supportIncidentList.GetProperty("items").EnumerateArray());
 foreach(var item in supportIncidentList.GetProperty("items").EnumerateArray()){Assert.True(item.GetProperty("relatedRial").GetInt64()>=item.GetProperty("refundRial").GetInt64());Assert.Equal(item.GetProperty("orderId").GetGuid().ToString("N")[..8].ToUpperInvariant(),item.GetProperty("orderReference").GetString());}
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.AdminSupportIncidentsAsync(buyer,1,null,"ALL","ALL",false,default));
 // Published text remains readable while the next draft is prepared, and
 // only an explicit, versioned publication changes the public page.
 var publicOld=(await service.PublicContent("ci-policy",default))!;
 var contentDraft=await Command(admin,"SAVE_CONTENT",new{slug="ci-policy",title="Policy revised",text="CI draft only",expectedVersion=publicOld.Version});
 Assert.Equal(publicOld.Text,(await service.PublicContent("ci-policy",default))!.Text);
 Assert.Equal(publicOld.Version,contentDraft.GetProperty("LiveVersion").GetInt32());
 var contentDirectory=JsonSerializer.SerializeToElement(await service.AdminContentDirectoryAsync(admin,1,"Policy revised","DRAFT",default));
 Assert.Single(contentDirectory.GetProperty("items").EnumerateArray());
 var publishDraft=await Command(admin,"PUBLISH_CONTENT",new{contentId=contentDraft.GetProperty("Id").GetGuid(),expectedVersion=contentDraft.GetProperty("Version").GetInt32(),published=true});
 Assert.Equal("CI draft only",(await service.PublicContent("ci-policy",default))!.Text);
 await Command(admin,"PUBLISH_CONTENT",new{contentId=contentDraft.GetProperty("Id").GetGuid(),expectedVersion=publishDraft.GetProperty("Version").GetInt32(),published=false});
 Assert.Null(await service.PublicContent("ci-policy",default));
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.AdminContentDirectoryAsync(buyer,1,null,"ALL",default));
 // Legal settings are versioned, admin-only and snapshotted on issuing the
 // next invoice. No earlier invoice or tax-system status is rewritten.
 var previousInvoice=JsonSerializer.SerializeToElement(await service.PurchaseInvoiceAsync(buyer,smsOrderId,default));
 var initialIssuer=JsonSerializer.SerializeToElement(await service.AdminIssuerSettingsAsync(admin,default));
 Assert.Equal(0,initialIssuer.GetProperty("version").GetInt32());
 var newIssuerInput=new{expectedVersion=0,legalName="CI updated legal issuer",nationalId="12345678901",registrationNumber="12345",address="CI legal address",economicCode="123456",phone="02112345678",taxInformation="CI tax details",stampAction="REPLACE",stampPngBase64="iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAYAAACinX6EAAAAg0lEQVR4nO2ZMQ6AIBTFxHArT+DoSRk9gefCyYTlz03s6wRhaZrPAm3OuZnZaQEafYC+bu7rUNyHczztW+snQB+gVwfrmPyB6nrrJyABaAGaBKAFaBKAFqBJAFqAJgFoAZoEoAVoEoAWoEkAWoAmAWgBmvJN0PJErp8AfYCWz1E5+gAvzp0QgfoHFTwAAAAASUVORK5CYII=",confirmed=true};
 await Assert.ThrowsAsync<CommerceForbidden>(()=>Command(buyer,"SAVE_INVOICE_ISSUER",newIssuerInput));
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"SAVE_INVOICE_ISSUER",newIssuerInput with{stampPngBase64="not-a-valid-png"}));
 var issuerKey=Guid.NewGuid();var newIssuerResult=await Command(admin,"SAVE_INVOICE_ISSUER",newIssuerInput,issuerKey);
 Assert.Equal(1,newIssuerResult.GetProperty("version").GetInt32());Assert.True(newIssuerResult.GetProperty("stampConfigured").GetBoolean());
 Assert.True(JsonElement.DeepEquals(newIssuerResult,await Command(admin,"SAVE_INVOICE_ISSUER",newIssuerInput,issuerKey)));
 Assert.DoesNotContain(newIssuerInput.stampPngBase64,newIssuerResult.GetRawText());
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"SAVE_INVOICE_ISSUER",newIssuerInput));
 Assert.True(JsonElement.DeepEquals(previousInvoice,JsonSerializer.SerializeToElement(await service.PurchaseInvoiceAsync(buyer,smsOrderId,default))));
 var newInvoiceQuote=await Command(buyer,"CREATE_QUOTE",new{sellerId=seller,addressId,purchaseType="PERSONAL",fulfillmentMode="PICKUP"});
 var settingsOrder=await Command(buyer,"PLACE_ORDER",new{quoteId=newInvoiceQuote.GetProperty("Id").GetGuid(),creditGrantId=qualityCreditId,unavailableDisposition="KEEP",confirmUnavailable=true});
 var issuedWithSettings=JsonSerializer.SerializeToElement(await service.PurchaseInvoiceAsync(buyer,settingsOrder.GetProperty("Id").GetGuid(),default));
 Assert.Equal(newIssuerInput.legalName,issuedWithSettings.GetProperty("issuer").GetProperty("legalName").GetString());
 Assert.Equal(newIssuerInput.nationalId,issuedWithSettings.GetProperty("issuer").GetProperty("nationalId").GetString());
 Assert.Equal(newIssuerInput.stampPngBase64,issuedWithSettings.GetProperty("issuer").GetProperty("stampPngBase64").GetString());
 Assert.Equal("NOT_RECORDED",issuedWithSettings.GetProperty("taxRegistrationState").GetString());
 var settingsAudit=JsonSerializer.SerializeToElement(await service.AdminAuditDirectoryAsync(admin,1,1,null,"ADMIN","SAVE_INVOICE_ISSUER",default));
 Assert.Equal("ADMIN",Assert.Single(settingsAudit.GetProperty("items").EnumerateArray()).GetProperty("role").GetString());
 var legacyAuditId=Guid.NewGuid();db.Journal.Add(new(){Id=legacyAuditId,ActorId=admin,CommandId=Guid.NewGuid(),ResourceId=Guid.NewGuid(),Event="SAVE_CONTENT",Body="{}",CreatedAtUtc=clock.UtcNow});await db.SaveChangesAsync();
 var historicalAudit=JsonSerializer.SerializeToElement(await service.AdminAuditDirectoryAsync(admin,1,1,null,"UNKNOWN","SAVE_CONTENT",default));
 Assert.Contains(historicalAudit.GetProperty("items").EnumerateArray(),x=>x.GetProperty("eventId").GetGuid()==legacyAuditId&&x.GetProperty("role").GetString()=="UNKNOWN");
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.AdminAuditDirectoryAsync(buyer,1,1,null,null,null,default));
 var catalogAuditRows=JsonSerializer.SerializeToElement(await service.AdminAuditDirectoryAsync(admin,1,30,null,"UNKNOWN","SAVE_REFERENCE_PRODUCT",default));
 Assert.NotEmpty(catalogAuditRows.GetProperty("items").EnumerateArray());
 var sellerAuditRows=JsonSerializer.SerializeToElement(await service.AdminAuditDirectoryAsync(admin,1,30,null,"UNKNOWN","ACTIVATE_SELLER",default));
 Assert.NotEmpty(sellerAuditRows.GetProperty("items").EnumerateArray());
 await using(var auditLearningDb=new HanaAllocationLearningDbContext(new DbContextOptionsBuilder<HanaAllocationLearningDbContext>().UseNpgsql(connection,pg=>pg.MigrationsHistoryTable("__EFMigrationsHistory","allocation_learning")).Options)){
  var learningAuditRows=JsonSerializer.SerializeToElement(await service.AdminAuditDirectoryAsync(admin,1,30,null,"UNKNOWN","RECORD_RESEARCH_ASSESSMENT",default,auditLearningDb));
  Assert.True(learningAuditRows.GetProperty("learningAuditAvailable").GetBoolean());Assert.NotEmpty(learningAuditRows.GetProperty("items").EnumerateArray());
 }
 // The provider adapter is not installed. Seed only synthetic authoritative
 // checkout and contract evidence in this disposable PostgreSQL fixture.
 var sponsoredProgramJson=await Command(admin,"CREATE_PROGRAM",new{name="CI sponsored BNPL",fundingReference="sponsored-ci-pool",fundingOrigin="HANA",allocationMode="HANA_MODEL",fundedRial=4000L,expiresAtUtc=clock.UtcNow.AddDays(30),categoryIds=new[]{category}});
 var sponsoredProgramId=sponsoredProgramJson.GetProperty("Id").GetGuid();
 var sponsoredProgramDoc=await db.Documents.SingleAsync(x=>x.Id==sponsoredProgramId);
 var sponsoredProgram=JsonSerializer.Deserialize<CreditProgram>(sponsoredProgramDoc.Body)!;
 var sponsorContract=new SponsoredBnplContract(Guid.NewGuid(),"CI provider","v1","verified-ci-contract",clock.UtcNow.AddDays(30),false,true);
 db.Documents.Add(new(){Id=sponsorContract.Id,OwnerId=Guid.Empty,Kind=HanaSponsoredBnpl.ContractKind,Body=JsonSerializer.Serialize(sponsorContract),Revision=1});
 var sponsoredReservation=new SponsoredBnplReservation(Guid.NewGuid(),sponsoredProgramId,Guid.NewGuid(),buyer,households[buyer],sponsorContract.Id,sponsorContract.Version,sponsorContract.ProviderName,new string('a',64),"v1",2000L,clock.UtcNow.AddHours(-1),clock.UtcNow.AddDays(20),new(){category});
 sponsoredProgramDoc.Body=JsonSerializer.Serialize(sponsoredProgram with{UnallocatedRial=2000L});sponsoredProgramDoc.Revision++;
 db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=admin,CommandId=Guid.NewGuid(),ResourceId=sponsoredReservation.Id,Event=HanaSponsoredBnpl.ReservationKind,Body=JsonSerializer.Serialize(sponsoredReservation),CreatedAtUtc=clock.UtcNow});
 var sponsoredOrderId=settingsOrder.GetProperty("Id").GetGuid();
 var sponsoredPrincipal=Math.Min(1000L,settingsOrder.GetProperty("TotalRial").GetInt64());Assert.True(sponsoredPrincipal>=4);
 var firstPrincipal=sponsoredPrincipal/2;var refundPrincipal=firstPrincipal/2;
 var authorization=new SponsoredBnplCheckoutAuthorization(sponsoredReservation.Id,sponsorContract.Id,sponsoredOrderId,buyer,sponsoredPrincipal,new(){category},"ci-checkout-authorized","ci-provider-purchase",clock.UtcNow,false);
 db.Journal.Add(new(){Id=Guid.NewGuid(),ActorId=admin,CommandId=Guid.NewGuid(),ResourceId=sponsoredOrderId,Event=HanaSponsoredBnpl.CheckoutAuthorizationKind,Body=JsonSerializer.Serialize(authorization),CreatedAtUtc=clock.UtcNow});
 await db.SaveChangesAsync();
 await Assert.ThrowsAsync<CommerceConflict>(()=>Command(admin,"ALLOCATE_CREDIT",new{programId=sponsoredProgramId,poolRial=1L,beneficiaries=new[]{new{accountId=buyer,householdKey=households[buyer],geographicFactor=1m,scores=new{health=1,hardship=1,age=1,size=1,care=1,education=1}}}}));
 SponsoredBnplEvent SponsoredProof(int seq,string kind,object body)=>new(sponsoredReservation.Id,seq,kind,JsonSerializer.SerializeToElement(body));
 var sponsoredPurchase=SponsoredProof(1,"PURCHASE",new SponsoredBnplPurchase("ci-purchase-proof","ci-provider-purchase",sponsoredPrincipal,clock.UtcNow,new(){new("1",firstPrincipal,clock.UtcNow),new("2",sponsoredPrincipal-firstPrincipal,clock.UtcNow.AddDays(30))},sponsoredOrderId,buyer,"ci-checkout-authorized",false));
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.RecordSponsoredBnplProofAsync(admin,Guid.NewGuid(),sponsoredPurchase,default));
 await service.RecordSponsoredBnplProofAsync(admin,sponsorContract.Id,sponsoredPurchase,default);
 await service.RecordSponsoredBnplProofAsync(admin,sponsorContract.Id,sponsoredPurchase,default); // exact replay
 var sponsoredPayment=SponsoredProof(2,"PAYMENT",new SponsoredBnplPayment("ci-payment-proof","ci-provider-purchase","1",firstPrincipal,clock.UtcNow,"ci-bank-payment"));
 await service.RecordSponsoredBnplProofAsync(admin,sponsorContract.Id,sponsoredPayment,default);
 var sponsoredRefund=SponsoredProof(3,"REFUND",new SponsoredBnplRefund("ci-refund-proof","ci-provider-purchase","1",refundPrincipal,refundPrincipal,clock.UtcNow,"ci-bank-refund"));
 await service.RecordSponsoredBnplProofAsync(admin,sponsorContract.Id,sponsoredRefund,default);
 var releaseRial=2000L-sponsoredPrincipal+refundPrincipal;
 await service.RecordSponsoredBnplProofAsync(admin,sponsorContract.Id,SponsoredProof(4,"RELEASE",new SponsoredBnplRelease("ci-release-proof",releaseRial,clock.UtcNow)),default);
 var sponsoredRead=JsonSerializer.SerializeToElement(await service.FinanceSponsoredBnplAsync(admin,1,default));
 var sponsoredRow=sponsoredRead.GetProperty("items").EnumerateArray().Single(x=>x.GetProperty("reservationId").GetGuid()==sponsoredReservation.Id);
 Assert.Equal(0L,sponsoredRow.GetProperty("unusedRial").GetInt64());
 Assert.Equal(releaseRial,sponsoredRow.GetProperty("releasedRial").GetInt64());
 Assert.Equal(firstPrincipal-refundPrincipal,sponsoredRow.GetProperty("paidRial").GetInt64());
 Assert.Equal(4,await db.Journal.AsNoTracking().CountAsync(x=>x.Event==HanaSponsoredBnpl.EventKind&&x.ResourceId==sponsoredReservation.Id));
 var sponsoredIntegrity=JsonSerializer.SerializeToElement(await service.IntegrityAsync(admin,default));
 Assert.DoesNotContain(sponsoredIntegrity.GetProperty("violations").EnumerateArray(),x=>x.GetProperty("resourceId").GetGuid()==sponsoredProgramId);
 await Assert.ThrowsAsync<CommerceForbidden>(()=>service.FinanceSponsoredBnplAsync(buyer,1,default));
 // The organization onboarded above as BOTH supports both member groups
 // and the same reviewed supportive program path, without touching prior test scopes.
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId=orgFromLeadId,accountId=buyer,role="BENEFICIARY",memberGroup="SUPPORT_RECIPIENT"})).StatusCode);
 Assert.Equal(HttpStatusCode.OK,(await Post(operatorClient,"GRANT_ORGANIZATION_MEMBER",new{organizationId=orgFromLeadId,accountId=stranger,role="BENEFICIARY",memberGroup="EMPLOYEE"})).StatusCode);
 var bothMembers=(await db.Documents.AsNoTracking().Where(d=>d.Kind=="MEMBERSHIP").ToListAsync()).Select(d=>JsonSerializer.Deserialize<OrganizationMembership>(d.Body)!).Where(m=>m.OrganizationId==orgFromLeadId).ToArray();
 Assert.Contains(bothMembers,m=>m.MemberGroup=="SUPPORT_RECIPIENT"&&m.AccountId==buyer);
 Assert.Contains(bothMembers,m=>m.MemberGroup=="EMPLOYEE"&&m.AccountId==stranger);
 var bothRoster=await representativeClient.GetAsync("/api/v1/organization/"+orgFromLeadId+"/roster");
 Assert.Equal(HttpStatusCode.OK,bothRoster.StatusCode);









 }
 private static HanaCommerceDbContext Context(string connection)=>new(new DbContextOptionsBuilder<HanaCommerceDbContext>().UseNpgsql(connection,p=>p.MigrationsHistoryTable("__EFMigrationsHistory","commerce")).Options);
 private sealed class TrackingHttpHandler(Func<HttpRequestMessage,Task<HttpResponseMessage>> send):HttpMessageHandler {
  protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)=>send(request);
 }
 private sealed class TestIbanOwnershipVerifier:IExternalIbanOwnershipVerifier {
  public bool IsAvailable{get;set;}=true;
  public IReadOnlyList<VerifiedWithdrawalDestination> Destinations{get;set;}=Array.Empty<VerifiedWithdrawalDestination>();
  public Task<IReadOnlyList<VerifiedWithdrawalDestination>> CurrentVerifiedDestinationsAsync(Guid accountId,CancellationToken ct)=>
   Task.FromResult(Destinations);
 }
 private sealed class TestSellerPayoutResolver(VerifiedSellerPayoutDestination destination):ISellerPayoutDestinationResolver {
  public Task<VerifiedSellerPayoutDestination?> ResolveAsync(Guid sellerId,CancellationToken ct)=>Task.FromResult<VerifiedSellerPayoutDestination?>(destination);
 }
 private sealed class TestSellerPayoutProvider:ISellerBankPayoutProvider {
  public bool IsAvailable=>true;
  public int Submissions{get;private set;} public int Lookups{get;private set;}
  public SellerBankPayoutEvidence? Evidence{get;set;}
  public Func<SellerBankPayoutRequest,Task<SellerBankPayoutEvidence>>? OnSubmit{get;set;}
  public Task<SellerBankPayoutEvidence> SubmitAsync(SellerBankPayoutRequest request,CancellationToken ct) {
   Submissions++;return OnSubmit?.Invoke(request)??Task.FromException<SellerBankPayoutEvidence>(new InvalidOperationException("Unexpected repeat submit"));
  }
  public Task<SellerBankPayoutEvidence?> LookupAsync(Guid payoutId,CancellationToken ct){Lookups++;return Task.FromResult(Evidence);}
 }
 private sealed class Clock:IClock {public DateTimeOffset UtcNow{get;set;}}
 private sealed class CiSponsoredReadiness(Guid contractId):ISponsoredBnplProviderReadiness {public bool IsReady(SponsoredBnplContract contract)=>contract.Id==contractId;}
 private sealed class FixedRuntimeProfileProvider(Guid proposalId,AllocationWeightProfile profile)
  : IAllocationRuntimeProfileProvider
 {
  public Task<AllocationRuntimeProfileSnapshot> CurrentAsync(CancellationToken ct=default)=>
   Task.FromResult(new AllocationRuntimeProfileSnapshot(7L,proposalId,profile));
 }

}
