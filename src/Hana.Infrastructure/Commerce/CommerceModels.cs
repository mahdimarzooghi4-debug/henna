namespace Hana.Infrastructure.Commerce;
// Seller's temporary intake switch; approval, suspension and existing orders are separate.
public sealed record SellerAvailability(Guid SellerId,bool AcceptingOrders,int Version,DateTimeOffset? UpdatedAtUtc,string? QualityHoldState=null);
public sealed record Offer(Guid Id,Guid SellerId,Guid ProductId,Guid CategoryId,long PriceRial,int Stock,int Version,bool Published,int CommercialVersion=0);
public sealed record ServiceListing(Guid Id,Guid SellerId,Guid ProductId,Guid CategoryId,long PriceRial,string AvailabilityNote,int Version,bool Published);
public sealed record CartItem(Guid ProductId,int Quantity);
public sealed record Cart(Guid Id,Guid BuyerId,List<CartItem> Items,int Version=0);
public sealed record BuyerAddress(Guid Id,Guid BuyerId,Guid CityId,string Text,decimal Latitude,decimal Longitude,
    string? Label=null,bool IsDefault=false,int Version=0);
public sealed record QuoteItem(Guid OfferId,Guid ProductId,int Quantity,long UnitPriceRial,int OfferVersion,int CatalogRevision=0,Guid? SpecialPlanVersionId=null,Guid? SpecialFundingEvidenceId=null,int? SpecialCommercialVersion=null);
public sealed record Quote(Guid Id,Guid BuyerId,Guid SellerId,Guid AddressId,string PurchaseType,
    string FulfillmentMode,List<QuoteItem> Items,List<CartItem> Unavailable,long ItemsTotalRial,
    DateTimeOffset ExpiresAtUtc,bool Used,BuyerAddress? AddressSnapshot=null,int? CartVersion=null,int? CompanyVersion=null,int SellerAvailabilityVersion=0);
public sealed record OrderItem(Guid Id,Guid OfferId,Guid ProductId,int Quantity,long UnitPriceRial,long CashRial,long CreditRial,int RefundedQuantity,string? ProductName=null);
public sealed record Order(Guid Id,Guid BuyerId,Guid SellerId,string PurchaseType,string FulfillmentMode,
    BuyerAddress Address,List<OrderItem> Items,long TotalRial,long CashPaidRial,long CreditPaidRial,
    Guid? CreditGrantId,string State,string RefundState,int Version,DateTimeOffset CreatedAtUtc,
    DateTimeOffset? ReceivedAtUtc,DateTimeOffset? HandoffAtUtc,string? CancelledBy=null,string? CancellationReason=null,string? DeliveryResolution=null,string? CreditFundKind=null,
    string? TrackingCode=null,long? InvoiceNumber=null);
public sealed record CashWallet(Guid AccountId,long BalanceRial);
public sealed record CreditGrant(Guid Id,Guid AccountId,Guid ProgramId,long GrantedRial,long AvailableRial,DateTimeOffset ExpiresAtUtc,List<Guid> CategoryIds,Guid? HouseholdKey=null,string? FundKind=null);
public sealed record CreditProgram(Guid Id,string Name,string FundingReference,long FundedRial,long UnallocatedRial,DateTimeOffset ExpiresAtUtc,List<Guid> CategoryIds,Guid? OrganizationId=null,string? ProgramKind=null,string? FundingOrigin=null,string? AllocationMode=null);
public sealed record Incident(Guid Id,Guid OrderId,Guid OrderItemId,Guid BuyerId,Guid SellerId,string Type,int Quantity,string EvidenceReference,
    string State,DateTimeOffset ReportedAtUtc,DateTimeOffset? ApprovedAtUtc,DateTimeOffset? ReturnDueAtUtc,
    DateTimeOffset? FirstContactAtUtc,DateTimeOffset? DoorVisitAtUtc,DateTimeOffset? CollectedAtUtc,bool PenaltyApplied,long RefundRial,DateTimeOffset? ReplacementOfferedAtUtc=null,string? ReplacementEvidenceReference=null,DateTimeOffset? ReplacementConfirmedAtUtc=null);
