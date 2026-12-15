"""Run: python -m unittest discover tests"""
import importlib
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)


def make_app(token="secret-token"):
    tmp = tempfile.mkdtemp()
    os.environ["DATA_DIR"] = tmp
    os.environ["ADMIN_TOKEN"] = token
    os.environ["RATE_LIMIT_PER_MIN"] = "5"
    import app as app_module
    importlib.reload(app_module)
    return app_module.app.test_client()


PAYLOAD = {
    "event": "calculate", "sessionId": "s1", "lang": "ru",
    "inputs": {"assays": {"cu": 22, "au": 1.4, "ag": 87}, "terms": {"tc": 0}, "logistics": {}},
    "results": {"perDmt": {"net": 3000.5}, "totals": {"usd": 90015000}},
}


class ApiTest(unittest.TestCase):
    def test_save_is_not_echoed_and_admin_is_protected(self):
        c = make_app()
        r = c.post("/api/calculations", json=PAYLOAD)
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.get_json(), {"ok": True})
        # no public way to read stored data
        self.assertEqual(c.get("/api/calculations").status_code, 405)
        self.assertEqual(c.get("/admin/api/calculations").status_code, 404)
        self.assertEqual(c.get("/admin/export.csv?token=wrong").status_code, 404)
        # admin can read with token
        r = c.get("/admin/api/calculations", headers={"Authorization": "Bearer secret-token"})
        self.assertEqual(r.status_code, 200)
        rows = r.get_json()
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]["net_usd_dmt"], 3000.5)
        self.assertEqual(rows[0]["inputs"]["assays"]["cu"], 22)
        csv = c.get("/admin/export.csv", headers={"Authorization": "Bearer secret-token"})
        self.assertEqual(csv.status_code, 200)
        self.assertIn("net_usd_dmt", csv.get_data(as_text=True))

    def test_bad_payload_and_rate_limit(self):
        c = make_app()
        self.assertEqual(c.post("/api/calculations", json={"x": 1}).status_code, 400)
        codes = [c.post("/api/calculations", json=PAYLOAD).status_code for _ in range(6)]
        self.assertIn(429, codes)

    def test_admin_disabled_without_token(self):
        c = make_app(token="")
        self.assertEqual(c.get("/admin").status_code, 404)
        self.assertEqual(c.get("/admin/stats").status_code, 404)

    def test_index_served(self):
        c = make_app()
        r = c.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertIn(b"calc.js", r.data)


if __name__ == "__main__":
    unittest.main()
