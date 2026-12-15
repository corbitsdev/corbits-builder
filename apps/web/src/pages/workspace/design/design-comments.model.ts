import { useState, type MouseEvent, type RefObject } from "react";

export type DesignCommentTarget = {
  document: string;
  onSave: (comment: {
    id: string;
    document: string;
    title: string;
    version: number;
    quote: string;
    occurrence: number;
    comment: string;
  }) => void;
};

export type DesignHitContext = {
  xPct: number;
  yPct: number;
  region: string;
  tag?: string | undefined;
  text?: string | undefined;
  selector?: string | undefined;
};

export type PendingDesignComment = {
  xPct: number;
  yPct: number;
  context: DesignHitContext;
};

export type DesignCommentLayer = {
  commenting: boolean;
  onToggleCommenting: () => void;
  pending: PendingDesignComment | null;
  onPickPoint: (event: MouseEvent<HTMLDivElement>) => void;
  onSavePending: (comment: string) => void;
  onCancelPending: () => void;
};

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function regionOf(xPct: number, yPct: number): string {
  const vertical = yPct < 33 ? "top" : yPct > 67 ? "bottom" : "middle";
  const horizontal = xPct < 33 ? "left" : xPct > 67 ? "right" : "center";
  if (vertical === "middle" && horizontal === "center") return "center";
  if (vertical === "middle") return horizontal;
  if (horizontal === "center") return vertical;
  return `${vertical}-${horizontal}`;
}

function compactElementText(element: Element): string | undefined {
  const raw =
    element.getAttribute("aria-label") ??
    element.getAttribute("alt") ??
    element.getAttribute("placeholder") ??
    element.textContent ??
    "";
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return undefined;
  return cleaned.length > 72 ? `${cleaned.slice(0, 71)}…` : cleaned;
}

function compactSelector(element: Element): string {
  const tag = element.tagName.toLowerCase();
  if (element.id) return `${tag}#${element.id}`;
  const role = element.getAttribute("role");
  if (role) return `${tag}[role="${role}"]`;
  return tag;
}

/**
 * Captures relative coordinates, region, and optional element context from an iframe at the
 * clicked point. Cross-origin frames are handled gracefully without throwing.
 */
export function hitTestDesignPreview(
  iframe: HTMLIFrameElement | null,
  clientX: number,
  clientY: number,
  containerRect: DOMRect,
): DesignHitContext {
  const width = Math.max(1, containerRect.width);
  const height = Math.max(1, containerRect.height);
  const xPct = clampPercent(((clientX - containerRect.left) / width) * 100);
  const yPct = clampPercent(((clientY - containerRect.top) / height) * 100);
  const base: DesignHitContext = {
    xPct,
    yPct,
    region: regionOf(xPct, yPct),
  };
  if (iframe === null) return base;
  try {
    const doc = iframe.contentDocument;
    if (doc === null) return base;
    const frameRect = iframe.getBoundingClientRect();
    const hit = doc.elementFromPoint(
      clientX - frameRect.left,
      clientY - frameRect.top,
    );
    if (hit === null) return base;
    const tag = hit.tagName.toLowerCase();
    const text = compactElementText(hit);
    const selector = compactSelector(hit);
    return { ...base, tag, text, selector };
  } catch {
    // Cross-origin iframe: fall back to region + coordinates without blocking the user.
    return base;
  }
}

/** Formats captured hit-test context into a concise, readable anchor quote for a comment draft. */
export function formatDesignCommentQuote(context: DesignHitContext): string {
  const location = `${context.region} (${String(context.xPct)}%, ${String(context.yPct)}%)`;
  if (context.text !== undefined && context.tag !== undefined) {
    return `${context.tag} "${context.text}" at ${location}`;
  }
  if (context.selector !== undefined) {
    return `${context.selector} at ${location}`;
  }
  return `Design preview at ${location}`;
}

export function useDesignComments({
  comments,
  title,
  version,
  stageRef,
}: {
  comments: DesignCommentTarget | undefined;
  title: string;
  version: number;
  stageRef: RefObject<HTMLDivElement | null>;
}): DesignCommentLayer | undefined {
  const [commenting, setCommenting] = useState(false);
  const [pending, setPending] = useState<PendingDesignComment | null>(null);

  if (comments === undefined) return undefined;

  const onToggleCommenting = () => {
    setCommenting((active) => {
      if (active) setPending(null);
      return !active;
    });
  };

  const onPickPoint = (event: MouseEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (stage === null) return;
    const rect = stage.getBoundingClientRect();
    const iframe = stage.querySelector("iframe");
    const context = hitTestDesignPreview(
      iframe,
      event.clientX,
      event.clientY,
      rect,
    );
    setPending({
      xPct: context.xPct,
      yPct: context.yPct,
      context,
    });
  };

  const onSavePending = (comment: string) => {
    if (pending === null) return;
    comments.onSave({
      id: crypto.randomUUID(),
      document: comments.document,
      title,
      version,
      quote: formatDesignCommentQuote(pending.context),
      occurrence: 0,
      comment,
    });
    setPending(null);
    setCommenting(false);
  };

  const onCancelPending = () => {
    setPending(null);
  };

  return {
    commenting,
    onToggleCommenting,
    pending,
    onPickPoint,
    onSavePending,
    onCancelPending,
  };
}
