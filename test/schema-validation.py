#!/usr/bin/env python3
"""CMD-LITE-SCHEMA-VALIDATE — Draft 2020-12 regressions for Lite artifact schemas.

Binds pass/fail to SEIT-EMV-021/022/024/028 (AC-EMV-021/022/024/028) and
SEIT-EMV-026 populated lineups structure (ROUTER-EMV-002-001).
Required fields come from CONTRACT-EMV-007/008/009, design interfaces/data,
the public checkout-lease identity, and the selected lineup catalog contract —
not from candidate schema required arrays. Fixtures are public-safe synthetics
of the approved structures. Lineups extra oracles stay in this test file.
"""

from __future__ import annotations

import copy
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMAS_DIR = ROOT / "schemas"
REQUIREMENTS = Path(__file__).resolve().parent / "schema-validator-requirements.txt"
ISOLATED_ROOT_ENV = "BEARING_LITE_SCHEMA_ISOLATED_ROOT"
WHEELHOUSE_ENV = "BEARING_LITE_SCHEMA_WHEELHOUSE"

# CONTRACT-EMV-007 labels retained only as the former sparse always_on_sections
# dialect. Complete documents use named section objects, not this label array.
SPARSE_ALWAYS_ON_SECTION_LABELS = (
    "scope/baseline",
    "responsibility/change authority",
    "applicable documents/precedence",
    "requirements flowdown/architecture context",
    "V&V methods",
    "verification and validation matrices",
    "levels/integration sequence",
    "environments/fixtures/data/simulations/support",
    "procedures/commands",
    "evidence/pass-fail",
    "anomaly/corrective/closure",
)

# Approved named always-on SEIT sections (objects/lists with content).
NAMED_SEIT_SECTIONS = (
    "source_baseline",
    "decision_baseline",
    "responsibility_and_change_authority",
    "applicable_documents_and_precedence",
    "system_description_and_requirements_flowdown",
    "vv_methods",
    "levels",
    "environments_fixtures_data_simulations_support",
    "procedures_and_commands",
    "evidence_and_pass_fail",
    "anomaly_corrective_closure",
    "integration_vv_sequence",
)

# Public checkout_lease identity (skills/bearing-lite/templates/task.md).
LEASE_IDENTITY_FIELDS = (
    "journey",
    "controller",
    "repository",
    "checkout",
    "branch",
    "candidate_revision",
    "acquired_at",
    "generation",
    "state",
)

JOURNEY_IDENTITY_FIELDS = (
    "id",
    "title",
    "status",
    "planning_repository",
)

JOURNEY_TOP_FIELDS = (
    "schema_version",
    "journey",
    "checkout_lease",
    "decisions",
    "open_decisions",
    "planning_receipts",
    "profile_selection",
)

# CONTRACT-EMV-008 slice fields with the canonical reasoning_level object.
SLICE_FIELDS = (
    "role",
    "goal",
    "type",
    "requirement_ids",
    "design_ids",
    "seit_proof_rows",
    "design_lenses",
    "model_route",
    "reasoning_level",
    "review_path",
    "write_set",
    "command_ids",
    "stop_condition",
    "human_decision",
    "authority_id",
)

IMPLEMENTATION_TOP_FIELDS = (
    "schema_version",
    "artifact",
    "source_baseline",
    "journey_settings",
    "profile_freeze",
    "waves",
    "dependencies",
    "slices",
    "traceability",
)

CARDINALITY_FIELDS = ("n", "k", "c")

# CONTRACT-EMV-009 envelope fields with canonical array names/types.
ENVELOPE_FIELDS = (
    "schema",
    "id",
    "state",
    "subject",
    "repositories",
    "baseline",
    "granting_owner_decisions",
    "allowed",
    "prohibited",
    "role_grants",
    "effective",
    "expiry_conditions",
    "supersedes",
    "approval_receipt",
)

AUTHORITY_TOP_FIELDS = ("schema_version",) + ENVELOPE_FIELDS

ALLOWED_PROHIBITED_FIELDS = ("scope", "actions", "paths")

PROOF_FIELDS = (
    "id",
    "kind",
    "requirement_id",
    "design_id",
    "command_id",
    "method",
    "preconditions",
    "stimulus_or_procedure",
    "expected_result",
    "observable_evidence",
    "pass_fail_rule",
    "method_fields",
    "negative_or_failure_case",
)

SYN_JOURNEY = "synthetic-core-schema-fixture"
SYN_AUTH = "AUTH-SYN-001"
SYN_SLICE = "SYN-S1"
SYN_WAVE = "SYN-W1"
SYN_PROOF = "SEIT-SYN-001"
SYN_DEC = "DEC-SYN-001"
SYN_REV = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

FORBIDDEN_SLICE_ALIASES = ("reasoning",)
FORBIDDEN_AUTHORITY_ALIASES = ("granting_owner_decision", "expiry")
FORBIDDEN_PROOF_ALIASES = ("evidence", "pass_fail")

PROFILES_SCHEMA_NAME = "profiles.schema.json"
VERIFICATION_SCHEMA_NAME = "verification.schema.json"
VERIFICATION_MISSING_SCHEMA = f"missing schemas/{VERIFICATION_SCHEMA_NAME}"
CONTROL_CATALOGUE_SCHEMA_NAME = "control-catalogue.schema.json"
CONTROL_CATALOGUE_MISSING_SCHEMA = f"missing schemas/{CONTROL_CATALOGUE_SCHEMA_NAME}"
CONTROL_CATALOGUE_DIR = ROOT / "catalog" / "controls"
# Optional pilot schemas: a removed pilot drops its schema, so its rows are skipped, not passed.
PILOT_SCHEMAS = {
    "code_mode": ("code-mode.schema.json", "hooks/code-mode.cjs"),
    "owner_feedback": ("owner-feedback.schema.json", "tools/plannotator-adapter.mjs"),
}
EXPECTED_SEED_CONTROLS = (
    "CTRL-SEC-LUKS",
    "CTRL-SEC-NFTABLES-ONEWAY",
    "CTRL-SEC-APPARMOR",
    "CTRL-SEC-VTPM",
)
VERIFICATION_REQUEST_FIELDS = (
    "schema_version",
    "kind",
    "candidate_ref",
    "candidate_revision",
    "claim_id",
    "claim_type",
    "backend",
    "stage",
    "authority",
    "expected_result",
    "command_configuration",
    "selected",
    "required",
)
VERIFICATION_RECEIPT_FIELDS = (
    "schema_version",
    "kind",
    "status",
    "candidate_ref",
    "candidate_revision",
    "claim_id",
    "backend",
    "backend_version",
    "command_configuration",
    "evidence_digest",
    "authority",
    "produced_by",
)
SYN_DIGEST = "b" * 64
PROFILES_FIXTURE_PATH = ROOT / "test" / "fixtures" / "profiles-populated.example.json"
PROFILES_SHIPPED_PATH = ROOT / "profiles.json"
PROFILES_MISSING_SCHEMA = f"missing schemas/{PROFILES_SCHEMA_NAME}"
PROFILES_PRIMARY_FIELDS = ("harness", "model", "reasoning")
PROFILES_FALLBACK_FIELDS = ("condition", "harness", "model", "reasoning")
PROFILES_PACKAGED_DEFAULT_FIELDS = ("default", "providers", "models", "lineups")
PROFILES_ROOT_FIELDS = ("schema_version", "profiles")
PROFILES_DEFAULT_FIELDS = ("planning", "implementation")
PROFILES_INVALID_NAMES = (
    ("profile_name_leading_digit", "1fixture"),
    ("profile_name_with_space", "fixture alpha"),
    ("profile_name_path_like", "fixture/alpha"),
    ("profile_name_leading_underscore", "_fixture"),
    ("profile_name_empty", ""),
)
RETIRED_ROLE_KEYS = (
    "plan_integrator",
    "planning_and_design",
    "surveyor",
    "explorer",
    "crewmate",
    "navigator",
    "park_ranger",
    "validator",
    "requirements_engineer",
    "systems_modeler",
)


def die_env(message: str, code: int = 2) -> None:
    print(f"ENVIRONMENT_FAILURE: {message}", file=sys.stderr)
    raise SystemExit(code)


def pip_install(target: str) -> None:
    if sys.version_info[:2] not in ((3, 12), (3, 14)):
        die_env(
            "scanned rpds-py wheels are cp312 and cp314; python3.12 or python3.14 is required"
        )
    cmd = [
        sys.executable,
        "-m",
        "pip",
        "install",
        "--isolated",
        "--disable-pip-version-check",
        "--no-input",
        "--no-compile",
        "--upgrade-strategy",
        "only-if-needed",
        "--target",
        target,
        "--require-hashes",
        "--no-deps",
        "-r",
        str(REQUIREMENTS),
    ]
    wheelhouse = os.environ.get(WHEELHOUSE_ENV)
    if wheelhouse:
        cmd.extend(["--no-index", "--find-links", wheelhouse])
    try:
        subprocess.check_call(cmd, stdout=sys.stderr, timeout=120)
    except (OSError, subprocess.SubprocessError) as exc:
        die_env(f"isolated pip --require-hashes install failed: {exc}")


def bootstrap() -> None:
    isolated = os.environ.get(ISOLATED_ROOT_ENV)
    if isolated:
        sys.path.insert(0, isolated)
        return
    target = tempfile.mkdtemp(prefix="lite-schema-validator-")
    try:
        pip_install(target)
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            ISOLATED_ROOT_ENV: target,
            "LANG": "C",
        }
        proc = subprocess.run(
            [sys.executable, "-I", "-S", str(Path(__file__).resolve())],
            check=False,
            env=env,
            timeout=60,
        )
        raise SystemExit(proc.returncode)
    except subprocess.TimeoutExpired as exc:
        die_env(f"schema validation timed out: {exc}")
    finally:
        shutil.rmtree(target, ignore_errors=True)


def load_schemas() -> dict[str, dict | None]:
    names = {
        "journey": "journey.schema.json",
        "authority": "authority.schema.json",
        "implementation": "implementation.schema.json",
        "seit": "seit.schema.json",
        "live_exchange": "live-exchange-record.schema.json",
    }
    out: dict[str, dict | None] = {}
    for key, filename in names.items():
        path = SCHEMAS_DIR / filename
        if not path.is_file():
            die_env(f"missing {path.relative_to(ROOT)}")
        with path.open(encoding="utf-8") as fh:
            out[key] = json.load(fh)
    profiles_path = SCHEMAS_DIR / PROFILES_SCHEMA_NAME
    if profiles_path.is_file():
        with profiles_path.open(encoding="utf-8") as fh:
            out["profiles"] = json.load(fh)
    else:
        out["profiles"] = None
    verification_path = SCHEMAS_DIR / VERIFICATION_SCHEMA_NAME
    if verification_path.is_file():
        with verification_path.open(encoding="utf-8") as fh:
            out["verification"] = json.load(fh)
    else:
        out["verification"] = None
    catalogue_path = SCHEMAS_DIR / CONTROL_CATALOGUE_SCHEMA_NAME
    if catalogue_path.is_file():
        with catalogue_path.open(encoding="utf-8") as fh:
            out["control_catalogue"] = json.load(fh)
    else:
        out["control_catalogue"] = None
    for key, (filename, entrypoint) in PILOT_SCHEMAS.items():
        path = SCHEMAS_DIR / filename
        if (ROOT / entrypoint).is_file() and not path.is_file():
            die_env(f"missing schemas/{filename} for installed {entrypoint}")
        out[key] = (
            json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None
        )
    return out


def validator_for(schema: dict):
    from jsonschema import Draft202012Validator
    from referencing import Registry

    return Draft202012Validator(schema, registry=Registry())


def errors_for(schema: dict, instance: object) -> list[str]:
    validator = validator_for(schema)
    messages = []
    for err in validator.iter_errors(instance):
        path = ".".join(str(p) for p in err.absolute_path) or "<root>"
        messages.append(f"{path}: {err.message}")
    return messages


def collect_properties(node: object) -> dict[str, dict]:
    found: dict[str, dict] = {}

    def walk(value: object) -> None:
        if not isinstance(value, dict):
            if isinstance(value, list):
                for item in value:
                    walk(item)
            return
        props = value.get("properties")
        if isinstance(props, dict):
            for name, spec in props.items():
                if isinstance(spec, dict):
                    found[name] = spec
                else:
                    found[name] = {}
        for child in value.values():
            walk(child)

    walk(node)
    return found


def complete_lease(**overrides: object) -> dict:
    lease = {
        "journey": SYN_JOURNEY,
        "controller": "Router",
        "repository": "example/bearing-lite",
        "checkout": "synthetic-checkout",
        "branch": "synthetic-branch",
        "candidate_revision": SYN_REV,
        "acquired_at": "2026-01-01T00:00:00Z",
        "generation": 1,
        "state": "active",
    }
    lease.update(overrides)
    return lease


def complete_journey(**overrides: object) -> dict:
    doc = {
        "schema_version": "1",
        "journey": {
            "id": SYN_JOURNEY,
            "title": "Synthetic portable schema fixture",
            "status": "planning",
            "planning_repository": "example/bearing-lite",
        },
        "checkout_lease": complete_lease(),
        "decisions": [
            {
                "id": SYN_DEC,
                "status": "confirmed",
                "decision": "Public schema tests use synthetic portable fixtures.",
            }
        ],
        "open_decisions": [],
        "planning_receipts": [
            {
                "id": "SYN-RECEIPT-PLAN-001",
                "role": "Router",
                "status": "recorded",
            }
        ],
        "profile_selection": {
            "status": "owner-confirmed",
            "selection_is_authority_grant": False,
        },
    }
    doc.update(overrides)
    return doc


def complete_authority(**overrides: object) -> dict:
    doc = {
        "schema_version": "1",
        "schema": "CONTRACT-SYN-009",
        "id": SYN_AUTH,
        "state": "active",
        "subject": {"journey_id": SYN_JOURNEY},
        "repositories": [{"identity": "example/bearing-lite"}],
        "baseline": {"candidate_revision": SYN_REV},
        "granting_owner_decisions": [SYN_DEC],
        "allowed": {
            "scope": ["synthetic-schema-tests"],
            "actions": ["validate"],
            "paths": ["test/schema-validation.py"],
        },
        "prohibited": {
            "scope": ["publication"],
            "actions": ["publish"],
            "paths": [],
        },
        "role_grants": [{"role": "Implementer"}],
        "effective": True,
        "expiry_conditions": [
            "The granting owner revokes this synthetic envelope.",
            "A later synthetic envelope supersedes this one.",
        ],
        "supersedes": [],
        "approval_receipt": {"id": "SYN-RECEIPT-001"},
    }
    doc.update(overrides)
    return doc


