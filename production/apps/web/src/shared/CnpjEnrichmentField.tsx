import { useState } from "react";
import { Badge, Field, FileDropzone, Input } from "design-system";
import { ApiError } from "../api/client.js";
import {
  extractCnpjFromDocument,
  lookupCnpj,
  type CnpjEnrichmentDto,
} from "../api/cnpj-enrichment.js";
import { isIrregularRegistration } from "../api/enrichment.js";
import { formatCnpj, isValidCnpjFormat, onlyDigits } from "./cnpj-format.js";

export interface CnpjEnrichmentFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (cnpj: string) => void;
  /** Disparado só quando uma consulta REAL (digitação ou upload) traz enriquecimento — o formulário chamador decide o que fazer (ex. sugerir razão social). */
  onEnriched?: (enrichment: CnpjEnrichmentDto) => void;
  error?: boolean;
  help?: string;
}

/**
 * A prévia usa a MESMA régua da lista de Empresas (`isIrregularRegistration`, da Fase 4 do
 * doc 14): BAIXADA/INAPTA/SUSPENSA/NULA são perigo, não aviso. Antes desta fase a prévia
 * pintava de amarelo tudo que não fosse "ATIVA" — a mesma empresa aparecia em amarelo no
 * cadastro e em vermelho na lista, dois minutos depois.
 */
function situacaoBadgeVariant(status: string): "success" | "danger" | "warning" {
  if (isIrregularRegistration(status)) return "danger";
  return status.trim().toUpperCase() === "ATIVA" ? "success" : "warning";
}

/**
 * A prévia do que a Receita devolveu, extraída do campo. Fica separada porque é uma lista de
 * ramos opcionais (fantasia, matriz/filial, CNAE, endereço) e, dentro do componente
 * principal, ela sozinha empurrava a complexidade cognitiva acima do limite do lint — e
 * porque ler o campo não deveria exigir ler a prévia inteira antes.
 */
