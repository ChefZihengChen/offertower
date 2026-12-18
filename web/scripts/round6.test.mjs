// Sixth QA round: a profile field is filled only when the question says it in the user's own words (a positive list), the
// job's country is "US" only when every part of the location says so, one id is answered once, fact_ids must be a list of
// whole numbers, and the words QA named. Everything here is invented. Loads src/lib/form.ts directly.
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");
const { cityKnown, canonicalCity } = await import("../src/lib/place-core.mjs");

const known = {
  ...F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: { name: "Lin Zhou", email: "lin@example.edu", phone: "617-555-0100", location: "Boston, MA",
    linkedin: "linkedin.com/in/example", website: "lin.example.com" } }, { degree: "Master's Degree", grad: "May 2027", salary: "", authorized: "Yes", sponsor: "Yes" }),
  school: "Lakeview University", major: "Statistics", github: "github.com/lin-example", voluntary: {},
};
const YN = ["Yes", "No"];
const cls = (label, o = {}) => F.classify([{ id: o.id ?? "question_1", label, type: o.type ?? (o.options?.length ? "select" : "text"), required: true, options: o.options ?? [],
  section: o.section ?? "", description: o.description ?? "" }], o.k ?? known, { country: o.country ?? "US", company: "Harborpoint" })[0];
const filled = (label, o) => { const r = cls(label, o); return r.kind === "profile" ? r.value : ""; };

test("a profile field is not filled into somebody else's box: wording that is not the user's own gives nothing", () => {
  const others = ["Reference 1 email", "Reference phone number", "Emergency contact phone", "Emergency contact name", "Supervisor's email", "Manager's phone number", "Referrer's email",
    "Email of the employee who referred you", "Name and email of your professor", "Academic advisor email", "Recommender's email address", "Wife's phone number", "Husband's email",
    "Employer's phone number", "Current employer website", "Company website", "Previous company's LinkedIn page", "HR contact email", "Alternate contact phone number", "Friend's email address",
    "Roommate's phone", "Landlord phone", "Mentor's LinkedIn", "Phone number of someone we can contact in an emergency", "Boss's email", "Principal investigator's email",
    "What is your wife's highest level of education?", "What is your partner's field of study?", "In which country does your emergency contact live?", "In what country is your reference located?",
    "Country where your current employer is based", "Highest education in your immediate home", "Your interviewer's email", "Contact person email", "Who should we notify? Phone number",
    "Professor's university", "Daughter's graduation date"];
  for (const label of others) for (const options of [[], ["Bachelor's Degree", "Master's Degree", "United States"]]) assert.equal(filled(label, { options }), "", label);
});

test("a section that is not a plain one keeps every profile field closed; a plain one does not", () => {
  for (const section of ["Emergency Contact", "Reference 1", "References", "Professional References", "Supervisor", "Current Employer", "Employee Referral"])
    for (const label of ["Name", "Full name", "Email", "Phone number", "LinkedIn URL", "First name", "Email address", "Mobile phone"]) assert.equal(filled(label, { section }), "", `${section} / ${label}`);
  for (const section of ["", "Contact Information", "Personal Details", "Education", "Location", "Links", "Basic information", "Personal Information", "Application"])
    assert.equal(filled("Email", { section }), "lin@example.edu", `plain: ${section}`);
});

test("a note that points to another person closes a custom field; a plain note does not; a system field is filled whatever its note says", () => {
  assert.equal(filled("Email", { description: "Email of your reference" }), "");
  assert.equal(filled("Phone", { description: "Emergency contact's phone number" }), "");
  assert.equal(filled("Full name", { description: "Name of your current supervisor" }), "");
  assert.equal(filled("Phone", { description: "Include country code" }), "617-555-0100");
  assert.equal(filled("Email", { description: "We will only use it to contact you" }), "lin@example.edu");
  assert.equal(filled("Email", { id: "email", description: "Email of your reference" }), "lin@example.edu", "a system field by its id");
  assert.equal(filled("Whatever the form calls it", { id: "_systemfield_name" }), "Lin Zhou");
  assert.equal(filled("Whatever", { id: "first_name" }), "Lin");
  assert.equal(filled("Whatever", { id: "last_name" }), "Zhou");
});

