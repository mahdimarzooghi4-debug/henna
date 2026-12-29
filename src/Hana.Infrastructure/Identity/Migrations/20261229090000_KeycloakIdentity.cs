using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Hana.Infrastructure.Identity.Migrations;

[DbContext(typeof(HanaIdentityDbContext))]
[Migration("20261229090000_KeycloakIdentity")]
public sealed class KeycloakIdentity : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("auth_source", "auth_sessions",
            "character varying(16)", maxLength: 16, nullable: false,
            defaultValue: "OTP", schema: "identity");
        migrationBuilder.AddCheckConstraint("ck_auth_sessions_source", "auth_sessions",
            "auth_source IN ('OTP', 'OTP_PROOF', 'OTP_EXCHANGED', 'KEYCLOAK')", "identity");
        migrationBuilder.CreateTable(
            name: "keycloak_subjects", schema: "identity",
            columns: table => new
            {
                issuer = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                subject = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                account_id = table.Column<Guid>(type: "uuid", nullable: false),
                linked_at_utc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_keycloak_subjects", x => new { x.issuer, x.subject });
                table.ForeignKey("fk_keycloak_subjects_accounts", x => x.account_id,
                    principalSchema: "identity", principalTable: "accounts", principalColumn: "id",
                    onDelete: ReferentialAction.Restrict);
            });
        migrationBuilder.CreateIndex("ix_keycloak_subjects_account", "keycloak_subjects",
            "account_id", schema: "identity", unique: true);
    }
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Dropping identity provenance is unsafe while delegated sessions exist.
        // Operator rollback disables the feature and retains the binding data.
        throw new NotSupportedException("Disable Keycloak, retain binding and session provenance.");
    }
}
