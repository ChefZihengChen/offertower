// Fourth QA round: sections shared with the extension, signatures and dates written the other way round (only known plain
// questions go to the profile, everything else is the user's), personal questions by sentence shape, unknown work-permit
// questions. Everything here is invented. Loads src/lib/form.ts directly.
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const known = (visa, needs) => F.knownOf({ visa_status: visa, needs_sponsor: needs, resume_header: { name: "Lin Zhou", email: "lin@example.edu", phone: "617-555-0100", location: "Boston, MA" } },
  { degree: "MS", grad: "May 2027", salary: "", authorized: "Yes", sponsor: needs ? "Yes" : "No" });
const NEED = known("f1_opt", true), CITIZEN = known("citizen", false);
const YN = ["Yes", "No"];
const ask = (label, { k = NEED, options = [], section = "", type, description = "" } = {}) =>
  F.classify([{ id: "q", label, type: type ?? (options.length ? "select" : "text"), required: true, options, section, description }], k, { country: "US", company: "Harborpoint" })[0];

test("section titles: the shared list answers standard work-authorization and sponsorship questions, other titles leave them to the user", () => {
  const plain = ["", "Application", "Application Questions", "Additional Information", "Work Authorization", "US Work Authorization", "Your Background", "About You", "Background",
    "Work Authorization & Sponsorship", "Sponsorship", "Visa Sponsorship", "Employment Eligibility", "Right to Work", "Personal Information", "General Application Questions",
    "Additional Application Questions", "Candidate Questions", "US Application Questions", "Supplemental Questions", "Primary Questionnaire", "Quick questions", "Quick Questions"];
  for (const section of plain) {
    assert.equal(ask("Are you legally authorized to work in the United States?", { k: CITIZEN, options: YN, section }).value, "Yes", `[${section}] authorized`);
    assert.equal(ask("Will you now or in the future require sponsorship for employment visa status?", { k: CITIZEN, options: YN, section }).value, "No", `[${section}] sponsor`);
  }
  for (const section of ["Canada applicants", "About your spouse", "For dependents only", "Candidates in Germany", "Internal candidates only", "Your Background in Canada"])
    assert.equal(ask("Will you now or in the future require sponsorship for employment visa status?", { k: CITIZEN, options: YN, section }).value, "", `[${section}]`);
  // round 5 (C): "in this location" is the job's country; for a US job it is the standard sponsorship question, otherwise the user's
  assert.equal(ask("Will you require sponsorship in this location?", { k: CITIZEN, options: YN }).value, "No");
  assert.equal(F.classify([{ id: "q", label: "Will you require sponsorship in this location?", type: "select", required: true, options: YN, section: "", description: "" }], CITIZEN, { country: "" })[0].value, "");
  assert.equal(ask("Are you authorized to work for this location?", { k: CITIZEN, options: YN }).value, "");
});

test("curly quotes are straightened before any rule is read", () => {
  for (const label of ["Today’s Date", "Today’s date (MM/DD/YYYY)"]) for (const type of ["text", "date"]) assert.equal(ask(label, { type }).kind, "consent", `${label} ${type}`);
});

test("names: only the plain name boxes follow the profile; any other ask to write a name is the user's", () => {
  for (const label of ["Name", "Full name", "Legal name", "Full legal name", "First name", "Last name","Preferred name", "Legal first name", "Legal last name", "Your name"])
    assert.equal(ask(label).kind, "profile", label);
  assert.notEqual(ask("Middle name").kind, "consent");
  for (const label of ["Type your full legal name", "Type full name", "Enter your name to confirm", "Enter full name to acknowledge", "Signatory name", "Print name", "Print your name",
    "Applicant's name and signature", "Signed by", "Initial here", "Please initial", "Name (serves as signature)", "Write your name to sign"])
    assert.equal(ask(label).kind, "consent", label);
  for (const label of ["Reference name", "Company name", "Name of your school", "Describe a design you signed off on"]) assert.notEqual(ask(label).kind, "consent", label);
});

test("dates: only known kinds of date go to the profile or the AI; any other date question is the user's", () => {
  for (const label of ["Enter date", "Date completed", "What is today's date?", "Date of consent", "Date of acknowledgement", "Today", "Current date", "Date"])
    for (const type of ["text", "date"]) assert.equal(ask(label, { type }).kind, "consent", `${label} ${type}`);
  for (const label of ["Start date", "Available start date", "Earliest start date", "Graduation date", "Expected graduation date", "Date available", "End date", "Employment start date", "Desired start date", "Update us on your portfolio"])
    assert.notEqual(ask(label, { type: "date" }).kind, "consent", label);
});

test("honesty confirmations and update opt-ins are the user's", () => {
  for (const label of ["Do you verify that your answers are honest?", "Are all answers you gave accurate?", "Would you like to receive updates about future roles?"])
    assert.equal(ask(label, { options: YN }).kind, "consent", label);
});