public sealed record Settlement(Guid Id,Guid OrderId,Guid SellerId,long GrossRial,long RefundRial,long PenaltyRial,long FixedFeeRial,string FeeVersion,long NetRial,string State,DateTimeOffset CreatedAtUtc,long HennaSpecialDifferenceRial=0);
public sealed record FeePolicy(Guid Id,string Version,long FixedInvoiceFeeRial,string ApprovalReference);
// Legacy unverified holds stay cancellable. New requests store the trusted opaque
// evidence identifier and a masked destination snapshot, never the full IBAN.
public sealed record Withdrawal(Guid Id,Guid BuyerId,long AmountRial,string IbanVerificationRequestReference,string State,DateTimeOffset RequestedAtUtc,DateTimeOffset DueAtUtc,bool SlaEscalated=false,Guid? VerifiedDestinationId=null,string? IbanLastFour=null,DateTimeOffset? OwnershipVerifiedAtUtc=null);
public sealed record SupportTicket(Guid Id,Guid AccountId,string Subject,string Message,string State,DateTimeOffset CreatedAtUtc,string? Reply,Guid? OrderId=null,DateTimeOffset? OutcomeSmsQueuedAtUtc=null,string? Resolution=null,int ThreadMessageCount=0,Guid? CatalogEvidenceId=null,Guid? CatalogProductId=null,string? CatalogRequestedName=null,string? CatalogRequestedDetails=null,Guid? CatalogCategoryId=null,string? CatalogReviewState=null,string? CatalogReviewNote=null,Guid? CatalogResolvedProductId=null,DateTimeOffset? CatalogReviewedAtUtc=null,string? OriginRole=null);
public sealed record SupportTicketMessage(Guid Id,Guid TicketId,int Sequence,string Sender,string Message,DateTimeOffset? CreatedAtUtc);
public sealed class CommerceConflict(string code) : Exception(code);
public sealed class CommerceForbidden : Exception;
public sealed class CommerceMissing : Exception;
public sealed record CommerceNotification(Guid Id,Guid AccountId,string Code,Guid ResourceId,DateTimeOffset CreatedAtUtc,bool Read);
public sealed record CommerceContent(Guid Id,string Slug,string Title,string Text,bool Published,int Version,string? LiveTitle=null,string? LiveText=null,int? LiveVersion=null);
public sealed record CommerceOrganization(Guid Id,string Name,string RegistrationReference,string? CooperationType=null,Guid? CooperationLeadId=null);
public sealed record OrganizationMembership(Guid Id,Guid OrganizationId,Guid AccountId,string Role,string? MemberGroup=null);
public sealed record CommerceStaffPermission(Guid Id,Guid AccountId,string Permission,bool Active);
public sealed record CommerceHouseholdLink(Guid Id,Guid AccountId,Guid HouseholdKey,string EvidenceReference);
public sealed record CommerceEvidence(Guid Id,Guid AccountId,string ContentType,string ContentBase64,string Sha256,DateTimeOffset CreatedAtUtc);
/// <summary>Catalog-reviewed same-product-type and package equivalence, never inferred from category alone.</summary>
public sealed record SubstitutionGroup(Guid Id,List<Guid> ProductIds,string PackLabel,string ReviewReference,int Version,bool Active);
public sealed record SubstituteProposal(Guid OriginalProductId,QuoteItem Candidate,string ProductName,string UnitName,string PackLabel);
public sealed record MonthlyImpactReport(Guid Id,int PersianYear,int PersianMonth,DateTimeOffset StartUtc,DateTimeOffset EndUtc,DateTimeOffset PublishedAtUtc,int CompletedOrders,long NetPurchasesRial,int SupportFundedOrders,long SupportSpentRial,int VerifiedHouseholds,Guid PublishedBy);

public sealed record SellerDailyPayoutLine(Guid SettlementId,Guid OrderId,long GrossRial,long RefundRial,long PenaltyRial,long FixedFeeRial,long NetRial,string FeeVersion);
public sealed record SellerDailyPayout(Guid Id,Guid CycleId,Guid SellerId,string BusinessDate,DateTimeOffset CutoffUtc,DateTimeOffset PreparedAtUtc,long GrossRial,long RefundRial,long PenaltyRial,long FixedFeeRial,long NetRial,string State,List<SellerDailyPayoutLine> Lines,string? BankStatus=null,DateTimeOffset? BankConfirmedAtUtc=null);
