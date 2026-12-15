"""CPU-only U2NETP segmentation. No downloads, no generative image modification."""
import ctypes
import gc
import hashlib
import io
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps, ImageChops

MODEL_SHA256 = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'
MAX_BYTES = 16 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 16000000
lock = threading.Lock()
session = None

def load_model():
    model = Path(os.environ.get('MODEL_PATH', '/models/u2netp.onnx'))
    if hashlib.sha256(model.read_bytes()).hexdigest() != MODEL_SHA256:
        raise ValueError('Model checksum mismatch')
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    return ort.InferenceSession(str(model), sess_options=options, providers=['CPUExecutionProvider'])

def process(data, background):
    gc.collect()
    ctypes.CDLL(None).malloc_trim(0)
    with Image.open(io.BytesIO(data)) as original:
        if original.format not in ('JPEG', 'PNG', 'WEBP', 'AVIF') or original.width * original.height > 16000000:
            raise ValueError('Unsupported image')
        thumbnail = ImageOps.exif_transpose(original).convert('RGB').resize((320, 320), Image.Resampling.LANCZOS)
        scaled = np.asarray(thumbnail, dtype=np.float32)
        original.close()
    del thumbnail
    maximum = scaled.max()
    scaled = scaled / maximum if maximum > 0 else scaled
    scaled = (scaled / 1.0 - np.array([.485, .456, .406], dtype=np.float32)) / np.array([.229, .224, .225], dtype=np.float32)
    tensor = scaled.transpose(2, 0, 1)[None].astype(np.float32)
    prediction = session.run(None, {session.get_inputs()[0].name: tensor})[0][0, 0]
    low, high = float(prediction.min()), float(prediction.max())
    if high - low < 1e-6:
        raise ValueError('No reliable foreground mask')
    # Finish inference before decoding the full-resolution RGBA copy.
    gc.collect()
    ctypes.CDLL(None).malloc_trim(0)
    with Image.open(io.BytesIO(data)) as original:
        image = ImageOps.exif_transpose(original).convert('RGBA')
        original.close()
    mask = Image.fromarray(((prediction-low)/(high-low)*255).astype(np.uint8)).resize(image.size, Image.Resampling.LANCZOS)
    # Preserve pre-existing transparency and every foreground RGB pixel.
    alpha = ImageChops.darker(mask, image.getchannel('A'))
    image.putalpha(alpha)
    mask.close(); alpha.close()
    del prediction, scaled, tensor
    if background == 'white':
        canvas = Image.new('RGBA', image.size, 'white')
        canvas.alpha_composite(image)
        image.close()
        image = canvas.convert('RGB')
        canvas.close()
    gc.collect()
    ctypes.CDLL(None).malloc_trim(0)
    output = io.BytesIO()
    image.save(output, 'WEBP', quality=92, method=4)
    image.close()
    return output.getvalue()

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def reply(self, status, value):
        body = json.dumps(value).encode()
        self.send_response(status); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path != '/health': return self.reply(404, {'error': 'Unknown operation'})
        self.reply(200 if session is not None else 503, {'ready': session is not None, 'intra_threads': session.get_session_options().intra_op_num_threads if session else None, 'inter_threads': session.get_session_options().inter_op_num_threads if session else None, 'model_sha256': MODEL_SHA256})
    def do_POST(self):
        if self.path not in ('/process/white', '/process/transparent'):
            return self.reply(404, {'error': 'Unknown operation'})
        if not lock.acquire(blocking=False):
            return self.reply(429, {'error': 'Processor busy'})
        watchdog = threading.Timer(40, lambda: os._exit(124))
        watchdog.daemon = True
        watchdog.start()
        try:
            self.connection.settimeout(40)
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= MAX_BYTES: return self.reply(413, {'error': 'Invalid size'})
            data = self.rfile.read(length)
            if len(data) != length: raise ValueError('Incomplete body')
            body = process(data, self.path.rsplit('/',1)[1])
            if len(body) > MAX_BYTES: raise ValueError('Output too large')
            self.send_response(200); self.send_header('Content-Type', 'image/webp'); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
        except Exception:
            self.reply(422, {'error':'Photo processing failed'})
        finally:
            watchdog.cancel()
            gc.collect()
            ctypes.CDLL(None).malloc_trim(0)
            lock.release()

if __name__ == '__main__':
    session = load_model()
    class Server(ThreadingHTTPServer):
        request_queue_size = 2
        daemon_threads = True
    Server(('0.0.0.0', int(os.environ.get('PORT','9000'))), Handler).serve_forever()
