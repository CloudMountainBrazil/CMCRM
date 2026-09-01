import { requisitosDaPolitica, type PoliticaDeSenha } from "password-policy";

/**
 * F4 do doc 17 (01/09/2026) — os requisitos da política, acendendo ENQUANTO se digita.
 *
 * "Regra que só aparece no erro é regra que se descobre errando" — a frase do doc 17 §F3. Esta é
 * a peça que cumpre isso no CMCRM, e ela usa `requisitosDaPolitica` do pacote `password-policy`:
 * **a mesma função que a rota chama para recusar**, não uma versão dela escrita para a tela.
 *
 * É por isso que a política atravessou a fronteira como pacote de workspace em vez de virar uma
 * cópia aqui: a lista que a pessoa vê e a lista que o servidor aplica são o mesmo código, e não
 * podem divergir nem por descuido nem por um `exigir_especial` interpretado de outro jeito.
 *
 * Acessibilidade: a lista é `aria-live="polite"` porque ela MUDA enquanto se digita, e alguém
 * usando leitor de tela precisa ouvir "cumprido" sem sair do campo. Os ícones são texto (✓/○) e
 * não imagens, e cada item diz o estado em palavras (`sr-only`), porque cor sozinha não informa
 * quem não a distingue.
 */
export function RequisitosDeSenha({
  senha,
  politica,
}: {
  senha: string;
  politica: PoliticaDeSenha;
}) {
  const requisitos = requisitosDaPolitica(senha, politica);

  return (
    <ul aria-live="polite" className="flex flex-col gap-1">
      {requisitos.map((requisito) => (
        <li
          key={requisito.chave}
          className={[
            "flex items-center gap-2 font-sans text-[12px]",
            requisito.atendido ? "text-success" : "text-text-muted",
          ].join(" ")}
        >
          <span aria-hidden="true" className="w-3 text-center">
            {requisito.atendido ? "✓" : "○"}
          </span>
          <span>{requisito.texto}</span>
          <span className="sr-only">{requisito.atendido ? " — cumprido" : " — falta"}</span>
        </li>
      ))}
    </ul>
  );
}
