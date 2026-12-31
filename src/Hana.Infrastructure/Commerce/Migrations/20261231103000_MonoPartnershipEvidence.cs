using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Hana.Infrastructure.Commerce.Migrations;

[DbContext(typeof(HanaCommerceDbContext))]
[Migration("20261231103000_MonoPartnershipEvidence")]
public sealed class MonoPartnershipEvidenceMigration : Migration
{
 protected override void Up(MigrationBuilder b) => b.Sql("""
 CREATE FUNCTION commerce.reject_mono_partnership_evidence_update() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
   IF OLD."Kind" IN ('MONO_PARTNERSHIP_HISTORY','MONO_FARE_EVIDENCE','MONO_DELIVERY_EVIDENCE','MONO_FUNDING_EVIDENCE','MONO_PARTNERSHIP_INTENT') OR
      (TG_OP = 'UPDATE' AND NEW."Kind" IN ('MONO_PARTNERSHIP_HISTORY','MONO_FARE_EVIDENCE','MONO_DELIVERY_EVIDENCE','MONO_FUNDING_EVIDENCE','MONO_PARTNERSHIP_INTENT')) THEN
     RAISE EXCEPTION 'Mono partnership evidence is append-only';
   END IF;
   IF TG_OP='DELETE' THEN RETURN OLD; END IF;
   RETURN NEW;
 END
 $$;
 CREATE TRIGGER reject_mono_partnership_evidence_update BEFORE UPDATE OR DELETE ON commerce.documents FOR EACH ROW EXECUTE FUNCTION commerce.reject_mono_partnership_evidence_update();
 CREATE UNIQUE INDEX ux_mono_financial_evidence_order_kind ON commerce.documents ("Kind","OwnerId") WHERE "Kind" IN ('MONO_PARTNERSHIP_POLICY','MONO_FARE_EVIDENCE','MONO_DELIVERY_EVIDENCE','MONO_FUNDING_EVIDENCE','MONO_PARTNERSHIP_INTENT');
 CREATE UNIQUE INDEX ux_mono_financial_policy_version ON commerce.documents (("Body"->>'Version')) WHERE "Kind"='MONO_PARTNERSHIP_HISTORY';
 """);
 protected override void Down(MigrationBuilder b) => b.Sql("""
 DROP INDEX IF EXISTS commerce.ux_mono_financial_policy_version;
 DROP INDEX IF EXISTS commerce.ux_mono_financial_evidence_order_kind;
 DROP TRIGGER IF EXISTS reject_mono_partnership_evidence_update ON commerce.documents;
 DROP FUNCTION IF EXISTS commerce.reject_mono_partnership_evidence_update();
 """);
}
