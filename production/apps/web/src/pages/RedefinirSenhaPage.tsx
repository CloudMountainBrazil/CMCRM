import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { redefinirPorLink } from "../api/recuperacao.js";
import {
  AuxiliarDeEntrada,
  AvisoDeErroDeEntrada,
  BotaoDeEntrada,
  CampoDeEntrada,
  RotuloDeEntrada,
  TelaDeEntrada,
} from "./TelaDeEntrada";

/** O link traz o segredo depois do `#`, que o navegador não manda ao servidor. */
function lerLink(): { convite: boolean; token: string } | null {
  const [tipo, token] = window.location.hash.replace(/^#/, "").split("=");
  if (!token || (tipo !== "convite" && tipo !== "recuperacao")) return null;
  return { convite: tipo === "convite", token };
}

function FormularioDaSenha({ token, onPronto }: { token: string; onPronto: () => void }) {
  const [senha, setSenha] = useState("");
  const [repetida, setRepetida] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (senha !== repetida) {
      setErro("As duas senhas não são iguais.");
      return;
    }
    setErro(null);
    setEnviando(true);
    try {
      await redefinirPorLink(token, senha);
      onPronto();
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível gravar a senha.");
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="space-y-4">
      {erro ? <AvisoDeErroDeEntrada message={erro} /> : null}
      <div>
        <RotuloDeEntrada htmlFor="senha-nova">Senha nova</RotuloDeEntrada>
        <CampoDeEntrada
          icone="lock"
          id="senha-nova"
          type="password"
          autoComplete="new-password"
          required
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
        />
      </div>
      <div>
        <RotuloDeEntrada htmlFor="senha-repetida">Repita a senha nova</RotuloDeEntrada>
        <CampoDeEntrada
          icone="lock"
          id="senha-repetida"
          type="password"
          autoComplete="new-password"
          required
          value={repetida}
          onChange={(e) => setRepetida(e.target.value)}
        />
      </div>
      <BotaoDeEntrada disabled={enviando} carregando={enviando} textoCarregando="Gravando...">
        Gravar senha
      </BotaoDeEntrada>
    </form>
  );
}

export function RedefinirSenhaPage() {
  const [link] = useState(lerLink);
  const [pronto, setPronto] = useState(false);

  return (
    <TelaDeEntrada>
      <div className="w-full space-y-4">
        <h1 className="text-center font-sans text-base font-semibold text-slate-900 dark:text-slate-100">
          {link?.convite ? "Crie a sua senha" : "Nova senha"}
        </h1>
        {!link ? (
          <AuxiliarDeEntrada>
            Este link está incompleto. Abra o link inteiro que veio no e-mail.
          </AuxiliarDeEntrada>
        ) : null}
        {pronto ? (
          <p
            role="status"
            className="text-center font-sans text-sm text-slate-700 dark:text-slate-200"
          >
            Senha gravada. Entre com o seu e-mail e a senha nova.
          </p>
        ) : null}
        {link && !pronto ? (
          <FormularioDaSenha
            token={link.token}
            onPronto={() => {
              // Tira o segredo da barra de endereço e do histórico.
              window.history.replaceState(null, "", window.location.pathname);
              setPronto(true);
            }}
          />
        ) : null}
        <p className="text-center">
          <Link
            to="/login"
            className="font-sans text-xs text-brand-600 underline dark:text-brand-500"
          >
            Ir para a entrada
          </Link>
        </p>
      </div>
    </TelaDeEntrada>
  );
}
