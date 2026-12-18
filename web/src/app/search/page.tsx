import { redirect } from "next/navigation";
import { libraryQs, readLibraryQuery } from "@/lib/library-core";

// The old /search address: the job library has the same search and filters now (DEC-017). The conditions and the page
// number go along as they were (the library reads the same names; an empty `level` there is "my level", as it was here).
export default async function Search({ searchParams }: PageProps<"/search">) {
  const qs = libraryQs({ ...readLibraryQuery(await searchParams), snap: "" });
  redirect(qs ? `/library?${qs}` : "/library");
}
