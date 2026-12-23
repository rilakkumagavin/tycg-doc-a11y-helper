"""Local, deterministic PDF title extraction. No network or AI calls."""
import json
import re
import sys
from pathlib import Path
from zipfile import ZipFile
import xml.etree.ElementTree as ET
from pypdf import PdfReader


TITLE_END = re.compile(r'(實施計畫|研習計畫|實施辦法|競賽辦法|簡章|申請表|調查表|檢核表|確認表|確認單|紀錄單|初驗紀錄|清冊|名冊|名單|核定表|數量表|金額表|彙整表|概算表|結算表|明細表|一覽表|統計表|分配表|配置表|對照表|資料表|登帳資料|清單|成果報告|操作手冊|使用手冊|會議議程|採購需求規格(?:[（(]草案[）)])?|查詢方式|說明會|啟動會議|說明會簡報|培訓.*課程|培訓說明|時數管理)$')


def heading_line(line):
    return (4 <= len(line) <= 100 and re.search(r'[\u4e00-\u9fff]', line)
            and not re.search(r'[：:。；□■]|https?://', line)
            and not re.match(r'^(?:\d+[.、]|[一二三四五六七八九十壹貳參肆伍陸柒捌玖拾]+[、.]|請|檢附|檢送|依據|序號|編號)', line))


def extract_title(text):
    lines = [re.sub(r'\s+', '', line) for line in text.splitlines()]
    lines = [line for line in lines if line]
    candidates = []
    for index, line in enumerate(lines):
        if (heading_line(line) and line.endswith('停車注意事項')):
            candidates.append((index, line))
        if (0 < index < 5 and re.fullmatch(r'【[^【】]{2,40}場次】', line)
                and heading_line(lines[index - 1]) and lines[index - 1].endswith('競賽')):
            candidates.append((index - 1, lines[index - 1] + line))
        if not heading_line(line) or not TITLE_END.search(line):
            continue
        # Join only plausible title continuations, never table rows or an agency name.
        if index > 0:
            prior = lines[index - 1]
            if (heading_line(prior) and not TITLE_END.search(prior)
                    and not re.search(r'(教育署|教育局|學校|大學|辦公室|基金會)$', prior)
                    and (re.search(r'[」）)]$', prior) or re.search(r'(國民中小學|競賽|研習|工作坊|更新|採購|補助|建置|設備|計畫)$', prior)
                         or re.match(r'^(?:桃園市|本市|教育部)?1\d{2}年(?:度)?', prior))
                    and len(prior + line) <= 100):
                line = prior + line
        candidates.append((index, line))
    if candidates:
        return min(candidates)[1]
    # Some one-page equipment illustrations have an instruction instead of a
    # heading. Retain the stated object; do not infer a title from table rows.
    if lines:
        material = re.match(r'^請各校自備([^（(：:。；]{2,40})[（(]如下圖[，,]', lines[0])
        if material:
            return '自備' + material[1]
    return ''


def description_from_document(text, filename):
    block = re.search(r'附件\s*[：:]([\s\S]*?)(?=主旨\s*[：:])', text)
    if not block:
        return ''
    names = set(re.findall(r'[A-Za-z0-9_-]+\.(?:pdf|docx?|xlsx?)', re.sub(r'\s+', '', block[1]), re.I))
    if names != {filename}:
        return ''
    body = re.split(r'(?:正本|副本)\s*[：:]', text)[0]
    candidates = re.findall(r'(?:^|[\n。；])\s*(?:[一二三四五六七八九十百0-9０-９]+[、.．]\s*)?([^。；：:]{4,100}?)\s*如附件(?=[。；\s]|$)', body)
    candidates = {re.sub(r'\s+', '', value) for value in candidates}
    candidates = {value for value in candidates if not re.search(r'如主旨|詳主旨|同主旨|如說明|詳說明|^附件|^請|https?:|@', value)}
    candidates = {value for value in candidates if
                  not re.search(r'(?:其餘|其余|其他|其它|相關|有關|上述|以上|詳細)?(?:資訊|信息|內容|事項|事宜|資料|細節|說明|詳情)(?:詳|請詳|請參閱|請參見)?$', value)
                  or re.search(r'徵稿|投稿|報名|研習|課程|計畫|辦法|簡章|表單', value)}
    if len(candidates) == 1:
        return next(iter(candidates))
    if candidates:
        return ''
    # Title-less tables: use a quoted event and an explicit document kind in
    # the subject only when the source lists exactly this one attachment.
    subject = re.search(r'主旨\s*[：:]([\s\S]*?)(?=說明\s*[：:]|正本\s*[：:]|$)', body)
    if subject:
        subject = re.sub(r'\s+', '', subject[1])
        match = re.search(r'「([^「」]{4,70})」(?:之|的)?((?:進入)?決賽名單|審查通過名單|核定名單|核定數量表|經費核定表|參加人員名冊)', subject)
        if match:
            return match[1] + match[2]
    return ''


