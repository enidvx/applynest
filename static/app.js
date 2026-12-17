
(() => {
  "use strict";

  const API = "/jobboard/api";
  const GUEST_KEY = "applynest_guest_jobs_v1";
  const STATUSES = ["Wishlist", "Applied", "Interview", "Offer", "Rejected"];

  let user = null;
  let csrfToken = "";
  let jobs = [];
  let authMode = "login";

  const $ = (id) => document.getElementById(id);
  const guestMode = () => !user;

  function toast(message) {
    const el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 2400);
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
        <article class="job-card">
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

  function openJobDialog(job = null) {
    $("job-form").reset();
    $("job-error").textContent = "";
    $("job-id").value = job?.id ?? "";
    $("job-dialog-title").textContent = job ? "Edit application" : "Add application";

    if (job) {
      $("job-title").value = job.title || "";
      $("job-company").value = job.company || "";
      $("job-status").value = job.status || "Wishlist";
      $("job-location").value = job.location || "";
      $("job-url").value = job.url || "";
      $("job-date").value = job.applied_date || "";
      $("job-notes").value = job.notes || "";
    }
    $("job-dialog").showModal();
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
        if (id) {
          jobs = jobs.map(job => String(job.id) === id ? { ...job, ...payload } : job);
        } else {
          if (jobs.length >= 10) throw new Error("Guest boards are limited to 10 applications. Create an account to add more.");
          const guestId = (window.crypto && crypto.randomUUID)
  ? crypto.randomUUID()
  : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

jobs.unshift({ ...payload, id: guestId });
        }
        saveGuestJobs();
      } else {
        if (id) {
          await api(`/jobs/${encodeURIComponent(id)}`, {
            method: "PUT", body: JSON.stringify(payload)
          });
        } else {
          await api("/jobs", { method: "POST", body: JSON.stringify(payload) });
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
        await refreshJobs();
      }
      render();
      toast("Application deleted.");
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
    link.click();
    URL.revokeObjectURL(url);
  }

  function bindEvents() {
    $("add-button").addEventListener("click", () => openJobDialog());
    $("job-form").addEventListener("submit", saveJob);
    $("auth-form").addEventListener("submit", submitAuth);
    $("search").addEventListener("input", render);
    $("status-filter").addEventListener("change", render);
    $("export-button").addEventListener("click", exportCsv);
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

      if (editButton) {
        const job = jobs.find(item => String(item.id) === editButton.dataset.edit);
        if (job) openJobDialog(job);
      }
      if (deleteButton) deleteJob(deleteButton.dataset.delete);
    });
  }

  async function init() {
    bindEvents();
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
