import { enableHighlighter, loadHighlights, readHighlights, storeHighlights } from "./highlights.mjs";
import { lessonImageName, lessons, pointsPerLesson } from "./lessons.mjs";
import { backupFor, completionPrefix, mergeProgress, profileStorageKey, readBackup, readProfile, readResponses, readStoredProgress, responseIds, responseLimit, responsePrefix, storageKey, totalPoints, writeStoredProgress } from "./progress.mjs";

import { entryPrefix, localMinute, pointsBook, readEntries } from "./points-book.mjs";

import { extensions, phases, responseFields, units } from "./unterricht.mjs";
import { scenarioPanel } from "./scenarios.mjs";

const find = id => document.getElementById(id);
const cards = find("cards");
const openOnly = find("open-only");
const continueLink = find("continue");
const lessonPage = find("lesson");
const lessonHref = id => "./einheit.html?nr=" + id;
const lessonById = new Map(lessons.map(lesson => [lesson.id, lesson]));
const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" });
const filters = [["Alle Themen", 0], ["LF 6 · Produktion", 6], ["LF 7 · Logistik", 7], ["LF 8 · Kosten", 8], ["LF 9 · Marketing", 9]];
const route = new URLSearchParams(location.search);
const requestedField = Number(route.get("lf"));
let activeField = filters.some(([, field]) => field === requestedField) ? requestedField : 0;
const book = pointsBook(() => localStorage);

let completed = [];
let profile = readProfile();
let pendingProfile = false;
let pendingProgress = false;
const pendingResponses = new Map();

function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = true;
}

