"""Reproducible cgroup benchmark. Container must be running as vitrina-v2-ai-bench.
Mount /tmp/vitrina-ai-bench read-only at /fixtures; no network or published ports.
Run from repo root with the AI venv. API at argv[1] is a disposable local store.
"""
import json, os, statistics, subprocess, sys, threading, time, urllib.request
from pathlib import Path
from PIL import Image, ImageOps
D=['docker','--host=unix:///var/run/docker.sock']
env={k:v for k,v in os.environ.items() if k not in ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']}
def docker(*args):return subprocess.check_output(D+list(args),env=env,text=True).strip()
def execute(code):return docker('exec','vitrina-v2-ai-bench','python','-c',code)
root=Path('/tmp/vitrina-ai-bench');root.mkdir(exist_ok=True)
for name in ['shoe-white1.png','coat.jpg']:
 with Image.open('public/images/'+name) as image:
  canvas=Image.new('RGB',(2400,3200),'white');fit=ImageOps.contain(image.convert('RGB'),(2400,3200));canvas.paste(fit,((2400-fit.width)//2,(3200-fit.height)//2));canvas.save(root/(name+'.webp'),'WEBP',quality=92);canvas.close();fit.close()
api=sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:3335'
latencies=[];errors=[];stop=threading.Event()
def probe():
 while not stop.is_set():
  start=time.perf_counter()
  try:
   with urllib.request.urlopen(api+os.environ.get('BENCH_CATALOG_PATH','/api/catalog?mode=demo'),timeout=2) as res:res.read()
   latencies.append((time.perf_counter()-start)*1000)
  except Exception as error:errors.append(str(error))
  stop.wait(.2)
worker=threading.Thread(target=probe);worker.start();time.sleep(2);baseline=latencies[:];latencies.clear()
results=[]
try:
 for name in ['shoe-white1.png','coat.jpg']:
  for mode in ['white','transparent']:
   code=f"import pathlib,urllib.request,time,json;data=pathlib.Path('/fixtures/{name}.webp').read_bytes();start=time.perf_counter();request=urllib.request.Request('http://127.0.0.1:9000/process/{mode}',data=data,headers={{'Content-Type':'image/webp'}});result=urllib.request.urlopen(request,timeout=45).read();print(json.dumps({{'seconds':time.perf_counter()-start,'bytes':len(result)}}))"
   results.append({'fixture':name,'mode':mode,**json.loads(execute(code))})
finally:stop.set();worker.join()
process_memory=execute("import json,pathlib;print(json.dumps({k:v.strip() for k,v in (line.split(':',1) for line in pathlib.Path('/proc/1/status').read_text().splitlines() if line.startswith(('VmRSS:','VmHWM:')))}))")
requested=json.loads(docker('inspect','--format','{{json .HostConfig}}','vitrina-v2-ai-bench'))
limits=execute("import json,pathlib;p=pathlib.Path('/sys/fs/cgroup');print(json.dumps({name:(p/name).read_text() for name in ['memory.max','memory.peak','memory.events','cpu.max','cpu.stat']}))")
def stats(values):return {'n':len(values),'median_ms':round(statistics.median(values),2),'p95_ms':round(sorted(values)[int((len(values)-1)*.95)],2),'max_ms':round(max(values),2)} if values else None
print(json.dumps({'container_image':docker('inspect','--format','{{.Image}}','vitrina-v2-ai-bench'),'results':results,'cgroup':json.loads(limits),'process_memory':json.loads(process_memory),'requested_limits':{k:requested[k] for k in ['Memory','MemorySwap','NanoCpus']},'strict_limits_verified':json.loads(limits)['memory.max'].strip()=='536870912' and json.loads(limits)['cpu.max'].strip()=='50000 100000','catalogue_baseline':stats(baseline),'catalogue_during_ai':stats(latencies),'catalogue_errors':errors,'limits_note':'Check observed cgroup values against requested limits. A parent namespace is not evidence of per-container enforcement.'},indent=2))
