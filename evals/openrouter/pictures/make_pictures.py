"""Draws the 8 harder made-up pictures and writes truth.json, the true text of every picture in the eval.

Run: python3 evals/openrouter/pictures/make_pictures.py   (Pillow as in scripts/corpus/requirements.txt, macOS fonts)

Everything is invented for Brightwell, the made-up company of content/brightwell. The Brightwell images and scans are not
drawn here: their true text comes from content/brightwell-source/rendered-text, and from the pages themselves where
they print more or something else.
"""

import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
RENDERED = ROOT / "content/brightwell-source/rendered-text"
FONTS = Path("/System/Library/Fonts/Supplemental")
PAPER, INK = (250, 249, 245), (25, 25, 30)


def font(size, name="Arial.ttf"):
    return ImageFont.truetype(str(FONTS / name), size)


def page(width=1240, height=1000, colour=PAPER):
    image = Image.new("RGB", (width, height), colour)
    return image, ImageDraw.Draw(image)


def noisy(image, seed, amount, blur):
    """Grain drawn from a seed, so the same script draws the same picture."""
    grain = Image.frombytes("L", image.size, random.Random(seed).randbytes(image.width * image.height)).convert("RGB")
    return Image.blend(image, grain, amount).filter(ImageFilter.GaussianBlur(blur))


def grid(draw, left, top, widths, rows, size=24, height=46, bold_first=True):
    for r, row in enumerate(rows):
        x = left
        for c, cell in enumerate(row):
            draw.rectangle((x, top + r * height, x + widths[c], top + (r + 1) * height), outline=(90, 90, 90), width=2)
            face = font(size, "Arial Bold.ttf" if bold_first and r == 0 else "Arial.ttf")
            draw.text((x + 10, top + r * height + (height - size) / 2 - 2), cell, fill=INK, font=face)
            x += widths[c]


def lines(draw, left, top, texts, size=28, step=48, name="Arial.ttf", fill=INK):
    for i, text in enumerate(texts):
        draw.text((left, top + i * step), text, fill=fill, font=font(size, name))


truth = []


def add(name, image, kind, text, rows=None, links=None, blanks=None, boxes=None, quality=82):
    file = f"{name}.jpg"
    image.save(HERE / file, "JPEG", quality=quality)
    truth.append({"name": name, "file": f"evals/openrouter/pictures/{file}", "made": True, "kind": kind,
                  "lines": text, "rows": rows or [], "links": links or [], "blanks": blanks or [], "boxes": boxes or []})


def tilted_delivery_note():
    image, draw = page()
    head = ["Delivery Note DN-48213", "Brightwell Software, Inc. - Dublin office", "Delivered: 2026-11-19   Carrier: Harbour Freight"]
    lines(draw, 90, 80, head)
    rows = [["Item", "Description", "Ordered", "Delivered"],
            ["LT-1408", "Laptop 14 inch, 32 GB", "24", "24"],
            ["MN-2701", "Monitor 27 inch", "30", "28"],
            ["DK-0100", "Docking station", "24", "24"],
            ["HS-0550", "Headset, wired", "60", "55"],
            ["CB-0020", "USB-C cable, 2 m", "100", "100"]]
    grid(draw, 90, 270, [190, 460, 180, 180], rows)
    foot = ["2 monitors and 5 headsets follow in January.", "Received by: T. Reilly"]
    lines(draw, 90, 600, foot)
    image = noisy(image.rotate(6.5, resample=Image.BICUBIC, expand=True, fillcolor=(196, 192, 184)), 1, 0.16, 0.9)
    add("tilted-delivery-note", image, "tilted scan", head + foot, rows)


