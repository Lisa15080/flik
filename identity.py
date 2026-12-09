import os, re, secrets, json, smtplib, ssl
from email.message import EmailMessage
from urllib.parse import urlparse
import requests
from flask import request, abort, g, jsonify
from werkzeug.security import generate_password_hash, check_password_hash
from db import root, token, now, digest, require, run, one, rows

origin = os.getenv("APP_URL", "http://localhost:8787").rstrip("/")
secure = os.getenv("SECURE_COOKIE", "0") == "1" or origin.startswith("https:")
local = urlparse(origin).hostname in ["localhost", "127.0.0.1"] and not secure
invite_only = os.getenv("AUTH_MODE", "invite").lower() != "sms"
roles = {
    "chief": "Главный руководитель отдела продаж",
    "manager": "Руководитель отдела продаж",
    "agent": "Агент",
    "personal": "Частное лицо",
    "legacy": "Личный аккаунт",
}


def password(s):
    require(
        isinstance(s, str) and 10 <= len(s) <= 256,
        "Пароль должен содержать от 10 до 256 символов",
        400,
    )
    return generate_password_hash(s)


def phone(value):
    n = re.sub(r"[\s()+-]", "", value)
    if len(n) == 10:
        n = "7" + n
    if len(n) == 11 and n.startswith("8"):
        n = "7" + n[1:]
    require(re.fullmatch("[1-9][0-9]{9,14}", n), "Проверьте номер телефона", 400)
    return "+" + n


def names(d):
    first = d["first"].strip()
    last = d["last"].strip()
    require(0 < len(first) <= 60 and 0 < len(last) <= 60, "Введите имя и фамилию", 400)
    return first, last, last + " " + first


def validate_email(s):
    s = s.strip().lower()
    require(
        re.fullmatch(r"[^@\s]{1,100}@[^@\s.]+\.[^@\s]{2,100}", s),
        "Проверьте почту",
        400,
    )
    return s


def sms(to, text):
    key = os.getenv("SMS_RU_API_ID")
    if local and not key:
        with (root / "sms-local.log").open("a") as f:
            f.write(to[-4:] + " " + text + "\n")
        return
    if not key:
        raise RuntimeError("SMS disabled")
    payload = {"api_id": key, "to": to.lstrip("+"), "msg": text, "json": 1}
    if os.getenv("SMS_FROM"):
        payload["from"] = os.environ["SMS_FROM"]
    r = requests.post(
        "https://sms.ru/sms/send", data=payload, timeout=10, allow_redirects=False
    )
    result = r.json()
    if result.get("sms", {}).get(payload["to"], {}).get("status") != "OK":
        raise RuntimeError("SMS failed")


def email_code(to, code):
    msg = EmailMessage()
    msg["To"] = to
    msg["From"] = os.getenv("MAIL_FROM") or "notifications@localhost"
    msg["Subject"] = "Подтверждение входа"
    msg.set_content(f"Код на 10 минут — {code}. Никому не сообщайте код.")
    if local and not os.getenv("SMTP_HOST"):
        (root / ("mail-" + digest(to)[:12] + ".eml")).write_bytes(msg.as_bytes())
        return
    with smtplib.SMTP(
        os.environ["SMTP_HOST"], int(os.getenv("SMTP_PORT", "587")), timeout=10
    ) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        if os.getenv("SMTP_USER"):
            smtp.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
        smtp.send_message(msg)


