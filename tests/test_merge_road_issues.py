import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tools.world.merge_road_issues import merge

ROOT = Path(__file__).resolve().parents[1]


class RoadIssueLedgerTests(unittest.TestCase):
    def test_pending_evidence_change_is_historized(self):
        issue = {
            "issue_id": "area/way-1/test",
            "priority": 1,
            "classification": "NEEDS_REVIEW",
            "status": "pending",
            "evidence": {"occurrences": 2},
            "required_action": "review",
            "acceptance": None,
        }
        prior = {
            "area_id": "area",
            "issues": [{
                **issue,
                "evidence": {"occurrences": 1},
                "first_seen_cycle": "A",
                "last_seen_cycle": "A",
                "history": [{"cycle": "A", "event": "detected", "evidence": {"occurrences": 1}}],
            }],
            "applied_corrections": [],
        }
        result = merge({"area_id": "area", "issues": [issue]}, prior, "B")
        current = result["issues"][0]
        self.assertEqual(current["evidence"], {"occurrences": 2})
        self.assertEqual(current["history"][-1]["event"], "evidence_updated")
        self.assertEqual(current["history"][-1]["before"], {"occurrences": 1})
        self.assertEqual(current["history"][-1]["after"], {"occurrences": 2})

    def test_missing_pending_issue_requires_confirmation(self):
        prior = {
            "area_id": "area",
            "issues": [{
                "issue_id": "area/way-1/test",
                "priority": 0,
                "classification": "NEEDS_REVIEW",
                "status": "pending",
                "evidence": {"occurrences": 1},
                "required_action": "review",
                "acceptance": None,
                "first_seen_cycle": "A",
                "last_seen_cycle": "A",
                "history": [],
            }],
            "applied_corrections": [],
        }
        result = merge({"area_id": "area", "issues": []}, prior, "B")
        current = result["issues"][0]
        self.assertEqual(current["status"], "not_observed_needs_confirmation")
        self.assertEqual(current["history"][-1]["event"], "not_observed")

    def test_resolved_issue_observed_again_reopens(self):
        prior = {
            "area_id": "area",
            "issues": [{
                "issue_id": "area/way-1/test",
                "priority": 0,
                "classification": "NEEDS_REVIEW",
                "status": "resolved",
                "evidence": {"occurrences": 1},
                "required_action": "review",
                "acceptance": {"cycle": "A"},
                "first_seen_cycle": "A",
                "last_seen_cycle": "A",
                "history": [],
            }],
            "applied_corrections": [],
        }
        active = [{
            "issue_id": "area/way-1/test",
            "priority": 1,
            "classification": "ERROR",
            "status": "pending",
            "evidence": {"occurrences": 3},
            "required_action": "recheck",
            "acceptance": None,
        }]
        result = merge({"area_id": "area", "issues": active}, prior, "B")
        current = result["issues"][0]
        self.assertEqual(current["status"], "pending")
        self.assertEqual(current["classification"], "ERROR")
        self.assertEqual(current["required_action"], "recheck")
        self.assertEqual(current["history"][-1]["event"], "observed_again")

    def test_duplicate_issue_id_fails_closed(self):
        # Duplicado no ledger fazia o último vencer e apagava a
        # resolução/histórico do primeiro na reescrita; na rede,
        # inventava evidence_updated entre as duas cópias.
        issue = {
            "issue_id": "area/way-1/test",
            "priority": 1,
            "classification": "ERROR",
            "status": "pending",
            "evidence": {"occurrences": 1},
            "required_action": "review",
        }
        prior = {
            "area_id": "area",
            "issues": [
                {**issue, "status": "resolved", "history": [{"event": "resolved"}]},
                {**issue, "history": []},
            ],
            "applied_corrections": [],
        }
        with self.assertRaisesRegex(ValueError, "duplicado em ledger"):
            merge({"area_id": "area", "issues": []}, prior, "B")
        with self.assertRaisesRegex(ValueError, "duplicado em rede"):
            merge(
                {"area_id": "area", "issues": [issue, {**issue, "evidence": {"occurrences": 9}}]},
                {"area_id": "area", "issues": [], "applied_corrections": []},
                "B",
            )

    def test_cli_duplicate_json_key_does_not_rewrite_ledger(self):
        # "issues":[...resolvido...],"issues":[] no json.loads cru
        # apagava o histórico inteiro e reescrevia o ledger vazio rc 0.
        with tempfile.TemporaryDirectory() as tmp:
            network = Path(tmp) / "network.json"
            ledger = Path(tmp) / "ledger.json"
            network.write_text('{"area_id":"area","issues":[]}', encoding="utf-8")
            original = (
                '{"area_id":"area","issues":[{"issue_id":"area/1","priority":1,'
                '"classification":"E","status":"resolved","evidence":{},'
                '"required_action":"x","history":[{"event":"resolved"}]}],'
                '"issues":[],"applied_corrections":[]}'
            )
            ledger.write_text(original, encoding="utf-8")
            proc = subprocess.run(
                [sys.executable, str(ROOT / "tools/world/merge_road_issues.py"),
                 "--network", str(network), "--ledger", str(ledger), "--cycle", "B"],
                capture_output=True, text=True,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("chave JSON duplicada", proc.stderr)
            self.assertEqual(ledger.read_text(encoding="utf-8"), original)


if __name__ == "__main__":
    unittest.main()
