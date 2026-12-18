using System.Net;
using System.Security.Cryptography;
using Hana.Infrastructure.External;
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
    public async Task Pinned_Mono_reads_scope_branches_and_preserve_decimal_quote_boundaries()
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

        Assert.Equal(OwnerBranch, Assert.Single((await ownerClient.ListBranchesAsync(default)).Branches).BranchId);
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
            INSERT INTO branches(branch_id, customer_id, name, status)
            VALUES (@owner_branch, @owner, 'Henna branch fixture', 'ACTIVE'),
                   (@other_branch, @other, 'Other branch fixture', 'ACTIVE');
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
            """, conn);
        await role.ExecuteNonQueryAsync();
    }
}
