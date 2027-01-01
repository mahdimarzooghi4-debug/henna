namespace Hana.Infrastructure.External;

public sealed record MonoDeliveryStatusRead(
    Guid OrderId,
    string CorrelationState,
    string? DeliveryRequestId,
    string? ProviderStatus,
    string? MissionId,
    string? MissionStatus,
    DateTimeOffset? CommittedDeliveryAt,
    MonoDeliveryQuote? Quote,
    MonoDeliveryPromise? Promise,
    DateTimeOffset CorrelationUpdatedAtUtc,
    int CorrelationRevision);

/// <summary>
/// Read-only reconciliation for an administrator. Provider request payloads and
/// personal/location data are not persisted or returned.
/// </summary>
public sealed class MonoDeliveryStatusReader(
    IMonoDeliveryCorrelationStore correlations,
    IMonoLogisticsReadClient mono)
{
    public Task<MonoDeliveryStatusRead> ReadAsync(
        Guid orderId, CancellationToken cancellationToken = default) =>
        ReadCoreAsync(orderId, true, cancellationToken);

    public Task<MonoDeliveryStatusRead> InspectAsync(
        Guid orderId, CancellationToken cancellationToken = default) =>
        ReadCoreAsync(orderId, false, cancellationToken);

    private async Task<MonoDeliveryStatusRead> ReadCoreAsync(
        Guid orderId, bool recordMission, CancellationToken cancellationToken)
    {
        if (orderId == Guid.Empty)
            throw new ArgumentException("Order id is required.", nameof(orderId));

        var correlation = await correlations.FindAsync(orderId, cancellationToken)
            ?? throw new MonoDeliveryCorrelationException("CORRELATION_NOT_FOUND");

        if (correlation.OrderId != orderId)
            throw new MonoDeliveryCorrelationException("CORRELATION_ORDER_MISMATCH");
        if (correlation.DeliveryRequestId is null)
            return ToRead(correlation, null);
        if (correlation.RequestFingerprint is null)
            throw new MonoDeliveryCorrelationException("REQUEST_INTENT_NOT_RECORDED");

        var detail = await mono.GetDeliveryRequestAsync(
            correlation.DeliveryRequestId, cancellationToken);
        if (detail.DeliveryRequestId != correlation.DeliveryRequestId
            || detail.ExternalReference != correlation.ProviderReference
            || (correlation.MissionId is not null && detail.MissionId != correlation.MissionId)
            || !detail.HasValidQuoteAndPromise())
            throw new MonoLogisticsException(
                System.Net.HttpStatusCode.BadGateway, "INVALID_PROVIDER_RESPONSE");

        if (recordMission && detail.MissionId is not null)
            correlation = await correlations.RecordMissionAsync(
                orderId, detail, cancellationToken);

        return ToRead(correlation, detail);
    }

    private static MonoDeliveryStatusRead ToRead(
        MonoDeliveryCorrelationSnapshot correlation,
        MonoDeliveryRequestDetail? detail) =>
        new(correlation.OrderId, correlation.State, correlation.DeliveryRequestId,
            detail?.Status, correlation.MissionId ?? detail?.MissionId,
            detail?.MissionStatus, detail?.CommittedDeliveryAt,
            detail?.Quote, detail?.Promise,
            correlation.UpdatedAtUtc, correlation.Revision);
}
