import { api, bindAgent, pending, put, remove, clear } from "./storage.js";
const [S, icons] = await Promise.all(
  ["schema", "icons"].map((n) =>
    fetch("/static/" + n + ".json").then((r) => r.json()),
  ),
);
const { groups, blocks, labels, statuses } = S,
  $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)],
  root = $("#root"),
  modal = $("#modal"),
  ls = localStorage;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
let me,
  items = [],
  tab = "mine",
  filters = {},
  query = "",
  list = ls.view === "list",
  current,
  edit = false,
  part = 0,
  taskItems = [],
  more = false,
  offset = 0,
  loading = false,
  linkKey = "",
  toastTimer,
  delay,
  writing = Promise.resolve(),
  syncing,
  activeFiles = [],
  offline = false,
  mode = "login",
  chosenEmail = "",
  lastNotice = 0;
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const uid = () => crypto.randomUUID(),
  now = () => Math.floor(Date.now() / 1000),
  num = (v) => (v == null ? "—" : Number(v).toLocaleString("ru-RU")),
  money = (v) => (v == null ? "Цена не указана" : num(v) + " ₽");
const icon = (name, size = 19) =>
  '<svg width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  (icons[name] || "") +
  "</svg>";

const btn = (a, t = "", ic = "", cls = "", v = "", tip = "") =>
  '<button type="button" class="' +
  cls +
  (!t ? " square" : "") +
  '" data-a="' +
  a +
  '" data-v="' +
  esc(v) +
  '" ' +
  (tip ? 'title="' + esc(tip) + '" aria-label="' + esc(tip) + '"' : "") +
  ">" +
  (ic ? icon(ic) : "") +
  t +
  "</button>";
const input = (name, label, value = "", type = "text", extra = "") =>
  "<label>" +
  label +
  '<input type="' +
  type +
  '" name="' +
  name +
  '" value="' +
  esc(value) +
  '" ' +
  extra +
  "></label>";
const opt = (options, value) =>
  options
    .map((x, i) => {
      const [v, l] = Array.isArray(x) ? x : [x, x];
      return (
        '<option value="' +
        esc(v) +
        '" ' +
        (String(v) === String(value) ? "selected" : "") +
        ">" +
        esc(l) +
        "</option>"
      );
    })
    .join("");
const select = (n, l, options, v) =>
  "<label>" +
  l +
  '<select name="' +
  n +
  '">' +
  opt(options, v) +
  "</select></label>";
const check = (n, l, on = false, v = "1") =>
  '<label class="check"><input type="checkbox" name="' +
  n +
  '" value="' +
  esc(v) +
  '" ' +
  (on ? "checked" : "") +
  ">" +
  esc(l) +
  "</label>";
function notify(s) {
  clearTimeout(toastTimer);
  (modal.open ? modal : document.body).append($("#toast"));
  $("#toast").textContent = s;
  $("#toast").className = "show";
  toastTimer = setTimeout(() => ($("#toast").className = ""), 4000);
}
function error(e) {
  console.error(e);
  notify(
    e instanceof TypeError && !navigator.onLine
      ? "Нет подключения к интернету"
      : e.message || "Ошибка",
  );
}
window.addEventListener("unhandledrejection", (e) => error(e.reason));
modal.addEventListener("cancel", (e) => {
  if (conflict) e.preventDefault();
});
function popup(title, body, wide = false) {
  if (modal.contains($("#toast"))) document.body.append($("#toast"));
  modal.className = wide ? "wide" : "";
  modal.innerHTML =
    "<header><h2>" +
    esc(title) +
    "</h2>" +
    btn("close", "", "X", "ghost", "", "Закрыть") +
    "</header>" +
    body;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function form(action, body, title = "Сохранить") {
  return (
    '<form data-form="' +
    action +
    '">' +
    body +
    '<button class="primary fill">' +
    title +
    "</button></form>"
  );
}
const themes = [
  ["light", "Светлая"],
  ["dark", "Тёмная"],
  ["auto", "Системная"],
];
function theme(t) {
  document.documentElement.dataset.theme = ls.theme = t || "auto";
}
theme(ls.theme);
let inviteOnly = true;
let authStep,
  enteredPhone = "",
  mapView = ls.view === "map";
const isPrivate = () => me?.role === "personal";
const isHead = () => ["chief", "manager"].includes(me?.role);
const roleOptions = [
  ["chief", "Главный руководитель отдела продаж"],
  ["manager", "Руководитель отдела продаж"],
  ["agent", "Агент"],
];
function codeForm(step) {
  return (
    "<p>" +
    (step.channel === "sms" ? "Введите код из SMS" : "Введите код из письма") +
    "</p>" +
    (step.local
      ? '<div class="hint">' +
        (step.demoCode
          ? "Локальный режим · код " + step.demoCode
          : "Локальный режим · откройте " +
            (step.channel === "sms" ? "sms-local.log" : "письмо mail-….eml") +
            " в папке данных сервера") +
        "</div>"
      : "") +
    input(
      "code",
      "Код подтверждения",
      "",
      "text",
      'required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"',
    ) +
    (step.reset
      ? input(
          "password",
          "Новый пароль",
          "",
          "password",
          'required minlength="10" autocomplete="new-password"',
        )
      : "")
  );
}
function auth(m = "login", step = null) {
  me = null;
  bindAgent("");
  mode = m;
  authStep = step;
  const reg = m === "register",
    login = m === "login";
  let fields = step
    ? codeForm(step)
    : (reg
        ? '<div class="grid names">' +
          input(
            "first",
            "Имя",
            "",
            "text",
            'required autocomplete="given-name"',
          ) +
          input(
            "last",
            "Фамилия",
            "",
            "text",
            'required autocomplete="family-name"',
          ) +
          "</div>" +
          (inviteOnly ? '<input type="radio" name="kind" value="agency" checked hidden>' : '<div class="accountKind"><label><input type="radio" name="kind" value="personal" checked>Частное лицо</label><label><input type="radio" name="kind" value="agency">Агентство</label></div>') +
          '<div class="stack" id="agency"' + (inviteOnly ? '' : ' hidden') + '>' +
          select("role", "Роль в агентстве", roleOptions, "agent") +
          '<div id="company" hidden>' +
          input("agency", "Название агентства") +
          (inviteOnly ? input("setupCode", "Секретный код создания руководителя", "", "password", 'autocomplete="off"') : "") +
          '</div><div id="join">' +
          input("invite", "Код приглашения", "", "text", inviteOnly ? "required" : "") +
          "</div></div>"
        : "") +
      input(
        "phone",
        "Номер телефона",
        enteredPhone,
        login ? "text" : "tel",
        'required placeholder="+7 999 123-45-67" autocomplete="username" ' +
          (login ? "" : 'inputmode="tel"'),
      ) +
      (login
        ? '<small class="legacy">До привязки телефона можно ввести прежнюю почту.</small>'
        : "") +
      (reg && !inviteOnly
        ? input(
            "email",
            "Почта для двухфакторного входа · необязательно",
            "",
            "email",
            'autocomplete="email" placeholder="name@example.ru"',
          )
        : "") +
      (m === "forgot"
        ? (inviteOnly ? input("code", "Код восстановления от руководителя", "", "password", "required") + input("password", "Новый пароль", "", "password", 'required minlength="10" autocomplete="new-password"') : "")
        : '<div><div class="row"><label for="pw">Пароль</label>' +
          (login ? btn("auth", "Забыли пароль?", "", "text", "forgot") : "") +
          '</div><div class="field">' +
          icon("LockKeyhole") +
          '<input id="pw" type="password" name="password" required minlength="10" autocomplete="' +
          (login ? "current" : "new") +
          '-password" placeholder="' +
          (login ? "Введите пароль" : "Не менее 10 символов") +
          '">' +
          btn("eye", "", "Eye", "ghost", "", "Показать пароль") +
          "</div></div>");
  root.innerHTML =
    '<div class="auth ' +
    (reg ? "register" : "") +
    '"><section class="hero"><div><h1>От осмотра<br>до сделки<span>.</span></h1><p>Объекты, встречи и документы в одном месте</p></div></section><section class="login">' +
    btn(
      "theme",
      "",
      ls.theme === "dark" ? "Sun" : "Moon",
      "switch",
      "",
      "Сменить тему",
    ) +
    '<div class="loginbox"><h1>' +
    {
      login: "Вход",
      register: "Регистрация",
      forgot: "Смена пароля",
      confirm: "Подтверждение",
    }[m] +
    "</h1><p>" +
    (login
      ? "Войдите в рабочее пространство"
      : reg
        ? (inviteOnly ? "Регистрация сотрудников по приглашению" : "Создайте личный аккаунт или присоединитесь к команде")
        : m === "forgot"
          ? (inviteOnly ? "Запросите одноразовый код у руководителя. SMS не требуется." : "Отправим код на привязанный номер")
          : "") +
    '</p><form data-form="auth">' +
    fields +
    '<div id="autherror" role="alert"></div><button class="primary fill">' +
    (step
      ? "Подтвердить"
      : reg
        ? (inviteOnly ? "Зарегистрироваться" : "Продолжить")
        : login
          ? "Войти"
          : (inviteOnly ? "Сменить пароль" : "Получить код")) +
    icon("ArrowRight", 21) +
    "</button></form><footer>" +
    (login
      ? "Нет аккаунта? " +
        btn("auth", "Зарегистрироваться", "", "text", "register")
      : btn("auth", "Вернуться ко входу", "ArrowLeft", "text", "login")) +
    "</footer></div></section></div>";
}
async function boot() {
  linkKey = location.hash.startsWith("#share/") ? location.hash.slice(7) : "";
  if (linkKey) {
    try {
      current = await api("link", { key: linkKey });
      return presentation(current);
    } catch (e) {
      if (e.status === 401) {
        auth();
        notify("Для просмотра войдите в аккаунт");
        return;
      }
      root.innerHTML =
        '<div class="empty">' +
        '<h2>Ссылка недоступна</h2><a href="/">На главную</a></div>';
      return;
    }
  }
  let [m, c] = location.hash.slice(1).split("/");

  try {
    me = await api("me");
    offline = false;
    ls.uid = me.id;
    ls.role = me.role;
    theme(me.settings.theme || ls.theme);
  } catch (e) {
    if (e.status === 401 || !ls.uid) {
      ls.removeItem("uid");
      return auth();
    }
    me = { id: ls.uid, role: ls.role, name: "Офлайн", settings: {} };
    offline = true;
  }
  bindAgent(me.id);
  if (!offline) await sync();
  if (conflict) return;
  if (m === "tasks" && isPrivate()) tab = "mine";
  if (m === "tasks" && !offline && !isPrivate()) return tasks();
  if (m === "profile" && !offline) return profile();
  if (m === "object" && c) return open(c);
  if (m === "new") return create();
  tab =
    !isPrivate() &&
    (["mine", "archive", "shared", "draft"].includes(m) ||
      (m === "team" && isHead()))
      ? m
      : "mine";
  await portfolio();
}
async function go(path) {
  modal.close();
  await flush();
  if (location.hash === "#" + path) return boot();
  location.hash = path;
}
window.addEventListener("storage", (e) => {
  if (e.key === "uid" && me && e.newValue !== me.id) location.replace("/");
});
window.onhashchange = async () => {
  modal.close();
  await flush();
  current = null;
  window.scrollTo(0, 0);
  await boot();
};
const navs = [
  ["mine", "Объекты", "Building2"],
  ["new", "Добавить", "CirclePlus"],
  ["tasks", "Задачи", "CalendarDays"],
  ["profile", "Профиль", "UserRound"],
];
function shell(content, page = "mine") {
  const nav = navs
    .filter(([v]) => !isPrivate() || ["mine", "new"].includes(v))
    .map(([v, t, i]) =>
      btn(
        "go",
        t,
        i,
        (page === v ? "active " : "") + (v === "new" ? "mobile" : ""),
        v,
      ),
    )
    .join("");
  const unread = (me.notices || []).filter(
    (n) => n.at > Number(ls.seen || 0) && !me.settings.mute?.includes(n.kind),
  ).length;
  root.innerHTML =
    '<div class="top"><div class="wrap"><a class="brand" href="#mine">' +
    icon("Building2", 25) +
    "<strong>" +
    esc(me.agency || "Недвижимость") +
    "</strong></a><nav>" +
    nav +
    '</nav><div class="actions">' +
    btn(
      "notices",
      "",
      "Bell",
      "ghost " + (unread ? "dot" : ""),
      "",
      "Уведомления",
    ) +
    btn(
      "go",
      me.avatar
        ? '<img src="/api/avatar" alt="Профиль">'
        : esc(me.name.slice(0, 1)),
      "",
      "avatar",
      "profile",
      "Профиль",
    ) +
    '</div></div></div><div class="wrap page">' +
    (offline
      ? '<div class="hint">Нет подключения. Доступны локальные черновики.</div>'
      : "") +
    content +
    "</div>";
}
const tabs = {
  mine: "Мои объекты",
  shared: "Общие объекты",
  team: "Объекты команды",
  draft: "Черновики",
  archive: "Архив",
};
const addr = (p) =>
  [
    p.data.location?.city,
    p.data.address?.street,
    p.data.address?.house,
    p.data.address?.building && "корп. " + p.data.address.building,
    p.data.private?.flat && "кв. " + p.data.private.flat,
  ]
    .filter(Boolean)
    .join(", ") ||
  p.data.location?.district ||
  (p.role === "owner" ? "Без адреса" : "Объект");
const specs = (p) =>
  [
    p.data.main?.commercial ||
      p.data.main?.format ||
      (p.data.main?.kind === "Студия"
        ? "Студия"
        : p.data.main?.type === "Комната"
          ? "Комната"
          : p.data.main?.rooms != null
            ? (p.data.main.rooms === 6 ? "6+" : p.data.main.rooms) + "-комн."
            : p.data.main?.type),
    p.data.area?.area != null ? num(p.data.area.area) + " м²" : null,
    p.data.main?.floor != null
      ? p.data.main.floor +
        (p.data.main.floors ? "/" + p.data.main.floors : "") +
        " этаж"
      : null,
    p.data.location?.metro && "м. " + p.data.location.metro,
  ]
    .filter(Boolean)
    .map(esc)
    .join(" · ");
const src = (f, small = false) =>
  f.local || "/api/file/" + f.ticket + (small ? "?small=1" : "");
const cover = (p) =>
  p.files.find((f) => f.cover) || p.files.find((f) => f.section === "photos");
const date = (v, time = false) =>
  new Date(typeof v === "number" ? v * 1000 : v).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: me?.settings?.zone || undefined,
  });
