using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
namespace Hana.Infrastructure.CreditLearning.Migrations;
[DbContext(typeof(HanaAllocationLearningDbContext))]
[Migration("20261231110000_XgboostCandidateStatus")]
public sealed class XgboostCandidateStatus:Migration{
 protected override void Up(MigrationBuilder b)=>b.Sql("""
 ALTER TABLE allocation_learning.training_runs DROP CONSTRAINT ck_training_run;
 ALTER TABLE allocation_learning.training_runs ADD CONSTRAINT ck_training_run CHECK (("Status" = 'PROPOSED' AND "ProposalId" IS NOT NULL AND "MetricsJson" IS NOT NULL) OR ("Status" = 'NO_IMPROVEMENT' AND "ProposalId" IS NULL) OR ("Status" = 'XGBOOST_CANDIDATE' AND "ProposalId" IS NULL AND "ShadowArtifactBytes" IS NOT NULL));
 """);
 protected override void Down(MigrationBuilder b)=>b.Sql("""
 ALTER TABLE allocation_learning.training_runs DROP CONSTRAINT ck_training_run;
 ALTER TABLE allocation_learning.training_runs ADD CONSTRAINT ck_training_run CHECK (("Status" = 'PROPOSED' AND "ProposalId" IS NOT NULL AND "MetricsJson" IS NOT NULL) OR ("Status" = 'NO_IMPROVEMENT' AND "ProposalId" IS NULL));
 """);
}
