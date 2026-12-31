using System.Net;
using System.Security.Cryptography;
using Hana.Infrastructure.External;
using Hana.Infrastructure.Commerce;
using Hana.Application.Time;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Mono.Api.Security;
using Npgsql;
using Xunit;

namespace Henna.Mono.Contract.Tests;

public sealed class MonoReadContractTests
{
    private const string BaseUrl = "https://mono-fixture.invalid";
    private const string FixtureDb = "Host=127.0.0.1;Port=55432;Database=mono_contract";
    private const string Owner = "cus_00000000000000000000000000000001";
    private const string Other = "cus_00000000000000000000000000000002";
    private const string OwnerBranch = "br_00000000000000000000000000000001";
    private const string OtherBranch = "br_00000000000000000000000000000002";
    private const string KeyIdDigits = "0123456789abcdef";

    [Fact]
    public async Task Pinned_Mono_checks_synthetic_intake_order_scope_and_decimal_quote_boundaries()
    {
        var checkout = Environment.GetEnvironmentVariable("MONO_ACCEPTANCE_CHECKOUT")
            ?? throw new InvalidOperationException("Run the isolated CI fixture.");
        var cases = new (string RequestId, decimal Meters, bool Eligible, int? Km)[]
        {
            ("drq_00000000000000000000000000000001", 4999.99999999999999m, true, 4),
            ("drq_00000000000000000000000000000002", 5000m, false, null),
            ("drq_00000000000000000000000000000003", 5000.001m, false, null)
        };
        await using var setup = NpgsqlDataSource.Create(FixtureDb +
            ";Username=mono_setup_fixture;Password=fixture_setup_only");
        await SeedAsync(setup, checkout, cases);
        await using var readDb = NpgsqlDataSource.Create(FixtureDb +
            ";Username=mono_read_fixture;Password=fixture_read_only");
        await using (var readConnection = await readDb.OpenConnectionAsync())
        await using (var guard = new NpgsqlCommand(
            "SELECT current_setting('transaction_read_only') = 'on' AND NOT has_table_privilege('delivery_requests', 'INSERT,UPDATE,DELETE')",
            readConnection))
            Assert.True(Assert.IsType<bool>(await guard.ExecuteScalarAsync()));

        var key = "mono_live_" + KeyIdDigits + "_" + RandomNumberGenerator.GetHexString(64).ToLowerInvariant();
        await using var owner = Factory(readDb, key, Owner, ["branches.read", "delivery-requests.read"]);
        await using var other = Factory(readDb, key, Other, ["branches.read", "delivery-requests.read"]);
        await using var branchOnly = Factory(readDb, key, Owner, ["branches.read"]);
        using var ownerHttp = new HttpClient(new ReadOnlyHandler(owner.Server.CreateHandler(), key));
        using var otherHttp = new HttpClient(new ReadOnlyHandler(other.Server.CreateHandler(), key));
        using var branchOnlyHttp = new HttpClient(new ReadOnlyHandler(branchOnly.Server.CreateHandler(), key));
        IMonoLogisticsReadClient ownerClient = Client(ownerHttp, key);
        IMonoLogisticsReadClient otherClient = Client(otherHttp, key);
        IMonoLogisticsReadClient branchOnlyClient = Client(branchOnlyHttp, key);

        var activeBranch = Assert.Single((await ownerClient.ListBranchesAsync(default)).Branches);
        Assert.Equal(OwnerBranch, activeBranch.BranchId);
        Assert.Equal(OtherBranch, Assert.Single((await otherClient.ListBranchesAsync(default)).Branches).BranchId);
        foreach (var (requestId, meters, eligible, km) in cases)
        {
            var detail = await ownerClient.GetDeliveryRequestAsync(requestId, default);
            Assert.Equal(requestId, detail.DeliveryRequestId);
            Assert.Equal("RECEIVED", detail.Status);
            var quote = Assert.IsType<MonoDeliveryQuote>(detail.Quote);
            Assert.Equal(meters, quote.DistanceMeters);
            Assert.Equal(eligible, quote.HanaDistanceEligible);
            Assert.Equal(km, quote.HanaDisplayWholeKilometers);
            Assert.Equal(35000L, quote.FareToman);

            // Exercise the production Henna reconciliation service, not just transport.
            // Provider details come from the pinned Mono API and disposable PostgreSQL.
            var orderId = Guid.ParseExact(requestId[4..], "N");
            var status = await new MonoDeliveryStatusReader(
                new FixedCorrelation(Correlation(orderId, requestId)), ownerClient)
                .ReadAsync(orderId);
            Assert.Equal(orderId, status.OrderId);
            Assert.Equal(requestId, status.DeliveryRequestId);
            Assert.Equal(MonoDeliveryCorrelationStates.RequestReceived, status.CorrelationState);
            Assert.Equal("RECEIVED", status.ProviderStatus);
            Assert.Null(status.MissionId);
            Assert.Null(status.MissionStatus);
            Assert.Null(status.Promise);
            Assert.Equal(3, status.CorrelationRevision);
            var reconciledQuote = Assert.IsType<MonoDeliveryQuote>(status.Quote);
            Assert.Equal(meters, reconciledQuote.DistanceMeters);
            Assert.Equal(eligible, reconciledQuote.HanaDistanceEligible);
            Assert.Equal(km, reconciledQuote.HanaDisplayWholeKilometers);
        }

        // Even a valid same-tenant Mono request cannot expose an unrelated order's quote.
        var unrelatedOrderId = Guid.ParseExact("11111111111111111111111111111111", "N");
        var mismatchedStatus = new MonoDeliveryStatusReader(
            new FixedCorrelation(Correlation(unrelatedOrderId, cases[0].RequestId)), ownerClient);
        var mismatch = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            mismatchedStatus.ReadAsync(unrelatedOrderId));
        Assert.Equal(HttpStatusCode.BadGateway, mismatch.StatusCode);
        Assert.Equal("INVALID_PROVIDER_RESPONSE", mismatch.ProviderCode);

