"""Render the GKE release offline and validate inputs used by deploy.sh."""

import argparse
import base64
import binascii
import ipaddress
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
SECRET = "tastebridge-session-database"
CA_FILE = "/var/run/tastebridge/postgres/ca.crt"
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
COMPONENT = r"[a-z0-9]+(?:(?:[.]|_{1,2}|-+)[a-z0-9]+)*"
IMAGE = re.compile(rf"({LABEL}(?:\.{LABEL})*(?::[0-9]+)?(?:/{COMPONENT})+)@(sha256:[0-9a-f]{{64}})")


def public_host(origin):
    match = re.fullmatch(r"https://([a-z0-9.-]+)/?", origin.lower())
    if match:
        host = match[1]
        labels = host.split(".")
        if (len(host) <= 63 and len(labels) >= 2 and all(re.fullmatch(LABEL, s) for s in labels)
                and re.fullmatch(r"[a-z][a-z0-9-]*[a-z0-9]", labels[-1])
                and labels[-1] not in {"local", "localhost", "test", "example", "invalid"}):
            return host
    raise ValueError("PUBLIC_ORIGIN must be https:// followed by your public DNS name (up to 63 characters)")


def check_target(origin, address_name):
    if not re.fullmatch(r"[a-z](?:[-a-z0-9]{0,61}[a-z0-9])?", address_name):
        raise ValueError("GKE_STATIC_IP_NAME must name a reserved global IPv4 address")
    return public_host(origin)


def image_entry(name, ref):
    match = IMAGE.fullmatch(ref)
    if not match:
        raise ValueError(f"{name} must use registry/repository@sha256: followed by 64 lowercase hex digits")
    return {"name": name, "newName": match[1], "digest": match[2]}


def secret_version(secret):
    """Return rollout metadata only. The DSN comes from stdin and must never appear in errors."""
    try:
        data = secret["data"]
        dsn = base64.b64decode(data["url"], validate=True).decode()
        parts = urlsplit(dsn)
        if (dsn != dsn.strip() or any(ord(c) < 32 for c in dsn)
                or parts.scheme not in {"postgresql", "postgres"}
                or not parts.hostname or len(parts.path) < 2 or parts.fragment):
            raise ValueError
        # Accessing .port also validates an explicitly supplied port.
        _ = parts.port
        version = secret["metadata"]["resourceVersion"]
        if not isinstance(version, str) or not version:
            raise ValueError
    except (KeyError, TypeError, ValueError, binascii.Error) as error:
        raise ValueError(f"Secret {SECRET} needs a single-line PostgreSQL connection URI in key url") from error
    params = parse_qs(parts.query, keep_blank_values=True)
    if params.get("sslmode") != ["verify-full"]:
        raise ValueError("The direct GKE database connection requires sslmode=verify-full and a trusted CA")
    if params.get("sslrootcert") == [CA_FILE] and not data.get("ca.crt"):
        raise ValueError(f"Secret {SECRET} needs ca.crt for the configured sslrootcert path")
    return version


def static_address(resource):
    if resource.get("addressType") != "EXTERNAL" or resource.get("networkTier", "PREMIUM") != "PREMIUM":
        raise ValueError("Use a global external Premium Tier IPv4 address for the GKE Ingress")
    try:
        return str(ipaddress.IPv4Address(resource["address"]))
    except (ValueError, KeyError) as error:
        raise ValueError("The reserved Ingress address must have an IPv4 address") from error


def overlay(host, address_name, images, secret_revision):
    backend = {
        "apiVersion": "apps/v1", "kind": "Deployment", "metadata": {"name": "backend"},
        "spec": {"template": {"spec": {
            "volumes": [{"name": "database-ca", "secret": {
                "secretName": SECRET, "optional": True, "items": [{"key": "ca.crt", "path": "ca.crt"}],
            }}],
            "containers": [{"name": "backend", "volumeMounts": [
                {"name": "database-ca", "mountPath": str(Path(CA_FILE).parent), "readOnly": True},
            ]}],
        }}},
    }
    if secret_revision:
        backend["spec"]["template"]["metadata"] = {
            "annotations": {"tastebridge.io/database-secret-version": secret_revision},
        }
    # The namespace and its private Secret must exist before an app rollout.
    patches = [
        {"patch": json.dumps({"apiVersion": "v1", "kind": "Namespace",
                              "metadata": {"name": "tastebridge"}, "$patch": "delete"})},
        {"patch": json.dumps(backend)},
        {"target": {"kind": "ManagedCertificate", "name": "tastebridge"}, "patch": json.dumps([
            {"op": "replace", "path": "/spec/domains", "value": [host]},
        ])},
        {"target": {"kind": "Ingress", "name": "tastebridge"}, "patch": json.dumps([
            {"op": "replace", "path": "/spec/rules/0/host", "value": host},
            {"op": "add", "path": "/metadata/annotations/kubernetes.io~1ingress.global-static-ip-name",
             "value": address_name},
        ])},
    ]
    return {"apiVersion": "kustomize.config.k8s.io/v1beta1", "kind": "Kustomization",
            "namespace": "tastebridge", "resources": ["../overlays/gke-https"], "images": images, "patches": patches}


def render(args):
    host = check_target(args.public_origin, args.ip_name)
    images = [image_entry("backend", args.backend_image), image_entry("frontend", args.frontend_image)]
    with tempfile.TemporaryDirectory(prefix="tastebridge-render-") as temporary:
        root = Path(temporary)
        shutil.copytree(HERE / "manifests", root / "manifests")
        shutil.copytree(HERE / "overlays/gke-https", root / "overlays/gke-https")
        release = root / "release"
        release.mkdir()
        (release / "kustomization.yaml").write_text(json.dumps(
            overlay(host, args.ip_name, images, args.secret_version)))
        subprocess.run(["kubectl", "kustomize", str(release)], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest="command", required=True)
    build = cmds.add_parser("render")
    target = cmds.add_parser("check-target")
    for command in (build, target):
        command.add_argument("--public-origin", required=True)
        command.add_argument("--ip-name", required=True)
    build.add_argument("--backend-image", required=True)
    build.add_argument("--frontend-image", required=True)
    build.add_argument("--secret-version", default="")
    cmds.add_parser("secret-version")
    cmds.add_parser("address")
    cmds.add_parser("check-image").add_argument("reference")
    pushed = cmds.add_parser("built-image")
    pushed.add_argument("repository")
    pushed.add_argument("metadata", type=Path)
    args = parser.parse_args()
    if args.command == "render":
        render(args)
    elif args.command == "check-target":
        print("https://" + check_target(args.public_origin, args.ip_name))
    elif args.command == "secret-version":
        print(secret_version(json.load(sys.stdin)))
    elif args.command == "address":
        print(static_address(json.load(sys.stdin)))
    elif args.command == "check-image":
        image_entry("image", args.reference)
    else:
        digest = json.loads(args.metadata.read_text()).get("containerimage.digest", "")
        ref = f"{args.repository}@{digest}"
        image_entry("pushed image", ref)
        print(ref)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
