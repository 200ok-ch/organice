# Limit the length of changelog entries

## Context

`changelog.org` is shown to users in the app; a gift icon announces new
entries. The maintainer finds the entries that AI agents wrote recently
too verbose. This plan measures how long the entries were while the
maintainer wrote them by hand, and derives a rule for `AGENTS.md`.

## Where the hand-written period ends

The end is not sharp. The entries fall into three parts:

| Part         | Dates of the entries     | Entries |
|--------------|--------------------------|---------|
| Hand-written | 2019-08-03 to 2025-04-11 | 197     |
| Unclear      | 2025-05-06 to 2025-12-01 | 17      |
| AI           | since 2026-01-07         | 30      |

Four more entries in these periods are by other authors (see below).
The period before 2019-08 belongs to Daniel de Haas, the author of
org-web; the current file no longer contains those entries.

Evidence for AI since January 2026:

- 25e1e66a (2026-01-07) has the first trailer "Co-Authored-By: Claude"
  and "Generated with Claude Code", and adds a changelog entry itself.
- `.beads/`, an issue tracker for agents, first appears in 90b35c71
  (2026-01-06).
- The repository went from 6 commits in December 2025 to 101 in
  January 2026.
- Commit messages turn into long lists of what was changed, some with
  the plan numbers of an agent workflow (`feat(02-01)`, February 2026).
- No entry since then consists of a title only. Before, 64 % did.
- `AI_POLICY.org` and `AGENTS.md` came much later (2026-12-13) and say
  only that organice is developed with the help of AI tools.

