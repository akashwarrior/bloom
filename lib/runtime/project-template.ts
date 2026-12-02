/** Pre-configured Next.js + Tailwind + ui-sdk starter repository. */
export const PROJECT_TEMPLATE_REPO =
  process.env.BLOOM_TEMPLATE_REPO ??
  "https://github.com/akashwarrior/starter-template.git";

/** The bundled starter is pinned so each machine builds the same cached image. */
export const PROJECT_TEMPLATE_REF =
  process.env.BLOOM_TEMPLATE_REF ??
  (process.env.BLOOM_TEMPLATE_REPO
    ? "main"
    : "c012451e17892150224cb98ede9891e48553cce9");

/** Changes here trigger a one-time rebuild of the cached Docker base image. */
export const PROJECT_TEMPLATE_SIGNATURE = JSON.stringify({
  repo: PROJECT_TEMPLATE_REPO,
  ref: PROJECT_TEMPLATE_REF,
});
