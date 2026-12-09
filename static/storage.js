const db = new Promise((ok, fail) => {
  const req = indexedDB.open("rich-drafts", 1);
  req.onupgradeneeded = () =>
    req.result.createObjectStore("pending", { keyPath: "key" });
  req.onsuccess = () => ok(req.result);
  req.onerror = () => fail(req.error);
});
async function op(method, ...args) {
  const tx = (await db).transaction("pending", "readwrite");
  const req = tx.objectStore("pending")[method](...args);
  return new Promise((ok, fail) => {
    tx.oncomplete = () => ok(req.result);
    tx.onabort = () => fail(tx.error);
  });
}
export const pending = async (uid) =>
  (await op("getAll")).filter((x) => x.uid === uid);
export const put = (x) => op("put", x);
export const remove = (k) => op("delete", k);
export const clear = () => op("clear");
let agent = "";
export function bindAgent(id) {
  agent = id;
}
export async function api(
  path,
  body,
  method = body ? "POST" : "GET",
  progress,
) {
  if (progress)
    return new Promise((ok, fail) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, "/api/" + path);
      xhr.setRequestHeader("X-Rich", "1");
      if (agent) xhr.setRequestHeader("X-Agent", agent);
      xhr.upload.onprogress = (e) =>
        progress(Math.round((e.loaded / e.total) * 100));
      xhr.onerror = () => fail(new TypeError("Нет подключения"));
      xhr.onload = () => {
        let r;
        try {
          r = JSON.parse(xhr.responseText);
        } catch {
          r = {};
        }
        xhr.status < 300
          ? ok(r)
          : fail(new Error(r.error || "Ошибка загрузки"));
      };
      xhr.send(body);
    });
  const form = body instanceof FormData;
  const r = await fetch("/api/" + path, {
    method,
    headers: {
      "X-Rich": "1",
      ...(agent ? { "X-Agent": agent } : {}),
      ...(!form && body ? { "Content-Type": "application/json" } : {}),
    },
    body: form ? body : JSON.stringify(body),
  });
  if (!r.ok) {
    const e = new Error(
      (await r.json().catch(() => ({}))).error || "Ошибка сервера",
    );
    e.status = r.status;
    throw e;
  }
  return r.headers.get("Content-Type").includes("pdf") ? r.blob() : r.json();
}
