import { computeSignature, verifySignature } from "../src/webhook/verifySignature.js";

// Autoteste local da função de verificação, contra um payload sintético — NÃO é tráfego real da
// Meta, prova só a função de assinatura em isolamento (o que já pode ser validado hoje, sem
// nenhuma credencial). A prova REAL (webhook de verdade recebido da Meta) continua pendente:
// exige META_APP_SECRET real + túnel HTTPS público + evento disparado pela Meta. Ver README.md.
const fakeSecret = "spike07-local-self-test-secret";
const payload = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ status: "delivered" }] } }] }] });
const signature = computeSignature(fakeSecret, payload);

console.log("[prove-webhook-signature] payload sintético assinado localmente.");
console.log("assinatura válida aceita:", verifySignature(fakeSecret, payload, signature));
console.log("assinatura de corpo adulterado rejeitada:", !verifySignature(fakeSecret, payload + "tampered", signature));
console.log("header ausente rejeitado:", !verifySignature(fakeSecret, payload, undefined));
console.log(
  "\nPendente: prova REAL contra webhook da Meta (META_APP_SECRET real + túnel HTTPS público + evento disparado pela Meta).",
);
