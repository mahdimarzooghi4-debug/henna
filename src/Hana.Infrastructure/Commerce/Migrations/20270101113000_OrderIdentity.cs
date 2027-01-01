using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Hana.Infrastructure.Commerce.Migrations;

[DbContext(typeof(HanaCommerceDbContext))]
[Migration("20270101113000_OrderIdentity")]
public sealed class OrderIdentityMigration:Migration
{
 protected override void Up(MigrationBuilder b)
 {
  b.AddColumn<string>(name:"ExternalReference",schema:"commerce",table:"mono_delivery_correlations",type:"character varying(32)",maxLength:32,nullable:true);
  // Legacy correlation rows are intentionally null: their original UUID
  // request digests must not be recomputed using the new numeric code.
  b.Sql("""
   LOCK TABLE commerce.documents IN ACCESS EXCLUSIVE MODE;

   CREATE UNIQUE INDEX ux_order_tracking_code ON commerce.documents (("Body"->>'TrackingCode'))
    WHERE "Kind"='ORDER' AND "Body"->>'TrackingCode' IS NOT NULL;
   CREATE UNIQUE INDEX ux_purchase_invoice_number ON commerce.documents (("Body"->>'Number'))
    WHERE "Kind"='PURCHASE_INVOICE';
   CREATE UNIQUE INDEX ux_purchase_invoice_order ON commerce.documents (("Body"->>'OrderId'))
    WHERE "Kind"='PURCHASE_INVOICE';

   -- Existing random UUIDs are not public codes. Generate independent
   -- random numbers without rewriting order UUIDs, state, prices or invoice
   -- numbers. gen_random_uuid() is built in on supported PostgreSQL versions.
   DO $$
   DECLARE o record; candidate text; attempts integer;
   BEGIN
    FOR o IN SELECT "Id" FROM commerce.documents
       WHERE "Kind"='ORDER' AND "Body"->>'TrackingCode' IS NULL ORDER BY "Id"
    LOOP
     attempts:=0;
     LOOP
      attempts:=attempts+1;
      IF attempts>64 THEN RAISE EXCEPTION 'Could not allocate historical order tracking reference'; END IF;
      candidate:=(100000000000::bigint+(('x'||left(replace(gen_random_uuid()::text,'-',''),12))::bit(48)::bigint % 900000000000::bigint))::text;
      IF NOT EXISTS(SELECT 1 FROM commerce.documents
        WHERE "Kind"='ORDER' AND "Body"->>'TrackingCode'=candidate) THEN EXIT; END IF;
     END LOOP;
     UPDATE commerce.documents SET "Body"=jsonb_set("Body",'{TrackingCode}',to_jsonb(candidate))
       WHERE "Id"=o."Id";
    END LOOP;
   END $$;

   -- Bind old orders to an already-issued invoice without renumbering.
   UPDATE commerce.documents AS o SET "Body"=jsonb_set(o."Body",'{InvoiceNumber}',i."Body"->'Number')
     FROM commerce.documents AS i
     WHERE o."Kind"='ORDER' AND i."Kind"='PURCHASE_INVOICE'
       AND i."Body"->>'OrderId'=o."Id"::text
       AND i."OwnerId"=o."OwnerId" AND i."Body"->>'BuyerId'=o."Body"->>'BuyerId'
       AND i."Body"->>'SellerId'=o."Body"->>'SellerId'
       AND o."Body"->>'InvoiceNumber' IS NULL;

   -- Preserve the high-water mark even when old invoice numbers were below 1000.
   -- A sequence that already exists is backed by the original transaction lock.
   UPDATE commerce.documents SET "Body"=jsonb_set("Body",'{LastNumber}',to_jsonb(GREATEST(
     ("Body"->>'LastNumber')::bigint,999::bigint,
     COALESCE((SELECT max((i."Body"->>'Number')::bigint) FROM commerce.documents i WHERE i."Kind"='PURCHASE_INVOICE'),0::bigint))))
     WHERE "Kind"='PURCHASE_INVOICE_SEQUENCE';
   INSERT INTO commerce.documents ("Id","OwnerId","Kind","Body","Revision")
     SELECT s.id,'00000000-0000-0000-0000-000000000000'::uuid,'PURCHASE_INVOICE_SEQUENCE',
       jsonb_build_object('Id',s.id,'LastNumber',GREATEST(999::bigint,COALESCE((SELECT max((i."Body"->>'Number')::bigint)
           FROM commerce.documents i WHERE i."Kind"='PURCHASE_INVOICE'),0::bigint))),1
     FROM (SELECT gen_random_uuid() AS id) s
     WHERE NOT EXISTS(SELECT 1 FROM commerce.documents WHERE "Kind"='PURCHASE_INVOICE_SEQUENCE')
       AND EXISTS(SELECT 1 FROM commerce.documents WHERE "Kind"='PURCHASE_INVOICE');

   ALTER TABLE commerce.documents ADD CONSTRAINT ck_order_tracking_code_shape CHECK (
     "Kind"<>'ORDER' OR "Body"->>'TrackingCode' IS NULL OR
     (jsonb_typeof("Body"->'TrackingCode')='string' AND "Body"->>'TrackingCode' ~ '^[1-9][0-9]{11}$'));
   ALTER TABLE commerce.documents ADD CONSTRAINT ck_order_invoice_number_shape CHECK (
     "Kind"<>'ORDER' OR "Body"->>'InvoiceNumber' IS NULL OR
     (jsonb_typeof("Body"->'InvoiceNumber')='number' AND "Body"->>'InvoiceNumber' ~ '^[1-9][0-9]*$'));
   ALTER TABLE commerce.mono_delivery_correlations ADD CONSTRAINT ck_mono_external_reference_shape CHECK (
     "ExternalReference" IS NULL OR "ExternalReference" ~ '^[1-9][0-9]{11}$' OR
     "ExternalReference"=replace("OrderId"::text,'-',''));

   CREATE FUNCTION commerce.reject_order_identity_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     -- Existing numbered orders cannot be removed, recategorized or renumbered.
     IF OLD."Kind"='ORDER' AND OLD."Body"->>'TrackingCode' IS NOT NULL THEN
       IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Order tracking reference is immutable'; END IF;
       IF NEW."Kind"<>OLD."Kind" OR NEW."Id"<>OLD."Id" OR
          NEW."OwnerId"<>OLD."OwnerId" OR
          NEW."Body"->>'TrackingCode' IS DISTINCT FROM OLD."Body"->>'TrackingCode' OR
          NEW."Body"->>'InvoiceNumber' IS DISTINCT FROM OLD."Body"->>'InvoiceNumber' THEN
           RAISE EXCEPTION 'Order tracking reference and invoice number are immutable';
       END IF;
     END IF;
     IF OLD."Kind"='PURCHASE_INVOICE' THEN
       IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Issued invoice is immutable'; END IF;
       IF NEW."Kind"<>OLD."Kind" OR NEW."Id"<>OLD."Id" OR NEW."OwnerId"<>OLD."OwnerId" OR NEW."Body" IS DISTINCT FROM OLD."Body"
         THEN RAISE EXCEPTION 'Issued invoice is immutable'; END IF;
     END IF;
     IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
   END $$;
   CREATE TRIGGER reject_order_identity_rewrite BEFORE UPDATE OR DELETE ON commerce.documents
     FOR EACH ROW EXECUTE FUNCTION commerce.reject_order_identity_rewrite();

   CREATE FUNCTION commerce.reject_mono_reference_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF NEW."ExternalReference" IS DISTINCT FROM OLD."ExternalReference" THEN
       RAISE EXCEPTION 'Mono delivery external reference is immutable';
     END IF;
     RETURN NEW;
   END $$;
   CREATE TRIGGER reject_mono_reference_rewrite BEFORE UPDATE ON commerce.mono_delivery_correlations
     FOR EACH ROW EXECUTE FUNCTION commerce.reject_mono_reference_rewrite();
   """);
 }
 protected override void Down(MigrationBuilder b)
 {
  // Keep already-issued codes and invoice numbers in JSON; never erase
  // business identities as part of a schema rollback.
  b.Sql("""
   DROP TRIGGER IF EXISTS reject_mono_reference_rewrite ON commerce.mono_delivery_correlations;
   DROP FUNCTION IF EXISTS commerce.reject_mono_reference_rewrite();
   DROP TRIGGER IF EXISTS reject_order_identity_rewrite ON commerce.documents;
   DROP FUNCTION IF EXISTS commerce.reject_order_identity_rewrite();
   ALTER TABLE commerce.mono_delivery_correlations DROP CONSTRAINT IF EXISTS ck_mono_external_reference_shape;
   ALTER TABLE commerce.documents DROP CONSTRAINT IF EXISTS ck_order_tracking_code_shape;
   ALTER TABLE commerce.documents DROP CONSTRAINT IF EXISTS ck_order_invoice_number_shape;
   DROP INDEX IF EXISTS commerce.ux_purchase_invoice_order,commerce.ux_purchase_invoice_number,commerce.ux_order_tracking_code;
   """);
  // Retain the provider reference when downgrading: omitting it would silently
  // reinterpret an active numeric request as the old UUID. Downgrade is not
  // supported once such a correlation exists.
  b.Sql("""
   DO $$ BEGIN
     IF EXISTS(SELECT 1 FROM commerce.mono_delivery_correlations WHERE "ExternalReference" IS NOT NULL
       AND "ExternalReference" ~ '^[1-9][0-9]{11}$')
     THEN RAISE EXCEPTION 'Cannot downgrade a database with issued numeric Mono references'; END IF;
   END $$;
   """);
  b.DropColumn(name:"ExternalReference",schema:"commerce",table:"mono_delivery_correlations");
 }
}
