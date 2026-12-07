import type { ProjectChatMessage } from "./protocol";

export type ChatPart = ProjectChatMessage["parts"][number];
export type ActivityMarker = Extract<ChatPart, { type: "data-activity" }>;

const isStep = (part: ChatPart) =>
  (part.type.startsWith("tool-") && part.type !== "tool-requestUserInput") ||
  part.type === "dynamic-tool" ||
  part.type === "data-shell" ||
  part.type === "data-file-changes" ||
  part.type === "data-asset-progress" ||
  part.type === "data-context-compaction";

/**
 * Which parts of a reply belong in its runs' activity rather than the conversation: thinking, tool
 * steps, and the progress notes the agent writes before a later step of the same run. The text
 * after a run's last step is its reply.
 */
export function activityDetails(parts: readonly ChatPart[]) {
  const details = new Set<number>();
  let stepAhead = false;
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index]!;
    if (part.type === "data-activity") stepAhead = false;
    else if (isStep(part)) {
      details.add(index);
      stepAhead = true;
    } else if (part.type === "reasoning" || (part.type === "text" && stepAhead))
      details.add(index);
  }
  return details;
}

const isEmptyReasoning = (part: ChatPart) =>
  part.type === "reasoning" && part.state !== "streaming" && !part.text.trim();

export function visibleActivityParts<T extends ChatPart>(parts: readonly T[]) {
  return parts.filter((part) => !isEmptyReasoning(part));
}

/** A reply as the chat shows it: the conversation without its activity. */
export function withoutActivityDetails<T extends ChatPart>(parts: T[]) {
  const details = activityDetails(parts);
  return parts.flatMap((part, index) => {
    if (details.has(index)) return [];
    if (part.type === "data-activity" && part.data.finishedAt !== null) {
      return [
        {
          ...part,
          data: {
            ...part.data,
            hasDetails: getActivityDetails(parts, part.data.runId).length > 0,
          },
        } as T,
      ];
    }
    return [part];
  });
}

export function getActivityDetails(parts: ChatPart[], runId: string) {
  const start = parts.findIndex(
    (part) => part.type === "data-activity" && part.data.runId === runId,
  );
  if (start < 0) return [];
  const next = parts.findIndex(
    (part, index) => index > start && part.type === "data-activity",
  );
  const run = parts.slice(start + 1, next < 0 ? undefined : next);
  const details = activityDetails(run);
  return visibleActivityParts(run.filter((_, index) => details.has(index)));
}
export function getRunParts(parts: ChatPart[], runId: string) {
  const start = parts.findIndex(part => part.type === "data-activity" && part.data.runId === runId);
  if (start < 0) return [];
  const next = parts.findIndex((part, index) => index > start && part.type === "data-activity");
  return parts.slice(start + 1, next < 0 ? undefined : next);
}


export { isStep as isActivityDetail };
