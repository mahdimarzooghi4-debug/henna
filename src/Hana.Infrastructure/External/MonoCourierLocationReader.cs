namespace Hana.Infrastructure.External;

/// <summary>Read-only provider capability; no command or dispatch API.</summary>
public interface IMonoCourierLocationReadClient : IMonoLogisticsReadClient
{
    Task<MonoCourierCurrentLocation?> GetCourierCurrentLocationAsync(
        string missionId, CancellationToken cancellationToken);
}

/// <summary>
/// Internal current-location reader for an already authorized caller.
/// Only an already-linked Mission is eligible. No correlation mutation, storage,
/// dispatch or stored location history. A caller must enforce exact order authorization
/// before invoking this service; it is not itself an authorization boundary.
/// </summary>
public sealed class MonoCourierLocationReader(
    IMonoDeliveryCorrelationStore correlations,
    IMonoCourierLocationReadClient mono,
    TimeProvider timeProvider)
{
    private static readonly HashSet<string> EligibleStatuses = new(StringComparer.Ordinal)
    {
        "COURIER_ASSIGNED", "ARRIVED_PICKUP", "HANDED_TO_COURIER",
        "PICKED_UP", "IN_TRANSIT", "ARRIVED_DROPOFF"
    };

    public async Task<MonoCourierCurrentLocation?> ReadAsync(
        Guid orderId, CancellationToken cancellationToken = default) =>
        (await ReadTrackingAsync(orderId, cancellationToken))?.Location;

    public async Task<MonoActiveCourierTracking?> ReadTrackingAsync(
        Guid orderId, CancellationToken cancellationToken = default)
    {
        if (orderId == Guid.Empty)
            throw new ArgumentException("Order id is required.", nameof(orderId));
        var correlation = await correlations.FindAsync(orderId, cancellationToken)
            ?? throw new MonoDeliveryCorrelationException("CORRELATION_NOT_FOUND");
        if (correlation.OrderId != orderId)
            throw InvalidResponse();
        if (correlation.State != MonoDeliveryCorrelationStates.MissionLinked)
            return null;
        if (!MonoIds.IsDeliveryRequestId(correlation.DeliveryRequestId)
            || !MonoIds.IsMissionId(correlation.MissionId)
            || correlation.RequestFingerprint is not { Length: 64 } digest
            || !digest.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f'))
            throw InvalidResponse();

        var detail = await mono.GetDeliveryRequestAsync(
            correlation.DeliveryRequestId!, cancellationToken);
        if (detail.DeliveryRequestId != correlation.DeliveryRequestId
            || detail.ExternalReference != correlation.ProviderReference
            || detail.MissionId != correlation.MissionId
            || !detail.HasValidQuoteAndPromise())
            throw InvalidResponse();

        if (detail.MissionStatus is null || !EligibleStatuses.Contains(detail.MissionStatus))
            return null;

        var point = await mono.GetCourierCurrentLocationAsync(
            correlation.MissionId!, cancellationToken);
        if (point is not null && !point.IsValidAt(timeProvider.GetUtcNow()))
            throw InvalidResponse();

        // Fail closed if correlation changed during the provider reads.
        var current = await correlations.FindAsync(orderId, cancellationToken);
        if (current != correlation)
            throw InvalidResponse();
        if (point is not null && !point.IsValidAt(timeProvider.GetUtcNow()))
            throw InvalidResponse();
        return new MonoActiveCourierTracking(detail.MissionStatus, point);
    }

    private static MonoLogisticsException InvalidResponse() =>
        new(System.Net.HttpStatusCode.BadGateway, "INVALID_PROVIDER_RESPONSE");
}

/// <summary>Active mission stage and fresh point, with no identity, contact, route or promise.</summary>
public sealed record MonoActiveCourierTracking(string MissionStatus, MonoCourierCurrentLocation? Location);
