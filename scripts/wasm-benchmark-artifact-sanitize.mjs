import { homedir, tmpdir } from "node:os";

function replaceLiteral(value, search, replacement) {
  return search ? value.split(search).join(replacement) : value;
}

/** Removes machine-local paths before benchmark failures become durable artifacts. */
export function sanitizeArtifactText(value, repositoryRoot) {
  let sanitized = String(value);
  sanitized = replaceLiteral(sanitized, repositoryRoot, "<repo>");
  sanitized = replaceLiteral(sanitized, homedir(), "<home>");
  sanitized = replaceLiteral(sanitized, tmpdir(), "<tmp>");
  return sanitized;
}

export function sanitizedErrorDetails(error, repositoryRoot) {
  return {
    name: error instanceof Error ? error.name : "Error",
    message: sanitizeArtifactText(error instanceof Error ? error.message : String(error), repositoryRoot),
    stack: error instanceof Error && error.stack
      ? sanitizeArtifactText(error.stack, repositoryRoot)
      : null,
  };
}

/** Records reproducibility state without persisting potentially sensitive filenames. */
export function gitDirtyMetadata(statusText) {
  const statusEntryCount = statusText ? statusText.split("\n").filter(Boolean).length : 0;
  return {
    dirty: statusEntryCount > 0,
    statusEntryCount,
  };
}
