import "dotenv/config";
import { homedir } from "node:os";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../src/app.module.js";
import { semearDemo } from "./seed-demo/executar.js";

/**
 * K-CRM-SEED — semente fictícia de demonstração (organização "CloudMountain Demonstração",
 * integradora fictícia Serra Alta). Idempotente: pode ser rodada de novo sem duplicar nada.
 *
 *     pnpm --filter api exec tsx scripts/seed-demo.ts [--arquivo-de-senhas=<caminho>]
 *
 * Cria uma organização NOVA na instalação (não mexe nas existentes). Imprime só e-mails e perfis;
 * as senhas das contas criadas vão para o arquivo (modo 0600) e nunca para a saída. Detalhes em
 * `docs/tecnico/semente-de-demonstracao.md`.
 */
async function main() {
  const argumento = process.argv.slice(2).find((a) => a.startsWith("--arquivo-de-senhas="));
  const arquivoDeSenhas =
    argumento?.slice("--arquivo-de-senhas=".length) ??
    join(homedir(), "cmcrm-seed-demo-senhas.txt");

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  try {
    const relatorio = await semearDemo(app, { arquivoDeSenhas });
    console.log(
      `organização ${relatorio.organizacaoCriada ? "criada" : "já existia"}: ${relatorio.organizacaoId}`,
    );
    console.log("contas (e-mail — perfil):");
    for (const c of relatorio.contas) console.log(`  ${c.email} — ${c.perfil}`);
    console.log("entidades (criadas / já existiam):");
    for (const [entidade, c] of Object.entries(relatorio.contagens))
      console.log(`  ${entidade}: ${c.criados} / ${c.existentes}`);
    for (const aviso of relatorio.avisos) console.log(`aviso: ${aviso}`);
    if (relatorio.contas.length > 0 && relatorio.contagens.usuarios?.criados)
      console.log(`senhas das contas novas gravadas em ${arquivoDeSenhas} (modo 0600)`);
  } finally {
    await app.close();
  }
}

main().catch((erro: unknown) => {
  const detalhe = process.env.SEED_DEBUG ? (erro as Error).stack : (erro as Error).message;
  console.error(erro instanceof Error ? detalhe : erro);
  process.exit(1);
});
