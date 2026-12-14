/** The test tools (/dev/tools) exist only when the person running the app asks for them: OJ_DEV_TOOLS=1. */
export const devToolsOn = (env: Record<string, string | undefined> = process.env) => env.OJ_DEV_TOOLS === "1";
