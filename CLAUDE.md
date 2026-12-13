# Working on Ubuntu

## Tickets

Every piece of work has a ticket in the Notion roadmap **Ubuntu › Roadmap**
(https://app.notion.com/p/435053eb56038168b320ef8941c56336). IDs look like `UBU-12`.

- Before starting, find the matching ticket or create one. Title: `[Area] Outcome`
  (areas: Agent, App, Backend, Tooling, Docs). Body: Context, Goal, Scope,
  Acceptance criteria, Links. Set Status and Priority.
- Branch: `claude/ubu-<n>-<short-slug>`. Commit subject: `UBU-<n>: <summary>`.
  PR title: `[UBU-<n>] <summary>`. One ticket per PR.
- Put the PR link in the ticket's Links section and move it to In review;
  Done once merged.
- Spotted something out of scope? Create a new ticket instead of widening the PR.

## Language

- English for everything written in the repo and around it: code, identifiers,
  comments, docs, log messages, commit messages, PRs and Notion tickets.
- Exceptions, until UBU-7 decides otherwise: text the family sees stays French
  (app UI, alerts, push notifications, assistant prompts and replies), and
  values stored in the database (`'couloir'`, `'en_bas'`, `'greg'`…) keep their
  current spelling.

## Attribution

- No `Co-Authored-By`, `Claude-Session` or other Claude trailer in commits.
- No "Generated with Claude Code" line or session link in PR descriptions.

## Checks before a PR

- Agent: `cd agent && python -m pytest tests -q`
- App: `cd app && npx tsc --noEmit && npx jest`
- The app follows Expo SDK 57 docs: see `app/AGENTS.md`.
