import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { render, screen } from "@testing-library/react";
import postcss from "postcss";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { Button } from "@/components/ui/Button";

const globalsPath = join(process.cwd(), "src/app/globals.css");
const tailwindDir = join(process.cwd(), "node_modules/tailwindcss");

async function compileGlobalsCss(): Promise<string> {
  const source = readFileSync(globalsPath, "utf8");
  const compiled = await compile(source, {
    base: dirname(globalsPath),
    loadStylesheet: async (id, base) => {
      if (id === "tailwindcss") {
        const path = join(tailwindDir, "index.css");
        return { path, base: tailwindDir, content: readFileSync(path, "utf8") };
      }
      if (id.startsWith("./")) {
        const path = join(base, id);
        return { path, base: dirname(path), content: readFileSync(path, "utf8") };
      }
      throw new Error(`Unexpected stylesheet import: ${id}`);
    },
  });
  return compiled.build(["cursor-pointer", "disabled:cursor-not-allowed"]);
}

function getBaseLayerCursorPointerSelectors(css: string): string[] {
  const root = postcss.parse(css);
  const selectors: string[] = [];

  root.walkAtRules("layer", (atRule) => {
    if (atRule.params !== "base") return;
    atRule.walkRules((rule) => {
      const setsPointer = rule.nodes.some(
        (node) => node.type === "decl" && node.prop === "cursor" && node.value === "pointer",
      );
      if (setsPointer) {
        selectors.push(rule.selector);
      }
    });
  });

  return selectors;
}

describe("globals.css button cursor (#376)", () => {
  it("compiles a @layer base cursor: pointer rule matching active buttons and [role='button'], not disabled ones", async () => {
    const css = await compileGlobalsCss();
    const selectors = getBaseLayerCursorPointerSelectors(css);

    expect(selectors.length).toBeGreaterThan(0);

    render(
      <>
        <Button>Solicitar Plaza</Button>
        <Button disabled>Disabled Button</Button>
        <button type="button">Raw Button</button>
        <button type="button" disabled>
          Raw Disabled
        </button>
        <span role="button">Role Button</span>
      </>,
    );

    const matchesCursorRule = (el: Element) => selectors.some((selector) => el.matches(selector));

    expect(matchesCursorRule(screen.getByRole("button", { name: "Solicitar Plaza" }))).toBe(true);
    expect(matchesCursorRule(screen.getByRole("button", { name: "Raw Button" }))).toBe(true);
    expect(matchesCursorRule(screen.getByRole("button", { name: "Role Button" }))).toBe(true);
    expect(matchesCursorRule(screen.getByRole("button", { name: "Disabled Button" }))).toBe(false);
    expect(matchesCursorRule(screen.getByRole("button", { name: "Raw Disabled" }))).toBe(false);
  });
});
