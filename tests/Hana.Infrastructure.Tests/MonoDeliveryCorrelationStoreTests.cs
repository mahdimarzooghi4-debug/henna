using System.Text.Json;
using Hana.Application.Time;
using Hana.Infrastructure.Commerce;
using Hana.Infrastructure.External;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Tests;

public sealed class MonoDeliveryCorrelationStoreTests
{
    [Fact]
    public async Task OrderCorrelationBindsExactRequestBytesAndLinksProviderReferencesIdempotently()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__CommerceDb");
        if (string.IsNullOrWhiteSpace(connection)) return;

        await using var db = Context(connection);
        await db.Database.MigrateAsync();
        var now = DateTimeOffset.UtcNow;
        var orderId = Guid.NewGuid();
        var buyerId = Guid.NewGuid();
        var sellerId = Guid.NewGuid();
        var trackingCode=OrderTrackingReference.Create();
        await AddDeliveryOrderAsync(db, orderId, buyerId, sellerId, now,trackingCode);

        var store = new MonoDeliveryCorrelationStore(db, new FixedClock(now));
        var prepared = await store.PrepareAsync(orderId);
        var repeated = await store.PrepareAsync(orderId);

        Assert.Equal(MonoDeliveryCorrelationStates.Prepared, prepared.State);
        Assert.Null(prepared.DeliveryRequestId);
        Assert.Null(prepared.MissionId);
        Assert.Null(prepared.RequestFingerprint);
        Assert.Equal(MonoDeliveryCorrelationStore.CreateIdempotencyKey(orderId), prepared.IdempotencyKey);
        Assert.Equal(prepared.IdempotencyKey, repeated.IdempotencyKey);
        Assert.Equal(trackingCode,prepared.ProviderReference);Assert.Equal(trackingCode,repeated.ProviderReference);
        Assert.Equal(1, repeated.Revision);

        var request = Request(orderId) with {ExternalReference=trackingCode};
        var staleReference=await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(()=>store.RecordRequestIntentAsync(orderId, Request(orderId)));
        Assert.Equal("REQUEST_PAYLOAD_INVALID",staleReference.Code);
        var wrongBranch = request with { BranchId = "br_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" };
        var mappingConflict = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(
            () => store.RecordRequestIntentAsync(orderId, wrongBranch));
        Assert.Equal("SELLER_BRANCH_MAPPING_CHANGED", mappingConflict.Code);
        foreach (var unbound in new[]
        {
            request with { Dropoff = request.Dropoff with { AddressText = "another fixture destination" } },
            request with { Dropoff = request.Dropoff with { Longitude = 51.5m } },
            request with { Dropoff = request.Dropoff with { RecipientName = "not in order snapshot" } }
        })
        {
            var mismatch = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(
                () => store.RecordRequestIntentAsync(orderId, unbound));
            Assert.Equal("ORDER_DROPOFF_MISMATCH", mismatch.Code);
            var unchanged = await store.FindAsync(orderId);
            Assert.Equal(1, unchanged!.Revision);
            Assert.Null(unchanged.RequestFingerprint);
            Assert.Null(unchanged.DeliveryRequestId);
        }
        var intent = await store.RecordRequestIntentAsync(orderId, request);
        var intentReplay = await store.RecordRequestIntentAsync(orderId, request);
        Assert.NotNull(intent.RequestFingerprint);
        Assert.Equal(intent.RequestFingerprint, intentReplay.RequestFingerprint);
        Assert.Equal(2, intentReplay.Revision);
        Assert.DoesNotContain("test-only destination", JsonSerializer.Serialize(intent), StringComparison.Ordinal);

        var changedRequest = request with
        {
            Shipment = request.Shipment with { BagCount = 2 }
        };
        var changedIntent = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(
            () => store.RecordRequestIntentAsync(orderId, changedRequest));
        Assert.Equal("REQUEST_PAYLOAD_CONFLICT", changedIntent.Code);

        var requestId = "drq_0123456789abcdef0123456789abcdef";
        var receivedResponse = new MonoDeliveryRequestCreated(
            requestId, "RECEIVED", "pickup_location", "dropoff_location", "READY");
        var received = await store.RecordRequestReceivedAsync(orderId, receivedResponse);
        var receivedReplay = await store.RecordRequestReceivedAsync(orderId, receivedResponse);
        Assert.Equal(MonoDeliveryCorrelationStates.RequestReceived, received.State);
        Assert.Equal(requestId, received.DeliveryRequestId);
        Assert.Equal(3, receivedReplay.Revision);

        var secondOrderId = Guid.NewGuid();
        await AddDeliveryOrderAsync(db, secondOrderId, buyerId, sellerId, now);
        await store.PrepareAsync(secondOrderId);
        await store.RecordRequestIntentAsync(secondOrderId, Request(secondOrderId));
        var duplicateLink = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(() =>
            store.RecordRequestReceivedAsync(secondOrderId, receivedResponse));
        Assert.Equal("PROVIDER_REFERENCE_ALREADY_LINKED", duplicateLink.Code);

