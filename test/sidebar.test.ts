import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { InteractiveMode, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Component, visibleWidth } from "@earendil-works/pi-tui";

test("renders Git counts, refreshes external changes and cleans up on shutdown", { timeout: 10000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), "pi-sidebar-ui-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  mkdirSync(cwd);
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
  git("init", "--initial-branch=main");
  writeFileSync(join(cwd, "staged.txt"), "staged");
  git("add", "staged.txt");
  writeFileSync(join(cwd, "untracked.txt"), "untracked");

  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  t.after(() => {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  });
  const { default: makePiBeautiful } = await import("../make-pi-beautiful.ts");
  t.mock.timers.enable({ apis: ["setInterval"] });

  // Use Pi's real layout components without opening a terminal or a live session.
  const originalLabel = Reflect.get(InteractiveMode.prototype, "setHiddenThinkingLabel");
  Reflect.set(InteractiveMode.prototype, "setHiddenThinkingLabel", () => {});
  t.after(() => Reflect.set(InteractiveMode.prototype, "setHiddenThinkingLabel", originalLabel));
  const mode: object = Object.create(InteractiveMode.prototype);
  const terminal = { columns: 120, rows: 45 };
  let nextRender: (() => void) | undefined;
  let renders = 0;
  const waitForRender = () => new Promise<void>(resolve => { nextRender = resolve; });
  const tui = {
    terminal,
    requestRender() { renders++; nextRender?.(); nextRender = undefined; },
  };
  const chat: Component = { render: () => ["Chat"], invalidate() {} };
  Reflect.set(mode, "ui", tui);
  Reflect.set(mode, "fullscreenLayoutRoot", chat);
  Reflect.set(mode, "footer", { render: () => ["Path", "Stats"] });
  type Listener = (event: never, ctx: ExtensionContext) => void;
  const handlers = new Map<string, Listener>();
  const pi = {
    on(name: string, handler: Listener) { handlers.set(name, handler); return () => { handlers.delete(name); }; },
    registerCommand() {}, registerToolRenderer() {}, getSettings: () => ({}),
    getCommands: () => [], getAllTools: () => [], getThinkingLevel: () => "off",
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd, hasUI: true,
    sessionManager: { getBranch: () => [], getLeafId: () => null, getSessionId: () => "test-session" },
    getContextUsage: () => undefined,
    ui: {
      theme: { fg: (_: string, text: string) => text, bold: (text: string) => text },
      setHiddenThinkingLabel() { Reflect.get(InteractiveMode.prototype, "setHiddenThinkingLabel").call(mode); },
      setToolsExpanded() {}, notify() {},
    },
  } as unknown as ExtensionContext;
  makePiBeautiful(pi);
  t.after(() => handlers.get("session_shutdown")?.(undefined as never, ctx));
  handlers.get("session_start")!(undefined as never, ctx);
  const render = () => (Reflect.get(mode, "fullscreenLayoutRoot") as Component).render(terminal.columns);
  assert.match(render().join("\n"), /Loading…/);
  await waitForRender();
  let lines = render();
  assert.match(lines.join("\n"), /Branch\s+main/);
  assert.match(lines.join("\n"), /Worktree\s+repo/);
  assert.match(lines.join("\n"), /Uncommitted\s+2 files/);
  assert.match(lines.join("\n"), /Staged\s+1 file\s/);
  assert.ok(lines.every(line => visibleWidth(line) <= terminal.columns));

  writeFileSync(join(cwd, "external.txt"), "external change");
  const updated = waitForRender();
  t.mock.timers.tick(2000);
  await updated;
  assert.match(render().join("\n"), /Uncommitted\s+3 files/);

  terminal.columns = 80;
  const beforeHidden = renders;
  t.mock.timers.tick(2000);
  assert.equal(renders, beforeHidden);
  assert.doesNotMatch(render().join("\n"), /GIT/);

  terminal.columns = 120;
  rmSync(join(cwd, ".git"), { recursive: true });
  const noRepository = waitForRender();
  t.mock.timers.tick(2000);
  await noRepository;
  lines = render();
  assert.match(lines.join("\n"), /Not a Git repository/);
  assert.doesNotMatch(lines.join("\n"), /Uncommitted/);

  handlers.get("session_shutdown")!(undefined as never, ctx);
  assert.equal(Reflect.get(mode, "fullscreenLayoutRoot"), chat);
  const afterShutdown = renders;
  t.mock.timers.tick(4000);
  assert.equal(renders, afterShutdown);
});
