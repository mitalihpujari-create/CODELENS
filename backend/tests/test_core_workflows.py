from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.database import Base, engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield


def _zip_directory(directory: Path) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(directory.rglob("*")):
            if file_path.is_file():
                rel = file_path.relative_to(directory).as_posix()
                zf.write(file_path, arcname=f"demo_root/{rel}")
    return buf.getvalue()


def test_zip_path_traversal_rejected():
    client = TestClient(app)
    res = client.post("/api/projects", json={"name": "Traversal Test", "description": ""})
    assert res.status_code == 201
    pid = res.json()["id"]

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("../../evil.py", "print('bad')")

    up = client.post(
        f"/api/projects/{pid}/upload",
        files={"file": ("evil.zip", buf.getvalue(), "application/zip")},
    )
    assert up.status_code == 400
    assert "traversal" in up.json()["detail"].lower()


def test_full_codelens_workflow():
    client = TestClient(app)
    settings = get_settings()

    # TEST 1 & 2: Create project & upload ZIP of CODELENS_DEMO_REPOSITORY
    res = client.post("/api/projects", json={"name": "Demo ZIP Project", "description": "Testing all modules"})
    assert res.status_code == 201
    pid = res.json()["id"]

    zip_bytes = _zip_directory(settings.demo_repo_dir)
    up = client.post(
        f"/api/projects/{pid}/upload",
        files={"file": ("demo.zip", zip_bytes, "application/zip")},
    )
    assert up.status_code == 200
    proj_data = up.json()
    assert proj_data["file_count"] >= 11
    assert proj_data["primary_language"] == "python"
    assert proj_data["latest_analysis_status"] == "completed"

    # File tree and file viewer
    files_res = client.get(f"/api/projects/{pid}/files")
    assert files_res.status_code == 200
    rel_paths = [f["relative_path"] for f in files_res.json()["files"]]
    assert "app.py" in rel_paths
    assert "java_sample/OrderMetric.java" in rel_paths

    # TEST 3 & 4: Architecture Mapper graph + component details
    graph_res = client.get(f"/api/projects/{pid}/architecture/graph")
    assert graph_res.status_code == 200
    graph = graph_res.json()
    node_ids = {n["id"] for n in graph["nodes"]}
    assert "module:app" in node_ids
    assert "function:services.pricing_calculator.calculate_order_total" in node_ids
    assert len(graph["edges"]) > 0

    comp_res = client.get(
        f"/api/projects/{pid}/architecture/component",
        params={"key": "function:services.pricing_calculator.calculate_order_total"},
    )
    assert comp_res.status_code == 200
    comp = comp_res.json()
    assert comp["file_path"] == "services/pricing_calculator.py"
    assert "apply_tiered_discount" in comp["calls"]

    # TEST 5: Bug Journey Python sys.settrace execution (including ZeroDivisionError)
    ok_trace = client.post(
        f"/api/projects/{pid}/debug/run",
        json={"file_path": "app.py"},
    )
    assert ok_trace.status_code == 200
    assert ok_trace.json()["status"] == "completed"
    assert "ORD-2026-01" in ok_trace.json()["stdout"]
    assert len(ok_trace.json()["events"]) > 5

    err_trace = client.post(
        f"/api/projects/{pid}/debug/run",
        json={"file_path": "broken_examples/buggy_runtime.py"},
    )
    assert err_trace.status_code == 200
    err_data = err_trace.json()
    assert err_data["status"] == "error"
    assert err_data["exception_type"] == "ZeroDivisionError"
    assert err_data["error_file"] == "broken_examples/buggy_runtime.py"
    assert any(ev["event_type"] == "exception" for ev in err_data["events"])

    # TEST 6: Smart Fix Suggestions detects BrokenGreeter.java missing semicolon & applies safely
    fixes_res = client.get(f"/api/projects/{pid}/fixes")
    assert fixes_res.status_code == 200
    fixes = fixes_res.json()
    java_fix = next((f for f in fixes if f["file_path"] == "broken_examples/BrokenGreeter.java"), None)
    assert java_fix is not None
    assert java_fix["category"] == "missing_punctuation"
    assert java_fix["suggested_code"].strip().endswith(";")

    # Original file must still lack semicolon before & after applying to working copy
    apply_res = client.post(f"/api/projects/{pid}/fixes/{java_fix['id']}/apply")
    assert apply_res.status_code == 200
    applied = apply_res.json()
    assert applied["status"] == "applied"
    assert applied["validation_status"] == "passed"

    content_res = client.get(
        f"/api/projects/{pid}/files/content",
        params={"path": "broken_examples/BrokenGreeter.java"},
    )
    assert content_res.status_code == 200
    assert content_res.json()["working_copy_modified"] is True
    assert 'System.out.println("Hello World");' in content_res.json()["content"]

    # TEST 7: Change Ripple direct/indirect dependents + recommended tests
    ripple_res = client.post(
        f"/api/projects/{pid}/ripple",
        json={"component_key": "function:validators.order_validator.validate_discount", "max_depth": 4},
    )
    assert ripple_res.status_code == 200
    ripple = ripple_res.json()
    assert len(ripple["direct_dependents"]) >= 1
    assert "validators/order_validator.py" in ripple["affected_files"]
    assert any(t["file_path"] == "tests/test_order_flow.py" for t in ripple["recommended_tests"])

    # TEST 8: Performance Intelligence real A vs B benchmark
    bm_res = client.post(
        f"/api/projects/{pid}/benchmarks",
        json={
            "label": "Pair Search O(n^2) vs O(n)",
            "file_a": "benchmarks/pair_search.py",
            "func_a": "count_target_pairs_bruteforce",
            "file_b": "benchmarks/pair_search.py",
            "func_b": "count_target_pairs_hashset",
            "input_payload": "250",
            "warmup_runs": 1,
            "repeat_runs": 5,
        },
    )
    assert bm_res.status_code == 200
    bm = bm_res.json()
    assert bm["status"] == "completed"
    assert bm["result_a"]["ok"] is True
    assert bm["result_b"]["ok"] is True
    assert bm["result_a"]["median_ms"] >= 0
    assert len(bm["result_a"]["run_times_ms"]) == 5

    # TEST 9: Health Radar calculated metrics
    health_res = client.post(f"/api/projects/{pid}/health/generate")
    assert health_res.status_code == 200
    health = health_res.json()
    assert 0 <= health["overall_score"] <= 100
    assert "complexity" in health["dimension_scores"]
    assert "complexity_health" in health["scoring_rules"]

    # TEST 10: AI Code Assistant grounded Q&A
    ai_res = client.post(
        f"/api/projects/{pid}/ai/ask",
        json={"question": "Where does the application start and how does calculate_order_total work?"},
    )
    assert ai_res.status_code == 200
    ai_msg = ai_res.json()["message"]
    assert "app.py" in ai_msg["content"]
    assert len(ai_msg["citations"]) >= 1

    # TEST 11: Architecture Time Machine snapshot & diff
    s1 = client.post(
        f"/api/projects/{pid}/snapshots",
        json={"label": "v1 Original", "source_state": "original"},
    ).json()
    s2 = client.post(
        f"/api/projects/{pid}/snapshots",
        json={"label": "v2 After Java Fix", "source_state": "working_copy"},
    ).json()
    cmp_res = client.post(
        f"/api/projects/{pid}/snapshots/compare",
        json={"base_snapshot_id": s1["id"], "target_snapshot_id": s2["id"]},
    )
    assert cmp_res.status_code == 200
    cmp_data = cmp_res.json()
    assert "broken_examples/BrokenGreeter.java" in cmp_data["details"]["modified_files"]
    assert cmp_data["summary"]["modified_files_count"] >= 1


