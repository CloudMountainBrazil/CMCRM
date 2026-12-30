"""Leitor local de arquivos do worker (Linux). Entrada binária, saída JSON, sem dados em logs.

O formato é decidido pelo conteúdo, nunca pelo nome. Roda sem rede (seccomp), com teto de
memória e de CPU: um arquivo hostil derruba este processo, nunca o worker.
"""
from __future__ import annotations

import ctypes as ct
import datetime as dt
import io
import json
import math
import os
import posixpath
import re
import resource
import shutil
import subprocess
import sys
import time
import warnings
import zipfile

MAX_BYTES = 100 * 1024 * 1024
MAX_TEXT = 2_000_000
MAX_PDF_PAGES = 300
MAX_PIXELS = 32_000_000
MAX_SHEETS = 100
MAX_CELLS = 100_000
MAX_ZIP_ENTRIES = 2048
MAX_WORD_PICTURES = 30
MIB = 1024 * 1024
DEADLINE = time.monotonic() + 210
OLE = bytes.fromhex("d0cf11e0a1b11ae1")
FLAGS: set[str] = set()
PAGES: list[dict] = []
remaining = MAX_TEXT


class Refused(Exception):
    """Código fixo para o serviço. Nunca inclui texto ou nome de arquivo."""


def isolate():
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_AS, (768 * MIB, 768 * MIB))
    resource.setrlimit(resource.RLIMIT_CPU, (230, 235))
    # Sem rede no leitor nem nos subprocessos, mesmo diante de referência externa no arquivo.
    lib = ct.CDLL("libseccomp.so.2")
    lib.seccomp_init.argtypes = [ct.c_uint32]
    lib.seccomp_init.restype = ct.c_void_p
    lib.seccomp_rule_add.argtypes = [ct.c_void_p, ct.c_uint32, ct.c_int, ct.c_uint]
    lib.seccomp_load.argtypes = [ct.c_void_p]
    lib.seccomp_release.argtypes = [ct.c_void_p]
    lib.seccomp_syscall_resolve_name.argtypes = [ct.c_char_p]
    ctx = lib.seccomp_init(0x7FFF0000)  # SCMP_ACT_ALLOW
    if not ctx:
        raise Refused("runtime")
    try:
        for name in (b"socket", b"connect", b"bind", b"ptrace", b"process_vm_readv", b"process_vm_writev"):
            number = lib.seccomp_syscall_resolve_name(name)
            if number < 0 or lib.seccomp_rule_add(ctx, 0x00050001, number, 0) != 0:
                raise Refused("runtime")
        if lib.seccomp_load(ctx) != 0:
            raise Refused("runtime")
    finally:
        lib.seccomp_release(ctx)


def run(command, payload=b"", seconds=25, fd=None):
    budget = DEADLINE - time.monotonic()
    if budget < 1:
        raise Refused("timeout")
    return subprocess.run(command, input=payload, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          timeout=min(seconds, budget), pass_fds=() if fd is None else (fd,), check=False)


def output(command, payload=b"", seconds=25, fd=None):
    result = run(command, payload, seconds, fd)
    if result.returncode != 0:
        raise Refused("invalid")
    return result.stdout


def page(index, label, text, ocr=False):
    global remaining
    clean = text.replace("\x00", "").strip()
    if not clean:
        return
    remaining -= len(clean) + 2
    if remaining < 0:
        raise Refused("limit")
    PAGES.append(dict(page=index, label=label, text=clean, ocr=ocr))


# --- texto em imagem ---------------------------------------------------------------------------

