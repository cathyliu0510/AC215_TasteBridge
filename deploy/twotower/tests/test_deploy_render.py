"""What deploy/kubernetes/deploy.sh applies for each model kind (`deploy.sh render`, kubectl only).

A two-tower model must add the reader Deployment, Service and autoscaler next to the backend, pin
the reader image, and point the backend at it; without READER_URL the backend would rank the
two-tower vectors with the averaging rule, which scores below the gate. An ALS model must deploy
only the frontend and backend. MODEL_KIND and NAMESPACE are set through the environment, which
overrides deploy/kubernetes/model.env.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

KUBERNETES = Path(__file__).resolve().parents[2] / "kubernetes"
DEPLOY_SH = KUBERNETES / "deploy.sh"
READER_IMAGE = "registry.example/reader@sha256:" + "1" * 64


def render(**env: str) -> subprocess.CompletedProcess[str]:
    bash, kubectl = shutil.which("bash"), shutil.which("kubectl")
    if not (bash and kubectl):
        if os.environ.get("CI"):
            pytest.fail("bash and kubectl are needed to render the manifests")
        pytest.skip("bash and kubectl are needed to render the manifests")
    return subprocess.run(
        [bash, str(DEPLOY_SH), "render"],
        env={**os.environ, **env},
        capture_output=True,
        text=True,
        check=False,
    )


def objects(**env: str) -> dict[tuple[str, str], dict]:
    result = render(**env)
    assert result.returncode == 0, result.stderr
    docs = [doc for doc in yaml.safe_load_all(result.stdout) if doc]
    return {(doc["kind"], doc["metadata"]["name"]): doc for doc in docs}


def container(objs: dict[tuple[str, str], dict], name: str) -> dict:
    return objs[("Deployment", name)]["spec"]["template"]["spec"]["containers"][0]


def env_of(objs: dict[tuple[str, str], dict], name: str) -> dict[str, str]:
    return {item["name"]: item.get("value") for item in container(objs, name)["env"]}


def test_the_committed_model_env_renders_the_reader_when_it_names_a_two_tower_model():
    kind = next(
        line.split("=", 1)[1].strip()
        for line in (KUBERNETES / "model.env").read_text(encoding="utf-8").splitlines()
        if line.startswith("MODEL_KIND=")
    )
    objs = objects()
    assert (("Deployment", "reader") in objs) == (kind == "twotower")


def test_an_als_model_deploys_no_reader():
    objs = objects(MODEL_KIND="als")
    assert not [key for key in objs if key[1] == "reader"]
    assert "READER_URL" not in env_of(objs, "backend")
    assert {("Deployment", "backend"), ("Deployment", "frontend")} <= set(objs)


def test_a_two_tower_model_deploys_the_reader_and_points_the_backend_at_it():
    objs = objects(MODEL_KIND="twotower", READER_IMAGE=READER_IMAGE)
    for kind in ("Deployment", "Service", "HorizontalPodAutoscaler"):
        assert objs[(kind, "reader")]["metadata"]["namespace"] == "tastebridge"
    assert container(objs, "reader")["image"] == READER_IMAGE
    service = objs[("Service", "reader")]["spec"]
    assert service["type"] == "ClusterIP"
    assert env_of(objs, "backend")["READER_URL"] == f"http://reader:{service['ports'][0]['port']}"


def test_the_reader_and_backend_read_their_halves_of_the_same_model_image():
    objs = objects(MODEL_KIND="twotower", READER_IMAGE=READER_IMAGE)
    assert env_of(objs, "reader")["MODEL_DIR"] == "/artifacts/reader"
    assert env_of(objs, "backend")["ARTIFACT_DIR"] == "/artifacts/current"
    dockerfile = (KUBERNETES / "Dockerfile.reader").read_text(encoding="utf-8")
    assert "COPY --from=model --chown=0:0 /artifacts/reader /artifacts/reader" in dockerfile


def test_another_namespace_gets_a_separate_copy_of_the_whole_app():
    objs = objects(MODEL_KIND="twotower", READER_IMAGE=READER_IMAGE, NAMESPACE="tastebridge-trial")
    assert ("Namespace", "tastebridge-trial") in objs and ("Namespace", "tastebridge") not in objs
    namespaced = [doc for key, doc in objs.items() if key[0] != "Namespace"]
    assert {doc["metadata"]["namespace"] for doc in namespaced} == {"tastebridge-trial"}
    assert "READER_URL" in env_of(objs, "backend")


def test_an_unknown_model_kind_is_refused():
    result = render(MODEL_KIND="bogus")
    assert result.returncode != 0 and "MODEL_KIND must be als or twotower" in result.stderr
