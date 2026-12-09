import os, time, json, logging
from db import connect, now


def tick():
    with connect() as db:
        db.execute("begin immediate")
        for t in db.execute(
            "select tasks.id,title,coalesce(person,owner) as owner,due from tasks left join properties on pid=properties.id where done=0 and sent=0 and due<=?",
            (now(),),
        ).fetchall():
            kind = (
                "Просроченная задача"
                if t["due"] < now() - 3600
                else (
                    "Звонок"
                    if "звон" in t["title"].lower()
                    else "Встреча" if "встреч" in t["title"].lower() else "Задача"
                )
            )
            db.execute(
                "insert into notices(uid,at,kind,sent) values(?,?,?,0)",
                (t["owner"], now(), kind),
            )
            db.execute("update tasks set sent=1 where id=?", (t["id"],))
        db.execute("delete from sessions where expires<?", (now(),))
        db.execute("delete from codes where expires<?", (now(),))
        db.execute("delete from notices where at<?", (now() - 2592000,))
    from identity import sms

    with connect() as db:
        db.execute("delete from challenges where expires<=?", (now(),))
        db.execute("delete from invites where expires<=?", (now(),))
        db.execute("delete from password_resets where expires<=?", (now(),))
        db.execute("delete from notices where at<?", (now() - 2592000,))
        for n in db.execute(
            "select notices.rowid as n,phone,kind,settings from notices join users on uid=users.id where sms=0 and at>?",
            (now() - 86400,),
        ).fetchall():
            s = json.loads(n["settings"])
            if n["phone"] and s.get("sms") and n["kind"] not in s.get("mute", []) and (os.getenv("SMS_RU_API_ID") or os.getenv("AUTH_MODE", "invite").lower() == "sms"):
                try:
                    sms(
                        n["phone"],
                        n["kind"] + ". Откройте приложение, чтобы посмотреть детали.",
                    )
                except Exception:
                    logging.warning("SMS delivery failed")
                    db.execute("update notices set sms=-1 where rowid=?", (n["n"],))
                    continue
            db.execute("update notices set sms=1 where rowid=?", (n["n"],))
    if not os.getenv("VAPID_PRIVATE"):
        return
    from pywebpush import webpush, WebPushException

    with connect() as db:
        for n in db.execute(
            "select notices.rowid as n,uid,kind,settings from notices join users on uid=users.id where sent=0 and at>?",
            (now() - 86400,),
        ).fetchall():
            if n["kind"] not in json.loads(n["settings"]).get("mute", []):
                for sub in db.execute(
                    "select push.* from push join sessions on sid=sessions.id where uid=?",
                    (n["uid"],),
                ).fetchall():
                    try:
                        webpush(
                            json.loads(sub["subscription"]),
                            data="Уведомление",
                            vapid_private_key=os.environ["VAPID_PRIVATE"],
                            vapid_claims={"sub": os.environ["VAPID_SUBJECT"]},
                            timeout=8,
                        )
                    except WebPushException as e:
                        if e.response is not None and e.response.status_code in (
                            404,
                            410,
                        ):
                            db.execute("delete from push where sid=?", (sub["sid"],))
                        else:
                            logging.warning("Push delivery failed")
            db.execute("update notices set sent=1 where rowid=?", (n["n"],))


def worker():
    while True:
        try:
            tick()
        except Exception:
            logging.error("Ошибка планировщика")
        time.sleep(20)