def stamped_invoice():
    image, draw = page()
    head = ["INVOICE INV-2026-3391", "Kestrel Print & Sign Ltd", "Bill to: Brightwell Software, Inc.", "Invoice date: 2026-10-06   Due: 2026-11-05"]
    lines(draw, 90, 70, head)
    rows = [["Description", "Qty", "Unit price", "Amount"],
            ["Office door signs", "18", "$42.50", "$765.00"],
            ["Window lettering, floor 3", "1", "$1,180.00", "$1,180.00"],
            ["Installation", "6", "$95.00", "$570.00"]]
    grid(draw, 90, 300, [480, 120, 200, 200], rows)
    foot = ["Subtotal: $2,515.00", "Sales tax (8.81%): $221.57", "Total due: $2,736.57"]
    lines(draw, 690, 530, foot)
    stamp = Image.new("RGBA", (560, 210), (0, 0, 0, 0))
    ink = ImageDraw.Draw(stamp)
    ink.rounded_rectangle((6, 6, 554, 204), 24, outline=(190, 30, 40, 190), width=9)
    ink.text((66, 28), "PAID", fill=(190, 30, 40, 190), font=font(96, "Arial Bold.ttf"))
    ink.text((68, 138), "2026-10-29  A.P.", fill=(190, 30, 40, 190), font=font(40, "Arial Bold.ttf"))
    stamp = stamp.rotate(14, resample=Image.BICUBIC, expand=True)
    image.paste(stamp, (560, 470), stamp)
    add("stamped-invoice", noisy(image, 2, 0.08, 0.5), "stamp over figures", head + foot + ["PAID", "2026-10-29", "A.P."], rows)


def german_letter():
    image, draw = page(1240, 1300)
    text = ["Müller & Söhne Gebäudetechnik GmbH", "Königstraße 48, 70173 Stuttgart", "Brightwell Software, Inc.", "z. Hd. Frau Leila Haddad", "Stuttgart, 14. Dezember 2026",
            "Betreff: Wartungsvertrag Nr. WV-2027-118", "Sehr geehrte Frau Haddad,", "vielen Dank für Ihren Auftrag. Die Prüfung der Lüftungsanlage", "erfolgt künftig halbjährlich, erstmals am 9. März 2027.",
            "Die jährliche Vergütung beträgt 4.860,50 € zuzüglich 19 % MwSt.", "Der Vertrag verlängert sich um jeweils zwölf Monate, wenn er nicht", "spätestens drei Monate vor Ablauf schriftlich gekündigt wird.",
            "Größere Reparaturen über 750 € führen wir nur nach Freigabe aus.", "Mit freundlichen Grüßen", "Jörg Weiß, Geschäftsführer"]
    y = 80
    for i, line in enumerate(text):
        draw.text((110, y), line, fill=INK, font=font(29, "Times New Roman Bold.ttf" if i in (0, 5) else "Times New Roman.ttf"))
        y += 100 if i in (1, 3, 4, 5, 6, 12) else 52
    add("german-letter", noisy(image.rotate(-1.2, resample=Image.BICUBIC, fillcolor=PAPER), 3, 0.1, 0.6), "German letter", text)


def handwritten_note():
    image, draw = page(1240, 1000, (253, 250, 225))
    for y in range(140, 1000, 78):
        draw.line((0, y, 1240, y), fill=(170, 195, 225), width=2)
    text = ["Facilities walk-round, Tue 8 Dec", "- 3rd floor: tap leaking (kitchen)", "- badge reader B-14 dead since Friday", "- order 12 chairs, not 20!", "- Noor: spare laptop charger x4", "- fire door check: Thu 9:30 w/ Tomas", "Call Kestrel re. signs 555-0142"]
    rng = random.Random(4)
    for i, line in enumerate(text):
        draw.text((80 + rng.randint(-14, 14), 84 + i * 117 + rng.randint(-7, 7)), line, fill=(30, 45, 120), font=font(52 + rng.randint(-3, 3), "Bradley Hand Bold.ttf"))
    add("handwritten-note", noisy(image.rotate(2.2, resample=Image.BICUBIC, fillcolor=(120, 105, 90)), 5, 0.08, 0.7), "handwriting", text)


