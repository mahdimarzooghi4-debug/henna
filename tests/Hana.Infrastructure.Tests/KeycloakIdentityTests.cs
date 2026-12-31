using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Security.Cryptography;
using System.Globalization;
using Hana.Infrastructure.Identity;
using Hana.Infrastructure.Seller;
using Hana.Infrastructure.Commerce;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;

namespace Hana.Infrastructure.Tests;

public sealed class KeycloakIdentityTests
{
    [Fact]
    public void IntrospectionTrustsOnlyExactIssuerClientAudienceSubjectAndExpiry()
    {
        var issuer = "https://id.example.invalid/realms/henna";
        var id = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;
        var body = new Dictionary<string, object?>
        {
            ["active"] = true, ["iss"] = issuer, ["azp"] = "hana-web", ["sub"] = Guid.NewGuid().ToString(),
            ["hana_account_id"] = id.ToString("D"), ["aud"] = new[]{"hana-api","hana-introspection"},
            ["exp"] = now.AddMinutes(5).ToUnixTimeSeconds(),
            ["realm_access"] = new { roles = new[] { "hana-customer", "hana-admin" } }
        };
        KeycloakIdentityProof? Validate() => KeycloakIdentityClient.ValidateProof(
            JsonSerializer.SerializeToElement(body), issuer, "hana-web", id, now);
        Assert.NotNull(Validate());
        foreach (var invalid in new (string key, object? value)[]
        {
            ("active", false), ("iss", "https://id.example.invalid/realms/other"),
            ("azp", "hana-buyer"), ("aud", new[]{"account"}), ("aud", new[]{"hana-api"}), ("sub", ""),
            ("hana_account_id", Guid.NewGuid().ToString()), ("exp", now.ToUnixTimeSeconds()),
            ("exp", now.AddHours(25).ToUnixTimeSeconds()), ("realm_access", new { roles = new[]{"ADMIN"} })
        })
        {
            var original = body[invalid.key];
            body[invalid.key] = invalid.value;
            Assert.Null(Validate());
            body[invalid.key] = original;
        }
    }

