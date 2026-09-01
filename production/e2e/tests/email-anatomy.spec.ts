import "dotenv/config";
import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { createDb, createPool, withTenant } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * doc 19 Fase 3 — "E-mail com anatomia de cliente".
 *
 * Prova, na tela real, as três coisas que o achado A05 dizia não existir: de quem veio, para
 * quem foi, quem estava em cópia — e a metade que a decisão D08 exige em voz alta, que é a
 * mensagem SEM cabeçalho dizer que não sabe, em vez de mostrar o contato da thread como se
 * fosse o remetente conferido.
 *
 * **Por que as mensagens são semeadas direto no Postgres.** O único caminho real de entrada
 * de e-mail é o polling IMAP, e ele passa por `resolvePublicHost` (guarda de SSRF, sem bypass
 * por design): um servidor IMAP de teste só existe em endereço privado, então nenhuma spec —
 * e2e ou não — consegue exercitar a ingestão real por aqui. Essa metade tem prova própria e
 * real, contra um servidor IMAP de verdade: `infra/temporal/test/imap-sync-real.spec.ts`
 * monta um e-mail com dois destinatários e um em cópia, faz `APPEND` no Greenmail, roda a
 * sincronização de verdade e confere as colunas gravadas. O que se semeia aqui é o RESULTADO
 * daquele caminho, na forma exata em que ele grava (`to_addresses`/`cc_addresses` como lista
 * de `{address, name}`, `bcc_addresses` null para mensagem recebida) — a mesma técnica de
 * `sla-reassignment.spec.ts`, pelo mesmo `withTenant()` da aplicação, sem bypass de RLS.
 */
