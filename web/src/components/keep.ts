import { send } from "@/lib/labels";

export { keepalive } from "@/lib/labels";

/** send() for a press that must not be lost: the first one after the app was started may wait seconds for its answer. */
export const sendKept = <T = Record<string, unknown>>(url: string, data: unknown = {}) => send<T>(url, data, "POST", true);
