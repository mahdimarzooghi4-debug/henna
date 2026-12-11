namespace Hana.Infrastructure.Commerce;

// Seller-owned package metadata; not a delivery request or shipping commitment.
public sealed record MonoSellerProductPackagingProfile(Guid Id,Guid SellerId,Guid ProductId,
    string ShipmentModel,int BagCount,string LoadClass,decimal? EstimatedWeightKg,bool? Fragile,
    bool? Liquid,bool? KeepUpright,int? PackageCount,decimal? EstimatedVolumeM3,
    string? TemperatureClass,int Version,DateTimeOffset UpdatedAtUtc);
