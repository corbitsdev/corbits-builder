import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Sparkles } from "lucide-react";

const STEPS = [
  0, 50, 100, 150, 200, 300, 400, 500, 600, 700, 750, 800, 850, 900,
] as const;

const SURFACES = ["page", "tint", "card", "overlay", "fill"] as const;

// What the stylesheet declares, read once the theme has settled, so the label follows the toolbar.
function useDeclared(names: readonly string[]): Record<string, string> {
  const [declared, setDeclared] = useState<Record<string, string>>({});
  useEffect(() => {
    const read = () => {
      const style = getComputedStyle(document.documentElement);
      setDeclared(
        Object.fromEntries(
          names.map((name) => [name, style.getPropertyValue(name).trim()]),
        ),
      );
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => {
      watch.disconnect();
    };
  }, [names]);
  return declared;
}

const label = {
  font: "var(--font-size-code) var(--wb-font-mono)",
  color: "var(--wb-muted-foreground)",
} as const;

const NEUTRALS = STEPS.map((step) => `--neutral-${String(step)}`);

function Neutral() {
  const declared = useDeclared(NEUTRALS);
  return (
    <div style={{ display: "grid", gap: "var(--space-1)", maxWidth: 560 }}>
      {NEUTRALS.map((name) => (
        <div
          key={name}
          style={{
            display: "grid",
            gridTemplateColumns: "6rem 1fr 14rem",
            alignItems: "center",
            gap: "var(--space-3)",
          }}
        >
          <span style={label}>{name}</span>
          <span
            style={{
              height: 32,
              borderRadius: 6,
              background: `var(${name})`,
              boxShadow: "inset 0 0 0 1px var(--wb-border)",
            }}
          />
          <span style={label}>{declared[name]}</span>
        </div>
      ))}
    </div>
  );
}

const SURFACE_NAMES = SURFACES.map((surface) => `--surface-${surface}`);

function Surfaces() {
  const declared = useDeclared(SURFACE_NAMES);
  const swatch = (surface: (typeof SURFACES)[number]) => (
    <div style={{ display: "grid", gap: "var(--space-1)" }}>
      <span style={label}>--surface-{surface}</span>
      <span style={label}>{declared[`--surface-${surface}`]}</span>
    </div>
  );
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "16rem 1fr",
        gap: "var(--space-4)",
        padding: "var(--space-4)",
        background: "var(--surface-page)",
        border: "1px solid var(--wb-border)",
        borderRadius: 12,
        maxWidth: 760,
      }}
    >
      <div
        style={{
          display: "grid",
          gap: "var(--space-2)",
          alignContent: "start",
        }}
      >
        {swatch("page")}
        <div
          style={{
            padding: "var(--space-3)",
            background: "var(--surface-tint)",
            border: "1px solid var(--wb-border)",
            borderRadius: 10,
          }}
        >
          {swatch("tint")}
        </div>
      </div>
      <div style={{ display: "grid", gap: "var(--space-3)" }}>
        <div
          style={{
            padding: "var(--space-3)",
            background: "var(--surface-card)",
            border: "1px solid var(--wb-border)",
            borderRadius: 10,
          }}
        >
          {swatch("card")}
          <span
            style={{
              display: "inline-block",
              marginTop: "var(--space-2)",
              padding: "var(--space-1) var(--space-2)",
              background: "var(--surface-fill)",
              borderRadius: 6,
            }}
          >
            {swatch("fill")}
          </span>
        </div>
        <div
          style={{
            padding: "var(--space-3)",
            background: "var(--surface-overlay)",
            borderRadius: 10,
            boxShadow: "var(--wb-raised-shadow)",
          }}
        >
          {swatch("overlay")}
        </div>
      </div>
    </div>
  );
}

