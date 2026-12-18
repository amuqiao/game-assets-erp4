"""固定入口协议的纯单元测试，不启动 Blender。"""
import importlib.util
import json
from pathlib import Path
import struct
import unittest

spec = importlib.util.spec_from_file_location("render", Path(__file__).with_name("render.py"))
render = importlib.util.module_from_spec(spec)
spec.loader.exec_module(render)
RECIPE = {
    "version": 1, "purpose": "preview", "projection": "orthographic",
    "yaw_deg": -45, "pitch_deg": 20, "light": "studio", "width": 128,
    "height": 96, "transparent": True,
}


def glb(document):
    raw = json.dumps(document).encode()
    raw += b" " * (-len(raw) % 4)
    return struct.pack("<5I", 0x46546C67, 2, len(raw) + 32, len(raw), 0x4E4F534A) + raw + struct.pack("<2I", 4, 0x004E4942) + b"\0" * 4


class InputTests(unittest.TestCase):
    def test_recipe_accepts_both_camera_types(self):
        for projection in ("orthographic", "perspective"):
            expected = {**RECIPE, "projection": projection}
            self.assertEqual(render.validate_recipe(json.dumps(expected).encode()), expected)

    def test_recipe_rejects_types_unknown_fields_and_limits(self):
        for fields in ({"version": True}, {"transparent": 1}, {"width": 0}, {"height": 4097},
                       {"yaw_deg": float("inf")}, {"pitch_deg": -91}, {"purpose": "bake"},
                       {"script": "code"}, {"width": True}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                render.validate_recipe(json.dumps({**RECIPE, **fields}).encode())
        with self.assertRaises(ValueError):
            render.validate_recipe(b" " * (render.MAX_RECIPE + 1))
        with self.assertRaises(ValueError):
            render.validate_recipe(b'{"version":1,"version":1}')

    def test_glb_accepts_self_contained_container(self):
        render.validate_glb(glb({"asset": {"version": "2.0"}}))

    def test_glb_rejects_outer_length_and_external_references(self):
        for doc in ({"buffers": [{"uri": "https://example.com/a.bin"}]},
                    {"images": [{"uri": "file:///etc/passwd"}]},
                    {"extensionsUsed": ["KHR_materials_unlit"]},
                    {"x": float("nan")}):
            with self.subTest(doc=doc), self.assertRaises(ValueError):
                render.validate_glb(glb(doc))
        raw = glb({"asset": {"version": "2.0"}})
        for bad in (b"not GLB", raw[:-1], raw + b"x"):
            with self.assertRaises(ValueError):
                render.validate_glb(bad)

    def test_glb_rejects_deep_json(self):
        document = {}
        for _ in range(66):
            document = {"x": document}
        with self.assertRaises(ValueError):
            render.validate_glb(glb(document))


if __name__ == "__main__":
    unittest.main()
