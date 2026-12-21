"""Deterministic local PDF merger using pypdf. No network or AI calls."""
import json
import sys
from pathlib import Path
from pypdf import PdfReader, PdfWriter


def merge_pdfs(output_path: Path, input_paths: list[Path]) -> int:
    writer = PdfWriter()
    total_pages = 0
    for src in input_paths:
        if not src.is_file():
            raise FileNotFoundError(f"Missing PDF: {src}")
        head = src.read_bytes()[:8]
        if not head.lstrip().startswith(b"%PDF-"):
            raise ValueError(f"Not a valid PDF file: {src.name}")
        reader = PdfReader(str(src))
        for page in reader.pages:
            writer.add_page(page)
            total_pages += 1
    if total_pages == 0:
        raise ValueError("Merged PDF has no pages")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("wb") as stream:
        writer.write(stream)
    return total_pages


if __name__ == "__main__":
    try:
        if len(sys.argv) < 4:
            raise ValueError("Usage: merge-pdfs.py <output.pdf> <input1.pdf> <input2.pdf> ...")
        out = Path(sys.argv[1])
        inputs = [Path(p) for p in sys.argv[2:]]
        pages = merge_pdfs(out, inputs)
        print(json.dumps({"ok": True, "path": str(out), "pages": pages}, ensure_ascii=True))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=True))
        sys.exit(1)
