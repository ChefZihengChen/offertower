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
          {/* the app runs on the user's own computer: no "we", and the way out is restarting it */}
          <p style={p}>你保存的资料都还在。先点「再试一次」；还不行的话，回到你运行 npm run dev 的那个终端窗口，按 Ctrl+C 停掉，再运行一次 npm run dev。如果网页是你的 AI 帮你启动的，跟它说「帮我重启网页」。</p>
          <h1 lang="en" style={{ fontSize: 20, margin: "28px 0 0" }}>The site cannot be shown right now</h1>
          <p lang="en" style={p}>Everything you saved is safe. Press &ldquo;Try again&rdquo; first. If that does not help, go to the terminal window where you ran npm run dev, press Ctrl+C and run npm run dev again. If your AI started the app for you, ask it to restart the app.</p>
          {/* the colours of the design spec written out (blue-700, slate-300, slate-800, slate-500): no style sheet here */}
          <div style={{ marginTop: 28, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <button
              type="button" onClick={() => retry()}
              style={{ background: "#1447e6", color: "#fff", border: 0, borderRadius: 6, minHeight: 40, padding: "8px 16px", fontSize: 15, cursor: "pointer" }}>
              再试一次 / Try again
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ display: "inline-flex", alignItems: "center", minHeight: 40, padding: "8px 16px", border: "1px solid #cad5e2", borderRadius: 6, background: "#fff", color: "#1d293d", textDecoration: "none", fontSize: 15, boxSizing: "border-box" }}>回到首页 / Go to the home page</a>
          </div>
          {error.digest && <p style={{ marginTop: 32, fontSize: 12, color: "#62748e" }}>编号 / Reference: {error.digest}</p>}
        </div>
      </body>
    </html>
  );
}
