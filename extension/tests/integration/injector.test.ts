import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PanelInjector } from "../../src/content/injector";
import type {
  CardStyle,
  PageStyleProfile,
  PanelPlacement,
  PlacementDecision,
  WhitespaceCandidate,
} from "../../src/shared/types";

function panelDecision(): PlacementDecision {
  return {
    mode: "panel",
    selectedCandidateId: "right-1",
    panelX: 1080,
    panelY: 36,
    panelWidth: 320,
    panelHeight: 640,
    reasonCode: "SUCCESS",
  };
}

describe("PanelInjector", () => {
  beforeEach(() => {
    Object.defineProperty(window, "scrollX", {
      configurable: true,
      writable: true,
      value: 0,
    });
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 0,
    });
  });

  it("injects a host div with absolute geometry and expected markup", () => {
    const injector = new PanelInjector();
    const decision = panelDecision();

    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 200,
    });

    const placements: PanelPlacement[] = [
      {
        id: "primary",
        mode: "panel",
        panelX: 1080,
        panelY: 236,
        panelWidth: 320,
        panelHeight: 640,
      },
    ];

    injector.render(decision, { placements });

    const host = document.getElementById("myspace-assist-host") as HTMLDivElement | null;

    expect(host).toBeTruthy();
    expect(host?.style.position).toBe("absolute");
    expect(host?.style.left).toBe("1080px");
    expect(host?.style.top).toBe("236px");
    expect(host?.style.width).toBe("320px");
    expect(host?.style.height).toBe("640px");

    const rootMarkup = host?.shadowRoot?.textContent ?? "";
    expect(rootMarkup).toContain("MySpace Assistant");

    injector.destroy();
  });

  it("renders multiple assist panels when multiple placements are provided", () => {
    const injector = new PanelInjector();

    const placements: PanelPlacement[] = [
      {
        id: "primary",
        mode: "panel",
        panelX: 1080,
        panelY: 100,
        panelWidth: 320,
        panelHeight: 360,
      },
      {
        id: "panel-2",
        mode: "panel",
        panelX: 20,
        panelY: 840,
        panelWidth: 300,
        panelHeight: 320,
      },
    ];

    injector.render(panelDecision(), { placements });

    const primary = document.getElementById("myspace-assist-host") as HTMLDivElement | null;
    const secondary = document.getElementById(
      "myspace-assist-host-panel-2",
    ) as HTMLDivElement | null;

    expect(primary).toBeTruthy();
    expect(secondary).toBeTruthy();
    expect(secondary?.style.left).toBe("20px");
    expect(secondary?.style.top).toBe("840px");

    injector.destroy();
  });

  it("renders debug overlays for all whitespace candidates when enabled", () => {
    const injector = new PanelInjector();
    const candidates: WhitespaceCandidate[] = [
      {
        id: "a",
        x: 900,
        y: 20,
        width: 240,
        height: 200,
        area: 48000,
        edgeAffinity: "right",
        overlapRiskScore: 0.1,
        stabilityScore: 0.7,
        finalScore: 0.8,
      },
      {
        id: "b",
        x: 920,
        y: 260,
        width: 260,
        height: 280,
        area: 72800,
        edgeAffinity: "right",
        overlapRiskScore: 0.12,
        stabilityScore: 0.7,
        finalScore: 0.81,
      },
    ];

    injector.render(panelDecision(), {
      showAllWhitespace: true,
      candidates,
    });

    const debugHost = document.getElementById(
      "myspace-assist-debug-host",
    ) as HTMLDivElement | null;
    expect(debugHost).toBeTruthy();
    expect(debugHost?.style.display).toBe("block");

    const debugMarkup = debugHost?.shadowRoot?.innerHTML ?? "";
    expect(debugMarkup).toContain("debug-candidate");
    expect(debugMarkup).toContain("240x200");
    expect(debugMarkup).toContain("260x280");

    injector.destroy();
  });

  it("hides host when decision is hidden", () => {
    const injector = new PanelInjector();

    injector.render(panelDecision());
    injector.render({
      mode: "hidden",
      selectedCandidateId: null,
      panelX: null,
      panelY: null,
      panelWidth: null,
      panelHeight: null,
      reasonCode: "NO_SPACE",
    });

    const host = document.getElementById("myspace-assist-host") as HTMLDivElement | null;
    expect(host).toBeNull();

    injector.destroy();
  });

  it("matches panel background to sampled page color when matched theme is selected", () => {
    const injector = new PanelInjector();
    const sampledSurface = document.createElement("div");
    sampledSurface.style.backgroundColor = "rgb(12, 34, 56)";
    document.body.appendChild(sampledSurface);

    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [sampledSurface],
    });

    const placements: PanelPlacement[] = [
      {
        id: "primary",
        mode: "panel",
        panelX: 100,
        panelY: 100,
        panelWidth: 280,
        panelHeight: 220,
      },
    ];

    injector.render(panelDecision(), {
      placements,
      theme: "matched",
    });

    const host = document.getElementById("myspace-assist-host") as HTMLDivElement | null;
    expect(host).toBeTruthy();
    expect(host?.style.getPropertyValue("--myspace-panel-bg")).toContain("12");
    expect(host?.style.getPropertyValue("--myspace-panel-bg")).toContain("34");
    expect(host?.style.getPropertyValue("--myspace-panel-bg")).toContain("56");

    injector.destroy();
  });

  it("reuses existing shadow DOM nodes across rerenders for same mode", () => {
    const injector = new PanelInjector();
    const firstPlacement: PanelPlacement[] = [
      {
        id: "primary",
        mode: "panel",
        panelX: 1000,
        panelY: 80,
        panelWidth: 280,
        panelHeight: 300,
      },
    ];

    injector.render(panelDecision(), { placements: firstPlacement });
    const host = document.getElementById("myspace-assist-host") as HTMLDivElement | null;
    expect(host?.shadowRoot).toBeTruthy();
    const firstRootNode = host?.shadowRoot?.querySelector(".myspace-assist-root");
    const firstTitleNode = host?.shadowRoot?.querySelector(".title");

    const secondPlacement: PanelPlacement[] = [
      {
        id: "primary",
        mode: "panel",
        panelX: 1010,
        panelY: 120,
        panelWidth: 300,
        panelHeight: 320,
      },
    ];
    injector.render(panelDecision(), { placements: secondPlacement });

    const secondRootNode = host?.shadowRoot?.querySelector(".myspace-assist-root");
    const secondTitleNode = host?.shadowRoot?.querySelector(".title");

    expect(secondRootNode).toBe(firstRootNode);
    expect(secondTitleNode).toBe(firstTitleNode);

    injector.destroy();
  });
  it("always discloses external cards and omits disclosure for local cards", () => {
    const injector = new PanelInjector();
    const placement: PanelPlacement[] = [
      {
        id: "primary",
        mode: "panel",
        panelX: 1000,
        panelY: 80,
        panelWidth: 300,
        panelHeight: 320,
      },
    ];

    injector.render(panelDecision(), {
      placements: placement,
      content: {
        id: "remote-card",
        type: "remote",
        source: "remote",
        title: "Remote title",
        body: "Remote body",
        sourceLabel: "Required provider",
        generatedAt: new Date().toISOString(),
      },
    });
    const host = document.getElementById("myspace-assist-host") as HTMLDivElement;
    const source = host.shadowRoot?.querySelector<HTMLElement>(".source");
    expect(source?.textContent).toContain("Required provider");
    expect(source?.style.display).toBe("block");

    injector.render(panelDecision(), {
      placements: placement,
      content: {
        id: "local-card",
        type: "calendar",
        source: "local",
        title: "Local title",
        body: "Local body",
        generatedAt: new Date().toISOString(),
      },
    });
    expect(source?.textContent).toBe("");
    expect(source?.style.display).toBe("none");
    injector.destroy();
  });


  describe("page style adoption", () => {
    const placements: PanelPlacement[] = [
      { id: "primary", mode: "panel", panelX: 800, panelY: 84, panelWidth: 360, panelHeight: 200 },
    ];
    const feedCard: CardStyle = {
      radius: 12,
      borderWidth: 1,
      borderStyle: "solid",
      borderColor: "rgb(226, 232, 240)",
      boxShadow: "rgba(0, 0, 0, 0.05) 0px 1px 3px 0px",
      background: "rgb(255, 255, 255)",
      surface: "rgb(241, 245, 249)",
      paddingX: 16,
      paddingY: 16,
      count: 8,
    };
    const typography: PageStyleProfile["typography"] = {
      fontFamily: "Inter, sans-serif",
      fontSize: 15,
      color: "rgb(15, 23, 42)",
      textAlign: "start",
    };

    function renderOnSurface(surfaceColor: string, pageStyle: PageStyleProfile): HTMLDivElement {
      const surface = document.createElement("div");
      surface.style.backgroundColor = surfaceColor;
      document.body.appendChild(surface);
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true,
        value: () => [surface],
      });
      const injector = new PanelInjector();
      injector.render(panelDecision(), { placements, theme: "matched", pageStyle });
      return document.getElementById("myspace-assist-host") as HTMLDivElement;
    }

    function tokens(host: HTMLDivElement): Record<string, string> {
      const read = (name: string) => host.style.getPropertyValue(`--myspace-panel-${name}`);
      return {
        bg: read("bg"),
        radius: read("radius"),
        borderWidth: read("border-width"),
        border: read("border"),
        shadow: read("shadow"),
        padding: read("padding"),
        font: read("font"),
        fontSize: read("font-size"),
        titleAlign: read("title-align"),
        bodyAlign: read("body-align"),
        title: read("title"),
      };
    }

    afterEach(() => {
      delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
      document.getElementById("myspace-assist-host")?.remove();
      document.body.innerHTML = "";
    });

    it("renders as a sibling card when it sits on the cards' own surface", () => {
      const host = renderOnSurface("rgb(241, 245, 249)", {
        card: feedCard,
        cardConfidence: 1,
        typography,
        typographyConfidence: 1,
      });

      expect(tokens(host)).toEqual({
        bg: "rgb(255, 255, 255)",
        radius: "12px",
        borderWidth: "1px",
        border: "rgb(226, 232, 240)",
        shadow: "rgba(0, 0, 0, 0.05) 0px 1px 3px 0px",
        padding: "16px 16px",
        font: "Inter, sans-serif",
        fontSize: "15px",
        titleAlign: "start",
        bodyAlign: "start",
        title: "rgb(15, 23, 42)",
      });
    });

    it("keeps the sampled background on a different surface but copies the card shape", () => {
      const host = renderOnSurface("rgb(250, 250, 250)", {
        card: feedCard,
        cardConfidence: 1,
        typography: null,
        typographyConfidence: 0,
      });
      const applied = tokens(host);

      expect(applied.bg).toContain("250");
      expect(applied.radius).toBe("12px");
      expect(applied.border).toBe("rgb(226, 232, 240)");
      expect(applied.titleAlign).toBe("center");
      expect(applied.bodyAlign).toBe("start");
    });

    it("outlines the box in the fill color of flat, borderless page blocks", () => {
      const host = renderOnSurface("rgb(242, 246, 250)", {
        card: {
          ...feedCard,
          radius: 0,
          borderWidth: 0,
          borderStyle: "none",
          boxShadow: "none",
          background: "rgb(226, 232, 240)",
          surface: "rgb(255, 255, 255)",
        },
        cardConfidence: 0.7,
        typography: null,
        typographyConfidence: 0,
      });
      const applied = tokens(host);

      expect(applied.radius).toBe("0px");
      expect(applied.border).toBe("rgb(226, 232, 240)");
      expect(applied.shadow).toBe("none");
    });

    it("ignores a card style it is not confident about", () => {
      const host = renderOnSurface("rgb(241, 245, 249)", {
        card: feedCard,
        cardConfidence: 0.3,
        typography: null,
        typographyConfidence: 0,
      });

      expect(tokens(host).radius).toBe("10px");
      expect(tokens(host).bg).toContain("241");
    });
  });
});
