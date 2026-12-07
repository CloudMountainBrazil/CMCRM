import { Inject, Injectable, Logger } from "@nestjs/common";
import nodemailer from "nodemailer";
import type { Kysely } from "kysely";
import { withTenant, type Database } from "db";
import { decryptSecret, resolvePublicHost, sendMail } from "integrations-security";
import { KYSELY_DB } from "../../db/db.module.js";

/**
 * F3 do doc 16, D30 — o e-mail dos **marcos fortes**.
 *
 * §2.8 do plano: "Aviso dentro do CRM para tudo; e-mail só nos marcos fortes: devolvida, proposta
 * pronta, cancelamento aprovado." Os três estão em `MARCOS_FORTES` (`inbound-contract.ts`), e a
 * lista é do produto, não do corpo da requisição: quem decide o que merece tirar alguém do
 * trabalho é quem manda o e-mail, não quem pede que ele seja mandado.
 *
 * ## Por que a conexão COMPARTILHADA, e nunca a pessoal
 *
 * `CustomEmailIntegrationService.resolveSendableConnection` prioriza a conexão pessoal de quem
 * está respondendo, e é o certo quando alguém responde a um cliente. Aqui não há "quem responde":
 * é o sistema avisando o vendedor. Usar a conexão pessoal DELE mandaria o e-mail dele para ele
 * mesmo, e usar a de outra pessoa assinaria o aviso com o nome errado. A conexão da organização
 * (`user_id is null`) é a única que representa o produto.
 *
 * ## O que este serviço nunca faz
 *
 * Fingir sucesso. Sem conexão configurada, sem e-mail do destinatário ou com o SMTP recusando, o
 * caminho registra e desiste — o aviso dentro do CRM já aconteceu e é o que sustenta o produto.
 * A porta responde 202 antes disto rodar, então uma falha aqui nunca vira erro do outro lado.
 */

const ASSUNTO: Record<string, string> = {
  returned: "Demanda devolvida pelo pré-vendas",
  proposal_ready: "Proposta entregue pelo Pre-Sales",
  cancellation_ack: "Cancelamento confirmado pelo pré-vendas",
};

export interface AvisoDeMarcoForte {
  organizationId: string;
  demandId: string;
  opportunityId: string;
  opportunityName: string;
  sentByUserId: string | null;
  evento: string;
  motivo: string | null;
  quem: string | null;
}

function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

@Injectable()
export class PresalesInboundEmailService {
  private readonly logger = new Logger(PresalesInboundEmailService.name);

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async avisarMarcoForte(aviso: AvisoDeMarcoForte): Promise<void> {
    const tenant = { organizationId: aviso.organizationId };

    const alvo = await withTenant(this.db, tenant, async (trx) => {
      const destinatario = aviso.sentByUserId
        ? await trx
            .selectFrom("users")
            .select(["email", "name"])
            .where("id", "=", aviso.sentByUserId)
            .executeTakeFirst()
        : undefined;
      const conexao = await trx
        .selectFrom("integration_custom_email_connections")
        .select(["smtp_host", "smtp_port", "smtp_use_tls", "username", "password_encrypted"])
        .where("user_id", "is", null)
        .executeTakeFirst();
      return { destinatario, conexao };
    });

    if (!alvo.destinatario?.email) {
      this.logger.log(
        `cdc16 F3: marco ${aviso.evento} sem e-mail de destinatário na demanda ${aviso.demandId} — o aviso no CRM já foi gravado`,
      );
      return;
    }
    if (!alvo.conexao) {
      this.logger.log(
        `cdc16 F3: marco ${aviso.evento} sem conexão de e-mail da organização — o aviso no CRM já foi gravado`,
      );
      return;
    }

    // Revalida o host a cada envio, mesmo raciocínio anti-DNS-rebinding do resto do produto: a
    // conexão pode ter sido salva dias atrás apontando para um host público e o DNS repontado
    // depois.
    const ip = await resolvePublicHost(alvo.conexao.smtp_host);

    const assunto = `${ASSUNTO[aviso.evento] ?? "Novidade no pré-vendas"} — ${aviso.opportunityName}`;
    const linhas = [
      `Oportunidade: ${aviso.opportunityName}`,
      aviso.quem ? `Quem registrou: ${aviso.quem}` : null,
      aviso.motivo ? `Motivo: ${aviso.motivo}` : null,
    ].filter((l): l is string => l !== null);
    const saudacao = alvo.destinatario.name ? `Olá, ${alvo.destinatario.name}.` : "Olá.";
    const titulo = ASSUNTO[aviso.evento] ?? "Novidade no pré-vendas";
    const fecho = "Abra a oportunidade no CMCRM para ver a timeline completa.";
    const listaTexto = linhas.map((l) => `- ${l}`).join("\n");
    const listaHtml = linhas.map((l) => `<li>${escaparHtml(l)}</li>`).join("");
    const texto = `${saudacao}\n\n${titulo}.\n\n${listaTexto}\n\n${fecho}`;
    const html = `<p>${escaparHtml(saudacao)}</p><p>${escaparHtml(titulo)}.</p><ul>${listaHtml}</ul><p>${escaparHtml(fecho)}</p>`;

    const transporte = nodemailer.createTransport({
      host: ip,
      port: alvo.conexao.smtp_port,
      secure: alvo.conexao.smtp_use_tls,
      tls: alvo.conexao.smtp_use_tls ? { servername: alvo.conexao.smtp_host } : undefined,
      auth: {
        user: alvo.conexao.username,
        pass: decryptSecret(alvo.conexao.password_encrypted),
      },
    });
    try {
      await sendMail(transporte, {
        from: alvo.conexao.username,
        to: alvo.destinatario.email,
        subject: assunto,
        text: texto,
        html,
      });
    } finally {
      transporte.close();
    }
  }
}