function updateLeaveWarning() {
  if (pendingProfile || pendingProgress || book.pending.size || pendingResponses.size) {
    window.addEventListener("beforeunload", warnBeforeLeaving);
  } else {
    window.removeEventListener("beforeunload", warnBeforeLeaving);
  }
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

const learningNav = find("learning-nav");
if (learningNav) {
  const summary = learningNav.querySelector("summary");
  const header = learningNav.closest(".top");
  const panel = learningNav.querySelector(".learning-nav-panel");
  const currentLesson = lessonPage ? Number(route.get("nr")) : null;
  const items = lessons.map(lesson => {
    const item = element("li");
    const number = String(lesson.id).padStart(2, "0");
    const link = element("a");
    link.href = lessonHref(lesson.id);
    link.append(element("span", number, "learning-nav-number"), element("span", lesson.title));
    if (lesson.id === currentLesson) link.setAttribute("aria-current", "page");
    item.append(link);
    return item;
  });
  find("learning-nav-units").append(...items);

  function updateNavigationLayout() {
    document.documentElement.style.setProperty("--header-block-size", header.getBoundingClientRect().height + "px");
    if (!learningNav.open) return;
    const { left, bottom } = learningNav.getBoundingClientRect();
    const rightmost = document.documentElement.clientWidth - panel.offsetWidth - 10;
    learningNav.style.setProperty("--learning-menu-offset", Math.max(10, Math.min(left, rightmost)) - left + "px");
    learningNav.style.setProperty("--learning-menu-anchor", bottom + "px");
  }
  updateNavigationLayout();
  new ResizeObserver(updateNavigationLayout).observe(header);
  learningNav.addEventListener("toggle", updateNavigationLayout);
  learningNav.addEventListener("pointerenter", event => {
    if (event.pointerType !== "mouse") return;
    learningNav.open = true;
    updateNavigationLayout();
  });
  learningNav.addEventListener("pointerleave", event => {
    if (event.pointerType === "mouse" && !panel.contains(document.activeElement)) learningNav.open = false;
  });

  const initialSection = location.hash;
  if (lessonPage && ["#lesson-files", "#lesson-plan", "#lesson-responses", "#quiz"].includes(initialSection)) {
    window.addEventListener("load", () => requestAnimationFrame(() => {
      if (location.hash !== initialSection || lessonPage.hidden) return;
      const section = find(initialSection.slice(1));
      if (section.hidden) return;
      updateNavigationLayout();
      section.scrollIntoView();
    }), { once: true });
  }

  document.addEventListener("pointerdown", event => {
    if (learningNav.open && !learningNav.contains(event.target)) learningNav.open = false;
  });
  learningNav.addEventListener("focusout", event => {
    if (event.relatedTarget && !learningNav.contains(event.relatedTarget)) learningNav.open = false;
  });
  document.addEventListener("keydown", event => {
    if (!learningNav.open || event.key !== "Escape") return;
    event.preventDefault();
    learningNav.open = false;
    if (learningNav.contains(document.activeElement)) summary.focus();
  });
}

function syncProgress() {
  book.sync();
  const stored = readStoredProgress(localStorage);
  completed = mergeProgress(completed, stored.completed);
  if (stored.damaged) find("backup-status").textContent = "Ein Teil des gespeicherten Lernstands konnte nicht gelesen werden.";
}

try {
  syncProgress();
} catch {
  find("backup-status").textContent = "Der gespeicherte Lernstand konnte nicht geladen werden. Du kannst eine Sicherung laden.";
}

function saveProgress(entries) {
  completed = mergeProgress(completed, entries);
  try {
    syncProgress();
    writeStoredProgress(localStorage, completed);
    pendingProgress = false;
  } catch {
    pendingProgress = true;
  }
  updateLeaveWarning();
  return !pendingProgress;
}

window.addEventListener("storage", event => {
  if (!event.newValue || (event.key !== storageKey && !event.key?.startsWith(completionPrefix) && !event.key?.startsWith(entryPrefix))) return;
  try {
    syncProgress();
    refresh();
  } catch {
    find("backup-status").textContent = "Eine Änderung aus einem anderen Tab konnte nicht geladen werden.";
  }
});

function isComplete(id) {
  return completed.some(entry => entry.id === id);
}

function fieldLabel(lesson) {
  return "LF " + lesson.fields.join(" / ");
}

function downloadLinks(lesson) {
  const links = element("div", "", "downloads");
  for (const file of lesson.files) {
    const link = element("a", file.label, "download");
    link.href = "./downloads/" + encodeURIComponent(file.name);
    link.download = file.name;
    link.setAttribute("aria-label", file.label + " herunterladen · " + lesson.title);
    links.append(link);
  }
  return links;
}

function searchKey(text) {
  return text.toLocaleLowerCase("de-DE").normalize("NFD").replace(/\p{M}/gu, "");
}

function drawCards() {
  if (!cards) return;
  const terms = searchKey(find("search").value).split(/\s+/).filter(Boolean);
  const candidates = lessons.filter(lesson => {
    const text = searchKey([lesson.title, lesson.brief, fieldLabel(lesson)].join(" "));
    return (!activeField || lesson.fields.includes(activeField)) && terms.every(term => text.includes(term));
  });

  const matching = openOnly.checked ? candidates.filter(lesson => !isComplete(lesson.id)) : candidates;
  const count = matching.length + (matching.length === 1 ? " Einheit" : " Einheiten");
  const emptyMessage = candidates.length ? "Alle passenden Aufgabenchecks sind bestanden." : "Keine Einheit passt zu deiner Auswahl.";
  find("results").textContent = matching.length ? count : emptyMessage;
  const lessonCards = matching.map((lesson, index) => {
    const card = element("article", "", "card");
    const completed = isComplete(lesson.id);
    const action = completed ? "Wiederholen" : "Einheit öffnen";
    const link = element("a", "", "card-link");
    link.href = lessonHref(lesson.id);
    link.setAttribute("aria-label", action + " · " + lesson.title);
    const photo = element("img", "", "card-photo");
    photo.alt = "";
    photo.width = 960;
    photo.height = 640;
    photo.loading = index < 3 ? "eager" : "lazy";
    photo.decoding = "async";
    photo.src = "./kapitelbilder/" + lessonImageName(lesson.id);
    link.append(
      photo,
      element("p", "Einheit " + lesson.id + " · " + fieldLabel(lesson) + (completed ? " · Bestanden" : ""), "eyebrow"),
      element("h3", lesson.title),
      element("p", lesson.brief),
      element("span", action, "button")
    );
    card.append(link);
    return card;
  });
  cards.replaceChildren(...lessonCards);
}

function activePointEntries() {
  return [...book.entries.values()].filter(row => !row.deleted);
}

function refreshProfileButton(manual = activePointEntries()) {
  const points = totalPoints(completed) + manual.reduce((sum, row) => sum + row.points, 0);
  const button = find("top-points");
  const parts = [profile.studentCode, profile.className].filter(Boolean);
  const label = [...parts, points + " EP"].join(" · ");
  button.title = label;
  button.setAttribute("aria-label", "Lernprofil öffnen · " + label);
  button.replaceChildren();
  if (parts.length) {
    const identity = element("span", "", "profile-badge-identity");
    for (const part of parts) identity.append(element("span", part));
    button.append(identity);
  }
  button.append(element("span", points + " EP"));
  return points;
}

function refresh(redrawLedger = true) {
  const manual = activePointEntries();
  const points = refreshProfileButton(manual);
  find("profile-progress").max = lessons.length;
  find("profile-progress").value = completed.length;
  find("balance").textContent = points + " EP · " + completed.length + " von " + lessons.length + " Aufgabenchecks bestanden";
  if (continueLink) {
    const next = lessons.find(lesson => !isComplete(lesson.id));
    const shouldResume = completed.length > 0 && next;
    find("done").textContent = completed.length;
    find("count").textContent = " / " + lessons.length;
    find("progress").max = lessons.length;
    find("progress").value = completed.length;
    continueLink.href = shouldResume ? lessonHref(next.id) : "./lernpfad.html";
    continueLink.textContent = completed.length === 0 ? "Lernpfad starten ↗" : next ? "Weiterlernen ↗" : "Themen wiederholen ↗";
  }

  if (redrawLedger) drawLedger(manual);
  drawCards();
}

function drawLessonPlan(unit, extras) {
  const plan = find("lesson-plan");
  const schedule = element("ul", "", "lesson-schedule");
  for (const [minutes, phase] of phases) schedule.append(element("li", minutes + " Min. · " + phase));

  const steps = element("ol", "", "lesson-steps");
  for (const step of unit.steps) steps.append(element("li", step));

  const hint = element("details", "", "lesson-hint");
  hint.append(element("summary", "Tipp anzeigen"), element("p", unit.hint));
  const sourceData = element("p", unit.data, "lesson-data");
  plan.replaceChildren(
    element("h2", "Arbeitsauftrag"),
    element("p", unit.goal),
    element("h3", "Ablauf · 45 Minuten"),
    schedule,
    element("h3", "Ausgangsdaten"),
    sourceData,
    element("h3", "Arbeitsschritte"),
    steps,
    element("p", "Ergebnis: " + unit.result),
    hint
  );
  if (unit.caseFile) {
    const { title, handoffs, delay } = unit.caseFile;
    const list = element("ol", "", "case-handoffs");
    for (const [handoff, note] of handoffs) {
      const row = element("li");
      row.append(element("strong", handoff), element("p", note));
      list.append(row);
    }
    const incident = element("details", "", "lesson-hint");
    incident.append(element("summary", "Störungsmeldung öffnen"), element("p", delay));
    const dossier = element("section", "", "erp-case");
    dossier.append(element("h3", title), list, incident);
    sourceData.after(dossier);
  }
  if (unit.criteria) {
    const checklist = element("ul", "", "lesson-steps");
    for (const [label, description] of unit.criteria) {
      const item = element("li");
      item.append(element("strong", label + ". "), description);
      checklist.append(item);
    }
    hint.before(element("h3", "Prüfe dein Ergebnis"), checklist);
  }
  for (const { minutes, title, data, steps, result } of extras) {
    const exercise = element("details", "", "lesson-hint");
    const instructions = element("ol", "", "lesson-steps");
    for (const step of steps) instructions.append(element("li", step));
    exercise.append(
      element("summary", "Zusatzaufgabe · " + minutes + " Min. · " + title),
      element("p", data, "lesson-data"),
      instructions,
      element("p", "Ergebnis: " + result)
    );
    plan.append(exercise);
  }
}

const visibleResponses = new Map();

function responseValue(id) {
  if (pendingResponses.has(id)) return pendingResponses.get(id);
  try {
    return localStorage.getItem(responsePrefix + id) ?? "";
  } catch {
    return "";
  }
}

function saveResponse(id, value) {
  try {
    if (value.trim()) localStorage.setItem(responsePrefix + id, value);
    else localStorage.removeItem(responsePrefix + id);
    pendingResponses.delete(id);
  } catch {
    pendingResponses.set(id, value);
  }
  updateLeaveWarning();
  return !pendingResponses.has(id);
}

function restoreResponseFields() {
  for (const [id, input] of visibleResponses) {
    if (input !== document.activeElement) input.value = responseValue(id);
  }
}

window.addEventListener("storage", event => {
  if (event.key === null || event.key.startsWith(responsePrefix)) restoreResponseFields();
});

function drawResponses(lessonId) {
  const panel = find("lesson-responses");
  const status = element("p", "", "response-status");
  status.setAttribute("role", "status");
  panel.append(
    element("h2", "Deine Arbeitsergebnisse"),
    element("p", "Halte hier deine Ergebnisse fest. Der Browser speichert sie beim Schreiben. Über das Disketten-Icon kannst du sie zusammen mit deinem Lernstand mitnehmen.")
  );
  for (const [key, title, prompt] of responseFields[lessonId]) {
    const id = lessonId + "-" + key;
    const group = element("div", "", "response-field");
    const label = element("label", title);
    label.htmlFor = "antwort-" + id;
    const hint = element("p", prompt);
    hint.id = "antwort-hinweis-" + id;
    const answer = element("textarea");
    answer.id = label.htmlFor;
    answer.setAttribute("aria-describedby", hint.id);
    answer.maxLength = responseLimit;
    answer.rows = lessonId === 12 && key === "sql" ? 6 : 3;
    answer.value = responseValue(id);
    answer.addEventListener("input", () => {
      const saved = saveResponse(id, answer.value);
      status.textContent = saved
        ? "Änderung in diesem Browser gespeichert."
        : "Speichern im Browser fehlgeschlagen. Lade über das Disketten-Icon eine Sicherung herunter.";
    });
    answer.addEventListener("blur", restoreResponseFields);
    visibleResponses.set(id, answer);
    group.append(label, hint, answer);
    panel.append(group);
  }
  panel.append(status);
}

function showLesson(lesson) {
  document.title = lesson.title + " – IndustryLab";
  find("lesson-breadcrumb-current").textContent = "Einheit " + lesson.id + ": " + lesson.title;
  find("lesson-breadcrumb-item").hidden = false;
  find("lesson-label").textContent = "Einheit " + lesson.id + " · " + fieldLabel(lesson);
  find("lesson-title").textContent = lesson.title;
  find("lesson-brief").textContent = lesson.brief;
  const photo = find("lesson-photo");
  photo.alt = lesson.imageAlt;
  photo.src = "./kapitelbilder/" + lessonImageName(lesson.id);
  if (lesson.files.length) {
    const files = find("lesson-files");
    files.append(downloadLinks(lesson));
    files.hidden = false;
    find("lesson-files-jump").hidden = false;
  }

  const excel = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 14, 15, 17].includes(lesson.id);
  const workspace = find("lesson-workspace");
  const instruction = element("p", excel ? "Du arbeitest mit Excel und dieser Seite." : "Du arbeitest auf dieser Seite.");
  workspace.append(instruction);
  if (excel) {
    const chapter = String(lesson.id).padStart(2, "0");
    instruction.append(" Speichere pro Kapitel eine Excel-Datei in deinem persönlichen Bereich im Ordner ",
      element("strong", "Informatik"), ". Für Kapitel " + chapter + " heißt die Datei ", element("strong", chapter + ".xlsx"), ".");
    const help = element("details");
    help.append(
      element("summary", "Browser und Excel nebeneinander öffnen"),
      element("p", "Öffne Excel. Wechsle zum Browser und drücke Windows-Taste + Pfeil links. Wähle dann Excel für die rechte Bildschirmhälfte. Mit Windows-Taste + Pfeil rechts kannst du Excel auch selbst rechts andocken.")
    );
    workspace.append(help);
  }
  const unit = units[lesson.id];
  drawLessonPlan(unit, extensions[lesson.id] ?? []);
  find("scenario").replaceChildren(scenarioPanel(lesson.id, unit.data));
  drawResponses(lesson.id);

  const questions = [lesson.check, lesson.transfer];
  const groups = questions.map(({ prompt, choices }, questionIndex) => {
    const name = "answer-" + questionIndex;
    const options = element("fieldset");
    const feedback = element("p", "", "quiz-feedback");
    feedback.id = "quiz-feedback-" + questionIndex;
    options.setAttribute("aria-describedby", feedback.id);
    options.append(element("legend", (questionIndex + 1) + ". " + prompt));
    choices.forEach((choice, index) => {
      const label = element("label", "", "answer");
      const input = element("input");
      input.type = "radio";
      input.name = name;
      input.value = index;
      input.required = true;
      label.append(input, element("span", choice));
      options.append(label);
    });
    options.append(feedback);
    return { name, options, feedback };
  });

  const submit = element("button", "Antworten prüfen");
  submit.type = "submit";
  const result = element("p");
  result.setAttribute("role", "status");
  const form = find("quiz");
  form.replaceChildren(
    element("h2", "Aufgabencheck · " + pointsPerLesson + " EP"),
    element("p", "Beantworte beide Fragen richtig, um den Check zu bestehen."),
    ...groups.map(({ options }) => options),
    submit,
    result
  );
  form.onchange = event => {
    const group = groups.find(({ name }) => name === event.target.name);
    if (group) group.feedback.textContent = "";
    result.textContent = "";
  };
  form.onsubmit = event => {
    event.preventDefault();
    const answers = new FormData(form);
    if (groups.some(({ name }) => !answers.has(name))) return;

    const toReview = [];
    groups.forEach(({ name, feedback }, index) => {
      const question = questions[index];
      const correct = Number(answers.get(name)) === question.correct;
      feedback.textContent = (correct ? "Richtig. " : "Noch nicht richtig. ") + question.feedback;
      if (!correct) toReview.push(index + 1);
    });
    if (toReview.length) {
      result.textContent = toReview.length === 2
        ? "Prüfe beide Antworten und versuche es erneut."
        : "Prüfe deine Antwort auf Frage " + toReview[0] + " und versuche es erneut.";
      return;
    }

    const alreadyComplete = isComplete(lesson.id);
    const saved = saveProgress([{ id: lesson.id, at: new Date().toISOString() }]);
    const reward = alreadyComplete ? "Die EP wurden bereits gutgeschrieben." : "+" + pointsPerLesson + " EP.";
    result.textContent = "Aufgabencheck bestanden. " + reward
      + (saved ? "" : " Der Browser konnte den Lernstand nicht speichern. Lade eine Sicherung herunter.");
    for (const { options } of groups) options.disabled = true;
    submit.disabled = true;
    refresh();
  };

  const index = lessons.indexOf(lesson);
  for (const [direction, neighbor] of [["← Vorherige Einheit", lessons[index - 1]], ["Nächste Einheit →", lessons[index + 1]]]) {
    if (!neighbor) continue;
    const link = element("a", direction + " · " + neighbor.title);
    link.href = lessonHref(neighbor.id);
    find("lesson-neighbors").append(link);
  }
  lessonPage.hidden = false;
}

