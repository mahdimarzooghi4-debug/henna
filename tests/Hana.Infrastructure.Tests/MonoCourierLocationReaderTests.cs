using Hana.Infrastructure.External;

namespace Hana.Infrastructure.Tests;

public sealed class MonoCourierLocationReaderTests
{
    private static readonly Guid OrderId = Guid.ParseExact("0123456789abcdef0123456789abcdef", "N");
    private const string RequestId = "drq_0123456789abcdef0123456789abcdef";
    private const string MissionId = "mis_0123456789abcdef0123456789abcdef";
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-12-11T12:00:00Z");
    private static MonoDeliveryCorrelationSnapshot Correlation() =>
        new(OrderId, MonoDeliveryCorrelationStore.CreateIdempotencyKey(OrderId),
            MonoDeliveryCorrelationStates.MissionLinked, RequestId, MissionId,
            new string('a', 64), Now, Now, 4);
    private static MonoDeliveryRequestDetail Detail(string status) =>
        new(RequestId, OrderId.ToString("N"), "RECEIVED", Now, MissionId,
            status, null, null, null);
    private static MonoCourierCurrentLocation Point(int ageSeconds = 1) =>
        new(35.7, 51.4, null, Now.AddSeconds(-ageSeconds));

    [Theory]
    [InlineData("COURIER_ASSIGNED")]
    [InlineData("ARRIVED_PICKUP")]
    [InlineData("HANDED_TO_COURIER")]
    [InlineData("PICKED_UP")]
    [InlineData("IN_TRANSIT")]
    [InlineData("ARRIVED_DROPOFF")]
    public async Task ReadsOnlyExactLinkedActiveMission(string status)
    {
        var store = new Store(Correlation());
        var client = new Client(Detail(status), Point());
        var reader = new MonoCourierLocationReader(store, client, new FixedTime());
        Assert.Equal(Point(), await reader.ReadAsync(OrderId));
        Assert.Equal(1, client.DetailReads);
        Assert.Equal(1, client.LocationReads);
        Assert.Equal(MissionId, client.RequestedMission);
        Assert.Equal(2, store.Reads);
    }

    [Theory]
    [InlineData("DELIVERED")]
    [InlineData("CANCELLED")]
    [InlineData("PROMISED")]
    [InlineData("UNKNOWN")]
    public async Task DoesNotReadLocationForIneligibleMission(string status)
    {
        var client = new Client(Detail(status), Point());
        var reader = new MonoCourierLocationReader(new Store(Correlation()), client, new FixedTime());
        Assert.Null(await reader.ReadAsync(OrderId));
        Assert.Equal(0, client.LocationReads);
    }

    [Fact]
    public async Task DoesNotReadProviderBeforeMissionLink()
    {
        var correlation = Correlation() with { State = MonoDeliveryCorrelationStates.RequestReceived, MissionId = null };
        var client = new Client(Detail("IN_TRANSIT"), Point());
        Assert.Null(await new MonoCourierLocationReader(new Store(correlation), client, new FixedTime()).ReadAsync(OrderId));
        Assert.Equal(0, client.DetailReads);
        Assert.Equal(0, client.LocationReads);
    }

    [Theory]
    [InlineData("request")]
    [InlineData("order")]
    [InlineData("mission")]
    [InlineData("missing-mission")]
    public async Task RejectsMismatchedProviderLineage(string mismatch)
    {
        var detail = Detail("IN_TRANSIT");
        detail = mismatch switch
        {
            "request" => detail with { DeliveryRequestId = "drq_ffffffffffffffffffffffffffffffff" },
            "order" => detail with { ExternalReference = Guid.Empty.ToString("N") },
            "mission" => detail with { MissionId = "mis_ffffffffffffffffffffffffffffffff" },
            _ => detail with { MissionId = null }
        };
        var client = new Client(detail, Point());
        var reader = new MonoCourierLocationReader(new Store(Correlation()), client, new FixedTime());
        await Assert.ThrowsAsync<MonoLogisticsException>(() => reader.ReadAsync(OrderId));
        Assert.Equal(0, client.LocationReads);
    }

    [Theory]
    [InlineData(60)]
    [InlineData(61)]
    [InlineData(-1)]
    public async Task RejectsExpiredOrFuturePoint(int age)
    {
        var reader = new MonoCourierLocationReader(new Store(Correlation()),
            new Client(Detail("IN_TRANSIT"), Point(age)), new FixedTime());
        await Assert.ThrowsAsync<MonoLogisticsException>(() => reader.ReadAsync(OrderId));
    }

    [Fact]
    public async Task UnavailablePointRemainsUnknown()
    {
        var reader = new MonoCourierLocationReader(new Store(Correlation()),
            new Client(Detail("IN_TRANSIT"), null), new FixedTime());
        Assert.Null(await reader.ReadAsync(OrderId));
    }

    [Fact]
    public async Task CorrelationChangeDuringReadFailsClosed()
    {
        var correlation = Correlation();
        var store = new Store(correlation) { Second = correlation with { Revision = 5 } };
        var reader = new MonoCourierLocationReader(store, new Client(Detail("IN_TRANSIT"), Point()), new FixedTime());
        await Assert.ThrowsAsync<MonoLogisticsException>(() => reader.ReadAsync(OrderId));
    }

    private sealed class FixedTime : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class Store(MonoDeliveryCorrelationSnapshot value) : IMonoDeliveryCorrelationStore
    {
        public int Reads { get; private set; }
        public MonoDeliveryCorrelationSnapshot? Second { get; init; }
        public Task<MonoDeliveryCorrelationSnapshot?> FindAsync(Guid orderId, CancellationToken cancellationToken = default)
        {
            Reads++;
            return Task.FromResult<MonoDeliveryCorrelationSnapshot?>(Reads > 1 ? Second ?? value : value);
        }
        public Task<MonoDeliveryCorrelationSnapshot> PrepareAsync(Guid orderId, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<MonoDeliveryCorrelationSnapshot> RecordRequestIntentAsync(Guid orderId, MonoDeliveryRequestInput request, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<MonoDeliveryCorrelationSnapshot> RecordRequestReceivedAsync(Guid orderId, MonoDeliveryRequestCreated response, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<MonoDeliveryCorrelationSnapshot> RecordMissionAsync(Guid orderId, MonoDeliveryRequestDetail response, CancellationToken cancellationToken = default) => throw new NotSupportedException();
    }

    private sealed class Client(MonoDeliveryRequestDetail detail, MonoCourierCurrentLocation? point) : IMonoCourierLocationReadClient
    {
        public bool IsAvailable => true;
        public int DetailReads { get; private set; }
        public int LocationReads { get; private set; }
        public string? RequestedMission { get; private set; }
        public Task<MonoBranchList> ListBranchesAsync(CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<MonoDeliveryRequestDetail> GetDeliveryRequestAsync(string deliveryRequestId, CancellationToken cancellationToken)
        {
            DetailReads++;
            Assert.Equal(RequestId, deliveryRequestId);
            return Task.FromResult(detail);
        }
        public Task<MonoCourierCurrentLocation?> GetCourierCurrentLocationAsync(string missionId, CancellationToken cancellationToken)
        {
            LocationReads++;
            RequestedMission = missionId;
            return Task.FromResult(point);
        }
    }
}
