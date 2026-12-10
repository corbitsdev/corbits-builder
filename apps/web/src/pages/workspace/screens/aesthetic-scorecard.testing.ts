import type { Comment } from "@corbits-builder/plugin-ui/comments";
import type { InspirationCard } from "@plugins/designer/src/aesthetic/schema.ts";

/** One inspiration card from each source, as the design words them. */
export const inspiration: InspirationCard[] = [
  {
    id: "inspiration-menus",
    source: "inspiration",
    title: "Warm paper tones and hand-lettered headings",
    from: "From the two café menus you shared",
  },
  {
    id: "said-handmade",
    source: "said",
    title: "Hand-drawn touches in empty states",
    from: "Added to your answer in Step 2",
    quote: "It should feel handmade.",
  },
  {
    id: "objected-serif-body",
    source: "objected",
    title: "Serifs for headings only",
    from: "You asked for plainer body text",
    quote: "Serif body text",
  },
];

export const corners: Comment = {
  id: "corners",
  target: "friendly-authority/corners",
  label: "Very rounded corners",
  at: { x: 0.68, y: 0.24 },
  text: "Softer than this, like the corners of a paper bag",
};

export const comments: Comment[] = [
  corners,
  {
    id: "motion",
    target: "playful-serious/motion",
    label: "A little motion",
    at: { x: 0.3, y: 0.35 },
    text: "Nothing that moves while I'm counting stock",
  },
  {
    id: "handmade",
    target: "inspiration/said-handmade",
    label: "Hand-drawn touches in empty states",
    at: { x: 0.55, y: 0.4 },
    text: "Only on the first screen, please",
  },
];
