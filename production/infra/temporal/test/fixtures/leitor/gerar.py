"""Gera os arquivos de prova do leitor, todos com conteúdo inventado.

Uso (contêiner descartável Debian): python3 gerar.py <pasta de saída>
Precisa de python3-pil, python3-openpyxl, fonts-dejavu-core, msoffcrypto-tool (pip),
libreoffice-writer-nogui, libreoffice-calc-nogui e qpdf.
"""
import datetime as dt
import io
import json
import random
import subprocess
import sys
import zipfile
from pathlib import Path

import openpyxl
from msoffcrypto.format.ooxml import OOXMLFile
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = Path(sys.argv[1])
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"
random.seed(7)

LINES = [
    "PREGÃO ELETRÔNICO Nº 418/2026",
    "Órgão: Companhia Fictícia de Águas do Vale Sereno",
    "CNPJ 12.345.678/0001-95",
    "Processo administrativo 7731.000482/2026-18",
    "Objeto: contratação de solução de gestão comercial",
    "com implantação, treinamento e suporte por 24 meses.",
    "Valor total estimado: R$ 1.284.650,40",
    "Abertura das propostas: 14/01/2027 às 09:30",
    "Prazo de entrega: 45 dias após a assinatura.",
    "Garantia mínima de doze meses para os serviços.",
    "Pagamento em até 30 dias após o aceite definitivo.",
    "Dúvidas: comissão de licitação, sala 204.",
]


def paper(size=40, width=1654, height=1400):
    image = Image.new("L", (width, height), 250)
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(FONT, size)
    for i, line in enumerate(LINES):
        draw.text((110, 120 + i * int(size * 2.2)), line, font=font, fill=25)
    return image


def photo(angle, blur=0.6, noise=10, shade=90):
    """Foto de papel sobre a mesa: torta, com sombra, ruído e um pouco de desfoque."""
    sheet = paper()
    table = Image.new("L", (sheet.width + 500, sheet.height + 500), 95)
    mask = Image.new("L", sheet.size, 255).rotate(angle, expand=True)
    turned = sheet.rotate(angle, expand=True, resample=Image.BICUBIC, fillcolor=0)
    table.paste(turned, ((table.width - turned.width) // 2, (table.height - turned.height) // 2), mask)
    ramp = Image.linear_gradient("L").rotate(60).resize(table.size).point(lambda v: v * shade // 255)
    table = Image.composite(Image.new("L", table.size, 0), table, ramp.point(lambda v: v))
    grain = Image.effect_noise(table.size, noise)
    table = Image.blend(table, grain, 0.08)
    return table.filter(ImageFilter.GaussianBlur(blur))


def keystone(image):
    w, h = image.size
    return image.transform((w, h), Image.QUAD, (-90, -20, 40, h, w - 40, h - 30, w + 110, 10),
                           Image.BICUBIC, fillcolor=95)


def pdf_text(path, pages):
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]
    kids = []
    for lines in pages:
        body = b"BT /F1 12 Tf 60 780 Td 18 TL "
        for line in lines:
            body += b"(" + line.encode("cp1252").replace(b"(", b"\\(").replace(b")", b"\\)") + b") ' "
        body += b"ET"
        number = len(objects) + 1
        objects.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources "
                       b"<< /Font << /F1 3 0 R >> >> /Contents %d 0 R >>" % (number + 1))
        objects.append(b"<< /Length %d >>\nstream\n" % len(body) + body + b"\nendstream")
        kids.append(number)
    objects[1] = b"<< /Type /Pages /Count %d /Kids [%s] >>" % (len(kids), b" ".join(b"%d 0 R" % k for k in kids))
    out = io.BytesIO()
    out.write(b"%PDF-1.5\n")
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(out.tell())
        out.write(b"%d 0 obj\n" % i + obj + b"\nendobj\n")
    start = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1))
    for offset in offsets:
        out.write(b"%010d 00000 n \n" % offset)
    out.write(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, start))
    path.write_bytes(out.getvalue())


NS = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"')
TYPES = ('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
         '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'
         '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.'
         'wordprocessingml.document.main+xml"/></Types>')
ROOT_RELS = ('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
             '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
             'officeDocument" Target="word/document.xml"/></Relationships>')


def run(text, hidden=False):
    props = "<w:rPr><w:vanish/></w:rPr>" if hidden else ""
    return f"<w:r>{props}<w:t xml:space=\"preserve\">{text}</w:t></w:r>"


