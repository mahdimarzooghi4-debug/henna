package ir.hennamarket.keycloak;

import org.keycloak.Config;
import org.keycloak.authentication.Authenticator;
import org.keycloak.authentication.AuthenticatorFactory;
import org.keycloak.models.AuthenticationExecutionModel;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.provider.ProviderConfigProperty;
import java.util.List;

public final class HennaOtpProofFactory implements AuthenticatorFactory {
    public static final String ID = "henna-otp-proof";
    @Override public String getId() { return ID; }
    @Override public Authenticator create(KeycloakSession session) { return new HennaOtpProofAuthenticator(); }
    @Override public String getDisplayType() { return "Henna verified OTP proof"; }
    @Override public String getReferenceCategory() { return "henna-otp-proof"; }
    @Override public String getHelpText() { return "Accepts a single-use Henna OTP proof from confidential first-party clients only."; }
    @Override public boolean isConfigurable() { return false; }
    @Override public AuthenticationExecutionModel.Requirement[] getRequirementChoices() {
        return new AuthenticationExecutionModel.Requirement[] { AuthenticationExecutionModel.Requirement.REQUIRED };
    }
    @Override public boolean isUserSetupAllowed() { return false; }
    @Override public List<ProviderConfigProperty> getConfigProperties() { return List.of(); }
    @Override public void init(Config.Scope config) {}
    @Override public void postInit(KeycloakSessionFactory factory) {}
    @Override public void close() {}
}
