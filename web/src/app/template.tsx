// What is stopped, and the way to resume it, used to sit here above every page's content. It is in the header now
// (app/layout.tsx: the stop button and the red bar inside <header>, the yellow lines right under it), so this file only
// passes the page through. It can be deleted.
export default function Template({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
