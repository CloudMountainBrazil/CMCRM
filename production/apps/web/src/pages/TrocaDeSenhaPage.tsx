import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { senhaCumprePolitica, type PoliticaDeSenha } from "password-policy";
import { InlineError } from "../shared/InlineError.js";
import { mensagemDeCarregamento } from "../shared/mensagens.js";
import { getPoliticaParaSenha, trocarSenha } from "../api/auth.js";
import { marcarSenhaTrocada, usuarioDaSessao } from "../auth/sessao.js";
import { RequisitosDeSenha } from "./RequisitosDeSenha.js";
import { TelaDeEntrada } from "./TelaDeEntrada";

/**
 * `/senha` — F4 do doc 17: a tela de senha nova. UMA tela para os três motivos.
 *
 * Chega aqui quem recebeu uma senha temporária (convite ou redefinição pelo administrador), quem
 * teve a senha vencida pela validade da política, e quem simplesmente quis trocar. Não há tela de
 * "sua senha expirou": o servidor responde `PASSWORD_CHANGE_REQUIRED` pelos dois primeiros
 * motivos, sem distinguir, porque os dois levam ao mesmo lugar — a mesma decisão que o PreSales e
 * o CMSaaS tomaram na F1/F2.
 *
 * ## Por que os requisitos aparecem antes do erro
 *
 * A política é da organização e pode exigir o que o administrador quiser. Uma pessoa que só
 * descobre "precisa de um caractere especial" depois de submeter tenta de novo às cegas. A lista
 * acende enquanto se digita, com `requisitosDaPolitica` — **a mesma função que a rota usa para
 * recusar** (ver `RequisitosDeSenha`).
 *
 * O botão fica desabilitado enquanto a composição não fecha, mas isso é conveniência e não
 * validação: quem RECUSA é o servidor, e ele recusa também o que a tela não tem como saber (o
 * reuso das últimas N senhas, que depende do histórico no banco). É por isso que o erro do
 * servidor continua sendo exibido inteiro.
 *
 * Dentro de `TelaDeEntrada` porque, para quem foi obrigado a chegar aqui, esta É a tela de
 * entrada — está no meio do login, não dentro do app.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote de componentes compartilhado — mesma técnica já aplicada a `LoginPage.tsx`.
 * Roda fora da casca, sem sessão, então rótulo/campo/botão/skeleton ficam escritos direto aqui.
 */
export function TrocaDeSenhaPage() {
  const navigate = useNavigate();
  const [politica, setPolitica] = useState<PoliticaDeSenha | null>(null);
  const [senhaAtual, setSenhaAtual] = useState("");
  const [senhaNova, setSenhaNova] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [falhaAoCarregar, setFalhaAoCarregar] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    let cancelado = false;
    getPoliticaParaSenha().then(
      (resposta) => {
        if (!cancelado) setPolitica(resposta.politica);
      },
      (falha: unknown) => {
        if (!cancelado) setFalhaAoCarregar(mensagemDeCarregamento(falha, "a política de senha"));
      },
    );
    return () => {
      cancelado = true;
    };
  }, []);

  if (falhaAoCarregar) {
    return (
      <TelaDeEntrada>
        <InlineError message={falhaAoCarregar} variant="banner" />
        <button
          type="button"
          onClick={() => {
            void navigate({ to: "/login" });
          }}
          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3.5 text-sm font-semibold text-brand-action-contrast shadow-sm transition-colors hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          Voltar para a entrada
        </button>
      </TelaDeEntrada>
    );
  }

  if (!politica) {
    return (
      <TelaDeEntrada>
        <div className="flex max-w-[420px] flex-col gap-2.5">
          {["70%", "45%", "85%"].map((width, index) => (
            <div key={index} className="skeleton-line" style={{ width }} />
          ))}
        </div>
      </TelaDeEntrada>
    );
  }

  const confere = confirmacao.length > 0 && senhaNova === confirmacao;
  const podeEnviar =
    senhaAtual.length > 0 && confere && senhaCumprePolitica(senhaNova, politica) && !salvando;

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    setErro(null);
    setSalvando(true);
    try {
      await trocarSenha(senhaAtual, senhaNova);
      marcarSenhaTrocada();
      await navigate({ to: "/app" });
    } catch (falha: unknown) {
      // A mensagem do servidor vem inteira: é ela que diz o que a tela não tinha como saber —
      // "a senha atual não confere", ou que a senha nova é uma das últimas já usadas.
      setErro(falha instanceof Error ? falha.message : "não foi possível trocar a senha.");
      setSalvando(false);
    }
  }

  const nome = usuarioDaSessao()?.name;

  return (
    <TelaDeEntrada>
      <form onSubmit={enviar} className="flex w-full flex-col gap-3.5">
        <div className="text-center">
          <p className="font-sans text-sm font-semibold text-text">Defina uma senha nova</p>
          <p className="mt-1 font-sans text-[13px] text-text-soft">
            {nome ? `${nome}, para` : "Para"} continuar, escolha uma senha que cumpra a política
            desta organização.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="senha-atual" className="font-sans text-xs font-medium text-text-soft">
            Senha atual
          </label>
          <input
            id="senha-atual"
            type="password"
            name="current-password"
            autoComplete="current-password"
            autoFocus
            required
            value={senhaAtual}
            onChange={(e) => setSenhaAtual(e.target.value)}
            className="h-[38px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text focus:border-accent"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="senha-nova" className="font-sans text-xs font-medium text-text-soft">
            Senha nova
          </label>
          <input
            id="senha-nova"
            type="password"
            name="new-password"
            /* `new-password` faz o gerenciador do navegador OFERECER uma senha forte em vez de
               tentar preencher a antiga. */
            autoComplete="new-password"
            required
            value={senhaNova}
            onChange={(e) => setSenhaNova(e.target.value)}
            className="h-[38px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text focus:border-accent"
          />
        </div>

        <RequisitosDeSenha senha={senhaNova} politica={politica} />

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="senha-confirmacao"
            className="font-sans text-xs font-medium text-text-soft"
          >
            Repita a senha nova
          </label>
          <input
            id="senha-confirmacao"
            type="password"
            name="confirm-password"
            autoComplete="new-password"
            required
            value={confirmacao}
            onChange={(e) => setConfirmacao(e.target.value)}
            className="h-[38px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text focus:border-accent"
          />
          {confirmacao.length > 0 && !confere ? (
            // `error` nunca foi passado ao `Field` aqui — o texto sempre saiu como
            // `text-text-muted`, nunca `text-danger`. Mantido como estava.
            <span className="font-sans text-[11px] text-text-muted">
              As duas senhas não são iguais.
            </span>
          ) : null}
        </div>

        {erro ? <InlineError message={erro} /> : null}

        <button
          type="submit"
          disabled={!podeEnviar}
          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3.5 text-sm font-semibold text-brand-action-contrast shadow-sm transition-colors hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {salvando ? "Salvando…" : "Salvar senha"}
        </button>

        <p className="text-center font-sans text-[11px] text-text-muted">
          Ao salvar, as outras sessões abertas nesta conta são encerradas.
        </p>
      </form>
    </TelaDeEntrada>
  );
}
