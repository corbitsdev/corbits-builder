// @corbits/react-ui 0.5.1: the exact props of each component, by name.
// P<"tag"> is every native prop of that element, className and children included.
import type { ComponentProps as P, ReactNode as Node } from "react";

// value null means no filter; anyLabel words that choice, such as "All kinds".
export type FilterSpec = { id: string; label: string; options: readonly { value: string; label: string }[]; value: string | null; anyLabel: string };

export type Props = {
  // import { ... } from "@corbits/react-ui"

  // Layout. PageShell's className styles its outer scroll wrapper, not the centered column
  // around its children. Defaults: scroll true, width "wide".
  PageShell: P<"div"> & { scroll?: boolean; width?: "prose" | "wide" | "full" };
  TopBar: P<"header">;
  // Renders its children in an <h1>.
  TopBarTitle: P<"div"> & { count?: number; subtitle?: string };
  TopBarActions: P<"div">;
  // `as` defaults to "h2".
  Section: { title: Node; description?: Node; action?: Node; count?: number; as?: "h1" | "h2" | "h3"; children: Node; className?: string };
  // There is no CardContent: put the body directly inside Card.
  Card: P<"div">;
  CardHeader: P<"div">;
  CardTitle: P<"h3">;
  CardDescription: P<"p">;
  CardFooter: P<"div">;
  // The app rail, composed from parts: Sidebar > SidebarHeader, SidebarContent > SidebarSection >
  // SidebarItem, SidebarFooter. The app owns `collapsed`. SidebarItem is an <a>; asChild renders
  // its child, such as a router Link, as the item.
  Sidebar: P<"aside"> & { collapsed?: boolean };
  SidebarHeader: P<"div">;
  SidebarContent: P<"div">;
  SidebarFooter: P<"div">;
  SidebarSection: P<"nav"> & { label: string };
  SidebarItem: P<"a"> & { active?: boolean; icon?: Node; count?: number; asChild?: boolean };
  SidebarCollapseToggle: Omit<P<"button">, "onToggle"> & { collapsed: boolean; onToggle: () => void };
  // Controlled: the app owns `active`. `children` is a function that renders the active panel;
  // only that panel is mounted. `label` names the tab set. `variant` defaults to "underline".
  Tabs: { tabs: readonly { id: string; label: string; count?: number }[]; active: string; onChange: (id: string) => void; label: string; children: (active: string) => Node; variant?: "underline" | "enclosed"; className?: string };

  // Controls. Button defaults: "primary", "md"; asChild renders its child, such as a router
  // Link, as the button. Select is a native select with <option> children.
  Button: P<"button"> & { variant?: "primary" | "secondary" | "outline" | "ghost" | "destructive" | "link" | null; size?: "sm" | "md" | "lg" | "icon" | null; asChild?: boolean };
  // Cycles light, dark and system. Takes Button's props but not onClick, children, aria-label or title.
  ThemeToggle: Omit<Props["Button"], "onClick" | "children" | "aria-label" | "title"> & { label?: string };
  Input: P<"input">;
  Textarea: P<"textarea"> & { autoResize?: boolean; maxHeight?: number };
  Select: P<"select">;
  // Switch and Checkbox are controlled and are not native inputs: they take `checked` and
  // `onCheckedChange`, not onChange. A Switch takes effect at once; a Checkbox is a form choice.
  // Checkbox with `label` draws a labeled row; without it, name it with `id` and a <label htmlFor>.
  Switch: { checked: boolean; onCheckedChange: (checked: boolean) => void; label?: string; id?: string; disabled?: boolean; describedBy?: string; className?: string };
  Checkbox: { checked: boolean; onCheckedChange: (checked: boolean) => void; label?: string; description?: string; indeterminate?: boolean; id?: string; disabled?: boolean; invalid?: boolean; describedBy?: string; className?: string };
  FilterBar: { filters: readonly FilterSpec[]; onChange: (id: string, value: string | null) => void; children?: Node; className?: string };

  // Data display. Table is composed from parts; it has no columns or rows prop.
  Table: P<"table">;
  TableHeader: P<"thead">;
  TableBody: P<"tbody">;
  TableRow: P<"tr">;
  TableHead: P<"th">;
  TableCell: P<"td">;
  TableCaption: P<"caption">;
  // `columns` defaults to 4, Badge `tone` to "neutral". StatGridItem's value is formatted text.
  StatGrid: { children: Node; columns?: 2 | 3 | 4 | 5; className?: string };
  StatGridItem: { label: string; value: string; sub?: Node; accent?: boolean; danger?: boolean; emphasis?: boolean; delta?: Node; sparkline?: Node; sparklineValues?: readonly number[]; sparklineLabel?: string; onClick?: () => void; className?: string };
  Badge: P<"span"> & { tone?: "neutral" | "accent" | "info" | "success" | "warning" | "danger" | "shared" | "access" | null };
  EmptyState: { title: string; description?: Node; icon?: Node; action?: Node; className?: string };
  // `label` is the status in words. Defaults: tone "neutral", size "sm".
  StatusDot: { label: string; live?: boolean; tone?: "neutral" | "emphasis" | "success" | "warning" | "danger"; size?: "xs" | "sm"; className?: string };
  // A loading placeholder: size and shape it with className, beside a role="status" line.
  Skeleton: P<"div">;

  // import { Toaster, toast } from "@corbits/react-ui/ui/toast"
  // sonner is in the starter and main.tsx mounts <Toaster />. Call toast(message: string).
  Toaster: import("sonner").ToasterProps;

  // import { ... } from "@corbits/react-ui/ui/dialog"
  // Needs @radix-ui/react-dialog, which the starter does not have: install it first.
  Dialog: { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; modal?: boolean; children?: Node };
  DialogTrigger: P<"button"> & { asChild?: boolean };
  DialogClose: P<"button"> & { asChild?: boolean };
  // `side` defaults to "center". Also takes Radix Dialog.Content's own props.
  DialogContent: P<"div"> & { side?: "center" | "left" | "right" };
  DialogTitle: P<"h2">;
  DialogDescription: P<"p">;
  DialogHeader: P<"div">;
  DialogBody: P<"div">;
  DialogFooter: P<"div">;
};
