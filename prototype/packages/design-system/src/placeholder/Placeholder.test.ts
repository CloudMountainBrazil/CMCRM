import { describe, expect, it } from "vitest";
import { Placeholder } from "./Placeholder";

describe("Placeholder", () => {
  it("está exportado e é uma função de componente", () => {
    expect(typeof Placeholder).toBe("function");
  });
});
