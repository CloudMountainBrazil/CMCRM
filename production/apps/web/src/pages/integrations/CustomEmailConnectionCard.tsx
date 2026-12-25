import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { CorreioEmRevisao } from "../../shared/CorreioEmRevisao.js";
import { forwardRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, type UseFormRegisterReturn } from "react-hook-form";
import { z } from "zod";
import { Badge, Button, SectionCard, SkeletonStack } from "./ui.js";
import { ApiError } from "../../api/client.js";
import type {
  CustomEmailConnectionDto,
  CustomEmailConnectionSummaryDto,
} from "../../api/integrations.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";

const schema = z.object({
  imapHost: z.string().min(1, "Informe o host IMAP."),
  imapPort: z.coerce.number().int().min(1).max(65535),
  imapUseTls: z.boolean(),
  smtpHost: z.string().min(1, "Informe o host SMTP."),
  smtpPort: z.coerce.number().int().min(1).max(65535),
  smtpUseTls: z.boolean(),
  username: z.string().min(1, "Informe o usuário."),
  password: z.string().min(1, "Informe a senha."),
});

type FormInput = z.input<typeof schema>;
type FormValues = z.output<typeof schema>;

function statusBadge(status: CustomEmailConnectionSummaryDto["status"]): {
  label: string;
  variant: "success" | "inactive" | "danger" | "warning";
} {
  switch (status) {
    case "conectado":
      return { label: "Conectado", variant: "success" };
    case "conectando":
      return { label: "Conectando…", variant: "warning" };
    case "erro":
      return { label: "Erro", variant: "danger" };
    default:
      return { label: "Desconectado", variant: "inactive" };
  }
}

/**
 * Fase 12 (doc 12): card + diálogo de conexão IMAP/SMTP genérica, reaproveitado em dois
 * lugares (Administração > Integrações, escopo organização; "Minha conta", escopo pessoal) —
 * mesmo formulário, funções get/save/disconnect injetadas por quem usa. `PATCH` testa a
 * conexão de verdade (handshake IMAP+SMTP real, backend) antes de salvar — erro 400 real
 * aparece no formulário, nunca um "conectado" otimista.
 */
