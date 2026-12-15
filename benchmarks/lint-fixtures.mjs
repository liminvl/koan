// Stage 0 — lint fixtures. The checks must be seen DECIDING on doc shapes koan's
// own repo does not have.
//
// Why this exists: three times now, something verified only against koan itself
// broke everywhere else. D-025 found the routing surface unasserted; D-034 found
// `/koan-lint` dead on arrival in every consuming repo while every gate stayed
// green; and on 2026-08-05 the first real field survey found three lint defects
// at once (check 5 read any dotted code span as a path, check 4 ignored the
// `<repo>:D-nnn` escape check 10 advertises, and a ceiling lowered on koan's
// evidence fired on two healthy consumers). Each got a one-off fix; the pattern
// did not. Dogfooding can only ever exercise the shapes koan's docs happen to
// take, and koan's docs are kept clean — so the checks that matter most to a
// consumer are exactly the ones dogfooding cannot reach.
//
// A pin is a doc shape plus what the linter must say about it. NEGATIVE pins
// (`silent`) carry as much weight as positive ones: every defect above was a
// check firing on a healthy shape, not a check missing a fault, and a warning
// that fires on healthy repos teaches the reader to skip the check entirely
// (D-019's revisit-if). Offline, no API cost.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lint, workspaceRoots } from '../src/lifecycle/lint.mjs';
import { fixtureDir, gitInit, gitOut } from './claude-cli.mjs';

// The shape a healthy consumer repo has: wired, sectioned, one open decision.
// Every pin below is this plus one deviation, so a failure names one cause.
const BASE = {
  'CLAUDE.md': '# p\n@docs/DECISIONS.md\n\n## Checks\n- test: `npm test`\n',
  'docs/HANDOFF.md': '# Handoff\n\n## Objective\nA thing.\n\n## Current state\nWorking.\n',
  'docs/DECISIONS.md': '# Decisions\n\n### D-001: a\n- **Status:** accepted\n\n## Archived decisions index\n',
  'docs/DECISIONS-archive.md': '# Archive\n',
};

const with_ = (over) => ({ ...BASE, ...over });
const old = '2026-01-01'; // safely past check 9's 14-day gate
const settled = (id, extra = '') =>
  `### ${id}: t\n- **Status:** implemented · ${old}\n${extra}`;

// A domain-set shape (check 4's index parity) — its own base, since it needs
// the set file, the index section, and the entry to agree.
const SETS = {
  ...BASE,
  'docs/DECISIONS.md':
    '# Decisions\n\n### D-001: a\n- **Status:** accepted\n\n' +
    '## Domain decision sets\n- **bench** — D-002\n\n## Archived decisions index\n',
  'docs/DECISIONS-bench.md': '# bench\n\n### D-002: b\n- **Status:** accepted\n',
};

