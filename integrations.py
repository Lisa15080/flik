from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from flask import Blueprint, Response, g, request
import threading, time, json, requests
from db import *

integration = Blueprint("integration", __name__)
geolock = threading.Lock()
last = 0


@integration.post("/api/locate")
def locate():
    global last
    q = request.json["q"].strip()
    require(3 <= len(q) < 200, "Укажите город и адрес", 400)
    with geolock:
        require(time.monotonic() - last >= 1.1, "Повторите через секунду", 429)
        last = time.monotonic()
        try:
            r = requests.get(
                os.getenv("GEOCODER", "https://nominatim.openstreetmap.org/search"),
                params={
                    "q": q,
                    "format": "jsonv2",
                    "limit": 4,
                    "accept-language": "ru",
                },
                headers={
                    "User-Agent": "PropertyNotebook/2.0 ("
                    + os.getenv("APP_URL", "http://localhost:8787")
                    + ")"
                },
                timeout=7,
            )
            r.raise_for_status()
            return [
                dict(title=x["display_name"], x=float(x["lon"]), y=float(x["lat"]))
                for x in r.json()
            ]
        except (ValueError, requests.RequestException):
            abort(503, "Поиск недоступен. Отметьте место на карте вручную")


@integration.route("/api/pins/<pid>", methods=["PUT", "DELETE"])
def pin(pid):
    from properties import access

    access(pid, owner=True)
    if request.method == "DELETE":
        run("delete from pins where pid=?", pid)
    else:
        y = float(request.json["y"])
        x = float(request.json["x"])
        require(-85 <= y <= 85 and -180 <= x <= 180, "Точка за пределами карты", 400)
        run("insert or replace into pins values(?,?,?)", pid, y, x)
    log(pid, "Изменение точки на карте")
    return {}


def events(uid):
    u = one("select settings from users where id=?", uid)
    try:
        zone = ZoneInfo(json.loads(u["settings"]).get("zone") or "Europe/Moscow")
    except (KeyError, ValueError):
        zone = timezone.utc
    data = []
    for r in rows(
        "select t.* from tasks t left join properties p on t.pid=p.id where (t.person=? or p.owner=?) and done=0",
        uid,
        uid,
    ):
        data.append((r["id"], r["due"], r["title"], 900))
    for r in rows(
        "select s.*,p.updated from sections s join properties p on s.pid=p.id where p.owner=? and section in ('meetings','agreements')",
        uid,
    ):
        item = json.loads(r["body"])
        if (
            not item.get("date")
            or item.get("status") in ["Выполнено", "Отменено"]
            or item.get("type") == "Заметка"
        ):
            continue
        try:
            dt = datetime.fromisoformat(item["date"]).replace(tzinfo=zone).timestamp()
        except ValueError:
            continue
        data.append(
            (
                r["pid"] + r["section"] + str(item.get("_id", r["seq"])),
                int(dt),
                item.get("type", "Встреча"),
                3600,
            )
        )
    return sorted(data, key=lambda x: x[1])


def ics_escape(s):
    return (
        s.replace("\\", "\\\\")
        .replace(",", "\\,")
        .replace(";", "\\;")
        .replace("\r", "")
        .replace("\n", "\\n")
    )


def folded(s):
    lines = [""]
    for c in s:
        if len((lines[-1] + c).encode()) > 75:
            lines.append(" ")
        lines[-1] += c
    return "\r\n".join(lines)


def stamp(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def calendar(uid):
    out = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Property Notebook//Schedule//RU",
        "CALSCALE:GREGORIAN",
        "X-WR-CALNAME:Задачи и встречи",
    ]
    for id, t, title, duration in events(uid):
        out.extend(
            [
                "BEGIN:VEVENT",
                "UID:" + digest(uid + id) + "@property-notebook",
                "DTSTAMP:" + stamp(now()),
                "DTSTART:" + stamp(t),
                "DTEND:" + stamp(t + duration),
                "SUMMARY:" + ics_escape(title),
                "CLASS:PRIVATE",
                "BEGIN:VALARM",
                "ACTION:DISPLAY",
                "DESCRIPTION:Напоминание",
                "TRIGGER:PT0S",
                "END:VALARM",
                "END:VEVENT",
            ]
        )
    out += ["END:VCALENDAR"]
    return Response(
        "\r\n".join(map(folded, out)) + "\r\n",
        content_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="schedule.ics"',
            "Cache-Control": "private, no-store",
        },
    )


@integration.get("/api/calendar.ics")
def download():
    return calendar(g.uid)


@integration.post("/api/feeds")
def feeds():
    d = request.json
    kind = d["kind"]
    require(kind in ["calendar", "widget"])
    run("delete from feeds where uid=? and kind=?", g.uid, kind)
    if d.get("revoke"):
        return {}
    key = token()
    run("insert into feeds values(?,?,?)", digest(key), g.uid, kind)
    return dict(key=key)


@integration.get("/api/feed/<key>")
def feed(key):
    row = one("select * from feeds where id=?", digest(key.removesuffix(".ics")))
    require(row, "Подписка отключена", 404)
    uid = row["uid"]
    if row["kind"] == "calendar":
        return calendar(uid)
    data = events(uid)
    soon = [x for x in data if x[1] >= now()]
    return dict(
        overdue=one(
            "select count(*) n from tasks t left join properties p on t.pid=p.id where (t.person=? or p.owner=?) and done=0 and due<?",
            uid,
            uid,
            now(),
        )["n"],
        events=[
            dict(time=e[1], type="Встреча" if e[3] == 3600 else "Задача")
            for e in soon[:4]
        ],
    )