        var missionId = "mis_0123456789abcdef0123456789abcdef";
        var mission = new MonoDeliveryRequestDetail(requestId, trackingCode,
            "MISSION_CREATED", now, missionId, "ASSIGNED", null, null, null);
        var linked = await store.RecordMissionAsync(orderId, mission);
        var missionReplay = await store.RecordMissionAsync(orderId, mission);
        Assert.Equal(MonoDeliveryCorrelationStates.MissionLinked, linked.State);
        Assert.Equal(missionId, linked.MissionId);
        Assert.Equal(linked.Revision, missionReplay.Revision);
        Assert.Null(await store.FindAsync(Guid.NewGuid()));

        var wrongOrderReference = mission with { ExternalReference = "another-order" };
        var invalidMission = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(
            () => store.RecordMissionAsync(orderId, wrongOrderReference));
        Assert.Equal("INVALID_PROVIDER_RESPONSE", invalidMission.Code);
    }

    [Fact]
    public async Task PrepareRejectsPickupOrdersAndUnknownOrders()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__CommerceDb");
        if (string.IsNullOrWhiteSpace(connection)) return;

        await using var db = Context(connection);
        await db.Database.MigrateAsync();
        var now = DateTimeOffset.UtcNow;
        var pickupId = Guid.NewGuid();
        var accountId = Guid.NewGuid();
        db.Documents.Add(new CommerceDocument
        {
            Id = pickupId,
            OwnerId = accountId,
            Kind = "ORDER",
            Revision = 1,
            Body = JsonSerializer.Serialize(new Order(
                pickupId, accountId, Guid.NewGuid(), "PERSONAL", "PICKUP",
                new BuyerAddress(Guid.NewGuid(), accountId, Guid.NewGuid(), "test", 35m, 51m),
                [], 1000, 1000, 0, null, "PAID", "NONE", 1, now, null, null))
        });
        await db.SaveChangesAsync();
        var store = new MonoDeliveryCorrelationStore(db, new FixedClock(now));

        var pickupError = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(
            () => store.PrepareAsync(pickupId));
        var missingError = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(
            () => store.PrepareAsync(Guid.NewGuid()));

        Assert.Equal("ORDER_NOT_DELIVERABLE", pickupError.Code);
        Assert.Equal("ORDER_NOT_FOUND", missingError.Code);
    }

    [Fact]
    public async Task ProviderResponseCannotBeLinkedBeforeRequestFingerprintIsRecorded()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__CommerceDb");
        if (string.IsNullOrWhiteSpace(connection)) return;

        await using var db = Context(connection);
        await db.Database.MigrateAsync();
        var now = DateTimeOffset.UtcNow;
        var orderId = Guid.NewGuid();
        await AddDeliveryOrderAsync(db, orderId, Guid.NewGuid(), Guid.NewGuid(), now);
        var store = new MonoDeliveryCorrelationStore(db, new FixedClock(now));
        await store.PrepareAsync(orderId);

        var exception = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(() =>
            store.RecordRequestReceivedAsync(orderId, new MonoDeliveryRequestCreated(
                "drq_0123456789abcdef0123456789abcdef", "RECEIVED",
                "pickup_location", "dropoff_location", "READY")));
        Assert.Equal("REQUEST_INTENT_NOT_RECORDED", exception.Code);
    }

    private static MonoDeliveryRequestInput Request(Guid orderId) => new(
        orderId.ToString("N"), "br_0123456789abcdef0123456789abcdef",
        new MonoDeliveryLocation("test pickup", 35.7m, 51.4m),
        new MonoDeliveryLocation("test-only destination", 35.7m, 51.4m),
        new MonoShipment("BAG_BASED", 1, "S"));

    private static async Task AddDeliveryOrderAsync(
        HanaCommerceDbContext db, Guid orderId, Guid buyerId, Guid sellerId,
        DateTimeOffset now,string? trackingCode=null)
    {
        db.Documents.Add(new CommerceDocument
        {
            Id = orderId,
            OwnerId = buyerId,
            Kind = "ORDER",
            Revision = 1,
            Body = JsonSerializer.Serialize(new Order(
                orderId, buyerId, sellerId, "PERSONAL", "DELIVERY",
                new BuyerAddress(Guid.NewGuid(), buyerId, Guid.NewGuid(),
                    "test-only destination", 35.7m, 51.4m), [], 1000, 1000, 0,
                null, "PAID", "NONE", 1, now, null, null,TrackingCode:trackingCode))
        });
        if (!await db.MonoSellerBranchMappings.AnyAsync(item => item.SellerId == sellerId))
            db.MonoSellerBranchMappings.Add(new MonoSellerBranchMapping
            {
                SellerId = sellerId,
                MonoBranchId = "br_0123456789abcdef0123456789abcdef",
                Revision = 1,
                UpdatedByAccountId = Guid.NewGuid(),
                UpdatedAtUtc = now
            });
        await db.SaveChangesAsync();
    }

    private static HanaCommerceDbContext Context(string connection) => new(
        new DbContextOptionsBuilder<HanaCommerceDbContext>()
            .UseNpgsql(connection, postgres =>
                postgres.MigrationsHistoryTable("__EFMigrationsHistory", "commerce"))
            .Options);

    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; } = now;
    }
}
