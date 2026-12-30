import { BadRequestException, PayloadTooLargeException } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 6 / auditoria A6) — leitura de upload multipart
 * **em lote**, com allowlist de tipo e o limite de tamanho **por organização**.
 *
 * Três problemas que isto resolve, todos anotados no §2 da fase:
 *
 * 1. **"Lote exige mudança no backend: os controllers leem um campo multipart único `'file'`."**
 *    Era literalmente `await request.file()` — o primeiro arquivo, e o resto do corpo descartado.
 *    Aqui usamos `request.files()`, que itera todas as partes de arquivo.
 *
 * 2. **`DocumentsPanel` aceitava qualquer tipo de arquivo** (§2: "definir allowlist"). Um CRM
 *    recebendo `.exe`/`.js`/`.html` anexado a uma empresa é superfície de ataque: mesmo com o scan
 *    do ClamAV, um HTML hospedado no domínio da aplicação vira phishing com URL legítima. A
 *    allowlist é por MIME **e** por extensão, e as duas têm de concordar.
 *
 * 3. **Limite de upload por organização** (A6): era `10 * 1024 * 1024` cravado em `main.ts`. O
 *    limite de borda continua lá (um valor por processo, aplicado antes de o tenant ser conhecido);
 *    este é o limite de NEGÓCIO, verificado depois de resolver a organização.
 *
 * ⚠ **A extensão declarada não é confiável, e o MIME declarado também não.** Ambos vêm do cliente.
 * A allowlist aqui é a primeira barreira (rejeita o óbvio de graça, antes de gastar storage e
 * scan); a segunda é o ClamAV, que já roda no `DocumentsService`. O que **não** fazemos é confiar
 * no `filename` para montar caminho de arquivo — isso já foi corrigido como path traversal na Fase
 * 3 do programa anterior (`documents.service.ts` gera o nome no servidor).
 */

export interface UploadedFile {
  fileName: string;
  declaredMimeType: string;
  data: Buffer;
}

/**
 * Perfis de allowlist. Cada ponto de upload usa o seu — a gravação de uma reunião não deveria
 * aceitar planilha, e o import de CSV não deveria aceitar áudio.
 */
export type UploadProfile = "documento" | "planilha" | "gravacao" | "imagem";

interface ProfileDef {
  label: string;
  /** MIME → extensões aceitas para aquele MIME. As duas precisam concordar. */
  allowed: Record<string, readonly string[]>;
}

const PROFILES: Record<UploadProfile, ProfileDef> = {
  /**
   * Documentos anexados a empresa/oportunidade. Deliberadamente **sem** `text/html`,
   * `image/svg+xml`, `application/javascript` e afins: são executáveis no navegador e, servidos a
   * partir do domínio da aplicação, viram XSS ou phishing com URL confiável.
   */
  documento: {
    label: "documento",
    allowed: {
      "application/pdf": [".pdf"],
      "application/msword": [".doc"],
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
      "application/vnd.ms-excel": [".xls"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
      "application/vnd.ms-powerpoint": [".ppt"],
      "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
      "text/plain": [".txt"],
      "text/csv": [".csv"],
      "text/markdown": [".md"],
      "image/png": [".png"],
      "image/jpeg": [".jpg", ".jpeg"],
      "image/webp": [".webp"],
      "application/zip": [".zip"],
    },
  },
  planilha: {
    label: "planilha CSV",
    allowed: {
      "text/csv": [".csv"],
      "text/plain": [".csv"],
      "application/vnd.ms-excel": [".csv"],
      "application/octet-stream": [".csv"],
    },
  },
  gravacao: {
    label: "gravação de reunião",
    allowed: {
      "audio/mpeg": [".mp3"],
      "audio/mp4": [".m4a", ".mp4"],
      "audio/wav": [".wav"],
      "audio/x-wav": [".wav"],
      "audio/vnd.wave": [".wav"],
      "audio/webm": [".webm"],
      "audio/ogg": [".ogg"],
      "video/mp4": [".mp4"],
      "video/webm": [".webm"],
    },
  },
  /** Cartão CNPJ e afins — imagem ou PDF para OCR. */
  imagem: {
    label: "imagem ou PDF",
    allowed: {
      "image/png": [".png"],
      "image/jpeg": [".jpg", ".jpeg"],
      "image/webp": [".webp"],
      "application/pdf": [".pdf"],
    },
  },
};

/**
 * O WebKit envia `.wav` como `audio/vnd.wave`. Normaliza só a gravação em WAV, e só quando o
 * conteúdo tem mesmo o cabeçalho. O antivírus continua obrigatório.
 */
function recordingMime(profile: UploadProfile, mime: string, buffer: Buffer): string {
  if (profile !== "gravacao" || !["audio/wav", "audio/x-wav", "audio/vnd.wave"].includes(mime)) {
    return mime;
  }
  const container = buffer.toString("latin1", 0, 4);
  if (
    !["RIFF", "RF64", "BW64"].includes(container) ||
    buffer.toString("latin1", 8, 12) !== "WAVE"
  ) {
    throw new BadRequestException("o conteúdo enviado não é um WAV válido");
  }
  return "audio/wav";
}

/** Extensões aceitas de um perfil — serve o `accept` do input no frontend. */
export function acceptedExtensions(profile: UploadProfile): string[] {
  return [...new Set(Object.values(PROFILES[profile].allowed).flat())].sort();
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot).toLowerCase();
}

