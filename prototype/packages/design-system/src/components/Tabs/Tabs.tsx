import type { ReactNode } from "react";
import { Tabs as RadixTabs } from "radix-ui";
import { cx } from "../../utils/cx";

export interface TabItem {
  value: string;
  label: string;
  content: ReactNode;
}

export interface TabsProps {
  items: TabItem[];
  defaultValue?: string;
  ariaLabel: string;
  className?: string;
}

export function Tabs({ items, defaultValue, ariaLabel, className }: TabsProps) {
  return (
    <RadixTabs.Root defaultValue={defaultValue ?? items[0]?.value} className={className}>
      <RadixTabs.List aria-label={ariaLabel} className="flex gap-1 overflow-x-auto border-b border-border">
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className={cx(
              "whitespace-nowrap border-b-2 border-transparent px-1 py-2.5 font-sans text-xs font-medium text-text-soft",
              "mr-5 last:mr-0 hover:text-text",
              "data-[state=active]:border-accent data-[state=active]:font-semibold data-[state=active]:text-accent",
            )}
          >
            {item.label}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content key={item.value} value={item.value} className="pt-4 font-sans text-xs text-text">
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}
