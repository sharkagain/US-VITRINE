"""Run from repo root: MODEL_PATH=... python ai/benchmark.py [optional API base]."""
import io, json, os, platform, resource, sys, time, urllib.request
from pathlib import Path
from PIL import Image
import service
service.session = service.load_model()
results=[]
output=Path(os.environ.get('BENCH_OUTPUT','/tmp/vitrina-ai-bench')); output.mkdir(parents=True,exist_ok=True)
for file in ['public/images/shoe-white1.png','public/images/coat.png']:
    if not Path(file).exists():
        file=next(str(p) for p in Path('public/images').iterdir() if 'coat' in p.name)
    with Image.open(file) as im:
        photo=im.convert('RGB'); photo.thumbnail((2400,3200))
        large=photo.resize((2400,3200)); payload=io.BytesIO();large.save(payload,'WEBP',quality=92)
        large.close(); photo.close(); im.close()
    for mode in ['white','transparent']:
        samples=[]
        for _ in range(3):
            cpu=time.process_time(); start=time.perf_counter()
            result=service.process(payload.getvalue(),mode)
            samples.append({'seconds':round(time.perf_counter()-start,3),'cpu_seconds':round(time.process_time()-cpu,3)})
        Path(output/f'{Path(file).stem}-{mode}.webp').write_bytes(result)
        with Image.open(io.BytesIO(result)) as processed:
            alpha=processed.getchannel('A').getextrema() if 'A' in processed.getbands() else None
            processed.close()
        results.append({'input':file,'pixels':[2400,3200],'mode':mode,'samples':samples,'alpha_range':alpha,'output_bytes':len(result),'process_peak_mib':round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1)})
print(json.dumps({'platform':platform.platform(),'model_sha256':service.MODEL_SHA256,'onnx_threads':1,'results':results,'note':'Host process measurements, not Docker CPU/memory enforcement or production VPS certification.'},ensure_ascii=False,indent=2))
