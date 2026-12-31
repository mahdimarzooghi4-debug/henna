using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Hana.Infrastructure.Catalog;
using Microsoft.Extensions.Configuration;
using SkiaSharp;
using System.Net;

namespace Hana.Infrastructure.Tests;

public sealed class S3CompatibleCatalogMediaUploaderTests
{
    private static readonly CatalogImageDecodeLimits Limits = new(32, 32, 4096);

    private static CatalogMediaStorageOptions Options() =>
        CatalogMediaStorageOptions.Load(new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["CatalogMedia:Endpoint"] = "https://objects.example.invalid",
                ["CatalogMedia:Region"] = "test-region",
                ["CatalogMedia:Bucket"] = "catalog-test",
                ["CatalogMedia:AccessKeyId"] = "synthetic-access",
                ["CatalogMedia:SecretAccessKey"] = "synthetic-secret"
            }).Build(), false)!;

    private static byte[] Image()
    {
        using var surface = SKSurface.Create(new SKImageInfo(8, 6,
            SKColorType.Rgba8888, SKAlphaType.Premul));
        surface.Canvas.Clear(SKColors.Coral);
        using var image = surface.Snapshot();
        using var data = image.Encode(SKEncodedImageFormat.Png, 90);
        return data.ToArray();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ConditionalWriteOrExactReplayRequiresVerifiedReadback(bool replay)
    {
        var bytes = Image();
        var metadata = CatalogMediaIntegrity.Inspect(bytes);
        var product = Guid.NewGuid();
        var uploader = Guid.NewGuid();
        var uploadKey = Guid.NewGuid();
        using var source = new MemoryStream(bytes);
        using var client = new StubClient { Replay = replay, Stored = bytes.ToArray() };
        var receipt = await new S3CompatibleCatalogMediaUploader(client, Options())
            .UploadAsync(product, uploader, uploadKey, source, bytes.Length, Limits,
                CancellationToken.None);

        Assert.Equal(product, receipt.ProductId);
        Assert.Equal(uploader, receipt.UploaderId);
        Assert.Equal(uploadKey, receipt.UploadKey);
        Assert.Equal(metadata, receipt.Image.Integrity);
        Assert.Equal(CatalogMediaObjectKey.Create(product, uploader, uploadKey, metadata),
            receipt.ObjectKey);
        Assert.Equal("catalog-test", client.Put!.BucketName);
        Assert.Equal(receipt.ObjectKey, client.Put.Key);
        Assert.Equal("*", client.Put.IfNoneMatch);
        Assert.Equal(Convert.ToBase64String(Convert.FromHexString(metadata.ContentSha256)),
            client.Put.ChecksumSHA256);
        Assert.Equal(bytes, client.Written);
        Assert.Equal(receipt.ObjectKey, client.Get!.Key);
        Assert.Equal(client.Put.BucketName, client.Get.BucketName);
        Assert.False(client.ReadStream!.CanRead);
        Assert.True(source.CanRead);
    }

    [Theory]
    [InlineData("invalid-image")]
    [InlineData("length-mismatch")]
    [InlineData("invalid-id")]
    [InlineData("decode-budget")]
    public async Task InvalidInputNeverWrites(string change)
    {
        var bytes = change == "invalid-image"
            ? Convert.FromHexString("89504E470D0A1A0A") : Image();
        using var source = new MemoryStream(bytes);
        using var client = new StubClient();
        var uploader = new S3CompatibleCatalogMediaUploader(client, Options());
        var product = change == "invalid-id" ? Guid.Empty : Guid.NewGuid();
        var declared = change == "length-mismatch" ? bytes.Length + 1 : bytes.Length;
        var limits = change == "decode-budget" ? new CatalogImageDecodeLimits(1, 1, 4) : Limits;
        if (change == "invalid-id")
            await Assert.ThrowsAsync<ArgumentException>(() => uploader.UploadAsync(
                product, Guid.NewGuid(), Guid.NewGuid(), source, declared, limits,
                CancellationToken.None));
        else
            await Assert.ThrowsAsync<InvalidDataException>(() => uploader.UploadAsync(
                product, Guid.NewGuid(), Guid.NewGuid(), source, declared, limits,
                CancellationToken.None));
        Assert.Null(client.Put);
        Assert.Null(client.Get);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task MissingOrCorruptReadbackNeverReturnsReceipt(bool replay, bool missing)
    {
        var bytes = Image();
        var corrupt = bytes.ToArray();
        corrupt[^1] ^= 1;
        using var client = new StubClient
        {
            Replay = replay,
            Stored = missing ? null : corrupt
        };
        using var source = new MemoryStream(bytes);
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            new S3CompatibleCatalogMediaUploader(client, Options()).UploadAsync(
                Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), source, bytes.Length,
                Limits, CancellationToken.None));
        Assert.NotNull(client.Put);
        Assert.NotNull(client.Get);
    }

    [Theory]
    [InlineData(HttpStatusCode.Conflict, "ConditionalRequestConflict")]
    [InlineData(HttpStatusCode.Forbidden, "AccessDenied")]
    [InlineData(HttpStatusCode.PreconditionFailed, "UnexpectedError")]
    public async Task OtherWriteErrorsAreNotSuccessfulReplays(HttpStatusCode status, string code)
    {
        var bytes = Image();
        using var source = new MemoryStream(bytes);
        using var client = new StubClient
        {
            Failure = new AmazonS3Exception("Synthetic failure")
                { StatusCode = status, ErrorCode = code }
        };
        await Assert.ThrowsAsync<AmazonS3Exception>(() =>
            new S3CompatibleCatalogMediaUploader(client, Options()).UploadAsync(
                Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), source, bytes.Length,
                Limits, CancellationToken.None));
        Assert.Null(client.Get);
    }

    [Fact]
    public async Task CancellationPreventsWrite()
    {
        var bytes = Image();
        using var source = new MemoryStream(bytes);
        using var client = new StubClient();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            new S3CompatibleCatalogMediaUploader(client, Options()).UploadAsync(
                Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), source, bytes.Length,
                Limits, new CancellationToken(true)));
        Assert.Null(client.Put);
    }

    private sealed class StubClient() : AmazonS3Client(
        new BasicAWSCredentials("synthetic-access", "synthetic-secret"),
        new AmazonS3Config { ServiceURL = "https://objects.example.invalid", ForcePathStyle = true })
    {
        public bool Replay { get; init; }
        public byte[]? Stored { get; init; }
        public AmazonS3Exception? Failure { get; init; }
        public PutObjectRequest? Put { get; private set; }
        public GetObjectRequest? Get { get; private set; }
        public byte[]? Written { get; private set; }
        public MemoryStream? ReadStream { get; private set; }

        public override async Task<PutObjectResponse> PutObjectAsync(
            PutObjectRequest request, CancellationToken cancellationToken = default)
        {
            Put = request;
            using var copy = new MemoryStream();
            await request.InputStream.CopyToAsync(copy, cancellationToken);
            Written = copy.ToArray();
            if (Failure is not null) throw Failure;
            if (Replay)
                throw new AmazonS3Exception("Synthetic existing object")
                { StatusCode = HttpStatusCode.PreconditionFailed, ErrorCode = "PreconditionFailed" };
            return new PutObjectResponse { HttpStatusCode = HttpStatusCode.OK };
        }

        public override Task<GetObjectResponse> GetObjectAsync(
            GetObjectRequest request, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Get = request;
            if (Stored is null)
                throw new AmazonS3Exception("Synthetic missing object")
                { StatusCode = HttpStatusCode.NotFound, ErrorCode = "NoSuchKey" };
            ReadStream = new MemoryStream(Stored);
            var response = new GetObjectResponse
            {
                ResponseStream = ReadStream, ContentLength = Stored.Length
            };
            response.Headers.ContentType = "image/png";
            return Task.FromResult(response);
        }
    }
}
