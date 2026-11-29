// Offline classification: document type, subject/topics, category, confidence and the reasons behind them.
const T = (s) => s.split(/\s*,\s*/).filter(Boolean);
export const ONTOLOGY = [
  { subject: "Computer Science", group: "academic", topics: {
    "Networking": T("tcp, ip address, router, routing, packet, protocol, ethernet, dns, http, subnet, bandwidth, osi, lan, wan, switch, firewall, latency, network layer, transport layer, ospf, bgp, wifi, gateway, vlan"),
    "Programming": T("function, variable, algorithm, compiler, python, javascript, java, class, loop, array, recursion, debugging, api, syntax, object oriented, pointer, source code, library, framework, runtime"),
    "Operating Systems": T("kernel, process, thread, scheduling, virtual memory, paging, file system, deadlock, semaphore, mutex, interrupt, context switch, scheduler, cpu burst, system call, page table"),
    "Databases": T("sql, query, database, schema, normalization, transaction, primary key, foreign key, index, join, relational, nosql, acid, tables"),
    "Software Engineering": T("requirements, agile, scrum, uml, design pattern, unit test, version control, git, architecture, deployment, software development, sprint, refactoring"),
    "Security": T("encryption, cipher, vulnerability, authentication, malware, cryptography, threat, attack, authorization, public key, hash function, exploit"),
    "AI & Data": T("machine learning, neural network, training data, dataset, regression, classification, deep learning, model, supervised, clustering, gradient"),
  } },
  { subject: "Mathematics", group: "academic", topics: {
    "Calculus": T("derivative, integral, limit, differentiation, continuity, series, calculus"),
    "Linear Algebra": T("matrix, vector, eigenvalue, determinant, linear transformation, basis, subspace"),
    "Statistics & Probability": T("probability, distribution, variance, hypothesis, standard deviation, random variable, sample, regression, confidence interval"),
    "Discrete Mathematics": T("graph theory, set theory, combinatorics, induction, proof, relation, boolean"),
  } },
  { subject: "Physics", group: "academic", topics: {
    "Mechanics": T("velocity, acceleration, force, momentum, newton, torque, friction, kinetic energy"),
    "Electricity & Magnetism": T("electric field, magnetic field, charge, voltage, capacitor, inductance, maxwell"),
    "Quantum & Modern Physics": T("quantum, photon, wave function, relativity, particle, atom"),
  } },
  { subject: "Chemistry", group: "academic", topics: { "General Chemistry": T("molecule, reaction, compound, element, acid, solution, bond, periodic table, organic, catalyst, mole") } },
  { subject: "Biology", group: "academic", topics: { "Biology": T("cell, dna, gene, protein, organism, evolution, enzyme, species, tissue, genome, bacteria") } },
  { subject: "Engineering", group: "academic", topics: {
    "Electrical Engineering": T("circuit, resistor, transistor, amplifier, signal, microcontroller, voltage, current, impedance, oscilloscope"),
    "Mechanical & Civil": T("stress, strain, beam, thermodynamics, fluid, concrete, structural, load, turbine, welding"),
  } },
  { subject: "Business & Finance", group: "work", topics: {
    "Accounting": T("balance sheet, ledger, invoice, tax, revenue, expense, audit, profit, cash flow, accounts payable, depreciation"),
    "Management & Marketing": T("strategy, marketing, stakeholders, customer, brand, management, sales, project plan, kpi, budget, market share"),
    "Economics": T("inflation, demand, supply, gdp, monetary, fiscal, interest rate, market equilibrium, trade, elasticity"),
  } },
  { subject: "Law & Government", group: "work", topics: { "Law": T("court, contract, plaintiff, clause, statute, liability, legislation, agreement, jurisdiction, article, regulation, hereby") } },
  { subject: "Health & Medicine", group: "reference", topics: {
    "Medicine": T("patient, diagnosis, symptoms, treatment, clinical, medication, dose, disease, therapy, surgery, anatomy"),
    "Nutrition & Fitness": T("nutrition, calories, protein, vitamin, exercise, diet, workout, wellness"),
  } },
  { subject: "History", group: "reference", topics: {
    "World History": T("empire, war, century, revolution, dynasty, ancient, medieval, colonial, treaty, civilization, emperor, kingdom, battle"),
  } },
  { subject: "Literature & Language", group: "reference", topics: {
    "Literature": T("novel, poem, protagonist, narrative, character, author, poetry, verse, plot, metaphor"),
    "Language Learning": T("grammar, vocabulary, pronunciation, verb, noun, sentence, translation, conjugation"),
  } },
  { subject: "Philosophy & Religion", group: "reference", topics: { "Philosophy & Religion": T("philosophy, ethics, theology, scripture, faith, moral, metaphysics, prayer, ethical, belief") } },
  { subject: "Hardware & Devices", group: "manual", topics: {
    "Device Setup": T("installation, power supply, led indicator, reset button, firmware, specifications, warranty, device, wireless, ports, setup"),
    "Router & Networking Gear": T("router, wifi, ssid, wan port, lan port, dhcp, admin password, firmware, modem, access point, port forwarding"),
  } },
  { subject: "Personal & Administrative", group: "personal", topics: {
    "Identity & Records": T("passport, national id, certificate, date of birth, resume, curriculum vitae, insurance, lease, tenant, bank statement, receipt, visa"),
  } },
];
export const ONTOLOGY_PHRASES = [...new Set(ONTOLOGY.flatMap((o) => Object.values(o.topics).flat()).filter((t) => t.includes(" ")))];
const has = (t, re) => re.test(t);
const count = (t, re) => (t.match(re) || []).length;

