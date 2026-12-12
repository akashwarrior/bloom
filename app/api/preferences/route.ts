import { parseJson, requireUserId, route } from "@/lib/http.server";
import { preferencesPatchSchema } from "@/lib/preferences";
import { getPreferences, updatePreferences } from "@/lib/preferences.server";

export const GET = route(async (request) =>
  Response.json(await getPreferences(await requireUserId(request))),
);

export const PATCH = route(async (request) => {
  const userId = await requireUserId(request);
  const patch = await parseJson(
    request,
    preferencesPatchSchema,
    "Invalid preferences",
  );
  return Response.json(await updatePreferences(userId, patch));
});