def docx(path, picture=None, extra=()):
    body = "".join(f"<w:p>{run(line)}</w:p>" for line in LINES[:8])
    body += f"<w:p>{run('TEXTO_OCULTO_NAO_LER', True)}</w:p>"
    cells = lambda a, b: f"<w:tr><w:tc><w:p>{run(a)}</w:p></w:tc><w:tc><w:p>{run(b)}</w:p></w:tc></w:tr>"
    body += "<w:tbl>" + cells("Item", "Licenças de uso") + cells("Quantidade", "150") + "</w:tbl>"
    rels = ""
    if picture:
        body += '<w:p><w:r><w:drawing><a:blip r:embed="rId9"/></w:drawing></w:r></w:p>'
        rels = ('<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
                'relationships/image" Target="media/anexo.png"/>')
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", TYPES)
        z.writestr("_rels/.rels", ROOT_RELS)
        z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document {NS}><w:body>{body}</w:body></w:document>')
        z.writestr("word/_rels/document.xml.rels", '<?xml version="1.0"?><Relationships xmlns='
                   f'"http://schemas.openxmlformats.org/package/2006/relationships">{rels}</Relationships>')
        if picture:
            raw = io.BytesIO()
            picture.save(raw, "PNG")
            z.writestr("word/media/anexo.png", raw.getvalue())
        for name, content in extra:
            z.writestr(name, content)


def spreadsheet(path, rows):
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Custos"
    sheet.append(["Item", "CNPJ", "Valor", "Data"])
    for i in range(rows):
        sheet.append([f"Serviço fictício {i + 1}", "12.345.678/0001-95", 1000 + i + 0.4,
                      dt.date(2027, 1, 14)])
        sheet.cell(i + 2, 3).number_format = '"R$" #,##0.00'
    hidden = book.create_sheet("Margem")
    hidden.append(["PLANILHA_OCULTA_NAO_LER"])
    hidden.sheet_state = "hidden"
    book.save(path)


def office(source, target):
    subprocess.run(["soffice", "--headless", "--convert-to", target, "--outdir", str(OUT), str(source)],
                   check=True, stdout=subprocess.DEVNULL)


pdf_text(OUT / "edital.pdf", [LINES, ["Anexo I", "Critério de julgamento: menor preço global."]])
paper().save(OUT / "digitalizado.pdf", resolution=200)
paper().save(OUT / "digitalizado.png")
photo(7).convert("RGB").save(OUT / "foto-torta-7.jpg", quality=80)
keystone(photo(-13, blur=0.9, noise=25, shade=140)).convert("RGB").save(OUT / "foto-torta-13.jpg", quality=70)
photo(3).rotate(90, expand=True).convert("RGB").save(OUT / "foto-deitada.jpg", quality=80)
photo(-4).rotate(180).convert("RGB").save(OUT / "foto-invertida.webp", quality=80)
small = paper()
small.resize((small.width * 2 // 5, small.height * 2 // 5)).save(OUT / "baixa-resolucao.png")
photo(2, blur=2.6).convert("RGB").save(OUT / "desfocada.jpg", quality=60)
docx(OUT / "termo.docx", paper())
office(OUT / "termo.docx", "doc")
(OUT / "termo.docx").rename(OUT / "termo.docx")
spreadsheet(OUT / "custos.xlsx", 5)
office(OUT / "custos.xlsx", "xls")
spreadsheet(OUT / "planilha-grande.xlsx", 20_000)
spreadsheet(OUT / "planilha-acima.xlsx", 26_000)
(OUT / "notas.txt").write_bytes("\n".join(LINES).encode("cp1252"))
subprocess.run(["qpdf", "--encrypt", "segredo-ficticio", "outro-ficticio", "256", "--",
                str(OUT / "edital.pdf"), str(OUT / "com-senha.pdf")], check=True)
with open(OUT / "custos.xlsx", "rb") as source, open(OUT / "com-senha.xlsx", "wb") as target:
    OOXMLFile(source).encrypt("segredo-ficticio", target)
docx(OUT / "com-macro.docx", extra=[("word/vbaProject.bin", b"macro ficticia")])
docx(OUT / "bomba.docx", extra=[("word/enchimento.xml", b"<a>" + b" " * (40 * 1024 * 1024) + b"</a>")])
Image.new("1", (9000, 9000), 1).save(OUT / "imagem-gigante.png")
(OUT / "corrompido.pdf").write_bytes((OUT / "digitalizado.pdf").read_bytes()[:900])
(OUT / "corrompido.docx").write_bytes((OUT / "termo.docx").read_bytes()[:700])
pdf_text(OUT / "longo.pdf", [[f"Folha {i} do anexo fictício"] for i in range(1, 306)])
(OUT / "gabarito.json").write_text(json.dumps(LINES, ensure_ascii=False, indent=1) + "\n", "utf-8")
