"""Tests for promote.py: the step that turns a published model into a reviewed change of model.env."""

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import promote  # noqa: E402

HERE = Path(__file__).resolve()
REPO = HERE.parents[3]
MODEL_ENV = REPO / "deploy" / "kubernetes" / "model.env"
SAMPLE = REPO / "src" / "backend" / "sample_artifacts"


def make_model(path: Path, *, version="m1-tt-gr-abc-run1", run_id="run1", books=3, reader=True) -> Path:
    path.mkdir(parents=True)
    (path / "books.json").write_text(json.dumps([{"book_id": str(i)} for i in range(books)]))
    (path / "item_embeddings.npy").write_bytes(b"emb")
    (path / "coords_2d.npy").write_bytes(b"xy")
    (path / "meta.json").write_text(json.dumps({"model_version": version, "run_id": run_id, "data_version": "gr-abc"}))
    if reader:
        for name in promote.READER_FILES:
            (path / name).write_bytes(name.encode())
    return path


def test_fingerprint_matches_the_backend_reference_value():
    # The same four-hash map and expected value as tools/tests/test_local_integration.py, which
    # pins the backend's _artifact_fingerprint rule.
    hashes = {"books.json": "1" * 64, "item_embeddings.npy": "2" * 64, "coords_2d.npy": "3" * 64, "meta.json": "4" * 64}
    assert promote.fingerprint_of_hashes(hashes) == "14456c5a44acbe7f31c70d956e2aafabddae8e929a21d560ddf1e0751c421fb0"


def test_inspect_describes_a_two_tower_folder(tmp_path):
    c = promote.inspect(make_model(tmp_path / "m"), run_id="run1")
    assert (c.model_version, c.kind, c.num_books, c.data_version) == ("m1-tt-gr-abc-run1", "twotower", 3, "gr-abc")
    assert len(c.fingerprint) == 64


def test_inspect_treats_a_folder_without_reader_files_as_als(tmp_path):
    assert promote.inspect(make_model(tmp_path / "m", reader=False)).kind == "als"


def test_inspect_reads_the_backend_sample_export():
    c = promote.inspect(SAMPLE)
    assert c.kind == "als" and c.num_books == 52


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda p: (p / "coords_2d.npy").unlink(), "missing coords_2d.npy"),
        (lambda p: (p / "params.json").unlink(), "missing params.json"),
        (lambda p: (p / "meta.json").write_text("{}"), "no model_version"),
        (lambda p: (p / "books.json").write_text("[]"), "non-empty list"),
    ],
)
def test_inspect_rejects_incomplete_folders(tmp_path, change, message):
    folder = make_model(tmp_path / "m")
    change(folder)
    with pytest.raises(ValueError, match=message):
        promote.inspect(folder)


def test_inspect_rejects_a_model_from_another_pipeline_run(tmp_path):
    with pytest.raises(ValueError, match="not the pipeline run"):
        promote.inspect(make_model(tmp_path / "m"), run_id="run2")


def test_stage_builds_a_files_only_image_context(tmp_path):
    promote.stage(make_model(tmp_path / "m"), tmp_path / "ctx")
    dockerfile = (tmp_path / "ctx" / "Dockerfile").read_text()
    assert "FROM scratch" in dockerfile and "/artifacts/current/" in dockerfile and "/artifacts/reader/" in dockerfile
    assert sorted(p.name for p in (tmp_path / "ctx" / "current").iterdir()) == sorted(promote.CONTRACT_FILES)
    assert (tmp_path / "ctx" / "reader" / "two_tower.pt").is_file()


def test_stage_of_an_als_model_has_no_reader_folder(tmp_path):
    (tmp_path / "ctx").mkdir()
    (tmp_path / "ctx" / "stale").write_text("old")  # a previous context is replaced
    promote.stage(make_model(tmp_path / "m", reader=False), tmp_path / "ctx")
    assert not (tmp_path / "ctx" / "reader").exists() and not (tmp_path / "ctx" / "stale").exists()
    assert "/artifacts/reader/" not in (tmp_path / "ctx" / "Dockerfile").read_text()


def test_the_committed_model_env_has_every_key_deploy_sh_needs():
    env = promote.read_env(MODEL_ENV.read_text(encoding="utf-8"))
    assert set(promote.ENV_KEYS) <= set(env)
    assert "@sha256:" in env["MODEL_IMAGE"] and env["MODEL_KIND"] in ("als", "twotower")


def test_render_env_replaces_values_and_keeps_comments():
    text = "# keep me\nMODEL_VERSION=old\nOTHER=1\n"
    assert promote.render_env(text, {"MODEL_VERSION": "new"}) == "# keep me\nMODEL_VERSION=new\nOTHER=1\n"


@pytest.mark.parametrize(("updates", "message"), [({"NEW_KEY": "x"}, "has no NEW_KEY"), ({"A": "x; rm"}, "unsafe")])
def test_render_env_rejects_unknown_keys_and_unsafe_values(updates, message):
    with pytest.raises(ValueError, match=message):
        promote.render_env("A=1\n", updates)


def test_env_updates_require_a_digest_pinned_image(tmp_path):
    c = promote.inspect(make_model(tmp_path / "m"))
    with pytest.raises(ValueError, match="pin the model image"):
        promote.env_updates(c, "registry/model:latest")


def test_update_rewrites_model_env_and_writes_a_draft_body_without_the_reader(tmp_path):
    env = tmp_path / "model.env"
    env.write_text(MODEL_ENV.read_text(encoding="utf-8"), encoding="utf-8")
    image = "us-central1-docker.pkg.dev/p/r/model@sha256:" + "a" * 64
    result = promote.update(
        make_model(tmp_path / "m"), image, env, tmp_path / "pr.md", tmp_path / "reader.yaml", "job-1"
    )
    new = promote.read_env(env.read_text(encoding="utf-8"))
    assert new["MODEL_IMAGE"] == image and new["MODEL_KIND"] == "twotower" and new["EXPECTED_BOOKS"] == "3"
    assert result["servable"] is False and result["changed"] is True
    body = (tmp_path / "pr.md").read_text(encoding="utf-8")
    live = promote.read_env(MODEL_ENV.read_text(encoding="utf-8"))["MODEL_VERSION"]
    assert live in body and "m1-tt-gr-abc-run1" in body and "job-1" in body
    assert "cannot serve this model yet" in body


def test_update_is_servable_once_the_reader_manifest_exists(tmp_path):
    env = tmp_path / "model.env"
    env.write_text(MODEL_ENV.read_text(encoding="utf-8"), encoding="utf-8")
    (tmp_path / "reader.yaml").write_text("kind: Deployment\n")
    image = "r/model@sha256:" + "b" * 64
    result = promote.update(make_model(tmp_path / "m"), image, env, tmp_path / "pr.md", tmp_path / "reader.yaml")
    assert result["servable"] is True
    assert "cannot serve" not in (tmp_path / "pr.md").read_text(encoding="utf-8")


def test_cli_prints_json_and_returns_1_on_a_bad_folder(tmp_path, capsys):
    assert promote.main(["inspect", str(make_model(tmp_path / "m")), "--run-id", "run1"]) == 0
    assert json.loads(capsys.readouterr().out)["kind"] == "twotower"
    assert promote.main(["stage", str(make_model(tmp_path / "m2")), str(tmp_path / "ctx")]) == 0
    assert promote.main(["inspect", str(tmp_path / "missing")]) == 1
    assert "not a model folder" in capsys.readouterr().err
