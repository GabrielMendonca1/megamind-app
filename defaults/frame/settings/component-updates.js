// Desktop releases use the native updater. These adapters only run on this
// computer; never use a project's cwd, remote machine or inherited shell input.
const site = "https://megamind.ogtecnologia.com.br";
const mmReleases = "https://github.com/GabrielMendonca1/megamind/releases";
const mmInstaller = `${mmReleases}/download/v0.6.0`; // these files never change; it installs any version
const agentRepo = "GabrielMendonca1/agent";
const versionPattern = /^v?\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[a-zA-Z0-9][a-zA-Z0-9.-]{0,31})?$/;

function version(value) {
  if (typeof value !== "string" || !versionPattern.test(value)) throw new Error("Invalid version");
  return value;
}

// Pin the bootstrap itself, not just the artifacts it verifies. Review both
// installers before changing these hashes. The signed release can vary.
// megamind/mods/mm-projects/mm-bootstrap.js keeps the same two hashes.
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

// mm 0.5.0 is the first that updates itself; an older one has no `mm update`.
export function selfUpdating(mm) {
  const [major, minor] = mm.replace(/^v/, "").split(/[.-]/).map(Number);
  return major > 0 || minor >= 5;
}

export function componentUpdates(platform, { exec, readTextFile, home }) {
  const win = platform === "windows";
  const powershell = (script, timeout) => command("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], timeout);
  async function command(program, args, timeout = 15000) {
    const result = await exec(program, args, { timeout });
    if (result.code !== 0) throw new Error("Command failed");
    return result.stdout.trim();
  }
  const get = (url) => command(win ? "curl.exe" : "/usr/bin/curl", [
    "-q", "-fsSL", "--proto", "=https", "--max-time", "12", "--max-filesize", "65536", url,
  ]);

  async function installed(id) {
    if (id === "mm") {
      const text = win
        ? await powershell(`& (Join-Path $env:LOCALAPPDATA 'Programs\\Megamind\\mm.exe') version; exit $LASTEXITCODE`)
        : await command(`${home()}/.local/bin/mm`, ["version"]);
      return { version: version(text) };
    }
    // `agent --version` reports Pi, not the Agent distribution. A local
    // overlay has no release tag; changing channels must be explicit.
    const active = JSON.parse(await readTextFile(`${home()}/.local/share/agent/active.json`));
    if (active?.release) {
      const { tag, repo, baseUrl } = active.release;
      return { version: version(tag), custom: repo !== agentRepo || Boolean(baseUrl) };
    }
    if (!active?.wrapper || !active.officialVersion) throw new Error("Missing Agent");
    return { local: true, version: `Local · Pi ${version(active.officialVersion)}` };
  }

  const mmUpdate = (args, timeout) => win
    ? powershell(`& (Join-Path $env:LOCALAPPDATA 'Programs\\Megamind\\mm.exe') update ${args.join(" ")}; exit $LASTEXITCODE`, timeout)
    : command(`${home()}/.local/bin/mm`, ["update", ...args], timeout);

  // `current` is the installed version.
  async function latest(id, current) {
    if (id === "mm" && selfUpdating(current)) {
      // mm knows where its releases are, and checks their signature: ask it, not a site.
      const said = await mmUpdate(["--check"], 30000);
      const offer = /: (\S+) is available/.exec(said);
      if (!offer && !/is up to date/.test(said)) throw new Error("Unknown answer");
      return offer ? version(offer[1]) : current;
    }
    if (id === "mm") return version(await get(`${mmReleases}/latest/download/latest`));
    if (id === "desktop") {
      const data = JSON.parse(await get(`${site}/app-releases/app/latest.json`));
      const target = win ? "windows-x86_64" : "macos-aarch64";
      const tag = version(data.version);
      if (data.targets?.[target]?.url !== archive(tag)) throw new Error("No desktop release");
      return tag;
    }
    const data = JSON.parse(await get(`https://github.com/${agentRepo}/releases/latest/download/latest.json`));
    if (data.schema !== 1 || data.repo !== agentRepo || !data.assets?.[win ? "win32-x64" : "darwin-arm64"]?.assetId) {
      throw new Error("No Agent release");
    }
    return version(data.tag);
  }

  // Only used for a source build. Never replace a developer's app in place.
  function archive(tag) {
    const target = win ? "windows-x86_64" : "macos-aarch64";
    return `${site}/app-releases/app/${version(tag)}/herdr-app-${target}.tar.gz`;
  }

  async function apply(id, offer) {
    const tag = version(offer.latest);
    if (id === "desktop") {
      if (win) await powershell(`Start-Process '${archive(tag)}'`);
      else await command("/usr/bin/open", [archive(tag)]);
      return;
    }
    // Don't replace a newer install or another channel after a stale check.
    const current = await installed(id);
    if (current.custom || current.version !== offer.version) throw new Error("Installation changed");
    if (id === "mm") {
      // "Update" asks a self-updating mm to do it now instead of reinstalling it.
      if (selfUpdating(current.version)) await mmUpdate([], 600000);
      else if (win) await powershell(`$env:MM_VERSION = '${tag}'\n${installWindows}`, 600000);
      else await command("/bin/sh", ["-c", installMac, "mm-install", tag], 600000);
    } else {
      // The Agent wrapper downloads and verifies its own signed artifacts.
      if (win) await powershell(`$env:AGENT_VERSION = '${tag}'; & (Join-Path $HOME '.local\\bin\\agent.cmd') update; exit $LASTEXITCODE`, 600000);
      else await command("/usr/bin/env", [`AGENT_VERSION=${tag}`, `${home()}/.local/bin/agent`, "update"], 600000);
    }
    const after = await installed(id);
    if (after.version.replace(/^v/, "") !== tag.replace(/^v/, "")) throw new Error("Version not confirmed");
    return after;
  }
  return { installed, latest, apply };
}
