using Hana.Infrastructure.External;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Commerce;

// Versioned aggregate documents; writes go through CommerceService's atomic command boundary.
public sealed class CommerceDocument
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
    public string Kind { get; set; } = "";
    public string Body { get; set; } = "";
    public int Revision { get; set; }
}

public sealed class CommerceCommandReceipt
{
    public Guid ActorId { get; set; }
    public Guid CommandId { get; set; }
    public string Fingerprint { get; set; } = "";
    public string ResultJson { get; set; } = "";
    public DateTimeOffset CreatedAtUtc { get; set; }
}

public sealed class CommerceJournal
{
    public Guid Id { get; set; }
    public Guid ActorId { get; set; }
    public Guid CommandId { get; set; }
    public Guid ResourceId { get; set; }
    public string Event { get; set; } = "";
    public string Body { get; set; } = "";
    public DateTimeOffset CreatedAtUtc { get; set; }
}

public sealed class HanaCommerceDbContext(
    DbContextOptions<HanaCommerceDbContext> options) : DbContext(options)
{
    public DbSet<CommerceDocument> Documents => Set<CommerceDocument>();
    public DbSet<CommerceCommandReceipt> Receipts => Set<CommerceCommandReceipt>();
    public DbSet<CommerceJournal> Journal => Set<CommerceJournal>();
    public DbSet<MonoDeliveryCorrelation> MonoDeliveryCorrelations => Set<MonoDeliveryCorrelation>();
    public DbSet<MonoSellerBranchMapping> MonoSellerBranchMappings => Set<MonoSellerBranchMapping>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.HasDefaultSchema("commerce");
        b.Entity<CommerceDocument>(e =>
        {
            e.ToTable("documents", t =>
                t.HasCheckConstraint("ck_document_revision", "\"Revision\" > 0"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Kind).HasMaxLength(32).IsRequired();
            e.Property(x => x.Body).HasColumnType("jsonb").IsRequired();
            e.Property(x => x.Revision).IsConcurrencyToken();
            e.HasIndex(x => new { x.Kind, x.OwnerId, x.Id });
        });
        b.Entity<CommerceCommandReceipt>(e =>
        {
            e.ToTable("command_receipts");
            e.HasKey(x => new { x.ActorId, x.CommandId });
            e.Property(x => x.Fingerprint).HasMaxLength(64).IsRequired();
            e.Property(x => x.ResultJson).HasColumnType("jsonb").IsRequired();
        });
        b.Entity<CommerceJournal>(e =>
        {
            e.ToTable("journal");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Event).HasMaxLength(64).IsRequired();
            e.Property(x => x.Body).HasColumnType("jsonb").IsRequired();
            e.HasIndex(x => new { x.ResourceId, x.CreatedAtUtc });
        });
        b.Entity<MonoDeliveryCorrelation>(e =>
        {
            e.ToTable("mono_delivery_correlations", t =>
            {
                t.HasCheckConstraint("ck_mono_delivery_correlation_state",
                    "\"State\" IN ('PREPARED','REQUEST_RECEIVED','MISSION_LINKED')");
                t.HasCheckConstraint("ck_mono_delivery_correlation_revision",
                    "\"Revision\" > 0");
                t.HasCheckConstraint("ck_mono_delivery_correlation_state_shape",
                    "(\"State\" = 'PREPARED' AND \"DeliveryRequestId\" IS NULL AND \"MissionId\" IS NULL) OR (\"State\" = 'REQUEST_RECEIVED' AND \"DeliveryRequestId\" IS NOT NULL AND \"MissionId\" IS NULL) OR (\"State\" = 'MISSION_LINKED' AND \"DeliveryRequestId\" IS NOT NULL AND \"MissionId\" IS NOT NULL)");
                t.HasCheckConstraint("ck_mono_delivery_correlation_request_intent",
                    "\"DeliveryRequestId\" IS NULL OR \"RequestFingerprint\" IS NOT NULL");
                t.HasCheckConstraint("ck_mono_delivery_request_fingerprint",
                    "\"RequestFingerprint\" IS NULL OR (length(\"RequestFingerprint\") = 64 AND \"RequestFingerprint\" !~ '[^0-9a-f]')");
            });
            e.HasKey(x => x.OrderId);
            e.Property(x => x.OrderId).ValueGeneratedNever();
            e.Property(x => x.IdempotencyKey).HasMaxLength(128).IsRequired();
            e.Property(x => x.State).HasMaxLength(32).IsRequired();
            e.Property(x => x.DeliveryRequestId).HasMaxLength(64);
            e.Property(x => x.MissionId).HasMaxLength(64);
            e.Property(x => x.RequestFingerprint).HasMaxLength(64);
            e.Property(x => x.ExternalReference).HasMaxLength(32);
            e.Property(x => x.PreparedAtUtc).IsRequired();
            e.Property(x => x.UpdatedAtUtc).IsRequired();
            e.Property(x => x.Revision).IsConcurrencyToken();
            e.HasIndex(x => x.IdempotencyKey).IsUnique();
            e.HasIndex(x => x.DeliveryRequestId).IsUnique();
            e.HasIndex(x => x.MissionId).IsUnique();
        });
        b.Entity<MonoSellerBranchMapping>(e =>
        {
            e.ToTable("mono_seller_branch_mappings", t =>
            {
                t.HasCheckConstraint("ck_mono_seller_branch_mapping_revision",
                    "\"Revision\" > 0");
                t.HasCheckConstraint("ck_mono_seller_branch_mapping_id",
                    "length(\"MonoBranchId\") = 35 AND left(\"MonoBranchId\", 3) = 'br_' AND substring(\"MonoBranchId\" from 4) !~ '[^0-9a-f]'");
            });
            e.HasKey(x => x.SellerId);
            e.Property(x => x.SellerId).ValueGeneratedNever();
            e.Property(x => x.MonoBranchId).HasMaxLength(35).IsRequired();
            e.Property(x => x.Revision).IsConcurrencyToken();
            e.Property(x => x.UpdatedByAccountId).IsRequired();
            e.Property(x => x.UpdatedAtUtc).IsRequired();
            e.HasIndex(x => x.MonoBranchId);
        });
    }

    private void ValidateWrites()
    {
        ChangeTracker.DetectChanges();
        if(ChangeTracker.Entries<CommerceDocument>().Any(e=>(e.State is EntityState.Modified or EntityState.Deleted)&&(e.Entity.Kind==HanaSponsoredBnpl.ContractKind||e.OriginalValues.GetValue<string>(nameof(CommerceDocument.Kind))==HanaSponsoredBnpl.ContractKind)))
            throw new InvalidOperationException("Sponsored BNPL contract versions are immutable.");
        if (ChangeTracker.Entries().Any(e =>
            (e.Entity is CommerceJournal or CommerceCommandReceipt)
            && (e.State is EntityState.Modified or EntityState.Deleted)))
            throw new InvalidOperationException("Commerce journal and receipts are append-only.");
        if(ChangeTracker.Entries<CommerceDocument>().Any(e=>
            (e.State is EntityState.Modified or EntityState.Deleted)&&
            (e.Entity.Kind is "MONO_PARTNERSHIP_HISTORY" or "MONO_FARE_EVIDENCE" or "MONO_DELIVERY_EVIDENCE" or "MONO_FUNDING_EVIDENCE" or "MONO_PARTNERSHIP_INTENT" or "BNPL_POLICY_VERSION" or "BNPL_SELLER_ACCEPTANCE" or "BNPL_PAYMENT_EVIDENCE" or "BNPL_REFUND_EVIDENCE" or "BNPL_FEE_ASSESSMENT" or "BNPL_FEE_REVERSAL" ||
             e.OriginalValues.GetValue<string>(nameof(CommerceDocument.Kind)) is "MONO_PARTNERSHIP_HISTORY" or "MONO_FARE_EVIDENCE" or "MONO_DELIVERY_EVIDENCE" or "MONO_FUNDING_EVIDENCE" or "MONO_PARTNERSHIP_INTENT" or "BNPL_POLICY_VERSION" or "BNPL_SELLER_ACCEPTANCE" or "BNPL_PAYMENT_EVIDENCE" or "BNPL_REFUND_EVIDENCE" or "BNPL_FEE_ASSESSMENT" or "BNPL_FEE_REVERSAL")))
            throw new InvalidOperationException("Mono and BNPL financial evidence and prepared intents are append-only.");
        if(ChangeTracker.Entries<CommerceDocument>().Any(e=>
            (e.State is EntityState.Modified or EntityState.Deleted)&&
            (e.Entity.Kind is "ORG_TICKET_MESSAGE" or "ORG_NOTIFICATION" or "ORG_NOTIFICATION_READ" ||
             e.OriginalValues.GetValue<string>(nameof(CommerceDocument.Kind)) is "ORG_TICKET_MESSAGE" or "ORG_NOTIFICATION" or "ORG_NOTIFICATION_READ")))
            throw new InvalidOperationException("Organization messages and notification history are append-only.");
        if(ChangeTracker.Entries<CommerceDocument>().Any(e=>
            (e.State is EntityState.Modified or EntityState.Deleted)&&
            (e.Entity.Kind is SellerSettlementCycleEvidence.CycleKind or SellerSettlementCycleEvidence.CheckpointKind or SellerDailyPayoutEngine.Kind or SellerPayoutAttemptPolicy.AttemptKind or SellerPayoutAttemptPolicy.ConfirmationKind||
             e.OriginalValues.GetValue<string>(nameof(CommerceDocument.Kind)) is SellerSettlementCycleEvidence.CycleKind or SellerSettlementCycleEvidence.CheckpointKind or SellerDailyPayoutEngine.Kind or SellerPayoutAttemptPolicy.AttemptKind or SellerPayoutAttemptPolicy.ConfirmationKind)))
            throw new InvalidOperationException("Settlement cutoff evidence, cycle records, daily payouts, reservations and bank confirmation snapshots are append-only.");
        if(ChangeTracker.Entries<CommerceDocument>().Any(e=>
            (e.State is EntityState.Modified or EntityState.Deleted)&&
            (e.Entity.Kind is BuyerExternalPaymentReceiptLedger.IntentKind or BuyerExternalPaymentReceiptLedger.ReceiptKind||
             e.OriginalValues.GetValue<string>(nameof(CommerceDocument.Kind)) is BuyerExternalPaymentReceiptLedger.IntentKind or BuyerExternalPaymentReceiptLedger.ReceiptKind)))
            throw new InvalidOperationException("External payment intent and confirmation evidence are append-only.");
        if(ChangeTracker.Entries<CommerceDocument>().Any(e=>
            (e.State is EntityState.Modified or EntityState.Deleted)&&
            (e.Entity.Kind is HennaSpecialOfferContract.PlanKind or HennaSpecialOfferContract.ReservationKind or HennaSpecialOfferContract.PayableKind||
             e.OriginalValues.GetValue<string>(nameof(CommerceDocument.Kind)) is HennaSpecialOfferContract.PlanKind or HennaSpecialOfferContract.ReservationKind or HennaSpecialOfferContract.PayableKind)))
            throw new InvalidOperationException("Hena special offer versions, reservations and payable evidence are append-only.");
        if(ChangeTracker.Entries<CommerceDocument>().Any(e=>
            (e.State is EntityState.Modified or EntityState.Deleted)&&
            (e.Entity.Kind is CouponConsumptionLedger.ApprovedQuoteKind or CouponConsumptionLedger.ConsumptionKind or CouponConsumptionLedger.RestorationKind||
             e.OriginalValues.GetValue<string>(nameof(CommerceDocument.Kind)) is CouponConsumptionLedger.ApprovedQuoteKind or CouponConsumptionLedger.ConsumptionKind or CouponConsumptionLedger.RestorationKind)))
            throw new InvalidOperationException("Coupon approval, consumption and restoration are append-only.");
    }

    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        ValidateWrites();
        return base.SaveChanges(acceptAllChangesOnSuccess);
    }

    public override Task<int> SaveChangesAsync(
        bool acceptAllChangesOnSuccess, CancellationToken ct = default)
    {
        ValidateWrites();
        return base.SaveChangesAsync(acceptAllChangesOnSuccess, ct);
    }
}
