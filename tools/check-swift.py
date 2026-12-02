#!/usr/bin/env python3
"""Static checker for the Swift sources: this is NOT a compiler."""
import json
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..", "ios", "App", "App")
ROOT = os.path.abspath(ROOT)

# Symbols provided by the frameworks — never reported as missing.
KNOWN = set("""View Text Image Button Color Path Canvas GraphicsContext Circle Rectangle
Capsule RoundedRectangle LinearGradient ScrollView VStack HStack ZStack
LazyVGrid LazyVStack GridItem Spacer Divider List Section.""".split())

def swift_files():
    out = []
    for base, _, idents in os.walk(ROOT):
        for n in sorted(idents):
            if n.endswith(".swift"):
                out.append(os.path.join(base, n))
    return out

def strip_strings_and_comments(src):
    """Strip strings and comments so prose is never analysed as code."""
    src = re.sub(r'"""(?:.|\n)*?"""', '""', src)
    src = re.sub(r'"(?:\\.|[^"\\\n])*"', '""', src)
    src = re.sub(r'//[^\n]*', '', src)
    src = re.sub(r'/\*(?:.|\n)*?\*/', '', src)
    return src

def check():
    problems = []
    warnings = []
    files = swift_files()
    if not files:
        return ["no Swift file found under " + ROOT], []

    # A dropped folder is the classic Finder accident: dragging one folder
    # onto another replaces it whole instead of merging.
    MINIMUM_SOURCES = 12
    if len(files) < MINIMUM_SOURCES:
        return ([f"only {len(files)} Swift file(s) found, expected at least "
                 f"{MINIMUM_SOURCES} — a folder was probably replaced instead of merged"], [])

    definitions = {}   # name -> [files]
    sources = {}

    for path_ in files:
        raw = open(path_, encoding="utf-8").read()
        code = strip_strings_and_comments(raw)
        sources[path_] = (raw, code)
        filename = os.path.basename(path_)

        # 1. balanced delimiters
        for opening, closing, label in [("{", "}", "braces"),
                                        ("(", ")", "parentheses"),
                                        ("[", "]", "brackets")]:
            a, b = code.count(opening), code.count(closing)
            if a != b:
                problems.append(f"{filename}: unbalanced {label} ({a} vs {b})")

        # 2. type declarations — top level only: a CodingKeys nested in each
        #    Codable struct is the language's own pattern, not a duplicate
        for m in re.finditer(
                r'^(?:@\w+(?:\([^)]*\))?\s+)*(?:public |private |internal |fileprivate )?'
                r'(?:final )?(struct|class|enum|actor|protocol|typealias)\s+(\w+)', code, re.M):
            definitions.setdefault(m.group(2), []).append(filename)

    # 3. doublons de type
    for name, places in sorted(definitions.items()):
        if len(places) > 1:
            problems.append(f"type “{name}” declared {len(places)} times: {', '.join(places)}")

    # 4. types used but never defined
    defined = set(definitions) | KNOWN
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        candidates = set()
        # annotation de type explicite  ": Type" ou "-> Type"
        for m in re.finditer(r'(?::\s*|->\s*)\[?([A-Z]\w+)', code):
            candidates.add(m.group(1))
        # appel de constructeur  Type(
        for m in re.finditer(r'\b([A-Z]\w+)\s*\(', code):
            candidates.add(m.group(1))
        for c in sorted(candidates):
            if c not in defined and not c.startswith(("NS", "UI", "CG", "CA", "AV", "SK", "JS")):
                warnings.append(f"{filename}: “{c}” used but not defined in the project")

    # 5. couleurs d'assets
    assets = os.path.join(ROOT, "Assets.xcassets")
    existing = set()
    if os.path.isdir(assets):
        existing = {d[:-len(".colorset")] for d in os.listdir(assets) if d.endswith(".colorset")}
    for path_, (raw, _) in sources.items():
        for m in re.finditer(r'Color\("([^"]+)"\)', raw):
            if m.group(1) not in existing:
                problems.append(f"{os.path.basename(path_)} : asset couleur « {m.group(1)} » absent")

    # 6. StoreKit identifiers line up
    sk = os.path.join(ROOT, "Bouchees.storekit")
    if os.path.exists(sk):
        d = json.load(open(sk, encoding="utf-8"))
        groupes = d.get("subscriptionGroups", [])
        ids_sk = {s["productID"] for g in groupes for s in g.get("subscriptions", [])}
        ids_swift = set()
        for _, (raw, _) in sources.items():
            ids_swift |= set(re.findall(r'"(ca\.bouchees\.[a-z.]+)"', raw))
        ids_swift = {i for i in ids_swift if i.startswith("ca.bouchees.abo")}
        if ids_sk != ids_swift:
            problems.append(f"StoreKit identifiers diverge — .storekit {sorted(ids_sk)} "
                          f"vs Swift {sorted(ids_swift)}")

    # 7. ambiguous trigonometry — CoreGraphics and the standard library each
    #    expose cos/sin/tan. Mixed with CGPoint they break the build. This is
    #    the mistake that cost a full build.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for m in re.finditer(r'(?<![\w.])(cos|sin|tan|atan2)\s*\(', code):
            line = code[:m.start()].count("\n") + 1
            problems.append(f"{filename}:{line}: bare “{m.group(1)}(” — ambiguous between "
                          f"CoreGraphics and the standard library; use a typed wrapper")

    # 7b. an optional property called without unwrapping it: not a general
    # type check — the checker has no compiler — but this exact shape cost a
    # build.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        src_lines = code.split("\n")
        # Only optionals declared at the top of a type, and only names that
        # are never re-declared as a non-optional elsewhere in the file — a
        # `let x: T` parameter in another struct shadows the property and.
        optionals = set(re.findall(r"(?:private\s+)?var\s+(\w+)\s*:\s*\w+\?", code))
        redeclared = set(re.findall(r"\blet\s+(\w+)\s*:\s*\w+(?!\?)", code))
        optionals -= redeclared
        for ident in optionals:
            for i, l in enumerate(src_lines):
                if not re.search(r"(?<![\w.?!])" + ident + r"\.\w", l):
                    continue
                if re.search(r"(?:guard|if)\b[^\n]*\blet\s+" + ident + r"\b", l):
                    continue
                if re.search(r"\b" + ident + r"[?!]\.", l):
                    continue
                # a guard in the surrounding lines counts
                context = "\n".join(src_lines[max(0, i - 12):i + 1])
                if re.search(r"(?:guard|if)\b[^\n]*\blet\s+" + ident + r"\b", context):
                    continue
                if re.search(r"\bself\." + ident + r"\s*=", context):
                    continue
                problems.append(f"{filename}:{i + 1}: '{ident}' is optional and is called "
                                f"as '{ident}.…' with no guard let, if let, ?. or !")

    # 7c. a style ternary whose two branches are different types: it refuses,
    # and the error it emits points at the whole expression rather than the
    # line — which is why a build can fail with nothing useful in the log.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for i, l in enumerate(code.split("\n"), 1):
            m = re.search(r"\.(foregroundStyle|background|tint|fill)\((\w+) \? ([^:]+) : (\.[a-z]\w*)", l)
            if m and "Color" in m.group(3):
                problems.append(f"{filename}:{i}: style ternary mixes '{m.group(3).strip()}' "
                                f"with '{m.group(4)}' — give both branches the same type")

    # 7d. a `-> some View` whose body is an `if` with no `else` and no
    # `return`.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        src_lines = code.split("\n")
        for i, l in enumerate(src_lines):
            if not re.search(r"\bfunc\s+\w+", l):
                continue
            # gather the declaration up to its opening brace
            decl, j = l, i
            while "{" not in decl and j + 1 < len(src_lines) and j - i < 5:
                j += 1
                decl += " " + src_lines[j]
            if "-> some View" not in decl:
                continue
            before_text = [x.strip() for x in src_lines[max(0, i - 6):i]]
            if any(x.startswith("@ViewBuilder") for x in before_text):
                continue
            indent = len(l) - len(l.lstrip())
            body_lines = []
            for k in range(j + 1, min(j + 60, len(src_lines))):
                if src_lines[k].strip() == "}" and (len(src_lines[k]) - len(src_lines[k].lstrip())) == indent:
                    break
                body_lines.append(src_lines[k])
            text = "\n".join(body_lines)
            if not text.strip():
                continue
            if re.search(r"^\s*return\b", text, re.M):
                continue
            premier = next((x for x in body_lines if x.strip()), "")
            if re.match(r"\s*(if|switch)\b", premier):
                problems.append(f"{filename}:{i + 1}: '-> some View' with an if/switch body and "
                                f"no return — it needs @ViewBuilder directly above the func")

    # SwiftUI memberwise inits take the stored property names exactly, so
    # `AllergenGlyph(id:)` against `let identifier: String` fails — and the
    # error names the parameter it wanted, not the file that called it.
    struct_fields = {}
    struct_defaults = {}
    for path_, (_, code) in sources.items():
        for m in re.finditer(r"struct (\w+): View \{((?:.|\n)*?)\n\}", code):
            ident, body_lines = m.group(1), m.group(2)
            if re.search(r"\binit\s*\(", body_lines):
                continue          # a custom init changes the labels
            # Property wrappers count as init parameters too — @Binding,
            # @State with no default, @Environment — and `var body: some View`
            # is not a field at all.
            fields = set(re.findall(
                r"^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:private\s+)?(?:let|var)\s+(\w+)\s*[:=]",
                body_lines, re.M))
            fields.discard("body")
            # A stored property with a default value makes its argument
            # optional at the call site.
            defaults = set(re.findall(
                r"^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:private\s+)?var\s+(\w+)\s*(?::[^=\n]+)?=",
                body_lines, re.M))
            # A property wrapper supplies its own value too.
            # A wrapped property is out of the memberwise init only when it is
            # private. A public `@State var profile` takes `profile:` as its
            # initial value — ProfileEditor(profile:) is legal Swift.
            wrappers = set(re.findall(
                r"^\s*@(?:State|Environment|FocusState|AppStorage)\b[^\n]*\bprivate\s+(?:var)\s+(\w+)",
                body_lines, re.M)) | set(re.findall(
                r"^\s*@(?:Environment|FocusState)\b[^\n]*\b(?:var)\s+(\w+)",
                body_lines, re.M))
            fields -= wrappers
            # A computed property is not an init parameter: it is followed by
            # `{` on its own line or the next — the same distinction the
            # ViewBuilder rule already makes.
            body_rows = body_lines.split("\n")
            computed = set()
            for idx, lc in enumerate(body_rows):
                mm = re.match(r"\s*(?:private\s+)?var\s+(\w+)\s*:", lc)
                if not mm:
                    continue
                remainder = lc[mm.end():].strip()
                next_line = (body_rows[idx + 1] if idx + 1 < len(body_rows) else "").strip()
                if remainder.endswith("{") or next_line.startswith("{"):
                    computed.add(mm.group(1))
            fields -= computed
            if fields:
                struct_fields[ident] = fields
                struct_defaults[ident] = defaults & fields

    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for i, l in enumerate(code.split("\n"), 1):
            for m in re.finditer(r"\b([A-Z]\w+)\(([^()]*)\)", l):
                ident, args = m.group(1), m.group(2)
                if ident not in struct_fields or not args.strip():
                    continue
                labels = re.findall(r"(?:^|,)\s*(\w+)\s*:", args)
                if len(labels) != len([a for a in args.split(",") if a.strip()]):
                    continue      # a positional argument: not a memberwise init
                unknown = [x for x in labels if x not in struct_fields[ident]]
                if unknown:
                    expected = ", ".join(sorted(struct_fields[ident]))
                    problems.append(f"{filename}:{i}: {ident}({unknown[0]}:) — that struct "
                                    f"declares no '{unknown[0]}'  (it has: {expected})")


                # What stays is the half that works: a label the struct does
                # not declare, which the compiler reports without saying where
                # the wrong call lives. 7f. a call whose argument.
    signatures = {}
    for path_, (_, code) in sources.items():
        for m in re.finditer(r"func (\w+)\(([^)]*)\)", code):
            ident, params = m.group(1), m.group(2)
            if not params.strip():
                continue
            etiquettes = []
            ok = True
            for p_ in [x.strip() for x in params.split(",") if x.strip()]:
                mm = re.match(r"(\w+|_)\s+\w+\s*:", p_) or re.match(r"(\w+)\s*:", p_)
                if not mm:
                    ok = False
                    break
                etiquettes.append(mm.group(1))
            if ok and ident not in signatures:
                signatures[ident] = etiquettes

    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for i, l in enumerate(code.split("\n"), 1):
            # Only calls on `etat` — the app's own state object: without that
            # anchor the rule matches JSONEncoder().encode(x) against a same-
            # named project function and cries wolf.
            for m in re.finditer(r"\betat\.(\w+)\(([^()]*)\)", l):
                ident, args = m.group(1), m.group(2)
                if ident not in signatures or not args.strip():
                    continue
                expected_labels = signatures[ident]
                given = [x.strip().split(":")[0].strip() if ":" in x else "_"
                           for x in args.split(",") if x.strip()]
                if len(given) != len(expected_labels):
                    continue
                for d, at in zip(given, expected_labels):
                    if at == "_" or d == at:
                        continue
                    problems.append(f"{filename}:{i}: {ident}({d}:) — that function expects "
                                    f"'{at}:'  (full labels: {', '.join(expected_labels)})")
                    break

    # 7g. a Sendable struct holding a non-Sendable SwiftUI type:
    # localizedStringKey, Image, Font, AnyView and friends are not Sendable.
    NON_SENDABLE = ["LocalizedStringKey", "AnyView", "UIImage", "UIColor"]
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for m in re.finditer(r"struct (\w+)[^{]*\bSendable\b[^{]*\{((?:.|\n)*?)\n\}", code):
            ident, body_lines = m.group(1), m.group(2)
            line_no = code[:m.start()].count("\n") + 1
            for t in NON_SENDABLE:
                mm = re.search(r"^\s*(?:let|var)\s+(\w+)\s*:\s*" + t + r"\b", body_lines, re.M)
                if mm:
                    problems.append(f"{filename}:{line_no}: struct {ident} is Sendable but stores "
                                    f"'{mm.group(1)}: {t}', which is not — a warning now, "
                                    f"an error in Swift 6")
                    break

    # Only enums used as namespaces (Tone, Layout, Type) are checked, and only
    # static members, so an instance property on a struct is left alone. 7h. a
    # member called on a project enum that the enum does not declare.
    namespaces = {}
    for path_, (_, code) in sources.items():
        for m in re.finditer(r"enum (\w+) \{((?:.|\n)*?)\n\}", code):
            ident, body_lines = m.group(1), m.group(2)
            members = set(re.findall(
                r"^\s*(?:public\s+)?static\s+(?:let|var|func)\s+(\w+)", body_lines, re.M))
            # a case is a member too
            for c in re.findall(r"^\s*case\s+([\w,\s]+)", body_lines, re.M):
                members |= {x.strip().split("(")[0] for x in c.split(",") if x.strip()}
            if members:
                namespaces[ident] = namespaces.get(ident, set()) | members

    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for i, l in enumerate(code.split("\n"), 1):
            for m in re.finditer(r"\b([A-Z]\w+)\.(\w+)\b", l):
                ns, member = m.group(1), m.group(2)
                if ns not in namespaces or member in namespaces[ns]:
                    continue
                # `self` and type-level things are not members
                if member in ("self", "Type", "init", "allCases"):
                    continue
                closest = sorted(namespaces[ns])[:6]
                problems.append(f"{filename}:{i}: {ns}.{member} — that namespace has no "
                                f"'{member}'  (it has: {', '.join(closest)}…)")
                break

    # 7i. strokeBorder on a type-erased shape: anyShape erases that
    # conformance, so the call fails to compile — and the error names the
    # member, not the erasure that caused it.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        src_lines = code.split("\n")
        # names bound to AnyShape in this file
        erased = set(re.findall(r"(?:var|let)\s+(\w+)\s*:\s*AnyShape", code))
        erased |= set(re.findall(r"(\w+)\s*=\s*AnyShape\(", code))
        for i, l in enumerate(src_lines, 1):
            m = re.search(r"\b(\w+)\.strokeBorder\b", l)
            if m and m.group(1) in erased:
                problems.append(f"{filename}:{i}: {m.group(1)}.strokeBorder — that value is "
                                f"AnyShape, which erases InsettableShape; use stroke instead")

    # 7j. a `some View` property passed where a ShapeStyle is required. A
    # gradient IS a ShapeStyle, but `some View` erases that: the opaque type
    # only promises View.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        opaques = set(re.findall(r"(?:var|let)\s+(\w+)\s*:\s*some View", code))
        if not opaques:
            continue
        for i, l in enumerate(code.split("\n"), 1):
            # `context.fill(path, with:)` inside a Canvas takes a Path, not a
            # style — and a local named `body` there is not the view's body.
            if "context.fill" in l or "with:" in l:
                continue
            for m in re.finditer(r"(?:AnyShapeStyle|\.fill)\(\s*(\w+)\s*[,)]", l):
                if m.group(1) in opaques:
                    problems.append(f"{filename}:{i}: '{m.group(1)}' is declared 'some View', "
                                    f"which erases ShapeStyle — give it its concrete type "
                                    f"(LinearGradient, Color…)")

    # 7k. two declarations of the same property in one type: swift reports it
    # as an invalid redeclaration plus three follow-on errors from the
    # Observation macro, none of which name the collision plainly.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        # split into top-level type bodies
        for m in re.finditer(r"^(?:final\s+)?(?:public\s+)?(?:class|struct|enum|actor)\s+(\w+)[^\{]*\{",
                             code, re.M):
            start_at = m.end()
            brace_depth, end_at = 1, len(code)
            for i in range(start_at, len(code)):
                if code[i] == "{": brace_depth += 1
                elif code[i] == "}":
                    brace_depth -= 1
                    if brace_depth == 0: end_at = i; break
            body_lines = code[start_at:end_at]
            # only declarations at this type's own level, not nested ones
            seen = {}
            for d in re.finditer(r"^    (?:@\w+(?:\([^)]*\))?\s+)*"
                                 r"(?:private\(set\)\s+)?(?:private\s+|public\s+)?"
                                 r"(?:static\s+)?(?:var|let)\s+(\w+)\b", body_lines, re.M):
                ident = d.group(1)
                line_no = code[:start_at + d.start()].count("\n") + 1
                if ident in seen:
                    problems.append(f"{filename}:{line_no}: '{ident}' is declared twice in "
                                    f"{m.group(1)} (first at line {seen[ident]})")
                else:
                    seen[ident] = line_no

    # 7l. a hardcoded colour on a view that also carries glass: semantic
    # styles (.primary, .secondary, .tertiary) are the point and are allowed.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        src_lines = code.split("\n")
        for i, l in enumerate(src_lines):
            if ".glass(" not in l and ".glassEffect(" not in l:
                continue
            # walk back over the chain this modifier belongs to
            for j in range(max(0, i - 8), i):
                m = re.search(r"\.foregroundStyle\(\s*\.(white|black)\b", src_lines[j])
                if m and "Text(" in "\n".join(src_lines[max(0, j - 3):j + 1]) + src_lines[j]:
                    problems.append(
                        f"{filename}:{j + 1}: .foregroundStyle(.{m.group(1)}) on text that "
                        f"sits on glass — use .primary and let the material pick the "
                        f"vibrant tone")
                    break

    # 7m: everything that goes INTO the code is written in English.
    ACCENTS = "àâäçèéêëîïôùûœ"
    # The product name, words English borrowed, and French quoted AS DATA —
    # a label example is the thing being described, not prose.
    ALLOWED = ("Bouchées", "Bouchée", "bouchée", "purée", "sauté", "café", "crêpe",
              "Arôme", "François")
    # French quoted AS DATA is the exception, and it is marked rather than
    # guessed: a line ending in `// label text` holds words printed on a
    # Quebec package, which cannot be translated without breaking the match.
    for path_, (raw, _) in sources.items():
        filename = os.path.basename(path_)
        for i, l in enumerate(raw.split("\n"), 1):
            if not any(c in l for c in ACCENTS):
                continue
            if l.rstrip().endswith("// label text"):
                continue
            rest = l
            for word in ALLOWED:
                rest = rest.replace(word, "")
            if any(c in rest for c in ACCENTS):
                problems.append(f"{filename}:{i}: French in the code — "
                                f"everything inside the code is in English")


    # 7n. a safeAreaInset placed inside a NavigationStack: the overlay stops
    # being visible but keeps its hit region, so buttons on the pushed screen
    # are drawn correctly and receive nothing.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        src_lines = code.split("\n")
        nesting = None
        for i, l in enumerate(src_lines, 1):
            if "NavigationStack" in l and "{" in l:
                nesting = 0
            if nesting is None:
                continue
            nesting += l.count("{") - l.count("}")
            if nesting <= 0:
                nesting = None
                continue
            if ".safeAreaInset(edge: .top" in l:
                problems.append(f"{filename}:{i}: safeAreaInset(.top) inside a "
                                f"NavigationStack — it keeps its hit region over every "
                                f"pushed screen; move it outside the stack")

    # 7o. a GeometryReader whose own frame is fed by what it measures. The
    # layout never converged, the main thread spun, and from the outside it
    # looked like the camera had stopped reading barcodes.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        if "GeometryReader" not in code:
            continue
        states = set(re.findall(r"@State private var (\w+): CGFloat", code))
        for ident in states:
            written = re.search(r"\b" + ident + r"\s*=\s*\w+\.size\.(width|height)", code)
            frame_match = re.search(r"\.frame\((?:width|height):\s*" + ident + r"\b", code)
            if written and frame_match:
                line_no = code[:frame_match.start()].count("\n") + 1
                problems.append(f"{filename}:{line_no}: '{ident}' is written from a "
                                f"GeometryReader and used as a frame — that is a "
                                f"layout feedback loop; use a Layout instead")

    # 7p. a large bottom padding on content that already carries a
    # safeAreaInset(.bottom).
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        if ".safeAreaInset(edge: .bottom)" not in code:
            continue
        for m in re.finditer(r"\.padding\(\.bottom,\s*(\d+)\)", code):
            if int(m.group(1)) > 40:
                line_no = code[:m.start()].count("\n") + 1
                problems.append(f"{filename}:{line_no}: padding(.bottom, {m.group(1)}) on "
                                f"content that already has a safeAreaInset(.bottom) — "
                                f"two reservations for one bar")

    # Shadowing is fine. Using the shadowed name as a conformance without
    # qualifying it is not.
    SWIFTUI_NAMES = {"Layout", "View", "Shape", "Animation", "Alignment", "Color",
                     "Font", "Image", "Text", "Group", "Section", "List", "Label",
                     "Gesture", "Edge", "Axis", "Material", "Visibility"}
    shadowed = set()
    for path_, (_, code) in sources.items():
        for m in re.finditer(r"^(?:final\s+)?(?:public\s+)?(?:struct|enum|class|protocol)\s+(\w+)",
                             code, re.M):
            if m.group(1) in SWIFTUI_NAMES:
                shadowed.add(m.group(1))

    if shadowed:
        for path_, (_, code) in sources.items():
            filename = os.path.basename(path_)
            for i, l in enumerate(code.split("\n"), 1):
                m = re.search(r"^(?:final\s+)?(?:public\s+)?(?:struct|class|enum)\s+\w+\s*:\s*([\w, ]+)\{?", l)
                if not m:
                    continue
                for conf in [c.strip() for c in m.group(1).split(",")]:
                    if conf in shadowed:
                        problems.append(f"{filename}:{i}: conforming to '{conf}', which this "
                                        f"project also defines — write SwiftUI.{conf} or the "
                                        f"compiler picks the local one")

    # Extending past the bar switches it off — which is what left the clock
    # unreadable over a scrolling list. So the modifier is allowed on a file
    # that draws a hero photo, and nowhere else.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        if "ignoresSafeArea(.container, edges: .top)" not in code:
            continue
        photo = ("heroPhoto" in code or "detailPhoto" in code
                 or "CameraPreview" in code)
        if not photo:
            line_no = code[:code.find("ignoresSafeArea(.container, edges: .top)")].count("\n") + 1
            problems.append(f"{filename}:{line_no}: ignoresSafeArea(.top) with no "
                            f"full-bleed image — it switches off the scroll edge "
                            f"effect and the status bar stops being legible")

    # Calling `TopBar(bar: bar())` therefore hands a value where a closure is
    # expected — and the error talks about the generic parameter, not about
    # the attribute that caused it.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        # types that declare a @ViewBuilder stored property, and its name
        builders = {}
        for m in re.finditer(r"(?:struct|final class|class)\s+(\w+)[^{]*\{((?:.|\n)*?)\n\}",
                             code):
            for d in re.finditer(r"@ViewBuilder\s+(?:var|let)\s+(\w+)\s*:", m.group(2)):
                builders.setdefault(m.group(1), set()).add(d.group(1))

        for _, (other_source, _) in sources.items():
            for typ, props in builders.items():
                for prop in props:
                    for m in re.finditer(re.escape(typ) + r"\s*\(\s*" + re.escape(prop)
                                         + r"\s*:\s*([^)]*)\)", other_source):
                        arg = m.group(1).strip()
                        if arg and not arg.startswith("{"):
                            line_no = other_source[:m.start()].count("\n") + 1
                            problems.append(
                                f"{filename}:{line_no}: {typ}({prop}:) is given a value, but "
                                f"'{prop}' is @ViewBuilder — the initialiser expects a "
                                f"closure; drop the attribute or pass a closure")

    # 7t. more than one NavigationStack in the app: screens are content.
    PRESENTED = ("ProfileEditor", "PaywallScreen", "SubstitutionRuleSheet",
                  "ChildPickerSheet", "SearchSheet", "TagFlow")
    stacks = []
    for path_, (_, code) in sources.items():
        if "TabView" in code:
            continue
        for m in re.finditer(r"NavigationStack\s*[({]", code):
            before_text = code[:m.start()]
            owners = re.findall(r"(?:^|\n)(?:private )?(?:struct|final class|class) (\w+)",
                                  before_text)
            if owners and owners[-1] in PRESENTED:
                continue
            line_no = before_text.count("\n") + 1
            stacks.append(f"{os.path.basename(path_)}:{line_no}")
    if len(stacks) > 1:
        problems.append("more than one NavigationStack: " + ", ".join(stacks) +
                        " — a stack resets the safe area, so the tab bar inset "
                        "stops reaching the content; keep one at the root")

    # Every other file then failed with "cannot find type Route in scope" —
    # and the real cause, one level of nesting, was never named. 7u. a type
    # used across files but declared inside another type.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        src_lines = code.split("\n")
        brace_depth = 0
        for i, l in enumerate(src_lines, 1):
            m = re.match(r"\s+(?:public )?(?:enum|struct|final class|class|protocol) (\w+)", l)
            if m and brace_depth > 0 and not l.startswith("    private"):
                ident = m.group(1)
                # used from another file?
                # Used UNQUALIFIED elsewhere is the failure. A qualified use
                # — AppState.ProfileTally — is exactly what nesting is for.
                bare = re.compile(r"(?<![.\w])" + re.escape(ident) + r"\b")
                elsewhere = any(bare.search(c) for p2, (_, c) in sources.items()
                               if p2 != path_)
                if elsewhere and len(ident) > 3:
                    problems.append(f"{filename}:{i}: '{ident}' is declared inside another "
                                    f"type but used from other files — nesting makes it "
                                    f"Outer.{ident}, which nothing else can see")
            brace_depth += l.count("{") - l.count("}")

    # 7v. a unicode escape without braces: `\\u00e9` is not an escape at all,
    # and the compiler says "expected hexadecimal code in braces" three times
    # for one line without naming the missing braces.
    for path_, (raw, _) in sources.items():
        filename = os.path.basename(path_)
        for i, l in enumerate(raw.split("\n"), 1):
            for m in re.finditer(r"\\u(?!\{)([0-9a-fA-F]{2,})", l):
                problems.append(f"{filename}:{i}: '\\u{m.group(1)}' has no braces — "
                                f"Swift needs \\u{{{m.group(1)}}}, or write the "
                                f"character itself")

    # 7w. a guessed top inset: a Dynamic Island occupies 59, a notch a
    # different number, an iPad another — so any large constant there is a
    # height someone guessed.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        if "ignoresSafeArea" not in code:
            continue
        #     Only where it is a BAR being positioned: a padding that follows
        #     the pill, a title or a toolbar row. Spacing between sections of
        #     content is a different thing and legitimately large.
        for m in re.finditer(r"\.padding\(\.top,\s*(\d+)\)", code):
            if int(m.group(1)) <= 30:
                continue
            before_text = code[max(0, m.start() - 400):m.start()]
            has_bar = any(k in before_text for k in ("CookingContextHeader", "softTopBar",
                                             "topBar", "MessageBanner", "toolbar"))
            if not has_bar:
                continue
            line_no = code[:m.start()].count("\n") + 1
            problems.append(f"{filename}:{line_no}: padding(.top, {m.group(1)}) in a file "
                            f"that ignores the safe area — that is a guessed status bar "
                            f"height; let the safe area supply it")

    # 7x. a fading gradient with horizontal margins: the moment it has side
    # padding its edges become a visible box — which is what put an outline
    # under "Start cooking" and above the tab bar.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        src_lines = code.split("\n")
        for i, l in enumerate(src_lines, 1):
            if "LinearGradient" not in l:
                continue
            window = "\n".join(src_lines[max(0, i - 6):i + 2])
            if "Tone.canvas" not in window:
                continue
            if re.search(r"\.padding\(\.horizontal,\s*\d+\)", window):
                problems.append(f"{filename}:{i}: a canvas fade with horizontal padding — "
                                f"its edges draw a box; a fade must span the screen")

    # 7y. a .sheet attached to the Button that triggers it: so the first tap
    # set the flag, the view was recreated, the fresh @State came back false,
    # and the sheet never opened.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        src_lines = code.split("\n")
        for i, l in enumerate(src_lines, 1):
            if ".sheet(isPresented:" not in l and ".sheet(item:" not in l:
                continue
            # Walk back over the UNBROKEN modifier chain — consecutive lines
            # starting with a dot — and look at what it hangs off.
            j = i - 2
            while j >= 0 and src_lines[j].strip().startswith("."):
                j -= 1
            if j < 0:
                continue

            # More closing braces than that means a List or a Section ended,
            # and the sheet correctly belongs to the screen.
            base_indent = len(src_lines[j]) - len(src_lines[j].lstrip())
            if not src_lines[j].strip().startswith("}"):
                continue
            owner = None
            for k in range(j - 1, max(-1, j - 30), -1):
                indent = len(src_lines[k]) - len(src_lines[k].lstrip())
                if indent == base_indent and re.match(r"\s*Button\s*[({]", src_lines[k]):
                    owner = k
                    break
                if indent < base_indent:
                    break
            if owner is None:
                continue

            problems.append(f"{filename}:{i}: a .sheet on the Button that opens it — "
                            f"if that button gets rebuilt the flag is lost and the "
                            f"first tap does nothing; move it to a stable ancestor")

    # 7z. a property read off a model that does not declare it: it did NOT
    # catch `product.image` and `product.traceTags` — reads, not calls — so
    # four invented members reached the compiler.
    modeles = {}
    for path_, (_, code) in sources.items():
        for m in re.finditer(r"\nstruct (\w+): [^\n]*(?:Codable|Sendable)[^\n]*\{"
                             r"((?:\n    (?:let|var) [^\n]*)+)", code):
            fields = set(re.findall(r"(?:let|var) (\w+)", m.group(2)))
            modeles[m.group(1)] = fields

    # Computed properties live in extensions and in the rest of the body, so
    # the stored-property list alone is not the type's surface. Everything
    # declared anywhere for that type counts.
    for path_, (_, code) in sources.items():
        for ident in list(modeles):
            for m in re.finditer(r"extension " + ident + r"\b[^\n]*\{"
                                 r"((?:.|\n)*?)\n\}", code):
                modeles[ident] |= set(re.findall(r"(?:let|var|func) (\w+)", m.group(1)))
            for m in re.finditer(r"\nstruct " + ident + r":[^\n]*\{((?:.|\n)*?)\n\}", code):
                modeles[ident] |= set(re.findall(r"(?:let|var|func) (\w+)", m.group(1)))

    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for ident, fields in modeles.items():
            # find locals typed as this model, then check what is read off them
            for var in set(re.findall(r"(?:let|var) (\w+): " + ident + r"\??\b", code)):
                for m in re.finditer(r"\b" + var + r"\??\.(\w+)", code):
                    member = m.group(1)
                    if member in fields or member in ("self",):
                        continue
                    # methods and protocol members are not stored properties
                    after_text = code[m.end():m.end() + 1]
                    if after_text == "(":
                        continue
                    line_no = code[:m.start()].count("\n") + 1
                    problems.append(f"{filename}:{line_no}: {var}.{member} — {ident} "
                                    f"declares no '{member}'  (it has: "
                                    f"{', '.join(sorted(fields))})")

    # 7aa. glass INSIDE a Button's label: inside a label it sits between the
    # finger and the button, so the control needs two taps — measured four
    # times on the detail screen, then again on the pill and on search.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for m in re.finditer(r"\blabel:\s*\{", code):
            brace_depth = 0
            i = m.end() - 1
            for j in range(i, min(len(code), i + 2400)):
                if code[j] == "{":
                    brace_depth += 1
                elif code[j] == "}":
                    brace_depth -= 1
                    if brace_depth == 0:
                        if re.search(r"\.glass\(", code[i:j]):
                            line_no = code[:m.start()].count("\n") + 1
                            problems.append(
                                f"{filename}:{line_no}: .glass() inside a label: "
                                f"block — a glass container swallows the first "
                                f"touch; put it on the Button instead")
                        break

    # 7ab. an overlay that expands with state: `.overlay { if expanded { … }
    # }` draws ON TOP without reserving height, so the revealed content lands
    # across whatever is below it.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for m in re.finditer(r"\.overlay\s*(?:\([^)]*\)\s*)?\{", code):
            brace_depth = 0
            i = m.end() - 1
            for j in range(i, min(len(code), i + 1600)):
                if code[j] == "{":
                    brace_depth += 1
                elif code[j] == "}":
                    brace_depth -= 1
                    if brace_depth == 0:
                        body_lines = code[i:j]
                        # a state-driven reveal, not a static decoration A
                        # badge inside a FIXED-HEIGHT container reserves
                        # nothing because nothing needs reserving — the frame.
                        revealed = re.search(r"\bif\s+(?:show|expand|open|reveal)\w*\b",
                                           body_lines, re.I)
                        if revealed and len(body_lines) > 120:
                            line_no = code[:m.start()].count("\n") + 1
                            problems.append(
                                f"{filename}:{line_no}: an .overlay that appears on "
                                f"state — an overlay reserves no height, so what "
                                f"it reveals lands across the content below; put "
                                f"it in the layout")
                        break

    # Deleting `chips(...)` left one call behind in a branch nothing had
    # exercised, and the checker reported clean — it verified struct members
    # and initialisers, never free calls inside a file.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for m in re.finditer(r"(?<![.\w])(\w+)\s*\(", code):
            ident = m.group(1)
            if ident[0].isupper() or len(ident) < 4:
                continue
            # Swift keywords that take a parenthesis and are not helpers.
            # `return (a, b)` and `guard (…)` are keywords before a tuple or a
            # parenthesised expression, not calls.
            if ident in ("init", "self", "super", "some", "type", "deinit",
                       "subscript", "throws", "rethrows", "await", "async",
                       "repeat", "defer", "catch", "where", "case", "return",
                       "guard", "if", "while", "switch", "for", "in", "try"):
                continue
            # Free functions the frameworks provide. A name declared nowhere
            # in the file is normal for these; the rule is about OUR helpers.
            if ident in ("withAnimation", "modifier", "sqrt", "round", "floor",
                       "ceil", "sin", "cos", "atan2", "pow", "zip", "stride",
                       "dump", "assert", "precondition", "fatalError",
                       "withCheckedContinuation", "withTaskGroup",
                       "unsafeBitCast", "type", "String", "localized",
                       # compiler directives, not calls
                       # SwiftUI methods used unqualified inside an extension
                       # Swift syntax that looks like a call
                       "selector", "keyPath", "available", "file", "line",
                       "navigationDestination", "toolbar", "searchable",
                       "overlay", "background", "padding", "frame",
                       "safeAreaBar",
                       "canImport", "available", "compiler", "targetEnvironment",
                       "swift", "os", "arch"):
                continue
            # declared anywhere in this file, private or not?
            if re.search(r"\bfunc " + re.escape(ident) + r"\s*[(<]", code):
                continue
            # a local closure or a parameter with this name?
            if re.search(r"\b(?:let|var)\s+" + re.escape(ident) + r"\b", code):
                continue
            if re.search(r"\b" + re.escape(ident) + r"\s*:\s*\(", code):
                continue
            # only flag names that LOOK like this file's own helpers: they
            # appear exactly once, as a call, and nowhere else
            if len(re.findall(r"\b" + re.escape(ident) + r"\b", code)) != 1:
                continue
            line_no = code[:m.start()].count("\n") + 1
            problems.append(f"{filename}:{line_no}: {ident}(…) is called but declared "
                            f"nowhere in this file — a helper that was deleted "
                            f"while a call survived")

    # Only the authorised branch held a camera preview, which is greedy by
    # nature; the other two sized themselves to their text.
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for m in re.finditer(r"switch\s+(\w*[Aa]uthoriz\w*|\w*[Pp]ermission\w*)\s*\{",
                             code):
            # the closing brace of the switch
            brace_depth = 0
            i = m.end() - 1
            end_at = None
            for j in range(i, min(len(code), i + 1200)):
                if code[j] == "{":
                    brace_depth += 1
                elif code[j] == "}":
                    brace_depth -= 1
                    if brace_depth == 0:
                        end_at = j
                        break
            if end_at is None:
                continue
            # a frame in the 300 characters that follow?
            after_text = code[end_at:end_at + 300]
            if "maxHeight: .infinity" not in after_text:
                line_no = code[:m.start()].count("\n") + 1
                problems.append(f"{filename}:{line_no}: a permission switch with no "
                                f"frame(maxHeight: .infinity) after it — a branch "
                                f"that sizes to its text lets the tab bar rise "
                                f"into the middle of the screen")

    # `Tab`, `TabView(selection:content:)` and `tabBarMinimizeBehavior` were
    # written against a project whose deploymentTarget is iOS 17. The table is
    # what this project actually uses.
    RECENT_APIS = {
        # symbol            first available
        "Tab(":                     18,
        "tabBarMinimizeBehavior":   26,
        "tabViewBottomAccessory":   26,
        "glassEffect":              26,
        "GlassEffectContainer":     26,
        "scrollEdgeEffect":         26,
        "safeAreaBar":              26,
        "ConcentricRectangle":      26,
        "matchedTransitionSource":  18,
        "navigationTransition":     18,
        "backgroundExtensionEffect": 26,
        "symbolColorRenderingMode": 26,
    }

    target = 17
    project = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "ios", "project.yml")
    if os.path.exists(project):
        m = re.search(r"iOS:\s*['\"]?(\d+)", open(project, encoding="utf-8").read())
        if m:
            target = int(m.group(1))

    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        # the line ranges covered by an availability gate
        protected = set()
        for m in re.finditer(r"(?:if\s+#available\(iOS\s+(\d+)|@available\(iOS\s+(\d+))",
                             code):
            version = int(m.group(1) or m.group(2))
            start_at = code[:m.start()].count("\n") + 1
            # the gate covers its block; approximate by brace depth
            brace_depth, end_at = 0, start_at
            brace_seen = False
            for j in range(m.end(), len(code)):
                if code[j] == "{":
                    brace_depth += 1; brace_seen = True
                elif code[j] == "}":
                    brace_depth -= 1
                    if brace_seen and brace_depth <= 0:
                        end_at = code[:j].count("\n") + 1
                        break
            for line_no in range(start_at, end_at + 2):
                protected.add((line_no, version))

        for symbol, required in RECENT_APIS.items():
            if required <= target:
                continue
            for m in re.finditer(re.escape(symbol), code):
                line_no = code[:m.start()].count("\n") + 1
                # inside a comment?
                line_start = code.rfind("\n", 0, m.start()) + 1
                before_text = code[line_start:m.start()]
                if "//" in before_text or "*" in before_text.strip()[:2]:
                    continue
                covered = any(l == line_no and v >= required for l, v in protected)
                if not covered:
                    problems.append(f"{filename}:{line_no}: {symbol} needs iOS "
                                    f"{required}, the deployment target is {target} "
                                    f"— wrap it in `if #available(iOS {required}, *)` "
                                    f"or mark the property @available")

    # 7af. a @Binding whose type contradicts the @State it is bound to. The
    # root holds `@State private var path = NavigationPath()` and a modifier
    # declared `@Binding var path: [Route]`.
    KNOWN_TYPES = {
        "NavigationPath()": "NavigationPath",
        "[]": None,          # ambiguous, skip
    }
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        states = {}
        for m in re.finditer(r"@State\s+(?:private\s+)?var\s+(\w+)\s*=\s*([A-Z]\w*)\(\)",
                             code):
            states[m.group(1)] = m.group(2)
        for m in re.finditer(r"@Binding\s+var\s+(\w+)\s*:\s*([^\n=]+)", code):
            ident, declared_type = m.group(1), m.group(2).strip()
            expected_type = states.get(ident)
            if expected_type and expected_type not in declared_type:
                line_no = code[:m.start()].count("\n") + 1
                problems.append(f"{filename}:{line_no}: @Binding var {ident}: {declared_type} "
                                f"— but @State var {ident} in this file is "
                                f"{expected_type}. The binding cannot convert")

    # 7ag: text() takes a LocalizedStringKey; String(localized:) takes a
    # String.LocalizationValue.
    key_names = set()
    for path_, (_, code) in sources.items():
        for m in re.finditer(r"(?:^|\n)\s*(?:public\s+)?(?:static\s+)"
                             r"let\s+(\w+)\s*:\s*\[?LocalizedStringKey\]?", code):
            key_names.add(m.group(1))

    if key_names:
        for path_, (_, code) in sources.items():
            filename = os.path.basename(path_)
            for m in re.finditer(r"String\(localized:\s*([^)]*)\)", code):
                arg = m.group(1)
                for ident in key_names:
                    if re.search(r"\b[A-Z]\w*\." + re.escape(ident) + r"\b", arg):
                        line_no = code[:m.start()].count("\n") + 1
                        problems.append(f"{filename}:{line_no}: String(localized:) is given "
                                        f"{ident}, declared LocalizedStringKey — it wants a "
                                        f"String.LocalizationValue. Text() takes the key; "
                                        f"String(localized:) does not")
                        break

    # 8. properties that shadow a UIKit member. A `var layer` on a UIView
    #    subclass makes the getter call itself and fails the build — exactly
    #    the mistake a blind rename introduces.
    SHADOWED = ["layer", "frame", "bounds", "view", "window", "subviews",
                "superview", "tag", "alpha", "isHidden", "backgroundColor",
                "contentMode", "transform", "center"]
    for path_, (_, code) in sources.items():
        filename = os.path.basename(path_)
        for m in re.finditer(r"class\s+\w+\s*:\s*(UIView|UIViewController|UIControl|UILabel)\b", code):
            tail = code[m.end():m.end() + 1200]
            for prop in SHADOWED:
                if re.search(r"(?<!override )\bvar\s+" + prop + r"\s*:", tail):
                    problems.append(f"{filename}: 'var {prop}' shadows a {m.group(1)} member — "
                                    f"rename it, or mark it override")

    # 9. exactly one @main
    mains = [os.path.basename(c) for c, (_, code) in sources.items() if re.search(r'^@main', code, re.M)]
    if len(mains) != 1:
        problems.append(f"exactly one @main is required, found {len(mains)}: {mains}")

    # 10. missing imports for the frameworks in use
    needs = {
        "SwiftUI": r'\b(View|Color|Text|VStack|Canvas)\b',
        "AVFoundation": r'\bAVCapture',
        "StoreKit": r'\b(Product|AppStore|VerificationResult)\b',
        "JavaScriptCore": r'\bJSContext\b',
        "UIKit": r'\b(UIView|UIScreen|UIApplication|UINotificationFeedbackGenerator)\b',
        "Observation": r'@Observable',
    }
    for path_, (raw, code) in sources.items():
        imports = set(re.findall(r'^import\s+(\w+)', raw, re.M))
        filename = os.path.basename(path_)
        for module, pattern in needs.items():
            if re.search(pattern, code) and module not in imports:
                # SwiftUI sometimes re-exports; warn without blocking
                level = problems if module in ("JavaScriptCore", "StoreKit", "AVFoundation") else warnings
                level.append(f"{filename}: uses {module} without importing it")

    problems += non_exhaustive_switches()
    problems += comments_off_rule()
    problems += fixed_sizes()
    problems += viewbuilder_with_return()
    problems += await_in_autoclosure()
    problems += double_view_builder()
    problems += api_outside_sdk()
    problems += custom_views_not_found()
    problems += orphan_modifier()
    return problems, warnings


