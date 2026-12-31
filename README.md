# Make Pi Beautiful

Make Pi Beautiful puts your messages on the right, frames the prompt and moves session stats into a sidebar. It hides thinking blocks and successful tool calls by default. Failed calls still show the tool name and the first line of the error.

It is an extension for the [Pi coding agent](https://github.com/earendil-works/pi).

## Install

Requires Pi 1.12.0 or newer. With Pi installed, run:

```sh
pi install npm:make-pi-beautiful
```

The package is published on [npm](https://www.npmjs.com/package/make-pi-beautiful).

Start Pi or run `/reload` in an open session. The extension and sidebar are on by default. The sidebar needs at least 100 columns and 16 rows. It hides automatically when you shrink the terminal.

To try the extension from a local checkout without installing it, run `pi -e .` from the package directory. Pi loads the TypeScript directly. No build is required.

## Commands

Run a command without an argument to toggle it, or pass `on` or `off`.

| Command | `on` | `off` |
| --- | --- | --- |
| `/make-pi-beautiful` | Apply the layout, hide thinking and collapse tools | Use Pi's layout and thinking preference, and expand tools |
| `/sidebar` | Show the sidebar when the layout is active and there is room | Hide the sidebar |
| `/clean` | Hide successful tool calls and shorten errors | Expand tool calls and results |

Use `/clean off` to inspect tool output without changing the layout. Collapsing tools only changes what you see. It does not prevent tools from running or remove results from the session.

The extension saves the layout and sidebar switches in `make-pi-beautiful.json` in its agent directory (normally `~/.pi/agent/`). The `/clean` switch lasts until you toggle the layout or start a new session.

## Sidebar

The sidebar shows the model, thinking level, turns, token usage, cost, context usage, generation speed and cache hits for the current session branch. It also lists up to three MCP servers, skills and prompts each. A filled circle marks a skill whose `SKILL.md` Pi successfully read on this branch.

## Compatibility

Tested with Pi 1.12.0. The layout uses internal Pi rendering methods. Pi updates or other extensions that change the editor, footer or message rendering may affect it. If the layout breaks, remove the package and restart Pi:

```sh
pi remove npm:make-pi-beautiful
```

## Development

Requires Node.js 22.19 or newer.

```sh
git clone https://github.com/saif71/make-pi-beautiful.git
cd make-pi-beautiful
npm install
npm run typecheck
pi -e .
```

## License

[MIT](LICENSE)
