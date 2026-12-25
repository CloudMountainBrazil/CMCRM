import { InputDeNumero } from "../../shared/Formulario.js";
import { FalhaDeCarga } from "./FalhaDeCarga.js";
import { useEffect, useState } from "react";
import { Button, Checkbox, Field, SectionCard, SkeletonStack } from "./ui.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  getPasswordPolicy,
  updatePasswordPolicy,
  type LimitesDaPolitica,
  type PoliticaDeSenhaDto,
} from "../../api/password-policy.js";

/**
 * A política de senha da organização, na aba de Usuários e equipes.
 *
 * **F4 TIROU O SELO "Em vigor parcialmente", e é isso que esta fase mudou aqui.** A F3 entregou os
 * sete campos com metade deles ainda sem efeito — histórico de reuso e validade eram gravados e
 * não aplicados, porque quem trocava senha neste produto ainda era o Keycloak. O aviso existia
 * porque um campo editável que não faz nada e não avisa é pior do que um campo ausente.
 *
 * Agora os sete valem, nos mesmos lugares: composição em toda senha gravada
 * (`AuthService.definirSenha`), histórico em `password_history` (podado a cada troca), validade no
 * gate `precisaTrocarSenha()`, que é o mesmo que responde pela troca definida por um
 * administrador. Um aviso que ficou verdadeiro pela metade é pior do que nenhum — por isso ele
 * saiu inteiro, e não virou "em vigor quase todo".
 *
 * Os limites vêm do servidor junto com a política, em vez de escritos aqui: o chão de 8 no
 * comprimento é uma decisão do produto (não desfazer a saída dos 8 caracteres de antes da Fase
 * 13), e uma cópia dele nesta tela seria a primeira a ficar desatualizada.
 */
const LIMITES_ENQUANTO_CARREGA: LimitesDaPolitica = {
  comprimento_minimo: { minimo: 8, maximo: 128 },
  historico_de_reuso: { minimo: 0, maximo: 24 },
  validade_em_dias: { minimo: 0, maximo: 3650 },
};

const CLASSES: [keyof PoliticaDeSenhaDto, string][] = [
  ["exigir_maiuscula", "Letra maiúscula"],
  ["exigir_minuscula", "Letra minúscula"],
  ["exigir_numero", "Número"],
  ["exigir_especial", "Caractere especial"],
];

