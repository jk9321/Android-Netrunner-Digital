# AI process rules (router)

The AI process rules are split by job so each thread reads only what it needs. Every `RULE-*` id keeps its name; find one with `grep -rn RULE-<ID> CLAUDE.md docs/`.

- `docs/ai/core.md`: goal and how the AI changes (writing, speccing or reviewing `src/ai` code).
- `docs/ai/batches.md`: batches and measurement (`ai-batch`, `ai-script`, `ai-learn` runs, batch bars).
- `docs/ai/review.md`: review cutoff and adversarial review (reviewers, red teams, exploit hunts).
- `docs/ai/coordinating.md`: coordinators (models, threads, shared docs, playtests).
