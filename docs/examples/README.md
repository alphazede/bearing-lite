# A small finished plan

[`json-output/`](json-output/) is what planning leaves behind for one tiny job:
adding a `--json` option to a fictional `word-count` command. Read it before
your first Lifecycle to see what you will be asked to approve.

Read the files in this order:

1. [`json-output-dod-manifest.html`](json-output/json-output-dod-manifest.html)
   is the page the owner reads and approves. GitHub shows its source, so
   download it and open it in a browser.
2. [`json-output-technical-plan.md`](json-output/json-output-technical-plan.md)
   says what will be done, how you know it is done, and how to undo it.
3. [`design.md`](json-output/design.md) says how it will be built.
4. [`seit.json`](json-output/seit.json) lists the tests that prove each
   requirement, and the exact command for each.
5. [`implementation.json`](json-output/implementation.json) splits the work into
   slices, each with a role and the files it may write. The manifest page is
   made from this file.

The sample stops at the point where the owner decides. A real plan directory
also holds the records of your answers, such as `workspace.md`, `authority.json`,
`journey.json` and `handoff.md`. The plan names no agent or model, because you
choose those in your own profile.

## Check it yourself

Run these from the root of a clone:

```sh
node hooks/plan-package.cjs docs/examples/json-output
node tools/render-dod-manifest.mjs docs/examples/json-output/implementation.json --check
```

The first reports `"outcome": "PASS"`. The second reports `RENDER_CHECK_PASS`.
Change the plan, the design or `seit.json` and the first one fails, because the
package is bound to the exact bytes that were planned.

## Keep it current

`test/example-plan.test.mjs` runs both checks. If a renderer or template change
makes the page differ, render it again with the second command without
`--check`.
