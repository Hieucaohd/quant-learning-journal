(() => {
  const main = document.querySelector("main.shell");
  const status = document.querySelector("#page-status");
  const detailSelector = "details[id], details[data-open-key]";
  const scrollPositions = new Map();
  let displayed = new URL(location.href);
  let request;
  let queuedHistory;
  let statusTimer;

  history.scrollRestoration = "manual";

  function showStatus(message = "", error = false, temporary = false) {
    clearTimeout(statusTimer);
    status.textContent = message;
    status.className = message ? (error ? "save-status error" : "save-status") : "";
    if (temporary) statusTimer = setTimeout(() => showStatus(), 4500);
  }

  function sameView(a, b) {
    return a.pathname === b.pathname && a.search === b.search;
  }

  function eligible(element, url, target) {
    return url.origin === location.origin && (!target || target.toLowerCase() === "_self")
      && !element.hasAttribute("data-native");
  }

  function detailKey(detail) {
    return detail.dataset.openKey || detail.id;
  }

  async function load(url, { method = "GET", body, fromHistory = false, form, submitter } = {}) {
    if (request?.method === "POST") {
      if (fromHistory) queuedHistory = url;
      return;
    }
    request?.controller.abort();

    const controller = new AbortController();
    const pending = { method, controller };
    request = pending;
    const saving = method === "POST";
    const course = saving ? main.querySelector("#course-detail") : null;
    const headers = { "X-Requested-With": "XMLHttpRequest" };
    if (course?.dataset.planId) headers["X-Plan-Id"] = course.dataset.planId;
    if (submitter) submitter.disabled = true;
    main.setAttribute("aria-busy", "true");
    showStatus(saving ? "Đang lưu…" : "Đang tải…");

    try {
      const response = await fetch(url, {
        method, body, headers, signal: controller.signal, cache: "no-store",
      });
      if (saving && response.status >= 400 && response.status < 500) {
        const errorPage = new DOMParser().parseFromString(await response.text(), "text/html");
        if (!queuedHistory) showStatus(errorPage.body.textContent.trim(), true);
        return;
      }
      if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) {
        throw new Error("Unexpected page response");
      }
      const page = new DOMParser().parseFromString(await response.text(), "text/html");
      if (request !== pending || queuedHistory) return;

      const nextMain = page.querySelector("main.shell");
      const nextHeader = page.querySelector(".site-header");
      const nextFooter = page.querySelector(".footer");
      if (!nextMain || !nextHeader || !nextFooter) throw new Error("Incomplete page");

      const destination = new URL(response.url);
      if (destination.origin !== location.origin) throw new Error("Unexpected origin");
      if (course && nextMain.querySelector("#course-detail") &&
          destination.pathname === new URL(course.dataset.courseUrl, displayed).pathname) {
        // Course actions redirect to the catalog URL even when opened from a plan.
        destination.pathname = displayed.pathname;
        destination.search = displayed.search;
      }
      if (!saving) destination.hash = url.hash;
      else if (sameView(displayed, destination)) destination.hash = displayed.hash;

      const samePage = destination.pathname === displayed.pathname;
      const opened = samePage ? new Map(Array.from(main.querySelectorAll(detailSelector),
        (item) => [detailKey(item), item.open])) : new Map();
      const oldDetail = samePage && form?.closest(detailSelector);
      const detailTop = oldDetail ? oldDetail.getBoundingClientRect().top : null;
      const previousScroll = window.scrollY;
      scrollPositions.set(displayed.href, previousScroll);
      const notices = Array.from(nextMain.querySelectorAll(".notice[role='status']"));

      if (fromHistory) {
        if (destination.href !== location.href) history.replaceState(null, "", destination);
      } else if (destination.href !== location.href) {
        history.pushState(null, "", destination);
      }
      displayed = destination;
      document.title = page.title;
      document.querySelector(".site-header").replaceWith(nextHeader);
      document.querySelector(".footer").replaceWith(nextFooter);
      main.replaceChildren(...nextMain.childNodes);
      let savedDetail;
      for (const item of main.querySelectorAll(detailSelector)) {
        const key = detailKey(item);
        if (opened.has(key)) item.open = opened.get(key);
        if (oldDetail && key === detailKey(oldDetail)) savedDetail = item;
      }

      const feedback = saving && samePage ? notices.map((item) => item.textContent.trim()).join(" ") : "";
      const error = notices.some((item) => item.classList.contains("error"));
      showStatus(feedback, error, !!feedback && !error);

      const anchor = destination.hash && document.getElementById(decodeHash(destination.hash));
      if (!fromHistory && samePage && saving) {
        const scroll = savedDetail ? savedDetail.getBoundingClientRect().top + window.scrollY - detailTop
          : previousScroll;
        window.scrollTo(0, scroll);
      } else if (anchor) {
        anchor.scrollIntoView();
      } else {
        window.scrollTo(0, fromHistory ? (scrollPositions.get(destination.href) ?? 0)
          : (samePage ? previousScroll : 0));
      }
      if (!samePage) {
        main.tabIndex = -1;
        main.focus({ preventScroll: true });
      }
      document.dispatchEvent(new Event("journal:render", { bubbles: true }));
    } catch {
      if (controller.signal.aborted || queuedHistory) return;
      if (saving) {
        showStatus("Không nhận được kết quả. Hãy kiểm tra dữ liệu trước khi thử lại.", true);
      } else if (fromHistory) {
        location.reload();
      } else {
        location.assign(url);
      }
    } finally {
      if (submitter) submitter.disabled = false;
      if (request === pending) {
        request = null;
        main.removeAttribute("aria-busy");
        if (queuedHistory) {
          const next = queuedHistory;
          queuedHistory = null;
          load(next, { fromHistory: true });
        }
      }
    }
  }

  function decodeHash(hash) {
    try { return decodeURIComponent(hash.slice(1)); }
    catch { return hash.slice(1); }
  }

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    if (!eligible(link, url, link.target)) return;
    if (sameView(url, new URL(location.href)) && url.hash) return;
    event.preventDefault();
    load(url);
  });

  document.addEventListener("submit", (event) => {
    if (event.defaultPrevented) return;
    const form = event.target;
    const button = event.submitter;
    const target = button?.getAttribute("formtarget") || form.target;
    const url = new URL(button?.hasAttribute("formaction") ? button.formAction : form.action);
    const method = (button?.getAttribute("formmethod") || form.method).toUpperCase();
    if (!eligible(form, url, target) || !["GET", "POST"].includes(method)) return;
    event.preventDefault();
    if (request?.method === "POST") return;
    const data = button ? new FormData(form, button) : new FormData(form);
    const fields = new URLSearchParams();
    for (const [name, value] of data) fields.append(name, typeof value === "string" ? value : value.name);
    if (method === "GET") {
      url.search = fields.toString();
      load(url);
    } else {
      const enctype = button?.getAttribute("formenctype") || form.enctype;
      load(url, { method, body: enctype === "multipart/form-data" ? data : fields, form, submitter: button });
    }
  });

  document.addEventListener("change", (event) => {
    if (event.target.matches("#course-detail [data-autosubmit]")) event.target.form.requestSubmit();
  });

  window.addEventListener("hashchange", () => {
    const url = new URL(location.href);
    if (sameView(url, displayed)) displayed = url;
  });
  window.addEventListener("popstate", () => {
    const url = new URL(location.href);
    if (!sameView(url, displayed) || request) load(url, { fromHistory: true });
    else {
      displayed = url;
      if (url.hash) document.getElementById(decodeHash(url.hash))?.scrollIntoView();
      else window.scrollTo(0, scrollPositions.get(url.href) ?? 0);
    }
  });
})();
