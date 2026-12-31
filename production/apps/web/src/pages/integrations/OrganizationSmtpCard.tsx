import { forwardRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, type UseFormRegisterReturn } from "react-hook-form";
import { z } from "zod";
import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { Badge, Button, SectionCard, SkeletonStack } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  disconnectCustomEmailOrgConnection,
  getCustomEmailOrgConnection,
  saveCustomEmailOrgConnection,
  testCustomEmailOrgConnection,
  type CustomEmailConnectionSummaryDto,
} from "../../api/integrations.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";

const schema = z.object({
  smtpHost: z.string().trim().min(1, "Informe o endereço do servidor."),
  smtpPort: z.coerce
    .number()
    .int("Informe a porta.")
    .min(1, "Informe a porta.")
    .max(65535, "Porta inválida."),
  smtpUseTls: z.boolean(),
  username: z.string().trim().min(1, "Informe o usuário."),
  password: z.string(),
});

type FormInput = z.input<typeof schema>;
type FormValues = z.output<typeof schema>;

interface Aviso {
  tom: "success" | "danger";
  texto: string;
}

const mensagemDe = (erro: unknown, padrao: string) =>
  erro instanceof ApiError ? erro.message : padrao;

function AvisoDoEnvio({ aviso }: Readonly<{ aviso: Aviso | null }>) {
  if (!aviso) return null;
  return (
    <p
      role="status"
      className={`break-words font-sans type-aux ${aviso.tom === "success" ? "text-success" : "text-danger"}`}
    >
      {aviso.texto}
    </p>
  );
}

/**
 * Administração > Integrações: o servidor de envio (SMTP) da organização. É por ele que saem os
 * avisos de marco, o resumo diário, as automações, o convite e a recuperação de senha. Não há
 * caixa pessoal nem leitura de e-mail.
 */
export function OrganizationSmtpCard() {
  const { pedir, dialogo } = useConfirmacao();
  const [aberto, setAberto] = useState(false);
  const [ocupado, setOcupado] = useState<"testando" | "removendo" | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const consulta = useAsyncData<CustomEmailConnectionSummaryDto>(getCustomEmailOrgConnection, []);
  const conexao = consulta.data;

  async function executar(
    passo: "testando" | "removendo",
    acao: () => Promise<string>,
    falha: string,
  ) {
    setOcupado(passo);
    setAviso(null);
    try {
      setAviso({ tom: "success", texto: await acao() });
    } catch (erro) {
      setAviso({ tom: "danger", texto: mensagemDe(erro, falha) });
    } finally {
      setOcupado(null);
    }
  }

  if (consulta.error) {
    return (
      <SectionCard>
        <InlineError
          message={mensagemDeCarregamento(consulta.error, "o servidor de envio")}
          variant="banner"
        />
      </SectionCard>
    );
  }
  if (consulta.loading || !conexao) {
    return (
      <SectionCard>
        <SkeletonStack widths={["40%", "60%"]} />
      </SectionCard>
    );
  }

  const configurado = Boolean(conexao.smtpHost);
  return (
    <SectionCard bodyClassName="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="type-card-title text-text">Servidor de envio de e-mail</span>
          <span className="font-sans type-aux text-text-muted">
            Usado para avisos, resumo diário, automações, convite e recuperação de senha. O CMCRM
            não lê caixas de e-mail.
          </span>
        </div>
        <Badge variant={configurado ? "success" : "inactive"}>
          {configurado ? "Configurado" : "Não configurado"}
        </Badge>
      </div>

      {configurado ? (
        <dl className="flex flex-col gap-1 break-all border-t border-border pt-2 font-sans type-aux text-text-muted">
          <div>
            Servidor: {conexao.smtpHost}, porta {conexao.smtpPort}
          </div>
          <div>Usuário e remetente: {conexao.username}</div>
        </dl>
      ) : null}

      <AvisoDoEnvio aviso={aviso} />

      <div className="flex flex-wrap justify-end gap-2 pt-1">
        {configurado ? (
          <>
            <Button
              variant="secondary"
              disabled={ocupado !== null}
              onClick={() =>
                pedir({
                  titulo: "Remover o servidor de envio",
                  texto:
                    "Avisos, resumo diário, automações, convite e recuperação de senha por e-mail param de sair. A senha guardada é apagada.",
                  rotulo: "Remover",
                  acao: () =>
                    executar(
                      "removendo",
                      async () => {
                        await disconnectCustomEmailOrgConnection();
                        consulta.refetch();
                        return "Servidor de envio removido.";
                      },
                      "Não foi possível remover.",
                    ),
                })
              }
            >
              {ocupado === "removendo" ? "Removendo…" : "Remover"}
            </Button>
            <Button
              variant="secondary"
              disabled={ocupado !== null}
              onClick={() =>
                void executar(
                  "testando",
                  async () => {
                    const { enviadoPara } = await testCustomEmailOrgConnection();
                    return `E-mail de teste enviado para ${enviadoPara}.`;
                  },
                  "O teste não saiu.",
                )
              }
            >
              {ocupado === "testando" ? "Enviando…" : "Enviar teste"}
            </Button>
          </>
        ) : null}
        <Button variant={configurado ? "secondary" : "primary"} onClick={() => setAberto(true)}>
          {configurado ? "Trocar" : "Configurar"}
        </Button>
      </div>

      {aberto ? (
        <DialogoDoServidor
          conexao={conexao}
          onFechar={() => setAberto(false)}
          onSalvo={() => {
            setAberto(false);
            setAviso({ tom: "success", texto: "Servidor de envio testado e salvo." });
            consulta.refetch();
          }}
        />
      ) : null}
      {dialogo}
    </SectionCard>
  );
}

