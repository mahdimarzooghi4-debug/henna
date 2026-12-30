namespace Hana.Infrastructure.External;

/// <summary>
/// Provider readiness boundary for external payment processing.
/// Concrete provider request/response methods are intentionally not frozen
/// until the contracted PSP adapter is supplied.
/// </summary>
public interface IExternalPaymentProvider
{
    bool IsAvailable { get; }
}

/// <summary>
/// Shipping default. External card/bank payment stays unavailable.
/// </summary>
public sealed class UnconfiguredExternalPaymentProvider
    : IExternalPaymentProvider
{
    public bool IsAvailable => false;
}

/// <summary>
/// A trusted, revocable ownership result. The adapter binds the destination
/// to the verified identity of AccountId; IDs are internal opaque identifiers,
/// never raw bank account details. No customer-facing write can mint evidence.
/// </summary>
public sealed record VerifiedWithdrawalDestination(
    Guid DestinationId, Guid AccountId, Guid EvidenceId, string IbanLastFour,
    DateTimeOffset VerifiedAtUtc, DateTimeOffset ExpiresAtUtc);

/// <summary>
/// Internal ownership-evidence boundary, not a provider-specific request
/// protocol. Only an approved banking/identity adapter may supply evidence.
/// Implementations must re-check current ownership/revocation on every read.
/// </summary>
public interface IExternalIbanOwnershipVerifier
{
    bool IsAvailable { get; }
    Task<IReadOnlyList<VerifiedWithdrawalDestination>> CurrentVerifiedDestinationsAsync(
        Guid accountId, CancellationToken ct);
}

/// <summary>Shipping default. Without trusted evidence no funds are held.</summary>
public sealed class UnconfiguredExternalIbanOwnershipVerifier
    : IExternalIbanOwnershipVerifier
{
    public bool IsAvailable => false;
    public Task<IReadOnlyList<VerifiedWithdrawalDestination>> CurrentVerifiedDestinationsAsync(
        Guid accountId, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<VerifiedWithdrawalDestination>>(
            Array.Empty<VerifiedWithdrawalDestination>());
}

/// <summary>
/// Provider readiness boundary for the independently supplied logistics
/// business. Operational fleet logic never lives in the marketplace core.
/// </summary>
public interface IExternalLogisticsProvider
{
    bool IsAvailable { get; }
}

/// <summary>
/// Shipping default. Delivery jobs cannot be created without the real adapter.
/// </summary>
public sealed class UnconfiguredExternalLogisticsProvider
    : IExternalLogisticsProvider
{
    public bool IsAvailable => false;
}

/// <summary>Kalabarg remains disabled until its contracted eligibility, reservation,
/// debit, reconciliation and reversal protocols are implemented and acceptance-tested.</summary>
public interface IExternalKalabargProvider
{
    bool IsAvailable { get; }
}
public sealed class UnconfiguredExternalKalabargProvider : IExternalKalabargProvider
{
    public bool IsAvailable => false;
}

/// <summary>BNPL provider selection, eligibility and debt authorization must come
/// from the approved provider, never from buyer-supplied credit claims.</summary>
public interface IExternalBnplProvider
{
    bool IsAvailable { get; }
}
public sealed class UnconfiguredExternalBnplProvider : IExternalBnplProvider
{
    public bool IsAvailable => false;
}

/// <summary>Non-OTP transactional customer SMS provider. Publication/thank-you
/// intents may be persisted, but no sending is registered before provider,
/// verified recipient, consent and idempotent delivery are proven.</summary>
public interface IExternalCustomerSmsProvider
{
    bool IsAvailable { get; }
}
public sealed class UnconfiguredExternalCustomerSmsProvider : IExternalCustomerSmsProvider
{
    public bool IsAvailable => false;
}