def orphan_modifier():
    """`private` or `static` left alone on a line, or followed by a comment:
    a replacement that cut a declaration in two. The compiler reports it as
    a duplicate modifier three lines later."""
    out = []
    for path in swift_files():
        for i, line in enumerate(open(path, encoding="utf-8").read().split("\n"), 1):
            if re.match(r"^\s*(?:private|fileprivate|internal|public|static|final)\s*(?://|/\*|$)", line):
                out.append(f"{os.path.basename(path)}:{i}: a modifier with nothing after it — a declaration was cut in two")
    return out


def custom_views_not_found():
    """A call like `StepHeader(label:…, back:…)` — capitalised, with at least
    one argument label — that no file declares. Framework types take
    labelled arguments too, so the names SwiftUI and Foundation ship are
    listed; anything else must exist in the project. Blocking: a warning on
    this went unread for three builds."""
    swift_paths = swift_files()
    declared_names = set()
    for path in swift_paths:
        declared_names |= set(re.findall(r"\b(?:struct|class|enum|actor|typealias|protocol)\s+([A-Z]\w+)",
                                   open(path, encoding="utf-8").read()))
    frameworks = set("""Text Image Button VStack HStack ZStack LazyVStack LazyHStack LazyVGrid LazyHGrid GridItem
        ScrollView List Section Group ForEach NavigationStack NavigationLink Spacer Divider Circle Capsule
        Rectangle RoundedRectangle Color LinearGradient RadialGradient AngularGradient Path Toggle Picker
        TextField SecureField Label ProgressView Link Menu EmptyView AnyView AnyShape GeometryReader
        Task Date Calendar URL URLRequest URLSession JSONDecoder JSONEncoder Data String Int Double CGFloat
        CGPoint CGSize CGRect Set Array Dictionary UUID UIImage UIColor UIFont UIImpactFeedbackGenerator
        UINotificationFeedbackGenerator UIPanGestureRecognizer DragGesture TapGesture LongPressGesture
        Animation Font Angle UnitPoint EdgeInsets Binding State NotificationCenter Locale TimeZone
        DateFormatter NumberFormatter DateComponents UserDefaults Product Transaction AppStore
        AttributedString CharacterSet IndexSet Range ClosedRange StrokeStyle Gradient Shadow
        TabView Form Stepper Slider ContentUnavailableView ShareLink TextEditor DatePicker TimelineView
        UNMutableNotificationContent UNCalendarNotificationTrigger UNNotificationRequest UNUserNotificationCenter
        AVCaptureSession AVCaptureDevice AVCaptureVideoPreviewLayer AVCaptureMetadataOutput AVCaptureDeviceInput
        Measurement UnitVolume UnitMass AnyShapeStyle Material ImageRenderer Symbol ProposedViewSize
        Alert Sheet Toolbar ToolbarItem ToolbarItemGroup KeyboardShortcut EventModifiers
        Tab TabSection Table TableColumn Chart NavigationSplitView Grid GridRow ViewThatFits
        AsyncImage VideoPlayer Map Marker Annotation ColorPicker Gauge SearchField
        ConcentricRectangle""".split())
    out = []
    for path in swift_paths:
        # Line comments first, without DOTALL — with it, the first // ate the
        # rest of the file and the rule inspected nothing.
        code = open(path, encoding="utf-8").read()
        code = re.sub(r"/\*.*?\*/", "", code, flags=re.S)
        code = re.sub(r"//[^\n]*", "", code)
        code = re.sub(r'"(?:[^"\\]|\\.)*"', '""', code)
        for m in re.finditer(r"(?<![\w.])([A-Z]\w+)\s*\(\s*\w+\s*:", code):
            ident = m.group(1)
            if ident in declared_names or ident in frameworks:
                continue
            if ident.startswith(("UI", "NS", "CG", "CA", "AV", "SK", "UN", "CF", "OS")):
                continue
            line_no = code[:m.start()].count("\n") + 1
            out.append(f"{os.path.basename(path)}:{line_no}: {ident}(…) is called but no file declares a type named {ident}")
    return out