def document_title(path):
    identity = re.search(r'_(\d+)_ATT(?:A)?CH\d+\.(?:pdf|docx?|xlsx?)$', path.name, re.I)
    originals = [path.parent / (identity[1] + '_本文原檔.pdf')] if identity else []
    prefix = re.split(r'_ATT(?:A)?CH\d+', path.name, flags=re.I)[0]
    originals.append(path.parent / (prefix + '_print.pdf'))
    for original in originals:
        if original.is_file():
            reader = PdfReader(original)
            text = '\n'.join(page.extract_text() or '' for page in reader.pages[:3])
            title = description_from_document(text, path.name)
            if title:
                return title
    return ''


def office_title(path):
    with ZipFile(path) as archive:
        if 'word/document.xml' in archive.namelist():
            ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
            root = ET.fromstring(archive.read('word/document.xml'))
            paragraphs = root.findall('w:body/w:p', ns)[:30]
            text = '\n'.join(''.join(t.text or '' for t in p.findall('.//w:t', ns)) for p in paragraphs)
            return content_heading(text)
        if 'xl/workbook.xml' in archive.namelist() or any(re.fullmatch(r'xl/worksheets/sheet\d+\.xml', n) for n in archive.namelist()):
            ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
            shared = []
            if 'xl/sharedStrings.xml' in archive.namelist():
                shared = [''.join(t.text or '' for t in si.findall('.//s:t', ns))
                          for si in ET.fromstring(archive.read('xl/sharedStrings.xml')).findall('s:si', ns)]
            titles = []
            for name in archive.namelist():
                if not re.fullmatch(r'xl/worksheets/sheet\d+\.xml', name):
                    continue
                root = ET.fromstring(archive.read(name))
                rows = root.findall('s:sheetData/s:row', ns)[:3]
                title = ''
                for row in rows:
                    values = []
                    for cell in row:
                        value = cell.find('s:v', ns)
                        if cell.get('t') == 's' and value is not None:
                            value = shared[int(value.text)]
                        elif cell.get('t') == 'inlineStr':
                            value = ''.join(t.text or '' for t in cell.findall('.//s:t', ns))
                        else:
                            value = value.text if value is not None else ''
                        if value.strip():
                            values.append(re.sub(r'\s+', '', value))
                    # A single heading cell, never a column header or data row.
                    if len(values) == 1:
                        candidate = re.sub(r'[-－](?:基礎|初階|進階)$', '', values[0])
                        title = content_heading(candidate)
                        if title:
                            break
                if not title:
                    return ''
                titles.append(title)
            return titles[0] if titles and len(set(titles)) == 1 else ''
    return ''


MARGIN_NOISE = re.compile(r'^(?:[.\-－_‧·•]+|裝|訂|線|第\d+頁(?:[，,]共\d+頁)?)$')


