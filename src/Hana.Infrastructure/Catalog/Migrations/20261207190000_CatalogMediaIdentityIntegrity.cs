using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hana.Infrastructure.Catalog.Migrations;

[DbContext(typeof(HanaCatalogDbContext))]
[Migration("20261207190000_CatalogMediaIdentityIntegrity")]
public sealed class CatalogMediaIdentityIntegrity : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Existing rows are not backfilled, deleted or deemed verified. Any
        // subsequent mutation requires a matching immutable upload intent.
        migrationBuilder.Sql("""
            CREATE FUNCTION catalog.enforce_media_asset_identity()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF TG_OP = 'DELETE' THEN
                    RAISE EXCEPTION 'Catalog media deletion is not admitted'
                        USING ERRCODE = '23514';
                END IF;

                IF TG_OP = 'UPDATE' THEN
                    IF ROW(NEW.id, NEW.product_id, NEW.object_key, NEW.content_type,
                           NEW.content_sha256, NEW.length_bytes,
                           NEW.uploaded_by_account_id, NEW.upload_idempotency_key,
                           NEW.uploaded_at_utc)
                       IS DISTINCT FROM
                       ROW(OLD.id, OLD.product_id, OLD.object_key, OLD.content_type,
                           OLD.content_sha256, OLD.length_bytes,
                           OLD.uploaded_by_account_id, OLD.upload_idempotency_key,
                           OLD.uploaded_at_utc) THEN
                        RAISE EXCEPTION 'Catalog media asset identity is immutable'
                            USING ERRCODE = '23514';
                    END IF;
                ELSIF NEW.review_status IS DISTINCT FROM 'PENDING_REVIEW'
                   OR NEW.revision IS DISTINCT FROM 1
                   OR NEW.reviewed_by_account_id IS NOT NULL
                   OR NEW.reviewed_at_utc IS NOT NULL
                   OR NEW.review_reason IS NOT NULL THEN
                    RAISE EXCEPTION 'New catalog media must await review'
                        USING ERRCODE = '23514';
                END IF;

                IF NOT EXISTS (
                    SELECT 1 FROM catalog.media_upload_intents i
                    WHERE i.uploader_id = NEW.uploaded_by_account_id
                      AND i.upload_key = NEW.upload_idempotency_key
                      AND i.product_id = NEW.product_id
                      AND i.object_key = NEW.object_key
                      AND i.content_type = NEW.content_type
                      AND i.content_sha256 = NEW.content_sha256
                      AND i.length_bytes = NEW.length_bytes
                ) THEN
                    RAISE EXCEPTION 'Catalog media asset lacks matching upload intent'
                        USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER catalog_media_asset_identity
            BEFORE INSERT OR UPDATE OR DELETE ON catalog.media_assets
            FOR EACH ROW EXECUTE FUNCTION catalog.enforce_media_asset_identity();
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DROP TRIGGER catalog_media_asset_identity ON catalog.media_assets;
            DROP FUNCTION catalog.enforce_media_asset_identity();
            """);
    }
}
