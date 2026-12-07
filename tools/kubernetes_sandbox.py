"""Build/install TasteBridge into one owned namespace of an explicitly local kind cluster.

No gcloud, registries, load balancers or paid resources. Uses a private kubeconfig.
Run with the backend Python environment; see deploy/kubernetes/README.md.
"""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / ".integration-runtime/kubernetes"
NAMESPACE = "tb-remote-review"
MARKER = "tastebridge-remote-review"


def run(args, *, data=None, env=None, capture=False):
    result = subprocess.run(args, input=data, text=True, check=True, cwd=ROOT,
                            env=env, stdout=subprocess.PIPE if capture else None)
    return result.stdout if capture else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cluster", required=True, help="Existing local kind cluster name")
    parser.add_argument("--docker-context", required=True, help="Local Docker Unix-socket context")
    parser.add_argument("--artifact-dir", type=Path, default=ROOT / "src/backend/sample_artifacts")
    parser.add_argument("--skip-build", action="store_true", help="Reuse locally built review images")
    parser.add_argument("--cleanup", action="store_true", help="Delete only the owned disposable review namespace")
    args = parser.parse_args()
    RUNTIME.mkdir(parents=True, exist_ok=True)
    endpoint = run(["docker", "context", "inspect", args.docker_context, "--format", "{{.Endpoints.docker.Host}}"], capture=True).strip()
    if not endpoint.startswith("unix://"):
        raise SystemExit("This sandbox requires a local Docker Unix socket")
    env = {**os.environ, "DOCKER_HOST": endpoint, "DOCKER_CONTEXT": args.docker_context}
    clusters = run(["kind", "get", "clusters"], env=env, capture=True).splitlines()
    if args.cluster not in clusters:
        raise SystemExit("Choose an existing local kind cluster (this script creates no cluster or cloud resources)")
    config = RUNTIME / "kubeconfig"
    config.write_text(run(["kind", "get", "kubeconfig", "--name", args.cluster], env=env, capture=True))
    config.chmod(0o600)
    context = f"kind-{args.cluster}"
    kube = ["kubectl", "--kubeconfig", str(config), "--context", context]
    current = json.loads(run([*kube, "config", "view", "--minify", "-o", "json"], capture=True))
    server = current["clusters"][0]["cluster"]["server"]
    if urlsplit(server).hostname not in ("127.0.0.1", "localhost", "::1"):
        raise SystemExit("Refusing a Kubernetes API outside loopback")
    namespace = json.loads(run([*kube, "get", "namespace", NAMESPACE, "--ignore-not-found", "-o", "json"], capture=True) or "null")
    if namespace and namespace["metadata"].get("labels", {}).get("tastebridge-review-owner") != MARKER:
        raise SystemExit("The review namespace exists without our ownership label; refusing to modify it")
    if args.cleanup:
        if namespace:
            run([*kube, "delete", "namespace", NAMESPACE, "--wait=true", "--timeout=120s"])
        return
    if not namespace:
        run([*kube, "create", "-f", "-"], data=json.dumps({"apiVersion": "v1", "kind": "Namespace", "metadata": {"name": NAMESPACE, "labels": {"tastebridge-review-owner": MARKER}}}))
    ns = [*kube, "-n", NAMESPACE]
    exists = run([*ns, "get", "secret", "tastebridge-session-database", "--ignore-not-found", "-o", "name"], capture=True).strip()
    if not exists:
        password = secrets.token_urlsafe(24)
        secret = {"apiVersion": "v1", "kind": "Secret", "metadata": {"name": "tastebridge-session-database", "namespace": NAMESPACE}, "type": "Opaque", "stringData": {"password": password, "url": f"postgresql://tastebridge:{password}@sessions-db:5432/tastebridge"}}
        run([*ns, "create", "-f", "-"], data=json.dumps(secret))
    docker = ["docker", "--context", args.docker_context]
    if not args.skip_build:
        run([*docker, "build", "-t", "tastebridge-remote-base:review", "src/backend"])
        model = RUNTIME / "model"
        model.mkdir(exist_ok=True)
        for name in ("books.json", "meta.json", "item_embeddings.npy", "coords_2d.npy"):
            shutil.copy2(args.artifact_dir / name, model / name)
        (model / "Dockerfile").write_text("FROM tastebridge-remote-base:review\nCOPY books.json meta.json item_embeddings.npy coords_2d.npy /artifacts/current/\nENV ARTIFACT_DIR=/artifacts/current FEEDBACK_PATH=/dev/stdout PORT=9000\n")
        run([*docker, "build", "-t", "tastebridge-remote-backend:review", str(model)])
        run([*docker, "build", "-t", "tastebridge-remote-frontend:review", "frontend/prototype"])
        run([*docker, "pull", "postgres:17"])
    # Docker's containerd image store may retain an unpulled multiarch index.
    # Export only this local platform, avoiding kind's all-platforms import error.
    platform = run([*docker, "version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"], capture=True).strip()
    archive = RUNTIME / "review-images.tar"
    run([*docker, "image", "save", "--platform", platform, "-o", str(archive), "tastebridge-remote-backend:review", "tastebridge-remote-frontend:review", "postgres:17"])
    run(["kind", "load", "image-archive", "--name", args.cluster, str(archive)], env=env)
    rendered = run([*kube, "kustomize", "deploy/kubernetes/overlays/sandbox"], capture=True)
    (RUNTIME / "sandbox.yaml").write_text(rendered)
    run([*kube, "apply", "--dry-run=server", "-f", "-"], data=rendered)
    run([*kube, "apply", "-f", "-"], data=rendered)
    run([*ns, "rollout", "status", "statefulset/sessions-db", "--timeout=180s"])
    for name in ("backend", "frontend"):
        # The review tag is mutable locally; force new pods when rebuilding it.
        run([*ns, "rollout", "restart", f"deployment/{name}"])
        run([*ns, "rollout", "status", f"deployment/{name}", "--timeout=240s"])
    summary = json.loads(run([*ns, "get", "pods,pvc,deployments,services", "-o", "json"], capture=True))
    (RUNTIME / "installed.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"Installed only {NAMESPACE} in {context}; private kubeconfig: {config}")
    print(f"Preview: kubectl --kubeconfig {config} --context {context} -n {NAMESPACE} port-forward service/frontend 14276:80 --address 127.0.0.1")


if __name__ == "__main__":
    main()
