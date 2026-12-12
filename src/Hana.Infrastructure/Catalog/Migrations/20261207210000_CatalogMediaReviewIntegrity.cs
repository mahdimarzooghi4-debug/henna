using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hana.Infrastructure.Catalog.Migrations;

[DbContext(typeof(HanaCatalogDbContext))]
[Migration("20261207210000_CatalogMediaReviewIntegrity")]
public sealed class CatalogMediaReviewIntegrity : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            CREATE FUNCTION catalog.guard_media_review_insert()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF NEW.id = '00000000-0000-0000-0000-000000000000'
                   OR NEW.idempotency_key = '00000000-0000-0000-0000-000000000000'
                   OR NEW.reviewed_by_account_id = '00000000-0000-0000-0000-000000000000'
                   OR NEW.expected_revision = 2147483647 THEN
                    RAISE EXCEPTION 'Invalid media review identity or revision'
                        USING ERRCODE = '23514';
                END IF;
                PERFORM 1 FROM catalog.media_assets a
                WHERE a.id = NEW.asset_id AND a.review_status = 'PENDING_REVIEW'
                  AND a.revision = NEW.expected_revision
                FOR UPDATE;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Catalog media is not awaiting this review'
                        USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;

            CREATE FUNCTION catalog.guard_media_review_transition()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF ROW(NEW.review_status, NEW.revision, NEW.reviewed_by_account_id,
                       NEW.reviewed_at_utc, NEW.review_reason)
                   IS NOT DISTINCT FROM
                   ROW(OLD.review_status, OLD.revision, OLD.reviewed_by_account_id,
                       OLD.reviewed_at_utc, OLD.review_reason) THEN
                    RETURN NEW;
                END IF;
                IF OLD.review_status <> 'PENDING_REVIEW'
                   OR NEW.review_status NOT IN ('APPROVED','REJECTED')
                   OR NEW.revision::bigint <> OLD.revision::bigint + 1
                   OR NOT EXISTS (
                       SELECT 1 FROM catalog.media_reviews r
                       WHERE r.asset_id = NEW.id
                         AND r.expected_revision = OLD.revision
                         AND r.decision = NEW.review_status
                         AND r.reviewed_by_account_id = NEW.reviewed_by_account_id
                         AND r.reviewed_at_utc = NEW.reviewed_at_utc
                         AND r.reason IS NOT DISTINCT FROM NEW.review_reason
                   ) THEN
                    RAISE EXCEPTION 'Catalog media transition requires matching review history'
                        USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;

            CREATE FUNCTION catalog.guard_media_review_completion()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM catalog.media_assets a
                    WHERE a.id = NEW.asset_id
                      AND a.revision::bigint = NEW.expected_revision::bigint + 1
                      AND a.review_status = NEW.decision
                      AND a.reviewed_by_account_id = NEW.reviewed_by_account_id
                      AND a.reviewed_at_utc = NEW.reviewed_at_utc
                      AND a.review_reason IS NOT DISTINCT FROM NEW.reason
                ) THEN
                    RAISE EXCEPTION 'Catalog media review must complete in the same transaction'
                        USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;

            CREATE TRIGGER catalog_media_review_insert_guard
            BEFORE INSERT ON catalog.media_reviews
            FOR EACH ROW EXECUTE FUNCTION catalog.guard_media_review_insert();

            CREATE TRIGGER catalog_media_review_transition_guard
            BEFORE UPDATE ON catalog.media_assets
            FOR EACH ROW EXECUTE FUNCTION catalog.guard_media_review_transition();

            CREATE CONSTRAINT TRIGGER catalog_media_review_completion
            AFTER INSERT ON catalog.media_reviews
            DEFERRABLE INITIALLY DEFERRED
            FOR EACH ROW EXECUTE FUNCTION catalog.guard_media_review_completion();
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DROP TRIGGER catalog_media_review_completion ON catalog.media_reviews;
            DROP TRIGGER catalog_media_review_transition_guard ON catalog.media_assets;
            DROP TRIGGER catalog_media_review_insert_guard ON catalog.media_reviews;
            DROP FUNCTION catalog.guard_media_review_completion();
            DROP FUNCTION catalog.guard_media_review_transition();
            DROP FUNCTION catalog.guard_media_review_insert();
            """);
    }
}
