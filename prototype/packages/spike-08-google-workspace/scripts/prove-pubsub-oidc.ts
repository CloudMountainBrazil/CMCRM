import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from "jose";
import { verifyPushToken } from "../src/pubsub/verifyPushToken.js";

/**
 * Doc 09 §3 "Pub/Sub" — verificação criptográfica real do token OIDC que o Pub/Sub anexa a cada
 * notificação push. Roda hoje sem nenhuma credencial real do Google: gera um par de chaves
 * RSA sintético, assina um token com ele (simulando o que o Google faria com a chave privada
 * real) e injeta a chave pública sintética como JWKS local em `verifyPushToken` — mesmo espírito
 * do teste de assinatura HMAC com secret sintético do Spike 7 (`verifySignature.test.ts`).
 */
async function main() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  jwk.kid = "synthetic-key-1";
  jwk.alg = "RS256";
  jwk.use = "sig";
  const jwks = createLocalJWKSet({ keys: [jwk] });

  const audience = "https://cmcrm-spike08.example/pubsub/gmail";

  const validToken = await new SignJWT({ email: "gmail-api-push@system.gserviceaccount.com" })
    .setProtectedHeader({ alg: "RS256", kid: "synthetic-key-1" })
    .setIssuedAt()
    .setIssuer("https://accounts.google.com")
    .setAudience(audience)
    .setExpirationTime("5m")
    .sign(privateKey);

  const wrongAudienceToken = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "synthetic-key-1" })
    .setIssuedAt()
    .setIssuer("https://accounts.google.com")
    .setAudience("https://outro-audience.example")
    .setExpirationTime("5m")
    .sign(privateKey);

  const expiredToken = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "synthetic-key-1" })
    .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
    .setIssuer("https://accounts.google.com")
    .setAudience(audience)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 1800)
    .sign(privateKey);

  const { privateKey: otherPrivateKey } = await generateKeyPair("RS256");
  const tamperedSignerToken = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "synthetic-key-1" }) // kid não existe na JWKS confiada (assinado por OUTRA chave)
    .setIssuedAt()
    .setIssuer("https://accounts.google.com")
    .setAudience(audience)
    .setExpirationTime("5m")
    .sign(otherPrivateKey);

  console.log("[prove-pubsub-oidc] token válido, aceito:", (await verifyPushToken(`Bearer ${validToken}`, { expectedAudience: audience, jwks })).valid === true);
  console.log(
    "[prove-pubsub-oidc] audience errada, rejeitado:",
    (await verifyPushToken(`Bearer ${wrongAudienceToken}`, { expectedAudience: audience, jwks })).valid === false,
  );
  console.log("[prove-pubsub-oidc] token expirado, rejeitado:", (await verifyPushToken(`Bearer ${expiredToken}`, { expectedAudience: audience, jwks })).valid === false);
  console.log(
    "[prove-pubsub-oidc] assinado por outra chave, rejeitado:",
    (await verifyPushToken(`Bearer ${tamperedSignerToken}`, { expectedAudience: audience, jwks })).valid === false,
  );
  console.log(
    "[prove-pubsub-oidc] header Authorization ausente, rejeitado:",
    (await verifyPushToken(undefined, { expectedAudience: audience, jwks })).valid === false,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