def skew(gray):
    """Inclinação em graus, pela concentração da tinta em linhas. Fundo desigual é descontado."""
    from PIL import Image, ImageChops, ImageFilter
    small = gray.copy()
    small.thumbnail((900, 900))
    ink = ImageChops.subtract(small.filter(ImageFilter.BoxBlur(12)), small).point(lambda v: 255 if v > 25 else 0)

    def score(angle):
        turned = ink.rotate(angle, resample=Image.NEAREST, expand=True, fillcolor=0)
        rows = list(turned.resize((1, turned.height), Image.BOX).getdata())
        return sum((a - b) ** 2 for a, b in zip(rows, rows[1:]))

    base = score(0)
    coarse = max(range(-45, 46), key=score)
    best = max((coarse + step / 4 for step in range(-3, 4)), key=score)
    return best if abs(best) >= 0.5 and score(best) > base * 1.15 else 0


def quarter_turn(image):
    """Foto de lado ou de cabeça para baixo. Sem texto suficiente para decidir, fica como veio."""
    preview = image.copy()
    preview.thumbnail((1800, 1800))
    encoded = io.BytesIO()
    preview.save(encoded, format="PPM")
    result = run(["tesseract", "stdin", "stdout", "--psm", "0", "--dpi", "300"], encoded.getvalue())
    found = re.search(rb"Rotate: (\d+)", result.stdout)
    sure = re.search(rb"Orientation confidence: ([\d.]+)", result.stdout)
    if not found or not sure or float(sure.group(1)) < 2:
        return image
    turn = int(found.group(1))
    return image.rotate(-turn, expand=True) if turn in (90, 180, 270) else image


def ocr(image, mode):
    encoded = io.BytesIO()
    image.save(encoded, format="PPM")
    raw = output(["tesseract", "stdin", "stdout", "-l", "por+eng", "--psm", mode, "--dpi", "300",
                  "-c", "tessedit_create_tsv=1", "-c", "tessedit_create_txt=1"], encoded.getvalue(), 60)
    text, words = split_ocr(raw.decode("utf-8", "replace"))
    return text, doubtful(words)


TSV_ROW = re.compile(r"[1-5](\t-?\d+){9}\t(-?[\d.]+)\t(.*)")


def split_ocr(raw):
    """A saída traz a tabela de palavras (com a confiança de cada uma) e depois o texto."""
    lines = raw.split("\n")
    words, start = [], 1
    while start < len(lines):
        row = TSV_ROW.fullmatch(lines[start].rstrip("\r"))
        if not row:
            break
        if row.group(3).strip():
            words.append((float(row.group(2)), row.group(3).strip()))
        start += 1
    return "\n".join(lines[start:]).strip(), words


def doubtful(words):
    """Média baixa, muitas palavras incertas ou um número incerto: a leitura pede conferência."""
    total = sum(len(word) for _, word in words)
    if not total:
        return False
    mean = sum(conf * len(word) for conf, word in words) / total
    unsure = sum(len(word) for conf, word in words if conf < 60) / total
    number = any(conf < 60 and any(c.isdigit() for c in word) for conf, word in words)
    return mean < 85 or unsure > 0.05 or number


def recognize(image):
    from PIL import Image, ImageOps
    if image.width * image.height > MAX_PIXELS:
        raise Refused("limit")
    image = ImageOps.exif_transpose(image)
    if image.mode in ("RGBA", "LA", "P"):
        rgba = image.convert("RGBA")
        image = Image.new("RGB", rgba.size, "white")
        image.paste(rgba, mask=rgba.getchannel("A"))
    image = ImageOps.autocontrast(image.convert("L"))
    image.thumbnail((3200, 3200))
    if max(image.size) < 1250:
        scale = min(2, 1600 / max(image.size))
        image = image.resize((int(image.width * scale), int(image.height * scale)))
    image = quarter_turn(image)
    angle = skew(image)
    if angle:
        image = image.rotate(angle, resample=Image.BICUBIC, expand=True, fillcolor=255)
    text, doubt = ocr(image, "3")
    if not text:
        text, doubt = ocr(image, "6")
    if doubt:
        FLAGS.add("low_confidence")
    return text


