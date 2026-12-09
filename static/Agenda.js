// Виджет Scriptable. Передайте личную ссылку через параметр виджета.
const url = args.widgetParameter || "";
const widget = new ListWidget();
widget.backgroundColor = new Color("#202020");
widget.setPadding(16, 16, 16, 16);
function line(text, size, color = "#ffffff") {
  const label = widget.addText(text);
  label.textColor = new Color(color);
  label.font = Font.semiboldSystemFont(size);
  label.minimumScaleFactor = 0.75;
  widget.addSpacer(6);
}
line("Задачи и встречи", 15, "#ff9565");
try {
  if (!url.startsWith("https://")) throw Error("Укажите ссылку HTTPS");
  const data = await new Request(url).loadJSON();
  if (!data.events) throw Error("Ссылка недоступна");
  widget.url = url.split("/api/feed/")[0] + "/#tasks";
  if (data.overdue) line("Просрочено · " + data.overdue, 13);
  if (!data.events.length) line("Нет ближайших событий", 13);
  for (const event of data.events.slice(
    0,
    config.widgetFamily === "small" ? 2 : 3,
  )) {
    const d = new Date(event.time * 1000);
    line(
      d.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }) +
        "  " +
        event.type,
      12,
    );
  }
} catch (e) {
  line("Проверьте ссылку и подключение", 12);
}
widget.refreshAfterDate = new Date(Date.now() + 900000);
Script.setWidget(widget);
if (!config.runsInWidget) await widget.presentMedium();
Script.complete();
