import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Toast, ToastProvider } from "./Toast";

describe("Toast", () => {
  it("mostra a mensagem quando aberto", () => {
    render(
      <ToastProvider>
        <Toast open onOpenChange={() => {}} message="Proposta enviada para Carlos Mendes." />
      </ToastProvider>,
    );
    expect(screen.getByText("Proposta enviada para Carlos Mendes.")).toBeTruthy();
  });

  it("não renderiza a mensagem quando fechado", () => {
    render(
      <ToastProvider>
        <Toast
          open={false}
          onOpenChange={() => {}}
          message="Proposta enviada para Carlos Mendes."
        />
      </ToastProvider>,
    );
    expect(screen.queryByText("Proposta enviada para Carlos Mendes.")).toBeNull();
  });
});
