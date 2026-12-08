import "dotenv/config";
import { homedir } from "node:os";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../src/app.module.js";
import { semearDemo } from "./seed-demo/executar.js";
import { prepararVideo } from "./seed-demo/preparar-video.js";

/**
 * K-CRM-SEED — semente fictícia de demonstração (integradora fictícia CloudMountain). Idempotente:
 * pode ser rodada de novo sem duplicar nada.
 *
 *     # padrão: usuários do IdP, dentro de uma organização EXISTENTE (sem criar conta nem senha)
 *     pnpm --filter api exec tsx scripts/seed-demo.ts --org <id-da-organização>
 *     # passo separado e opcional: arquiva os registros de teste e desativa as contas de teste
 *     pnpm --filter api exec tsx scripts/seed-demo.ts --org <id> --preparar-video
 *     # modo antigo: organização NOVA com contas locais (senhas só em arquivo 0600)
 *     pnpm --filter api exec tsx scripts/seed-demo.ts --criar-org-local [--arquivo-de-senhas=<caminho>]
 *
 * Imprime só e-mails e perfis, nunca senha. Detalhes em `docs/tecnico/semente-de-demonstracao.md`.
 */
function valorDe(args: string[], nome: string): string | undefined {
  const i = args.findIndex((a) => a === nome || a.startsWith(`${nome}=`));
  if (i < 0) return undefined;
  const a = args[i]!;
  return a.includes("=") ? a.slice(nome.length + 1) : args[i + 1];
}

async function main() {
  const args = process.argv.slice(2);
  const org = valorDe(args, "--org");
  const local = args.includes("--criar-org-local");
  const preparar = args.includes("--preparar-video");
  if (local && org) throw new Error("--org e --criar-org-local não se combinam");
  if (!local && !org)
    throw new Error("informe --org <id da organização existente> (ou --criar-org-local)");
  if (preparar && !org) throw new Error("--preparar-video exige --org <id>");

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  try {
    if (preparar) {
      const r = await prepararVideo(app, { organizacaoId: org! });
      console.log(`organização ${r.organizacaoId}: preparo do vídeo (nada foi apagado)`);
      for (const [entidade, itens] of Object.entries(r.arquivados))
        console.log(`  ${entidade}: ${itens.length} arquivado(s)`);
      console.log(`  oportunidades a renomear pela tela: ${r.renomearPelaTela.length}`);
      for (const o of r.renomearPelaTela) console.log(`    ${o.id} — ${o.titulo}`);
      console.log(`  usuários desativados: ${r.desativados.length}`);
      for (const e of r.desativados) console.log(`    ${e}`);
      for (const x of r.recusados) console.log(`recusado pelo produto: ${x}`);
      return;
    }

    const arquivoDeSenhas = local
      ? (valorDe(args, "--arquivo-de-senhas") ?? join(homedir(), "cmcrm-seed-demo-senhas.txt"))
      : undefined;
    const relatorio = await semearDemo(app, { organizacaoId: org, arquivoDeSenhas });
    console.log(
      `organização ${relatorio.organizacaoCriada ? "criada" : "existente"} (${relatorio.modo}): ${relatorio.organizacaoId}`,
    );
    console.log("contas resolvidas (e-mail — perfil):");
    for (const c of relatorio.contas) console.log(`  ${c.email} — ${c.perfil}`);
    if (relatorio.faltantes.length > 0) {
      console.log("FALTAM (sem usuário ativo na organização; rode de novo quando existirem):");
      for (const f of relatorio.faltantes) console.log(`  ${f.email} — ${f.perfil} (${f.motivo})`);
      for (const [entidade, n] of Object.entries(relatorio.adiados))
        console.log(`  adiado: ${entidade} ${n}`);
    }
    console.log("entidades (criadas / já existiam):");
    for (const [entidade, c] of Object.entries(relatorio.contagens))
      console.log(`  ${entidade}: ${c.criados} / ${c.existentes}`);
    for (const aviso of relatorio.avisos) console.log(`aviso: ${aviso}`);
    if (arquivoDeSenhas && relatorio.contagens.usuarios?.criados)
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
