import type { CSSProperties } from "react";
import { cx } from "../../utils/cx";

export interface SkeletonProps {
  width?: CSSProperties["width"];
  className?: string;
}

export function Skeleton({ width = "100%", className }: SkeletonProps) {
  return <div className={cx("skeleton-line", className)} style={{ width }} />;
}

export interface SkeletonStackProps {
  widths?: CSSProperties["width"][];
  className?: string;
}

export function SkeletonStack({ widths = ["70%", "45%", "85%"], className }: SkeletonStackProps) {
  return (
    <div className={cx("flex max-w-[420px] flex-col gap-2.5", className)}>
      {widths.map((width, index) => (
        <Skeleton key={index} width={width} />
      ))}
    </div>
  );
}
