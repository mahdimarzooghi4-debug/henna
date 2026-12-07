using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hana.Infrastructure.Catalog.Migrations;

[DbContext(typeof(HanaCatalogDbContext))]
[Migration("20261207150000_CatalogMediaUploadIntents")]
public sealed class CatalogMediaUploadIntents : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "media_upload_intents", schema: "catalog",
            columns: table => new
            {
                uploader_id = table.Column<Guid>(type: "uuid", nullable: false),
                upload_key = table.Column<Guid>(type: "uuid", nullable: false),
                product_id = table.Column<Guid>(type: "uuid", nullable: false),
                object_key = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                content_type = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                content_sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                length_bytes = table.Column<long>(type: "bigint", nullable: false),
                width = table.Column<int>(type: "integer", nullable: false),
                height = table.Column<int>(type: "integer", nullable: false),
                reserved_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_media_upload_intents", x => new { x.uploader_id, x.upload_key });
                table.CheckConstraint("ck_catalog_media_intent_ids",
                    "uploader_id <> '00000000-0000-0000-0000-000000000000' AND upload_key <> '00000000-0000-0000-0000-000000000000' AND product_id <> '00000000-0000-0000-0000-000000000000'");
                table.CheckConstraint("ck_catalog_media_intent_type",
                    "content_type IN ('image/jpeg', 'image/png', 'image/webp')");
                table.CheckConstraint("ck_catalog_media_intent_hash",
                    "content_sha256 ~ '^[a-f0-9]{64}$'");
                table.CheckConstraint("ck_catalog_media_intent_length",
                    "length_bytes BETWEEN 1 AND 5242880");
                table.CheckConstraint("ck_catalog_media_intent_dimensions",
                    "width > 0 AND height > 0");
                table.ForeignKey("fk_catalog_media_intents_products",
                    x => x.product_id, principalSchema: "catalog",
                    principalTable: "products", principalColumn: "id",
                    onDelete: ReferentialAction.Restrict);
            });
        migrationBuilder.CreateIndex(
            name: "ix_catalog_media_intents_product", schema: "catalog",
            table: "media_upload_intents", column: "product_id");
        migrationBuilder.Sql("""
            CREATE FUNCTION catalog.reject_media_upload_intent_mutation()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION 'Catalog media upload intent is immutable'
                    USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER catalog_media_upload_intent_immutable
            BEFORE UPDATE OR DELETE ON catalog.media_upload_intents
            FOR EACH ROW EXECUTE FUNCTION catalog.reject_media_upload_intent_mutation();
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DROP TRIGGER catalog_media_upload_intent_immutable ON catalog.media_upload_intents;
            DROP FUNCTION catalog.reject_media_upload_intent_mutation();
            """);
        migrationBuilder.DropTable(name: "media_upload_intents", schema: "catalog");
    }
}
