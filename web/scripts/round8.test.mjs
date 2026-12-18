// Eighth QA round: a city in front of a state is a city of that state only when the census table says so, a section title that is not plain
// ASCII words (or has a number) closes the box, the usual wordings that were left empty by mistake are filled, and a company web address in a
// note closes a LinkedIn box. Everything here is invented. Loads src/lib/form.ts directly.
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");
const { cityKnown, canonicalCity } = await import("../src/lib/place-core.mjs");
const usCity = (c, s) => cityKnown(canonicalCity(c, s));

const known = {
  ...F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: { name: "Lin Zhou", email: "lin@example.edu", phone: "617-555-0100", location: "Boston, MA",
    linkedin: "linkedin.com/in/example", website: "lin.example.com" } }, { degree: "Master's Degree", grad: "May 2027", salary: "", authorized: "Yes", sponsor: "Yes" }),
  school: "Lakeview University", major: "Statistics", github: "github.com/lin-example", gpa: "3.8", voluntary: {},
};
const cls = (label, o = {}) => F.withCheck(F.classify([{ id: o.id ?? "question_1", label, type: o.options?.length ? "select" : "text", required: true, options: o.options ?? [],
  section: o.section ?? "", description: o.description ?? "" }], known, { country: "US", company: "Harborpoint" }))[0];
const filled = (label, o) => { const r = cls(label, o); return r.kind === "profile" ? r.value : ""; };
const W = (loc, o = {}) => F.countryIn(F.jobPlaces(loc, o.locations ?? [], o.states ?? []), usCity);

test("a word in front of a state is a city of that state only when the census table says so", () => {
  for (const loc of ["London, New York", "Toronto, New York", "Berlin, New York, NY", "London, NY", "Bangalore, Texas", "Dublin, New York", "Singapore, New York, NY", "London - New York",
    "London (New York)", "Zurich, Washington", "Tel Aviv, New York", "Mumbai, NJ", "Remote, London, New York", "Hybrid (London, New York)", "Lagos, NY", "Cork, NY",
    "Sydney, TX", "Madrid, NM", "Nashville, London, TN", "Sydney, Austin, TX", "Georgia, US", "Remote non-US", "US hours", "Remote (US hours)", "Remote, CA", "Chicago"])
    assert.notEqual(W(loc), "US", loc);
  assert.notEqual(W(null, { locations: [{ city: "London", state: "NY", country: null }] }), "US");
  assert.notEqual(W(null, { locations: ["London, New York"] }), "US");
  for (const loc of ["New York, NY", "New York, New York", "Seattle, Washington", "San Francisco, California", "Washington, DC", "Washington, D.C.", "New York City", "NYC", "US-Remote", "Remote-US",
    "San Francisco, CA | Remote", "San Francisco, CA; Remote", "Greater Boston Area", "Vancouver, WA", "Dublin, OH", "Paris, TX", "Remote - New York", "Remote (New York, NY)", "Brooklyn, NY",
    "Mountain View, CA / New York, NY", "Austin, TX or Remote", "On-site: Austin, TX", "Multiple locations: Austin, TX; Dallas, TX", "Atlanta, Georgia", "US, Remote"])
    assert.equal(W(loc), "US", loc);
});

test("a section title that is not plain ASCII words, or has a number, closes the box; full-width spacing is normalised", () => {
  for (const section of ["Contact 2", "Contact #2", "紧急联系人 information", "推荐人 contact information", "Contact information 2", "Contact Informationé"])
    for (const label of ["Email", "Phone", "Full name"]) assert.equal(filled(label, { section }), "", `${section} / ${label}`);
  const wide = "Contact" + String.fromCharCode(0x3000) + "information";
  const fullWidthLetters = String.fromCharCode(0xff23) + "ontact information";
  assert.equal(filled("Email", { section: wide }), "lin@example.edu");
  assert.equal(filled("Email", { section: fullWidthLetters }), "lin@example.edu");
  assert.equal(filled("Email", { section: "Contact information" }), "lin@example.edu");
});

test("the usual titles, notes and places that were left empty are filled; the rest stays closed", () => {
  for (const label of ["First Name (Given Name)", "Last Name (Family Name)", "Phone (with country code)", "Where do you currently live?", "Which country are you based in?", "Name of your university",
    "Current or most recent school", "Degree you are pursuing"]) assert.ok(filled(label), label);
  for (const [label, description] of [["Graduation date", "MM/YYYY"], ["GPA", "On a 4.0 scale"], ["Phone", "Include area code"], ["LinkedIn", "Paste the full URL"], ["Full name", "Please use your legal name"]])
    assert.ok(filled(label, { description }), `${label} / ${description}`);
  assert.equal(filled("Phone", { description: "Include area code of your manager" }), "");
});

test("a company web address in a note, or a reference's id with a reference's title, closes a LinkedIn box", () => {
  assert.equal(filled("LinkedIn", { description: "e.g. linkedin.com/company/acme" }), "");
  assert.equal(filled("LinkedIn", { description: "https://www.linkedin.com/company/acme" }), "");
  assert.ok(filled("LinkedIn", { description: "https://www.linkedin.com/in/yourname" }));
  assert.equal(filled("Reference LinkedIn", { id: "urls[linkedin]" }), "");
  assert.ok(filled("LinkedIn URL", { id: "urls[LinkedIn]" }));
});
