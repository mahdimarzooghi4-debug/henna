using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Hana.Infrastructure.External;

/// <summary>
/// Produces the exact deterministic JSON fingerprint used by the Mono create
/// transport. Only the digest is persisted; request content may contain PII.
/// </summary>
public static class MonoDeliveryRequestFingerprint
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public static string Compute(MonoDeliveryRequestInput request)
    {
        return Convert.ToHexString(SHA256.HashData(Serialize(request))).ToLowerInvariant();
    }

    // The transport and fingerprint use the exact same bytes.
    internal static byte[] Serialize(MonoDeliveryRequestInput request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!request.IsValid())
            throw new ArgumentException("A valid Mono request is required.", nameof(request));
        return JsonSerializer.SerializeToUtf8Bytes(request, JsonOptions);
    }
}