def open_picture(raw):
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        image = Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "WEBP", "PPM"])
    except Image.DecompressionBombError:
        raise Refused("limit") from None
    # O tamanho vem do cabeçalho: recusa antes de decodificar.
    if image.width * image.height > MAX_PIXELS:
        raise Refused("limit")
    return image


def picture(data):
    with open_picture(data) as image:
        if getattr(image, "n_frames", 1) != 1:
            raise Refused("unsupported")
        text = recognize(image)
    page(1, "Imagem · OCR", text, True)
    return 1


# --- PDF ---------------------------------------------------------------------------------------

def pdf(data):
    fd = os.memfd_create("input")
    with os.fdopen(fd, "wb", closefd=False) as target:
        target.write(data)
    path = f"/proc/self/fd/{fd}"
    info = run(["pdfinfo", path], fd=fd)
    if info.returncode != 0:
        raise Refused("password" if b"Incorrect password" in info.stderr else "invalid")
    found = re.search(rb"^Pages:\s+(\d+)", info.stdout, re.M)
    total = int(found.group(1)) if found else 0
    if total < 1:
        raise Refused("invalid")
    last = min(total, MAX_PDF_PAGES)
    if total > last:
        FLAGS.add("partial")
    native = output(["pdftotext", "-f", "1", "-l", str(last), "-enc", "UTF-8", path, "-"], seconds=60, fd=fd)
    if len(native) > 4 * MAX_TEXT:
        raise Refused("limit")
    texts = native.decode("utf-8", "replace").split("\f")
    listing = output(["pdfimages", "-f", "1", "-l", str(last), "-list", path], fd=fd)
    scanned = {int(m) for m in re.findall(rb"^\s*(\d+)\s+\d+\s+(?:image|stencil)\s", listing, re.M)}
    for number in range(1, last + 1):
        text = texts[number - 1].strip() if number <= len(texts) else ""
        # Cabeçalho ou numeração isolados podem cobrir uma página digitalizada.
        if number not in scanned or sum(c.isalnum() for c in text) >= 100:
            page(number, f"Página {number}", text)
            continue
        if time.monotonic() >= DEADLINE - 5:
            FLAGS.add("partial")
            page(number, f"Página {number}", text)
            continue
        try:
            raster = output(["pdftoppm", "-f", str(number), "-l", str(number), "-scale-to", "2800",
                             "-singlefile", "-gray", path], seconds=30, fd=fd)
            with open_picture(raster) as image:
                seen = recognize(image)
        except (subprocess.TimeoutExpired, Refused, OSError):
            FLAGS.add("partial")
            page(number, f"Página {number}", text)
            continue
        if not seen:
            FLAGS.add("blank")
            page(number, f"Página {number}", text)
            continue
        if text and " ".join(text.split()) not in " ".join(seen.split()):
            seen = text + "\n" + seen
        page(number, f"Página {number} · OCR", seen, True)
    return total


# --- Office ------------------------------------------------------------------------------------

