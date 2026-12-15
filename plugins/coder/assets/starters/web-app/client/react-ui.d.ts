// @corbits/react-ui 0.5.1: the exact props of the components a screen is built from, by name.
// ComponentProps<"tag"> is every native prop of that element, className and children included.
import type { ComponentProps, ReactNode } from "react";
import type { ToasterProps } from "sonner";

// value null means no filter; anyLabel words that choice, such as "All kinds".
export type FilterSpec = {
  id: string;
  label: string;
  options: readonly { value: string; label: string }[];
  value: string | null;
  anyLabel: string;
};

export type Props = {
  // import { ... } from "@corbits/react-ui"

  // Layout. PageShell's className styles its outer scroll wrapper, not the centered column
  // around its children. Defaults: scroll true, width "wide".
  PageShell: ComponentProps<"div"> & {
    scroll?: boolean;
    width?: "prose" | "wide" | "full";
  };
  TopBar: ComponentProps<"header">;
  // Renders its children in an <h1>.
  TopBarTitle: ComponentProps<"div"> & { count?: number; subtitle?: string };
  TopBarActions: ComponentProps<"div">;
  // `as` defaults to "h2".
  Section: {
    title: ReactNode;
    description?: ReactNode;
    action?: ReactNode;
    count?: number;
    as?: "h1" | "h2" | "h3";
    children: ReactNode;
    className?: string;
  };
  // There is no CardContent: put the body directly inside Card.
  Card: ComponentProps<"div">;
  CardHeader: ComponentProps<"div">;
  CardTitle: ComponentProps<"h3">;
  CardDescription: ComponentProps<"p">;
  CardFooter: ComponentProps<"div">;
  // The app rail, composed from parts: Sidebar > SidebarHeader, SidebarContent > SidebarSection >
  // SidebarItem, SidebarFooter. The app owns `collapsed`. SidebarItem is an <a>; asChild renders
  // its child, such as a router Link, as the item.
  Sidebar: ComponentProps<"aside"> & { collapsed?: boolean };
  SidebarHeader: ComponentProps<"div">;
  SidebarContent: ComponentProps<"div">;
  SidebarFooter: ComponentProps<"div">;
  SidebarSection: ComponentProps<"nav"> & { label: string };
  SidebarItem: ComponentProps<"a"> & {
    active?: boolean;
    icon?: ReactNode;
    count?: number;
    asChild?: boolean;
  };
  SidebarCollapseToggle: Omit<ComponentProps<"button">, "onToggle"> & {
    collapsed: boolean;
    onToggle: () => void;
  };
  // Controlled: the app owns `active`. `children` is a function that renders the active panel;
  // only that panel is mounted. `label` names the tab set. `variant` defaults to "underline".
  Tabs: {
    tabs: readonly { id: string; label: string; count?: number }[];
    active: string;
    onChange: (id: string) => void;
    label: string;
    children: (active: string) => ReactNode;
    variant?: "underline" | "enclosed";
    className?: string;
  };

  // Controls. Button defaults: "primary", "md"; asChild renders its child, such as a router
  // Link, as the button. Select is a native select with <option> children.
  Button: ComponentProps<"button"> & {
    variant?:
      | "primary"
      | "secondary"
      | "outline"
      | "ghost"
      | "destructive"
      | "link"
      | null;
    size?: "sm" | "md" | "lg" | "icon" | null;
    asChild?: boolean;
  };
  // Cycles light, dark and system. Takes Button's props but not onClick, children, aria-label or title.
  ThemeToggle: Omit<
    Props["Button"],
    "onClick" | "children" | "aria-label" | "title"
  > & { label?: string };
  Input: ComponentProps<"input">;
  Textarea: ComponentProps<"textarea"> & {
    autoResize?: boolean;
    maxHeight?: number;
  };
  Select: ComponentProps<"select">;
  // Switch and Checkbox are controlled and are not native inputs: they take `checked` and
  // `onCheckedChange`, not onChange. A Switch takes effect at once; a Checkbox is a form choice.
  // Checkbox with `label` draws a labeled row; without it, name it with `id` and a <label htmlFor>.
  Switch: {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    label?: string;
    id?: string;
    disabled?: boolean;
    describedBy?: string;
    className?: string;
  };
  Checkbox: {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    label?: string;
    description?: string;
    indeterminate?: boolean;
    id?: string;
    disabled?: boolean;
    invalid?: boolean;
    describedBy?: string;
    className?: string;
  };
  FilterBar: {
    filters: readonly FilterSpec[];
    onChange: (id: string, value: string | null) => void;
    children?: ReactNode;
    className?: string;
  };

  // Data display. Table is composed from parts; it has no columns or rows prop.
  Table: ComponentProps<"table">;
  TableHeader: ComponentProps<"thead">;
  TableBody: ComponentProps<"tbody">;
  TableRow: ComponentProps<"tr">;
  TableHead: ComponentProps<"th">;
  TableCell: ComponentProps<"td">;
  TableCaption: ComponentProps<"caption">;
  // `columns` defaults to 4, Badge `tone` to "neutral". StatGridItem's value is formatted text.
  StatGrid: {
    children: ReactNode;
    columns?: 2 | 3 | 4 | 5;
    className?: string;
  };
  StatGridItem: {
    label: string;
    value: string;
    sub?: ReactNode;
    accent?: boolean;
    danger?: boolean;
    emphasis?: boolean;
    delta?: ReactNode;
    sparkline?: ReactNode;
    sparklineValues?: readonly number[];
    sparklineLabel?: string;
    onClick?: () => void;
    className?: string;
  };
  Badge: ComponentProps<"span"> & {
    tone?:
      | "neutral"
      | "accent"
      | "info"
      | "success"
      | "warning"
      | "danger"
      | "shared"
      | "access"
      | null;
  };
  EmptyState: {
    title: string;
    description?: ReactNode;
    icon?: ReactNode;
    action?: ReactNode;
    className?: string;
  };
  // `label` is the status in words. Defaults: tone "neutral", size "sm".
  StatusDot: {
    label: string;
    live?: boolean;
    tone?: "neutral" | "emphasis" | "success" | "warning" | "danger";
    size?: "xs" | "sm";
    className?: string;
  };
  // A loading placeholder: size and shape it with className, beside a role="status" line.
  Skeleton: ComponentProps<"div">;

  // import { Toaster, toast } from "@corbits/react-ui/ui/toast"
  // sonner is in the starter and main.tsx mounts <Toaster />. Call toast(message: string).
  Toaster: ToasterProps;

  // import { ... } from "@corbits/react-ui/ui/dialog"
  // Needs @radix-ui/react-dialog, which the starter does not have: install it first.
  Dialog: {
    open?: boolean;
    defaultOpen?: boolean;
    onOpenChange?: (open: boolean) => void;
    modal?: boolean;
    children?: ReactNode;
  };
  DialogTrigger: ComponentProps<"button"> & { asChild?: boolean };
  DialogClose: ComponentProps<"button"> & { asChild?: boolean };
  // `side` defaults to "center". Also takes Radix Dialog.Content's own props.
  DialogContent: ComponentProps<"div"> & { side?: "center" | "left" | "right" };
  DialogTitle: ComponentProps<"h2">;
  DialogDescription: ComponentProps<"p">;
  DialogHeader: ComponentProps<"div">;
  DialogBody: ComponentProps<"div">;
  DialogFooter: ComponentProps<"div">;
};
