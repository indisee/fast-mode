// Fast Mode — settings window.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);
let settings = {}, defaultCommand = "", platform = "macos", recording = false;

const MODS = ["Control", "Alt", "Shift", "Super"];
const MAC_SYM = { Control: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘" };
const PC_NAME = { Control: "Ctrl", Alt: "Alt", Shift: "Shift", Super: "Win" };

function keyName(code) {
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  const map = { Space: "Space", Enter: "↩", Tab: "⇥", Backspace: "⌫", ArrowLeft: "←", ArrowRight: "→",
                ArrowUp: "↑", ArrowDown: "↓", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]",
                Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Backquote: "`" };
  return map[code] ?? code;
}

function label(accel) {
  if (!accel) return "";
  const parts = accel.split("+");
  const key = parts.pop();
  if (platform === "macos") return parts.map((m) => MAC_SYM[m] ?? m).join("") + keyName(key);
  return [...parts.map((m) => PC_NAME[m] ?? m), keyName(key)].join("+");
}

function render() {
  $("rec").textContent = recording ? "Type shortcut…" : (label(settings.shortcut) || "Record Shortcut");
  $("rec").classList.toggle("recording", recording);
  $("clear").hidden = recording || !settings.shortcut;
  $("model").value = settings.model ?? "";
  // Keep what is being typed, and a rejected command until it is fixed.
  if (document.activeElement !== $("command") && $("cmderr").hidden) $("command").value = settings.command || defaultCommand;
  $("cmdreset").hidden = !settings.command && $("cmderr").hidden;
  $("opacity").value = settings.inactiveOpacity;
  $("opval").textContent = Math.round(settings.inactiveOpacity * 100) + "%";
}

function showError(msg) {
  $("err").hidden = !msg;
  $("err").textContent = msg ? "This shortcut is taken by another app — pick a different one." : "";
  if (msg) $("err").title = msg;
}

async function save(accel) {
  try { await invoke("set_shortcut", { accel }); showError(""); }
  catch (e) { showError(String(e)); }
}

function stop(resume) {
  recording = false;
  if (resume) invoke("resume_shortcut").catch((e) => showError(String(e)));
  render();
}

$("rec").addEventListener("click", () => {
  if (recording) return stop(true);
  recording = true;
  invoke("pause_shortcut");
  render();
});
$("clear").addEventListener("click", () => save(""));

document.addEventListener("keydown", (e) => {
  if (!recording) return;
  e.preventDefault();
  if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return; // wait for the real key
  const noMods = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  if (e.key === "Escape" && noMods) return stop(true);
  if (e.key === "Backspace" && noMods) { stop(false); return save(""); }
  if (!e.metaKey && !e.ctrlKey && !e.altKey) return; // need ⌘, ⌥ or ⌃
  const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
  const accel = [...MODS.filter((m) => mods.includes(m)), e.code].join("+");
  stop(false);
  save(accel);
});

$("model").addEventListener("change", (e) => invoke("set_model", { model: e.target.value }));
$("opacity").addEventListener("input", (e) => {
  $("opval").textContent = Math.round(e.target.value * 100) + "%";
  invoke("set_opacity", { value: Number(e.target.value) });
});

// ── claude command ──
let cmdTimer = null;

/** Save the command now if an edit is pending. A broken one is not saved. */
async function flushCommand() {
  if (cmdTimer === null) return;
  clearTimeout(cmdTimer);
  cmdTimer = null;
  let err = "";
  try { await invoke("set_command", { command: $("command").value }); }
  catch (e) { err = String(e); }
  if (cmdTimer !== null) return; // edited again meanwhile
  $("cmderr").textContent = err && `Not saved: ${err}`;
  $("cmderr").hidden = !err;
  render();
}
function queueCommand() {
  clearTimeout(cmdTimer);
  cmdTimer = setTimeout(flushCommand, 500);
}
$("command").addEventListener("input", () => { queueCommand(); renderFlags(); });
$("command").addEventListener("blur", flushCommand);
$("cmdreset").addEventListener("click", () => {
  $("command").value = defaultCommand;
  queueCommand();
  flushCommand();
  renderFlags();
});

// ── "?": every claude argument, the ones in the command first ──
let flagList = null, flagsError = "";

/** [["--tools", '--tools "Skill"'], …]: each flag in the command, and how it is written there. */
function usedFlags(command) {
  const used = [];
  for (const word of command.match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g) ?? []) {
    if (/^-/.test(word)) used.push([word.split("=")[0], word]);
    else if (used.length) used.at(-1)[1] += " " + word;
  }
  return used;
}

function flagRow(title, description, used) {
  const row = document.createElement("div");
  row.className = "flag" + (used ? " used" : "");
  const code = document.createElement("code");
  code.textContent = title;
  const p = document.createElement("p");
  p.textContent = description;
  row.append(code, p);
  row.addEventListener("click", () => row.classList.toggle("open"));
  return row;
}

function renderFlags() {
  if ($("flags").hidden) return;
  const text = (tag, s, cls = "") => Object.assign(document.createElement(tag), { textContent: s, className: cls });
  if (!flagList) {
    $("flags").replaceChildren(text("p", flagsError || "Loading…", flagsError && "err"));
    return;
  }
  const used = usedFlags($("command").value);
  const usedNames = new Set(used.map(([name]) => name));
  $("flags").replaceChildren(
    ...(flagList.saved_copy ? [text("p", "Couldn't load the docs. This is the list saved last time.")] : []),
    text("h3", "In your command"),
    ...used.map(([name, written]) => flagRow(written,
      flagList.flags.find((f) => f.names.includes(name))?.description ?? "Not in the docs. Check the spelling.", true)),
    text("h3", "Other arguments"),
    ...flagList.flags.filter((f) => !f.names.some((n) => usedNames.has(n)))
      .map((f) => flagRow(f.names.join(", "), f.description, false)),
  );
}