if (cards) {
  for (const [label, field] of filters) {
    const button = element("button", label);
    button.type = "button";
    button.setAttribute("aria-pressed", String(field === activeField));
    button.addEventListener("click", () => {
      activeField = field;
      const url = new URL(location.href);
      if (field) url.searchParams.set("lf", field);
      else url.searchParams.delete("lf");
      history.replaceState(history.state, "", url);
      for (const filter of find("filters").children) filter.setAttribute("aria-pressed", String(filter === button));
      drawCards();
    });
    find("filters").append(button);
  }
  openOnly.checked = route.get("offen") === "1";
  openOnly.closest("label").hidden = false;
  openOnly.addEventListener("change", () => {
    const url = new URL(location.href);
    if (openOnly.checked) url.searchParams.set("offen", "1");
    else url.searchParams.delete("offen");
    history.replaceState(history.state, "", url);
    drawCards();
  });
  find("search").addEventListener("input", drawCards);
}

const downloads = find("downloads");
if (downloads) {
  for (const lesson of lessons.filter(lesson => lesson.files.length)) {
    const row = element("li");
    const unit = element("a", "Einheit " + lesson.id + " · " + lesson.title, "material-unit");
    unit.href = lessonHref(lesson.id);
    row.append(unit, downloadLinks(lesson));
    downloads.append(row);
  }
}

