"use strict";
// Which sections of Monro's Homeric Grammar bear on a word of Homer, worked out from its card's
// parsing (a token's lemma, form, morph, relation and the word it depends on): grammarOf(token)
// -> [[section, what it's on], ...], the nearest to the word first, GRAMMAR_MOST at most.
// Worked out here, not on the server, so that offline has it with nothing more to keep.
const GRAMMAR_MOST = 4;

const grammarPlain = (s) => (s ?? "").normalize("NFD").replace(/[^\p{Script=Greek}]/gu, "").toLowerCase().replace(/ς/g, "σ");

// A preposition's sections: on itself, then with each case.
const GRAMMAR_PREPOSITIONS = {
  ἀμφί: [181, { dative: 182, accusative: 183, genitive: 184 }], περί: [185, { dative: 186, accusative: 187, genitive: 188 }],
  παρά: [189, { dative: 190, accusative: 191, genitive: 192 }], μετά: [193, { dative: 194, accusative: 195, genitive: 196 }],
  ἐπί: [197, { dative: 198, accusative: 199, genitive: 200 }], ὑπό: [201, { dative: 202, accusative: 203, genitive: 204 }],
  πρός: [205, { dative: 206, accusative: 207, genitive: 208 }], ἀνά: [209, { accusative: 210 }],
  κατά: [211, { accusative: 212, genitive: 213 }], διά: [214, { accusative: 215, genitive: 216 }],
  ὑπέρ: [217, { accusative: 218, genitive: 219 }], ἐν: [220, {}], σύν: [221, {}], εἰς: [222, {}], ἐκ: [223, {}],
  ἀπό: [224, {}], πρό: [225, {}], ἀντί: [226, {}],
};
// As they're written, elided and otherwise (plain letters): not ἄν, more often the particle.
const GRAMMAR_PREPOSITION_FORMS = Object.assign(Object.create(null), Object.fromEntries(Object.entries({
  ἀμφί: "αμφι αμφ", περί: "περι", παρά: "παρα παραι παρ", μετά: "μετα μετ μεθ", ἐπί: "επι επ εφ", ὑπό: "υπο υπαι υπ υφ",
  πρός: "προσ προτι ποτι ποτ", ἀνά: "ανα αμ", κατά: "κατα κατ καθ καδ κακ καπ", διά: "δια δι", ὑπέρ: "υπερ υπειρ",
  ἐν: "εν ενι ειν ειν", σύν: "συν ξυν", εἰς: "εισ εσ", ἐκ: "εκ εξ", ἀπό: "απο απ αφ", πρό: "προ", ἀντί: "αντι",
}).flatMap(([lemma, forms]) => forms.split(" ").map((f) => [f, lemma]))));