def complete_reasoning_level() -> dict:
    return {"status": "owner-selected", "value": "synthetic"}


def complete_review_path() -> dict:
    return {"status": "owner-selected"}


def complete_slice(**overrides: object) -> dict:
    slice_ = {
        "id": SYN_SLICE,
        "role": "Implementer",
        "goal": "Validate portable Lite artifact schemas with synthetic fixtures.",
        "type": "test-first",
        "requirement_ids": ["AC-SYN-001"],
        "design_ids": ["CONTRACT-SYN-008"],
        "seit_proof_rows": [SYN_PROOF],
        "design_lenses": ["synthetic-portable-lens"],
        "model_route": {"status": "owner-selected"},
        "reasoning_level": complete_reasoning_level(),
        "review_path": complete_review_path(),
        "write_set": ["test/schema-validation.py"],
        "command_ids": ["CMD-LITE-SCHEMA-VALIDATE"],
        "stop_condition": "Stop after schema contract cases.",
        "human_decision": "none",
        "authority_id": SYN_AUTH,
        "dispatchable": True,
    }
    slice_.update(overrides)
    return slice_


def complete_implementation(
    slices: list[dict] | None = None, **overrides: object
) -> dict:
    resolved = slices if slices is not None else [complete_slice()]
    slice_ids = [
        item["id"]
        for item in resolved
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    ] or [SYN_SLICE]
    doc = {
        "schema_version": "1",
        "artifact": {
            "id": "SYN-IMPL-001",
            "type": "implementation.json",
            "status": "draft",
        },
        "source_baseline": {
            "planning_repository": "example/bearing-lite",
            "branch": "synthetic-branch",
            "candidate_revision": SYN_REV,
        },
        "journey_settings": {
            "review_cardinality": {
                "n": 3,
                "k": 2,
                "c": 1,
            }
        },
        "profile_freeze": {
            "state": "frozen",
            "selection_is_authority_grant": False,
        },
        "waves": [
            {
                "id": SYN_WAVE,
                "name": "synthetic-schema-wave",
                "slice_ids": slice_ids,
                "execution_authorized": True,
                "entry": "Synthetic artifacts are complete before the wave starts.",
                "exit": "Synthetic schema-contract evidence is recorded.",
            }
        ],
        "dependencies": [{"from": SYN_WAVE, "to": slice_ids[0]}],
        "slices": resolved,
        "traceability": {
            "requirements": [{"id": "AC-SYN-001"}],
            "contracts": [{"id": "CONTRACT-SYN-008"}],
            "seit_proof_rows": [{"id": SYN_PROOF}],
        },
    }
    doc.update(overrides)
    return doc


def planning_contract_implementation(
    rounds: dict | None = None, wave: dict | None = None, boundary: dict | None = None
) -> dict:
    """complete_implementation plus review_rounds, planning_wave, and boundary_contract."""
    doc = complete_implementation()
    row = {"reviewer_rounds": 1, "repairs_max": 1, "closure": "deterministic_PASS"}
    doc["journey_settings"]["review_rounds"] = [
        {"unit_id": "planning", "unit_kind": "planning", **row},
        {"unit_id": SYN_WAVE, "unit_kind": "wave", **row, **(rounds or {})},
    ]
    sessions = ["mbse", "integration_test"]
    doc["journey_settings"]["planning_wave"] = {
        "required_sessions": sessions,
        "sessions": [
            {
                "session": name,
                "candidate_ref": "plan",
                "candidate_revision": SYN_REV,
                "candidate_digest": SYN_DIGEST,
                "verdict": "READY",
            }
            for name in sessions
        ],
        "closing_candidate": {
            "candidate_ref": "plan",
            "candidate_revision": SYN_REV,
            "candidate_digest": SYN_DIGEST,
        },
        "review_receipt": {
            "path": "gate-evidence/planning-review.json",
            "sha256": SYN_DIGEST,
        },
        "reviews": 1,
        "repairs": 0,
        "closure": "deterministic_PASS",
        "candidate_digest": SYN_DIGEST,
        **(wave or {}),
    }
    doc["boundary_contract"] = boundary or {
        "not_applicable": True,
        "reason": "No material boundary.",
    }
    return doc


def unreviewed_planning_implementation(
    sessions: list[str], extra: dict | None = None
) -> dict:
    """Planning contract whose owner did not request planning review (F2 repair)."""
    doc = planning_contract_implementation()
    wave = doc["journey_settings"]["planning_wave"]
    for key in ("review_receipt",):
        wave.pop(key, None)
    wave.update(
        {
            "required_sessions": sessions,
            "sessions": [
                {
                    "session": name,
                    "candidate_ref": "plan",
                    "candidate_revision": SYN_REV,
                    "candidate_digest": SYN_DIGEST,
                    "verdict": "READY",
                }
                for name in sessions
            ],
            "review_requested": False,
            "reviews": 0,
            "repairs": 0,
            **(extra or {}),
        }
    )
    return doc


def owner_authorized_round(**overrides: object) -> dict:
    """#303: one owner-approved planning review round beyond the budget."""
    row = {
        "round_number": 2,
        "owner_decision": "OD-ROUND-2",
        "review_receipt": {
            "path": "gate-evidence/planning-review-2.json",
            "sha256": SYN_DIGEST,
        },
        "repairs": 0,
    }
    row.update(overrides)
    return {key: value for key, value in row.items() if value is not None}


def complete_proof(**overrides: object) -> dict:
    proof = {
        "id": SYN_PROOF,
        "kind": "verification",
        "requirement_id": "AC-SYN-001",
        "design_id": "CONTRACT-SYN-007",
        "command_id": "CMD-LITE-SCHEMA-VALIDATE",
        "method": "inspection",
        "preconditions": [
            "Synthetic portable schema documents exist.",
            "CMD-LITE-SCHEMA-VALIDATE uses isolated Draft 2020-12 validation.",
        ],
        "stimulus_or_procedure": (
            "Validate the synthetic SEIT record, including named always-on "
            "sections and the complete proof-case field set."
        ),
        "expected_result": (
            "Draft 2020-12 accepts a complete synthetic SEIT and rejects "
            "labels-only sections and four-field proof stubs."
        ),
        "observable_evidence": (
            "CMD-LITE-SCHEMA-VALIDATE pass/fail lines for synthetic SEIT fixtures."
        ),
        "pass_fail_rule": (
            "PASS if named sections and complete proof fields are present and "
            "incomplete records are rejected; FAIL otherwise."
        ),
        "method_fields": {
            "inspection_article": "synthetic seit.json",
            "inspection_criteria": (
                "named always-on sections with content and complete proof-case fields"
            ),
            "inspection_record": "CMD-LITE-SCHEMA-VALIDATE output",
        },
        "negative_or_failure_case": (
            "Reject always_on_sections labels and method/evidence/pass_fail stubs."
        ),
    }
    proof.update(overrides)
    return proof


def complete_seit(**overrides: object) -> dict:
    doc = {
        "schema_version": "1",
        "source_baseline": {
            "planning_repository": "example/bearing-lite",
            "branch": "synthetic-branch",
            "candidate_revision": SYN_REV,
        },
        "decision_baseline": {
            "kind": "stable-identities-and-statuses",
            "not_whole_file_journey_digest": True,
            "confirmed_decisions": {
                "first_id": SYN_DEC,
                "last_id": SYN_DEC,
                "count": 1,
                "status": "confirmed",
            },
            "open_items": [],
        },
        "responsibility_and_change_authority": {
            "author": "Integration and Test",
            "change_authority": "owner-approved planning artifacts",
            "publication_not_implied": True,
        },
        "applicable_documents_and_precedence": {
            "order": [
                "synthetic-technical-plan",
                "synthetic-design",
                "synthetic-seit",
            ],
            "tailoring": "Always-on V&V sections stay required for portable Lite artifacts.",
        },
        "system_description_and_requirements_flowdown": {
            "system": "synthetic portable planning engine",
            "flowdown": "Acceptance rows allocate to named V&V sections and proof cases.",
            "architecture_context": "Public schema tests use synthetic fixtures only.",
        },
        "vv_methods": {
            "analysis": {"use": "structure and allocation checks"},
            "inspection": {"use": "artifact field inspection"},
            "demonstration": {"use": "command output observation"},
            "test": {"use": "executable schema regressions"},
            "evaluation": {"use": "independent assurance later"},
        },
        "levels": [
            {"id": "SYN-L1", "description": "Synthetic artifact completeness"},
            {
                "id": "SYN-L2",
                "description": "Synthetic integration of the four documents",
            },
        ],
        "environments_fixtures_data_simulations_support": {
            "environments": [{"id": "SYN-ENV-LOCAL", "kind": "isolated-python"}],
            "fixtures": [{"id": "SYN-FIX-SCHEMA", "kind": "public-safe-json"}],
            "datasets": ["synthetic-schema-records"],
            "simulations": "none",
            "support": ["python3.12", "isolated-jsonschema"],
        },
        "procedures_and_commands": [
            {
                "id": "CMD-LITE-SCHEMA-VALIDATE",
                "type": "existing-command",
                "command": "python3 test/schema-validation.py",
                "source": "alphazede/bearing-lite",
            }
        ],
        "evidence_and_pass_fail": {
            "rules": [
                "Complete synthetic records of the approved structures must be accepted.",
                "Labels-only sections and four-field proof stubs must be rejected.",
            ]
        },
        "anomaly_corrective_closure": {
            "on_anomaly": "Record the schema mismatch and stop.",
            "rollback": "Do not edit product schemas from this test packet.",
            "closure": "Close after a later product repair makes complete synthetics pass.",
        },
        "integration_vv_sequence": [
            {
                "step": 1,
                "name": "validate-synthetic-seit",
                "post_step_proof_ids": [SYN_PROOF],
            }
        ],
        "proof_cases": [complete_proof()],
    }
    doc.update(overrides)
    return doc


def sparse_slice() -> dict:
    """Former complete_slice: sibling reasoning string, no reasoning_level."""
    return {
        "id": SYN_SLICE,
        "role": "Implementer",
        "goal": "Validate portable Lite artifact schemas with synthetic fixtures.",
        "type": "test-first",
        "requirement_ids": ["AC-SYN-001"],
        "design_ids": ["CONTRACT-SYN-008"],
        "seit_proof_rows": [SYN_PROOF],
        "design_lenses": ["synthetic-portable-lens"],
        "model_route": {"status": "owner-selected"},
        "reasoning": "synthetic owner-selected route",
        "review_path": {"status": "owner-selected"},
        "write_set": ["test/schema-validation.py"],
        "command_ids": ["CMD-LITE-SCHEMA-VALIDATE"],
        "stop_condition": "Stop after schema contract cases.",
        "human_decision": "none",
        "authority_id": SYN_AUTH,
        "dispatchable": True,
    }


def sparse_implementation() -> dict:
    """Former complete_implementation: schema_version, empty cardinality, one slice."""
    return {
        "schema_version": "1",
        "journey_settings": {"review_cardinality": {}},
        "slices": [sparse_slice()],
    }


def sparse_proof() -> dict:
    """Former four-field proof stub."""
    return {
        "id": SYN_PROOF,
        "method": "inspection",
        "evidence": "synthetic observable artifact bytes",
        "pass_fail": "PASS if required structure is present; FAIL if it is missing",
    }


def sparse_seit() -> dict:
    """Former complete_seit: always_on_sections labels plus four-field proof."""
    return {
        "schema_version": "1",
        "always_on_sections": list(SPARSE_ALWAYS_ON_SECTION_LABELS),
        "decision_baseline": {"kind": "stable-identities-and-statuses"},
        "proof_cases": [sparse_proof()],
    }


def omit(doc: dict, *keys: str) -> dict:
    out = dict(doc)
    for key in keys:
        out.pop(key, None)
    return out


def omit_nested(doc: dict, *keys: str) -> dict:
    out = copy.deepcopy(doc)
    cur: object = out
    for key in keys[:-1]:
        if isinstance(cur, list):
            cur = cur[int(key)]
        elif isinstance(cur, dict):
            cur = cur[key]
        else:
            raise TypeError(f"cannot descend into {type(cur).__name__} at {keys}")
    last = keys[-1]
    if isinstance(cur, dict):
        cur.pop(last, None)
    elif isinstance(cur, list):
        del cur[int(last)]
    else:
        raise TypeError(f"cannot omit from {type(cur).__name__}")
    return out


def has_content(value: object) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, (list, dict)):
        return len(value) > 0
    return True


def empty_shipped_catalog() -> dict:
    with PROFILES_SHIPPED_PATH.open(encoding="utf-8") as fh:
        return copy.deepcopy(json.load(fh))


def load_profiles_fixture() -> dict:
    with PROFILES_FIXTURE_PATH.open(encoding="utf-8") as fh:
        return json.load(fh)


def complete_user_catalog(**overrides: object) -> dict:
    """Alpha + beta only. fixture-gamma is the TDD-positive test_implementer catalog."""
    doc = load_profiles_fixture()
    profiles = doc.get("profiles")
    if isinstance(profiles, dict):
        profiles.pop("fixture-gamma", None)
    doc.update(overrides)
    return doc


def complete_populated_fixture_catalog(**overrides: object) -> dict:
    doc = load_profiles_fixture()
    doc.update(overrides)
    return doc


def catalog_from_fixture_profiles(*names: str) -> dict:
    fixture = load_profiles_fixture()
    return {
        "schema_version": 1,
        "profiles": {name: copy.deepcopy(fixture["profiles"][name]) for name in names},
    }


def with_review_capability(enabled: bool, required: bool) -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["review"] = {
        "coverage_assist": {"enabled": enabled, "required": required}
    }
    return doc


def review_missing_enabled() -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["review"] = {"coverage_assist": {"required": True}}
    return doc


def review_unknown_key() -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["review"] = {"not_a_capability": {"enabled": True}}
    return doc


def with_assurance_repair(enabled: bool) -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["assurance_repair"] = {"enabled": enabled}
    return doc


def assurance_repair_missing_enabled() -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["assurance_repair"] = {}
    return doc


def assurance_repair_unknown_key() -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["assurance_repair"] = {
        "enabled": True,
        "not_a_field": True,
    }
    return doc


def with_reviewer_repair(enabled: bool) -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["reviewer_repair"] = {"enabled": enabled}
    return doc


def reviewer_repair_missing_enabled() -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["reviewer_repair"] = {}
    return doc


def reviewer_repair_non_boolean_enabled() -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["reviewer_repair"] = {"enabled": "true"}
    return doc


def reviewer_repair_unknown_key() -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["reviewer_repair"] = {
        "enabled": True,
        "not_a_field": True,
    }
    return doc


