using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
#nullable disable
namespace Hana.Infrastructure.Seller.Migrations;
[DbContext(typeof(HanaSellerDbContext))]
[Migration("20261229151000_SellerLegalInvoiceIdentifiers")]
public sealed class SellerLegalInvoiceIdentifiers : Migration
{
 protected override void Up(MigrationBuilder migrationBuilder)
 {
  migrationBuilder.AddColumn<string>(name:"legal_registration_number",schema:"seller",table:"registration_drafts",type:"character varying(20)",maxLength:20,nullable:true);
  migrationBuilder.AddColumn<string>(name:"legal_economic_code",schema:"seller",table:"registration_drafts",type:"character varying(20)",maxLength:20,nullable:true);
  migrationBuilder.AddCheckConstraint(name:"ck_seller_legal_invoice_identifiers",schema:"seller",table:"registration_drafts",sql:"(legal_registration_number IS NULL AND legal_economic_code IS NULL) OR (applicant_type = 'LEGAL' AND completed_step >= 3 AND (legal_registration_number IS NULL OR legal_registration_number ~ '^[0-9]{1,20}$') AND (legal_economic_code IS NULL OR legal_economic_code ~ '^[0-9]{1,20}$'))");
 }
 protected override void Down(MigrationBuilder migrationBuilder)
 {
  migrationBuilder.DropCheckConstraint(name:"ck_seller_legal_invoice_identifiers",schema:"seller",table:"registration_drafts");
  migrationBuilder.DropColumn(name:"legal_registration_number",schema:"seller",table:"registration_drafts");
  migrationBuilder.DropColumn(name:"legal_economic_code",schema:"seller",table:"registration_drafts");
 }
}