    [Fact]
    public void EncryptedTokenCannotBeMovedOrTampered()
    {
        var options = new KeycloakIdentityOptions { TokenEncryptionKeyBase64 = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)) };
        var vault = new KeycloakTokenProtector(options);
        var session = Guid.NewGuid(); var account = Guid.NewGuid();
        const string value = "synthetic-token-not-a-real-credential";
        var encrypted = vault.Protect(session, account, "hana-buyer", value);
        Assert.Equal(value, vault.Unprotect(session, account, "hana-buyer", encrypted));
        Assert.Null(vault.Unprotect(Guid.NewGuid(), account, "hana-buyer", encrypted));
        Assert.Null(vault.Unprotect(session, Guid.NewGuid(), "hana-buyer", encrypted));
        Assert.Null(vault.Unprotect(session, account, "hana-seller", encrypted));
        encrypted[^1] ^= 1;
        Assert.Null(vault.Unprotect(session, account, "hana-buyer", encrypted));
    }

    [Fact]
    public async Task RealKeycloakOneOtpProjectsAndRevokesOnlyCurrentRoles()
    {
        if (Environment.GetEnvironmentVariable("HANA_CI_REAL_KEYCLOAK") != "1") return;
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__IdentityDb")!;
        var commerceConnection = Environment.GetEnvironmentVariable("ConnectionStrings__CommerceDb")!;
        Assert.False(string.IsNullOrWhiteSpace(connection));
        Assert.False(string.IsNullOrWhiteSpace(commerceConnection));
        var sms = new IsolatedSms();
        var providerLog = new SafeProviderLogger();
        var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IOtpSmsSender>();
                services.AddSingleton<IOtpSmsSender>(sms);
                services.AddSingleton<ILogger<KeycloakIdentityClient>>(providerLog);
            });
        });
        using (factory)
        {
            using var client = factory.CreateClient();
            // .NET's delegated WebApplicationFactory may bind Kestrel to a different port.
            // This loopback-only bridge forwards bytes and the private header unchanged
            // into the actual production API endpoint on the real test host.
            using var callbackClient = factory.CreateClient();
            await using var callbackBridge = new LoopbackCallbackBridge(callbackClient);
            using var loopback = new HttpClient();
            Assert.Equal(HttpStatusCode.Unauthorized, (await loopback.PostAsJsonAsync("http://127.0.0.1:5089/api/internal/keycloak/otp-proof",new { accountId=Guid.NewGuid(), proof="synthetic" })).StatusCode);
            var identityOptions = new DbContextOptionsBuilder<HanaIdentityDbContext>()
                .UseNpgsql(connection).Options;
            var sellerOptions = new DbContextOptionsBuilder<HanaSellerDbContext>()
                .UseNpgsql(connection).Options;
            var commerceOptions = new DbContextOptionsBuilder<HanaCommerceDbContext>()
                .UseNpgsql(commerceConnection).Options;
            string phone = "09" + RandomNumberGenerator.GetInt32(1_000_000_000)
                .ToString("D9", CultureInfo.InvariantCulture);
            var first = await client.PostAsJsonAsync("/api/v1/auth/otp/request", new { phone });
            Assert.Equal(HttpStatusCode.Accepted, first.StatusCode);
            var challenge = (await first.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("challengeId").GetGuid();
            Assert.NotNull(sms.Code);
            var signIn = await client.PostAsJsonAsync("/api/v1/auth/otp/verify", new {
                phone, challengeId = challenge, code = sms.Code, application = "buyer"
            });
            if (signIn.StatusCode != HttpStatusCode.OK)
            {
                await using var diagnose = new HanaIdentityDbContext(
                    new DbContextOptionsBuilder<HanaIdentityDbContext>().UseNpgsql(connection).Options);
                var state = await diagnose.Accounts.Where(a=>a.NormalizedPhone==phone)
                    .Join(diagnose.AuthSessions,a=>a.Id,s=>s.AccountId,(a,s)=>new { s.AuthSource, Consumed=s.RevokedAtUtc!=null })
                    .ToListAsync();
                Assert.Fail("OTP exchange did not return 200. Proof states: " + JsonSerializer.Serialize(state) + "; Provider: " + string.Join("; ", providerLog.Messages));
            }
            var body = await signIn.Content.ReadFromJsonAsync<JsonElement>();
            Guid accountId = body.GetProperty("accountId").GetGuid();
            string token = body.GetProperty("accessToken").GetString()!;
            Assert.True(SessionTokenCodec.TryComputeDigest(token, out var digest));
            Assert.DoesNotContain("eyJ", token);
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/auth/session")).StatusCode);

            await using var identity = new HanaIdentityDbContext(identityOptions);
            await using var seller = new HanaSellerDbContext(sellerOptions);
            await using var commerce = new HanaCommerceDbContext(commerceOptions);
            var binding = await identity.KeycloakSubjects.SingleAsync(x => x.AccountId == accountId);
            var stored = await identity.AuthSessions.AsNoTracking().SingleAsync(x => x.TokenDigest == digest);
            Assert.Equal("KEYCLOAK", stored.AuthSource);
            Assert.NotNull(stored.KeycloakTokenCiphertext);
            Assert.InRange((stored.ExpiresAtUtc - DateTimeOffset.UtcNow).TotalHours, 23.9, 24.0);
            var otp = await identity.AuthSessions.SingleAsync(x => x.AccountId == accountId && x.AuthSource == "OTP_EXCHANGED");
            Assert.NotNull(otp.RevokedAtUtc);
            await CheckRealmRoles(binding.Subject, ["hana-customer"]);
            var options = factory.Services.GetRequiredService<KeycloakIdentityOptions>();
            var issuer = options.Issuer;
            try {
                options.Issuer = "http://127.0.0.1:1/realms/henna";
                Assert.Equal(HttpStatusCode.ServiceUnavailable,(await client.GetAsync("/api/v1/auth/session")).StatusCode);
                Assert.Null((await identity.AuthSessions.AsNoTracking().SingleAsync(x => x.TokenDigest == digest)).RevokedAtUtc);
            } finally { options.Issuer = issuer; }
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/auth/session")).StatusCode);

            // Never infer roles from client or phone. These are isolated,
            // explicit DB-issued business permissions and membership.
            var now = DateTimeOffset.UtcNow;
            identity.RoleAssignments.AddRange(
                new RoleAssignmentRecord { AccountId=accountId, Role=HanaRoles.Admin, GrantedAtUtc=now },
                new RoleAssignmentRecord { AccountId=accountId, Role=HanaRoles.Seller, GrantedAtUtc=now });
            await identity.SaveChangesAsync();
            seller.RegistrationDrafts.Add(new SellerRegistrationDraft {
                AccountId=accountId, StoreName="CI only", OwnerName="CI only",
                Phone=phone, City="تهران", Address="CI isolated", PostalCode="1234567890",
                UpdatedAtUtc=now
            });
            await seller.SaveChangesAsync();
            seller.SellerActivations.Add(new SellerActivationRecord { Id=Guid.NewGuid(),
                ApplicationAccountId=accountId, ActivatedByAccountId=accountId, ActivationKey=Guid.NewGuid(),
                ExpectedRevision=1, CreatedAtUtc=now });
            await seller.SaveChangesAsync();
            foreach (var permission in new[]{"SUPPORT","OPERATIONS","FINANCE"})
            {
                var id = Guid.NewGuid();
                commerce.Documents.Add(new CommerceDocument { Id=id, OwnerId=accountId,
                    Kind="PERMISSION", Revision=1,
                    Body=JsonSerializer.Serialize(new CommerceStaffPermission(id,accountId,permission,true)) });
            }
            var organization = Guid.NewGuid();
            var membership = Guid.NewGuid();
            commerce.Documents.Add(new CommerceDocument { Id=organization, OwnerId=accountId, Kind="ORGANIZATION",
                Revision=1, Body=JsonSerializer.Serialize(new CommerceOrganization(organization,"CI only","ci")) });
            commerce.Documents.Add(new CommerceDocument { Id=membership, OwnerId=accountId, Kind="MEMBERSHIP",
                Revision=1, Body=JsonSerializer.Serialize(new OrganizationMembership(membership,organization,accountId,"MANAGER")) });
            await commerce.SaveChangesAsync();

            // Subsequent accepted challenges seeded in isolated PG to avoid user
            // OTP resend cooldown; the actual shipping HTTP verify route is used.
            async Task<string> SignAgain(string application)
            {
                var crypto = factory.Services.GetRequiredService<OtpCodeCryptography>();
                var code = "012345";
                var id = Guid.NewGuid();
                var time = DateTimeOffset.UtcNow;
                identity.OtpChallenges.Add(new OtpChallengeRecord { Id=id, NormalizedPhone=phone,
                    CodeDigest=crypto.ComputeDigest(id,phone,code), IssuedAtUtc=time.AddSeconds(-1),
                    ExpiresAtUtc=time.AddMinutes(2), DeliveryStatus=OtpDeliveryStates.Accepted,
                    ProviderMessageReference="ci-isolated" });
                await identity.SaveChangesAsync();
                var reply = await client.PostAsJsonAsync("/api/v1/auth/otp/verify", new {
                    phone, challengeId=id, code, application, roles=new[]{"hana-admin"}
                });
                Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
                var json = await reply.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal(accountId, json.GetProperty("accountId").GetGuid());
                return json.GetProperty("accessToken").GetString()!;
            }
            string secondToken = await SignAgain("seller");
            await CheckRealmRoles(binding.Subject, KeycloakIdentityOptions.RealmRoles);
            Assert.Equal(binding.Subject, (await identity.KeycloakSubjects.SingleAsync(x => x.AccountId == accountId)).Subject);
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", secondToken);
            Assert.True(SessionTokenCodec.TryComputeDigest(secondToken,out var secondDigest));
            var secondStored=await identity.AuthSessions.AsNoTracking().SingleAsync(x=>x.TokenDigest==secondDigest);
            var isolatedProviderToken=factory.Services.GetRequiredService<KeycloakTokenProtector>().Unprotect(
                secondStored.Id,accountId,"hana-seller",secondStored.KeycloakTokenCiphertext);
            Assert.NotNull(isolatedProviderToken);
            var issuerClient=factory.Services.GetRequiredService<KeycloakIdentityClient>();
            Assert.NotNull(await issuerClient.IntrospectAsync("hana-seller",accountId,isolatedProviderToken,default));
            Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/v1/auth/session")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/auth/session")).StatusCode);
            Assert.Null((await identity.AuthSessions.AsNoTracking().SingleAsync(x => x.TokenDigest == secondDigest)).KeycloakTokenCiphertext);
            Assert.Null(await issuerClient.IntrospectAsync("hana-seller",accountId,isolatedProviderToken,default));

            // Revoke authority in local DB and verify it is not resurrected by
            // remnant realm role mappings or malicious supplied client claims.
            identity.RoleAssignments.RemoveRange(await identity.RoleAssignments.Where(x => x.AccountId == accountId).ToListAsync());
            await identity.SaveChangesAsync();
            commerce.Documents.RemoveRange(await commerce.Documents.Where(x => x.OwnerId == accountId && x.Kind != "ORGANIZATION").ToListAsync());
            await commerce.SaveChangesAsync();
            string thirdToken = await SignAgain("web");
            await CheckRealmRoles(binding.Subject, ["hana-customer"]);
            Assert.NotEqual(secondToken,thirdToken);
            Assert.Equal(1, await identity.KeycloakSubjects.CountAsync(x => x.AccountId == accountId));
            var callback = await client.PostAsJsonAsync("/api/internal/keycloak/otp-proof", new { accountId, proof=thirdToken });
            Assert.Equal(HttpStatusCode.Unauthorized,callback.StatusCode);
            // Independently sign in seven distinct synthetic accounts with only
            // their own approved role; check real API permission boundaries.
            // These fixtures are disposable PostgreSQL state, never live profiles.
            string[] distinctRoles = ["customer","unapproved-seller","seller","organization-manager",
                "support","operations","finance","admin"];
            var principals = new Dictionary<string, (Guid Id,string Phone)>();
            foreach (var role in distinctRoles)
            {
                var id=Guid.NewGuid();
                var mobile="09"+RandomNumberGenerator.GetInt32(1_000_000_000).ToString("D9",CultureInfo.InvariantCulture);
                principals.Add(role,(id,mobile));
                identity.Accounts.Add(new AccountRecord { Id=id, NormalizedPhone=mobile,
                    CreatedAtUtc=DateTimeOffset.UtcNow, PhoneVerifiedAtUtc=DateTimeOffset.UtcNow });
                if(role=="admin" || role is "seller" or "unapproved-seller")
                    identity.RoleAssignments.Add(new RoleAssignmentRecord { AccountId=id,
                        Role=role=="admin"?HanaRoles.Admin:HanaRoles.Seller, GrantedAtUtc=DateTimeOffset.UtcNow });
                if(role is "support" or "operations" or "finance")
                {
                    var permissionId=Guid.NewGuid();
                    commerce.Documents.Add(new CommerceDocument { Id=permissionId, OwnerId=id, Kind="PERMISSION", Revision=1,
                        Body=JsonSerializer.Serialize(new CommerceStaffPermission(permissionId,id,role.ToUpperInvariant(),true)) });
                }
            }
            await identity.SaveChangesAsync();
            var activeSeller=principals["seller"];
            seller.RegistrationDrafts.Add(new SellerRegistrationDraft { AccountId=activeSeller.Id,
                StoreName="CI isolated individual", OwnerName="CI isolated individual", Phone=activeSeller.Phone,
                City="تهران", Address="CI isolated", PostalCode="1234567890",UpdatedAtUtc=DateTimeOffset.UtcNow });
            await seller.SaveChangesAsync();
            seller.SellerActivations.Add(new SellerActivationRecord { Id=Guid.NewGuid(),
                ApplicationAccountId=activeSeller.Id, ActivatedByAccountId=principals["admin"].Id,
                ActivationKey=Guid.NewGuid(), ExpectedRevision=1,CreatedAtUtc=DateTimeOffset.UtcNow });
            await seller.SaveChangesAsync();
            var ownOrganization=Guid.NewGuid();var otherOrganization=Guid.NewGuid();var memberId=Guid.NewGuid();
            foreach(var org in new[]{ownOrganization,otherOrganization})
                commerce.Documents.Add(new CommerceDocument { Id=org, OwnerId=principals["admin"].Id, Kind="ORGANIZATION",Revision=1,
                    Body=JsonSerializer.Serialize(new CommerceOrganization(org,"CI isolated organization","ci")) });
            commerce.Documents.Add(new CommerceDocument { Id=memberId,OwnerId=principals["organization-manager"].Id,
                Kind="MEMBERSHIP",Revision=1,Body=JsonSerializer.Serialize(new OrganizationMembership(
                    memberId,ownOrganization,principals["organization-manager"].Id,"MANAGER")) });
            await commerce.SaveChangesAsync();
            var distinctSubjects=new HashSet<string>();
            var distinctTokens=new Dictionary<string,string>();
            var identityCrypto=factory.Services.GetRequiredService<OtpCodeCryptography>();
            async Task<HttpStatusCode> Command(string action,object payload)
            {
                using var request=new HttpRequestMessage(HttpMethod.Post,"/api/v1/commerce/commands/"+action);
                request.Headers.Add("Idempotency-Key",Guid.NewGuid().ToString());
                request.Content=JsonContent.Create(payload);
                using var reply=await client.SendAsync(request);
                return reply.StatusCode;
            }
            foreach (var role in distinctRoles)
            {
                var principal=principals[role];var challengeId=Guid.NewGuid();var time=DateTimeOffset.UtcNow;
                const string fixtureCode="012345";
                // Move only disposable CI's rate window clock back so eight
                // synthetic customers can exercise the unchanged verify route.
                await identity.Database.ExecuteSqlRawAsync("UPDATE identity.otp_ip_windows SET window_started_at_utc=now()-interval '61 seconds'");
                identity.OtpChallenges.Add(new OtpChallengeRecord { Id=challengeId, NormalizedPhone=principal.Phone,
                    CodeDigest=identityCrypto.ComputeDigest(challengeId,principal.Phone,fixtureCode),
                    IssuedAtUtc=time.AddSeconds(-1), ExpiresAtUtc=time.AddMinutes(2),
                    DeliveryStatus=OtpDeliveryStates.Accepted, ProviderMessageReference="ci-isolated" });
                await identity.SaveChangesAsync();
                using var signed=await client.PostAsJsonAsync("/api/v1/auth/otp/verify",new {
                    phone=principal.Phone,challengeId,code=fixtureCode,
                    application=role.Contains("seller")?"seller":"buyer",
                    roles=KeycloakIdentityOptions.RealmRoles // client claims must never grant roles
                });
                Assert.Equal(HttpStatusCode.OK,signed.StatusCode);
                var tokenBody=await signed.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal(principal.Id,tokenBody.GetProperty("accountId").GetGuid());
                var subject=await identity.KeycloakSubjects.AsNoTracking().SingleAsync(x=>x.AccountId==principal.Id);
                Assert.True(distinctSubjects.Add(subject.Subject));
                var wanted=role is "customer" or "unapproved-seller"?new[]{"hana-customer"}:new[]{"hana-customer","hana-"+role};
                await CheckRealmRoles(subject.Subject,wanted);
                var sessionToken=tokenBody.GetProperty("accessToken").GetString()!;
                distinctTokens.Add(role,sessionToken);
                client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",sessionToken);
                Assert.Equal(HttpStatusCode.OK,(await client.GetAsync("/api/v1/auth/session")).StatusCode);
                var isAdmin=role=="admin";
                Assert.Equal(role=="seller"?HttpStatusCode.OK:HttpStatusCode.Forbidden,
                    (await client.GetAsync("/api/v1/seller/report")).StatusCode);
                Assert.Equal(role=="support"||isAdmin?HttpStatusCode.OK:HttpStatusCode.Forbidden,
                    (await client.GetAsync("/api/v1/support/tickets")).StatusCode);
                Assert.Equal(role=="operations"||isAdmin?HttpStatusCode.OK:HttpStatusCode.Forbidden,
                    (await client.GetAsync("/api/v1/workforce/orders")).StatusCode);
                Assert.Equal(role=="finance"||isAdmin?HttpStatusCode.OK:HttpStatusCode.Forbidden,
                    await Command("LINK_HOUSEHOLD",new {accountId=principals["customer"].Id,householdKey=Guid.NewGuid(),evidenceReference="CI isolated only"}));
                Assert.Equal(isAdmin?HttpStatusCode.OK:HttpStatusCode.Forbidden,
                    await Command("SET_STAFF_PERMISSION",new {accountId=principals["customer"].Id,permission="SUPPORT",active=true}));
                Assert.Equal(role=="organization-manager"||isAdmin?HttpStatusCode.OK:HttpStatusCode.NotFound,
                    (await client.GetAsync("/api/v1/commerce/resources/ORGANIZATION?id="+ownOrganization)).StatusCode);
                Assert.Equal(isAdmin?HttpStatusCode.OK:HttpStatusCode.NotFound,
                    (await client.GetAsync("/api/v1/commerce/resources/ORGANIZATION?id="+otherOrganization)).StatusCode);
            }
            Assert.Equal(8,distinctSubjects.Count);
            // Grant and revoke via the administrator's real protected endpoint,
            // then verify DB permission changes against the already signed-in
            // customer's local session without trusting stale realm role claims.
            client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",distinctTokens["customer"]);
            Assert.Equal(HttpStatusCode.OK,(await client.GetAsync("/api/v1/support/tickets")).StatusCode);
            client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",distinctTokens["admin"]);
            Assert.Equal(HttpStatusCode.OK,await Command("SET_STAFF_PERMISSION",new {
                accountId=principals["customer"].Id,permission="SUPPORT",active=false}));
            client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",distinctTokens["customer"]);
            Assert.Equal(HttpStatusCode.Forbidden,(await client.GetAsync("/api/v1/support/tickets")).StatusCode);
            client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",distinctTokens["organization-manager"]);
            Assert.Equal(HttpStatusCode.OK,(await client.GetAsync("/api/v1/organization/"+ownOrganization+"/roster")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound,(await client.GetAsync("/api/v1/organization/"+otherOrganization+"/roster")).StatusCode);

            // Admin disable in actual Keycloak must revoke active local session.
            await DisableRealmUser(binding.Subject);
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", thirdToken);
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/auth/session")).StatusCode);
        }
    }

    private static async Task CheckRealmRoles(string subject, string[] expected)
    {
        var issuer=Environment.GetEnvironmentVariable("Keycloak__Issuer")!;
        var baseUrl=issuer[..issuer.IndexOf("/realms/",StringComparison.Ordinal)];
        using var http=new HttpClient();
        using var form=new FormUrlEncodedContent(new Dictionary<string,string> {
            ["grant_type"]="password",["client_id"]="admin-cli",
            ["username"]=Environment.GetEnvironmentVariable("HANA_CI_KEYCLOAK_ADMIN")!,
            ["password"]=Environment.GetEnvironmentVariable("HANA_CI_KEYCLOAK_ADMIN_PASSWORD")!
        });
        using var token=await http.PostAsync(baseUrl+"/realms/master/protocol/openid-connect/token",form);
        token.EnsureSuccessStatusCode();
        var value=(await token.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("access_token").GetString();
        http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",value);
        var roles=await http.GetFromJsonAsync<JsonElement>(baseUrl+"/admin/realms/henna/users/"+Uri.EscapeDataString(subject)+"/role-mappings/realm");
        Assert.Equal(expected.OrderBy(x=>x),roles.EnumerateArray().Select(x=>x.GetProperty("name").GetString()!)
            .Where(x=>KeycloakIdentityOptions.RealmRoles.Contains(x)).OrderBy(x=>x));
    }

    private static async Task DisableRealmUser(string subject)
    {
        var issuer=Environment.GetEnvironmentVariable("Keycloak__Issuer")!;
        var baseUrl=issuer[..issuer.IndexOf("/realms/",StringComparison.Ordinal)];
        using var http=new HttpClient();
        using var form=new FormUrlEncodedContent(new Dictionary<string,string> {
            ["grant_type"]="password",["client_id"]="admin-cli",
            ["username"]=Environment.GetEnvironmentVariable("HANA_CI_KEYCLOAK_ADMIN")!,
            ["password"]=Environment.GetEnvironmentVariable("HANA_CI_KEYCLOAK_ADMIN_PASSWORD")!
        });
        using var token=await http.PostAsync(baseUrl+"/realms/master/protocol/openid-connect/token",form);
        token.EnsureSuccessStatusCode();
        var value=(await token.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("access_token").GetString();
        http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",value);
        using var disabled=await http.PutAsJsonAsync(baseUrl+"/admin/realms/henna/users/"+Uri.EscapeDataString(subject),new { enabled=false });
        Assert.Equal(HttpStatusCode.NoContent,disabled.StatusCode);
    }

    private sealed class LoopbackCallbackBridge : IAsyncDisposable
    {
        private readonly HttpListener listener = new();
        private readonly Task worker;
        public LoopbackCallbackBridge(HttpClient api)
        {
            listener.Prefixes.Add("http://127.0.0.1:5089/");
            listener.Start();
            worker = Pump(api);
        }
        private async Task Pump(HttpClient api)
        {
            while (listener.IsListening)
            {
                HttpListenerContext context;
                try { context = await listener.GetContextAsync(); }
                catch (HttpListenerException) when (!listener.IsListening) { return; }
                catch (ObjectDisposedException) { return; }
                try
                {
                    if (context.Request.HttpMethod != "POST" ||
                        context.Request.Url?.AbsolutePath != "/api/internal/keycloak/otp-proof" ||
                        context.Request.ContentLength64 > 8192)
                    {
                        context.Response.StatusCode=400; continue;
                    }
                    using var request = new HttpRequestMessage(HttpMethod.Post,"/api/internal/keycloak/otp-proof");
                    var buffer = new byte[8193];
                    int length = await context.Request.InputStream.ReadAtLeastAsync(buffer, buffer.Length, false);
                    if (length > 8192) { context.Response.StatusCode=400; continue; }
                    request.Content = new ByteArrayContent(buffer,0,length);
                    request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
                    if (context.Request.Headers["X-Hana-Keycloak-Proof"] is { } secret)
                        request.Headers.TryAddWithoutValidation("X-Hana-Keycloak-Proof",secret);
                    using var reply = await api.SendAsync(request);
                    context.Response.StatusCode = (int)reply.StatusCode;
                    context.Response.ContentType = reply.Content.Headers.ContentType?.ToString();
                    var body = await reply.Content.ReadAsByteArrayAsync();
                    context.Response.ContentLength64 = body.Length;
                    await context.Response.OutputStream.WriteAsync(body);
                }
                catch (Exception) when (listener.IsListening) { context.Response.StatusCode = 502; }
                finally { context.Response.Close(); }
            }
        }
        public async ValueTask DisposeAsync()
        {
            listener.Stop();
            listener.Close();
            await worker;
        }
    }

    private sealed class SafeProviderLogger : ILogger<KeycloakIdentityClient>
    {
        public List<string> Messages { get; } = [];
        public IDisposable? BeginScope<TState>(TState state) where TState:notnull => null;
        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Warning;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState,Exception?,string> formatter) {
            if (IsEnabled(logLevel)) Messages.Add(formatter(state, null));
        }
    }

    private sealed class IsolatedSms : IOtpSmsSender
    {
        public string? Code {get; private set;}
        public bool IsAvailable => true;
        public Task<OtpSmsDeliveryResult> SendAsync(string normalizedMobile,string plaintextCode,CancellationToken ct)
        {
            Code=plaintextCode;
            return Task.FromResult(new OtpSmsDeliveryResult(true,"ci-isolated-"+Guid.NewGuid()));
        }
    }
}
