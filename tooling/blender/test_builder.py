"""用临时目录替代制作包，保证验证阶段不导入任何建模脚本。"""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from render import verify_package


class BuilderTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        identity = dict(game_id="test", builder_id="toy", version=1)
        spec = dict(**identity, params={"color": ["RED"], "box": "boolean"}, outputs={"ICON": {}},
                    entry="entry.py", files=["entry.py"])
        (self.root / "builder.json").write_text(json.dumps(spec))
        (self.root / "entry.py").write_text("raise RuntimeError('must not execute')")
        entries = [[f.name, f.stat().st_size, hashlib.sha256(f.read_bytes()).hexdigest()] for f in sorted(self.root.iterdir())]
        digest = hashlib.sha256(json.dumps(entries, separators=(",", ":")).encode()).hexdigest()
        self.request = dict(**identity, operation="BUILD", source_sha256=digest, params={"color": "RED", "box": False})

    def test_static_contract(self):
        self.assertEqual(verify_package(self.root, self.request)["version"], 1)
        verify_package(self.root, dict(self.request, operation="ICON", params={}))
        for update in (dict(game_id="other"), dict(builder_id="other"), dict(version=True), dict(version=2),
                       dict(operation="OTHER", params={}), dict(command="x"), dict(source_sha256="0"*64),
                       dict(params={"color": "RED", "box": 1}), dict(params={"color": "RED", "box": True, "extra": 1}),
                       dict(params={"color": "GREEN", "box": False}), dict(params={})):
            with self.subTest(update=update), self.assertRaises(ValueError):
                verify_package(self.root, dict(self.request, **update))

    def test_package_changed(self):
        extra = self.root / "extra.py"
        extra.write_bytes(b"")
        with self.assertRaises(ValueError):
            verify_package(self.root, self.request)
        extra.unlink()
        script = self.root / "entry.py"
        script.write_text("pass")
        with self.assertRaises(ValueError):
            verify_package(self.root, self.request)
        script.unlink()
        with self.assertRaises(ValueError):
            verify_package(self.root, self.request)
        script.symlink_to("builder.json")
        with self.assertRaises(ValueError):
            verify_package(self.root, self.request)
