import { useCallback, useEffect, useState } from "react";
import { ListaDeEnvios, useAtualizarEnquantoEspera } from "../../shared/ListaDeEnvios.js";
import { Badge, Button, SkeletonStack } from "./ui.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeAcao, mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import {
  getPresalesStatus,
  verifyPresalesPair,
  listPresalesEnvios,
  listPresalesFalhas,
  retryPresalesEnvio,
  type EnvioParado,
  type FalhaDeEnvio,
  type PresalesStatusDto,
} from "../../api/presales.js";

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return formatEventTimestamp(iso);
}

/**
 * F14 (feedback do dono, `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md`) — o conteúdo
 * que morava em `IntegracaoComPreSales`, dentro da aba PreSales de CADA oportunidade, mudou de
 * endereço para cá. É estado da instalação (D01: declarado no CMSaaS), não da oportunidade — a
 * F12 tinha posto isso em toda oportunidade, e o dono apontou que era repetição de infraestrutura,
 * não informação de venda.
 */
/** LOTE18: o lugar único dos envios que não chegaram, com o botão para mandar de novo. */
function EnviosParados() {
  const [envios, setEnvios] = useState<EnvioParado[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [falhas, setFalhas] = useState<FalhaDeEnvio[]>([]);
  const [erroDasFalhas, setErroDasFalhas] = useState<string | null>(null);

  const carregar = useCallback(() => {
    // À parte da lista: quando é a própria fila que falha, o aviso ainda aparece.
    listPresalesFalhas()
      .then((lista) => {
        setFalhas(lista);
        setErroDasFalhas(null);
      })
      .catch((e: unknown) => setErroDasFalhas(mensagemDeCarregamento(e, "o estado dos envios")));
    listPresalesEnvios()
      .then((lista) => {
        setEnvios(lista);
        setErro(null);
      })
      .catch((e: unknown) => setErro(mensagemDeCarregamento(e, "os envios parados")));
  }, []);
  useEffect(carregar, [carregar]);
  useAtualizarEnquantoEspera((envios?.length ?? 0) > 0 || falhas.length > 0, carregar);

  async function reenviar(envio: EnvioParado) {
    setOcupado(true);
    try {
      await retryPresalesEnvio(envio.id);
      carregar();
    } catch (e) {
      setErro(mensagemDeAcao(e, "enviar de novo"));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="envios-parados">
      <h3 id="envios-parados" className="font-sans text-sm font-semibold text-text">
        Envios parados{envios?.length ? ` (${envios.length})` : ""}
      </h3>
      {erro ? <InlineError message={erro} variant="banner" /> : null}
      {erroDasFalhas ? <InlineError message={erroDasFalhas} variant="banner" /> : null}
      {falhas.map((f) => (
        <InlineError
          key={f.oQue}
          variant="banner"
          message={`${f.oQue} Desde ${formatEventTimestamp(f.desde)}. O sistema continua tentando sozinho; se o aviso não sumir, avise o suporte.`}
        />
      ))}
      {envios && envios.length === 0 && falhas.length === 0 && !erroDasFalhas ? (
        <p className="font-sans type-aux text-text-soft">
          Nenhum envio parado: tudo o que foi feito aqui já chegou ao CMPCP ou está saindo agora.
        </p>
      ) : null}
      <ListaDeEnvios
        envios={envios ?? []}
        ocupado={ocupado}
        mostrarOportunidade
        onReenviar={(e) => void reenviar(e)}
      />
    </section>
  );
}

export function PresalesIntegrationTab() {
  const [status, setStatus] = useState<PresalesStatusDto | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [verificando, setVerificando] = useState(false);

  useEffect(() => {
    let cancelado = false;
    getPresalesStatus()
      .then((s) => {
        if (!cancelado) setStatus(s);
      })
      .catch((e: unknown) => {
        if (!cancelado) setErro(mensagemDeCarregamento(e, "o estado da integração com o CMPCP"));
      })
      .finally(() => {
        if (!cancelado) setCarregando(false);
      });
    return () => {
      cancelado = true;
    };
  }, []);

  async function verificarAgora() {
    setVerificando(true);
    try {
      setStatus(await verifyPresalesPair());
      setErro(null);
    } catch (e) {
      setErro(mensagemDeAcao(e, "verificar a ligação com o CMPCP"));
    } finally {
      setVerificando(false);
    }
  }

  if (carregando) return <SkeletonStack />;
  if (erro && !status) return <InlineError message={erro} variant="banner" />;
  if (!status) return null;

  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-2xl font-sans type-aux text-text-soft">
        A ligação com o CMPCP é declarada na tela da instalação, no CMSaaS — aqui o CMCRM só reflete
        o estado atual. Nenhum campo abaixo é editável.
      </p>
      {/* U-INT-09-cmcrm (QA F2, 08/11/2026, contexto INT-021): a tela não dizia o que acontece
          com ESTA integração sob bloqueio da licença -- D-PROXY-IA-SUSPENSA/D-INT-SUSPENSAO
          (dono, 08/11/2026) já garante isso no guard (`license-enforcement.guard.ts`,
          `/api/presales` em READ_ONLY_EXEMPT); o texto só deixa de ser implícito. */}
      <p className="max-w-2xl font-sans type-aux text-text-soft">
        Em Somente Leitura a integração com o CMPCP continua; em Bloqueio Total ela para até a
        licença ser regularizada.
      </p>

      {erro ? <InlineError message={erro} variant="banner" /> : null}

      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Badge variant={status.integrado ? "success" : "inactive"}>
              {status.integrado ? "Integrado" : "Não integrado"}
            </Badge>
            {/* D03: o par que cruza ambientes é marcado VISIVELMENTE nos dois lados — é o aviso
                que impede dado de teste de entrar no CRM de produção sem ninguém perceber. */}
            {status.crossEnvironment ? (
              <Badge variant="warning">
                Ambientes cruzados: este CRM em {status.environment}, o CMPCP em{" "}
                {status.presalesEnvironment}
              </Badge>
            ) : null}
          </div>
          <Button variant="secondary" onClick={() => void verificarAgora()} disabled={verificando}>
            {verificando ? "Verificando…" : "Verificar agora"}
          </Button>
        </div>

        {!status.integrado && status.motivo ? (
          <p className="font-sans type-aux text-text-soft">{status.motivo}</p>
        ) : null}

        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <dt className="font-sans type-aux text-text-soft">Chave da ligação</dt>
            <dd className="font-sans text-xs text-text">
              {status.hasKey ? "Recebida do CMSaaS" : "Não entregue"}
            </dd>
          </div>
          <div>
            <dt className="font-sans type-aux text-text-soft">Instalação do CMPCP</dt>
            <dd className="font-sans text-xs text-text">
              {status.presalesInstallationId ? "Reconhecida" : "—"}
            </dd>
          </div>
          <div>
            <dt className="font-sans type-aux text-text-soft">Endereço do CMPCP</dt>
            <dd className="font-sans text-xs text-text">
              {status.baseUrlHost ? "Configurado" : "Não configurado"}
            </dd>
          </div>
          <div>
            <dt className="font-sans type-aux text-text-soft">Última verificação</dt>
            <dd className="font-sans text-xs text-text">{formatDateTime(status.verifiedAt)}</dd>
          </div>
        </dl>
      </div>

      <EnviosParados />
    </div>
  );
}
