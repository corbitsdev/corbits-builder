import { Download, Share2 } from "lucide-react";
import { fn } from "storybook/test";
import { wording } from "../../../config.ts";
import type { PaneBarGroup } from "../pane-bar.tsx";

export const PROBLEM_BRIEF = `# Problem brief

## In short

- **Cake orders get lost** between the phone and the paper
- The first version **takes orders online** and nothing else

Small bakeries take cake orders by phone and on paper, and lose some of them on busy days.

## Who has it

- Owners who bake and serve at once
- Counter staff who answer the phone mid-shift
- Regulars who order the same cake every month

## What it must do

- Take a cake order online: size, flavor, message and pickup date
- Flag allergies and dietary needs on every order
- Tell the customer when their cake is ready

## A good Saturday

Every order is in one list, and nobody calls back to ask.

## Not in the first version

Card payments beyond a deposit, and delivery routes.
`;

export const PROBLEM_BRIEF_V1 = `# Problem brief

Small bakeries take cake orders by phone and lose some of them.
`;

export const markdownFiles: PaneBarGroup = [
  {
    id: "download",
    label: wording.paneFile.downloadDocument,
    text: wording.paneFile.download,
    icon: <Download aria-hidden="true" />,
    onSelect: fn(),
  },
  {
    id: "share",
    label: wording.paneFile.shareDocument,
    text: wording.paneFile.share,
    icon: <Share2 aria-hidden="true" />,
    onSelect: fn(),
  },
];