def complete_profile() -> dict:
    return copy.deepcopy(complete_user_catalog()["profiles"]["fixture-alpha"])


def catalog_named(name: str) -> dict:
    return {
        "schema_version": 1,
        "profiles": {name: complete_profile()},
    }


def profile_session_route(*, enabled: bool = True, cadence: str | None = None) -> dict:
    route = {
        "enabled": enabled,
        "primary": {
            "harness": "harness-a",
            "model": "model-a",
            "reasoning": "reasoning-a",
        },
        "ordered_fallbacks": [],
    }
    if cadence is not None:
        route["cadence"] = cadence
    return route


def catalog_with_role_sessions(role: str, sessions: dict) -> dict:
    doc = complete_user_catalog()
    doc["profiles"]["fixture-alpha"]["roles"][role] = {
        "sessions": copy.deepcopy(sessions),
    }
    return doc


def catalog_omitting_roles(*roles: str) -> dict:
    doc = complete_user_catalog()
    profile_roles = doc["profiles"]["fixture-alpha"]["roles"]
    for role in roles:
        profile_roles.pop(role, None)
    return doc


def duplicate_raw_key_messages(raw: str) -> list[str]:
    found: list[str] = []

    def hook(pairs: list[tuple[str, object]]) -> dict:
        seen: dict[str, object] = {}
        for key, value in pairs:
            if key in seen:
                found.append(f'duplicate raw JSON key "{key}"')
            seen[key] = value
        return seen

    try:
        json.loads(raw, object_pairs_hook=hook)
    except json.JSONDecodeError:
        found.append("catalog is not JSON")
    return found


def profiles_extra_oracle_messages(instance: object, raw: str | None) -> list[str]:
    """Checks JSON Schema cannot solely express. Not a catalog service."""
    messages: list[str] = []
    if raw is not None:
        messages.extend(duplicate_raw_key_messages(raw))
    if not isinstance(instance, dict):
        return messages
    if "lineups" in instance:
        messages.append("catalog uses retired live field lineups")
    profiles = instance.get("profiles")
    if isinstance(profiles, dict):
        folded: dict[str, str] = {}
        for name in profiles:
            key = name.lower()
            prior = folded.get(key)
            if prior is not None and prior != name:
                messages.append(
                    f"profiles: ASCII case-fold collision {prior!r} and {name!r}"
                )
            else:
                folded[key] = name
        for name, profile in profiles.items():
            if not isinstance(profile, dict):
                continue
            roles = profile.get("roles")
            if not isinstance(roles, dict):
                continue
            for role_key in roles:
                if role_key in RETIRED_ROLE_KEYS:
                    messages.append(f"profiles.{name}.roles: retired role {role_key!r}")
    defaults = instance.get("defaults")
    if isinstance(defaults, dict) and isinstance(profiles, dict):
        for field in PROFILES_DEFAULT_FIELDS:
            if field not in defaults:
                continue
            value = defaults[field]
            if value not in profiles:
                messages.append(
                    f"defaults.{field}: does not resolve to an existing profile name"
                )
    return messages


def profiles_errors(schema: dict, instance: object, raw: str | None) -> list[str]:
    parsed = instance
    if parsed is None and raw is not None:
        parsed = json.loads(raw)
    messages = errors_for(schema, parsed)
    messages.extend(profiles_extra_oracle_messages(parsed, raw))
    return messages


def raw_duplicate_profile_keys() -> str:
    profile = json.dumps(complete_profile(), separators=(",", ":"))
    return (
        '{"schema_version":1,"profiles":{'
        f'"fixture-alpha":{profile},'
        f'"fixture-alpha":{profile}'
        "}}"
    )


