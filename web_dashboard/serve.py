#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Chạy website log thật cho Server_AI.py.

Website tĩnh + cầu log stdout. Không import, không sửa Server_AI.py.

    python serve.py                  # chỉ web, http://localhost:8080
    python serve.py --with-server    # web + Server_AI.py, bắt log server
    python serve.py 9000 --with-server

Tab "Log server" trên web nhận đúng những dòng Server_AI.py in ra console,
kể cả khi ESP32 thật đang là client. Muốn có log này, server phải được chạy
qua file này (start_all.bat) để stdout được bắt lại.
"""
import atexit
import collections
import http.server
import json
import os
import queue
import socket
import socketserver
import subprocess
import sys
import threading
import webbrowser
from urllib.parse import urlparse

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
CODE_DIR = os.path.normpath(os.path.join(HERE, "..", "code_AI"))
SERVER_PY = os.path.join(CODE_DIR, "Server_AI.py")
SERVER_PORT = 8765


def port_open(port, host="127.0.0.1", timeout=0.25):
    """True nếu đã có process đang listen ở cổng."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(timeout)
        return s.connect_ex((host, port)) == 0


class ServerLog:
    """Bắt stdout của Server_AI.py và phát cho các client SSE."""

    def __init__(self):
        self.lines = collections.deque(maxlen=2000)
        self.subs = set()
        self.lock = threading.Lock()
        self.proc = None
        self.status = "connecting"
        self.note = ""
        self._reader = None

    # ---------- phát sự kiện ----------
    def _publish_locked(self, kind, payload):
        """Gọi khi đã giữ self.lock."""
        for q in list(self.subs):
            try:
                q.put_nowait((kind, payload))
            except queue.Full:
                pass

    def emit(self, line):
        line = str(line).rstrip("\r\n")
        with self.lock:
            self.lines.append(line)
            self._publish_locked("line", line)
        try:
            print("[ai] " + line, flush=True)
        except Exception:
            pass

    def set_status(self, status, note=""):
        with self.lock:
            self.status = status
            self.note = note
            self._publish_locked("status", {"status": status, "note": note})

    def subscribe(self):
        """Đăng ký nhận log; trả về (queue, history, status, note)."""
        q = queue.Queue()
        with self.lock:
            self.subs.add(q)
            hist = list(self.lines)
            status = self.status
            note = self.note
        return q, hist, status, note

    def unsubscribe(self, q):
        with self.lock:
            self.subs.discard(q)

    # ---------- chạy Server_AI.py ----------
    def start(self):
        if not os.path.isfile(SERVER_PY):
            msg = "Không thấy Server_AI.py tại " + SERVER_PY
            self.set_status("error", msg)
            self.emit("[cầu] " + msg)
            return False

        if port_open(SERVER_PORT):
            msg = ("Cổng 8765 đang được process khác dùng. "
                   "Tắt server cũ (và website cũ nếu có) rồi chạy start_all.bat "
                   "để web bắt được log.")
            self.set_status("external", msg)
            self.emit("[cầu] " + msg)
            return False

        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONUTF8"] = "1"

        self.set_status("starting", "Đang khởi động Server_AI.py…")
        try:
            self.proc = subprocess.Popen(
                [sys.executable, "-u", "Server_AI.py"],
                cwd=CODE_DIR,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                env=env,
            )
        except Exception as e:
            msg = "Không chạy được Server_AI.py: %s" % e
            self.set_status("error", msg)
            self.emit("[cầu] " + msg)
            return False

        self.emit("[cầu] Đã chạy Server_AI.py (pid %d)" % self.proc.pid)
        self.set_status("running", "Server_AI.py đang chạy; log hiện trực tiếp bên dưới.")
        self._reader = threading.Thread(target=self._pump, daemon=True)
        self._reader.start()
        return True

    def _pump(self):
        proc = self.proc
        try:
            for line in proc.stdout:
                self.emit(line)
        except Exception as e:
            self.emit("[cầu] Lỗi đọc stdout: %r" % (e,))
        finally:
            try:
                code = proc.wait(timeout=3)
            except Exception:
                code = -1
            msg = "Server_AI.py đã dừng (exit %s)." % code
            self.set_status("stopped", msg)
            self.emit("[cầu] " + msg)

    def set_off(self):
        msg = ("Chưa bật cầu log. Chạy start_all.bat "
               "(hoặc python serve.py --with-server) để xem log server.")
        self.set_status("off", msg)
        self.emit("[cầu] " + msg)

    def stop(self):
        p = self.proc
        if p is None or p.poll() is not None:
            return
        try:
            p.terminate()
            p.wait(timeout=3)
        except Exception:
            try:
                p.kill()
            except Exception:
                pass


BRIDGE = None


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=HERE, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("[web] %s\n" % (fmt % args))

    def handle(self):
        # Browser đóng tab / reload làm đứt socket; đây là chuyện bình thường,
        # không cần in traceback rác ra cửa sổ start_all.
        try:
            super().handle()
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            pass

    def do_GET(self):
        if urlparse(self.path).path == "/api/server-log/stream":
            self.stream_server_log()
            return
        super().do_GET()

    def stream_server_log(self):
        bridge = BRIDGE
        if bridge is None:
            self.send_error(503, "log bridge not ready")
            return

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store, no-transform")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        q, history, status, note = bridge.subscribe()

        def send(event, data):
            body = json.dumps(data, ensure_ascii=False)
            raw = ("event: %s\ndata: %s\n\n" % (event, body)).encode("utf-8")
            self.wfile.write(raw)
            self.wfile.flush()

        try:
            send("status", {"status": status, "note": note})
            send("history", {"lines": history})
            while True:
                try:
                    kind, payload = q.get(timeout=15)
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    continue
                if kind == "line":
                    send("line", {"line": payload})
                elif kind == "status":
                    send("status", payload)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            pass
        except OSError:
            pass
        finally:
            bridge.unsubscribe(q)
            self.close_connection = True


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def parse_args(argv):
    port = 8080
    for a in argv:
        if a.isdigit():
            port = int(a)
            break
    return port, ("--with-server" in argv), ("--no-open" not in argv)


def main():
    global BRIDGE
    port, with_server, open_browser = parse_args(sys.argv[1:])
    url = "http://localhost:%d/" % port

    if port_open(port):
        print("Cổng %d đang bận. Tắt website cũ (cửa sổ serve.py) rồi chạy lại." % port)
        return

    BRIDGE = ServerLog()
    try:
        try:
            httpd = Server(("0.0.0.0", port), Handler)
        except OSError as e:
            print("Không mở được cổng %d: %s" % (port, e))
            print("Tắt website cũ (cửa sổ serve.py) rồi chạy lại.")
            return

        with httpd:
            print("Website : %s" % url)
            print("Server  : Server_AI.py  ->  ws://localhost:8765")
            if with_server:
                print("Log AI  : bật — stdout Server_AI.py hiện ở tab 'Log server'.")
            else:
                print("Log AI  : tắt — chạy start_all.bat để bật cầu log.")
            print("Ctrl+C để dừng.")

            if with_server:
                BRIDGE.start()
            else:
                BRIDGE.set_off()
            atexit.register(BRIDGE.stop)

            if open_browser:
                threading.Timer(0.8, lambda: webbrowser.open(url)).start()
            try:
                httpd.serve_forever()
            except KeyboardInterrupt:
                print("\nĐã dừng.")
    finally:
        BRIDGE.stop()


if __name__ == "__main__":
    main()
