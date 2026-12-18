"use client";
import { useSyncExternalStore } from "react";
import { tFor, type Locale } from "@/lib/i18n";

// How to add the browser extension (it is the extension/ folder of this project, loaded unpacked; extension/README.md).
// Shown only on desktop widths (the extension is for desktop Chrome) and only while the extension is not on this page: it
// marks the page with data-jh-ext (extension/site.js), possibly a moment after the page has loaded.

/** Is the extension on this page? Follows the mark when it arrives late. False while rendering on the server. */
export function useExtensionPresent() {
  return useSyncExternalStore(watch, () => !!document.documentElement.dataset.jhExt, () => false);
}
/** The extension's version (it says whether a batch can be opened), or null when it is not on this page. */
export function useExtensionVersion() {
  return useSyncExternalStore(watch, () => document.documentElement.dataset.jhExt || null, () => null);
}
function watch(changed: () => void) {
  const o = new MutationObserver(changed);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-jh-ext"] });
  return () => o.disconnect();
}
const noop = () => () => {};

export function ExtensionNote({ locale, className = "" }: { locale: Locale; className?: string }) {
  const t = tFor(locale);
  const present = useExtensionPresent();
  // nothing on the server and on the first client render: the note must not flash for someone who has the extension
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  if (present || !mounted) return null;
  return (
    <details className={`hidden rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 lg:block ${className}`}>
      <summary className="cursor-pointer">
        {t("用电脑上的 Chrome 投递更快：按 extension/README.md 装浏览器插件（1 分钟）。它替你把申请表填好，最后的「提交」由你自己点。",
           "Faster on desktop Chrome: add the browser extension as extension/README.md says (1 minute). It fills the form for you; you click Submit.")}
      </summary>
      <ol className="mt-2 list-decimal space-y-0.5 pl-5">
        <li>{t("Chrome 地址栏打开 chrome://extensions", "In Chrome, open chrome://extensions")}</li>
        <li>{t("打开右上角的「开发者模式」", "Turn on Developer mode (top right)")}</li>
        <li>{t("点「加载已解压的扩展程序」，选这个项目里的 extension 文件夹", "Click Load unpacked and pick the extension folder of this project")}</li>
        <li>{t("回到这一页刷新", "Come back and refresh this page")}</li>
      </ol>
    </details>
  );
}
