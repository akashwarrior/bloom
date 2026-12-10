import { isRecord, visitContextValues } from "./estimate.ts";
import type { ModelMessage } from "../model/messages.ts";

/**
 * A compacted context is stored so the next turn can start from it instead of the full history.
 * Model messages are plain JSON with attachments as asset references, so it is stored as is.
 */

export type MessageBoundary = { id: string; createdAt: Date };

function comesBefore(left: MessageBoundary, right: MessageBoundary) {
  return (
    left.createdAt < right.createdAt ||
    (left.createdAt.getTime() === right.createdAt.getTime() &&
      left.id < right.id)
  );
}

/** A checkpoint can start a run only when it ends before the message the run branches from. */
export function checkpointCanSeedGeneration(
  checkpoint: MessageBoundary,
  branchFrom?: MessageBoundary,
) {
  return branchFrom === undefined || comesBefore(checkpoint, branchFrom);
}

/** The stored assets a context refers to. */
export function assetIdsIn(messages: unknown) {
  const ids = new Set<string>();
  visitContextValues(messages, (value) => {
    if (
      isRecord(value) &&
      value.type === "file" &&
      typeof value.assetId === "string"
    )
      ids.add(value.assetId);
  });
  return [...ids];
}

/** A compacted context, ready to store. */
export function checkpointForStorage(messages: ModelMessage[]) {
  return {
    checkpointMessages: JSON.parse(JSON.stringify(messages)) as ModelMessage[],
    retainedAssetIds: assetIdsIn(messages),
  };
}
