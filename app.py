from flask import Flask, request, send_from_directory, jsonify, make_response, Response
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.exceptions import HTTPException
from email.message import EmailMessage
from collections import defaultdict, deque
from urllib.parse import urlparse
import re, smtplib, ssl, threading, base64
from db import *
from properties import api, photo

app = Flask(__name__)
app.config.update(MAX_CONTENT_LENGTH=22 * 1024**2)
migrate()
from integrations import integration

app.register_blueprint(api)
app.register_blueprint(integration)
from identity import auth, roles, local, secure, password, identity_action, names, invite_only

app.add_url_rule("/api/auth/<action>", view_func=auth, methods=["POST"])
buckets = defaultdict(deque)
lock = threading.Lock()


@app.before_request
def begin():
    if not request.path.startswith("/api/"):
        return
    if local:
        require(
            request.host.split(":")[0] in ("localhost", "127.0.0.1"),
            "Для сетевой работы настройте APP_URL",
        )
    if request.method != "GET":
        require(request.headers.get("X-Rich") == "1")
        require(request.headers.get("Sec-Fetch-Site") in (None, "same-origin", "none"))
    if request.path.startswith(
        ("/api/auth", "/api/agents", "/api/link", "/api/account")
    ):
        with lock:
            q = buckets[(request.remote_addr, request.path.split("/")[2])]
            while q and q[0] < now() - 60:
                q.popleft()
            require(len(q) < 30, "Слишком много попыток. Подождите минуту", 429)
            q.append(now())
    g.db = connect()
    if (
        request.method != "GET" and request.endpoint != "integration.locate"
    ) or request.endpoint in ("api.read", "api.file"):
        run("begin immediate")
    g.sid = digest(request.cookies.get("rich", ""))
    g.user = one(
        "select users.* from sessions join users on uid=users.id where sessions.id=? and expires>?",
        g.sid,
        now(),
    )
    g.uid = g.user and g.user["id"]
    if not request.path.startswith(
        ("/api/auth/", "/api/link", "/api/file/", "/api/feed/")
    ):
        require(g.uid, "Войдите в аккаунт", 401)
        if request.headers.get("X-Agent"):
            require(
                g.uid == request.headers["X-Agent"],
                "Аккаунт изменился. Обновите страницу",
                401,
            )


@app.after_request
def finish(r):
    if "db" in g and r.status_code < 400:
        g.db.commit()
    r.headers.update(
        {
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; frame-src blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
            "Cache-Control": (
                "private, no-store" if request.path.startswith("/api/") else "no-cache"
            ),
        }
    )
    return r


@app.teardown_request
def close(e):
    if "db" in g:
        g.db.close()


@app.errorhandler(HTTPException)
def error(e):
    return {"error": e.description if e.code != 413 else "Файл слишком большой"}, e.code


@app.errorhandler(ValueError)
@app.errorhandler(TypeError)
@app.errorhandler(KeyError)
def bad(e):
    return {"error": "Проверьте введённые данные"}, 400


@app.get("/")
@app.get("/sw.js")
def home():
    return send_from_directory("static", request.path.strip("/") or "index.html")


@app.get("/api/auth/config")
def auth_config():
    return {"inviteOnly": invite_only}


@app.get("/api/me")
def me():
    u = g.user
    return dict(
        id=g.uid,
        name=u["name"],
        email=u["email"],
        phone=u["phone"],
        first=u["first"],
        last=u["last"],
        role=u["role"],
        roleTitle=roles[u["role"]],
        twofa=u["twofa"],
        agency=(one("select title from agencies where id=?", u["agency"]) or {}).get(
            "title"
        ),
        smsReady=bool(os.getenv("SMS_RU_API_ID")),
        verified=u["verified"],
        settings=json.loads(u["settings"]),
        avatar=bool(u["avatar"]),
        local=local,
        vapid=os.getenv("VAPID_PUBLIC", ""),
        notices=rows(
            "select at,kind from notices where uid=? order by at desc limit 25", g.uid
        ),
        sessions=rows(
            "select id,device,expires,id=? as current from sessions where uid=? and expires>?",
            g.sid,
            g.uid,
            now(),
        ),
    )


@app.route("/api/avatar", methods=["GET", "POST"])
def avatar():
    if request.method == "GET":
        return Response(g.user["avatar"], mimetype="image/jpeg")
    run(
        "update users set avatar=? where id=?",
        photo(request.files["file"].read())[1],
        g.uid,
    )
    return {}


@app.post("/api/account/<action>")
def account(action):
    d = request.json
    if action == "logout" or action == "revoke":
        run(
            "delete from sessions where uid=? and id=?",
            g.uid,
            g.sid if action == "logout" else d["id"],
        )
        r = jsonify(ok=True)
        if action == "logout":
            r.delete_cookie("rich")
        return r
    if action in ("invite", "email", "unbind", "bind", "role", "issueReset"):
        return identity_action(action, d)
    if action in ("password", "delete"):
        require(
            check_password_hash(g.user["password"], d["old"]), "Неверный пароль", 400
        )
        if action == "delete":
            require(
                not one("select id from users where manager=?", g.uid),
                "Сначала необходимо передать подчинённых",
                409,
            )
            run("delete from users where id=?", g.uid)
        else:
            run(
                "update users set password=? where id=?", password(d["password"]), g.uid
            )
            run("delete from sessions where uid=? and id!=?", g.uid, g.sid)
            run("delete from password_resets where uid=?", g.uid)
    elif action == "profile":
        first, last, name = names(d)
        require(len(json.dumps(d["settings"])) < 10000)
        run(
            "update users set first=?,last=?,name=?,settings=? where id=?",
            first,
            last,
            name,
            json.dumps(d["settings"]),
            g.uid,
        )
    elif action == "push":
        run("delete from push where sid=?", g.sid)
        if d:
            url = urlparse(d["endpoint"])
            require(
                url.scheme == "https"
                and url.hostname
                in (
                    "fcm.googleapis.com",
                    "updates.push.services.mozilla.com",
                    "web.push.apple.com",
                    "wns2-bl2p.notify.windows.com",
                )
                and not url.username
                and not url.port
            )
            run("insert into push values(?,?)", g.sid, json.dumps(d))
    else:
        abort(404)
    return {}


@app.post("/api/agents")
def agents():
    require(g.user["role"] != "personal")
    q = request.json["q"].strip().lower()
    require(len(q) >= 3, "Введите минимум три символа", 400)
    return [
        dict(id=u["id"], name=u["name"])
        for u in rows(
            "select id,name,email,settings from users where id!=? and role!='personal'",
            g.uid,
        )
        if q in (u["email"], u["id"])
        or (not json.loads(u["settings"]).get("private") and q in u["name"].lower())
    ][:6]


@app.get("/openapi.json")
def schema():
    from openapi_spec import spec

    return spec(app)


if __name__ == "__main__":
    from waitress import serve
    from scheduler import worker

    threading.Thread(target=worker, daemon=True).start()
    serve(
        app,
        host=os.getenv("HOST", "127.0.0.1"),
        port=int(os.getenv("PORT", "8787")),
        max_request_body_size=23 * 1024**2,
    )
