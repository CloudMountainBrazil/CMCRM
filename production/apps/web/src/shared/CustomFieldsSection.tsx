import { InputDeNumero } from "./Formulario.js";
import { useEffect, useState, type InputHTMLAttributes, type ReactNode, useRef } from "react";
import { usePodeEscrever } from "./permissao.js";
import { ApiError } from "../api/client.js";
import {
  listCustomFieldDefinitions,
  type CustomFieldDefinitionDto,
  type CustomFieldEntityType,
} from "../api/custom-fields.js";
import { listCustomFieldValues, setCustomFieldValue } from "../api/custom-field-values.js";

/*
 * U-CRMB-22 onda 4 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). Widget cross-entidade (mesmo
 * raciocínio de `shared/CnpjEnrichmentField.tsx`: lógica própria/não trivial — buscar
 * definição, coagir por tipo, validar obrigatório — nasce aqui, não duplicada 4 vezes como os
 * `Field`/`Input` puramente visuais de cada dialog). `Field`/`Input`/`Checkbox` ficam LOCAIS
 * a este módulo, mesma anatomia dos componentes do pacote compartilhado, sem o import — igual
 * convenção de `CnpjEnrichmentField.tsx`.
 */

export type CustomFieldScalarValue = string | number | boolean | null;

function Field({
  label,
  htmlFor,
  required,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="type-eyebrow text-text-soft">
        {label}
        {required ? <span className="text-danger"> *</span> : null}
      </label>
      {children}
      {error ? <span className="font-sans type-aux text-danger">{error}</span> : null}
    </div>
  );
}

