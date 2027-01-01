import { getAgentDir, InteractiveMode, UserMessageComponent, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { HStack, Text, TuiMainScreen, compositeTuiLine, isViewportTUI, replaceControlCharacters, truncateToWidth, visibleWidth, type Component, type Editor, type TUI } from "@earendil-works/pi-tui";
import { readFileSync, renameSync, writeFileSync, lstatSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readGitStatus, type GitStatus } from "./git-status.ts";

const preference = join(getAgentDir(), "make-pi-beautiful.json");

function readPreferences() {
  const stat = lstatSync(preference, { throwIfNoEntry: false });
  if (!stat) return { enabled: true, sidebar: true };
  if (!stat.isFile()) throw new Error("Expected a regular preference file");
  const { enabled, sidebar = true } = JSON.parse(readFileSync(preference, "utf8"));
  if (typeof enabled !== "boolean" || typeof sidebar !== "boolean") throw new Error("Expected boolean preferences");
  return { enabled, sidebar };
}

// Pi has no alignment setting. Keep its Markdown renderer and terminal markers intact.
function alignUsers(enabled: () => boolean) {
  const proto = UserMessageComponent.prototype;
  const original = proto.render;
  const sizes = new WeakMap<UserMessageComponent, number>();
  const cache = new WeakMap<readonly string[], { offset: number; lines: string[] }>();

  function render(this: UserMessageComponent, width: number) {
    if (!enabled() || width < 32) return original.call(this, width);
    let preferred = sizes.get(this);
    if (preferred === undefined) {
      // The raw text is a sizing hint only. Fall back to the maximum width on newer Pi versions.
      const source = Reflect.get(this, "text");
      preferred = typeof source === "string"
        ? source.split("\n").reduce((n, line) => Math.max(n, visibleWidth(line) + 2), 8)
        : Infinity;
      sizes.set(this, preferred);
    }
    const size = Math.min(preferred, Math.floor(width * 0.78));
    const offset = width - size;
    const rows = original.call(this, size);
    const prior = cache.get(rows);
    if (prior?.offset === offset) return prior.lines;
    const pad = " ".repeat(offset);
    // OSC 133 prompt markers can reset the terminal column. Indent after them.
    const lines = rows.map(row => row.replace(/^(?:\x1b\]133;[ABC]\x07)*/, markers => markers + pad));
    cache.set(rows, { offset, lines });
    return lines;
  }

  proto.render = render;
  return () => {
    if (proto.render === render) proto.render = original;
  };
}

const sidebarWidth = 36;
// Blank columns on each side of the chat, between the screen edge, the prompt box and the sidebar.
const chatPadding = 0;
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function branchStats(ctx: ExtensionContext) {
  let turns = 0, input = 0, output = 0, read = 0, written = 0, cost = 0;
  let speed = 0, peak = 0, timedTokens = 0, seconds = 0;
  const reads = new Map<string, string>();
  const skills = new Set<string>();
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "message") continue;
    const m = entry.message;
    if (m.role === "user") turns++;
    if (m.role === "toolResult" && !m.isError) {
      const skill = reads.get(m.toolCallId);
      if (skill) skills.add(skill);
    }
    if (m.role !== "assistant") continue;
    for (const part of m.content ?? []) {
      if (part.type !== "toolCall" || part.name !== "read") continue;
      const skill = String(part.arguments?.path ?? "").match(/(?:^|\/)([^/]+)\/SKILL\.md$/)?.[1];
      if (skill) reads.set(part.id, skill);
    }
    const usage = m.usage;
    if (usage) {
      input += usage.input ?? 0;
      output += usage.output ?? 0;
      read += usage.cacheRead ?? 0;
      written += usage.cacheWrite ?? 0;
      cost += usage.cost?.total ?? 0;
      if (m.durationMs && usage.output) {
        seconds += m.durationMs / 1000;
        timedTokens += usage.output;
        speed = usage.output * 1000 / m.durationMs;
        peak = Math.max(peak, speed);
      }
    }
  }
  return { turns, input, output, read, written, cost, speed, peak, average: timedTokens / seconds, skills };
}

