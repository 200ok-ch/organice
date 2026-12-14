# AI contribution policy

## Context

Since October 2026, all 8 pull requests from outside contributors (#1138,
#1141, #1142, #1143, #1149, #1150, #1154, #1159) came from accounts that run
coding agents across many repositories (95 to 1916 pull requests each since
November 1). None says that a person ran organice with the change. Issues
are not affected; they still come from users.

AI use itself is welcome. What we want is a person who uses organice, drives
the agent and has tested the change before submitting it.

The agents follow `CONTRIBUTING.org`: most of these pull requests use our
user story format. Written rules therefore reach them.

## What other projects do

There is no ratified standard. Practice has converged on:

- A policy section in `CONTRIBUTING` or a standalone `AI_POLICY.md`
  (Ghostty, PyTorch, bitcoin, rust-analyzer), plus `AGENTS.md` for the
  agents. Of 92 dedicated policy files studied, 84 date from 2026
  (arXiv 2609.07542).
- Human in the loop (74% of 118 policies) and disclosure (51%); 78% allow
  AI (arXiv 2605.16706).
- A copyable CC0 text from openresource.dev ("Say so / Understand it / Run
  it / Keep it small") with a pull request checklist.
- Issue first: Ghostty accepts AI-assisted pull requests only for accepted
  issues; LLVM bans AI fixes for good first issues.
- The `Assisted-by:` commit trailer (Linux kernel, LLVM, Fedora) is
  converging but not settled.
- GitHub repository settings (2026): a cap on open pull requests per
  non-collaborator, and pull requests from collaborators only.

## Approach

1. `AI_POLICY.org` (new, part of the documentation build via
   `bin/compile_doc.sh` and `bin/ci_changes.sh`): the policy, based on the openresource.dev
   "Disclose" text. Rules: a person is in the loop (the tool may open
   pull requests and write comments for them), start from a real problem
   (an issue describes it; no waiting for assignment), run it yourself and show it, know
   your change, disclose harness, model and version, and reasoning or
   effort setting, keep it small. No AI-written changes for
   `good first issue` (15 open); those are for people who want to learn
   the code. Pull requests that ignore the rules are closed without
   review.
2. `CONTRIBUTING.org`: short section "Using AI tools" that links to the
   policy; the development workflow list points to it and to the
   template.
3. `.github/pull_request_template.md` (new): user story, issue, a
   required "How I tested this" section (browser, device, steps,
   screenshot or recording), checklist, AI disclosure.
4. `AGENTS.md` (new, formerly a private local file): workflow and
   commands only. It says nothing about the AI policy; the policy is
   addressed to people.

Decided against:

- "Explain every line": too off-putting for people who honestly try.
- An `Assisted-by:` commit trailer.
- Requiring that the issue is assigned before a pull request: it
  discourages someone who is motivated to fix their own problem now.
- Restrictions on what an agent may do (open pull requests, comment).
  What matters is that a person is behind it.

Not in this change:

- A workflow that closes non-conforming pull requests automatically. Add
  it only if the volume stays high.
- GitHub settings (cap on open pull requests, approval for workflow
  runs). These are set in the repository settings, not in files.

## Files

- `AI_POLICY.org` (new)
- `CONTRIBUTING.org`
- `bin/compile_doc.sh`, `bin/ci_changes.sh`, `WIKI.org` (file lists)
- `.github/pull_request_template.md` (new)
- `AGENTS.md` (new)

## Verification

- `bin/compile_doc.sh` builds the documentation; the section with the anchor
  `#ai_policy` and its link to the policy appear in
  `documentation.html`.
- GitHub renders the template for a new pull request (check after push).
