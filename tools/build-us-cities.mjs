// Builds shared/us-cities.json from the US Census Bureau's public-domain city population estimates.
//   Source: https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/cities/totals/sub-est2024.csv
//   (Vintage 2024 estimates of the resident population, incorporated places, SUMLEV 162.)
// Usage: node tools/build-us-cities.mjs path/to/sub-est2024.csv
// Keeps places with 10,000 residents or more as [name, state code, population]. The aliases (NYC, SF, ...) and the
// Chinese names of big cities below are written by hand; they are part of the output.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = "https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/cities/totals/sub-est2024.csv";
const MIN_POP = 10000;
const STATES = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE",
  "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA",
  Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN",
  Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ",
  "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR",
  Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT",
  Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY",
};

// short written forms, lower case, no periods -> "City, ST"
const ALIASES = {
  nyc: "New York, NY", "new york city": "New York, NY", "new york ny": "New York, NY", ny: null,
  sf: "San Francisco, CA", "san fran": "San Francisco, CA", "sf bay": null,
  la: "Los Angeles, CA", dc: "Washington, DC", "washington dc": "Washington, DC", "washington d c": "Washington, DC",
  "district of columbia": "Washington, DC", philly: "Philadelphia, PA", nola: "New Orleans, LA", atx: "Austin, TX",
  "st louis": "St. Louis, MO", "saint louis": "St. Louis, MO", "ft worth": "Fort Worth, TX", "fort lauderdale": "Fort Lauderdale, FL",
  "ft lauderdale": "Fort Lauderdale, FL", "mt view": "Mountain View, CA", "south san francisco": "South San Francisco, CA",
  "brooklyn": "New York, NY", "manhattan": "New York, NY", "queens": "New York, NY", "the bronx": "New York, NY", bronx: "New York, NY",
};
for (const k of Object.keys(ALIASES)) if (ALIASES[k] === null) delete ALIASES[k];

const ZH = {
  纽约: "New York, NY", 旧金山: "San Francisco, CA", 三藩市: "San Francisco, CA", 芝加哥: "Chicago, IL", 洛杉矶: "Los Angeles, CA",
  西雅图: "Seattle, WA", 波士顿: "Boston, MA", 奥斯汀: "Austin, TX", 休斯顿: "Houston, TX", 达拉斯: "Dallas, TX", 圣何塞: "San Jose, CA",
  圣荷西: "San Jose, CA", 圣地亚哥: "San Diego, CA", 华盛顿: "Washington, DC", 费城: "Philadelphia, PA", 亚特兰大: "Atlanta, GA",
  丹佛: "Denver, CO", 波特兰: "Portland, OR", 凤凰城: "Phoenix, AZ", 迈阿密: "Miami, FL", 匹兹堡: "Pittsburgh, PA", 底特律: "Detroit, MI",
  明尼阿波利斯: "Minneapolis, MN", 盐湖城: "Salt Lake City, UT", 拉斯维加斯: "Las Vegas, NV", 奥兰多: "Orlando, FL", 夏洛特: "Charlotte, NC",
  罗利: "Raleigh, NC", 圣塔克拉拉: "Santa Clara, CA", 山景城: "Mountain View, CA", 帕洛阿尔托: "Palo Alto, CA", 桑尼维尔: "Sunnyvale, CA",
  剑桥: "Cambridge, MA", 纳什维尔: "Nashville, TN", 巴尔的摩: "Baltimore, MD", 哥伦布: "Columbus, OH", 克利夫兰: "Cleveland, OH",
  圣路易斯: "St. Louis, MO", 堪萨斯城: "Kansas City, MO", 檀香山: "Honolulu, HI",
};

const KEEP_AS_IS = /\((balance)\)|metro government|consolidated government|unified government/;
function clean(name) {
  let n = name.replace(/\s*\(balance\)\s*$/i, "");
  n = n.replace(/\s+(metro government|metropolitan government|consolidated government|unified government|urban county|city and borough|municipality)\b.*$/i, "");
  n = n.replace(/\s+(city|town|village|borough|CDP|township)$/i, "");
  n = n.replace(/\/.*$/, "");               // "Louisville/Jefferson County" -> "Louisville"
  n = n.replace(/^Urban /, "");              // "Urban Honolulu"
  n = n.replace(/^Nashville-Davidson$/, "Nashville").replace(/^Boise City$/, "Boise").replace(/^Lexington-Fayette$/, "Lexington");
  n = n.replace(/^(\S.*?)-[A-Za-z. ]+ County$/, "$1");   // "Augusta-Richmond County", "Macon-Bibb County", "Athens-Clarke County"
  n = n.replace(/\s+\(.*\)$/, "");
  return n.trim();
}
void KEEP_AS_IS;