// Particles, conjunctions and pronouns, by their lemma.
const GRAMMAR_CONDITION = [[291, "εἰ with the subjunctive"], [311, "εἰ with the optative"], [318, "origin of the εἰ clause"]];
const GRAMMAR_NEGATIVE = [[356, "οὐδέ, μηδέ"], [357, "double negation"]];
const GRAMMAR_WORDS = Object.assign(Object.create(null), {
  καί: [[330, "καί"]], τε: [[331, "τε, joining"], [332, "τε in general statements"]],
  δέ: [[333, "δέ"], [334, "δέ of the apodosis"]], ἀλλά: [[336, "ἀλλά, αὐτάρ"]], ἀτάρ: [[336, "ἀλλά, αὐτάρ"]], αὐτάρ: [[336, "ἀλλά, αὐτάρ"]],
  αὖ: [[337, "αὖ, αὖτε"]], αὖτε: [[337, "αὖ, αὖτε"]], ἦ: [[338, "ἦ"]], ἤ: [[340, "ἠέ, ἤ"], [341, "ἠέ, ἤ in questions"]], ἠέ: [[340, "ἠέ, ἤ"], [341, "ἠέ, ἤ in questions"]],
  μέν: [[345, "μέν"]], μήν: [[344, "μήν"]], μάν: [[343, "μάν"]], τοι: [[346, "τοι"]], ἄρα: [[347, "ἄρα"]], γάρ: [[348, "γάρ"]],
  οὖν: [[349, "οὖν"]], δή: [[350, "δή"]], νυ: [[351, "νυ"]], θην: [[352, "θην"]], πέρ: [[353, "περ"]], περ: [[353, "περ"]], γε: [[354, "γε"]],
  οὐ: [[355, "οὐ, οὐκί"], [357, "double negation"]], οὐδέ: GRAMMAR_NEGATIVE, μηδέ: GRAMMAR_NEGATIVE,
  μή: [[358, "μή"], [278, "μή forbidding"], [281, "clauses with μή"]],
  ἄν: [[362, "κεν and ἄν"], [363, "their uses"]], κε: [[362, "κεν and ἄν"], [363, "their uses"]], κεν: [[362, "κεν and ἄν"], [363, "their uses"]],
  εἰ: GRAMMAR_CONDITION, αἰ: GRAMMAR_CONDITION, ἐπεί: [[296, "ἐπεί with the subjunctive"], [309, "ἐπεί with the optative"]], ἐπήν: [[296, "ἐπεί with the subjunctive"]],
  πρίν: [[236, "πρίν with the infinitive"], [297, "πρίν with the subjunctive"], [310, "πρίν with the optative"]], πάρος: [[236, "πάρος with the infinitive"]],
  ἵνα: [[286, "ἵνα with the subjunctive"], [306, "ἵνα with the optative"]], ὅπως: [[285, "ὅπως with the subjunctive"], [306, "ὅπως with the optative"]],
  ὄφρα: [[287, "ὄφρα with the subjunctive"], [307, "ὄφρα with the optative"]], ἕως: [[288, "ἕως with the subjunctive"], [307, "ἕως with the optative"]],
  ὅτε: [[289, "ὅτε with the subjunctive"], [308, "ὅτε with the optative"]], ὁπότε: [[289, "ὁπότε with the subjunctive"], [308, "ὁπότε with the optative"]],
  εὖτε: [[290, "εὖτε"]], ἦμος: [[290, "ἦμος"]], οὕνεκα: [[268, "οὕνεκα"]], ὅτι: [[269, "ὅτι"], [270, "as a conjunction"]],
  ὅς: [[265, "ὅς as a demonstrative"], [267, "relative clauses"], [272, "double relative clauses"]], ὅστις: [[266, "ὅς τε, ὅς τις"]],
  ὅδε: [[249, "ὅδε"]], ἐκεῖνος: [[250, "κεῖνος"]], κεῖνος: [[250, "κεῖνος"]], οὗτος: [[251, "οὗτος"]], αὐτός: [[252, "αὐτός"]],
  ἑός: [[254, "ἑός, ὅς"], [255, "of any person"]],
  τίς: [[248, "interrogatives"]], ἕκαστος: [[170, "ἕκαστος with a plural"]],
});

// Adverbs with a case ("improper prepositions").
const GRAMMAR_NEAR = new Set(("ἄγχι ἐγγύθι ἐγγύς ἄντα ἀντίον πρόσθεν πάροιθεν ὄπισθεν μεσσηγύς ἐντός ἔντοσθεν ἔνδοθεν ἔξω ἐκτός ἔκτοθι ἔκτοσθεν ἔνερθεν "
  + "ἄνευ ἄνευθεν ἄτερ νόσφι νόσφιν ἑκάς ἑκάτερθεν μέσφα πέρην ἀντικρύ ἰθύς τῆλε τηλόθι ὕπαιθα ἕνεκα εἵνεκα ἕκητι ἀπάνευθεν προπάροιθεν").split(" "));
const GRAMMAR_NEAR_PLAIN = new Set([...GRAMMAR_NEAR].map(grammarPlain).flatMap((w) => [w, w.replace(/θεν$/, "θε"), w.replace(/θεν?$/, "θ")]));

