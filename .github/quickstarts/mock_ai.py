# Stand-in for an OpenAI-compatible API, so the quickstarts' AI estimates run without a vendor key.
# Serves /v1/embeddings (deterministic vectors, float or base64) and /v1/chat/completions.
# Usage: python mock_ai.py <port> [dimensions]
import base64
import hashlib
import json
import random
import struct
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1])
DIMENSIONS = int(sys.argv[2]) if len(sys.argv) > 2 else 768
ESTIMATE = "about 2 hours"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        print(f"{self.command} {self.path}", flush=True)

    def send_json(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        if self.path.endswith("/embeddings"):
            inputs = body.get("input")
            inputs = inputs if isinstance(inputs, list) else [inputs]
            data = []
            for i, text in enumerate(inputs):
                rng = random.Random(hashlib.sha256(str(text).encode()).hexdigest())
                vector = [round(rng.uniform(-0.05, 0.05), 6) for _ in range(DIMENSIONS)]
                if body.get("encoding_format") == "base64":
                    vector = base64.b64encode(struct.pack(f"<{DIMENSIONS}f", *vector)).decode()
                data.append({"object": "embedding", "index": i, "embedding": vector})
            self.send_json({"object": "list", "data": data, "model": body.get("model", "mock"),
                            "usage": {"prompt_tokens": 1, "total_tokens": 1}})
        elif self.path.endswith("/chat/completions"):
            self.send_json({"id": "mock", "object": "chat.completion", "created": 0,
                            "model": body.get("model", "mock"),
                            "choices": [{"index": 0, "finish_reason": "stop",
                                         "message": {"role": "assistant", "content": ESTIMATE}}],
                            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}})
        else:
            self.send_response(404)
            self.end_headers()


ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
