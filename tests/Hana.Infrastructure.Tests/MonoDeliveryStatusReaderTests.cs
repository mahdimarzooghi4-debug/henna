using Hana.Infrastructure.External;

namespace Hana.Infrastructure.Tests;

public sealed class MonoDeliveryStatusReaderTests
{
    [Fact]
    public async Task PreparedCorrelationDoesNotCallMono()
    {
        var orderId = Guid.ParseExact("0123456789abcdef0123456789abcdef", "N");
        var correlation = Correlation(orderId, null, null, null, "PREPARED", 1);
        var store = new FakeStore(correlation);
        var mono = new FakeMonoClient(null);
        var reader = new MonoDeliveryStatusReader(store, mono);

        var result = await reader.ReadAsync(orderId);

        Assert.Equal("PREPARED", result.CorrelationState);
        Assert.Null(result.DeliveryRequestId);
        Assert.Null(result.ProviderStatus);
        Assert.Equal(0, mono.DetailReads);
    }

    [Fact]
    public async Task ReadRefreshesMonoDetailAndLinksMissionWithoutPersistingProviderPayload()
    {
        var orderId = Guid.ParseExact("0123456789abcdef0123456789abcdef", "N");
        const string requestId = "drq_0123456789abcdef0123456789abcdef";
        const string missionId = "mis_0123456789abcdef0123456789abcdef";
        var correlation = Correlation(orderId, requestId, null, new string('a', 64),
            "REQUEST_RECEIVED", 3);
        var detail = new MonoDeliveryRequestDetail(
            requestId, orderId.ToString("N"), "RECEIVED",
            DateTimeOffset.Parse("2026-10-25T12:00:00Z"),
            missionId, "PROMISED", DateTimeOffset.Parse("2026-10-25T15:00:00Z"), null,
            new MonoDeliveryPromise("prm_test_001", requestId, 1,
                DateTimeOffset.Parse("2026-10-25T15:00:00Z"), "ACCEPTED"));
        var store = new FakeStore(correlation);
        var mono = new FakeMonoClient(detail);
        var reader = new MonoDeliveryStatusReader(store, mono);

        var result = await reader.ReadAsync(orderId);

        Assert.Equal("RECEIVED", result.ProviderStatus);
        Assert.Equal("PROMISED", result.MissionStatus);
        Assert.Equal(missionId, result.MissionId);
        Assert.Equal("ACCEPTED", result.Promise!.Outcome);
        Assert.Equal(1, mono.DetailReads);
        Assert.Equal(1, store.MissionWrites);
    }

    [Fact]
    public async Task SupportInspectionDoesNotRecordMission()
    {
        var orderId = Guid.ParseExact("0123456789abcdef0123456789abcdef", "N");
        const string requestId = "drq_0123456789abcdef0123456789abcdef";
        const string missionId = "mis_0123456789abcdef0123456789abcdef";
        var correlation = Correlation(orderId, requestId, null, new string('a', 64),
            "REQUEST_RECEIVED", 3);
        var detail = new MonoDeliveryRequestDetail(
            requestId, orderId.ToString("N"), "RECEIVED",
            DateTimeOffset.Parse("2026-10-25T12:00:00Z"),
            missionId, "IN_TRANSIT", null, null, null);
        var store = new FakeStore(correlation);
        var mono = new FakeMonoClient(detail);

        var result = await new MonoDeliveryStatusReader(store, mono).InspectAsync(orderId);

        Assert.Equal("IN_TRANSIT", result.MissionStatus);
        Assert.Equal(3, result.CorrelationRevision);
        Assert.Equal(1, mono.DetailReads);
        Assert.Equal(0, store.MissionWrites);
    }