const profileDialog = find("profile");
const profileFields = { studentCode: find("student-code"), className: find("class-name") };

profileFields.studentCode.addEventListener("blur", () => {
  profileFields.studentCode.value = readProfile({ studentCode: profileFields.studentCode.value }).studentCode;
});

function applyProfile(nextProfile) {
  for (const [key, field] of Object.entries(profileFields)) {
    if (field.value === profile[key]) field.value = nextProfile[key];
  }
  profile = nextProfile;
  refreshProfileButton();
}

function syncProfile() {
  if (pendingProfile) return;
  try {
    const stored = localStorage.getItem(profileStorageKey);
    applyProfile(readProfile(stored ? JSON.parse(stored) : undefined));
  } catch {
    find("profile-status").textContent = "Das gespeicherte Profil konnte nicht geladen werden.";
  }
}

syncProfile();
window.addEventListener("storage", event => {
  if (event.key === null || event.key === profileStorageKey) syncProfile();
});

function saveProfile(nextProfile) {
  applyProfile(nextProfile);
  try {
    localStorage.setItem(profileStorageKey, JSON.stringify(profile));
    pendingProfile = false;
  } catch {
    pendingProfile = true;
  }
  updateLeaveWarning();
  return !pendingProfile;
}

function openProfile() {
  if (profileDialog.open) return;
  syncProfile();
  for (const [key, field] of Object.entries(profileFields)) field.value = profile[key];
  drawLedger(activePointEntries());
  profileDialog.showModal();
}

