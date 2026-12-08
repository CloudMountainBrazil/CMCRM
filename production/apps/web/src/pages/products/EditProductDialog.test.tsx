import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProductDto } from "../../api/products.js";

const { deleteProductMock, getProductUsageMock, updateProductMock } = vi.hoisted(() => ({
  deleteProductMock: vi.fn(),
  getProductUsageMock: vi.fn(),
  updateProductMock: vi.fn(),
}));

vi.mock("../../api/products.js", () => ({
  deleteProduct: deleteProductMock,
  getProductUsage: getProductUsageMock,
  updateProduct: updateProductMock,
}));

const { EditProductDialog } = await import("./EditProductDialog.js");

const PRODUCT: ProductDto = {
  id: "product-1",
  code: "LIC-001",
  name: "Licença Enterprise",
  description: null,
  category: null,
  unit: "unidade",
  referencePrice: "1000.00",
  currency: "BRL",
  status: "ativo",
  tags: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/**
 * U-CRMB-05 (QA F2, 08/11/2026, CMCRM-060): "Remover produto (mesmo em uso por proposta)"
 * executava no 1º clique, sem confirmação nem aviso de que propostas já criadas referenciam
 * este produto (o vínculo desaparece em silêncio, `on delete set null`). Este teste prova a
 * causa corrigida: o 1º clique só abre a confirmação (nenhuma chamada real ainda), ela mostra
 * o aviso de uso real vindo de `getProductUsage`, e só o 2º clique ("Remover mesmo assim")
 * chama `deleteProduct`.
 */
describe("EditProductDialog — confirmação de remoção com aviso de uso (U-CRMB-05/CMCRM-060)", () => {
  it("1º clique abre a confirmação com o aviso de uso; só o 2º remove de verdade", async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn();
    getProductUsageMock.mockReset().mockResolvedValue({ proposalCount: 2 });
    deleteProductMock.mockReset().mockResolvedValue({ id: PRODUCT.id });

    render(<EditProductDialog product={PRODUCT} onSaved={vi.fn()} onDeleted={onDeleted} />);

    await user.click(screen.getByRole("button", { name: "Editar" }));
    await screen.findByRole("dialog", { name: `Editar ${PRODUCT.name}` });

    await user.click(screen.getByRole("button", { name: "Remover" }));

    // Nenhuma remoção real ainda — só a confirmação abriu.
    expect(deleteProductMock).not.toHaveBeenCalled();
    expect(getProductUsageMock).toHaveBeenCalledWith(PRODUCT.id);

    await screen.findByText(/aparece em 2 propostas já criadas/);

    await user.click(screen.getByRole("button", { name: "Remover mesmo assim" }));

    await waitFor(() => {
      expect(deleteProductMock).toHaveBeenCalledWith(PRODUCT.id);
    });
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });
});

/** CRM-CNPJ: esvaziar um campo opcional na edição APAGA (`null`); `|| undefined` o tirava do corpo. */
describe("EditProductDialog — esvaziar campo opcional apaga (CRM-CNPJ)", () => {
  it("descrição e categoria esvaziadas vão como null; a unidade segue como está", async () => {
    const user = userEvent.setup();
    updateProductMock.mockReset().mockResolvedValue(PRODUCT);
    render(
      <EditProductDialog
        product={{ ...PRODUCT, description: "Antiga", category: "Software" }}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Editar" }));
    await user.clear(await screen.findByLabelText("Descrição (opcional)"));
    await user.clear(screen.getByLabelText("Categoria (opcional)"));
    await user.click(screen.getByRole("button", { name: /Salvar/ }));
    await waitFor(() => expect(updateProductMock).toHaveBeenCalledTimes(1));
    const payload = updateProductMock.mock.calls[0]![1] as Record<string, unknown>;
    expect(payload).toHaveProperty("description", null);
    expect(payload).toHaveProperty("category", null);
    expect(payload).toHaveProperty("unit", "unidade");
  });
});
