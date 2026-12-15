# Explicit operator/build step; never called at application startup or inference.
import hashlib
import pathlib
import urllib.request
URL = 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx'
SHA = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'
path = pathlib.Path('ai/models/u2netp.onnx')
path.parent.mkdir(parents=True, exist_ok=True)
data = urllib.request.urlopen(URL, timeout=120).read(8*1024*1024)
if hashlib.sha256(data).hexdigest() != SHA: raise SystemExit('Model checksum mismatch')
path.parent.chmod(0o755)
path.write_bytes(data)
path.chmod(0o644)
print(SHA, path)