find("top-points").addEventListener("click", openProfile);
find("open-progress").addEventListener("click", openProfile);
function closeProfile() {
  const valid = saveEditedRows();
  if (!valid) return;
  syncProfile();
  const next = readProfile({
    studentCode: profileFields.studentCode.value,
    className: profileFields.className.value
  });
  const changed = next.studentCode !== profile.studentCode || next.className !== profile.className;
  const saved = (!changed && !pendingProfile) || saveProfile(next);
  profileDialog.close();
  if (!saved) window.alert("Der Browser konnte dein Profil nur in diesem Tab behalten. Sichere es über das Disketten-Icon.");
}

find("close-profile").addEventListener("click", closeProfile);
profileDialog.addEventListener("cancel", event => {
  event.preventDefault();
  closeProfile();
});

function drawLedger(manual, selected = find("ledger").querySelector("input:checked")?.value) {
  const ledger = find("ledger");
  const dirtyRows = new Map([...ledger.querySelectorAll("tr[data-dirty]")].map(row => [row.dataset.id, row]));
  const bookings = completed.map(entry => ({
    when: localMinute(new Date(entry.at)), purpose: lessonById.get(entry.id).title, points: pointsPerLesson
  })).concat(manual).sort((a, b) => b.when.localeCompare(a.when));
  const rows = bookings.map(entry => {
    if (dirtyRows.has(entry.id)) return dirtyRows.get(entry.id);
    const row = element("tr");
    const selection = row.insertCell();
    const date = row.insertCell();
    const purpose = row.insertCell();
    const points = row.insertCell();
    if (!entry.id) {
      date.textContent = dateFormat.format(new Date(entry.when));
      purpose.textContent = entry.purpose + " · Aufgabencheck";
      points.textContent = "+" + entry.points;
      return row;
    }
    row.dataset.id = entry.id;
    const radio = element("input");
    radio.type = "radio";
    radio.name = "ledger-selection";
    radio.value = entry.id;
    radio.checked = entry.id === selected;
    radio.setAttribute("aria-label", "Zeile auswählen · " + entry.purpose);
    selection.append(radio);
    const fields = [
      [date, "when", "datetime-local", "Datum und Uhrzeit"],
      [purpose, "purpose", "text", "Anlass oder Aufgabe"],
      [points, "points", "number", "EP"]
    ];
    for (const [cell, key, type, label] of fields) {
      const input = element("input");
      input.type = type;
      input.dataset.field = key;
      input.value = entry[key];
      input.setAttribute("aria-label", label);
      cell.append(input);
      if (key === "purpose") {
        input.maxLength = 160;
        input.setAttribute("list", "entry-presets");
      }
      if (key === "points") {
        input.min = -10;
        input.max = 5;
        input.step = 1;
      }
    }
    return row;
  });
  if (!rows.length) {
    const row = element("tr");
    const cell = row.insertCell();
    cell.colSpan = 4;
    cell.textContent = "Noch keine Einträge.";
    rows.push(row);
  }
  ledger.replaceChildren(...rows);
  updateRemoveButton();
}

