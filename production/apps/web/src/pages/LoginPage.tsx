import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  consultarEntradaUnica,
  consumirAvisoDeEntrada,
  destinoDepoisDeEntrar,
  entrar,
  iniciarEntradaUnica,
  type EntradaUnica,
} from "../auth/sessao.js";
import { enderecoCanonico } from "../auth/endereco-canonico.js";
import { EsqueciMinhaSenha } from "./EsqueciMinhaSenha.js";
import {
  AuxiliarDeEntrada,
  AvisoDeErroDeEntrada,
  BotaoDeEntrada,
  CampoDeEntrada,
  RotuloDeEntrada,
  TelaDeEntrada,
} from "./TelaDeEntrada";

function AvisoDaEntrada({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 p-3 font-sans text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      {children}
    </p>
  );
}

/** O caminho de quem esqueceu a senha, conforme quem cuida da identidade. */
function AjudaDeSenha({
  estado,
  emailDigitado,
}: {
  estado: EntradaUnica | null | undefined;
  emailDigitado: string;
}) {
  if (estado?.mode === "contingency") {
    return (
      <AuxiliarDeEntrada>
        Nunca entrou antes, ou esqueceu a senha? Aguarde o CMIaM voltar ou fale com o administrador.
      </AuxiliarDeEntrada>
    );
  }
  if (estado?.emergencia) {
    return <AuxiliarDeEntrada>Use o e-mail e a senha da conta mestre.</AuxiliarDeEntrada>;
  }
  return <EsqueciMinhaSenha emailDigitado={emailDigitado} />;
}

/** Os avisos e o botão do CMIaM. Fora de instalação integrada não mostra nada. */
function SituacaoDoCmiam({
  estado,
  comSenha,
  indo,
  onEntrar,
  onTentarDeNovo,
}: {
  estado: EntradaUnica | null | undefined;
  comSenha: boolean;
  indo: boolean;
  onEntrar: () => void;
  onTentarDeNovo: () => void;
}) {
  return (
    <>
      {estado?.mode === "contingency" ? (
        <AvisoDaEntrada>
          <strong>O CMIaM está fora do ar.</strong> Você ainda pode entrar aqui com o mesmo e-mail e
          senha.
        </AvisoDaEntrada>
      ) : null}
      {estado?.emergencia ? (
        <AvisoDaEntrada>
          <strong>Janela de emergência aberta.</strong> Só a conta mestre entra com e-mail e senha.
        </AvisoDaEntrada>
      ) : null}
      {estado?.mode === "unavailable" ? (
        <AvisoDaEntrada>
          <strong>O CMIaM está indisponível no momento.</strong> Tente de novo em instantes ou fale
          com o administrador.
        </AvisoDaEntrada>
      ) : null}

      {estado?.mode === "falhou" ? (
        <AvisoDaEntrada>
          <strong>Não foi possível saber se a entrada é pelo CMIaM:</strong> {estado.motivo}.
        </AvisoDaEntrada>
      ) : null}

      {estado?.mode === "unavailable" || estado?.mode === "falhou" ? (
        <button
          type="button"
          onClick={onTentarDeNovo}
          className="w-full rounded-lg border border-slate-300 py-2.5 font-sans text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Tentar de novo
        </button>
      ) : null}

      {estado?.mode === "redirect" ? (
        <button
          type="button"
          disabled={indo}
          onClick={onEntrar}
          aria-busy={indo}
          className={
            comSenha
              ? "w-full rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50 border border-slate-300 py-2.5 font-sans text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
              : "w-full rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 bg-brand-600 py-2.5 font-sans text-sm font-semibold text-white transition-colors hover:bg-brand-500 disabled:cursor-not-allowed disabled:opacity-50"
          }
        >
          {indo ? "Entrando…" : "Entrar pelo CMIaM"}
        </button>
      ) : null}
    </>
  );
}

/**
 * `/login` — F4 do doc 17: deixou de ser passagem e virou A TELA.
 *
 * Até aqui esta rota existia só para redirecionar ao Keycloak: montava, chamava `signIn()` e
 * mostrava "levando você para a tela de entrada…". A coleta de credencial acontecia fora do app,
 * numa página hospedada com o tema `cloudmountain`. Agora acontece aqui, dentro da MESMA moldura
 * (`TelaDeEntrada`: vídeo, véu, cartão, rodapé de marca) que a F14b construiu — quem entra vê a
 * mesma tela que já via, com o formulário no lugar do texto de espera.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote de componentes compartilhado — mesma técnica já aplicada a `CompaniesPage.tsx`
 * e `pages/setup/ui.tsx`. `LoginPage` roda fora da casca (sem sessão, sem `usePageChrome`),
 * então o rótulo/campo/botão ficam escritos direto aqui, sem componente compartilhado nem
 * `ui.tsx` novo nesta pasta.
 *
 * ## O que a recusa diz, e o que ela não diz
 *
 * "E-mail ou senha inválidos" é a resposta do servidor para e-mail inexistente, senha errada e
 * conta sem credencial — as três de propósito, e a tela repete o que o servidor disser sem
 * enfeitar. Distinguir na tela desfaria a decisão tomada no servidor.
 *
 * O 429 é a exceção que MERECE texto próprio: quem esbarrou no limite precisa saber que o
 * problema é o número de tentativas e não a senha, senão vai continuar tentando.
 *
 * ## Esqueci minha senha
 *
 * R1-06 (30/12/2026): com servidor de envio da organização, o link vai por e-mail; sem ele, a tela
 * indica o administrador. Com o CMIaM, a recuperação é no provedor.
 */