const stamp = Date.now();
const adminEmail = `admin@fase3-email-anatomia-${stamp}.test`;
const orgDisplayName = `Fase3 Email Anatomia ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

const CONTATO = "joana.mendes@cliente-anatomia.test";
const OUTRO_DESTINATARIO = "compras@cliente-anatomia.test";
const EM_COPIA = "diretoria@cliente-anatomia.test";
const ASSUNTO = `Revisão de escopo ${stamp}`;
const TEXTO_ESCRITO_AGORA = "Fechado, pode seguir com a revisão.";
const TEXTO_CITADO = "Podemos fechar o escopo desta semana?";

test("e-mail com anatomia de cliente: De/Para/Cc por mensagem, citação recolhida, e a mensagem sem cabeçalho dizendo que não sabe", async ({
  page,
  request,
}) => {
  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: {
        nomeCompleto: "Admin Fase3 Email Anatomia",
        email: adminEmail,
        senha: E2E_TEST_PASSWORD,
      },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "44.555.666/0001-77",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Base E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();
  const { organizationId } = (await bootstrapResponse.json()) as { organizationId: string };

  const db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  const threadComAssunto = randomUUID();
  const threadSemAssunto = randomUUID();
  try {
    await withTenant(db, { organizationId }, async (trx) => {
      await trx
        .insertInto("communications")
        .values([
          {
            id: threadComAssunto,
            organization_id: organizationId,
            channel: "email",
            contact_phone: null,
            contact_email: CONTATO,
            contact_name: "Joana Mendes",
            external_thread_id: `<raiz-${stamp}@cliente-anatomia.test>`,
            subject: ASSUNTO,
            status: "aguardando_humano",
            last_message_at: "2026-08-18T13:00:00.000Z",
            last_message_preview: TEXTO_ESCRITO_AGORA,
          },
          {
            id: threadSemAssunto,
            organization_id: organizationId,
            channel: "email",
            contact_phone: null,
            contact_email: `sem-assunto-${stamp}@cliente-anatomia.test`,
            contact_name: "Contato Sem Assunto",
            external_thread_id: `<sem-assunto-${stamp}@cliente-anatomia.test>`,
            subject: null,
            status: "aguardando_humano",
            last_message_at: "2026-08-17T13:00:00.000Z",
            last_message_preview: "Mensagem de thread sem assunto.",
          },
        ])
        .execute();

      await trx
        .insertInto("communication_messages")
        .values([
          // Sincronizada DEPOIS da migration 0067: tem cabeçalho real e histórico citado.
          {
            organization_id: organizationId,
            communication_id: threadComAssunto,
            direction: "inbound",
            kind: "text",
            body: `${TEXTO_ESCRITO_AGORA}\n\nEm ter., 18 de ago. de 2026 às 09:12, Ana <ana@fornecedor.test> escreveu:\n> ${TEXTO_CITADO}`,
            body_html: null,
            external_message_id: `<com-cabecalho-${stamp}@cliente-anatomia.test>`,
            from_address: CONTATO,
            from_name: "Joana Mendes",
            to_addresses: JSON.stringify([
              { address: "comercial@cmcrm-dev.test", name: "Comercial CMCRM" },
              { address: OUTRO_DESTINATARIO, name: null },
            ]),
            cc_addresses: JSON.stringify([{ address: EM_COPIA, name: null }]),
            sent_at: "2026-08-18T12:00:00.000Z",
          },
          // Ingerida ANTES da migration existir (D08): as três colunas ficam null, e é a
          // tela que precisa dizer isso — é o caso das 12 threads que já estavam no banco.
          {
            organization_id: organizationId,
            communication_id: threadComAssunto,
            direction: "inbound",
            kind: "text",
            body: "Mensagem antiga, sincronizada antes de o cabeçalho existir.",
            body_html: null,
            external_message_id: `<sem-cabecalho-${stamp}@cliente-anatomia.test>`,
            sent_at: "2026-08-18T13:00:00.000Z",
          },
          {
            organization_id: organizationId,
            communication_id: threadSemAssunto,
            direction: "inbound",
            kind: "text",
            body: "Mensagem de thread sem assunto.",
            body_html: null,
            external_message_id: `<thread-sem-assunto-${stamp}@cliente-anatomia.test>`,
            sent_at: "2026-08-17T13:00:00.000Z",
          },
        ])
        .execute();
    });
  } finally {
    await db.destroy();
  }

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  await page.goto("/app/communications");

  const lista = page.getByTestId("email-thread-list");
  await expect(lista.getByTestId("email-thread-item").first()).toBeVisible();

  // Entregável 2: assunto que não existe DIZ que não existe, em vez de mostrar o e-mail do
  // contato na tipografia de assunto, que era o comportamento anterior.
  await expect(lista.getByText("(sem assunto)")).toBeVisible();
  await expect(lista.getByText(ASSUNTO)).toBeVisible();

  // Anatomia de lista: a conversa com duas mensagens mostra o número; a de uma, não.
  const threadDeDuas = lista.getByTestId("email-thread-item").filter({ hasText: ASSUNTO });
  await expect(threadDeDuas.getByTestId("email-thread-message-count")).toHaveText("2");

  await threadDeDuas.click();

  // A mais recente é a SEM cabeçalho: a tela diz que não sabe, e não inventa o remetente.
  const leitor = page.getByTestId("email-reader");
  await expect(leitor.getByTestId("email-header-unavailable")).toBeVisible();

  // Entregável 1: a mensagem com cabeçalho real, expandida a partir do histórico.
  await leitor.getByTestId("email-message-collapsed").click();
  const cartaoComCabecalho = leitor
    .getByTestId("email-message-card")
    .filter({ hasText: TEXTO_ESCRITO_AGORA });
  await expect(cartaoComCabecalho.getByTestId("email-message-from")).toHaveText(
    `Joana Mendes <${CONTATO}>`,
  );
  const destinatarios = cartaoComCabecalho.getByTestId("email-message-recipients");
  await expect(destinatarios).toContainText(OUTRO_DESTINATARIO);
  await expect(destinatarios).toContainText(EM_COPIA);

  // Entregável 3: o histórico citado começa recolhido e abre no "…".
  await expect(cartaoComCabecalho).toContainText(TEXTO_ESCRITO_AGORA);
  await expect(cartaoComCabecalho).not.toContainText(TEXTO_CITADO);
  await cartaoComCabecalho.getByTestId("email-quote-toggle").click();
  await expect(cartaoComCabecalho.getByTestId("email-quoted-body")).toContainText(TEXTO_CITADO);
});
