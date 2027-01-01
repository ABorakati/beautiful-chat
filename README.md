# Beautiful Chat

A Paseo plugin that redraws the Oh My Pi (OMP) chat stream: tool calls, reasoning, prompts, approvals,
checklists, advisor notes, and retry/fallback telemetry. It replaces the host rendering of OMP
timeline items with typed, syntax-aware cards that follow the active Paseo theme.

![A prompt, a tool call, a finished background job, and the reply that closes the turn](images/hero.png)

Every screenshot here is a capture of the real component, rendered by the harness in `.showcase/`.
[One whole turn, top to bottom](images/thread.png) shows the cards in the order the timeline draws
them.

## Install

```bash
paseo plugin install ABorakati/beautiful-chat
```

The bare `owner/slug` installs the **Paseo registry-pinned** revision (reviewed in
[`getpaseo/plugins`](https://github.com/getpaseo/plugins)). Because Git registry entries are
updated manually per release, `paseo plugin update beautiful-chat` tracks that registry pin rather
than every commit on `main`.

If you want the latest `main` directly from Git (skipping registry review and tracking the default
branch on future `paseo plugin update` runs), install with the `git:` prefix instead:

```bash
paseo plugin install git:ABorakati/beautiful-chat
```

The manifest requires Paseo `>=0.16.0`. Open **Settings → Plugins → Beautiful Chat** for the
accent, fonts, frosted glass, and prompt bubble options.

---

## Tool calls

### Shell and Git

Terminal frame, Bash syntax, exit code, duration, and the Git brand mark. A command that prints
nothing says so rather than showing an empty panel.

![Shell and Git tool calls](docs/images/tool-bash.png)

### Read

The file's own language logo, a wrapped path, line numbers, and a copy button. The path is a link:
pressing it shows the file in the machine's file manager.

Image and reveal paths keep spaces and punctuation in file names. Only a trailing selector, such
as `:55-85`, `:12:3`, or `#L10-L20`, is removed. On Windows, reveal paths use backslashes and
quotes so Explorer accepts spaces and commas.

![Read tool call](docs/images/tool-read.png)

### Images

A read of a `.png` carries no bytes through the timeline, so the host draws it as an empty code
block with a language badge. This card draws the file instead: a picture mark, the path as a link,
the pixel size and file size read from the header, and an eye control that hides the picture. No
bytes travel through the plugin's daemon-side RPC (`file.image`): the card reads the header (pixel
size, file size) through it, and Paseo loads the picture itself from the daemon. PNG, JPEG, GIF,
WebP, AVIF, BMP, ICO and SVG are recognised, and anything past 3 MB reports its size instead of
drawing. Pressing the picture opens Paseo's own image viewer, with zoom, pan and reset; Escape
closes it. The plugin draws the picture through Paseo's markdown renderer to get that viewer, so
the size and press behaviour are the host's.

![Image read](docs/images/tool-image.png)

The same card draws a markdown image in a reply. The daemon appends `![Image](file:///...)` after
any tool that returned a picture: a Claude Read of an image or a browser screenshot, a Codex
`view_image` or image generation, or an MCP tool result with an image block. A file source reads
its header through the same `file.image` RPC and Paseo loads the file itself; an `http(s)` or
`data:` source loads in the image view directly. The header shows the alt text, or the file name
when the alt is just "Image".

### Edit

Diff rendering where adjacent removed and added rows join into one rounded block, and only the
marker column carries the red or green.

![Edit tool call](docs/images/tool-edit.png)

### Reasoning tool

Live thinking text, a token badge, and numbered steps.

![Thinking tool call](docs/images/tool-thinking.png)

### MCP

Server badge, transport, input parameters, and the response payload, each syntax-highlighted.

![MCP tool call](docs/images/tool-mcp.png)

### Eval

One card per kernel cell: the source that ran, then the text it printed.

![Eval tool call](docs/images/tool-eval.png)

### Ask

Option cards with the recommended badge, the chosen answer marked, and a typed reply labelled as
typed rather than shown as a selection.

![Ask tool call](docs/images/tool-ask.png)

### Task

Subagent name, type, model, and the delegated instructions.

![Task tool call](docs/images/tool-task.png)

### Hub

Every `hub` op is mapped: `start`, `stop`, `restart`, `ps`, `logs`, and `describe` render the
process card with its launch line, readiness, and recent output; `send`, `wait`, `inbox`, and
`list` render the message card; `jobs` and `cancel` render the job snapshot. The cards report;
they carry no buttons, because a plugin cannot restart or cancel anything.

![Hub tool calls](docs/images/hub.png)

### Paseo tools

Paseo's own mark leads the card, and the created agent's provider carries its brand mark.

![Paseo tool call](docs/images/paseo.png)

### Advisor notes

omp's advisor speaks as a `custom` message. Paseo rewrites it as a synthetic tool call whose
`detail.text` is the notes joined by blank lines, each prefixed with `[severity]` and, when known,
`[advisor]`; the structured notes never reach plugin code, so those prefixes are the only source
for per-note weight. The card keeps the advisor's own order, badges every note (`nit`, `concern`,
`blocker`), rails a blocker in the danger colour, opens expanded, and clips past six notes behind
**Show all N notes**. The counts come from `metadata.noteCount` and `metadata.blockerCount`.

