using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Extensions.Configuration;
using System.Net;

namespace Hana.Infrastructure.Catalog;

/// <summary>Explicit configuration only. No default endpoint, bucket or credentials.</summary>
public sealed class CatalogMediaStorageOptions
{
    private CatalogMediaStorageOptions(Uri endpoint, string region, string bucket,
        string accessKeyId, string secretAccessKey)
    {
        Endpoint = endpoint;
        Region = region;
        Bucket = bucket;
        AccessKeyId = accessKeyId;
        SecretAccessKey = secretAccessKey;
    }

    public Uri Endpoint { get; }
    public string Region { get; }
    public string Bucket { get; }
    private string AccessKeyId { get; }
    private string SecretAccessKey { get; }

    public static CatalogMediaStorageOptions? Load(IConfiguration configuration, bool allowHttp)
    {
        var section = configuration.GetSection("CatalogMedia");
        var endpointText = section["Endpoint"];
        var region = section["Region"];
        var bucket = section["Bucket"];
        var accessKey = section["AccessKeyId"];
        var secretKey = section["SecretAccessKey"];
        var values = new[] { endpointText, region, bucket, accessKey, secretKey };
        if (values.All(string.IsNullOrWhiteSpace))
            return null;
        if (values.Any(string.IsNullOrWhiteSpace) ||
            !Uri.TryCreate(endpointText, UriKind.Absolute, out var endpoint) ||
            (endpoint.Scheme != Uri.UriSchemeHttps &&
             !(allowHttp && endpoint.Scheme == Uri.UriSchemeHttp)) ||
            string.IsNullOrWhiteSpace(endpoint.Host) ||
            !string.IsNullOrEmpty(endpoint.UserInfo) ||
            !string.IsNullOrEmpty(endpoint.Query) ||
            !string.IsNullOrEmpty(endpoint.Fragment) ||
            endpoint.AbsolutePath != "/" ||
            bucket!.Length > 63 ||
            bucket.Any(c => !(char.IsAsciiLetterOrDigit(c) || c is '-' or '.')) ||
            region!.Length > 64 || accessKey!.Length > 256 || secretKey!.Length > 512)
            throw new InvalidOperationException("Catalog media storage configuration is invalid.");
        return new(endpoint, region, bucket, accessKey, secretKey);
    }

    /// <summary>The caller owns the returned SDK client. This factory is not wired
    /// into the application host by this recovery step.</summary>
    public AmazonS3Client CreateClient() => new(
        new BasicAWSCredentials(AccessKeyId, SecretAccessKey),
        new AmazonS3Config
        {
            ServiceURL = Endpoint.ToString().TrimEnd('/'),
            ForcePathStyle = true,
            AuthenticationRegion = Region
        });
}

/// <summary>Read-only SDK adapter for the internal verified-reader contract.
/// Caller owns the client; each successful response transfers its ownership.</summary>
public sealed class S3CompatibleCatalogMediaReader(
    IAmazonS3 client, CatalogMediaStorageOptions options) : ICatalogMediaObjectReader
{
    public async Task<CatalogMediaObjectRead?> OpenReadAsync(string key,
        CancellationToken cancellationToken)
    {
        ValidateKey(key);
        cancellationToken.ThrowIfCancellationRequested();
        GetObjectResponse response;
        try
        {
            response = await client.GetObjectAsync(new GetObjectRequest
            {
                BucketName = options.Bucket,
                Key = key
            }, cancellationToken);
        }
        catch (AmazonS3Exception ex) when (
            ex.StatusCode == HttpStatusCode.NotFound && ex.ErrorCode == "NoSuchKey")
        {
            return null;
        }

        try
        {
            if (response.ContentLength is < 1 or > CatalogMediaIntegrity.MaxImageBytes)
                throw new InvalidDataException("Stored image length is invalid.");
            var contentType = response.Headers.ContentType;
            _ = CatalogMediaObjectKey.Extension(contentType);
            cancellationToken.ThrowIfCancellationRequested();
            return new CatalogMediaObjectRead(response.ResponseStream,
                response.ContentLength, contentType, response);
        }
        catch
        {
            response.Dispose();
            throw;
        }
    }

    private static void ValidateKey(string key)
    {
        if (string.IsNullOrEmpty(key))
            throw new ArgumentException("Invalid catalog media key.", nameof(key));
        var parts = key.Split('/');
        if (parts.Length != 3 || parts[0] != "catalog" ||
            !Guid.TryParseExact(parts[1], "N", out var productId) ||
            productId == Guid.Empty || productId.ToString("N") != parts[1])
            throw new ArgumentException("Invalid catalog media key.", nameof(key));
        var file = parts[2].Split('.');
        if (file.Length != 2 || file[0].Length != 64 ||
            !file[0].All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f') ||
            file[1] is not ("png" or "jpg" or "webp"))
            throw new ArgumentException("Invalid catalog media key.", nameof(key));
    }
}
