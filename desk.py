import io
import json
import base64
import zipfile
from pathlib import Path
import pymupdf as pdf
from docx import Document
from docx.shared import Inches
from pptx import Presentation
from pptx.util import Inches as SlideInches

LIMIT = 25 * 1024**2


def render(page, scale):
    scale = min(scale, 4096 / max(page.rect.width, page.rect.height))
    return page.get_pixmap(matrix=pdf.Matrix(scale, scale)).tobytes('png')


def convert(doc, mode, options):
    output = io.BytesIO()
    if mode == 'preview':
        images = [base64.b64encode(render(page, 150 / page.rect.width)).decode() for page in doc]
        return json.dumps(images).encode()
    if mode == 'edit':
        pages = options['pages']
        indices = [item['index'] for item in pages]
        if not indices or len(set(indices)) != len(indices) or not all(0 <= i < len(doc) for i in indices):
            raise ValueError()
        for item in pages:
            page = doc[item['index']]
            page.set_rotation(page.rotation + item['angle'])
        if indices != list(range(len(doc))):
            doc.select(indices)
    if mode in ('edit', 'unlock', 'compress'):
        if mode == 'compress' and options.get('quality') == 'smaller':
            doc.rewrite_images(dpi_threshold=160, dpi_target=120, quality=72)
        return doc.tobytes(garbage=4, deflate=True, use_objstms=1, encryption=pdf.PDF_ENCRYPT_NONE)
    if mode == 'png':
        if len(doc) == 1:
            return render(doc[0], 2)
        with zipfile.ZipFile(output, 'w') as archive:
            for page in doc:
                archive.writestr(f'page-{page.number+1:03}.png', render(page, 2))
    elif mode == 'word':
        word = Document()
        for page in doc:
            if page.number:
                word.add_page_break()
            text = page.get_text(sort=True).strip()
            if text:
                word.add_paragraph(''.join(c for c in text if c.isprintable() or c in '\n\t'))
            else:
                width = min(6, 8.4 * page.rect.width / page.rect.height)
                word.add_picture(io.BytesIO(render(page, 2)), width=Inches(width))
        word.save(output)
    elif mode == 'slides':
        deck = Presentation()
        ratio = max(.25, min(4, doc[0].rect.width / doc[0].rect.height))
        width = deck.slide_width = SlideInches(10 * min(1, ratio))
        height = deck.slide_height = SlideInches(10 / max(1, ratio))
        for page in doc:
            slide = deck.slides.add_slide(deck.slide_layouts[6])
            scale = min(width / page.rect.width, height / page.rect.height)
            w, h = int(page.rect.width * scale), int(page.rect.height * scale)
            slide.shapes.add_picture(io.BytesIO(render(page, 2)), (width-w)//2, (height-h)//2, w, h)
        deck.save(output)
    else:
        raise ValueError()
    return output.getvalue()


import os
import secrets

expected = b'Basic ' + base64.b64encode(('desk:' + os.environ['DESK_PASSWORD']).encode())
if not os.environ['DESK_PASSWORD'].strip():
    raise RuntimeError('Set DESK_PASSWORD')


def app(env, start_response):
    def reply(status, body, mime='text/plain', extra=()):
        headers = [('Content-Type', mime), ('Cache-Control', 'no-store'),
                   ('X-Frame-Options', 'DENY'), ('X-Content-Type-Options', 'nosniff'),
                   ('Content-Length', str(len(body)))]
        start_response(status, headers + list(extra))
        return [body]

    path = env['PATH_INFO']
    method = env['REQUEST_METHOD']
    if path == '/health' and method == 'GET':
        return reply('200 OK', b'OK')
    if not secrets.compare_digest(env.get('HTTP_AUTHORIZATION', '').encode(), expected):
        return reply('401 Unauthorized', b'Sign in', extra=[('WWW-Authenticate','Basic realm="Paperdesk"')])
    if method == 'GET' and path == '/':
        return reply('200 OK', Path(__file__).with_name('index.html').read_bytes(), 'text/html; charset=utf-8')
    if method != 'POST' or path not in ('/preview','/edit','/unlock','/compress','/png','/word','/slides'):
        return reply('404 Not Found', b'Unknown request')
    if env.get('HTTP_ORIGIN') != 'https://' + env['HTTP_HOST']:
        return reply('403 Forbidden', b'Open the app over HTTPS.')
    try:
        size = int(env.get('CONTENT_LENGTH') or 0)
        if not 0 < size <= LIMIT + 100000:
            return reply('413 Payload Too Large', b'Choose a PDF up to 25 MB.')
        header, raw = env['wsgi.input'].read(size).split(b'\n', 1)
        options = json.loads(header)
        if b'%PDF-' not in raw[:1024] or len(raw) > LIMIT:
            raise ValueError()
        with pdf.open(stream=raw, filetype='pdf') as doc:
            if doc.needs_pass and not doc.authenticate(options['password']):
                return reply('422 Unprocessable Entity', b'Check your PDF password and try again.')
            if not len(doc):
                raise ValueError()
            data = convert(doc, path[1:], options)
    except Exception:
        return reply('422 Unprocessable Entity', b'Unable to process this PDF. Try a smaller file.')
    return reply('200 OK', data, 'application/octet-stream')