// A clause's verb, by the word that brings it in (plain letters): [subjunctive's section, optative's].
const GRAMMAR_CLAUSES = Object.assign(Object.create(null), {
  εἰ: [291, 311, "εἰ αι ην ει"], μή: [281, 303, "μη"], ἵνα: [286, 306, "ινα ιν"], ὡς: [285, 306, "ωσ"], ὅπως: [285, 306, "οπωσ οππωσ"],
  ὄφρα: [287, 307, "οφρα οφρ"], ἕως: [288, 307, "εωσ ειωσ ηοσ ειοσ"], ὅτε: [289, 308, "οτε οτ οθ"], ὁπότε: [289, 308, "οποτε οποτ οπποτε οπποτ οππποθ οπποθ"],
  εὖτε: [290, null, "ευτε ευτ"], ἐπεί: [296, 309, "επει επην"], πρίν: [297, 310, "πριν"], ἠέ: [280, 302, "η ηε"],
});
const GRAMMAR_CLAUSE_OF = Object.assign(Object.create(null), Object.fromEntries(Object.entries(GRAMMAR_CLAUSES)
  .flatMap(([word, [subjunctive, optative, forms]]) => forms.split(" ").map((f) => [f, { word, subjunctive, optative }]))));

// Words that once began with ϝ (his own lists, §§ 390-392, and §§ 394-395's, by lemma).
const GRAMMAR_DIGAMMA = new Map(Object.entries({
  390: "ἄγνυμι ἄναξ ἄνασσα ἀνάσσω ἀρήν ἄρνα ἄστυ ἔαρ ἐαρινός εἰαρινός εἴκοσι εἴκω ἔοικα ἐίσκω εἴκελος ἴκελος ἑκών ἕκητι ἕκηλος ἑκάς ἕκαστος εἴλω ἁλίσκομαι ἅλις ἑλίσσω εἰλύω "
    + "ἔλπω ἔλπομαι ἐλπίς ἔπος εἶπον ἔρδω ἔργον ἐργάζομαι εἴρω ἐρέω ἕννυμι εἷμα ἐσθής ἐμέω ἕσπερος ἑσπέριος ἔτος ἰάχω ἰαχή ἠχή ἠχήεις εἶδον εἴδω εἴδομαι οἶδα εἶδος εἴδωλον ἴον ἴς ἶφι ἴφιος ἴσος ἶσος ἴτυς ἰτέα "
    + "οἶκος οἴκοθεν οἴκοθι οἴκαδε οἰκεύς οἰκέω οἶνος οἶνοψ",
  391: "ἕ ἑός ἁνδάνω ἡδύς ἦδος ἔθω ἦθος ἑκυρός ἕξ ἕκτος ἔτης",
  392: "ἀραιός ἔθνος ἐρύω ἔρρω ἦνοψ ἠρίον Ἴλιος Ἶρος Ἶρις",
  394: "δέος δεινός δείδω δειλός",
  395: "ῥήγνυμι ῥίπτω ῥάκος ῥινός ῥίζα ῥέζω ῥιγέω ῥεῖα",
}).flatMap(([n, words]) => words.split(" ").map((w) => [w, Number(n)])));

