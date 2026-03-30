const fileInput = document.getElementById("fileInput");
const uploadBtn = document.getElementById("uploadBtn");
const prevBtn = document.getElementById("prevBtn");
const nextBtn = document.getElementById("nextBtn");
const saveBtn = document.getElementById("saveBtn");
const downloadBtn = document.getElementById("downloadBtn");
const pageLabel = document.getElementById("pageLabel");
const statusEl = document.getElementById("status");
const pageImage = document.getElementById("pageImage");
const overlay = document.getElementById("overlay");
const selectedMeta = document.getElementById("selectedMeta");
const editText = document.getElementById("editText");
const applyEditBtn = document.getElementById("applyEditBtn");

let selectedFile = null;
let docId = null;
let totalPages = 0;
let currentPage = 1;
let pageSpans = [];
let selectedSpanId = null;
const edits = new Map();

function setStatus(text) {
  statusEl.textContent = text;
}

function updateNavState() {
  prevBtn.disabled = !docId || currentPage <= 1;
  nextBtn.disabled = !docId || currentPage >= totalPages;
  saveBtn.disabled = !docId || edits.size === 0;
  downloadBtn.disabled = !docId;
  pageLabel.textContent = docId ? `Page ${currentPage} / ${totalPages}` : "Page - / -";
}

fileInput.addEventListener("change", () => {
  selectedFile = fileInput.files[0] || null;
  uploadBtn.disabled = !selectedFile;
  setStatus(selectedFile ? `Selected: ${selectedFile.name}` : "Choose a PDF to begin.");
});

uploadBtn.addEventListener("click", async () => {
  if (!selectedFile) return;
  setStatus("Uploading PDF and extracting text spans...");
  uploadBtn.disabled = true;

  const form = new FormData();
  form.append("file", selectedFile);

  try {
    const res = await fetch("/api/pdf/upload", { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.detail || "Upload failed");
    }

    docId = data.doc_id;
    totalPages = data.pages;
    currentPage = 1;
    edits.clear();
    await loadPage(currentPage);
    setStatus("PDF loaded. Click a highlighted text block to edit.");
  } catch (err) {
    setStatus(`Error: ${err.message}`);
  } finally {
    uploadBtn.disabled = false;
    updateNavState();
  }
});

async function loadPage(pageNo) {
  const res = await fetch(`/api/pdf/${docId}/page/${pageNo}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Failed to load page");

  pageImage.src = `data:image/png;base64,${data.image_png}`;
  pageSpans = data.spans;
  selectedSpanId = null;
  selectedMeta.textContent = "No text selected.";
  editText.value = "";
  editText.disabled = true;
  applyEditBtn.disabled = true;

  await new Promise((resolve) => {
    pageImage.onload = resolve;
  });

  overlay.style.width = `${pageImage.clientWidth}px`;
  overlay.style.height = `${pageImage.clientHeight}px`;
  renderBoxes();
  updateNavState();
}

function renderBoxes() {
  overlay.innerHTML = "";
  if (!pageSpans.length) return;

  const naturalW = pageImage.naturalWidth;
  const naturalH = pageImage.naturalHeight;
  const scaleX = pageImage.clientWidth / naturalW;
  const scaleY = pageImage.clientHeight / naturalH;

  pageSpans.forEach((span) => {
    const [x0, y0, x1, y1] = span.bbox;
    const box = document.createElement("div");
    box.className = "text-box";
    if (selectedSpanId === span.span_id) box.classList.add("selected");

    box.style.left = `${x0 * scaleX}px`;
    box.style.top = `${y0 * scaleY}px`;
    box.style.width = `${Math.max(8, (x1 - x0) * scaleX)}px`;
    box.style.height = `${Math.max(8, (y1 - y0) * scaleY)}px`;

    box.addEventListener("click", () => selectSpan(span.span_id));
    overlay.appendChild(box);
  });
}

function selectSpan(spanId) {
  selectedSpanId = spanId;
  renderBoxes();

  const span = pageSpans.find((s) => s.span_id === spanId);
  if (!span) return;

  const editKey = `${currentPage}:${spanId}`;
  editText.value = edits.get(editKey) ?? span.text;
  editText.disabled = false;
  applyEditBtn.disabled = false;
  selectedMeta.textContent = `Page ${currentPage}, span #${spanId}, font ${span.font}, size ${span.size.toFixed(1)}`;
}

applyEditBtn.addEventListener("click", () => {
  if (selectedSpanId == null) return;
  const key = `${currentPage}:${selectedSpanId}`;
  edits.set(key, editText.value);
  saveBtn.disabled = false;
  setStatus(`Stored edit for page ${currentPage}, span #${selectedSpanId}.`);
});

prevBtn.addEventListener("click", async () => {
  if (currentPage <= 1) return;
  currentPage -= 1;
  await loadPage(currentPage);
});

nextBtn.addEventListener("click", async () => {
  if (currentPage >= totalPages) return;
  currentPage += 1;
  await loadPage(currentPage);
});

saveBtn.addEventListener("click", async () => {
  if (!docId || edits.size === 0) return;

  const payload = {
    doc_id: docId,
    edits: Array.from(edits.entries()).map(([key, text]) => {
      const [page, span_id] = key.split(":").map(Number);
      return { page, span_id, text };
    }),
  };

  setStatus("Applying edits to PDF...");
  try {
    const res = await fetch("/api/pdf/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Save failed");

    setStatus("Edits saved. You can now download the updated PDF.");
  } catch (err) {
    setStatus(`Error: ${err.message}`);
  }
});

downloadBtn.addEventListener("click", () => {
  if (!docId) return;
  window.location.href = `/api/pdf/download/${docId}`;
});

window.addEventListener("resize", () => {
  if (docId && pageImage.src) {
    overlay.style.width = `${pageImage.clientWidth}px`;
    overlay.style.height = `${pageImage.clientHeight}px`;
    renderBoxes();
  }
});
