using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;

namespace Hana.Infrastructure.Commerce.Migrations;

[DbContext(typeof(HanaCommerceDbContext))]
public sealed class HanaCommerceDbContextModelSnapshot : ModelSnapshot
{
    protected override void BuildModel(ModelBuilder b)
    {
        b.HasDefaultSchema("commerce");
        b.HasAnnotation("ProductVersion", "10.0.0");
        b.HasAnnotation("Relational:MaxIdentifierLength", 63);
        b.UseIdentityByDefaultColumns();

        b.Entity("Hana.Infrastructure.Commerce.CommerceDocument", e =>
        {
            e.Property<Guid>("Id").ValueGeneratedNever().HasColumnType("uuid");
            e.Property<Guid>("OwnerId").HasColumnType("uuid");
            e.Property<string>("Kind").IsRequired().HasMaxLength(32).HasColumnType("character varying(32)");
            e.Property<string>("Body").IsRequired().HasColumnType("jsonb");
            e.Property<int>("Revision").IsConcurrencyToken().HasColumnType("integer");
            e.HasKey("Id");
            e.HasIndex("Kind", "OwnerId", "Id");
            e.ToTable("documents", "commerce", t =>
                t.HasCheckConstraint("ck_document_revision", "\"Revision\" > 0"));
        });
        b.Entity("Hana.Infrastructure.Commerce.CommerceCommandReceipt", e =>
        {
            e.Property<Guid>("ActorId").HasColumnType("uuid");
            e.Property<Guid>("CommandId").HasColumnType("uuid");
            e.Property<string>("Fingerprint").IsRequired().HasMaxLength(64).HasColumnType("character varying(64)");
            e.Property<string>("ResultJson").IsRequired().HasColumnType("jsonb");
            e.Property<DateTimeOffset>("CreatedAtUtc").HasColumnType("timestamp with time zone");
            e.HasKey("ActorId", "CommandId");
            e.ToTable("command_receipts", "commerce");
        });
        b.Entity("Hana.Infrastructure.Commerce.CommerceJournal", e =>
        {
            e.Property<Guid>("Id").ValueGeneratedNever().HasColumnType("uuid");
            e.Property<Guid>("ActorId").HasColumnType("uuid");
            e.Property<Guid>("CommandId").HasColumnType("uuid");
            e.Property<Guid>("ResourceId").HasColumnType("uuid");
            e.Property<string>("Event").IsRequired().HasMaxLength(64).HasColumnType("character varying(64)");
            e.Property<string>("Body").IsRequired().HasColumnType("jsonb");
            e.Property<DateTimeOffset>("CreatedAtUtc").HasColumnType("timestamp with time zone");
            e.HasKey("Id");
            e.HasIndex("ResourceId", "CreatedAtUtc");
            e.ToTable("journal", "commerce");
        });
        b.Entity("Hana.Infrastructure.External.MonoDeliveryCorrelation", e =>
        {
            e.Property<Guid>("OrderId").ValueGeneratedNever().HasColumnType("uuid");
            e.Property<string>("DeliveryRequestId").HasMaxLength(64).HasColumnType("character varying(64)");
            e.Property<string>("IdempotencyKey").IsRequired().HasMaxLength(128).HasColumnType("character varying(128)");
            e.Property<string>("MissionId").HasMaxLength(64).HasColumnType("character varying(64)");
            e.Property<string>("RequestFingerprint").HasMaxLength(64).HasColumnType("character varying(64)");
            e.Property<string>("ExternalReference").HasMaxLength(32).HasColumnType("character varying(32)");
            e.Property<DateTimeOffset>("PreparedAtUtc").HasColumnType("timestamp with time zone");
            e.Property<int>("Revision").IsConcurrencyToken().HasColumnType("integer");
            e.Property<string>("State").IsRequired().HasMaxLength(32).HasColumnType("character varying(32)");
            e.Property<DateTimeOffset>("UpdatedAtUtc").HasColumnType("timestamp with time zone");
            e.HasKey("OrderId");
            e.HasIndex("DeliveryRequestId").IsUnique();
            e.HasIndex("IdempotencyKey").IsUnique();
            e.HasIndex("MissionId").IsUnique();
            e.ToTable("mono_delivery_correlations", "commerce", t =>
            {
                t.HasCheckConstraint("ck_mono_delivery_correlation_state_shape",
                    "(\"State\" = 'PREPARED' AND \"DeliveryRequestId\" IS NULL AND \"MissionId\" IS NULL) OR (\"State\" = 'REQUEST_RECEIVED' AND \"DeliveryRequestId\" IS NOT NULL AND \"MissionId\" IS NULL) OR (\"State\" = 'MISSION_LINKED' AND \"DeliveryRequestId\" IS NOT NULL AND \"MissionId\" IS NOT NULL)");
                t.HasCheckConstraint("ck_mono_delivery_correlation_request_intent",
                    "\"DeliveryRequestId\" IS NULL OR \"RequestFingerprint\" IS NOT NULL");
                t.HasCheckConstraint("ck_mono_delivery_correlation_revision",
                    "\"Revision\" > 0");
                t.HasCheckConstraint("ck_mono_delivery_request_fingerprint",
                    "\"RequestFingerprint\" IS NULL OR (length(\"RequestFingerprint\") = 64 AND \"RequestFingerprint\" !~ '[^0-9a-f]')");
                t.HasCheckConstraint("ck_mono_delivery_correlation_state",
                    "\"State\" IN ('PREPARED','REQUEST_RECEIVED','MISSION_LINKED')");
            });
        });
        b.Entity("Hana.Infrastructure.External.MonoSellerBranchMapping", e =>
        {
            e.Property<Guid>("SellerId").ValueGeneratedNever().HasColumnType("uuid");
            e.Property<string>("MonoBranchId").IsRequired().HasMaxLength(35).HasColumnType("character varying(35)");
            e.Property<int>("Revision").IsConcurrencyToken().HasColumnType("integer");
            e.Property<DateTimeOffset>("UpdatedAtUtc").HasColumnType("timestamp with time zone");
            e.Property<Guid>("UpdatedByAccountId").HasColumnType("uuid");
            e.HasKey("SellerId");
            e.HasIndex("MonoBranchId");
            e.ToTable("mono_seller_branch_mappings", "commerce", t =>
            {
                t.HasCheckConstraint("ck_mono_seller_branch_mapping_id",
                    "length(\"MonoBranchId\") = 35 AND left(\"MonoBranchId\", 3) = 'br_' AND substring(\"MonoBranchId\" from 4) !~ '[^0-9a-f]'");
                t.HasCheckConstraint("ck_mono_seller_branch_mapping_revision",
                    "\"Revision\" > 0");
            });
        });
    }
}
