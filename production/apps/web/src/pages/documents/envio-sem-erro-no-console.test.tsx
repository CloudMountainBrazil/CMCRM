import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FileDropzone } from "./ui.js";

/** Prova pela tela de 30/12: anexar no lead escrevia erro do React no console. */
function Pai() {
  const [vezes, setVezes] = useState(0);
  return (
    <>
      <output>{vezes}</output>
      <FileDropzone
        label="Anexar"
        upload={() => Promise.resolve()}
        onQueueSettled={() => setVezes((v) => v + 1)}
      />
    </>
  );
}

describe("envio de arquivo", () => {
  it("avisa o pai uma vez, sem erro no console", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Pai />);
    fireEvent.change(screen.getByLabelText("Anexar", { selector: "input" }), {
      target: { files: [new File(["x"], "inventado.txt")] },
    });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("1"));
    expect(erro).not.toHaveBeenCalled();
    erro.mockRestore();
  });
});
