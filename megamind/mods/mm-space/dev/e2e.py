"""End-to-end test of the mm-space panel against a temporary control plane, hub and mm built
from the megamind server checkout. Never touches the real ~/.config/megamind.

  PYTHONPATH=~/Projects/megamind-wt/mm-chat-api/e2e/directory GOTOOLCHAIN=go1.26.3 \
    python3 -B megamind/mods/mm-space/dev/e2e.py
"""
import contextlib, json, os, subprocess, tempfile
from pathlib import Path
from mm import MM
from run import P3, require, until

HERE = Path(__file__).resolve().parent
SLUG, PROJECT = 'arca-test', 'hello-world'

with tempfile.TemporaryDirectory(prefix='mm-space-e2e-') as tmp, contextlib.ExitStack() as stack:
    h = MM(Path(tmp), stack)
    h.build(('control', 'hub'), False); h.build_mm(); h.boot_control(); h.boot_ops_fixtures(); h.boot()
    try:
        h.mm_login()
    except AssertionError as e:  # newer control plane words the login output differently
        if str(e) != 'mm login did not report the account':
            raise
    until(lambda: h.companies().get(SLUG, {}).get('enrolled'), 'enrolled', 40)
    user = h.companies()[SLUG]['user']
    h.users = {SLUG: user}
    h.bearers = {SLUG: (h.root / 'accounts' / h.acc3 / 'companies' / f'{SLUG}.token').read_text().strip()}
    h.hub(h.client(), SLUG, 'POST', '/projects', token=h.bearers[SLUG], body={'repo_url': f'https://github.com/local-fixture/{PROJECT}'})
    folder = Path(tmp) / 'checkout'; folder.mkdir()
    h.mm('map', '--company', SLUG, PROJECT, str(folder))
    # The open ask lives in a project that is not mapped here, so it never opens an agent.
    h.hub(h.client(), SLUG, 'POST', '/projects', token=h.bearers[SLUG], body={'repo_url': 'https://github.com/local-fixture/ask-only'})
    h.item(SLUG, 'ask-only')
    ctx = json.dumps({'email': P3, 'slug': SLUG, 'user': user, 'project': PROJECT})
    proc = subprocess.Popen(['node', '--import', str(HERE / 'shims.mjs'), str(HERE / 'client.test.mjs')], text=True,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=os.environ | {'TEST_CTX': ctx, 'MEGAMIND_HOME': str(h.root)})
    line = proc.stdout.readline()
    require(line.startswith('READY'), f'client test: {line}')
    item = h.item(SLUG, PROJECT)  # mm should hand this to the subscribed App
    out, _ = proc.communicate(item + '\n', timeout=60)
    require(proc.returncode == 0, 'client test failed')
    require(f'INBOX {item}' in out, f'inbox_open item: {out}')
    result = h.command_result(SLUG, item)
    require(result.get('ok') is True and str(result.get('terminal_handle', '')).startswith('herdr-app:'), f'hub result {result}')
    print('PASS: mm-space panel (chat, spaces, asks, events, inbox_open)')
