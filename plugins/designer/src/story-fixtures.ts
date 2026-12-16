import type { ChoosableConcept } from "@corbits-builder/plugin-ui/screen";

type Look = { background: string; ink: string; accent: string; font: string };

const LOOKS = {
  warm: {
    background: "#faf7f2",
    ink: "#2b2118",
    accent: "#e98428",
    font: "Georgia, serif",
  },
  crisp: {
    background: "#ffffff",
    ink: "#0f172a",
    accent: "#2563eb",
    font: "system-ui, sans-serif",
  },
  bold: {
    background: "#0f172a",
    ink: "#f8fafc",
    accent: "#db2777",
    font: "system-ui, sans-serif",
  },
} satisfies Record<string, Look>;

function orders({ background, ink, accent, font }: Look): string {
  const page = `<!doctype html>
<html><body style="margin:0;background:${background};color:${ink};font-family:${font}">
<header style="display:flex;justify-content:space-between;align-items:center;padding:20px 32px;border-bottom:1px solid ${accent}55">
<strong style="font-size:20px">Bakery orders</strong>
<span style="background:${accent};color:#fff;padding:8px 16px;border-radius:8px">New order</span>
</header>
<main style="padding:32px;max-width:720px">
<h1 style="margin:0 0 8px">Saturday</h1>
<p style="margin:0 0 24px;opacity:.7">66 orders, first pickup at 9am</p>
<div style="display:grid;gap:12px">
<div style="padding:16px;border-radius:12px;border:1px solid ${accent}66"><strong>Lemon cake</strong><br>Pickup 2pm, paid</div>
<div style="padding:16px;border-radius:12px;border:1px solid ${accent}66"><strong>Sourdough x4</strong><br>Pickup 9am, deposit taken</div>
<div style="padding:16px;border-radius:12px;border:1px solid ${accent}66"><strong>Birthday buns x12</strong><br>Pickup 11am, unpaid</div>
</div>
</main></body></html>`;
  return `data:text/html,${encodeURIComponent(page)}`;
}

export function designFiles(look: keyof typeof LOOKS) {
  return { url: orders(LOOKS[look]), download: "#" };
}

export const DESIGN_CONCEPTS: readonly ChoosableConcept[] = [
  {
    label: "Warm and homely",
    direction:
      "Cream paper, a serif face and an orange accent, like a recipe card.",
    files: designFiles("warm"),
    version: 1,
    approval: { option: "warm" },
  },
  {
    label: "Clean and quick",
    direction:
      "White page, system type and blue accents, built for speed at the counter.",
    files: designFiles("crisp"),
    version: 1,
    approval: { option: "crisp" },
  },
  {
    label: "Dark and bold",
    direction: "A night-shift look: dark ground, strong pink accent.",
    files: designFiles("bold"),
    version: 1,
    approval: { option: "bold" },
  },
];