def api_outside_sdk():
    """`#available` guards the RUNTIME, not the SDK: a symbol newer than the
    SDK the project builds against does not exist at compile time. The
    workflow pins Xcode, so anything past that version cannot be referenced."""
    sdk_ceiling = 26
    out = []
    for path in swift_files():
        for i, src_line in enumerate(open(path, encoding="utf-8").read().split("\n"), 1):
            m = re.search(r"#available\(iOS (\d+)", re.sub(r"//.*", "", src_line))
            if m and int(m.group(1)) > sdk_ceiling:
                out.append(f"{os.path.basename(path)}:{i}: #available(iOS {m.group(1)}) — the SDK is {sdk_ceiling}, so that symbol does not exist at compile time")
    return out


def double_view_builder():
    """Two @ViewBuilder on one declaration: Swift refuses a second result
    builder attribute. Happens when an edit inserts a doc comment and its
    attribute above an existing pair."""
    out = []
    for path in swift_files():
        lines = open(path, encoding="utf-8").read().split("\n")
        for i, l in enumerate(lines):
            if l.strip() != "@ViewBuilder":
                continue
            for j in range(i + 1, min(i + 12, len(lines))):
                t = lines[j].strip()
                if t.startswith("///") or t == "":
                    continue
                if t == "@ViewBuilder":
                    out.append(f"{os.path.basename(path)}:{i+1}: two @ViewBuilder on one declaration — keep one")
                break
    return out