function sidebarPanel(pi: ExtensionAPI, ctx: ExtensionContext, tui: TUI, liveSpeed: () => number, gitStatus: () => GitStatus | undefined): Component {
  let leaf: string | null | undefined;
  let stats: ReturnType<typeof branchStats>;
  let refreshAt = 0;
  let skills: string[] = [], prompts: string[] = [], servers: string[] = [];
  return {
    invalidate() { refreshAt = 0; },
    render(width) {
      const id = ctx.sessionManager.getLeafId();
      if (!stats || leaf !== id) {
        stats = branchStats(ctx);
        leaf = id;
      }
      if (Date.now() >= refreshAt) {
        const commands = pi.getCommands();
        skills = commands.filter(c => c.source === "skill").map(c => c.name.replace(/^skill:/, ""));
        prompts = commands.filter(c => c.source === "prompt").map(c => c.name);
        servers = [...new Set(pi.getAllTools().flatMap(tool => {
          const name = tool.namespace?.name ?? tool.name;
          return name.match(/^mcp__(.+?)(?:__|$)/)?.[1] ?? [];
        }))];
        refreshAt = Date.now() + 2000;
      }
      const theme = ctx.ui.theme;
      const accent = (s: string) => theme.bold(theme.fg("accent", s));
      const dim = (s: string) => theme.fg("dim", s);
      const n = (value: number) => compact.format(value).toLowerCase();
      const rate = (value: number) => value ? value.toFixed(1) : "–";
      const inner = Math.max(1, width - 4);
      const pair = (left: string, right: string) => {
        const room = inner - visibleWidth(right);
        const label = truncateToWidth(left, Math.max(1, room - 1));
        return label + " ".repeat(Math.max(1, room - visibleWidth(label))) + right;
      };
      const usage = ctx.getContextUsage();
      const percent = usage?.percent;
      const filled = Math.round(inner * Math.min(1, Math.max(0, (percent ?? 0) / 100)));
      const total = stats.input + stats.read + stats.written;
      const hit = total ? Math.round(stats.read * 100 / total) + "%" : "–";
      const git = gitStatus();
      const gitRows = git?.state === "ready" ? [
        pair(dim("Branch"), truncateToWidth(replaceControlCharacters(git.branch), inner - 10)),
        pair(dim("Worktree"), truncateToWidth(replaceControlCharacters(git.worktree), inner - 10)),
        pair("Uncommitted", `${git.uncommitted} ${git.uncommitted === 1 ? "file" : "files"}`),
        pair("Staged", `${git.staged} ${git.staged === 1 ? "file" : "files"}`),
      ] : [dim(!git ? "Loading…" : git.state === "no-repository" ? "Not a Git repository" : "Git status unavailable")];
      const rows = [
        pair(accent("Session"), dim(ctx.sessionManager.getSessionId().slice(0, 8))),
        pair(replaceControlCharacters(ctx.model?.id ?? "No model"), dim(pi.getThinkingLevel())),
        pair(dim(`${stats.turns} ${stats.turns === 1 ? "turn" : "turns"}`), dim(`↑${n(stats.input)} ↓${n(stats.output)}  $${stats.cost.toFixed(2)}`)),
        "", accent("GIT"), ...gitRows,
        "", pair(accent("CONTEXT"), `${percent == null ? "–" : Math.round(percent) + "%"}  ${usage?.tokens == null ? "?" : n(usage.tokens)}/${usage ? n(usage.contextWindow) : "?"}`),
        theme.fg((percent ?? 0) >= 85 ? "warning" : "accent", "█".repeat(filled)) + dim("░".repeat(inner - filled)),
        "", pair(accent("SPEED"), accent("CACHE")),
        pair(`${rate(liveSpeed() || stats.speed)} tok/s`, `${hit} hit`),
        dim(pair(`avg   ${rate(stats.average)}`, `read ${n(stats.read)}`)),
        dim(pair(`peak  ${rate(stats.peak)}`, `new ${n(stats.written)}`)),
        "", dim("─".repeat(inner)),
      ];
      const section = (name: string, count: string, items: string[]) => {
        rows.push("", accent(name) + dim(` · ${count}`), ...items.slice(0, 3).map(item => dim(replaceControlCharacters(item))));
      };
      section("MCP", `${servers.length} with tools`, servers);
      const used = [...stats.skills];
      section("Skills", `${used.length} read · ${skills.length} available`, [
        ...used.reverse().map(s => `● ${s}`), ...skills.filter(s => !stats.skills.has(s)).map(s => `○ ${s}`),
      ]);
      section("Prompts", String(prompts.length), prompts);
      const border = (s: string) => theme.fg("borderMuted", s);
      const edge = "─".repeat(inner + 2);
      const side = border("│");
      return [
        border(`╭${edge}╮`),
        ...Array.from({ length: tui.terminal.rows - 2 }, (_, i) => {
          const line = truncateToWidth(rows[i] ?? "", inner);
          return `${side} ${line}${" ".repeat(inner - visibleWidth(line))} ${side}`;
        }),
        border(`╰${edge}╯`),
      ];
    },
  };
}

