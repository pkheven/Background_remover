# Self-hosted PDF Text Editor

This project is a local web app for editing text in uploaded PDF files while trying to preserve each text block's original style.

## Features

- Upload a PDF from your own machine.
- Browse pages with next / previous controls.
- Click detected text blocks and edit their content.
- Save edits back into the PDF using original size/color and best-effort original font reuse.
- Download a high-quality edited PDF copy.

## Run locally

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

Then open <http://localhost:8000>.

## Notes / limitations

- Font matching is best-effort. If the original embedded font cannot be reused directly, the editor falls back to Helvetica for that edited block.
- Editing works on detected text spans. Complex PDFs with outlines/scanned text may not expose editable spans.
- The saved output is generated from the original PDF and exports at original PDF quality.
