import { describe, expect, it } from "vitest";
import { decideSyncStrategy, reconcileMessageIds } from "../src/gmail/reconciliation.js";

describe("reconciliation", () => {
  it("escolhe incremental quando o historyId ainda é válido e sem falhas", () => {
    expect(decideSyncStrategy({ historyIdTooOld: false, consecutiveIncrementalFailures: 0 })).toBe("incremental");
  });

  it("escolhe full-resync quando o Gmail responde 404 (historyId velho demais)", () => {
    expect(decideSyncStrategy({ historyIdTooOld: true, consecutiveIncrementalFailures: 0 })).toBe("full-resync");
  });

  it("escolhe full-resync após 3 falhas incrementais consecutivas, mesmo sem 404 explícito", () => {
    expect(decideSyncStrategy({ historyIdTooOld: false, consecutiveIncrementalFailures: 3 })).toBe("full-resync");
  });

  it("tolera 1 ou 2 falhas sem forçar full-resync", () => {
    expect(decideSyncStrategy({ historyIdTooOld: false, consecutiveIncrementalFailures: 2 })).toBe("incremental");
  });

  it("calcula o diff correto: mensagem nova a adicionar, mensagem sumida a remover", () => {
    const diff = reconcileMessageIds(["m1", "m2", "m3"], ["m2", "m3", "m4"]);
    expect(diff.toAdd).toEqual(["m4"]);
    expect(diff.toRemove).toEqual(["m1"]);
  });

  it("diff vazio quando local e servidor já estão sincronizados", () => {
    const diff = reconcileMessageIds(["m1", "m2"], ["m1", "m2"]);
    expect(diff.toAdd).toEqual([]);
    expect(diff.toRemove).toEqual([]);
  });

  it("local vazio: tudo do servidor entra como toAdd", () => {
    const diff = reconcileMessageIds([], ["m1", "m2"]);
    expect(diff.toAdd).toEqual(["m1", "m2"]);
    expect(diff.toRemove).toEqual([]);
  });

  it("servidor vazio: tudo do local sai como toRemove", () => {
    const diff = reconcileMessageIds(["m1", "m2"], []);
    expect(diff.toAdd).toEqual([]);
    expect(diff.toRemove).toEqual(["m1", "m2"]);
  });
});
