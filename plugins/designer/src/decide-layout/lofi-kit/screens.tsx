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
import type { LofiNavigation } from "./navigation.types.ts";
import styles from "./screens.module.css";

export type LofiScreenProps = {
  navigation: LofiNavigation;
  children: ReactNode;
};

export function LofiScreen({ navigation, children }: LofiScreenProps) {
  return (
    <div
      className={styles.screen}
      data-slot="lofi-screen"
      data-navigation={navigation}
      aria-hidden="true"
    >
      {navigation === "sidebar" ? <LofiSidebar /> : <LofiTopBar />}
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

export type LofiRecordsScreenProps = { navigation: LofiNavigation };

export function LofiTableScreen({ navigation }: LofiRecordsScreenProps) {
  return (
    <LofiScreen navigation={navigation}>
      <LofiPageHeader />
      <LofiTable />
    </LofiScreen>
  );
}

export function LofiCardsScreen({ navigation }: LofiRecordsScreenProps) {
  return (
    <LofiScreen navigation={navigation}>
      <LofiPageHeader />
      <LofiCardGrid />
    </LofiScreen>
  );
}
