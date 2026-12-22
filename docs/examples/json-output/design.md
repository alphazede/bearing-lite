---
type: design
status: complete
---

# JSON output for word-count: design

This is a sample. The tool and its files are fictional.

## Context and boundary

`word-count` is one command with one source file. It reads a file, counts, and
prints. This change touches only how the counts are printed. It adds no
dependency and crosses no trust boundary.

`diagram_not_required`: one function gains a second way to print its result, and
the text below says all that a diagram would.

## Decisions

- **DES-WC-001:** counting and printing become two functions. `count(file)`
  returns the three numbers. The plain and the JSON printers both take that
  result, so the two outputs cannot disagree.
- **DES-WC-002:** the plain printer is the existing code, moved and not edited.
  This is what keeps AC-WC-002 true.

## Contracts

- **CONTRACT-WC-001:** the JSON output is one object on one line, followed by a
  newline: `{"words":3,"lines":1,"bytes":14}`. All three fields are always
  present and are integers. Fields may be added later. None will be renamed or
  removed.

## Design lenses

- `output-contract`: what other programs may rely on.

## Failure behavior

The file is read completely before anything is printed. A read error therefore
leaves standard output empty, prints the reason on standard error, and exits 2.
