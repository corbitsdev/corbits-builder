import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { handleModalKeyDown, RoomFrame } from "./room-frame.tsx";

describe("RoomFrame modal dismissal", () => {
  test("renders a focusable dialog, host-level close button, and inert background while modal is active", () => {
    const html = renderToStaticMarkup(
      <RoomFrame
        sidebar={<nav>Sidebar</nav>}
        modal={<div>Connect your server</div>}
        modalTitle="Connect your server"
        onDismissModal={() => {}}
      >
        <main>Conversation</main>
      </RoomFrame>,
    );

    expect(html).toContain('data-slot="room-modal"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-label="Connect your server"');
    expect(html).toContain('data-slot="room-modal-close"');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain("inert");
  });

  test("uses the configured fallback label when modalTitle is omitted", () => {
    const html = renderToStaticMarkup(
      <RoomFrame
        sidebar={<nav>Sidebar</nav>}
        modal={<div>Details</div>}
        onDismissModal={() => {}}
      >
        <main>Conversation</main>
      </RoomFrame>,
    );

    expect(html).toContain('aria-label="Dialog"');
  });

  test("removes modal and inert attributes once dismissed", () => {
    const html = renderToStaticMarkup(
      <RoomFrame sidebar={<nav>Sidebar</nav>}>
        <main>Conversation</main>
      </RoomFrame>,
    );

    expect(html).not.toContain('data-slot="room-modal"');
    expect(html).not.toContain('data-slot="room-modal-close"');
    expect(html).not.toContain("inert");
  });

  test("Escape on the dialog dismisses the modal and stops propagation before document listeners", () => {
    let dismissed = 0;
    let documentFired = 0;
    let defaultPrevented = false;
    let propagationStopped = false;

    const event = {
      key: "Escape",
      get defaultPrevented() {
        return defaultPrevented;
      },
      preventDefault() {
        defaultPrevented = true;
      },
      stopPropagation() {
        propagationStopped = true;
      },
    };

    handleModalKeyDown(event, () => {
      dismissed += 1;
    });

    // Simulate a document-level keydown listener underneath the dialog.
    if (!propagationStopped && !event.defaultPrevented) {
      documentFired += 1;
    }

    expect(dismissed).toBe(1);
    expect(defaultPrevented).toBe(true);
    expect(propagationStopped).toBe(true);
    expect(documentFired).toBe(0);
  });

  test("Escape prevented by an inner child keeps the modal open", () => {
    let dismissed = 0;
    let propagationStopped = false;

    handleModalKeyDown(
      {
        key: "Escape",
        defaultPrevented: true,
        preventDefault() {},
        stopPropagation() {
          propagationStopped = true;
        },
      },
      () => {
        dismissed += 1;
      },
    );

    expect(dismissed).toBe(0);
    expect(propagationStopped).toBe(false);
  });
});
