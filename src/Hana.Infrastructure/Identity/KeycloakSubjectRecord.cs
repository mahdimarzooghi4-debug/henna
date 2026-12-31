namespace Hana.Infrastructure.Identity;

/// <summary>Explicit two-proof binding. Never derived from a mutable phone or role claim.</summary>
public sealed class KeycloakSubjectRecord
{
    public string Issuer { get; set; } = null!;
    public string Subject { get; set; } = null!;
    public Guid AccountId { get; set; }
    public DateTimeOffset LinkedAtUtc { get; set; }
}
