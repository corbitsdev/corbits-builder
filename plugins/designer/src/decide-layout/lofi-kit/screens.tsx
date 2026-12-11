/**
 * Lo-fi wireframe kit — Screens (Figma 246:226).
 * Composes Navigation (`LofiSidebar` / `LofiTopBar`) and Blocks (`LofiPageHeader`, `LofiList`,
 * `LofiTable`, `LofiCardGrid`, etc.) into ready-to-use wireframe screens.
 */
import type { ReactNode } from "react";
import {
  LofiCardGrid,
  LofiList,
  LofiPageHeader,
  LofiTable,
} from "./blocks.tsx";
import { LofiSidebar, LofiTopBar } from "./navigation.tsx";
import styles from "./screens.module.css";

export type LofiScreenProps = {
  navigation: "sidebar" | "top-bar";
  sections?: number | undefined;
  currentIndex?: number | undefined;
  children: ReactNode;
};

export function LofiScreen({
  navigation,
  sections = 4,
  currentIndex = 0,
  children,
}: LofiScreenProps) {
  return (
    <div
      className={styles.screen}
      data-slot="lofi-screen"
      data-navigation={navigation}
      aria-hidden="true"
    >
      {navigation === "sidebar" ? (
        <LofiSidebar sections={sections} currentIndex={currentIndex} />
      ) : (
        <LofiTopBar sections={sections} currentIndex={currentIndex} />
      )}
      <div className={styles.content}>{children}</div>
    </div>
  );
}

export function LofiSidebarListScreen() {
  return (
    <LofiScreen navigation="sidebar">
      <LofiPageHeader />
      <LofiList rows={4} />
    </LofiScreen>
  );
}

export function LofiTopBarListScreen() {
  return (
    <LofiScreen navigation="top-bar">
      <LofiPageHeader />
      <LofiList rows={3} />
    </LofiScreen>
  );
}

export function LofiSidebarTableScreen() {
  return (
    <LofiScreen navigation="sidebar">
      <LofiPageHeader />
      <LofiTable rows={6} />
    </LofiScreen>
  );
}

export function LofiSidebarCardsScreen() {
  return (
    <LofiScreen navigation="sidebar">
      <LofiPageHeader />
      <LofiCardGrid count={6} />
    </LofiScreen>
  );
}