def test_demo_endpoint_overview_java_and_sandbox_block():
    client = TestClient(app)

    # One-click demo loader + overview
    demo = client.post("/api/projects/demo")
    assert demo.status_code == 201
    pid = demo.json()["id"]

    ov = client.get(f"/api/projects/{pid}/overview")
    assert ov.status_code == 200
    ov_data = ov.json()
    assert ov_data["latest_analysis"]["analyzed_files"] >= 10
    assert ov_data["pending_fixes_count"] >= 1

    # Java compile & run through Bug Journey
    j_res = client.post(
        f"/api/projects/{pid}/debug/run",
        json={"file_path": "java_sample/OrderMetric.java"},
    )
    assert j_res.status_code == 200
    assert j_res.json()["status"] == "completed"
    assert "Order score: 80.0" in j_res.json()["stdout"]

    # Sandbox safety block on dangerous Python code
    unsafe_proj = client.post("/api/projects", json={"name": "Unsafe Test", "description": ""}).json()
    upid = unsafe_proj["id"]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("danger.py", "import subprocess\nsubprocess.run(['whoami'])\n")
    client.post(
        f"/api/projects/{upid}/upload",
        files={"file": ("danger.zip", buf.getvalue(), "application/zip")},
    )
    blk = client.post(f"/api/projects/{upid}/debug/run", json={"file_path": "danger.py"})
    assert blk.status_code == 200
    assert blk.json()["status"] == "blocked"
    assert "blocked" in blk.json()["stderr"].lower()

    # AI recommendation fix generation on unresolved diagnostic
    rec_proj = client.post("/api/projects", json={"name": "AI Rec Test", "description": ""}).json()
    rpid = rec_proj["id"]
    buf2 = io.BytesIO()
    with zipfile.ZipFile(buf2, "w") as zf:
        zf.writestr("calc.py", "def bad_div(x):\n    return x / 0\n")
    client.post(
        f"/api/projects/{rpid}/upload",
        files={"file": ("calc.zip", buf2.getvalue(), "application/zip")},
    )
    gen = client.post(f"/api/projects/{rpid}/fixes/generate-ai")
    assert gen.status_code == 200
    assert any(f["source"] == "ai_recommendation" for f in gen.json())