function framePrompt(mode: InteractiveMode, ctx: ExtensionContext, enabled: () => boolean) {
  const editor: Editor = Reflect.get(mode, "defaultEditor");
  if (!editor?.render || !editor.handleMouse || !("renderedVisibleLineCount" in editor)) return;
  const original = editor.render;
  const mouse = editor.handleMouse;
  const inset = (width: number) => enabled() && width >= 10 ? (editor.getPaddingX() ? 1 : 2) : 0;
  const border = (s: string) => ctx.ui.theme.fg("borderMuted", s);

  function render(width: number) {
    const offset = inset(width);
    if (!offset) return original.call(editor, width);
    // Keep Pi's scroll counts and working indicator embedded in its horizontal rules.
    const color = editor.borderColor;
    let lines: string[];
    try {
      editor.borderColor = border;
      lines = original.call(editor, width - 2 * offset);
    } finally {
      editor.borderColor = color;
    }
    const bottom = Reflect.get(editor, "renderedVisibleLineCount") + 1;
    const edge = "─".repeat(offset - 1);
    const pad = " ".repeat(offset - 1);
    const side = border("│");
    return lines.map((line, i) => {
      if (i === 0) return border(`╭${edge}`) + line + border(`${edge}╮`);
      if (i === bottom) return border(`╰${edge}`) + line + border(`${edge}╯`);
      if (i > bottom) return " ".repeat(offset) + line; // Autocomplete sits outside the frame.
      return side + pad + line + pad + side;
    });
  }
  const handleMouse: Editor["handleMouse"] = event => {
    const offset = inset(event.width);
    return mouse.call(editor, { ...event, x: event.x - offset, width: event.width - 2 * offset });
  };
  editor.render = render;
  editor.handleMouse = handleMouse;
  return () => {
    if (editor.render === render) editor.render = original;
    if (editor.handleMouse === handleMouse) editor.handleMouse = mouse;
  };
}

