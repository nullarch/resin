// bin/star-prompt.mjs acts on the user's GitHub account, so what is pinned here is consent:
// only Enter or "y" given to the question itself reaches `gh api`, and it is asked at most once.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error -- plain JavaScript, shipped without type declarations
import { askedMarker, offerStar } from "../../bin/star-prompt.mjs";

const STAR = "api --hostname github.com --method PUT user/starred/nullarch/resin";
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(extraEnv: Record<string, string> = {}, gh: (cmd: string) => boolean = () => true) {
  const dir = mkdtempSync(join(tmpdir(), "resin-star-"));
  dirs.push(dir);
  const env = { XDG_CONFIG_HOME: dir, ...extraEnv };
  const calls: string[] = [];
  let printed = "";
  const offer = (answer: string | null, opts: Record<string, unknown> = {}, typedAhead = ""): Promise<string> => {
    const input = new PassThrough();
    const output = new PassThrough();
    output.on("data", (d) => {
      printed += String(d);
      if (answer !== null && String(d).includes("[Y/n]")) input.end(answer);
    });
    if (typedAhead) input.write(typedAhead);
    return offerStar({
      env, input, output, interactive: true,
      runGh: (args: string[]) => { calls.push(args.join(" ")); return gh(args.join(" ")); },
      ...opts,
    });
  };
  return { env, calls, offer, printed: () => printed };
}

describe("star prompt", () => {
  it.each(["\n", "y\n", "Y\n", "yes\n", " y \n"])("%j stars the repository", async (answer) => {
    const t = setup();
    expect(await t.offer(answer)).toBe("starred");
    expect(t.calls).toEqual(["--version", STAR]);
  });

  it.each(["n\n", "N\n", "no\n", "yeah no\n", "ls\n", ""])("%j does not", async (answer) => {
    const t = setup();
    expect(await t.offer(answer)).toBe("declined");
    expect(t.calls).toEqual(["--version"]);
  });

  it("no answer within the time limit does not", async () => {
    const t = setup();
    expect(await t.offer(null, { timeoutMs: 20 })).toBe("declined");
    expect(t.calls).toEqual(["--version"]);
  });

  it("an Enter pressed before the question appeared is not an answer", async () => {
    const t = setup();
    expect(await t.offer(null, { timeoutMs: 20 }, "\n\n")).toBe("declined");
    expect(t.calls).toEqual(["--version"]);
  });

  it("asks once, whatever the answer was", async () => {
    const t = setup();
    await t.offer("n\n");
    expect(existsSync(askedMarker(t.env))).toBe(true);
    expect(await t.offer("y\n")).toBe("skipped");
    expect(t.printed().match(/\[Y\/n\]/g)).toHaveLength(1);
  });

  it("prints the link when gh cannot star it", async () => {
    const t = setup({}, (cmd) => cmd === "--version");
    expect(await t.offer("y\n")).toBe("failed");
    expect(t.printed()).toContain("https://github.com/nullarch/resin");
  });

  it.each(["CI", "AI_AGENT", "CLAUDECODE", "RESIN_NO_STAR_PROMPT"])("is silent with %s set", async (name) => {
    const t = setup({ [name]: "1" });
    expect(await t.offer("y\n")).toBe("skipped");
    expect(t.calls).toEqual([]);
    expect(t.printed()).toBe("");
  });

  it("is silent without a terminal, and keeps the question for later", async () => {
    const t = setup();
    expect(await t.offer("y\n", { interactive: false })).toBe("skipped");
    expect(t.printed()).toBe("");
    expect(existsSync(askedMarker(t.env))).toBe(false);
  });

  it("is silent without gh, and keeps the question for later", async () => {
    const t = setup({}, () => false);
    expect(await t.offer("y\n")).toBe("skipped");
    expect(t.printed()).toBe("");
    expect(existsSync(askedMarker(t.env))).toBe(false);
  });

  it("does not ask when it could not remember having asked", async () => {
    const t = setup();
    const file = join(t.env.XDG_CONFIG_HOME, "not-a-directory");
    writeFileSync(file, "");
    t.env.XDG_CONFIG_HOME = file;
    expect(await t.offer("y\n")).toBe("skipped");
    expect(t.printed()).toBe("");
  });
});