def await_in_autoclosure():
    """`await` on the right of ?? or inside assert/precondition: the argument
    is an autoclosure, which cannot await. The compiler refuses it."""
    out = []
    for path in swift_files():
        for i, src_line in enumerate(open(path, encoding="utf-8").read().split("\n"), 1):
            code = re.sub(r"//.*", "", src_line)
            # Only when an await actually sits to the RIGHT of the ??.
            if re.search(r"\?\?[^\n]*\bawait\s", code) or re.search(r"\b(assert|precondition)\([^\n]*\bawait\s", code):
                out.append(f"{os.path.basename(path)}:{i}: await inside an autoclosure — ?? and assert cannot await; spell the fallback out")
    return out


def viewbuilder_with_return():
    """@ViewBuilder above a body that opens with an explicit return: the
    attribute is silently disabled, and Xcode warns on every build."""
    out = []
    for path in swift_files():
        lines = open(path, encoding="utf-8").read().split("\n")
        for i, l in enumerate(lines):
            if l.strip() != "@ViewBuilder":
                continue
            # the declaration follows; its first statement decides
            k = i + 1
            while k < len(lines) and not re.search(r"\b(var|func)\b", lines[k]): k += 1
            depth = 0; opened = False
            for j in range(k, min(k + 12, len(lines))):
                t = lines[j].strip()
                if "{" in t: opened = True
                if opened and t.startswith("return "):
                    out.append(f"{os.path.basename(path)}:{i+1}: @ViewBuilder over a body that starts with return — drop one of the two")
                    break
                if opened and t and not t.startswith(("let ", "var ", "guard ", "if ", "//", "/*", "*")) and "{" not in t:
                    break
    return out


