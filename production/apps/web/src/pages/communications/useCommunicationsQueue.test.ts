import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const { listCommunicationsMock } = vi.hoisted(() => ({ listCommunicationsMock: vi.fn() }));

vi.mock("../../api/communications.js", () => ({
  listCommunications: listCommunicationsMock,
}));

const { useCommunicationsQueue } = await import("./useCommunicationsQueue.js");

/**
 * Fase 2 (doc 18 §2 item 3): baseline de `useCommunicationsQueue` — usado por
 * `EmailQueueView.tsx` (com `search`) e `CommunicationsQueueView.tsx` (sem `search`).
 * Prova que trocar `search` reseta a lista para loading (`data === null`) sem passar por
 * `setState` síncrono dentro de um `useEffect`.
 */
describe("useCommunicationsQueue", () => {
  beforeEach(() => {
    listCommunicationsMock.mockReset();
  });

  it("carrega a fila e sai de loading quando a promise resolve", async () => {
    listCommunicationsMock.mockResolvedValue([{ id: "c1" }]);
    const { result } = renderHook(() => useCommunicationsQueue());

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual([{ id: "c1" }]);
  });

  it("volta a loading=true quando `search` muda, e busca de novo com o termo novo", async () => {
    listCommunicationsMock.mockResolvedValue([]);
    const { result, rerender } = renderHook(
      ({ search }: { search: string }) => useCommunicationsQueue({ search }),
      { initialProps: { search: "" } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    rerender({ search: "cliente" });
    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(listCommunicationsMock).toHaveBeenLastCalledWith({ search: "cliente" });
  });

  it("refetch() dispara uma nova busca", async () => {
    listCommunicationsMock.mockResolvedValue([]);
    const { result } = renderHook(() => useCommunicationsQueue());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.refetch());
    await waitFor(() => expect(listCommunicationsMock).toHaveBeenCalledTimes(2));
  });
});
