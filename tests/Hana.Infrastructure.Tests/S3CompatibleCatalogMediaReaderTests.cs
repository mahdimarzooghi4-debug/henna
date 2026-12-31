using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Hana.Infrastructure.Catalog;
using Microsoft.Extensions.Configuration;
using System.Net;

namespace Hana.Infrastructure.Tests;

public sealed class S3CompatibleCatalogMediaReaderTests
{
    private static Dictionary<string, string?> Settings() => new()
    {
        ["CatalogMedia:Endpoint"] = "https://objects.example.invalid",
        ["CatalogMedia:Region"] = "test-region",
        ["CatalogMedia:Bucket"] = "catalog-test",
        ["CatalogMedia:AccessKeyId"] = "synthetic-access",
        ["CatalogMedia:SecretAccessKey"] = "synthetic-secret"
    };

    private static CatalogMediaStorageOptions Options() =>
        CatalogMediaStorageOptions.Load(new ConfigurationBuilder()
            .AddInMemoryCollection(Settings()).Build(), false)!;

    [Fact]
    public void MissingConfigurationDoesNotActivateStorage()
    {
        Assert.Null(CatalogMediaStorageOptions.Load(new ConfigurationBuilder().Build(), false));
    }

    [Theory]
    [InlineData("http://objects.example.invalid")]
    [InlineData("https://user:pass@objects.example.invalid")]
    [InlineData("https://objects.example.invalid/path")]
    [InlineData("https://objects.example.invalid?query=x")]
    [InlineData("https://objects.example.invalid#fragment")]
    public void UnsafeEndpointIsRejected(string endpoint)
    {
        var settings = Settings();
        settings["CatalogMedia:Endpoint"] = endpoint;
        Assert.Throws<InvalidOperationException>(() => CatalogMediaStorageOptions.Load(
            new ConfigurationBuilder().AddInMemoryCollection(settings).Build(), false));
    }

    [Fact]
    public void PartialConfigurationFailsClosedAndSecretsAreNotInDisplay()
    {
        var settings = Settings();
        settings.Remove("CatalogMedia:SecretAccessKey");
        Assert.Throws<InvalidOperationException>(() => CatalogMediaStorageOptions.Load(
            new ConfigurationBuilder().AddInMemoryCollection(settings).Build(), false));
        Assert.DoesNotContain("synthetic-secret", Options().ToString()!);
    }

    [Fact]
    public async Task VerifiedReaderUsesExpectedBucketAndKeyAndClosesResponseStream()
    {
        var bytes = Convert.FromHexString("89504E470D0A1A0A00");
        var metadata = CatalogMediaIntegrity.Inspect(bytes);
        var asset = new CatalogMediaAssetRecord
        {
            ProductId = Guid.NewGuid(), UploadedByAccountId = Guid.NewGuid(),
            UploadIdempotencyKey = Guid.NewGuid(), ContentType = metadata.ContentType,
            ContentSha256 = metadata.ContentSha256, LengthBytes = metadata.LengthBytes
        };
        asset.ObjectKey = CatalogMediaObjectKey.Create(asset.ProductId,
            asset.UploadedByAccountId, asset.UploadIdempotencyKey, metadata);
        using var stream = new MemoryStream(bytes);
        using var client = new StubClient();
        var response = new GetObjectResponse { ResponseStream = stream, ContentLength = bytes.Length };
        response.Headers.ContentType = metadata.ContentType;
        client.Response = response;
        var adapter = new S3CompatibleCatalogMediaReader(client, Options());
        var result = await new CatalogMediaVerifiedReader(adapter).ReadAsync(asset, CancellationToken.None);
        Assert.Equal(bytes, result);
        Assert.Equal("catalog-test", client.Request!.BucketName);
        Assert.Equal(asset.ObjectKey, client.Request.Key);
        Assert.False(stream.CanRead);
    }

    private static string Key() => CatalogMediaObjectKey.Create(Guid.NewGuid(), Guid.NewGuid(),
        Guid.NewGuid(), CatalogMediaIntegrity.Inspect(Convert.FromHexString("89504E470D0A1A0A")));

    [Theory]
    [InlineData("catalog/../unexpected.png")]
    [InlineData("catalog/a/b.png")]
    [InlineData("/catalog/anything")]
    public async Task InvalidKeyNeverReachesSdk(string key)
    {
        using var client = new StubClient();
        await Assert.ThrowsAsync<ArgumentException>(() =>
            new S3CompatibleCatalogMediaReader(client, Options()).OpenReadAsync(key, CancellationToken.None));
        Assert.Null(client.Request);
    }

    [Theory]
    [InlineData(HttpStatusCode.NotFound, "NoSuchKey", true)]
    [InlineData(HttpStatusCode.NotFound, "NoSuchBucket", false)]
    [InlineData(HttpStatusCode.Forbidden, "AccessDenied", false)]
    public async Task OnlyExplicitMissingObjectIsAbsence(HttpStatusCode status, string errorCode, bool absent)
    {
        using var client = new StubClient
        {
            Failure = new AmazonS3Exception("Synthetic failure") { StatusCode = status, ErrorCode = errorCode }
        };
        var adapter = new S3CompatibleCatalogMediaReader(client, Options());
        if (absent)
            Assert.Null(await adapter.OpenReadAsync(Key(), CancellationToken.None));
        else
            await Assert.ThrowsAsync<AmazonS3Exception>(() => adapter.OpenReadAsync(Key(), CancellationToken.None));
    }

    [Theory]
    [InlineData(0, "image/png")]
    [InlineData(CatalogMediaIntegrity.MaxImageBytes + 1, "image/png")]
    [InlineData(8, "text/html")]
    public async Task InvalidResponseIsRejectedAndDisposed(int length, string type)
    {
        using var stream = new MemoryStream(new byte[8]);
        using var client = new StubClient();
        var response = new GetObjectResponse { ResponseStream = stream, ContentLength = length };
        response.Headers.ContentType = type;
        client.Response = response;
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            new S3CompatibleCatalogMediaReader(client, Options()).OpenReadAsync(Key(), CancellationToken.None));
        Assert.False(stream.CanRead);
    }

    private sealed class StubClient() : AmazonS3Client(
        new BasicAWSCredentials("synthetic-access", "synthetic-secret"),
        new AmazonS3Config { ServiceURL = "https://objects.example.invalid", ForcePathStyle = true })
    {
        public GetObjectRequest? Request { get; private set; }
        public GetObjectResponse? Response { get; set; }
        public AmazonS3Exception? Failure { get; init; }

        public override Task<GetObjectResponse> GetObjectAsync(GetObjectRequest request,
            CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Request = request;
            if (Failure is not null) throw Failure;
            return Task.FromResult(Response ?? throw new InvalidOperationException("No synthetic response."));
        }
    }
}