const nearest = (p) => p.tasks?.find((t) => !t.done);
function card(p) {
  const f = cover(p),
    t = nearest(p);
  return (
    '<article class="card"><a href="#object/' +
    p.id +
    '"><div class="cover">' +
    (f
      ? '<img loading="lazy" src="' + src(f, true) + '" alt="">'
      : icon("Building2", 44)) +
    '<span class="badge">' +
    (p.pending ? "Ожидает синхронизации" : statuses[p.status]) +
    '</span></div><div class="info"><h2>' +
    money(p.data.price?.price) +
    "</h2><strong>" +
    esc(addr(p)) +
    "</strong><p>" +
    (p.agentName ? esc(p.agentName) + " · " : "") +
    specs(p) +
    "</p><small>" +
    (t
      ? icon("CalendarClock", 15) + esc(t.title) + " · " + date(t.due, true)
      : "Изменено " + date(p.updated)) +
    "</small></div></a>" +
    btn("menu", "", "Ellipsis", "float", p.id, "Действия") +
    "</article>"
  );
}
async function portfolio() {
  edit = false;
  current = null;
  items = [];
  offset = 0;
  more = false;
  shell(
    '<div class="row title"><h1>' +
      tabs[tab] +
      ' <sup id="count"></sup></h1>' +
      btn("go", "Добавить объект", "Plus", "primary desktop", "new") +
      '</div><div class="tabs">' +
      Object.entries(tabs)
        .filter(([v]) =>
          isPrivate() ? v === "mine" : v !== "team" || isHead(),
        )
        .map(([v, t]) => btn("tab", t, "", v === tab ? "active" : "", v))
        .join("") +
      '</div><div class="toolbar"><div class="field">' +
      icon("Search") +
      '<input id="search" type="search" placeholder="Адрес, метро, собственник или телефон" value="' +
      esc(query) +
      '"></div>' +
      btn(
        "filter",
        "<span>Фильтры</span>",
        "SlidersHorizontal",
        Object.keys(filters).length ? "selected" : "",
        "",
        "Фильтры",
      ) +
      '<div class="seg">' +
      btn(
        "view",
        "",
        "LayoutGrid",
        !list && !mapView ? "active" : "",
        "grid",
        "Карточки",
      ) +
      btn(
        "view",
        "",
        "List",
        list && !mapView ? "active" : "",
        "list",
        "Список",
      ) +
      btn("view", "", "MapPin", mapView ? "active" : "", "map", "Карта") +
      '</div></div><div id="cards"><div class="loader"></div></div>',
  );
  $("#search").oninput = (e) => {
    query = e.target.value;
    drawCards();
    if (more) load(true);
  };
  await load(mapView || !!query || Object.keys(filters).length);
}
async function load(all) {
  if (loading) return;
  loading = true;
  try {
    do {
      if (!offline) {
        let r = await api("properties?tab=" + tab + "&offset=" + offset);
        items.push(...r.items);
        offset += r.items.length;
        more = r.more;
      }
      if (!(all || query || Object.keys(filters).length) || offline) break;
    } while (more);
    for (let row of await pending(me.id)) {
      if (row.file) continue;
      let i = items.findIndex((p) => p.id === row.key);
      if (i >= 0) items.splice(i, 1);
      if (tab === "draft" || offline)
        items.unshift({ ...row.value, pending: true });
    }
    drawCards();
  } finally {
    loading = false;
  }
}
function drawCards() {
  if (!$("#cards")) return;
  let f = filters;
  let shown = items.filter((p) => {
    const d = p.data,
      hay = [
        addr(p),
        d.location?.district,
        d.location?.metro,
        ...(d.owners || []).flatMap((o) => [o.name, o.phone, o.alt]),
      ]
        .join(" ")
        .toLowerCase();
    if (
      !hay.includes(query.toLowerCase()) &&
      !(
        query.replace(/\D/g, "").length >= 3 &&
        hay.replace(/\D/g, "").includes(query.replace(/\D/g, ""))
      )
    )
      return false;
    for (let [k, v] of Object.entries(f)) {
      let val = {
        price: d.price?.price,
        area: d.area?.area,
        rooms: d.main?.rooms,
        status: p.status,
        district: d.location?.district,
        contact: nearest(p) ? "1" : "0",
        created: p.created,
        updated: p.updated,
      }[k.split("_")[0]];
      if (val == null) return false;
      if (k === "rooms" && Number(v) !== val) return false;
      if (
        k.endsWith("_min")
          ? val < Number(v)
          : k.endsWith("_max")
            ? val > Number(v)
            : ["created", "updated"].includes(k)
              ? val < new Date(v) / 1000
              : !String(val).toLowerCase().includes(v.toLowerCase())
      )
        return false;
    }
    return true;
  });
  $("#count").textContent = shown.length + (more ? "+" : "");
  if (mapView) return portfolioMap(shown);
  $("#cards").innerHTML = shown.length
    ? '<div class="cards ' +
      (list ? "list" : "") +
      '">' +
      shown.map(card).join("") +
      "</div>" +
      (more ? btn("more", "Показать ещё", "", "center") : "")
    : '<section class="empty"><div class="round">' +
      icon(tab === "archive" ? "Archive" : "Building2", 32) +
      "</div><h2>" +
      (query || Object.keys(f).length
        ? "Ничего не найдено"
        : {
            mine: "Добавьте первый объект",
            team: "У команды пока нет объектов",
            archive: "В архиве пока пусто",
            shared: "Нет общих объектов",
            draft: "Нет черновиков",
          }[tab]) +
      "</h2><p>" +
      (query || Object.keys(f).length
        ? "Попробуйте изменить запрос или фильтры"
        : {
            team: "Здесь появятся объекты приглашённых сотрудников.",
            mine: "Начните с адреса. Остальное можно заполнить во время осмотра.",
            draft: "Здесь появятся незавершённые анкеты.",
            shared:
              "Здесь появятся квартиры, которыми с вами поделятся коллеги.",
            archive: "Здесь будут храниться архивные карточки.",
          }[tab]) +
      "</p>" +
      (query || Object.keys(f).length
        ? btn("reset", "Сбросить фильтры", "RotateCcw")
        : ["mine", "draft"].includes(tab)
          ? btn("go", "Добавить объект", "Plus", "primary", "new")
          : "") +
      "</section>";
}
function filter() {
  popup(
    "Фильтры",
    form(
      "filters",
      '<div class="grid">' +
        ["price", "area"]
          .map((k, i) =>
            ["min", "max"]
              .map((x, j) =>
                input(
                  k + "_" + x,
                  (i ? "Площадь, м²" : "Цена, ₽") + (j ? " до" : " от"),
                  filters[k + "_" + x],
                  "number",
                  'step="any"',
                ),
              )
              .join(""),
          )
          .join("") +
        input("rooms", "Комнат", filters.rooms, "number") +
        input("district", "Район", filters.district) +
        select(
          "status",
          "Статус",
          [["", "Любой"], ...statuses.map((x, i) => [i, x])],
          filters.status,
        ) +
        select(
          "contact",
          "Есть контакт",
          [
            ["", "Любой"],
            ["1", "Да"],
            ["0", "Нет"],
          ],
          filters.contact,
        ) +
        input("created", "Добавлено с", filters.created, "date") +
        input("updated", "Изменено с", filters.updated, "date") +
        "</div>" +
        btn("reset", "Сбросить фильтры", "", "text"),
      "Применить",
    ),
  );
}
let revision = 0,
  dirty = false,
  conflict = null;
function indicator(t) {
  if ($("#saving")) $("#saving").textContent = t;
}
function queue() {
  if (!current || !edit || ls.uid !== me.id) return;
  dirty = true;
  revision++;
  if (location.hash === "#new") {
    history.replaceState(null, "", "#object/" + current.id);
  }
  indicator(
    navigator.onLine
      ? "Сохранение…"
      : "Нет подключения · ожидает синхронизации",
  );
  const obj = structuredClone({
      ...current,
      files: [],
      history: [],
      comments: [],
      tasks: [],
    }),
    id = me.id;
  const row = { key: obj.id, uid: id, value: obj, mutation: uid() };
  writing = writing
    .catch(error)
    .then(() => put(row))
    .catch((e) => {
      indicator("Ошибка локального сохранения");
      throw e;
    });
  clearTimeout(delay);
  delay = setTimeout(() => sync(), 1250);
}
async function flush() {
  clearTimeout(delay);
  await writing;
  if (dirty && navigator.onLine) await sync();
}
async function sync() {
  if (!me || !navigator.onLine || linkKey || conflict || ls.uid !== me.id)
    return;
  if (syncing) {
    await syncing;
    await writing;
    if (!conflict && (dirty || (await pending(me.id)).length)) return sync();
    return;
  }
  syncing = (async () => {
    await writing;
    const rows = await pending(me.id);
    for (const row of rows.filter((r) => !r.file)) {
      let p = row.value;
      try {
        if (conflict?.key === p.id) continue;
        let r = await api(
          "properties/" + p.id,
          { ...p, mutation: row.mutation },
          "PUT",
        );
        if (
          r.initial != null &&
          current?.id === p.id &&
          current.mask.includes("terms")
        )
          (current.data.terms ??= {}).initial ??= r.initial;
        if (current?.id === p.id) {
          current.version = r.version;
          current.reason = "";
          current.comment = "";
        }
        writing = writing.then(async () => {
          const latest = (await pending(row.uid)).find(
            (x) => x.key === row.key,
          );
          if (!latest) return;
          if (latest.mutation === row.mutation) {
            await remove(row.key);
            if (current?.id === p.id) {
              dirty = false;
              indicator("Все изменения сохранены");
            }
          } else {
            latest.value.version = r.version;
            await put(latest);
          }
        });
        await writing;
      } catch (e) {
        if ((e.status === 403 || e.status === 404) && p.role !== "owner") {
          await remove(row.key);
          for (let f of rows.filter((f) => f.pid === row.key))
            await remove(f.key);
          if (current?.id === row.key) {
            dirty = false;
            edit = false;
            current = null;
            location.hash = "mine";
          }
          notify("Доступ отозван. Локальная копия удалена.");
          continue;
        }
        if (e.status === 409) {
          conflict = row;
          indicator("Конфликт версий");
          popup(
            "Есть другая версия",
            '<p>Объект изменили или удалили на другом устройстве. Серверная версия останется без изменений.</p><div class="stack">' +
              (p.role === "owner"
                ? btn(
                    "conflict",
                    "Сохранить мои правки отдельным черновиком",
                    "Copy",
                    "primary",
                    "copy",
                  )
                : "") +
              btn(
                "conflict",
                "Отбросить мои правки и обновить",
                "",
                "",
                "drop",
              ) +
              "</div>",
          );
        } else {
          indicator("Ошибка сохранения · повторите попытку");
          if (e.status) notify(e.message);
        }
        return;
      }
    }
    for (const r of rows.filter((r) => r.file)) {
      if (conflict?.key === r.pid) continue;
      let body = new FormData();
      for (let k of ["file", "section", "anchor", "category", "id"])
        body.append(k, r[k]);
      try {
        await api("properties/" + r.pid + "/files", body, "POST", (n) =>
          indicator("Загрузка фото · " + n + "%"),
        );
        await remove(r.key);
        if (current?.id === r.pid) {
          const fresh = await api("properties/" + r.pid);
          if (current?.id !== r.pid) continue;
          current.files = fresh.files;
          indicator("Все изменения сохранены");
          refreshGallery();
        }
      } catch (e) {
        indicator("Ошибка загрузки");
        if (!modal.open)
          popup(
            "Файл не загружен",
            "<p>" +
              esc(e.message) +
              '</p><div class="stack">' +
              btn("retry", "Повторить", "RefreshCw") +
              btn("dropFile", "Удалить из очереди", "Trash2", "danger", r.key) +
              "</div>",
          );
        break;
      }
    }
  })().finally(() => (syncing = null));
  return syncing;
}
window.addEventListener("online", async () => {
  offline = false;
  await sync();
  if (!edit && !conflict) boot();
});
window.addEventListener("offline", () => {
  offline = true;
  indicator("Нет подключения к интернету");
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) flush();
});
function create() {
  current = {
    id: uid(),
    version: 0,
    status: 0,
    role: "owner",
    mask: Object.keys(labels),
    data: {},
    files: [],
    updated: now(),
    position: 0,
  };
  edit = true;
  part = 0;
  dirty = false;
  editor();
}
async function open(id, editing = false, block) {
  await writing;
  const row = (await pending(me.id)).find((x) => x.key === id);
  try {
    current = row?.value || (await api("properties/" + id));
  } catch (e) {
    notify(e.message);
    return go("mine");
  }
  if (row)
    for (const f of await pending(me.id))
      if (f.pid === id && f.file)
        current.files.push({
          ...f,
          mime: f.file.type,
          local: URL.createObjectURL(f.file),
        });
  dirty = !!row;
  edit =
    editing ||
    (!current.status && current.role === "owner" && block === undefined);
  part = block ?? (edit ? current.position || 0 : 0);
  if (edit) editor();
  else detail();
}
const record = (k, i) =>
  groups[k].add ? current.data[k][i] : (current.data[k] ??= {});
