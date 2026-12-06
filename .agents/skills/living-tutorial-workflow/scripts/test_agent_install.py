#!/usr/bin/env python3
"""Offline registration and role parity regression tests."""
import tempfile
import unittest
from pathlib import Path
from install_agent import ROOT, HOSTS, install

class AgentInstallTests(unittest.TestCase):
    def test_role_parity(self):
        role = (ROOT / "agents/tutorial-creator.md").read_text().strip()
        for host, (src, _) in HOSTS.items():
            text = (ROOT / src).read_text()
            self.assertIn(role, text, host)
            self.assertIn("tutorial-creator", text)
        self.assertIn("skills:\n  - living-tutorial-workflow", (ROOT / HOSTS["claude-code"][0]).read_text())
        self.assertIn("mode: subagent", (ROOT / HOSTS["opencode"][0]).read_text())

    def test_registration(self):
        for host, (src, dest) in HOSTS.items():
            with self.subTest(host=host), tempfile.TemporaryDirectory() as d:
                root = Path(d)
                self.assertIn("Would install", install(host, root, True))
                self.assertFalse((root / dest).exists())
                self.assertIn("Installed", install(host, root))
                self.assertEqual((root / dest).read_bytes(), (ROOT / src).read_bytes())
                self.assertIn("Already installed", install(host, root))
                (root / dest).write_text("custom user configuration")
                with self.assertRaises(FileExistsError):
                    install(host, root)
                self.assertEqual((root / dest).read_text(), "custom user configuration")

    def test_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as outside:
            root = Path(d)
            try:
                (root / ".claude").symlink_to(outside, target_is_directory=True)
            except OSError:
                self.skipTest("Symlink unavailable")
            with self.assertRaises(ValueError):
                install("claude-code", root)
            self.assertEqual(list(Path(outside).iterdir()), [])

if __name__ == "__main__":
    unittest.main(verbosity=2)
