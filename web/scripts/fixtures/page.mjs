// What a test needs to act as the user on this app's own page. Some things only the user does, on the page (lib/guard pageOnly:
// starting the AI for a job, "still right", a change of the facts, the saved list): the request must carry the cookie that only a page
// the browser opens is handed (lib/guard/page-cookie.ts). A test "opens" a page once, as a browser's address bar would, and keeps it.
import http from "node:http";

const NAV = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none", accept: "text/html" };

/** The cookie of the app at `base`, as "oj_page=...". (A raw request: fetch drops the Sec- headers a browser sets.) */
export function pageCookie(base) {
  return new Promise((ok, no) => http.get(`${base}/privacy`, { headers: { connection: "close", ...NAV } }, (res) => {
    res.resume();
    res.on("end", () => {
      const c = (res.headers["set-cookie"] ?? []).find((x) => x.startsWith("oj_page="));
      if (c) ok(c.split(";")[0]); else no(new Error(`no page cookie from ${base} (status ${res.statusCode})`));
    });
  }).on("error", no));
}

/** The headers of a request the page itself makes: same origin, and the page's cookie (with any other cookie the test sends). */
export async function pageHeaders(base, more = {}) {
  const cookie = await pageCookie(base);
  return { origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json", ...more, cookie: more.cookie ? `${cookie}; ${more.cookie}` : cookie };
}
