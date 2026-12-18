"use client";
import { useSyncExternalStore } from "react";
import { tFor, type Locale } from "@/lib/i18n";

// The browser extension (the extension/ folder of this project, loaded unpacked; extension/README.md): whether it is on this
// page, and how to add it. It marks the page with data-jh-ext (extension/site.js), possibly a moment after the page has loaded.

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

/** How to add it, said only when the user pressed "自动申请" without it (AutoApply.tsx). */
export function InstallSteps({ locale, className = "" }: { locale: Locale; className?: string }) {
  const t = tFor(locale);
  return (
    <ol data-install-steps className={`list-decimal space-y-0.5 pl-5 ${className}`}>
      <li>{t("Chrome 地址栏打开 chrome://extensions", "In Chrome, open chrome://extensions")}</li>
      <li>{t("打开右上角的「开发者模式」", "Turn on Developer mode (top right)")}</li>
      <li>{t("点「加载已解压的扩展程序」，选这个项目里的 extension 文件夹", "Click Load unpacked and pick the extension folder of this project")}</li>
      <li>{t("回到这一页刷新", "Come back and refresh this page")}</li>
    </ol>
  );
}
