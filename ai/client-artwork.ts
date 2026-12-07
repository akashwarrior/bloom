type PlacedArtwork = { name: string; localPath: string };

type SourceFile = { path: string; content: string };

/** Whether a file is source the site is built from (not Bloom's own state). */
export function isSiteSource(path: string) {
  return (
    /\.(?:[cm]?[jt]sx?|css|mdx|json)$/i.test(path) &&
    !path.startsWith(".bloom/")
  );
}

/** The client originals installed in the project that no source file shows. */
export function unusedClientArtwork(
  placed: readonly PlacedArtwork[],
  files: readonly SourceFile[],
) {
  return placed.filter(
    ({ localPath }) =>
      !files.some(
        (file) => isSiteSource(file.path) && file.content.includes(localPath),
      ),
  );
}
