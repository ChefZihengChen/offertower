// The "Add a job" path takes a posting from any source (docs: product owner, 2026-12-14): the address guard that keeps the
// server from fetching private addresses, the JSON-LD reader, and the guess of company and title from pasted text.
// No network is used. Every company here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { blockedAddress, blockedHostName, decodeEntities, extractPosting, fetchHtml, safeUrl, splitTitle } from "../src/lib/page-read.ts";
import { guessPosting, looksWrong, normalizeLink, wrongSign } from "../src/app/add/posting.ts";

const pub = async () => [{ address: "93.184.216.34" }];

test("the guard refuses loopback, private, link-local, unique-local, CGNAT and unspecified addresses", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fc00::1", "fd12::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::127.0.0.1", "::7f00:1", "::ffff:0:10.0.0.1", "64:ff9b::7f00:1", "64:ff9b::10.0.0.1", "2002:7f00:1::", "2002:c0a8:101::1", "fec0::1", "ff02::1", "2001:0:4136:e378::1", "192.0.0.8", "198.18.0.1", "198.19.255.1", "240.0.0.1", "255.255.255.255"])
    assert.equal(blockedAddress(a), true, a);
  for (const a of ["93.184.216.34", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "64:ff9b::5db8:d822", "2002:5db8:d822::1"]) assert.equal(blockedAddress(a), false, a);
  for (const h of ["localhost", "app.localhost", "printer.local", "LOCALHOST."]) assert.equal(blockedHostName(h), true, h);
});

test("safeUrl: only http(s), only public hosts, every resolved address checked", async () => {
  assert.ok(await safeUrl("https://jobs.example.com/a", pub));
  for (const u of ["http://127.0.0.1:3000/", "http://localhost/", "http://[::1]/", "http://169.254.169.254/latest", "http://2130706433/", "file:///etc/passwd", "ftp://example.com/", "https://user:pw@example.com/", "not a url"])
    assert.equal(await safeUrl(u, pub), null, u);
  assert.equal(await safeUrl("https://sneaky.example.com/", async () => [{ address: "93.184.216.34" }, { address: "10.0.0.5" }]), null, "one private answer is enough to refuse");
  assert.equal(await safeUrl("https://nx.example.com/", async () => { throw new Error("ENOTFOUND"); }), null);
  assert.equal(await fetchHtml("http://127.0.0.1:1/", pub), null, "refused before any request");
});

const FIXTURE = (ld) => `<html><head><title>Careers</title><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><p>nav</p></body></html>`;
const JOB = { "@type": "JobPosting", title: "Supply Chain Analyst", hiringOrganization: { "@type": "Organization", name: "Northwind Freight" },
  jobLocation: { "@type": "Place", address: { addressLocality: "Austin", addressRegion: "TX" } },
  description: "&lt;p&gt;Analyze lanes and costs.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;SQL&lt;/li&gt;&lt;/ul&gt;",
  baseSalary: { "@type": "MonetaryAmount", currency: "USD", value: { minValue: 90000, maxValue: 110000, unitText: "YEAR" } } };

test("JSON-LD JobPosting: plain, in an array, and inside @graph", () => {
  for (const ld of [JOB, [{ "@type": "Organization" }, JOB], { "@context": "https://schema.org", "@graph": [{ "@type": "WebSite" }, JOB] }]) {
    const p = extractPosting(FIXTURE(ld), "https://careers.example.com/1");
    assert.equal(p.title, "Supply Chain Analyst");
    assert.equal(p.company, "Northwind Freight");
    assert.equal(p.location, "Austin, TX");
    assert.match(p.jd_text, /Analyze lanes and costs\.\nSQL|Analyze lanes and costs\.\s+SQL/);
    assert.doesNotMatch(p.jd_text, /</);
    assert.match(p.pay, /USD\$90,000 - USD\$110,000 per year/);
  }
});

test("without JSON-LD: og:title, og:site_name and the visible text of main, minus script, nav and footer", () => {
  const html = `<html><head><title>x</title><meta property="og:title" content="Barista &amp; Cashier"><meta property="og:site_name" content="Corner Beans"></head>
    <body><nav>Home Jobs</nav><main><h1>Barista</h1><p>Pour coffee.</p><script>var secret=1</script></main><footer>legal</footer></body></html>`;
  const p = extractPosting(html, "https://x.example.com/");
  assert.deepEqual([p.title, p.company], ["Barista & Cashier", "Corner Beans"]);
  assert.match(p.jd_text, /Pour coffee/);
  assert.doesNotMatch(p.jd_text, /secret|Home Jobs|legal/);
});

