# Make Pi Beautiful

~~Make Pi Beautiful puts your messages on the right, frames the prompt and moves session stats into a sidebar. It hides thinking blocks and successful tool calls by default. Failed calls still show the tool name and the first line of the error.~~

It is an extension for the [Pi coding agent](https://github.com/earendil-works/pi) that makes pi beautiful.

It makes this shit
![before](https://raw.githubusercontent.com/saif71/make-pi-beautiful/main/assets/before.png)

to that shit
![after](https://raw.githubusercontent.com/saif71/make-pi-beautiful/main/assets/after.png)

## Install

Requires Pi 1.12.0 or newer. With Pi installed, run:

```sh
pi install npm:make-pi-beautiful
```

## Commands

Run a command without an argument to toggle it, or pass `on` or `off`.

| Command              | `on`                                                         | `off`                                                     |
| -------------------- | ------------------------------------------------------------ | --------------------------------------------------------- |
| `/make-pi-beautiful` | Apply the layout, hide thinking and collapse tools           | Use Pi's layout and thinking preference, and expand tools |
| `/sidebar`           | Show the sidebar when the layout is active and there is room | Hide the sidebar                                          |
| `/clean`             | Hide successful tool calls and shorten errors                | Expand tool calls and results                             |

Use `/clean off` to inspect tool output without changing the layout. Collapsing tools only changes what you see. It does not prevent tools from running or remove results from the session.

The extension saves the layout and sidebar switches in `make-pi-beautiful.json` in its agent directory (normally `~/.pi/agent/`). The `/clean` switch lasts until you toggle the layout or start a new session.

## Git status

The sidebar shows the current branch, worktree directory name, uncommitted file count and staged file count. Uncommitted includes staged, unstaged and untracked files, counting each file once; staged files are also counted separately. Renames count as one file. Detached HEAD shows the short commit ID.

Git status refreshes every two seconds while the sidebar is visible, including changes made outside Pi. Outside a repository, the section shows "Not a Git repository". If Git cannot read the status, it shows "Git status unavailable" instead of stale counts.

## License

[MIT](LICENSE)