def check_archive(archive):
    from defusedxml import ElementTree as safe
    entries = archive.infolist()
    if len(entries) > MAX_ZIP_ENTRIES or sum(i.file_size for i in entries) > 64 * MIB:
        raise Refused("limit")
    seen = set()
    cells = 0
    for item in entries:
        key = item.filename.casefold()
        if key in seen or key.startswith(("/", "\\")) or ".." in key.split("/") or "\\" in key:
            raise Refused("unsafe")
        seen.add(key)
        if item.flag_bits & 1:
            raise Refused("password")
        if "vbaproject" in key or "/activex/" in key:
            raise Refused("unsafe")
        # Objeto incorporado nunca é aberto; o restante do arquivo é lido.
        if "/embeddings/" in key:
            FLAGS.add("embedded")
            continue
        if item.file_size > 24 * MIB or item.file_size > max(2 * MIB, item.compress_size * 250):
            raise Refused("limit")
        if key.endswith((".xml", ".rels")):
            raw = archive.read(item)
            if key == "[content_types].xml" and b"macroenabled" in raw.lower():
                raise Refused("unsafe")
            # Sem DTD nem entidades. O ZIP nunca é extraído no disco.
            for _, element in safe.iterparse(io.BytesIO(raw), events=("end",), forbid_dtd=True):
                tag = element.tag.rsplit("}", 1)[-1]
                if key.startswith("xl/worksheets/"):
                    if tag == "c":
                        cells += 1
                        if cells > MAX_CELLS:
                            raise Refused("limit")
                    elif tag == "f":
                        FLAGS.add("formula")
                element.clear()


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def word(archive):
    from defusedxml import ElementTree as safe
    names = set(archive.namelist())
    root = safe.fromstring(archive.read("word/document.xml"), forbid_dtd=True)
    lines, pictures, rels, sections = [], [], {}, {}
    refs = "word/_rels/document.xml.rels"
    if refs in names:
        for node in safe.fromstring(archive.read(refs), forbid_dtd=True):
            if node.get("TargetMode") == "External":
                continue
            target = posixpath.normpath(posixpath.join("word", node.get("Target", ""))).lstrip("/")
            if target not in names:
                continue
            if node.get("Type", "").endswith(("/header", "/footer")):
                sections[node.get("Id")] = target
            elif node.get("Type", "").endswith("/image") and target.startswith("word/media/"):
                rels[node.get("Id")] = target

    def walk(element, body):
        name = element.tag
        if name in (W + "del", W + "moveFrom", W + "instrText", W + "delText") or name.endswith("}Fallback"):
            return
        if name == W + "r" and any(element.find(W + "rPr/" + W + x) is not None for x in ("vanish", "webHidden")):
            FLAGS.add("hidden")
            return
        if name == W + "t":
            lines.append(element.text or "")
        elif name == W + "tab":
            lines.append("\t")
        elif name == W + "br":
            lines.append("\n")
        elif name == A + "blip" and body:
            path = rels.get(element.get(R + "embed"))
            if path and path not in pictures:
                pictures.append(path)
        else:
            for child in element:
                walk(child, body)
        if name in (W + "p", W + "tr"):
            lines.append("\n")
        elif name == W + "tc":
            lines.append(" | ")

    selected = {sections.get(el.get(R + "id")) for el in root.iter()
                if el.tag in (W + "headerReference", W + "footerReference")}
    for part in sorted(path for path in selected if path):
        walk(safe.fromstring(archive.read(part), forbid_dtd=True), False)
    walk(root, True)
    text = "".join(lines).replace("\n | ", " | ")
    page(1, "Word · texto e tabelas", text)
    # Capa longa não descarta a digitalização anexada; miniaturas e logotipos ficam de fora.
    mixed = len(text.strip()) >= 80
    if len(pictures) > MAX_WORD_PICTURES:
        FLAGS.add("partial")
    for index, path in enumerate(pictures[:MAX_WORD_PICTURES], 1):
        if time.monotonic() >= DEADLINE - 5:
            FLAGS.add("partial")
            break
        try:
            with open_picture(archive.read(path)) as image:
                pixels = image.width * image.height
                if pixels <= 60_000 or (mixed and (pixels < 250_000 or min(image.size) < 320)):
                    continue
                seen = recognize(image)
                if seen:
                    page(index + 1, f"Word · imagem {index} · OCR", seen, True)
                else:
                    FLAGS.add("blank")
        except (OSError, subprocess.SubprocessError, Refused):
            FLAGS.add("partial")
    return 1


