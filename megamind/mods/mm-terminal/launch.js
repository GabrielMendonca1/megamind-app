// Run a program, not tab.new's agent launcher (which leaves a shell after exit).
// herdr.space without herdr.tab makes core's terminal a new tab, never a split.
export const doors = {
  work: ["Work", "work"],
  approve: ["Approvals", "approve"],
  setup: ["Set up approvals", "approve", "setup"],
  channels: ["Channels", "channels"],
  whatsapp: ["WhatsApp", "channels", "connect", "whatsapp"],
  gmail: ["Gmail", "channels", "connect", "gmail"],
};

const marks = ["PI_SESSION_ID", "PI_SESSION_FILE", "PI_CODING_AGENT", "CLAUDECODE", "GEMINI_CLI", "CODEX_THREAD_ID",
  "MEGAMIND_ORIGIN_SESSION", "MEGAMIND_OPEN_COMMAND_ID", "MEGAMIND_COMPANY", "MEGAMIND_ACCOUNT"];
const missing = "mm is missing — open Megamind: sign in and teams to install it.";
const old = "This mm is too old — run mm update for version 0.12.0 or newer.";
const signedOut = "You are signed out of mm — run mm login.";

// Only the two listing commands print and return. Leave the person's shell
// there for the exact follow-up commands mm prints, not a Desktop form.
function unix(key, args, root, background) {
  const prompt = key === "channels" || key === "approve";
  // Before the first resize hc answers OSC 11 with its headless background.
  // Wait briefly for the real pane before mm asks, including on a light theme.
  return ["/bin/sh", "-c", `initial=$(stty size 2>/dev/null)
unset ${marks.join(" ")}
export COLORFGBG="${background}"
if [ -n "$1" ]; then export MEGAMIND_HOME="$1"; fi
shift
export PATH="$HOME/.local/bin:$PATH"
stop() {
  [ -z "$1" ] || printf '%s\\n' "$1"
  printf '\\nPress Enter to close.'
  IFS= read -r answer
  exit 0
}
command -v mm >/dev/null || stop '${missing}'
version=$(mm version 2>/dev/null) || stop '${missing}'
printf '%s\\n' "$version" | awk -F. '
  /^v?[0-9]+[.][0-9]+[.][0-9]+/ {
    sub(/^v/, "")
    ok = $1+0 > 0 || $2+0 > 12 || ($2+0 == 12 && ($3+0 > 0 || $3 == "0"))
  }
  END {exit !ok}' || stop '${old}'
if mm status 2>/dev/null | grep -Eq '^Account:[[:space:]]+not signed in$'; then stop '${signedOut}'; fi
i=0
while [ -n "$initial" ] && [ "$i" -lt 40 ] && [ "$(stty size)" = "$initial" ]; do
  sleep 0.05
  i=$((i+1))
done
mm "$@" || stop
${key === "channels" ? "mm channels --help" : ""}
${prompt ? 'exec "${SHELL:-/bin/sh}" -i' : ""}`, "mm-terminal", root, ...args];
}

// Pass arbitrary file paths as data, never PowerShell syntax (even smart quotes).
const psText = (text) => /^[a-z-]+$/.test(text) ? `'${text}'` : `(-join [char[]]@(${text.split("").map(c => c.charCodeAt(0)).join(",")}))`;
function windows(key, args, root, background) {
  const prompt = key === "channels" || key === "approve";
  return ["powershell.exe", "-NoLogo", "-NoProfile", ...(prompt ? ["-NoExit"] : []), "-Command", `
$initial = $Host.UI.RawUI.WindowSize
${marks.map(k => `$env:${k} = $null`).join("\n")}
$env:COLORFGBG = '${background}'
${root ? `$env:MEGAMIND_HOME = ${psText(root)}` : ""}
$env:Path = (Join-Path $env:LOCALAPPDATA 'Programs\\Megamind') + ';' + $env:Path
function Stop-Mm($message) { if ($message) { Write-Host $message }; [void](Read-Host 'Press Enter to close'); exit }
if (!(Get-Command mm.exe -ErrorAction SilentlyContinue)) { Stop-Mm '${missing}' }
$v = (mm.exe version) -replace '^v',''
if ($v -notmatch '^(\\d+\\.\\d+\\.\\d+)' -or [version]$Matches[1] -lt [version]'0.12.0' -or $v -like '0.12.0-*') { Stop-Mm '${old}' }
if ((mm.exe status --json | ConvertFrom-Json).status.signed_in -eq $false) { Stop-Mm '${signedOut}' }
for ($i = 0; $i -lt 40 -and $Host.UI.RawUI.WindowSize -eq $initial; $i++) { Start-Sleep -Milliseconds 50 }
mm.exe ${args.map(psText).join(" ")}
if ($LASTEXITCODE -ne 0) { Stop-Mm }
${key === "channels" ? "mm.exe channels --help" : ""}`];
}

export function launch(space, key, { win, dark, root, client }) {
  const [, ...args] = doors[key];
  if (key === "gmail") args.push("--client", client);
  return ["run", "--json", "--bg", "--no-parent", "--label", `herdr.space=${space.id}`, "--label", `mm.terminal=${key}`,
    ...(space.folder ? ["--cwd", space.folder] : []), "--", ...(win ? windows : unix)(key, args, root, dark ? "15;0" : "0;15")];
}
