import { erasureLedgerConfigFromEnv, verifyErasureLedger } from "db";

/**
 * EXT-CRM-01: verificação da cadeia do livro das eliminações por linha de comando (antes só
 * existia a função). Usa a mesma config do worker (`ERASURE_LEDGER_DIR`,
 * `ERASURE_LEDGER_HMAC_KEY_FILE`). Devolve o código de saída: 0 cadeia íntegra, 1 quebrada ou
 * config inválida. Imprime só contagem, seq/prefixo do hash do head e o ponto da quebra; nunca a
 * chave nem os ids do livro.
 */
export async function runVerifyErasureLedger(
  env: NodeJS.ProcessEnv,
  out: (line: string) => void,
): Promise<number> {
  let cfg;
  try {
    cfg = erasureLedgerConfigFromEnv(env);
  } catch (e) {
    out(`FALHOU: ${e instanceof Error ? e.message : "config do livro inválida"}`);
    return 1;
  }
  const v = await verifyErasureLedger(cfg);
  const modo = cfg.hmacKey ? "HMAC" : "SHA-256 puro (sem chave)";
  if (!v.ok) {
    out(
      `FALHOU: cadeia quebrada em ${v.error!.segment}:${v.error!.line} — ${v.error!.reason} (modo ${modo})`,
    );
    return 1;
  }
  out(
    `OK: cadeia íntegra, ${v.entries.length} linha(s), modo ${modo}` +
      (v.head ? `, head seq=${v.head.seq} hash=${v.head.hash.slice(0, 12)}…` : ", livro vazio"),
  );
  return 0;
}