test("the usual wordings of the user's own fields are filled (under 5% left empty)", () => {
  const own = [
    ["First name", "Lin"], ["First Name *", "Lin"], ["Your first name", "Lin"], ["Legal first name", "Lin"], ["Given name", "Lin"], ["Preferred first name", "Lin"], ["Preferred name", "Lin"],
    ["Last name", "Zhou"], ["Your last name", "Zhou"], ["Surname", "Zhou"], ["Family name", "Zhou"], ["Legal last name", "Zhou"],
    ["Full name", "Lin Zhou"], ["Name", "Lin Zhou"], ["Your name", "Lin Zhou"], ["Legal name", "Lin Zhou"], ["Full legal name", "Lin Zhou"], ["Name (first and last)", "Lin Zhou"],
    ["Please enter your full name", "Lin Zhou"], ["Applicant name", "Lin Zhou"], ["Candidate name", "Lin Zhou"], ["Name of applicant", "Lin Zhou"], ["Full name as it appears on your ID", "Lin Zhou"],
    ["Email", "lin@example.edu"], ["Email address", "lin@example.edu"], ["E-mail", "lin@example.edu"], ["Your email", "lin@example.edu"], ["Primary email", "lin@example.edu"], ["Personal email address", "lin@example.edu"],
    ["Phone", "617-555-0100"], ["Phone number", "617-555-0100"], ["Mobile phone", "617-555-0100"], ["Mobile number", "617-555-0100"], ["Cell phone number", "617-555-0100"], ["Telephone", "617-555-0100"], ["Contact number", "617-555-0100"],
    ["LinkedIn", "linkedin.com/in/example"], ["LinkedIn URL", "linkedin.com/in/example"], ["LinkedIn Profile", "linkedin.com/in/example"], ["Your LinkedIn profile URL", "linkedin.com/in/example"],
    ["GitHub", "github.com/lin-example"], ["GitHub URL", "github.com/lin-example"], ["GitHub profile", "github.com/lin-example"],
    ["Website", "lin.example.com"], ["Personal website", "lin.example.com"], ["Portfolio", "lin.example.com"], ["Portfolio URL", "lin.example.com"], ["Website or portfolio", "lin.example.com"],
    ["Location", "Boston, MA"], ["Current location", "Boston, MA"], ["City", "Boston, MA"], ["Where are you currently located?", "Boston, MA"],
    ["School", "Lakeview University"], ["University", "Lakeview University"], ["School name", "Lakeview University"], ["College", "Lakeview University"], ["Institution", "Lakeview University"],
    ["Degree", "Master's Degree"], ["Highest level of education", "Master's Degree"], ["Highest degree", "Master's Degree"], ["Highest education level", "Master's Degree"],
    ["Major", "Statistics"], ["Discipline", "Statistics"], ["Field of study", "Statistics"], ["Area of study", "Statistics"],
    ["Graduation date", "May 2027"], ["Expected graduation date", "May 2027"], ["Graduation year", "May 2027"], ["When do you graduate?", "May 2027"],
  ];
  assert.ok(own.length >= 60, String(own.length));
  const missed = own.filter(([label, want]) => !filled(label).includes(want === "May 2027" ? "2027" : want));
  assert.ok(missed.length / own.length < 0.05, `left empty: ${missed.map((m) => m[0]).join(" | ")}`);
});

test("the country-you-live-in rule goes through the same checks", () => {
  assert.equal(filled("Country", { options: ["Canada", "United States"] }), "United States");
  assert.equal(filled("Country of residence", { options: ["Canada", "United States"] }), "United States");
  assert.equal(filled("Country", { options: ["Canada", "United States"], section: "Emergency Contact" }), "");
  assert.equal(filled("Emergency contact's country of residence", { options: ["Canada", "United States"] }), "");
  assert.equal(filled("Country where your reference lives", { options: ["Canada", "United States"] }), "");
  assert.equal(filled("Country", { options: ["Canada", "United States"], description: "Country of your current employer" }), "");
});

test("the job's country is US only when every part of the location says so", () => {
  // the same city check the server gives it: "City, ST" is in the census table (shared/us-cities.json)
  const usCity = (city, st) => cityKnown(canonicalCity(city, st));
  const c = (...parts) => F.countryIn(parts.flat().join(" | "), usCity);
  for (const text of ["San Francisco, CA", "New York, NY", "Remote - US", "Remote (US)", "Austin, TX or Remote (US)", "San Francisco, CA; New York, NY; Austin, TX", "Boston, MA", "Chicago, IL", "Remote, USA",
    "Seattle, WA / Portland, OR", "Washington, DC", "Indianapolis, IN", "Wilmington, DE", "Los Angeles, CA | Remote - United States", "New Mexico", "Albuquerque, New Mexico"])
    assert.equal(c(text), "US", text);
  for (const text of ["US or Canada", "Remote - US / Canada", "New York, NY; Toronto, Canada", "London, UK or San Francisco, CA", "Remote - Latin America", "Remote, South America", "Remote - North America", "Americas",
    "Canada and Mexico", "Vancouver, Canada (US hours)", "Remote", "Anywhere", "Global", "Worldwide", "EMEA", "APAC", "Remote - EMEA", "Berlin", "", "San Francisco, CA & London",
    "Remote - US & Canada", "Tel Aviv, IL", "Berlin, DE", "Casablanca, MA", "Bangalore, IN", "Toronto, CA", "Smalltown, CA", "Springfield, IL, Canada"])
    assert.equal(c(text), "", text);
  assert.equal(c("Toronto, Canada"), "Canada");
  assert.equal(c("Toronto, ON"), "Canada");
  assert.equal(c("Berlin, Germany"), "Germany");
  assert.equal(c("Vancouver, BC"), "Canada");
  assert.equal(c("Toronto, Canada; Vancouver, Canada"), "Canada");
  // the pieces given one by one (board text and the list of locations) are read together
  assert.equal(c("New York, NY", "Toronto, Canada"), "");
  assert.equal(c("Boston, MA", "Austin, TX"), "US");
  assert.equal(c("", ""), "");
});

