import importlib.util
from pathlib import Path
import tempfile
import unittest
from pypdf import PdfReader, PdfWriter

spec = importlib.util.spec_from_file_location('merge_pdfs', Path(__file__).resolve().parents[1] / 'helper/merge-pdfs.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def make_blank_pdf(path: Path, pages: int = 1):
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=595, height=842)
    with path.open('wb') as f:
        writer.write(f)


class MergePdfTests(unittest.TestCase):
    def test_merges_original_and_approval_pdfs_in_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            p1 = root / 'original.pdf'
            p2 = root / 'approval.pdf'
            out = root / 'merged.pdf'
            make_blank_pdf(p1, pages=2)
            make_blank_pdf(p2, pages=1)
            total = module.merge_pdfs(out, [p1, p2])
            self.assertEqual(total, 3)
            self.assertTrue(out.is_file())
            self.assertEqual(len(PdfReader(str(out)).pages), 3)

    def test_rejects_non_pdf_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bad = root / 'not_a_pdf.pdf'
            bad.write_text('hello', encoding='utf-8')
            with self.assertRaises(ValueError):
                module.merge_pdfs(root / 'out.pdf', [bad])


if __name__ == '__main__':
    unittest.main()
