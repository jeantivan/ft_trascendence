// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteUploadedFile } from "@/lib/uploads/delete-uploaded-file";

describe("deleteUploadedFile", () => {
  let uploadsDir: string;

  beforeEach(async () => {
    uploadsDir = await mkdtemp(path.join(tmpdir(), "uploads-test-"));
  });

  afterEach(async () => {
    await rm(uploadsDir, { recursive: true, force: true });
  });

  it("deletes an existing file", async () => {
    await writeFile(path.join(uploadsDir, "avatar.png"), "img");

    await deleteUploadedFile("avatar.png", uploadsDir);

    await expect(readFile(path.join(uploadsDir, "avatar.png"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not fail if the file no longer exists", async () => {
    await expect(deleteUploadedFile("missing.png", uploadsDir)).resolves.toBeUndefined();
  });

  // Each case builds a path that points at a file outside uploadsDir
  it.each([
    ["a path with ../", (outside: string) => `../${path.basename(outside)}`],
    ["a path with ../ in the middle", (outside: string) => `sub/../../${path.basename(outside)}`],
    ["an absolute path", (outside: string) => outside],
  ])("rejects %s and does not touch the outside file", async (_name, buildPath) => {
    const outside = path.join(path.dirname(uploadsDir), `${path.basename(uploadsDir)}-outside.txt`);
    await writeFile(outside, "keep me");

    try {
      await expect(deleteUploadedFile(buildPath(outside), uploadsDir)).rejects.toThrow();
      expect(await readFile(outside, "utf8")).toBe("keep me");
    } finally {
      await rm(outside, { force: true });
    }
  });

  it("rejects a sibling directory sharing the uploadsDir prefix", async () => {
    // <uploadsDir>-evil is NOT inside <uploadsDir>, even though its name starts the same
    const sibling = `${uploadsDir}-evil`;
    await mkdir(sibling);
    await writeFile(path.join(sibling, "x.png"), "keep me");

    try {
      await expect(deleteUploadedFile(`../${path.basename(sibling)}/x.png`, uploadsDir)).rejects.toThrow();
      expect(await readFile(path.join(sibling, "x.png"), "utf8")).toBe("keep me");
    } finally {
      await rm(sibling, { recursive: true, force: true });
    }
  });

  it("rejects an absolute path even if it points inside uploadsDir and keeps the file", async () => {
    const inside = path.join(uploadsDir, "avatar.png");
    await writeFile(inside, "keep me");

    await expect(deleteUploadedFile(inside, uploadsDir)).rejects.toThrow();

    expect(await readFile(inside, "utf8")).toBe("keep me");
  });

  it.each([["empty", ""], ["'.'", "."]])("rejects the path: %s", async (_name, emptyPath) => {
    await expect(deleteUploadedFile(emptyPath, uploadsDir)).rejects.toThrow();
  });

  it("propagates errors other than ENOENT", async () => {
    // A directory cannot be unlinked: the error must reach the caller
    await mkdir(path.join(uploadsDir, "a-directory"));

    await expect(deleteUploadedFile("a-directory", uploadsDir)).rejects.toThrow();
  });
});