def challenge(kind, dest, payload):
    ismail = "@" in dest
    run("delete from challenges where expires<=?", now())
    if not local:
        require(
            one("select count(*) n from challenges where destination=?", dest)["n"] < 3,
            "Повторите через 10 минут",
            429,
        )
        require(
            not one(
                "select id from challenges where destination=? and expires>?",
                dest,
                now() + 540,
            ),
            "Новый код можно запросить через минуту",
            429,
        )
    ident = token()
    code = f"{secrets.randbelow(1000000):06d}"
    try:
        if ismail:
            email_code(dest, code)
        else:
            sms(dest, "Код подтверждения: " + code + ". Действует 10 минут.")
    except Exception:
        abort(
            503,
            (
                "Письмо не отправлено. Проверьте SMTP"
                if ismail
                else "SMS не отправлено. Проверьте настройки SMS.RU"
            ),
        )
    run(
        "insert into challenges values(?,?,?,?,?,5,?)",
        ident,
        kind,
        dest,
        digest(ident + code),
        now() + 600,
        json.dumps(payload),
    )
    result = dict(
        challenge=ident, channel="email" if ismail else "sms", reset=kind == "reset"
    )
    if local and not os.getenv("SMTP_HOST" if ismail else "SMS_RU_API_ID"):
        result["local"] = True
        if kind in ("register", "bind"):
            result["demoCode"] = code
    return result


def login(uid):
    key = token()
    run(
        "insert into sessions values(?,?,?,?)",
        digest(key),
        uid,
        request.user_agent.string[:160],
        now() + 2592000,
    )
    r = jsonify(ok=True)
    r.set_cookie(
        "rich", key, max_age=2592000, httponly=True, secure=secure, samesite="Lax"
    )
    return r


def invitation(h, role):
    i = one(
        "select invites.*,u.agency,u.role as parent from invites join users u on issuer=u.id where hash=? and invites.role=? and expires>?",
        h,
        role,
        now(),
    )
    require(
        i
        and (i["parent"] == "chief" or (i["parent"] == "manager" and role == "agent")),
        "Код приглашения неверный, использован или истёк",
        400,
    )
    return i


def bootstrap(d):
    """Only one initial chief, even if the original chief is later deleted."""
    expected = os.getenv("CHIEF_SETUP_CODE", "")
    supplied = d.get("setupCode", "")
    require(len(expected) >= 24 and not one("select key from auth_used where key='bootstrap'")
            and not one("select id from users where role='chief'")
            and isinstance(supplied, str) and secrets.compare_digest(digest(supplied.strip()), digest(expected)),
            "Код создания руководителя неверный или уже использован", 403)
    run("insert into auth_used values('bootstrap',?)", now())


def recovery(d):
    number = phone(d["phone"])
    code = d.get("code", "").strip()
    u = one("select * from users where phone=?", number)
    require(u and len(code) >= 24, "Код восстановления неверный или истёк", 400)
    reset = one("select * from password_resets where uid=? and expires>?", u["id"], now())
    valid = reset and secrets.compare_digest(reset["hash"], digest(code))
    if not valid and u["role"] == "chief":
        expected = os.getenv("CHIEF_RECOVERY_CODE", "")
        target = os.getenv("CHIEF_RECOVERY_PHONE", "")
        key = "recovery:" + digest(expected)
        valid = (len(expected) >= 24 and expected != os.getenv("CHIEF_SETUP_CODE")
                 and target == number and secrets.compare_digest(digest(code), digest(expected))
                 and not one("select key from auth_used where key=?", key))
        if valid:
            run("insert into auth_used values(?,?)", key, now())
    require(valid, "Код восстановления неверный или истёк", 400)
    run("update users set password=? where id=?", password(d["password"]), u["id"])
    run("delete from password_resets where uid=?", u["id"])
    run("delete from sessions where uid=?", u["id"])
    run("delete from feeds where uid=?", u["id"])
    run("delete from challenges where destination=? or destination=?", number, u["email"])
    return {"ok": True, "reset": True}


def issue_reset(d):
    require(g.user["role"] in ("chief", "manager"))
    require(check_password_hash(g.user["password"], d["old"]), "Неверный пароль", 400)
    u = one("select * from users where phone=?", phone(d["phone"]))
    require(u and u["agency"] and u["agency"] == g.user["agency"] and u["id"] != g.uid
            and (g.user["role"] == "chief" and u["role"] in ("manager", "agent")
                 or g.user["role"] == "manager" and u["role"] == "agent" and u["manager"] == g.uid),
            "Сотрудник не найден в вашем отделе", 403)
    code = secrets.token_hex(16)
    run("insert or replace into password_resets values(?,?,?)", u["id"], digest(code), now()+3600)
    return {"code": code}


