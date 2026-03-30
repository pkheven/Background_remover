from __future__ import annotations

import base64
import tempfile
import uuid
from pathlib import Path
from typing import Any

import fitz  # PyMuPDF
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

app = FastAPI(title="Self-hosted PDF Text Editor")
app.mount("/static", StaticFiles(directory="static"), name="static")


class EditItem(BaseModel):
    page: int
    span_id: int
    text: str


class SaveRequest(BaseModel):
    doc_id: str
    edits: list[EditItem] = Field(default_factory=list)


class SessionDoc(BaseModel):
    source_path: str
    pages: int
    spans: dict[int, list[dict[str, Any]]]
    output_path: str | None = None


SESSIONS: dict[str, SessionDoc] = {}


@app.get("/")
def index() -> FileResponse:
    return FileResponse("static/index.html")


def _int_color_to_rgb(color_int: int) -> tuple[float, float, float]:
    r = ((color_int >> 16) & 255) / 255
    g = ((color_int >> 8) & 255) / 255
    b = (color_int & 255) / 255
    return (r, g, b)


def _extract_spans(doc: fitz.Document) -> dict[int, list[dict[str, Any]]]:
    spans_by_page: dict[int, list[dict[str, Any]]] = {}
    for page_idx, page in enumerate(doc):
        raw = page.get_text("dict")
        items: list[dict[str, Any]] = []
        span_counter = 0
        for block in raw.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    text = (span.get("text") or "").strip()
                    if not text:
                        continue
                    bbox = span.get("bbox")
                    if not bbox:
                        continue
                    items.append(
                        {
                            "span_id": span_counter,
                            "text": text,
                            "bbox": [float(v) for v in bbox],
                            "font": span.get("font", "helv"),
                            "size": float(span.get("size", 12.0)),
                            "color": int(span.get("color", 0)),
                        }
                    )
                    span_counter += 1
        spans_by_page[page_idx] = items
    return spans_by_page


@app.post("/api/pdf/upload")
async def upload_pdf(file: UploadFile = File(...)):
    if file.content_type not in {"application/pdf", "application/x-pdf"}:
        raise HTTPException(status_code=400, detail="Please upload a PDF file.")

    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".pdf")
    tmp.write(payload)
    tmp.flush()
    tmp.close()

    try:
        with fitz.open(tmp.name) as doc:
            spans = _extract_spans(doc)
            pages = doc.page_count
    except Exception as exc:  # noqa: BLE001
        Path(tmp.name).unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Could not parse PDF.") from exc

    doc_id = str(uuid.uuid4())
    SESSIONS[doc_id] = SessionDoc(source_path=tmp.name, pages=pages, spans=spans)

    return {"doc_id": doc_id, "pages": pages}


@app.get("/api/pdf/{doc_id}/page/{page_number}")
def get_page(doc_id: str, page_number: int):
    session = SESSIONS.get(doc_id)
    if not session:
        raise HTTPException(status_code=404, detail="Document session not found.")

    if page_number < 1 or page_number > session.pages:
        raise HTTPException(status_code=400, detail="Invalid page number.")

    with fitz.open(session.source_path) as doc:
        page = doc.load_page(page_number - 1)
        pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
        png_bytes = pix.tobytes("png")

    return {
        "image_png": base64.b64encode(png_bytes).decode("utf-8"),
        "page_number": page_number,
        "spans": session.spans.get(page_number - 1, []),
    }


@app.post("/api/pdf/save")
def save_pdf(request: SaveRequest):
    session = SESSIONS.get(request.doc_id)
    if not session:
        raise HTTPException(status_code=404, detail="Document session not found.")

    edits_by_page: dict[int, list[EditItem]] = {}
    for edit in request.edits:
        edits_by_page.setdefault(edit.page - 1, []).append(edit)

    output_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".pdf")
    output_tmp.close()

    with fitz.open(session.source_path) as doc:
        for page_idx, edits in edits_by_page.items():
            if page_idx < 0 or page_idx >= doc.page_count:
                continue
            page = doc.load_page(page_idx)
            spans = session.spans.get(page_idx, [])
            span_map = {s["span_id"]: s for s in spans}

            for edit in edits:
                span = span_map.get(edit.span_id)
                if not span:
                    continue

                bbox = fitz.Rect(span["bbox"])
                page.add_redact_annot(bbox, fill=(1, 1, 1))
                page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)

                insert_ok = page.insert_textbox(
                    bbox,
                    edit.text,
                    fontname=span["font"],
                    fontsize=span["size"],
                    color=_int_color_to_rgb(span["color"]),
                    align=fitz.TEXT_ALIGN_LEFT,
                )
                if insert_ok < 0:
                    page.insert_textbox(
                        bbox,
                        edit.text,
                        fontname="helv",
                        fontsize=span["size"],
                        color=_int_color_to_rgb(span["color"]),
                        align=fitz.TEXT_ALIGN_LEFT,
                    )

        doc.save(output_tmp.name, garbage=4, deflate=True)

    session.output_path = output_tmp.name
    return {"ok": True}


@app.get("/api/pdf/download/{doc_id}")
def download_pdf(doc_id: str):
    session = SESSIONS.get(doc_id)
    if not session or not session.output_path:
        raise HTTPException(status_code=404, detail="No saved output available.")
    return FileResponse(
        session.output_path,
        media_type="application/pdf",
        filename="edited.pdf",
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