const visible = (r, dep) =>
  !dep ||
  (dep === "residential"
    ? ["Квартира", "Комната", undefined].includes(r.type)
    : dep === "built"
      ? r.type !== "Участок"
      : r[dep.split("=")[0]] === (dep.split("=")[1] || "Да"));
function field(k, i, n, s, r) {
  const v = r[n] ?? "",
    t = s.type,
    id = k + ":" + i + ":" + n,
    attr = ' data-f="' + id + '" aria-label="' + esc(s.label) + '"';
  let control;
  if (k === "main" && n === "rooms") {
    const room = r.type === "Комната";
    control =
      "<select " +
      attr +
      ">" +
      opt(
        [
          ["", "Не выбрано"],
          ...(!room ? ["Студия", "1"] : []),
          "2",
          "3",
          "4",
          "5",
          ["6", "6+"],
          ...(!room ? ["Свободная планировка"] : []),
        ],
        r.format || v,
      ) +
      "</select>";
  } else if (t === "yes" || t === "state" || t.includes("|")) {
    let values =
      t === "yes"
        ? ["Да", "Нет", "Неизвестно"]
        : t === "state"
          ? [
              "Отличное",
              "Хорошее",
              "Удовлетворительное",
              "Плохое",
              "Неизвестно",
              "Другое",
            ]
          : [...t.replace(/^\*/, "").split("|"), "Другое"];
    if (k === "main" && ["type", "commercial"].includes(n))
      values = values.slice(0, -1);
    if (k === "house" && n === "series" && v && !values.includes(v))
      values.push(v);
    if (t.startsWith("*") || t === "yes")
      control =
        '<div class="choices">' +
        values
          .map(
            (x) =>
              '<label class="choice"><input type="' +
              (t === "yes" ? "radio" : "checkbox") +
              '" name="' +
              id +
              '" ' +
              attr +
              ' value="' +
              esc(x) +
              '" ' +
              (Array.isArray(v)
                ? v.includes(x)
                  ? "checked"
                  : ""
                : v === x
                  ? "checked"
                  : "") +
              ">" +
              x +
              "</label>",
          )
          .join("") +
        "</div>";
    else
      control =
        "<select" +
        attr +
        ">" +
        opt([["", "Не выбрано"], ...values], v) +
        "</select>";
    if (String(v).includes("Другое"))
      control +=
        '<input data-f="' +
        id +
        '__more" placeholder="Уточните" value="' +
        esc(r[n + "__more"]) +
        '">';
  } else if (
    (k === "area" && n === "area") ||
    (k === "main" && n === "ceiling")
  ) {
    control =
      '<div class="decimal"><input type="text" inputmode="decimal" role="spinbutton" aria-valuemin="0" data-decimal="1" ' +
      attr +
      ' value="' +
      esc(String(v).replace(".", ",")) +
      '"><div>' +
      btn("stepUp", "", "ChevronDown", "mini", id, "Увеличить на 0,1") +
      btn("stepDown", "", "ChevronDown", "mini", id, "Уменьшить на 0,1") +
      "</div></div>";
  } else if (t === "long")
    control = '<textarea rows="2" ' + attr + ">" + esc(v) + "</textarea>";
  else
    control =
      '<input type="' +
      (["int", "num"].includes(t) ? "number" : t) +
      '" ' +
      (t === "num"
        ? 'step="any" inputmode="decimal"'
        : t === "int"
          ? 'step="1" inputmode="numeric"'
          : "") +
      attr +
      ' value="' +
      esc(v) +
      '">';
  const allowPhoto = [
    "house",
    "main",
    "repair",
    "rooms",
    "bath",
    "extras",
    "items",
    "docs",
    "purchase",
    "meetings",
  ].includes(k);
  return (
    '<div class="question ' +
    (t === "long" || t.startsWith("*") ? "span" : "") +
    '"><div class="row"><span>' +
    s.label +
    '</span><div class="actions">' +
    (allowPhoto
      ? btn("attach", "", "Camera", "mini", id, "Прикрепить файл")
      : "") +
    (current.mask.includes("notes")
      ? btn("note", "", "MessageSquare", "mini", id, "Внутренний комментарий")
      : "") +
    (t === "yes" && v ? btn("clear", "", "X", "mini", id, "Очистить") : "") +
    "</div></div>" +
    control +
    (r[n + "__note"] != null
      ? '<textarea data-f="' +
        id +
        '__note" placeholder="Комментарий">' +
        esc(r[n + "__note"]) +
        "</textarea>"
      : "") +
    "</div>"
  );
}
function groupForm(k) {
  let g = groups[k],
    rs = g.add ? current.data[k] || [] : [current.data[k] || {}];
  return (
    '<details id="g-' +
    k +
    '"><summary>' +
    g.label +
    "<small>" +
    (g.add ? rs.length : progress([k]) + "%") +
    "</small>" +
    icon("ChevronDown") +
    '</summary><div class="inside">' +
    rs
      .map(
        (r, i) =>
          '<div class="entry">' +
          (g.add
            ? '<div class="row"><strong>№ ' +
              (i + 1) +
              '</strong><div class="actions">' +
              btn("up", "", "ArrowUp", "ghost", k + ":" + i, "Выше") +
              btn("down", "", "ArrowDown", "ghost", k + ":" + i, "Ниже") +
              btn("delrow", "", "Trash2", "ghost", k + ":" + i, "Удалить") +
              "</div></div>"
            : "") +
          '<div class="grid">' +
          Object.entries(g.fields)
            .filter(
              ([n, s]) =>
                visible(r, s.dep) &&
                !(
                  k === "rooms" &&
                  n === "comment" &&
                  !current.mask.includes("notes")
                ),
            )
            .map(([n, s]) => field(k, i, n, s, r))
            .join("") +
          "</div>" +
          (k === "price"
            ? '<div class="grid">' +
              input("reason", "Причина изменения", current.reason) +
              input("priceComment", "Комментарий к цене", current.comment) +
              "</div>"
            : "") +
          (["rooms", "items", "docs", "purchase", "meetings"].includes(k)
            ? btn(
                "attach",
                k === "docs" ? "Прикрепить документ" : "Прикрепить фото",
                "Paperclip",
                "",
                k + ":" + i + ":",
              )
            : "") +
          '<div data-gallery="' +
          k +
          ":" +
          (r._id || 0) +
          '"></div></div>',
      )
      .join("") +
    (g.add ? btn("addrow", "Добавить " + g.add, "Plus", "soft", k) : "") +
    "</div></details>"
  );
}
const keys = () =>
  Object.keys(groups).filter(
    (k) =>
      current.mask.includes(k) &&
      !(k === "purchase" && current.data.plans?.buy === "Нет"),
  );
