using System.Text;
using Hana.Api;
using Microsoft.AspNetCore.Http;
using Xunit;
namespace Hana.Infrastructure.Tests;

public sealed class MonthlySupportImportTests
{
 [Fact] public async Task MonthlyCsvRejectsDuplicatesAndInvalidScoresAndReturnsCanonicalRows()
 {
  var member=Guid.NewGuid();var province=Guid.NewGuid();
  const string header="membershipId,provinceId,cityId,health,hardship,age,size,care,education,evidenceReference,expectedVersion,displayName,healthDetail,hardshipDetail,ageDetail,sizeDetail,careDetail,educationDetail\r\n";
  var row=$"{member:D},{province:D},,1,2,3,0,1,2,fixture,0,example,ci,ci,ci,ci,ci,ci\r\n";
  async Task<(System.Text.Json.JsonElement[] Rows,IReadOnlyList<OrganizationRecipientImportError> Errors)> Parse(string text){
   var data=Encoding.UTF8.GetBytes(text);using var stream=new MemoryStream(data);
   return await OrganizationRecipientImportParser.ParseMonthlyAsync(new FormFile(stream,0,data.Length,"file","monthly.csv"),CancellationToken.None);
  }
  var ok=await Parse(header+row);Assert.Empty(ok.Errors);var result=Assert.Single(ok.Rows);Assert.Equal(member,result.GetProperty("membershipId").GetGuid());Assert.Equal(3,result.GetProperty("scores").GetProperty("age").GetInt32());
  Assert.Null(result.GetProperty("cityId").GetString());
  var duplicate=await Parse(header+row+row);Assert.NotEmpty(duplicate.Errors);Assert.Empty(duplicate.Rows);
  var bad=await Parse(header+row.Replace(",1,2,3,0,",",1,2,4,0,"));Assert.NotEmpty(bad.Errors);Assert.Empty(bad.Rows);
 }
}
