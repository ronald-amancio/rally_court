# AGENTS.md

Rally Court is a TypeScript monorepo. Read `AI_BRAIN.md` and `PROJECT_STATUS.md` before editing.

- Preserve strict TypeScript and module boundaries.
- Never commit secrets or generated dependencies.
- Use PostgreSQL transactions for financial, reservation, sales, and inventory consistency.
- Update `CHANGELOG.md`, `PROJECT_STATUS.md`, and `AI_BRAIN.md` after material changes.
- Run type checking and builds before reporting completion.
- For completed, user-authorized feature work, publish the verified commit to GitHub `main` and confirm the remote branch head. Workspace-only changes are not considered delivered.

