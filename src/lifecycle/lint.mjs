#!/usr/bin/env node
// koan-lint: deterministic checks on a project's koan docs. Read-only.
// Exported `lint(root)` is reused by benchmarks/selfcheck.mjs (one engine, one home).
import { readFileSync, existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { harvest } from './debt.mjs';

// Budgets ration ATTENTION, not context window or cost. At ~4 chars/token these
// files are ~3k + ~7.5k tokens: under 1% of a 1M-token window, and cents to load
// even uncached. Neither number moves when windows grow or prices fall — what
// they bound is how many standing facts a model can still weigh on every call.
// Raise one only with evidence a log that size still lands, and say why in the
// same commit (the friction IS the gate). DECISIONS_HARD stays ~1.5x the soft
// warning: room to finish the session you're in, not room to keep growing.
// HANDOFF 12_000 → 15_000 (2026-08-04, human sign-off). Unlike DECISIONS, this
// doc is REWRITTEN each wrap, not accumulated — it has no axis to split and no
// archive to drain, so a wall here has only one exit. koan's own sat at
// 11968/12000 while still reading as current.
// DECISIONS went 30_000 → 25_000 and back (2026-08-05). koan's own log compressed
// to 22.4k under koan-wrap §3's five fields, and the ratchet-down rule said lower
// the ceiling to match. That rule is right for koan's BUILD ARTIFACTS, whose sizes
// this repo controls; it was wrong to export as a gate. One repo's compression is
// not evidence about every consumer's log, and the tightening immediately fired on
// two healthy field repos that had never been over — the "noise on healthy repos"
// trigger D-019's revisit-if names. A consumer log that should compress is a
// judgement for that project, not a number shipped from here.
// Exported for benchmarks/selfcheck.mjs, which asserts the prose surfaces that
// restate these numbers still agree — they have drifted twice (12k→15k; 30k→25k→30k).
export const HANDOFF_BUDGET = 15_000;
export const DECISIONS_BUDGET = 30_000;
export const DECISIONS_HARD = 45_000;
// A domain decision set (docs/DECISIONS-<domain>.md) is read on demand, so it
// rations the attention of ONE task rather than every session — half the
// auto-loaded ceiling. It is not a loophole: a set that outgrows this is a
// domain that wants splitting, not a bigger allowance.
export const SET_BUDGET = 15_000;
// The constitution is auto-loaded too — and imports DECISIONS on top — but was
// never budgeted. Measured 2026-09-23 across 22 field repos: five sat over 20k
// (one at 96k) and every one of them had turned Gotchas into a runbook, an
// inventory or a lab notebook; every code-shaped repo was under 15.2k. So 20k
// separates the two populations with no false positives on that day's field.
// A warning, not an error: it names the largest section so the fix is a move,
// not a cut.
export const CONSTITUTION_BUDGET = 20_000;
// The constitution is one file, but what a session LOADS is the constitution
// plus every `@path` it imports. Each budget above prices one file and nothing
// priced the sum, so a 15k CLAUDE.md importing a 25k ARCHITECTURE.md read as
// healthy to every check. The chain ceiling is the two auto-loaded budgets koan
// already grants — not a new number to drift: an import beyond the decision
// log spends the same attention, and is almost always a pointed-to file
// wearing an @ (D-046).
export const CHAIN_BUDGET = CONSTITUTION_BUDGET + DECISIONS_BUDGET;

// Project-type profiles (D-050). A `**Profile:**` line is the OPT-IN for
// everything profile-shaped in this file: absent, lint behaves exactly as it did
// before profiles existed. The profiles share one set of budgets on purpose —
// the field repo that asked for them went 20k → 8k with one structural move, so
// the evidence says the wall was structure, not size. What a repo that really
// needs more gets is a `**Budget:**` line with its reason, not a bigger default.
export const PROFILES = ['code', 'game', 'creative'];
// Where the fat usually belongs, named in the pressure message. Never required:
// a pointer file is created when there is material for it (D-048).
const POINTER = {
  game: ' — in a game that is usually docs/feature-map.md (one entry per system) and an asset/licence register',
  creative: ' — in a production that is usually a scene or shot list, a cut log and an asset/licence register',
};
// Pressure: a file within 5% of its ceiling now AND in each of its last five
// committed versions. Being flush once is a full session; staying flush is
// agents trimming lines to stay under a number, which the over-budget warning
// (it fires only past the limit) never sees.
const NEAR = 0.95;
const RUN = 5;

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
const git = (root, cmd) => execSync(`git ${cmd}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
const k = (n) => `${(n / 1000).toFixed(1)}k`;

// The largest `## ` section of a doc — the thing to MOVE, as opposed to trim.
function fattestSection(text) {
  return text.split(/^(?=##\s)/m)
    .map((s) => [s.match(/^##\s+([^\n]*)/)?.[1]?.trim(), s.length])
    .filter(([h]) => h)
    .sort((a, b) => b[1] - a[1])[0];
}

// Full D-entries with their sizes. An entry ends at the NEXT heading of any
// kind, not the next D-heading — otherwise a parallel series (check 14's shape)
// inflates the D-entry above it and a diagnostic names the wrong culprit.
function entries(decisions) {
  return [...decisions.matchAll(/^###\s+(D-\d+)\b/gm)].map((h) => {
    const rest = decisions.slice(h.index + h[0].length);
    const nx = rest.search(/^#{2,3}\s/m);
    const body = nx >= 0 ? rest.slice(0, nx) : rest;
    return { id: h[1], size: h[0].length + body.length, status: body.match(/\*\*Status:\*\*\s*_?([a-z]+)/i)?.[1]?.toLowerCase() };
  });
}
const fattestEntries = (decisions) => entries(decisions).sort((a, b) => b.size - a.size).slice(0, 3)
  .map((e) => `${e.id} ${k(e.size)}`).join(', ');

// Git history is read ONLY when the working copy is already near the ceiling,
// so a healthy repo pays nothing and a structural fix clears the warning before
// it is even committed. Blob sizes are counted the way the file on disk is (a
// CRLF checkout reads ~1 char per line more than the blob git stores).
function sustained(root, rel, text, limit) {
  if (text.length < NEAR * limit || text.length > limit) return false;
  try {
    const hashes = git(root, `log -${RUN} --format=%H -- "${rel}"`).split('\n').filter(Boolean);
    if (hashes.length < RUN) return false;
    const crlf = text.includes('\r\n');
    return hashes.every((h) => {
      const blob = git(root, `show ${h}:"./${rel}"`);
      return blob.length + (crlf && !blob.includes('\r\n') ? blob.split('\n').length - 1 : 0) >= NEAR * limit;
    });
  } catch { return false; }
}

export function lint(root = '.', { contextFiles = [] } = {}) {
  root = resolve(root);
  const errors = [];
  const warnings = [];
  const p = (f) => join(root, f);

  // 1. constitution file
  const claudeText = read(p('CLAUDE.md'));
  const agentsText = read(p('AGENTS.md'));
  const generatedCore = agentsText?.includes("Generated from koan's source of truth (src/koan.skill.md)")
    && /<!-- koan v\S+ · build [0-9a-f]+ -->/.test(agentsText);
  const agentsBridge = claudeText && /(?:^|\n)\s*@AGENTS\.md\s*(?:\n|$)/.test(claudeText)
    && !/^##\s+Checks\b/m.test(claudeText) && agentsText && !generatedCore;
  const constitution = agentsBridge ? 'AGENTS.md' : existsSync(p('CLAUDE.md')) ? 'CLAUDE.md'
    : agentsText && !generatedCore ? 'AGENTS.md' : null;
  if (!constitution) errors.push(generatedCore
    ? 'Generated AGENTS.md is skill guidance, not a project constitution. Keep project facts in CLAUDE.md or migrate to native skills; do not edit the generated core.'
    : 'No CLAUDE.md or AGENTS.md at project root.');
  const constText = constitution ? read(p(constitution)) ?? '' : '';

  // Project phase — sets where a choice lands, nothing else. Absent or
  // unrecognised resolves to `build` SILENTLY: that is today's behavior, and
  // warning here would fire on every project that never opted in.
  const phase = /\*\*Phase:\*\*\s*(explore|build|harden)\b/i.exec(constText)?.[1]?.toLowerCase() ?? 'build';

  // Project profile — line-anchored and strict, so a template comment or a
  // sentence that mentions a profile never opts a repo in. Hybrids list the
  // primary first: `**Profile:** game, code`.
  const kinds = PROFILES.join('|');
  const profiles = (new RegExp(`^\\*\\*Profile:\\*\\*[ \\t]*((?:${kinds})(?:[ \\t]*[,+][ \\t]*(?:${kinds}))*)`, 'im').exec(constText)?.[1] ?? '')
    .toLowerCase().split(/[\s,+]+/).filter(Boolean);

  // Per-repo budget override: `**Budget:** decisions 40k — <reason>`. One value
  // per line, and the reason is the price — a consumer log that should be larger
  // is that project's judgement (see the DECISIONS note above), but it has to be
  // a stated one. The hard stop and the chain ceiling are DERIVED from these, so
  // an override moves them too instead of leaving a stale wall behind it.
  const limit = { constitution: CONSTITUTION_BUDGET, decisions: DECISIONS_BUDGET, handoff: HANDOFF_BUDGET };
  for (const m of constText.matchAll(/^\*\*Budget:\*\*[ \t]*(constitution|decisions|handoff)[ \t]+(\d+(?:\.\d+)?)k\b([^\n]*)$/gim)) {
    const reason = m[3].replace(/<!--.*$/, '').replace(/^[\s—–:,-]+/, '').trim();
    if (reason.length < 8) warnings.push(`Budget override for ${m[1].toLowerCase()} states no reason and is ignored — write \`**Budget:** ${m[1].toLowerCase()} ${m[2]}k — <why this repo needs it>\`.`);
    else limit[m[1].toLowerCase()] = Math.round(Number(m[2]) * 1000);
  }
  const hard = limit.decisions * (DECISIONS_HARD / DECISIONS_BUDGET);
  const chain = limit.constitution + limit.decisions;

  const handoff = read(p('docs/HANDOFF.md'));
  const decisions = read(p('docs/DECISIONS.md'));
  const archive = read(p('docs/DECISIONS-archive.md'));
  // Domain decision sets: live but domain-scoped, so out of context by design.
  // Everything matching DECISIONS-*.md except the archive is one.
  const setFiles = (existsSync(p('docs')) ? readdirSync(p('docs')) : [])
    .filter((f) => /^DECISIONS-.+\.md$/.test(f) && f !== 'DECISIONS-archive.md')
    .map((f) => ({ name: `docs/${f}`, text: read(p(`docs/${f}`)) }));
  if (handoff == null) errors.push('Missing docs/HANDOFF.md.');
  if (decisions == null) errors.push('Missing docs/DECISIONS.md.');
  if (archive == null) warnings.push('Missing docs/DECISIONS-archive.md (created on first archive).');

  const readsAtStart = (text) => text.split('\n').some((line) =>
    /\bread\b.*\bdocs\/DECISIONS\.md\b/i.test(line) && /session start/i.test(line)
    && !/\b(?:never|do not|don't)\s+read\b/i.test(line));
  const readsLog = readsAtStart(constText);
  if (claudeText && agentsText && !generatedCore && !agentsBridge && !readsAtStart(agentsText))
    warnings.push('AGENTS.md needs an explicit instruction to read docs/DECISIONS.md at session start; Codex does not follow Claude imports.');

  // 2. import/read wiring
  if (constitution) {
    if (!/@docs\/DECISIONS\.md/.test(constText)
        && !readsLog)
      warnings.push(`${constitution} does not import @docs/DECISIONS.md or explicitly read it at session start.`);
    if (/@docs\/DECISIONS-archive\.md/.test(constText))
      errors.push(`${constitution} imports the archive — it must stay out of context.`);
    // Importing a set re-imposes the tax the split removed — the whole point is
    // that a domain's decisions load when that domain is worked on, not always.
    for (const s of setFiles)
      if (constText.includes(`@${s.name}`))
        errors.push(`${constitution} imports ${s.name} — a domain set must stay out of context.`);
  }

  // 3. budgets
  const budget = [];
  if (constitution) {
    const n = constText.length;
    budget.push(`${constitution} ${n}/${limit.constitution}`);
    if (n > limit.constitution) {
      // Name the largest ## section: field constitutions blew up one section at
      // a time (a 1,000-line Gotchas), and the remedy is moving that material
      // to a pointed-to file, not trimming lines evenly.
      const fattest = fattestSection(constText);
      const where = fattest ? ` Largest section: "${fattest[0]}" (${(fattest[1] / 1000).toFixed(1)}k).` : '';
      warnings.push(`${constitution} is ${n} chars (> ${limit.constitution}) and is auto-loaded every session.${where} Runbook, findings or inventory material belongs in a pointed-to file the Start-here line names, not the constitution.`);
    }
    // 3b. The loaded chain: explicit active-log reads plus @-imports (one
    // that points at nothing loads nothing). Reported as `loaded` on the budget
    // line so the number a session actually pays stays visible even when every
    // single file is under its own ceiling; warns only past the sum.
    const imports = [...new Set([...constText.matchAll(/(?:^|\s)@((?:[\w.-]+\/)*[\w.-]+\.md)\b/gm)].map((m) => m[1]).concat(readsLog ? ['docs/DECISIONS.md'] : []))]
      .filter((f) => existsSync(p(f)))
      .map((f) => [f, read(p(f)).length]);
    // A nested root (a workspace of several koan roots) also loads every
    // constitution above it, up to the repo top. Profile-gated like the rest:
    // an unprofiled nested root keeps the number it had.
    if (profiles.length && !existsSync(p('.git'))) {
      const above = [];
      for (let d = dirname(root); ; d = dirname(d)) {
        const f = join(d, constitution);
        if (existsSync(f)) above.push([relative(root, f).replace(/\\/g, '/'), read(f).length]);
        if (existsSync(join(d, '.git'))) { imports.push(...above); break; }
        if (dirname(d) === d) break;   // no repo above — inherit nothing
      }
    }
    const loaded = n + imports.reduce((sum, [, size]) => sum + size, 0);
    if (imports.length) budget.push(`loaded ${loaded}/${chain}`);
    if (loaded > chain) {
      const list = imports.sort((a, b) => b[1] - a[1]).map(([f, size]) => `${f} ${(size / 1000).toFixed(1)}k`).join(', ');
      warnings.push(`${constitution} plus its ${imports.length} session document${imports.length > 1 ? 's' : ''} load ${loaded} chars every session (> ${chain}): ${list}. An import that is not the decision log is a pointed-to file wearing an @ — name it in Start here with a read-trigger instead.`);
    }
  }
  if (handoff != null) {
    const n = handoff.length;
    budget.push(`HANDOFF ${n}/${limit.handoff}`);
    if (n > limit.handoff) warnings.push(`docs/HANDOFF.md is ${n} chars (> ${limit.handoff}). Prune.`);
  }
  if (decisions != null) {
    const n = decisions.length;
    budget.push(`DECISIONS ${n}/${limit.decisions}`);
    if (n > hard) errors.push(`docs/DECISIONS.md is ${n} chars (> hard ${hard}). Archive now.`);
    else if (n > limit.decisions) {
      // Name the fattest entries: budgets price the file, but when nothing is
      // archivable the fix is compressing entries, and without names "archive
      // settled entries" dead-ends (field: one 9.2k entry was 31% of a log).
      // Diagnostic only fires when already over — a fat entry in a log under
      // budget is that project's judgement, and this stays silent on it.
      warnings.push(`docs/DECISIONS.md is ${n} chars (> ${limit.decisions}). Archive settled entries, or compress the largest — ${fattestEntries(decisions)} — to five short fields; keep rationale clear and link supporting research or design detail.`);
    }
  }
  for (const s of setFiles) {
    budget.push(`${s.name.replace('docs/DECISIONS-', '').replace('.md', '')} ${s.text.length}/${SET_BUDGET}`);
    if (s.text.length > SET_BUDGET)
      warnings.push(`${s.name} is ${s.text.length} chars (> ${SET_BUDGET}). Split the domain or archive settled entries.`);
  }

  // 3c. Pressure (D-050) — profiled repos only. One warning per file, and each
  // names the MOVE: the over-budget messages above already do, but they fire
  // only past the limit, and a repo held just under it by trimming never hears.
  if (profiles.length) {
    const flush = (rel, text, max) => `${rel} has sat within 5% of its ${max} budget (${text.length} now) across its last ${RUN} commits — trimming lines to stay under is not the fix.`;
    const section = (text) => { const f = fattestSection(text); return f ? `"${f[0]}" (${k(f[1])}, ${Math.round(100 * f[1] / text.length)}% of the file)` : null; };
    if (constitution && sustained(root, constitution, constText, limit.constitution)) {
      const s = section(constText);
      warnings.push(`${flush(constitution, constText, limit.constitution)} ${s ? `Move the largest section, ${s},` : 'Move its inventory or runbook material'} to a pointed-to file and leave a read-trigger in Start here${POINTER[profiles.find((x) => POINTER[x])] ?? ''}.`);
    }
    if (handoff != null && sustained(root, 'docs/HANDOFF.md', handoff, limit.handoff)) {
      const s = section(handoff);
      warnings.push(`${flush('docs/HANDOFF.md', handoff, limit.handoff)} ${s ? `Largest section: ${s}. ` : ''}Route procedures, findings and finished-work history to their durable homes and keep only the next action and the pointer (koan-wrap §2).`);
    }
    if (decisions != null && sustained(root, 'docs/DECISIONS.md', decisions, limit.decisions)) {
      const all = entries(decisions);
      const count = (...st) => all.filter((e) => st.includes(e.status)).length;
      warnings.push(`${flush('docs/DECISIONS.md', decisions, limit.decisions)} Of ${all.length} entries, ${count('implemented', 'superseded')} are settled and ${count('awaiting')} await human judgement: archive the settled ones, move awaiting ones behind a stub (koan-wrap §4), or split a domain set. Largest: ${fattestEntries(decisions)}.`);
    }
  }

  // Optional whole-file task estimate. Explicit selection avoids guessing which
  // natural-language read triggers apply. Storage growth alone is not a fault.
  if (contextFiles.length) {
    const selected = new Map();
    const rootReal = realpathSync(root);
    const add = (file, required = false) => {
      try {
        if (isAbsolute(file)) throw new Error('must be project-relative');
        const full = realpathSync(p(file));
        const rel = relative(rootReal, full);
        if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel))
          throw new Error('must be inside the project');
        if (!statSync(full).isFile()) throw new Error('not a file');
        if (!selected.has(full)) selected.set(full, [rel, readFileSync(full, 'utf8').length]);
      } catch (err) {
        if (required) errors.push(`Task context file ${file}: ${err.message}`);
      }
    };
    for (const file of [constitution, 'docs/HANDOFF.md', 'docs/DECISIONS.md'])
      if (file) add(file);
    for (const m of constText.matchAll(/(?:^|\s)@((?:[\w.-]+\/)*[\w.-]+\.md)\b/gm)) add(m[1]);
    for (const file of contextFiles) add(file, true);
    const files = [...selected.values()].sort((a, b) => b[1] - a[1]);
    const total = files.reduce((sum, [, size]) => sum + size, 0);
    budget.push(`task-context ${total}/${chain} (whole files; core + direct imports + selected)`);
    budget.push(`task-files ${files.map(([file, size]) => `${file} ${size}`).join(', ')}`);
    if (total > chain)
      warnings.push(`Selected task context is ${total} chars (> ${chain}). Review the largest files and broad read triggers; use section pointers or split by task before cutting evidence. This is a whole-file estimate, not a measured model context.`);
  }

  // 4. decision-ID integrity
  if (decisions != null) {
    const ids = (s) => [...(s ?? '').matchAll(/^###\s+(D-\d+)\b/gm)].map((m) => m[1]);
    const mainFull = ids(decisions);
    const archFull = ids(archive);
    const stubs = [...decisions.matchAll(/^\s*-\s+\*\*(D-\d+)\*\*.*archived/gim)].map((m) => m[1]);

    const setFull = setFiles.flatMap((s) => ids(s.text));
    // The "Domain decision sets" index is the main log's only record that these
    // IDs exist — without it a citation into a set looks like a phantom, and the
    // set itself becomes unfindable from the file everyone reads.
    // Split rather than match a section regex: the index is often the LAST
    // section, and an end-anchored regex silently matches nothing there.
    const setIndex = decisions.split(/^##\s+/m).find((s) => /^Domain decision sets/.test(s)) ?? '';
    const listed = [...setIndex.matchAll(/\b(D-\d+)\b/g)].map((m) => m[1]);

    for (const dup of duplicates([...mainFull, ...archFull, ...setFull]))
      errors.push(`Decision ${dup} has a full entry in more than one place.`);
    for (const id of new Set(stubs))
      if (!archFull.includes(id)) errors.push(`Index stub ${id} has no full entry in DECISIONS-archive.md.`);
    for (const id of new Set(archFull))
      if (!stubs.includes(id)) errors.push(`Archived ${id} has no stub in the main "Archived decisions index".`);
    for (const id of new Set(setFull))
      if (!listed.includes(id)) errors.push(`${id} lives in a domain set but is not listed in "Domain decision sets".`);
    for (const id of new Set(listed))
      if (!setFull.includes(id)) errors.push(`"Domain decision sets" lists ${id}, which has no full entry in any set.`);

    const known = new Set([...mainFull, ...archFull, ...stubs, ...setFull, ...listed]);
    // Same `<repo>:D-nnn` escape check 10 advertises — a qualified ID belongs to
    // another repo's log and cannot resolve here. Check 10 honoured it and this
    // one did not, so the fix the linter recommends did nothing in the main log.
    const cited = [...decisions.matchAll(/(?<!\w:)\b(D-\d+)\b/g)].map((m) => m[1]);
    for (const id of new Set(cited))
      if (!known.has(id)) warnings.push(`Citation ${id} resolves to no entry or stub.`);
  }

  // 5. canonical-example paths
  if (constitution) {
    const block = constText.match(/##\s*Canonical examples([\s\S]*?)(\n##\s|$)/i);
    if (block) {
      // A PATH, not any dotted code span. Requiring a separator is what keeps this
      // check honest in a prose-rich section: without it, `EffectRef.kind` (a type
      // field) and bare filenames whose full path sits on the same line all read as
      // dead paths — 15 false warnings in one field repo, which teaches the reader
      // to skip the check entirely (the D-025 lesson). A bare name is ambiguous by
      // construction; the template asks for paths, so only paths are verified.
      for (const m of block[1].matchAll(/`([^`]*\/[^`]*\.[a-z0-9]+)`/gi)) {
        const rel = m[1];
        if (existsSync(p(rel))) continue;
        // A path whose first segment isn't a local entry is a sibling-repo pointer
        // (9arty's "copy from rtime/…"), not a typo — an agent here can't open it.
        const seg = rel.split(/[\\/]/)[0];
        warnings.push(seg && !existsSync(p(seg))
          ? `Canonical example path does not exist locally: ${rel} — looks like a sibling-repo path; use an absolute path or copy the example in-repo so an agent here can open it.`
          : `Canonical example path does not exist: ${rel}`);
      }
    }
  }

  // 6. staleness vs git — skipped while HANDOFF has uncommitted edits: dirty
  // means it's being refreshed right now (the wrap flow), and the commit-based
  // count can't clear before the very commit the pre-commit hook is gating.
  // Also skipped in the explore phase: committing ahead of the HANDOFF is what
  // fast iteration looks like, so the lag is the intended state, not rot.
  if (handoff != null && phase !== 'explore') {
    try {
      const dirty = execSync('git status --porcelain -- docs/HANDOFF.md', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      const last = execSync('git log -1 --format=%H -- docs/HANDOFF.md', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      if (!dirty && last) {
        // `-- .`: a nested root is stale against ITS subtree, not a sibling root's commits.
        const behind = execSync(`git rev-list --count ${last}..HEAD -- .`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
        if (Number(behind) > 0) warnings.push(`docs/HANDOFF.md is ${behind} commit(s) behind HEAD — may be stale.`);
      }
    } catch { /* not a git repo or git unavailable — skip */ }
  }

  // 7. required sections
  if (handoff != null && !/##\s*Objective/i.test(handoff)) warnings.push('docs/HANDOFF.md has no ## Objective section.');
  if (constitution && !/##\s*Checks/i.test(constText))
    warnings.push(`${constitution} has no ## Checks section (defines "done").`);

  // 8. retired — the retired-ritual check; D-036 (docs/DECISIONS-method.md) records why.

  // 9. archive candidates — settled, old, uncited, claiming no seat.
  // Skipped in the explore phase: the few entries a prototype does mint are the
  // active frontier by definition, and the 14-day gate would flag them anyway.
  if (decisions != null && phase !== 'explore') {
    const idx = decisions.search(/^##\s+Archived decisions index/m);
    const heads = [...decisions.matchAll(/^###\s+(D-\d+)\b/gm)];
    for (let i = 0; i < heads.length; i++) {
      const start = heads[i].index;
      const end = i + 1 < heads.length ? heads[i + 1].index : idx > start ? idx : decisions.length;
      const body = decisions.slice(start, end);
      const status = body.match(/\*\*Status:\*\*\s*_?([a-z]+)/i)?.[1]?.toLowerCase();
      if (status !== 'implemented' && status !== 'superseded') continue;
      if (/\*\*Load-bearing/i.test(body)) continue;
      const date = body.match(/\*\*Status:\*\*[^\n]*?(\d{4}-\d{2}-\d{2})/)?.[1];
      if (!date || Date.now() - Date.parse(date) < 14 * 86_400_000) continue;
      const id = heads[i][1];
      // "Uncited" must mean uncited ANYWHERE live: the constitution and domain
      // sets carry citations too (field: koan's own CLAUDE.md cites D-033), and
      // missing them flagged entries whose reasoning was still load-bearing.
      const elsewhere = decisions.slice(0, start) + decisions.slice(end) + (handoff ?? '')
        + constText + setFiles.map((s) => s.text).join('\n');
      if (new RegExp(`\\b${id}\\b`).test(elsewhere)) continue;
      warnings.push(`${id} is ${status} (${date}), uncited by any active entry or HANDOFF, and claims no Load-bearing seat — archive candidate.`);
    }
  }

  // 10. phantom decision IDs — IDs minted outside the log collide later
  if (existsSync(p('docs'))) {
    const known = new Set([...`${decisions ?? ''}\n${archive ?? ''}`.matchAll(/\b(D-\d+)\b/g)].map((m) => m[1]));
    for (const f of readdirSync(p('docs'))) {
      // Domain sets are the sanctioned home for a full entry outside the main
      // log; check 4 already holds them to index parity, so exempt them here.
      if (!f.endsWith('.md') || /^DECISIONS(-.+)?\.md$/.test(f)) continue;
      const t = read(join(p('docs'), f)) ?? '';
      const hit = t.match(/^###\s+(D-\d+)\b/m);
      if (hit) warnings.push(`docs/${f} declares a decision heading (${hit[1]}) — full entries live only in DECISIONS.md or its archive.`);
      const phantom = [...new Set([...t.matchAll(/(?<!\w:)\b(D-\d+)\b/g)].map((m) => m[1]))].filter((id) => !known.has(id));
      if (phantom.length) warnings.push(`docs/${f} cites ${phantom.join(', ')} — no such entry or stub. IDs are minted in DECISIONS.md at log time; planning docs say "next free ID", never a number. Citing another repo's log? Qualify it: \`<repo>:D-nnn\`.`);
    }
  }

  // 11. stale git-state claims — a plain-prose "uncommitted" claim outlives its commit.
  // SECTION-SCOPED to `## Current state`: that is the only section where the word is a
  // live claim about the repo right now. Elsewhere — Next steps, Not yet verified, prose
  // about this very check — it is description, and matching it there is what taught
  // writers to phrase around the check instead of writing the truth. Quoted spans are
  // still stripped inside the section: match the act, not the mention (D-014).
  if (handoff != null) {
    const section = handoff.split(/^##\s+/m).find((s) => /^Current state/i.test(s)) ?? '';
    const claim = section.replace(/`[^`]*`|"[^"]*"/g, '');
    if (/\buncommitted\b|\bnot (?:yet )?committed\b/i.test(claim)) {
      try {
        const dirty = execSync('git status --porcelain -- .', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
        if (!dirty) warnings.push('docs/HANDOFF.md "Current state" claims uncommitted work but the working tree is clean — the claim outlived its commit. Rewrite as committed state (with the hash).');
      } catch { /* not a git repo or git unavailable — skip */ }
    }
  }

  // 12. harden phase — every deliberate shortcut needs a disposition before a
  // project calls itself hardened. Reuses the same harvester `--debt` prints
  // (one scanner, one home); this only counts, it doesn't list.
  if (phase === 'harden') {
    let owed = 0;
    // Only UNDISPOSITIONED shortcuts gate: a note citing a D-nnn has its
    // reasoning and its revisit trigger in the log, which is what "accept" means.
    try { owed = harvest(root).filter((h) => !h.accepted).length; } catch { /* unreadable tree — skip */ }
    // Don't spell a live-looking marker into this string: the quoted-span
    // stripper in debt.mjs can't see through escaped backticks inside a template
    // literal, so the message would harvest itself as a shortcut (observed).
    if (owed) warnings.push(`Phase is harden and ${owed} shortcut${owed > 1 ? 's remain' : ' remains'} without a disposition — run \`lint.mjs --debt\`, then either fix it or accept it by naming the decision that took it in the note, e.g. "(D-014)".`);
  }

  // 13. rejected — a Current-state commit-hash check; D-027's revisit-if records why.

  // 14. parallel decision series — a hand-rolled ID scheme inside the main log
  // (field: ~25k of one repo's 30k budget sat in a ## W-001…W-018 series) gets
  // none of the integrity checks: no ID parity, no archive candidates, no
  // phantom detection. Only heading blocks that LOOK like entries (a
  // **Decision:**/**Status:** field) count — "## HTTP-2 support" is prose, not
  // an escape. One warning per series, not per entry: 18 lines is noise.
  if (decisions != null) {
    const series = new Map();
    for (const h of decisions.matchAll(/^#{2,3}\s+(([A-Z]{1,5})-\d+)\b/gm)) {
      if (h[2] === 'D') continue;
      const rest = decisions.slice(h.index + h[0].length);
      const nx = rest.search(/^#{1,3}\s/m);
      const block = nx >= 0 ? rest.slice(0, nx) : rest;
      if (!/\*\*(Decision|Status):\*\*/.test(block)) continue;
      if (!series.has(h[2])) series.set(h[2], []);
      series.get(h[2]).push(h[1]);
    }
    for (const [prefix, ids] of series)
      warnings.push(`docs/DECISIONS.md carries a parallel ${prefix}-series (${ids[0]}…${ids[ids.length - 1]}, ${ids.length} entr${ids.length > 1 ? 'ies' : 'y'}) the integrity checks cannot see — full entries use ### D-nnn, or the series is a domain split by another name: move it to docs/DECISIONS-<domain>.md.`);
  }

  return { errors, warnings, budget, phase, profiles };
}

// Every koan root under `top`: a directory holding docs/HANDOFF.md or
// docs/DECISIONS.md (either one, so a root that lost a file is still found and
// linted rather than silently skipped). Bounded depth, no dot-dirs, no installs.
export function workspaceRoots(top, depth = 3) {
  top = resolve(top);
  const out = [];
  const walk = (dir, left) => {
    if (existsSync(join(dir, 'docs', 'HANDOFF.md')) || existsSync(join(dir, 'docs', 'DECISIONS.md'))) out.push(dir);
    if (!left) return;
    let names = [];
    try { names = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of names)
      if (e.isDirectory() && !e.name.startsWith('.') && !['node_modules', 'dist', 'docs'].includes(e.name)) walk(join(dir, e.name), left - 1);
  };
  walk(top, depth);
  return out;
}

function duplicates(arr) {
  const seen = new Set(), dup = new Set();
  for (const x of arr) (seen.has(x) ? dup : seen).add(x);
  return [...dup];
}

// CLI
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const i = process.argv.indexOf('--path');
  const root = i >= 0 ? process.argv[i + 1] : '.';

  // --debt: print the `koan:` shortcut ledger instead of linting docs. Same
  // engine the harden-phase check 12 counts — one harvester, one home.
  if (process.argv.includes('--debt')) {
    const hits = harvest(root);
    if (!hits.length) console.log('koan debt: no `koan:` shortcuts found — ledger empty.');
    else {
      // Accepted entries stay LISTED — they are still debt someone may want to
      // pay. They just don't gate the harden phase. Hiding them would trade one
      // silent ledger for another.
      const owed = hits.filter((h) => !h.accepted).length;
      console.log(`koan debt ledger (${hits.length} shortcut${hits.length > 1 ? 's' : ''}, ${owed} undispositioned):\n`);
      for (const h of hits) console.log(`  ${h.accepted ? 'accepted' : 'open    '}  ${h.file}:${h.line}  ${h.note}`);
    }
    process.exit(0);
  }

  const contextFiles = [];
  for (let j = 2; j < process.argv.length; j++) {
    if (process.argv[j] !== '--context') continue;
    const file = process.argv[++j];
    if (!file || file.startsWith('--')) {
      console.error('ERROR: --context requires a project-relative file path (repeat for each file).');
      process.exit(2);
    }
    contextFiles.push(file);
  }
  const report = (dir, extra = []) => {
    const { errors, warnings, budget, phase, profiles } = lint(dir, { contextFiles });
    warnings.push(...extra);
    for (const e of errors) console.error(`ERROR: ${e}`);
    for (const w of warnings) console.error(`WARN:  ${w}`);
    if (budget.length) console.log(`budget: ${budget.join(' · ')} · phase ${phase}${profiles.length ? ` · profile ${profiles.join(', ')}` : ''}`);
    const verdict = errors.length ? `${errors.length} error(s) to fix`
      : warnings.length ? `${warnings.length} warning(s)` : 'clean';
    console.log(`koan-lint: ${verdict}`);
    return errors.length ? 2 : warnings.length ? 1 : 0;
  };

  // --workspace: lint every koan root under --path in one pass. The rule for the
  // top: it holds what every root shares — a constitution of shared facts and
  // reference notes — and no HANDOFF or decision log, which belong to a root.
  if (process.argv.includes('--workspace')) {
    const top = resolve(root);
    const roots = workspaceRoots(top);
    const nested = roots.filter((r) => r !== top);
    if (!nested.length) {
      console.error(`ERROR: no koan roots (a docs/HANDOFF.md or docs/DECISIONS.md) under ${top}.`);
      process.exit(2);
    }
    let code = 0;
    for (const r of roots) {
      console.log(`\n== ${relative(top, r).replace(/\\/g, '/') || '.'}`);
      code = Math.max(code, report(r, r === top
        ? ['The workspace root holds its own HANDOFF or decision log beside nested koan roots — state and decisions belong to one root; keep only shared facts and notes here.']
        : []));
    }
    console.log(`\nkoan-lint workspace: ${roots.length} roots · ${['clean', 'warnings', 'errors to fix'][code]}`);
    process.exit(code);
  }

  process.exit(report(root));
}
