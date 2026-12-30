using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
#nullable disable
namespace Hana.Infrastructure.Catalog.Migrations;

[DbContext(typeof(HanaCatalogDbContext))]
[Migration("20261230180000_CatalogAdminReferenceMetadata")]
public sealed class CatalogAdminReferenceMetadata : Migration
{
 protected override void Up(MigrationBuilder migrationBuilder)
 {
  migrationBuilder.Sql("""
   ALTER TABLE catalog.categories DROP CONSTRAINT ck_catalog_categories_state;
   ALTER TABLE catalog.categories ADD CONSTRAINT ck_catalog_categories_state CHECK(state IN ('DRAFT','PUBLISHED','DISABLED'));
   ALTER TABLE catalog.products DROP CONSTRAINT ck_catalog_products_state;
   ALTER TABLE catalog.products ADD CONSTRAINT ck_catalog_products_state CHECK(state IN ('DRAFT','PUBLISHED','DISABLED'));
   ALTER TABLE catalog.categories ADD COLUMN parent_id uuid NULL, ADD COLUMN sort_order integer NOT NULL DEFAULT 0, ADD COLUMN revision integer NOT NULL DEFAULT 1;
   ALTER TABLE catalog.categories ADD CONSTRAINT fk_catalog_categories_parent FOREIGN KEY(parent_id) REFERENCES catalog.categories(id) ON DELETE RESTRICT,
    ADD CONSTRAINT ck_catalog_categories_revision CHECK(revision>=1),
    ADD CONSTRAINT ck_catalog_categories_parent CHECK(parent_id IS NULL OR parent_id<>id),
    ADD CONSTRAINT ck_catalog_categories_sort CHECK(sort_order BETWEEN 0 AND 10000);
   CREATE INDEX ix_catalog_categories_parent ON catalog.categories(parent_id);
   ALTER TABLE catalog.products ADD COLUMN brand varchar(120), ADD COLUMN barcode varchar(64), ADD COLUMN pack_label varchar(80), ADD COLUMN revision integer NOT NULL DEFAULT 1;
   ALTER TABLE catalog.products ADD CONSTRAINT ck_catalog_products_revision CHECK(revision>=1),
    ADD CONSTRAINT ck_catalog_products_metadata CHECK((brand IS NULL OR length(btrim(brand)) BETWEEN 1 AND 120) AND (barcode IS NULL OR length(btrim(barcode)) BETWEEN 1 AND 64) AND (pack_label IS NULL OR length(btrim(pack_label)) BETWEEN 1 AND 80));
   CREATE UNIQUE INDEX ux_catalog_products_barcode ON catalog.products(barcode) WHERE barcode IS NOT NULL;
   CREATE FUNCTION catalog.bump_reference_revision() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF TG_TABLE_NAME='products' THEN
       IF ROW(NEW.name,NEW.category_id,NEW.kind,NEW.description,NEW.brand,NEW.barcode,NEW.pack_label,NEW.unit_name,NEW.quantity_scale,NEW.state)
          IS DISTINCT FROM ROW(OLD.name,OLD.category_id,OLD.kind,OLD.description,OLD.brand,OLD.barcode,OLD.pack_label,OLD.unit_name,OLD.quantity_scale,OLD.state) THEN
         NEW.revision=OLD.revision+1;
       ELSE NEW.revision=OLD.revision; END IF;
     ELSE
       IF ROW(NEW.name,NEW.slug,NEW.parent_id,NEW.sort_order,NEW.state)
          IS DISTINCT FROM ROW(OLD.name,OLD.slug,OLD.parent_id,OLD.sort_order,OLD.state) THEN NEW.revision=OLD.revision+1;
       ELSE NEW.revision=OLD.revision; END IF;
     END IF;
     RETURN NEW;
   END $$;
   CREATE TRIGGER catalog_category_reference_revision BEFORE UPDATE ON catalog.categories FOR EACH ROW EXECUTE FUNCTION catalog.bump_reference_revision();
   CREATE TRIGGER catalog_product_reference_revision BEFORE UPDATE ON catalog.products FOR EACH ROW EXECUTE FUNCTION catalog.bump_reference_revision();
   CREATE TABLE catalog.admin_receipts(
     actor_id uuid NOT NULL, command_id uuid NOT NULL, resource_id uuid NOT NULL, action varchar(64) NOT NULL, fingerprint varchar(64) NOT NULL, result_json jsonb NOT NULL, created_at_utc timestamptz NOT NULL,
     CONSTRAINT "PK_admin_receipts" PRIMARY KEY(actor_id,command_id));
   CREATE INDEX ix_catalog_admin_receipt_resource ON catalog.admin_receipts(resource_id);
   CREATE FUNCTION catalog.guard_admin_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Catalog administrative receipts are append only' USING ERRCODE='23514'; END $$;
   CREATE TRIGGER catalog_admin_receipt_immutable BEFORE UPDATE OR DELETE ON catalog.admin_receipts FOR EACH ROW EXECUTE FUNCTION catalog.guard_admin_receipt();
   """);
 }
 protected override void Down(MigrationBuilder migrationBuilder)
 {
  migrationBuilder.Sql("""
   DROP TABLE catalog.admin_receipts;
   DROP FUNCTION catalog.guard_admin_receipt();
   DROP TRIGGER catalog_product_reference_revision ON catalog.products;
   DROP TRIGGER catalog_category_reference_revision ON catalog.categories;
   DROP FUNCTION catalog.bump_reference_revision();
   DROP INDEX catalog.ux_catalog_products_barcode;
   DROP INDEX catalog.ix_catalog_categories_parent;
   ALTER TABLE catalog.products DROP CONSTRAINT ck_catalog_products_revision, DROP CONSTRAINT ck_catalog_products_metadata;
   ALTER TABLE catalog.products DROP COLUMN brand, DROP COLUMN barcode, DROP COLUMN pack_label, DROP COLUMN revision;
   ALTER TABLE catalog.categories DROP CONSTRAINT fk_catalog_categories_parent, DROP CONSTRAINT ck_catalog_categories_revision, DROP CONSTRAINT ck_catalog_categories_parent, DROP CONSTRAINT ck_catalog_categories_sort;
   ALTER TABLE catalog.categories DROP COLUMN parent_id, DROP COLUMN sort_order, DROP COLUMN revision;
   ALTER TABLE catalog.products DROP CONSTRAINT ck_catalog_products_state;
   UPDATE catalog.products SET state='DRAFT' WHERE state='DISABLED';
   ALTER TABLE catalog.products ADD CONSTRAINT ck_catalog_products_state CHECK(state IN ('DRAFT','PUBLISHED'));
   ALTER TABLE catalog.categories DROP CONSTRAINT ck_catalog_categories_state;
   UPDATE catalog.categories SET state='DRAFT' WHERE state='DISABLED';
   ALTER TABLE catalog.categories ADD CONSTRAINT ck_catalog_categories_state CHECK(state IN ('DRAFT','PUBLISHED'));
   """);
 }
}
