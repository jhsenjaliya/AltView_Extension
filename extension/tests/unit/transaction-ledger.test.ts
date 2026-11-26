import { beforeEach, describe, expect, it } from "vitest";
import { TransactionLedger, moveNode } from "../../src/content/adapters/transaction-ledger";

const el = (html: string): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.firstElementChild as HTMLElement;
};

describe("TransactionLedger", () => {
  let ledger: TransactionLedger;

  beforeEach(() => {
    document.body.innerHTML = "";
    ledger = new TransactionLedger();
  });

  describe("style ownership", () => {
    it("restores each owned property and the site's original attribute text", () => {
      const node = el(`<div style="color: red;  margin: 4px"></div>`);
      const original = node.getAttribute("style");
      ledger.setStyle(node, "color", "blue", "important");
      ledger.setStyle(node, "width", "100%");
      expect(ledger.restore().status).toBe("complete");
      expect(node.getAttribute("style")).toBe(original);
    });

    it("removes the style attribute it introduced", () => {
      const node = el(`<div></div>`);
      ledger.setStyle(node, "width", "100%", "important");
      ledger.restore();
      expect(node.hasAttribute("style")).toBe(false);
    });

    it("records the original once and follows the latest write", () => {
      const node = el(`<div style="width: 10px"></div>`);
      ledger.setStyle(node, "width", "20px");
      ledger.setStyle(node, "width", "30px");
      expect(ledger.restore().status).toBe("complete");
      expect(node.style.width).toBe("10px");
    });

    it("keeps a value the site wrote after the adapter and reports the conflict", () => {
      const node = el(`<div style="width: 10px"></div>`);
      ledger.setStyle(node, "width", "20px");
      ledger.setStyle(node, "height", "5px");
      node.style.width = "77px";
      const outcome = ledger.restore();
      expect(outcome.status).toBe("ownership-conflict");
      expect(outcome.conflicts).toBe(1);
      expect(node.style.width).toBe("77px");
      expect(node.style.height).toBe("");
    });

    it("keeps properties the site added while the element was managed", () => {
      const node = el(`<div></div>`);
      ledger.setStyle(node, "width", "20px");
      node.style.minHeight = "40px";
      expect(ledger.restore().status).toBe("complete");
      expect(node.style.width).toBe("");
      expect(node.style.minHeight).toBe("40px");
    });

    it("treats a value the site already put back as restored", () => {
      const node = el(`<div style="width: 10px"></div>`);
      ledger.setStyle(node, "width", "20px");
      node.style.width = "10px";
      expect(ledger.restore().status).toBe("complete");
    });

    it("owns a removal and restores the removed property", () => {
      const node = el(`<div style="max-width: 50px"></div>`);
      ledger.removeStyle(node, "max-width");
      expect(node.style.maxWidth).toBe("");
      ledger.restore();
      expect(node.style.maxWidth).toBe("50px");
    });

    it("hides with an owned display value", () => {
      const node = el(`<div></div>`);
      ledger.hide(node);
      expect(node.style.display).toBe("none");
      ledger.restore();
      expect(node.style.display).toBe("");
    });
  });

  describe("attribute ownership", () => {
    it("restores an owned attribute and leaves one the site changed", () => {
      const a = el(`<div></div>`);
      const b = el(`<div data-state="native"></div>`);
      ledger.setAttribute(a, "data-myspace-managed", "true");
      ledger.setAttribute(b, "data-state", "ours");
      b.setAttribute("data-state", "theirs");
      const outcome = ledger.restore();
      expect(a.hasAttribute("data-myspace-managed")).toBe(false);
      expect(b.getAttribute("data-state")).toBe("theirs");
      expect(outcome.status).toBe("ownership-conflict");
    });
  });

  describe("node ownership", () => {
    const page = () => {
      document.body.innerHTML = `<div id="parent"><p id="a"></p><p id="b"></p><p id="c"></p></div><div id="host"></div>`;
      const byId = (id: string) => document.getElementById(id)!;
      return { parent: byId("parent"), a: byId("a"), b: byId("b"), c: byId("c"), host: byId("host") };
    };
    const order = (parent: Element) => Array.from(parent.children).map((child) => child.id);

    it("returns a node to its exact position", () => {
      const { parent, b, host } = page();
      ledger.relocate(b, host);
      expect(ledger.holds(b)).toBe(true);
      expect(ledger.restore().status).toBe("complete");
      expect(order(parent)).toEqual(["a", "b", "c"]);
      expect(ledger.holds(b)).toBe(false);
    });

    it("unwinds nested and adjacent relocations latest first", () => {
      const { parent, a, b, host } = page();
      ledger.relocate(a, host);
      ledger.relocate(b, a);
      expect(ledger.restore().status).toBe("complete");
      expect(order(parent)).toEqual(["a", "b", "c"]);
      expect(host.children).toHaveLength(0);
    });

    it("restores a reorder within the same parent", () => {
      const { parent, a, c } = page();
      ledger.relocate(c, parent, a);
      expect(order(parent)).toEqual(["c", "a", "b"]);
      expect(ledger.restore().status).toBe("complete");
      expect(order(parent)).toEqual(["a", "b", "c"]);
    });

    it("uses the surviving neighbor and reports a conflict when the anchor is gone", () => {
      const { parent, b, c, host } = page();
      ledger.relocate(b, host);
      c.remove();
      parent.insertAdjacentHTML("beforeend", `<p id="d"></p>`);
      const outcome = ledger.restore();
      expect(outcome.status).toBe("ownership-conflict");
      expect(order(parent)).toEqual(["a", "b", "d"]);
    });

    it("leaves a node the site moved elsewhere", () => {
      const { parent, b, host } = page();
      ledger.relocate(b, host);
      document.body.appendChild(b);
      const outcome = ledger.restore();
      expect(outcome.status).toBe("ownership-conflict");
      expect(order(parent)).toEqual(["a", "c"]);
      expect(b.parentElement).toBe(document.body);
    });

    it("does not resurrect a node the site detached", () => {
      const { parent, b, host } = page();
      ledger.relocate(b, host);
      b.remove();
      expect(ledger.restore().status).toBe("complete");
      expect(order(parent)).toEqual(["a", "c"]);
      expect(b.isConnected).toBe(false);
    });

    it("returns a node to its own parent even after the site detached that parent", () => {
      const { parent, b } = page();
      const created = document.createElement("aside");
      document.body.append(created);
      ledger.recordCreatedElement(created);
      ledger.relocate(b, created);
      parent.remove();
      const outcome = ledger.restore();
      expect(outcome).toEqual({ status: "complete", conflicts: 0, failures: 0, retained: [] });
      // The node shares the fate of its native subtree; the detached parent is not reattached.
      expect(order(parent)).toEqual(["a", "b", "c"]);
      expect(parent.isConnected).toBe(false);
      expect(created.isConnected).toBe(false);
    });

    it("keeps a created container whose native content could not be moved home", () => {
      const { parent, b } = page();
      const created = document.createElement("aside");
      const empty = document.createElement("div");
      document.body.append(created, empty);
      ledger.recordCreatedElement(created);
      ledger.recordCreatedElement(empty);
      ledger.relocate(b, created);
      parent.insertBefore = (() => { throw new Error("blocked"); }) as typeof parent.insertBefore;
      const outcome = ledger.restore();
      expect(outcome.status).toBe("operation-failure");
      expect(outcome.retained).toEqual([created]);
      expect(created.contains(b)).toBe(true);
      expect(empty.isConnected).toBe(false);
    });

    it("keeps restoring after one inverse operation throws", () => {
      const { parent, a, b, host } = page();
      const node = el(`<div></div>`);
      ledger.setStyle(node, "width", "1px");
      ledger.relocate(a, host);
      ledger.relocate(b, host);
      const insertBefore = parent.insertBefore.bind(parent);
      let thrown = false;
      parent.insertBefore = ((child: Node, before: Node | null) => {
        if (!thrown) {
          thrown = true;
          throw new Error("blocked");
        }
        return insertBefore(child, before);
      }) as typeof parent.insertBefore;
      const outcome = ledger.restore();
      expect(outcome.status).toBe("operation-failure");
      expect(outcome.failures).toBe(1);
      expect(parent.contains(a)).toBe(true);
      expect(node.style.width).toBe("");
    });

    it("is idempotent", () => {
      const { b, host } = page();
      ledger.relocate(b, host);
      ledger.restore();
      expect(ledger.isActive()).toBe(false);
      expect(ledger.restore()).toEqual({ status: "complete", conflicts: 0, failures: 0, retained: [] });
    });
  });

  describe("interaction state across moves", () => {
    it("keeps focus and the text selection in a moved field", () => {
      document.body.innerHTML = `<div id="from"><div id="unit"><textarea id="field">follow up</textarea></div></div><div id="to"></div>`;
      const field = document.getElementById("field") as HTMLTextAreaElement;
      field.focus();
      field.setSelectionRange(2, 5);
      ledger.relocate(document.getElementById("unit")!, document.getElementById("to")!);
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd]).toEqual([2, 5]);
      ledger.restore();
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe("follow up");
      expect([field.selectionStart, field.selectionEnd]).toEqual([2, 5]);
    });

    it("does not take focus for a subtree that did not have it", () => {
      document.body.innerHTML = `<input id="search"><div id="unit"><input id="inner"></div><div id="to"></div>`;
      const search = document.getElementById("search")!;
      search.focus();
      moveNode(document.getElementById("unit")!, document.getElementById("to")!, null);
      expect(document.activeElement).toBe(search);
    });

    it("prefers the browser's state-preserving move when it exists", () => {
      document.body.innerHTML = `<div id="unit"></div><div id="to"></div>`;
      const to = document.getElementById("to")! as HTMLElement & { moveBefore?: unknown };
      const calls: unknown[][] = [];
      to.moveBefore = (node: Node, before: Node | null) => { calls.push([node, before]); to.insertBefore(node, before); };
      const unit = document.getElementById("unit")!;
      moveNode(unit, to, null);
      expect(calls).toEqual([[unit, null]]);
      expect(unit.parentElement).toBe(to);
    });
  });

  it("refuses to move a protected node or anything that contains it, until the next restore", () => {
    document.body.innerHTML = '<div id="outer"><div id="wrap"><div id="root"><p id="inner">AI</p></div></div><div id="sib"></div></div><div id="rail"></div>';
    const ledger = new TransactionLedger();
    const [outer, wrap, root, inner, sib, rail] = ["outer", "wrap", "root", "inner", "sib", "rail"].map((id) => document.getElementById(id)!);
    ledger.protect(root);
    expect(ledger.relocate(root, rail)).toBe(false);
    expect(ledger.relocate(wrap, rail)).toBe(false);
    expect(ledger.relocate(outer, rail)).toBe(false);
    expect(root.parentElement).toBe(wrap);
    expect(wrap.parentElement).toBe(outer);
    // Descendants and siblings may still move: they do not change the root's ancestors.
    expect(ledger.relocate(sib, rail)).toBe(true);
    expect(ledger.relocate(inner, rail)).toBe(true);
    expect(ledger.restore().status).toBe("complete");
    expect(inner.parentElement).toBe(root);
    expect(ledger.relocate(wrap, rail)).toBe(true);
    ledger.restore();
  });
});
