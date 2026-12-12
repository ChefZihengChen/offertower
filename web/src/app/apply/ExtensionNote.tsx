"use client";
import { useSyncExternalStore } from "react";
import { tFor, type Locale } from "@/lib/i18n";

// Where to get the browser extension. Shown only when the address is configured (NEXT_PUBLIC_EXTENSION_URL), only
// on desktop widths (the extension is for desktop Chrome) and only while the extension is not on this page: it
// marks the page with data-jh-ext (extension/src/site.js), possibly a moment after the page has loaded.

/** Is the extension on this page? Follows the mark when it arrives late. False while rendering on the server. */
export function useExtensionPresent() {
  return useSyncExternalStore(watch, () => !!document.documentElement.dataset.jhExt, () => false);
}
function watch(changed: () => void) {
  const o = new MutationObserver(changed);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-jh-ext"] });
  return () => o.disconnect();
}
const noop = () => () => {};

export function ExtensionNote({ url, locale, className = "" }: { url: string | undefined; locale: Locale; className?: string }) {
  const t = tFor(locale);
  const present = useExtensionPresent();
  // nothing on the server and on the first client render: the note must not flash for someone who has the extension
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  if (!url || !/^https:\/\//.test(url) || present || !mounted) return null;
  return (
    <p className={`hidden rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 lg:block ${className}`}>
      {t("用电脑上的 Chrome 投递更快：", "Faster on desktop Chrome: ")}
      <a href={url} target="_blank" rel="noreferrer" className="text-blue-700 underline">{t("安装浏览器插件", "install the browser extension")}</a>
      {t("。它替你把申请表填好，最后的「提交」由你自己点。", ". It fills the form for you; you click Submit.")}
    </p>
  );
}
