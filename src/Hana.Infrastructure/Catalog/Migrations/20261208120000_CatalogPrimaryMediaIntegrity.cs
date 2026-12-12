using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hana.Infrastructure.Catalog.Migrations;

[DbContext(typeof(HanaCatalogDbContext))]
[Migration("20261208120000_CatalogPrimaryMediaIntegrity")]
public sealed class CatalogPrimaryMediaIntegrity : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>(
            name: "primary_media_asset_id", schema: "catalog", table: "products",
            type: "uuid", nullable: true);
        migrationBuilder.CreateIndex(
            name: "ix_catalog_products_primary_media_asset", schema: "catalog",
            table: "products", column: "primary_media_asset_id");
        migrationBuilder.AddForeignKey(
            name: "fk_catalog_products_primary_media_asset",
            schema: "catalog", table: "products", column: "primary_media_asset_id",
            principalSchema: "catalog", principalTable: "media_assets", principalColumn: "id",
            onDelete: ReferentialAction.Restrict);

        migrationBuilder.Sql("""
            CREATE FUNCTION catalog.guard_primary_media()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF NEW.primary_media_asset_id IS NULL THEN
                    RETURN NEW;
                END IF;
                IF NOT EXISTS (
                    SELECT 1 FROM catalog.media_assets a
                    JOIN catalog.media_reviews r ON r.asset_id = a.id
                    JOIN catalog.media_upload_intents i
                      ON i.uploader_id = a.uploaded_by_account_id
                     AND i.upload_key = a.upload_idempotency_key
                    WHERE a.id = NEW.primary_media_asset_id
                      AND a.product_id = NEW.id
                      AND a.review_status = 'APPROVED'
                      AND r.decision = 'APPROVED'
                      AND r.expected_revision::bigint + 1 = a.revision
                      AND r.reviewed_by_account_id = a.reviewed_by_account_id
                      AND r.reviewed_at_utc = a.reviewed_at_utc
                      AND r.reason IS NOT DISTINCT FROM a.review_reason
                      AND i.product_id = a.product_id AND i.object_key = a.object_key
                      AND i.content_type = a.content_type
                      AND i.content_sha256 = a.content_sha256
                      AND i.length_bytes = a.length_bytes
                ) THEN
                    RAISE EXCEPTION 'Primary media requires same-product approved lineage'
                        USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;

            CREATE TRIGGER catalog_primary_media_guard
            BEFORE INSERT OR UPDATE OF primary_media_asset_id, id ON catalog.products
            FOR EACH ROW EXECUTE FUNCTION catalog.guard_primary_media();

            CREATE FUNCTION catalog.attach_approved_media()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                UPDATE catalog.products SET primary_media_asset_id = NEW.id
                WHERE id = NEW.product_id;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Approved media product is absent'
                        USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;

            -- Recover Catalog 006: a NEW human approval attaches the image
            -- within the decision transaction. Replays and rejection do not.
            CREATE TRIGGER catalog_attach_approved_media
            AFTER UPDATE OF review_status ON catalog.media_assets
            FOR EACH ROW
            WHEN (OLD.review_status = 'PENDING_REVIEW' AND NEW.review_status = 'APPROVED')
            EXECUTE FUNCTION catalog.attach_approved_media();
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DROP TRIGGER catalog_attach_approved_media ON catalog.media_assets;
            DROP TRIGGER catalog_primary_media_guard ON catalog.products;
            DROP FUNCTION catalog.attach_approved_media();
            DROP FUNCTION catalog.guard_primary_media();
            """);
        migrationBuilder.DropForeignKey(
            name: "fk_catalog_products_primary_media_asset", schema: "catalog", table: "products");
        migrationBuilder.DropIndex(
            name: "ix_catalog_products_primary_media_asset", schema: "catalog", table: "products");
        migrationBuilder.DropColumn(
            name: "primary_media_asset_id", schema: "catalog", table: "products");
    }
}