Evidence for an unclear 2025: there is no trailer, but from May 2025
some messages and entries have the wording of AI tools ("This commit
significantly refactors the Docker setup", "has been significantly
enhanced"), next to entries that are clearly by hand ("The fix from
yesterday introduced a regression"). These entries are left out of both
sides of the comparison.

## Method

- All entries of `changelog.org` at 9d8dd958, no sample. An entry is a
  `***` header or, in the older format, a bullet at the first level.
- The author of an entry is the author of the commit that added its
  title. Entries by others are left out.
- Words and characters count the title and the points, with links
  reduced to their text. Lines that hold only the pull request, the
  issue or the thanks to a contributor don't count. "Points" are the
  bullets and paragraphs below the title.
- The size of the change is the number of added and deleted lines, from
  the merge commit of the linked pull request; otherwise from the merge
  that brought the entry, or from commits matched by hand. "Code" leaves
  out tests, fixtures, documentation, lock files, images and
  `changelog.org`.
- Classes: "small" is up to 100 lines of code. "Major" is what the
  maintainer marked as `*EPIC*` or in bold, plus new or removed sync
  back-ends, new views and apps (chosen by hand). "Tooling and
  documentation" is a class of its own.

A change was found for 172 of the 197 hand-written entries. 13 entries
about the app without one have a row of their own ("Change not found");
the other 12 are tooling and documentation.

## Results

Words per entry, hand-written:

| Class                     | Entries | Median | Middle half | 90 % | Max | Title only |
|---------------------------|---------|--------|-------------|------|-----|------------|
| Small fix                 | 66      | 12     | 8-26        | 44   | 182 | 71 %       |
| Larger fix                | 2       | 22     | (6 and 38)  |      | 38  | 1 of 2     |
| Small feature             | 59      | 13     | 9-25        | 43   | 235 | 64 %       |
| Larger feature            | 19      | 22     | 12-30       | 39   | 53  | 42 %       |
| Major                     | 14      | 22.5   | 8-54        | 115  | 136 | 43 %       |
| Tooling and documentation | 24      | 12.5   | 6-20        | 49   | 75  | 67 %       |
| Change not found          | 13      | 10     | 7-14        | 19   | 86  | 85 %       |
| All                       | 197     | 13     | 8-26        | 46   | 235 | 64 %       |

Words per entry, AI:

| Class          | Entries | Median | Middle half | Max | Title only |
|----------------|---------|--------|-------------|-----|------------|
| Small fix      | 13      | 45     | 26-55       | 72  | 0          |
| Larger fix     | 4       | 59.5   | 48-77       | 110 | 0          |
| Small feature  | 2       | 78     | (67 and 89) | 89  | 0          |
| Larger feature | 7       | 41     | 32-84       | 101 | 0          |
| Major          | 3       | 74     | 62-96       | 118 | 0          |
| Tooling        | 1       | 22     |             | 22  | 0          |
| All            | 30      | 50     | 30-72       | 118 | 0          |

The shape of the entries:

|                                     | Hand-written | AI  |
|-------------------------------------|--------------|-----|
| Characters, median                  | 78           | 296 |
| Characters, max                     | 1314         | 709 |
| Points, median                      | 0            | 2   |
| Points, max                         | 14           | 15  |
| All lines, title and links included, median | 2     | 4   |
| Points nested further               | 4 %          | 3 % |
| Link to the pull request            | 55 %         | 73 % |
| Link to an issue                    | 4 %          | 0   |
| Other links                         | 10 %         | 10 % |
| Thanks to a contributor             | 38 %         | 3 % |

Instructions for the user (found by phrases such as "you can" or "if you
prefer", then read): about 11 of 197 hand-written and at least 7 of 30
AI entries. Entries that phrase it differently are missed.

Others: Daniel de Haas's 51 entries of 2018 have a median of 13 words
(middle half 8-25, max 58) and 71 % are a title only, close to the
maintainer's. The four entries by other people since 2019 have 10, 12,
21 and 50 words.

The eight entries of 2026-12-21 on the open branch
`feat/archive-subtree` have a median of 56.5 words. The longest has 166;
only two of the 197 hand-written entries are longer.

### What an entry says

The typical entry is one line of about 9 words that names the ability or
the thing that works again, then the pull request and thanks. If there
is a point, it gives the old behaviour, a consequence, or where to find
the feature. Entries leave out steps, edge cases, what happens on
errors, and how the change is built.

The size of a change hardly predicts the length: the rank correlation of
words and lines of code is 0.18 (160 entries). The long entries are
long because the maintainer explained a decision: a removed back-end,
changed defaults, a workaround for iOS. In 2020 the entries were a bit
longer (median 18) than in 2019, 2022 and 2023 (about 10).

### Examples

Without the links to pull requests and the thanks:

- Small fix, 2 lines of code: "When opening an Org file, show it from
  the top"
- Small fix, 20 lines: "Undo looks like it is persisting changes, but it
  persisted old state. Hence, reloading the file was bringing back the
  version of the file before undoing."
- Small fix, 6 lines: "Don't replace all leading =*= in the description"
  / "Only when followed by a space, it would become a headline. Otherwise
  it's markup for bold text."
- Small feature, 25 lines: "Filtering by description"
- Small feature, 12 lines: "Setting to respect OS light/dark-mode
  preferences" / "organice already queried the OS for light/dark-mode
  preference. But changing the setting in organice would override the OS
  preference."
- Larger feature, 167 lines: "Create new file from file browser"
- Larger feature, 1114 lines: "Implements list manipulation functions"
- Larger feature, 223 lines: "Add 'dark mode' next to 'light mode' as a
  setting." / "Both themes are based on the popular Solarized color
  palette."
- Major, 602 lines: "*EPIC* Add GitLab as a sync back-end"
- Major, 4895 lines together with offline support: "*EPIC*: Multiple file
  support" / "Agenda, Search, Task List, Refile and Capture Templates have
  the ability to work on multiple files." / "You can adjust the behavior
  for these on a file per file basis by creating "file settings" in the
  settings menu."

## The rule

A new section "Changelog entries" at the end of `AGENTS.md`:

- Fix, or feature of up to 100 changed lines: 25 words, 1 point.
- Larger feature, or a change users have to react to: 40 words, 2 points.
- New sync back-end, view or app: 60 words, 3 points.

The section also says how to count, that the title alone is the normal
case, and what belongs in `sample.org`, `README.org` and the pull request
instead. Its two examples are entries of the maintainer, set in today's
format with `***` titles.

Why these limits:

- For small changes, 25 words is the upper end of the middle half and
  twice the median. For larger features, 40 words is where 90 % of the
  entries end. For major ones, 60 is just above the middle half.
- Both limits together hold for 123 of the 160 classified hand-written
  entries (77 %): 50 of 68 fixes, 45 of 59 small features, 17 of 19
  larger features, 11 of 14 major ones. They hold for 7 of 29 AI entries.
- The rule is therefore a bit stricter than the maintainer was. That is
  intended: his longer entries are exceptions that he chose, and an
  agent would use a higher limit as its target.
- Fixes get one limit for all sizes, because there are only two larger
  hand-written ones.
- "A change users have to react to" gets more room, because some long
  hand-written entries about few lines of code are of this kind, such as
  the changed default settings of 2020-11-01 (99 words, 12 lines). This
  is a judgement, not a measured class.

## What the data does not support

- The limits for fixes and small features are well covered. Those for
  larger features (19 entries) and major ones (14, with a wide spread)
  are a judgement.
- "Major" is chosen by hand and partly follows the maintainer's own
  marking, so it does not test independently whether bigger changes get
  longer entries.
- Which entries an AI wrote is inferred. Only the commit of one entry
  says so. How much the maintainer edited is unknown.
- The AI entries are few and stem from different kinds of changes. Three
  pull requests have 2 to 4 AI entries each, and some hand-written
  entries share theirs too; each entry then counts the whole pull
  request, which makes its change look too large.
- Changes matched by hand from commits can miss a commit.
- The numbers say how long the entries were, not whether users found
  them helpful.

## Files to change

- `AGENTS.md`: the new section at the end. The existing text stays, as an
  open pull request rewrites "Documenting a new feature".

No changelog entry: the change is not visible to users.

## Verification

- The examples in the rule are within the limits (10 and 20 words).
- `git diff` shows only added lines at the end of `AGENTS.md`.
