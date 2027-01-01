using System.Text.Json;
using Hana.Application.Time;
using Hana.Infrastructure.Commerce;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Hana.Infrastructure.External;

public static class MonoDeliveryCorrelationStates
{
    public const string Prepared = "PREPARED";
    public const string RequestReceived = "REQUEST_RECEIVED";
    public const string MissionLinked = "MISSION_LINKED";
}

public sealed class MonoDeliveryCorrelation
{
    public Guid OrderId { get; set; }
    public string IdempotencyKey { get; set; } = "";
    public string State { get; set; } = MonoDeliveryCorrelationStates.Prepared;
    public string? DeliveryRequestId { get; set; }
    public string? MissionId { get; set; }
    public string? RequestFingerprint { get; set; }
    // Null identifies migrations of correlations frozen before numeric codes.
    public string? ExternalReference { get; set; }
    public DateTimeOffset PreparedAtUtc { get; set; }
    public DateTimeOffset UpdatedAtUtc { get; set; }
    public int Revision { get; set; }
}

public sealed record MonoDeliveryCorrelationSnapshot(
    Guid OrderId,
    string IdempotencyKey,
    string State,
    string? DeliveryRequestId,
    string? MissionId,
    string? RequestFingerprint,
    DateTimeOffset PreparedAtUtc,
    DateTimeOffset UpdatedAtUtc,
    int Revision,
    string? ExternalReference = null)
{
    public string ProviderReference => ExternalReference ?? OrderId.ToString("N");
}

public interface IMonoDeliveryCorrelationStore
{
    Task<MonoDeliveryCorrelationSnapshot> PrepareAsync(Guid orderId,
        CancellationToken cancellationToken = default);
    Task<MonoDeliveryCorrelationSnapshot> RecordRequestIntentAsync(Guid orderId,
        MonoDeliveryRequestInput request, CancellationToken cancellationToken = default);
    Task<MonoDeliveryCorrelationSnapshot> RecordRequestReceivedAsync(Guid orderId,
        MonoDeliveryRequestCreated response, CancellationToken cancellationToken = default);
    Task<MonoDeliveryCorrelationSnapshot> RecordMissionAsync(Guid orderId,
        MonoDeliveryRequestDetail response, CancellationToken cancellationToken = default);
    Task<MonoDeliveryCorrelationSnapshot?> FindAsync(Guid orderId,
        CancellationToken cancellationToken = default);
}

