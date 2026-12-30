using System.Text.Json;
using Hana.Infrastructure.Catalog;
using Hana.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;
namespace Hana.Infrastructure.Commerce;
public sealed partial class CommerceService
{
 public async Task<bool> MayManageReferenceCatalogAsync(Guid actor,CancellationToken ct)=>await roles.HasRoleAsync(actor,HanaRoles.Admin,ct)||await IsExplicitOperationsManager(actor,ct);
 private async Task RequireReferenceCatalogEditor(Guid actor,CancellationToken ct){if(!await MayManageReferenceCatalogAsync(actor,ct))throw new CommerceForbidden();}
 public async Task<object> AdminCatalogProductsAsync(Guid actor,int page,string? search,Guid? categoryId,string state,CancellationToken ct)
 {await Permission(actor,"OPERATIONS",ct);var result=await new CatalogAdministrationService(catalog,clock).ProductsAsync(page,search,categoryId,state,ct);await Permission(actor,"OPERATIONS",ct);return result;}
 public async Task<object> AdminCatalogCategoriesAsync(Guid actor,int page,string? search,string state,CancellationToken ct)
 {await Permission(actor,"OPERATIONS",ct);var result=await new CatalogAdministrationService(catalog,clock).CategoriesAsync(page,search,state,ct);await Permission(actor,"OPERATIONS",ct);return result;}
 public async Task<object> AdminCatalogMediaAsync(Guid actor,Guid productId,int page,CancellationToken ct)
 {await Permission(actor,"OPERATIONS",ct);var result=await new CatalogAdministrationService(catalog,clock).MediaAsync(productId,page,ct);await Permission(actor,"OPERATIONS",ct);return result;}
 public async Task<JsonElement> ExecuteReferenceCatalogAsync(Guid actor,Guid command,string action,JsonElement input,CancellationToken ct)
 {
  await RequireReferenceCatalogEditor(actor,ct);
  return await new CatalogAdministrationService(catalog,clock).ExecuteAsync(actor,command,action,input,
   inner=>RequireReferenceCatalogEditor(actor,inner),async(product,inner)=>{
    var selector=JsonSerializer.Serialize(new{ProductId=product});var substitution=JsonSerializer.Serialize(new{ProductIds=new[]{product}});
    return await db.Documents.AsNoTracking().AnyAsync(d=>(d.Kind=="OFFER"||d.Kind=="SERVICE_LISTING")&&EF.Functions.JsonContains(d.Body,selector)||d.Kind=="SUBSTITUTION_GROUP"&&EF.Functions.JsonContains(d.Body,substitution),inner);
   },ct);
 }
}
