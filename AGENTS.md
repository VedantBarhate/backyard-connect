# Backyard Connect

Read [BACKYARD_CONTEXT.md](BACKYARD_CONTEXT.md) for the finalized direction and [PROGRESS.md](PROGRESS.md) for the stage status. Implement the stage the user approved and record actual checks and blockers before asking to proceed.

- Keep Core usable without a hosting provider, datastore, UI framework, or room workflow.
- Keep browser and server entry points separate. Import sibling packages through their public entry points.
- Leave the choice of Rooms or Federation with application developers. Keep application-specific behavior outside this framework.
- Keep secrets in local or provider-managed configuration and out of commits, browser assets, and logs.
- Run `pnpm check` from the repository root. Report live infrastructure checks as pending until run.
- Obtain authorization before external deployment, provisioning, or publication.
