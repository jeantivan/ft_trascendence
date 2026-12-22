import { describe, expect, it, vi } from "vitest";
import { metadata as layout } from "@/app/layout";
import { metadata as login } from "@/app/login/page";
import { metadata as privacy } from "@/app/(public)/privacy/page";
import { metadata as terms } from "@/app/(public)/terms/page";
import { metadata as register } from "@/app/register/page";

// SSR module (#445): the title and description that a search engine shows of the four public
// pages. This checks the texts; Next.js writes them in the HTML it sends (Ctrl+U shows it)
vi.mock("next/font/google", () => ({ Hanken_Grotesk: () => ({}), Space_Grotesk: () => ({}) }));
vi.mock("@/lib/auth/actions", () => ({}));

const pages = { login, register, privacy, terms };

describe("Metadata of the public pages", () => {
  it.each([
    ["login", "Iniciar sesión"],
    ["register", "Crear cuenta"],
    ["privacy", "Política de Privacidad"],
    ["terms", "Términos de Servicio"],
  ] as const)("/%s has the title %s", (page, title) => {
    expect(pages[page].title).toBe(title);
  });

  it("no two pages share a description, nor use the general one", () => {
    const descriptions = [layout, ...Object.values(pages)].map((metadata) => metadata.description);

    expect(descriptions).not.toContain(undefined);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  it("the layout adds the app's name to each title, and keeps it alone everywhere else", () => {
    expect(layout.title).toEqual({ default: "StrideSync", template: "%s · StrideSync" });
  });
});
