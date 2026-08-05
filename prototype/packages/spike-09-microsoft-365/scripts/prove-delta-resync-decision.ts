import { decideDeltaSyncStrategy, isResyncRequiredError } from "../src/graph/delta.js";

// Lógica pura (doc 06 §22 "delta") — roda hoje, sem nenhuma credencial real.
console.log("[prove-delta-resync-decision] 410 Gone + resyncRequired → detectado:", isResyncRequiredError(410, "resyncRequired") === true);
console.log("[prove-delta-resync-decision] 410 Gone com outro código → não detectado:", isResyncRequiredError(410, "outroCodigo") === false);
console.log("[prove-delta-resync-decision] 404 (não é o sinal do Graph, diferente do Gmail) → não detectado:", isResyncRequiredError(404, undefined) === false);

console.log(
  "[prove-delta-resync-decision] resyncRequired=true → full-resync:",
  decideDeltaSyncStrategy({ resyncRequired: true, consecutiveIncrementalFailures: 0 }) === "full-resync",
);
console.log(
  "[prove-delta-resync-decision] sem resync mas 3 falhas consecutivas → full-resync (precaução):",
  decideDeltaSyncStrategy({ resyncRequired: false, consecutiveIncrementalFailures: 3 }) === "full-resync",
);
console.log(
  "[prove-delta-resync-decision] sem resync e poucas falhas → incremental:",
  decideDeltaSyncStrategy({ resyncRequired: false, consecutiveIncrementalFailures: 1 }) === "incremental",
);