def show(value, fmt=""):
    if value is None:
        return ""
    if isinstance(value, (dt.datetime, dt.date)):
        suffix = ""
        if isinstance(value, dt.datetime) and value.time() != dt.time():
            suffix = value.strftime(" %H:%M")
        return value.strftime("%d/%m/%Y") + suffix
    if type(value) in (int, float) and math.isfinite(value):
        # Máscara explícita (CNPJ, CEP, código). Nunca completar uma quantidade genérica.
        mask = fmt.split(";", 1)[0].strip()
        if 2 <= len(mask) <= 15 and not mask.strip("0") and value >= 0 and int(value) == value:
            return str(int(value)).zfill(len(mask))
        if "R$" in fmt or "BRL" in fmt.upper():
            return "R$ " + f"{value:,.2f}".translate(str.maketrans(".,", ",."))
        if "%" in fmt:
            return f"{value * 100:.8f}".rstrip("0").rstrip(".").replace(".", ",") + "%"
        return str(int(value) if int(value) == value else value).replace(".", ",")
    return " ".join(str(value).split())


def column(n):
    out = ""
    while n:
        n, char = divmod(n - 1, 26)
        out = chr(65 + char) + out
    return out


def sheet_page(number, title, rows):
    lines = []
    for index, cells in rows:
        rendered = [f"{column(n)}{index} {text}" for n, text in cells if text]
        if rendered:
            lines.append(" | ".join(rendered))
    if lines:
        page(number, f"Planilha {title}", "Planilha " + title + "\n" + "\n".join(lines))


def excel(data):
    import openpyxl
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=False, data_only=True, keep_links=False)
    try:
        if len(book.worksheets) > MAX_SHEETS:
            raise Refused("limit")
        for number, sheet in enumerate(book.worksheets, 1):
            if sheet.sheet_state != "visible":
                FLAGS.add("hidden")
                continue
            hidden = set()
            for key, dim in sheet.column_dimensions.items():
                if dim.hidden:
                    start = dim.min or openpyxl.utils.column_index_from_string(key)
                    hidden.update(range(start, min(dim.max or start, 16384) + 1))
            # Só as células presentes: lacunas de planilha esparsa não são materializadas.
            rows = {}
            for (r, c), cell in sorted(sheet._cells.items()):
                if cell.value is None or cell.data_type == "e":
                    continue
                if c in hidden or (r in sheet.row_dimensions and sheet.row_dimensions[r].hidden):
                    FLAGS.add("hidden")
                    continue
                rows.setdefault(r, []).append((c, show(cell.value, cell.number_format or "")))
            sheet_page(number, sheet.title, rows.items())
        return len(book.worksheets)
    finally:
        book.close()


def binary_excel(data):
    import xlrd
    try:
        book = xlrd.open_workbook(file_contents=data, on_demand=True, formatting_info=True,
                                  logfile=io.StringIO())
    except xlrd.XLRDError as error:
        raise Refused("password" if "encrypted" in str(error).lower() else "invalid") from None
    try:
        if book.nsheets > MAX_SHEETS:
            raise Refused("limit")
        FLAGS.add("formula")
        count = 0
        for i in range(book.nsheets):
            sheet = book.sheet_by_index(i)
            if sheet.visibility:
                FLAGS.add("hidden")
                continue
            rows = {}
            for r in range(sheet.nrows):
                count += sheet.row_len(r)
                if count > MAX_CELLS:
                    raise Refused("limit")
                if getattr(sheet.rowinfo_map.get(r), "hidden", False):
                    FLAGS.add("hidden")
                    continue
                for c in range(sheet.row_len(r)):
                    if getattr(sheet.colinfo_map.get(c), "hidden", False):
                        FLAGS.add("hidden")
                        continue
                    cell = sheet.cell(r, c)
                    if cell.ctype in (xlrd.XL_CELL_ERROR, xlrd.XL_CELL_BLANK, xlrd.XL_CELL_EMPTY):
                        continue
                    value = cell.value
                    if cell.ctype == xlrd.XL_CELL_DATE:
                        value = xlrd.xldate_as_datetime(value, book.datemode)
                    key = book.xf_list[cell.xf_index].format_key
                    fmt = book.format_map.get(key)
                    rows.setdefault(r + 1, []).append((c + 1, show(value, getattr(fmt, "format_str", ""))))
            sheet_page(i + 1, sheet.name, rows.items())
            book.unload_sheet(i)
        return book.nsheets
    finally:
        book.release_resources()