function PreviaDoCnpj({ id, preview }: { id: string; preview: CnpjEnrichmentDto }) {
  return (
    <div
      data-testid={id + "-previa"}
      className="flex flex-col gap-1.5 rounded-md border border-border-subtle bg-surface-muted p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-sans text-[13px] font-semibold text-text">
          {preview.legalName ?? "Razão social não informada"}
        </p>
        {preview.registrationStatus ? (
          <Badge variant={situacaoBadgeVariant(preview.registrationStatus)}>
            {preview.registrationStatus}
          </Badge>
        ) : null}
      </div>
      {/*
        O fantasia aparece como APELIDO, e rotulado como tal: sem o rótulo, "PETROBRAS -
        EDISE" logo abaixo da razão social parece o nome da empresa — e é o nome do
        edifício-sede.
      */}
      {preview.tradeName ? (
        <p className="font-sans text-[12px] text-text-muted">Apelido: {preview.tradeName}</p>
      ) : null}
      {preview.branchType ? (
        <p className="font-sans text-[12px] text-text-muted">
          {preview.branchType === "matriz"
            ? "Matriz"
            : "Filial — o cadastro da matriz é outro CNPJ"}
        </p>
      ) : null}
      {preview.cnaeDescription ? (
        <p className="font-sans text-[12px] text-text-muted">
          CNAE {preview.cnaeCode}: {preview.cnaeDescription}
        </p>
      ) : null}
      {preview.address ? (
        <p className="font-sans text-[12px] text-text-muted">
          {[
            preview.address.street,
            preview.address.number,
            preview.address.city,
            preview.address.state,
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Entrada real de CNPJ com as 2 vias decididas na Fase 14/15 (doc 12 §3): digitar (consulta
 * automática ao sair do campo, se o dígito verificador conferir) OU enviar o cartão CNPJ —
 * PDF lido na hora, imagem por OCR. Usado nos 2 cadastros reais (organização no wizard de
 * Setup, Empresa do CRM) — único componente, nunca duplicado entre os dois formulários.
 *
 * ### O que a Fase 4 do doc 19 mudou aqui
 *
 * 1. **O envio do documento virou `FileDropzone`.** Era um `<input type="file">` escondido
 *    atrás de um botão "Enviar documento": sem arrastar-soltar, sem nome do arquivo, sem
 *    progresso e sem tentar de novo depois de um erro — exatamente a lista de defeitos que
 *    fez o componente existir. O cartão CNPJ é **um** arquivo, então `maxFiles={1}`.
 * 2. **O dígito verificador passou a falar.** A validação local já existia, mas só decidia,
 *    em silêncio, se valia a pena consultar: quem digitasse um CNPJ errado não recebia nada
 *    — nem consulta, nem erro. Agora o campo diz que o dígito não confere assim que os 14
 *    dígitos estão lá, sem gastar uma consulta para descobrir o óbvio.
 * 3. **A prévia diz o que importa antes de cadastrar**: situação cadastral sinalizada
 *    (BAIXADA/INAPTA em vermelho, não em amarelo genérico), nome fantasia como apelido, e
 *    se aquele CNPJ é matriz ou filial.
 *
 * ### Sobre a barra de progresso do envio
 * `FileDropzone` mostra progresso quando o uploader reporta bytes (`XMLHttpRequest`).
 * `extractCnpjFromDocument` usa `fetch` — deliberado, porque este endpoint é público e o
 * cliente dele foge do `client.ts` autenticado — então a barra fica **indeterminada** em vez
 * de mentir um percentual. Para um arquivo de cartão CNPJ (dezenas de KB) a diferença é o
 * pisca de uma barra; para o OCR, o que demora não é o upload, é o job no Temporal.
 */
export function CnpjEnrichmentField({
  id,
  label,
  value,
  onChange,
  onEnriched,
  error,
  help,
}: CnpjEnrichmentFieldProps) {
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [preview, setPreview] = useState<CnpjEnrichmentDto | null>(null);

  const digitos = onlyDigits(value);
  const digitoNaoConfere = digitos.length === 14 && !isValidCnpjFormat(value);

  async function runLookup(cnpj: string) {
    if (!isValidCnpjFormat(cnpj)) return;
    setLoading(true);
    setLookupError(null);
    try {
      const enrichment = await lookupCnpj(cnpj);
      setPreview(enrichment);
      onEnriched?.(enrichment);
    } catch (err) {
      setPreview(null);
      setLookupError(
        err instanceof ApiError ? err.message : "não foi possível consultar o CNPJ agora",
      );
    } finally {
      setLoading(false);
    }
  }

  /**
   * O `FileDropzone` cuida da fila, do estado por arquivo e do "tentar novamente"; o que
   * cabe aqui é o efeito no formulário — preencher o campo com o CNPJ extraído e publicar o
   * enriquecimento. Um erro é devolvido como `Error` (não engolido) porque é assim que o
   * componente marca o item como falho e oferece a nova tentativa.
   */
  async function enviarCartao(file: File) {
    setLookupError(null);
    try {
      const result = await extractCnpjFromDocument(file);
      onChange(formatCnpj(result.cnpj));
      setPreview(result.enrichment);
      onEnriched?.(result.enrichment);
      return result;
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "não foi possível extrair o CNPJ deste arquivo";
      setPreview(null);
      // `cause` preservada: sem ela, o erro que o FileDropzone mostra perde a origem real
      // (a resposta da API) e o rastro morre aqui.
      throw new Error(message, { cause: err });
    }
  }

  const mensagemDeAjuda = digitoNaoConfere
    ? "CNPJ inválido: o dígito verificador não confere."
    : help;

  return (
    <div className="flex flex-col gap-2">
      <Field label={label} htmlFor={id} error={error || digitoNaoConfere} help={mensagemDeAjuda}>
        <Input
          id={id}
          placeholder="00.000.000/0001-00"
          inputMode="numeric"
          error={error || digitoNaoConfere}
          value={value}
          /**
           * Formata enquanto digita, mas só a partir dos 14 dígitos: mascarar no meio da
           * digitação briga com quem cola um CNPJ já formatado e com quem apaga um caractere.
           */
          onChange={(event) => {
            const bruto = event.target.value;
            onChange(onlyDigits(bruto).length === 14 ? formatCnpj(bruto) : bruto);
          }}
          onBlur={(event) => void runLookup(event.target.value)}
        />
      </Field>

      <FileDropzone
        data-testid={`${id}-cartao-cnpj`}
        label="Arraste o cartão CNPJ aqui ou clique para escolher"
        hint="PDF é lido na hora; foto ou print passam por leitura automática de imagem."
        accept={[".pdf", ".png", ".jpg", ".jpeg", ".webp"]}
        maxFiles={1}
        upload={(file) => enviarCartao(file)}
      />

      {loading ? <p className="font-sans text-[12px] text-text-muted">Consultando CNPJ…</p> : null}
      {lookupError ? <p className="font-sans text-[12px] text-danger">{lookupError}</p> : null}

      {preview ? <PreviaDoCnpj id={id} preview={preview} /> : null}
    </div>
  );
}
