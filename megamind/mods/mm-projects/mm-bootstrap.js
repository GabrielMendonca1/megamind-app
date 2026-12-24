// mm 0.5.0 and later update themselves (megamind: node/internal/update, docs/mm-releases.md).
// An older mm cannot, so the Desktop installs a self-updating release once, through the
// official installer pinned by hash, and from then on leaves mm alone: one mm on disk, at the
// installer's path, updated by itself. Nobody copies a command. Only this computer is touched.
import { exec, home, window, shared, setShared } from "herdr";
import { join } from "path";

export const SELF_UPDATING = "0.5.0";
const mmReleases = "https://github.com/GabrielMendonca1/megamind/releases";
const mmInstaller = `${mmReleases}/download/v0.6.0`; // these files never change; it installs any version
const EVERY = 6 * 60 * 60 * 1000; // a failed attempt is retried at most every 6 h
const versionPattern = /^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-([a-zA-Z0-9][a-zA-Z0-9.-]{0,31}))?$/;

// Same bootstrap and hashes as defaults/frame/settings/component-updates.js: change both together.
const installMac = `set -eu
file=$(mktemp)
trap 'rm -f "$file"' EXIT
/usr/bin/curl -q -fsS -L --proto '=https' --proto-redir '=https' --max-redirs 3 --max-time 30 -o "$file" ${mmInstaller}/install.sh
hash=$(/usr/bin/shasum -a 256 "$file")
[ "\${hash%% *}" = 6ea59b20057f5ab62d963c93ca6b96349b0e3bde125fdd4d6838c9d558f79725 ] || exit 42
unset MM_BASE_URL MM_TEST_PUBLIC_KEY MM_NO_AUTOSTART
MM_VERSION="$1" /bin/sh "$file"`;

const installWindows = `$ErrorActionPreference = 'Stop'
$file = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString() + '.ps1')
try {
  Invoke-WebRequest -UseBasicParsing -MaximumRedirection 3 -TimeoutSec 30 -Uri '${mmInstaller}/install.ps1' -OutFile $file
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne '6fe2e1158f82fc0ee418eb7b80aa9cc3b9fb508b3000d65f49758f81a065c19a') { exit 42 }
  $env:MM_BASE_URL = $env:MM_TEST_PUBLIC_KEY = $env:MM_NO_AUTOSTART = $null
  & $file
} finally { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }`;

// a < b for release versions; a pre-release sorts before its release. Invalid: null.
export function older(a, b) {
  const x = versionPattern.exec(a ?? ""), y = versionPattern.exec(b ?? "");
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i]);
  if (x[4] === y[4]) return false;
  if (!x[4] || !y[4]) return Boolean(x[4]);
  return x[4] < y[4];
}

const powershell = (script, timeout) => exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout });

async function installed(win) {
  const r = win
    ? await powershell("$mm = Join-Path $env:LOCALAPPDATA 'Programs\\Megamind\\mm.exe'; if (!(Test-Path -LiteralPath $mm -PathType Leaf)) { exit 3 }; & $mm version; exit $LASTEXITCODE", 20000)
    : await exec(join(home(), ".local", "bin", "mm"), ["version"], { timeout: 10000 });
  return r.code === 0 ? r.stdout.trim() : null;
}

// "unsupported" | "recent" | "missing" | "self" | "waiting" | "installed" | "failed"
export async function ensureSelfUpdatingMm() {
  const platform = window()?.platform;
  if (platform !== "macos" && platform !== "windows") return "unsupported";
  const win = platform === "windows";
  if (Date.now() - (shared("mm.bootstrap")?.at ?? 0) < EVERY) return "recent";
  setShared("mm.bootstrap", { at: Date.now() });
  try {
    const current = await installed(win).catch(() => null);
    if (!current) return "missing"; // mm-onboard installs it; a foreign file is left alone
    if (older(current, SELF_UPDATING) !== true) return "self"; // it updates itself (or is a dev build)
    const r = await exec(win ? "curl.exe" : "/usr/bin/curl", ["-q", "-fsSL", "--proto", "=https", "--proto-redir", "=https", "--max-redirs", "3", "--max-time", "12", "--max-filesize", "128", `${mmReleases}/latest/download/latest`], { timeout: 20000 });
    const latest = r.code === 0 ? r.stdout.trim() : "";
    if (older(latest, SELF_UPDATING) !== false) return "waiting"; // not published yet
    const done = win
      ? await powershell(`$env:MM_VERSION = '${latest}'\n${installWindows}`, 600000)
      : await exec("/bin/sh", ["-c", installMac, "mm-bootstrap", latest], { timeout: 600000 });
    return done.code === 0 ? "installed" : "failed";
  } catch {
    return "failed";
  }
}
