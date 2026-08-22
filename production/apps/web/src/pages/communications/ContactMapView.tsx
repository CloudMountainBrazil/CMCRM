import { ContactHeatmap, EmptyState, SectionCard, SkeletonStack } from "design-system";
import { getContactMap, type ContactMapDto } from "../../api/communications.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";

/*
 * Mapa de contato (doc 21 Fase 3) — a segunda visão da tela de Comunicações.
 *
 * A caixa de entrada responde "o que chegou"; esta responde "quando eles respondem", que é a
 * pergunta que decide a hora de mandar a próxima mensagem. As duas vivem na mesma rota e se
 * alternam em `CommunicationsPage.tsx`: são a mesma matéria-prima (as threads no escopo do
 * perfil) lidas de dois jeitos, e separá-las em rotas faria o vendedor sair de Comunicações
 * para saber quando falar com quem está em Comunicações.
 */

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

function descrevePico(peak: NonNullable<ContactMapDto["peak"]>): string {
  const hora = `${String(peak.hour).padStart(2, "0")}h`;
  const respostas = peak.count === 1 ? "1 resposta" : `${peak.count} respostas`;
  return `${DIAS[peak.weekday] ?? "—"}, às ${hora} (${respostas})`;
}

export function ContactMapView() {
  const query = useAsyncData<ContactMapDto>(async () => {
    try {
      return await getContactMap();
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "o mapa de contato"), { cause: err });
    }
  }, []);

  if (query.loading && !query.data) {
    return (
      <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6">
        <SkeletonStack widths={["60%", "90%", "90%", "50%"]} />
      </div>
    );
  }

  if (query.error) {
    return (
      <div className="px-4 py-6 lg:px-6">
        <InlineError message={query.error.message} variant="banner" />
      </div>
    );
  }

  const data = query.data;
  if (!data) return null;

  return (
    <div className="flex flex-col gap-3.5 overflow-y-auto px-4 py-6 lg:px-6">
      <SectionCard
        title="Mapa de contato"
        /*
         * "mais forte", e não "mais escura": a rampa `--heat-*` INVERTE entre os temas — no
         * claro a célula cheia é a mais escura, no escuro é a mais clara. A primeira redação
         * dizia "mais escura" e contradizia a própria tela no tema escuro, o que só apareceu
         * ao olhar a captura: os testes passavam nos dois.
         */
        description="Em que dia e hora os contatos respondem às mensagens enviadas. A cor fica mais forte onde chegam mais respostas."
      >
        {data.total === 0 ? (
          /*
           * Grade vazia é um estado legítimo, não um erro — e o `ContactHeatmap` sabe se
           * desenhar vazio. Mas uma grade cinza sozinha não explica por que está cinza: quem
           * chega aqui numa base nova precisa saber que falta dado, não que falta função.
           */
          <EmptyState
            title="Ainda não há respostas registradas"
            description="O mapa se preenche conforme os contatos respondem às mensagens enviadas por aqui. Só conta a primeira resposta depois de cada mensagem sua."
          />
        ) : (
          <div className="flex flex-col gap-3">
            {data.peak ? (
              <p className="font-sans text-[13px] text-text-soft">
                Mais respostas chegam{" "}
                <strong className="font-semibold">{descrevePico(data.peak)}</strong>.
              </p>
            ) : null}
            <ContactHeatmap cells={data.cells} timezone={data.timezone} />
          </div>
        )}
      </SectionCard>
    </div>
  );
}