def fixed_sizes():
    """A font size that does not scale with Dynamic Type."""
    out = []
    for path in swift_files():
        for i, src_line in enumerate(open(path, encoding="utf-8").read().split("\n"), 1):
            code = re.sub(r"//.*", "", src_line)
            if "scaledValue(for:" in code or "struct ScaledFont" in code:
                continue
            if re.search(r"\.font\(\.system\(size:", code) or re.search(r"Font\.system\(size:", code):
                out.append(f"{os.path.basename(path)}:{i}: a fixed font size — use scaledFont so the text follows Dynamic Type")
            # A literal size outside the scale. Sizes derived from a drawing
            # dimension (an avatar, a glyph) may stay numeric.
            if re.search(r"\.scaledFont\([0-9]", code):
                out.append(f"{os.path.basename(path)}:{i}: a font size outside the scale — use Type.display … Type.micro")
            # The call must match one of the four signatures: (spec), (spec, weight:),
            # (spec, weight:, design:), (spec, design:).
            m = re.search(r"\.scaledFont\(Type\.\w+((?:\.weight\([^)]*\))?)([^)]*)\)", code)
            if m and not re.fullmatch(r"(, weight: [^,]+)?(, design: [^,]+)?", m.group(2)):
                out.append(f"{os.path.basename(path)}:{i}: scaledFont called with arguments no signature takes")
    return out