def binary_office(data):
    """Contêiner OLE: Word ou Excel antigos, ou Office moderno cifrado."""
    def has(name):
        return name.encode("utf-16-le") in data

    if has("EncryptedPackage"):
        raise Refused("password")
    if has("_VBA_PROJECT"):
        raise Refused("unsafe")
    if has("WordDocument"):
        fd = os.memfd_create("input")
        with os.fdopen(fd, "wb", closefd=False) as target:
            target.write(data)
        result = run(["antiword", "-m", "UTF-8.txt", "-w", "0", f"/proc/self/fd/{fd}"], fd=fd)
        if result.returncode != 0:
            raise Refused("password" if b"ncrypted" in result.stderr else "invalid")
        page(1, "Word · texto", result.stdout.decode("utf-8", "replace"))
        return "doc", 1
    if has("Workbook") or has("Book"):
        return "xls", binary_excel(data)
    raise Refused("unsupported")


def plain(data):
    if b"\x00" in data:
        raise Refused("unsupported")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252", "replace")
    if sum(1 for c in text[:4096] if ord(c) < 32 and c not in "\t\r\n\f") > 8:
        raise Refused("unsupported")
    page(1, "Texto", text)
    return 1


def read(data):
    if data.startswith(b"%PDF"):
        return "pdf", pdf(data)
    if data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")) or (data[:4] == b"RIFF" and data[8:12] == b"WEBP"):
        return "image", picture(data)
    if data.startswith(OLE):
        return binary_office(data)
    if data.startswith(b"PK"):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = set(archive.namelist())
            kind = "docx" if "word/document.xml" in names else "xlsx" if "xl/workbook.xml" in names else None
            if kind is None or "[Content_Types].xml" not in names:
                raise Refused("unsupported")
            check_archive(archive)
            if kind == "docx":
                return kind, word(archive)
        return kind, excel(data)
    if data[8:12] == b"WAVE" or data.startswith((b"MZ", b"\x7fELF")):
        raise Refused("unsupported")
    return "text", plain(data)


def preflight():
    """Confere, sem arquivo de cliente, que a imagem traz tudo de que o leitor precisa."""
    isolate()
    from PIL import Image, features
    import defusedxml  # noqa: F401
    import openpyxl  # noqa: F401
    import xlrd  # noqa: F401
    if not features.check("webp") or not features.check("jpg"):
        raise Refused("runtime")
    if not all(shutil.which(p) for p in ("tesseract", "pdfinfo", "pdftotext", "pdfimages", "pdftoppm", "antiword")):
        raise Refused("runtime")
    if not {"por", "eng", "osd"} <= set(output(["tesseract", "--list-langs"]).decode().split()):
        raise Refused("runtime")
    recognize(Image.new("L", (240, 240), color="white"))
    print("Leitor local disponível: português e inglês.")


def main():
    isolate()
    warnings.filterwarnings("ignore")
    data = sys.stdin.buffer.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise Refused("limit")
    resource.setrlimit(resource.RLIMIT_FSIZE, (64 * MIB, 64 * MIB))
    kind, total = read(data)
    return dict(kind=kind, numPages=total, pages=PAGES, flags=sorted(FLAGS))


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        preflight()
        sys.exit(0)
    real = sys.stdout
    sys.stdout = io.StringIO()
    try:
        result = main()
    except Refused as error:
        result = {"error": str(error)}
    except (MemoryError, RecursionError):
        result = {"error": "limit"}
    except subprocess.TimeoutExpired:
        result = {"error": "timeout"}
    except (ImportError, FileNotFoundError):
        result = {"error": "runtime"}
    except Exception:
        result = {"error": "invalid"}
    print(json.dumps(result, ensure_ascii=False), file=real)