// Pi 1.10 keeps the fullscreen layout on InteractiveMode and remounts it on mode switches.
function mountSidebar(mode: InteractiveMode, pi: ExtensionAPI, ctx: ExtensionContext, enabled: () => boolean) {
  const tui: TUI = Reflect.get(mode, "ui");
  const root: Component = Reflect.get(mode, "fullscreenLayoutRoot");
  const footer: Component = Reflect.get(mode, "footer");
  if (!tui || !root || !footer?.render) return;
  const visible = () => enabled() && tui.terminal.columns >= 100 && tui.terminal.rows >= 16;
  const padded = () => enabled() && tui.terminal.columns >= chatPadding * 2 + 40;
  const margin: Component = { render: () => [], invalidate() {} };
  // Some providers only report output tokens once the response is complete.
  let streamingSpeed = 0;
  const stopUpdates = pi.on("message_update", ({ message }) => {
    if (message.role !== "assistant" || !message.usage.output) return;
    const elapsed = Date.now() - message.timestamp;
    if (elapsed > 0) streamingSpeed = message.usage.output * 1000 / elapsed;
  });
  const stopEnd = pi.on("message_end", () => { streamingSpeed = 0; });
  let gitStatus: GitStatus | undefined;
  let refreshing = false;
  const gitAbort = new AbortController();
  const refreshGit = async () => {
    if (!visible() || refreshing || gitAbort.signal.aborted) return;
    refreshing = true;
    try {
      const status = await readGitStatus(ctx.cwd, gitAbort.signal);
      if (!gitAbort.signal.aborted) {
        gitStatus = status;
        tui.requestRender();
      }
    } finally {
      refreshing = false;
    }
  };
  const gitTimer = setInterval(() => { void refreshGit(); }, 2000);
  gitTimer.unref();
  void refreshGit();
  const panel = sidebarPanel(pi, ctx, tui, () => streamingSpeed, () => gitStatus);
  const split = new HStack([
    { component: margin, basis: chatPadding, shrink: 0, visible: padded },
    { component: root, basis: 0, grow: 1 },
    { component: margin, basis: chatPadding, shrink: 0, visible: padded },
    { component: panel, basis: sidebarWidth, shrink: 0, visible },
  ]);
  Reflect.set(mode, "fullscreenLayoutRoot", split);
  if (isViewportTUI(tui)) tui.setLayoutRoot(split);

  // Regular mode renders a scrolling document. Narrow it first, then join only the visible rows.
  const proto = TuiMainScreen.prototype;
  const original = proto.render;
  function render(this: TuiMainScreen, width: number) {
    if (this !== Reflect.get(mode, "renderer") || !enabled()) return original.call(this, width);
    const pad = padded() ? chatPadding : 0;
    const chatWidth = width - pad * 2 - (visible() ? sidebarWidth : 0);
    const lines = [...original.call(this, chatWidth)].map(line => compositeTuiLine("", line, pad, chatWidth, width));
    if (!visible()) return lines;
    const side = panel.render(sidebarWidth);
    const start = Math.max(0, lines.length - side.length);
    for (let i = 0; i < side.length; i++) {
      lines[start + i] = compositeTuiLine(lines[start + i] ?? "", side[i], pad + chatWidth, sidebarWidth, width);
    }
    return lines;
  }
  proto.render = render;

  // Keep the stock path and extension statuses, but don't repeat the model and token stats.
  const originalFooter = footer.render;
  function renderFooter(width: number) {
    const lines = originalFooter.call(footer, width);
    return visible() ? lines.filter((_, i) => i !== 1) : lines;
  }
  footer.render = renderFooter;
  tui.requestRender();
  return () => {
    clearInterval(gitTimer);
    gitAbort.abort();
    stopUpdates();
    stopEnd();
    if (proto.render === render) proto.render = original;
    if (footer.render === renderFooter) footer.render = originalFooter;
    if (Reflect.get(mode, "fullscreenLayoutRoot") === split) {
      Reflect.set(mode, "fullscreenLayoutRoot", root);
      if (isViewportTUI(tui)) tui.setLayoutRoot(root);
    }
    tui.requestRender();
  };
}

// An empty self-rendered row also removes Pi's spacer and background.
const hidden = { render: () => [], invalidate() {} };

