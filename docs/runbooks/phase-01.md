# Phase 1 Runbook - Product Design and Architecture

## Objective

Agree on what is being built and how, before any code exists. Put the design under version control so every later change is a reviewable diff.

## What this phase produced

```
neon-arena/
├── README.md
├── .env.example  .gitignore  .gitattributes  .editorconfig  .nvmrc
├── docs/
│   ├── 01-product-design.md
│   ├── 02-architecture.md
│   ├── 03-data-model.md
│   ├── 04-api-contract.md
│   ├── 05-realtime-protocol.md
│   ├── 06-aws-infrastructure-design.md
│   ├── 07-roadmap.md
│   ├── adr/0001 ... 0008
│   └── runbooks/phase-01.md
└── apps/ services/ packages/ db/ docker/ infra/ ci/ monitoring/ scripts/
    (empty apart from a README in each saying what goes there and when)
```

There is no application code in Phase 1 by design.

## Step 1 - Check your tools

Open PowerShell and run each line. You need these for later phases; finding out now is cheaper than finding out mid-phase.

```powershell
git --version
node --version
npm --version
docker --version
docker compose version
terraform -version
aws --version
```

| Tool | Needed from | What you want to see |
|------|-------------|----------------------|
| Git | Now | Any recent 2.x |
| Node.js | Phase 2 | Major version matching `.nvmrc` (24) |
| npm | Phase 2 | Ships with Node |
| Docker Desktop | Phase 6 | Engine running, Compose v2 (`docker compose`, with a space) |
| Terraform | Phase 7 | A version with S3 native state locking; the exact minimum is pinned in Phase 7 |
| AWS CLI | Phase 7 | Version 2.x |

If a command is "not recognized", that tool is not installed or not on PATH. Only Git is required to finish this phase.

## Step 2 - Put the repository under version control

```powershell
cd "$HOME\Desktop\neon-arena"
git init -b main
git add .
git status
```

Expected: `git status` lists the docs, the dot-files and the README files as "new file". It must not list any `.env` file (only `.env.example`).

```powershell
git commit -m "docs: phase 1 - product design, architecture, roadmap"
git log --oneline
```

Expected: one commit on `main`.

## Step 3 - Push to GitHub

Create an empty repository named `neon-arena` on GitHub (no README, no .gitignore, no license - the repository must be empty), then:

```powershell
git remote add origin https://github.com/<your-username>/neon-arena.git
git push -u origin main
```

Expected: the push reports `main -> main` and "branch 'main' set up to track 'origin/main'".

## Step 4 - Verify

| Check | How | Pass when |
|-------|-----|-----------|
| Files are on GitHub | Open the repository page | README renders with the phase table |
| Diagrams render | Open `docs/02-architecture.md` on GitHub | Four diagrams display as graphics, not code |
| Line endings are LF | `git ls-files --eol .gitattributes README.md` | Each line starts with `i/lf` |
| No secrets tracked | `git ls-files \| Select-String "\.env"` | Only `.env.example` |
| Working tree is clean | `git status` | "nothing to commit, working tree clean" |

## Step 5 - Review the design

Read the docs in the order given in the README. While reading, decide on these, because they get expensive to change later:

1. Game rules in `01-product-design.md` section 2: match length, player count, respawn. Change now if you want a different game.
2. AWS region (`ap-south-1`) and CIDR ranges in `06`.
3. Whether you have, or want, a custom domain. It changes how HTTPS is terminated in prod (ADR 0006).
4. The eight ADRs. If you disagree with one, say so before Phase 2.

## Common errors

| Symptom | Cause | Fix |
|---------|-------|-----|
| `fatal: not a git repository` | Wrong directory | `cd "$HOME\Desktop\neon-arena"` first |
| `git init -b main` errors on `-b` | Git older than 2.28 | Update Git, or `git init` then `git branch -M main` |
| "Author identity unknown" on commit | Git user not configured | `git config --global user.name "..."` and `git config --global user.email "..."` |
| `warning: in the working copy ... CRLF will be replaced by LF` | Informational | Expected; `.gitattributes` is doing its job |
| Push rejected: "fetch first" / "non-fast-forward" | GitHub repository was created with a README | `git pull --rebase origin main`, then push again |
| Push asks for a password and fails | GitHub no longer accepts account passwords over HTTPS | Sign in through Git Credential Manager's browser prompt, or use a personal access token |
| Diagrams show as code in VS Code preview | Mermaid preview extension missing | Install "Markdown Preview Mermaid Support" |
| Desktop is synced by OneDrive and Git feels slow or files lock | Sync client contending with Git | Move the folder to a non-synced path such as `C:\dev\neon-arena`; nothing in the repository depends on its location |

## Exit checklist

- [ ] Tool versions checked; missing tools noted for installation before their phase
- [ ] Repository committed and pushed to GitHub
- [ ] Diagrams render on GitHub
- [ ] All seven design docs read
- [ ] Decisions in Step 5 confirmed or changed
- [ ] Approval given to start Phase 2