def create_account(d):
    require(
        not one(
            "select id from users where phone=? or email=?", d["phone"], d["email"]
        ),
        "Телефон или почта уже используются",
        409,
    )
    uid = secrets.token_hex(6)
    agency = manager = None
    if d["role"] == "chief":
        agency = token()
    elif d["role"] in ["manager", "agent"]:
        i = invitation(d["invite"], d["role"])
        agency = i["agency"]
        manager = i["issuer"]
        run("delete from invites where hash=?", d["invite"])
    run(
        "insert into users(id,first,last,name,phone,password,email,verified,twofa,role,agency,manager,settings) values(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        uid,
        d["first"],
        d["last"],
        d["last"] + " " + d["first"],
        d["phone"],
        d["hash"],
        d["email"],
        bool(d["email"]),
        bool(d["email"]),
        d["role"],
        agency,
        manager,
        json.dumps({"sms": not invite_only}),
    )
    if d["role"] == "chief":
        run("insert into agencies values(?,?,?)", agency, d["agency"], uid)
    return login(uid)


def confirm(d):
    ident = d["challenge"]
    row = one(
        "select * from challenges where id=? and expires>? and attempts>0", ident, now()
    )
    require(row, "Запросите новый код", 400)
    if not secrets.compare_digest(digest(ident + d["code"].strip()), row["secret"]):
        run("update challenges set attempts=attempts-1 where id=?", ident)
        g.db.commit()
        abort(400, "Код не подошёл")
    run("delete from challenges where id=?", ident)
    kind = row["kind"]
    p = json.loads(row["payload"])
    if invite_only and kind in ("register", "registerMail", "reset", "resetMail", "bind", "email"):
        abort(400, "Запросите новый код через актуальную форму")
    if kind == "register" and p["email"]:
        return challenge("registerMail", p["email"], p)
    if kind in ("register", "registerMail"):
        return create_account(p)
    uid = p["uid"]
    u = one("select * from users where id=?", uid)
    require(u and u["password"] == p["hash"], "Повторите вход", 401)
    if kind == "login":
        require(u["twofa"] and u["email"] == row["destination"])
        return login(uid)
    if kind == "reset":
        if u["twofa"]:
            return challenge(
                "resetMail", u["email"], dict(p, new=password(d["password"]))
            )
        p["new"] = password(d["password"])
    if kind in ("reset", "resetMail"):
        if kind == "resetMail":
            require(u["email"] == row["destination"])
        run("update users set password=? where id=?", p["new"], uid)
        run("delete from sessions where uid=?", uid)
        run("delete from feeds where uid=?", uid)
        return login(uid)
    require(uid == g.uid)
    if kind == "email":
        require(
            not one(
                "select id from users where email=? and id!=?", row["destination"], uid
            ),
            "Адрес уже занят",
            409,
        )
        run(
            "update users set email=?,twofa=1,verified=1 where id=?",
            row["destination"],
            uid,
        )
    elif kind == "unbind":
        run("update users set email=null,twofa=0,verified=0 where id=?", uid)
    elif kind == "bind":
        require(
            not u["phone"]
            and not one("select id from users where phone=?", row["destination"]),
            "Номер уже занят",
            409,
        )
        run("update users set phone=? where id=?", row["destination"], uid)
    return dict(profile=True)