def wide_table():
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    rng = random.Random(6)
    teams = ["Hub", "Relay", "Lantern", "Insight", "Platform", "Security", "Support tools", "Data", "Design", "Docs"]
    rows = [["Team"] + months + ["Total"]]
    for team in teams:
        values = [rng.randint(3, 98) for _ in months]
        empty = set(rng.sample(range(12), 2))
        rows.append([team] + ["" if i in empty else str(v) for i, v in enumerate(values)] + [str(sum(v for i, v in enumerate(values) if i not in empty))])
    image, draw = page(1600, 720)
    title = ["Tickets closed per team, 2026 (empty = team on another project)"]
    lines(draw, 40, 40, title, size=26)
    grid(draw, 40, 110, [190] + [96] * 12 + [110], rows, size=22)
    add("wide-table", noisy(image, 7, 0.05, 0.4), "wide table with empty cells", title, rows)


def half_empty_form():
    image, draw = page()
    filled = ["Form F-220 Visitor Registration", "Visitor name: Ines Carvalho", "Company: Alder Components", "Host: Wei Chen", "Date of visit: 2027-01-21"]
    blank = ["Vehicle registration:", "Badge number:", "Time out:", "Host signature:"]
    lines(draw, 90, 70, [filled[0]], size=36)
    for i, line in enumerate(filled[1:] + blank):
        label = line.split(":")[0] + ":"
        y = 180 + i * 72
        draw.text((90, y), label, fill=INK, font=font(28))
        draw.line((470, y + 38, 1130, y + 38), fill=(120, 120, 120), width=2)
        if line in filled:
            draw.text((490, y - 4), line.split(": ")[1], fill=(25, 40, 120), font=font(34, "Bradley Hand Bold.ttf"))
    checks = ["NDA signed", "Safety briefing", "Escort needed"]
    for i, (label, on) in enumerate(zip(checks, [True, False, True])):
        x = 90 + i * 350
        draw.rectangle((x, 830, x + 36, 866), outline=INK, width=3)
        if on:
            draw.line((x + 6, 848, x + 16, 860, x + 31, 836), fill=INK, width=5)
        draw.text((x + 52, 832), label, fill=INK, font=font(28))
    add("half-empty-form", noisy(image, 8, 0.07, 0.5), "form with blank fields", filled + blank + checks,
        blanks=[label.rstrip(":") for label in blank], boxes=[["NDA signed", True], ["Safety briefing", False], ["Escort needed", True]])


def crossing_org_chart():
    people = {"Ravi Menon": (560, 60), "Wei Chen": (120, 330), "Saoirse Kavanagh": (560, 330), "Dmitri Volkov": (1000, 330),
              "Ana Beltran": (1000, 620), "Kofi Mensah": (560, 620), "Lucia Ferri": (120, 620), "Hugo Lindqvist": (560, 880)}
    titles = {"Ravi Menon": "VP Engineering", "Wei Chen": "Manager, Hub", "Saoirse Kavanagh": "Manager, Relay", "Dmitri Volkov": "Manager, Data",
              "Ana Beltran": "Senior Engineer", "Kofi Mensah": "Staff Engineer", "Lucia Ferri": "Engineer", "Hugo Lindqvist": "Engineer"}
    # Two lines cross: the boxes below aren't under their own manager.
    links = [["Wei Chen", "Ravi Menon"], ["Saoirse Kavanagh", "Ravi Menon"], ["Dmitri Volkov", "Ravi Menon"],
             ["Ana Beltran", "Saoirse Kavanagh"], ["Kofi Mensah", "Dmitri Volkov"], ["Lucia Ferri", "Wei Chen"], ["Hugo Lindqvist", "Kofi Mensah"]]
    image, draw = page(1500, 1040, (255, 255, 255))
    for person, manager in links:
        (x1, y1), (x2, y2) = people[person], people[manager]
        draw.line((x1 + 190, y1, x2 + 190, y2 + 110), fill=(70, 90, 130), width=4)
    for name, (x, y) in people.items():
        draw.rounded_rectangle((x, y, x + 380, y + 110), 14, fill=(232, 238, 250), outline=(70, 90, 130), width=3)
        draw.text((x + 190, y + 38), name, fill=INK, font=font(30, "Arial Bold.ttf"), anchor="mm")
        draw.text((x + 190, y + 78), titles[name], fill=INK, font=font(24), anchor="mm")
    add("crossing-org-chart", image, "org chart with crossing lines", list(people) + list(titles.values()), links=links)