function Input({
  error,
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { error?: boolean }) {
  return (
    <input
      className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${
        error ? "border-danger" : "border-border-strong"
      } ${className}`}
      {...props}
    />
  );
}

function Checkbox({
  id,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <input
      id={id}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
      className="h-[18px] w-[18px] cursor-pointer disabled:cursor-not-allowed"
    />
  );
}

/** Um input por `fieldType` — a MESMA regra de coerção do backend (`coerceCustomFieldValue`), aqui só a forma de captura. */
export function CustomFieldInput({
  definition,
  value,
  onChange,
  disabled,
  error,
}: {
  definition: CustomFieldDefinitionDto;
  value: CustomFieldScalarValue;
  onChange: (value: CustomFieldScalarValue) => void;
  disabled?: boolean;
  error?: string;
}) {
  const htmlId = `custom-field-${definition.id}`;
  if (definition.fieldType === "boolean") {
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={htmlId} className="flex items-center gap-2.5">
          <Checkbox
            id={htmlId}
            checked={value === true}
            disabled={disabled}
            onChange={(checked) => onChange(checked)}
          />
          <span className="font-sans type-aux text-text">
            {definition.label}
            {definition.required ? <span className="text-danger"> *</span> : null}
          </span>
        </label>
        {error ? <span className="font-sans type-aux text-danger">{error}</span> : null}
      </div>
    );
  }
  if (definition.fieldType === "select") {
    return (
      <Field label={definition.label} htmlFor={htmlId} required={definition.required} error={error}>
        <select
          id={htmlId}
          disabled={disabled}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value || null)}
          className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${
            error ? "border-danger" : "border-border-strong"
          }`}
        >
          <option value="">—</option>
          {definition.options.map((option) => (
            <option key={option.id} value={option.label}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  if (definition.fieldType === "number") {
    return (
      <Field label={definition.label} htmlFor={htmlId} required={definition.required} error={error}>
        <InputDeNumero
          id={htmlId}
          disabled={disabled}
          error={Boolean(error)}
          valor={typeof value === "boolean" ? null : value}
          aoMudar={onChange}
        />
      </Field>
    );
  }
  const inputTypeByFieldType: Record<string, string> = { date: "date" };
  const inputType = inputTypeByFieldType[definition.fieldType] ?? "text";
  return (
    <Field label={definition.label} htmlFor={htmlId} required={definition.required} error={error}>
      <Input
        id={htmlId}
        type={inputType}
        disabled={disabled}
        error={Boolean(error)}
        value={value === null || value === undefined ? "" : String(value)}
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === "") {
            onChange(null);
          } else {
            onChange(raw);
          }
        }}
      />
    </Field>
  );
}

/**
 * U-CRMB-22-LISTA (dono 09/11/2026, QA F3 sessão final) — valor do FILTRO de lista por campo
 * personalizado. Reusa `CustomFieldInput` (mesmo widget por `fieldType` do formulário/
 * detalhe) para a captura; a diferença é só a fronteira: aqui dentro e fora são sempre
 * `string` (o que `?customFieldValue=` da querystring aceita e `coerceCustomFieldValue`
 * decodifica no backend — MESMA função, mesma regra, texto cru), nunca o valor nativo
 * tipado que o formulário de criar/editar usa. `required` é sempre forçado a `false`: um
 * filtro de lista nunca é obrigatório, mesmo quando a definição do campo é.
 */
export function CustomFieldFilterValueInput({
  definition,
  value,
  onChange,
}: {
  definition: CustomFieldDefinitionDto;
  value: string;
  onChange: (value: string) => void;
}) {
  const scalarValue: CustomFieldScalarValue =
    value === ""
      ? null
      : definition.fieldType === "number" && Number.isFinite(Number(value))
        ? Number(value)
        : definition.fieldType === "boolean"
          ? value === "true"
          : value;
  return (
    <CustomFieldInput
      definition={{ ...definition, required: false }}
      value={scalarValue}
      onChange={(next) => onChange(next === null || next === undefined ? "" : String(next))}
    />
  );
}

/** Busca as definições ATIVAS de uma entidade — compartilhado entre criar/editar/detalhe/lista. */
export function useCustomFieldDefinitions(
  entityType: CustomFieldEntityType,
): CustomFieldDefinitionDto[] | null {
  const [definitions, setDefinitions] = useState<CustomFieldDefinitionDto[] | null>(null);
  useEffect(() => {
    let mounted = true;
    listCustomFieldDefinitions(entityType)
      .then((defs) => {
        if (mounted) setDefinitions(defs);
      })
      // Falha aqui já deixa "definitions" em null para sempre (mesmo efeito de nunca
      // resolver) — nenhum chamador mostra erro para esta busca; só evita promessa sem
      // handler.
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
    // `entityType` é sempre um literal fixo em cada chamador (os 4 dialogs/páginas nunca
    // trocam de entidade no mesmo componente montado) — sem reset síncrono no efeito
    // (`react-hooks/set-state-in-effect`), nunca precisou de um.
  }, [entityType]);
  return definitions;
}

/**
 * Caminho de CRIAR — controlado pelo dialog: `values`/`onChange` são o mesmo objeto que
 * entra como `dto.customFields` no POST (o backend valida obrigatório ATOMICAMENTE na
 * mesma transação do insert, isto aqui é só a captura, nunca a fonte de verdade).
 */
export function CustomFieldsCreateFields({
  entityType,
  values,
  onChange,
}: {
  entityType: CustomFieldEntityType;
  values: Record<string, CustomFieldScalarValue>;
  onChange: (definitionId: string, value: CustomFieldScalarValue) => void;
}) {
  const definitions = useCustomFieldDefinitions(entityType);
  if (!definitions) return null;
  const visible = definitions
    .filter((definition) => definition.showInForm)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (visible.length === 0) return null;
  return (
    <>
      {visible.map((definition) => (
        <CustomFieldInput
          key={definition.id}
          definition={definition}
          value={values[definition.id] ?? null}
          onChange={(value) => onChange(definition.id, value)}
        />
      ))}
    </>
  );
}

/**
 * Caminho de DETALHE/EDIÇÃO — auto-contido: busca os valores atuais, grava campo a campo
 * via `PUT /custom-field-values/:entityType/:entityId/:fieldDefinitionId` ao mudar (mesmo
 * endpoint que a tela de administração usa para outros fins), sem botão "Salvar" próprio —
 * cada campo confirma por si, erro de um não trava os outros. Texto, número e data gravam ao
 * SAIR do campo (ou Enter): gravar a cada tecla desativava o campo no meio da digitação e o
 * resto do valor se perdia sem aviso. Caixa de marcar e lista gravam na escolha.
 */
export function CustomFieldsDetailSection({
  entityType,
  entityId,
}: {
  entityType: CustomFieldEntityType;
  entityId: string;
}) {
  const definitions = useCustomFieldDefinitions(entityType);
  // CRM-AUD2: `PUT /custom-field-values` exige `business.write` — quem só lê vê o valor, sem editar.
  const podeEscrever = usePodeEscrever();
  const [valuesByDefinitionId, setValuesByDefinitionId] = useState<
    Record<string, CustomFieldScalarValue>
  >({});
  const [loaded, setLoaded] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [errorByDefinitionId, setErrorByDefinitionId] = useState<Record<string, string>>({});

  useEffect(() => {
    let mounted = true;
    listCustomFieldValues(entityType, entityId)
      .then((rows) => {
        if (!mounted) return;
        const next: Record<string, CustomFieldScalarValue> = {};
        for (const row of rows) next[row.fieldDefinitionId] = row.value;
        setValuesByDefinitionId(next);
        setLoaded(true);
      })
      // Mesmo padrão do efeito acima: sem erro dedicado para esta leitura — só evita
      // promessa sem handler quando a busca falha.
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [entityType, entityId]);

  const porGravar = useRef(new Map<string, CustomFieldScalarValue>());

  function mudar(definition: CustomFieldDefinitionDto, value: CustomFieldScalarValue) {
    setValuesByDefinitionId((prev) => ({ ...prev, [definition.id]: value }));
    porGravar.current.set(definition.id, value);
    if (definition.fieldType === "boolean" || definition.fieldType === "select") {
      gravarPendente(definition.id);
    }
  }

  function gravarPendente(definitionId: string) {
    if (!porGravar.current.has(definitionId)) return;
    const value = porGravar.current.get(definitionId) ?? null;
    porGravar.current.delete(definitionId);
    void gravar(definitionId, value);
  }

  async function gravar(definitionId: string, value: CustomFieldScalarValue) {
    setSavingId(definitionId);
    setErrorByDefinitionId((prev) => ({ ...prev, [definitionId]: "" }));
    try {
      await setCustomFieldValue(entityType, entityId, definitionId, value);
    } catch (err) {
      setErrorByDefinitionId((prev) => ({
        ...prev,
        [definitionId]: err instanceof ApiError ? err.message : "não foi possível salvar",
      }));
    } finally {
      setSavingId(null);
    }
  }

  if (!definitions || !loaded) return null;
  const visible = definitions
    .filter((definition) => definition.showInDetail)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (visible.length === 0) {
    return (
      <p className="font-sans type-aux text-text-muted">Nenhum campo personalizado configurado.</p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {visible.map((definition) => (
        <div
          key={definition.id}
          onBlur={() => gravarPendente(definition.id)}
          onKeyDown={(evento) => {
            if (evento.key === "Enter") gravarPendente(definition.id);
          }}
        >
          <CustomFieldInput
            definition={definition}
            value={valuesByDefinitionId[definition.id] ?? null}
            onChange={(value) => mudar(definition, value)}
            disabled={!podeEscrever || savingId === definition.id}
            error={errorByDefinitionId[definition.id] || undefined}
          />
        </div>
      ))}
    </div>
  );
}