function updateRemoveButton() {
  find("entry-remove").disabled = !find("ledger").querySelector("input:checked");
}

function saveBooking(values) {
  const previous = book.entries.get(values.id);
  const updated = Math.max(Date.now(), (previous?.updated || 0) + 1);
  const saved = book.save([{ ...values, updated }]);
  updateLeaveWarning();
  find("entry-status").textContent = saved ? "" : "Nur in diesem Tab gespeichert. Bitte über die Diskette sichern.";
}

function saveEditedRow(row) {
  const fields = Object.fromEntries([...row.querySelectorAll("[data-field]")].map(input => [input.dataset.field, input.value]));
  try {
    saveBooking({ id: row.dataset.id, ...fields, points: Number(fields.points) });
    delete row.dataset.dirty;
    row.querySelector("input[type=radio]").setAttribute("aria-label", "Zeile auswählen · " + fields.purpose);
    refresh(false);
    return true;
  } catch (error) {
    find("entry-status").textContent = error.message;
    return false;
  }
}

function saveEditedRows() {
  let valid = true;
  for (const row of find("ledger").querySelectorAll("tr[data-dirty]")) valid = saveEditedRow(row) && valid;
  return valid;
}

const ledger = find("ledger");
ledger.addEventListener("focusin", event => {
  const radio = event.target.closest("tr")?.querySelector("input[type=radio]");
  if (radio) radio.checked = true;
  updateRemoveButton();
});
ledger.addEventListener("input", event => {
  if (event.target.dataset.field) event.target.closest("tr").dataset.dirty = "";
});
ledger.addEventListener("change", event => {
  const row = event.target.closest("tr");
  if (row?.hasAttribute("data-dirty")) {
    if (event.target.dataset.field === "purpose" && event.target.value.trim().toLowerCase() === "anwesenheit") {
      row.querySelector('[data-field="points"]').value = 2;
    }
    saveEditedRow(row);
  }
  updateRemoveButton();
});
find("entry-add").onclick = () => {
  if (!saveEditedRows()) return;
  const id = crypto.randomUUID();
  saveBooking({ id, when: localMinute(), purpose: "Anwesenheit", points: 2 });
  refresh(false);
  drawLedger(activePointEntries(), id);
  ledger.querySelector('[data-id="' + id + '"] [data-field="purpose"]').select();
};
find("entry-remove").onclick = () => {
  const selected = ledger.querySelector("input:checked");
  if (!selected || !confirm("Ausgewählte EP-Zeile löschen?")) return;
  selected.closest("tr").removeAttribute("data-dirty");
  saveBooking({ id: selected.value, deleted: true });
  refresh();
};

