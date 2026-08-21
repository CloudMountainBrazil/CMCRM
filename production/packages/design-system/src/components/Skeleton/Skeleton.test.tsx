import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Skeleton, SkeletonStack } from "./Skeleton";

describe("Skeleton", () => {
  it("aplica a largura informada", () => {
    const { container } = render(<Skeleton width="60%" />);
    expect((container.firstChild as HTMLElement).style.width).toBe("60%");
  });
});

describe("SkeletonStack", () => {
  it("renderiza uma linha para cada largura informada", () => {
    const { container } = render(<SkeletonStack widths={["10%", "20%", "30%"]} />);
    expect(container.querySelectorAll(".skeleton-line")).toHaveLength(3);
  });
});
