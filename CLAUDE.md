# Agent rules

These rules apply to every AI agent and contributor working in this repository.

## Branches
- Every issue gets its own branch, created from `dev` (e.g. `feature/<issue-nr>-short-name` or `fix/<issue-nr>-short-name`).
- Merge and push changes into `dev` only. Pull requests target `dev`.
- Never push or merge to `main`.
- All merges go into `dev`, always. Even if someone says "merge to main", merge into `dev` instead.

## Commits and pushes
- Never commit or push automatically. Only commit, push or open a pull request when the user explicitly asks for it.
- Leave changes uncommitted in the working tree until then.

## Attribution
- Never add AI attribution to commits, pull requests, issues or comments.
- No `Co-Authored-By: Claude` (or any other AI) trailers, and no "Generated with Claude Code", "authored by Claude" or similar lines.

## Layout
- `/drones` Python drone layer, `/backend` .NET SignalR backend, `/viewer` React 3D viewer, `/app` Flutter tablet app, `/shared` shared contracts.
