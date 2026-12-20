import { jsonRequest, readJsonResponse } from "@/lib/http";
import type { PreferencesPatch, UserPreferences } from "@/lib/preferences";

/** Send patches in order and keep later edits visible when a save succeeds or fails. */
export function preferenceUpdater(
  initial: UserPreferences,
  display: (preferences: UserPreferences) => void,
) {
  let saved = initial;
  let tail: Promise<UserPreferences | void> = Promise.resolve();
  const pending: PreferencesPatch[] = [];
  const render = () => display(Object.assign({}, saved, ...pending));

  return (patch: PreferencesPatch) => {
    pending.push(patch);
    render();
    const request = tail.then(async () => {
      try {
        saved = await readJsonResponse<UserPreferences>(
          await fetch("/api/preferences", jsonRequest("PATCH", patch)),
          "Couldn’t save preferences",
        );
        return saved;
      } finally {
        pending.shift();
        render();
      }
    });
    tail = request.catch(() => {});
    return request;
  };
}
