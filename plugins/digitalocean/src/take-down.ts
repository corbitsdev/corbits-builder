import {
  PUBLISH_HOLDING,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
} from "@corbits-builder/publish-contract";

/** The values a take-down reads to decide, through takeDownAgreed, whether it may act. */
export const TAKE_DOWN_VALUES = [
  PUBLISH_TAKE_DOWN,
  PUBLISH_RELEASE,
  PUBLISH_HOLDING,
] as const;
