"""启动前复核封存包。生产参数仍由包内入口逐项核验。"""
from pathlib import Path
import runpy

from render import verify_package

root = Path("/opt/erp4")
package = root / "package"
verify_package(package, {
    "operation": "TITLE",
    "game_id": "bead-bus2",
    "builder_id": "home_title",
    "version": 1,
    "source_sha256": (root / "source").read_text().strip(),
    "params": {},
})
runpy.run_path(str(package / "bake.py"), run_name="__main__")