function grammarOf(token) {
  const lemma = (token.lemma ?? "").normalize("NFC"), form = grammarPlain(token.form), stem = grammarPlain(lemma);
  const morph = new Set(token.morph ?? []), is = (...names) => names.every((n) => morph.has(n));
  const relation = token.relation ?? "", role = relation.replace(/(_CO|_AP|_PA)+$/, ""), head = grammarPlain(token.head);
  const elided = /[’'᾽ʼ]$/.test(token.form ?? "");
  const found = new Map();
  const add = (n, label) => { if (n && !found.has(n)) found.set(n, label); };
  const digamma = GRAMMAR_DIGAMMA.get(lemma);
  const done = () => {
    if (!digamma || found.has(digamma)) return [...found].slice(0, GRAMMAR_MOST);
    return [...[...found].slice(0, GRAMMAR_MOST - 1), [digamma, { 394: "once began with δϝ", 395: "ϝρ- and initial ῥ" }[digamma] ?? "once began with ϝ"]];
  };

  const preposition = GRAMMAR_PREPOSITIONS[lemma];
  if (preposition && !is("noun")) {
    const [on, cases] = preposition;
    add(on, lemma);
    if (role === "AuxP") for (const [c, n] of Object.entries(cases)) add(n, `with the ${c}`);
    else if (relation) { add(175, "prepositions as adverbs"); add(176, "tmesis"); }
    return done();
  }
  if (GRAMMAR_NEAR.has(lemma) && role === "AuxP") { add(228, "adverbs with a case"); return done(); }
  if (lemma === "ὁ") {
    if (role === "ATR") { add(258, "the article with a noun"); add(260, "with adjectives"); add(261, "defining"); }
    else { add(257, "the article as a pronoun"); add(262, "as a relative"); }
    add(256, "ὁ, ἡ, τό");
    return done();
  }
  if (lemma === "ὡς") {
    if (role === "AuxC") { add(285, "ὡς with the subjunctive"); add(306, "ὡς with the optative"); } else add(265, "ὡς, so");
    return done();
  }
  if (lemma === "μήν" && /^μ[αά]ν/.test(form)) { add(343, "μάν"); return done(); }
  if (GRAMMAR_WORDS[lemma]) { for (const [n, label] of GRAMMAR_WORDS[lemma]) add(n, label); return done(); }

  // Verbs: the clause its mood is in, then how it's made, then what its tense means.
  const past = is("aorist") || is("imperfect") || is("pluperfect");
  if (is("verb") || is("participle") || is("infinitive")) {
    const participle = is("participle"), infinitive = is("infinitive");
    if (is("subjunctive") || is("optative")) {
      const mood = is("subjunctive") ? "subjunctive" : "optative", clause = GRAMMAR_CLAUSE_OF[head];
      const main = role === "PRED" || token.root;
      if (clause?.word === "μή" && main && mood === "subjunctive") add(278, "μή forbidding");
      else if (clause?.[mood] && !main) add(clause[mood], `${clause.word} with the ${mood}`);
      else if (role === "ATR") {
        if (mood === "subjunctive") { add(282, "relative clauses, subjunctive"); add(283, "conditional relatives"); }
        else { add(304, "relative clauses, optative"); add(305, "conditional relatives"); }
      } else if (main) {
        if (mood === "subjunctive") add(275, "the subjunctive in a main clause");
        else { add(299, "the optative in a main clause"); add(300, "with κεν or ἄν"); }
      }
      if (clause?.word === "εἰ" && mood === "subjunctive" && !main) add(292, "with or without κεν");
      if (mood === "optative") add(83, "forms of the optative");
      else if (/(ω|ησ)(μι|ι|ιν)$|ησθα?$/.test(form) && !/ω$/.test(form)) add(82, "-ωμι, -ῃσι, -ῃσθα");
      else if (/(ομεν|ομεσθα|ομεθα|ετε|εται|εαι|ετον|ομαι)$/.test(form)) add(80, "the short-vowel subjunctive");
    } else if (is("imperative")) add(327, "the imperative");
    if (infinitive) {
      if (/^(πριν|παροσ)$/.test(head)) add(236, "infinitive with πρίν, πάρος");
      else if (role === "PRED" || token.root) add(241, "infinitive as imperative");
      else if (role === "SBJ") add(234, "infinitive as subject");
      else add(231, "the infinitive");
      if (/(μεναι|μεν|εναι|ναι|εμεν)$/.test(form)) add(85, "infinitives in -μεναι, -μεν, -ναι");
    }
    if (participle && is("genitive") && role === "ADV") add(246, "genitive absolute");
    if (/σκ(ον|εσ|εν?|ετο|οντο|ομην|εο|ομεν|ετε)$/.test(form) && past && !/σκω$|σκομαι$/.test(stem)) add(49, "iteratives in -σκον");
    if (is("plural", "3rd") && /(αται|ατο)$/.test(form) && !elided) add(5, "3rd plural in -αται, -ατο");
    else if (/σθα$|μεσθα$/.test(form) && !infinitive) add(5, "endings -σθα, -μεσθα");
    if (/[αε]ω$/.test(stem) && (is("present") || is("imperfect")) && /(ημεναι|ηναι|ητην|ημενοσ)$/.test(form)) add(18, "-έω, -άω without the vowel");
    if (/αω$|αομαι$/.test(stem) && /(οω|αα|οωσ|οωντ)/.test(form)) add(55, "-όω, -άα for -άω");
    if (is("aorist")) grammarAorist(form, stem, is, add);
    if (is("perfect")) { if (participle) add(26, "the perfect participle"); add(28, "meaning of the perfect"); add(22, "forms of the perfect"); }
    if (is("pluperfect")) { add(68, "the pluperfect"); add(28, "meaning of the perfect"); }
    if (is("future") || is("future perfect")) { if (is("indicative")) add(326, "the future with κεν"); add(63, "forms of the future"); }
    if (is("imperfect")) { add(71, "meaning of the imperfect"); }
    // (a simple verb beginning with a consonant, its past without ἐ-: a compound's can't be told)
    if (is("indicative") && past && /^[^αεηιουω]/.test(form) && form[0] === stem[0]
        && !/^(κατα|παρα|περι|μετα|δια|προ|συν|καταλ)/.test(stem) && !/σκ(ον|εσ|εν?|ετο|οντο)$/.test(form)) add(69, "the augment left out");
    if (participle) add(243, "uses of the participle");
    if (is("aorist")) { if (participle) add(77, "the aorist participle"); else if (is("indicative")) add(75, "meaning of the aorist"); }
    if (is("present", "indicative")) add(70, "meaning of the present");
    if (is("dual")) add(173, "the dual");
    if (is("middle") && !/μαι$/.test(stem)) add(8, "meaning of the middle");
    return done();
  }

  // Adverbs: how they're made.
  if (is("adverb")) {
    if (GRAMMAR_NEAR.has(lemma)) { add(228, "adverbs with a case"); return done(); }
    if (/θι$/.test(form)) add(109, "adverbs in -θι");
    else if (/θεν$/.test(form)) { add(159, "forms in -θεν"); add(109, "adverbial endings"); }
    else if (/(σδε|νδε|ζε|αδε)$/.test(form)) add(109, "adverbs in -δε, -ζε");
    else if (/ωσ$/.test(form)) { add(160, "adverbs in -ως"); add(110, "case forms as adverbs"); }
    else if (/(ον|α|υ)$/.test(form) && /(οσ|υσ)$/.test(stem)) add(134, "neuter adjectives as adverbs");
    return done();
  }

  // Nouns, adjectives and pronouns: what their case is doing, then its ending.
  const noun = is("noun"), adjective = is("adjective"), governed = GRAMMAR_PREPOSITION_FORMS[head];
  const kase = ["nominative", "genitive", "dative", "accusative", "vocative"].find((c) => morph.has(c));
  if (!noun && !adjective && !is("pronoun") && !is("numeral")) return done();
  if (governed && kase && role !== "ATR") {
    const [on, cases] = GRAMMAR_PREPOSITIONS[governed];
    if (cases[kase]) add(cases[kase], `${governed} with the ${kase}`);
    else add(on, governed);
  } else if (/φιν?$/.test(form) && noun) add(155, "-φι as an instrumental");
  else if (kase === "genitive" && GRAMMAR_NEAR_PLAIN.has(head)) add(228, "adverbs with a case");
  else if (kase === "genitive") {
    if (role === "ATR" && noun) add(147, "the genitive with a noun");
    else if (role === "OBJ") { add(151, "the partitive genitive"); add(152, "the genitive of separation"); }
    else if (role === "ADV") { add(149, "the genitive of place"); add(150, "of time"); add(152, "of separation"); }
  } else if (kase === "dative") {
    if (role === "OBJ" || (role === "ATR" && !adjective)) add(143, "the dative of the person");
    else if (role === "ADV") { add(144, "the instrumental dative"); add(145, "the dative of place"); }
  } else if (kase === "accusative") {
    if (role === "SBJ") add(237, "accusative and infinitive");
    else if (role === "ADV") {
      if (adjective) add(134, "neuter adjectives as adverbs");
      else if (is("pronoun")) add(133, "neuter pronouns as adverbs");
      else { add(137, "the part affected"); add(138, "accusative of time and space"); add(136, "other adverbial accusatives"); }
    } else if (role === "OBJ") { add(140, "the accusative as object"); }
  } else if (kase === "nominative") {
    if (role === "PNOM") add(162, "the nominative in the predicate");
    else if (role === "ExD") add(163, "the nominative as an exclamation");
    else if (role === "SBJ" && is("neuter", "plural")) add(172, "a neuter plural with a singular verb");
  } else if (kase === "vocative") { add(164, "the vocative"); add(92, "its forms"); }

  if (/φιν?$/.test(form) && !is("pronoun") && !/φισ$/.test(stem)) { add(104, "forms in -φι"); add(154, "their uses"); }
  if (/θεν$/.test(form)) add(159, "forms in -θεν");
  if (/^(ἕ|σφεῖς)$/.test(lemma)) add(253, "ἕο, σφε-, reflexive or not");
  if (/^(ἐγώ|σύ|ἕ|σφεῖς)$/.test(lemma)) add(108, "forms of the pronouns");
  if (kase === "genitive" && is("singular")) {
    if (/οιο$/.test(form)) add(98, "the genitive in -οιο");
    else if (/(αο|εω|εωο)$/.test(form)) add(98, "the genitive in -ᾱο, -εω");
  }
  if (kase === "genitive" && is("plural") && /αων$/.test(form)) add(101, "the genitive in -άων");
  if (kase === "dative" && is("plural") && /εσσιν?$|εσσ$/.test(form)) add(102, "the dative in -εσσι");
  if (is("dual")) { add(173, "the dual"); add(103, "its forms"); }
  if (is("comparative") || is("superlative")) { add(122, "meaning of the comparative and superlative"); add(121, "their forms"); }
  if (noun && /[ιυ]δησ$|αδησ$/.test(stem) && /^\p{Lu}/u.test(lemma)) add(117, "patronymics in -ίδης");
  if (is("numeral")) add(130, "the numerals");
  return done();
}

// How an aorist is made.
function grammarAorist(form, stem, is, add) {
  if (is("passive") && !/(το|μην|μεν\w*)$/u.test(form)) {
    add(/θ(η|ε|ω|ει)/.test(form.slice(2)) ? 43 : 42, /θ(η|ε|ω|ει)/.test(form.slice(2)) ? "the aorist in -θην" : "the aorist in -ην");
    add(44, "meaning of the passive aorist");
  } else if (/(βησετο|δυσετο|βησεο|δυσεο|ορσεο|λεξεο|αξετε|οισετε|οισεμεν|οισεμεναι|αξεμεν|αξεμεναι|πελασσετον)$/.test(form) || (/(ικω|ικανω|ικνεομαι)$/.test(stem) && /ιξ(ον|εσ|εν?)$/.test(form))) add(41, "aorists like ἐβήσετο");
  else if (/(κεκλ|πεφραδ|πεπιθ|τετυκ|λελαθ|λελαχ|λελαβ|πεπυθ|κεκαδ|κεχαρ|τεταρπ|αγαγ|ηγαγ|ηραρ|αραρ|αλαλκ|πεφν|δεδα|τεταγ|αμπεπαλ|ηπαφ|ηκαχ|ακαχ|ηνιπαπ|ερυκακ|ενενιπ|πεφιδ)/.test(form)) add(36, "the reduplicated aorist");
  else if (/(τιθημι|διδωμι|ιημι)$/.test(stem)) /κ(α\w*|εν?)$/u.test(form) || /[ηω]κ/.test(form) ? add(15, "aorists in -κα") : add(13, "the athematic aorist");
  else if (/(χεω|σευω|καιω|αλεομαι|αλευομαι|φερω)$/.test(stem) && /(ευα|ευε|εα|ηα|ηε|εικ|εικε|υτο|υντο)/.test(form)) add(15, "aorists like ἔχευα");
  else if (/(βαινω|ιστημι|γιγνωσκω|φθανω|δυω|δυνω|φυω|τλαω|βλωσκω|ολισθανω)$/.test(stem) && !/[σξψ](α|εν?$|αν$)/.test(form)) add(13, "the athematic aorist");
  else if (/(ειπον|επω|λεγω|ερω)$/.test(stem) && /ειπ/.test(form)) add(37, "εἶπον, εἶπα");
  else if (/[σξψ](α|εν?$|ω|ησ?$|ησιν?$|ει|ομεν$|ον$|εται$|ετε$|ομαι$)/.test(form) || /(ειν|ειρ|ειλ|ην|ηλ|ηρ|υν|υρ|ιν|ιλ|αιρ)(α|εν?$|ε$)/.test(form)) {
    if (!/πιπτω$/.test(stem)) add(39, "the aorist in -σα");
  } else if (!/α(σ|ν|το|ντο|μην|μεν)?$/.test(form)) add(31, "the thematic aorist");
}
