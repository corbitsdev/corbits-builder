/**
 * An app that runs on a device's screen rather than in a browser, drawn from the hub's WebSocket
 * that carries that screen, with the person's clicks and keys sent back to it.
 */
import { useEffect, useRef, useState } from "react";
import styles from "./screen-stream.module.css";

export function ScreenStream({ path, label }: { path: string; label: string }) {
  const screen = useRef<HTMLDivElement>(null);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const target = screen.current;
    if (!target) return;
    let disconnect: (() => void) | undefined;
    let closed = false;
    // noVNC reads window as it loads, so it loads only once a screen is drawn.
    async function connect(into: HTMLDivElement) {
      const { default: RFB } = await import("@novnc/novnc/core/rfb.js");
      if (closed) return;
      const url = new URL(path, window.location.href);
      url.protocol = url.protocol.replace("http", "ws");
      const rfb = new RFB(into, url.href);
      rfb.scaleViewport = true;
      rfb.addEventListener("connect", () => setConnected(true));
      rfb.addEventListener("disconnect", () => setConnected(false));
      disconnect = () => rfb.disconnect();
    }
    void connect(target);
    return () => {
      closed = true;
      disconnect?.();
    };
  }, [path]);
  return (
    <div
      ref={screen}
      className={styles.screen}
      role="application"
      aria-label={label}
      data-slot="screen-stream"
      data-connected={connected ? "" : undefined}
    />
  );
}
