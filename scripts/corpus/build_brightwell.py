"""Build content/brightwell/ from content/brightwell-source/. Deterministic: no model, no clock.

Run: python3 scripts/corpus/build_brightwell.py   (pinned packages in requirements.txt; macOS fonts)

- Markdown documents are copied with full front matter.
- PDF and DOCX documents are rendered from their markdown source.
- Images, scanned PDFs, XLSX and CSV files are drawn from scripts/corpus/rendered_data.py.
- content/brightwell/manifest.json lists every document with its access metadata.
- content/brightwell-source/rendered-text/<id>.txt holds the exact text of every non-markdown file,
  the ground truth for the answerability test and for OCR accuracy.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import math
import random
import re
import shutil
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.path.insert(0, str(Path(__file__).parent))
import rendered_data as data  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "content" / "brightwell-source"
OUT = ROOT / "content" / "brightwell"
TRUTH = SRC / "rendered-text"
FONTS = Path("/System/Library/Fonts/Supplemental")
FIXED_TIME = dt.datetime(2026, 12, 1, 9, 0, 0)
ZIP_TIME = (2026, 12, 1, 9, 0, 0)


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


def fail(message: str) -> None:
    raise SystemExit(f"build_brightwell: {message}")


# ---------- markdown ----------

FRONT = re.compile(r"\A---\n(.*?)\n---\n", re.S)


def read_source(doc: dict) -> tuple[dict, str]:
    path = SRC / "text" / doc["department"] / f"{doc['slug']}.md"
    if not path.exists():
        fail(f"missing source {path.relative_to(ROOT)}")
    text = path.read_text(encoding="utf-8")
    match = FRONT.match(text)
    if not match:
        fail(f"{path.name}: no front matter")
    meta = {}
    for line in match.group(1).splitlines():
        key, _, value = line.partition(":")
        meta[key.strip()] = value.strip().strip('"')
    for key in ("version", "effective_date"):
        if not meta.get(key):
            fail(f"{path.name}: front matter needs {key}")
    body = text[match.end():].strip() + "\n"
    if not body.startswith(f"# {doc['title']}\n"):
        fail(f"{path.name}: body must start with '# {doc['title']}'")
    if re.search(r"northwind", body, re.I):
        fail(f"{path.name}: mentions Northwind")
    return meta, body


def blocks(body: str) -> list[tuple[str, object]]:
    """Parse the simple markdown the writers use: headings, paragraphs, lists, pipe tables."""
    out: list[tuple[str, object]] = []
    lines = body.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        heading = re.match(r"^(#{1,4}) (.*)$", line)
        if heading:
            out.append((f"h{len(heading.group(1))}", heading.group(2).strip()))
            i += 1
            continue
        if line.lstrip().startswith("|"):
            rows = []
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{2,}:?", c) for c in cells):
                    rows.append(cells)
                i += 1
            out.append(("table", rows))
            continue
        item = re.match(r"^(\s*)([-*]|\d+\.) (.*)$", line)
        if item:
            ordered = item.group(2)[0].isdigit()
            items = []
            while i < len(lines):
                m = re.match(r"^(\s*)([-*]|\d+\.) (.*)$", lines[i])
                if m:
                    items.append([len(m.group(1)) // 2, m.group(3).strip()])
                elif lines[i].strip() and lines[i].startswith("  ") and items:
                    items[-1][1] += " " + lines[i].strip()
                else:
                    break
                i += 1
            out.append(("ol" if ordered else "ul", items))
            continue
        para = []
        while i < len(lines) and lines[i].strip() and not re.match(r"^(#{1,4} |\s*\||\s*([-*]|\d+\.) )", lines[i]):
            para.append(re.sub(r"^>\s?", "", lines[i].strip()))
            i += 1
        out.append(("p", " ".join(para)))
    return out


def inline_runs(text: str) -> list[tuple[str, bool, bool]]:
    """Split **bold**, *italic* and `code` into (text, bold, italic) runs."""
    runs = []
    for part in re.split(r"(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)", text):
        if not part:
            continue
        if part.startswith("**"):
            runs.append((part[2:-2], True, False))
        elif part.startswith("`"):
            runs.append((part[1:-1], False, False))
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            runs.append((part[1:-1], False, True))
        else:
            runs.append((part, False, False))
    return runs


def plain(text: str) -> str:
    return "".join(r[0] for r in inline_runs(text))


def markdown_text(body: str) -> str:
    """The plain text a reader sees in the rendered PDF or DOCX."""
    lines = []
    for kind, value in blocks(body):
        if kind in ("ul", "ol"):
            lines += [plain(t) for _, t in value]
        elif kind == "table":
            lines += [" | ".join(plain(c) for c in row) for row in value]
        else:
            lines.append(plain(value))
    return "\n".join(lines) + "\n"


# ---------- text PDF ----------

def render_pdf(doc: dict, meta: dict, body: str, path: Path) -> None:
    from reportlab import rl_config

    rl_config.invariant = 1
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import inch
    from reportlab.platypus import ListFlowable, ListItem, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    styles = getSampleStyleSheet()
    base = ParagraphStyle("base", parent=styles["BodyText"], fontName="Helvetica", fontSize=10, leading=14)
    hs = {
        "h1": ParagraphStyle("h1", parent=styles["Heading1"], fontName="Helvetica-Bold", fontSize=18, spaceAfter=10),
        "h2": ParagraphStyle("h2", parent=styles["Heading2"], fontName="Helvetica-Bold", fontSize=13, spaceBefore=10),
        "h3": ParagraphStyle("h3", parent=styles["Heading3"], fontName="Helvetica-Bold", fontSize=11),
        "h4": ParagraphStyle("h4", parent=styles["Heading4"], fontName="Helvetica-Bold", fontSize=10),
    }
    cell = ParagraphStyle("cell", parent=base, fontSize=8.5, leading=11)

    def markup(text: str) -> str:
        out = ""
        for t, bold, italic in inline_runs(text):
            t = t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            out += f"<b>{t}</b>" if bold else f"<i>{t}</i>" if italic else t
        return out

    story = [Paragraph(f"Brightwell Software, Inc. | Version {meta['version']} | Effective {meta['effective_date']}", cell), Spacer(1, 6)]
    for kind, value in blocks(body):
        if kind in hs:
            story.append(Paragraph(markup(value), hs[kind]))
        elif kind == "p":
            story.append(Paragraph(markup(value), base))
            story.append(Spacer(1, 4))
        elif kind in ("ul", "ol"):
            items = [ListItem(Paragraph(markup(t), base), leftIndent=12 + 12 * depth) for depth, t in value]
            story.append(ListFlowable(items, bulletType="1" if kind == "ol" else "bullet", leftIndent=14))
            story.append(Spacer(1, 4))
        elif kind == "table":
            width = 7.0 * inch / max(len(r) for r in value)
            rows = [[Paragraph(markup(c), cell) for c in r] for r in value]
            table = Table(rows, colWidths=[width] * max(len(r) for r in value), repeatRows=1)
            table.setStyle(TableStyle([
                ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8edf5")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]))
            story += [table, Spacer(1, 8)]

    def footer(canvas, document):
        canvas.setFont("Helvetica", 8)
        canvas.drawString(0.75 * inch, 0.5 * inch, f"{doc['title']} - page {document.page}")

    SimpleDocTemplate(str(path), pagesize=letter, title=doc["title"], author="Brightwell Software, Inc.",
                      leftMargin=0.75 * inch, rightMargin=0.75 * inch).build(story, onFirstPage=footer, onLaterPages=footer)


# ---------- DOCX / XLSX zip normalization ----------

def normalize_zip(path: Path) -> None:
    """Rewrite an OOXML zip with sorted entries and a fixed timestamp so output is byte-stable."""
    with zipfile.ZipFile(path) as src:
        entries = {name: src.read(name) for name in src.namelist()}
    if "docProps/core.xml" in entries:  # openpyxl stamps the save time; pin it
        stamp = FIXED_TIME.strftime("%Y-%m-%dT%H:%M:%SZ")
        core = entries["docProps/core.xml"].decode("utf-8")
        core = re.sub(r"(<dcterms:(created|modified)[^>]*>)[^<]*(</dcterms:)", rf"\g<1>{stamp}\g<3>", core)
        entries["docProps/core.xml"] = core.encode("utf-8")
    order = sorted(entries, key=lambda n: (n != "[Content_Types].xml", n))
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as dst:
        for name in order:
            info = zipfile.ZipInfo(name, ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            dst.writestr(info, entries[name])


def render_docx(doc: dict, meta: dict, body: str, path: Path) -> None:
    import docx

    document = docx.Document()
    props = document.core_properties
    props.author = "Brightwell Software, Inc."
    props.title = doc["title"]
    props.created = FIXED_TIME
    props.modified = FIXED_TIME
    props.last_modified_by = "Brightwell"
    props.revision = 1
    document.add_paragraph(f"Brightwell Software, Inc. | Version {meta['version']} | Effective {meta['effective_date']}")

    def add_runs(par, text):
        for t, bold, italic in inline_runs(text):
            run = par.add_run(t)
            run.bold = bold
            run.italic = italic

    for kind, value in blocks(body):
        if kind.startswith("h"):
            document.add_heading(value, level=int(kind[1]) - 1 if kind != "h1" else 0)
        elif kind == "p":
            add_runs(document.add_paragraph(), value)
        elif kind in ("ul", "ol"):
            for depth, t in value:
                style = ("List Number" if kind == "ol" else "List Bullet") + (" 2" if depth else "")
                add_runs(document.add_paragraph(style=style), t)
        elif kind == "table":
            cols = max(len(r) for r in value)
            table = document.add_table(rows=len(value), cols=cols)
            table.style = "Table Grid"
            for r, row in enumerate(value):
                for c, text in enumerate(row):
                    par = table.cell(r, c).paragraphs[0]
                    for t, bold, italic in inline_runs(text):
                        run = par.add_run(t)
                        run.bold = bold or r == 0
                        run.italic = italic
    document.save(str(path))
    normalize_zip(path)


# ---------- images ----------

def save_png(image: Image.Image, path: Path) -> None:
    image.save(path, format="PNG", optimize=False, compress_level=9)


def save_jpg(image: Image.Image, path: Path) -> None:
    image.convert("RGB").save(path, format="JPEG", quality=88, optimize=False, progressive=False, subsampling=2)


def wrap(draw, text, fnt, width):
    words, lines, line = text.split(), [], ""
    for w in words:
        trial = f"{line} {w}".strip()
        if draw.textlength(trial, font=fnt) <= width:
            line = trial
        else:
            lines.append(line)
            line = w
    lines.append(line)
    return lines


def render_org_chart(path: Path) -> str:
    """Left-to-right tree: one column per level, one row per leaf, so it stays readable when scaled."""
    box_w, box_h, gap_x, gap_y = 330, 104, 70, 18
    name_f, title_f, office_f = font("Arial Bold.ttf", 22), font("Arial.ttf", 18), font("Arial Italic.ttf", 17)

    def leaves(node):
        return max(1, sum(leaves(k) for k in node.get("reports", [])))

    def depth(node):
        return 1 + max((depth(k) for k in node.get("reports", [])), default=0)

    title = "Brightwell Software - Organization Chart (December 2026)"
    width = depth(data.ORG_CHART) * (box_w + gap_x) + 60
    height = leaves(data.ORG_CHART) * (box_h + gap_y) + 130
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    draw.text((40, 30), title, font=font("Arial Bold.ttf", 34), fill="#14213d")
    lines_out = [title]

    def place(node, top_slot, level, parent=None):
        span = leaves(node) * (box_h + gap_y)
        cy = 100 + top_slot * (box_h + gap_y) + span // 2
        x0 = 40 + level * (box_w + gap_x)
        top = cy - box_h // 2
        fill = "#dbe7f7" if level == 0 else "#eef3fa" if level == 1 else "#f7f9fc"
        draw.rounded_rectangle((x0, top, x0 + box_w, top + box_h), radius=10, fill=fill, outline="#5b7bb2", width=2)
        cx = x0 + box_w // 2
        draw.text((cx, top + 22), node["name"], font=name_f, fill="#111", anchor="mm")
        for k, ln in enumerate(wrap(draw, node["title"], title_f, box_w - 16)[:2]):
            draw.text((cx, top + 50 + k * 20), ln, font=title_f, fill="#333", anchor="mm")
        draw.text((cx, top + box_h - 13), node["office"], font=office_f, fill="#555", anchor="mm")
        if parent:
            pright, py, pname = parent
            mid = x0 - gap_x // 2
            draw.line((pright, py, mid, py), fill="#5b7bb2", width=2)
            draw.line((mid, py, mid, cy), fill="#5b7bb2", width=2)
            draw.line((mid, cy, x0, cy), fill="#5b7bb2", width=2)
            lines_out.append(f"{node['name']}, {node['title']} ({node['office']}), reports to {pname}")
        else:
            lines_out.append(f"{node['name']}, {node['title']} ({node['office']})")
        slot = top_slot
        for kid in node.get("reports", []):
            place(kid, slot, level + 1, (x0 + box_w, cy, node["name"]))
            slot += leaves(kid)

    place(data.ORG_CHART, 0, 0)
    save_png(image, path)
    return "\n".join(lines_out) + "\n"


def render_closure_table(path: Path) -> str:
    cols = [("Date", 210), ("Day", 90), ("Occasion", 560), ("Denver", 150), ("Dublin", 150), ("Toronto", 150)]
    row_h, x0, y0 = 46, 30, 140
    width = sum(w for _, w in cols) + 2 * x0
    height = y0 + row_h * (len(data.CLOSURES_2027) + 1) + 90
    image = Image.new("RGB", (width, height), "#ffffff")
    draw = ImageDraw.Draw(image)
    # A browser-like chrome bar makes it look like a screenshot.
    draw.rectangle((0, 0, width, 44), fill="#e9eaee")
    for k, colour in enumerate(("#ff5f57", "#febc2e", "#28c840")):
        draw.ellipse((16 + k * 24, 14, 32 + k * 24, 30), fill=colour)
    draw.rounded_rectangle((120, 9, width - 120, 35), radius=8, fill="#ffffff")
    draw.text((136, 13), "peopledesk.brightwell.example/calendar/closures-2027", font=font("Arial.ttf", 16), fill="#555")
    title = "2027 Office Closure Calendar"
    draw.text((x0, 66), title, font=font("Arial Bold.ttf", 32), fill="#14213d")
    head_f, cell_f = font("Arial Bold.ttf", 19), font("Arial.ttf", 19)
    truth = [title, "Date | Day | Occasion | Denver | Dublin | Toronto"]
    x = x0
    draw.rectangle((x0, y0, width - x0, y0 + row_h), fill="#2f4b7c")
    for name, w in cols:
        draw.text((x + 10, y0 + row_h // 2), name, font=head_f, fill="white", anchor="lm")
        x += w
    for r, (date, occasion, closed) in enumerate(data.CLOSURES_2027):
        day = dt.date.fromisoformat(date).strftime("%a")
        top = y0 + row_h * (r + 1)
        draw.rectangle((x0, top, width - x0, top + row_h), fill="#f4f6fa" if r % 2 else "#ffffff", outline="#d5dae3")
        cells = [date, day, occasion] + ["Closed" if o in closed else "Open" for o in data.OFFICES]
        x = x0
        for (name, w), value in zip(cols, cells):
            colour = "#b3261e" if value == "Closed" else "#1e7b34" if value == "Open" else "#222"
            draw.text((x + 10, top + row_h // 2), value, font=cell_f, fill=colour, anchor="lm")
            x += w
        truth.append(" | ".join(cells))
    note = "Closed days are paid company holidays. Support coverage on closed days follows the Support Channels and Hours policy."
    draw.text((x0, height - 60), note, font=font("Arial Italic.ttf", 17), fill="#444")
    truth.append(note)
    save_png(image, path)
    return "\n".join(truth) + "\n"


def render_whiteboard(path: Path) -> str:
    rng = random.Random(20270308)
    w, h = 1600, 1200
    board = Image.new("RGB", (w, h), "#f2f2ee")
    px = board.load()
    for y in range(h):  # uneven lighting from the top left
        for x in range(0, w, 1):
            shade = int(14 * math.hypot(x / w, y / h) + rng.random() * 3)
            r, g, b = px[x, y]
            px[x, y] = (r - shade, g - shade, b - shade)
    draw = ImageDraw.Draw(board)
    y = 90
    truth = []
    for text, colour, size in data.WHITEBOARD_LINES:
        f = ImageFont.truetype("/System/Library/Fonts/MarkerFelt.ttc", size)
        x = 110 + rng.randint(-12, 12)
        draw.text((x, y), text, font=f, fill=colour)
        if y == 90:
            draw.line((x, y + size + 12, x + draw.textlength(text, font=f), y + size + 6), fill=colour, width=5)
        truth.append(text)
        y += size + 70
    draw.rectangle((1180, 120, 1500, 330), outline="#1f3fa6", width=5)
    sticky = ImageFont.truetype("/System/Library/Fonts/MarkerFelt.ttc", 40)
    draw.text((1205, 150), "Q1 2027", font=sticky, fill="#1f3fa6")
    draw.text((1205, 215), "priority #1", font=sticky, fill="#1f3fa6")
    truth += ["Q1 2027", "priority #1"]
    board = board.rotate(-2.2, resample=Image.BICUBIC, expand=False, fillcolor="#8a8f96")
    coeffs = _perspective((0, 0), (w, 25), (w - 30, h), (20, h - 15), w, h)
    board = board.transform((w, h), Image.PERSPECTIVE, coeffs, Image.BICUBIC, fillcolor="#8a8f96")
    board = board.filter(ImageFilter.GaussianBlur(0.8))
    noise = Image.effect_noise((w, h), 9).convert("RGB")
    board = Image.blend(board, noise, 0.06)
    save_jpg(board, path)
    return "\n".join(truth) + "\n"


def _perspective(tl, tr, br, bl, w, h):
    """Coefficients mapping the output rectangle onto a slightly skewed quad (Pillow PERSPECTIVE)."""
    return _solve_perspective([(0, 0), (w, 0), (w, h), (0, h)], [tl, tr, br, bl])


def _solve_perspective(dst, src):
    matrix = []
    for (x, y), (u, v) in zip(dst, src):
        matrix.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        matrix.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    rhs = [c for p in src for c in p]
    return _gauss(matrix, rhs)


def _gauss(a, b):
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(m[r][col]))
        m[col], m[pivot] = m[pivot], m[col]
        for r in range(n):
            if r != col:
                factor = m[r][col] / m[col][col]
                m[r] = [x - factor * y for x, y in zip(m[r], m[col])]
    return [m[i][n] / m[i][i] for i in range(n)]


# ---------- scans ----------

def scan_effect(page: Image.Image, seed: int) -> Image.Image:
    rng = random.Random(seed)
    page = page.convert("L")
    page = page.rotate(rng.uniform(-0.9, 0.9), resample=Image.BICUBIC, fillcolor=235)
    page = page.filter(ImageFilter.GaussianBlur(0.6))
    noise = Image.effect_noise(page.size, 18)
    page = Image.blend(page, noise, 0.07)
    return page


def scan_pdf(pages: list[Image.Image], path: Path, title: str) -> None:
    from reportlab import rl_config

    rl_config.invariant = 1
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    c = canvas.Canvas(str(path), pagesize=letter)
    c.setTitle(title)
    for page in pages:
        buf = io.BytesIO()
        page.save(buf, format="JPEG", quality=70)
        buf.seek(0)
        c.drawImage(ImageReader(buf), 0, 0, width=letter[0], height=letter[1])
        c.showPage()
    c.save()


def new_page():
    return Image.new("L", (1700, 2200), 250)


def render_vendor_exception(path: Path) -> str:
    v = data.VENDOR_EXCEPTION
    page = new_page()
    d = ImageDraw.Draw(page)
    big, lab, val, sig = font("Arial Bold.ttf", 46), font("Arial Bold.ttf", 30), font("Courier New.ttf", 32), font("Bradley Hand Bold.ttf", 60)
    truth = ["Brightwell Software, Inc.", f"Form {v['form']}"]
    d.text((120, 110), "Brightwell Software, Inc.", font=font("Arial.ttf", 34), fill=40)
    d.text((120, 170), f"Form {v['form']}", font=big, fill=10)
    d.line((120, 240, 1580, 240), fill=60, width=3)
    rows = [("Request no.", v["request"]), ("Date submitted", v["date"]), ("Requester", v["requester"]), ("Vendor", v["vendor"]),
            ("Purpose", v["purpose"]), ("Amount", v["amount"]), ("Reason for exception", v["reason"]), ("Quotes", v["quotes"])]
    y = 290
    for label, value in rows:
        d.text((120, y), label, font=lab, fill=30)
        lines = wrap(d, value, val, 1000)
        for k, ln in enumerate(lines):
            d.text((560, y + k * 42), ln, font=val, fill=20)
        d.rectangle((540, y - 12, 1580, y + 42 * len(lines) + 6), outline=120, width=2)
        truth.append(f"{label}: {value}")
        y += 42 * len(lines) + 48
    y += 30
    d.text((120, y), "Approvals", font=big, fill=10)
    truth.append("Approvals")
    y += 90
    for role, name, date in v["signatures"]:
        d.text((120, y), role, font=lab, fill=30)
        d.text((560, y - 30), name, font=sig, fill=25)
        d.line((540, y + 50, 1150, y + 50), fill=60, width=2)
        d.text((560, y + 60), f"Signed: {name}", font=font("Arial.ttf", 26), fill=50)
        d.text((1200, y + 10), f"Date: {date}", font=val, fill=20)
        truth.append(f"{role}: signed by {name}, date {date}")
        y += 220
    d.ellipse((1250, 1820, 1550, 2000), outline=90, width=5)
    d.text((1400, 1880), "PROCUREMENT", font=font("Arial Bold.ttf", 30), fill=90, anchor="mm")
    d.text((1400, 1930), "RECEIVED", font=font("Arial Bold.ttf", 30), fill=90, anchor="mm")
    truth.append("PROCUREMENT RECEIVED")
    scan_pdf([scan_effect(page, 147)], path, "Vendor Exception Approval EX-2026-0147")
    return "\n".join(truth) + "\n"


def render_lease(path: Path) -> str:
    lab, val = font("Times New Roman Bold.ttf", 34), font("Times New Roman.ttf", 34)
    pages, truth = [], ["Toronto Office Lease Summary"]
    split = 6
    for number, rows in enumerate((data.TORONTO_LEASE[:split], data.TORONTO_LEASE[split:]), start=1):
        page = new_page()
        d = ImageDraw.Draw(page)
        d.text((850, 150), "LEASE ABSTRACT - TORONTO OFFICE", font=font("Times New Roman Bold.ttf", 48), fill=15, anchor="mm")
        d.text((850, 215), "Prepared by Brightwell Facilities for internal reference", font=val, fill=60, anchor="mm")
        y = 330
        for label, value in rows:
            d.text((150, y), label, font=lab, fill=20)
            for k, ln in enumerate(wrap(d, value, val, 900)):
                d.text((640, y + k * 46), ln, font=val, fill=20)
            truth.append(f"{label}: {value}")
            y += 150
        if number == 2:
            d.line((640, 1500, 1300, 1500), fill=40, width=2)
            d.text((660, 1420), "Owen Castellano", font=font("Bradley Hand Bold.ttf", 64), fill=30)
            d.text((640, 1520), "Owen Castellano, COO", font=val, fill=40)
        d.text((850, 2080), f"Page {number} of 2", font=val, fill=60, anchor="mm")
        truth.append(f"Page {number} of 2")
        pages.append(scan_effect(page, 300 + number))
    scan_pdf(pages, path, "Toronto Office Lease Summary")
    return "\n".join(truth) + "\n"


# ---------- tables ----------

def write_csv(path: Path, header: list[str], rows: list[list[object]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(header)
    writer.writerows(rows)
    path.write_text(buf.getvalue(), encoding="utf-8")
    return buf.getvalue()


def render_headcount(path: Path) -> str:
    rows = []
    for dept, heads, opens in data.HEADCOUNT:
        for office, n, o in zip(data.OFFICES, heads, opens):
            rows.append([dept, office, n, o])
    total = sum(sum(h) for _, h, _ in data.HEADCOUNT)
    if total != 463:
        fail(f"headcount total {total}, fact sheet says 463")
    rows.append(["all", "all", total, sum(sum(o) for _, _, o in data.HEADCOUNT)])
    return write_csv(path, ["department", "office", "headcount", "open_roles"], rows)


def render_on_call(path: Path) -> str:
    rows = []
    for week in range(data.ON_CALL_WEEKS):
        start = data.ON_CALL_START + dt.timedelta(weeks=week)
        for team, names in (("Hub", data.ON_CALL_HUB), ("Relay", data.ON_CALL_RELAY)):
            rows.append([start.isoformat(), team, names[week % 6], names[(week + 3) % 6]])
    return write_csv(path, ["week_starting", "team", "primary", "secondary"], rows)


def write_xlsx(path: Path, sheets: list[tuple[str, list[str], list[list[object]]]]) -> str:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    wb.remove(wb.active)
    wb.properties.creator = "Brightwell Software, Inc."
    wb.properties.created = FIXED_TIME
    wb.properties.modified = FIXED_TIME
    truth = []
    for name, header, rows in sheets:
        ws = wb.create_sheet(name)
        ws.append(header)
        for cell in ws[1]:
            cell.font = Font(bold=True)
        for row in rows:
            ws.append(row)
        for col in ws.columns:
            ws.column_dimensions[col[0].column_letter].width = max(len(str(c.value)) for c in col) + 3
        truth.append(f"Sheet: {name}")
        truth += [" | ".join(str(c) for c in r) for r in [header, *rows]]
    wb.save(str(path))
    normalize_zip(path)
    return "\n".join(truth) + "\n"


def render_budget(path: Path) -> str:
    rows = [[d, a, b, f"{(b - a) / a:.1%}"] for d, a, b in data.BUDGET]
    rows.append(["Total", sum(a for _, a, _ in data.BUDGET), sum(b for _, _, b in data.BUDGET),
                 f"{(sum(b for *_, b in data.BUDGET) - sum(a for _, a, _ in data.BUDGET)) / sum(a for _, a, _ in data.BUDGET):.1%}"])
    return write_xlsx(path, [
        ("Department budgets", ["Department", "FY2026 forecast (USD thousands)", "FY2027 budget (USD thousands)", "Change"], rows),
        ("Assumptions", ["Assumption", "Value"], [list(r) for r in data.BUDGET_ASSUMPTIONS]),
    ])


def render_price_list(path: Path) -> str:
    rows = [[sku, product, unit, price, round(price * 0.93, 2), round(price * 1.36, 2), minimum]
            for sku, product, unit, price, minimum in data.PRICE_LIST]
    return write_xlsx(path, [
        ("Price list", ["SKU", "Product", "Unit", "List price USD (annual billing)", "EUR", "CAD", "Minimum"], rows),
        ("Notes", ["Item", "Value"], [list(r) for r in data.PRICE_NOTES]),
    ])


RENDERERS = {
    "bw_hr_org_chart": render_org_chart,
    "bw_hr_office_closure_calendar_2027": render_closure_table,
    "bw_hr_headcount_2026_11": render_headcount,
    "bw_finance_fy2027_budget": render_budget,
    "bw_sales_price_list_2027": render_price_list,
    "bw_engineering_on_call_schedule_2027_q1": render_on_call,
    "bw_engineering_relay_5_launch_whiteboard": render_whiteboard,
    "bw_finance_vendor_exception_ex_2026_0147": render_vendor_exception,
    "bw_operations_toronto_lease_summary": render_lease,
}
EXTENSION = {"md": "md", "pdf": "pdf", "docx": "docx", "png": "png", "jpg": "jpg", "csv": "csv", "xlsx": "xlsx", "pdf-scan": "pdf"}
ACL_KEYS = ("access_scope", "allowed_roles", "allowed_departments")


def yaml_list(values: list[str]) -> str:
    return "[" + ", ".join(values) + "]"


def main() -> None:
    plan = json.loads((SRC / "documents.json").read_text(encoding="utf-8"))["documents"]
    if OUT.exists():
        for child in OUT.iterdir():  # keep question files, rebuild everything else
            if child.name.endswith("questions.json"):
                continue
            shutil.rmtree(child) if child.is_dir() else child.unlink()
    if TRUTH.exists():
        shutil.rmtree(TRUTH)
    TRUTH.mkdir(parents=True)
    manifest = []
    for doc in plan:
        rel = f"{doc['department']}/{doc['slug']}.{EXTENSION[doc['format']]}"
        target = OUT / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        entry = {
            "document_id": doc["document_id"],
            "title": doc["title"],
            "file": rel,
            "format": doc["format"],
            "department": doc["department"],
            **{k: doc[k] for k in ACL_KEYS},
        }
        if "owner_user_id" in doc:
            entry["owner_user_id"] = doc["owner_user_id"]
        if doc.get("rendered"):
            truth = RENDERERS[doc["document_id"]](target)
            entry.update(version="1.0", effective_date="2026-12-01")
            (TRUTH / f"{doc['document_id']}.txt").write_text(truth, encoding="utf-8")
        else:
            meta, body = read_source(doc)
            entry.update(version=meta["version"], effective_date=meta["effective_date"])
            if doc["format"] == "md":
                front = [
                    "---",
                    f"document_id: {doc['document_id']}",
                    f"title: {doc['title']}",
                    f"source_name: Brightwell {doc['title']}",
                    f"source_path: brightwell/{rel}",
                    f"department: {doc['department']}",
                    f"access_scope: {doc['access_scope']}",
                    f"allowed_roles: {yaml_list(doc['allowed_roles'])}",
                    f"allowed_departments: {yaml_list(doc['allowed_departments'])}",
                ]
                if "owner_user_id" in doc:
                    front.append(f"owner_user_id: {doc['owner_user_id']}")
                front += [f'version: "{meta["version"]}"', f'effective_date: "{meta["effective_date"]}"', "---", ""]
                target.write_text("\n".join(front) + body, encoding="utf-8")
            elif doc["format"] == "pdf":
                render_pdf(doc, meta, body, target)
                (TRUTH / f"{doc['document_id']}.txt").write_text(markdown_text(body), encoding="utf-8")
            elif doc["format"] == "docx":
                render_docx(doc, meta, body, target)
                (TRUTH / f"{doc['document_id']}.txt").write_text(markdown_text(body), encoding="utf-8")
        manifest.append(entry)
    (OUT / "manifest.json").write_text(json.dumps({"documents": manifest}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"built {len(manifest)} documents into {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
