"""Reading plans: splitting a text, collection, or category into N daily readings for serve.py."""
import re

VERSE_REF = re.compile(r"\d+(?::\d+)?[a-z]?")


def shortLabel(label, n):
    """A book's short name, as shared.js has it: the numeral letter of "Ῥαψῳδία Α", else its number."""
    m = re.search(r"\s(\w{1,2})$", label or "")
    return m[1] if m and not m[1].isdigit() else str(n)


def plan_target(con, target, listed_sql, collection_sql):
    """(title, [(slug, title, cite, books)], text) of a plan's texts, in order."""
    for kind, column in (("category:", "category"), ("collection:", collection_sql)):
        if target.startswith(kind):
            name = target[len(kind):]
            rows = con.execute(f"SELECT slug, title, cite FROM texts WHERE {column} = ? AND {listed_sql} "
                               "ORDER BY sort", (name,)).fetchall()
            if not rows:
                return None
            return name.split(" · ")[0], [(*r, None) for r in rows], rows[0][1] if len(rows) == 1 else None
    m = re.fullmatch(r"([\w-]+)(?::(\d+)(?:-(\d+))?)?", target)
    row = m and con.execute(f"SELECT slug, title, cite FROM texts WHERE slug = ? AND {listed_sql}", (m[1],)).fetchone()
    if not row:
        return None
    if not m[2]:
        return row[1], [(*row, None)], row[1]
    books = (int(m[2]), int(m[3] or m[2]))
    labels = dict(con.execute("SELECT n, label FROM divisions WHERE text = ?", (row[0],)).fetchall())
    if books[0] > books[1] or books[0] not in labels or books[1] not in labels:
        return None
    if len(labels) == 1:
        return row[1], [(*row, None)], row[1]
    span = shortLabel(labels[books[0]], books[0]) if books[0] == books[1] \
        else f"{shortLabel(labels[books[0]], books[0])}–{shortLabel(labels[books[1]], books[1])}"
    return f"{row[1]} {span}", [(*row, books)], row[1]


def plan_units(con, slug, cite):
    """A text's units, in order, that a plan's readings are made of."""
    rows = con.execute("SELECT div, ref, content FROM segments WHERE text = ? AND seq > 0 ORDER BY div, seq",
                       (slug,)).fetchall()
    units, section = [], None
    for book, ref, content in rows:
        ref = ref or ""
        if cite == "section":
            ref = section = ref or section or ""
        named = cite != "verse" or bool(VERSE_REF.fullmatch(ref))
        key = re.sub(r"[a-z]$", "", ref) if cite == "verse" else ref
        last = units[-1] if units else None
        if last and last["book"] == book and (last["key"] == key or not named):
            last.update(last=ref, words=last["words"] + len(content.split()), close=named)
        else:
            units.append({"book": book, "key": key, "first": ref, "last": ref, "words": len(content.split()),
                          "open": named or not last or last["book"] != book, "close": named})
    return units


def plan_part(units, i, j, first_of, last_of):
    """A reading's part, units[i..j] of one text: where the reader shows it (?v=) and its name."""
    u, w = units[i], units[j]
    whole_from = first_of[u["text"], u["book"]] == i
    whole_to = last_of[w["text"], w["book"]] == j
    if u["cite"] == "verse":
        v = f"{u['book']}.{'start' if whole_from else u['first']}-{w['book']}.{'end' if whole_to else w['last']}"
        if whole_from and whole_to:
            span = str(u["book"]) if u["book"] == w["book"] else f"{u['book']}–{w['book']}"
        else:
            p = f"{u['book']}:{u['key']}" if VERSE_REF.fullmatch(u["first"]) else str(u["book"])
            q = w["key"] if u["book"] == w["book"] else f"{w['book']}:{w['key']}"
            span = f"{p}–{q}" if (u["book"], u["key"]) != (w["book"], w["key"]) else p
        label = f"{u['title']} {span}"
    else:
        v = f"{u['first']}-{w['last']}"
        book = shortLabel(u["label"], u["book"]) if u["multi"] else None
        name = " ".join(x for x in (u["title"], book) if x)
        label = name if whole_from and whole_to else f"{name} {u['first']}–{w['last']}"
    return {"text": u["text"], "book": u["book"], "v": v, "label": label}


def split_plan(con, target, days, listed_sql, collection_sql):
    """A plan's readings: [{label, words, parts: [{text, book, v, label}]}], one a day."""
    found = plan_target(con, target, listed_sql, collection_sql)
    if not found:
        return None
    title, texts, one = found
    units = []
    for slug, text_title, cite, books in texts:
        labels = dict(con.execute("SELECT n, label FROM divisions WHERE text = ?", (slug,)).fetchall())
        for u in plan_units(con, slug, cite):
            if not books or books[0] <= u["book"] <= books[1]:
                units.append({**u, "text": slug, "title": text_title, "cite": cite, "label": labels.get(u["book"]),
                              "multi": len(labels) > 1})
    if not units:
        return None
    days = max(1, min(days, len(units)))
    total = sum(u["words"] for u in units)
    before = [0]
    for u in units:
        before.append(before[-1] + u["words"])
    share = total / days
    cuts = [0]
    for k in range(1, days):
        ideal, best = k * share, None
        lo = max(cuts[-1] + 1, 1)
        hi = len(units) - (days - k)
        for i in range(lo, hi + 1):
            if before[i] < ideal - share / 2:
                continue
            if before[i] > ideal + share / 2:
                break
            a, b = units[i - 1], units[i]
            if not (b["open"] and (a["close"] or a["book"] != b["book"] or a["text"] != b["text"])):
                continue
            bonus = 0.5 if a["text"] != b["text"] else 0.3 if a["book"] != b["book"] else 0
            score = abs(before[i] - ideal) / share - bonus
            if best is None or score < best[0]:
                best = (score, i)
        cuts.append(best[1] if best else min(max(lo, round(ideal / share)), hi))
    cuts.append(len(units))
    first_of, last_of = {}, {}
    for i, u in enumerate(units):
        first_of.setdefault((u["text"], u["book"]), i)
        last_of[u["text"], u["book"]] = i
    portions = []
    for a, b in zip(cuts, cuts[1:]):
        parts, names, i = [], [], a
        while i < b:
            u = units[i]
            j = i
            while j + 1 < b and units[j + 1]["text"] == u["text"] and units[j + 1]["book"] == u["book"]:
                j += 1
            parts.append(plan_part(units, i, j, first_of, last_of))
            if u["cite"] == "verse" and names and names[-1][0] == u["text"]:
                names[-1][2] = j
            else:
                names.append([u["text"], i, j])
            i = j + 1
        labels = []
        for k, (text, i, j) in enumerate(names):
            if units[i]["cite"] == "verse":
                name = plan_part(units, i, j, first_of, last_of)["label"]
            else:
                name = next(p["label"] for p in parts if p["text"] == text and p["book"] == units[i]["book"])
            if k and names[k - 1][0] == text:
                name = name[len(units[i]["title"]) + 1:]
            labels.append(name)
        portions.append({"label": " · ".join(labels), "words": before[b] - before[a], "parts": parts})
    return {"title": title, "portions": portions, **({"text": one} if one else {})}
