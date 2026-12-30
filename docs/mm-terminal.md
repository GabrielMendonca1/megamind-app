# Megamind terminals · mm 0.13.0+

In a local space in the Megamind or Herdr (`main`) layout, open the palette with Cmd+Shift+P (Ctrl+Shift+P elsewhere). Each entry opens or focuses a terminal in this space, using its folder. The app never answers a prompt or sends keys to a running program.

| Goal | In a terminal today | From Desktop |
|---|---|---|
| People, projects, activity and tasks | `mm work` (company by folder, then first enrolled); Tab cycles companies | **Work** in the Megamind panel, palette **Work**, or Cmd+Shift+J (Ctrl+Shift+J elsewhere) |
| Find and inspect | `/` type, Backspace edits, Enter keeps, Esc clears. ↑↓ or j/k choose; Enter, → or l opens a task (budget, versions, corrections), then a worker (runs, reviews, report) | Work, same keys |
| Read, go back, leave | Wheel, Space, PgUp/PgDn, Home/End or g/G; Shift-drag selects. Esc, ←, h or Backspace goes back; `?` toggles help; q, Ctrl+C or Esc at root exits | Work, same keys; exit closes the tab |
| Live network | `n` at overview, Enter or arrows/hjkl select a cluster, move to see connections, page through, Esc clears selection, `n` returns | **Network**, in a tab of its own; Tab stays in network |
| Review and decide | Open a **For you** request, read the command and diff; `a` then system authentication, or `d` twice to decline | Work, same keys; Desktop never signs |
| Approve on this Mac | `mm approve setup`, compare the code and confirm in the browser once per company | **Set up approvals** |
| Go to what waits | `mm approve` opens the request, in the first company that has one | **Approve or decline**, same keys |
| Decide by ID | `mm approve ID` (add `--no` to decline); optional `--company SLUG` | Type in a terminal |
| Specific task/company or export | `mm work [TASK] [--company SLUG]` (add `--json` for data) | Type in a terminal |
| WhatsApp and Gmail | `mm channels` is a menu: connect (QR code, or the Google client file), let a project read a chat, stop one, disconnect. Typing finds | **WhatsApp and Gmail**, same menu |

If you customized `keys.json`, bind `mm-terminal.work` yourself; Desktop preserves your shortcuts.

Approvals and their setup wait for Enter before the tab closes, so that what they said last stays readable. Setup uses the folder's company; for another, type `mm approve setup --company SLUG`. The system, not Desktop, handles fingerprint/password prompts. Work asks for the background color on startup; reopen it after changing themes.
