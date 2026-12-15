# Project profiles — what changes with the kind of work

Read by `koan-init` (to propose one) and `koan-wrap` (to apply it). A profile is
an optional `**Profile:**` line in the constitution, read by `koan-lint`. No
line ⇒ koan behaves as it always has. The free-text `**Shape:**` line stays: a
profile is three presets for how work is judged, not a taxonomy of repos.

| | `code` | `game` | `creative` |
|---|---|---|---|
| For | app, service, library, estate | a game on an engine | film, video, manuscript, course |
| A decision is | architecture, security posture, conventions | systems architecture, design pillars, feel targets. Tuning values are data. | canon and continuity, voice, structure, pipeline, spend. Takes and line edits go to the cut log. |
| `implemented` means | built, Checks passed | the owner played it and signed off | a human approved or locked it |
| Done | Checks green, plus any sign-off line | automated checks → bot playtest → owner playtest | continuity check → read-through or viewing → approval |
| Build-less | the full ladder | systems and tooling code climb the ladder; content the owner asked for answers rung one | pipeline tooling climbs the ladder; the work itself answers rung one |
| Usual pointer files | — | feature map (per system: files, debug commands, traps); asset/licence register | scene or shot list; cut log; asset/licence register |

Budgets are the same in every profile. Safety carve-outs and *one fact, one
home* never change. A pointer file is created when there is material for it,
never as an empty slot.

## Proposing one (init)
Evidence, from the tree: **game** — engine files (`project.godot`, `*.uproject`,
Unity `ProjectSettings/`), scenes, asset folders. **creative** — chapters or
scripts, edit projects, footage or renders, briefs; little or no code manifest.
**code** — a manifest, source and tests with neither of the above.

Say it with the evidence — "I read this as `game`: `project.godot`, 140 `.gd`
files, an `assets/` tree" — and let the human confirm, correct or decline. A
declined profile writes no line.

**Hybrids:** list the primary first — `**Profile:** game, code`. Each rule
applies to the work it describes: the game's backend service is `code` work, its
levels are `game` work. A game containing a service is not a contradiction.

For `game` or `creative`, also write the visible build-less line under it:
`**Build-less here:** content the owner asked for answers rung one; systems and
tooling code still climb the ladder.` (creative: "the work itself answers rung
one; pipeline tooling still climbs the ladder.")

**Re-assess** when lint reports pressure twice running, or the tree has plainly
changed kind (an engine arrived; the prototype became a service). Propose the
change with evidence; never reclassify silently.

## Built, awaiting human judgement
Valid in every profile; the default for feel or taste work in `game` and
`creative`. `- **Status:** awaiting playtest · _2026-11-02_` — the token is
`awaiting`, then what is owed.

- **Leaving the loaded log:** an awaiting entry may move to the archive when it
  meets every archive condition except the human's judgement. Its stub goes
  under `## Awaiting human judgement` in the main log:
  `- **D-0NN** — <title> — awaiting <what> · archived`. Cross-cutting or cited
  entries stay in main, as always.
- **Approved:** Status becomes `implemented` with the date and the evidence;
  the stub moves to the Archived decisions index.
- **Rejected:** the entry returns to the main log under its own ID and reopens,
  or is superseded by a new entry that says why.
- Awaiting work that is not a decision lives in HANDOFF's *Not yet verified*.

## A budget this repo has outgrown on merit
First make the structural move lint names. If the file is still full of things
every session needs, say so in the constitution, one value per line:
`**Budget:** decisions 40k — <why this repo needs it>`. Keys: `constitution`,
`decisions`, `handoff`. No reason ⇒ ignored. The hard stop and the loaded-chain
ceiling follow the override; report the numbers `koan-lint` prints.

## Several roots in one repo
Each game, film or service is its own koan root with its own constitution,
HANDOFF and decision log; decision IDs are per root, cited across roots as
`<root>:D-nnn`. The workspace root holds a constitution of shared facts and
shared notes — no HANDOFF, no decision log. Start a session in the root being
worked on. `lint.mjs --workspace --path <top>` checks every root at once.
