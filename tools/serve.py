"""本地打开网页：python tools/serve.py [端口]（默认 8765），然后访问 http://localhost:8765/

和 python -m http.server 一样，只是让浏览器每次都检查文件有没有更新：
改了 CSS / JS / 数据，刷新页面就能看到，不会用到旧缓存。start.bat 调用的就是它。
"""
import functools
import http.server
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.md': 'text/markdown; charset=utf-8',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_request(self, code='-', size='-'):
        if str(code)[:1] in '45':          # 只打印出错的请求
            super().log_request(code, size)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    handler = functools.partial(Handler, directory=str(ROOT))
    with http.server.ThreadingHTTPServer(('127.0.0.1', port), handler) as httpd:
        print(f'英语学习  http://localhost:{port}/    关闭窗口或按 Ctrl+C 停止', flush=True)
        httpd.serve_forever()


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