def comments_off_rule():
    """A comment longer than three lines, or written in French: the rule of
    this codebase: a comment says what the code does, in English, in three
    lines at most."""
    FR = re.compile(r"\b(le|la|les|des|une|pour|est|sont|avec|dans|sur|qui|"
                    r"que|ne|pas|au|du|ce|cette|ces|et|ou|mais|donc|tout|"
                    r"aussi|jamais|sans|comme|quand|puis|alors|leur|c'est)\b")
    out = []
    for path in swift_files():
        src = open(path, encoding="utf-8").read()
        blocs = []
        for m in re.finditer(r"/\*(?:.|\n)*?\*/", src):
            blocs.append((src[:m.start()].count("\n") + 1, m.group(0).count("\n") + 1, m.group(0)))
        for m in re.finditer(r"(?:^[ \t]*///?[^\n]*\n)+", src, re.M):
            blocs.append((src[:m.start()].count("\n") + 1, m.group(0).count("\n"), m.group(0)))
        for line_no, n, text in blocs:
            ident = os.path.basename(path)
            if n > 3:
                out.append(f"{ident}:{line_no}: a comment of {n} lines — three at most, "
                           f"and it says what the code does, not how it got there")
            if len(FR.findall(text)) >= 3:
                out.append(f"{ident}:{line_no}: a comment in French — everything in the "
                           f"code is in English")
    return out