        var foreign = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            otherClient.GetDeliveryRequestAsync(cases[0].RequestId, default));
        var absent = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            ownerClient.GetDeliveryRequestAsync("drq_ffffffffffffffffffffffffffffffff", default));
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, absent.StatusCode);
        Assert.Equal("DELIVERY_REQUEST_NOT_FOUND", foreign.ProviderCode);
        Assert.Equal(foreign.ProviderCode, absent.ProviderCode);
        var wrongScope = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            branchOnlyClient.GetDeliveryRequestAsync(cases[0].RequestId, default));
        Assert.Equal(HttpStatusCode.Forbidden, wrongScope.StatusCode);

        await QualifySyntheticIntakeAsync(setup, readDb, key, activeBranch);
    }

    private static async Task QualifySyntheticIntakeAsync(
        NpgsqlDataSource setup, NpgsqlDataSource readDb, string fixtureKey, MonoBranchSummary activeBranch)
    {
        await using var intakeDb = NpgsqlDataSource.Create(FixtureDb +
            ";Username=mono_intake_fixture;Password=fixture_intake_only");
        await using (var connection = await intakeDb.OpenConnectionAsync())
        await using (var guard = new NpgsqlCommand("""
            SELECT has_table_privilege('delivery_requests', 'INSERT')
                AND NOT has_table_privilege('delivery_requests', 'UPDATE,DELETE,TRUNCATE')
                AND NOT has_table_privilege('delivery_quote_versions', 'INSERT,UPDATE,DELETE')
                AND NOT has_table_privilege('missions', 'INSERT,UPDATE,DELETE')
            """, connection))
            Assert.True(Assert.IsType<bool>(await guard.ExecuteScalarAsync()));

        await using var intake = Factory(intakeDb, fixtureKey, Owner,
            ["delivery-requests.write", "delivery-requests.read"]);
        await using var onlyRead = Factory(readDb, fixtureKey, Owner, ["delivery-requests.read"]);
        await using var onlyWrite = Factory(intakeDb, fixtureKey, Owner, ["delivery-requests.write"]);
        await using var otherRead = Factory(readDb, fixtureKey, Other, ["delivery-requests.read"]);
        using var intakeHandler = new IntakeFixtureHandler(intake.Server.CreateHandler(), fixtureKey);
        using var readHandler = new IntakeFixtureHandler(onlyRead.Server.CreateHandler(), fixtureKey);
        using var writeHandler = new IntakeFixtureHandler(onlyWrite.Server.CreateHandler(), fixtureKey);
        using var otherHandler = new IntakeFixtureHandler(otherRead.Server.CreateHandler(), fixtureKey);
        using var intakeHttp = new HttpClient(intakeHandler, disposeHandler: false);
        using var readHttp = new HttpClient(readHandler, disposeHandler: false);
        using var writeHttp = new HttpClient(writeHandler, disposeHandler: false);
        using var otherHttp = new HttpClient(otherHandler, disposeHandler: false);
        var client = Client(intakeHttp, fixtureKey);
        var orderId = Guid.ParseExact("22222222222222222222222222222222", "N");
        var buyer = Guid.ParseExact("44444444444444444444444444444444", "N");
        var seller = Guid.ParseExact("55555555555555555555555555555555", "N");
        var product = Guid.ParseExact("66666666666666666666666666666666", "N");
        var at = DateTimeOffset.Parse("2026-12-18T00:00:00Z");
        var order = new Order(orderId, buyer, seller, "PERSONAL", "DELIVERY",
            new BuyerAddress(Guid.NewGuid(), buyer, Guid.NewGuid(), "Synthetic dropoff fixture", 0m, 0m),
            [new OrderItem(Guid.NewGuid(), Guid.NewGuid(), product, 2, 1000, 1000, 0, 0)],
            2000, 2000, 0, null, "PAID", "NONE", 1, at, null, null);
        // Henna's commerce tables are in a different disposable database. Mono's
        // API role never receives grants to the Henna schema or calls it directly.
        await using (var setupConnection = await setup.OpenConnectionAsync())
        await using (var create = new NpgsqlCommand("CREATE DATABASE henna_contract", setupConnection))
            await create.ExecuteNonQueryAsync();

        await using (var seedHenna = HennaContext())
        {
            await seedHenna.Database.MigrateAsync();
            seedHenna.Documents.Add(new CommerceDocument
            {
                Id = order.Id, OwnerId = order.BuyerId, Kind = "ORDER",
                Revision = order.Version, Body = JsonSerializer.Serialize(order),
            });
            seedHenna.MonoSellerBranchMappings.Add(new MonoSellerBranchMapping
            {
                SellerId = order.SellerId, MonoBranchId = activeBranch.BranchId,
                Revision = 1, UpdatedByAccountId = Guid.NewGuid(), UpdatedAtUtc = at,
            });
            await seedHenna.SaveChangesAsync();
        }
        await using var henna = HennaContext();
        order = JsonSerializer.Deserialize<Order>(await henna.Documents.AsNoTracking()
            .Where(item => item.Id == orderId && item.Kind == "ORDER")
            .Select(item => item.Body).SingleAsync())!;
        var profile = new MonoSellerProductPackagingProfile(Guid.NewGuid(),
            seller, product, "BAG_BASED", 1, "S", null, null, null, null, null, null, null, 1, at);
        var pickup = MonoOrderShipmentComposer.Compose(order with { FulfillmentMode = "PICKUP" }, [profile]);
        Assert.Contains("ORDER_NOT_DELIVERABLE", pickup.BlockingReasons);
        var cancelled = MonoOrderShipmentComposer.Compose(order with { State = "CANCELLED" }, [profile]);
        Assert.Contains("ORDER_NOT_DELIVERABLE", cancelled.BlockingReasons);
        var otherSeller = MonoOrderShipmentComposer.Compose(order, [profile with { SellerId = buyer }]);
        Assert.Contains("PACKAGING_PROFILE_MISSING", otherSeller.BlockingReasons);

        var shipment = MonoOrderShipmentComposer.Compose(order, [profile]);
        Assert.True(shipment.Ready);
        var wrongBranch = MonoDeliveryRequestComposer.Compose(order, OtherBranch, activeBranch, shipment);
        Assert.Contains("MONO_BRANCH_MAPPING_MISMATCH", wrongBranch.BlockingReasons);
        Assert.Null(wrongBranch.Request);
        var foreignAddress = MonoDeliveryRequestComposer.Compose(
            order with { Address = order.Address with { BuyerId = seller } }, OwnerBranch, activeBranch, shipment);
        Assert.Contains("DROPOFF_LOCATION_REQUIRED", foreignAddress.BlockingReasons);
        Assert.Null(foreignAddress.Request);
        var input = MonoDeliveryRequestComposer.Compose(order, OwnerBranch, activeBranch, shipment);
        Assert.True(input.Ready);
        var request = Assert.IsType<MonoDeliveryRequestInput>(input.Request);
        Assert.Equal(order.Id.ToString("N"), request.ExternalReference);
        Assert.Equal(activeBranch.BranchId, request.BranchId);
        Assert.Equal("Synthetic pickup fixture", request.Pickup.AddressText);
        Assert.Null(request.Pickup.Latitude);
        Assert.Equal("Synthetic dropoff fixture", request.Dropoff.AddressText);
        Assert.Equal(2, request.Shipment.BagCount);
        Assert.Null(request.Pickup.ContactPhone);
        Assert.Null(request.Dropoff.RecipientPhone);
        Assert.Null(request.Dropoff.RecipientName);

        var store = new MonoDeliveryCorrelationStore(henna, new FixtureClock(at));
        var prepared = await store.PrepareAsync(orderId);
        Assert.Equal(MonoDeliveryCorrelationStates.Prepared, prepared.State);
        Assert.Null(prepared.DeliveryRequestId);
        var changedDestination = request with { Dropoff = request.Dropoff with
            { AddressText = "another synthetic destination" } };
        var rejectedDestination = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(() =>
            store.RecordRequestIntentAsync(orderId, changedDestination));
        Assert.Equal("ORDER_DROPOFF_MISMATCH", rejectedDestination.Code);
        Assert.Equal(prepared, await store.FindAsync(orderId));
        var intent = await store.RecordRequestIntentAsync(orderId, request);
        var stableKey = intent.IdempotencyKey;
        Assert.Equal(MonoDeliveryCorrelationStore.CreateIdempotencyKey(orderId), stableKey);
        Assert.Equal(2, intent.Revision);
        Assert.NotNull(intent.RequestFingerprint);
        Assert.Equal(intent, await store.RecordRequestIntentAsync(orderId, request));
        var edited = await Assert.ThrowsAsync<MonoDeliveryCorrelationException>(() =>
            store.RecordRequestIntentAsync(orderId, request with
            { Shipment = request.Shipment with { BagCount = 3 } }));
        Assert.Equal("REQUEST_PAYLOAD_CONFLICT", edited.Code);
        Assert.Null(intent.DeliveryRequestId);

        var deniedWrite = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            Client(readHttp, fixtureKey).CreateDeliveryRequestAsync(request, stableKey, default));
        Assert.Equal(HttpStatusCode.Forbidden, deniedWrite.StatusCode);
        var deniedBranch = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            client.CreateDeliveryRequestAsync(request with { BranchId = OtherBranch }, stableKey, default));
        Assert.Equal(HttpStatusCode.NotFound, deniedBranch.StatusCode);
        Assert.Equal("BRANCH_NOT_FOUND", deniedBranch.ProviderCode);

        var receipt = await client.CreateDeliveryRequestAsync(request, stableKey, default);
        Assert.Matches("^drq_[0-9a-f]{32}$", receipt.DeliveryRequestId);
        Assert.Equal("RECEIVED", receipt.Status);
        Assert.Equal("CoordinatesPending", receipt.RouteLocationCoordinatesStatus);
        Assert.Equal($"loc_{receipt.DeliveryRequestId[4..]}_pickup", receipt.PickupLocationId);
        Assert.Equal($"loc_{receipt.DeliveryRequestId[4..]}_dropoff", receipt.DropoffLocationId);
        var replay = await client.CreateDeliveryRequestAsync(request, stableKey, default);
        Assert.Equal(receipt, replay);
        var conflict = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            client.CreateDeliveryRequestAsync(request with
            { Shipment = request.Shipment with { BagCount = 3 } }, stableKey, default));
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        Assert.Equal("IDEMPOTENCY_CONFLICT", conflict.ProviderCode);

        intakeHandler.AllowedReadId = writeHandler.AllowedReadId =
            otherHandler.AllowedReadId = receipt.DeliveryRequestId;
        var deniedRead = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            Client(writeHttp, fixtureKey).GetDeliveryRequestAsync(receipt.DeliveryRequestId, default));
        Assert.Equal(HttpStatusCode.Forbidden, deniedRead.StatusCode);
        var foreignRead = await Assert.ThrowsAsync<MonoLogisticsException>(() =>
            Client(otherHttp, fixtureKey).GetDeliveryRequestAsync(receipt.DeliveryRequestId, default));
        Assert.Equal(HttpStatusCode.NotFound, foreignRead.StatusCode);
        Assert.Equal("DELIVERY_REQUEST_NOT_FOUND", foreignRead.ProviderCode);

        var linked = await store.RecordRequestReceivedAsync(orderId, receipt);
        Assert.Equal(MonoDeliveryCorrelationStates.RequestReceived, linked.State);
        Assert.Equal(3, linked.Revision);
        Assert.Equal(linked, await store.RecordRequestReceivedAsync(orderId, replay));

        await using var restartedHenna = HennaContext();
        var restartedStore = new MonoDeliveryCorrelationStore(restartedHenna, new FixtureClock(at));
        Assert.Equal(linked, await restartedStore.FindAsync(orderId));
        var status = await new MonoDeliveryStatusReader(restartedStore, client)
            .InspectAsync(orderId);
        Assert.Equal(linked.Revision, status.CorrelationRevision);
        Assert.Equal(linked, await restartedStore.FindAsync(orderId));
        Assert.Equal(orderId, status.OrderId);
        Assert.Equal(receipt.DeliveryRequestId, status.DeliveryRequestId);
        Assert.Equal("RECEIVED", status.ProviderStatus);
        Assert.Null(status.Quote);
        Assert.Null(status.Promise);
        Assert.Null(status.MissionId);
        Assert.Null(status.MissionStatus);
        Assert.Null(status.CommittedDeliveryAt);

        await using var verify = await setup.OpenConnectionAsync();
        await using var count = new NpgsqlCommand("""
            SELECT COUNT(*) FROM delivery_requests
            WHERE external_reference = @reference OR idempotency_key = @key
            """, verify);
        count.Parameters.AddWithValue("reference", orderId.ToString("N"));
        count.Parameters.AddWithValue("key", stableKey);
        Assert.Equal(1L, Assert.IsType<long>(await count.ExecuteScalarAsync()));
    }

    private static HanaCommerceDbContext HennaContext() => new(
        new DbContextOptionsBuilder<HanaCommerceDbContext>().UseNpgsql(
            "Host=127.0.0.1;Port=55432;Database=henna_contract;Username=mono_setup_fixture;Password=fixture_setup_only",
            postgres => postgres.MigrationsHistoryTable("__EFMigrationsHistory", "commerce")).Options);

    private sealed class FixtureClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; } = now;
    }

    private sealed class IntakeFixtureHandler(HttpMessageHandler local, string key) : DelegatingHandler(local)
    {
        public string? AllowedReadId { get; set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var uri = request.RequestUri!;
            Assert.Equal(BaseUrl, uri.GetLeftPart(UriPartial.Authority));
            Assert.Empty(uri.Query);
            Assert.Equal(key, Assert.Single(request.Headers.GetValues("X-Mono-API-Key")));
            if (request.Method == HttpMethod.Post)
                Assert.Equal("/v1/delivery-requests", uri.AbsolutePath);
            else
            {
                Assert.Equal(HttpMethod.Get, request.Method);
                Assert.NotNull(AllowedReadId);
                Assert.Equal("/v1/delivery-requests/" + AllowedReadId, uri.AbsolutePath);
            }
            return base.SendAsync(request, ct);
        }
    }

    private static MonoDeliveryCorrelationSnapshot Correlation(Guid orderId, string requestId) =>
        new(orderId, MonoDeliveryCorrelationStore.CreateIdempotencyKey(orderId),
            MonoDeliveryCorrelationStates.RequestReceived, requestId, null, new string('a', 64),
            DateTimeOffset.UnixEpoch, DateTimeOffset.UnixEpoch, 3);

    private sealed class FixedCorrelation(MonoDeliveryCorrelationSnapshot correlation)
        : IMonoDeliveryCorrelationStore
    {
        public Task<MonoDeliveryCorrelationSnapshot?> FindAsync(
            Guid orderId, CancellationToken cancellationToken = default) =>
            Task.FromResult<MonoDeliveryCorrelationSnapshot?>(
                correlation.OrderId == orderId ? correlation : null);

        public Task<MonoDeliveryCorrelationSnapshot> PrepareAsync(Guid orderId,
            CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("The read fixture forbids local preparation.");

        public Task<MonoDeliveryCorrelationSnapshot> RecordRequestIntentAsync(
            Guid orderId, MonoDeliveryRequestInput request, CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("The read fixture forbids local intent writes.");

        public Task<MonoDeliveryCorrelationSnapshot> RecordRequestReceivedAsync(
            Guid orderId, MonoDeliveryRequestCreated response, CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("The read fixture forbids local received writes.");

        public Task<MonoDeliveryCorrelationSnapshot> RecordMissionAsync(
            Guid orderId, MonoDeliveryRequestDetail response, CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("The read fixture forbids local mission writes.");
    }

    private static MonoLogisticsClient Client(HttpClient http, string key) =>
        new(http, Options.Create(new MonoLogisticsOptions { Enabled = true, BaseUrl = BaseUrl, ApiKey = key }));

    private static WebApplicationFactory<Program> Factory(NpgsqlDataSource db, string key,
        string tenant, IReadOnlyList<string> scopes) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<NpgsqlDataSource>();
                services.AddSingleton(db);
                services.RemoveAll<IApiKeyCredentialStore>();
                services.AddSingleton<IApiKeyCredentialStore>(new CredentialStore(
                    new ApiKeyCredential("key_" + KeyIdDigits, tenant,
                        ApiKeyCredentialVerifier.ComputeHash(key), DateTimeOffset.UtcNow.AddMinutes(10),
                        null, true, scopes)));
                // Don't start Mono background effects; keep ASP.NET's host service.
                foreach (var worker in services.Where(d => d.ServiceType == typeof(IHostedService) &&
                    d.ImplementationType?.Assembly == typeof(Program).Assembly).ToArray())
                    services.Remove(worker);
            }));

    private sealed class CredentialStore(ApiKeyCredential credential) : IApiKeyCredentialStore
    {
        public Task<ApiKeyCredential?> FindAsync(string keyId, CancellationToken cancellationToken) =>
            Task.FromResult<ApiKeyCredential?>(keyId == credential.KeyId ? credential : null);
    }

    private sealed class ReadOnlyHandler(HttpMessageHandler local, string key) : DelegatingHandler(local)
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var uri = request.RequestUri!;
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal(BaseUrl, uri.GetLeftPart(UriPartial.Authority));
            Assert.Empty(uri.Query);
            Assert.Matches("^/v1/(branches|delivery-requests/drq_[0-9a-f]{32})$", uri.AbsolutePath);
            Assert.Equal(key, Assert.Single(request.Headers.GetValues("X-Mono-API-Key")));
            return base.SendAsync(request, ct);
        }
    }

    private static async Task SeedAsync(NpgsqlDataSource db, string checkout,
        (string RequestId, decimal Meters, bool Eligible, int? Km)[] cases)
    {
        await using var conn = await db.OpenConnectionAsync();
        // These are the same pinned migration inputs used by Mono's own status-route test.
        foreach (var file in new[] { "001_customer_branch.sql", "002_customer_api_keys.sql",
            "003_delivery_request_intake.sql", "004_delivery_request_list_index.sql",
            "005_customer_service_configurations.sql", "018_promise_commit.sql",
            "019_delivery_quote_versions.sql", "020_delivery_quote_issuance_idempotency.sql",
            "021_mission_confirmation.sql" })
        {
            var sql = await File.ReadAllTextAsync(Path.Combine(checkout, "db", "migrations", file));
            await using var migration = new NpgsqlCommand(sql, conn);
            await migration.ExecuteNonQueryAsync();
        }
        await using (var customers = new NpgsqlCommand("""
            INSERT INTO customers(customer_id, legal_name, status, created_at)
            VALUES (@owner, 'Synthetic Henna', 'ACTIVE', now()), (@other, 'Other fixture', 'ACTIVE', now());
            INSERT INTO branches(branch_id, customer_id, name, status, address)
            VALUES (@owner_branch, @owner, 'Henna branch fixture', 'ACTIVE', 'Synthetic pickup fixture'),
                   (@other_branch, @other, 'Other branch fixture', 'ACTIVE', NULL);
            """, conn))
        {
            customers.Parameters.AddWithValue("owner", Owner);
            customers.Parameters.AddWithValue("other", Other);
            customers.Parameters.AddWithValue("owner_branch", OwnerBranch);
            customers.Parameters.AddWithValue("other_branch", OtherBranch);
            await customers.ExecuteNonQueryAsync();
        }
        foreach (var (id, meters, _, _) in cases)
        {
            await using var fixture = new NpgsqlCommand("""
                INSERT INTO delivery_requests(delivery_request_id, customer_id, branch_id, external_reference,
                  idempotency_key, request_hash, request_payload, status)
                VALUES (@id, @owner, @branch, @external_reference, 'fixture key ' || @id,
                  repeat('0',64), '{}'::jsonb, 'RECEIVED');
                INSERT INTO delivery_quote_versions(customer_id, delivery_request_id, quote_id, version,
                  issued_at, expires_at, snapshot_hash, snapshot, created_at)
                VALUES (@owner, @id, 'fixture quote ' || @id, 1, now(), now()+interval '10 minutes',
                  repeat('0',64), jsonb_build_object('fare', jsonb_build_object('distance_meters', @meters,
                  'fare_toman', 35000, 'buyer_share_toman', 10000, 'seller_share_toman', 25000)), now());
                """, conn);
            fixture.Parameters.AddWithValue("id", id);
            fixture.Parameters.AddWithValue("external_reference", id[4..]);
            fixture.Parameters.AddWithValue("owner", Owner);
            fixture.Parameters.AddWithValue("branch", OwnerBranch);
            fixture.Parameters.AddWithValue("meters", meters);
            await fixture.ExecuteNonQueryAsync();
        }
        await using var role = new NpgsqlCommand("""
            CREATE ROLE mono_read_fixture LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
              PASSWORD 'fixture_read_only';
            GRANT USAGE ON SCHEMA public TO mono_read_fixture;
            GRANT SELECT ON ALL TABLES IN SCHEMA public TO mono_read_fixture;
            ALTER ROLE mono_read_fixture SET default_transaction_read_only = on;
            CREATE ROLE mono_intake_fixture LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
              PASSWORD 'fixture_intake_only';
            GRANT USAGE ON SCHEMA public TO mono_intake_fixture;
            GRANT SELECT ON ALL TABLES IN SCHEMA public TO mono_intake_fixture;
            GRANT INSERT ON delivery_requests TO mono_intake_fixture;
            """, conn);
        await role.ExecuteNonQueryAsync();
    }
}