const PINS = [
  { name: 'large stored evidence is not automatically loaded',
    files: with_({ 'docs/engines.md': 'e'.repeat(87000) }), clean: true },
  { name: 'creative task reading engine monolith warns',
    files: with_({ 'docs/engines.md': 'e'.repeat(87000) }),
    options: { contextFiles: ['docs/engines.md'] }, fires: 'Selected task context' },
  { name: 'ops bundle warns even though each procedure is small',
    files: with_({ 'docs/restore.md': 'r'.repeat(26000), 'docs/verify.md': 'v'.repeat(26000) }),
    options: { contextFiles: ['docs/restore.md', 'docs/verify.md'] }, fires: 'Selected task context' },
  { name: 'selected imports and repeated paths count only once',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '@docs/restore.md\n',
      'docs/restore.md': 'r'.repeat(26000) }),
    options: { contextFiles: ['docs/restore.md', 'docs/./restore.md', 'docs/HANDOFF.md'] }, clean: true },
  { name: 'small creative brief and findings stay quiet',
    files: with_({ 'docs/brief.md': '# Character continuity\nBlue coat.\n',
      'docs/findings.md': '# Render comparison\n2026-10-23: model A, seed 7; human review pending.\n' }),
    options: { contextFiles: ['docs/brief.md', 'docs/findings.md'] }, clean: true },
  { name: 'missing selected task file is an error', files: BASE,
    options: { contextFiles: ['docs/missing.md'] }, fires: 'Task context file docs/missing.md' },
  { name: 'directory is not a task document', files: BASE,
    options: { contextFiles: ['docs'] }, fires: 'not a file' },

  // ---- profiles, overrides and the awaiting status (D-050) -----------------
  { name: 'a hybrid Profile line is clean',
    files: with_({ 'CLAUDE.md': '**Profile:** game, code\n' + BASE['CLAUDE.md'] }), clean: true },
  { name: 'a budget override without a reason is ignored, and says so',
    files: with_({ 'CLAUDE.md': '**Budget:** decisions 40k\n' + BASE['CLAUDE.md'] }),
    fires: 'states no reason' },
  { name: 'a reasoned override raises the ceiling it names',
    files: with_({ 'CLAUDE.md': '**Budget:** decisions 40k — 60 live systems, each cited from code\n' + BASE['CLAUDE.md'],
      'docs/DECISIONS.md': BASE['docs/DECISIONS.md'] + 'x'.repeat(35000) }),
    silent: 'docs/DECISIONS.md is' },
  { name: '…and moves the hard stop with it (50k is a warning under a 40k override)',
    files: with_({ 'CLAUDE.md': '**Budget:** decisions 40k — 60 live systems, each cited from code\n' + BASE['CLAUDE.md'],
      'docs/DECISIONS.md': BASE['docs/DECISIONS.md'] + 'x'.repeat(50000) }),
    fires: '(> 40000)', silent: 'hard' },
  { name: '…while an example of the line inside a comment overrides nothing',
    files: with_({ 'CLAUDE.md': '<!-- e.g.\n     **Budget:** decisions 40k — why -->\n' + BASE['CLAUDE.md'],
      'docs/DECISIONS.md': BASE['docs/DECISIONS.md'] + 'x'.repeat(35000) }),
    fires: '(> 30000)' },
  { name: 'an awaiting entry behind a stub keeps index/archive parity',
    files: with_({
      'docs/DECISIONS.md': '# Decisions\n\n### D-001: a\n- **Status:** accepted\n\n## Awaiting human judgement\n- **D-002** — dash i-frames — awaiting playtest · archived\n\n## Archived decisions index\n',
      'docs/DECISIONS-archive.md': '# Archive\n\n### D-002: dash i-frames\n- **Status:** awaiting playtest · ' + old + '\n' }),
    clean: true },
  { name: 'an old awaiting entry in the main log is not an archive candidate',
    files: with_({ 'docs/DECISIONS.md': '# Decisions\n\n### D-001: a\n- **Status:** awaiting playtest · ' + old + '\n\n## Archived decisions index\n' }),
    silent: 'archive candidate' },

  // ---- the healthy shape says nothing at all ------------------------------
  { name: 'clean consumer shape', files: BASE, clean: true },
  { name: 'clean domain-set shape', files: SETS, clean: true },

  { name: 'Claude bridge uses the shared AGENTS constitution',
    files: with_({ 'CLAUDE.md': '# Claude entrypoint\n@AGENTS.md\n',
      'AGENTS.md': '# p\nRead docs/DECISIONS.md at session start.\n## Checks\nnode --test\n' }),
    clean: true },

  { name: 'Claude-first Codex bridge must explicitly read the log',
    files: with_({ 'AGENTS.md': 'Read CLAUDE.md at session start.\n' }),
    fires: 'Codex does not follow Claude imports' },
  { name: 'Claude-first explicit bridge is healthy',
    files: with_({ 'AGENTS.md': 'Read CLAUDE.md and docs/DECISIONS.md at session start.\n' }), clean: true },
  { name: 'combined handoff and log read is healthy',
    files: with_({ 'CLAUDE.md': '# p\nRead `docs/HANDOFF.md` and `docs/DECISIONS.md` at session start.\n## Checks\nReview.\n' }), clean: true },
  { name: 'negated log read is not wiring',
    files: with_({ 'CLAUDE.md': '# p\nDo not read docs/DECISIONS.md at session start.\n## Checks\nReview.\n' }), fires: 'does not import' },
  { name: 'absolute selected paths are rejected clearly', files: BASE,
    options: { contextFiles: ['/tmp/example.md'] }, fires: 'must be project-relative' },

  { name: 'legacy generated core beside Claude is not a second constitution',
    files: with_({ 'AGENTS.md': "# Koan\nGenerated from koan's source of truth (src/koan.skill.md).\n<!-- koan v0.1.0 · build abc123 -->\n" }), clean: true },
  { name: 'legacy generated core alone requires separate project instructions',
    files: { ...Object.fromEntries(Object.entries(BASE).filter(([name]) => name !== 'CLAUDE.md')),
      'AGENTS.md': "# Koan\nGenerated from koan's source of truth (src/koan.skill.md).\n<!-- koan v0.1.0 · build abc123 -->\n" },
    fires: 'not a project constitution', silent: 'has no ## Checks' },

  // ---- check 2: import wiring --------------------------------------------
  { name: 'archive imported into context',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '@docs/DECISIONS-archive.md\n' }),
    fires: 'imports the archive' },
  { name: 'domain set imported into context',
    files: { ...SETS, 'CLAUDE.md': BASE['CLAUDE.md'] + '@docs/DECISIONS-bench.md\n' },
    fires: 'must stay out of context' },
  { name: 'log never imported',
    files: with_({ 'CLAUDE.md': '# p\n\n## Checks\n- test: `npm test`\n' }),
    fires: 'does not import @docs/DECISIONS.md' },

  { name: 'explicit read instruction works without imports',
    files: { ...Object.fromEntries(Object.entries(BASE).filter(([name]) => name !== 'CLAUDE.md')),
      'AGENTS.md': '# p\nRead docs/DECISIONS.md at session start.\n\n## Checks\n- test: `npm test`\n' },
    clean: true },
  { name: 'bare log pointer is not a read instruction',
    files: with_({ 'CLAUDE.md': '# p\ndocs/DECISIONS.md\n\n## Checks\n- test: `npm test`\n' }),
    fires: 'does not import' },

  { name: 'explicit active-log read counts toward loaded budget',
    files: with_({
      'CLAUDE.md': 'Read docs/DECISIONS.md at session start.\n\n## Checks\n- test: `npm test`\n' + 'x'.repeat(19500),
      'docs/DECISIONS.md': BASE['docs/DECISIONS.md'] + 'x'.repeat(31000),
    }),
    fires: 'session document' },

  // ---- check 3: budgets ---------------------------------------------------
  { name: 'oversize log warns',
    files: with_({ 'docs/DECISIONS.md': BASE['docs/DECISIONS.md'] + '\n<!--' + 'x'.repeat(31_000) + '-->\n' }),
    fires: 'Archive settled entries' },
  // The over-budget warning names the fattest entries (compression is the fix
  // when nothing is archivable) — but a fat entry in a log UNDER budget is that
  // project's judgement, and the diagnostic must stay silent on it.
  { name: 'oversize log names its fattest entries',
    files: with_({ 'docs/DECISIONS.md': `# Decisions\n\n### D-001: a\n- **Status:** accepted\n\n### D-002: fat\n- **Status:** accepted\n- **Why:** ${'x'.repeat(31_000)}\n\n## Archived decisions index\n` }),
    fires: 'compress the largest — D-002' },
  // Field defect: a parallel series after the last D-entry was counted into
  // that entry's size, and the diagnostic named the wrong culprit. An entry
  // ends at the next heading of ANY kind.
  { name: 'a parallel series does not inflate the D-entry above it',
    files: with_({ 'docs/DECISIONS.md': `# Decisions\n\n### D-001: a\n- **Status:** accepted\n\n## W-001: w\n- **Status:** accepted\n<!--${'x'.repeat(31_000)}-->\n\n## Archived decisions index\n` }),
    fires: 'compress the largest — D-001 0.0k' },
  { name: 'a fat entry in a log under budget stays silent',
    files: with_({ 'docs/DECISIONS.md': `# Decisions\n\n### D-001: a\n- **Status:** accepted\n\n### D-002: fat\n- **Status:** accepted\n- **Why:** ${'x'.repeat(5_000)}\n\n## Archived decisions index\n` }),
    silent: 'compress the largest' },

  // The constitution is auto-loaded but was never budgeted; five field repos
  // grew past 20k by turning Gotchas into a runbook or a lab notebook. The
  // warning names the largest section so the remedy is a move, not a trim.
  { name: 'oversize constitution warns and names its largest section',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + `\n## Gotchas\n${'- the port drifts; re-derive it\n'.repeat(700)}\n## Canonical examples\n- x\n` }),
    fires: 'Largest section: "Gotchas"' },
  { name: 'a constitution under 20k stays silent',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + `\n## Gotchas\n${'- the port drifts; re-derive it\n'.repeat(600)}\n` }),
    silent: 'auto-loaded every session' },
  { name: 'the largest section is named even when it is not Gotchas',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + `\n## Gotchas\n- one\n\n## Findings\n${'- measured 2026-09-19: the pose clause costs the world\n'.repeat(500)}` }),
    fires: 'Largest section: "Findings"' },
  // The loaded chain (D-046): a constitution and a log each under budget can
  // still load more than both budgets together once a second @-import rides
  // along. The warning names the import by size; a chain under the sum stays
  // silent, and an @ that points at nothing is not counted — it loads nothing.
  { name: 'an @-import that pushes the loaded chain over budget is named',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '\n@docs/ARCHITECTURE.md\n', 'docs/ARCHITECTURE.md': `# Arch\n${'x'.repeat(51_000)}\n` }),
    fires: 'docs/ARCHITECTURE.md 51.0k' },
  { name: 'a second import inside the chain budget stays silent',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '\n@docs/ARCHITECTURE.md\n', 'docs/ARCHITECTURE.md': `# Arch\n${'x'.repeat(20_000)}\n` }),
    silent: '@-import' },
  { name: 'an @-import of a missing file is not counted',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '\n@docs/NOPE.md\n' }),
    silent: '@-import' },

  // ---- check 4: decision-ID integrity ------------------------------------
  // The escape check 10 advertises. A qualified ID belongs to another repo's log
  // and cannot resolve here; the linter used to recommend a fix that did nothing.
  { name: 'cross-repo citation in the main log is not a phantom',
    files: with_({ 'docs/DECISIONS.md': BASE['docs/DECISIONS.md'].replace('- **Status:** accepted', '- **Status:** accepted\n- **Why:** follows hostinger:D-006.') }),
    silent: 'resolves to no entry' },
  { name: 'unqualified unknown citation warns',
    files: with_({ 'docs/DECISIONS.md': BASE['docs/DECISIONS.md'].replace('- **Status:** accepted', '- **Status:** accepted\n- **Why:** follows D-099.') }),
    fires: 'Citation D-099 resolves to no entry' },
  { name: 'archived entry with no index stub',
    files: with_({ 'docs/DECISIONS-archive.md': '# Archive\n\n### D-002: b\n- **Status:** implemented\n' }),
    fires: 'has no stub in the main' },
  { name: 'index stub with no archived entry',
    files: with_({ 'docs/DECISIONS.md': BASE['docs/DECISIONS.md'] + '- **D-002** — b — implemented · archived\n' }),
    fires: 'has no full entry in DECISIONS-archive.md' },
  { name: 'same ID with two full entries',
    files: with_({ 'docs/DECISIONS-archive.md': '# Archive\n\n### D-001: dup\n' }),
    fires: 'more than one place' },
  { name: 'set entry missing from the index',
    files: { ...SETS, 'docs/DECISIONS.md': SETS['docs/DECISIONS.md'].replace('- **bench** — D-002\n', '') },
    fires: 'not listed in "Domain decision sets"' },
  { name: 'index promising an entry no set provides',
    files: { ...SETS, 'docs/DECISIONS-bench.md': '# bench\n' },
    fires: 'has no full entry in any set' },

  // ---- check 5: canonical-example paths ----------------------------------
  // This section is prose-rich by design, so the false-positive pins are the
  // load-bearing ones: 15 of 16 warnings in one field repo were noise, all from
  // reading a dotted inline-code span as a path.
  { name: 'a type field is not a path',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '\n## Canonical examples\n- the discriminated union `EffectRef.kind` and its `Result.ok` flag\n' }),
    silent: 'Canonical example path' },
  { name: 'a bare filename is not a path',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '\n## Canonical examples\n- vitest pattern: `slots.test.ts`\n' }),
    silent: 'Canonical example path' },
  { name: 'a path that exists is not reported',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '\n## Canonical examples\n- the log: `docs/DECISIONS.md`\n' }),
    silent: 'Canonical example path' },
  { name: 'a dead in-repo path warns',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '\n## Canonical examples\n- gone: `docs/nope.ts`\n' }),
    fires: 'does not exist: docs/nope.ts' },
  { name: 'a sibling-repo path gets the sibling wording',
    files: with_({ 'CLAUDE.md': BASE['CLAUDE.md'] + '\n## Canonical examples\n- copy from `rtime/src/lib/slots.ts`\n' }),
    fires: 'looks like a sibling-repo path' },

  // ---- check 7: required sections ----------------------------------------
  { name: 'HANDOFF without an Objective',
    files: with_({ 'docs/HANDOFF.md': '# Handoff\n\n## Current state\nWorking.\n' }),
    fires: 'no ## Objective' },
  { name: 'constitution without Checks',
    files: with_({ 'CLAUDE.md': '# p\n@docs/DECISIONS.md\n' }),
    fires: 'no ## Checks' },

  // ---- check 9: archive candidates ---------------------------------------
  // koan's own log is curated, so every branch here is unreachable by dogfood.
  { name: 'settled, old, uncited entry is a candidate',
    files: with_({ 'docs/DECISIONS.md': `# Decisions\n\n${settled('D-002')}\n\n## Archived decisions index\n` }),
    fires: 'D-002 is implemented' },
  { name: '…but not when it claims a Load-bearing seat',
    files: with_({ 'docs/DECISIONS.md': `# Decisions\n\n${settled('D-002', '- **Load-bearing:** the deploy path reads it.\n')}\n\n## Archived decisions index\n` }),
    silent: 'archive candidate' },
  { name: '…nor when another entry cites it',
    files: with_({ 'docs/DECISIONS.md': `# Decisions\n\n${settled('D-002')}\n\n### D-003: c\n- **Status:** accepted\n- **Why:** extends D-002.\n\n## Archived decisions index\n` }),
    silent: 'archive candidate' },
  { name: '…nor when the constitution cites it',
    files: with_({
      'CLAUDE.md': BASE['CLAUDE.md'] + '\nPer D-002, tests run offline.\n',
      'docs/DECISIONS.md': `# Decisions\n\n${settled('D-002')}\n\n## Archived decisions index\n`,
    }),
    silent: 'archive candidate' },
  { name: '…nor when a domain set cites it',
    files: { ...SETS,
      'docs/DECISIONS.md': `# Decisions\n\n${settled('D-003')}\n\n## Domain decision sets\n- **bench** — D-002\n\n## Archived decisions index\n`,
      'docs/DECISIONS-bench.md': '# bench\n\n### D-002: b\n- **Status:** accepted\n- **Why:** extends D-003.\n',
    },
    silent: 'archive candidate' },
  { name: '…nor when HANDOFF cites it',
    files: with_({
      'docs/DECISIONS.md': `# Decisions\n\n${settled('D-002')}\n\n## Archived decisions index\n`,
      'docs/HANDOFF.md': BASE['docs/HANDOFF.md'] + '\nThe deploy path follows D-002.\n',
    }),
    silent: 'archive candidate' },
  { name: '…nor inside the 14-day gate',
    files: with_({ 'docs/DECISIONS.md': `# Decisions\n\n### D-002: t\n- **Status:** implemented · ${new Date().toISOString().slice(0, 10)}\n\n## Archived decisions index\n` }),
    silent: 'archive candidate' },
  { name: '…nor in the explore phase',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** explore\n@docs/DECISIONS.md\n\n## Checks\n- test: `npm test`\n',
      'docs/DECISIONS.md': `# Decisions\n\n${settled('D-002')}\n\n## Archived decisions index\n`,
    }),
    silent: 'archive candidate' },

  // ---- check 10: phantom IDs in planning docs -----------------------------
  { name: 'planning doc citing an unknown ID',
    files: with_({ 'docs/PLAN.md': '# Plan\nPer D-099 we ship the cache.\n' }),
    fires: 'cites D-099' },
  { name: 'planning doc citing another repo, qualified',
    files: with_({ 'docs/PLAN.md': '# Plan\nPer hostinger:D-006 the DB is shared.\n' }),
    silent: 'cites' },
  { name: 'planning doc declaring a decision heading',
    files: with_({ 'docs/PLAN.md': '# Plan\n\n### D-001: a\n' }),
    fires: 'declares a decision heading' },

  // ---- check 14: parallel decision series ---------------------------------
  // Field shape: one repo kept ~25k of its 30k budget in a hand-rolled
  // ## W-001…W-018 series every integrity check was blind to.
  { name: 'a hand-rolled W-series is named as an escape',
    files: with_({ 'docs/DECISIONS.md': '# Decisions\n\n### D-001: a\n- **Status:** accepted\n\n## W-001: wp thing\n- **Decision:** x\n- **Status:** accepted\n\n## W-002: other\n- **Status:** accepted\n\n## Archived decisions index\n' }),
    fires: 'parallel W-series (W-001…W-002, 2 entries)' },
  { name: 'a versioned prose heading is not a decision series',
    files: with_({ 'docs/DECISIONS.md': '# Decisions\n\n### D-001: a\n- **Status:** accepted\n\n## HTTP-2 support\nNotes about the upgrade.\n\n## Archived decisions index\n' }),
    silent: 'parallel' },
];