test("a job row's country: board text, structured locations and the states field are read together, the states field alone proves nothing", () => {
  const usCity = (city, st) => cityKnown(canonicalCity(city, st));
  const row = (board, locations, states) => F.countryIn(F.jobPlaces(board, locations, states), usCity);
  assert.equal(row("San Francisco, CA", [], ["CA"]), "US");
  assert.equal(row("New York, NY", [{ city: "New York", state: "NY", country: "US" }], ["NY"]), "US");
  assert.equal(row("Remote", [{ country: "US" }], []), "US");
  assert.equal(row("Remote, United States", [], []), "US");
  assert.equal(row("", [], ["NY", "TX"]), "US", "no text at all: unambiguous state codes");
  assert.equal(row("", [], ["CA"]), "", "CA alone may be Canada");
  assert.equal(row("", [], []), "");
  assert.equal(row("Remote", [], []), "");
  assert.equal(row("US or Canada", [], []), "");
  assert.equal(row("New York, NY; Toronto, Canada", [{ city: "New York", state: "NY", country: "US" }, { city: "Toronto", country: "CA" }], ["NY"]), "", "a state in `states` does not make a US job of it");
  assert.equal(row("London, UK or San Francisco, CA", [], ["CA"]), "");
  assert.equal(row("Remote - Latin America", [], []), "");
  assert.equal(row("Remote - Americas", [], []), "");
  assert.equal(row("Toronto, Canada", [{ city: "Toronto", country: "CA" }], []), "Canada");
  assert.equal(row("Austin, TX or Remote (US)", [], ["TX"]), "US");
  assert.equal(row("Boston, MA", [{ city: "Boston", state: "MA", country: "US" }, { city: "Cambridge", state: "MA", country: "US" }], ["MA"]), "US");
  assert.equal(row(null, undefined, null), "");
});

test("the question's id never takes part in what the words mean (only an exact system id counts)", () => {
  // QA: a tester called the Full name box "O1", and the O-1 visa rule took it
  for (const id of ["O1", "O-1", "H1B", "E3", "TPS", "visa", "sponsorship", "authorization", "petition", "work_authorization", "consent", "signature"]) {
    const a = cls("Full name", { id }), b = cls("Email", { id }), c = cls("Why do you want this job?", { id, type: "textarea" }), d = cls("Do you use Jira?", { id, options: YN });
    assert.deepEqual([a.kind, a.value], ["profile", "Lin Zhou"], `Full name / ${id}`);
    assert.deepEqual([b.kind, b.value], ["profile", "lin@example.edu"], `Email / ${id}`);
    assert.equal(c.kind, "ai", `${id}: ${c.kind}`);
    assert.equal(d.kind, "ai", `${id}: ${d.kind}`);
  }
  assert.equal(cls("Upload", { id: "resume", type: "file" }).kind, "resume", "a file box named by its system id");
  assert.equal(cls("Whatever", { id: "_systemfield_email" }).value, "lin@example.edu");
  assert.equal(cls("Whatever", { id: "question_visa_sponsor" }).kind, "ai", "a custom id with a visa word in it says nothing");
});

