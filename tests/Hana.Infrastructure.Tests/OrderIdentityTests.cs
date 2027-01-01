using System.Text.Json;
using System.Text.Json.Nodes;
using Hana.Infrastructure.Commerce;
using Hana.Infrastructure.External;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace Hana.Infrastructure.Tests;

public sealed class OrderIdentityTests
{
 [Fact]
 public void ReferenceFormatIsStrictASCIIAndNonzeroFirstDigit()
 {
  for(var i=0;i<128;i++)Assert.Matches("^[1-9][0-9]{11}$",OrderTrackingReference.Create());
  foreach(var value in new string?[]{null,"123","012345678901","۱۲۳۴۵۶۷۸۹۰۱۲","12345678901A","1000000000000"})
   Assert.False(OrderTrackingReference.IsValid(value));
  Assert.True(OrderTrackingReference.IsValid("100000000000"));
 }

 [Fact]
 public async Task MigrationBackfillsWithoutRenumberingAndDatabaseRejectsConflictingIdentity()
 {
  var connection=Environment.GetEnvironmentVariable("ConnectionStrings__CommerceDb")??
   Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb");
  if(string.IsNullOrWhiteSpace(connection))return;
  var database="order_identity_test_"+Guid.NewGuid().ToString("N");
  await using(var server=new NpgsqlConnection(connection)){
   await server.OpenAsync();await using var command=new NpgsqlCommand("CREATE DATABASE "+database,server);
   await command.ExecuteNonQueryAsync();
  }
  var configuration=new NpgsqlConnectionStringBuilder(connection){Database=database}.ConnectionString;
  try{
   await using var db=new HanaCommerceDbContext(new DbContextOptionsBuilder<HanaCommerceDbContext>()
    .UseNpgsql(configuration,p=>p.MigrationsHistoryTable("__EFMigrationsHistory","commerce")).Options);
   await db.GetService<IMigrator>().MigrateAsync("20261231110000_BnplSellerFeeEvidence");
   var buyer=Guid.NewGuid();var seller=Guid.NewGuid();var orderId=Guid.NewGuid();var invoiceId=Guid.NewGuid();var noInvoiceId=Guid.NewGuid();
   var address=new BuyerAddress(Guid.NewGuid(),buyer,Guid.NewGuid(),"Historical address",35m,51m);
   var order=new Order(orderId,buyer,seller,"PERSONAL","DELIVERY",address,[],1200,1200,0,null,"PAID","NONE",1,DateTimeOffset.UtcNow,null,null);
   string LegacyJson(Order value){var node=JsonNode.Parse(JsonSerializer.Serialize(value))!.AsObject();node.Remove("TrackingCode");node.Remove("InvoiceNumber");return node.ToJsonString();}
   db.Documents.AddRange(
    new CommerceDocument{Id=orderId,OwnerId=buyer,Kind="ORDER",Body=LegacyJson(order),Revision=1},
    new CommerceDocument{Id=noInvoiceId,OwnerId=buyer,Kind="ORDER",Body=LegacyJson(order with{Id=noInvoiceId}),Revision=1},
    new CommerceDocument{Id=invoiceId,OwnerId=buyer,Kind="PURCHASE_INVOICE",Body=JsonSerializer.Serialize(new{Id=invoiceId,OrderId=orderId,BuyerId=buyer,SellerId=seller,Number=41L}),Revision=1});
   await db.SaveChangesAsync();
   await db.Database.ExecuteSqlInterpolatedAsync($"""
    INSERT INTO commerce.mono_delivery_correlations ("OrderId","IdempotencyKey","State","PreparedAtUtc","UpdatedAtUtc","Revision")
     VALUES ({orderId},{"legacy-"+orderId.ToString("N")},'PREPARED',{order.CreatedAtUtc},{order.CreatedAtUtc},1)
    """);
   db.ChangeTracker.Clear();
   await db.Database.MigrateAsync();
   var current=JsonSerializer.Deserialize<Order>((await db.Documents.AsNoTracking().SingleAsync(x=>x.Id==orderId)).Body)!;
   Assert.True(OrderTrackingReference.IsValid(current.TrackingCode));
   Assert.Equal(41L,current.InvoiceNumber);Assert.Equal(order.Id,current.Id);
   Assert.Equal(order.Address,current.Address);Assert.Equal(order.TotalRial,current.TotalRial);
   var existing=JsonSerializer.Deserialize<JsonElement>((await db.Documents.AsNoTracking().SingleAsync(x=>x.Id==invoiceId)).Body);
   Assert.Equal(41L,existing.GetProperty("Number").GetInt64());
   var sequence=JsonSerializer.Deserialize<PurchaseInvoiceSequence>((await db.Documents.AsNoTracking().SingleAsync(x=>x.Kind=="PURCHASE_INVOICE_SEQUENCE")).Body)!;
   Assert.Equal(999L,sequence.LastNumber);
   Assert.Null((await db.MonoDeliveryCorrelations.AsNoTracking().SingleAsync(x=>x.OrderId==orderId)).ExternalReference);
   var duplicateId=Guid.NewGuid();
   var duplicate=JsonSerializer.Serialize(current with {Id=duplicateId,InvoiceNumber=42L});
   var conflict=await Assert.ThrowsAsync<PostgresException>(()=>db.Database.ExecuteSqlInterpolatedAsync($"""
     INSERT INTO commerce.documents ("Id","OwnerId","Kind","Body","Revision")
     VALUES ({duplicateId},{buyer},'ORDER',CAST({duplicate} AS jsonb),1)
     """));
   Assert.Equal(PostgresErrorCodes.UniqueViolation,conflict.SqlState);
   var rewrite=JsonSerializer.Serialize(current with {TrackingCode=OrderTrackingReference.Create()});
   await Assert.ThrowsAsync<PostgresException>(()=>db.Database.ExecuteSqlInterpolatedAsync($"""
     UPDATE commerce.documents SET "Body"=CAST({rewrite} AS jsonb) WHERE "Id"={orderId}
     """));
   Assert.Equal(current.TrackingCode,JsonSerializer.Deserialize<Order>((await db.Documents.AsNoTracking().SingleAsync(x=>x.Id==orderId)).Body)!.TrackingCode);
   var withoutInvoice=JsonSerializer.Deserialize<Order>((await db.Documents.AsNoTracking().SingleAsync(x=>x.Id==noInvoiceId)).Body)!;
   Assert.Null(withoutInvoice.InvoiceNumber);Assert.True(OrderTrackingReference.IsValid(withoutInvoice.TrackingCode));
   var normalUpdate=JsonSerializer.Serialize(withoutInvoice with {State="PREPARING",Version=2});
   Assert.Equal(1,await db.Database.ExecuteSqlInterpolatedAsync($"""
     UPDATE commerce.documents SET "Body"=CAST({normalUpdate} AS jsonb) WHERE "Id"={noInvoiceId}
     """));
  }finally{
   await using var server=new NpgsqlConnection(connection);await server.OpenAsync();
   await using var command=new NpgsqlCommand("DROP DATABASE "+database+" WITH (FORCE)",server);await command.ExecuteNonQueryAsync();
  }
 }
}