// Each intent as a fill under its label, a dot, a tint, and words on the page. Amber is never words.
const INTENTS = [
  { name: "--wb-action", on: "--wb-action-foreground" },
  { name: "--destructive", on: "--wb-destructive-foreground" },
  { name: "--warn", on: null },
  { name: "--ok", on: "--wb-destructive-foreground" },
] as const;

const INTENT_NAMES = INTENTS.map((intent) => intent.name);

function IntentColors() {
  const declared = useDeclared(INTENT_NAMES);
  return (
    <div style={{ display: "grid", gap: "var(--space-2)", maxWidth: 760 }}>
      {INTENTS.map(({ name, on }) => (
        <div
          key={name}
          style={{
            display: "grid",
            gridTemplateColumns: "8rem 8rem 1rem 8rem 1fr 14rem",
            alignItems: "center",
            gap: "var(--space-3)",
          }}
        >
          <span style={label}>{name}</span>
          {on === null ? (
            <span />
          ) : (
            <span
              style={{
                padding: "var(--space-2) var(--space-3)",
                borderRadius: 8,
                background: `var(${name})`,
                color: `var(${on})`,
              }}
            >
              Label
            </span>
          )}
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: `var(${name})`,
            }}
          />
          <span
            style={{
              padding: "var(--space-2) var(--space-3)",
              borderRadius: 8,
              background: `color-mix(in oklab, var(${name}) 14%, var(--surface-overlay))`,
            }}
          >
            Tint
          </span>
          {on === null ? (
            <span />
          ) : (
            <span style={{ color: `var(${name})` }}>Words on the page</span>
          )}
          <span style={label}>{declared[name]}</span>
        </div>
      ))}
    </div>
  );
}

// Each text size with the icon size that sits beside it.
const TYPE_SIZES = [
  {
    text: "--font-size-ui",
    icon: "--icon-size-ui",
    font: "var(--wb-font-ui)",
    sample: "Settings, tabs and labels",
  },
  {
    text: "--font-size-content",
    icon: "--icon-size-content",
    font: "var(--wb-font-ui)",
    sample: "A message or a document, read as written",
  },
  {
    text: "--font-size-code",
    icon: "--icon-size-code",
    font: "var(--wb-font-mono)",
    sample: "builder run --plan",
  },
] as const;

const TYPE_SIZE_NAMES = TYPE_SIZES.flatMap((size) => [size.text, size.icon]);

function TypeSizeScale() {
  const declared = useDeclared(TYPE_SIZE_NAMES);
  return (
    <div style={{ display: "grid", gap: "var(--space-3)", maxWidth: 880 }}>
      {TYPE_SIZES.map((size) => (
        <div
          key={size.text}
          style={{
            display: "grid",
            gridTemplateColumns: "10rem 3rem 10rem 3rem 1fr",
            alignItems: "center",
            gap: "var(--space-3)",
          }}
        >
          <span style={label}>{size.text}</span>
          <span style={label}>{declared[size.text]}</span>
          <span style={label}>{size.icon}</span>
          <span style={label}>{declared[size.icon]}</span>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "var(--space-2)",
              font: `var(${size.text}) ${size.font}`,
            }}
          >
            <Sparkles
              aria-hidden="true"
              style={{
                flex: "none",
                width: `var(${size.icon})`,
                height: `var(${size.icon})`,
              }}
            />
            {size.sample}
          </span>
        </div>
      ))}
    </div>
  );
}

const meta = {
  title: "Foundations/Palette",
  component: Neutral,
  parameters: { layout: "padded" },
} satisfies Meta<typeof Neutral>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NeutralRamp: Story = {};

export const SurfacesFromNeutral: Story = { render: () => <Surfaces /> };

export const SurfacesDark: Story = {
  render: () => <Surfaces />,
  globals: { mode: "dark" },
};

export const Intents: Story = { render: () => <IntentColors /> };

export const IntentsDark: Story = {
  render: () => <IntentColors />,
  globals: { mode: "dark" },
};

export const TypeSizes: Story = {
  render: () => <TypeSizeScale />,
};