test("guessPosting: labels, 'X is hiring', Join X, At X, About X, role lines, and no guess", () => {
  assert.deepEqual(guessPosting("Company: Fabrikam Works\nJob title: Data Analyst\nMore"), { company: "Fabrikam Works", title: "Data Analyst" });
  assert.deepEqual(guessPosting("Northwind Analytics is hiring an Operations Analyst to run weekly reports for the team."), { company: "Northwind Analytics", title: "Operations Analyst" });
  assert.equal(guessPosting("Join Tailspin Toys, a family company.\nWe build things.").company, "Tailspin Toys");
  assert.equal(guessPosting("At Contoso Labs, we make tools.").company, "Contoso Labs");
  assert.deepEqual(guessPosting("About the role\nJob description\nAbout Tailspin Toys\nSenior Data Engineer\nWe sell toys."), { company: "Tailspin Toys", title: "Senior Data Engineer" });
  assert.deepEqual(guessPosting("Just some text without clues."), { company: "", title: "Just some text without clues." });
});

test("pronouns and generic words are never a company", () => {
  for (const s of ["We are looking for a Data Analyst Intern to join us.", "Our team is hiring a Data Analyst.", "You will build things. The team is looking for help.", "Join our team, we build."])
    assert.equal(guessPosting(s + " " + "More text. ".repeat(20)).company, "", s);
  assert.equal(guessPosting("We are looking for a Data Analyst Intern to join us.").title, "Data Analyst Intern");
});

test("page titles: 'Title - Company | Site' keeps the employer and drops the site; entities are decoded", () => {
  assert.deepEqual(splitTitle("Operations Analyst - Northwind Analytics | Careerly"), { title: "Operations Analyst", company: "Northwind Analytics" });
  assert.deepEqual(splitTitle("Data Analyst at Fabrikam Works"), { title: "Data Analyst", company: "Fabrikam Works" });
  assert.equal(extractPosting(`<title>Data Analyst - Fabrikam Works | JobsRUs</title><meta property="og:site_name" content="JobsRUs"><main>${"Write SQL. ".repeat(30)}</main>`, "https://x.example.com/").company, "Fabrikam Works");
  assert.equal(decodeEntities("A &#8226; B &#x2022; C &bull; D &amp; E &ndash; F"), "A • B • C • D & E – F");
});

test("a link without its scheme gets https://; a removed job or a listing page is warned about", () => {
  assert.equal(normalizeLink("jobs.smartrecruiters.com/Acme/123"), "https://jobs.smartrecruiters.com/Acme/123");
  assert.equal(normalizeLink(" https://a.example.com/x "), "https://a.example.com/x");
  assert.equal(normalizeLink("localhost"), "localhost");
  assert.equal(looksWrong("Sorry, this job was removed. Similar jobs you may like"), true);
  assert.equal(looksWrong("Apply now ".repeat(7)), true);
  assert.match(wrongSign("Hello.\nSorry, this job has expired. Try another.\nBye").quote, /Sorry, this job has expired/);
  assert.equal(looksWrong("Welcome to Careerly. Explore roles across our offices. ".repeat(3)), true, "a landing page with no job sections");
  assert.equal(looksWrong("Explore roles on our site. Responsibilities: build reports. Requirements: SQL."), false);
  assert.equal(looksWrong("Operations Analyst. Build weekly reports in SQL. Apply by email."), false);
});

test("hostile pages are read in linear time", () => {
  const two = 2 * 1024 * 1024;
  for (const bit of ["<script ", "<nav>", "<", "<meta ", "<!--", "<title ", "<main "]) {
    const html = bit.repeat(Math.ceil(two / bit.length));
    const t0 = performance.now();
    extractPosting(html, "https://x.example.com/");
    assert.ok(performance.now() - t0 < 1000, `${bit} took ${Math.round(performance.now() - t0)} ms`);
  }
});

test("the add path does no screening: no sponsorship lookup, no daily goal, no preview step", () => {
  const read = (f) => fs.readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
  for (const f of ["../src/app/api/add/route.ts", "../src/lib/jobs-add.ts", "../src/app/add/AddForm.tsx"]) {
    const src = read(f);
    assert.doesNotMatch(src, /sponsorFor|useAddGuard|查担保记录/, f);
  }
  assert.doesNotMatch(read("../src/app/api/add/route.ts"), /force/, "there is no daily goal to go past (DEC-017)");
  assert.match(read("../src/app/api/add/route.ts"), /sponsor_status: null/);
});
