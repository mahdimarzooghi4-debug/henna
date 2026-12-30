namespace Hana.Infrastructure.Catalog;
public sealed class CatalogAdminReceipt
{
 public Guid ActorId { get; set; }
 public Guid CommandId { get; set; }
 public Guid ResourceId { get; set; }
 public string Action { get; set; } = null!;
 public string Fingerprint { get; set; } = null!;
 public string ResultJson { get; set; } = null!;
 public DateTimeOffset CreatedAtUtc { get; set; }
}
