using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
namespace Hana.Infrastructure.Commerce.Migrations;
[DbContext(typeof(HanaCommerceDbContext))]
[Migration("20261231110000_BnplSellerFeeEvidence")]
public sealed class BnplSellerFeeEvidenceMigration:Migration{
 protected override void Up(MigrationBuilder b)=>b.Sql("""
 CREATE FUNCTION commerce.reject_bnpl_fee_evidence_update() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF OLD."Kind" IN ('BNPL_POLICY_VERSION','BNPL_SELLER_ACCEPTANCE','BNPL_PAYMENT_EVIDENCE','BNPL_REFUND_EVIDENCE','BNPL_FEE_ASSESSMENT','BNPL_FEE_REVERSAL') OR
     (TG_OP='UPDATE' AND NEW."Kind" IN ('BNPL_POLICY_VERSION','BNPL_SELLER_ACCEPTANCE','BNPL_PAYMENT_EVIDENCE','BNPL_REFUND_EVIDENCE','BNPL_FEE_ASSESSMENT','BNPL_FEE_REVERSAL')) THEN RAISE EXCEPTION 'BNPL financial evidence is append-only'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END $$;
 CREATE TRIGGER reject_bnpl_fee_evidence_update BEFORE UPDATE OR DELETE ON commerce.documents FOR EACH ROW EXECUTE FUNCTION commerce.reject_bnpl_fee_evidence_update();
 CREATE UNIQUE INDEX ux_bnpl_contract_version ON commerce.documents (("Body"->>'ProviderCode'),("Body"->>'Version')) WHERE "Kind"='BNPL_POLICY_VERSION';
 CREATE UNIQUE INDEX ux_bnpl_seller_acceptance ON commerce.documents ("OwnerId",("Body"->>'PolicyId')) WHERE "Kind"='BNPL_SELLER_ACCEPTANCE';
 CREATE UNIQUE INDEX ux_bnpl_order_payment_assessment ON commerce.documents ("Kind","OwnerId") WHERE "Kind" IN ('BNPL_PAYMENT_EVIDENCE','BNPL_FEE_ASSESSMENT');
 CREATE UNIQUE INDEX ux_bnpl_provider_payment ON commerce.documents (("Body"->>'ProviderCode'),("Body"->>'ProviderPaymentReference')) WHERE "Kind"='BNPL_PAYMENT_EVIDENCE';
 CREATE UNIQUE INDEX ux_bnpl_provider_refund ON commerce.documents (("Body"->>'PaymentEvidenceId'),("Body"->>'ProviderRefundReference')) WHERE "Kind"='BNPL_REFUND_EVIDENCE';
 CREATE UNIQUE INDEX ux_bnpl_fee_reversal ON commerce.documents (("Body"->>'RefundEvidenceId')) WHERE "Kind"='BNPL_FEE_REVERSAL';
 """);
 protected override void Down(MigrationBuilder b)=>b.Sql("""
 DROP INDEX IF EXISTS commerce.ux_bnpl_fee_reversal,commerce.ux_bnpl_provider_refund,commerce.ux_bnpl_provider_payment,commerce.ux_bnpl_order_payment_assessment,commerce.ux_bnpl_seller_acceptance,commerce.ux_bnpl_contract_version;
 DROP TRIGGER IF EXISTS reject_bnpl_fee_evidence_update ON commerce.documents;
 DROP FUNCTION IF EXISTS commerce.reject_bnpl_fee_evidence_update();
 """);
}
