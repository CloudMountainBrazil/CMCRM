export {
  chatViaGateway,
  chatComFerramentasViaGateway,
  gerarTextoViaGateway,
  transcreverViaGateway,
  gerarEmbeddingsViaGateway,
  GatewayIndisponivelError,
  GatewayConflitoDeIdempotenciaError,
  chaveDoPasso,
} from "./gateway.js";
export type {
  NaturezaDaChamada,
  GatewayOptions,
  Atribuicao,
  ResultadoDoGateway,
  ChatResultado,
  ChatMensagem,
  ChatFerramenta,
  ChatToolCall,
  ChatComFerramentasResultado,
  TextoResultado,
  TranscricaoResultado,
  EmbeddingResultado,
} from "./gateway.js";
export {
  chamarProvedorDireto,
  custoFaturadoEstimado,
  baseUrlDoProvedor,
  ErroDoProvedorDireto,
} from "./offline.js";
export type {
  OfflineFallback,
  OfflineAtivo,
  UsoOffline,
  PedidoDireto,
  RespostaDireta,
  PrecosPor1M,
} from "./offline.js";
