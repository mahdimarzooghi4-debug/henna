namespace Hana.Infrastructure.Catalog;

/// <summary>
/// Moderated catalog identity, not a seller-specific offer, price, or stock.
/// </summary>
public sealed class ProductRecord
{
    public Guid Id { get; set; }
    public Guid CategoryId { get; set; }
    public CategoryRecord Category { get; set; } = null!;
    public string Name { get; set; } = null!;
    public string Kind { get; set; } = CatalogProductKinds.Good;
    public string? Description { get; set; }
    public string? Brand { get; set; }
    public string? Barcode { get; set; }
    public string? PackLabel { get; set; }
    public int Revision { get; set; } = 1;
    public string State { get; set; } = PublicationStates.Draft;
    public DateTimeOffset CreatedAtUtc { get; set; }
    /// <summary>Canonical display unit assigned by Catalog operators.</summary>
    public string? UnitName { get; set; }
    /// <summary>Maximum fractional digits accepted for quantities.</summary>
    public short? QuantityScale { get; set; }
    /// <summary>Approved catalog image attached by a new human review.</summary>
    public Guid? PrimaryMediaAssetId { get; set; }
}

public static class PublicationStates
{
    public const string Draft = "DRAFT";
    public const string Published = "PUBLISHED";
    public const string Disabled = "DISABLED";
}

public static class CatalogProductKinds
{
    public const string Good = "GOOD";
    public const string Service = "SERVICE";
}
