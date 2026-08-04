export interface FollowUpInput {
  organizationId: string;
  opportunityId: string;
}

export async function sendFollowUpNotification(input: FollowUpInput): Promise<string> {
  return `follow-up enviado para oportunidade ${input.opportunityId} (org ${input.organizationId})`;
}

export async function markBackendFirstProof(label: string): Promise<string> {
  return `prova backend-first concluida no servidor, sem cliente conectado: ${label} @ ${new Date().toISOString()}`;
}

// Estado mutável em memória do worker só para simular uma falha transiente real
// (ex.: API externa fora do ar por N tentativas) e provar a política de retry do Temporal,
// não é um mock do resultado — a activity de fato lança erro nas duas primeiras tentativas.
const flakyAttempts = new Map<string, number>();

export async function flakyExternalCall(callId: string): Promise<string> {
  const attempt = (flakyAttempts.get(callId) ?? 0) + 1;
  flakyAttempts.set(callId, attempt);
  if (attempt < 3) {
    throw new Error(`falha transiente simulada (tentativa ${attempt}/3) para ${callId}`);
  }
  return `sucesso na tentativa ${attempt} para ${callId}`;
}

export async function stepA(): Promise<string> {
  return "stepA (comportamento v1)";
}

export async function stepB(): Promise<string> {
  return "stepB (comportamento v2, pos-upgrade)";
}
