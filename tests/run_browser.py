"""Start the real API on an ephemeral loopback port and discard the QA database."""

import os, tempfile, subprocess, threading, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with tempfile.TemporaryDirectory() as path:
    os.environ.update(
        AUTH_MODE="sms",
        DATA_DIR=path,
        APP_URL="http://127.0.0.1",
        SECURE_COOKIE="0",
        SMTP_HOST="",
        SMS_RU_API_ID="",
        VAPID_PRIVATE="",
        VAPID_PUBLIC="",
    )
    from app import app
    from werkzeug.serving import make_server
    import logging

    logging.getLogger("werkzeug").setLevel(logging.ERROR)

    server = make_server("127.0.0.1", 0, app, threaded=True)
    os.environ["RICH_TEST_URL"] = "http://127.0.0.1:" + str(server.server_port)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        subprocess.run(["node", "tests/browser.cjs"], check=True)
    finally:
        server.shutdown()
        thread.join()
        server.server_close()
