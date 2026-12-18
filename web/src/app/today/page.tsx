import { redirect } from "next/navigation";

// The old /today address (bookmarks, the daily email's link with ?from=email): it is the job library now (DEC-017).
// `from` goes along, so the library still knows the user came from the email.
export default async function Today({ searchParams }: PageProps<"/today">) {
  const from = (await searchParams).from;
  redirect(from === "email" ? "/library?from=email" : "/library");
}