export function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [codigo, setCodigo] = useState("");
  // Volta da página de retorno do login único: mensagem genérica, sem o código do servidor.
  // A-NEW-04: conta desativada derruba a sessão e a tela diz isso, em vez de "sessão encerrada".
  const [erro, setErro] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("erro") === "cmiam"
      ? "Não foi possível entrar pelo CMIaM. Tente de novo."
      : consumirAvisoDeEntrada(),
  );
  const [entrando, setEntrando] = useState(false);
  // `undefined` = ainda perguntando: sem isto o formulário piscava antes do botão do CMIaM.
  const [entradaUnica, setEntradaUnica] = useState<EntradaUnica | null | undefined>(undefined);
  const [indoParaOLoginUnico, setIndoParaOLoginUnico] = useState(false);

  useEffect(() => {
    let vivo = true;
    void consultarEntradaUnica().then((resposta) => {
      if (!vivo) return;
      const canonico = enderecoCanonico(resposta, new URL(window.location.href));
      if (canonico) window.location.replace(canonico);
      else setEntradaUnica(resposta);
    });
    return () => {
      vivo = false;
    };
  }, []);

  /**
   * O `/start` nasce AQUI, no clique, e a navegação usa a URL da mesma resposta: cada chamada cria uma
   * transação e regrava o cookie `__Host-cmiam_tx`, então chamá-lo na montagem (duas vezes, num
   * redirecionamento de rota protegida ou em efeito repetido) deixava o cookie de uma com o `state` de
   * outra (`browser_mismatch`, F11-C70). Enquanto a chamada está no ar o botão fica desabilitado.
   */
  async function irParaOLoginUnico() {
    setIndoParaOLoginUnico(true);
    const inicio = await iniciarEntradaUnica();
    if (inicio?.mode === "redirect") {
      window.location.assign(inicio.url);
      return;
    }
    setEntradaUnica(inicio);
    setIndoParaOLoginUnico(false);
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    setErro(null);
    setEntrando(true);
    try {
      const { mustChangePassword, usuario } = await entrar(
        email,
        senha,
        entradaUnica?.mode === "contingency" ? codigo : undefined,
      );
      // A sessão já está gravada nos dois casos — é com ela que a troca obrigatória é feita.
      const destino = mustChangePassword ? "/senha" : destinoDepoisDeEntrar(usuario?.id);
      // Endereço com aba ou filtro não é uma rota do `navigate`: vai pela barra de endereço.
      if (destino === "/app" || destino === "/senha") await navigate({ to: destino });
      else window.location.assign(destino);
    } catch (falha: unknown) {
      setErro(falha instanceof Error ? falha.message : "não foi possível entrar. Tente de novo.");
      setEntrando(false);
    }
  }

  // Instalação integrada: a senha só aparece aqui com o CMIaM fora (contingência) ou em emergência.
  const comSenha =
    entradaUnica === null ||
    entradaUnica?.mode === "falhou" ||
    entradaUnica?.mode === "contingency" ||
    entradaUnica?.emergencia === true;

  return (
    <TelaDeEntrada>
      <form onSubmit={enviar} className="w-full space-y-4">
        {erro ? <AvisoDeErroDeEntrada message={erro} /> : null}

        <SituacaoDoCmiam
          estado={entradaUnica}
          comSenha={comSenha}
          indo={indoParaOLoginUnico}
          onEntrar={() => void irParaOLoginUnico()}
          onTentarDeNovo={() => {
            // Volta ao "perguntando": sem isto, continuar fora não muda nada na tela.
            setEntradaUnica(undefined);
            void consultarEntradaUnica().then(setEntradaUnica);
          }}
        />

        {comSenha ? (
          <>
            <div>
              <RotuloDeEntrada htmlFor="login-email">E-mail Corporativo</RotuloDeEntrada>
              <CampoDeEntrada
                icone="mail"
                id="login-email"
                type="email"
                name="email"
                /* `username` e `current-password` são o que o gerenciador de senhas do navegador
                   procura para oferecer o preenchimento — sem eles, quem guarda a senha no navegador
                   precisa digitá-la à mão todas as vezes. */
                autoComplete="username"
                autoFocus
                required
                placeholder="voce@empresa.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <RotuloDeEntrada htmlFor="login-senha">Senha</RotuloDeEntrada>
              <CampoDeEntrada
                icone="lock"
                id="login-senha"
                type="password"
                name="password"
                autoComplete="current-password"
                required
                placeholder="••••••••"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
              />
            </div>

            {entradaUnica?.mode === "contingency" ? (
              <div>
                <RotuloDeEntrada htmlFor="login-codigo">Código de contingência</RotuloDeEntrada>
                <CampoDeEntrada
                  icone="lock"
                  id="login-codigo"
                  type="text"
                  name="codigo"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="CRM-XXXX-XXXX-XXXX-XXXX"
                  aria-describedby="login-codigo-ajuda"
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value)}
                />
                <AuxiliarDeEntrada id="login-codigo-ajuda">
                  Só para quem usa segundo fator ou recebeu uma liberação.
                </AuxiliarDeEntrada>
              </div>
            ) : null}

            <BotaoDeEntrada disabled={entrando} carregando={entrando}>
              Entrar
            </BotaoDeEntrada>

            <AjudaDeSenha estado={entradaUnica} emailDigitado={email} />
          </>
        ) : null}
      </form>
    </TelaDeEntrada>
  );
}
