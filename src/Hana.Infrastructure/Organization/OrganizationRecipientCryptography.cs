using System.Security.Cryptography;
using System.Text;

namespace Hana.Infrastructure.Organization;

/// <summary>
/// Keyed pseudonymization for organization recipient identifiers. The key is
/// independent from OTP/authentication secrets. Fingerprints are for duplicate
/// and idempotency detection only and must never be used as identity proof.
/// </summary>
public sealed class OrganizationRecipientCryptography
{
    private readonly byte[] _key;

    public OrganizationRecipientCryptography(byte[] secretKey)
    {
        ArgumentNullException.ThrowIfNull(secretKey);
        if (secretKey.Length < 32)
            throw new ArgumentException(
                "Recipient fingerprint key must contain at least 32 bytes.",
                nameof(secretKey));
        _key = (byte[])secretKey.Clone();
    }

    public string ReferenceFingerprint(
        Guid organizationId,
        Guid programId,
        string normalizedReference)
    {
        if (organizationId == Guid.Empty ||
            programId == Guid.Empty ||
            string.IsNullOrEmpty(normalizedReference) || normalizedReference.Contains('\0'))
            throw new ArgumentException(
                "Recipient fingerprint inputs are required.");

        var canonical = string.Join(
            '\0',
            "hana:organization:recipient-reference:v1",
            organizationId.ToString("N"),
            programId.ToString("N"),
            normalizedReference);
        return HexHmac(canonical);
    }

    public string CreationFingerprint(
        Guid organizationId,
        Guid programId,
        string displayName,
        string normalizedReference,
        string? normalizedPhone)
    {
        if (organizationId == Guid.Empty ||
            programId == Guid.Empty ||
            string.IsNullOrEmpty(displayName) ||
            string.IsNullOrEmpty(normalizedReference) || normalizedReference.Contains('\0') ||
            displayName.Contains('\0') || (normalizedPhone?.Contains('\0') ?? false))
            throw new ArgumentException(
                "Recipient creation fingerprint inputs are required.");

        var canonical = string.Join(
            '\0',
            "hana:organization:recipient-create:v1",
            organizationId.ToString("N"),
            programId.ToString("N"),
            displayName,
            normalizedReference,
            normalizedPhone ?? string.Empty);
        return HexHmac(canonical);
    }

    public string ImportFingerprint(
        Guid organizationId,
        Guid programId,
        IEnumerable<(int RowNumber, string CreationFingerprint)> rows)
    {
        if (organizationId == Guid.Empty || programId == Guid.Empty)
            throw new ArgumentException(
                "Recipient import fingerprint inputs are required.");

        ArgumentNullException.ThrowIfNull(rows);
        var entries = rows.ToArray();
        if (entries.Length == 0 || entries.Any(x => x.RowNumber <= 0 ||
            x.CreationFingerprint is null || x.CreationFingerprint.Length != 64 ||
            x.CreationFingerprint.Any(c => !(c is >= '0' and <= '9' or >= 'a' and <= 'f'))) ||
            entries.Select(x => x.RowNumber).Distinct().Count() != entries.Length)
            throw new ArgumentException("Invalid import fingerprint rows.");
        var ordered = entries
            .OrderBy(x => x.RowNumber)
            .Select(x => string.Join(
                ':',
                x.RowNumber.ToString(
                    System.Globalization.CultureInfo.InvariantCulture),
                x.CreationFingerprint));
        var canonical = string.Join(
            '\0',
            "hana:organization:recipient-import:v1",
            organizationId.ToString("N"),
            programId.ToString("N"),
            string.Join('|', ordered));
        return HexHmac(canonical);
    }

    // Roster identifiers are organization-scoped, not program membership
    // and never identity proof. Different domains prevent cross-purpose joins.
    public string RosterFingerprint(Guid organizationId,string domain,string normalizedValue)
    {
        if(organizationId==Guid.Empty||domain is not("PHONE" or "NATIONAL_CODE" or "EMPLOYEE_REFERENCE" or "PREVIEW")||
           string.IsNullOrEmpty(normalizedValue)||normalizedValue.Contains('\0'))
            throw new ArgumentException("Invalid roster fingerprint inputs.");
        return HexHmac(string.Join('\0',"hana:organization:roster:v1",organizationId.ToString("N"),domain,normalizedValue));
    }


    // Separate, authenticated encryption domain for restricted organization documents.
    // The deployment must retain the independently configured recipient key.
    private byte[] OnboardingKey() => HMACSHA256.HashData(_key, "hana:organization:onboarding-document:v1"u8);
    public string ProtectOnboardingContent(byte[] plaintext, string associatedData)
    {
        var key=OnboardingKey();
        try {
            var buffer=new byte[12+16+plaintext.Length];
            RandomNumberGenerator.Fill(buffer.AsSpan(0,12));
            using var aes=new AesGcm(key,16);
            aes.Encrypt(buffer.AsSpan(0,12),plaintext,buffer.AsSpan(28),buffer.AsSpan(12,16),Encoding.UTF8.GetBytes(associatedData));
            return Convert.ToBase64String(buffer);
        } finally { CryptographicOperations.ZeroMemory(key); }
    }
    public byte[] UnprotectOnboardingContent(string ciphertext, string associatedData)
    {
        var buffer=Convert.FromBase64String(ciphertext);
        if(buffer.Length<28)throw new CryptographicException("Invalid protected organization document.");
        var key=OnboardingKey();
        try {
            var plaintext=new byte[buffer.Length-28];
            using var aes=new AesGcm(key,16);
            aes.Decrypt(buffer.AsSpan(0,12),buffer.AsSpan(28),buffer.AsSpan(12,16),plaintext,Encoding.UTF8.GetBytes(associatedData));
            return plaintext;
        } finally { CryptographicOperations.ZeroMemory(key); }
    }

    private string HexHmac(string canonical) =>
        Convert.ToHexString(
            HMACSHA256.HashData(
                _key,
                Encoding.UTF8.GetBytes(canonical)))
            .ToLowerInvariant();
}
