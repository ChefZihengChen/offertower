import { redirect } from "next/navigation";
import { libraryQs, readLibraryQuery } from "@/lib/library-core";

// The old /search address: the job library has the same search and filters now (DEC-017). The conditions and the page
// number go along. One difference in meaning: on the old search page an empty place, sponsorship or direction meant "any",
// while in the library an empty one means "the profile's". So the ones the old address leaves empty (or out) go along as
// "any", and an old bookmark shows what it showed. An empty `level` is passed on as it is: it meant the starter levels (intern
// and entry) on the old page, and in the library it means the starter-level rules of the profile, which is the same thing.
export default async function Search({ searchParams }: PageProps<"/search">) {
  const raw = await searchParams;
  const query = readLibraryQuery(raw);
  const given = (k: string) => { const v = raw[k]; return (Array.isArray(v) ? v[0] : v)?.trim() ?? ""; };
  const filters = { ...query.filters };
  for (const k of ["place", "sponsor", "fn"] as const) if (!given(k)) filters[k] = "any";
  const qs = libraryQs({ ...query, filters, snap: "" });
  redirect(qs ? `/library?${qs}` : "/library");
}