export default function makePiBeautiful(pi: ExtensionAPI) {
  let enabled = true, sidebar = true;
  let unmount: (() => void) | undefined;
  let restorePrompt: (() => void) | undefined;
  let restore: (() => void) | undefined;

  function apply(ctx: ExtensionContext) {
    // Pi 1.10 exposes the label but not visibility. Scope the override to this
    // synchronous UI call so Ctrl+T stays native and no settings are written.
    const proto = InteractiveMode?.prototype;
    const label = proto && Reflect.get(proto, "setHiddenThinkingLabel");
    if (typeof label === "function") {
      const hide = enabled || pi.getSettings().hideThinkingBlock === true;
      const once = function (this: InteractiveMode, value?: string) {
        restorePrompt ??= framePrompt(this, ctx, () => enabled);
        unmount ??= mountSidebar(this, pi, ctx, () => enabled && sidebar);
        const refresh = Reflect.get(this, "updateThinkingBlockVisibility");
        if (typeof refresh === "function" && typeof Reflect.get(this, "hideThinkingBlock") === "boolean") {
          Reflect.set(this, "hideThinkingBlock", hide);
          refresh.call(this);
        }
        return label.call(this, value);
      };
      try {
        Reflect.set(proto, "setHiddenThinkingLabel", once);
        ctx.ui.setHiddenThinkingLabel(enabled ? "" : undefined);
      } finally {
        Reflect.set(proto, "setHiddenThinkingLabel", label);
      }
    } else {
      ctx.ui.setHiddenThinkingLabel(enabled ? "" : undefined);
    }
    ctx.ui.setToolsExpanded(!enabled);
  }

  pi.on("session_start", (_, ctx) => {
    if (!ctx.hasUI) return;
    try {
      ({ enabled, sidebar } = readPreferences());
    } catch {
      ctx.ui.notify("Cannot read make-pi-beautiful.json. Using defaults.", "warning");
    }
    if (typeof UserMessageComponent?.prototype?.render === "function") restore ??= alignUsers(() => enabled);
    apply(ctx);
  });
  pi.on("session_shutdown", () => {
    unmount?.();
    unmount = undefined;
    restorePrompt?.();
    restorePrompt = undefined;
    restore?.();
    restore = undefined;
  });

  for (const command of ["make-pi-beautiful", "sidebar"]) pi.registerCommand(command, {
    description: command === "sidebar" ? "Toggle the session sidebar (on/off)" : "Toggle the sidebar, right-aligned chat and collapsed tools (on/off)",
    handler: async (args, ctx) => {
      const mode = args.trim().toLowerCase();
      if (!["", "on", "off"].includes(mode)) {
        ctx.ui.notify(`Usage: /${command} [on|off]`, "warning");
        return;
      }
      const key = command === "sidebar" ? "sidebar" : "enabled";
      const next = mode ? mode === "on" : !(key === "sidebar" ? sidebar : enabled);
      try {
        const saved = readPreferences(); // Don't replace a symlink or malformed preference.
        saved[key] = next;
        const temp = preference + "." + randomUUID();
        let created = false;
        try {
          writeFileSync(temp, JSON.stringify(saved) + "\n", { flag: "wx", mode: 0o600 });
          created = true;
          renameSync(temp, preference);
        } catch (error) {
          if (created) {
            try { unlinkSync(temp); } catch {}
          }
          throw error;
        }
      } catch {
        ctx.ui.notify("Could not save make-pi-beautiful.json. No changes made.", "error");
        return;
      }
      if (key === "sidebar") {
        sidebar = next;
        ctx.ui.notify(!next ? "Sidebar: off" : enabled ? "Sidebar: on" : "Sidebar saved. Use /make-pi-beautiful on to show it.", "info");
      } else {
        enabled = next;
        apply(ctx);
        ctx.ui.notify("Make Pi Beautiful: " + (enabled ? "on" : "off"), "info");
      }
    },
  });

  pi.registerToolRenderer((name, next) => {
    const original = next();
    return {
      renderShell: "self",
      renderCall(args, theme, ctx) {
        if (!ctx.expanded && !ctx.isError) return hidden;
        if (ctx.isError && !ctx.expanded) {
          return new Text(theme.fg("error", name + " failed"), 1, 0);
        }
        if (original?.renderCall) {
          return original.renderCall(args, theme, { ...ctx, lastComponent: undefined });
        }
        const lines = Object.entries(args ?? {}).map(([key, value]) =>
          key + ": " + (typeof value === "string" ? value : JSON.stringify(value, null, 2))
        );
        return new Text([theme.fg("toolTitle", name), ...lines].join("\n"), 1, 0);
      },
      renderResult(result, options, theme, ctx) {
        if (!options.expanded && !ctx.isError) return hidden;
        if (options.expanded && original?.renderResult) {
          return original.renderResult(result, options, theme, { ...ctx, lastComponent: undefined });
        }
        const output = result.content.map(block => block.type === "text" ? block.text : "[image]").join("\n");
        const text = options.expanded ? output : output.trim().split("\n", 1)[0].slice(0, 180);
        return new Text(theme.fg(ctx.isError ? "error" : "toolOutput", text), 1, 0);
      },
    };
  });

  pi.registerCommand("clean", {
    description: "Toggle tool details (on: hide, off: expand)",
    handler: async (args, ctx) => {
      const mode = args.trim().toLowerCase();
      if (!["", "on", "off"].includes(mode)) {
        ctx.ui.notify("Usage: /clean [on|off]", "warning");
        return;
      }
      ctx.ui.setToolsExpanded(mode ? mode === "off" : !ctx.ui.getToolsExpanded());
    },
  });
}
