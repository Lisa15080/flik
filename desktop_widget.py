"""Small always-on-top desktop agenda. The private URL is held in memory only."""

import tkinter as tk
from tkinter.simpledialog import askstring
from datetime import datetime
import threading, queue, re, json, urllib.request, webbrowser


def render(data):
    result = [f"Просрочено · {data['overdue']}"] if data["overdue"] else []
    for e in data["events"]:
        result.append(
            datetime.fromtimestamp(e["time"]).strftime("%d.%m   %H:%M")
            + "     "
            + e["type"]
        )
    return "\n".join(result) or "Ближайших событий нет"


def main():
    win = tk.Tk()
    win.title("Задачи и встречи")
    win.withdraw()
    url = askstring(
        "Уведомления", "Введите личную ссылку виджета из профиля", parent=win, show="•"
    )
    if not url or not re.fullmatch(
        r"(?:https://[\w.-]+|http://(?:localhost|127\.0\.0\.1))(?::\d+)?/api/feed/[\w-]+",
        url,
    ):
        return
    win.deiconify()
    win.attributes("-topmost", True)
    win.configure(bg="#202020")
    win.resizable(False, False)
    tk.Label(
        win,
        text="Задачи и встречи",
        fg="#ff9565",
        bg="#202020",
        font=("Arial", 17, "bold"),
    ).pack(anchor="w", padx=20, pady=14)
    body = tk.Label(
        win,
        text="Загрузка…",
        font=("Arial", 14),
        justify="left",
        anchor="w",
        width=28,
        fg="white",
        bg="#202020",
    )
    body.pack(padx=20)
    tk.Button(
        win,
        text="Открыть приложение",
        command=lambda: webbrowser.open(url.split("/api/feed/")[0] + "/#tasks"),
    ).pack(pady=14)
    q = queue.Queue()

    def refresh():
        try:
            with urllib.request.urlopen(url, timeout=8) as r:
                q.put(render(json.load(r)))
        except Exception:
            q.put("Проверьте подключение и ключ")

    def poll():
        if not q.empty():
            body.configure(text=q.get())
        win.after(500, poll)

    def start():
        threading.Thread(target=refresh, daemon=True).start()
        win.after(60000, start)

    start()
    poll()
    win.mainloop()


if __name__ == "__main__":
    main()
