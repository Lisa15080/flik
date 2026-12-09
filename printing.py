from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Image, KeepTogether
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from xml.sax.saxutils import escape
from datetime import datetime, timezone
from io import BytesIO
from schema import groups, labels
from db import one

for weight in (450, 750):
    pdfmetrics.registerFont(TTFont(str(weight), f"static/{weight}.ttf"))


def fmt(v):
    if isinstance(v, list):
        return ", ".join(map(str, v))
    if isinstance(v, (float, int)):
        return f"{v:,}".replace(",", " ").removesuffix(".0").replace(".", ",")
    return str(v)


def render(p, mode):
    out = BytesIO()
    story = []
    doc = SimpleDocTemplate(
        out,
        pagesize=A4,
        leftMargin=42,
        rightMargin=42,
        topMargin=90,
        bottomMargin=54,
        title="Недвижимость",
    )

    def head(c, d):
        c.setFillColor(HexColor("#25221f"))
        c.setFont("750", 11)
        c.drawString(42, 796, "Недвижимость")
        c.setStrokeColor(HexColor("#ef7442"))
        c.line(42, 767, 553, 767)
        c.setFont("450", 9)
        c.drawRightString(552, 28, "Страница " + str(d.page))

    def para(s, size=10, b=False, color="#292621"):
        return Paragraph(
            escape(str(s)).replace("\n", "<br/>"),
            ParagraphStyle(
                "text",
                fontName="750" if b else "450",
                fontSize=size,
                leading=size * 1.45,
                textColor=HexColor(color),
                spaceAfter=5,
                keepWithNext=b and size == 15,
            ),
        )

    def title(s):
        story.extend([Spacer(1, 9), para(s, 15, True, "#bd481c")])

    def picture(f):
        if f["mime"] != "image/jpeg":
            return
        raw = one("select content from files where id=?", f["id"])["content"]
        im = Image(
            BytesIO(raw),
            width=496,
            height=280 if mode == "presentation" else 345,
            kind="proportional",
        )
        story.append(
            KeepTogether([Spacer(1, 8), im, para(f["caption"] or f["category"], 9)])
        )

    data = p["data"]
    address = data.get("address", {})
    loc = data.get("location", {})
    street = ", ".join(
        filter(
            None,
            [
                loc.get("city"),
                address.get("street"),
                address.get("house"),
                address.get("building"),
            ],
        )
    )
    story.append(
        para(
            {"full": "Акт осмотра объекта", "select": "Сведения об объекте"}.get(
                mode, street or "Презентация объекта"
            ),
            23,
            True,
        )
    )
    if mode != "presentation" and street:
        story.append(para(street, 13))
    files = sorted(p["files"], key=lambda f: -f["cover"])
    if mode == "presentation":
        if "price" in data.get("price", {}):
            story.append(para(fmt(data["price"]["price"]) + " ₽", 21, True, "#c74c1d"))
        if files:
            picture(files.pop(0))
        if "agent" in p:
            story.append(
                para(
                    "Агент " + p["agent"]["name"] + "    " + p["agent"]["phone"],
                    12,
                    True,
                )
            )
    for k, group in groups.items():
        if mode == "presentation" and k in ("price", "address"):
            continue
        if not data.get(k):
            continue
        content = []
        for i, r in enumerate(data[k] if group["add"] else [data[k]]):
            lines = []
            for field, spec in group["fields"].items():
                values = [
                    fmt(r[x])
                    for x in [field, field + "__more", field + "__note"]
                    if x in r and r[x] != "" and r[x] != []
                ]
                if k == "main" and field == "rooms" and r.get(field) == 6:
                    values[0] = "6+"
                if values:
                    lines.append(para(spec["label"] + " — " + " · ".join(values)))
            if lines:
                if group["add"] and len(lines) == 1 and "name" in r:
                    content.append(para(str(i + 1) + ". " + r["name"]))
                    continue
                if group["add"]:
                    content.append(para("№ " + str(i + 1), 11, True))
                content += lines
        if content:
            title(group["label"])
            story.extend(content)
    for key in ("history", "tasks", "comments"):
        if not p.get(key):
            continue
        title(labels[key])
        for x in p[key]:
            if key == "history":
                s = (
                    f"{x['at'][:16]}   {x['author']}   {fmt(x['old']) if x['old']!=None else '—'} → {fmt(x['new']) if x['new']!=None else '—'} ₽   "
                    + x["reason"]
                    + " "
                    + x["comment"]
                    + (" (вручную)" if x["manual"] else "")
                )
            elif key == "tasks":
                s = (
                    datetime.fromtimestamp(x["due"], timezone.utc).strftime(
                        "%d.%m.%Y %H:%M UTC"
                    )
                    + "   "
                    + x["title"]
                    + "   "
                    + x["priority"]
                    + "   "
                    + x["comment"]
                    + (" • Выполнено" if x["done"] else "")
                )
            else:
                s = x["author"] + "   " + x["body"]
            story.append(para(s))
    if "agent" in p and mode != "presentation":
        story.append(para(p["agent"]["name"] + " " + p["agent"]["phone"]))
    for f in files:
        if f["mime"] == "image/jpeg":
            picture(f)
        else:
            story.append(para("Приложение PDF — " + (f["caption"] or f["category"])))
    doc.build(story, onFirstPage=head, onLaterPages=head)
    return out.getvalue()
