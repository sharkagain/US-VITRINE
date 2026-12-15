"""Separate-process RSS comparison on repository demo photos; no production/VPS claims.
Run from repo root: MODEL_PATH=ai/models/u2netp.onnx python ai/benchmark-v22.py
"""
import importlib.util,io,json,os,platform,resource,subprocess,sys,tempfile,time
from pathlib import Path
if len(sys.argv)>1 and sys.argv[1]=='--child':
 module,file,out=sys.argv[2:];spec=importlib.util.spec_from_file_location('pipeline',module);p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p);p.session=p.load_model();data=Path(file).read_bytes();start=time.perf_counter();cpu=time.process_time();result=p.process(data,'transparent');Path(out).write_bytes(result)
 print(json.dumps({'seconds':time.perf_counter()-start,'cpu_seconds':time.process_time()-cpu,'peak_rss_mib':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,'bytes':len(result)}));sys.exit()
from PIL import Image,ImageOps
root=Path('docs/screenshots/v2.2/quality');root.mkdir(parents=True,exist_ok=True)
records=[]
with tempfile.TemporaryDirectory() as temp:
 old=Path(temp)/'legacy.py';old.write_bytes(subprocess.check_output(['git','show','41002d5:ai/service.py']))
 for name,dims in [(n,(2400,3200)) for n in ['coat.jpg','jacket.jpg','shirt.jpg','shoe-white1.png']]+[('shirt.jpg',(3200,3200))]:
  # Resolution stress fixture, not a claim that the source contains real 3200px detail.
  with Image.open(Path('public/images')/name) as image:
   rgba=image.convert('RGBA');white=Image.new('RGBA',image.size,'white');white.alpha_composite(rgba);fit=ImageOps.contain(white.convert('RGB'),dims);canvas=Image.new('RGB',dims,'white');canvas.paste(fit,((dims[0]-fit.width)//2,(dims[1]-fit.height)//2));canvas.save(Path(temp)/'input.webp','WEBP',quality=92);canvas.resize((780,1040)).save(root/f'{Path(name).stem}-original{"-square" if dims[0]==3200 else ""}.webp','WEBP',quality=92);fit.close();canvas.close()
  for label,module in ([('before',old),('after',Path('ai/service.py'))] if dims[0]==2400 else [('after',Path('ai/service.py'))]):
   output=root/f'{Path(name).stem}-{label}{"-square" if dims[0]==3200 else ""}-a3.webp'
   env={**os.environ,'OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1','MKL_NUM_THREADS':'1','MALLOC_ARENA_MAX':'2','MODEL_PATH':str(Path('ai/models/u2netp.onnx').resolve()),'PYTHONPATH':str(Path('ai').resolve())}
   run=subprocess.run([sys.executable,__file__,'--child',str(module),str(Path(temp)/'input.webp'),str(output)],env=env,capture_output=True,text=True,check=True)
   result=json.loads(run.stdout);records.append({'photo':name,'pipeline':label,'pixels':list(dims),**result})
   with Image.open(output) as image:image.thumbnail((780,1040));image.save(output,'WEBP',quality=92)
report={'platform':platform.platform(),'onnx_threads':1,'model_sha256':'309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8','measurements':records,'conditions':'Host Linux RSS per fresh process; repository demo photos letterboxed/upscaled to 2400x3200 plus a 3200x3200 stress case. CPU quota 0.5 and 512 MiB cgroup are NOT enforced by this host benchmark; no production VPS or real iPhone/customer photos used.'}
Path('docs/v2.2').mkdir(exist_ok=True,parents=True);Path('docs/v2.2/benchmark-host.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2))
