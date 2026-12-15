"""Explicit, idempotent installation step. Never called by inference/startup."""
import hashlib
import os
import pathlib
import tempfile
import urllib.request

URL = 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx'
SHA = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'
MAX_BYTES = 8 * 1024 * 1024

def install_notices(model_path):
    """Keep attribution beside externally downloaded weights, including cached installs."""
    source = pathlib.Path(__file__).resolve().parent
    for relative in ['MODEL_NOTICE.md', 'licenses/U2NET-Apache-2.0.txt', 'licenses/rembg-MIT.txt']:
        target = model_path.parent / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        content = (source / relative).read_bytes()
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as output:
                temporary = pathlib.Path(output.name)
                output.write(content); output.flush(); os.fsync(output.fileno())
                os.fchmod(output.fileno(), 0o644)
            os.replace(temporary, target)
        finally:
            if temporary and temporary.exists(): temporary.unlink()

def prepare_model(path=pathlib.Path('ai/models/u2netp.onnx')):
    if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == SHA:
        path.parent.chmod(0o755)
        path.chmod(0o644)
        install_notices(path)
        print('Model verified (cached):', SHA)
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(URL, timeout=120) as response:
        data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES or hashlib.sha256(data).hexdigest() != SHA:
        raise ValueError('Model checksum mismatch; existing file was not replaced')
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
            temporary = pathlib.Path(output.name)
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
            os.fchmod(output.fileno(), 0o644)
        os.replace(temporary, path)
        path.parent.chmod(0o755)
        descriptor = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try: os.fsync(descriptor)
        finally: os.close(descriptor)
    finally:
        if temporary and temporary.exists(): temporary.unlink()
    install_notices(path)
    print('Model downloaded and verified:', SHA)
    return path

if __name__ == '__main__':
    prepare_model()
