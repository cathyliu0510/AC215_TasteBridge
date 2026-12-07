"""Offline GKE rendering, release preflight, and public smoke contracts."""

import base64
from email.message import Message
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
DEPLOY = ROOT / "deploy/kubernetes"
sys.path.insert(0, str(DEPLOY))
import render  # noqa: E402
import verify  # noqa: E402

BACKEND = "test-docker.pkg.dev/demo/apps/backend@sha256:" + "b" * 64
FRONTEND = "test-docker.pkg.dev/demo/apps/frontend@sha256:" + "f" * 64
ORIGIN = "https://read.example.org"
SETTINGS = {"PROJECT": "demo-project", "REGION": "us-central1", "CLUSTER": "desk",
            "PUBLIC_ORIGIN": ORIGIN, "GKE_STATIC_IP_NAME": "desk-ip",
            "BACKEND_IMAGE": BACKEND, "FRONTEND_IMAGE": FRONTEND}


def make_secret(dsn):
    return {"metadata": {"resourceVersion": "901"}, "data": {"url": base64.b64encode(dsn.encode()).decode()}}


class GkeInputs(unittest.TestCase):
    def test_validates_managed_certificate_name_and_digest_before_rendering(self):
        self.assertEqual(render.public_host(ORIGIN + "/"), "read.example.org")
        for value in ("http://read.example.org", "https://read.example.invalid", "https://localhost",
                      "https://1.2.3.4", "https://read.x", "https://read.2ab", "https://reader@read.example.org", ORIGIN + "/s",
                      ORIGIN + ":8080", ORIGIN + "?secret", ORIGIN + "#role", "https://" + "a" * 61 + ".org"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                render.public_host(value)
        for ref in (BACKEND[:-1], BACKEND + "1", "backend:latest", BACKEND.replace("sha256", "sha1")):
            with self.subTest(ref=ref), self.assertRaises(ValueError):
                render.image_entry("backend", ref)
        with self.assertRaises(ValueError):
            render.check_target(ORIGIN, "not an address name")

    def test_preflight_checks_tls_and_optional_ca_without_printing_the_dsn(self):
        base = "postgresql://reader:private-password@db.example.org/books"
        self.assertEqual(render.secret_version(make_secret(base + "?sslmode=verify-full")), "901")
        for dsn in (base, base + "?sslmode=disable", base + "?sslmode=verify-full\n",
                    "file:private-password", "postgresql://reader:private-password@bad:port/db?sslmode=verify-full"):
            with self.subTest(), self.assertRaises(ValueError) as caught:
                render.secret_version(make_secret(dsn))
            self.assertNotIn("private-password", str(caught.exception))
        private_ca = make_secret(base + "?sslmode=verify-full&sslrootcert=" + render.CA_FILE)
        with self.assertRaisesRegex(ValueError, "needs ca.crt"):
            render.secret_version(private_ca)
        private_ca["data"]["ca.crt"] = base64.b64encode(b"local test CA").decode()
        self.assertEqual(render.secret_version(private_ca), "901")

    @unittest.skipUnless(shutil.which("kubectl") and importlib.util.find_spec("yaml"),
                         "requires kubectl and the repository's locked Python environment")
    def test_render_pins_the_model_app_and_connects_one_private_db_and_one_https_route(self):
        import yaml
        env = dict(os.environ, **SETTINGS, SECRET_VERSION="901", KUBECONFIG="/nonexistent-review-config")
        result = subprocess.run(["bash", str(DEPLOY / "deploy.sh"), "render"], env=env, check=True,
                                text=True, capture_output=True)
        resources = {(doc["kind"], doc["metadata"]["name"]): doc for doc in yaml.safe_load_all(result.stdout)}
        self.assertEqual({r["metadata"].get("namespace") for r in resources.values()}, {"tastebridge"})
        self.assertNotIn("read.example.invalid", result.stdout)
        self.assertNotRegex(result.stdout, r"postgresql://|kind: (?:Secret|StatefulSet|Namespace)")
        backend = resources["Deployment", "backend"]["spec"]
        self.assertEqual(backend["replicas"], 2)
        self.assertEqual(resources["HorizontalPodAutoscaler", "backend"]["spec"]["minReplicas"], 2)
        self.assertEqual(resources["HorizontalPodAutoscaler", "backend"]["metadata"]["labels"]["app.kubernetes.io/name"],
                         "backend")
        self.assertEqual(backend["template"]["metadata"]["annotations"]["tastebridge.io/database-secret-version"], "901")
        api = backend["template"]["spec"]["containers"][0]
        self.assertEqual(api["image"], BACKEND)
        self.assertEqual(api["readinessProbe"]["httpGet"]["path"], "/ready")
        self.assertEqual(api["livenessProbe"]["httpGet"]["path"], "/health")
        env = {item["name"]: item for item in api["env"]}
        self.assertEqual(env["SESSION_DATABASE_URL"]["valueFrom"]["secretKeyRef"],
                         {"name": "tastebridge-session-database", "key": "url"})
        self.assertEqual(env["REQUIRE_SHARED_SESSIONS"]["value"], "1")
        frontend = resources["Deployment", "frontend"]["spec"]["template"]["spec"]["containers"][0]
        self.assertEqual(frontend["image"], FRONTEND)
        self.assertIn({"name": "REQUIRE_HTTPS", "value": "1"}, frontend["env"])
        service = resources["Service", "frontend"]
        self.assertEqual(service["spec"]["type"], "ClusterIP")
        annotations = service["metadata"]["annotations"]
        self.assertEqual(json.loads(annotations["cloud.google.com/neg"]), {"ingress": True})
        checker = resources["BackendConfig", json.loads(annotations["cloud.google.com/backend-config"])["default"]]
        self.assertEqual(checker["spec"]["healthCheck"]["port"], frontend["ports"][0]["containerPort"])
        ingress = resources["Ingress", "tastebridge"]
        self.assertEqual(ingress["metadata"]["annotations"]["kubernetes.io/ingress.global-static-ip-name"], "desk-ip")
        cert = resources["ManagedCertificate", ingress["metadata"]["annotations"]["networking.gke.io/managed-certificates"]]
        self.assertEqual(cert["spec"]["domains"], [ingress["spec"]["rules"][0]["host"]])
        self.assertEqual(cert["spec"]["domains"], ["read.example.org"])
        redirect = ingress["metadata"]["annotations"]["networking.gke.io/v1beta1.FrontendConfig"]
        self.assertTrue(resources["FrontendConfig", redirect]["spec"]["redirectToHttps"]["enabled"])


class GkePreflight(unittest.TestCase):
    def run_command(self, action="preflight", **overrides):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            calls = directory / "calls"
            caller_config = directory / "caller-kubeconfig"
            caller_config.write_text("unchanged")
            script = """import json, os, sys
from pathlib import Path
name, args = Path(sys.argv[0]).name, sys.argv[1:]
with open(os.environ["TB_TEST_CALLS"], "a") as out:
    out.write(json.dumps([name, args, os.environ["KUBECONFIG"]]) + "\\n")
if name == "gcloud" and args[:3] == ["container", "clusters", "get-credentials"]:
    Path(os.environ["KUBECONFIG"]).write_text("private target")
elif name == "gcloud" and args[:3] == ["compute", "addresses", "describe"]:
    print(json.dumps({"addressType": "EXTERNAL", "address": "203.0.113.8"}))
elif name == "kubectl" and "current-context" in args:
    print(os.environ.get("TB_TEST_CONTEXT", "gke_demo-project_us-central1_desk"))
elif name == "kubectl" and "secret" in args:
    print(os.environ["TB_TEST_SECRET"])
elif name == "kubectl" and "managedcertificate" in args:
    print(os.environ.get("TB_TEST_DOMAIN", ""))
elif name == "kubectl" and args[0] == "kustomize" and os.environ.get("TB_TEST_KUBECTL"):
    os.execv(os.environ["TB_TEST_KUBECTL"], [os.environ["TB_TEST_KUBECTL"], *args])
elif name == "kubectl" and "apply" in args and "--dry-run=server" in args:
    sys.exit(int(os.environ.get("TB_TEST_ADMISSION", "0")))
elif name == "kubectl" and "apply" in args and "app.kubernetes.io/name=backend" in args:
    sys.exit(0)
elif name == "kubectl" and "rollout" in args and "deployment/backend" in args:
    sys.exit(int(os.environ.get("TB_TEST_BACKEND_READY", "0")))
else:
    sys.exit("Unexpected external operation: " + name + " " + " ".join(args))
"""
            for name in ("gcloud", "kubectl", "gke-gcloud-auth-plugin", "docker"):
                path = directory / name
                path.write_text("#!" + sys.executable + "\n" + script)
                path.chmod(0o755)
            env = dict(os.environ, **SETTINGS)
            env.update(PATH=str(directory) + os.pathsep + os.environ["PATH"], KUBECONFIG=str(caller_config),
                       TB_TEST_KUBECTL=shutil.which("kubectl") or "", TB_TEST_CALLS=str(calls),
                       TB_TEST_SECRET=json.dumps(make_secret("postgresql://user:private-password@db/app?sslmode=verify-full")))
            env.update(overrides)
            reply = subprocess.run(["bash", str(DEPLOY / "deploy.sh"), action], env=env, capture_output=True, text=True)
            history = [json.loads(line) for line in calls.read_text().splitlines()] if calls.exists() else []
            self.assertEqual(caller_config.read_text(), "unchanged")
            for name, args, private_config in history:
                self.assertNotEqual(private_config, str(caller_config))
                if name == "kubectl" and args[0] != "kustomize" and "current-context" not in args:
                    self.assertIn("--context", args)
                    self.assertEqual(args[args.index("--context") + 1], "gke_demo-project_us-central1_desk")
                    self.assertEqual(args[args.index("--namespace") + 1], "tastebridge")
            self.assertNotIn("private-password", reply.stdout + reply.stderr + str(history))
            return reply, history

    def test_checks_origin_and_override_images_before_cloud_access(self):
        for bad in ({"PUBLIC_ORIGIN": "http://read.example.org"}, {"FRONTEND_IMAGE": "frontend:latest"}):
            result, calls = self.run_command("deploy", **bad)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(calls, [])

    def test_wrong_context_stops_before_cluster_access(self):
        result, calls = self.run_command("deploy", TB_TEST_CONTEXT="kind-development")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Unexpected Kubernetes context", result.stderr)
        self.assertFalse(any("secret" in args or "apply" in args for _, args, _ in calls))

    def test_missing_secret_blocks_even_the_build(self):
        result, calls = self.run_command("deploy", TB_TEST_SECRET="{}", FRONTEND_IMAGE="", BACKEND_IMAGE="")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("tastebridge-session-database", result.stderr)
        self.assertFalse(any(name == "docker" or "apply" in args for name, args, _ in calls))

    def test_existing_certificate_cannot_be_overwritten_with_a_new_domain(self):
        result, calls = self.run_command("deploy", TB_TEST_DOMAIN="previous.example.org")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("certificate migration", result.stderr)
        self.assertFalse(any("apply" in args for _, args, _ in calls))

    @unittest.skipUnless(shutil.which("kubectl"), "requires kubectl for offline Kustomize")
    def test_server_admission_receives_rendered_release_before_any_apply(self):
        result, calls = self.run_command()
        self.assertEqual(result.returncode, 0, result.stderr)
        actions = [args for _, args, _ in calls if "apply" in args]
        self.assertEqual(len(actions), 1)
        self.assertIn("--dry-run=server", actions[0])
        result, calls = self.run_command("deploy", TB_TEST_ADMISSION="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(all("--dry-run=server" in args for _, args, _ in calls if "apply" in args))

    @unittest.skipUnless(shutil.which("kubectl"), "requires kubectl for offline Kustomize")
    def test_failed_backend_rollout_keeps_existing_frontend_and_public_route(self):
        result, calls = self.run_command("deploy", TB_TEST_BACKEND_READY="1")
        self.assertNotEqual(result.returncode, 0)
        actions = [args for _, args, _ in calls if "apply" in args and "--dry-run=server" not in args]
        self.assertEqual(len(actions), 1)
        self.assertIn("app.kubernetes.io/name=backend", actions[0])


class PublicSmoke(unittest.TestCase):
    def test_checks_the_public_ip_tls_redirect_and_all_three_private_routes(self):
        desk = verify.PublicDesk("read.example.org")
        address = "203.0.113.8"
        headers = Message()
        headers["Content-Type"] = "text/html; charset=utf-8"
        headers["Referrer-Policy"] = "no-referrer"
        redirect = Message()
        redirect["Location"] = ORIGIN + "/join"
        with patch("socket.getaddrinfo", return_value=[(None, None, None, None, (address, 443))]), \
                patch.object(desk, "request", side_effect=[(301, redirect, b"")] + [(200, headers, b"")] * 3) as req, \
                patch.object(desk, "api", return_value={"status": "ok", "sessions": "postgresql"}):
            desk.check_routing(address)
            self.assertEqual([call.args[0] for call in req.call_args_list], ["/join", "/join", "/mine", "/s"])
            self.assertEqual(req.call_args_list[0].kwargs, {"method": "HEAD", "https": False})
        with patch("socket.getaddrinfo", return_value=[(None, None, None, None, ("203.0.113.9", 443))]), \
                patch.object(desk, "request") as req, self.assertRaisesRegex(ValueError, "Public DNS"):
            desk.check_routing(address)
        req.assert_not_called()

    @unittest.skipUnless(importlib.util.find_spec("fastapi"), "requires the repository's locked backend dependencies")
    def test_operator_two_reader_probe_through_real_api_with_disposable_db(self):
        from fastapi.testclient import TestClient
        sys.path.insert(0, str(ROOT / "src/backend"))
        from app.config import DEFAULT_ARTIFACT_DIR, Settings
        from app.main import create_app

        with tempfile.TemporaryDirectory() as tmp:
            settings = Settings(str(DEFAULT_ARTIFACT_DIR), Path(tmp) / "feedback", ("*",), str(Path(tmp) / "db"))
            with TestClient(create_app(settings)) as client:
                def api(path, body=None, token=None):
                    headers = {"Authorization": "Bearer " + token} if token else {}
                    response = (client.get(path, headers=headers) if body is None else
                                client.post(path, json=body, headers=headers))
                    response.raise_for_status()
                    return response.json()
                ids = [book["book_id"] for book in api("/books/search?q=the&limit=10")]
                verify.verify_pair(api, ids, api("/health")["artifact_fingerprint"])


if __name__ == "__main__":
    unittest.main()