![Advisor notes](docs/images/advisor.png)

### Retry, fallback, goals, and relayed messages

`retry_fallback_applied`, `retry_fallback_succeeded`, `auto_retry_start`, `auto_retry_end`, and
`goal_updated` arrive as synthetic tool calls that share one name per pair, so the row switches on
`metadata.source` rather than on the tool name. It is a single line — the host's label, then chips
for the structured half of `metadata` (`role`, `from → to`, `attempt`, `retry in`, `goal`), with
the error text trailing where the event carries one. No tool chrome: nothing was called and there
is nothing to open.

omp's other `custom` messages take the same route. A supervised-process report and an IRC relay
draw as the standalone card the `error` rows already use, parsed from the message text; a text the
plugin cannot read still shows its words in a prose card.

A `<system-notice>` job completion is the exception: the host turns it into a `notification` item,
and the plugin SDK accepts no transformer for that item type, so those rows keep the host's styling.

![Retry, fallback, relayed messages, and a prose result](docs/images/synthetic.png)

---

## Stream components

### Reasoning trace

A collapsible trace with a connected step rail, per-step duration, and a token total.

![Reasoning trace](docs/images/reasoning.png)

### Checklist

Phase name, per-task status, durations, and a blocked task with its reason.

Live checklist is on by default. The plugin hides a checklist only when its agent feed identifies a newer update.
It scans up to five pages of 200 entries each, including pages before the latest checklist.
Cards stay visible while the feed is not ready, scans history, finds no matching list, or reports an error.
The plugin retries failed feeds after 500 ms and doubles the delay to a 10-second maximum.
The 0.16 SDK exposes no row ID or sequence number to todo renderers. Host timestamps do not identify todo updates.
The plugin compares task content instead. Unknown content stays visible.
The transformer removes older content when no observed agent needs it as its newest checklist.
This removes the empty host wrapper for those older updates. Refreshes occur at most once per frame (16 ms).
If another agent still needs the same content, the renderer hides only its agent's older card. A host wrapper can remain.
An unanswered feed prevents transformer suppression. A complete empty history does not block other agents.
In web chats, Live checklist shows the last row for each identical checklist snapshot within the same chat.
The plugin removes cached feed data after the last row for that agent unmounts.
Turn the setting off to show each update.

![Checklist](docs/images/tasks.png)

### Approval card

Risk classification, the exact command, target path, working directory, and the approve or deny
actions the host owns.

![Approval card](docs/images/approval.png)

### Prompt bubble

The authored turn on a raised theme surface with a square tail, a copy button, and the turn's token
usage. Attached images are drawn the same way, so pressing one opens Paseo's image viewer.

![Prompt bubble](docs/images/user.png)

