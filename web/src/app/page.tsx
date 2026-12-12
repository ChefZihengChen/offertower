import { redirect } from "next/navigation";

// The front door: this app has one local user and no sign-in, so it goes straight to today's jobs. Before a profile
// exists that page shows the sample jobs and the way to set up a profile.
export default function Home() {
  redirect("/today");
}
