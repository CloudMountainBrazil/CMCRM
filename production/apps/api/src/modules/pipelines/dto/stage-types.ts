export const STAGE_TYPES = ["aberta", "ganha", "perdida"] as const;
export type StageType = (typeof STAGE_TYPES)[number];
