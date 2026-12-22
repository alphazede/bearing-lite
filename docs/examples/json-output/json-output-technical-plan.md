---
type: technical-plan
status: complete
---

# JSON output for word-count: technical plan

This is a sample. The `word-count` tool, its repository and every result named
here are fictional.

## Work

`word-count` prints the words, lines and bytes in a file as plain text. This
plan adds a `--json` option so that scripts can read the counts without parsing
text. The plain output stays exactly as it is.

- **Process tier:** `light`. One repository, no new trust boundary, no stored
  data, easy to undo.
- **Strategy:** `single_implementer`. The Implementer writes the tests and the
  change.
- **Tooling choice:** a short reviewed command list. The repository already has
  a test runner, so no new tooling is needed.

## Requirements register

The repository has no requirements register. The rows below belong to this plan.

## Requirements

- **AC-WC-001:** `word-count <file> --json` prints one JSON object with the
  integer fields `words`, `lines` and `bytes`, then exits 0.
- **AC-WC-002:** without `--json`, the output is byte-for-byte the same as
  before the change.
- **AC-WC-003:** when the file cannot be read, `--json` prints nothing on
  standard output, prints the reason on standard error, and exits 2.
- **RISK-WC-001:** scripts already parse the plain output. AC-WC-002 and its
  proof case control this risk.

## Glossary

| Name | Definition | Unit |
| --- | --- | --- |
| `words` | Runs of characters separated by white space | count |
| `lines` | Newline characters in the file | count |
| `bytes` | Size of the file as stored | bytes |

## Out of scope

- Reading from standard input.
- Any other output format.
- Publishing a release.

## Slices

| ID | Role | Work | Depends on |
| --- | --- | --- | --- |
| S1 | Light Implementer | Run every planned command once in its harmless form | none |
| S2 | Implementer | Write the failing tests, then add `--json` | S1 |
| S3 | Implementer | Describe the option in the user guide | none |

Wave 1: S1, S2, S3

S1 --> S2

## Entry criteria

- The owner approved this package.
- The tests on the baseline pass.

## Exit criteria

- `CMD-WC-TEST` exits 0 on the final candidate.
- The user guide shows one `--json` example that matches the real output.

## Rollback or repair

Revert the one commit. No data or configuration changes, so nothing else needs
to be undone.

## Accountable controller

Implementation Orchestrator.