function assertAllowed(profile: UploadProfile, file: { fileName: string; mimeType: string }): void {
  const def = PROFILES[profile];
  const extension = extensionOf(file.fileName);
  const allowedForMime = def.allowed[file.mimeType];

  if (!allowedForMime) {
    throw new BadRequestException(
      `tipo de arquivo não aceito para ${def.label}: ${file.mimeType || "desconhecido"} ` +
        `(aceitos: ${acceptedExtensions(profile).join(", ")})`,
    );
  }
  /**
   * MIME e extensão têm de concordar. Um `.exe` declarado como `application/pdf` passaria pela
   * checagem de MIME sozinha — e o nome é o que o usuário vê ao baixar depois.
   */
  if (!allowedForMime.includes(extension)) {
    throw new BadRequestException(
      `a extensão "${extension || "(nenhuma)"}" não corresponde ao tipo declarado ` +
        `(${file.mimeType}); esperado ${allowedForMime.join(" ou ")}`,
    );
  }
}

/**
 * Limite de negócio da organização.
 *
 * `tenantContext` pode ser **nulo**: o OCR de cartão CNPJ do wizard de Setup roda ANTES de a
 * primeira organização existir (pendência §4.3 item 17), então não há tenant de quem ler o limite.
 * Nesse caso vale o teto da instalação (`platform_settings.upload_max_bytes_ceiling`) — que é
 * exatamente o limite de borda do processo, ou seja, nenhuma folga extra é concedida a um caminho
 * não autenticado.
 */
export async function resolveUploadLimitBytes(
  db: Kysely<Database>,
  tenantContext: TenantContext | null,
): Promise<number> {
  if (!tenantContext) {
    const platform = await db
      .selectFrom("platform_settings")
      .select(["upload_max_bytes_ceiling as ceiling"])
      .executeTakeFirst();
    return Number(platform?.ceiling ?? 25 * 1024 * 1024);
  }
  return withTenant(db, tenantContext, async (trx) => {
    const org = await trx
      .selectFrom("organizations")
      .select(["upload_max_bytes as uploadMaxBytes"])
      .where("id", "=", tenantContext.organizationId)
      .executeTakeFirstOrThrow();
    return Number(org.uploadMaxBytes);
  });
}

export interface ReadUploadsOptions {
  profile: UploadProfile;
  /** Teto de arquivos por requisição — evita um lote de 500 itens virar um problema de memória. */
  maxFiles?: number;
  /**
   * F5 (mensageria Comercial↔PreSales): permite 0 arquivos sem lançar — o anexo da mensagem é
   * OPCIONAL (o corpo de texto sozinho já é uma mensagem válida). Default `false` preserva o
   * comportamento de todo chamador existente (upload é sempre obrigatório neles).
   */
  allowEmpty?: boolean;
}

/**
 * Teto AGREGADO por requisição, em bytes — achado da revisão de segurança desta fase.
 *
 * O limite de borda do `@fastify/multipart` e o limite por organização são **por arquivo**. Com
 * `maxFiles = 20` e 25MB cada, uma única requisição autenticada residiria ~500MB de `Buffer` em
 * memória (antes desta fase o mesmo endpoint lia 1 arquivo de no máximo 10MB — a fase multiplicaria
 * o custo por 50 sem teto nenhum). Poucas requisições concorrentes esgotariam a RAM do processo.
 *
 * 60MB é folgado para o uso real (anexar alguns documentos de uma vez) e mantém o pior caso por
 * requisição na casa de dezenas de MB, não de centenas.
 */
const MAX_AGGREGATE_BYTES = 60 * 1024 * 1024;

/**
 * Lê **todos** os arquivos de uma requisição multipart, validando tipo e tamanho de cada um.
 *
 * Falha no PRIMEIRO arquivo inválido, de propósito: um lote parcialmente aceito deixaria o usuário
 * sem saber o que entrou e o que não entrou (e o frontend mostra progresso por arquivo, então quem
 * envia em lote envia uma requisição por arquivo — ver `FileDropzone`). Este caminho em lote existe
 * para os casos em que um único POST carrega vários arquivos.
 */
