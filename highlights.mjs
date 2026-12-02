const colors = new Map([["yellow", "Gelb"], ["mint", "Mint"], ["coral", "Koralle"], ["green", "Grün"]]);
const prefix = "industrylab.highlights.v1.";

export function readHighlights(data = {}) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Ungültige Textmarkierungen.");
  for (const [id, items] of Object.entries(data)) {
    if (!/^(?:[1-9]|1[0-7])$/.test(id) || !Array.isArray(items)) throw new Error("Ungültige Textmarkierungen.");
    for (const item of items) {
      if (!item || !colors.has(item.color) || !/^b-\d+$/.test(item.block) ||
          !Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end) || item.start < 0 ||
          item.end <= item.start || typeof item.quote !== "string" || item.quote.length !== item.end - item.start)
        throw new Error("Eine Textmarkierung ist ungültig.");
    }
  }
  return data;
}

export function loadHighlights(id) {
  try { return readHighlights({ [id]: JSON.parse(localStorage.getItem(prefix + id) || "[]") })[id]; }
  catch { return []; }
}

export function storeHighlights(id, list) {
  if (list.length) localStorage.setItem(prefix + id, JSON.stringify(list));
  else localStorage.removeItem(prefix + id);
  window.dispatchEvent(new Event("industrylab-highlights"));
}

export function enableHighlighter(root, id) {
  const tools = root.querySelector(".marker-tools");
  const status = tools.querySelector("[role=status]");
  const selectors = "h1,h2,h3,h4,p,li,td,th,summary,legend,figcaption";
  const blocks = [...root.querySelectorAll(selectors)].filter(el =>
    !el.closest(".marker-tools,nav,[role=status],.quiz-feedback") &&
    !el.querySelector("input,button,select,textarea," + selectors));
  blocks.forEach((el, i) => { el.dataset.highlightBlock = "b-" + i; });

  function update(list, selection, color) {
    let result = list.slice();
    for (const anchor of selection) {
      const kept = [];
      for (const item of result) {
        if (item.block !== anchor.block || item.end <= anchor.start || item.start >= anchor.end) { kept.push(item); continue; }
        if (item.start < anchor.start) kept.push({ ...item, end: anchor.start, quote: item.quote.slice(0, anchor.start - item.start) });
        if (item.end > anchor.end) kept.push({ ...item, start: anchor.end, quote: item.quote.slice(anchor.end - item.start) });
      }
      if (colors.has(color)) kept.push({ ...anchor, color });
      result = kept;
    }
    return result;
  }

  function anchors(selection) {
    if (!selection?.rangeCount || selection.isCollapsed) return [];
    const selected = selection.getRangeAt(0);
    if (!root.contains(selected.commonAncestorContainer)) return [];
    const found = [];
    for (const block of blocks) {
      if (!selected.intersectsNode(block)) continue;
      const clipped = document.createRange();
      clipped.selectNodeContents(block);
      if (selected.compareBoundaryPoints(Range.START_TO_START, clipped) > 0) clipped.setStart(selected.startContainer, selected.startOffset);
      if (selected.compareBoundaryPoints(Range.END_TO_END, clipped) < 0) clipped.setEnd(selected.endContainer, selected.endOffset);
      if (clipped.collapsed) continue;
      const prefix = document.createRange();
      prefix.selectNodeContents(block);
      prefix.setEnd(clipped.startContainer, clipped.startOffset);
      const start = prefix.toString().length;
      const quote = clipped.toString();
      if (quote.trim()) found.push({ block: block.dataset.highlightBlock, start, end: start + quote.length, quote });
    }
    return found;
  }

  function apply(list) {
    for (const mark of root.querySelectorAll("mark[data-study-mark]")) mark.replaceWith(...mark.childNodes);
    for (const block of blocks) block.normalize();
    for (const block of blocks) {
      const text = block.textContent;
      const matches = list.filter((item) => item.block === block.dataset.highlightBlock && text.slice(item.start, item.end) === item.quote)
        .sort((a, b) => b.start - a.start);
      for (const item of matches) {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        const segments = [];
        let offset = 0;
        while (walker.nextNode()) {
          const node = walker.currentNode;
          const end = offset + node.length;
          if (offset < item.end && end > item.start) segments.push({ node, start: Math.max(0, item.start - offset), end: Math.min(node.length, item.end - offset) });
          offset = end;
        }
        // Jedes Textstück einzeln einfassen, damit fette Wörter und Code erhalten bleiben.
        for (const segment of segments.reverse()) {
          const range = document.createRange();
          range.setStart(segment.node, segment.start);
          range.setEnd(segment.node, segment.end);
          const mark = document.createElement("mark");
          mark.dataset.studyMark = item.color;
          range.surroundContents(mark);
        }
      }
    }
  }


  let mode = null;
  function commit() {
    const selection = window.getSelection();
    if (!mode || !selection || selection.isCollapsed) return;
    const spans = anchors(selection);
    if (!spans.length) return;
    try {
      status.classList.remove("marker-error");
      storeHighlights(id, update(loadHighlights(id), spans, mode));
      selection.removeAllRanges();
    } catch {
      status.classList.add("marker-error");
      status.textContent = "Der Browser konnte die Markierung nicht speichern.";
    }
  }

  for (const [key, label] of [...colors, ["erase", "Radierer"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.marker = key;
    button.title = key === "erase" ? "Markierung entfernen" : label + " markieren";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", "false");
    button.textContent = key === "erase" ? "⌫" : "";
    button.addEventListener("pointerdown", event => event.preventDefault());
    button.addEventListener("click", () => {
      status.classList.remove("marker-error");
      mode = mode === key ? null : key;
      for (const b of tools.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.marker === mode));
      status.textContent = mode ? (mode === "erase" ? "Radierer" : colors.get(mode)) + " aktiv. Text auswählen." : "Textmarker aus.";
      commit();
    });
    tools.insertBefore(button, status);
  }
  let touch = false;
  let timer;
  document.addEventListener("pointerdown", e => { touch = e.pointerType === "touch"; clearTimeout(timer); });
  document.addEventListener("pointerup", () => {
    if (!touch) requestAnimationFrame(commit);
  });
  document.addEventListener("selectionchange", () => {
    if (mode && touch) {
      clearTimeout(timer);
      timer = setTimeout(commit, 650);
    }
  });
  document.addEventListener("keyup", event => { if (event.key === "Shift") commit(); });
  const restore = () => apply(loadHighlights(id));
  window.addEventListener("industrylab-highlights", restore);
  window.addEventListener("storage", event => { if (!event.key || event.key === prefix + id) restore(); });
  window.addEventListener("pageshow", event => { if (event.persisted) restore(); });
  restore();
}
