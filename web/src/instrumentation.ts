// Runs once when the server starts: the token and address `node oj.mjs` needs (lib/agent-token.ts).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { agentToken, noteUrl } = await import("./lib/agent-token");
  agentToken();
  noteUrl(process.env.PORT);
}