def non_exhaustive_switches():
    """A switch that misses a case of the enum it walks: that is the whole
    reason this rule exists: adding a case to an enum breaks every switch
    on it, silently, until a build says so."""
    out = []

    # enum Name: ... { case a, b   /   case c
    enums = {}
    for path in swift_files():
        src = strip_strings_and_comments(open(path, encoding="utf-8").read())
        for m in re.finditer(r"enum\s+(\w+)\s*:[^{]*\{", src):
            ident = m.group(1)
            body_lines, brace_depth, i = "", 0, m.end() - 1
            while i < len(src):
                if src[i] == "{":
                    brace_depth += 1
                elif src[i] == "}":
                    brace_depth -= 1
                    if brace_depth == 0:
                        break
                body_lines += src[i]
                i += 1
            cases = set()
            for c in re.finditer(r"^\s*case\s+([A-Za-z_][\w,\s]*)$", body_lines, re.M):
                for case_name in c.group(1).split(","):
                    case_name = case_name.strip()
                    if case_name and "(" not in case_name:
                        cases.add(case_name)
            if len(cases) >= 2:
                enums.setdefault(ident, set()).update(cases)

    def strip_keeping_lines(src):
        """Blanks strings and comments without losing a single newline, so a
        reported line number matches the file someone opens."""
        src = re.sub(r"/\*(?:.|\n)*?\*/",
                     lambda m: "\n" * m.group(0).count("\n"), src)
        src = re.sub(r"//[^\n]*", "", src)
        src = re.sub(r'"(?:\\.|[^"\\\n])*"', '""', src)
        return src

    for path in swift_files():
        src = strip_keeping_lines(open(path, encoding="utf-8").read())
        src_lines = src.split("\n")
        for i, src_line in enumerate(src_lines):
            if not re.search(r"\bswitch\b.*\{\s*$", src_line):
                continue
            body_lines, brace_depth = [], 0
            for j in range(i, len(src_lines)):
                brace_depth += src_lines[j].count("{") - src_lines[j].count("}")
                body_lines.append(src_lines[j])
                if brace_depth <= 0 and j > i:
                    break
            block_text = "\n".join(body_lines)
            if re.search(r"^\s*default\s*:", block_text, re.M):
                continue
            # A clause can carry several: "case .uncertain, .caution:".
            # Reading only the first is how this rule missed three switches
            # the first time it ran.
            seen = set()
            for clause in re.findall(r"^\s*case\s+([^:\n]+):", block_text, re.M):
                seen.update(re.findall(r"\.(\w+)", clause))
            if not seen:
                continue
            candidats = [n for n, c in enums.items() if seen and seen <= c]
            if len(candidats) != 1:
                continue
            missing = enums[candidats[0]] - seen
            if missing:
                out.append(
                    f"{os.path.basename(path)}:{i + 1}: a switch over {candidats[0]} never "
                    f"mentions {', '.join(sorted(missing))} and has no "
                    f"default — adding a case to an enum breaks every switch "
                    f"on it, and only a build says so")
    return out


if __name__ == "__main__":
    problems, warnings = check()
    print(f"Files analysed: {len(swift_files())}\n")
    if warnings:
        print("WARNINGS")
        for a in warnings:
            print("  ~ " + a)
        print()
    if problems:
        print("PROBLEMS")
        for p in problems:
            print("  ✕ " + p)
        sys.exit(1)
    print("No blocking problem found.")
    print("Reminder: this is not a compiler. Type and isolation errors")
    print("only surface at build time.")
