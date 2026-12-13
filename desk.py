import base64
from pathlib import Path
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
    name = 'index.html' if path == '/' else path[1:]
    types = {'.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript',
             '.wasm':'application/wasm', '.txt':'text/plain'}
    root = Path(__file__).parent / 'site'
    asset = root / name
    if method != 'GET' or asset.parent != root or asset.suffix not in types or not asset.is_file():
        return reply('404 Not Found', b'Unknown resource')
    return reply('200 OK', asset.read_bytes(), types[asset.suffix])
