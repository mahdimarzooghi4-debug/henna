namespace Hana.Infrastructure.Commerce;

// Internal preparation contract; not a shipping commerce API resource.
public sealed record MonoSellerProductPackagingProfile(Guid Id,Guid SellerId,Guid ProductId,
    string ShipmentModel,int BagCount,string LoadClass,decimal? EstimatedWeightKg,bool? Fragile,
    bool? Liquid,bool? KeepUpright,int? PackageCount,decimal? EstimatedVolumeM3,
    string? TemperatureClass,int Version,DateTimeOffset UpdatedAtUtc);
