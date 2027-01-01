/** An error as one short line for the interface. */
export function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Unknown training runtime error";
  return message.replace(/\s+/g, " ").slice(0, 240);
}