def auth(action):
    d = request.json
    if action == "confirm":
        return confirm(d)
    if action == "register":
        first, last, _ = names(d)
        number = phone(d["phone"])
        mail = validate_email(d["email"]) if d.get("email") else None
        role = d.get("role", "personal")
        agency = d.get("agency", "").strip()[:150]
        h = digest(d.get("invite", "").strip().upper())
        require(
            role in ("personal", "chief", "manager", "agent"), "Неизвестная роль", 400
        )
        if invite_only:
            require(role != "personal", "Регистрация только для сотрудников агентства", 403)
            require(not mail, "В режиме приглашений почта не требуется", 400)
        if role == "chief":
            require(agency, "Укажите название агентства", 400)
            if invite_only:
                bootstrap(d)
        if role in ("manager", "agent"):
            invitation(h, role)
        require(
            not one("select id from users where phone=? or email=?", number, mail),
            "Телефон или почта уже используются",
            409,
        )
        payload = dict(first=first, last=last, role=role, agency=agency, invite=h,
                       phone=number, email=mail, hash=password(d["password"]))
        if invite_only:
            return create_account(payload)
        return challenge("register", number, payload)
    if action == "login":
        user = d.get("phone", "").strip()
        u = (
            one("select * from users where email=? and phone is null", user.lower())
            if "@" in user
            else one("select * from users where phone=?", phone(user))
        )
        require(
            u and check_password_hash(u["password"], d["password"]),
            "Неверный телефон или пароль",
            401,
        )
        return (
            challenge("login", u["email"], dict(uid=u["id"], hash=u["password"]))
            if u["twofa"]
            else login(u["id"])
        )
    if action == "forgot":
        if invite_only:
            return recovery(d)
        number = phone(d["phone"])
        u = one("select * from users where phone=?", number)
        if not u:
            return dict(challenge=token(), channel="sms", reset=True)
        return challenge("reset", number, dict(uid=u["id"], hash=u["password"]))
    abort(404)


def identity_action(action, d):
    if action == "issueReset":
        require(invite_only)
        return issue_reset(d)
    if action == "invite":
        require(
            g.user["role"] == "chief"
            and d["role"] in ["agent", "manager"]
            or g.user["role"] == "manager"
            and d["role"] == "agent"
        )
        code = secrets.token_hex(16 if invite_only else 6).upper()
        run(
            "insert into invites values(?,?,?,?)",
            digest(code),
            g.uid,
            d["role"],
            now() + 86400,
        )
        return {"code": code}
    require(check_password_hash(g.user["password"], d["old"]), "Неверный пароль", 400)
    payload = dict(uid=g.uid, hash=g.user["password"])
    if action == "bind":
        require(not g.user["phone"])
        if invite_only:
            number = phone(d["phone"])
            require(not one("select id from users where phone=?", number), "Номер уже занят", 409)
            run("update users set phone=? where id=?", number, g.uid)
            return {"profile": True}
        return challenge("bind", phone(d["phone"]), payload)
    if action == "role":
        require(
            g.user["role"] == "legacy" and g.user["phone"],
            "Сначала привяжите телефон",
            400,
        )
        agency = manager = None
        role = d["role"]
        require(role in ("personal", "chief", "manager", "agent"))
        if invite_only:
            require(role != "personal", "Регистрация только для сотрудников агентства", 403)
        if role == "chief":
            if invite_only:
                bootstrap(d)
            require(d.get("agency", "").strip(), "Укажите название агентства", 400)
            agency = token()
            run(
                "insert into agencies values(?,?,?)",
                agency,
                d["agency"].strip()[:150],
                g.uid,
            )
        if role in ("manager", "agent"):
            h = digest(d["invite"].strip().upper())
            i = invitation(h, role)
            agency = i["agency"]
            manager = i["issuer"]
            run("delete from invites where hash=?", h)
        run(
            "update users set role=?,agency=?,manager=? where id=?",
            role,
            agency,
            manager,
            g.uid,
        )
        return {}

    if action == "unbind":
        require(g.user["twofa"] and g.user["phone"])
        return challenge("unbind", g.user["email"], payload)
    if action == "email":
        require(not invite_only, "Почтовый сервис отключён", 400)
        require(not g.user["twofa"], "Сначала отключите прежнюю почту", 400)
        return challenge("email", validate_email(d["email"]), payload)
    abort(404)