    [Fact]
    public async Task ReadRejectsDetailThatBelongsToAnotherHennaOrder()
    {
        var orderId = Guid.ParseExact("0123456789abcdef0123456789abcdef", "N");
        const string requestId = "drq_0123456789abcdef0123456789abcdef";
        var correlation = Correlation(orderId, requestId, null, new string('a', 64),
            "REQUEST_RECEIVED", 3);
        var detail = new MonoDeliveryRequestDetail(
            requestId, "another-order", "RECEIVED",
            DateTimeOffset.Parse("2026-10-25T12:00:00Z"),
            null, null, null, null, null);
        var reader = new MonoDeliveryStatusReader(
            new FakeStore(correlation), new FakeMonoClient(detail));

        var exception = await Assert.ThrowsAsync<MonoLogisticsException>(
            () => reader.ReadAsync(orderId));

        Assert.Equal("INVALID_PROVIDER_RESPONSE", exception.ProviderCode);
    }

    [Fact]
    public async Task ReadOnlyInspectionRejectsReplacedMission()
    {
        var orderId=Guid.ParseExact("0123456789abcdef0123456789abcdef","N");
        const string requestId="drq_0123456789abcdef0123456789abcdef";
        var correlation=Correlation(orderId,requestId,"mis_0123456789abcdef0123456789abcdef",new string('a',64),"MISSION_LINKED",3);
        var detail=new MonoDeliveryRequestDetail(requestId,orderId.ToString("N"),"RECEIVED",DateTimeOffset.Parse("2026-10-25T12:00:00Z"),
            "mis_1123456789abcdef0123456789abcdef","IN_TRANSIT",null,null,null);
        var store=new FakeStore(correlation);
        var reader=new MonoDeliveryStatusReader(store,new FakeMonoClient(detail));
        Assert.Equal("INVALID_PROVIDER_RESPONSE",(await Assert.ThrowsAsync<MonoLogisticsException>(()=>reader.InspectAsync(orderId))).ProviderCode);
        Assert.Equal(0,store.MissionWrites);
    }

    private static MonoDeliveryCorrelationSnapshot Correlation(
        Guid orderId, string? requestId, string? missionId, string? fingerprint,
        string state, int revision) =>
        new(orderId, MonoDeliveryCorrelationStore.CreateIdempotencyKey(orderId),
            state, requestId, missionId, fingerprint,
            DateTimeOffset.Parse("2026-10-25T12:00:00Z"),
            DateTimeOffset.Parse("2026-10-25T12:00:00Z"), revision);

    private sealed class FakeStore(MonoDeliveryCorrelationSnapshot correlation)
        : IMonoDeliveryCorrelationStore
    {
        public int MissionWrites { get; private set; }

        public Task<MonoDeliveryCorrelationSnapshot?> FindAsync(
            Guid orderId, CancellationToken cancellationToken = default) =>
            Task.FromResult<MonoDeliveryCorrelationSnapshot?>(
                orderId == correlation.OrderId ? correlation : null);

        public Task<MonoDeliveryCorrelationSnapshot> RecordMissionAsync(
            Guid orderId, MonoDeliveryRequestDetail response,
            CancellationToken cancellationToken = default)
        {
            MissionWrites++;
            return Task.FromResult(correlation with
            {
                State = MonoDeliveryCorrelationStates.MissionLinked,
                MissionId = response.MissionId,
                Revision = correlation.Revision + 1
            });
        }

        public Task<MonoDeliveryCorrelationSnapshot> PrepareAsync(
            Guid orderId, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public Task<MonoDeliveryCorrelationSnapshot> RecordRequestIntentAsync(
            Guid orderId, MonoDeliveryRequestInput request,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public Task<MonoDeliveryCorrelationSnapshot> RecordRequestReceivedAsync(
            Guid orderId, MonoDeliveryRequestCreated response,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }

    private sealed class FakeMonoClient(MonoDeliveryRequestDetail? detail) : IMonoLogisticsReadClient
    {
        public int DetailReads { get; private set; }
        public bool IsAvailable => true;

        public Task<MonoBranchList> ListBranchesAsync(CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<MonoDeliveryRequestDetail> GetDeliveryRequestAsync(
            string deliveryRequestId, CancellationToken cancellationToken)
        {
            DetailReads++;
            return detail is null
                ? throw new InvalidOperationException("Unexpected Mono read.")
                : Task.FromResult(detail);
        }

    }
}