def faded_fax():
    image, draw = page(1000, 900)
    text = ["FAX  Page 1 of 1", "To: Payroll, Denver   From: Dublin HR", "Re: Bank holiday correction, October payroll", "Employee 20417: add 7.5 hours at 1.5x", "Employee 20471: remove 7.5 hours", "Employee 21074: no change",
            "Net effect: EUR 312.40", "Please confirm by 16:00 on 2026-10-22."]
    lines(draw, 80, 90, text, size=25, step=82, name="Courier New Bold.ttf", fill=(120, 120, 122))
    image = image.resize((620, 558), Image.BILINEAR).resize((1000, 900), Image.BILINEAR).convert("L").convert("RGB")
    add("faded-fax", noisy(image, 9, 0.22, 0.7), "faded low-resolution fax", text, quality=60)


def brightwell(name, file, rendered, kind, start=0, end=None, table=False, chart=False, head=(), foot=()):
    """`head` and `foot` are printed on the page and missing in its rendered text."""
    text = [line for line in (RENDERED / f"{rendered}.txt").read_text().splitlines() if line.strip()][start:end]
    # The form prints a role, a signature with its name and a date apart, not as the rendered text's one sentence.
    text = [part for line in text for part in (line.replace(": signed by ", "\nSigned: ").replace(", date ", "\nDate: ").split("\n") if ": signed by " in line else [line])]
    text = [*head, *text, *foot]
    entry = {"name": name, "file": file, "made": False, "kind": kind, "lines": text, "rows": [], "links": [], "blanks": [], "boxes": []}
    if table:
        entry["rows"] = [[cell.strip() for cell in line.split(" | ")] for line in text if " | " in line]
        entry["lines"] = [line for line in text if " | " not in line]
    if chart:
        entry["lines"], people = text[:1], text[1:]
        for line in people:
            person, _, manager = line.partition(", reports to ")
            who, _, title = person.partition(", ")
            title, _, office = title.rpartition(" (")
            entry["lines"] += [who, title, office.rstrip(")")]
            if manager:
                entry["links"].append([who, manager])
        entry["lines"] = list(dict.fromkeys(entry["lines"]))
    truth.append(entry)


brightwell("closure-calendar", "content/brightwell/hr/office-closure-calendar-2027.png", "bw_hr_office_closure_calendar_2027", "table", table=True,
           head=["peopledesk.brightwell.example/calendar/closures-2027"])
brightwell("org-chart", "content/brightwell/hr/org-chart.png", "bw_hr_org_chart", "org chart", chart=True)
brightwell("whiteboard", "content/brightwell/engineering/relay-5-launch-whiteboard.jpg", "bw_engineering_relay_5_launch_whiteboard", "whiteboard")
brightwell("vendor-exception", "evals/openrouter/pictures/vendor-exception.png", "bw_finance_vendor_exception_ex_2026_0147", "scanned form")
# The rendered text's title, "Toronto Office Lease Summary", is on neither page.
LEASE = ["LEASE ABSTRACT - TORONTO OFFICE", "Prepared by Brightwell Facilities for internal reference"]
brightwell("lease-1", "evals/openrouter/pictures/lease-1.png", "bw_operations_toronto_lease_summary", "scan", 1, 8, head=LEASE)
brightwell("lease-2", "evals/openrouter/pictures/lease-2.png", "bw_operations_toronto_lease_summary", "scan", 8, head=LEASE, foot=["Owen Castellano", "Owen Castellano, COO"])
for draw_one in (tilted_delivery_note, stamped_invoice, german_letter, handwritten_note, wide_table, half_empty_form, crossing_org_chart, faded_fax):
    draw_one()
(HERE / "truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=1) + "\n")
print(len(truth), "pictures")