const file = process.argv[2];
if (!file) { console.error(`usage: node tools/build-us-cities.mjs sub-est2024.csv   (download it from ${SOURCE})`); process.exit(2); }
const lines = fs.readFileSync(file, "latin1").split("\n");
const head = lines[0].split(",");
const col = (n) => head.indexOf(n);
const best = new Map();
for (const line of lines.slice(1)) {
  if (!line.trim()) continue;
  // NAME never contains a comma in this file
  const f = line.split(",");
  if (f[col("SUMLEV")] !== "162") continue;
  const pop = Number(f[col("POPESTIMATE2024")]);
  const st = STATES[f[col("STNAME")]];
  if (!st || !(pop >= MIN_POP)) continue;
  const name = clean(f[col("NAME")]);
  if (!name) continue;
  const key = `${name}|${st}`;
  if (!best.has(key) || best.get(key)[2] < pop) best.set(key, [name, st, pop]);
}
// places the Census counts as counties or unincorporated places, but job boards name as cities (2020 census counts)
for (const [n, st, pop] of [["Arlington", "VA", 238643], ["Silver Spring", "MD", 81015], ["Columbia", "MD", 104681], ["Bethesda", "MD", 68056],
  ["Reston", "VA", 63226], ["McLean", "VA", 50773]]) if (!best.has(`${n}|${st}`)) best.set(`${n}|${st}`, [n, st, pop]);
const cities = [...best.values()].sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
const names = new Set(cities.map((c) => `${c[0]}, ${c[1]}`));
for (const [k, v] of [...Object.entries(ALIASES), ...Object.entries(ZH)]) {
  // an alias must point at a city in the table (Washington, DC is the one the table spells out)
  if (!names.has(v)) { console.error(`alias ${k} -> ${v} is not in the table`); process.exit(1); }
}
const out = { source: SOURCE, note: "US Census Bureau, public domain. Cities with 10,000+ residents: [name, state, population 2024]. Built by tools/build-us-cities.mjs.", cities, aliases: ALIASES, zh: ZH };
const dest = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "shared", "us-cities.json");
fs.writeFileSync(dest, JSON.stringify(out) + "\n");
// the short forms alone, small enough for the browser (which reads places without the city table): shared/place-aliases.json
fs.writeFileSync(path.join(path.dirname(dest), "place-aliases.json"), JSON.stringify(ALIASES) + "\n");
console.log(`${cities.length} cities, ${fs.statSync(dest).size} bytes -> ${path.relative(process.cwd(), dest)}`);

// ---------------------------------------------------------------- regions (shared/us-regions.json)
// A region is a set of counties (state + county FIPS code); its cities are every place in those counties the Census lists
// (SUMLEV 157 rows: the part of a place inside a county), with no population floor, so Brisbane and Los Altos Hills count.
// The place box and the search read this file; to add a region, add an entry here.
const REGIONS = {
  "bay-area": {
    label: "SF Bay Area", zh: "旧金山湾区", state: "CA", stateName: "California",
    // the nine counties usually meant by "Bay Area" (California FIPS county codes)
    counties: { Alameda: "001", "Contra Costa": "013", Marin: "041", Napa: "055", "San Francisco": "075", "San Mateo": "081", "Santa Clara": "085", Solano: "095", Sonoma: "097" },
    // what a posting's own text may say instead of a city, and a word that rules it out ("Tampa Bay Area")
    // (Postgres regular expressions). Other bays are taken out of the text first, then what is left is read. The browser
    // (web/src/lib/place-text.mjs BAY_STRIP / BAY_MATCH) and the parser carry the same two expressions; a test compares them.
    textStrip: "\\y(tampa|green|monterey|galveston|chesapeake|narragansett|biscayne|sarasota|humboldt|morro|casco|penobscot)\\s+bay(\\s+area)?\\y",
    textMatch: "\\y((sf|san francisco|east|south|north)\\s+)?bay area\\y|\\yeast bay\\y",
    // what the user may type for it (prefixes of these count, from three letters on); the Chinese ones in `zhAliases`
    aliases: ["bay area", "sf bay area", "san francisco bay area"], zhAliases: ["湾区", "旧金山湾区", "三藩市湾区"],
  },
};
const regionOut = {};
for (const [id, r] of Object.entries(REGIONS)) {
  const codes = new Set(Object.values(r.counties));
  const set = new Set();
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const f = line.split(",");
    if (f[col("SUMLEV")] !== "157" || STATES[f[col("STNAME")]] !== r.state || !codes.has(f[col("COUNTY")])) continue;
    const name = clean(f[col("NAME")]);
    if (name && !/^Balance of /.test(name)) set.add(`${name}, ${r.state}`);
  }
  const { counties, ...rest } = r;
  regionOut[id] = { ...rest, counties: Object.keys(counties), cities: [...set].sort() };
  console.log(`${id}: ${regionOut[id].cities.length} cities in ${codes.size} counties`);
}
const rdest = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "shared", "us-regions.json");
fs.writeFileSync(rdest, JSON.stringify({ source: SOURCE, note: "US Census Bureau, public domain: places by county (SUMLEV 157). Built by tools/build-us-cities.mjs.", regions: regionOut }) + "\n");
console.log(`${fs.statSync(rdest).size} bytes -> ${path.relative(process.cwd(), rdest)}`);