def cases() -> list[tuple[str, str, str, object, str]]:
    """(seit_id, name, schema_key, instance, expect accept|reject)."""
    exchange = {
        "time": "2026-11-19T10:00:00+00:00",
        "from": "implementer",
        "to": "reviewer",
        "request_id": "request-1",
        "reply_to": None,
        "body_path": "live/W1/messages/request-1.md",
        "body_sha256": "a" * 64,
        "delivered": False,
        "attempts": 2,
        "allowed": False,
        "role_file_digests": {"implementer": {"src/a.js": "b" * 64}},
    }
    out: list[tuple[str, str, str, object, str]] = [
        ("HLW-VC-025", "exchange_advisory_flags", "live_exchange", exchange, "accept"),
        (
            "HLW-VC-025",
            "exchange_refused",
            "live_exchange",
            dict(exchange, attempts=0),
            "accept",
        ),
        (
            "HLW-VC-025",
            "exchange_undelivered_without_attempt",
            "live_exchange",
            dict(exchange, attempts=0, allowed=True),
            "reject",
        ),
        (
            "HLW-VC-025",
            "exchange_delivered_without_attempt",
            "live_exchange",
            dict(exchange, attempts=0, delivered=True),
            "reject",
        ),
        (
            "HLW-VC-025",
            "exchange_reply",
            "live_exchange",
            dict(exchange, reply_to="request-0"),
            "accept",
        ),
        *[
            (
                "HLW-VC-025",
                f"exchange_invalid_{field}",
                "live_exchange",
                {**exchange, field: value},
                "reject",
            )
            for field, value in (
                ("time", "2026-11-19T10:00:00-06:00"),
                ("attempts", 3),
                ("body_sha256", "unbound"),
                ("allowed", "false"),
                ("role_file_digests", {"implementer": {"src/a.js": "unbound"}}),
            )
        ],
        (
            "SEIT-EMV-024",
            "incomplete_journey_document",
            "journey",
            {"schema_version": "1"},
            "reject",
        ),
        (
            "SEIT-EMV-024",
            "incomplete_authority_document",
            "authority",
            {
                "schema_version": "1",
                "id": SYN_AUTH,
                "state": "active",
                "effective": True,
            },
            "reject",
        ),
        (
            "SEIT-EMV-022",
            "incomplete_implementation_document",
            "implementation",
            {"schema_version": "1"},
            "reject",
        ),
        (
            "SEIT-EMV-021",
            "incomplete_seit_document",
            "seit",
            {"schema_version": "1"},
            "reject",
        ),
        (
            "SEIT-EMV-021",
            "sparse_complete_seit_labels_only",
            "seit",
            sparse_seit(),
            "reject",
        ),
        (
            "SEIT-EMV-021",
            "seit_four_field_proof_stub",
            "seit",
            complete_seit(proof_cases=[sparse_proof()]),
            "reject",
        ),
        (
            "SEIT-EMV-021",
            "seit_empty_proof_case",
            "seit",
            complete_seit(proof_cases=[{}]),
            "reject",
        ),
        (
            "SEIT-EMV-021",
            "seit_proof_case_missing_structure",
            "seit",
            complete_seit(proof_cases=[{"id": "SEIT-SYN-002", "method": "inspection"}]),
            "reject",
        ),
        (
            "SEIT-EMV-022",
            "sparse_complete_implementation",
            "implementation",
            sparse_implementation(),
            "reject",
        ),
        *[
            (
                "RC6-5",
                f"manifest_model_trace_{shape}",
                "implementation",
                complete_implementation(
                    dod_manifest={
                        "template_version": "1.0.1",
                        "output_name": "review.html",
                        "title": "Trace fixture",
                        "models": [{"id": "MODEL-1", "trace": trace}],
                    }
                ),
                expect,
            )
            for shape, trace, expect in [
                ("string", "REQ-001, REQ-002", "accept"),
                ("array", ["REQ-001", "REQ-002"], "reject"),
            ]
        ],
        (
            "SEIT-EMV-022",
            "implementation_light_slice_complete",
            "implementation",
            complete_implementation(
                slices=[
                    complete_slice(
                        role="Light Implementer",
                        work_class="light",
                        work_class_reason="scaffold run",
                        command_ids=["CMD-1"],
                    )
                ]
            ),
            "accept",
        ),
        (
            "SEIT-EMV-022",
            "implementation_light_slice_without_command",
            "implementation",
            complete_implementation(
                slices=[
                    complete_slice(
                        role="Light Implementer",
                        work_class="light",
                        work_class_reason="scaffold run",
                        command_ids=[],
                    )
                ]
            ),
            "reject",
        ),
        (
            "SEIT-EMV-022",
            "implementation_light_slice_wrong_role",
            "implementation",
            complete_implementation(
                slices=[
                    complete_slice(
                        role="Implementer",
                        work_class="light",
                        work_class_reason="scaffold run",
                        command_ids=["CMD-1"],
                    )
                ]
            ),
            "reject",
        ),
        (
            "SEIT-EMV-022",
            "implementation_work_class_outside_enum",
            "implementation",
            complete_implementation(slices=[complete_slice(work_class="easy")]),
            "reject",
        ),
        (
            "SEIT-EMV-022",
            "implementation_sparse_reasoning_string",
            "implementation",
            complete_implementation(
                slices=[
                    omit(complete_slice(), "reasoning_level")
                    | {"reasoning": "synthetic owner-selected route"}
                ]
            ),
            "reject",
        ),
        (
            "SEIT-EMV-022",
            "slice_empty_object",
            "implementation",
            complete_implementation(slices=[{}]),
            "reject",
        ),
        (
            "SEIT-EMV-024",
            "invalid_lease_generation_type",
            "journey",
            complete_journey(checkout_lease=complete_lease(generation="1")),
            "reject",
        ),
        (
            "SEIT-EMV-022",
            "invalid_human_decision_type",
            "implementation",
            complete_implementation(slices=[complete_slice(human_decision=3)]),
            "reject",
        ),
        (
            "SEIT-EMV-022",
            "invalid_slices_type",
            "implementation",
            complete_implementation(slices={"id": SYN_SLICE}),
            "reject",
        ),
        (
            "SEIT-EMV-021",
            "invalid_proof_cases_type",
            "seit",
            complete_seit(proof_cases={}),
            "reject",
        ),
        (
            "SEIT-EMV-024",
            "authority_sparse_granting_owner_decision",
            "authority",
            omit(complete_authority(), "granting_owner_decisions")
            | {"granting_owner_decision": SYN_DEC},
            "reject",
        ),
        (
            "SEIT-EMV-024",
            "authority_sparse_expiry",
            "authority",
            omit(complete_authority(), "expiry_conditions") | {"expiry": None},
            "reject",
        ),
        # R1: effective is a boolean gate. The string "false" is truthy under
        # ordinary consumption, so a string must be rejected outright.
        (
            "SEIT-EMV-024",
            "authority_effective_string_false",
            "authority",
            complete_authority(effective="false"),
            "reject",
        ),
        (
            "SEIT-EMV-024",
            "authority_expiry_conditions_object",
            "authority",
            complete_authority(expiry_conditions={"note": "synthetic-object-expiry"}),
            "reject",
        ),
    ]

    for field in JOURNEY_TOP_FIELDS:
        out.append(
            (
                "SEIT-EMV-024",
                f"journey_missing_{field}",
                "journey",
                omit_nested(complete_journey(), field),
                "reject",
            )
        )
    for field in JOURNEY_IDENTITY_FIELDS:
        out.append(
            (
                "SEIT-EMV-024",
                f"journey_identity_missing_{field}",
                "journey",
                omit_nested(complete_journey(), "journey", field),
                "reject",
            )
        )
    for field in LEASE_IDENTITY_FIELDS:
        out.append(
            (
                "SEIT-EMV-024",
                f"checkout_lease_missing_{field}",
                "journey",
                omit_nested(complete_journey(), "checkout_lease", field),
                "reject",
            )
        )
    for field in AUTHORITY_TOP_FIELDS:
        out.append(
            (
                "SEIT-EMV-024",
                f"authority_missing_{field}",
                "authority",
                omit_nested(complete_authority(), field),
                "reject",
            )
        )
    for field in ALLOWED_PROHIBITED_FIELDS:
        out.append(
            (
                "SEIT-EMV-024",
                f"authority_allowed_missing_{field}",
                "authority",
                omit_nested(complete_authority(), "allowed", field),
                "reject",
            )
        )
        out.append(
            (
                "SEIT-EMV-024",
                f"authority_prohibited_missing_{field}",
                "authority",
                omit_nested(complete_authority(), "prohibited", field),
                "reject",
            )
        )
    for field in IMPLEMENTATION_TOP_FIELDS:
        out.append(
            (
                "SEIT-EMV-022",
                f"implementation_missing_{field}",
                "implementation",
                omit_nested(complete_implementation(), field),
                "reject",
            )
        )
    for field in CARDINALITY_FIELDS:
        out.append(
            (
                "SEIT-EMV-028",
                f"implementation_cardinality_missing_{field}",
                "implementation",
                omit_nested(
                    complete_implementation(),
                    "journey_settings",
                    "review_cardinality",
                    field,
                ),
                "reject",
            )
        )
    for field in SLICE_FIELDS:
        out.append(
            (
                "SEIT-EMV-022",
                f"slice_missing_{field}",
                "implementation",
                omit_nested(complete_implementation(), "slices", "0", field),
                "reject",
            )
        )
    for field in NAMED_SEIT_SECTIONS:
        out.append(
            (
                "SEIT-EMV-021",
                f"seit_missing_{field}",
                "seit",
                omit_nested(complete_seit(), field),
                "reject",
            )
        )
    out.append(
        (
            "SEIT-EMV-021",
            "seit_missing_proof_cases",
            "seit",
            omit_nested(complete_seit(), "proof_cases"),
            "reject",
        )
    )
    for field in PROOF_FIELDS:
        out.append(
            (
                "SEIT-EMV-021",
                f"proof_missing_{field}",
                "seit",
                omit_nested(complete_seit(), "proof_cases", "0", field),
                "reject",
            )
        )

    out.extend(
        [
            (
                "SEIT-EMV-024",
                "complete_journey_document",
                "journey",
                complete_journey(),
                "accept",
            ),
            (
                "SEIT-EMV-024",
                "journey_released_lease_without_release_fields",
                "journey",
                complete_journey(checkout_lease=complete_lease(state="released")),
                "reject",
            ),
            (
                "SEIT-EMV-024",
                "journey_released_lease_with_release_fields",
                "journey",
                complete_journey(
                    checkout_lease=complete_lease(
                        state="released",
                        released_at="2026-01-02T00:00:00Z",
                        release_reason="COMPLETE",
                    )
                ),
                "accept",
            ),
            (
                "SEIT-EMV-024",
                "journey_status_outside_enum",
                "journey",
                complete_journey(
                    journey={
                        "id": SYN_JOURNEY,
                        "title": "Synthetic portable schema fixture",
                        "status": "done",
                        "planning_repository": "example/bearing-lite",
                    }
                ),
                "reject",
            ),
            (
                "SEIT-EMV-024",
                "journey_decision_manifest_delivery_accepted",
                "journey",
                complete_journey(
                    decisions=[
                        {
                            "id": SYN_DEC,
                            "status": "confirmed",
                            "decision": "Owner approved planning package.",
                            "manifest_delivery": {
                                "path": "docs/plans/example/example-dod-manifest.html",
                                "sha256": SYN_DIGEST,
                                "opened_in": "Chrome",
                                "delivered_at": "2026-11-26T00:00:00Z",
                            },
                        }
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-024",
                "journey_authority_event_manifest_delivery_accepted",
                "journey",
                complete_journey(
                    authority_events=[
                        {
                            "id": "AUTH-SYN-EV-001",
                            "event_type": "authority_activation",
                            "manifest_delivery": {
                                "path": "docs/plans/example/example-dod-manifest.html",
                                "sha256": SYN_DIGEST,
                            },
                        }
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-024",
                "journey_manifest_delivery_missing_sha256",
                "journey",
                complete_journey(
                    decisions=[
                        {
                            "id": SYN_DEC,
                            "status": "confirmed",
                            "decision": "Owner approved planning package.",
                            "manifest_delivery": {
                                "path": "docs/plans/example/example-dod-manifest.html",
                            },
                        }
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-024",
                "journey_manifest_delivery_bad_sha256",
                "journey",
                complete_journey(
                    decisions=[
                        {
                            "id": SYN_DEC,
                            "status": "confirmed",
                            "decision": "Owner approved planning package.",
                            "manifest_delivery": {
                                "path": "docs/plans/example/example-dod-manifest.html",
                                "sha256": "not-a-sha256",
                            },
                        }
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-024",
                "complete_authority_document",
                "authority",
                complete_authority(),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "complete_implementation_document",
                "implementation",
                complete_implementation(),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "complete_seit_document",
                "seit",
                complete_seit(),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_planning_input_row_with_git_blob",
                "seit",
                complete_seit(
                    source_baseline=complete_seit()["source_baseline"]
                    | {
                        "planning_inputs": [
                            {
                                "path": "plan.md",
                                "sha256": SYN_DIGEST,
                                "git_blob": "a" * 40,
                            }
                        ]
                    }
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_planning_input_row_retains_provenance",
                "seit",
                complete_seit(
                    source_baseline=complete_seit()["source_baseline"]
                    | {
                        "planning_inputs": [
                            {
                                "path": "plan.md",
                                "sha256": SYN_DIGEST,
                                "source_note": "Author handoff",
                            }
                        ]
                    }
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_planning_input_row_git_blob_only",
                "seit",
                complete_seit(
                    source_baseline=complete_seit()["source_baseline"]
                    | {"planning_inputs": [{"path": "plan.md", "git_blob": "a" * 40}]}
                ),
                "reject",
            ),
            # Optional gate-cost fields: present and absent both validate; bad values reject.
            (
                "SEIT-EMV-021",
                "seit_proof_with_resource_group_and_gate_cost",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            resource_group="engine", expected_gate_seconds=45
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_empty_resource_group",
                "seit",
                complete_seit(proof_cases=[complete_proof(resource_group="")]),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_nonstring_resource_group",
                "seit",
                complete_seit(proof_cases=[complete_proof(resource_group=1)]),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_minimum_gate_seconds",
                "seit",
                complete_seit(proof_cases=[complete_proof(expected_gate_seconds=1)]),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_zero_gate_seconds",
                "seit",
                complete_seit(proof_cases=[complete_proof(expected_gate_seconds=0)]),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_string_gate_seconds",
                "seit",
                complete_seit(proof_cases=[complete_proof(expected_gate_seconds="45")]),
                "reject",
            ),
            # Optional oracle-source field: present validates, absent validates.
            (
                "SEIT-EMV-021",
                "seit_proof_with_oracle_source",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="Requirement REQ-SYN-001 text, independently worked example."
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_circular_oracle_source",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="Expected value obtained by calling the production helper computeTotal on the same inputs."
                        )
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_neutral_independent_production_code",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="Requirement REQ-7; independent of production code"
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_neutral_golden_output_before_algorithm_change",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="Golden output captured before the production algorithm changed"
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_negated_not_derived_from_production_logic",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="Published vector; not derived from production logic"
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_never_derived_from_production_logic",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="never derived from production logic"
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_computed_by_calling_production_helper",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="computed by calling the production helper computeTotal"
                        )
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_expected_equals_production_helper_output",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="expected = production helper output"
                        )
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_reimplements_production_algorithm",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="reimplements the production algorithm"
                        )
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_copied_formula_from_production",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(oracle_source="copied formula from production")
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_derived_from_production_code_path",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            oracle_source="derived from the production code path"
                        )
                    ]
                ),
                "reject",
            ),
            # Property-based applicability: applicable and justified
            # non-applicable both validate; unknown applicability rejects.
            (
                "SEIT-EMV-021",
                "seit_proof_applicable_property_based",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            property_based={
                                "applicability": "applicable",
                                "rationale": "Applicable: invariant 'total equals sum(quantity*unit_price) plus tax and is non-negative' over domain 'lists of 1..8 items, quantity 1..10, unit_price 0..100' per CONTRACT-SYN-007; 3 fixed examples miss empty-list and max-tax boundary; ties to AC-SYN-001 and REQ-SYN-001.",
                                "invariant_source": "Requirement REQ-SYN-001; design CONTRACT-SYN-007",
                            }
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_justified_nonapplicable_property_based",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            property_based={
                                "applicability": "not_applicable",
                                "rationale": "Not applicable: SEIT-SYN-001 inspects 2 boolean flags (flag A x flag B, 4 total combinations); 4 fixed examples exhaust the whole domain, so no shrinking generator is needed.",
                            }
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-021",
                "seit_proof_unknown_property_applicability",
                "seit",
                complete_seit(
                    proof_cases=[
                        complete_proof(
                            property_based={
                                "applicability": "mandatory",
                                "rationale": "Synthetic invalid applicability value.",
                            }
                        )
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-021",
                "planning_repair_complete_seit_corpus",
                "seit",
                json.loads(
                    (ROOT / "test/fixtures/planning-repair-package.json").read_text()
                )["seit"],
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "planning_repair_complete_implementation_corpus",
                "implementation",
                json.loads(
                    (ROOT / "test/fixtures/planning-repair-package.json").read_text()
                )["implementation"],
                "accept",
            ),
            *(
                (
                    requirement,
                    f"example_plan_{artifact}",
                    artifact,
                    json.loads(
                        (ROOT / f"docs/examples/json-output/{artifact}.json").read_text(
                            encoding="utf-8"
                        )
                    ),
                    "accept",
                )
                for requirement, artifact in (
                    ("SEIT-EMV-021", "seit"),
                    ("SEIT-EMV-022", "implementation"),
                )
            ),
            # F1/F2 receipt identities are shaped here; real file/lineage rejection runs in Node.
            (
                "SEIT-EMV-022",
                "planning_session_without_revision",
                "implementation",
                omit_nested(
                    planning_contract_implementation(),
                    "journey_settings",
                    "planning_wave",
                    "sessions",
                    "0",
                    "candidate_revision",
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "planning_session_without_digest",
                "implementation",
                omit_nested(
                    planning_contract_implementation(),
                    "journey_settings",
                    "planning_wave",
                    "sessions",
                    "0",
                    "candidate_digest",
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "planning_review_reference_bad_digest",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "review_receipt": {
                            "path": "gate-evidence/review.json",
                            "sha256": "bad",
                        }
                    }
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "planning_closing_candidate_incomplete",
                "implementation",
                planning_contract_implementation(
                    wave={"closing_candidate": {"candidate_ref": "plan"}}
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "planning_repair_lineage_complete",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "repairs": 1,
                        "repair": {
                            "from_candidate": {
                                "candidate_ref": "plan",
                                "candidate_revision": "before",
                                "candidate_digest": SYN_DIGEST,
                            },
                            "to_candidate": {
                                "candidate_ref": "plan",
                                "candidate_revision": "after",
                                "candidate_digest": SYN_DIGEST,
                            },
                            "deterministic_gate": "PASS",
                        },
                    }
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "planning_repair_lineage_missing_target",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "repair": {
                            "from_candidate": {
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                            },
                            "deterministic_gate": "PASS",
                        }
                    }
                ),
                "reject",
            ),
            # #157/#205/#155 future-planning contract: shape only; plan-package.cjs owns completeness.
            (
                "SEIT-EMV-022",
                "implementation_planning_contract_complete",
                "implementation",
                planning_contract_implementation(),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_wave_without_review",
                "implementation",
                planning_contract_implementation(rounds={"reviewer_rounds": 0}),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_phase_cannot_omit_review_round",
                "implementation",
                planning_contract_implementation(
                    rounds={"unit_kind": "phase", "reviewer_rounds": 0}
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_review_round_second_round",
                "implementation",
                planning_contract_implementation(rounds={"reviewer_rounds": 2}),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_review_round_second_repair",
                "implementation",
                planning_contract_implementation(rounds={"repairs_max": 2}),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_review_round_rereview_closure",
                "implementation",
                planning_contract_implementation(rounds={"closure": "rereview"}),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_second_review",
                "implementation",
                planning_contract_implementation(wave={"reviews": 2}),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_owner_authorized_round",
                "implementation",
                planning_contract_implementation(
                    wave={"owner_authorized_rounds": [owner_authorized_round()]}
                ),
                "accept",
            ),
            *(
                (
                    "SEIT-EMV-022",
                    f"implementation_planning_wave_extra_round_{name}",
                    "implementation",
                    planning_contract_implementation(
                        wave={
                            "owner_authorized_rounds": [
                                owner_authorized_round(**overrides)
                            ]
                        }
                    ),
                    "reject",
                )
                for name, overrides in (
                    ("without_owner_decision", {"owner_decision": None}),
                    ("blank_owner_decision", {"owner_decision": " "}),
                    ("without_receipt", {"review_receipt": None}),
                    ("second_repair", {"repairs": 2}),
                    ("numbered_one", {"round_number": 1}),
                )
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_second_repair",
                "implementation",
                planning_contract_implementation(wave={"repairs": 2}),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_unknown_session",
                "implementation",
                planning_contract_implementation(
                    wave={"required_sessions": ["mbse", "integration_test", "scribe"]}
                ),
                "reject",
            ),
            # F2 repair: optional specialists and owner-requested-only planning review.
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_retired_design_session",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "required_sessions": ["planning_and_design", "integration_test"]
                    }
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_session_inputs_with_git_blob",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "sessions": [
                            {
                                "session": "mbse",
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                                "verdict": "READY",
                                "inputs": [
                                    {
                                        "path": "plan.md",
                                        "sha256": SYN_DIGEST,
                                        "git_blob": "a" * 40,
                                    }
                                ],
                            },
                            {
                                "session": "integration_test",
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                                "verdict": "READY",
                            },
                        ]
                    }
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_session_inputs_git_blob_only",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "sessions": [
                            {
                                "session": "mbse",
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                                "verdict": "READY",
                                "inputs": [{"path": "plan.md", "git_blob": "a" * 40}],
                            },
                            {
                                "session": "integration_test",
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                                "verdict": "READY",
                            },
                        ]
                    }
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_candidate_ready_with_external_open_items",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "sessions": [
                            {
                                "session": "mbse",
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                                "verdict": "CANDIDATE_READY",
                                "external_open_items": [
                                    {
                                        "id": "EXT-1",
                                        "owner": "orchestrator",
                                        "summary": "Finalize slice write_set mapping.",
                                        "status": "closed",
                                        "closed_by": "orchestrator",
                                    }
                                ],
                            },
                            {
                                "session": "integration_test",
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                                "verdict": "READY",
                            },
                        ]
                    }
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_candidate_ready_external_item_missing_owner",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "sessions": [
                            {
                                "session": "mbse",
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                                "verdict": "CANDIDATE_READY",
                                "external_open_items": [
                                    {
                                        "id": "EXT-1",
                                        "summary": "Missing owner.",
                                        "status": "open",
                                    }
                                ],
                            },
                            {
                                "session": "integration_test",
                                "candidate_ref": "plan",
                                "candidate_revision": SYN_REV,
                                "candidate_digest": SYN_DIGEST,
                                "verdict": "READY",
                            },
                        ]
                    }
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_edit_records_accepted",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "edit_records": [
                            {
                                "path": "seit.json",
                                "kind": "hash_binding",
                                "field": "source_baseline.planning_inputs[0].sha256",
                                "before": "0" * 64,
                                "after": SYN_DIGEST,
                                "before_sha256": "1" * 64,
                                "after_sha256": SYN_DIGEST,
                                "reason": "Refresh source hash after assembly.",
                            }
                        ]
                    }
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_edit_records_meaning_kind_rejected",
                "implementation",
                planning_contract_implementation(
                    wave={
                        "edit_records": [
                            {
                                "path": "seit.json",
                                "kind": "meaning",
                                "field": "proof_cases[0].expected_result",
                                "before": "a",
                                "after": "b",
                                "before_sha256": "1" * 64,
                                "after_sha256": SYN_DIGEST,
                                "reason": "Disguised meaning change.",
                            }
                        ]
                    }
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_corrections_rc2_sessions_accepted",
                "implementation",
                planning_contract_implementation()
                | {
                    "journey_settings": planning_contract_implementation()[
                        "journey_settings"
                    ]
                    | {
                        "planning_corrections": [
                            {
                                "correction_id": "corr-1",
                                "from_candidate": {
                                    "candidate_ref": "plan",
                                    "candidate_revision": "r1",
                                    "candidate_digest": SYN_DIGEST,
                                },
                                "required_sessions": ["mbse", "integration_test"],
                            }
                        ]
                    }
                },
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_corrections_removed_session_rejected",
                "implementation",
                planning_contract_implementation()
                | {
                    "journey_settings": planning_contract_implementation()[
                        "journey_settings"
                    ]
                    | {
                        "planning_corrections": [
                            {
                                "correction_id": "corr-1",
                                "from_candidate": {
                                    "candidate_ref": "plan",
                                    "candidate_revision": "r1",
                                    "candidate_digest": SYN_DIGEST,
                                },
                                "required_sessions": ["requirements_engineer"],
                            }
                        ]
                    }
                },
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_no_specialists_unreviewed",
                "implementation",
                unreviewed_planning_implementation([]),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_unreviewed_with_receipt",
                "implementation",
                unreviewed_planning_implementation(
                    ["integration_test"],
                    {
                        "review_receipt": {
                            "path": "gate-evidence/planning-review.json",
                            "sha256": SYN_DIGEST,
                        }
                    },
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_unreviewed_with_extra_round",
                "implementation",
                unreviewed_planning_implementation(
                    ["integration_test"],
                    {"owner_authorized_rounds": [owner_authorized_round()]},
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_unreviewed_with_review_count",
                "implementation",
                unreviewed_planning_implementation(
                    ["integration_test"], {"reviews": 1}
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_planning_wave_review_request_not_boolean",
                "implementation",
                planning_contract_implementation(wave={"review_requested": "no"}),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_boundary_contract_flow_without_sink",
                "implementation",
                planning_contract_implementation(
                    boundary={
                        "flows": [
                            {"id": "FLOW-1", "source": {"component": "a", "owner": "b"}}
                        ]
                    }
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_wave_with_gate_cost",
                "implementation",
                complete_implementation(
                    waves=[
                        complete_implementation()["waves"][0]
                        | {
                            "resource_groups": ["engine", "display"],
                            "added_gate_seconds": 120,
                        }
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_wave_without_shared_resources_or_added_cost",
                "implementation",
                complete_implementation(
                    waves=[
                        complete_implementation()["waves"][0]
                        | {"resource_groups": [], "added_gate_seconds": 0}
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "implementation_wave_negative_gate_seconds",
                "implementation",
                complete_implementation(
                    waves=[
                        complete_implementation()["waves"][0]
                        | {"added_gate_seconds": -1}
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_wave_string_gate_seconds",
                "implementation",
                complete_implementation(
                    waves=[
                        complete_implementation()["waves"][0]
                        | {"added_gate_seconds": "120"}
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_wave_duplicate_resource_groups",
                "implementation",
                complete_implementation(
                    waves=[
                        complete_implementation()["waves"][0]
                        | {"resource_groups": ["engine", "engine"]}
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_wave_empty_resource_group",
                "implementation",
                complete_implementation(
                    waves=[
                        complete_implementation()["waves"][0]
                        | {"resource_groups": [""]}
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "implementation_wave_nonarray_resource_groups",
                "implementation",
                complete_implementation(
                    waves=[
                        complete_implementation()["waves"][0]
                        | {"resource_groups": "engine"}
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "human_decision_null",
                "implementation",
                complete_implementation(slices=[complete_slice(human_decision=None)]),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "human_decision_string",
                "implementation",
                complete_implementation(
                    slices=[complete_slice(human_decision="owner-confirmed")]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "human_decision_object",
                "implementation",
                complete_implementation(
                    slices=[
                        complete_slice(
                            human_decision={"required": False, "status": "none"}
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "dispatchable_slice_with_authority_id",
                "implementation",
                complete_implementation(
                    slices=[complete_slice(authority_id=SYN_AUTH, dispatchable=True)]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "authority_id_null_on_dispatchable",
                "implementation",
                complete_implementation(
                    slices=[complete_slice(authority_id=None, dispatchable=True)]
                ),
                "reject",
            ),
            # R1: a dispatchable slice must name a real authority envelope. An empty
            # string is not an identity, so it must be rejected exactly like null.
            (
                "SEIT-EMV-022",
                "authority_id_empty_string_on_dispatchable",
                "implementation",
                complete_implementation(
                    slices=[complete_slice(authority_id="", dispatchable=True)]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "authority_id_null_on_not_dispatchable",
                "implementation",
                complete_implementation(
                    slices=[
                        complete_slice(
                            id="SYN-S-BLOCKED",
                            type="release-gated",
                            authority_id=None,
                            dispatchable=False,
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-024",
                "authority_id_null_on_publication_blocked",
                "implementation",
                complete_implementation(
                    slices=[
                        complete_slice(
                            id="SYN-S-PUB",
                            type="release-gated",
                            authority_id=None,
                            dispatchable=False,
                            slice_status="publication-blocked",
                        )
                    ]
                ),
                "accept",
            ),
            # #608: optional per-slice real inputs and held resource.
            (
                "SEIT-EMV-022",
                "slice_with_inputs_and_resource",
                "implementation",
                complete_implementation(
                    slices=[
                        complete_slice(
                            inputs=["S0", "docs/design.md"], resource="host:i7"
                        )
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "slice_with_empty_inputs",
                "implementation",
                complete_implementation(slices=[complete_slice(inputs=[])]),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "slice_with_duplicate_inputs",
                "implementation",
                complete_implementation(slices=[complete_slice(inputs=["S0", "S0"])]),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "slice_with_empty_input_item",
                "implementation",
                complete_implementation(slices=[complete_slice(inputs=[""])]),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "slice_with_nonarray_inputs",
                "implementation",
                complete_implementation(slices=[complete_slice(inputs="S0")]),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "slice_with_empty_resource",
                "implementation",
                complete_implementation(slices=[complete_slice(resource="")]),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "slice_with_nonstring_resource",
                "implementation",
                complete_implementation(slices=[complete_slice(resource=42)]),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "nested_slices_keep_new_and_legacy_declarations",
                "implementation",
                complete_implementation(
                    waves=[
                        {
                            "id": SYN_WAVE,
                            "slices": [
                                complete_slice(inputs=[], resource="host:example"),
                                complete_slice(),
                                SYN_SLICE,
                            ],
                        }
                    ]
                ),
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "nested_slice_rejects_nonarray_inputs",
                "implementation",
                complete_implementation(
                    waves=[{"id": SYN_WAVE, "slices": [complete_slice(inputs="S0")]}]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "nested_slice_rejects_duplicate_inputs",
                "implementation",
                complete_implementation(
                    waves=[
                        {
                            "id": SYN_WAVE,
                            "slices": [complete_slice(inputs=["S0", "S0"])],
                        }
                    ]
                ),
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "nested_slice_rejects_nonstring_resource",
                "implementation",
                complete_implementation(
                    waves=[{"id": SYN_WAVE, "slices": [complete_slice(resource=42)]}]
                ),
                "reject",
            ),
            # #609: per-phase tooling choice and reuse.
            (
                "SEIT-EMV-022",
                "tooling_choice_reviewed_command_list",
                "implementation",
                complete_implementation()
                | {
                    "journey_settings": complete_implementation()["journey_settings"]
                    | {
                        "tooling_choice": {
                            "mode": "reviewed_command_list",
                            "reason": "One-off operational file copy needs no reusable binary.",
                        }
                    }
                },
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "tooling_choice_new_reusable_tooling_with_reuse",
                "implementation",
                complete_implementation()
                | {
                    "journey_settings": complete_implementation()["journey_settings"]
                    | {
                        "tooling_choice": {
                            "mode": "new_reusable_tooling",
                            "reason": "Repeated cross-phase inventory verification.",
                            "reuse": "Used across every release phase and scheduled audit.",
                        }
                    }
                },
                "accept",
            ),
            (
                "SEIT-EMV-022",
                "tooling_choice_new_reusable_tooling_missing_reuse",
                "implementation",
                complete_implementation()
                | {
                    "journey_settings": complete_implementation()["journey_settings"]
                    | {
                        "tooling_choice": {
                            "mode": "new_reusable_tooling",
                            "reason": "General executor.",
                        }
                    }
                },
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "tooling_choice_missing_reason",
                "implementation",
                complete_implementation()
                | {
                    "journey_settings": complete_implementation()["journey_settings"]
                    | {
                        "tooling_choice": {
                            "mode": "reviewed_command_list",
                        }
                    }
                },
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "tooling_choice_blank_reason",
                "implementation",
                complete_implementation()
                | {
                    "journey_settings": complete_implementation()["journey_settings"]
                    | {
                        "tooling_choice": {
                            "mode": "reviewed_command_list",
                            "reason": " \t",
                        }
                    }
                },
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "tooling_choice_blank_reuse",
                "implementation",
                complete_implementation()
                | {
                    "journey_settings": complete_implementation()["journey_settings"]
                    | {
                        "tooling_choice": {
                            "mode": "new_reusable_tooling",
                            "reason": "Repeated cross-phase work.",
                            "reuse": " \n",
                        }
                    }
                },
                "reject",
            ),
            (
                "SEIT-EMV-022",
                "tooling_choice_invalid_mode",
                "implementation",
                complete_implementation()
                | {
                    "journey_settings": complete_implementation()["journey_settings"]
                    | {
                        "tooling_choice": {
                            "mode": "ad_hoc_script",
                            "reason": "Unsupported mode.",
                        }
                    }
                },
                "reject",
            ),
        ]
    )
    return out


def profiles_cases() -> list[tuple[str, str, object, str, str | None]]:
    """(seit_id, name, instance, expect accept|reject, raw)."""
    wrong_primary = complete_user_catalog()
    wrong_primary["profiles"]["fixture-alpha"]["roles"]["implementer"]["primary"] = (
        "harness-a"
    )
    wrong_fallbacks = complete_user_catalog()
    wrong_fallbacks["profiles"]["fixture-alpha"]["roles"]["implementer"][
        "ordered_fallbacks"
    ] = {
        "condition": "condition-first",
    }
    collision = complete_user_catalog()
    collision["profiles"]["Fixture-Alpha"] = copy.deepcopy(
        collision["profiles"]["fixture-alpha"]
    )
    retired = complete_user_catalog()
    retired["profiles"]["fixture-alpha"]["roles"]["surveyor"] = {
        "enabled": True,
        "primary": {
            "harness": "harness-a",
            "model": "model-a",
            "reasoning": "reasoning-a",
        },
        "ordered_fallbacks": [],
    }
    retired_planning = {}
    for key in ("plan_integrator", "planning_and_design"):
        retired_planning[key] = complete_user_catalog()
        retired_planning[key]["profiles"]["fixture-alpha"]["roles"][key] = (
            profile_session_route()
        )
    bad_cadence = complete_user_catalog()
    bad_cadence["profiles"]["fixture-alpha"]["roles"]["reviewer"]["cadence"] = "wave"
    missing_roles = omit_nested(
        complete_user_catalog(), "profiles", "fixture-alpha", "roles"
    )
    unknown_role = complete_user_catalog()
    unknown_role["profiles"]["fixture-alpha"]["roles"]["not_a_configurable_role"] = (
        profile_session_route()
    )
    single_with_test_implementer = complete_user_catalog()
    single_with_test_implementer["profiles"]["fixture-alpha"]["roles"][
        "test_implementer"
    ] = copy.deepcopy(
        load_profiles_fixture()["profiles"]["fixture-gamma"]["roles"][
            "test_implementer"
        ]
    )

    out: list[tuple[str, str, object, str, str | None]] = [
        (
            "SEIT-BDL-002",
            "complete_populated_user_catalog_with_resolving_defaults",
            complete_user_catalog(),
            "accept",
            None,
        ),
        (
            "SEIT-BDL-002",
            "populated_catalog_without_defaults_field",
            omit(complete_user_catalog(), "defaults"),
            "accept",
            None,
        ),
        (
            "SEIT-BDL-002",
            "unlimited_profile_keys",
            {
                "schema_version": 1,
                "profiles": {
                    "fixture-alpha": complete_profile(),
                    "fixture-beta": complete_profile(),
                    "fixture-gamma": complete_profile(),
                },
                "defaults": {
                    "planning": "fixture-alpha",
                    "implementation": "fixture-gamma",
                },
            },
            "accept",
            None,
        ),
        (
            "SEIT-BDL-002",
            "long_profile_name_no_128_ceiling",
            catalog_named("A" + ("a" * 128)),
            "accept",
            None,
        ),
        (
            "SEIT-BDL-002",
            "schema_version_string_1",
            complete_user_catalog(schema_version="1"),
            "reject",
            None,
        ),
        (
            "SEIT-BDL-002",
            "schema_version_not_1",
            complete_user_catalog(schema_version=2),
            "reject",
            None,
        ),
        (
            "SEIT-BDL-002",
            "profiles_array_not_object",
            complete_user_catalog(profiles=[]),
            "reject",
            None,
        ),
        (
            "SEIT-BDL-002",
            "profile_not_object",
            {
                "schema_version": 1,
                "profiles": {"fixture-alpha": "not-an-object"},
            },
            "reject",
            None,
        ),
        ("SEIT-BDL-002", "primary_not_object", wrong_primary, "reject", None),
        (
            "SEIT-BDL-002",
            "ordered_fallbacks_not_array",
            wrong_fallbacks,
            "reject",
            None,
        ),
        (
            "SEIT-BDL-002",
            "duplicate_raw_json_keys",
            None,
            "reject",
            raw_duplicate_profile_keys(),
        ),
        ("SEIT-BDL-002", "ascii_case_fold_collision", collision, "reject", None),
        (
            "SEIT-BDL-002",
            "defaults_planning_does_not_resolve",
            complete_user_catalog(
                defaults={
                    "planning": "missing-profile",
                    "implementation": "fixture-beta",
                }
            ),
            "reject",
            None,
        ),
        (
            "SEIT-BDL-002",
            "defaults_implementation_does_not_resolve",
            complete_user_catalog(
                defaults={
                    "planning": "fixture-alpha",
                    "implementation": "missing-profile",
                }
            ),
            "reject",
            None,
        ),
        ("SEIT-BDL-002", "retired_surveyor_role_rejected", retired, "reject", None),
        (
            "SEIT-BDL-002",
            "retired_plan_integrator_route_rejected",
            retired_planning["plan_integrator"],
            "reject",
            None,
        ),
        (
            "SEIT-BDL-002",
            "retired_planning_and_design_route_rejected",
            retired_planning["planning_and_design"],
            "reject",
            None,
        ),
        ("SEIT-BDL-002", "invalid_cadence_rejected", bad_cadence, "reject", None),
        ("SEIT-BDL-002", "profile_missing_roles", missing_roles, "reject", None),
        (
            "SEIT-BDL-002",
            "legacy_lineups_root_rejected",
            complete_user_catalog() | {"lineups": {}},
            "reject",
            None,
        ),
    ]

    def with_additional_tools(tools: object) -> dict:
        catalog = complete_user_catalog()
        profile = catalog["profiles"]["fixture-alpha"]
        profile.setdefault("deterministic_verification", {})["additional_tools"] = tools
        return catalog

    tool = {
        "name": "Repository tests",
        "enabled": True,
        "command": "node --test test/*.test.mjs",
        "pass": "Exit 0",
        "evidence": "Test summary",
    }
    out.extend(
        [
            (
                "SEIT-BDL-002",
                "additional_testing_tools_configured",
                with_additional_tools([tool]),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tools_empty",
                with_additional_tools([]),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tool_disabled_needs_no_command",
                with_additional_tools([{"name": "Coverage", "enabled": False}]),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tools_not_array",
                with_additional_tools({}),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tool_enabled_missing_command",
                with_additional_tools(
                    [{key: value for key, value in tool.items() if key != "command"}]
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tool_whitespace_command",
                with_additional_tools([tool | {"command": " "}]),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tool_missing_pass_rule",
                with_additional_tools(
                    [{key: value for key, value in tool.items() if key != "pass"}]
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tool_missing_evidence",
                with_additional_tools(
                    [{key: value for key, value in tool.items() if key != "evidence"}]
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tool_enabled_not_boolean",
                with_additional_tools([tool | {"enabled": "yes"}]),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "additional_testing_tool_no_credential_fields",
                with_additional_tools([tool | {"credentials": "not-a-secret"}]),
                "reject",
                None,
            ),
        ]
    )

    if PROFILES_SHIPPED_PATH.is_file():
        out.insert(
            0,
            (
                "SEIT-BDL-002",
                "empty_shipped_catalog_without_defaults",
                empty_shipped_catalog(),
                "accept",
                None,
            ),
        )
    else:
        out.insert(
            0,
            (
                "SEIT-BDL-002",
                "empty_shipped_catalog_without_defaults",
                {"schema_version": 1, "profiles": {"not-empty": complete_profile()}},
                "reject",
                None,
            ),
        )

    for field in PROFILES_ROOT_FIELDS:
        out.append(
            (
                "SEIT-BDL-002",
                f"catalog_missing_{field}",
                omit_nested(complete_user_catalog(), field),
                "reject",
                None,
            )
        )
    for field in PROFILES_PRIMARY_FIELDS:
        out.append(
            (
                "SEIT-BDL-002",
                f"primary_missing_{field}",
                omit_nested(
                    complete_user_catalog(),
                    "profiles",
                    "fixture-alpha",
                    "roles",
                    "implementer",
                    "primary",
                    field,
                ),
                "reject",
                None,
            )
        )
    for field in PROFILES_FALLBACK_FIELDS:
        out.append(
            (
                "SEIT-BDL-002",
                f"fallback_missing_{field}",
                omit_nested(
                    complete_user_catalog(),
                    "profiles",
                    "fixture-alpha",
                    "roles",
                    "implementer",
                    "ordered_fallbacks",
                    "0",
                    field,
                ),
                "reject",
                None,
            )
        )
    for field in PROFILES_PACKAGED_DEFAULT_FIELDS:
        out.append(
            (
                "SEIT-BDL-002",
                f"extra_packaged_{field}_field",
                complete_user_catalog() | {field: {"fixture": "no"}},
                "reject",
                None,
            )
        )
    for name, value in PROFILES_INVALID_NAMES:
        out.append(
            (
                "SEIT-BDL-002",
                name,
                catalog_named(value),
                "reject",
                None,
            )
        )

    planning = profile_session_route()
    disabled_planning = profile_session_route(enabled=False)
    assurance = profile_session_route(cadence="phase")
    disabled_assurance = profile_session_route(enabled=False, cadence="phase")
    execution = profile_session_route(cadence="lifecycle")
    disabled_execution = profile_session_route(enabled=False, cadence="lifecycle")
    out.extend(
        [
            (
                "SEIT-BDL-002",
                "mbse_execution_session_rejected",
                catalog_with_role_sessions("mbse", {"execution": execution}),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "mbse_assurance_session_rejected",
                catalog_with_role_sessions("mbse", {"assurance": assurance}),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "mbse_planning_and_execution_rejected",
                catalog_with_role_sessions(
                    "mbse", {"planning": planning, "execution": execution}
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "integration_test_execution_session_rejected",
                catalog_with_role_sessions(
                    "integration_test", {"execution": execution}
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "integration_test_assurance_session_rejected",
                catalog_with_role_sessions(
                    "integration_test", {"assurance": assurance}
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "requirements_engineer_role_rejected",
                catalog_with_role_sessions(
                    "requirements_engineer", {"planning": planning}
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "systems_modeler_role_rejected",
                catalog_with_role_sessions("systems_modeler", {"planning": planning}),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "test_engineer_execution_session_rejected",
                catalog_with_role_sessions("test_engineer", {"execution": execution}),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "test_engineer_planning_session_rejected",
                catalog_with_role_sessions("test_engineer", {"planning": planning}),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "test_engineer_planning_and_assurance_rejected",
                catalog_with_role_sessions(
                    "test_engineer", {"planning": planning, "assurance": assurance}
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "integration_engineer_assurance_session_rejected",
                catalog_with_role_sessions(
                    "integration_engineer", {"assurance": assurance}
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "integration_engineer_planning_session_rejected",
                catalog_with_role_sessions(
                    "integration_engineer", {"planning": planning}
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "integration_engineer_planning_and_execution_rejected",
                catalog_with_role_sessions(
                    "integration_engineer",
                    {"planning": planning, "execution": execution},
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "omitted_sessioned_roles_accepted",
                catalog_omitting_roles(
                    "mbse",
                    "integration_test",
                    "test_engineer",
                    "integration_engineer",
                ),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "mbse_planning_explicitly_disabled",
                catalog_with_role_sessions("mbse", {"planning": disabled_planning}),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "integration_test_planning_explicitly_disabled",
                catalog_with_role_sessions(
                    "integration_test", {"planning": disabled_planning}
                ),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "test_engineer_assurance_explicitly_disabled",
                catalog_with_role_sessions(
                    "test_engineer", {"assurance": disabled_assurance}
                ),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "integration_engineer_execution_explicitly_disabled",
                catalog_with_role_sessions(
                    "integration_engineer", {"execution": disabled_execution}
                ),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "sessioned_planning_primary_missing_harness",
                catalog_with_role_sessions(
                    "mbse",
                    {
                        "planning": {
                            "enabled": True,
                            "primary": {"model": "model-a", "reasoning": "reasoning-a"},
                            "ordered_fallbacks": [],
                        }
                    },
                ),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "test_implementer_route_accepted",
                catalog_from_fixture_profiles("fixture-gamma"),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "complete_populated_catalog_includes_tdd_test_implementer",
                complete_populated_fixture_catalog(),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "unknown_extra_role_key_rejected",
                unknown_role,
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "single_implementer_without_test_implementer_accepted",
                catalog_from_fixture_profiles("fixture-alpha"),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "tdd_missing_test_implementer_schema_accepted",
                catalog_from_fixture_profiles("fixture-beta"),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "single_implementer_with_present_test_implementer_accepted",
                single_with_test_implementer,
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "review_coverage_assist_accepted",
                with_review_capability(True, False),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "review_coverage_assist_required_accepted",
                with_review_capability(True, True),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "review_coverage_assist_disabled_accepted",
                with_review_capability(False, False),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "review_capability_without_enabled_rejected",
                review_missing_enabled(),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "unknown_review_capability_rejected",
                review_unknown_key(),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "assurance_repair_enabled_accepted",
                with_assurance_repair(True),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "assurance_repair_disabled_accepted",
                with_assurance_repair(False),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "assurance_repair_without_enabled_rejected",
                assurance_repair_missing_enabled(),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "assurance_repair_unknown_field_rejected",
                assurance_repair_unknown_key(),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "reviewer_repair_enabled_accepted",
                with_reviewer_repair(True),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "reviewer_repair_disabled_accepted",
                with_reviewer_repair(False),
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "reviewer_repair_without_enabled_rejected",
                reviewer_repair_missing_enabled(),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "reviewer_repair_unknown_field_rejected",
                reviewer_repair_unknown_key(),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "reviewer_repair_non_boolean_enabled_rejected",
                reviewer_repair_non_boolean_enabled(),
                "reject",
                None,
            ),
        ]
    )

    fellow_route = {
        "harness": "harness-fellow",
        "model": "model-fellow",
        "reasoning": "reasoning-fellow",
        "ordered_fallbacks": [
            {
                "condition": "condition-fellow-first",
                "harness": "harness-fellow-b",
                "model": "model-fellow-b",
                "reasoning": "reasoning-fellow-b",
            },
            {
                "harness": "harness-fellow-c",
                "model": "model-fellow-c",
                "reasoning": "reasoning-fellow-c",
            },
        ],
    }
    catalog_with_fellow = complete_user_catalog(fellow=copy.deepcopy(fellow_route))
    catalog_with_fellow_empty_fb = complete_user_catalog(
        fellow={**copy.deepcopy(fellow_route), "ordered_fallbacks": []}
    )
    catalog_with_roles_fellow = complete_user_catalog()
    catalog_with_roles_fellow["profiles"]["fixture-alpha"]["roles"]["fellow"] = (
        profile_session_route()
    )
    fellow_missing_model = copy.deepcopy(fellow_route)
    del fellow_missing_model["model"]
    fellow_extra_enabled = {**copy.deepcopy(fellow_route), "enabled": True}
    fellow_fb_missing_harness = copy.deepcopy(fellow_route)
    del fellow_fb_missing_harness["ordered_fallbacks"][0]["harness"]

    out.extend(
        [
            (
                "SEIT-BDL-002",
                "catalog_top_level_fellow_accepted",
                catalog_with_fellow,
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "catalog_top_level_fellow_empty_fallbacks_accepted",
                catalog_with_fellow_empty_fb,
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "catalog_roles_fellow_rejected",
                catalog_with_roles_fellow,
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "catalog_top_level_fellow_missing_model_rejected",
                complete_user_catalog(fellow=fellow_missing_model),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "catalog_top_level_fellow_extra_enabled_rejected",
                complete_user_catalog(fellow=fellow_extra_enabled),
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "catalog_top_level_fellow_fallback_missing_harness_rejected",
                complete_user_catalog(fellow=fellow_fb_missing_harness),
                "reject",
                None,
            ),
        ]
    )

    decline_direct = complete_user_catalog()
    decline_direct["profiles"]["fixture-alpha"]["roles"]["reviewer"] = {
        "enabled": False
    }
    decline_direct["profiles"]["fixture-alpha"]["roles"]["scribe"] = {"enabled": False}
    decline_direct["profiles"]["fixture-alpha"]["roles"]["light_implementer"] = {
        "enabled": False
    }
    decline_session = catalog_with_role_sessions(
        "mbse", {"planning": {"enabled": False}}
    )
    decline_assurance = catalog_with_role_sessions(
        "test_engineer", {"assurance": {"enabled": False}}
    )
    decline_execution = catalog_with_role_sessions(
        "integration_engineer", {"execution": {"enabled": False}}
    )
    enabled_missing_primary = complete_user_catalog()
    enabled_missing_primary["profiles"]["fixture-alpha"]["roles"]["reviewer"] = {
        "enabled": True
    }
    disabled_malformed_primary = complete_user_catalog()
    disabled_malformed_primary["profiles"]["fixture-alpha"]["roles"]["reviewer"] = {
        "enabled": False,
        "primary": {"harness": "harness-a"},
    }
    out.extend(
        [
            (
                "SEIT-BDL-002",
                "explicit_decline_direct_routes_accepted",
                decline_direct,
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "explicit_decline_session_planning_accepted",
                decline_session,
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "explicit_decline_assurance_accepted",
                decline_assurance,
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "explicit_decline_execution_accepted",
                decline_execution,
                "accept",
                None,
            ),
            (
                "SEIT-BDL-002",
                "enabled_route_without_primary_rejected",
                enabled_missing_primary,
                "reject",
                None,
            ),
            (
                "SEIT-BDL-002",
                "disabled_route_with_malformed_primary_rejected",
                disabled_malformed_primary,
                "reject",
                None,
            ),
        ]
    )
    return out


def complete_verification_request(**overrides: object) -> dict:
    doc = {
        "schema_version": "1",
        "kind": "request",
        "candidate_ref": "cand-syn-001",
        "candidate_revision": SYN_REV,
        "candidate_digest": SYN_DIGEST,
        "claim_id": "SEIT-SYN-BIN-001",
        "claim_type": "binary_reachability",
        "backend": "reverify",
        "stage": "assurance",
        "authority": "assurance",
        "expected_result": "VERIFIED",
        "command_configuration": {"command": "reverify check --claim SEIT-SYN-BIN-001"},
        "selected": True,
        "required": True,
    }
    doc.update(overrides)
    return doc


def complete_verification_receipt(**overrides: object) -> dict:
    doc = {
        "schema_version": "1",
        "kind": "receipt",
        "status": "VERIFIED",
        "candidate_ref": "cand-syn-001",
        "candidate_revision": SYN_REV,
        "candidate_digest": SYN_DIGEST,
        "claim_id": "SEIT-SYN-BIN-001",
        "backend": "reverify",
        "backend_version": "reverify-0.0-test",
        "command_configuration": {"command": "reverify check --claim SEIT-SYN-BIN-001"},
        "evidence_digest": SYN_DIGEST,
        "authority": "assurance",
        "produced_by": {
            "role": "test_engineer.assurance",
            "identity": "ate-syn-001",
            "session": "sess-ate-syn",
        },
        "stage": "assurance",
    }
    doc.update(overrides)
    return doc


def verification_cases() -> list[tuple[str, str, object, str]]:
    """(seit_id, name, instance, expect accept|reject)."""
    out: list[tuple[str, str, object, str]] = [
        (
            "SEIT-BDL-004",
            "complete_verification_request",
            complete_verification_request(),
            "accept",
        ),
        (
            "SEIT-BDL-004",
            "complete_verification_receipt",
            complete_verification_receipt(),
            "accept",
        ),
        (
            "SEIT-BDL-004",
            "receipt_rejects_live_service_observation_policy",
            complete_verification_receipt(
                live_service_observation={
                    "required": True,
                    "stages": ["before", "after"],
                },
            ),
            "reject",
        ),
        (
            "SEIT-BDL-004",
            "complete_diagnostic_request",
            complete_verification_request(
                authority="diagnostic",
                stage="implementation",
                selected=False,
                required=False,
            ),
            "accept",
        ),
        (
            "SEIT-BDL-004",
            "complete_diagnostic_receipt",
            complete_verification_receipt(
                authority="diagnostic",
                stage="implementation",
                produced_by={
                    "role": "implementer",
                    "identity": "author-syn",
                    "session": "sess-impl-syn",
                },
            ),
            "accept",
        ),
        (
            "SEIT-BDL-004",
            "receipt_inconclusive_status",
            complete_verification_receipt(status="INCONCLUSIVE"),
            "accept",
        ),
        (
            "SEIT-BDL-004",
            "receipt_error_status",
            complete_verification_receipt(status="ERROR"),
            "accept",
        ),
        (
            "SEIT-BDL-004",
            "request_schema_version_integer",
            complete_verification_request(schema_version=1),
            "reject",
        ),
        (
            "SEIT-BDL-004",
            "receipt_invalid_status",
            complete_verification_receipt(status="PASS"),
            "reject",
        ),
        (
            "SEIT-BDL-004",
            "request_invalid_authority",
            complete_verification_request(authority="self"),
            "reject",
        ),
        (
            "SEIT-BDL-004",
            "receipt_evidence_digest_not_sha256",
            complete_verification_receipt(evidence_digest="not-a-digest"),
            "reject",
        ),
        (
            "SEIT-BDL-004",
            "request_empty_command_configuration",
            complete_verification_request(command_configuration={}),
            "reject",
        ),
        (
            "SEIT-BDL-004",
            "receipt_produced_by_missing_session",
            complete_verification_receipt(
                produced_by={
                    "role": "test_engineer.assurance",
                    "identity": "ate-syn-001",
                }
            ),
            "reject",
        ),
        (
            "SEIT-BDL-004",
            "request_kind_receipt_hybrid",
            complete_verification_request(kind="receipt"),
            "reject",
        ),
    ]
    sealed_path = ROOT / "test" / "fixtures" / "sealed-receipts.reverify.json"
    with sealed_path.open(encoding="utf-8") as fh:
        sealed = json.load(fh)["receipts"]
    for key, receipt in sealed.items():
        out.append(("SEIT-BDL-004", f"sealed_receipt_{key}", receipt, "accept"))
    observed = sealed["observed"]
    tier_override = {
        "schema_version": "1",
        "kind": "tier_resolution",
        "outcome": "READY",
        "reason": "copy_or_read_only_live_host",
        "tier": "standard",
        "implementers": 1,
        "reviews": 1,
        "separate_assurance": False,
        "live_service_observation": {"required": True, "stages": ["before", "after"]},
    }
    contained_tier = {
        "schema_version": "1",
        "kind": "tier_resolution",
        "outcome": "READY",
        "reason": "contained_tool_change",
        "tier": "light",
        "planning_sessions": 0,
        "required_sessions": [],
        "same_freeze": True,
        "reviews": 1,
    }
    out.extend(
        [
            (
                "SEIT-BDL-004",
                "sealed_receipt_evidence_tier_invalid",
                {**observed, "evidence_tier": "guessed"},
                "reject",
            ),
            (
                "SEIT-BDL-004",
                "sealed_receipt_backend_verdict_invalid",
                {**observed, "backend_verdict": "PASS"},
                "reject",
            ),
            (
                "SEIT-BDL-004",
                "sealed_receipt_evidence_engine_empty",
                {**sealed["derived"], "evidence_engine": ""},
                "reject",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_standard_live_host_accept",
                tier_override,
                "accept",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_missing_after_observation_reject",
                {
                    **tier_override,
                    "live_service_observation": {
                        "required": True,
                        "stages": ["before"],
                    },
                },
                "reject",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_requires_live_service_observation",
                {
                    **tier_override,
                    "live_service_observation": {"required": False, "stages": []},
                },
                "reject",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_keeps_existing_cadence",
                {
                    "schema_version": "1",
                    "kind": "tier_resolution",
                    "outcome": "READY",
                    "reason": "tier_unchanged",
                    "tier": "full",
                },
                "accept",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_contained_tool_change_accept",
                contained_tier,
                "accept",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_contained_tool_change_missing_freeze_reject",
                omit(contained_tier, "same_freeze"),
                "reject",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_contained_tool_change_legacy_accept",
                omit(contained_tier, "required_sessions"),
                "accept",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_contained_tool_change_nonempty_sessions_reject",
                {
                    **contained_tier,
                    "required_sessions": ["integration_test"],
                },
                "reject",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_contained_tool_change_wrong_tier_reject",
                {
                    **contained_tier,
                    "tier": "full",
                },
                "reject",
            ),
            (
                "SEIT-BDL-004",
                "tier_resolution_unchanged_rejects_planning_fields",
                {
                    "schema_version": "1",
                    "kind": "tier_resolution",
                    "outcome": "READY",
                    "reason": "tier_unchanged",
                    "tier": "full",
                    "planning_sessions": 0,
                },
                "reject",
            ),
        ]
    )
    for field in VERIFICATION_REQUEST_FIELDS:
        out.append(
            (
                "SEIT-BDL-004",
                f"request_missing_{field}",
                omit(complete_verification_request(), field),
                "reject",
            )
        )
    for field in VERIFICATION_RECEIPT_FIELDS:
        out.append(
            (
                "SEIT-BDL-004",
                f"receipt_missing_{field}",
                omit(complete_verification_receipt(), field),
                "reject",
            )
        )
    return out


def control_catalogue_cases() -> list[tuple[str, str, object, str]]:
    """(seit_id, name, instance, expect accept|reject) for Alphazedehq#584."""
    out: list[tuple[str, str, object, str]] = []
    loaded: list[dict] = []
    if CONTROL_CATALOGUE_DIR.is_dir():
        for path in sorted(CONTROL_CATALOGUE_DIR.glob("*.json")):
            with path.open(encoding="utf-8") as fh:
                entry = json.load(fh)
            loaded.append(entry)
            out.append(("SEIT-CTRL-001", f"seed_{path.stem}", entry, "accept"))
    if loaded:
        out.append(
            (
                "SEIT-CTRL-001",
                "catalogue_bundle_all_seeds",
                {"schema_version": "1", "controls": loaded},
                "accept",
            )
        )
        sample = copy.deepcopy(loaded[0])
        out.extend(
            [
                (
                    "SEIT-CTRL-001",
                    "entry_missing_requirement",
                    omit(sample, "requirement"),
                    "reject",
                ),
                (
                    "SEIT-CTRL-001",
                    "entry_missing_positive_case",
                    omit(sample, "positive_case"),
                    "reject",
                ),
                (
                    "SEIT-CTRL-001",
                    "entry_missing_negative_case",
                    omit(sample, "negative_case"),
                    "reject",
                ),
                (
                    "SEIT-CTRL-001",
                    "entry_empty_parameters",
                    {**sample, "parameters": {}},
                    "reject",
                ),
                (
                    "SEIT-CTRL-001",
                    "entry_invalid_id",
                    {**sample, "id": "LUKS-01"},
                    "reject",
                ),
                (
                    "SEIT-CTRL-001",
                    "entry_extra_field",
                    {**sample, "unexpected": True},
                    "reject",
                ),
                (
                    "SEIT-CTRL-001",
                    "entry_requirement_no_ears",
                    {
                        **sample,
                        "requirement": {
                            **sample["requirement"],
                            "statement": "Encrypt the disk.",
                        },
                    },
                    "reject",
                ),
                (
                    "SEIT-CTRL-001",
                    "entry_circular_oracle",
                    {
                        **sample,
                        "positive_case": {
                            **sample["positive_case"],
                            "oracle_source": "Computed from production logic.",
                        },
                    },
                    "reject",
                ),
                (
                    "SEIT-CTRL-001",
                    "catalogue_empty_controls",
                    {"schema_version": "1", "controls": []},
                    "reject",
                ),
            ]
        )
    return out


def check_remote_ref_fails_closed() -> tuple[bool, str]:
    from referencing.exceptions import Unresolvable

    schema = {"$ref": "https://example.invalid/missing-schema"}
    try:
        list(validator_for(schema).iter_errors({"x": 1}))
    except Unresolvable:
        return True, "missing remote $ref failed closed without retrieval"
    except (OSError, ValueError, TypeError, LookupError, RuntimeError) as exc:
        # Any other exception propagates and still fails the run, with its traceback.
        return False, f"missing remote $ref raised {type(exc).__name__}: {exc}"
    return False, "missing remote $ref was retrieved or ignored"


def check_fixture_contract_fields() -> tuple[bool, str]:
    problems = []
    slice_ = complete_slice()
    for field in SLICE_FIELDS:
        if field not in slice_:
            problems.append(f"slice.{field}")
    for alias in FORBIDDEN_SLICE_ALIASES:
        if alias in slice_:
            problems.append(f"slice uses forbidden alias {alias}")
    if (
        not isinstance(slice_.get("reasoning_level"), dict)
        or not slice_["reasoning_level"]
    ):
        problems.append("slice.reasoning_level must be a non-empty object")
    if not isinstance(slice_.get("review_path"), dict):
        problems.append("slice.review_path must be an object")

    authority = complete_authority()
    for field in ENVELOPE_FIELDS:
        if field not in authority:
            problems.append(f"authority.{field}")
    for alias in FORBIDDEN_AUTHORITY_ALIASES:
        if alias in authority:
            problems.append(f"authority uses forbidden alias {alias}")
    expiry = authority.get("expiry_conditions")
    if (
        not isinstance(expiry, list)
        or not expiry
        or not all(isinstance(item, str) and item for item in expiry)
    ):
        problems.append(
            "authority.expiry_conditions must be a non-empty array of strings"
        )
    grants = authority.get("granting_owner_decisions")
    if not isinstance(grants, list) or not grants:
        problems.append("authority.granting_owner_decisions must be a non-empty array")

    lease = complete_lease()
    for field in LEASE_IDENTITY_FIELDS:
        if field not in lease:
            problems.append(f"checkout_lease.{field}")

    journey = complete_journey()
    for field in JOURNEY_TOP_FIELDS:
        if field not in journey:
            problems.append(f"journey.{field}")
    identity = journey.get("journey")
    if not isinstance(identity, dict):
        problems.append("journey.journey must be an object")
    else:
        for field in JOURNEY_IDENTITY_FIELDS:
            if field not in identity:
                problems.append(f"journey.journey.{field}")

    implementation = complete_implementation()
    for field in IMPLEMENTATION_TOP_FIELDS:
        if field not in implementation:
            problems.append(f"implementation.{field}")
    cardinality = (
        implementation.get("journey_settings", {}).get("review_cardinality")
        if isinstance(implementation.get("journey_settings"), dict)
        else None
    )
    if not isinstance(cardinality, dict):
        problems.append(
            "implementation.journey_settings.review_cardinality must be an object"
        )
    else:
        for field in CARDINALITY_FIELDS:
            if not isinstance(cardinality.get(field), int):
                problems.append(f"implementation.review_cardinality.{field}")

    seit = complete_seit()
    if "always_on_sections" in seit:
        problems.append("complete_seit uses labels-only always_on_sections")
    for field in NAMED_SEIT_SECTIONS:
        if field not in seit:
            problems.append(f"seit.{field}")
        elif not has_content(seit[field]):
            problems.append(f"seit.{field} lacks content")
    if "proof_cases" not in seit:
        problems.append("seit.proof_cases")
    proof = complete_proof()
    for field in PROOF_FIELDS:
        if field not in proof:
            problems.append(f"proof.{field}")
        elif not has_content(proof[field]):
            problems.append(f"proof.{field} lacks content")
    for alias in FORBIDDEN_PROOF_ALIASES:
        if alias in proof:
            problems.append(f"proof uses forbidden alias {alias}")

    names = {name for _seit, name, _schema, _instance, _expect in cases()}
    for required in (
        "sparse_complete_seit_labels_only",
        "sparse_complete_implementation",
        "dispatchable_slice_with_authority_id",
        "authority_id_null_on_not_dispatchable",
        "authority_id_null_on_publication_blocked",
    ):
        if required not in names:
            problems.append(f"missing case {required}")

    if problems:
        return False, "complete fixtures omit or misuse " + ", ".join(problems)
    return (
        True,
        "complete fixtures include CONTRACT-EMV-007/008/009 named structures and lease identity fields",
    )


def check_property_based_applicability() -> tuple[bool, str]:
    by_name: dict[str, object] = {}
    for _seit, name, _schema, instance, _expect in cases():
        by_name[name] = instance

    def rationale_for(case_name: str) -> str:
        doc = by_name.get(case_name)
        if not isinstance(doc, dict):
            return ""
        cases_list = doc.get("proof_cases")
        if not isinstance(cases_list, list) or not cases_list:
            return ""
        first = cases_list[0]
        if not isinstance(first, dict):
            return ""
        pb = first.get("property_based")
        if not isinstance(pb, dict):
            return ""
        rationale = pb.get("rationale")
        return rationale if isinstance(rationale, str) else ""

    applicable = rationale_for("seit_proof_applicable_property_based")
    non_applicable = rationale_for("seit_proof_justified_nonapplicable_property_based")
    problems = []
    low_applicable = applicable.lower()
    low_non = non_applicable.lower()
    if "invariant" not in low_applicable:
        problems.append("applicable rationale must name an invariant")
    if ".." not in applicable:
        problems.append("applicable rationale must name an input domain range")
    if not any(
        token in applicable
        for token in ("REQ-SYN-001", "AC-SYN-001", "CONTRACT-SYN-007")
    ):
        problems.append("applicable rationale must tie to a requirement/design source")
    if "fixed example" not in low_non:
        problems.append("non-applicable rationale must cite fixed examples")
    if "exhaust" not in low_non and "whole" not in low_non:
        problems.append(
            "non-applicable rationale must say fixed examples exhaust the domain"
        )
    if "4" not in non_applicable and "2 boolean" not in non_applicable:
        problems.append("non-applicable rationale must name the small domain size")
    if problems:
        return False, "property-based applicability not concrete: " + "; ".join(
            problems
        )
    return (
        True,
        "applicable names invariant+domain+source; non-applicable justifies fixed examples",
    )


def check_test_implementer_role_field(profiles_schema: dict | None) -> tuple[bool, str]:
    if not isinstance(profiles_schema, dict):
        return False, PROFILES_MISSING_SCHEMA
    profile = (profiles_schema.get("$defs") or {}).get("profile")
    if not isinstance(profile, dict):
        return False, "profiles schema missing $defs.profile"
    roles = (profile.get("properties") or {}).get("roles")
    if not isinstance(roles, dict):
        return False, "profiles schema missing roles"
    if roles.get("additionalProperties") is not False:
        return False, "roles.additionalProperties must be false"
    props = roles.get("properties")
    if not isinstance(props, dict):
        return False, "roles.properties missing"
    spec = props.get("test_implementer")
    if not isinstance(spec, dict) or spec.get("$ref") != "#/$defs/route":
        return False, "roles.test_implementer must $ref #/$defs/route"
    implementer = props.get("implementer")
    if not isinstance(implementer, dict) or implementer.get("$ref") != "#/$defs/route":
        return False, "roles.implementer must remain a $ref route"
    return True, "optional roles.test_implementer $ref route with closed role keys"


def check_nkc(implementation_schema: dict) -> tuple[bool, str]:
    props = collect_properties(implementation_schema)
    missing = []
    defaulted = []
    for name in ("n", "k", "c"):
        node = props.get(name) or props.get(name.upper())
        if not node:
            missing.append(name)
            continue
        default = node.get("default")
        if isinstance(default, int):
            defaulted.append(name)
    if missing:
        return (
            False,
            f"implementation schema missing N/K/C fields: {', '.join(missing)}",
        )
    if defaulted:
        return (
            False,
            f"implementation schema has assistant default integers on: {', '.join(defaulted)}",
        )
    return True, "n/k/c present without assistant default integers"


def pilot_schema_cases() -> list[tuple[str, str, str, object, str]]:
    """Code Mode outcome and owner feedback record rows (BLX-VC-040, BLX-VC-082)."""
    ref = {"path": "calls/c1.json", "sha256": "c" * 64, "kind": "call"}
    outcome = {
        "request_id": "req-1",
        "status": "COMPLETE",
        "blockers": [],
        "next_action": None,
        "evidence_refs": [ref],
        "mode": "runtime",
        "calls": [{"capability": "ready-set", "status": "COMPLETE"}],
    }
    waiting = dict(
        outcome,
        status="WAITING_ON",
        blockers=["resource_limit"],
        next_action="inspect the refusal and its evidence",
        error={"code": "resource_limit", "limit": "wall"},
    )
    feedback = {
        "candidate_digest": "d" * 64,
        "revision": SYN_REV,
        "owner_stop_id": "Q1",
        "request_id": "review-1",
        "timestamp": "2026-11-26T10:00:00Z",
        "artifact_path": "design.md",
        "section_id": "interfaces",
        "kind": "comment",
        "body": "Clarify &lt;limit&gt;",
    }
    cm, fb = "code_mode", "owner_feedback"
    return [
        ("BLX-VC-040", "code_mode_complete_outcome", cm, outcome, "accept"),
        ("BLX-VC-040", "code_mode_typed_waiting_outcome", cm, waiting, "accept"),
        (
            "BLX-VC-040",
            "code_mode_unknown_status",
            cm,
            dict(outcome, status="DONE"),
            "reject",
        ),
        (
            "BLX-VC-040",
            "code_mode_missing_next_action",
            cm,
            omit(outcome, "next_action"),
            "reject",
        ),
        (
            "BLX-VC-040",
            "code_mode_raw_output_field",
            cm,
            dict(outcome, stdout="raw"),
            "reject",
        ),
        (
            "BLX-VC-040",
            "code_mode_evidence_ref_bad_digest",
            cm,
            dict(outcome, evidence_refs=[dict(ref, sha256="x")]),
            "reject",
        ),
        (
            "BLX-VC-040",
            "code_mode_unknown_limit",
            cm,
            dict(waiting, error={**waiting["error"], "limit": "disk"}),
            "reject",
        ),
        ("BLX-VC-082", "feedback_comment_record", fb, feedback, "accept"),
        (
            "BLX-VC-082",
            "feedback_approve_intent_empty_body",
            fb,
            dict(feedback, kind="approve_intent", section_id="candidate", body=""),
            "accept",
        ),
        (
            "BLX-VC-082",
            "feedback_missing_section_id",
            fb,
            omit(feedback, "section_id"),
            "reject",
        ),
        (
            "BLX-VC-082",
            "feedback_unknown_kind",
            fb,
            dict(feedback, kind="approve"),
            "reject",
        ),
        (
            "BLX-VC-082",
            "feedback_authority_field",
            fb,
            dict(feedback, granted=True),
            "reject",
        ),
        (
            "BLX-VC-082",
            "feedback_short_digest",
            fb,
            dict(feedback, candidate_digest="d" * 63),
            "reject",
        ),
        (
            "BLX-VC-082",
            "feedback_local_timestamp",
            fb,
            dict(feedback, timestamp="2026-11-26T10:00:00+01:00"),
            "reject",
        ),
        (
            "BLX-VC-082",
            "feedback_blank_artifact_path",
            fb,
            dict(feedback, artifact_path="  "),
            "reject",
        ),
    ]


def owner_stop_cases() -> list:
    grant = {
        "granted": True,
        "owner_decision_id": SYN_DEC,
        "expires_at": None,
        "exclusions": [
            "scope_change",
            "budget_exhaustion",
            "owner_hold",
            "owner_only_actions",
        ],
    }
    question = {
        "record_type": "owner_stop",
        "id": "Q1",
        "class": "F",
        "question": "Authorize action?",
        "why_owner": "Excluded action",
        "evidence_ref": "AUTH-1",
        "affected_slices": ["S1"],
        "blocking": True,
        "status": "queued",
        "created_at": "2026-09-11T10:00:00Z",
        "asked_at": None,
        "answered_at": None,
        "cancelled_at": None,
        "round_trip_id": None,
    }
    out = [
        (
            "OWNER-STOP",
            "explicit_continuation",
            "authority",
            complete_authority(continuation=grant),
            "accept",
        ),
        (
            "OWNER-STOP",
            "tracked_queue",
            "journey",
            complete_journey(
                owner_wait_tracking=True,
                owner_blocked_intervals=[],
                open_decisions=[question],
            ),
            "accept",
        ),
    ]
    for key in grant:
        out.append(
            (
                "OWNER-STOP",
                "grant_missing_" + key,
                "authority",
                complete_authority(continuation=omit(grant, key)),
                "reject",
            )
        )
    out.append(
        (
            "OWNER-STOP",
            "grant_missing_exclusions",
            "authority",
            complete_authority(continuation=grant | {"exclusions": []}),
            "reject",
        )
    )
    out.append(
        (
            "OWNER-STOP",
            "grant_without_expiry_conditions",
            "authority",
            complete_authority(continuation=grant, expiry_conditions=[]),
            "reject",
        )
    )
    out.append(
        (
            "OWNER-STOP",
            "tracking_without_intervals",
            "journey",
            complete_journey(owner_wait_tracking=True),
            "reject",
        )
    )
    for key in question.keys() - {"record_type"}:
        out.append(
            (
                "OWNER-STOP",
                "question_missing_" + key,
                "journey",
                complete_journey(open_decisions=[omit(question, key)]),
                "reject",
            )
        )
    for value in ["2026-09-11T10:00:00+00:00", "2026-09-11T10:00:00.123456Z"]:
        out.append(
            (
                "OWNER-STOP",
                "timestamp_precision_" + value,
                "journey",
                complete_journey(open_decisions=[question | {"created_at": value}]),
                "reject",
            )
        )
        out.append(
            (
                "OWNER-STOP",
                "grant_timestamp_precision_" + value,
                "authority",
                complete_authority(continuation=grant | {"expires_at": value}),
                "reject",
            )
        )
    for status in ["asked", "answered", "cancelled"]:
        out.append(
            (
                "OWNER-STOP",
                "missing_" + status + "_timestamp",
                "journey",
                complete_journey(open_decisions=[question | {"status": status}]),
                "reject",
            )
        )
    delegate = {"approver": "Implementation Orchestrator", "delegation_ref": SYN_DEC}
    out.extend(
        [
            (
                "OWNER-STOP",
                "delegate_approval_with_delegation_ref",
                "authority",
                complete_authority(delegate_approval=delegate),
                "accept",
            ),
            (
                "OWNER-STOP",
                "delegate_approval_with_timestamp",
                "authority",
                complete_authority(
                    delegate_approval=delegate | {"approved_at": "2026-11-18T12:00:00Z"}
                ),
                "accept",
            ),
            (
                "OWNER-STOP",
                "delegate_approval_missing_delegation_ref",
                "authority",
                complete_authority(
                    delegate_approval={"approver": "Implementation Orchestrator"}
                ),
                "reject",
            ),
            (
                "OWNER-STOP",
                "delegate_approval_empty_delegation_ref",
                "authority",
                complete_authority(delegate_approval=delegate | {"delegation_ref": ""}),
                "reject",
            ),
            (
                "OWNER-STOP",
                "delegate_approval_blank_delegation_ref",
                "authority",
                complete_authority(
                    delegate_approval=delegate | {"delegation_ref": "   "}
                ),
                "reject",
            ),
            (
                "OWNER-STOP",
                "delegate_approval_missing_approver",
                "authority",
                complete_authority(delegate_approval={"delegation_ref": SYN_DEC}),
                "reject",
            ),
            (
                "OWNER-STOP",
                "delegate_approval_empty_approver",
                "authority",
                complete_authority(delegate_approval=delegate | {"approver": ""}),
                "reject",
            ),
            (
                "OWNER-STOP",
                "delegate_approval_bad_timestamp",
                "authority",
                complete_authority(
                    delegate_approval=delegate
                    | {"approved_at": "2026-11-18T12:00:00+00:00"}
                ),
                "reject",
            ),
            (
                "OWNER-STOP",
                "delegate_approval_non_object",
                "authority",
                complete_authority(delegate_approval="Implementation Orchestrator"),
                "reject",
            ),
        ]
    )
    return out


def run_cases() -> int:
    schemas = load_schemas()
    print("CMD-LITE-SCHEMA-VALIDATE")
    failed = 0
    passed = 0

    ok, detail = check_remote_ref_fails_closed()
    label = "HARNESS remote_ref_no_retrieval"
    if ok:
        print(f"PASS {label}: {detail}")
        passed += 1
    else:
        print(f"FAIL {label}: {detail}")
        failed += 1

    ok, detail = check_fixture_contract_fields()
    label = "HARNESS complete_fixture_contract_fields"
    if ok:
        print(f"PASS {label}: {detail}")
        passed += 1
    else:
        print(f"FAIL {label}: {detail}")
        failed += 1

    ok, detail = check_property_based_applicability()
    label = "HARNESS property_based_applicability_concrete"
    if ok:
        print(f"PASS {label}: {detail}")
        passed += 1
    else:
        print(f"FAIL {label}: {detail}")
        failed += 1

    for seit_id, name, schema_key, instance, expect in (
        cases() + owner_stop_cases() + pilot_schema_cases()
    ):
        if schema_key in PILOT_SCHEMAS and schemas[schema_key] is None:
            print(
                f"SKIP {seit_id} {name}: schemas/{PILOT_SCHEMAS[schema_key][0]} absent"
            )
            continue
        messages = errors_for(schemas[schema_key], instance)
        accepted = not messages
        want_accept = expect == "accept"
        ok = accepted if want_accept else not accepted
        line = f"{seit_id} {name}"
        if ok:
            print(f"PASS {line}")
            passed += 1
            continue
        failed += 1
        if want_accept:
            first = messages[0] if messages else "rejected with no message"
            print(f"FAIL {line}: rejected (expected accept): {first}")
        else:
            print(f"FAIL {line}: accepted (expected reject)")

    ok, detail = check_nkc(schemas["implementation"])
    line = "SEIT-EMV-028 nkc_fields_without_defaults"
    if ok:
        print(f"PASS {line}: {detail}")
        passed += 1
    else:
        print(f"FAIL {line}: {detail}")
        failed += 1

    if not PROFILES_SHIPPED_PATH.is_file():
        print(
            "FAIL SEIT-BDL-002 empty_shipped_catalog_without_defaults: missing profiles.json (pending S1L)"
        )
        failed += 1
    profiles_schema = schemas.get("profiles")
    ok, detail = check_test_implementer_role_field(
        profiles_schema if isinstance(profiles_schema, dict) else None
    )
    line = "SEIT-BDL-002 test_implementer_role_field"
    if ok:
        print(f"PASS {line}: {detail}")
        passed += 1
    else:
        print(f"FAIL {line}: {detail}")
        failed += 1
    try:
        profile_case_list = profiles_cases()
    except OSError as exc:
        print(f"FAIL SEIT-BDL-002 profiles_populated_fixture: {exc}")
        failed += 1
        profile_case_list = []
    for seit_id, name, instance, expect, raw in profile_case_list:
        line = f"{seit_id} {name}"
        if not isinstance(profiles_schema, dict):
            print(f"FAIL {line}: {PROFILES_MISSING_SCHEMA}")
            failed += 1
            continue
        if (
            name == "empty_shipped_catalog_without_defaults"
            and not PROFILES_SHIPPED_PATH.is_file()
        ):
            continue
        messages = profiles_errors(profiles_schema, instance, raw)
        accepted = not messages
        want_accept = expect == "accept"
        ok = accepted if want_accept else not accepted
        if ok:
            print(f"PASS {line}")
            passed += 1
            continue
        failed += 1
        if want_accept:
            first = messages[0] if messages else "rejected with no message"
            print(f"FAIL {line}: rejected (expected accept): {first}")
        else:
            print(f"FAIL {line}: accepted (expected reject)")

    verification_schema = schemas.get("verification")
    for seit_id, name, instance, expect in verification_cases():
        line = f"{seit_id} {name}"
        if not isinstance(verification_schema, dict):
            print(f"FAIL {line}: {VERIFICATION_MISSING_SCHEMA}")
            failed += 1
            continue
        messages = errors_for(verification_schema, instance)
        accepted = not messages
        want_accept = expect == "accept"
        ok = accepted if want_accept else not accepted
        if ok:
            print(f"PASS {line}")
            passed += 1
            continue
        failed += 1
        if want_accept:
            first = messages[0] if messages else "rejected with no message"
            print(f"FAIL {line}: rejected (expected accept): {first}")
        else:
            print(f"FAIL {line}: accepted (expected reject)")

    catalogue_schema = schemas.get("control_catalogue")
    seed_ids: set[str] = set()
    if CONTROL_CATALOGUE_DIR.is_dir():
        for path in sorted(CONTROL_CATALOGUE_DIR.glob("*.json")):
            with path.open(encoding="utf-8") as fh:
                entry = json.load(fh)
            if isinstance(entry, dict) and isinstance(entry.get("id"), str):
                seed_ids.add(entry["id"])
    missing_seeds = [cid for cid in EXPECTED_SEED_CONTROLS if cid not in seed_ids]
    if missing_seeds:
        print(
            f"FAIL SEIT-CTRL-001 seed_controls_present: missing {', '.join(missing_seeds)}"
        )
        failed += 1
    else:
        print(f"PASS SEIT-CTRL-001 seed_controls_present: {len(seed_ids)} controls")
        passed += 1
    for seit_id, name, instance, expect in control_catalogue_cases():
        line = f"{seit_id} {name}"
        if not isinstance(catalogue_schema, dict):
            print(f"FAIL {line}: {CONTROL_CATALOGUE_MISSING_SCHEMA}")
            failed += 1
            continue
        messages = errors_for(catalogue_schema, instance)
        accepted = not messages
        want_accept = expect == "accept"
        ok = accepted if want_accept else not accepted
        if ok:
            print(f"PASS {line}")
            passed += 1
            continue
        failed += 1
        if want_accept:
            first = messages[0] if messages else "rejected with no message"
            print(f"FAIL {line}: rejected (expected accept): {first}")
        else:
            print(f"FAIL {line}: accepted (expected reject)")

    print(f"# passed={passed} failed={failed}")
    return 1 if failed else 0


def main() -> None:
    bootstrap()
    raise SystemExit(run_cases())


if __name__ == "__main__":
    main()
