import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("serve", ROOT / "serve.py")
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)


def test_other_computers_only_get_the_page():
    ok = lambda p: serve.shared(ROOT / p, ROOT)
    assert ok("web/index.html") and ok("web/js/app.js") and ok("web") and ok("scenario.json")
    assert not any(ok(p) for p in (".git/config", "serve.py", "web/../serve.py", ".venv/bin/python", "web/.env", "", "webx/a"))
