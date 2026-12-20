import { describe, expect, it } from "vitest";
import {
  createAgenticLayout,
  flipMode,
  setConversationSizes,
  setLavagnaSizes,
  openSessionsOverlay,
  closeSessionsOverlay,
  serializeAgenticLayout,
  parseAgenticLayout,
  type AgenticLayoutState,
} from "../fe/src/agentic-layout.js";

/**
 * End-user contract of the agentic page layout machine (L0 — logic level):
 *  - the page opens in conversation mode: sessions list left, chat dominant right
 *  - the flip to lavagna mode inverts the geometry: canvas dominant center,
 *    chat compressed right, sessions fully hidden (FAB reopen — AE-D4)
 *  - each mode remembers its own split: resizing one never disturbs the other
 *  - flipping back restores the conversation proportions as the user left them
 *  - the sessions overlay (FAB) never changes the mode and never resizes panes
 *  - layout survives reload roundtrip; corrupt storage falls back to defaults
 */

describe("createAgenticLayout — first open", () => {
  it("starts in conversation mode with sessions+chat proportions summing 100", () => {
    const s = createAgenticLayout();
    expect(s.mode).toBe("conversation");
    expect(s.conversationSizes).toHaveLength(2);
    expect(s.conversationSizes[0]! + s.conversationSizes[1]!).toBeCloseTo(100);
    expect(s.conversationSizes[0]!).toBeLessThan(s.conversationSizes[1]!); // sessions narrower than chat
  });

  it("lavagna defaults have the canvas dominant over the compressed chat", () => {
    const s = createAgenticLayout();
    expect(s.lavagnaSizes).toHaveLength(2);
    expect(s.lavagnaSizes[0]! + s.lavagnaSizes[1]!).toBeCloseTo(100);
    expect(s.lavagnaSizes[0]!).toBeGreaterThan(s.lavagnaSizes[1]!); // canvas wider than chat
  });

  it("sessions overlay starts closed", () => {
    expect(createAgenticLayout().sessionsOverlayOpen).toBe(false);
  });
});

describe("flipMode — the layout inverts", () => {
  it("conversation → lavagna → conversation roundtrip preserves mode-specific sizes", () => {
    let s = createAgenticLayout();
    s = setConversationSizes(s, [33, 67]);
    s = flipMode(s);
    expect(s.mode).toBe("lavagna");
    s = flipMode(s);
    expect(s.mode).toBe("conversation");
    expect(s.conversationSizes[0]).toBeCloseTo(33); // as the user left them — not reset
    expect(s.conversationSizes[1]).toBeCloseTo(67);
  });

  it("flipping never mutates the other mode's memory", () => {
    let s = createAgenticLayout();
    s = setLavagnaSizes(s, [61, 39]);
    s = flipMode(s); // enter lavagna
    const convBefore = [...s.conversationSizes];
    s = flipMode(s); // back to conversation
    expect(s.conversationSizes).toEqual(convBefore);
    expect(s.lavagnaSizes[0]).toBeCloseTo(61);
  });
});

describe("per-mode resize isolation", () => {
  it("resizing conversation sizes never touches lavagna sizes", () => {
    let s = createAgenticLayout();
    const lavBefore = [...s.lavagnaSizes];
    s = setConversationSizes(s, [40, 60]);
    expect(s.lavagnaSizes).toEqual(lavBefore);
  });

  it("resizing lavagna sizes never touches conversation sizes", () => {
    let s = createAgenticLayout();
    const convBefore = [...s.conversationSizes];
    s = setLavagnaSizes(s, [55, 45]);
    expect(s.conversationSizes).toEqual(convBefore);
  });

  it("sizes are validated to sum 100 — invalid input is rejected", () => {
    const s = createAgenticLayout();
    expect(() => setConversationSizes(s, [50, 40])).toThrow();
    expect(() => setLavagnaSizes(s, [0, 100])).toThrow(); // zero-width chat is not a valid user state
  });
});

describe("sessions overlay — the FAB in lavagna mode (AE-D4)", () => {
  it("opens and closes without ever changing the mode", () => {
    let s = createAgenticLayout();
    s = flipMode(s); // lavagna
    s = openSessionsOverlay(s);
    expect(s.sessionsOverlayOpen).toBe(true);
    expect(s.mode).toBe("lavagna");
    s = closeSessionsOverlay(s);
    expect(s.sessionsOverlayOpen).toBe(false);
    expect(s.mode).toBe("lavagna");
  });

  it("overlay never resizes any pane", () => {
    let s = createAgenticLayout();
    const lavBefore = [...s.lavagnaSizes];
    const convBefore = [...s.conversationSizes];
    s = openSessionsOverlay(s);
    expect(s.lavagnaSizes).toEqual(lavBefore);
    expect(s.conversationSizes).toEqual(convBefore);
  });

  it("flipping mode always closes the overlay — no stale floating state across the flip", () => {
    let s = createAgenticLayout();
    s = flipMode(s);
    s = openSessionsOverlay(s);
    s = flipMode(s); // back to conversation — sessions panel is inline again
    expect(s.sessionsOverlayOpen).toBe(false);
  });
});

describe("persistence roundtrip", () => {
  it("serialize → parse restores the full state", () => {
    let s = createAgenticLayout();
    s = setConversationSizes(s, [31, 69]);
    s = setLavagnaSizes(s, [64, 36]);
    s = flipMode(s);
    const parsed = parseAgenticLayout(serializeAgenticLayout(s));
    expect(parsed).not.toBeNull();
    expect(parsed!.mode).toBe("lavagna");
    expect(parsed!.conversationSizes[0]).toBeCloseTo(31);
    expect(parsed!.lavagnaSizes[0]).toBeCloseTo(64);
  });

  it("corrupt storage parses to null — the caller falls back to defaults", () => {
    expect(parseAgenticLayout("{broken")).toBeNull();
    expect(parseAgenticLayout("42")).toBeNull();
    expect(parseAgenticLayout('{"mode":"spaceship"}')).toBeNull();
  });

  it("invalid sizes in storage parse to null — stale or hostile values never apply", () => {
    expect(parseAgenticLayout('{"mode":"conversation","conversation_sizes":[50,40],"lavagna_sizes":[70,30],"sessions_overlay_open":false}')).toBeNull();
  });

  it("the persisted shape is snake_case contract-shaped", () => {
    const json = serializeAgenticLayout(createAgenticLayout());
    expect(json).toContain('"conversation_sizes"');
    expect(json).toContain('"lavagna_sizes"');
    expect(json).toContain('"sessions_overlay_open"');
    expect(json).not.toContain("conversationSizes");
  });
});
