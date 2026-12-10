using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Hana.Infrastructure.Commerce.Migrations;

[DbContext(typeof(HanaCommerceDbContext))]
[Migration("20261210170000_MonoDeliveryCorrelation")]
public sealed class MonoDeliveryCorrelationMigration : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("""
            CREATE TABLE commerce.mono_delivery_correlations (
                "OrderId" uuid PRIMARY KEY,
                "IdempotencyKey" character varying(128) NOT NULL,
                "State" character varying(32) NOT NULL,
                "DeliveryRequestId" character varying(64),
                "MissionId" character varying(64),
                "RequestFingerprint" character varying(64),
                "PreparedAtUtc" timestamp with time zone NOT NULL,
                "UpdatedAtUtc" timestamp with time zone NOT NULL,
                "Revision" integer NOT NULL,
                CONSTRAINT ck_mono_delivery_correlation_state
                    CHECK ("State" IN ('PREPARED','REQUEST_RECEIVED','MISSION_LINKED')),
                CONSTRAINT ck_mono_delivery_correlation_revision CHECK ("Revision" > 0),
                CONSTRAINT ck_mono_delivery_correlation_state_shape
                    CHECK (("State" = 'PREPARED' AND "DeliveryRequestId" IS NULL AND "MissionId" IS NULL)
                        OR ("State" = 'REQUEST_RECEIVED' AND "DeliveryRequestId" IS NOT NULL AND "MissionId" IS NULL)
                        OR ("State" = 'MISSION_LINKED' AND "DeliveryRequestId" IS NOT NULL AND "MissionId" IS NOT NULL)),
                CONSTRAINT ck_mono_delivery_correlation_request_intent
                    CHECK ("DeliveryRequestId" IS NULL OR "RequestFingerprint" IS NOT NULL),
                CONSTRAINT ck_mono_delivery_request_fingerprint
                    CHECK ("RequestFingerprint" IS NULL OR (length("RequestFingerprint") = 64 AND "RequestFingerprint" !~ '[^0-9a-f]'))
            );
            CREATE UNIQUE INDEX "IX_mono_delivery_correlations_IdempotencyKey"
                ON commerce.mono_delivery_correlations ("IdempotencyKey");
            CREATE UNIQUE INDEX "IX_mono_delivery_correlations_DeliveryRequestId"
                ON commerce.mono_delivery_correlations ("DeliveryRequestId");
            CREATE UNIQUE INDEX "IX_mono_delivery_correlations_MissionId"
                ON commerce.mono_delivery_correlations ("MissionId");
            """);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("DROP TABLE commerce.mono_delivery_correlations;");
}