async function toggleFlags(open) {
  $("flags").hidden = !open;
  $("flagsbtn").setAttribute("aria-expanded", open);
  if (!open) return;
  $("flags").style.maxHeight = `calc(100vh - ${$("flags").getBoundingClientRect().top + scrollY + 16}px)`;
  flagsError = "";
  renderFlags();
  if (flagList && !flagList.saved_copy) return; // loaded once per window
  try { flagList = await invoke("cli_flags"); }
  catch (e) { flagsError = String(e); }
  renderFlags();
}
$("flagsbtn").addEventListener("click", () => toggleFlags($("flags").hidden));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !recording) toggleFlags(false); });
document.addEventListener("mousedown", (e) => {
  if (!$("flags").hidden && !e.target.closest("#flags, #flagsbtn, #command, #cmdreset")) toggleFlags(false);
});

// ── projects ──
const COLORS = ["", "#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#00c7be", "#0a84ff", "#5e5ce6", "#bf5af2", "#ff2d55", "#8e8e93"];
let projects = [], sel = null, saveTimer = null, delArmed = false, disarmTimer = null;
function disarm() {
  clearTimeout(disarmTimer);
  delArmed = false;
  $("pdel").textContent = "−";
  $("pdel").style.cssText = "";
}
const cur = () => projects.find((p) => p.id === sel);

function renderProjects() {
  if (!cur()) sel = (projects.find((p) => p.id === settings.activeProject) ?? projects[0])?.id;
  $("pitems").replaceChildren(...projects.map((p) => {
    const li = document.createElement("li");
    li.className = p.id === sel ? "sel" : "";
    li.innerHTML = '<span class="dot"></span><span class="name"></span><span class="on"></span>';
    li.querySelector(".dot").style.background = p.color || "transparent";
    li.querySelector(".name").textContent = p.name || "Untitled";
    li.querySelector(".on").textContent = p.id === settings.activeProject ? "✓" : "";
    li.addEventListener("click", () => { disarm(); sel = p.id; renderProjects(); renderEditor(); });
    return li;
  }));
  $("pdel").disabled = projects.length < 2;
}

function renderEditor() {
  const p = cur();
  if (!p) return;
  if (document.activeElement !== $("pname")) $("pname").value = p.name;
  if (document.activeElement !== $("pprompt")) $("pprompt").value = p.prompt;
  const custom = p.color && !COLORS.includes(p.color);
  $("pcolors").replaceChildren(
    ...COLORS.map((c) => {
      const b = document.createElement("button");
      b.className = "sw" + (c ? "" : " none") + (p.color === c ? " sel" : "");
      if (c) b.style.background = c;
      b.title = c || "No color";
      b.addEventListener("click", () => update({ color: c }));
      return b;
    }),
    Object.assign(document.createElement("input"), { type: "color", value: custom ? p.color : "#888888", title: "Custom color",
      className: custom ? "sel" : "", oninput: (e) => update({ color: e.target.value }) }),
  );
  const active = p.id === settings.activeProject;
  $("puse").hidden = active;
  $("pstate").textContent = active ? "Active project" : "";
}

function update(patch, rerenderEditor = true) {
  Object.assign(cur(), patch);
  renderProjects();
  if (rerenderEditor) renderEditor();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushProjects, 300);
}

/** Send a pending debounced save now. */
function flushProjects() {
  if (saveTimer === null) return Promise.resolve();
  clearTimeout(saveTimer);
  saveTimer = null;
  return invoke("save_projects", { projects }).catch(() => {});
}

$("pname").addEventListener("input", (e) => update({ name: e.target.value }, false));
$("pprompt").addEventListener("input", (e) => update({ prompt: e.target.value }, false));
$("padd").addEventListener("click", () => {
  const p = { id: crypto.randomUUID().toUpperCase(), name: "New Project", prompt: "", color: "" };
  projects.push(p);
  sel = p.id;
  update({});
  $("pname").focus();
  $("pname").select();
});
$("pdel").addEventListener("click", () => {
  const p = cur();
  if (!p || projects.length < 2) return;
  // Two clicks to delete (WebView has no confirm dialog).
  if (!delArmed) {
    delArmed = true;
    $("pdel").textContent = "Delete?";
    $("pdel").style.cssText = "width:auto;padding:0 8px;color:var(--red);font-size:12px";
    disarmTimer = setTimeout(disarm, 2500);
    return;
  }
  disarm();
  projects = projects.filter((x) => x.id !== p.id);
  sel = null;
  clearTimeout(saveTimer);
  saveTimer = null;
  invoke("save_projects", { projects });
  renderProjects();
  renderEditor();
});
$("puse").addEventListener("click", () => invoke("set_active_project", { id: sel }));

// Closing right after an edit would drop it: save before the window goes.
window.__TAURI__.window.getCurrentWindow().onCloseRequested(() => Promise.all([flushProjects(), flushCommand()]));

(async () => {
  const snap = await invoke("get_state");
  settings = snap.settings;
  platform = snap.platform;
  defaultCommand = snap.defaultCommand;
  projects = snap.projects;
  render();
  renderProjects();
  renderEditor();
  await listen("settings", (e) => {
    settings = e.payload;
    if (!recording) render();
    renderProjects();
    renderEditor();
  });
})();