def test_workspace_folder_crud_and_terminal():
    client = TestClient(app)

    proj = client.post("/api/projects", json={"name": "Folder Workspace", "description": "VS Code test"}).json()
    pid = proj["id"]

    # 1. Upload nested folder without ZIP compression
    up = client.post(
        f"/api/projects/{pid}/upload-folder",
        files=[
            ("files", ("main.py", b"from utils.math_ops import double\nprint(double(21))\n", "text/x-python")),
            ("files", ("math_ops.py", b"def double(n):\n    return n * 2\n", "text/x-python")),
            ("files", ("Greeter.java", b'public class Greeter { public static void main(String[] a) { System.out.println("Hi Java"); } }\n', "text/plain")),
        ],
        data={
            "relative_paths": [
                "my_folder/main.py",
                "my_folder/utils/math_ops.py",
                "my_folder/java/Greeter.java",
            ]
        },
    )
    assert up.status_code == 200
    assert up.json()["file_count"] == 3

    # 2. Create empty nested folder and verify it appears in tree
    f_res = client.post(f"/api/projects/{pid}/folders", json={"path": "services/nested"})
    assert f_res.status_code == 201
    tree_res = client.get(f"/api/projects/{pid}/files").json()
    dir_names = {n["name"] for n in tree_res["tree"] if n["type"] == "dir"}
    assert "services" in dir_names
    assert "utils" in dir_names

    # 3. Create new Python file, duplicate, rename/move, edit, and verify persistence
    c_res = client.post(
        f"/api/projects/{pid}/files",
        json={"path": "services/helper.py", "content": "def greet(name):\n    return f'Hello {name}'\n"},
    )
    assert c_res.status_code == 201

    dup_res = client.post(f"/api/projects/{pid}/files/duplicate", json={"path": "services/helper.py"})
    assert dup_res.status_code == 201
    assert dup_res.json()["relative_path"] == "services/helper_copy.py"

    ren_res = client.post(
        f"/api/projects/{pid}/entries/rename",
        json={"old_path": "services/helper_copy.py", "new_path": "services/nested/helper_v2.py"},
    )
    assert ren_res.status_code == 200
    assert ren_res.json()["updated_files"] == 1

    upd_res = client.put(
        f"/api/projects/{pid}/files/content",
        params={"path": "services/nested/helper_v2.py"},
        json={"content": "def greet_v2(name):\n    return f'Welcome {name}'\n"},
    )
    assert upd_res.status_code == 200

    reopen = client.get(f"/api/projects/{pid}/files/content", params={"path": "services/nested/helper_v2.py"})
    assert reopen.status_code == 200
    assert "greet_v2" in reopen.json()["content"]

    # 4. Search files by name and content
    srch = client.get(f"/api/projects/{pid}/files/search", params={"q": "greet_v2"})
    assert srch.status_code == 200
    assert any(r["relative_path"] == "services/nested/helper_v2.py" for r in srch.json()["results"])

    # 5. Verify FastAPI no longer exposes shell terminal endpoint, and disk-to-DB sync works
    no_term = client.post(f"/api/projects/{pid}/terminal/exec", json={"command": "python main.py"})
    assert no_term.status_code in (404, 405)

    # Simulate a file, nested directory, modify, rename, and delete directly via PTY shell inside working_copy_path
    work_dir = Path(up.json()["working_copy_path"])
    (work_dir / "cli_created" / "nested_empty").mkdir(parents=True, exist_ok=True)
    (work_dir / "cli_created" / "notes.py").write_text("def from_cli():\n    return 'synced'\n", encoding="utf-8")
    sync_res = client.post(f"/api/projects/{pid}/files/sync")
    assert sync_res.status_code == 200
    sync_data = sync_res.json()
    assert any(f["relative_path"] == "cli_created/notes.py" for f in sync_data["files"])
    cli_dir = next(n for n in sync_data["tree"] if n["name"] == "cli_created")
    assert any(c["name"] == "nested_empty" and c["type"] == "dir" for c in cli_dir["children"])

    # Modify and rename on disk -> re-sync without duplicates
    (work_dir / "cli_created" / "notes.py").write_text("def from_cli():\n    return 'updated'\n", encoding="utf-8")
    (work_dir / "cli_created" / "notes.py").rename(work_dir / "cli_created" / "notes_renamed.py")
    sync_res2 = client.post(f"/api/projects/{pid}/files/sync").json()
    paths2 = [f["relative_path"] for f in sync_res2["files"]]
    assert "cli_created/notes_renamed.py" in paths2
    assert "cli_created/notes.py" not in paths2
    assert len(paths2) == len(set(paths2))

    # Delete on disk -> re-sync removes from Explorer
    (work_dir / "cli_created" / "notes_renamed.py").unlink()
    sync_res3 = client.post(f"/api/projects/{pid}/files/sync").json()
    assert not any(f["relative_path"] == "cli_created/notes_renamed.py" for f in sync_res3["files"])

    # 6. Path traversal rejection on file creation
    bad_file = client.post(f"/api/projects/{pid}/files", json={"path": "../escape.py", "content": "x=1"})
    assert bad_file.status_code == 400

    # 7. Re-analyze and verify Architecture Mapper reflects created/renamed symbol
    an_res = client.post(f"/api/projects/{pid}/analyze")
    assert an_res.status_code == 200
    graph = client.get(f"/api/projects/{pid}/architecture/graph").json()
    node_ids = {n["id"] for n in graph["nodes"]}
    assert "function:services.nested.helper_v2.greet_v2" in node_ids

    # 8. Delete file and folder cleanly
    del_res = client.delete(f"/api/projects/{pid}/entries", params={"path": "services"})
    assert del_res.status_code == 200
    assert del_res.json()["removed_files"] >= 2


