import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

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
  font: "0.75rem var(--wb-font-mono)",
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
