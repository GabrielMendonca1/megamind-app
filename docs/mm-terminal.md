# Megamind terminals · mm 0.12.0+

In a local space in the Megamind or Herdr (`main`) layout, open the palette with Cmd+Shift+P (Ctrl+Shift+P elsewhere). Each entry opens or focuses a terminal in this space, using its folder. The app never answers a prompt or sends keys to a running program.

| Goal | In a terminal today | From Desktop |
|---|---|---|
| People, projects, activity and tasks | `mm work` (company by folder, then first enrolled); Tab cycles companies | **Work** in the Megamind panel, palette **Work**, or Cmd+Shift+J (Ctrl+Shift+J elsewhere) |
| Find and inspect | `/` type, Backspace edits, Enter keeps, Esc clears. ↑↓ or j/k choose; Enter, → or l opens a task (budget, versions, corrections), then a worker (runs, reviews, report) | Work, same keys |
| Read, go back, leave | Wheel, Space, PgUp/PgDn, Home/End or g/G; Shift-drag selects. Esc, ←, h or Backspace goes back; `?` toggles help; q, Ctrl+C or Esc at root exits | Work, same keys; exit closes the tab |
| Live network | `n` at overview, Enter or arrows/hjkl select a cluster, move to see connections, page through, Esc clears selection, `n` returns | **Network** → `n` from overview; Tab stays in network |
| Review and decide | Open a **For you** request, read the command and diff; `a` then system authentication, or `d` twice to decline | Work, same keys; Desktop never signs |
| Approve on this Mac | `mm approve setup`, compare the code and confirm in the browser once per company | **Set up approvals** |
| List or decide by ID | `mm approve`, then `mm approve ID` (add `--no` to decline); optional `--company SLUG` | **Approve** lists; type the printed command at the prompt |
| Specific task/company or export | `mm work [TASK] [--company SLUG]` (add `--json` for data) | Type in a terminal, e.g. at the Approve prompt |
| List channels | `mm channels` | **Channels**; keep the prompt for follow-up commands |
| Pair WhatsApp | `mm channels connect whatsapp`, scan the QR | **Connect WhatsApp** |
| Link Gmail | `mm channels connect gmail --client FILE`, authorize in browser | **Connect Gmail**, choose the client file in the system picker |
| Grant or revoke | `mm channels allow CHANNEL CHAT --project KEY [--company SLUG]`, `mm channels deny CHANNEL CHAT`, `mm channels disconnect CHANNEL` | **Channels** → type the command. CHANNEL is whatsapp or gmail; quote the exact chat/label name or ID. |

If you customized `keys.json`, bind `mm-terminal.work` yourself; Desktop preserves your shortcuts.

**Gaps in mm:** no network or approval deep link, no interactive channel selector, project picker or Gmail client prompt. Listing approvals and channels prints once, so these two doors leave a clean shell (`exit` closes it). Setup uses the folder's company; for another, type `mm approve setup --company SLUG`. The system, not Desktop, handles fingerprint/password prompts. Work asks for the background color on startup; reopen it after changing themes.