test("the refusal for a missing or wrong 'about' quotes the question (cut at 80 characters)", () => {
  const long = "Tell us about a project you are proud of and what you learned from it, including the tools, the team and the result you reached at the end of it";
  const qs = F.classify([{ id: "W4", label: long, type: "textarea", required: true, options: [], section: "", description: "" }], known, { country: "US" });
  const d = F.checkDrafts(qs, [{ id: "W4", answer: "I built a dashboard.", about: undefined }], [{ id: 1, kind: "skill", content: { statement: "Built a dashboard." } }], { numbersIn: () => [], skillsIn: () => [] }, "", true)[0];
  assert.ok(d.problem);
  assert.ok(d.problem.en.includes(`"${long.slice(0, 80)}"`), d.problem.en);
  assert.ok(!d.problem.en.includes(long.slice(0, 81)), "cut at 80");
  assert.ok(d.problem.zh.includes(long.slice(0, 80)));
  assert.match(d.problem.en, /work, personal, legal, sign/);
});

test("the same id answered twice refuses the whole submit; fact_ids must be a list of whole numbers", () => {
  const qs = F.classify([{ id: "a", label: "Do you use Jira?", type: "select", required: true, options: YN, section: "", description: "" },
    { id: "b", label: "Why do you want this job?", type: "textarea", required: true, options: [], section: "", description: "" }], known, { country: "US" });
  const facts = [{ id: 1, kind: "skill", content: { statement: "Used Jira to track tickets." } }];
  const tools = { numbersIn: () => [], skillsIn: () => [] };
  const run = (answers) => F.checkDrafts(qs, answers, facts, tools, "", true);
  for (const dup of [[{ id: "a", answer: "Yes", about: "personal" }, { id: "a", answer: "Yes", about: "work" }], [{ id: "a", answer: "Yes", about: "work" }, { id: "a", answer: "No", about: "work" }],
    [{ id: "a", answer: "Yes", about: "work" }, { id: "a", answer: "", about: "work" }]]) {
    const d = run(dup);
    assert.ok(d.length >= 2 && d.every((x) => x.problem), JSON.stringify(d));
    assert.match(d[0].problem.en, /twice|more than once/i);
    assert.match(d[0].problem.zh, /重复|多次/);
  }
  assert.ok(!run([{ id: "a", answer: "Yes", about: "work", fact_ids: [1] }, { id: "b", answer: "I like it.", about: "work", fact_ids: [1] }]).some((x) => x.problem?.en?.match(/twice|fact_ids/)));
  for (const bad of ["1", 1, {}, [1, "x"], [1.5], [null], [[1]], true]) {
    let d;
    assert.doesNotThrow(() => { d = run([{ id: "a", answer: "Yes", about: "work", fact_ids: bad }]); }, JSON.stringify(bad));
    assert.ok(d[0].problem, `refused: ${JSON.stringify(bad)}`);
    assert.match(d[0].problem.en, /fact_ids/);
  }
  assert.equal(run([{ id: "a", answer: "Yes", about: "work" }])[0].problem, undefined, "absent fact_ids is a list of none");
  assert.equal(run([{ id: "a", answer: "Yes", about: "work", fact_ids: [] }])[0].problem, undefined);
});

test("the words QA named go to the user; 'Tell us about your background' stays with the AI", () => {
  const user = ["Which groups do you identify with?", "Is there anything about your health we should know?", "Do any health issues affect your attendance?", "Will you need adjustments during the interview?",
    "Do you need any support for the assessment?", "Are you a carer?", "Did you immigrate to the US?", "When did you come to the United States?", "Which generation college student are you?",
    "Tell us about your background and identity", "Which of these groups do you identify with?"];
  for (const label of user) for (const options of [YN, []]) assert.notEqual(cls(label, { options }).kind, "ai", label);
  assert.equal(cls("Tell us about your background", { type: "textarea" }).kind, "ai");
  assert.equal(cls("Describe your background in analytics", { type: "textarea" }).kind, "ai");
  for (const label of ["I, the undersigned", "Undersigned name", "Witness name", "Date of certification", "Confirm your name", "Type YES to agree", "Do you swear the above is true?"])
    for (const type of ["text", "date"]) assert.equal(cls(label, { type }).kind, "consent", `${label} ${type}`);
});

test("common confirmation sentences are standard work-authorization and sponsorship questions", () => {
  const ask = (label, k) => F.classify([{ id: "q", label, type: "select", required: true, options: YN, section: "", description: "" }], k, { country: "US", company: "Harborpoint" })[0].value;
  const need = F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" });
  const citizen = F.knownOf({ visa_status: "citizen", needs_sponsor: false, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "No" });
  assert.equal(ask("Can you confirm you are authorized to work in the US?", need), "Yes");
  assert.equal(ask("Can you confirm you are authorized to work in the US?", citizen), "Yes");
  assert.equal(ask("Please confirm whether you need sponsorship", need), "Yes");
  assert.equal(ask("Please confirm whether you need sponsorship", citizen), "No");
  assert.equal(ask("Can you confirm you do not need sponsorship?", need), "No", "reversed would be a wrong answer: never");
});