def content_heading(text):
    clean_lines = [line for line in text.splitlines() if line.strip() and not MARGIN_NOISE.fullmatch(re.sub(r'\s+', '', line))]
    opening = [re.sub(r'\s+', '', line) for line in clean_lines[:5]]
    # Some PDF covers paint every glyph twice. Collapse only an entire line
    # with exact character pairs, not normal repeated words or year digits.
    opening = [line[::2] if len(line) >= 8 and len(line) % 2 == 0 and
               all(line[i] == line[i + 1] for i in range(0, len(line), 2)) else line for line in opening]
    opening = [line for line in opening if not re.fullmatch(r'\d+', line)]
    opening = [line for line in opening if not re.fullmatch(r'[（(]附表[一二三四五六七八九十0-9]+[）)]', line)]
    # Prefer the actual opening heading over a later sentence ending in a
    # familiar document type. Form captions are labels, not document titles.
    if opening and heading_line(opening[0]) and not re.search(r'[，,]|應將|應於|請|學校名稱|學校代號|姓名', opening[0]):
        if re.search(r'(要點|申請書|金額表|書函|函|開會通知單|會勘通知單)$', opening[0]):
            return opening[0]
    # Spreadsheet PDF extraction can place the page heading after all rows.
    for raw in clean_lines:
        line = re.sub(r'\s+', '', raw)
        if heading_line(line) and re.fullmatch(r'\d{2,3}學年度第[12一二]學期國民[中小]學[^，。；：:]{4,65}補助金額表', line):
            return line
    if opening and opening[0].upper() in ('Q&A', 'FAQ'):
        return opening[0]
    if len(opening) >= 2 and heading_line(opening[0]) and heading_line(opening[1]):
        if re.search(r'(系統|作業)$', opening[0]) and re.search(r'計畫|手冊|說明', opening[1]):
            return opening[0] + opening[1]
    text = '\n'.join(opening) + '\n' + '\n'.join(clean_lines[5:])
    title = extract_title(text)
    if title:
        return title
    # No document-kind whitelist: a short standalone opening line can be a
    # heading. Avoid tabular rows, agency headers and numbered instructions.
    for raw in text.splitlines()[:8]:
        line = re.sub(r'\s+', '', raw)
        if not line or len(line) < 4:
            continue
        if re.fullmatch(r'(?:通過|合計|總計)[（(]?\d+[^）)]*[）)]?', line):
            return ''
        if re.search(r'\t|\S\s{2,}\S', raw) or re.search(r'序號|編號|學校名稱|姓名|申請金額', line):
            return ''
        if re.search(r'(教育局|教育署|國民小學|國民中學)$', line):
            continue
        return line if heading_line(line) else ''
    return ''


def read_content_title(path):
    with path.open('rb') as stream:
        head = stream.read(1024)
    if head.lstrip().startswith(b'%PDF-'):
        reader = PdfReader(path)
        for page in reader.pages[:3]:
            title = content_heading(page.extract_text() or '')
            if title:
                return title
        return ''
    if head.startswith(b'PK'):
        with ZipFile(path) as archive:
            names = archive.namelist()
            if 'word/document.xml' in names or 'xl/workbook.xml' in names:
                return office_title(path)
            # OpenDocument and PowerPoint use text paragraphs in XML.
            parts = ['content.xml'] if 'content.xml' in names else sorted(
                n for n in names if re.fullmatch(r'ppt/slides/slide\d+\.xml', n))[:3]
            for part in parts:
                if archive.getinfo(part).file_size > 8_000_000:
                    continue
                root = ET.fromstring(archive.read(part))
                paragraphs = [''.join(e.itertext()) for e in root.iter()
                              if e.tag.rsplit('}', 1)[-1] in ('p', 'h')]
                title = content_heading('\n'.join(paragraphs))
                if title:
                    return title
        return ''
    if b'\x00' not in head:
        data = path.read_bytes()[:1_000_000]
        for encoding in ('utf-8-sig', 'cp950'):
            try:
                text = data.decode(encoding)
                if not text.lstrip().startswith('<'):
                    return content_heading(text)
            except UnicodeError:
                continue
    return ''


if __name__ == '__main__':
    try:
        path = Path(sys.argv[1])
        try:
            title = document_title(path)
        except Exception:
            title = ''
        if not title:
            title = read_content_title(path)
        print(json.dumps({'title': title, 'error': '' if title else 'No readable heading; original retained'}, ensure_ascii=True))
    except Exception:
        print(json.dumps({'title': '', 'error': 'Content could not be read; original retained'}))
