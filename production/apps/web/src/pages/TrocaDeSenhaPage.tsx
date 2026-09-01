import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Button, Field, Input, SkeletonStack } from "design-system";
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
        <Button
          type="button"
          className="w-full justify-center"
          onClick={() => {
            void navigate({ to: "/login" });
          }}
        >
          Voltar para a entrada
        </Button>
      </TelaDeEntrada>
    );
  }

  if (!politica) {
    return (
      <TelaDeEntrada>
        <SkeletonStack />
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

        <Field label="Senha atual" htmlFor="senha-atual" className="max-w-none">
          <Input
            id="senha-atual"
            type="password"
            name="current-password"
            autoComplete="current-password"
            autoFocus
            required
            value={senhaAtual}
            onChange={(e) => setSenhaAtual(e.target.value)}
          />
        </Field>

        <Field label="Senha nova" htmlFor="senha-nova" className="max-w-none">
          <Input
            id="senha-nova"
            type="password"
            name="new-password"
            /* `new-password` faz o gerenciador do navegador OFERECER uma senha forte em vez de
               tentar preencher a antiga. */
            autoComplete="new-password"
            required
            value={senhaNova}
            onChange={(e) => setSenhaNova(e.target.value)}
          />
        </Field>

        <RequisitosDeSenha senha={senhaNova} politica={politica} />

        <Field
          label="Repita a senha nova"
          htmlFor="senha-confirmacao"
          className="max-w-none"
          help={confirmacao.length > 0 && !confere ? "As duas senhas não são iguais." : undefined}
        >
          <Input
            id="senha-confirmacao"
            type="password"
            name="confirm-password"
            autoComplete="new-password"
            required
            value={confirmacao}
            onChange={(e) => setConfirmacao(e.target.value)}
          />
        </Field>

        {erro ? <InlineError message={erro} /> : null}

        <Button type="submit" className="w-full justify-center" disabled={!podeEnviar}>
          {salvando ? "Salvando…" : "Salvar senha"}
        </Button>

        <p className="text-center font-sans text-[11px] text-text-muted">
          Ao salvar, as outras sessões abertas nesta conta são encerradas.
        </p>
      </form>
    </TelaDeEntrada>
  );
}
