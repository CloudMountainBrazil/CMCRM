import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Fase 5 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 4 (ADR 0013 §2.8, decisão D7) —
 * **o verbo certo para cada peça**.
 *
 * A decisão D7 é curta de enunciar e fácil de errar na hora: *restaurar* código e banco da
 * aplicação; *drenar* o Temporal, nunca restaurar o histórico dele; *tocar* o Keycloak só se a
 * atualização o tiver tocado, e nunca restaurar o banco dele; deixar o banco de teste **fora**.
 * Escrita como texto num documento, ela vale enquanto alguém a lê antes de agir. Este módulo a
 * transforma em algo que a máquina produz sozinha, **derivada do diff git real** entre a versão
 * que está instalada e a release alvo — e que a tela mostra ANTES de o administrador decidir.
 *
 * ## Por que o diff decide, e não uma lista fixa
 *
 * "Tocar o Keycloak só se ele foi tocado" é uma condição sobre o conteúdo da atualização, não
 * sobre a instalação. A única fonte que sabe responder é o conjunto de arquivos que mudaram entre
 * as duas refs. Uma lista fixa de passos ou (a) reaplica o Keycloak sempre — e um `bootstrap`
 * desnecessário num realm de produção é risco gratuito — ou (b) nunca o reaplica, e a atualização
 * que muda um client OIDC quebra o login sem que nada no plano tivesse avisado.
 *
 * ## Duas peças NUNCA dependem do diff, de propósito
 *
 * O **Temporal** entra em todo plano, com o verbo `drenar`, mesmo que a atualização não toque numa
 * linha de `infra/temporal`: o worker precisa parar de aceitar tarefa nova e terminar as em voo
 * antes de o código sob ele mudar. E `restaurar` nunca é opção para ele — o banco do Temporal é um
 * log de execução, e rebobiná-lo reexecuta efeito já aplicado: e-mail reenviado, WhatsApp
 * reenviado, IA cobrada de novo.
 *
 * O **banco de teste** entra em todo plano com o verbo `nao_tocar`, e isso não é enfeite: ele é
 * exatamente a peça que alguém incluiria por engano ao escrever "restaurar o banco", porque as
 * duas URLs moram no mesmo `.env` e diferem por uma porta.
 *
 * ## O que este módulo NÃO faz
 *
 * Não aplica nada. Não roda `git checkout`, não roda migration, não reinicia serviço. Ele produz o
 * plano; executá-lo é o modo de produção, que D5 mantém fora desta frente — não existe servidor de
 * produção do CMCRM. Um módulo que produz o plano é honesto sobre isso; um que "aplicaria se
 * pudesse" seria código nunca executado se passando por caminho pronto.
 */

/** O que se faz com uma peça. É o vocabulário inteiro de D7 — não há outros verbos. */
export type VerboDaPeca =
  /** Voltar ao estado anterior a partir de uma cópia: código (git) e banco da aplicação (backup). */
  | "restaurar"
  /** Parar de aceitar trabalho novo, esperar o que está em voo, subir de novo. Nunca rebobinar. */
  | "drenar"
  /** Reaplicar a configuração idempotente — só quando a atualização mexeu nela. */
  | "reaplicar"
  /** Deliberadamente fora: mexer aqui destruiria dado que a atualização nunca prometeu preservar. */
  | "nao_tocar";

export interface PecaDoPlano {
  /** Identificador estável da peça — a tela e o histórico casam por ele, não pelo rótulo. */
  chave: "codigo" | "banco_da_aplicacao" | "temporal" | "keycloak" | "banco_de_teste";
  rotulo: string;
  verbo: VerboDaPeca;
  /** O que fazer, em português, na ordem em que se faz. */
  passos: string[];
  /** Por que este verbo e não outro. É a parte que impede alguém de "melhorar" o plano depois. */
  motivo: string;
  /** Verdadeiro quando o diff desta atualização mexeu nesta peça. */
  afetadaPelaAtualizacao: boolean;
}

export interface PlanoDeAtualizacao {
  /** A ref que está instalada agora (saída de `git describe`, ou um SHA). */
  refAtual: string;
  /** A ref da release alvo — a tag que o `code_ref` da release aponta. */
  refAlvo: string;
  /** Falso quando a ref alvo não existe neste checkout: aí não há plano, há um problema. */
  refAlvoExiste: boolean;
  /** Quantos commits separam as duas refs, quando dá para calcular. */
  commitsDeDiferenca: number | null;
  arquivosAlterados: number;
  /** Migrations que a atualização acrescenta — o gatilho do backup do banco da aplicação. */
  migrationsNovas: string[];
  tocaKeycloak: boolean;
  tocaTemporal: boolean;
  tocaPacotes: boolean;
  /** As cinco peças, sempre as cinco: uma peça omitida é uma peça esquecida. */
  pecas: PecaDoPlano[];
  /** O que impede este plano de ser aplicado hoje, se algo impedir. Vazio não é promessa. */
  impedimentos: string[];
}

