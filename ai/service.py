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
from matte import letterbox, refine, supports_normalized_size, background_reference
from footwear import prepare_square, closed_footwear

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

def process(data, background, cleanup=.4, with_warnings=False, footwear=False):
    gc.collect();ctypes.CDLL(None).malloc_trim(0)
    with Image.open(io.BytesIO(data)) as original:
        # Check headers before EXIF transpose or full-resolution decode. Never
        # resize only the mask: the caller applies it to the unchanged upload.
        if original.format not in ('JPEG','PNG','WEBP','AVIF'):
            raise ValueError('Unsupported image')
        if not supports_normalized_size(*original.size):
            raise ValueError('Expected normalized image up to 3200 pixels per side')
        # Decode a bounded guide first. Full RGBA is decoded only after inference/refinement temporaries die.
        guide=ImageOps.exif_transpose(original)
        guide.thumbnail((768,768),Image.Resampling.LANCZOS)
        if guide.mode in ('RGBA','LA') or 'transparency' in guide.info:
            rgba=guide.convert('RGBA');guide=Image.new('RGBA',rgba.size,'white');guide.alpha_composite(rgba);rgba.close()
        guide=guide.convert('RGB')
        original.close()
    # On a plain product backdrop keep the usual, detail-preserving path.
    # A cluttered, close-up sneaker gets one square guide; never distort the source.
    shoe = footwear and background_reference(np.asarray(guide)) is None
    thumbnail,box=prepare_square(guide) if shoe else letterbox(guide)
    scaled=np.asarray(thumbnail,dtype=np.float32);thumbnail.close()
    maximum=scaled.max();scaled=scaled/maximum if maximum>0 else scaled
    scaled=(scaled-np.array([.485,.456,.406],dtype=np.float32))/np.array([.229,.224,.225],dtype=np.float32)
    tensor=scaled.transpose(2,0,1)[None].astype(np.float32)
    prediction=session.run(None,{session.get_inputs()[0].name:tensor})[0][0,0]
    if shoe:
        mask = closed_footwear(guide, prediction)
        warnings = []
        if mask is None:
            mask = Image.new('L', guide.size, 255)
            warnings = ['mask_review_required']
    else:
        mask,warnings=refine(guide,prediction,box,cleanup)
    guide.close();del prediction,scaled,tensor
    gc.collect();ctypes.CDLL(None).malloc_trim(0)
    with Image.open(io.BytesIO(data)) as original:
        image=ImageOps.exif_transpose(original).convert('RGBA')
        original.close()
    full=mask.resize(image.size,Image.Resampling.LANCZOS);mask.close()
    alpha=ImageChops.darker(full,image.getchannel('A'));full.close();image.putalpha(alpha)
    if background=='white':
        canvas=Image.new('RGB',image.size,'white');canvas.paste(image,mask=alpha);image.close();image=canvas
    alpha.close();gc.collect();ctypes.CDLL(None).malloc_trim(0)
    # The editor encodes the centered catalogue image separately. Use the
    # fast WebP encoder here without lowering quality or changing alpha.
    output=io.BytesIO();image.save(output,'WEBP',quality=92,method=1);image.close()
    result=output.getvalue()
    return (result,warnings) if with_warnings else result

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
            cleanup=float(self.headers.get('X-Edge-Cleanup','.4'))
            if not 0<=cleanup<=1:raise ValueError('Invalid cleanup')
            body,warnings = process(data, self.path.rsplit('/',1)[1],cleanup,True,
                                    self.headers.get('X-Product-Kind') == 'footwear')
            if len(body) > MAX_BYTES: raise ValueError('Output too large')
            self.send_response(200); self.send_header('X-Mask-Warnings',','.join(warnings)); self.send_header('Content-Type', 'image/webp'); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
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
