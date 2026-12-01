(() => {
  const main = document.querySelector("main.shell");
  const status = document.querySelector("#page-status");
  const controlSelector = "input:not([type=hidden]), select, textarea:not([hidden])";
  const drafts = new WeakMap();
  const pendingButtons = new WeakMap();
  const scrollPositions = new Map();
  const saves = [];
  const feedback = new Map();
  let displayed = new URL(location.href);
  let viewId = 0;
  let displayedViewId = 0;
  let revision = 0;
  let renderedRevision = 0;
  let navigation;
  let statusTimer;

  history.scrollRestoration = "manual";

  function markPending(button) {
    if (!button) return;
    pendingButtons.set(button, (pendingButtons.get(button) || 0) + 1);
    button.setAttribute("aria-busy", "true");
  }

  function clearPending(button) {
    if (!button) return;
    const remaining = pendingButtons.get(button) - 1;
    if (remaining > 0) pendingButtons.set(button, remaining);
    else {
      pendingButtons.delete(button);
      button.removeAttribute("aria-busy");
    }
  }

  function showSaveStatus() {
    clearTimeout(statusTimer);
    const error = Array.from(feedback.values()).some(Boolean);
    const lines = Array.from(feedback.keys());
    if (saves.length) lines.push(saves.length === 1 ? "Đang lưu…" : `Còn ${saves.length} thao tác đang lưu…`);
    status.textContent = lines.join("\n");
    status.className = status.textContent ? (error ? "save-status error" : "save-status") : "";
    if (!saves.length && !error) {
      statusTimer = setTimeout(() => {
        status.textContent = "";
        status.className = "";
      }, 4500);
    }
  }

  function sameView(a, b) {
    return a.pathname === b.pathname && a.search === b.search;
  }

  function eligible(element, url, target) {
    return url.origin === location.origin && (!target || target.toLowerCase() === "_self")
      && !element.hasAttribute("data-native");
  }

  function decodeHash(hash) {
    try { return decodeURIComponent(hash.slice(1)); }
    catch { return hash.slice(1); }
  }

  function localUrl(value, base = displayed) {
    const url = new URL(value, base);
    if (url.origin !== location.origin) throw new Error("Unexpected origin");
    return url;
  }

  async function readPage(response) {
    if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) {
      throw new Error("Unexpected page response");
    }
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const content = page.querySelector("main.shell");
    const header = page.querySelector(".site-header");
    const footer = page.querySelector(".footer");
    if (!content || !header || !footer) throw new Error("Incomplete page");
    return { content, header, footer, title: page.title, url: localUrl(response.url) };
  }

  function render(page, destination, { patch = false, scroll = !patch, fromHistory = false, preview = false } = {}) {
    const previousScroll = window.scrollY;
    const samePage = displayed.pathname === destination.pathname;
    scrollPositions.set(displayed.href, previousScroll);

    if (fromHistory) {
      if (destination.href !== location.href) history.replaceState(null, "", destination);
    } else if (destination.href !== location.href) {
      history.pushState(null, "", destination);
    }
    displayed = destination;
    document.title = page.title;

    if (patch) {
      const focused = document.activeElement;
      patchNode(document.querySelector(".site-header"), page.header);
      patchNode(document.querySelector(".footer"), page.footer);
      patchChildren(main, page.content);
      if (focused.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
    } else {
      document.querySelector(".site-header").replaceWith(page.header);
      document.querySelector(".footer").replaceWith(page.footer);
      main.replaceChildren(...page.content.childNodes);
    }
    if (scroll) {
      const anchor = destination.hash && document.getElementById(decodeHash(destination.hash));
      if (anchor) anchor.scrollIntoView();
      else window.scrollTo(0, fromHistory ? (scrollPositions.get(destination.href) ?? 0)
        : (samePage ? previousScroll : 0));
      if (!samePage) {
        main.tabIndex = -1;
        main.focus({ preventScroll: true });
      }
    }
    document.dispatchEvent(new CustomEvent("journal:render", { bubbles: true, detail: { scroll, preview } }));
  }

  function nodeKey(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return node.nodeType;
    const tag = node.localName;
    const key = node.dataset?.renderKey || node.id || node.dataset?.openKey;
    if (key) return `${tag}:${key}`;
    if (tag === "form") {
      return `form:${node.method}:${node.getAttribute("action") || ""}:${node.elements.namedItem("mode")?.value || ""}`;
    }
    if (tag === "input") {
      const choice = node.type === "checkbox" || node.type === "radio";
      return `input:${node.type}:${node.name}:${choice ? node.value : ""}`;
    }
    if (tag === "button") return `button:${node.type}:${node.name}:${node.value}`;
    if (tag === "select" || tag === "textarea") return `${tag}:${node.name}`;
    if (tag === "option") return `option:${node.value}`;
    return tag;
  }

  function patchChildren(current, next) {
    const old = Array.from(current.childNodes);
    const matches = new Map();
    for (const node of old) {
      const key = nodeKey(node);
      if (!matches.has(key)) matches.set(key, []);
      matches.get(key).push(node);
    }
    const pairs = Array.from(next.childNodes, node => [node, matches.get(nodeKey(node))?.shift()]);
    for (const nodes of matches.values()) {
      for (const node of nodes) node.remove();
    }
    let cursor = current.firstChild;
    for (const [node, match] of pairs) {
      if (match) {
        patchNode(match, node);
        if (match !== cursor) current.insertBefore(match, cursor);
        cursor = match.nextSibling;
      } else {
        current.insertBefore(node, cursor);
      }
    }
  }

  function patchNode(current, next) {
    if (current.nodeType !== Node.ELEMENT_NODE) {
      if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
      return;
    }
    const draft = drafts.has(current);
    const select = current.localName === "select";
    const choice = current.type === "checkbox" || current.type === "radio";
    const value = draft ? current.value : next.value;
    const checked = draft ? current.checked : next.checked;
    const serverSelection = select && Array.from(next.selectedOptions, option => option.value);
    const selected = select && (draft
      ? Array.from(current.selectedOptions, option => option.value) : serverSelection);
    const keepAttribute = (name) => (name === "open" && current.localName === "details")
      || (name === "aria-busy" && (current.localName === "form" || pendingButtons.has(current)));
    for (const attr of Array.from(current.attributes)) {
      if (!keepAttribute(attr.name) && !next.hasAttribute(attr.name)) current.removeAttribute(attr.name);
    }
    for (const attr of next.attributes) {
      if (!keepAttribute(attr.name) && current.getAttribute(attr.name) !== attr.value) {
        current.setAttribute(attr.name, attr.value);
      }
    }
    patchChildren(current, next);

    if (select) {
      const options = Array.from(current.options);
      const values = draft && selected.length && !options.some(option => selected.includes(option.value))
        ? serverSelection : selected;
      for (const option of options) {
        if (option.selected !== values.includes(option.value)) option.selected = values.includes(option.value);
      }
    } else if (choice) {
      if (current.checked !== checked) current.checked = checked;
    } else if (current.type === "file") {
      if (!draft && current.value) current.value = "";
    } else if (current.matches("input, textarea") && current.value !== value) {
      current.value = value;
    }
  }

  function refreshAfterSaves() {
    // A navigation started during a write may have read the previous state.
    if (!saves.length && !navigation && renderedRevision < revision) {
      navigate(displayed, { refresh: true });
    }
  }

  function clearDrafts(submitted) {
    for (const [field, draft] of submitted) {
      if (drafts.get(field) === draft) drafts.delete(field);
    }
  }

  async function navigate(url, { fromHistory = false, refresh = false, submitted, button } = {}) {
    navigation?.controller.abort();
    const controller = new AbortController();
    const requestedRevision = revision;
    navigation = { controller, refresh };
    if (!refresh) viewId += 1;
    if (!refresh) main.setAttribute("aria-busy", "true");
    markPending(button);

    try {
      const page = await readPage(await fetch(url, { signal: controller.signal, cache: "no-store" }));
      if (controller.signal.aborted) return;
      const patch = refresh ? sameView(displayed, page.url)
        : !!submitted && displayed.pathname === page.url.pathname;
      if (submitted) clearDrafts(submitted);
      page.url.hash = refresh && patch ? displayed.hash : url.hash;
      render(page, page.url, { fromHistory, patch, scroll: !refresh || !patch });
      renderedRevision = requestedRevision;
      displayedViewId = viewId;
    } catch {
      if (controller.signal.aborted) return;
      if (refresh) renderedRevision = requestedRevision;
      else if (fromHistory) location.reload();
      else location.assign(url);
    } finally {
      clearPending(button);
      if (navigation?.controller === controller) {
        navigation = null;
        main.removeAttribute("aria-busy");
        refreshAfterSaves();
      }
    }
  }

  async function save(job) {
    const headers = { "X-Requested-With": "XMLHttpRequest", "X-Journal-Form": "1" };
    if (job.planId) headers["X-Plan-Id"] = job.planId;
    const response = await fetch(job.url, { method: "POST", body: job.body, headers, cache: "no-store" });
    if (response.status >= 400 && response.status < 500) {
      const errorPage = new DOMParser().parseFromString(await response.text(), "text/html");
      feedback.set(errorPage.body.textContent.trim() || "Không thể lưu thay đổi này.", true);
      return;
    }

    let page;
    let destination;
    let messages;
    const redirected = response.ok && response.headers.get("Content-Type")?.includes("application/json");
    if (redirected) {
      const result = await response.json();
      destination = localUrl(result.destination, response.url);
      messages = result.messages;
    } else {
      page = await readPage(response);
      destination = page.url;
      messages = Array.from(page.content.querySelectorAll(".notice[role='status']"), item =>
        [item.classList.contains("error") ? "error" : "success", item.textContent.trim()]);
    }
    revision += 1;
    for (const [category, message] of messages) {
      feedback.set(message, category === "error" || feedback.get(message) === true);
    }
    const accepted = messages.some(([category]) => category === "success")
      || !messages.some(([category]) => category === "error");
    if (accepted) clearDrafts(job.drafts);
    if (job.viewId !== viewId || navigation) return;

    if (job.coursePath === destination.pathname) {
      // The catalog redirect for a course action also serves edits initiated from a plan.
      destination.pathname = job.origin.pathname;
      destination.search = job.origin.search;
    }
    const patch = displayed.pathname === destination.pathname;
    if (redirected && patch && !accepted) destination = new URL(displayed);
    if (saves.length > 1 && (redirected || !patch)) return;
    if (redirected) {
      try {
        page = await readPage(await fetch(destination, { cache: "no-store" }));
      } catch {
        // The write succeeded. A refresh can still update the displayed data.
        return;
      }
      if (job.viewId !== viewId || navigation || saves.length > 1) return;
      destination.pathname = page.url.pathname;
      destination.search = page.url.search;
    }
    const patchPage = displayed.pathname === destination.pathname;
    if (patchPage) {
      destination.hash = displayed.hash;
      for (const notice of page.content.querySelectorAll(".notice[role='status']")) notice.remove();
    }
    render(page, destination, { patch: patchPage, preview: !redirected && !response.redirected });
    renderedRevision = revision;
    if (!patchPage) displayedViewId = ++viewId;
  }

  async function processSaves() {
    // Some writes recalculate the same schedule, so send them in submission order.
    while (saves.length) {
      const job = saves[0];
      try {
        await save(job);
      } catch {
        feedback.set("Không nhận được kết quả. Hãy kiểm tra dữ liệu trước khi thử lại.", true);
      }
      saves.shift();
      clearPending(job.button);
      if (!saves.some(item => item.form === job.form)) job.form.removeAttribute("aria-busy");
      showSaveStatus();
    }
    refreshAfterSaves();
  }

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    if (!eligible(link, url, link.target)) return;
    if (sameView(url, new URL(location.href)) && url.hash && !navigation) return;
    event.preventDefault();
    navigate(url);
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

    const data = button ? new FormData(form, button) : new FormData(form);
    const fields = new URLSearchParams();
    for (const [name, value] of data) fields.append(name, typeof value === "string" ? value : value.name);
    const submitted = new Map();
    for (const field of form.elements) {
      if (drafts.has(field)) submitted.set(field, drafts.get(field));
    }
    if (method === "GET") {
      url.search = fields.toString();
      navigate(url, { submitted, button });
      return;
    }
    const enctype = button?.getAttribute("formenctype") || form.enctype;
    const entries = Array.from(data, ([name, value]) => {
      if (typeof value === "string") return [name, value];
      return [name, value.name, value.size, value.name && value.lastModified];
    });
    const signature = JSON.stringify([enctype, entries]);
    const previous = saves.findLast(job => job.form === form);
    if (previous?.url.href === url.href && previous.signature === signature &&
        Array.from(submitted).every(([field, draft]) => previous.drafts.get(field) === draft)) return;
    const course = main.querySelector("#course-detail");
    if (navigation?.refresh) {
      navigation.controller.abort();
      navigation = null;
    }
    if (!saves.length) feedback.clear();
    saves.push({
      url, form, button, signature, body: enctype === "multipart/form-data" ? data : fields,
      drafts: submitted,
      origin: displayed, viewId: displayedViewId, planId: course?.dataset.planId,
      coursePath: course?.dataset.courseUrl && new URL(course.dataset.courseUrl, displayed).pathname,
    });
    markPending(button);
    form.setAttribute("aria-busy", "true");
    showSaveStatus();
    if (saves.length === 1) processSaves();
  });

  function markDraft(event) {
    if (event.target.matches(controlSelector)) drafts.set(event.target, Symbol());
  }

  document.addEventListener("input", markDraft);
  document.addEventListener("change", (event) => {
    markDraft(event);
    if (event.target.matches("#course-detail [data-autosubmit]")) {
      const form = event.target.form;
      form.requestSubmit(form.querySelector("button[type=submit]") || undefined);
    }
  });

  window.addEventListener("hashchange", () => {
    const url = new URL(location.href);
    if (sameView(url, displayed)) displayed = url;
  });
  window.addEventListener("popstate", () => {
    const url = new URL(location.href);
    if (!sameView(url, displayed) || navigation) navigate(url, { fromHistory: true });
    else {
      displayed = url;
      if (url.hash) document.getElementById(decodeHash(url.hash))?.scrollIntoView();
      else window.scrollTo(0, scrollPositions.get(url.href) ?? 0);
    }
  });
})();