/// <summary>
/// Persists only order/provider identifiers, a deterministic request digest and local state.
/// Addresses, contacts, package contents, quotes and provider payloads are never stored here.
/// This store does not dispatch requests.
/// </summary>
public sealed class MonoDeliveryCorrelationStore(
    HanaCommerceDbContext db, IClock clock) : IMonoDeliveryCorrelationStore
{
    public async Task<MonoDeliveryCorrelationSnapshot> PrepareAsync(
        Guid orderId, CancellationToken cancellationToken = default)
    {
        RequireOrderId(orderId);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await LockOrderAsync(orderId, cancellationToken);
        var order = await RequireDeliverableOrderAsync(orderId, cancellationToken);

        var existing = await db.MonoDeliveryCorrelations.AsNoTracking()
            .SingleOrDefaultAsync(item => item.OrderId == orderId, cancellationToken);
        if (existing is not null)
        {
            await transaction.CommitAsync(cancellationToken);
            return Snapshot(existing);
        }

        var now = clock.UtcNow;
        var created = new MonoDeliveryCorrelation
        {
            OrderId = orderId,
            IdempotencyKey = CreateIdempotencyKey(orderId),
            ExternalReference = OrderTrackingReference.ForProvider(order),
            State = MonoDeliveryCorrelationStates.Prepared,
            PreparedAtUtc = now,
            UpdatedAtUtc = now,
            Revision = 1
        };
        db.MonoDeliveryCorrelations.Add(created);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return Snapshot(created);
        }
        catch (DbUpdateException exception) when (IsUniqueViolation(exception))
        {
            throw new MonoDeliveryCorrelationException("CORRELATION_ALREADY_EXISTS");
        }
    }

    public async Task<MonoDeliveryCorrelationSnapshot> RecordRequestIntentAsync(
        Guid orderId, MonoDeliveryRequestInput request,
        CancellationToken cancellationToken = default)
    {
        RequireOrderId(orderId);
        ArgumentNullException.ThrowIfNull(request);
        if (!request.IsValid())
            throw new MonoDeliveryCorrelationException("REQUEST_PAYLOAD_INVALID");

        var fingerprint = MonoDeliveryRequestFingerprint.Compute(request);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await LockOrderAsync(orderId, cancellationToken);
        var order = await RequireDeliverableOrderAsync(orderId, cancellationToken);
        // The persisted order's buyer-owned destination is the snapshot. Never
        // use an editable address-book entry or caller-supplied contact details.
        var destination = order.Address;
        if (destination is null || destination.BuyerId != order.BuyerId
            || request.Dropoff != new MonoDeliveryLocation(
                destination.Text, destination.Latitude, destination.Longitude))
            throw new MonoDeliveryCorrelationException("ORDER_DROPOFF_MISMATCH");
        var mapping = await db.MonoSellerBranchMappings.AsNoTracking()
            .SingleOrDefaultAsync(item => item.SellerId == order.SellerId, cancellationToken);
        if (mapping is null)
            throw new MonoDeliveryCorrelationException("SELLER_BRANCH_MAPPING_REQUIRED");
        if (mapping.MonoBranchId != request.BranchId)
            throw new MonoDeliveryCorrelationException("SELLER_BRANCH_MAPPING_CHANGED");
        var current = await RequireAsync(orderId, cancellationToken);
        if (request.ExternalReference != Snapshot(current).ProviderReference)
            throw new MonoDeliveryCorrelationException("REQUEST_PAYLOAD_INVALID");

        if (current.RequestFingerprint is not null)
        {
            if (current.RequestFingerprint != fingerprint)
                throw new MonoDeliveryCorrelationException("REQUEST_PAYLOAD_CONFLICT");
            await transaction.CommitAsync(cancellationToken);
            return Snapshot(current);
        }
        if (current.DeliveryRequestId is not null)
            throw new MonoDeliveryCorrelationException("REQUEST_PAYLOAD_CONFLICT");

        var changed = await db.MonoDeliveryCorrelations.Where(item =>
                item.OrderId == orderId && item.RequestFingerprint == null
                && item.DeliveryRequestId == null)
            .ExecuteUpdateAsync(update => update
                .SetProperty(item => item.RequestFingerprint, fingerprint)
                .SetProperty(item => item.UpdatedAtUtc, clock.UtcNow)
                .SetProperty(item => item.Revision, item => item.Revision + 1),
                cancellationToken);
        if (changed != 1)
            throw new MonoDeliveryCorrelationException("REQUEST_PAYLOAD_CONFLICT");

        var saved = await RequireAsync(orderId, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Snapshot(saved);
    }

    public async Task<MonoDeliveryCorrelationSnapshot> RecordRequestReceivedAsync(
        Guid orderId, MonoDeliveryRequestCreated response,
        CancellationToken cancellationToken = default)
    {
        RequireOrderId(orderId);
        ArgumentNullException.ThrowIfNull(response);
        if (response.Status != "RECEIVED"
            || !MonoIds.IsDeliveryRequestId(response.DeliveryRequestId))
            throw new MonoDeliveryCorrelationException("INVALID_PROVIDER_RESPONSE");

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await LockOrderAsync(orderId, cancellationToken);
        var current = await RequireAsync(orderId, cancellationToken);
        if (current.RequestFingerprint is null)
            throw new MonoDeliveryCorrelationException("REQUEST_INTENT_NOT_RECORDED");
        if (current.DeliveryRequestId is not null
            && current.DeliveryRequestId != response.DeliveryRequestId)
            throw new MonoDeliveryCorrelationException("DELIVERY_REQUEST_CONFLICT");

        if (current.DeliveryRequestId is null)
        {
            try
            {
                var changed = await db.MonoDeliveryCorrelations.Where(item =>
                        item.OrderId == orderId && item.DeliveryRequestId == null)
                    .ExecuteUpdateAsync(update => update
                        .SetProperty(item => item.DeliveryRequestId, response.DeliveryRequestId)
                        .SetProperty(item => item.State, MonoDeliveryCorrelationStates.RequestReceived)
                        .SetProperty(item => item.UpdatedAtUtc, clock.UtcNow)
                        .SetProperty(item => item.Revision, item => item.Revision + 1),
                        cancellationToken);
                if (changed != 1)
                    throw new MonoDeliveryCorrelationException("DELIVERY_REQUEST_CONFLICT");
            }
            catch (Exception exception) when (IsUniqueViolation(exception))
            {
                throw new MonoDeliveryCorrelationException("PROVIDER_REFERENCE_ALREADY_LINKED");
            }
        }

        var saved = await RequireAsync(orderId, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Snapshot(saved);
    }

    public async Task<MonoDeliveryCorrelationSnapshot> RecordMissionAsync(
        Guid orderId, MonoDeliveryRequestDetail response,
        CancellationToken cancellationToken = default)
    {
        RequireOrderId(orderId);
        ArgumentNullException.ThrowIfNull(response);
        if (!MonoIds.IsDeliveryRequestId(response.DeliveryRequestId)
            || !MonoIds.IsMissionId(response.MissionId)
            || !response.HasValidQuoteAndPromise())
            throw new MonoDeliveryCorrelationException("INVALID_PROVIDER_RESPONSE");

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await LockOrderAsync(orderId, cancellationToken);
        var current = await RequireAsync(orderId, cancellationToken);
        if(response.ExternalReference != Snapshot(current).ProviderReference)
            throw new MonoDeliveryCorrelationException("INVALID_PROVIDER_RESPONSE");
        if (current.RequestFingerprint is null)
            throw new MonoDeliveryCorrelationException("REQUEST_INTENT_NOT_RECORDED");
        if (current.DeliveryRequestId != response.DeliveryRequestId)
            throw new MonoDeliveryCorrelationException("DELIVERY_REQUEST_MISMATCH");
        if (current.MissionId is not null && current.MissionId != response.MissionId)
            throw new MonoDeliveryCorrelationException("MISSION_CONFLICT");

        if (current.MissionId is null)
        {
            try
            {
                var changed = await db.MonoDeliveryCorrelations.Where(item =>
                        item.OrderId == orderId
                        && item.DeliveryRequestId == response.DeliveryRequestId
                        && item.MissionId == null)
                    .ExecuteUpdateAsync(update => update
                        .SetProperty(item => item.MissionId, response.MissionId)
                        .SetProperty(item => item.State, MonoDeliveryCorrelationStates.MissionLinked)
                        .SetProperty(item => item.UpdatedAtUtc, clock.UtcNow)
                        .SetProperty(item => item.Revision, item => item.Revision + 1),
                        cancellationToken);
                if (changed != 1)
                    throw new MonoDeliveryCorrelationException("MISSION_CONFLICT");
            }
            catch (Exception exception) when (IsUniqueViolation(exception))
            {
                throw new MonoDeliveryCorrelationException("PROVIDER_REFERENCE_ALREADY_LINKED");
            }
        }

        var saved = await RequireAsync(orderId, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Snapshot(saved);
    }

    public async Task<MonoDeliveryCorrelationSnapshot?> FindAsync(
        Guid orderId, CancellationToken cancellationToken = default)
    {
        if (orderId == Guid.Empty) return null;
        var record = await db.MonoDeliveryCorrelations.AsNoTracking()
            .SingleOrDefaultAsync(item => item.OrderId == orderId, cancellationToken);
        return record is null ? null : Snapshot(record);
    }

    public static string CreateIdempotencyKey(Guid orderId)
    {
        RequireOrderId(orderId);
        return "henna-delivery-" + orderId.ToString("N");
    }

    private async Task<Order> RequireDeliverableOrderAsync(
        Guid orderId, CancellationToken cancellationToken)
    {
        var document = await db.Documents.AsNoTracking().SingleOrDefaultAsync(
            item => item.Id == orderId && item.Kind == "ORDER", cancellationToken);
        if (document is null)
            throw new MonoDeliveryCorrelationException("ORDER_NOT_FOUND");
        var order = JsonSerializer.Deserialize<Order>(document.Body);
        if (order is null || order.Id != orderId || document.OwnerId != order.BuyerId
            || order.FulfillmentMode != "DELIVERY"
            || order.State is "CANCELLED" or "COLLECTED")
            throw new MonoDeliveryCorrelationException("ORDER_NOT_DELIVERABLE");
        return order;
    }

    private async Task<MonoDeliveryCorrelation> RequireAsync(
        Guid orderId, CancellationToken cancellationToken) =>
        await db.MonoDeliveryCorrelations.AsNoTracking()
            .SingleOrDefaultAsync(item => item.OrderId == orderId, cancellationToken)
        ?? throw new MonoDeliveryCorrelationException("CORRELATION_NOT_PREPARED");

    private async Task LockOrderAsync(Guid orderId, CancellationToken cancellationToken)
    {
        var key = "mono-delivery-correlation:" + orderId.ToString("N");
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))",
            cancellationToken);
    }

    private static void RequireOrderId(Guid orderId)
    {
        if (orderId == Guid.Empty)
            throw new ArgumentException("Order id is required.", nameof(orderId));
    }

    private static bool IsUniqueViolation(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException!)
            if (current is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
                return true;
        return false;
    }

    private static MonoDeliveryCorrelationSnapshot Snapshot(
        MonoDeliveryCorrelation record) =>
        new(record.OrderId, record.IdempotencyKey, record.State,
            record.DeliveryRequestId, record.MissionId, record.RequestFingerprint,
            record.PreparedAtUtc, record.UpdatedAtUtc, record.Revision, record.ExternalReference);
}

public sealed class MonoDeliveryCorrelationException(string code)
    : Exception("Mono delivery correlation conflict.")
{
    public string Code { get; } = code;
}
