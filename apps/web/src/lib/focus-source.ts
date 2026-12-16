/**
 * Marks the document with how focus last moved: `data-focus-source="keyboard"` once Tab moves it,
 * `"pointer"` once the pointer presses. A text field matches `:focus-visible` however it was
 * focused, and a menu hands focus back to its trigger as it closes, so styles.css draws focus
 * rings only while the keyboard is moving focus.
 */
export function trackFocusSource(root: HTMLElement = document.documentElement) {
  const mark = (source: "keyboard" | "pointer") => {
    if (root.dataset.focusSource !== source) root.dataset.focusSource = source;
  };
  window.addEventListener(
    "keydown",
    (event: KeyboardEvent) => {
      if (event.key === "Tab") mark("keyboard");
    },
    true,
  );
  window.addEventListener("pointerdown", () => mark("pointer"), true);
}