function DialogoDoServidor({
  conexao,
  onFechar,
  onSalvo,
}: {
  conexao: CustomEmailConnectionSummaryDto;
  onFechar: () => void;
  onSalvo: () => void;
}) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const jaExiste = Boolean(conexao.smtpHost);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      smtpHost: conexao.smtpHost ?? "",
      smtpPort: conexao.smtpPort ?? 465,
      smtpUseTls: conexao.smtpUseTls ?? true,
      username: conexao.username ?? "",
      password: "",
    },
  });

  async function salvar(valores: FormValues) {
    setEnviando(true);
    setErro(null);
    try {
      await saveCustomEmailOrgConnection({
        ...valores,
        password: valores.password || undefined,
      });
      onSalvo();
    } catch (falha) {
      setErro(mensagemDe(falha, "Não foi possível testar e salvar."));
      setEnviando(false);
    }
  }

  return (
    <FormDialog
      tamanho="longo"
      title="Servidor de envio de e-mail"
      description="O CMCRM testa a conexão antes de salvar. Se o usuário ou a senha não forem aceitos, nada muda."
      open
      onOpenChange={(abrir) => {
        if (!abrir) onFechar();
      }}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(salvar)}>
        <Grade>
          <Campo
            label="Servidor (SMTP)"
            htmlFor="smtp-host"
            largura="tres"
            error={Boolean(errors.smtpHost)}
            help={errors.smtpHost?.message}
          >
            <Input
              id="smtp-host"
              placeholder="smtp.suaempresa.com.br"
              error={Boolean(errors.smtpHost)}
              {...register("smtpHost")}
            />
          </Campo>
          <Campo
            label="Porta"
            htmlFor="smtp-port"
            largura="curto"
            error={Boolean(errors.smtpPort)}
            help={errors.smtpPort?.message}
          >
            <Input
              id="smtp-port"
              type="number"
              error={Boolean(errors.smtpPort)}
              {...register("smtpPort")}
            />
          </Campo>
        </Grade>
        <TlsSwitch
          id="smtp-tls"
          label="Conexão segura desde o início (normalmente na porta 465)"
          {...register("smtpUseTls")}
        />
        <p className="type-aux text-text-muted">
          Desmarcada, o servidor precisa aceitar STARTTLS. Sem conexão protegida nada é enviado.
        </p>
        <Grade>
          <Campo
            label="Usuário (também é o remetente)"
            htmlFor="smtp-username"
            error={Boolean(errors.username)}
            help={errors.username?.message}
          >
            <Input
              id="smtp-username"
              autoComplete="off"
              placeholder="avisos@suaempresa.com.br"
              error={Boolean(errors.username)}
              {...register("username")}
            />
          </Campo>
          <Campo
            label="Senha"
            htmlFor="smtp-password"
            help={jaExiste ? "Em branco, a senha atual é mantida." : undefined}
          >
            <Input
              id="smtp-password"
              type="password"
              autoComplete="new-password"
              {...register("password")}
            />
          </Campo>
        </Grade>

        {erro ? <InlineError message={erro} className="break-words type-aux" /> : null}

        <Acoes rotulo="Testar e salvar" rotuloEnviando="Testando conexão…" enviando={enviando} />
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