export function CustomEmailConnectionCard({
  title,
  description,
  getConnection,
  saveConnection,
  disconnectConnection,
}: {
  title: string;
  description: string;
  getConnection: () => Promise<CustomEmailConnectionSummaryDto>;
  saveConnection: (dto: CustomEmailConnectionDto) => Promise<CustomEmailConnectionSummaryDto>;
  disconnectConnection: () => Promise<CustomEmailConnectionSummaryDto>;
}) {
  const { pedir, dialogo } = useConfirmacao();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [banner, setBanner] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect(refetch, [])` (função nomeada
   * reaproveitada, mas SEM `await` em nenhum call site) para `useAsyncData` — `refetch()` do
   * hook substitui a função local de mesmo nome.
   */
  const connectionQuery = useAsyncData<CustomEmailConnectionSummaryDto>(getConnection, []);
  const connection = connectionQuery.data;
  const loading = connectionQuery.loading;
  const refetch = connectionQuery.refetch;

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      await disconnectConnection();
      setBanner({ tone: "success", text: "Desconectado." });
      refetch();
    } catch (err) {
      setBanner({
        tone: "danger",
        text: err instanceof ApiError ? err.message : "Não foi possível desconectar.",
      });
    } finally {
      setDisconnecting(false);
    }
  }

  /*
   * Fase 8 do doc 19: erro antes do esqueleto. `connection` só fica null para sempre quando a
   * leitura falhou — e era esse o caso em que o gate de baixo prendia o cartão girando.
   */
  if (connectionQuery.error) {
    return (
      <SectionCard>
        <InlineError
          message={mensagemDeCarregamento(connectionQuery.error, "a conexão de e-mail")}
          variant="banner"
        />
      </SectionCard>
    );
  }

  if (loading || !connection) {
    return (
      <SectionCard>
        <SkeletonStack widths={["40%", "60%"]} />
      </SectionCard>
    );
  }

  const badge = statusBadge(connection.status);

  return (
    <SectionCard bodyClassName="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <span className="type-card-title text-text">{title}</span>
          <span className="font-sans type-aux text-text-muted">{description}</span>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      <CorreioEmRevisao />

      {connection.username ? (
        <div className="flex flex-col gap-1 border-t border-border pt-2 font-sans type-aux text-text-muted">
          <span>Usuário: {connection.username}</span>
          <span className="font-mono">
            IMAP: {connection.imapHost} · SMTP: {connection.smtpHost}
          </span>
        </div>
      ) : null}

      {banner ? (
        <p
          className={`break-words font-sans type-aux ${banner.tone === "success" ? "text-success" : "text-danger"}`}
        >
          {banner.text}
        </p>
      ) : null}
      {connection.errorMessage ? (
        <InlineError message={connection.errorMessage} className="break-words type-aux" />
      ) : null}

      <div className="flex justify-end gap-2 pt-1">
        {connection.status === "conectado" ? (
          <Button
            variant="secondary"
            disabled={disconnecting}
            onClick={() =>
              pedir({
                titulo: "Desconectar o e-mail",
                texto:
                  "A sincronização para e a autorização guardada é apagada. Para voltar, é preciso conectar de novo. O que já foi trazido continua.",
                rotulo: "Desconectar",
                acao: () => handleDisconnect(),
              })
            }
          >
            {disconnecting ? "Desconectando…" : "Desconectar"}
          </Button>
        ) : null}
        <Button
          variant={connection.status === "conectado" ? "secondary" : "primary"}
          onClick={() => setDialogOpen(true)}
        >
          {connection.status === "conectado"
            ? "Editar"
            : connection.status === "erro"
              ? "Tentar novamente"
              : "Conectar"}
        </Button>
      </div>

      <CustomEmailConnectionDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        saveConnection={saveConnection}
        onSaved={() => {
          setBanner({ tone: "success", text: "Conexão testada e salva." });
          refetch();
        }}
      />
      {dialogo}
    </SectionCard>
  );
}

function CustomEmailConnectionDialog({
  open,
  onOpenChange,
  saveConnection,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saveConnection: (dto: CustomEmailConnectionDto) => Promise<CustomEmailConnectionSummaryDto>;
  onSaved: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      imapHost: "",
      imapPort: 993,
      imapUseTls: true,
      smtpHost: "",
      smtpPort: 465,
      smtpUseTls: true,
      username: "",
      password: "",
    },
  });

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    if (!next) {
      reset();
      setSubmitError(null);
    }
  }

  async function onSubmit(values: FormValues) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      await saveConnection(values);
      handleOpenChange(false);
      onSaved();
    } catch (err) {
      // Erro 400 real do backend (handshake IMAP/SMTP falhou de verdade) — mostrado no
      // próprio formulário, nunca um "conectado" otimista (regra explícita da Fase 12).
      setSubmitError(
        err instanceof ApiError ? err.message : "Não foi possível testar/salvar a conexão.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FormDialog
      tamanho="longo"
      title="Conectar e-mail (IMAP/SMTP)"
      description="Conectar testa os dados e guarda a conta para o envio de e-mail pelo CMCRM, que não lê a sua caixa. Se o usuário ou a senha não forem aceitos, nada é gravado."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <div className="flex flex-col gap-2.5">
          <span className="type-card-title text-text">IMAP (leitura em revisão)</span>
          <span className="font-sans type-aux text-text-muted">
            Usado só para testar a conexão: o CMCRM não lê a sua caixa.
          </span>
          <Grade>
            <Campo
              label="Host"
              htmlFor="ce-imap-host"
              largura="tres"
              error={Boolean(errors.imapHost)}
              help={errors.imapHost?.message}
            >
              <Input
                id="ce-imap-host"
                placeholder="imap.exemplo.com"
                error={Boolean(errors.imapHost)}
                {...register("imapHost")}
              />
            </Campo>
            <Campo
              label="Porta"
              htmlFor="ce-imap-port"
              largura="curto"
              error={Boolean(errors.imapPort)}
              help={errors.imapPort?.message}
            >
              <Input
                id="ce-imap-port"
                type="number"
                error={Boolean(errors.imapPort)}
                {...register("imapPort")}
              />
            </Campo>
          </Grade>
          <TlsSwitch id="ce-imap-tls" label="Usa TLS/SSL" {...register("imapUseTls")} />
        </div>

        <div className="flex flex-col gap-2.5 border-t border-border pt-3">
          <span className="type-card-title text-text">SMTP (envio)</span>
          <Grade>
            <Campo
              label="Host"
              htmlFor="ce-smtp-host"
              largura="tres"
              error={Boolean(errors.smtpHost)}
              help={errors.smtpHost?.message}
            >
              <Input
                id="ce-smtp-host"
                placeholder="smtp.exemplo.com"
                error={Boolean(errors.smtpHost)}
                {...register("smtpHost")}
              />
            </Campo>
            <Campo
              label="Porta"
              htmlFor="ce-smtp-port"
              largura="curto"
              error={Boolean(errors.smtpPort)}
              help={errors.smtpPort?.message}
            >
              <Input
                id="ce-smtp-port"
                type="number"
                error={Boolean(errors.smtpPort)}
                {...register("smtpPort")}
              />
            </Campo>
          </Grade>
          <TlsSwitch id="ce-smtp-tls" label="Usa TLS/SSL" {...register("smtpUseTls")} />
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-3">
          <span className="type-card-title text-text">Credenciais</span>
          <Grade>
            <Campo
              label="Usuário"
              htmlFor="ce-username"
              error={Boolean(errors.username)}
              help={errors.username?.message}
            >
              <Input
                id="ce-username"
                placeholder="usuario@exemplo.com"
                error={Boolean(errors.username)}
                {...register("username")}
              />
            </Campo>
            <Campo
              label="Senha"
              htmlFor="ce-password"
              error={Boolean(errors.password)}
              help={errors.password?.message}
            >
              <Input
                id="ce-password"
                type="password"
                error={Boolean(errors.password)}
                {...register("password")}
              />
            </Campo>
          </Grade>
        </div>

        {submitError ? (
          <InlineError message={submitError} className="break-words type-aux" />
        ) : null}

        <Acoes rotulo="Testar e salvar" rotuloEnviando="Testando conexão…" enviando={submitting} />
      </form>
    </FormDialog>
  );
}

/**
 * design-system ainda não tem Switch/Checkbox (achado real, Fix 2 do painel de fidelidade) —
 * em vez de esperar por essa decisão de produto ou de introduzir um componente novo no pacote
 * compartilhado sem aprovação, o toggle é montado aqui com o checkbox nativo real (mantém
 * `register()` do react-hook-form funcionando sem `Controller`) visualmente oculto via
 * `peer sr-only`, e a trilha/thumb são só `<span>`s decorativos nos tokens já existentes
 * (--border, --accent, --surface) — mesmo padrão "peer-checked" usado em bibliotecas Tailwind
 * comuns, sem dependência nova.
 */
const TlsSwitch = forwardRef<
  HTMLInputElement,
  { id: string; label: string } & Omit<UseFormRegisterReturn, "ref">
>(function TlsSwitch({ id, label, ...registerProps }, ref) {
  return (
    <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-2.5">
      <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
        <input id={id} type="checkbox" ref={ref} className="peer sr-only" {...registerProps} />
        <span className="absolute inset-0 rounded-full bg-neutral-300 transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2" />
        <span className="absolute left-0.5 h-4 w-4 rounded-full bg-surface shadow-sm transition-transform peer-checked:translate-x-4" />
      </span>
      <span className="font-sans type-aux text-text">{label}</span>
    </label>
  );
});
