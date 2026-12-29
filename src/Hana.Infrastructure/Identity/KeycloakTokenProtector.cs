using System.Security.Cryptography;
using System.Text;

namespace Hana.Infrastructure.Identity;

/// <summary>AES-256-GCM, with the local session/account/client identity as
/// authenticated associated data. No provider token is logged or serialized
/// to an application client. A changed ciphertext cannot authenticate.</summary>
public sealed class KeycloakTokenProtector(KeycloakIdentityOptions options)
{
    private static byte[] Associated(Guid id, Guid accountId, string client) =>
        Encoding.UTF8.GetBytes("henna:kc-session:v1:" + id.ToString("D") + ":" + accountId.ToString("D") + ":" + client);

    public byte[] Protect(Guid id, Guid accountId, string client, string raw)
    {
        var key = options.EncryptionKey() ?? throw new InvalidOperationException("Keycloak token encryption unavailable.");
        var plain = Encoding.UTF8.GetBytes(raw);
        if (plain.Length is < 1 or > 16000) throw new InvalidOperationException("Invalid provider token.");
        var nonce = RandomNumberGenerator.GetBytes(12);
        var tag = new byte[16];
        var encrypted = new byte[plain.Length];
        try
        {
            using var aes = new AesGcm(key, 16);
            aes.Encrypt(nonce, plain, encrypted, tag, Associated(id, accountId, client));
            return [.. nonce, .. tag, .. encrypted];
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            CryptographicOperations.ZeroMemory(plain);
        }
    }

    public string? Unprotect(Guid id, Guid accountId, string client, byte[]? envelope)
    {
        if (envelope is null || envelope.Length is < 29 or > 16028) return null;
        var key = options.EncryptionKey();
        if (key is null) return null;
        var plain = new byte[envelope.Length - 28];
        try
        {
            using var aes = new AesGcm(key, 16);
            aes.Decrypt(envelope.AsSpan(0,12), envelope.AsSpan(28), envelope.AsSpan(12,16),
                plain, Associated(id, accountId, client));
            return Encoding.UTF8.GetString(plain);
        }
        catch (CryptographicException) { return null; }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            CryptographicOperations.ZeroMemory(plain);
        }
    }
}
