import { describe, expect, it, vi } from "vitest";
import {
  googleOAuthConfigurado,
  loadGoogleOAuthEnvConfig,
} from "../../src/modules/integrations/google/oauth-client.js";
import {
  loadMicrosoftOAuthEnvConfig,
  microsoftOAuthConfigurado,
} from "../../src/modules/integrations/microsoft/oauth-client.js";

describe("aplicativo OAuth não cadastrado", () => {
  it.each([
    ["o Google", loadGoogleOAuthEnvConfig, googleOAuthConfigurado],
    ["a Microsoft", loadMicrosoftOAuthEnvConfig, microsoftOAuthConfigurado],
  ])("%s: diz em português, sem nome de variável nem ADR", (nome, carregar, configurado) => {
    for (const v of ["GOOGLE_OAUTH_CLIENT_ID", "MS_OAUTH_CLIENT_ID"]) vi.stubEnv(v, "");
    expect(configurado()).toBe(false);
    expect(carregar).toThrow(
      `O aplicativo de conexão com ${nome} não está configurado nesta instalação.`,
    );
    expect(carregar).not.toThrow(/_OAUTH_|ADR/);
    vi.unstubAllEnvs();
  });
});