function exportBackup() {
  if (!saveEditedRows()) return;
  syncProfile();
  try {
    syncProgress();
  } catch {
    // The in-memory progress remains exportable when storage is unavailable.
  }
  const responses = Object.fromEntries(responseIds.map(id => [id, responseValue(id)]));
  const highlights = {};
  for (const { id } of lessons) {
    const list = loadHighlights(id);
    if (list.length) highlights[id] = list;
  }
  const data = JSON.stringify({ highlights, ...backupFor(completed, profile, responses), epEntries: [...book.entries.values()] }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const link = element("a");
  link.href = url;
  link.download = "IndustryLab-Lernstand.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function chooseBackup() {
  if (typeof window.showOpenFilePicker !== "function") {
    find("backup-file").click();
    return;
  }
  let file;
  try {
    const [handle] = await window.showOpenFilePicker({
      startIn: "downloads",
      types: [{ description: "IndustryLab-Sicherung", accept: { "application/json": [".json"] } }],
      multiple: false
    });
    file = await handle.getFile();
  } catch (error) {
    if (error.name === "AbortError") return;
    if (error.name === "SecurityError" || error.name === "NotAllowedError") {
      find("backup-file").click();
      return;
    }
    openProfile();
    find("backup-status").textContent = "Die Sicherungsdatei konnte nicht geöffnet werden.";
    return;
  }
  await importBackup(file);
}

find("quick-export").addEventListener("click", exportBackup);
find("quick-import").addEventListener("click", chooseBackup);
document.addEventListener("keydown", event => {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented) return;
  const key = event.key.toLowerCase();
  if (key !== "s" && key !== "o") return;
  event.preventDefault();
  if (!event.repeat) find(key === "s" ? "quick-export" : "quick-import").click();
});
find("backup-file").addEventListener("change", event => {
  const file = event.target.files[0];
  event.target.value = "";
  importBackup(file);
});