function progress(ks) {
  let all = 0,
    done = 0;
  for (let k of ks) {
    const g = groups[k],
      rs = g.add ? current.data[k] || [] : [current.data[k] || {}];
    if (!rs.length) all++;
    for (let r of rs)
      for (let [n, s] of Object.entries(g.fields))
        if (
          visible(r, s.dep) &&
          !(k === "main" && ["format", "kind"].includes(n))
        ) {
          all++;
          if (r[n] != null && String(r[n]).length) done++;
        }
  }
  return Math.round((100 * done) / (all || 1));
}
function editor(restore = false, expanded = "") {
  let scroll = window.scrollY,
    opened = restore ? $$("details[open]").map((x) => x.id) : [];
  const ks = keys(),
    inside = ks.filter((k) => groups[k].b === part);
  let title = current.version ? "Редактирование" : "Новый объект";
  shell(
    '<div class="row">' +
      btn("back", "К объектам", "ArrowLeft", "text muted") +
      '<small id="saving">' +
      (dirty
        ? "Ожидает синхронизации"
        : current.version
          ? "Все изменения сохранены"
          : "Новый черновик") +
      '</small></div><div class="row title"><h1>' +
      title +
      '</h1><b id="pct">' +
      progress(ks) +
      '%</b></div><div class="progress"><div style="width:' +
      progress(ks) +
      '%"></div></div><div class="workspace"><aside>' +
      blocks
        .map((b, i) =>
          ks.some((k) => groups[k].b === i) ||
          (i === 1 && current.mask.includes("photos"))
            ? btn(
                "part",
                "<b>0" +
                  (i + 1) +
                  "</b><span>" +
                  b +
                  '</span><small id="pct' +
                  i +
                  '">' +
                  progress(ks.filter((k) => groups[k].b === i)) +
                  "%</small>",
                "",
                i === part ? "active" : "",
                i,
              )
            : "",
        )
        .join("") +
      '</aside><section class="stack editor"><h2>' +
      blocks[part] +
      "</h2>" +
      (part === 0 && current.role === "owner"
        ? select(
            "status",
            "Статус",
            statuses.slice(1).map((s, i) => [i + 1, s]),
            current.desired || current.status || 4,
          )
        : "") +
      (part === 1
        ? '<div class="panel"><div class="row"><h3>Фотографии и план</h3>' +
          btn("attach", "Добавить", "Camera", "soft", "photos:0:") +
          '</div><div data-gallery="all"></div></div>'
        : "") +
      (part === 0 && ks.includes("main")
        ? field(
            "main",
            0,
            "type",
            groups.main.fields.type,
            current.data.main || {},
          )
        : "") +
      inside.map(groupForm).join("") +
      '</section></div><div class="savebar"><div class="wrap actions">' +
      (current.role === "owner"
        ? btn("save", "Сохранить черновик", "", "", "draft")
        : "") +
      btn("save", "Сохранить объект", "Check", "primary", "save") +
      "</div></div>",
  );
  let ids = expanded
    ? [...opened, "g-" + expanded]
    : restore
      ? opened
      : [
          "g-" +
            (part === 0 && inside.includes("address") ? "address" : inside[0]),
        ];
  ids.forEach((id) => {
    if ($("#" + id)) $("#" + id).open = true;
  });
  for (let n of ["type", "format", "kind"])
    document
      .querySelector('#g-main [data-f="main:0:' + n + '"]')
      ?.closest(".question")
      ?.remove();
  if (part === 0 && current.data.main?.type === "Комната") {
    const q = $('[data-f="main:0:rooms"]');
    if (q)
      q.closest(".question").querySelector("span").textContent =
        "Комнат в квартире";
  }
  refreshGallery();
  window.scrollTo(0, restore ? scroll : 0);
  const sel = $("aside .active");
  if (sel && innerWidth <= 760) sel.parentNode.scrollLeft = sel.offsetLeft - 18;
}
function update(e) {
  const el = e.target;
  if (el.name === "status" && edit) {
    current.desired = Number(el.value);
    queue();
    return;
  }
  if (edit && ["reason", "priceComment"].includes(el.name)) {
    current[el.name === "reason" ? "reason" : "comment"] = el.value;
    queue();
    return;
  }
  if (!el.dataset.f) return;
  const [k, i, n] = el.dataset.f.split(":"),
    r = record(k, i);
  let v = el.value;
  if (el.dataset.decimal) {
    if (!/^\d*(?:[.,]\d*)?$/.test(v)) {
      el.value = el.dataset.valid ?? String(r[n] ?? "");
      return;
    }
    el.dataset.valid = v;
    if (v === "," || v === ".") return;
    if (v !== "") v = Number(v.replace(",", "."));
  }
  if (k === "main" && n === "rooms") {
    delete r.format;
    delete r.kind;
    if (v === "Студия" || v === "Свободная планировка") {
      r.format = v;
      v = "";
    } else if (v) v = Number(v);
  }
  if (k === "main" && n === "type") {
    delete r.kind;
    delete r.format;
    delete r.rooms;
    delete r.commercial;
    delete r.commercial__more;
  }
  if (el.type === "checkbox")
    v = $$('input[name="' + el.name + '"]:checked').map((x) => x.value);
  if (v === "" || (el.type === "checkbox" && !v.length)) delete r[n];
  else r[n] = el.type === "number" ? Number(v) : v;
  if (!String(v).includes("Другое")) delete r[n + "__more"];
  if (
    el.type === "radio" ||
    el.type === "checkbox" ||
    el.tagName === "SELECT"
  ) {
    for (let [key, s] of Object.entries(groups[k].fields))
      if (!visible(r, s.dep)) {
        delete r[key];
        delete r[key + "__more"];
        delete r[key + "__note"];
      }
    editor(true);
    if (k === "main" && n === "type" && $("#g-main")) {
      $("#g-main").open = true;
    }
  }
  queue();
  $("#pct").textContent = progress(keys()) + "%";
  $(".progress div").style.width = $("#pct").textContent;
  if ($("#pct" + part))
    $("#pct" + part).textContent =
      progress(keys().filter((k) => groups[k].b === part)) + "%";
}
root.addEventListener("input", update);
async function save(kind) {
  if (current.role === "owner")
    current.status =
      kind === "draft" ? 0 : current.desired || current.status || 4;
  queue();
  await flush();
  if (conflict) return;
  if (dirty) {
    if (navigator.onLine)
      return notify("Не удалось синхронизировать. Правки на устройстве");
    notify("Черновик сохранён на устройстве");
    edit = false;
    return go("draft");
  }
  edit = false;
  notify("Изменения сохранены");
  if (kind === "draft") return go("draft");
  if (location.hash === "#object/" + current.id)
    return open(current.id, false, 0);
  await go("object/" + current.id);
}
function content(p, ks, editable = false) {
  return ks
    .map((k) => {
      const g = groups[k],
        v = p.data[k];
      if (!v) return "";
      const rows = (g.add ? v : [v])
        .map((r, i) => {
          let lines = Object.entries(g.fields)
            .map(([n, s]) => {
              let val = [r[n], r[n + "__more"], r[n + "__note"]]
                .filter((v) => v != null && v !== "")
                .map((x) =>
                  typeof x === "number"
                    ? num(x)
                    : esc(Array.isArray(x) ? x.join(", ") : x),
                )
                .join(" · ");
              if (!val) return "";
              if (s.type === "tel")
                val =
                  '<a class="text" href="tel:' +
                  String(r[n]).replace(/[^+0-9]/g, "") +
                  '">' +
                  val +
                  "</a>";
              if (s.type === "url" && /^https?:\/\//i.test(r[n]))
                val =
                  '<a target="_blank" rel="noopener" class="text" href="' +
                  esc(r[n]) +
                  '">' +
                  val +
                  "</a>";
              return "<div><dt>" + s.label + "</dt><dd>" + val + "</dd></div>";
            })
            .join("");
          return lines
            ? '<section class="record">' +
                (g.add
                  ? "<b>" + esc(r.name || r.type || "№ " + (i + 1)) + "</b>"
                  : "") +
                "<dl>" +
                lines +
                "</dl></section>"
            : "";
        })
        .join("");
      return rows
        ? '<div class="panel"><div class="row"><h3>' +
            g.label +
            "</h3>" +
            (editable
              ? btn("block", "", "Pencil", "ghost", k, "Редактировать")
              : "") +
            "</div>" +
            rows +
            "</div>"
        : "";
    })
    .join("");
}
function headline(p, external = false) {
  let f = cover(p);
  return (
    '<div class="summary">' +
    (f
      ? '<button class="mainpic" data-a="photo" data-v="' +
        f.id +
        '"><img src="' +
        src(f) +
        '" alt="Фото квартиры"></button>'
      : "") +
    "<div><small>" +
    (external ? "Об объекте" : statuses[p.status]) +
    "</small><h1>" +
    esc(addr(p)) +
    "</h1><p>" +
    (p.agentName ? esc(p.agentName) + " · " : "") +
    specs(p) +
    "</p>" +
    (p.data.price?.price != null
      ? "<h2>" + money(p.data.price.price) + "</h2>"
      : "") +
    (nearest(p)
      ? "<p>" +
        icon("Clock", 15) +
        " " +
        esc(nearest(p).title) +
        " · " +
        date(nearest(p).due, true) +
        "</p>"
      : "") +
    "</div></div>"
  );
}
const canEdit = (p) => ["owner", "edit"].includes(p.role);
function prices(p) {
  let price = p.data.price?.price,
    area = p.data.area?.area,
    start = p.data.terms?.initial;
  return (
    '<div class="panel"><div class="row"><h3>Динамика цены</h3>' +
    (canEdit(p) && p.mask.includes("history")
      ? btn("history", "Добавить", "Plus", "soft")
      : "") +
    "</div><p>" +
    (price != null && area ? money(Math.round(price / area)) + " / м²" : "") +
    (price != null && start != null
      ? " · Изменение " + money(price - start)
      : "") +
    "</p>" +
    priceGraph(p) +
    historyList(p) +
    "</div>"
  );
}
const historyList = (p) =>
  (p.history || [])
    .map(
      (h) =>
        '<div class="line"><strong>' +
        money(h.new) +
        " " +
        (h.delta == null
          ? ""
          : " (" +
            money(h.delta) +
            (h.percent == null ? "" : ", " + h.percent.toFixed(1) + "%") +
            ")") +
        "</strong><small>" +
        date(h.at, true) +
        " · " +
        esc(h.author) +
        (h.manual ? " · Вручную" : "") +
        "</small>" +
        esc([h.reason, h.comment].filter(Boolean).join(" · ")) +
        "</div>",
    )
    .join("");
function detail() {
  const p = current,
    owner = p.role === "owner",
    w = canEdit(p),
    sections = [
      "Обзор",
      "Собственники",
      "Цена",
      "Работа с клиентом",
      "Активность",
    ];
  const ks = keys().filter(
    (k) =>
      [[0, 1], [2], [3], [4, 5], []][part].includes(groups[k].b) &&
      !["meetings", "agreements"].includes(k),
  );
  let body = content(p, ks, w);
  if (part === 0 && p.mask.includes("address"))
    body =
      '<section class="panel"><div class="row"><h3>На карте</h3>' +
      (owner
        ? btn(
            "mark",
            p.pin ? "Изменить точку" : "Указать на карте",
            "MapPin",
            "soft",
          )
        : "") +
      "</div>" +
      (p.pin
        ? '<div id="objectMap" class="map"></div>'
        : "<p>Местоположение пока не указано</p>") +
      "</section>" +
      body;
  if (part === 2 && (p.history || p.data.price)) body = prices(p) + body;
  if (part === 4) body = activity(p);
  if (part === 0 || part === 1 || part === 4)
    body =
      '<div data-gallery="' +
      ["public", "docs", "", "", "meetings"][part] +
      '"></div>' +
      body;
  shell(
    '<div class="row flex">' +
      btn("back", "К объектам", "ArrowLeft", "text muted") +
      '<div class="actions flex">' +
      (w ? btn("edit", "Редактировать", "Pencil", "primary") : "") +
      (owner && !isPrivate() ? btn("share", "Поделиться", "Share2") : "") +
      btn("pdf", "PDF", "Download") +
      (w && p.mask.includes("tasks")
        ? btn("remind", "Напомнить", "Bell")
        : "") +
      btn("menu", "", "Ellipsis", "", p.id, "Действия") +
      "</div></div>" +
      headline(p) +
      '<div class="tabs">' +
      sections
        .map((s, i) => btn("detail", s, "", i === part ? "active" : "", i))
        .join("") +
      '</div><section class="stack">' +
      body +
      (!body.replace(/<div data-gallery="\w+"><\/div>/, "") && w
        ? '<div class="empty">Раздел ещё не заполнен ' +
          btn("block", "Заполнить", "Plus", "soft", ks[0] || "main") +
          "</div>"
        : "") +
      "</section>",
  );
  refreshGallery();
  if ($("#objectMap")) drawMap("objectMap", [p], true);
}
const categories = [
  "Общие фотографии",
  "Дом",
  "Фасад",
  "Вход в подъезд",
  "Подъезд",
  "Лифт",
  "Лестничная площадка",
  "Двор",
  "Помещения",
  "Санузел",
  "Коммуникации",
  "Вид из окна",
  "Дефекты",
  "Планировка",
  "Мебель",
  "Другие фотографии",
];
function refreshGallery() {
  if (!current) return;
  for (let el of $$("[data-gallery]")) {
    let key = el.dataset.gallery;
    let files = current.files.filter((f) =>
      key === "all"
        ? ["photos", "plan"].includes(f.section)
        : key === "public"
          ? ["photos", "plan", "purchase"].includes(f.section)
          : key.includes(":")
            ? f.anchor?.startsWith(key + ":")
            : f.section === key,
    );
    el.innerHTML = [...new Set(files.map((x) => x.category))]
      .map(
        (c) =>
          '<div class="gallery"><small>' +
          esc(c) +
          "</small><div>" +
          files
            .filter((f) => f.category === c)
            .map(
              (f) =>
                '<button data-a="photo" data-v="' +
                f.id +
                '">' +
                (f.mime === "application/pdf"
                  ? icon("FileText", 30)
                  : '<img loading="lazy" src="' +
                    src(f, true) +
                    '" alt="' +
                    esc(f.caption || c) +
                    '">') +
                (f.cover ? "<b>★</b>" : "") +
                "</button>",
            )
            .join("") +
          "</div></div>",
      )
      .join("");
  }
}
let attachInfo = {};
function attach(v) {
  let [k, i, n] = v.split(":"),
    r = k === "photos" ? {} : record(k, i);
  const section = ["docs", "meetings", "purchase"].includes(k) ? k : "photos";
  let category =
    {
      docs: "Документы",
      meetings: "Встречи",
      purchase: "Встречная покупка",
      rooms: "Помещения",
      house: "Дом",
      items: "Мебель",
      bath: "Коммуникации",
      repair: "Дефекты",
      extras: "Вид из окна",
    }[k] || categories[0];
  if (n) category = groups[k].fields[n].label;
  attachInfo = { section, anchor: k + ":" + (r._id || 0) + ":" + n, category };
  popup(
    "Вложения",
    (section === "photos"
      ? select(
          "category",
          "Категория",
          [...new Set([category, ...categories])],
          category,
        )
      : "") +
      '<label class="drop">' +
      icon("Upload", 28) +
      'Выбрать файлы или перетащить сюда<input type="file" id="files" multiple accept="image/*' +
      (["docs", "meetings"].includes(k) ? ",application/pdf" : "") +
      '"></label><label class="camera">' +
      icon("Camera") +
      'Сделать фото<input type="file" id="camera" capture="environment" accept="image/*"></label><small>JPEG, PNG, WebP' +
      (["docs", "meetings"].includes(k) ? ", PDF" : "") +
      " · до 20 МБ каждый</small>",
  );
  $(".drop").ondragover = (e) => e.preventDefault();
  $(".drop").ondrop = (e) => {
    e.preventDefault();
    upload([...e.dataTransfer.files]);
  };
  for (let el of [$("#files"), $("#camera")])
    el.onchange = () => upload([...el.files]);
}
async function upload(files) {
  const category = $("[name=category]")?.value || attachInfo.category;
  modal.close();
  queue();
  await writing;
  for (let file of files) {
    if (file.size > 20 * 1024 * 1024) {
      notify("Файл больше 20 МБ");
      continue;
    }
    if (
      !["image/jpeg", "image/webp", "image/png", "application/pdf"].includes(
        file.type,
      )
    ) {
      try {
        let im = await createImageBitmap(file),
          canvas = document.createElement("canvas");
        canvas.width = im.width;
        canvas.height = im.height;
        canvas.getContext("2d").drawImage(im, 0, 0);
        file = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
      } catch {
        notify("Не удалось прочитать файл");
        continue;
      }
    }
    const id = uid(),
      section = category === "Планировка" ? "plan" : attachInfo.section;
    await put({
      ...attachInfo,
      category,
      section,
      id,
      key: "file:" + id,
      pid: current.id,
      uid: me.id,
      file,
    });
    if (file.type !== "application/pdf")
      current.files.push({
        ...attachInfo,
        category,
        section,
        id,
        mime: file.type,
        local: URL.createObjectURL(file),
      });
  }
  refreshGallery();
  await sync();
}
function preview(id) {
  let f = current.files.find((x) => x.id === id);
  if (!f) return;
  if (f.mime === "application/pdf") {
    location.href = src(f);
    return;
  }
  const writable = canEdit(current) && !linkKey && !f.local;
  popup(
    f.category,
    '<div class="zoom"><img src="' +
      src(f) +
      '" alt="Фото"></div><div class="actions flex">' +
      btn("zoom", "", "ZoomIn", "", 1, "Увеличить") +
      btn("zoom", "", "ZoomOut", "", -1, "Уменьшить") +
      btn("prev", "", "ArrowLeft", "", id, "Назад") +
      btn("next", "", "ArrowRight", "", id, "Далее") +
      "</div>" +
      (writable
        ? form(
            "photo",
            '<input type="hidden" name="id" value="' +
              id +
              '">' +
              input("caption", "Подпись", f.caption) +
              (f.section === "photos"
                ? check("cover", "Главное фото", f.cover)
                : "") +
              '<div class="actions">' +
              btn("left", "Раньше", "ArrowLeft", "", id) +
              btn("right", "Позже", "ArrowRight", "", id) +
              btn("deletePhoto", "", "Trash2", "danger", id, "Удалить") +
              "</div>",
          )
        : "<p>" +
          esc(f.caption) +
          "</p>" +
          (f.local
            ? btn("deletePhoto", "Убрать из очереди", "Trash2", "danger", id)
            : "")),
    true,
  );
}
const path = (endpoint, p = current) =>
  "properties/" + p.id + (endpoint ? "/" + endpoint : "");
async function fileChange(changes) {
  await api(path("files"), changes, "PATCH");
  modal.close();
  current.files = (await api(path())).files;
  if (edit) refreshGallery();
  else detail();
}
const taskTypes = [
  "Позвонить собственнику",
  "Написать собственнику",
  "Провести встречу",
  "Уточнить решение",
  "Обсудить изменение цены",
  "Проверить документы",
  "Отправить информацию",
  "Подписать договор",
  "Другое",
];
const defaultZone = () =>
  me.settings.zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
function localTime(ts = now()) {
  let a = Object.fromEntries(
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: defaultZone(),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(ts * 1000))
      .map((x) => [x.type, x.value]),
  );
  return a.year + "-" + a.month + "-" + a.day + "T" + a.hour + ":" + a.minute;
}
function instant(s) {
  let ts = Date.parse(s + "Z") / 1000;
  for (let i = 0; i < 2; i++)
    ts += (Date.parse(s + "Z") - Date.parse(localTime(ts) + "Z")) / 1000;
  return ts;
}
function taskRows(ts) {
  return ts
    .map(
      (t) =>
        '<div class="task ' +
        (t.done ? "done" : t.due < now() ? "overdue" : "") +
        '">' +
        (t.writable
          ? '<input type="checkbox" class="taskbox" data-task="' +
            esc(t.id) +
            '" aria-label="' +
            (t.done ? "Вернуть в работу" : "Выполнить") +
            '" ' +
            (t.done ? "checked" : "") +
            ">"
          : "") +
        (t.pid
          ? '<a href="#object/' + t.pid + '">'
          : '<a data-a="taskEdit" data-v="' + esc(t.id) + '" href="#tasks">') +
        "<strong>" +
        esc(t.title) +
        "</strong><small>" +
        esc(t.address) +
        " · " +
        date(t.due, true) +
        " · " +
        (t.done ? "Выполнено" : esc(t.priority)) +
        "</small></a>" +
        (t.writable
          ? btn(
              "taskEdit",
              "",
              "Pencil",
              "ghost",
              t.id,
              "Изменить или перенести",
            )
          : "") +
        "</div>",
    )
    .join("");
}
function activity(p) {
  taskItems = (p.tasks || []).map((t) => ({
    ...t,
    address: addr(p),
    writable: canEdit(p),
  }));
  const meetings = (p.data.meetings || [])
    .map((r, i) => ({ ...r, i }))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return (
    '<div class="panel"><div class="actions flex">' +
    (canEdit(p) && p.mask.includes("meetings")
      ? btn(
          "meeting",
          "Добавить встречу",
          "Plus",
          "primary",
          "Встреча на объекте",
        ) +
        btn("meeting", "Добавить звонок", "Phone", "", "Телефонный звонок") +
        btn("meeting", "Добавить заметку", "Pencil", "", "Заметка")
      : "") +
    "</div>" +
    taskRows(taskItems) +
    meetings
      .map(
        (r) =>
          '<details class="timeline"><summary>' +
          esc(r.type || "Встреча") +
          "<small>" +
          esc(r.date?.replace("T", " ")) +
          "</small>" +
          icon("ChevronDown") +
          "</summary>" +
          content({ data: { meetings: [r] } }, ["meetings"]) +
          (canEdit(p)
            ? btn("meeting", "Изменить", "Pencil", "", r.i) +
              (p.mask.includes("tasks")
                ? btn("remind", "Напомнить", "Bell")
                : "")
            : "") +
          "</details>",
      )
      .join("") +
    "</div>" +
    content(p, ["agreements"], canEdit(p)) +
    discussion(p)
  );
}
function discussion(p) {
  return p.comments
    ? '<div class="panel"><h3>Обсуждение</h3>' +
        (p.role !== "view"
          ? form(
              "comment",
              input("body", "Комментарий", "", "text", "required"),
              "Добавить",
            )
          : "") +
        p.comments
          .map(
            (c) =>
              "<p><b>" +
              esc(c.author) +
              "</b> · " +
              date(c.at, true) +
              "<br>" +
              esc(c.body) +
              "</p>",
          )
          .join("") +
        "</div>"
    : "";
}
async function tasks() {
  edit = false;
  current = null;
  let objects = await api("tasks");
  taskItems = objects
    .flatMap((p) =>
      p.tasks.map((t) => ({
        ...t,
        address: p.id ? addr(p) : "Личная задача",
        writable: canEdit(p),
      })),
    )
    .sort((a, b) => a.due - b.due);
  let sets = [[], [], [], []];
  for (let t of taskItems)
    sets[
      t.done
        ? 3
        : t.due < now()
          ? 2
          : localTime(t.due).slice(0, 10) === localTime().slice(0, 10)
            ? 0
            : 1
    ].push(t);
  shell(
    '<div class="row title"><h1>Задачи</h1>' +
      btn("newTask", "Добавить задачу", "Plus", "primary") +
      '</div><div class="stack">' +
      sets
        .map(
          (ts, i) =>
            "<details " +
            (i === 3 && !ts.length ? "" : "open") +
            "><summary>" +
            ["Сегодня", "Предстоящие", "Просроченные", "Выполненные"][i] +
            "<small>" +
            ts.length +
            "</small>" +
            icon("ChevronDown") +
            '</summary><div class="inside">' +
            (taskRows(ts) || "Нет задач") +
            "</div></details>",
        )
        .join("") +
      "</div>",
    "tasks",
  );
}
function reminder(t = {}, objects) {
  popup(
    t.id ? "Изменить задачу" : objects ? "Новая задача" : "Напомнить",
    form(
      "task",
      (objects
        ? select("pid", "Объект", [
            ["", "Без привязки к объекту"],
            ...objects.map((p) => [p.id, addr(p)]),
          ])
        : '<input type="hidden" name="pid" value="' +
          (t.id ? t.pid || "" : current?.id || "") +
          '">') +
        '<input type="hidden" name="id" value="' +
        esc(t.id) +
        '">' +
        input(
          "title",
          "Действие",
          t.title || (objects ? "" : taskTypes[0]),
          "text",
          'required list="types"',
        ) +
        '<datalist id="types">' +
        opt(taskTypes) +
        '</datalist><div class="timepick"><div class="row"><b>Дата и время</b><small>' +
        esc(defaultZone()) +
        '</small></div><div class="actions">' +
        input(
          "day",
          "Дата",
          localTime(t.due || now() + 3600).slice(0, 10),
          "date",
          "required",
        ) +
        input(
          "clock",
          "Время",
          localTime(t.due || now() + 3600).slice(11),
          "time",
          "required",
        ) +
        "</div></div>" +
        input("comment", "Комментарий", t.comment) +
        '<div class="grid">' +
        select(
          "priority",
          "Приоритет",
          ["Обычный", "Высокий", "Низкий"],
          t.priority,
        ) +
        select(
          "repeat",
          "Повтор",
          [
            [0, "Нет"],
            [1, "Каждый день"],
            [7, "Каждую неделю"],
            [14, "Раз в две недели"],
            [30, "Раз в 30 дней"],
          ],
          t.repeat,
        ) +
        "</div>" +
        check("done", "Выполнено", t.done) +
        (t.id ? btn("deleteTask", "Удалить", "Trash2", "danger", t.id) : ""),
    ),
  );
}
async function changeTask(t) {
  await api(t.pid ? "properties/" + t.pid + "/tasks" : "tasks", t);
  modal.close();
  notify("Задачи обновлены");
  if (current) await goToCard(4);
  else await tasks();
}
function meeting(value) {
  const i = /^\d+$/.test(value) ? Number(value) : -1;
  let r =
    i >= 0 ? current.data.meetings[i] : { date: localTime(), type: value };
  popup(
    "Контакт с клиентом",
    form(
      "meeting",
      '<input type="hidden" name="index" value="' +
        i +
        '"><div class="grid">' +
        Object.entries(groups.meetings.fields)
          .map(([k, s]) =>
            k === "type"
              ? select(k, s.label, [...s.type.split("|"), "Другое"], r[k])
              : s.type === "long"
                ? "<label>" +
                  s.label +
                  '<textarea name="' +
                  k +
                  '">' +
                  esc(r[k]) +
                  "</textarea></label>"
                : input(k, s.label, r[k], s.type),
          )
          .join("") +
        "</div>" +
        input("type__more", "Уточнение типа", r.type__more) +
        (current.mask.includes("tasks")
          ? check("next", "Запланировать следующий контакт")
          : "") +
        "<small>Фотографии и файлы можно прикрепить в разделе «Переговоры и встречи».</small>",
    ),
    true,
  );
}
async function changeData(p, extra = {}) {
  let r = await api(
    path("", p),
    {
      data: p.data,
      version: p.version,
      status: p.status,
      position: p.position,
      ...extra,
    },
    "PUT",
  );
  p.version = r.version;
}
async function menu(id) {
  if (!edit && !location.hash.startsWith("#object")) current = null;
  let p = current?.id === id ? current : await api("properties/" + id);
  activeMenu = p;
  popup(
    "Действия",
    '<div class="stack">' +
      (canEdit(p)
        ? btn("edit", "Редактировать", "Pencil", "", id) +
          (p.mask.includes("meetings")
            ? btn(
                "meeting",
                "Добавить встречу",
                "CalendarDays",
                "",
                "Встреча на объекте",
              )
            : "") +
          (p.mask.includes("tasks")
            ? btn("remind", "Добавить напоминание", "Bell")
            : "")
        : "") +
      btn("pdf", "Экспортировать в PDF", "Download") +
      (p.role === "owner"
        ? (isPrivate() ? "" : btn("share", "Поделиться", "Share2")) +
          btn("duplicate", "Дублировать анкету", "Copy") +
          btn(
            "archive",
            p.status === 9 ? "Восстановить" : "Архивировать",
            "Archive",
          ) +
          btn("delete", "Удалить", "Trash2", "danger")
        : "") +
      "</div>",
  );
}
let activeMenu;
let sharing = false,
  grants = [],
  selectionMode,
  shareUrl,
  generated,
  selectedGrant;