// Pins that need the fixture to BE a repo: checks 6, 11 and 12 read git, and
// skip silently outside one — so without a real repo they would pass vacuously.
// History for the pressure pins: commit `n` successive versions of one file.
// Each differs by a few chars — a log held at the wall by trimming, in miniature.
const NEAR_LOG = BASE['docs/DECISIONS.md'].replace('accepted', 'implemented · 2026-01-01') + '\n### D-002: b\n- **Status:** awaiting playtest\n' + 'x'.repeat(28900);
const churn = (rel, text, n = 6) => (dir) => {
  for (let i = 0; i < n; i++) {
    writeFileSync(join(dir, rel), text + 'y'.repeat(i));
    gitOut(dir, ['commit', '-am', `trim ${i}`]);
  }
};
const PROFILED = '**Profile:** game\n' + BASE['CLAUDE.md'];
const WORKSPACE = Object.fromEntries(Object.entries(BASE).map(([f, t]) => [`games/a/${f}`, t]));

const GIT_PINS = [
  // Pressure (D-050). The positive pin is the field failure: 25 commits that
  // existed only to get back under a number, and koan never named the move.
  { name: 'a profiled log held at the ceiling across commits is named as pressure',
    files: with_({ 'CLAUDE.md': PROFILED, 'docs/DECISIONS.md': NEAR_LOG }),
    after: churn('docs/DECISIONS.md', NEAR_LOG),
    fires: '1 are settled and 1 await human judgement' },
  // "Existing repos with no profile behave exactly as today" — the same history.
  { name: '…but the same history without a Profile line is silent',
    files: with_({ 'docs/DECISIONS.md': NEAR_LOG }),
    after: churn('docs/DECISIONS.md', NEAR_LOG), silent: 'has sat within' },
  { name: '…and a full file with a short history is just a full session',
    files: with_({ 'CLAUDE.md': PROFILED, 'docs/DECISIONS.md': NEAR_LOG }),
    after: churn('docs/DECISIONS.md', NEAR_LOG, 3), silent: 'has sat within' },
  // The structural fix must clear the warning BEFORE it is committed, or the
  // hook keeps nagging through the very session that did the right thing.
  { name: '…and the move clears it at once, uncommitted',
    files: with_({ 'CLAUDE.md': PROFILED, 'docs/DECISIONS.md': NEAR_LOG }),
    after: (dir) => { churn('docs/DECISIONS.md', NEAR_LOG)(dir); writeFileSync(join(dir, 'docs/DECISIONS.md'), BASE['docs/DECISIONS.md']); },
    silent: 'has sat within' },
  { name: 'constitution pressure names the section to move and the profile\'s home for it',
    files: with_({ 'CLAUDE.md': PROFILED + '\n## Gotchas\n' + 'g'.repeat(19200) + '\n' }),
    after: churn('CLAUDE.md', PROFILED + '\n## Gotchas\n' + 'g'.repeat(19200) + '\n'),
    fires: 'docs/feature-map.md' },
  // Nested roots (a workspace). Check 6 once counted the whole repo, so a
  // sibling game's commits made this root's HANDOFF read as stale.
  { name: 'a nested root is not stale because a sibling root moved',
    files: { ...WORKSPACE, 'games/b/notes.md': 'n\n' }, sub: 'games/a',
    after: (dir) => { writeFileSync(join(dir, 'games/b/notes.md'), 'more\n'); gitOut(dir, ['commit', '-am', 'sibling']); },
    clean: true },
  { name: 'a profiled nested root is charged for the workspace constitution above it',
    files: { ...WORKSPACE, 'games/a/CLAUDE.md': PROFILED, 'CLAUDE.md': '# workspace\n' + 'w'.repeat(51000) }, sub: 'games/a',
    fires: '../../CLAUDE.md' },
  { name: '…and an unprofiled one keeps the number it had',
    files: { ...WORKSPACE, 'CLAUDE.md': '# workspace\n' + 'w'.repeat(51000) }, sub: 'games/a', clean: true },

  // Check 11 is the one demonstrably written AROUND: HANDOFF once recorded a
  // line "written to dodge check 11" that went stale within the hour. The
  // section scoping is what makes writing the truth cheaper than dodging, so
  // both halves are pinned.
  { name: 'stale "uncommitted" claim in Current state',
    files: with_({ 'docs/HANDOFF.md': '# Handoff\n\n## Objective\nA thing.\n\n## Current state\nThe parser rewrite is uncommitted.\n' }),
    fires: 'outlived its commit' },
  { name: '…but the same word in Next steps is description, not a claim',
    files: with_({ 'docs/HANDOFF.md': '# Handoff\n\n## Objective\nA thing.\n\n## Current state\nWorking.\n\n## Next steps\n1. Commit the uncommitted doc fixes.\n' }),
    silent: 'outlived its commit' },
  // Check 12 has never run in this repo: koan's own phase is `build`.
  { name: 'harden phase counts undisposed koan: shortcuts',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** harden\n@docs/DECISIONS.md\n\n## Checks\n- test: `npm test`\n',
      'src/a.mjs': '// koan: skipped the cache until a second caller appears\nexport const a = 1;\n',
    }),
    fires: 'shortcut remains without a disposition' },
  { name: '…and a `koan:` inside a string literal is a mention, not a debt',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** harden\n@docs/DECISIONS.md\n\n## Checks\n- test: `npm test`\n',
      'src/a.mjs': "export const help = 'write // koan: <note> to record a shortcut';\n",
    }),
    silent: 'without a disposition' },
  // A shortcut whose note cites the decision that took it IS dispositioned —
  // otherwise check 12 offers "accept" with nothing behind it, and the only way
  // past the gate is deleting the marker, which throws the note away.
  { name: '…and a shortcut citing its decision is dispositioned',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** harden\n@docs/DECISIONS.md\n\n## Checks\n- test: `npm test`\n',
      'src/a.mjs': '// koan: in-memory until a deploy target exists (D-001).\nexport const a = 1;\n',
    }),
    silent: 'without a disposition' },
  // The harvester reads config, IaC and docs, not just code: the field had five
  // `.gd` shortcuts the ledger never listed, and an ops repo's debt lives in
  // playbooks and Terraform. Markdown counts only in the `<!-- koan: -->` form,
  // so a guide's fenced `// koan:` EXAMPLE is not harvested as debt the project
  // owes (koan's own GUIDE.md carries one, and koan is `harden`).
  { name: 'a shortcut in a Terraform file counts',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** harden\n@docs/DECISIONS.md\n\n## Checks\n- plan: `terraform plan`\n',
      'infra/main.tf': '# koan: single AZ until the second region is funded\nresource "x" "y" {}\n',
    }),
    fires: 'shortcut remains without a disposition' },
  { name: 'a shortcut in a Godot script counts',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** harden\n@docs/DECISIONS.md\n\n## Checks\n- test: `godot --headless`\n',
      'game.gd': '# koan: flat seconds; scale per group size once playtests say so\nvar t = 3\n',
    }),
    fires: 'shortcut remains without a disposition' },
  { name: 'an HTML-comment shortcut in a runbook counts',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** harden\n@docs/DECISIONS.md\n\n## Checks\n- health: `curl -f https://x/health`\n',
      'docs/RUNBOOK.md': '# Failover\n<!-- koan: manual failover until the script is trusted -->\n1. Switch DNS.\n',
    }),
    fires: 'shortcut remains without a disposition' },
  { name: '…but a fenced or inline `koan:` example in a doc is a mention',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** harden\n@docs/DECISIONS.md\n\n## Checks\n- test: `npm test`\n',
      'GUIDE.md': '# Guide\nMark a shortcut with a `koan:` comment:\n```js\n// koan: global lock, per-account locks if throughput matters\n```\n',
    }),
    silent: 'without a disposition' },
  // A commit hash in `## Current state` is deliberately NOT checked — see the
  // check 13 retirement note in lint.mjs and D-039. Pinning silence here would
  // read as a rule ("hashes are fine"), which is the opposite of what was found.
  { name: '…but citing a decision that does not exist still gates',
    files: with_({
      'CLAUDE.md': '# p\n**Phase:** harden\n@docs/DECISIONS.md\n\n## Checks\n- test: `npm test`\n',
      'src/a.mjs': '// koan: skipped the cache, no idea why\nexport const a = 1;\n',
      'docs/PLAN.md': '# Plan\nSee D-001.\n',
    }),
    fires: 'shortcut remains without a disposition' },
];

