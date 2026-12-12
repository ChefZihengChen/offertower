"use client";
import { useEffect } from "react";

// The last resort: shown when the site's own frame (app/layout.tsx) fails, for example when the database cannot be
// reached. It replaces the whole document, so it brings its own <html> and <body>, uses no shared style sheet and
// cannot know the user's language: both languages are shown together.
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const p = { margin: "12px 0 0", fontSize: 15, lineHeight: 1.7, color: "#334155" } as const;
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, fontFamily: "-apple-system, 'Segoe UI', 'PingFang SC', sans-serif", color: "#0f172a", background: "#fff" }}>
        <title>Open JobHunt</title>
        <div style={{ maxWidth: 560, margin: "0 auto", padding: "64px 16px" }}>
          <h1 style={{ fontSize: 20, margin: 0 }}>网站暂时打不开</h1>
          <p style={p}>是我们这边出了问题，不是你的操作造成的。你已经保存的资料都还在。请点「再试一次」；如果还是不行，请过几分钟再来。</p>
          <h1 lang="en" style={{ fontSize: 20, margin: "28px 0 0" }}>The site cannot be shown right now</h1>
          <p lang="en" style={p}>Something went wrong on our side; it was not caused by anything you did. Everything you saved is safe. Please press &quot;Try again&quot;. If that does not help, come back in a few minutes.</p>
          <div style={{ marginTop: 28, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16 }}>
            <button
              type="button" onClick={() => retry()}
              style={{ background: "#1d4ed8", color: "#fff", border: 0, borderRadius: 8, padding: "10px 16px", fontSize: 15, cursor: "pointer" }}>
              再试一次 / Try again
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ color: "#1d4ed8", fontSize: 15 }}>回到首页 / Go to the home page</a>
          </div>
          {error.digest && <p style={{ marginTop: 32, fontSize: 12, color: "#94a3b8" }}>编号 / Reference: {error.digest}</p>}
        </div>
      </body>
    </html>
  );
}