function presentation(p) {
  root.innerHTML =
    '<div class="wrap page external"><div class="brand">' +
    "</div>" +
    headline(p, true) +
    '<div class="stack">' +
    (p.agent
      ? '<div class="panel">' +
        esc(p.agent.name) +
        " · " +
        esc(p.agent.phone) +
        "</div>"
      : "") +
    '<div data-gallery="all"></div>' +
    content(p, Object.keys(groups)) +
    priceGraph(p) +
    historyList(p) +
    taskRows(p.tasks || []) +
    ["docs", "meetings", "purchase"]
      .map((k) => '<div data-gallery="' + k + '"></div>')
      .join("") +
    (p.comments || [])
      .map((c) => "<div>" + esc(c.author) + " · " + esc(c.body) + "</div>")
      .join("") +
    "</div></div>";
  refreshGallery();
}
function maskFields(mode, sel) {
  selectionMode = mode;
  let p = current;
  const ks =
    mode === "presentation"
      ? p.mask.filter((x) => S.public.includes(x))
      : p.mask;
  let on = sel
    ? JSON.parse(sel.mask)
    : mode === "full"
      ? ks
      : mode === "select"
        ? ["location", "area", "main", "price", "photos"]
        : ks;
  return (
    (mode === "full"
      ? '<div class="hint">Включены конфиденциальные данные. Проверьте разделы, документы и получателя.</div>'
      : "") +
    '<div class="grid checks">' +
    Object.keys(labels)
      .filter((k) => ks.includes(k))
      .map((k) => check("mask", labels[k], on.includes(k), k))
      .join("") +
    '</div><div class="filechoices">' +
    p.files
      .filter((f) => ks.includes(f.section))
      .map(
        (f) =>
          '<label class="filechoice" data-section="' +
          f.section +
          '"><input type="checkbox" name="selection" value="' +
          f.id +
          '" ' +
          ((
            sel
              ? JSON.parse(sel.selection).includes(f.id)
              : mode === "full" || ["photos", "plan"].includes(f.section)
          )
            ? "checked"
            : "") +
          ">" +
          (f.mime === "application/pdf"
            ? icon("FileText")
            : '<img src="' + src(f, true) + '" alt="">') +
          esc(f.caption || f.category) +
          "</label>",
      )
      .join("") +
    "</div>"
  );
}
function maskUpdate() {
  const ks = $$("[name=mask]:checked").map((el) => el.value);
  $$(".filechoice").forEach(
    (el) => (el.hidden = !ks.includes(el.dataset.section)),
  );
  if ($("#loginHint"))
    $("#loginHint").hidden = !ks.some((k) => !S.public.includes(k));
}
function selected() {
  const mask = $$("[name=mask]:checked").map((el) => el.value);
  if (!mask.length) throw Error("Выберите разделы");
  return {
    mask,
    selection: $$("[name=selection]:checked")
      .filter((el) => mask.includes(el.parentElement.dataset.section))
      .map((el) => el.value),
    mode: selectionMode,
  };
}
async function sharingDialog(share, grant) {
  sharing = share;
  selectedGrant = grant;
  let log = "";
  if (share) {
    const data = await api(path("grants"));
    grants = data.items;
    log =
      "<details><summary>Активный доступ · " +
      grants.length +
      icon("ChevronDown") +
      '</summary><div class="inside">' +
      grants
        .map(
          (g, i) =>
            '<div class="row"><span>' +
            esc(g.name || "Ссылка") +
            "<small>" +
            { edit: "Изменение", comment: "Комментарии", view: "Просмотр" }[
              g.role
            ] +
            " · " +
            (g.expires ? date(g.expires) : "Бессрочно") +
            "</small></span>" +
            (g.recipient
              ? btn("grantEdit", "", "Pencil", "ghost", i, "Изменить права")
              : "") +
            btn("revoke", "Отозвать", "", "danger", g.id) +
            "</div>",
        )
        .join("") +
      "</div></details><details><summary>Журнал действий" +
      icon("ChevronDown") +
      '</summary><div class="inside">' +
      data.audit
        .map(
          (x) =>
            "<p>" +
            esc(x.author) +
            " · " +
            esc(x.event) +
            "<small>" +
            date(x.at, true) +
            "</small></p>",
        )
        .join("") +
      "</div></details>";
  }
  popup(
    share ? "Поделиться" : "Экспорт в PDF",
    form(
      "access",
      select(
        "mode",
        "Состав",
        [
          ["presentation", "Презентация объекта"],
          ["select", "Выбранные разделы"],
          ["full", share ? "Вся информация" : "Полный акт осмотра"],
        ],
        grant ? "select" : "presentation",
      ) +
        '<div id="mask">' +
        maskFields(grant ? "select" : "presentation", grant) +
        "</div>" +
        (share
          ? select(
              "via",
              "Предоставить доступ",
              [
                ["link", "По ссылке"],
                ["user", "Агенту"],
              ],
              grant ? "user" : "link",
            ) +
            '<div id="recipient" ' +
            (grant ? "" : "hidden") +
            '><div class="actions">' +
            input("q", "Имя, почта или ID", grant?.recipient) +
            btn("find", "Найти", "Search") +
            '</div><div id="found">' +
            (grant
              ? select("recipient", "Агент", [[grant.recipient, grant.name]])
              : "") +
            "</div>" +
            select(
              "role",
              "Права",
              [
                ["view", "Только просмотр"],
                ["comment", "Комментарии"],
                ["edit", "Редактирование"],
              ],
              grant?.role,
            ) +
            '</div><div id="linkOpts" ' +
            (grant ? "hidden" : "") +
            ">" +
            check("login", "Требовать вход") +
            '<small id="loginHint" hidden>Для выбранных разделов вход обязателен.</small></div>' +
            select(
              "term",
              "Срок",
              [
                [1, "24 часа"],
                [7, "7 дней"],
                [30, "30 дней"],
                [0, "Бессрочно"],
                [-1, "Указать дату"],
              ],
              grant?.expires ? -1 : grant ? 0 : 7,
            ) +
            '<div id="customTerm" ' +
            (grant?.expires ? "" : "hidden") +
            ">" +
            input(
              "until",
              "До",
              grant?.expires ? localTime(grant.expires) : "",
              "datetime-local",
            ) +
            "</div>"
          : "") +
        btn("preview", "Предпросмотр", "Eye") +
        '<div id="preview"></div>',
      share ? "Предоставить доступ" : "Создать PDF",
    ) + log,
    true,
  );
  maskUpdate();
}
async function previewSelection() {
  let s = selected(),
    p = current;
  if (!sharing) {
    let pdf = await api(path("pdf"), s);
    $("#preview").innerHTML =
      '<iframe title="Предпросмотр" src="' +
      URL.createObjectURL(pdf) +
      '"></iframe>';
    return;
  }
  let view = {
    data: structuredClone(
      Object.fromEntries(
        Object.entries(p.data).filter(([k]) => s.mask.includes(k)),
      ),
    ),
    files: p.files.filter((f) => s.selection.includes(f.id)),
  };
  if (!s.mask.includes("notes"))
    for (let [k, rows] of Object.entries(view.data))
      for (let row of Array.isArray(rows) ? rows : [rows])
        for (let n in row)
          if (n.endsWith("__note") || (k === "rooms" && n === "comment"))
            delete row[n];
  for (let k of ["tasks", "agent", "comments", "history"])
    if (s.mask.includes(k)) view[k] = p[k];
  $("#preview").innerHTML =
    headline(view, true) +
    content(
      view,
      s.mask.filter((k) => groups[k]),
    ) +
    view.files
      .map((f) => "<p>" + esc(f.category) + " · " + esc(f.caption) + "</p>")
      .join("") +
    historyList(view) +
    taskRows(view.tasks || []) +
    (view.agent ? esc(view.agent.name + " " + view.agent.phone) : "") +
    (view.comments || []).map((c) => "<p>" + esc(c.body) + "</p>").join("");
}
async function deliver(d) {
  let s = selected();
  if (!sharing) {
    generated = new File([await api(path("pdf"), s)], "Объект.pdf", {
      type: "application/pdf",
    });
    const url = URL.createObjectURL(generated);
    popup(
      "Документ готов",
      '<iframe title="Документ" src="' +
        url +
        '"></iframe><div class="actions"><a class="button primary" href="' +
        url +
        '" download="Объект.pdf">Скачать PDF</a>' +
        (navigator.canShare?.({ files: [generated] })
          ? btn("sendFile", "Отправить", "Share2")
          : "") +
        "</div>",
      true,
    );
    return;
  }
  if (d.via === "user" && !d.recipient) throw Error("Сначала найдите агента");
  const expires =
    d.term === "-1"
      ? instant(d.until)
      : Number(d.term)
        ? now() + Number(d.term) * 86400
        : 0;
  if (!Number.isFinite(expires)) throw Error("Укажите срок");
  if (
    s.mode === "full" &&
    !confirm("Передать в том числе конфиденциальные сведения?")
  )
    return;
  let r = await api(path("grants"), {
    ...s,
    recipient: d.via === "user" ? d.recipient : null,
    role: d.role,
    login: !!d.login,
    expires,
  });
  if (r.key) {
    shareUrl = location.origin + "/#share/" + r.key;
    popup(
      "Ссылка готова",
      "<p>" +
        (r.login
          ? "Получателю нужно войти в аккаунт."
          : "Просмотр доступен всем, у кого есть ссылка.") +
        " Скопируйте её сейчас.</p>" +
        input("url", "Ссылка", shareUrl, "text", "readonly") +
        '<div class="actions">' +
        btn("copy", "Копировать", "Copy", "primary") +
        (navigator.share ? btn("sendLink", "Отправить", "Share2") : "") +
        "</div>",
    );
  } else {
    notify("Доступ настроен");
    await sharingDialog(true);
  }
}
const kinds = [
  "Встреча",
  "Звонок",
  "Задача",
  "Просроченная задача",
  "Общий объект изменён",
  "Открыт доступ к объекту",
];
async function profile() {
  edit = false;
  current = null;
  let s = me.settings;
  const zones = Intl.supportedValuesOf?.("timeZone") || ["Europe/Moscow"];
  shell(
    '<div class="row title"><h1>Профиль</h1>' +
      btn("logout", "Выйти", "LogOut") +
      '</div><div class="stack narrow"><div class="panel"><div class="row"><div class="brand">' +
      "<strong>" +
      esc(me.name) +
      "<small>ID " +
      me.id +
      '</small></strong></div><label class="avatar">' +
      (me.avatar
        ? '<img src="/api/avatar" alt="Изменить фото">'
        : icon("Camera")) +
      '<input type="file" id="avatar" accept="image/*"></label></div>' +
      form(
        "profile",
        '<div class="grid names">' +
          input("first", "Имя", me.first, "text", "required") +
          input("last", "Фамилия", me.last, "text", "required") +
          "</div>" +
          input("middle", "Отчество", s.middle) +
          '<div class="row flex"><strong>' +
          esc(me.roleTitle) +
          "</strong>" +
          esc(me.agency) +
          "</div>" +
          (me.role === "legacy" && me.phone
            ? btn("role", "Выбрать роль", "Users", "soft")
            : "") +
          (isHead()
            ? btn("invite", "Пригласить сотрудника", "Plus", "soft") + (inviteOnly ? btn("issueReset", "Восстановить пароль сотрудника", "KeyRound", "soft") : "")
            : "") +
          (me.phone
            ? input("phone", "Номер телефона", me.phone, "tel", "readonly")
            : btn("bind", "Привязать телефон", "Phone")) +
          ((!inviteOnly || me.twofa) ? '<div class="row flex">' +
          esc(me.email || "Двухфакторный вход") +
          (me.twofa
            ? btn("unbind", "Отключить 2FA", "", "text")
            : btn("email", "Подключить почту", "", "text")) +
          "</div>" : '<small>Вход по телефону и паролю, без SMS и почты.</small>') +
          select("theme", "Оформление", themes, s.theme || ls.theme) +
          select(
            "zone",
            "Часовой пояс",
            [...new Set([defaultZone(), ...zones])],
            defaultZone(),
          ) +
          check("private", "Скрыть из поиска по имени", s.private) +
          "<details><summary>Уведомления" +
          icon("ChevronDown") +
          '</summary><div class="stack inside">' +
          (me.smsReady || !inviteOnly ? check("sms", "Уведомления по SMS", s.sms) : "<small>SMS отключены. Уведомления доступны в приложении.</small>") +
          kinds
            .map((k) => check("notify", k, !s.mute?.includes(k), k))
            .join("") +
          (me.vapid && "PushManager" in window
            ? btn("push", "Настроить push", "Bell")
            : "<small>Push недоступен. Необходимы поддерживаемый браузер, HTTPS и настройка VAPID на сервере.</small>") +
          "</div></details>",
      ) +
      "</div>" +
      integrationPanel() +
      "<details><summary>Безопасность и сеансы" +
      icon("ChevronDown") +
      '</summary><div class="inside stack">' +
      me.sessions
        .map(
          (x) =>
            '<div class="line"><small>' +
            esc(x.device) +
            "</small>" +
            (x.current
              ? "Текущий сеанс"
              : btn("session", "Завершить", "", "text", x.id)) +
            "</div>",
        )
        .join("") +
      btn("password", "Сменить пароль", "KeyRound") +
      btn("deleteAccount", "Удалить аккаунт", "", "danger") +
      "</div></details></div>",
    "profile",
  );
  $("#avatar").onchange = async (e) => {
    let f = new FormData();
    f.append("file", e.target.files[0]);
    await api("avatar", f);
    await boot();
  };
}
async function push() {
  let reg = await navigator.serviceWorker.ready,
    sub = await reg.pushManager.getSubscription();
  if (sub) {
    if (confirm("Отключить push на устройстве?")) {
      await sub.unsubscribe();
      await api("account/push", {});
      notify("Уведомления отключены");
    }
    return;
  }
  if ((await Notification.requestPermission()) !== "granted")
    return notify("Нет разрешения на уведомления");
  sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: me.vapid,
  });
  await api("account/push", sub.toJSON());
  notify("Push включены");
}
async function exitAccount() {
  await clear();
  ls.removeItem("uid");
  ls.removeItem("seen");
  location.replace("/");
}
async function submit(f) {
  const fd = new FormData(f),
    d = Object.fromEntries(fd);
  switch (f.dataset.form) {
    case "auth": {
      if (d.phone) enteredPhone = d.phone;
      if (d.kind === "personal") d.role = "personal";
      if (mode === "confirm") d.challenge = authStep.challenge;
      const r = await api("auth/" + mode, d);
      if (r.challenge) return auth("confirm", r);
      if (mode === "forgot" && r.reset) { auth("login"); notify("Пароль изменён. Войдите с новым паролем."); return; }
      if (!linkKey) history.replaceState(null, "", "/");
      return boot();
    }
    case "role": {
      if (
        !confirm(
          "Выбор роли однократный. При вступлении в отдел руководители получат доступ к вашим объектам. Продолжить?",
        )
      )
        return;
      await api("account/role", d);
      modal.close();
      return boot();
    }
    case "invite": {
      const r = await api("account/invite", d);
      popup(
        "Приглашение",
        "<p>Код действует 24 часа для одной регистрации.</p>" +
          input("inviteCode", "Код", r.code, "text", "readonly") +
          btn("copyCode", "Копировать", "Copy", "primary"),
      );
      return;
    }
    case "issueReset": {
      const r = await api("account/issueReset", d);
      popup("Код восстановления", "<p>Передайте сотруднику лично. Код одноразовый и действует 1 час.</p>" + input("inviteCode", "Код", r.code, "text", "readonly") + btn("copyCode", "Копировать", "Copy", "primary"));
      return;
    }
    case "email":
    case "bind":
    case "unbind": {
      authStep = await api("account/" + f.dataset.form, d);
      if (authStep.profile) { modal.close(); return boot(); }
      popup(
        "Подтверждение",
        form("verifyProfile", codeForm(authStep), "Подтвердить"),
      );
      return;
    }
    case "verifyProfile":
      await api("auth/confirm", { ...d, challenge: authStep.challenge });
      modal.close();
      return boot();
    case "filters":
      filters = Object.fromEntries(Object.entries(d).filter(([k, v]) => v));
      modal.close();
      return portfolio();
    case "task":
      return changeTask({
        ...d,
        done: !!d.done,
        due: instant(d.day + "T" + d.clock),
        repeat: +d.repeat,
      });
    case "meeting": {
      let i = Number(d.index),
        next = d.next;
      delete d.index;
      delete d.next;
      const data = structuredClone(current.data),
        a = (data.meetings ??= []);
      if (i < 0) a.push({ ...d, _id: uid() });
      else Object.assign(a[i], d);
      await changeData(current, { data: { meetings: a } });
      modal.close();
      await goToCard(4);
      if (next) reminder();
      else notify("Запись сохранена");
      return;
    }
    case "history":
      await api(path("history"), {
        ...d,
        at: new Date(instant(d.at) * 1000).toISOString(),
      });
      modal.close();
      return open(current.id, false, 2);
    case "comment":
      await api(path("comments"), d);
      return open(current.id, false, 4);
    case "photo":
      return fileChange([d]);
    case "access":
      return deliver(d);
    case "profile": {
      let settings = {
        theme: d.theme,
        zone: d.zone,
        sms: !!d.sms,
        middle: d.middle,
        private: !!d.private,
        mute: kinds.filter((k) => !fd.getAll("notify").includes(k)),
      };
      await api("account/profile", { first: d.first, last: d.last, settings });
      notify("Профиль сохранён");
      return boot();
    }
    case "password":
    case "delete": {
      const a = f.dataset.form;
      if (
        a === "delete" &&
        !confirm(
          "Удалить аккаунт и все его объекты без возможности восстановления?",
        )
      )
        return;
      await api("account/" + a, d);
      modal.close();
      if (a === "delete") return exitAccount();
      notify("Пароль изменён");
      return boot();
    }
  }
}
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  let b = e.submitter;
  if (b) b.disabled = true;
  try {
    await submit(e.target);
  } catch (err) {
    if ($("#autherror")) $("#autherror").textContent = err.message;
    else error(err);
  } finally {
    if (b) b.disabled = false;
  }
});
document.addEventListener("change", (e) => {
  let t = e.target;
  if ((t.name === "kind" || t.name === "role") && $("#agency")) {
    const agency = $("[name=kind]:checked").value === "agency",
      chief = $("[name=role]").value === "chief";
    $("#agency").hidden = !agency;
    $("#company").hidden = !chief;
    $("#join").hidden = chief;
    $("[name=agency]").required = agency && chief;
    $("[name=invite]").required = agency && !chief;
    if ($("[name=setupCode]")) $("[name=setupCode]").required = agency && chief;
  }
  if (t.dataset.task) {
    const task = taskItems.find((x) => x.id === t.dataset.task);
    t.disabled = true;
    changeTask({ ...task, done: t.checked }).catch((e) => {
      t.disabled = false;
      t.checked = !t.checked;
      error(e);
    });
  }
  if (t.name === "theme") theme(t.value);
  if (t.name === "mode") $("#mask").innerHTML = maskFields(t.value);
  if (t.name === "via") {
    $("#recipient").hidden = t.value === "link";
    $("#linkOpts").hidden = t.value === "user";
  }
  if (t.name === "term") $("#customTerm").hidden = t.value !== "-1";
  if ($("#mask")) {
    maskUpdate();
    $("#preview").innerHTML = "";
  }
});
async function goToCard(i = 0) {
  modal.close();
  history.pushState(null, "", "#object/" + current.id);
  await open(current.id, false, i);
}
async function act(a, v, b) {
  if (
    b.closest("dialog") &&
    activeMenu &&
    !location.hash.startsWith("#object") &&
    [
      "share",
      "pdf",
      "meeting",
      "remind",
      "archive",
      "duplicate",
      "delete",
      "edit",
    ].includes(a) &&
    !current
  )
    current = activeMenu;
  let [k, ii, n] = v.split(":"),
    i = Number(ii);
  switch (a) {
    case "close":
      if (conflict) return notify("Выберите, как сохранить изменения");
      modal.close();
      if (!location.hash.startsWith("#object") && !edit) {
        current = null;
        activeMenu = null;
      }
      return;
    case "auth":
      chosenEmail = $("[name=email]")?.value || chosenEmail;
      return auth(v);
    case "eye":
      $("#pw").type = $("#pw").type === "text" ? "password" : "text";
      b.innerHTML = icon($("#pw").type === "text" ? "Eye" : "EyeOff");
      return;
    case "theme":
      theme(
        ls.theme === "dark" ||
          (ls.theme === "auto" &&
            matchMedia("(prefers-color-scheme:dark)").matches)
          ? "light"
          : "dark",
      );
      b.innerHTML = icon(ls.theme === "dark" ? "Sun" : "Moon");
      return;
    case "go":
    case "tab":
      query = "";
      filters = {};
      return go(v);
    case "back":
      return go(tab);
    case "more":
      return load(false);
    case "mark":
      return choosePoint();
    case "locate":
      return searchPlace();
    case "point":
      return setPoint(foundPoints[+v]);
    case "pinSave":
      if (!chosenPoint) return notify("Нажмите на карту");
      await api("pins/" + current.id, chosenPoint, "PUT");
      current.pin = chosenPoint;
      modal.close();
      return detail();
    case "pinClear":
      if (confirm("Убрать точку с карты?")) {
        await api("pins/" + current.id, undefined, "DELETE");
        current.pin = null;
        modal.close();
        detail();
      }
      return;
    case "feed":
    case "stopFeed":
      return manageFeed(v, a === "stopFeed");
    case "view":
      mapView = v === "map";
      list = v === "list";
      ls.view = v;
      $$(".seg button").forEach((x) => x.classList.toggle("active", x === b));
      if (mapView && more) return load(true);
      return drawCards();
    case "filter":
      return filter();
    case "reset":
      modal.close();
      filters = {};
      query = "";
      return portfolio();
    case "stepUp":
    case "stepDown":
      return decimalStep($('[data-f="' + v + '"]'), a === "stepUp" ? 1 : -1);
    case "part":
      part = current.position = +v;
      queue();
      editor();
      return flush();
    case "detail":
      part = +v;
      return detail();
    case "edit":
    case "block": {
      modal.close();
      let id = v && a === "edit" ? v : current.id;
      history.replaceState(null, "", "#object/" + id);
      edit = true;
      part = a === "block" ? groups[v].b : current.position || 0;
      editor(false, a === "block" ? v : "");
      if (a === "block") $("#g-" + v)?.scrollIntoView({ block: "center" });
      return;
    }
    case "addrow":
      (current.data[k] ??= []).push({ _id: uid() });
      queue();
      editor(true, k);
      $("#g-" + k + " .entry:last-of-type")?.scrollIntoView({
        block: "center",
      });
      return;
    case "up":
    case "down":
    case "delrow": {
      let arr = current.data[k],
        j = i + (a === "up" ? -1 : 1);
      if (a === "delrow") {
        if (!confirm("Удалить запись? Вложения останутся в галерее.")) return;
        arr.splice(i, 1);
      } else if (arr[j]) [arr[i], arr[j]] = [arr[j], arr[i]];
      queue();
      editor(true);
      return;
    }
    case "note":
      record(k, i)[n + "__note"] ??= "";
      editor(true);
      $('[data-f="' + v + '__note"]').focus();
      return;
    case "clear":
      delete record(k, i)[n];
      editor(true);
      queue();
      return;
    case "save":
      return save(v);
    case "conflict": {
      let r = conflict;
      await writing;
      let related = (await pending(me.id)).filter((x) => x.pid === r.key);
      if (v === "copy") {
        let p = (await pending(me.id)).find((x) => x.key === r.key).value;
        p.id = uid();
        p.version = 0;
        p.status = 0;
        await put({ ...r, value: p, key: p.id, mutation: uid() });
        for (let x of related) await put({ ...x, pid: p.id });
      } else for (let x of related) await remove(x.key);
      await remove(r.key);
      conflict = null;
      dirty = false;
      edit = false;
      modal.close();
      await sync();
      return go(v === "copy" ? "draft" : "mine");
    }
    case "retry":
      modal.close();
      return sync();
    case "dropFile":
      if (confirm("Убрать файл из очереди?")) {
        await remove(v);
        modal.close();
        if (current) {
          current.files = current.files.filter((f) => "file:" + f.id !== v);
          refreshGallery();
        }
      }
      return;
    case "attach":
      return attach(v);
    case "photo":
      return preview(v);
    case "zoom": {
      let img = $(".zoom img");
      img.style.width =
        Math.max(
          100,
          Math.min(400, (parseFloat(img.style.width) || 100) + 50 * Number(v)),
        ) + "%";
      return;
    }
    case "prev":
    case "next":
    case "left":
    case "right": {
      let arr = current.files.filter(
          (f) =>
            f.section === current.files.find((f) => f.id === v).section &&
            f.mime !== "application/pdf",
        ),
        i = arr.findIndex((f) => f.id === v),
        j =
          (i + (["prev", "left"].includes(a) ? -1 : 1) + arr.length) %
          arr.length;
      if (["prev", "next"].includes(a)) return preview(arr[j].id);
      [arr[i], arr[j]] = [arr[j], arr[i]];
      return fileChange(arr.map((f, sort) => ({ id: f.id, sort })));
    }
    case "deletePhoto":
      if (confirm("Удалить фото?")) {
        if (current.files.find((f) => f.id === v)?.local) {
          await remove("file:" + v);
          current.files = current.files.filter((f) => f.id !== v);
          modal.close();
          return refreshGallery();
        }
        return fileChange([{ id: v, delete: true }]);
      }
      return;
    case "menu":
      if (offline)
        return notify("Действия с карточкой доступны после подключения");
      return menu(v);
    case "history":
      return popup(
        "Цена до начала работы",
        form(
          "history",
          input(
            "at",
            "Дата изменения",
            localTime(),
            "datetime-local",
            "required",
          ) +
            input("old", "Прежняя цена, ₽", "", "number", 'required min="0"') +
            input("new", "Новая цена, ₽", "", "number", 'required min="0"') +
            input("reason", "Причина") +
            input("comment", "Комментарий"),
        ),
      );
    case "meeting":
      return meeting(v);
    case "remind":
      return reminder();
    case "newTask": {
      let all = [],
        r;
      do {
        r = await api("properties?tab=all&offset=" + all.length);
        all.push(...r.items);
      } while (r.more);

      return reminder({}, all);
    }
    case "taskEdit":
      return reminder(taskItems.find((t) => t.id === v));
    case "done": {
      let t = taskItems.find((t) => t.id === v);
      return changeTask({ ...t, done: !t.done });
    }
    case "deleteTask":
      if (confirm("Удалить задачу?"))
        return changeTask({
          ...taskItems.find((t) => t.id === v),
          delete: true,
        });
      return;
    case "archive":
      await changeData(current, {
        data: {},
        status: current.status === 9 ? 4 : 9,
      });
      return go("mine");
    case "duplicate": {
      const p = {
        id: uid(),
        version: 0,
        status: 0,
        data: structuredClone(current.data),
      };
      delete p.data.meetings;
      await changeData(p);
      return go("object/" + p.id);
    }
    case "delete":
      if (
        confirm(
          "Удалить объект, вложения и историю без возможности восстановления?",
        )
      ) {
        await api(path(), undefined, "DELETE");
        return go(tab);
      }
      return;
    case "pdf":
    case "share":
      return sharingDialog(a === "share");
    case "find": {
      let found = await api("agents", { q: $("[name=q]").value });
      $("#found").innerHTML = found.length
        ? select(
            "recipient",
            "Получатель",
            found.map((x) => [x.id, x.name + " · " + x.id]),
          )
        : "Агент не найден";
      return;
    }
    case "grantEdit":
      return sharingDialog(true, grants[+v]);
    case "revoke":
      if (confirm("Отозвать доступ?")) {
        await api(path("grants"), { delete: v });
        return sharingDialog(true);
      }
      return;
    case "preview":
      return previewSelection();
    case "copy":
      await navigator.clipboard.writeText(shareUrl);
      notify("Ссылка скопирована");
      return;
    case "sendLink":
      return navigator.share({ url: shareUrl });
    case "sendFile":
      return navigator.share({ files: [generated] });
    case "notices":
      ls.seen = now();
      b.classList.remove("dot");
      return popup(
        "Уведомления",
        (me.notices || [])
          .filter((n) => !me.settings.mute?.includes(n.kind))
          .map((n) => "<p>" + esc(n.kind) + " · " + date(n.at, true) + "</p>")
          .join("") || "<p>Уведомлений пока нет</p>",
      );
    case "session":
      await api("account/revoke", { id: v });
      return boot();
    case "push":
      return push();
    case "role":
      return popup(
        "Выбор роли",
        form(
          "role",
          select("role", "Роль", [
            ...(!inviteOnly ? [["personal", "Частное лицо"]] : []),
            ...roleOptions,
          ]) +
            input("agency", "Название агентства для главного руководителя") +
            input("invite", "Код для руководителя или агента") +
            (inviteOnly ? input("setupCode", "Секретный код создания главного руководителя", "", "password") : "") +
            input("old", "Текущий пароль", "", "password", "required"),
          "Установить роль",
        ),
      );
    case "invite":
      return popup(
        "Пригласить сотрудника",
        form(
          "invite",
          select(
            "role",
            "Роль",
            roleOptions.slice(me.role === "chief" ? 1 : 2),
            "agent",
          ),
          "Создать код",
        ),
      );
    case "issueReset":
      return popup("Восстановление пароля сотрудника", form("issueReset", input("phone", "Телефон сотрудника", "", "tel", "required") + input("old", "Ваш текущий пароль", "", "password", "required"), "Создать код"));
    case "copyCode":
      await navigator.clipboard.writeText($("[name=inviteCode]").value);
      return notify("Код скопирован");
    case "email":
    case "unbind":
    case "bind":
      return popup(
        {
          email: "Почта для 2FA",
          unbind: "Отключение 2FA",
          bind: "Привязать номер",
        }[a],
        form(
          a,
          input("old", "Текущий пароль", "", "password", "required") +
            (a === "email"
              ? input("email", "Почта", "", "email", "required")
              : a === "bind"
                ? input("phone", "Телефон", "", "tel", "required")
                : ""),
          "Получить код",
        ),
      );
    case "password":
    case "deleteAccount":
      return popup(
        a === "email"
          ? "Изменить почту"
          : a === "password"
            ? "Изменить пароль"
            : "Удалить аккаунт",
        form(
          a === "deleteAccount" ? "delete" : a,
          input("old", "Текущий пароль", "", "password", "required") +
            (a === "password"
              ? input(
                  "password",
                  "Новый пароль",
                  "",
                  "password",
                  'required minlength="10"',
                )
              : a === "email"
                ? input("email", "Новый адрес", "", "email", "required")
                : ""),
          a === "deleteAccount" ? "Удалить" : "Сохранить",
        ),
      );
    case "logout":
      if (
        (await pending(me.id)).length &&
        !confirm("Есть несинхронизированные правки. Удалить их и выйти?")
      )
        return;
      await api("account/logout", {});
      return exitAccount();
  }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-a]");
  if (!b) return;
  e.preventDefault();
  b.disabled = true;
  try {
    await act(b.dataset.a, b.dataset.v || "", b);
  } catch (err) {
    if (err.name !== "AbortError") error(err);
  } finally {
    b.disabled = false;
  }
});
setInterval(async () => {
  if (!me || document.hidden || offline || modal.open || linkKey || conflict)
    return;
  try {
    if (!edit || dirty || (await pending(me.id)).length) await sync();
    const fresh = await api("me");
    if (fresh.id !== me.id) return location.reload();
    if (fresh.settings.theme !== me.settings.theme) theme(fresh.settings.theme);
    const n = fresh.notices.find((n) => !fresh.settings.mute?.includes(n.kind));
    if (n && n.at > (me.notices?.[0]?.at || 0)) {
      notify(n.kind);
      $("[data-a=notices]")?.classList.add("dot");
    }
    me = fresh;
    if (
      !edit &&
      !current &&
      !mapView &&
      $("#cards") &&
      document.activeElement?.id !== "search" &&
      !more &&
      !loading
    ) {
      const first = await api("properties?tab=" + tab);
      if (!first.more) {
        items = first.items;
        offset = items.length;
        drawCards();
      }
    }
    if (!edit && current && location.hash === "#object/" + current.id) {
      let p = await api(path());
      if (
        JSON.stringify([
          p.version,
          p.pin,
          p.mask,
          p.tasks,
          p.comments,
          p.files.map((f) => f.id),
        ]) !==
        JSON.stringify([
          current.version,
          current.pin,
          current.mask,
          current.tasks,
          current.comments,
          current.files.map((f) => f.id),
        ])
      ) {
        current = p;
        detail();
      }
    }
  } catch (e) {
    if ([401, 403, 404].includes(e.status)) boot();
  }
}, 30000);
function decimalStep(el, sign) {
  const n = Number(el.value.replace(",", ".")) || 0;
  el.value = String(
    Math.max(0, Math.round((n + sign / 10) * 100000) / 100000),
  ).replace(".", ",");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
root.addEventListener("keydown", (e) => {
  if (e.target.dataset.decimal && ["ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    decimalStep(e.target, e.key === "ArrowUp" ? 1 : -1);
  }
});
root.addEventListener("focusout", (e) => {
  if (e.target.dataset.decimal)
    e.target.value = e.target.value.replace(".", ",");
});
function priceGraph(p) {
  let hs = (p.history || [])
    .filter((h) => Number.isFinite(h.new))
    .slice()
    .reverse();
  if (!hs.length) return "";
  if (hs[0].old != null) hs.unshift({ ...hs[0], new: hs[0].old });
  if (hs.length === 1)
    return "<small>График появится после следующего изменения цены</small>";
  let min = Math.min(...hs.map((h) => h.new)),
    max = Math.max(...hs.map((h) => h.new));
  const points = hs.map((h, i) => [
    12 + (476 * i) / (hs.length - 1),
    max === min ? 70 : 123 - ((h.new - min) * 104) / (max - min),
  ]);
  return (
    '<figure class="chart"><small>' +
    money(max) +
    '</small><svg role="img" aria-label="Изменения цены по порядку" viewBox="0 0 500 145"><path d="M12 19H488 M12 71H488 M12 123H488" fill="none" stroke="var(--line)" stroke-dasharray="4 4"/><polyline points="' +
    points.map((x) => x.join(",")).join(" ") +
    '" fill="none" stroke="var(--accent)" stroke-width="3"/>' +
    points
      .map(
        ([x, y], i) =>
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="5" fill="var(--card)" stroke="var(--accent)" stroke-width="3"><title>' +
          date(hs[i].at, true) +
          " · " +
          money(hs[i].new) +
          "</title></circle>",
      )
      .join("") +
    "</svg><small>" +
    money(min) +
    '</small><div class="row"><small>' +
    date(hs[0].at) +
    "</small><small>" +
    date(hs.at(-1).at) +
    "</small></div></figure>"
  );
}
let chooser,
  chosenPoint,
  pickerMarker,
  foundPoints = [],
  mainMap;
function newMap(id) {
  const m = L.map(id, {
    scrollWheelZoom: false,
    attributionControl: true,
  }).setView([59.9343, 30.3351], 11);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(m);
  m.attributionControl.setPrefix(false);
  requestAnimationFrame(() => m.invalidateSize());
  return m;
}
function mapMarker(m, point, big = false) {
  const size = big ? 52 : 39;
  return L.marker([point.y, point.x], {
    keyboard: true,
    icon: L.divIcon({
      className: "pin",
      html: icon("MapPin", size),
      iconSize: [size, size],
      iconAnchor: [size / 2, size],
    }),
  }).addTo(m);
}
function drawMap(id, objects, big = false) {
  if (mainMap) mainMap.remove();
  const m = (mainMap = newMap(id));
  let coords = [],
    same = new Map();
  for (let p of objects.filter((p) => p.pin)) {
    let key = p.pin.x + ";" + p.pin.y;
    if (!same.has(key)) same.set(key, []);
    same.get(key).push(p);
  }
  for (let ps of same.values()) {
    const p = ps[0],
      marker = mapMarker(m, p.pin, big);
    coords.push([p.pin.y, p.pin.x]);
    marker.getElement().setAttribute("aria-label", addr(p));
    if (!big) {
      if (ps.length === 1) marker.on("click", () => go("object/" + p.id));
      else
        marker.bindPopup(
          ps
            .map(
              (x) =>
                '<a href="#object/' +
                x.id +
                '">' +
                esc(addr(x)) +
                " · " +
                money(x.data.price?.price) +
                "</a>",
            )
            .join("<br>"),
        );
    }
  }
  if (coords.length)
    m.fitBounds(coords, { maxZoom: big ? 17 : 15, padding: [50, 55] });
}
function portfolioMap(shown) {
  const unmarked = shown.filter((p) => !p.pin);
  $("#cards").innerHTML =
    '<div class="panel"><div class="row"><h3>На карте · ' +
    (shown.length - unmarked.length) +
    "</h3><small>Без точки · " +
    unmarked.length +
    '</small></div><div class="map" id="portfolioMap"></div></div>' +
    (unmarked.length
      ? '<div class="panel unmarked"><h3>Без отметки на карте</h3>' +
        unmarked
          .map(
            (p) =>
              '<a class="row line" href="#object/' +
              p.id +
              '">' +
              esc(addr(p)) +
              icon("ChevronRight") +
              "</a>",
          )
          .join("") +
        "</div>"
      : "");
  drawMap("portfolioMap", shown);
}
function choosePoint() {
  let p = current;
  chosenPoint = p.pin;
  pickerMarker = null;
  let q = [
    p.data.location?.city,
    p.data.address?.street,
    p.data.address?.house,
    p.data.address?.building,
  ]
    .filter(Boolean)
    .join(", ");
  popup(
    "Расположение объекта",
    '<div class="stack"><div class="actions">' +
      input("place", "Город, улица и дом", q) +
      btn("locate", "Найти", "Search") +
      '</div><small>Поиск передаст введённый адрес в OpenStreetMap. Можно сразу нажать на карту и установить точку вручную.</small><div id="foundPoints"></div><div class="map" id="picker"></div><div class="actions">' +
      btn("pinSave", "Сохранить точку", "Check", "primary") +
      (p.pin ? btn("pinClear", "Убрать", "Trash2") : "") +
      "</div></div>",
    true,
  );
  chooser = newMap("picker");
  chooser.on("click", (e) =>
    setPoint({ x: e.latlng.lng, y: e.latlng.lat }, false),
  );
  if (p.pin) setPoint(p.pin);
}
function setPoint(point, zoom = true) {
  chosenPoint = { x: point.x, y: point.y };
  if (pickerMarker) pickerMarker.remove();
  pickerMarker = mapMarker(chooser, point, true);
  if (zoom) chooser.setView([point.y, point.x], 17);
}
async function searchPlace() {
  const box = $("#foundPoints");
  box.textContent = "Поиск…";
  try {
    foundPoints = await api("locate", { q: $("[name=place]").value });
    box.innerHTML =
      foundPoints
        .map((x, i) => btn("point", esc(x.title), "MapPin", "ghost", i))
        .join("") || "Адрес не найден. Поставьте точку вручную.";
    if (foundPoints.length) setPoint(foundPoints[0]);
  } catch (e) {
    box.textContent = e.message;
  }
}
function integrationPanel() {
  return (
    "<details><summary>Календарь и виджеты" +
    icon("ChevronDown") +
    '</summary><div class="inside stack"><p>Добавьте события в Google Календарь или Календарь Apple. Передаются названия задач, типы встреч и время. Изменения из календаря не возвращаются в приложение.</p><a class="button" href="/api/calendar.ics" download="schedule.ics">Скачать события (.ics)</a>' +
    btn("feed", "Создать ссылку подписки", "CalendarDays", "", "calendar") +
    btn("stopFeed", "Отключить подписку", "", "text", "calendar") +
    "<h3>Виджет на главном экране</h3><p>После подписки добавьте системный виджет календаря и выберите «Задачи и встречи». Для отдельного виджета с количеством просроченных задач и временем ближайших событий используйте подключение ниже.</p>" +
    btn("feed", "Подключить виджет", "Smartphone", "", "widget") +
    btn("stopFeed", "Отозвать ключ виджета", "", "text", "widget") +
    "</div></details>"
  );
}
async function manageFeed(kind, revoke) {
  if (
    !confirm(
      revoke
        ? "Отключить доступ по текущей ссылке?"
        : "Создать личную ссылку? Предыдущая ссылка этого типа перестанет работать.",
    )
  )
    return;
  const r = await api("feeds", { kind, revoke });
  if (revoke) return notify("Доступ отключён");
  const calendar = kind === "calendar";
  const url = location.origin + "/api/feed/" + r.key + (calendar ? ".ics" : "");
  const local = location.protocol !== "https:";
  popup(
    calendar ? "Подписка на календарь" : "Виджет уведомлений",
    '<div class="stack">' +
      (local
        ? '<div class="hint">Локальная ссылка доступна только на этом компьютере. Для телефона и Google нужен сервер с HTTPS.</div>'
        : "") +
      input("inviteCode", "Личная ссылка", url, "text", "readonly") +
      btn("copyCode", "Копировать", "Copy", "primary") +
      (calendar
        ? '<p>Google Календарь на компьютере → Другие календари → Добавить по URL. В Календаре Apple выберите добавление подписного календаря.</p><a class="button" href="' +
          url.replace(/^https?:/, "webcal:") +
          '">Открыть Календарь Apple</a>'
        : '<p>На компьютере откройте desktop_widget.py и вставьте ссылку. На iPhone добавьте скрипт в Scriptable, разместите его виджет и укажите ссылку в поле Parameter.</p><a class="button" href="/static/Agenda.js" download="Agenda.js">Скачать скрипт для iPhone</a>') +
      "<small>Сохраните ссылку в надёжном месте. Любой, у кого она есть, видит данные этой подписки.</small></div>",
  );
}
try { inviteOnly = (await api("auth/config")).inviteOnly; } catch {}
await boot();