export interface OpcoesDoPlano {
  /** Raiz do repositório git. No CMCRM é `/home/sakae/projects/cmcrm`, com o código em `production/`. */
  repoDir: string;
  refAtual: string;
  refAlvo: string;
  /**
   * Injetável para o teste exercitar planos que o repositório real não produz hoje (uma
   * atualização que toca o Keycloak, por exemplo) sem fabricar commits.
   */
  executarGit?: (args: string[], repoDir: string) => Promise<string>;
  /**
   * Verdadeiro quando esta instalação tem um executor de aplicação configurado. Hoje é sempre
   * falso (D5) — e o plano diz isso em vez de deixar o administrador supor.
   */
  aplicacaoHabilitada?: boolean;
}

async function gitPadrao(args: string[], repoDir: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd: repoDir, maxBuffer: 8 * 1024 * 1024 });
  return stdout;
}

/** Prefixos dentro de `production/` que identificam cada peça no diff. */
const PREFIXO_KEYCLOAK = "production/infra/keycloak/";
const PREFIXO_TEMPORAL = "production/infra/temporal/";
const PREFIXO_MIGRATIONS = "production/packages/db/migrations/";
const PREFIXO_PACOTES = "production/packages/";

export async function montarPlanoDeAtualizacao(opcoes: OpcoesDoPlano): Promise<PlanoDeAtualizacao> {
  const git = opcoes.executarGit ?? gitPadrao;
  const impedimentos: string[] = [];

  let refAlvoExiste = true;
  try {
    await git(["rev-parse", "--verify", `${opcoes.refAlvo}^{commit}`], opcoes.repoDir);
  } catch {
    refAlvoExiste = false;
    impedimentos.push(
      `A referência "${opcoes.refAlvo}" da release não existe neste checkout. Sem ela não há o que comparar nem o que aplicar — confira se a tag foi empurrada para o repositório.`,
    );
  }

  let arquivos: string[] = [];
  let commitsDeDiferenca: number | null = null;
  if (refAlvoExiste) {
    try {
      const saida = await git(
        ["diff", "--name-only", `${opcoes.refAtual}..${opcoes.refAlvo}`],
        opcoes.repoDir,
      );
      arquivos = saida
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const contagem = await git(
        ["rev-list", "--count", `${opcoes.refAtual}..${opcoes.refAlvo}`],
        opcoes.repoDir,
      );
      commitsDeDiferenca = Number.parseInt(contagem.trim(), 10);
      if (Number.isNaN(commitsDeDiferenca)) commitsDeDiferenca = null;
    } catch (erro) {
      // Diff impossível (refs sem ancestral comum, checkout raso) não pode virar um plano vazio
      // que parece dizer "nada muda" — é a diferença entre "não muda nada" e "não sei o que muda".
      impedimentos.push(
        `Não foi possível comparar ${opcoes.refAtual} com ${opcoes.refAlvo}: ${erro instanceof Error ? erro.message : String(erro)}. O plano abaixo assume o pior caso para cada peça.`,
      );
      arquivos = [];
    }
  }

  const semDiffConfiavel = !refAlvoExiste || impedimentos.length > 0;
  const migrationsNovas = arquivos
    .filter((a) => a.startsWith(PREFIXO_MIGRATIONS))
    .map((a) => a.slice(PREFIXO_MIGRATIONS.length));
  const tocaKeycloak = arquivos.some((a) => a.startsWith(PREFIXO_KEYCLOAK));
  const tocaTemporal = arquivos.some((a) => a.startsWith(PREFIXO_TEMPORAL));
  const tocaPacotes = arquivos.some((a) => a.startsWith(PREFIXO_PACOTES));

  if (opcoes.aplicacaoHabilitada !== true) {
    impedimentos.push(
      "Esta instalação não tem executor de aplicação habilitado: não existe servidor de produção do CMCRM (decisão D5 do plano de integração). A solicitação é registrada no histórico com o desfecho real — NÃO aplicada —, e o plano abaixo é o que valeria quando existir.",
    );
  }

  const pecas: PecaDoPlano[] = [
    {
      chave: "codigo",
      rotulo: "Código da aplicação",
      verbo: "restaurar",
      afetadaPelaAtualizacao: arquivos.length > 0 || semDiffConfiavel,
      passos: [
        `Anotar a referência atual (${opcoes.refAtual}) antes de qualquer coisa — é para onde o rollback volta.`,
        `\`git fetch --tags\` e \`git checkout ${opcoes.refAlvo}\`.`,
        tocaPacotes
          ? "`pnpm install` e `pnpm build` — a atualização mexe em `packages/`, e os consumidores leem o `dist/`."
          : "`pnpm install --frozen-lockfile` e `pnpm build`.",
        "Rollback: `git checkout` da referência anotada acima, `pnpm install`, `pnpm build`.",
      ],
      motivo:
        "Código é a única peça em que restaurar é barato e completo: o git guarda o estado anterior inteiro, e voltar a ele não desfaz nada que já aconteceu no mundo.",
    },
    {
      chave: "banco_da_aplicacao",
      rotulo: "Banco de dados da aplicação (cmcrm_prod)",
      verbo: "restaurar",
      afetadaPelaAtualizacao: migrationsNovas.length > 0 || semDiffConfiavel,
      passos:
        migrationsNovas.length > 0
          ? [
              `Backup ANTES de migrar: \`pg_dump\` do banco da aplicação, guardado com o nome da referência de origem (${opcoes.refAtual}).`,
              `Aplicar as ${migrationsNovas.length} migration(s) nova(s): ${migrationsNovas.join(", ")}.`,
              "Rollback: restaurar o backup tomado acima. O `down()` das migrations existe e é provado reversível a cada fase, mas restaurar o dump é o caminho que não depende de o `down()` da migration mais nova estar correto.",
            ]
          : [
              "Esta atualização não acrescenta migration nenhuma — o schema não muda.",
              "Backup mesmo assim antes de aplicar: barato, e é o que permite o rollback do código não virar um rollback pela metade.",
              "Rollback: restaurar o backup, se ele chegou a ser usado.",
            ],
      motivo:
        "É a peça que guarda o dado do cliente. Restaurar é o verbo certo porque o estado anterior é recuperável de uma cópia — mas só se a cópia foi feita antes, e é por isso que o backup é passo, não recomendação.",
    },
    {
      chave: "temporal",
      rotulo: "Temporal (worker e histórico de execução)",
      verbo: "drenar",
      // Entra em todo plano, mexa ou não o diff em `infra/temporal`: o worker roda o código que
      // está sendo trocado sob ele.
      afetadaPelaAtualizacao: true,
      passos: [
        "Antes: parar de aceitar tarefa nova e esperar as em voo terminarem (drenar a fila do worker).",
        "Trocar o código, aplicar o resto do plano.",
        "Depois: subir o worker de novo — ele reconecta e retoma o que ficou pendente.",
        "Rollback: drenar de novo e subir o worker sobre o código restaurado.",
      ],
      motivo:
        "NUNCA restaurar o histórico do Temporal. O banco dele é um log de execução, não um estado: rebobiná-lo reexecuta efeito que já aconteceu no mundo real — e-mail reenviado ao cliente, mensagem de WhatsApp reenviada, chamada de IA cobrada de novo. Drenar preserva o que está em voo sem reexecutar o que já saiu.",
    },
    {
      chave: "keycloak",
      rotulo: "Keycloak (realm, clients, papéis)",
      verbo: tocaKeycloak || semDiffConfiavel ? "reaplicar" : "nao_tocar",
      afetadaPelaAtualizacao: tocaKeycloak || semDiffConfiavel,
      passos:
        tocaKeycloak || semDiffConfiavel
          ? [
              "A atualização mexe em `infra/keycloak/` — rodar o bootstrap idempotente do realm depois de trocar o código.",
              "Rollback: rodar o bootstrap da referência ANTERIOR, que é idempotente e reescreve a configuração de volta.",
              "Em nenhuma hipótese restaurar o banco do Keycloak.",
            ]
          : [
              "A atualização não toca em `infra/keycloak/`: não fazer nada aqui, nem no rollback.",
              "Em nenhuma hipótese restaurar o banco do Keycloak.",
            ],
      motivo:
        "Restaurar o banco do Keycloak apagaria as credenciais TOTP que os usuários registraram — e já está provado (doc 14, Fases 12-14) que credencial TOTP só nasce do fluxo real do navegador: o que for apagado exige que cada usuário reconfigure o segundo fator. A configuração do realm é reaplicável de forma idempotente; a credencial dos usuários não é reconstruível de lado nenhum.",
    },
    {
      chave: "banco_de_teste",
      rotulo: "Banco de dados de teste",
      verbo: "nao_tocar",
      afetadaPelaAtualizacao: false,
      passos: [
        "Fora do plano de atualização e fora do rollback, em qualquer cenário.",
        "As migrations de teste são aplicadas pelo fluxo de desenvolvimento, não por uma atualização de produção.",
      ],
      motivo:
        "Está escrito aqui exatamente porque é a peça que alguém incluiria por engano: a URL do banco de teste mora no mesmo arquivo de configuração que a do banco da aplicação e difere por uma porta. Um `restaurar o banco` genérico acerta as duas.",
    },
  ];

  return {
    refAtual: opcoes.refAtual,
    refAlvo: opcoes.refAlvo,
    refAlvoExiste,
    commitsDeDiferenca,
    arquivosAlterados: arquivos.length,
    migrationsNovas,
    tocaKeycloak,
    tocaTemporal,
    tocaPacotes,
    pecas,
    impedimentos,
  };
}

/**
 * A referência que o `git describe --tags --always --long --dirty` produz não é uma ref que o git
 * saiba resolver de volta em todos os casos (`v0.4.0-3-gabc1234` resolve; `abc1234-dirty` não).
 * A comparação precisa de algo que o git aceite — o SHA sempre aceita.
 */
export function refComparavel(versaoDescrita: string | null, gitSha: string | null): string | null {
  if (gitSha) return gitSha;
  if (!versaoDescrita) return null;
  return versaoDescrita.replace(/-dirty$/, "");
}
