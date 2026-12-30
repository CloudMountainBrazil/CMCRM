import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { DocumentsService } from "../documents/documents.service.js";
import { getEffectiveBlockMode } from "../platform-operations/license-block-mode.js";
import { resolveUploadLimitBytes } from "../shared/multipart-upload.js";
import type { Aviso } from "./fonte.js";
import { naCarteira, quemE } from "./radar-scope.js";

/** A API não recebe URL, nome de arquivo nem host: o endereço sai do número de controle do PNCP. */
export function enderecoDoPdf(controle: string, numero: number): string {
  const m = /^(\d{14})-1-(\d{6})\/(\d{4})$/.exec(controle);
  if (!m || !Number(m[2]) || !Number.isSafeInteger(numero) || numero < 1)
    throw new NotFoundException();
  return `https://pncp.gov.br/pncp-api/v1/orgaos/${m[1]}/compras/${m[3]}/${Number(m[2])}/arquivos/${numero}`;
}

async function baixar(url: string, limite: number) {
  const r = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(25_000),
    headers: { Accept: "application/pdf, application/octet-stream" },
  });
  if (r.status !== 200 || !r.body) {
    await r.body?.cancel();
    throw new BadGatewayException("Documento indisponível no PNCP.");
  }
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  for await (const parte of r.body) {
    tamanho += parte.byteLength;
    if (tamanho > limite)
      throw new PayloadTooLargeException("O PDF excede o limite de importação.");
    partes.push(parte);
  }
  const dados = Buffer.concat(partes);
  if (!dados.subarray(0, 5).equals(Buffer.from("%PDF-")))
    throw new UnprocessableEntityException("Arquivo sem assinatura PDF.");
  return dados;
}

@Injectable()
export class NoticeFiles {
  private readonly ativos = new Set<string>();

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(DocumentsService) private readonly docs: DocumentsService,
  ) {}

  /** O destino é o lead da licitação (ou o lote) que está na carteira de quem pede. */
  private async destino(c: TenantContext, entryId: string, sequence: number, numero: number) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const r = (
        await sql<{
          notice: Aviso;
          lead: string;
          opportunity: string | null;
          company: string | null;
        }>`
          select e.notice, l.id as lead, o.id as opportunity, o.company_id as company
            from radar_entries e
            join bid_leads bl on bl.bid_id = e.bid_id
            join leads l on l.id = bl.lead_id and l.archived_at is null and l.anonymized_at is null
            left join opportunities o on o.id = l.converted_opportunity_id and o.deleted_at is null
           where e.id = ${entryId} and e.sequence = ${sequence}
             and ${naCarteira(quem, sql`coalesce(o.owner_user_id, l.owner_user_id)`)}
           order by bl.lot_id nulls first limit 1`.execute(trx)
      ).rows[0];
      if (!r) throw new NotFoundException();
      const arquivo = r.notice.arquivos.find((a) => a.numero === numero);
      if (!arquivo) throw new NotFoundException();
      const ja = await sql<{ id: string }>`
        select d.id from radar_pdf_imports p join documents d on d.id = p.document_id and d.archived_at is null
         where p.entry_id = ${entryId} and p.sequence = ${sequence} and p.file_no = ${numero}`.execute(
        trx,
      );
      return { ...r, email: quem.email, userId: quem.userId, existente: ja.rows[0]?.id ?? null };
    });
  }

  async copy(c: TenantContext, entryId: string, d: { sequence: number; number: number }) {
    const alvo = await this.destino(c, entryId, d.sequence, d.number);
    if (alvo.existente) return { id: alvo.existente };
    const url = enderecoDoPdf(alvo.notice.referencia, d.number);
    const limite = Math.min(
      25 * 1024 * 1024,
      await resolveUploadLimitBytes(this.db, c),
      await resolveUploadLimitBytes(this.db, null),
    );
    if (
      !Number.isSafeInteger(limite) ||
      limite < 1 ||
      this.ativos.size >= 4 ||
      this.ativos.has(c.organizationId)
    )
      throw new ServiceUnavailableException(
        "Importação ocupada ou limite indisponível. Tente novamente.",
      );
    this.ativos.add(c.organizationId);
    try {
      const data = await baixar(url, limite).catch((err: unknown) => {
        if (err instanceof PayloadTooLargeException || err instanceof UnprocessableEntityException)
          throw err;
        throw new BadGatewayException("O PNCP não entregou o PDF completo. Tente novamente.");
      });
      if (await getEffectiveBlockMode(this.db))
        throw new ConflictException("Gravação indisponível.");
      const doc = await this.docs.upload(c, alvo.email, {
        fileName: `PNCP-${alvo.notice.referencia.replace("/", "-")}-v${d.sequence}-${d.number}.pdf`,
        declaredMimeType: "application/pdf",
        ...(alvo.opportunity
          ? { opportunityId: alvo.opportunity, companyId: alvo.company ?? undefined }
          : { leadId: alvo.lead }),
        data,
      });
      await withTenant(this.db, c, (trx) =>
        sql`insert into radar_pdf_imports (organization_id, entry_id, sequence, file_no, document_id, actor_id, checksum)
            select organization_id, ${entryId}::uuid, ${d.sequence}::int, ${d.number}::int, id, ${alvo.userId}::uuid, checksum_sha256
              from documents where id = ${doc.id as string}
            on conflict do nothing`.execute(trx),
      );
      return { id: doc.id as string };
    } finally {
      this.ativos.delete(c.organizationId);
    }
  }
}
