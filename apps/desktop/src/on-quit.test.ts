import { expect, test } from "bun:test";
import { cmdQ } from "./on-quit.ts";

test("Cmd+Q asks once, then keeps Builder in the menu bar or quits it", () => {
  // Until the person has chosen: asks over an open window, and quits when there is none.
  expect(cmdQ("ask", 1)).toBe("ask");
  expect(cmdQ("ask", 0)).toBe("quit");
  // Kept running, it never quits: Quit Builder is the item for that.
  expect(cmdQ("keep", 2)).toBe("close");
  expect(cmdQ("keep", 0)).toBe("close");
  expect(cmdQ("quit", 1)).toBe("quit");
  expect(cmdQ("quit", 0)).toBe("quit");
});