export function PasswordPolicyPanel({ cmiamUrl = null }: { cmiamUrl?: string | null }) {
  // Modo gerido pelo CMIaM: só leitura (o servidor responde 409 à gravação).
  const gerido = cmiamUrl !== null;
  const [politica, setPolitica] = useState<PoliticaDeSenhaDto | null>(null);
  const [limites, setLimites] = useState<LimitesDaPolitica>(LIMITES_ENQUANTO_CARREGA);
  const [salva, setSalva] = useState<string>("");
  const [erro, setErro] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string>("");
  const [salvando, setSalvando] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let cancelado = false;
    getPasswordPolicy().then(
      (resposta) => {
        if (cancelado) return;
        setPolitica(resposta.politica);
        setLimites(resposta.limites);
        setSalva(JSON.stringify(resposta.politica));
      },
      (falha: unknown) => {
        if (!cancelado) setErro(mensagemDeCarregamento(falha, "a política de senha"));
      },
    );
    return () => {
      cancelado = true;
    };
  }, [tentativa]);

  if (erro && !politica) {
    return (
      <FalhaDeCarga
        message={erro}
        onRetry={() => {
          setErro(null);
          setTentativa((n) => n + 1);
        }}
      />
    );
  }
  if (!politica) return <SkeletonStack />;

  const alterada = salva !== "" && JSON.stringify(politica) !== salva;

  const mudar = (campo: keyof PoliticaDeSenhaDto, valor: number | boolean) => {
    setMensagem("");
    setPolitica((atual) => (atual ? { ...atual, [campo]: valor } : atual));
  };

  const salvar = async () => {
    setSalvando(true);
    setErro(null);
    try {
      // A resposta é adotada de volta porque o servidor GRAMPEIA aos limites em vez de recusar:
      // um 4 digitado no comprimento volta como 8, e é o 8 que passa a valer.
      const resposta = await updatePasswordPolicy(politica);
      setPolitica(resposta.politica);
      setLimites(resposta.limites);
      setSalva(JSON.stringify(resposta.politica));
      setMensagem("Política salva.");
    } catch (falha: unknown) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível salvar a política.");
    } finally {
      setSalvando(false);
    }
  };

  return (
    <SectionCard
      title="Política de senha"
      description={
        gerido
          ? "Somente leitura. Quem entra pelo CMIaM segue a política de senha de lá. Os valores abaixo continuam valendo para contas sem vínculo."
          : "Vale para toda senha definida nesta organização. Quem aplica é o servidor — a tela mostra a mesma regra que ele usa para recusar."
      }
      bodyClassName="formulario flex flex-col gap-4"
      actions={
        // Gerido: o botão do aviso no topo da página já leva ao CMIaM.
        cmiamUrl !== null ? null : (
          <div className="flex items-center gap-2">
            {mensagem ? (
              <span className="type-aux text-text-muted" role="status">
                {mensagem}
              </span>
            ) : alterada ? (
              <span className="type-aux text-text-muted">Alterações não salvas.</span>
            ) : null}
            <Button
              onClick={salvar}
              disabled={
                !alterada ||
                salvando ||
                [
                  politica.comprimento_minimo,
                  politica.historico_de_reuso,
                  politica.validade_em_dias,
                ].some((valor) => !Number.isInteger(valor))
              }
            >
              {salvando ? "Salvando…" : "Salvar política"}
            </Button>
          </div>
        )
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {/* `className` sobrescreve o `max-w-80` do Field aqui, na PÁGINA — nunca no componente:
            três campos numa grade de três colunas ficariam desalinhados com a largura fixa. */}
        <Field
          label="Comprimento mínimo"
          htmlFor="politica-comprimento"
          help={`Entre ${limites.comprimento_minimo.minimo} e ${limites.comprimento_minimo.maximo} caracteres.`}
          className="max-w-none"
        >
          <InputDeNumero
            inteiro
            id="politica-comprimento"
            readOnly={gerido}
            valor={politica.comprimento_minimo}
            aoMudar={(valor) => mudar("comprimento_minimo", valor as number)}
          />
        </Field>

        <Field
          label="Histórico de reuso"
          htmlFor="politica-historico"
          help="Quantas senhas anteriores não podem ser repetidas. 0 desliga."
          className="max-w-none"
        >
          <InputDeNumero
            inteiro
            id="politica-historico"
            readOnly={gerido}
            valor={politica.historico_de_reuso}
            aoMudar={(valor) => mudar("historico_de_reuso", valor as number)}
          />
        </Field>

        <Field
          label="Validade (dias)"
          htmlFor="politica-validade"
          help="0 = sem validade. Vencida, a senha passa a exigir troca no próximo acesso."
          className="max-w-none"
        >
          <InputDeNumero
            inteiro
            id="politica-validade"
            readOnly={gerido}
            valor={politica.validade_em_dias}
            aoMudar={(valor) => mudar("validade_em_dias", valor as number)}
          />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="type-eyebrow text-text-soft">Exigir na composição</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {CLASSES.map(([campo, rotulo]) => (
            <label
              key={campo}
              className="flex items-center gap-2 font-sans type-aux text-text-soft"
            >
              <Checkbox
                id={`politica-${campo.replace("exigir_", "")}`}
                checked={Boolean(politica[campo])}
                disabled={gerido}
                onChange={(e) => mudar(campo, e.target.checked)}
              />
              {rotulo}
            </label>
          ))}
        </div>
        <span className="type-aux text-text-muted">
          Acento é letra, não caractere especial — a mesma regra vale no CMPCP e no CMSaaS.
        </span>
      </fieldset>

      {/* F4: onde ficava o selo "Em vigor parcialmente". Agora a frase diz o que cada campo faz
          quando vale — não que ele vale. Um selo "Em vigor" seria ruído: é o estado esperado. */}
      {gerido ? null : (
        <p className="type-aux text-text-muted">
          Vale para toda senha definida aqui: a que a pessoa escolhe, a temporária do convite e a
          que um administrador redefine. A validade em dias faz a troca virar obrigatória no acesso
          seguinte, na mesma tela da troca definida por um administrador.
        </p>
      )}
    </SectionCard>
  );
}
