
(() => {
  "use strict";

  const API = "/jobboard/api";
  const GUEST_KEY = "applynest_guest_jobs_v1";
  const THEME_KEY = "applynest_theme_v1";
  const FILE_DB = "applynest-files-v1";
  const FILE_STORE = "attachments";
  const STATUSES = ["Wishlist", "Applied", "Interview", "Offer", "Rejected"];

  let user = null;
  let csrfToken = "";
  let jobs = [];
  let authMode = "login";
  let fileDb = null;
  let currentFiles = { resume: null, coverLetter: null };

  const $ = (id) => document.getElementById(id);
  const guestMode = () => !user;

  function toast(message) {
    const el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 2400);
  }

  function setTheme(theme) {
    const light = theme === "light";
    document.documentElement.dataset.theme = light ? "light" : "dark";
    $("theme-toggle").textContent = light ? "Dark mode" : "Light mode";
    $("theme-toggle").setAttribute("aria-label", light ? "Switch to dark mode" : "Switch to light mode");
    $("theme-toggle").title = light ? "Switch to dark mode" : "Switch to light mode";
    $("theme-toggle").setAttribute("aria-pressed", String(light));
    try {
      localStorage.setItem(THEME_KEY, light ? "light" : "dark");
    } catch (error) {
      console.warn("Could not save theme preference", error);
      toast("Theme changed, but the preference could not be saved.");
    }
  }

  function loadTheme() {
    let theme = "dark";
    try {
      if (localStorage.getItem(THEME_KEY) === "light") theme = "light";
    } catch (error) {
      console.warn("Could not load theme preference", error);
    }
    setTheme(theme);
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body) headers["Content-Type"] = "application/json";
    if (options.method && options.method !== "GET") {
      headers["X-CSRF-Token"] = csrfToken;
    }

    const response = await fetch(API + path, {
      credentials: "same-origin",
      ...options,
      headers
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }

  function loadGuestJobs() {
    try {
      const parsed = JSON.parse(localStorage.getItem(GUEST_KEY) || "[]");
      return Array.isArray(parsed) ? parsed.slice(0, 10) : [];
    } catch {
      return [];
    }
  }

  function saveGuestJobs() {
    localStorage.setItem(GUEST_KEY, JSON.stringify(jobs.slice(0, 10)));
  }

  function openFileDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(FILE_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(FILE_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function fileOperation(mode, key, value) {
    return new Promise((resolve, reject) => {
      const transaction = fileDb.transaction(FILE_STORE, mode);
      const store = transaction.objectStore(FILE_STORE);
      const request = mode === "readonly"
        ? store.get(key)
        : value === null ? store.delete(key) : store.put(value, key);
      let result;

      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  function attachmentKey(jobId, kind) {
    const owner = user ? `user-${user.id}` : "guest";
    return `${owner}-job-${jobId}-${kind}`;
  }

  function updateAttachmentNames() {
    const names = [];
    for (const [kind, inputId] of [
      ["resume", "job-resume"],
      ["coverLetter", "job-cover-letter"]
    ]) {
      const file = $(inputId).files[0] || currentFiles[kind];
      if (file) names.push(`${kind === "resume" ? "CV" : "Cover letter"}: ${file.name}`);
    }
    $("attachment-names").textContent = names.join(" · ") || "No files attached.";
  }

  async function saveAttachments(jobId) {
    for (const [kind, inputId] of [
      ["resume", "job-resume"],
      ["coverLetter", "job-cover-letter"]
    ]) {
      const file = $(inputId).files[0];
      if (file) {
        await fileOperation("readwrite", attachmentKey(jobId, kind), file);
        currentFiles[kind] = file;
      }
    }
  }

  async function loadAttachments(jobId) {
    const files = {
      resume: await fileOperation("readonly", attachmentKey(jobId, "resume")),
      coverLetter: await fileOperation("readonly", attachmentKey(jobId, "coverLetter"))
    };
    if (String($("job-id").value) !== String(jobId)) return;
    currentFiles = files;
    updateAttachmentNames();
  }

  async function refreshJobs() {
    if (guestMode()) {
      jobs = loadGuestJobs();
    } else {
      const result = await api("/jobs");
      jobs = result.jobs;
    }
    render();
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;",
      '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function render() {
    const search = $("search").value.trim().toLowerCase();
    const filter = $("status-filter").value;
    const visible = jobs.filter(job => {
      const matchesSearch = `${job.title} ${job.company} ${job.location}`.toLowerCase().includes(search);
      return matchesSearch && (!filter || job.status === filter);
    });

    for (const status of STATUSES) {
      const list = $("list-" + status);
      const group = visible.filter(job => job.status === status);
      $("count-" + status).textContent = group.length;

      list.innerHTML = group.length ? group.map(job => `
        <article class="job-card" data-job-card="${job.id}" draggable="true">
          <h3>${escapeHtml(job.title)}</h3>
          <div class="company">${escapeHtml(job.company)}</div>
          <div class="details">
            ${job.location ? `${escapeHtml(job.location)}<br>` : ""}
            ${job.applied_date ? `Date: ${escapeHtml(job.applied_date)}<br>` : ""}
            ${job.url ? `<a href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer">Job posting ↗</a>` : ""}
          </div>
          <div class="card-actions">
            <button data-edit="${job.id}">Edit</button>
            <button class="delete" data-delete="${job.id}">Delete</button>
          </div>
        </article>
      `).join("") : `<div class="empty">No applications</div>`;
    }

    $("stat-total").textContent = jobs.length;
    $("stat-applied").textContent = jobs.filter(j => j.status === "Applied").length;
    $("stat-interview").textContent = jobs.filter(j => j.status === "Interview").length;
    $("stat-offer").textContent = jobs.filter(j => j.status === "Offer").length;

    $("account-label").textContent = user ? `Signed in as ${user.username}` : "Guest mode";
    $("auth-button").textContent = user ? "Sign out" : "Sign in";
    $("guest-notice").hidden = !guestMode();
    $("add-button").disabled = guestMode() && jobs.length >= 10;
    $("add-button").title = $("add-button").disabled ? "Guest limit reached. Create an account to add more." : "";
  }

  async function openJobDialog(job = null) {
    $("job-form").reset();
    $("job-error").textContent = "";
    $("job-id").value = job?.id ?? "";
    $("job-dialog-title").textContent = job ? "Edit application" : "Add application";
    $("delete-job-button").hidden = !job;
    currentFiles = { resume: null, coverLetter: null };

    if (job) {
      $("job-title").value = job.title || "";
      $("job-company").value = job.company || "";
      $("job-status").value = job.status || "Wishlist";
      $("job-location").value = job.location || "";
      $("job-url").value = job.url || "";
      $("job-date").value = job.applied_date || "";
      $("job-notes").value = job.notes || "";
    }
    updateAttachmentNames();
    $("job-dialog").showModal();
    if (job && fileDb) {
      try {
        await loadAttachments(job.id);
      } catch (error) {
        console.error(error);
        $("attachment-names").textContent = "Could not load attached files.";
      }
    }
  }

  async function saveJob(event) {
    event.preventDefault();
    const id = $("job-id").value;
    const payload = {
      title: $("job-title").value.trim(),
      company: $("job-company").value.trim(),
      status: $("job-status").value,
      location: $("job-location").value.trim(),
      url: $("job-url").value.trim(),
      applied_date: $("job-date").value,
      notes: $("job-notes").value.trim()
    };

    try {
      if (guestMode()) {
        let jobId = id;
        if (id) {
          jobs = jobs.map(job => String(job.id) === id ? { ...job, ...payload } : job);
        } else {
          if (jobs.length >= 10) throw new Error("Guest boards are limited to 10 applications. Create an account to add more.");
          jobId = (window.crypto && crypto.randomUUID)
  ? crypto.randomUUID()
  : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

          $("job-id").value = jobId;
          jobs.unshift({ ...payload, id: jobId });
        }
        saveGuestJobs();
        await saveAttachments(jobId);
      } else {
        if (id) {
          await api(`/jobs/${encodeURIComponent(id)}`, {
            method: "PUT", body: JSON.stringify(payload)
          });
          await saveAttachments(id);
        } else {
          const result = await api("/jobs", { method: "POST", body: JSON.stringify(payload) });
          $("job-id").value = result.job.id;
          await saveAttachments(result.job.id);
        }
        await refreshJobs();
      }

      $("job-dialog").close();
      render();
      toast("Application saved.");
    } catch (error) {
      $("job-error").textContent = error.message;
    }
  }

  async function deleteJob(id) {
    if (!confirm("Delete this application?")) return;
    try {
      if (guestMode()) {
        jobs = jobs.filter(job => String(job.id) !== String(id));
        saveGuestJobs();
      } else {
        await api(`/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
        jobs = jobs.filter(job => String(job.id) !== String(id));
      }
      let cleanupFailed = false;
      if (fileDb) {
        try {
          await Promise.all(["resume", "coverLetter"].map(kind =>
            fileOperation("readwrite", attachmentKey(id, kind), null)
          ));
        } catch (error) {
          console.error(error);
          cleanupFailed = true;
        }
      }
      if (String($("job-id").value) === String(id)) $("job-dialog").close();
      render();
      toast(cleanupFailed
        ? "Application deleted, but local attachment cleanup failed."
        : "Application deleted.");
    } catch (error) {
      toast(error.message);
    }
  }

  function openAuth(mode = "login") {
    authMode = mode;
    $("auth-error").textContent = "";
    $("auth-title").textContent = mode === "login" ? "Sign in" : "Create account";
    $("auth-submit").textContent = mode === "login" ? "Sign in" : "Create account";
    $("login-tab").classList.toggle("active", mode === "login");
    $("register-tab").classList.toggle("active", mode === "register");
    $("password-hint").textContent = mode === "login"
      ? "Enter your account password."
      : "Use at least 12 characters.";
    $("auth-password").autocomplete = mode === "login" ? "current-password" : "new-password";
    $("auth-dialog").showModal();
  }

  async function submitAuth(event) {
    event.preventDefault();
    const username = $("auth-username").value.trim();
    const password = $("auth-password").value;
    const endpoint = authMode === "login" ? "/login" : "/register";

    try {
      const result = await api(endpoint, {
        method: "POST",
        body: JSON.stringify({ username, password })
      });
      user = result.user;
      csrfToken = result.csrf_token;
      $("auth-dialog").close();
      await refreshJobs();
      render();
      toast(authMode === "login" ? "Signed in." : "Account created.");
    } catch (error) {
      $("auth-error").textContent = error.message;
    }
  }

  async function logout() {
    try {
      await api("/logout", { method: "POST", body: JSON.stringify({}) });
      user = null;
      currentFiles = { resume: null, coverLetter: null };
      const session = await api("/session");
      csrfToken = session.csrf_token;
      jobs = loadGuestJobs();
      render();
      toast("Signed out. Guest board restored.");
    } catch (error) {
      toast(error.message);
    }
  }

  function exportCsv() {
    const columns = ["title", "company", "status", "location", "url", "applied_date", "notes"];
    const quote = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = [
      columns.join(","),
      ...jobs.map(job => columns.map(key => quote(job[key])).join(","))
    ].join("\r\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "applynest-applications.csv";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;

    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else if (char === '"') {
          quoted = false;
        } else {
          field += char;
        }
      } else if (char === '"') {
        if (field.length) throw new Error("Invalid CSV: unexpected quote in a field.");
        quoted = true;
      } else if (char === ",") {
        row.push(field);
        field = "";
      } else if (char === "\n" || char === "\r") {
        if (char === "\r" && text[i + 1] === "\n") i += 1;
        row.push(field);
        if (row.some(value => value.trim())) rows.push(row);
        row = [];
        field = "";
      } else {
        field += char;
      }
    }

    if (quoted) throw new Error("Invalid CSV: a quoted field is not closed.");
    row.push(field);
    if (row.some(value => value.trim())) rows.push(row);
    return rows;
  }

  function parseImportCsv(text) {
    const rows = parseCsv(text.replace(/^\uFEFF/, ""));
    if (rows.length < 2) throw new Error("The CSV has no application rows.");

    const columns = ["title", "company", "status", "location", "url", "applied_date", "notes"];
    const headers = rows[0].map(value => value.trim().toLowerCase());
    const duplicates = headers.filter((header, index) => headers.indexOf(header) !== index);
    if (duplicates.length) throw new Error("The CSV contains duplicate column names.");
    const missing = columns.filter(column => !headers.includes(column));
    if (missing.length) throw new Error(`The CSV is missing columns: ${missing.join(", ")}.`);

    return rows.slice(1).map((cells, index) => {
      if (cells.slice(columns.length).some(value => value.trim())) {
        throw new Error(`CSV row ${index + 2} has unexpected extra values.`);
      }

      const job = Object.fromEntries(columns.map(column => {
        const cell = cells[headers.indexOf(column)] || "";
        return [column, cell.trim()];
      }));

      if (!job.title || !job.company) {
        throw new Error(`CSV row ${index + 2} must include a title and company.`);
      }
      if (!STATUSES.includes(job.status)) {
        throw new Error(`CSV row ${index + 2} has an invalid status: ${job.status || "(empty)"}.`);
      }
      if (job.title.length > 200 || job.company.length > 200 || job.notes.length > 10000) {
        throw new Error(`CSV row ${index + 2} has a field that is too long.`);
      }
      if (job.url && !/^https?:\/\//i.test(job.url)) {
        throw new Error(`CSV row ${index + 2} has a URL that must start with http:// or https://.`);
      }
      return job;
    });
  }

  async function importCsv(file) {
    try {
      const importedJobs = parseImportCsv(await file.text());
      if (guestMode() && jobs.length + importedJobs.length > 10) {
        throw new Error(`This import would exceed the 10-application guest limit. There is room for ${10 - jobs.length}.`);
      }
      if (!confirm(`Import ${importedJobs.length} applications? Existing applications will be kept.`)) return;

      if (guestMode()) {
        jobs.push(...importedJobs.map(job => ({
          ...job,
          id: window.crypto?.randomUUID
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`
        })));
        saveGuestJobs();
        render();
        toast(`Imported ${importedJobs.length} applications.`);
        return;
      }

      const created = [];
      try {
        for (const job of importedJobs) {
          const result = await api("/jobs", {
            method: "POST",
            body: JSON.stringify(job)
          });
          created.push(result.job);
        }
        jobs = [...created.reverse(), ...jobs];
        render();
        toast(`Imported ${created.length} applications.`);
      } catch (error) {
        if (created.length) {
          try {
            await refreshJobs();
          } catch (refreshError) {
            console.error(refreshError);
            jobs = [...created.reverse(), ...jobs];
            render();
            toast(`Imported ${created.length} of ${importedJobs.length}; refreshing the board also failed.`);
            return;
          }
          toast(`Imported ${created.length} of ${importedJobs.length}. ${error.message}`);
          return;
        }
        throw error;
      }
    } catch (error) {
      toast(error.message);
    }
  }

  function bindEvents() {
    $("theme-toggle").addEventListener("click", () => {
      setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
    });
    $("add-button").addEventListener("click", () => openJobDialog());
    $("job-form").addEventListener("submit", saveJob);
    $("delete-job-button").addEventListener("click", () => {
      if ($("job-id").value) deleteJob($("job-id").value);
    });
    $("job-resume").addEventListener("change", updateAttachmentNames);
    $("job-cover-letter").addEventListener("change", updateAttachmentNames);
    $("auth-form").addEventListener("submit", submitAuth);
    $("search").addEventListener("input", render);
    $("status-filter").addEventListener("change", render);
    $("export-button").addEventListener("click", exportCsv);
    $("import-button").addEventListener("click", () => $("import-file").click());
    $("import-file").addEventListener("change", async event => {
      const file = event.target.files[0];
      if (file) await importCsv(file);
      event.target.value = "";
    });
    $("notice-signup").addEventListener("click", () => openAuth("register"));
    $("login-tab").addEventListener("click", () => openAuth("login"));
    $("register-tab").addEventListener("click", () => openAuth("register"));

    $("auth-button").addEventListener("click", () => {
      if (user) logout();
      else openAuth("login");
    });

    document.querySelectorAll("[data-close]").forEach(button => {
      button.addEventListener("click", () => $(button.dataset.close).close());
    });

    document.addEventListener("click", event => {
      const editButton = event.target.closest("[data-edit]");
      const deleteButton = event.target.closest("[data-delete]");
      const card = event.target.closest("[data-job-card]");

      if (editButton) {
        const job = jobs.find(item => String(item.id) === editButton.dataset.edit);
        if (job) openJobDialog(job);
      }
      if (deleteButton) deleteJob(deleteButton.dataset.delete);
      if (card && !editButton && !deleteButton && !event.target.closest("a")) {
        const job = jobs.find(item => String(item.id) === card.dataset.jobCard);
        if (job) openJobDialog(job);
      }
    });

    $("board").addEventListener("dragstart", event => {
      const card = event.target.closest("[data-job-card]");
      if (!card) return;
      event.dataTransfer.setData("text/plain", card.dataset.jobCard);
      event.dataTransfer.effectAllowed = "move";
      card.classList.add("dragging");
    });
    $("board").addEventListener("dragend", event => {
      event.target.closest("[data-job-card]")?.classList.remove("dragging");
      document.querySelectorAll(".column.drag-over").forEach(column =>
        column.classList.remove("drag-over")
      );
    });
    $("board").addEventListener("dragover", event => {
      const column = event.target.closest(".column");
      if (!column) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      column.classList.add("drag-over");
    });
    $("board").addEventListener("dragleave", event => {
      const column = event.target.closest(".column");
      if (column && !column.contains(event.relatedTarget)) column.classList.remove("drag-over");
    });
    $("board").addEventListener("drop", async event => {
      const column = event.target.closest(".column");
      if (!column) return;
      event.preventDefault();
      column.classList.remove("drag-over");
      const id = event.dataTransfer.getData("text/plain");
      const status = column.dataset.status;
      const job = jobs.find(item => String(item.id) === id);
      if (!job || !STATUSES.includes(status) || job.status === status) return;

      const oldStatus = job.status;
      job.status = status;
      render();
      try {
        if (guestMode()) {
          saveGuestJobs();
        } else {
          const payload = {
            title: job.title,
            company: job.company,
            status,
            location: job.location,
            url: job.url,
            applied_date: job.applied_date,
            notes: job.notes
          };
          await api(`/jobs/${encodeURIComponent(id)}`, {
            method: "PUT", body: JSON.stringify(payload)
          });
        }
        toast(`Moved to ${status}.`);
      } catch (error) {
        job.status = oldStatus;
        render();
        toast(error.message);
      }
    });
  }

  async function init() {
    bindEvents();
    loadTheme();
    try {
      fileDb = await openFileDb();
    } catch (error) {
      console.error(error);
      $("job-resume").disabled = true;
      $("job-cover-letter").disabled = true;
      $("attachment-names").textContent = "Local file storage is unavailable in this browser.";
    }
    try {
      const session = await api("/session");
      user = session.user;
      csrfToken = session.csrf_token;
      await refreshJobs();
    } catch (error) {
      console.error(error);
      toast("Could not connect to ApplyNest.");
      jobs = loadGuestJobs();
      render();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
