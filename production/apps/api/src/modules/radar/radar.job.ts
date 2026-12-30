import { randomUUID } from "node:crypto";
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { getEffectiveBlockMode } from "../platform-operations/license-block-mode.js";
import { enviarLembretes } from "./lembretes.js";
import { scheduledOrganizations } from "../shared/scheduled-organizations.js";
import { FONTES, FonteErro, type Aviso, type Fonte, type FonteId } from "./fonte.js";
import { notify, RadarService, type Config, type Resultado } from "./radar.service.js";

/** Editais completados por organização em cada passagem. */
const PENDENCIAS_POR_VEZ = 10;
/** Falhas seguidas do mesmo edital antes de avisar o responsável. */
const FALHAS_PARA_AVISAR = 5;
const log = new Logger("Radar");

const codigo = (err: unknown) => (err instanceof FonteErro ? err.codigo : "RADAR_INTERROMPIDO");
/** Espera crescente (1, 2, 4... até 60 min), nunca menor que a que a fonte pediu. */
const espera = (falhas: number, err: unknown) =>
  Math.max(
    60 * Math.min(60, 2 ** Math.min(falhas, 6)),
    err instanceof FonteErro ? (err.esperarSegundos ?? 0) : 0,
  );
const fontePedeCalma = (err: unknown) =>
  err instanceof FonteErro && (err.codigo.endsWith("_HTTP_429") || err.esperarSegundos !== null);

interface Pendencia {
  source: FonteId;
  reference: string;
  raw: unknown;
  partial: unknown;
  attempts: number;
}

