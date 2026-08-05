export interface WhatsappConfig {
  appId: string;
  appSecret: string;
  accessToken: string;
  wabaId: string;
  phoneNumberId: string;
  signupConfigId: string;
  webhookVerifyToken: string;
  webhookPort: number;
  webhookPublicUrl?: string;
  graphApiVersion: string;
}

const ALL_ENV_KEYS = [
  "META_APP_ID",
  "META_APP_SECRET",
  "META_ACCESS_TOKEN",
  "META_WABA_ID",
  "META_PHONE_NUMBER_ID",
] as const;

/**
 * Carrega a configuração real do Meta App/WhatsApp Cloud API. Deliberadamente falha-rápido em
 * vez de simular: se uma variável exigida não existir, o script para com um erro claro — nunca
 * segue em frente com um valor mockado. Cada script chama isto pedindo só o subconjunto de
 * variáveis que realmente precisa (`require`), para que uma prova que não depende de todas as
 * credenciais (ex.: `prove:webhook-signature`) não seja bloqueada por variáveis que não usa.
 */
export function loadWhatsappConfig(options: { require?: readonly string[] } = {}): WhatsappConfig {
  const required = options.require ?? ALL_ENV_KEYS;
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Spike 7 bloqueado: variável(is) de ambiente ausente(s) (${missing.join(", ")}). Nenhuma credencial de WhatsApp Cloud API foi provisionada ainda — ver README.md "Como desbloquear". Este script não usa mock: falha em vez de simular a chamada real à Cloud API.`,
    );
  }
  return {
    appId: process.env.META_APP_ID ?? "",
    appSecret: process.env.META_APP_SECRET ?? "",
    accessToken: process.env.META_ACCESS_TOKEN ?? "",
    wabaId: process.env.META_WABA_ID ?? "",
    phoneNumberId: process.env.META_PHONE_NUMBER_ID ?? "",
    signupConfigId: process.env.META_SIGNUP_CONFIG_ID ?? "",
    webhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? "",
    webhookPort: Number(process.env.WEBHOOK_PORT ?? "8787"),
    webhookPublicUrl: process.env.WEBHOOK_PUBLIC_URL,
    graphApiVersion: process.env.META_GRAPH_API_VERSION ?? "v21.0",
  };
}
