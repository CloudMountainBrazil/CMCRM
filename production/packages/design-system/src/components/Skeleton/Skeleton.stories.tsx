import type { Meta, StoryObj } from "@storybook/react-vite";
import { Skeleton, SkeletonStack } from "./Skeleton";

const meta: Meta<typeof SkeletonStack> = {
  title: "Fundação/Skeleton",
  component: SkeletonStack,
};

export default meta;

type Story = StoryObj<typeof SkeletonStack>;

export const Pilha: Story = {
  render: () => <SkeletonStack />,
};

export const LinhaUnica: Story = {
  render: () => <Skeleton width="60%" />,
};
