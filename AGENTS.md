<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Checking changes to the build agent

- `pnpm exec tsc --noEmit`, `pnpm lint` and `pnpm test` cover types, lint and the unit tests.
- `pnpm bench:list` lists the 12 Contra cases. `pnpm examples:list` lists the short prompts in `examples/`.
- To run a custom build in isolation, use `node benchmark/bench.mjs --prompt="..." --slug=<name> --email=<fresh>@bloom.local --out=<dir>`. It creates projects under that account in the main database. Delete them afterwards.
- To watch a benchmark build live in an existing account: `node benchmark/bench.mjs --origin=http://localhost:3000 --container=bloom-runtime --as-user=<email> --suite=contra --only=<n> --out=<dir>`.
- Read a run: `node benchmark/timeline.mjs [projectId]` summarises the newest trace in `logs/<projectId>/` (newest project folder when no argument): per-step model and tool time, tokens, tool calls and phase timings.
- A generated project's preview only loads its scripts from `http://bloom-preview.localhost:<port>`; Next.js blocks other dev origins, so `127.0.0.1:<port>` renders without hydrating.

# Conventions

- API routes wrap their handler in `route()` from `lib/http.server.ts`, authenticate with `requireUserId` or `requireProject` (`lib/projects/access.server.ts`), parse input with `parseJson`/`parseSearchParams`, and throw `HttpError` for expected failures. Session checks happen in the handler; there is no proxy.
- Agent code (prompts, tools, design direction and theme generation, context management) lives in `ai/`. Prompt files under `ai/prompts/` are product behaviour: change their wording only on purpose.
- The backend talks to Muse Ember 1.1 (`muse-ember-1.1`) through the OpenAI client only (`ai/config.ts`); the AI SDK is used by the chat UI alone. `ai/loop.ts` streams each step, writes the chat's chunks (`ai/ui-stream.ts`) and runs tools as their calls arrive. The conversation is kept as `ai/model/messages.ts` model messages: a reply's `modelParts` are exactly what the model sent and received, and a user message's `modelParts` hold the turn context it was sent with, so later turns replay the same prefix and stay cached. Keep the instructions static; per-turn facts go in that turn context.
- Long runs first clear old tool output (`ai/context/prune.ts`) and then compact with one summary call (`ai/context/compact.ts`); budgets are in `ai/context/budget.ts`.
- Add new Prisma migrations with `pnpm exec prisma migrate dev --name <change>`.
- Billing is simulated (`lib/billing.server.ts`). Each committed generation is charged one credit through its chat run; a benchmark account starts with 5 credits, and `POST /api/billing/credits` tops it up.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
