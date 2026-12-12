using Microsoft.EntityFrameworkCore;
using System.Data;

namespace Hana.Infrastructure.Catalog;

public sealed record CatalogMediaReviewDecision(
    Guid AssetId, Guid ReviewId, int Revision, string Decision,
    Guid ReviewerId, string? Reason, DateTimeOffset ReviewedAtUtc);

public sealed class CatalogMediaReviewConflictException()
    : InvalidOperationException("Catalog media review conflicts with the current state or idempotency key.");

/// <summary>Internal human-decision persistence only. Caller must enforce
/// authenticated ADMIN authority and supply the actual human decision.
/// No primary-image selection, public exposure, or automatic approval.</summary>
public sealed class CatalogMediaReviewService(HanaCatalogDbContext db)
{
    public async Task<CatalogMediaReviewDecision> ReviewAsync(
        Guid assetId, Guid reviewerId, Guid reviewKey, int expectedRevision,
        string decision, string? reason, CancellationToken cancellationToken)
    {
        if (assetId == Guid.Empty || reviewerId == Guid.Empty || reviewKey == Guid.Empty ||
            expectedRevision < 1 || expectedRevision == int.MaxValue ||
            decision is not (CatalogMediaReviewStates.Approved or CatalogMediaReviewStates.Rejected) ||
            reason?.Length > 1000 || reason?.Contains('\0') == true ||
            (decision == CatalogMediaReviewStates.Rejected && string.IsNullOrWhiteSpace(reason)))
            throw new ArgumentException("Catalog media review input is invalid.");

        var normalized = reason?.Trim();
        if (db.Database.CurrentTransaction is not null ||
            System.Transactions.Transaction.Current is not null)
            throw new InvalidOperationException("Review requires its own transaction.");

        await using var tx = await db.Database.BeginTransactionAsync(
            IsolationLevel.ReadCommitted, cancellationToken);

        // Serialize decisions for the same asset. Materialize before querying
        // history so an exact concurrent retry can see the committed winner.
        var locked = await db.MediaAssets.FromSqlInterpolated(
            $"SELECT * FROM catalog.media_assets WHERE id={assetId} FOR UPDATE")
            .AsNoTracking().ToListAsync(cancellationToken);
        var asset = locked.SingleOrDefault();
        var prior = await db.MediaReviews.AsNoTracking().SingleOrDefaultAsync(
            x => x.IdempotencyKey == reviewKey, cancellationToken);
        if (prior is not null)
        {
            if (asset is null || prior.AssetId != assetId ||
                prior.ExpectedRevision != expectedRevision || prior.Decision != decision ||
                prior.Reason != normalized || prior.ReviewedByAccountId != reviewerId ||
                asset.ReviewStatus != prior.Decision || asset.Revision != prior.ExpectedRevision + 1 ||
                asset.ReviewedByAccountId != prior.ReviewedByAccountId ||
                asset.ReviewedAtUtc != prior.ReviewedAtUtc || asset.ReviewReason != prior.Reason)
                throw new CatalogMediaReviewConflictException();
            await tx.CommitAsync(cancellationToken);
            return Result(prior);
        }

        if (asset is null || asset.ReviewStatus != CatalogMediaReviewStates.Pending ||
            asset.Revision != expectedRevision)
            throw new CatalogMediaReviewConflictException();

        var reviewId = Guid.NewGuid();
        // Insert history first. A cross-asset idempotency-key collision cannot
        // authorize a second decision. PostgreSQL enforces both unique keys.
        var inserted = await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO catalog.media_reviews
                (id, asset_id, expected_revision, decision, reason,
                 reviewed_by_account_id, idempotency_key, reviewed_at_utc)
            VALUES ({reviewId},{assetId},{expectedRevision},{decision},{normalized},
                    {reviewerId},{reviewKey},CURRENT_TIMESTAMP)
            ON CONFLICT DO NOTHING
            """, cancellationToken);
        if (inserted != 1)
            throw new CatalogMediaReviewConflictException();

        var recorded = await db.MediaReviews.AsNoTracking().SingleAsync(
            x => x.Id == reviewId, cancellationToken);
        var changed = await db.MediaAssets.Where(x => x.Id == assetId &&
            x.ReviewStatus == CatalogMediaReviewStates.Pending &&
            x.Revision == expectedRevision).ExecuteUpdateAsync(setters => setters
                .SetProperty(x => x.ReviewStatus, decision)
                .SetProperty(x => x.Revision, expectedRevision + 1)
                .SetProperty(x => x.ReviewedByAccountId, reviewerId)
                .SetProperty(x => x.ReviewedAtUtc, recorded.ReviewedAtUtc)
                .SetProperty(x => x.ReviewReason, normalized), cancellationToken);
        if (changed != 1)
            throw new CatalogMediaReviewConflictException();

        await tx.CommitAsync(cancellationToken);
        return Result(recorded);
    }

    private static CatalogMediaReviewDecision Result(CatalogMediaReviewRecord review) =>
        new(review.AssetId, review.Id, review.ExpectedRevision + 1, review.Decision,
            review.ReviewedByAccountId, review.Reason, review.ReviewedAtUtc);
}
