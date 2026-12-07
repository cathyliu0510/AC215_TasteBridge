# /// script
# requires-python = ">=3.10"
# dependencies = ["jsonschema==4.25.1", "PyYAML==6.0.3"]
# ///
"""Check a rendered GKE release against published schemas without a cluster."""

import argparse
import hashlib
import json
import re
import sys
from functools import lru_cache
from urllib.request import urlopen

import yaml
from jsonschema import Draft7Validator

RAW = "https://raw.githubusercontent.com"
CATALOG = "b47880ea17febcd167ee477066b2dee882a5c37a"
MANAGED_CERTS = "24e17a0d19873e4154673c0c4d70216f903ed86a"
NATIVE_GROUPS = {"v1": "api__v1", "apps/v1": "apis__apps__v1", "autoscaling/v2": "apis__autoscaling__v2",
                 "networking.k8s.io/v1": "apis__networking.k8s.io__v1"}
CUSTOM = {("cloud.google.com/v1", "BackendConfig"): "cloud.google.com/backendconfig_v1.json",
          ("networking.gke.io/v1beta1", "FrontendConfig"): "networking.gke.io/frontendconfig_v1beta1.json"}


@lru_cache
def read(url):
    with urlopen(url, timeout=30) as reply:
        return json.load(reply) if url.endswith(".json") else yaml.safe_load(reply)


def schema_for(version, kind, tag):
    if version in NATIVE_GROUPS:
        source = f"{RAW}/kubernetes/kubernetes/{tag}/api/openapi-spec/v3/{NATIVE_GROUPS[version]}_openapi.json"
        components = read(source)["components"]
        group, _, api_version = version.rpartition("/")
        gvk = {"group": group, "version": api_version, "kind": kind}
        for name, shape in components["schemas"].items():
            if gvk in shape.get("x-kubernetes-group-version-kind", []):
                return {"components": components, "$ref": "#/components/schemas/" + name}
        raise ValueError(f"Unknown built-in resource {version} {kind}")
    if (version, kind) == ("networking.gke.io/v1", "ManagedCertificate"):
        crd = read(f"{RAW}/GoogleCloudPlatform/gke-managed-certs/{MANAGED_CERTS}/deploy/managedcertificates-crd.yaml")
        shape = next(item for item in crd["spec"]["versions"] if item["name"] == "v1")["schema"]["openAPIV3Schema"]
    else:
        path = CUSTOM.get((version, kind))
        if not path:
            raise ValueError(f"Unsupported custom resource {version} {kind}")
        shape = read(f"{RAW}/datreeio/CRDs-catalog/{CATALOG}/{path}")
    # Kubernetes makes these envelope fields available on every custom resource.
    for key, field in {"apiVersion": {"type": "string"}, "kind": {"type": "string"}, "metadata": {"type": "object"}}.items():
        shape["properties"].setdefault(key, field)
    return shape


def reject_unknown_fields(schema):
    if isinstance(schema, dict):
        if "properties" in schema and not schema.get("x-kubernetes-preserve-unknown-fields"):
            schema.setdefault("additionalProperties", False)
        for child in schema.values():
            reject_unknown_fields(child)
    elif isinstance(schema, list):
        for child in schema:
            reject_unknown_fields(child)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kubernetes-version", default="v1.35.0", help="Exact upstream release tag")
    options = parser.parse_args()
    if not re.fullmatch(r"v1\.\d+\.\d+", options.kubernetes_version):
        sys.exit("Use a Kubernetes release tag such as v1.35.0")
    manifest = sys.stdin.buffer.read()
    resources = []
    for item in yaml.safe_load_all(manifest):
        shape = schema_for(item["apiVersion"], item["kind"], options.kubernetes_version)
        reject_unknown_fields(shape)
        Draft7Validator(shape).validate(item)
        resources.append(f'{item["kind"]}/{item["metadata"]["name"]}')
    if not resources:
        sys.exit("Supply the rendered Kubernetes release on stdin")
    print(json.dumps({"manifest_sha256": hashlib.sha256(manifest).hexdigest(), "kubernetes": options.kubernetes_version,
                      "managed_certificate_revision": MANAGED_CERTS, "gke_crd_catalog_revision": CATALOG,
                      "validated": resources}, indent=2))


if __name__ == "__main__":
    main()