async function importBackup(file) {
  if (!file) return;
  openProfile();
  try {
    if (file.size > 10000000) throw new Error("Die Sicherungsdatei ist zu groß.");
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      throw new Error("Die Datei enthält kein lesbares JSON.");
    }
    const entries = readBackup(payload);
    const highlights = readHighlights(payload.highlights);
    const epEntries = readEntries(payload.epEntries);
    const imported = readProfile(payload.profile);
    const responses = readResponses(payload.responses);
    syncProfile();
    const nextProfile = {
      studentCode: profile.studentCode || imported.studentCode,
      className: profile.className || imported.className
    };
    if (pendingProfile || nextProfile.studentCode !== profile.studentCode || nextProfile.className !== profile.className) {
      saveProfile(nextProfile);
    }
    const responsesToSave = new Map(pendingResponses);
    for (const [id, answer] of Object.entries(responses)) {
      if (!responseValue(id).trim()) responsesToSave.set(id, answer);
    }
    for (const [id, answer] of responsesToSave) saveResponse(id, answer);
    restoreResponseFields();
    let marksSaved = true;
    for (const [id, list] of Object.entries(highlights)) {
      if (list.length && !loadHighlights(id).length) {
        try { storeHighlights(id, list); }
        catch { marksSaved = false; }
      }
    }
    const savedBook = book.save(epEntries);
    const saved = saveProgress(entries) && marksSaved && savedBook && !pendingProfile && pendingResponses.size === 0;
    refresh();
    find("backup-status").textContent = saved
      ? "Sicherung geladen. Dein Punktebuch, dein Lernstand, leere Profilfelder und leere Antwortfelder wurden ergänzt."
      : "Sicherung geladen. Der Browser konnte die Daten nicht vollständig speichern.";
  } catch (error) {
    find("backup-status").textContent = error.message;
  } finally {
    find("backup-status").focus();
  }
}

function followHash() {
  if (continueLink && location.hash === "#material") location.replace("./downloads.html");
  if (continueLink && location.hash === "#lernfelder") location.replace("./lernpfad.html");
  if (location.hash === "#fortschritt") openProfile();
}

window.addEventListener("hashchange", followHash);
window.addEventListener("pageshow", event => {
  if (!event.persisted) return;
  restoreResponseFields();
  syncProfile();
  try {
    syncProgress();
    refresh();
  } catch {
    find("backup-status").textContent = "Der Browser konnte den gespeicherten Stand nicht aktualisieren.";
  }
});

refresh();
followHash();
if (lessonPage) {
  const lesson = lessonById.get(Number(route.get("nr")));
  if (lesson) {
    showLesson(lesson);
    enableHighlighter(lessonPage, lesson.id);
  }
  else find("lesson-unavailable").hidden = false;
} else if (cards) {
  const lesson = lessonById.get(Number(route.get("aufgabe")));
  if (lesson) location.replace(lessonHref(lesson.id) + location.hash);
}
