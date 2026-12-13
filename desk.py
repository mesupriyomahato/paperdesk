import hmac
import os
import secrets
import time
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs

password = os.environ['DESK_PASSWORD'].encode()
if not password.strip():
    raise RuntimeError('Set DESK_PASSWORD')
root = Path(__file__).parent / 'site'
types = {'.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript',
         '.wasm':'application/wasm', '.txt':'text/plain', '.woff2':'font/woff2', '.svg':'image/svg+xml'}
signing_key = hmac.digest(password, b'Paperdesk session v3', 'sha256')


def ticket(expiry):
    return expiry + '.' + hmac.digest(signing_key, expiry.encode(), 'sha256').hex()


def app(env, start_response):
    def reply(status, body, mime='text/plain', extra=()):
        headers = [('Content-Type', mime), ('Cache-Control', 'no-store'),
                   ('X-Frame-Options', 'DENY'), ('X-Content-Type-Options', 'nosniff'),
                   ('Content-Length', str(len(body)))]
        start_response(status, headers + list(extra))
        return [body]

    path = env['PATH_INFO']
    method = env['REQUEST_METHOD']
    if path == '/health':
        return reply('200 OK', b'OK')
    local = env.get('HTTP_HOST','').split(':')[0] in ('localhost','127.0.0.1')
    cookies = SimpleCookie()
    cookies.load(env.get('HTTP_COOKIE',''))
    token = cookies['session'].value if 'session' in cookies else ''
    expiry = token.partition('.')[0]
    valid = (len(expiry)==10 and expiry.isascii() and expiry.isdigit() and int(expiry)>time.time()
             and secrets.compare_digest(token.encode(),ticket(expiry).encode()))
    error = ''
    if method == 'POST' and path == '/':
        size = int(env.get('CONTENT_LENGTH') or 0)
        if size > 8192:
            return reply('413 Payload Too Large', b'Too long')
        fields = parse_qs(env['wsgi.input'].read(size).decode())
        if secrets.compare_digest(fields.get('password',[''])[0].encode(),password):
            cookie = 'session=' + ticket(str(int(time.time())+43200)) + '; Path=/; HttpOnly; SameSite=Strict'
            if not local:
                cookie += '; Secure'
            return reply('303 See Other',b'',extra=[('Location','/'),('Set-Cookie',cookie)])
        error = 'Incorrect password. Try again.'
    if not valid and path == '/':
        login = (root.parent/'login.html').read_text(encoding='utf8')
        return reply('200 OK',login.replace('ERROR_MESSAGE',error).encode(),types['.html'])
    name = 'index.html' if path == '/' else path[1:]
    if not valid and name not in ('style.css','logo.svg','rethink-sans-latin-wght-normal.woff2'):
        return reply('401 Unauthorized',b'Sign in again')
    asset = root / name
    if method != 'GET' or asset.parent != root or asset.suffix not in types or not asset.is_file():
        return reply('404 Not Found',b'Unknown resource')
    return reply('200 OK',asset.read_bytes(),types[asset.suffix])


if __name__ == '__main__':
    from wsgiref.simple_server import make_server
    with make_server('127.0.0.1',8765,app) as server:
        print('Open http://127.0.0.1:8765')
        server.serve_forever()