@Injectable()
export class RadarJob implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private shutdown = new AbortController();
  /** Fonte que pediu para esperar (429): vale para os ciclos seguintes e para toda organização. */
  private calmaAte = new Map<FonteId, number>();

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(RadarService) private readonly radar: RadarService,
    @Inject(FONTES) private readonly fontes: Fonte[],
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      void this.tick().catch(() => log.error("Falha ao consultar o agendamento do Radar."));
    }, 30000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    this.shutdown.abort();
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      if (await getEffectiveBlockMode(this.db)) return;
      for (const org of await scheduledOrganizations(this.db)) {
        if (this.shutdown.signal.aborted) return;
        // A falha de uma organização não segura as seguintes.
        await this.run(org.id).catch(() => log.error("Não foi possível avançar o Radar."));
      }
    } finally {
      this.busy = false;
    }
  }

  /** Uma passagem de uma organização: descobre uma página e completa os editais devidos. */
  async run(organizationId: string): Promise<Resultado[]> {
    const c = { organizationId };
    // Os lembretes das datas valem mesmo com a coleta desligada.
    await withTenant(this.db, c, (t) => enviarLembretes(t, organizationId));
    const cfg = await withTenant(this.db, c, async (t) => {
      const r = await t
        .selectFrom("radar_profiles")
        .select(["profile", "revision"])
        .where("enabled", "=", true)
        .executeTakeFirst();
      return r ? ({ profile: r.profile, revision: r.revision } as Config) : null;
    });
    if (!cfg) return [];
    await this.discover(c, cfg);
    return this.drain(c, cfg);
  }

  private async discover(c: TenantContext, cfg: Config) {
    const token = randomUUID();
    const work = await withTenant(
      this.db,
      c,
      async (t) =>
        (
          await sql<{
            source: FonteId;
            uf: string;
            modality: number;
            page: number;
            start: string;
            finish: string;
          }>`with ready as (select organization_id, source, uf, modality from radar_tracks
               where next_run <= now() and (lease_until is null or lease_until < now())
               order by next_run, source, uf, modality limit 1 for update skip locked)
             update radar_tracks x set token = ${token}, lease_until = now() + interval '5 minutes',
               checkpoint = coalesce(checkpoint, (now() at time zone 'America/Sao_Paulo')::date - 1),
               scan_end = coalesce(scan_end, least((now() at time zone 'America/Sao_Paulo')::date, checkpoint + 1))
              from ready r where x.organization_id = r.organization_id and x.source = r.source
               and x.uf = r.uf and x.modality = r.modality
            returning x.source, x.uf, x.modality, x.page, to_char(x.checkpoint, 'YYYY-MM-DD') as start,
              to_char(x.scan_end, 'YYYY-MM-DD') as finish`.execute(t)
        ).rows[0],
    );
    if (!work) return;
    const fonte = this.fontes.find((f) => f.id === work.source);
    if (!fonte) return;
    const falta = this.falta(work.source);
    if (falta) {
      await withTenant(this.db, c, (t) =>
        sql`update radar_tracks set token = null, lease_until = null,
          next_run = now() + make_interval(secs => ${falta}) where token = ${token}`.execute(t),
      );
      return;
    }
    try {
      const pagina = await fonte.ler(
        {
          uf: work.uf,
          modalidade: work.modality,
          inicio: work.start,
          fim: work.finish,
          pagina: work.page,
        },
        this.sinal(),
      );
      const inteira = sql<boolean>`${fonte.intervaloHoras !== undefined}::boolean`;
      const hoje = sql`(now() at time zone 'America/Sao_Paulo')::date`;
      await withTenant(this.db, c, async (t) => {
        const current =
          await sql`select 1 from radar_tracks where token = ${token} for update`.execute(t);
        if (!current.rows.length) return;
        for (const lida of pagina.lidas) {
          if (await this.unchanged(t, cfg, fonte, lida.bruto)) continue;
          // Versão nova zera o que já tinha sido lido; a mesma versão mantém a posição.
          await sql`insert into radar_pending (organization_id, source, reference, raw)
            values (${c.organizationId}, ${fonte.id}, ${lida.referencia}, ${JSON.stringify(lida.bruto)}::jsonb)
            on conflict (organization_id, source, reference) do update set raw = excluded.raw,
              partial = null, attempts = 0, last_error = null, next_run = now()
              where radar_pending.raw is distinct from excluded.raw`.execute(t);
        }
        const more = sql<boolean>`${pagina.mais}::boolean`;
        await sql`update radar_tracks set token = null, lease_until = null,
          last_error = ${pagina.aviso ?? null}, failures = 0,
          checkpoint = case when ${more} then checkpoint when ${inteira} then ${hoje} else scan_end end,
          page = case when ${more} then page + 1 else 1 end,
          scan_end = case when ${more} then scan_end else null end,
          last_success = case when ${more} or (not ${inteira} and scan_end < ${hoje})
            then last_success else now() end,
          next_run = case when ${more} or (not ${inteira} and scan_end < ${hoje}) then now()
            else now() + make_interval(hours => ${fonte.intervaloHoras ?? 1}) end
          where token = ${token}`.execute(t);
      });
    } catch (err) {
      this.pedirCalma(work.source, err);
      // Fonte fora do ar ou resposta mudada: nada é apagado; a data dos dados fica a da última leitura.
      await withTenant(this.db, c, async (t) => {
        const r = await sql<{ failures: number }>`select failures from radar_tracks
          where token = ${token}`.execute(t);
        if (!r.rows[0]) return;
        await sql`update radar_tracks set token = null, lease_until = null, last_error = ${codigo(err)},
          next_run = now() + make_interval(secs => ${espera(r.rows[0].failures, err)}),
          failures = failures + 1 where token = ${token}`.execute(t);
      });
      log.warn(`Busca de licitações adiada (${work.source}: ${codigo(err)}).`);
    }
  }

  /** Já guardado nesta versão e com este perfil: não gasta pedido à fonte. */
  private async unchanged(
    t: Parameters<RadarService["ingest"]>[0],
    cfg: Config,
    fonte: Fonte,
    bruto: unknown,
  ) {
    let aviso: Aviso;
    try {
      aviso = fonte.normalizar(bruto);
    } catch {
      return false; // vira pendência, com o erro visível
    }
    const r = await sql`update radar_entries set checked_at = now()
      where control = ${aviso.referencia} and profile_revision = ${cfg.revision}
        and notice->>${aviso.versao ? "versao" : "atualizadoEm"}::text = ${aviso.versao ?? aviso.atualizadoEm}
        and notice->>'situacao' = ${aviso.situacao}
      returning id`.execute(t);
    return r.rows.length > 0;
  }

  private async drain(c: TenantContext, cfg: Config) {
    const results: Resultado[] = [];
    // A reserva é a própria hora da próxima tentativa: reinício no meio retoma sozinho.
    const due = await withTenant(
      this.db,
      c,
      async (t) =>
        (
          await sql<Pendencia>`with ready as (select organization_id, source, reference from radar_pending
               where next_run <= now() order by source <> 'pncp', next_run, reference limit ${PENDENCIAS_POR_VEZ}
               for update skip locked)
             update radar_pending x set next_run = now() + interval '10 minutes'
              from ready r where x.organization_id = r.organization_id and x.source = r.source
               and x.reference = r.reference
            returning x.source, x.reference, x.raw, x.partial, x.attempts`.execute(t)
        ).rows,
    );
    for (const p of due) {
      if (this.shutdown.signal.aborted) break;
      const fonte = this.fontes.find((f) => f.id === p.source);
      const falta = this.falta(p.source);
      if (!fonte || falta) {
        await this.release(c, p, falta);
        continue;
      }
      try {
        const lido = await fonte.completar(p.raw, p.partial, this.sinal());
        await withTenant(this.db, c, async (t) => {
          const mesma = await sql`select 1 from radar_pending where source = ${p.source}
            and reference = ${p.reference} and raw = ${JSON.stringify(p.raw)}::jsonb for update`.execute(
            t,
          );
          if (!mesma.rows.length) return;
          if ("parcial" in lido) {
            await sql`update radar_pending set partial = ${JSON.stringify(lido.parcial)}::jsonb,
              attempts = 0, last_error = null, next_run = now()
              where source = ${p.source} and reference = ${p.reference}`.execute(t);
            return;
          }
          const r = await this.radar.ingest(t, c.organizationId, p.source, cfg, lido.aviso);
          if (r) results.push(r);
          await sql`delete from radar_pending where source = ${p.source}
            and reference = ${p.reference}`.execute(t);
        });
      } catch (err) {
        this.pedirCalma(p.source, err);
        await this.fail(c, cfg, p, err);
      }
    }
    return results;
  }

  private pedirCalma(fonte: FonteId, err: unknown) {
    if (!fontePedeCalma(err)) return;
    const segundos = (err as FonteErro).esperarSegundos ?? 60;
    this.calmaAte.set(fonte, Date.now() + segundos * 1000);
  }

  /** Segundos que ainda faltam da espera pedida pela fonte. */
  private falta(fonte: FonteId) {
    return Math.max(0, Math.ceil(((this.calmaAte.get(fonte) ?? 0) - Date.now()) / 1000));
  }

  private release(c: TenantContext, p: Pendencia, falta: number) {
    return withTenant(this.db, c, (t) =>
      sql`update radar_pending set next_run = now() + make_interval(secs => ${Math.max(60, falta)})
        where source = ${p.source} and reference = ${p.reference}`.execute(t),
    );
  }

  private async fail(c: TenantContext, cfg: Config, p: Pendencia, err: unknown) {
    const code = codigo(err);
    const restart = code.endsWith("_MUDOU_NA_LEITURA") || code.endsWith("_ITENS_INCOMPLETOS");
    await withTenant(this.db, c, async (t) => {
      const r = await sql<{ alerted: boolean }>`update radar_pending set attempts = attempts + 1,
        last_error = ${code}, partial = case when ${restart}::boolean then null else partial end,
        next_run = now() + make_interval(secs => ${espera(p.attempts, err)})
        where source = ${p.source} and reference = ${p.reference}
        returning alerted_at is not null as alerted`.execute(t);
      if (!r.rows[0] || r.rows[0].alerted || p.attempts + 1 < FALHAS_PARA_AVISAR) return;
      await sql`update radar_pending set alerted_at = now()
        where source = ${p.source} and reference = ${p.reference}`.execute(t);
      await notify(t, c.organizationId, cfg.profile.ownerId, {
        title: "Licitação não pôde ser lida",
        body: `O edital ${p.reference} falhou ${p.attempts + 1} vezes (${code}). Confira na fonte.`,
        route: "/app/leads",
        sourceTable: "radar_pending",
        sourceId: c.organizationId,
      });
    });
    log.warn(`Edital adiado (${p.source}: ${code}).`);
  }

  private sinal() {
    return AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(210000)]);
  }
}
