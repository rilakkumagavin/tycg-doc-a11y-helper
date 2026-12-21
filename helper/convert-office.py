"""Offline Office conversion with isolated, macro-disabled LibreOffice profiles."""
import os
import subprocess
import sys
import tempfile
import zipfile
import re
import importlib.util
from pathlib import Path

FORMATS = {'.doc': 'odt', '.docx': 'odt', '.xls': 'ods', '.xlsx': 'ods'}


def rename_converted_group(source, outputs):
    """After conversion, retry legacy Office titles using only this job's PDF."""
    match = re.search(r'ATT(?:A)?CH(\d+)$', source.stem, re.I)
    pdf = next((p for p in outputs if p.suffix == '.pdf'), None)
    if not match or pdf is None:
        return {}
    spec = importlib.util.spec_from_file_location('attachment_title', Path(__file__).with_name('attachment-title.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    title = module.read_content_title(pdf)
    if not title:
        return {}
    prefix = re.match(r'((?:來文|併辦|併案)\d+_\d+_)', source.stem)
    stem = (prefix[1] if prefix else '') + f'附件{match[1]}_' + re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', title)
    stem = stem[:100].rstrip('. ')
    members = [source] + outputs
    count = 0
    while True:
        chosen = stem + (f' ({count})' if count else '')
        targets = [p.with_name(chosen + p.suffix) for p in members]
        if not any(p.exists() for p in targets):
            break
        count += 1
    renamed = {}
    try:
        for original, target in zip(members, targets):
            original.rename(target)
            renamed[original] = target
    except Exception:
        for original, target in reversed(list(renamed.items())):
            target.rename(original)
        raise
    return renamed


def convert(source, executable):
    source = Path(source).resolve()
    report = source.with_name(source.stem + '_轉檔結果.txt')
    def status(lines):
        report.write_text('\n'.join(lines), encoding='utf-8-sig')
    output_format = FORMATS.get(source.suffix.lower())
    if not output_format:
        return
    lines = [f'原檔：{source.name}', '原檔保留；自動轉檔不代表已通過無障礙檢測。']
    outputs = []
    status(lines + ['正在背景轉換，請稍候。'])
    if not Path(executable).is_file():
        status(lines + ['轉檔失敗：缺少轉檔元件，請使用完整安裝包修復。'])
        return
    try:
        with tempfile.TemporaryDirectory(prefix='qingxi-convert-') as tmp:
            profile = Path(tmp) / 'profile'
            (profile / 'user').mkdir(parents=True)
            (profile / 'user/registrymodifications.xcu').write_text(
                '<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry">'
                '<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>'
                '<item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>0</value></prop></item>'
                '<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>0</value></prop></item>'
                '</oor:items>', encoding='utf-8')
            for extension in [output_format, 'pdf']:
                outdir = Path(tmp) / extension
                outdir.mkdir()
                export = extension
                if extension == 'pdf':
                    kind = 'writer' if output_format == 'odt' else 'calc'
                    export = kind + '_pdf_Export'
                    export = 'pdf:' + export + ':{"UseTaggedPDF":{"type":"boolean","value":"true"}}'
                command = [str(executable), '-env:UserInstallation=' + profile.as_uri(), '--headless', '--norestore', '--nodefault', '--convert-to', export, '--outdir', str(outdir), str(source)]
                try:
                    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=0x08000000)
                    try:
                        process.communicate(timeout=120)
                    except subprocess.TimeoutExpired:
                        subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'], capture_output=True, creationflags=0x08000000)
                        process.communicate()
                        raise RuntimeError('轉檔超過兩分鐘')
                    result = outdir / (source.stem + '.' + extension)
                    if process.returncode != 0 or not result.is_file() or result.stat().st_size == 0:
                        raise RuntimeError('轉檔未產生有效檔案，可能有密碼或格式不支援')
                    if extension != 'pdf':
                        with zipfile.ZipFile(result) as document:
                            expected = 'application/vnd.oasis.opendocument.' + ('text' if extension == 'odt' else 'spreadsheet')
                            if document.read('mimetype').decode() != expected:
                                raise RuntimeError('開放格式驗證失敗')
                    else:
                        from pypdf import PdfReader
                        if not len(PdfReader(result).pages):
                            raise RuntimeError('PDF 沒有頁面')
                    target = source.with_suffix('.' + extension)
                    counter = 1
                    while target.exists():
                        target = source.with_name(f'{source.stem}_轉換{counter}.{extension}')
                        counter += 1
                    # Exclusive creation never overwrites another attachment.
                    with target.open('xb') as output:
                        output.write(result.read_bytes())
                    lines.append(f'已完成：{target.name}')
                    outputs.append(target)
                except Exception as error:
                    lines.append(f'{extension.upper()} 轉換失敗：{error}')
                status(lines + ['請核對分頁、表格、公式、圖片替代文字及閱讀順序。'])
            renamed = rename_converted_group(source, outputs)
            if renamed:
                lines = [line for line in lines]
                for original, target in renamed.items():
                    lines = [line.replace(original.name, target.name) for line in lines]
                new_report = renamed[source].with_name(renamed[source].stem + '_轉檔結果.txt')
                if not new_report.exists():
                    report.rename(new_report)
                    report = new_report
                status(lines + ['內容命名完成；請核對轉檔版面。'])
    except Exception as error:
        status(lines + [f'轉檔失敗：{error}'])


if __name__ == '__main__':
    convert(sys.argv[1], sys.argv[2])
