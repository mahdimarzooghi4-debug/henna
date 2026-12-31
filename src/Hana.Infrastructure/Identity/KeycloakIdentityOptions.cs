namespace Hana.Infrastructure.Identity;

public sealed class KeycloakIdentityOptions
{
    public const string WebClient = "hana-web";
    public const string BuyerClient = "hana-buyer";
    public const string SellerClient = "hana-seller";
    public const string ApiAudience = "hana-api";
    public const string IntrospectionClient = "hana-introspection";
    public static readonly string[] RealmRoles = [
        "hana-customer", "hana-seller", "hana-organization-manager", "hana-admin",
        "hana-support", "hana-operations", "hana-finance"
    ];

    public bool Enabled { get; set; }
    public string? Issuer { get; set; }
    public string? WebClientSecret { get; set; }
    public string? BuyerClientSecret { get; set; }
    public string? SellerClientSecret { get; set; }
    public string? IntrospectionClientSecret { get; set; }
    public string? OtpProofSecret { get; set; }
    public string? TokenEncryptionKeyBase64 { get; set; }
    public static readonly TimeSpan SessionLifetime = TimeSpan.FromHours(24);
    // Program overwrites this from the actual hosting environment; production
    // cannot opt out of TLS by setting an environment variable.
    public bool AllowDevelopmentLoopbackHttp { get; set; }

    public bool Ready =>
        Enabled && IsIssuer(Issuer) &&
        ValidSecret(WebClientSecret) && ValidSecret(BuyerClientSecret) &&
        ValidSecret(SellerClientSecret) && ValidSecret(IntrospectionClientSecret) &&
        ValidSecret(OtpProofSecret) && EncryptionKey() is not null &&
        new[] { WebClientSecret, BuyerClientSecret, SellerClientSecret,
            IntrospectionClientSecret, OtpProofSecret }.Distinct(StringComparer.Ordinal).Count() == 5;

    internal byte[]? EncryptionKey()
    {
        try
        {
            if (string.IsNullOrWhiteSpace(TokenEncryptionKeyBase64)) return null;
            var bytes = Convert.FromBase64String(TokenEncryptionKeyBase64);
            return bytes.Length == 32 ? bytes : null;
        }
        catch (FormatException) { return null; }
    }

    private static bool ValidSecret(string? value) =>
        value?.Length is >= 32 and <= 256 && !value.Any(char.IsWhiteSpace);
    private bool IsIssuer(string? value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
        (uri.Scheme == "https" || (AllowDevelopmentLoopbackHttp &&
          uri.Scheme == "http" && uri.IsLoopback)) &&
        !string.IsNullOrWhiteSpace(uri.Host) &&
        string.IsNullOrEmpty(uri.UserInfo) && string.IsNullOrEmpty(uri.Query) &&
        string.IsNullOrEmpty(uri.Fragment) && uri.AbsolutePath == "/realms/henna" &&
        value!.EndsWith("/realms/henna", StringComparison.Ordinal);

    public string? ClientSecret(string client) => client switch
    {
        WebClient => WebClientSecret,
        BuyerClient => BuyerClientSecret,
        SellerClient => SellerClientSecret,
        _ => null
    };

    public static string? ClientFor(string? application) => application switch
    {
        null or "web" => WebClient,
        "buyer" => BuyerClient,
        "seller" => SellerClient,
        _ => null
    };

    public override string ToString() => "[redacted Keycloak identity options]";
}
