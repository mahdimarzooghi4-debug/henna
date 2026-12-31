using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hana.Application.Time;
using Hana.Infrastructure.Commerce;
using Microsoft.EntityFrameworkCore;

namespace Hana.Infrastructure.Catalog;

// Reference catalog edits never write seller prices, stock, invoices or orders.
public sealed class CatalogAdministrationService(HanaCatalogDbContext db,IClock clock)
{
 private static readonly string[] States=[PublicationStates.Draft,PublicationStates.Published,PublicationStates.Disabled];
 private static string Search(string? s){var v=(s??"").Trim();if(v.Length>200||v.Any(char.IsControl))throw new ArgumentException("Search.");return v;}
 private static string Like(string s)=>"%"+s.Replace("\\","\\\\").Replace("%","\\%").Replace("_","\\_")+"%";
 private static bool StateFilter(string s)=>s=="ALL"||States.Contains(s);
 private static void Exact(JsonElement x,params string[] keys){if(x.ValueKind!=JsonValueKind.Object||!x.EnumerateObject().Select(p=>p.Name).Order().SequenceEqual(keys.Order()))throw new ArgumentException("Input fields.");}
 private static string Required(JsonElement x,string k,int max){if(!x.TryGetProperty(k,out var v)||v.ValueKind!=JsonValueKind.String)throw new ArgumentException(k);var s=v.GetString()!.Trim();if(s.Length<1||s.Length>max||s.Any(char.IsControl))throw new ArgumentException(k);return s;}
 private static string? Optional(JsonElement x,string k,int max){var v=x.GetProperty(k);if(v.ValueKind==JsonValueKind.Null)return null;return Required(x,k,max);}
 private static Guid? MaybeId(JsonElement x,string k){var v=x.GetProperty(k);if(v.ValueKind==JsonValueKind.Null)return null;return Id(x,k);}
 private static Guid Id(JsonElement x,string k){if(!x.TryGetProperty(k,out var v)||v.ValueKind!=JsonValueKind.String||!v.TryGetGuid(out var id)||id==Guid.Empty)throw new ArgumentException(k);return id;}
 private static int Revision(JsonElement x){if(!x.TryGetProperty("expectedRevision",out var v)||v.ValueKind!=JsonValueKind.Number||!v.TryGetInt32(out var rev)||rev<0||rev==int.MaxValue)throw new ArgumentException("Revision.");return rev;}
 private static string State(JsonElement x){var state=Required(x,"state",16);if(!States.Contains(state))throw new ArgumentException("State.");return state;}
 public async Task<object> ProductsAsync(int page,string? search,Guid? categoryId,string state,CancellationToken ct)
 {
  if(page is <1 or >10000||!StateFilter(state)||categoryId==Guid.Empty)throw new ArgumentException("Filters.");
  var term=Search(search);var query=db.Products.AsNoTracking();
  if(term.Length>0){var pattern=Like(term);query=query.Where(p=>EF.Functions.ILike(p.Name,pattern,"\\")||p.Brand!=null&&EF.Functions.ILike(p.Brand,pattern,"\\")||p.Barcode!=null&&EF.Functions.ILike(p.Barcode,pattern,"\\"));}
  if(categoryId.HasValue)query=query.Where(p=>p.CategoryId==categoryId);
  if(state!="ALL")query=query.Where(p=>p.State==state);
  var rows=await query.OrderBy(p=>p.Name).ThenBy(p=>p.Id).Skip((page-1)*20).Take(20)
   .Select(p=>new{productId=p.Id,p.Name,p.Brand,p.Barcode,p.PackLabel,p.UnitName,p.QuantityScale,p.Description,p.Kind,p.State,p.Revision,categoryId=p.CategoryId,categoryName=p.Category.Name,primaryMediaAssetId=p.PrimaryMediaAssetId}).ToListAsync(ct);
  return new{items=rows,page,pageSize=20};
 }
 public async Task<object> CategoriesAsync(int page,string? search,string state,CancellationToken ct)
 {
  if(page is <1 or >10000||!StateFilter(state))throw new ArgumentException("Filters.");
  var term=Search(search);var query=db.Categories.AsNoTracking();
  if(term.Length>0){var pattern=Like(term);query=query.Where(c=>EF.Functions.ILike(c.Name,pattern,"\\"));}
  if(state!="ALL")query=query.Where(c=>c.State==state);
  var rows=await query.OrderBy(c=>c.SortOrder).ThenBy(c=>c.Name).ThenBy(c=>c.Id).Skip((page-1)*20).Take(20)
   .Select(c=>new{categoryId=c.Id,c.Name,c.ParentId,parentName=db.Categories.Where(p=>p.Id==c.ParentId).Select(p=>p.Name).SingleOrDefault(),c.SortOrder,c.State,c.Revision}).ToListAsync(ct);
  return new{items=rows,page,pageSize=20};
 }
 public async Task<object> MediaAsync(Guid productId,int page,CancellationToken ct){
  if(productId==Guid.Empty||page is <1 or >10000)throw new ArgumentException("Page.");
  var product=await db.Products.AsNoTracking().SingleOrDefaultAsync(p=>p.Id==productId,ct)??throw new CommerceMissing();
  var items=await db.MediaAssets.AsNoTracking().Where(a=>a.ProductId==productId).OrderByDescending(a=>a.Id).Skip((page-1)*20).Take(20)
   .Select(a=>new{assetId=a.Id,a.ReviewStatus,a.Revision,a.ContentType,a.LengthBytes,isPrimary=product.PrimaryMediaAssetId==a.Id}).ToListAsync(ct);
  return new{productId,items,page,pageSize=20};
 }
 public async Task<JsonElement> ExecuteAsync(Guid actor,Guid key,string action,JsonElement input,Func<CancellationToken,Task> authorize,Func<Guid,CancellationToken,Task<bool>> referenced,CancellationToken ct)
 {
  if(actor==Guid.Empty||key==Guid.Empty||input.ValueKind!=JsonValueKind.Object)throw new ArgumentException("Catalog command.");
  await authorize(ct);db.ChangeTracker.Clear();
  var hash=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(action+"\n"+input.GetRawText())));
  await using var tx=await db.Database.BeginTransactionAsync(ct);
  // Same database lock as the importer, and the commerce command lock
  // when catalog+commerce use the unified PostgreSQL database.
  await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(48710261004)",ct);
  await db.Database.ExecuteSqlRawAsync("LOCK TABLE catalog.categories, catalog.products IN SHARE ROW EXCLUSIVE MODE",ct);
  await authorize(ct);
  var prior=await db.AdminReceipts.AsNoTracking().SingleOrDefaultAsync(r=>r.ActorId==actor&&r.CommandId==key,ct);
  if(prior is not null){if(prior.Fingerprint!=hash||prior.Action!=action)throw new CommerceConflict("IDEMPOTENCY_PAYLOAD_CHANGED");await tx.CommitAsync(ct);return JsonSerializer.Deserialize<JsonElement>(prior.ResultJson);}
  if(await db.AdminReceipts.CountAsync(r=>r.ActorId==actor&&r.CreatedAtUtc>clock.UtcNow.AddMinutes(-1),ct)>=60)throw new CommerceConflict("COMMAND_RATE_LIMITED");
  var resource=action switch{
   "SAVE_REFERENCE_CATEGORY"=>await SaveCategory(input,ct),
   "SAVE_REFERENCE_PRODUCT"=>await SaveProduct(input,referenced,ct),
   "SELECT_REFERENCE_PRODUCT_IMAGE"=>await SelectImage(input,ct),
   _=>throw new ArgumentException("Catalog action.")};
  await db.SaveChangesAsync(ct);
  // Read after database-generated revision trigger.
  var response=action=="SAVE_REFERENCE_CATEGORY"?await CategoryResult(resource,ct):await ProductResult(resource,ct);
  var json=JsonSerializer.Serialize(response,new JsonSerializerOptions(JsonSerializerDefaults.Web));
  db.AdminReceipts.Add(new(){ActorId=actor,CommandId=key,ResourceId=resource,Action=action,Fingerprint=hash,ResultJson=json,CreatedAtUtc=clock.UtcNow});
  await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);return JsonSerializer.Deserialize<JsonElement>(json);
 }
 private async Task<object> CategoryResult(Guid id,CancellationToken ct){
  var c=await db.Categories.AsNoTracking().SingleAsync(x=>x.Id==id,ct);
  var parent=c.ParentId is Guid pid?await db.Categories.AsNoTracking().Where(p=>p.Id==pid).Select(p=>p.Name).SingleAsync(ct):null;
  return new{categoryId=c.Id,c.Name,c.ParentId,parentName=parent,c.SortOrder,c.State,c.Revision};
 }
 private async Task<object> ProductResult(Guid id,CancellationToken ct){
  var p=await db.Products.AsNoTracking().SingleAsync(x=>x.Id==id,ct);
  var category=await db.Categories.AsNoTracking().SingleAsync(x=>x.Id==p.CategoryId,ct);
  return new{productId=p.Id,p.Name,p.Brand,p.Barcode,p.PackLabel,p.UnitName,p.QuantityScale,p.Description,p.Kind,p.State,p.Revision,categoryId=p.CategoryId,categoryName=category.Name,primaryMediaAssetId=p.PrimaryMediaAssetId};
 }
 private async Task<Guid> SaveCategory(JsonElement x,CancellationToken ct)
 {
  Exact(x,"categoryId","expectedRevision","name","parentId","sortOrder","state");
  var requested=MaybeId(x,"categoryId");var expected=Revision(x);var name=Required(x,"name",120);var parentId=MaybeId(x,"parentId");var state=State(x);
  if(x.GetProperty("sortOrder").ValueKind!=JsonValueKind.Number||!x.GetProperty("sortOrder").TryGetInt32(out var sort)||sort is <0 or >10000)throw new ArgumentException("Sort order.");
  var id=requested??Guid.NewGuid();if((requested is null&&expected!=0)||(requested.HasValue&&expected==0))throw new CommerceConflict("CATALOG_REVISION_CHANGED");
  var existing=requested.HasValue?await db.Categories.SingleOrDefaultAsync(c=>c.Id==id,ct)??throw new CommerceMissing():null;
  if(existing is not null&&existing.Revision!=expected)throw new CommerceConflict("CATALOG_REVISION_CHANGED");
  var ancestors=new HashSet<Guid>{id};for(var parent=parentId;parent.HasValue;){
   if(!ancestors.Add(parent.Value)||ancestors.Count>12)throw new CommerceConflict("CATEGORY_PARENT_CYCLE");
   var p=await db.Categories.AsNoTracking().SingleOrDefaultAsync(c=>c.Id==parent.Value,ct)??throw new CommerceMissing();
   if(state==PublicationStates.Published&&p.State!=PublicationStates.Published)throw new CommerceConflict("CATEGORY_PARENT_NOT_PUBLISHED");
   parent=p.ParentId;
  }
  if(state!=PublicationStates.Published){
   if(await db.Categories.AsNoTracking().AnyAsync(c=>c.ParentId==id&&c.State==PublicationStates.Published,ct)||await db.Products.AsNoTracking().AnyAsync(p=>p.CategoryId==id&&p.State==PublicationStates.Published,ct))
    throw new CommerceConflict("CATEGORY_HAS_PUBLISHED_CONTENT");
  }
  var normalized=name.ToLowerInvariant();
  if(await db.Categories.AsNoTracking().AnyAsync(c=>c.Id!=id&&c.ParentId==parentId&&c.Name.ToLower()==normalized,ct))throw new CommerceConflict("CATALOG_DUPLICATE_CATEGORY");
  if(existing is null){existing=new CategoryRecord{Id=id,Slug="category-"+id.ToString("N"),CreatedAtUtc=clock.UtcNow};db.Categories.Add(existing);}
  existing.Name=name;existing.ParentId=parentId;existing.SortOrder=sort;existing.State=state;
  return id;
 }
 private async Task<Guid> SaveProduct(JsonElement x,Func<Guid,CancellationToken,Task<bool>> referenced,CancellationToken ct)
 {
  Exact(x,"productId","expectedRevision","categoryId","name","brand","barcode","packLabel","unitName","description","kind","state");
  var requested=MaybeId(x,"productId");var expected=Revision(x);var id=requested??Guid.NewGuid();
  if((requested is null&&expected!=0)||(requested.HasValue&&expected==0))throw new CommerceConflict("CATALOG_REVISION_CHANGED");
  var existing=requested.HasValue?await db.Products.SingleOrDefaultAsync(p=>p.Id==id,ct)??throw new CommerceMissing():null;
  if(existing is not null&&existing.Revision!=expected)throw new CommerceConflict("CATALOG_REVISION_CHANGED");
  var categoryId=Id(x,"categoryId");var category=await db.Categories.AsNoTracking().SingleOrDefaultAsync(c=>c.Id==categoryId,ct)??throw new CommerceMissing();
  var name=Required(x,"name",200);var brand=Required(x,"brand",120);var barcode=Optional(x,"barcode",64)?.ToUpperInvariant();var pack=Optional(x,"packLabel",80);
  var unit=Optional(x,"unitName",40);var description=Optional(x,"description",2000);var kind=Required(x,"kind",16);var state=State(x);
  if(kind is not("GOOD" or "SERVICE")||kind=="GOOD"&&unit is null||kind=="SERVICE"&&unit!=null||barcode!=null&&!System.Text.RegularExpressions.Regex.IsMatch(barcode,@"^[A-Z0-9-]{1,64}$"))throw new ArgumentException("Product identity.");
  if(state==PublicationStates.Published&&category.State!=PublicationStates.Published)throw new CommerceConflict("CATEGORY_NOT_PUBLISHED");
  if(existing is not null&&(existing.CategoryId!=categoryId||existing.Kind!=kind||existing.UnitName!=null&&existing.UnitName!=unit||existing.PackLabel!=null&&existing.PackLabel!=pack)&&await referenced(id,ct))
   throw new CommerceConflict("CATALOG_IDENTITY_HAS_EXISTING_OFFERS");
  if(barcode!=null&&await db.Products.AsNoTracking().AnyAsync(p=>p.Id!=id&&p.Barcode==barcode,ct))throw new CommerceConflict("CATALOG_DUPLICATE_BARCODE");
  var normalizedName=name.ToLowerInvariant();var normalizedBrand=brand.ToLowerInvariant();var normalizedPack=pack?.ToLowerInvariant();
  if(await db.Products.AsNoTracking().AnyAsync(p=>p.Id!=id&&p.CategoryId==categoryId&&p.Name.ToLower()==normalizedName&&
   (p.Brand==null||p.Brand.ToLower()==normalizedBrand)&&(p.PackLabel==null||normalizedPack==null||p.PackLabel.ToLower()==normalizedPack),ct))throw new CommerceConflict("CATALOG_DUPLICATE_PRODUCT");
  if(existing is null){existing=new ProductRecord{Id=id,CreatedAtUtc=clock.UtcNow};db.Products.Add(existing);}
  var priorUnit=existing.UnitName;
  existing.CategoryId=categoryId;existing.Name=name;existing.Brand=brand;existing.Barcode=barcode;existing.PackLabel=pack;
  existing.Description=description;existing.Kind=kind;existing.State=state;existing.UnitName=unit;
  existing.QuantityScale=kind=="GOOD"?(short)(priorUnit==unit?existing.QuantityScale??0:0):null;
  return id;
 }
 private async Task<Guid> SelectImage(JsonElement x,CancellationToken ct)
 {
  Exact(x,"productId","expectedRevision","expectedPrimaryAssetId","assetId");var id=Id(x,"productId");var expected=Revision(x);var assetId=Id(x,"assetId");
  var product=await db.Products.SingleOrDefaultAsync(p=>p.Id==id,ct)??throw new CommerceMissing();
  if(product.Revision!=expected||product.PrimaryMediaAssetId!=MaybeId(x,"expectedPrimaryAssetId"))throw new CommerceConflict("CATALOG_REVISION_CHANGED");
  if(!await db.MediaAssets.AsNoTracking().AnyAsync(a=>a.Id==assetId&&a.ProductId==id&&a.ReviewStatus==CatalogMediaReviewStates.Approved&&db.MediaReviews.Any(r=>r.AssetId==a.Id&&r.ExpectedRevision==a.Revision-1&&r.Decision==CatalogMediaReviewStates.Approved&&r.ReviewedByAccountId==a.ReviewedByAccountId&&r.ReviewedAtUtc==a.ReviewedAtUtc&&r.Reason==a.ReviewReason),ct))
   throw new CommerceConflict("CATALOG_MEDIA_NOT_APPROVED");
  product.PrimaryMediaAssetId=assetId;return id;
 }
}
