export type ImageCandidate = {
  assetId: string;
  name: string;
  url: string;
  localPath?: string;
};

const UUID_LIKE = /[0-9a-f]{8}(?:-[0-9a-f]{2,12}){1,4}|[0-9a-f]{12,}/i;

function lastSegmentStem(ref: string) {
  const segment = ref.split(/[?#]/)[0]!.split("/").filter(Boolean).at(-1) ?? "";
  return segment.replace(/\.[a-z0-9]{2,5}$/i, "");
}

function editDistance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = row[j]!;
      row[j] = Math.min(
        row[j]! + 1,
        row[j - 1]! + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return row[b.length]!;
}

function commonPrefix(a: string, b: string) {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length])
    length += 1;
  return length;
}

const nameStem = (name: string) =>
  name.replace(/\.[a-z0-9]{2,5}$/i, "").toLowerCase();

/** The project image a mistyped reference most likely meant: by shared id prefix, else by file name. */
export function nearestImage(ref: string, index: readonly ImageCandidate[]) {
  const stem = lastSegmentStem(ref).toLowerCase();
  if (!stem || index.length === 0) return null;
  if (UUID_LIKE.test(stem)) {
    const ranked = index
      .map((candidate) => ({
        candidate,
        prefix: commonPrefix(stem, candidate.assetId.toLowerCase()),
      }))
      .filter(({ prefix }) => prefix >= 8)
      .sort(
        (a, b) =>
          b.prefix - a.prefix ||
          editDistance(stem, a.candidate.assetId.toLowerCase()) -
            editDistance(stem, b.candidate.assetId.toLowerCase()),
      );
    if (ranked[0]) return ranked[0].candidate;
    const close = index
      .map((candidate) => ({
        candidate,
        distance: editDistance(stem, candidate.assetId.toLowerCase()),
      }))
      .filter(({ distance }) => distance <= 10)
      .sort((a, b) => a.distance - b.distance);
    return close[0]?.candidate ?? null;
  }
  const exact = index.find((candidate) => nameStem(candidate.name) === stem);
  if (exact) return exact;
  const near = index
    .map((candidate) => ({
      candidate,
      distance: editDistance(stem, nameStem(candidate.name)),
    }))
    .filter(({ distance }) => distance <= 3)
    .sort((a, b) => a.distance - b.distance);
  return near[0]?.candidate ?? null;
}

/** The note an agent reads when a written path or URL is not an image the site can load. */
export function imageReferenceNote(
  problems: readonly { ref: string; file: string }[],
  index: readonly ImageCandidate[],
) {
  const installed = index.filter((candidate) => candidate.localPath);
  const known = (ref: string) =>
    index.find((candidate) => ref.includes(candidate.assetId));
  const unknownSuggestion = (ref: string) => {
    const match = nearestImage(ref, index);
    if (match?.localPath)
      return `The closest is ${match.name} at \`${match.localPath}\`.`;
    return `Installed images: ${installed
      .slice(0, 12)
      .map((candidate) => `${candidate.name} \`${candidate.localPath}\``)
      .join("; ")}`;
  };
  const lines = problems.slice(0, 8).map(({ ref, file }) => {
    if (ref.startsWith("/api/assets/")) {
      const found = known(ref) ?? nearestImage(ref, index);
      const match =
        found && !found.localPath
          ? (installed.find((candidate) => candidate.name === found.name) ??
            found)
          : found;
      const suggestion = match?.localPath
        ? `Use ${match.name} at \`${match.localPath}\`.`
        : match
          ? `To show ${match.name} on the site, install it with generateAsset by cropping it from this reference_url.`
          : unknownSuggestion(ref);
      return `• \`${ref}\` in ${file} is a Bloom reference URL; the site cannot load it. ${suggestion}`;
    }
    return `• \`${ref}\` in ${file} is not an image in this project, so it will not load. ${unknownSuggestion(ref)}`;
  });
  return [...lines, "Correct these paths in your next applyChanges call."].join(
    "\n",
  );
}