export function detectType(text, info) {
  const t = String(text || "").slice(0, 60000).toLowerCase();
  const head = t.slice(0, 4000);
  const pages = info.pages || 1;
  const cpp = info.charsPerPage || 0;
  const S = {}; const R = {};
  const add = (k, n, why) => { S[k] = (S[k] || 0) + n; (R[k] = R[k] || []).push(why); };
  if (has(t, /\babstract\b/)) add("Research Paper", 3, "has an Abstract");
  if (has(t, /\b(references|bibliography)\b/) && pages >= 3) add("Research Paper", 2, "has a reference list");
  if (has(t, /\bdoi\b|\bet al\.?\b|\barxiv\b/)) add("Research Paper", 1.5, "cites other work (et al., DOI)");
  if (has(t, /\bkeywords?\s*[:\u2014-]/)) add("Research Paper", 1.5, "lists keywords");
  if (has(t, /\b(methodology|related work|experimental results|literature review)\b/)) add("Research Paper", 1.5, "has paper-style sections");
  if (pages >= 70) add("Book", 2, `is long (${pages} pages)`);
  if (has(t, /\b(chapter\s+(\d+|one|two|three|i{1,3}|iv|v)\b|table of contents|isbn|all rights reserved|published by)/)) add("Book", 2.5, "has chapters / publishing details");
  if (has(head, /\blecture\s*\d+|\bweek\s*\d+|\bunit\s*\d+|\bsyllabus\b|learning objectives|\bcourse\b|\btoday'?s topics?\b/)) add("Lecture Notes", 3, "looks like course material (lecture / week / course)");
  if (has(t, /\bmidterm|\bfinal exam|\bpast paper|\bexam\b.{0,40}\b(questions?|paper)\b|\bquiz\b/)) add("Exam / Quiz", 2.5, "mentions an exam or quiz");
  if (has(t, /\bassignment\b|\bhomework\b|\bdue date\b|\bsubmit\b.{0,30}\b(by|before)\b/)) add("Assignment", 2.5, "reads like an assignment");
  if (has(t, /\b(installation|troubleshooting|user guide|user manual|quick start|getting started|warranty|safety (instructions|warning))\b/)) add("Manual / Guide", 3, "has setup / troubleshooting sections");
  if (count(t, /\bstep\s*\d+\b/g) >= 3) add("Manual / Guide", 2, "has numbered steps");
  if (has(t, /\bhow to\b|\bconfigur(e|ation)\b/)) add("Manual / Guide", 1, "explains how to configure something");
  if (has(t, /\b(executive summary|annual report|quarterly|findings|recommendations|forecast|quarter)\b/)) add("Report", 2.5, "has report-style sections");
  if (has(head, /\b(dear|to whom it may concern)\b/) && has(t, /\b(sincerely|regards|yours faithfully|yours truly)\b/)) add("Letter", 4, "has a greeting and sign-off");
  if (count(t, /_{4,}/g) >= 3 || count(t, /\b(name|date of birth|signature|applicant|please (fill|print|complete))\s*[:_]/g) >= 3) add("Form", 3.5, "has fields to fill in");
  if (has(t, /\b(invoice|receipt|amount due|subtotal|bill to|total due|payment received)\b/)) add("Invoice / Receipt", 3.5, "has invoice / receipt wording");
  if (has(t, /\b(curriculum vitae|work experience|professional summary)\b/) || (has(t, /\beducation\b/) && has(t, /\bskills\b/) && has(t, /\bexperience\b/))) add("Resume / CV", 3.5, "has CV sections");
  if (pages >= 6 && cpp > 0 && cpp < 520) add("Presentation", 2.5, "has many pages with little text (slides)");
  if (info.format && /^(txt|md|markdown)$/.test(info.format) && (info.chars || 0) < 8000) add("Notes", 1.5, "is a short plain-text note");
  if ((info.chars || 0) < 4000 && pages <= 3) add("Notes", 1, "is short");
  const ranked = Object.entries(S).sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return { type: "Document", conf: 0.25, reasons: ["no strong type signals"] };
  const [best, sc] = ranked[0];
  const second = ranked[1] ? ranked[1][1] : 0;
  return { type: best, conf: Math.min(1, (sc / 6) * 0.65 + ((sc - second) / (sc + 0.5)) * 0.35), reasons: R[best] };
}
export function detectSubjects(counts) {
  const rows = [];
  for (const o of ONTOLOGY) {
    let total = 0;
    const topics = [];
    for (const [topic, terms] of Object.entries(o.topics)) {
      let s = 0, matched = 0;
      for (const term of terms) {
        const c = counts.get(term);
        if (c) { s += Math.min(c, 14) * (term.includes(" ") ? 1.6 : 1); matched++; }
      }
      if (s >= 2.5 && matched >= 2) { topics.push({ topic, score: s }); total += s; } else total += s * 0.4;
    }
    if (total > 0) rows.push({ subject: o.subject, group: o.group, score: total, topics: topics.sort((a, b) => b.score - a.score) });
  }
  rows.sort((a, b) => b.score - a.score);
  return rows;
}
export function categorize(type, subject, group) {
  if (type === "Research Paper") return "Research";
  if (type === "Manual / Guide") return "Manuals & Guides";
  if (type === "Book") return subject === "History" ? "History" : "Books & Reading";
  if (["Lecture Notes", "Assignment", "Exam / Quiz"].includes(type)) return "Education";
  if (["Form", "Letter", "Resume / CV"].includes(type)) return "Personal Documents";
  if (type === "Invoice / Receipt") return group === "work" ? "Business" : "Personal Documents";
  if (type === "Report" || group === "work") return "Business";
  if (subject === "Health & Medicine") return "Health & Reference";
  if (subject === "History") return "History";
  if (group === "academic") return type === "Notes" || type === "Presentation" ? "Education" : "Technology";
  if (group === "manual") return "Manuals & Guides";
  if (group === "personal") return "Personal Documents";
  if (subject === "Literature & Language" || subject === "Philosophy & Religion") return "Books & Reading";
  return null;
}
export function classify({ text, info, counts, totalTokens, keywords, learned }) {
  const reasons = [];
  const ty = detectType(text, info);
  const subs = detectSubjects(counts, totalTokens);
  const s1 = subs[0], s2 = subs[1];
  const sc1 = s1 ? s1.score : 0, sc2 = s2 ? s2.score : 0;
  const strength = Math.min(1, sc1 / 16);
  const margin = s1 ? (sc1 - sc2) / (sc1 + 1) : 0;
  let subjectConf = s1 ? 0.6 * strength + 0.4 * margin : 0;
  let category = categorize(ty.type, s1 ? s1.subject : null, s1 ? s1.group : null);
  let learnedCat = null;
  if (learned) {
    let bestC = null, bestS = 0;
    for (const [cat, terms] of Object.entries(learned)) {
      let s = 0;
      for (const k of keywords) s += terms[k] || 0;
      if (s > bestS) { bestS = s; bestC = cat; }
    }
    if (bestC && bestS >= 3) { learnedCat = bestC; reasons.push(`matches documents you filed under \u201C${bestC}\u201D before`); }
  }
  if (learnedCat) { category = learnedCat; subjectConf = Math.max(subjectConf, 0.55); }
  const subjects = subs.filter((r, i) => i === 0 || (r.score >= sc1 * 0.45 && i < 3)).map((r) => r.subject);
  const topics = [];
  for (const r of subs.slice(0, 3)) for (const t of r.topics.slice(0, 3)) if (!topics.includes(t.topic) && t.score >= (r.topics[0] ? r.topics[0].score * 0.3 : 0)) topics.push(t.topic);
  const collections = [];
  const add = (c) => { if (c && !collections.includes(c)) collections.push(c); };
  add(category);
  subjects.forEach(add);
  topics.slice(0, 5).forEach(add);
  if (ty.type === "Lecture Notes") add("Lecture Notes");
  if (/\b(exam|revision|past paper|practice questions|midterm|final)\b/i.test(String(text).slice(0, 20000)) && category === "Education") add("Exam Preparation");
  if (s1) reasons.push(`mentions ${s1.topics.slice(0, 3).map((t) => t.topic).join(", ") || s1.subject} terms`);
  ty.reasons.forEach((r) => reasons.push(r));
  const conf = Math.max(0, Math.min(1, 0.55 * subjectConf + 0.45 * ty.conf));
  const needsReview = !category || conf < 0.38 || (!s1 && ty.conf < 0.5);
  const suggestions = [];
  for (const r of subs.slice(0, 3)) {
    const c = categorize(ty.type, r.subject, r.group);
    if (c && !suggestions.some((x) => x.category === c && x.subject === r.subject)) suggestions.push({ category: c, subject: r.subject });
  }
  if (!suggestions.length) suggestions.push({ category: "Personal Documents", subject: "" }, { category: "Education", subject: "" });
  return { type: ty.type, typeConf: ty.conf, subject: s1 ? s1.subject : "", subjects, topics, category: category || "Unsorted", collections: collections.length ? collections : ["Unsorted"], confidence: conf, reasons, needsReview, suggestions };
}
export const CATEGORIES = ["Education", "Books & Reading", "Technology", "Manuals & Guides", "Research", "Business", "Personal Documents", "History", "Health & Reference", "Unsorted"];
export const TYPES = ["Lecture Notes", "Assignment", "Exam / Quiz", "Research Paper", "Book", "Manual / Guide", "Report", "Letter", "Form", "Presentation", "Invoice / Receipt", "Resume / CV", "Notes", "Document"];