const PERSONAL = ["Are you Vietnamese?", "Are you of Latin American origin?", "Do you identify as Two-Spirit?", "Are you intersex?", "Are you asexual?", "Do you use they/them pronouns?",
  "What is your birth year?", "What year were you born?", "Where were you born?", "What is your place of birth?", "Are you over forty?", "Are you a senior citizen?", "Do you have dyslexia?",
  "Do you have depression or anxiety?", "Do you have diabetes?", "Do you have epilepsy?", "Do you use a hearing aid?", "Are you a cancer survivor?", "Are you a military spouse?",
  "Have you ever served on active duty?", "Were you honorably discharged?", "Are you a refugee?", "Are you a single parent?", "Do you plan to have children?", "Are you expecting a baby?",
  "Are you Sikh?", "Do you observe the Sabbath?", "What is your skin color?", "Are you a member of a federally recognized tribe?", "Do you come from a low-income background?",
  "Were you raised in a low-income household?", "Were you eligible for free school meals growing up?", "Did either of your parents attend college?", "What is your sex?", "Are you Roma?",
  "Do you need a reasonable accommodation?", "What are your preferred pronouns?", "Do you speak English as a first language?", "Do you identify with any of the following communities?",
  "How do you identify?", "How should we address you?", "What is your caste?"];
test("personal questions go to the user by sentence shape, with a list or a text box, and never to the AI", () => {
  for (const label of PERSONAL) for (const options of [YN, ["Yes", "No", "Prefer not to say"], []]) {
    const r = ask(label, { options });
    assert.notEqual(r.kind, "ai", `${label} ${options.length}`);
    assert.equal(r.value && r.source !== "voluntary" ? r.value : "", "", label);
  }
  assert.equal(ask("Title", { options: ["Mr", "Ms", "Mrs", "Mx", "Dr"] }).kind, "user");
  assert.equal(ask("Salutation", { options: ["Mr.", "Ms.", "Dr."] }).kind, "user");
  assert.equal(ask("Prefix", { options: ["Mr", "Mrs", "Miss"] }).kind, "user");
  assert.equal(ask("Current job title", { options: [] }).kind, "ai");
});

const WORK = ["Do you have experience with SQL?", "Are you willing to relocate?", "Are you proficient in Python?", "Do you have a degree in computer science?", "Are you available to start in June?",
  "Have you used Tableau?", "Do you have experience with Excel?", "Are you comfortable working in a fast-paced team?", "Are you open to travel up to 25%?", "Are you willing to work on-site three days a week?",
  "Are you able to work weekends?", "Do you have a bachelor's degree?", "Do you have 3 or more years of experience in analytics?", "Are you currently employed?", "Do you have experience with Power BI?",
  "Are you comfortable with ambiguity?", "Are you fluent in Spanish?", "Do you speak German?", "Do you have a valid driver's license?", "Are you currently a student?",
  "Do you have experience with machine learning?", "Are you familiar with Kubernetes?", "Do you have experience in healthcare?", "Are you interested in remote work?", "Do you know R?",
  "Have you built a dashboard before?", "Are you comfortable using Linux?", "Are you willing to learn new tools?", "Are you available for a phone call this week?",
  "Have you completed an internship?", "Do you have experience managing a team?", "Have you taught a course before?", "Do you have a master's degree?",
  "Are you open to a contract role?", "Do you have experience with AWS?", "Are you able to work the night shift?", "Can you start within two weeks?", "Do you have experience in finance?",
  "Are you excited about this role?", "Have you worked with Salesforce?"];
test("40 ordinary work-ability questions still go to the AI", () => {
  const leaked = WORK.filter((label) => ask(label, { options: YN }).kind !== "ai");
  assert.deepEqual(leaked, []);
});

test("an unknown work-permit question is the user's, never the AI's", () => {
  for (const label of ["Are you able to provide proof of your eligibility to work in the U.S. upon hire?", "Can you provide proof of eligibility to work in the US?",
    "Can you provide documents proving you can work in the U.S.?", "Do you have an approved I-140?", "Are you a protected individual under 8 U.S.C. 1324b(a)(3)?", "Do you have a pending I-485?",
    "Are you a TN holder?", "Do you have unrestricted work rights in the US?", "Do you have work rights in the US?", "Are you free to work in the US for any employer?",
    "Are there any restrictions on your ability to work in the US?", "Do you have the legal ability to work in the US?", "Are you an asylee?", "Can you work in the US long term?",
    "Do you have working papers?", "Do you have DACA status?", "Do you participate in E-Verify?"])
    for (const options of [YN, []]) {
      const r = ask(label, { options });
      assert.notEqual(r.kind, "ai", label);
      assert.equal(r.value, "", label);
    }
});