Turn on **User Markdown** under **Settings → Plugins → Beautiful Chat → Prompts** to format
headings, lists, read-only checkboxes, quotes, links and code in sent prompts, including earlier
messages. The compact layout keeps ordinary line breaks. **Copy prompt** copies the full Markdown
source, even from a folded preview. The composer, sent text and history stay unchanged.

Prompts use local code highlighting. Markdown images and math stay literal, local paths remain
text, and only supported external links open on press. Attached images still use the prompt's
usual image row. Turn off **User Markdown** to see the source again.

### Syntax block

Shared by every card that shows code: language detection from the path, line numbers, diff tints,
Devicon brand marks, and the file-manager link.

![Syntax block](docs/images/syntax.png)

---

## Settings

![Settings screen](docs/images/settings.png)

| Group | Setting | Effect |
| --- | --- | --- |
| Appearance | Accent colour | Follow the Paseo theme, choose Jade, Violet, Amber, or Rose, or mix a custom colour with the hue strip or a hex value. |
| Appearance | Use Paseo fonts | Use Paseo's interface and code fonts and its Code size on desktop and web. Empty font settings keep your plugin font choices. All monospace text uses one size: Paseo's Code size here, otherwise 12. |
| Appearance | Interface font | Choose Inter, the system font, or any installed font family. A custom font takes priority over Paseo's; otherwise a font set in Paseo takes priority when Use Paseo fonts is on. On desktop and web every font falls back to a system face for characters it lacks, so Cyrillic, Greek or CJK text never drops to the browser's serif default. |
| Appearance | Code font | Use Iosevka with ligatures, Iosevka with each symbol separate, or any installed font family. A custom font takes priority over Paseo's; otherwise a code font set in Paseo takes priority when Use Paseo fonts is on. |
| Appearance | Text size | Small (90%), Default, Large (115%), or XL (130%) for every text style the plugin draws, including code and line heights. Icons keep their size. |
| Appearance | Line spacing | Keep the original spacing with Compact. Balanced adds 15% and Spacious adds 30%. |
| Appearance | Frosted glass | Blur card backgrounds where supported, or use solid surfaces. |
| Appearance | Pointer glow | Show a light under the pointer on cards on desktop and web. Reduced motion disables this effect. |
| Replies | Assistant markdown | Style headings, lists, tables, code, LaTeX math (via Paseo's host renderer), and images, including local files through the daemon. Replies with Mermaid diagrams or generative-UI (`ui`/`app`) blocks are handed back to Paseo or their plugin automatically. Disable this setting for Paseo's native Fork footer. |
| Replies | Markdown style | Choose Document, Compact, or Terminal. This choice is disabled when Assistant markdown is off. |
| Replies | Highlight marks | On by default. Show `==text==` in a reply as a marker highlight. Disable this setting to keep the equals signs as typed. |
| Replies | Mark colour | Choose the highlight wash, or a custom colour. Shown while Highlight marks is on. |
| Replies | Bold colour | Keep bold text in the surrounding colour, use the accent, or choose a preset or custom colour. |
| Replies | Long code blocks | Fold reply code blocks over 30 or 60 lines to a 10-line preview. Copy keeps the whole block. |
| Prompts | Enhanced prompt bubble | Show the plugin's prompt bubble (hydrating pasted screenshots from the daemon timeline on Paseo 0.20+). Replacing the bubble still hides Paseo's inline Rewind menu; disable this setting for Paseo's native bubble with Rewind. |
| Prompts | User Markdown | Format expanded prompts independently of Assistant markdown. Off by default. Disabling Enhanced prompt bubble remembers this choice. |
| Prompts | Long prompts | Fold prompts over 15 or 30 lines to an 8-line preview. Paseo's own bubble does not fold. |
| Timeline | Smart grouping | Combine adjacent finished tool cards and notes across turns into an expandable summary on desktop and web. |
| Timeline | Include reasoning summaries | Group finished reasoning cards alongside tools. Streaming summaries remain separate until they finish. |
| Timeline | Include failed calls | Keep the failure count visible in red on a folded summary. Disable this to leave failed cards outside groups. |
| Timeline | Collapse failed details | Show the red failed label on the card header and open the error details on demand. Works independently of grouping. |
| Timeline | Collapse when finished | Choose shell, write, edit, read, and other successful tool calls independently. Agent questions stay open. |
| Timeline | Collapse length | Fold every selected card, or only cards over 10, 20, or 50 lines. |
| Timeline | Open while running | Open tool cards while their calls run, then apply the collapse rules. Disable this setting to apply those rules from the start. |
| Timeline | Fold reasoning summaries | Start reasoning summaries collapsed, including while streaming, unless Paseo's Auto-expand reasoning setting is enabled. Expanded summaries include a bottom Collapse button. Disable this setting to keep every summary open. |
| Timeline | Show only final reasoning per turn | Off by default. Show only the latest reasoning summary in each turn once the agent feed identifies a newer one. Summaries stay visible while streaming, while the feed is unavailable, or in threads over 1,000 entries. |
| Timeline | Let Paseo fold tool calls | Off by default. On desktop and web, let Paseo draw calls when its display setting folds them. |
| Timeline | Show reasoning between folded calls | On by default. Keep reasoning visible while Paseo folds tool calls. |
| Timeline | Live checklist | On by default. Hide older updates when the agent feed identifies a newer checklist. Keep cards visible while the feed is unavailable. Disable this setting to show every update. |
| Interaction | Selection actions | Select text to show Copy and Add to chat on desktop and web. Add to chat inserts a quote or code block. |
| Interaction | Ask before opening files | On by default. Ask before a safe file opens inside the working folder. Other files and paths always ask. |

The live preview uses the real prompt, reasoning, tool, reply, and checklist components with sample data.
It appears beside the settings at widths of 860 px or more, and above them on narrower screens.
On desktop and web, the page fills the width Paseo gives it, with a sticky preview column in the two-column layout.

Preferences are saved with the plugin SDK's host settings, so they persist on iOS and Android
and are shared by every client of the selected host. Only explicit choices are stored; unset
ones use the defaults. Choices an older version kept in browser storage are imported once, the
first time a client with browser storage loads the host's settings, and saved host choices win.
A native client's first load leaves that import available; an edit or **Reset defaults** ends it.
Until the host's settings load, replies and prompts stay with Paseo's renderer. A save or load
error appears on the settings page; change the setting again once the host reconnects.

**On iOS and iPadOS, styled replies and prompts cannot be selected by dragging.** Use the **Copy**
button on the reply, prompt or code block, which copies through the host clipboard and confirms
with a toast. If copying fails, a dialog shows the full text in a read-only field to select and
copy by hand. Turning off **Assistant markdown** or **Enhanced prompt bubble** hands that content
back to Paseo, whose renderer supports drag selection.

**Use Paseo fonts reads unsupported, private host state.** It reads `uiFontFamily`, `monoFontFamily` and `codeFontSize`
from the `@paseo:app-settings` record in `localStorage`. The plugin SDK does not expose these settings
in 0.8, 0.15, or 0.16. A host change can break this feature without warning. It has no effect on native,
which has no `localStorage`.

---

## Smart grouping

On desktop and web, **Smart grouping**, **Include reasoning summaries**, **Include failed calls** and **Collapse failed details**
are off by default under **Settings → Plugins → Beautiful Chat → Timeline**.

Paseo's **Collapse turns** counts work in a completed turn. Expand the native summary to
see the cards directly. Smart grouping skips the indented rows, even if the turn header
has scrolled off screen. It still groups adjacent cards outside native summaries, including
work across turns. Choose **Full** to use only the plugin's summaries.

A run of two or more finished cards becomes one line, even across turn footers. The line updates
as new calls finish. Its label follows Paseo's UI font and size. Expand the line to inspect
the cards under a single indent rail. Each tool's inline timestamp folds with the group.
Expand it to see compact time cards and the original fork and metrics controls. Reply
durations and footers outside the group keep their normal styling and position.

![A shell command between two reasoning summaries and a failed task, folded and expanded](docs/images/smart-grouping.png)

With **Include reasoning summaries** on, a command between two finished reasoning
summaries joins both in one line. A single finished reasoning card also gets a compact
disclosure. **Fold reasoning summaries** controls the text inside each card when shown.

Opening and closing a group keeps its button on the first row. The chat briefly corrects
position changes while the rows settle. Scrolling or pressing a key releases the hold.

The summary counts tool calls, including notes for agent messages and background tasks.
With **Include failed calls** enabled, even a single failed tool gets a summary with a red
failure count. **Collapse failed details** controls the card inside a group or on its own.
Click the red-labelled card header to see the error. Replies, prompts, active calls, agent
errors and permission requests split the group. Native apps keep the original cards.
Enabling **Let Paseo fold tool calls** turns off smart grouping and vice versa.

Grouping uses the mounted web rows in each chat pane. It cannot join unloaded history,
rows hidden inside Paseo's own summaries, or cards across gaps in virtual history.
The plugin keeps the timeline intact. Folded groups release the detail components, including
image previews and code highlighting. Expand groups before searching their contents.

## Paseo tool-folding handoff

**Let Paseo fold tool calls** is off by default, so plugin tool cards stay unchanged.
On web and desktop, enable it with Paseo's **Collapse tool calls** or **Collapse turns** display setting.
Paseo then folds and draws tool calls instead of plugin cards.
A Paseo setting change reaches existing rows within about 2 seconds on an active client.
The plugin checks host settings only while **Let Paseo fold tool calls** is on.

Plugin-owned rows interrupt a fold of consecutive host tool calls.
**Show reasoning between folded calls** is on by default, so thoughts stay visible during handoff.
Turn it off to hide reasoning during handoff and let adjacent tool calls fold together.
This setting has no effect outside handoff.

Summary first shipped in [Paseo 0.1.108](https://github.com/getpaseo/paseo/pull/2031).
Since 0.13, Paseo uses `chatDisplay` for **Collapse tool calls** and **Collapse turns**.
The plugin reads the private `localStorage` key `@paseo:app-settings`.
The SDK exposes no host settings API in 0.8, 0.15, or 0.16.
A host key or data shape change can silently stop handoff.
These settings have no effect on iOS or Android because those clients have no `localStorage`.

## Finding text

Paseo's own chat find (Ctrl/Cmd+F) cannot reach a prompt or reply this plugin draws (see
[limitation 14](#plugin-sdk-limitations-found-while-building-this)). The plugin therefore takes
Ctrl/Cmd+F on desktop and web and opens its own find bar over the chat. The bar searches
everything the chat has rendered, including tool cards. Enter moves to the next match, Shift+Enter
to the previous one, and Escape closes the bar.

The bar searches only messages the chat has loaded. Scroll up first to include older history.

To keep Paseo's native search, which also searches unloaded history, turn off **Assistant
markdown** and **Enhanced prompt bubble** in **Settings -> Plugins -> Beautiful Chat**. Paseo then
draws replies and prompts itself, and Ctrl/Cmd+F opens Paseo's find instead of the plugin's bar.
New messages follow the change.
Tool, reasoning, and checklist cards keep the plugin's styling, so Paseo's find still cannot reveal a
match inside one of them.

## Opening files

A file name in a read, write, edit, or code block is a link.
Press it to show the path in the file manager.
The path menu sends the agent ID and working folder when the renderer supplies them.
The daemon reads the agent's current working folder through the Paseo SDK.

| Platform | Show in File Manager                                  | Open in Default App          |
| -------- | ----------------------------------------------------- | ---------------------------- |
| Windows  | `explorer.exe /select,"<path>"` selects the path.     | `explorer.exe "<path>"`       |
| macOS    | `open -R <path>` selects the path in Finder.           | `open <path>`                |
| Other    | `xdg-open <directory>` opens the parent directory.     | `xdg-open <path>`            |

Reveal always selects the target on Windows and opens its parent directory on Linux, including directory targets.
All actions run on the computer that runs the Paseo daemon, not on the client.
macOS always reveals the path with `open -R`, including an app bundle.
**Show in File Manager** cannot launch that bundle and needs no confirmation.

On desktop and web, right-click a path link or inline code that contains an absolute path, or left-click a labeled markdown link targeting a local path or `file://` URL (such as `[Guide](/tmp/guide.md)`). On mobile/native, pressing a labeled local link reveals the file directly.
The menu offers **Copy Selection** when text is selected, **Copy Path**, **Open in Default App**, and **Show in File Manager**.
A relative path offers open and reveal actions only when the renderer supplies the agent's working folder.
A missing path or a launch error shows a message for five seconds.

**Open in Default App** first asks the daemon to inspect the path without a launch.
The daemon uses `realpath` and checks the resolved target, not a symlink name.
The dialog shows that target and says which computer opens it.
**Cancel** has focus. Press Escape or **Cancel** to cancel the launch.
Only **Open** in a dialog without a checkbox sends `confirmed: true`.
The ordinary dialog and the safe-file bypass send no confirmation flag.
The daemon repeats the policy check before each launch, including direct RPC calls.
An open uses the exact resolved path without another selector removal.
The daemon rejects a confirmed path if the final check resolves it to a different target.
On macOS, `open` and LaunchServices resolve the path again after that check.
A file or handler change in that interval can still change what opens.

Only these ASCII file extensions can open without the code warning. Letter case does not matter:

- Images: `png`, `jpg`, `jpeg`, `gif`, `webp`, `avif`, `bmp`, `ico`, `tif`, `tiff`, `heic`, `heif`.
- Text and data: `txt`, `text`, `md`, `markdown`, `rst`, `log`, `csv`, `tsv`, `json`, `jsonl`, `ndjson`, `yaml`, `yml`, `toml`, `ini`.
- Documents: `pdf`.
- Audio: `mp3`, `wav`, `ogg`, `oga`, `flac`, `aac`, `m4a`, `opus`, `aif`, `aiff`, `wma`.
- Video: `mp4`, `webm`, `mkv`, `mov`, `m4v`, `avi`, `mpg`, `mpeg`, `ogv`, `3gp`, `wmv`.

The client and daemon use the same allowlist in `shared/path-open-policy.ts`.
Every other extension, a path without an extension, and a directory require confirmation.
Any Unix executable permission bit requires confirmation, even when the file has an allowlisted extension.
The extension check keeps trailing dots and spaces and rejects non-ASCII extension characters.
On macOS, `com.apple.LaunchServices.OpenWith` and `com.apple.FinderInfo` attributes require confirmation.
FinderInfo can mark a Finder alias. The daemon treats every FinderInfo attribute as risky, even without the alias flag.
If the daemon cannot read the macOS attributes, it rejects the open.
A safe extension does not prove that file contents or the default app are safe.
Only open files that you trust.

A target outside the agent's resolved working folder always requires confirmation.
The dialog flags it as **outside the working folder** and has no **Don't ask again** checkbox.
Risky types also have no checkbox.
If the daemon cannot read the agent's working folder, every open requires confirmation.
The client-supplied folder can resolve a relative path but cannot bypass this rule.

For safe files inside the working folder, select **Don't ask again**, then press **Open**, to skip later questions.
Turn on **Ask before opening files** in the plugin settings to restore the question.
This setting defaults to on.
Path normalization keeps UNC and Windows namespace prefixes (`\\server\share`, `//server/share`, `\\.\`, `\\?\`, `//./`, and `//?/`).
An inspection of a UNC path can send network credentials before the confirmation dialog appears.

The macOS launcher reports a nonzero exit, a signal, or a three-second timeout as an error.
The Linux launcher reports an early failure but reports only `started` at three seconds because `xdg-open` can wait for its app.
Explorer can report a nonzero exit after success, so its RPC result reports only `started`, not completed.
Explorer spawn errors reach the client.
Actual macOS and Linux launchers remain untested.

Web links with `http`, `https`, or `mailto` use real anchors in replies.
The host can offer link-address actions. A normal press still uses Paseo's external opener.

Paths a reply mentions in its prose or inline code are detected too: absolute paths, home paths,
relative POSIX or Windows backslash paths ending in an extension or known extensionless filename
(`Dockerfile`, `Makefile`, `.gitignore`, etc.), and bare root filenames in inline code (such as
`` `package.json` ``) draw as links. On Paseo 0.19+, pressing a file path opens it in Paseo's in-app
file viewer (`paseo/file`) with line-range support (`:10-20`, `#L10-L20`), so remote mobile, web,
and headless-daemon clients view files locally instead of launching on the daemon machine. On older
hosts it falls back to revealing the file in the daemon's file manager (failing fast with a toast on
headless Linux hosts). On desktop and web, right-clicking a path or left-clicking a labeled local
link opens the path menu (**Open in Paseo**, **Reveal in Explorer**, **Copy Path**, **Open in
Default App**, **Show in File Manager**). Percent-encoded and angle-bracket Markdown destinations
with spaces are decoded before resolution. Detection is deliberately conservative: half-width and
full-width punctuation both end a candidate, and plain prose words stay text.

## Unmapped output

A tool the plugin has no typed card for, such as `ToolSearch`, is drawn as a generic card. It shows
the call's input and its output as pretty JSON, or as plain text when the value is a string, and
long payloads are cut off at a sensible length. A call that returned nothing says "No output.".
Only a real shell call says "Command completed without output.". No card renders an empty panel.

---

## Plugin SDK limitations found while building this

First measured against `@getpaseo/plugin` 0.8.0 and rechecked through 0.21.3. Limitations 1 and 2
now have Paseo 0.19+/0.20+ paths used by `v0.4.0`; replacing prompts and replies still suppresses
host Rewind and Fork actions. Each entry names the evidence and the workaround this plugin uses.

1. **File navigation (resolved on Paseo >=0.19).** Paseo 0.16–0.18 exposed no in-app file panel API
   to timeline renderers, requiring a daemon-side shell reveal fallback. Paseo 0.19+ adds
   `client.workspaceLayout(workspaceId).open({ panelId: "paseo/file", params: { path, lineStart, lineEnd } })`,
   which this plugin feature-detects and uses as the primary file-open action.
2. **Transformers see a stripped `user_message` item (mitigated on Paseo >=0.20).** The app's
   `sourceTimelineItem()` still strips `images` before calling transformers, but Paseo 0.20+/0.21+
   persists `images?: UploadedImage[]` on canonical daemon timeline rows. This plugin hydrates those
   paths via the agent timeline feed and `file.image` RPC; on older hosts, disabling **Enhanced
   prompt bubble** returns prompts to Paseo.
3. **Interception is all or nothing.** A transformer replaces the host item completely. There is no
   way to decorate an item or keep host affordances that the plugin does not reimplement. Returning
   `undefined` is the only opt-out.
4. **Transform results are cached by transformer function and item.** A preference change alone does
   not re-run transformers for existing items. Workaround: the handoff re-registers the tool and
   reasoning transformers with fresh functions, so existing rows update without a reload.
5. **Renderers get no workspace.** Props carry `agentId` only, so `cwd` and `workspaceId` need a
   second lookup through `useAgent`.
6. **Token usage is live-only.** Usage is not persisted on timeline items, so a turn this client did
   not observe live shows no figures.
7. **RPC names are validated late.** The host requires `^[a-z][a-z0-9._-]*$`. A camelCase name such
   as `revealPath` typechecks, then fails the whole plugin at install or reload with
   `Invalid plugin RPC method`.
8. **The React Native runtime module is a stub in the package.** `@getpaseo/plugin/client/react-native`
   ships as `export {}`; the host injects the implementations. Bundling or testing plugin UI outside
   Paseo needs a shim, which is what `.showcase/shims` provides.
9. **The theme carries six colours.** `PluginTheme` exposes `surface0`–`surface2`, `border`,
   `foreground`, `foregroundMuted`, `accent`, `accentForeground`, and three status colours. Every
   other surface, including code backgrounds and diff tints, must be derived with alpha; that is what
   `client/components/theme-tokens.ts` exists for.
10. **No CSS escape hatch.** React Native styles drop unknown keys, so `backdrop-filter` is
    impossible through the style API. Frosted glass is a hand-injected `<style>` rule matched by a
    data attribute.
11. **No font registration.** Faces are embedded as data URIs in an injected `@font-face` rule, and
    every surface needs a wrapper that escapes the host's own font cascade.
12. **A closed module allowlist, and no SVG renderer.** Plugin client code may import only
    `react`, `react/jsx-runtime`, `react-native`, `@tanstack/react-query`, `zod`,
    `@getpaseo/plugin`, `@getpaseo/plugin/client`, `@getpaseo/plugin/client/react-native`, and
    `@getpaseo/plugin/client/ui`. Anything else throws
    `Module "x" is not available in plugin client code` when the bundle loads, so
    `react-native-svg` and `lucide-react-native` are out of reach. Lucide icons still work,
    because the host renders them: `Icon` from `@getpaseo/plugin/client/react-native` takes any
    Lucide name. Brand marks are not in Lucide, and React Native's `<Image>` decodes PNG, JPEG,
    GIF, and WebP but never SVG, so a data-URI SVG renders on web and stays blank on iOS and
    Android. Those marks ship as PNG rasters in `client/components/mark-bitmaps.ts`.
13. **Settings are host-scoped only.** `defineSettings` rejects any scope other than `host`, so
    per-workspace or per-agent presentation settings are impossible. This plugin stores explicit
    presentation choices in the host's settings; unset choices use the plugin defaults.
14. **Paseo's chat find cannot reach replaced rows.** Paseo 0.9.1 finds a match by its original
    message id, then waits for a row carrying that id. A transformed row always carries
    `<pluginId>/<itemId>` instead, so Ctrl+F on a styled prompt or reply never reveals the match.
    Workaround: the plugin's own find bar, described in [Finding text](#finding-text).

---

## Project structure

```text
beautiful-chat/
  paseo-plugin.json          # Manifest: id and Paseo requirement
  index.client.tsx           # Timeline transformers, renderers, settings screen
  index.server.ts            # Daemon-side RPCs (file.reveal) and the presentation settings
  shared/
    contracts.ts             # Data contracts shared by client and server
    file-rpc.ts              # file.reveal contract
    settings.ts              # Saved presentation preferences (host settings)
  client/
    live-renderers.tsx       # Timeline item to component mapping
    settings-page.tsx        # Settings screen
    tool-call-data.ts        # Host tool-call payloads reduced to card data
    preferences.ts           # Presentation preferences backed by host settings
    components/              # Cards, syntax block, glyphs, motion, theme tokens
      mark-bitmaps.ts        # GENERATED PNG rasters of every brand mark
      devicon-data.ts        # Vendor SVG sources, read only by the generator
      lobe-marks.ts          # Vendor SVG sources, read only by the generator
  .showcase/                 # Offline harness used to capture the screenshots
  docs/images/               # Screenshots in this README
```

## Development

```bash
npm install
npm run typecheck
npm test
paseo plugin reload beautiful-chat
```

Rebuild the screenshots after a visual change:

```bash
esbuild .showcase/showcase.tsx --bundle --outfile=.showcase/showcase.js --jsx=automatic \
  --define:global=globalThis \
  --alias:react-native=react-native-web \
  --alias:@getpaseo/plugin/client/react-native=./.showcase/shims/plugin-react-native.tsx \
  --alias:@getpaseo/plugin/client/ui=./.showcase/shims/plugin-react-native.tsx \
  --alias:@getpaseo/plugin/client=./.showcase/shims/plugin-client.tsx
```

Then serve `.showcase/` and capture each `#shot-*` element.

Run the offline Smart grouping test in Chrome with the same showcase shims.
Set `CHROME_BIN` if Chrome is installed under a name other than `google-chrome`.

```bash
npm exec --yes --package=esbuild@0.27.3 -- node test/smart-grouping.browser.cjs
```

## License

MIT