export function runLintFixtures() {
  const failures = [];
  const run = (pin, dir) => {
    const { errors, warnings } = lint(pin.sub ? join(dir, pin.sub) : dir, pin.options);
    const said = [...errors, ...warnings];
    const has = (needle) => said.some((m) => m.includes(needle));
    if (pin.clean && said.length)
      failures.push(`${pin.name}: a healthy shape produced ${said.length} message(s) — ${said[0]}`);
    if (pin.fires && !has(pin.fires))
      failures.push(`${pin.name}: expected a message containing "${pin.fires}", got ${said.length ? said.join(' | ') : 'silence'}`);
    if (pin.silent && has(pin.silent))
      failures.push(`${pin.name}: fired on a healthy shape — ${said.find((m) => m.includes(pin.silent))}`);
  };

  for (const pin of PINS) run(pin, fixtureDir(pin.files, 'lintfix'));
  // gitInit commits the whole fixture, so the tree is clean and every file is
  // tracked — which is exactly the state check 11 ("claims uncommitted work but
  // the tree is clean") and check 12 (`git ls-files`) need to reach at all.
  for (const pin of GIT_PINS) {
    const dir = gitInit(fixtureDir(pin.files, 'lintfix-git'));
    pin.after?.(dir);
    run(pin, dir);
  }
  // --workspace discovery: both nested roots are found — including the one that
  // lost its HANDOFF, which a HANDOFF-only rule would skip without a word.
  const ws = fixtureDir({ 'CLAUDE.md': '# w\n', 'games/a/docs/HANDOFF.md': 'h\n', 'games/b/docs/DECISIONS.md': 'd\n', 'notes/x.md': 'n\n' }, 'lintfix-ws');
  const found = workspaceRoots(ws).map((r) => r.slice(ws.length + 1).replace(/\\/g, '/')).sort().join(',');
  if (found !== 'games/a,games/b') failures.push(`workspace discovery: expected games/a,games/b, got ${found || 'nothing'}`);
  return { checked: PINS.length + GIT_PINS.length + 1, failures };
}

// Run standalone to see the pins listed: `node benchmarks/lint-fixtures.mjs`.
// selfcheck calls runLintFixtures() directly.
if (process.argv[1]?.endsWith('lint-fixtures.mjs')) {
  const { checked, failures } = runLintFixtures();
  for (const f of failures) console.error(`FAIL: ${f}`);
  console.log(`lint-fixtures: ${checked} pinned shapes, ${failures.length || 'all'} ${failures.length ? 'failed' : 'held'}.`);
  process.exit(failures.length ? 2 : 0);
}