export async function readUploads(
  request: FastifyRequest,
  db: Kysely<Database>,
  tenantContext: TenantContext | null,
  options: ReadUploadsOptions,
): Promise<UploadedFile[]> {
  const limitBytes = await resolveUploadLimitBytes(db, tenantContext);
  const maxFiles = options.maxFiles ?? 20;
  const uploads: UploadedFile[] = [];
  let aggregateBytes = 0;

  for await (const part of request.files()) {
    if (uploads.length >= maxFiles) {
      throw new BadRequestException(`no máximo ${maxFiles} arquivos por envio`);
    }
    assertAllowed(options.profile, { fileName: part.filename, mimeType: part.mimetype });

    const buffer = await part.toBuffer();
    if (buffer.byteLength > limitBytes) {
      throw new PayloadTooLargeException(
        `"${part.filename}" tem ${(buffer.byteLength / 1024 / 1024).toFixed(1)}MB e o limite ` +
          `desta organização é ${(limitBytes / 1024 / 1024).toFixed(0)}MB`,
      );
    }
    aggregateBytes += buffer.byteLength;
    if (aggregateBytes > MAX_AGGREGATE_BYTES) {
      throw new PayloadTooLargeException(
        `o envio somado passa de ${Math.round(MAX_AGGREGATE_BYTES / 1024 / 1024)}MB — ` +
          `divida em mais de um envio`,
      );
    }

    uploads.push({
      fileName: part.filename,
      declaredMimeType: recordingMime(options.profile, part.mimetype, buffer),
      data: buffer,
    });
  }

  if (uploads.length === 0 && !options.allowEmpty) {
    throw new BadRequestException("nenhum arquivo enviado");
  }
  return uploads;
}

export interface FieldsAndUpload<TField extends string> {
  fields: Partial<Record<TField, string>>;
  upload?: UploadedFile;
}

/**
 * Variante de `readUploads` para o único caso em que texto e arquivo têm de vir JUNTOS no
 * CORPO — não por query string (achado de segurança, `report-problem`). `description` ali é
 * texto livre digitado por um humano — mensagem de exceção colada, às vezes com um `Bearer`
 * dentro — e por query string ela vaza ANTES de a redação de `redact-secrets` rodar dentro da
 * aplicação: fica em claro no log de acesso do servidor, no log do proxy reverso, no histórico
 * do navegador e no cabeçalho `Referer`. Corpo (multipart, ao lado do anexo) não tem esse
 * vazamento e não tem o limite de tamanho de uma URL.
 *
 * Uma ÚNICA passada por `request.parts()` — o corpo multipart é um stream, não dá para ler duas
 * vezes, então não compõe com `readUploads`/`readSingleUpload` na mesma requisição. No máximo 1
 * arquivo; o campo de arquivo pode vir em qualquer ordem em relação aos campos de texto (ao
 * contrário do `.fields` de `request.files()`, que só enxerga campo declarado ANTES do arquivo
 * no stream).
 */
export async function readFieldsAndUpload<TField extends string>(
  request: FastifyRequest,
  db: Kysely<Database>,
  tenantContext: TenantContext | null,
  fieldNames: readonly TField[],
  profile: UploadProfile,
): Promise<FieldsAndUpload<TField>> {
  const limitBytes = await resolveUploadLimitBytes(db, tenantContext);
  const fields: Partial<Record<TField, string>> = {};
  let upload: UploadedFile | undefined;

  for await (const part of request.parts()) {
    if (part.type === "field") {
      // Texto cortado pelo teto do campo não é gravado pela metade.
      if (part.valueTruncated) {
        throw new PayloadTooLargeException("o texto enviado passa do limite de 1MB");
      }
      if ((fieldNames as readonly string[]).includes(part.fieldname)) {
        fields[part.fieldname as TField] = String(part.value);
      }
      continue;
    }
    if (upload) {
      throw new BadRequestException("no máximo 1 arquivo por envio");
    }
    assertAllowed(profile, { fileName: part.filename, mimeType: part.mimetype });
    const buffer = await part.toBuffer();
    if (buffer.byteLength > limitBytes) {
      throw new PayloadTooLargeException(
        `"${part.filename}" tem ${(buffer.byteLength / 1024 / 1024).toFixed(1)}MB e o limite ` +
          `desta organização é ${(limitBytes / 1024 / 1024).toFixed(0)}MB`,
      );
    }
    upload = {
      fileName: part.filename,
      declaredMimeType: recordingMime(profile, part.mimetype, buffer),
      data: buffer,
    };
  }

  return { fields, upload };
}

/** Atalho para os pontos que ainda recebem um arquivo por requisição. */
export async function readSingleUpload(
  request: FastifyRequest,
  db: Kysely<Database>,
  tenantContext: TenantContext | null,
  profile: UploadProfile,
): Promise<UploadedFile> {
  const [first] = await readUploads(request, db, tenantContext, { profile, maxFiles: 1 });
  return first!;
}
