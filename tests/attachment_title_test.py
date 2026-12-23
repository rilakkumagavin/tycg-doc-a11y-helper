import importlib.util
from pathlib import Path
import unittest
import tempfile
from zipfile import ZipFile

spec = importlib.util.spec_from_file_location('attachment_title', Path(__file__).resolve().parents[1] / 'helper/attachment-title.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class TitleTests(unittest.TestCase):
    def test_subsidy_form_headings(self):
        title = '桃園市國民中小學經濟弱勢學生就學費用補助要點'
        self.assertEqual(module.content_heading(title + '\n一、目的\n學校應將符合補助資格之學生，依其年級順序由低至高編造學生印領清冊'), title)
        title = '桃園市學年度第學期國民中小學經濟弱勢學生就學費用補助申請書'
        self.assertEqual(module.content_heading('（附表一）\n' + title + '\n申請日期：'), title)
        for level in ('中', '小'):
            title = f'115學年度第1學期國民{level}學經濟弱勢學生就學費用補助金額表'
            self.assertEqual(module.content_heading('學校名稱：\n年級 單價 人數\n七年級 3500\n' + title), title)

    def test_report_training_covers(self):
        title = '115學年定期公務報表作業系統'
        self.assertEqual(module.content_heading(''.join(c * 2 for c in title) + '\n（學校端）操作手冊'), title + '（學校端）操作手冊')
        self.assertEqual(module.content_heading('115 學年國中小網路填報作業\n填表說明\n教育部統計處'), '115學年國中小網路填報作業填表說明')
        self.assertEqual(module.content_heading('1\nQ&A\nQ1:如何填報？'), 'Q&A')
        self.assertEqual(module.content_heading('115 學年學校端報表填報增刪修事項\n表名 增刪修內容'), '115學年學校端報表填報增刪修事項')

    def test_content_detection_ignores_extension_and_title_kind(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'attachment.bin'
            path.write_text('一起探索宇宙的奧祕\n一、活動內容：', encoding='utf-8')
            self.assertEqual(module.read_content_title(path), '一起探索宇宙的奧祕')
            with ZipFile(path, 'w') as z:
                z.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>一起探索宇宙的奧祕</w:t></w:r></w:p></w:body></w:document>')
            self.assertEqual(module.read_content_title(path), '一起探索宇宙的奧祕')
            with ZipFile(path, 'w') as z:
                z.writestr('content.xml', '<root><p>一起探索宇宙的奧祕</p></root>')
            self.assertEqual(module.read_content_title(path), '一起探索宇宙的奧祕')
            path.write_bytes(b'\x00\x01\x02binary')
            self.assertEqual(module.read_content_title(path), '')
        self.assertEqual(module.content_heading('序號 學校名稱 姓名\n1 青溪國小 王小明'), '')

    def test_office_native_titles_and_ambiguous_workbook(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'test.xlsx'
            def workbook(titles):
                with ZipFile(path, 'w') as z:
                    for i, title in enumerate(titles, 1):
                        z.writestr(f'xl/worksheets/sheet{i}.xml',
                            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                            f'<row><c t="inlineStr"><is><t>{title}</t></is></c></row>'
                            '<row><c t="inlineStr"><is><t>學校</t></is></c><c t="inlineStr"><is><t>名單</t></is></c></row>'
                            '</sheetData></worksheet>')
            workbook(['115社群通過名單-基礎', '115社群通過名單-初階', '115社群通過名單-進階'])
            self.assertEqual(module.office_title(path), '115社群通過名單')
            workbook(['115社群通過名單', '另一活動名單'])
            self.assertEqual(module.office_title(path), '')
            workbook(['通過(3群)'])
            self.assertEqual(module.office_title(path), '')
            path = Path(directory) / 'test.docx'
            with ZipFile(path, 'w') as z:
                z.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
                    '<w:p><w:r><w:t>中小學校長及教師</w:t></w:r><w:r><w:t>專業學習社群實施計畫</w:t></w:r></w:p>'
                    '<w:p><w:r><w:t>一、目的</w:t></w:r></w:p></w:body></w:document>')
            self.assertEqual(module.office_title(path), '中小學校長及教師專業學習社群實施計畫')

    def test_parking_venue_and_equipment_illustrations(self):
        for title in ['大忠國小停車注意事項', '桃園市桃園區慈文國小停車注意事項', '桃園市蘆竹區南崁國小停車注意事項']:
            self.assertEqual(module.extract_title(title + '\n1.競賽當天請由正門進入。'), title)
        self.assertEqual(module.extract_title('桃園市115年度國小科學基本能力競賽\n【雙龍國小場次】\n(一)交通路線\n雙龍國小'),
                         '桃園市115年度國小科學基本能力競賽【雙龍國小場次】')
        self.assertEqual(module.extract_title('請各校自備有掛鉤的砝碼(如下圖，雙鉤或單鉤皆可)—\n10克重的3個、20克重的3個'), '自備有掛鉤的砝碼')
        self.assertEqual(module.extract_title('一、請閱讀停車注意事項。\n請各校自備材料'), '')

    def test_settlement_overview_title_after_table(self):
        title = '桃園市114學年度國小雙語教師獎勵機制經費核結情形一覽表'
        text = '單位：元（新臺幣）\n編號 學校 核定經費 實支金額 結餘款\n1 青溪國小 48600 48600 0\n總計\n' + title
        self.assertEqual(module.extract_title(text), title)
        self.assertEqual(module.extract_title('說明：請參閱經費核結情形一覽表'), '')

    def test_previous_year_multiline_and_document_types(self):
        cases = {
            '1\n桃園市114年「推動中小學數位學習精進方案」國民中小學\n數位內容與教學軟體實施計畫\n一、依據：': '桃園市114年「推動中小學數位學習精進方案」國民中小學數位內容與教學軟體實施計畫',
            '「115年度中小學資訊(科技)教室電腦設備更新」\n採購需求規格(草案)\n一、個人電腦': '「115年度中小學資訊(科技)教室電腦設備更新」採購需求規格(草案)',
            '116年度資訊計畫編列自我檢核表\n說明：': '116年度資訊計畫編列自我檢核表',
            '第七屆 廣達游智盃 創意程式競賽 簡章\n一、活動目的：': '第七屆廣達游智盃創意程式競賽簡章',
            '序號 學校 姓名\n1 青溪國小 王小明': '',
        }
        for source, expected in cases.items():
            self.assertEqual(module.extract_title(source), expected)

    def test_titleless_table_requires_exact_single_file(self):
        text = '附件：名單（X_ATTCH17.pdf）\n主旨：檢送「智慧學校數位學堂計畫」審查通過名單1份。\n說明：事項'
        self.assertEqual(module.description_from_document(text, 'X_ATTCH17.pdf'), '智慧學校數位學堂計畫審查通過名單')
        self.assertEqual(module.description_from_document(text.replace('.pdf）', '.pdf、X_ATTCH18.pdf）'), 'X_ATTCH17.pdf'), '')

    def test_document_description_requires_exact_single_attachment(self):
        text = '附件：如說明三 (EXAMPLEORG01_1150000107_ATTACH1.pdf)\n主旨：徵稿\n三、詳細徵稿主題及投稿資訊如附件。\n正本：各校'
        filename = 'EXAMPLEORG01_1150000107_ATTACH1.pdf'
        self.assertEqual(module.description_from_document(text, filename), '詳細徵稿主題及投稿資訊')
        self.assertEqual(module.description_from_document(text, 'other.pdf'), '')
        self.assertEqual(module.description_from_document(text.replace('.pdf)', '.pdf、other.pdf)'), filename), '')

    def test_table_title_after_rows(self):
        title = '115學年度桃園市PaGamO素養教材_授權數量核定表'
        self.assertEqual(module.extract_title('序號 學校名稱 聯絡人 申請總數\n1 市立大同國小 202\n' + title), title)

    def test_generic_attachment_references_are_not_titles(self):
        for sentence in ['(八)其餘資訊詳如附件。', '八、相關資訊如附件。', '（八）其他內容詳如附件。', '三、詳細資訊如附件。']:
            text = '附件：如說明（A_ATTACH1.pdf）\n主旨：通知\n' + sentence
            self.assertEqual(module.description_from_document(text, 'A_ATTACH1.pdf'), '')

    def test_known_titles(self):
        self.assertEqual(module.extract_title('教育部國民及學前教育署\n115學年度科技教育創意實作競賽辦法\n主辦單位：教育部'), '115學年度科技教育創意實作競賽辦法')
        self.assertEqual(module.extract_title('請詳閱競賽辦法。\n主辦單位：教育部'), '')
        self.assertEqual(module.extract_title('桃園市115年度學生資訊教育競賽實施計畫\n壹、依據'), '桃園市115年度學生資訊教育競賽實施計畫')
        for title in ['現勘查驗紀錄單', '設備點收確認單', '無線基地台測試確認表', '初驗紀錄', '採購數量彙整表', '專案啟動會議暨學校說明會']:
            self.assertEqual(module.extract_title('附件 1\n' + title), title)

    def test_attached_official_letter_skips_binding_margin_dots(self):
        margin = '\n'.join(['. '] * 20 + ['裝 ', '訂 ', '線 ', '第 1 頁，共 1 頁'])
        self.assertEqual(module.content_heading(margin + '\n桃園市政府 函\n地址：330206桃園市桃園區縣府路1號'), '桃園市政府函')
        self.assertEqual(module.content_heading(margin + '\n財團法人華碩文教基金會 函\n受文者：桃園市政府'), '財團法人華碩文教基金會函')

    def test_no_title_does_not_use_table_row(self):
        self.assertEqual(module.extract_title('序號 學校名稱 聯絡人\n1 市立大同國小 202'), '')
        self.assertEqual(module.extract_title('說明：請填寫核定表'), '')


if __name__ == '__main__':
    unittest.main()
