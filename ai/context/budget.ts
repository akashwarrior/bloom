/**
 * Token budgets for what goes into a model call. Muse Ember's window is about 1M tokens; compaction
 * starts far before it. Every step resends the whole context, so a smaller one is fewer tokens on
 * every step (even cached ones), and models work worse deep into long contexts.
 */
export const CONTEXT_BUDGET = {
  /** Stage 1: clear old tool output from here on. */
  pruneAt: 160_000,
  /** Stage 1 keeps this much of the newest tool output untouched. */
  keepToolOutputTokens: 30_000,
  /** Stage 1 only runs when it frees at least this much, so the cached prefix breaks rarely. */
  minPruneGain: 20_000,
  /** Stage 2: compact from here on. */
  compactAt: 400_000,
  /** Stage 2 keeps the newest part of the conversation verbatim. */
  keepRecentTokens: 25_000,
  /** Stage 2 keeps the user's own messages verbatim, newest first, up to this much. */
  userMessageTokens: 20_000,
  /** Stage 2 keeps at most this many of the user's attachments. */
  attachments: 10,
} as const;
