// Reaproveitado por import direto de spike-04-temporal, não reimplementado — mesmo padrão já
// usado pelos Spikes 5/7/8/9 para o client Temporal (conexão/namespace idênticos, só a
// TASK_QUEUE muda por spike, definida abaixo).
export { makeClient } from "spike-04-temporal/src/client-helper.js";

export const TASK_QUEUE = process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-spike10-documents";
