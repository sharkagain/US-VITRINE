#!/usr/bin/env python3
"""Operator-run VPS updater. No env rewrites, volume deletion or automatic DB restore.
Load with git show before checkout so backup precedes code replacement.
"""
import argparse
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

class ReleaseError(RuntimeError): pass

def run(*args, capture=True, env=None):
    result = subprocess.run([str(x) for x in args], text=True,
                            stdout=subprocess.PIPE if capture else None, env=env)
    if result.returncode:
        raise ReleaseError(f'{args[0]}: команда завершилась с кодом {result.returncode}')
    return (result.stdout or '').strip()

def atomic_json(path, value):
    temporary = path.with_suffix('.tmp')
    with open(temporary, 'w', encoding='utf-8') as output:
        os.fchmod(output.fileno(), 0o600)
        json.dump(value, output, ensure_ascii=False, indent=2)
        output.flush(); os.fsync(output.fileno())
    os.replace(temporary, path)
    descriptor=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
    try: os.fsync(descriptor)
    finally: os.close(descriptor)

def file_hash(path): return hashlib.sha256(path.read_bytes()).hexdigest()

def inspect(container): return json.loads(run('docker','inspect',container))[0]

# Only the new AI flag is accessed; credentials and other settings are never read/written.
GATE_JS = """const {DatabaseSync}=require('node:sqlite');const path=require('node:path');
const db=new DatabaseSync(path.join(process.env.DATA_DIR||'/data','store.sqlite'));
db.exec('PRAGMA busy_timeout=5000');
const value=process.argv[1];
if(value==='read'){console.log(JSON.stringify(db.prepare("SELECT value FROM settings WHERE key='ai_internal_enabled'").get()?.value??null));}
else if(value==='restore-null'){db.prepare("DELETE FROM settings WHERE key='ai_internal_enabled'").run();}
else {if(!['0','1'].includes(value))throw Error('Invalid AI gate');db.prepare("INSERT INTO settings(key,value) VALUES('ai_internal_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(value);}
db.close();"""

SABY_GATE_JS = """const {DatabaseSync}=require('node:sqlite');const path=require('node:path');
const db=new DatabaseSync(path.join(process.env.DATA_DIR||'/data','store.sqlite'));db.exec('PRAGMA busy_timeout=5000');
const row=db.prepare("SELECT value FROM settings WHERE key='saby_config'").get();
const c=row?JSON.parse(row.value):{};c.enabled=false;c.paused=true;
db.prepare("INSERT INTO settings(key,value) VALUES('saby_config',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(c));
if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='saby_runs'").get())db.exec("UPDATE saby_runs SET status='paused' WHERE status='running'");db.close();"""

# Stream every named file; don't print manifest names or contents.
VERIFY_BACKUP_JS=r'''
const {readFileSync,createReadStream,lstatSync}=require('node:fs');
const {join}=require('node:path');
const {createHash}=require('node:crypto');
const dir=process.argv[1];
(async()=>{
 const data=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
 if (!/^[a-f0-9]{64}$/.test(data.hashes?.['store.sqlite'])) throw Error('SQLite hash missing');
 for (const [file,expected] of Object.entries(data.hashes)) {
   if (!/^(?:store\.sqlite|uploads\/[a-zA-Z0-9._-]+)$/.test(file) ||
       !/^[a-f0-9]{64}$/.test(expected)) throw Error('Invalid manifest entry');
   const p=join(dir,file);
   if (!lstatSync(p).isFile()) throw Error('Not a regular file');
   const h=createHash('sha256');
   for await (const chunk of createReadStream(p)) h.update(chunk);
   if (h.digest('hex')!==expected) throw Error('Hash mismatch');
 }
})().catch(err=>{console.error(err.message);process.exit(1)});
'''

class Release:
    def __init__(self, project=None):
        self.repo = Path(run('git','rev-parse','--show-toplevel')).resolve()
        os.chdir(self.repo)
        self.directory = Path(run('git','rev-parse','--path-format=absolute','--git-common-dir'))/'vitrina-release'
        self.directory.mkdir(mode=0o700, exist_ok=True)
        self.lock = open(self.directory/'lock','w')
        try: fcntl.flock(self.lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError: raise ReleaseError('Другое обновление уже выполняется')
        self.state_path = self.directory/'last.json'
        self.override = self.directory/'runtime.json'
        self.project = project
        self.files = []
        self.state = None
        self.changed_code = False
        self.activated = False
        self.app_changed = False

    def discover(self):
        candidates=[]
        for cid in run('docker','ps','-q','--filter','label=com.docker.compose.service=app').split():
            value=inspect(cid);labels=value['Config'].get('Labels') or {}
            if Path(labels.get('com.docker.compose.project.working_dir','/nonexistent')).resolve()!=self.repo: continue
            if self.project and labels.get('com.docker.compose.project')!=self.project: continue
            candidates.append((cid,value,labels))
        if len(candidates)!=1:
            raise ReleaseError('Нужен ровно один работающий app текущего каталога. Проверьте путь проекта и --project; новые volumes не создавались.')
        cid,value,labels=candidates[0]
        self.project=labels['com.docker.compose.project']
        configs=labels.get('com.docker.compose.project.config_files','').split(',')
        self.files=[str(Path(f).resolve()) for f in configs if f and Path(f).name!='compose.ai.yaml' and not Path(f).resolve().is_relative_to(self.directory)]
        if not self.files or any(not Path(f).is_file() for f in self.files):
            raise ReleaseError('Не найдены исходные Compose-файлы работающего магазина')
        return cid,value

    def compose(self, ai, *args, override=True, capture=True):
        command=['docker','compose','--project-directory',str(self.repo),'-p',self.project]
        for file in self.files: command+=['-f',file]
        if ai: command+=['-f',str(self.repo/'compose.ai.yaml'),'--profile','ai']
        if override: command+=['-f',str(self.override)]
        return run(*command,*args,capture=capture,env={**os.environ,'COMPOSE_PARALLEL_LIMIT':'1'})

    def container(self, service):
        ids=run('docker','ps','-aq','--filter',f'label=com.docker.compose.project={self.project}',
                '--filter',f'label=com.docker.compose.service={service}').split()
        if len(ids)>1: raise ReleaseError(f'Несколько контейнеров {service}; требуется ручная проверка')
        return ids[0] if ids else None

    def save(self, status):
        self.state['status']=status
        atomic_json(self.state_path,self.state)

    def runtime(self, app_image, ai_image, url, mode, commit, credential_file=None, illustration=None):
        services={'app':{'image':app_image,'environment':{'AI_SERVICE_URL':url,'AI_USAGE_MODE':mode},
                         'labels':{'com.vitrina.release.commit':commit}}}
        if credential_file:
            services['app']['environment']['SABY_CREDENTIAL_FILE']='/run/secrets/vitrina-saby.json'
            services['app']['volumes']=[{'type':'bind','source':credential_file,'target':'/run/secrets/vitrina-saby.json','read_only':True,'bind':{'create_host_path':False}}]
        if illustration is not None:
            services['app']['environment'].update({
                'ASTRA_ADMIN_ILLUSTRATIONS': illustration['admin'],
                'ASTRA_BUYER_ILLUSTRATIONS': illustration['buyer'],
            })
            if illustration.get('build_private'):
                services['app']['build']={'args':{
                    'VITE_ASTRA_ILLUSTRATION_PILOT':'1',
                    'VITE_ASTRA_LAB_CATEGORY_PROFILES':'1',
                    'VITE_ASTRA_BUYER_ILLUSTRATIONS':'0',
                }}
        if ai_image: services['background']={'image':ai_image}
        atomic_json(self.override,{'services':services})

    def healthy(self, service, timeout=180):
        deadline=time.monotonic()+timeout
        while time.monotonic()<deadline:
            cid=self.container(service)
            if cid:
                value=inspect(cid)['State']
                if value.get('OOMKilled') or value.get('Status') in ['exited','dead'] or value.get('Health',{}).get('Status')=='unhealthy':
                    raise ReleaseError(f'{service}: контейнер не прошёл healthcheck/OOM')
                if value.get('Running') and value.get('Health',{}).get('Status')=='healthy': return cid
            time.sleep(2)
        raise ReleaseError(f'{service}: таймаут готовности')

    def gate(self, cid, value):
        return run('docker','exec',cid,'node','-e',GATE_JS,value)

    def check_clean(self):
        if run('git','status','--porcelain','--untracked-files=no'):
            raise ReleaseError('Есть изменения отслеживаемых файлов. Они не будут перезаписаны; сначала сохраните их.')

    @staticmethod
    def mounts(value):
        return {m['Destination']:(m['Type'],m.get('Name') or m['Source'])
                for m in value['Mounts'] if m['Destination'] in ['/data','/backups']}

    def update(self, target, with_ai=True, credential_file=None, preserve_ai=False, private_360=False):
        self.check_clean()
        for executable in ['docker','git','python3','curl']:
            if not shutil.which(executable): raise ReleaseError(f'Не найден {executable}')
        run('docker','info', '--format','{{.ServerVersion}}')
        run('docker','compose','version')
        cid,current=self.discover()
        if target is None:
            run('git','fetch','origin','work')
            target='FETCH_HEAD'
        target=run('git','rev-parse','--verify',f'{target}^{{commit}}')
        operator=self.directory/'operator.py'
        operator_temp=operator.with_suffix('.tmp')
        with open(operator_temp,'w',encoding='utf-8') as output:
            os.fchmod(output.fileno(),0o700)
            output.write(run('git','show',f'{target}:scripts/release.py')+'\n')
            output.flush();os.fsync(output.fileno())
        os.replace(operator_temp,operator)
        previous=run('git','rev-parse','HEAD')
        if private_360:
            try: run('git','merge-base','--is-ancestor',previous,target)
            except ReleaseError:
                raise ReleaseError('Приватный релиз не содержит текущую версию. Сначала объедините изменения.') from None
        previous_credentials=next((m['Source'] for m in current['Mounts'] if m['Destination']=='/run/secrets/vitrina-saby.json' and m['Type']=='bind'),None)
        credential_file=credential_file or previous_credentials
        if credential_file:
            secret=Path(credential_file)
            if not secret.is_absolute() or secret.is_symlink() or secret.resolve().is_relative_to(self.repo): raise ReleaseError('Файл СБИС должен находиться вне репозитория, без symlink')
            info=secret.stat()
            if not secret.is_file() or info.st_mode & 0o077 or info.st_uid!=1000 or info.st_size>16384: raise ReleaseError('Файл СБИС: требуется обычный файл, владелец UID 1000, права 0600, не более 16 KiB')
            try:
                values=json.loads(secret.read_text())
                if set(values)!={'app_client_id','app_secret','secret_key'} or any(not isinstance(v,str) or not v or len(v)>4096 for v in values.values()): raise ValueError()
            except (ValueError,TypeError): raise ReleaseError('Неверная структура серверного файла СБИС')
        # Never checkout a changed base configuration over a running shop.
        for file in [*map(Path,self.files),self.repo/'Caddyfile']:
            if file.is_file() and file.is_relative_to(self.repo):
                relative=str(file.relative_to(self.repo))
                tracked=run('git','ls-files','--',relative)
                if tracked and run('git','hash-object',file)!=run('git','rev-parse',f'{target}:{relative}'):
                    raise ReleaseError(f'{relative} меняется в релизе. Требуется отдельная проверка конфигурации; обновление отменено.')
        mounts=self.mounts(current)
        if set(mounts)!={'/data','/backups'}: raise ReleaseError('Не подтверждены постоянные /data и /backups')
        schema=run('docker','exec',cid,'node','-e',"const {DatabaseSync}=require('node:sqlite');const path=require('node:path');const d=new DatabaseSync(path.join(process.env.DATA_DIR||'/data','store.sqlite'),{readOnly:true});console.log(d.prepare('PRAGMA user_version').get().user_version);d.close()")
        if schema!='3': raise ReleaseError('Автоматический откат рассчитан на существующую SQLite v3. База не изменялась.')
        size=int(run('docker','exec',cid,'du','-sk','/data').split()[0])*1024
        available=int(run('docker','exec',cid,'node','-e',"const s=require('node:fs').statfsSync('/backups');console.log(Number(s.bavail)*Number(s.bsize))"))
        if shutil.disk_usage(self.repo).free < size+6*1024**3 or available < size+1024**3:
            raise ReleaseError('Недостаточно места для backup и сборок (нужен размер /data + запас 6 GiB).')
        meminfo=dict(line.split(':',1) for line in Path('/proc/meminfo').read_text().splitlines())
        if int(meminfo['MemAvailable'].split()[0]) < 768*1024:
            raise ReleaseError('Доступно меньше 768 MiB RAM. Магазин не изменён.')
        env_values=dict(entry.split('=',1) for entry in current['Config'].get('Env',[]) if '=' in entry)
        bg_id=self.container('background');bg=inspect(bg_id) if bg_id else None
        if preserve_ai: with_ai=bool(bg and bg['State'].get('Running')) and not private_360
        stamp=time.strftime('%Y%m%dT%H%M%SZ',time.gmtime())+f'-{os.getpid()}'
        self.state={'previous_commit':previous,'previous_branch':run('git','branch','--show-current'),
                    'project':self.project,'files':self.files,'target':target,'env_hash':file_hash(self.repo/'.env'),
                    'previous_app_image':current['Image'],'previous_ai_url':env_values.get('AI_SERVICE_URL',''),
                    'previous_ai_mode':env_values.get('AI_USAGE_MODE','off'),'previous_credentials':previous_credentials,'credential_file':credential_file,'with_ai':with_ai,
                    'previous_illustration':{'admin': env_values.get('ASTRA_ADMIN_ILLUSTRATIONS','0'), 'buyer': env_values.get('ASTRA_BUYER_ILLUSTRATIONS','0')},
                    'previous_gate':json.loads(self.gate(cid,'read')),
                    'previous_bg_image':bg['Image'] if bg else None,
                    'previous_bg_running':bool(bg and bg['State'].get('Running')),
                    'mounts':mounts,'app_image':f'vitrina-us:release-{stamp}',
                    'ai_image':f'vitrina-ai:release-{stamp}' if with_ai else (bg['Image'] if bg else None),'stamp':stamp}
        # Pin old images before builds overwrite any tags. Never prune images/volumes.
        run('docker','image','tag',current['Image'],f'vitrina-us:rollback-{stamp}')
        if bg: run('docker','image','tag',bg['Image'],f'vitrina-ai:rollback-{stamp}')
        print('Создаём online backup SQLite и всех фотографий…',flush=True)
        backup=run('docker','exec',cid,'node','--import','tsx','scripts/backup.ts').splitlines()[-1]
        if not backup.startswith('/backups/') or '\n' in backup: raise ReleaseError('Не подтверждён путь резервной копии')
        run('docker','exec',cid,'test','-f',backup+'/manifest.json')
        if private_360:
            run('docker','exec',cid,'node','-e',VERIFY_BACKUP_JS,backup)
        self.state['backup']=backup
        if self.state_path.exists():
            history=self.directory/'history';history.mkdir(exist_ok=True,mode=0o700)
            shutil.copy2(self.state_path,history/f'{stamp}.json')
        self.save('prepared')
        try:
            run('git','switch','--detach',target)
            self.changed_code=True
            if with_ai: run(sys.executable,'ai/download-model.py',capture=False)
            use_ai=with_ai or bool(bg and bg['State'].get('Running'))
            self.runtime(self.state['app_image'],self.state['ai_image'] if use_ai else None,'http://background:9000' if with_ai and not preserve_ai else self.state['previous_ai_url'],'internal-test' if with_ai and not preserve_ai else self.state['previous_ai_mode'],target,credential_file,
                         {'admin':'1','buyer':'0','build_private':True} if private_360 else None)
            self.compose(use_ai,'config','-q')
            self.compose(use_ai,'build',*(['app','background'] if with_ai else ['app']),capture=False)
            if file_hash(self.repo/'.env')!=self.state['env_hash']: raise ReleaseError('.env изменён сторонним процессом; активация отменена')
            self.activated=True
            if with_ai:
                if not preserve_ai: self.gate(cid,'0')
                self.compose(True,'up','-d','--no-deps','--no-build','--pull','never','--force-recreate','background',capture=False)
                self.healthy('background')
                self.compose(True,'exec','-T','background','python','/service/check_limits.py',capture=False)
            self.app_changed=True
            self.compose(use_ai,'up','-d','--no-deps','--no-build','--pull','never','--force-recreate','app',capture=False)
            new=self.healthy('app')
            if self.mounts(inspect(new))!=mounts: raise ReleaseError('Изменились источники /data или /backups; выполняется откат')
            run('docker','exec',new,'node','-e',"fetch('http://127.0.0.1:3000/api/health').then(async r=>{if(!r.ok||!(await r.json()).ok)process.exit(1)}).catch(()=>process.exit(1))")
            if private_360:
                env=dict(v.split('=',1) for v in inspect(new)['Config'].get('Env',[]) if '=' in v)
                if (env.get('ASTRA_ADMIN_ILLUSTRATIONS'),env.get('ASTRA_BUYER_ILLUSTRATIONS'))!=('1','0'):
                    raise ReleaseError('Не подтверждены приватный режим 360° и отключённая витрина')
            public=run('docker','exec',new,'node','-e',"console.log(process.env.PUBLIC_URL||'')")
            if not public.startswith('https://'): raise ReleaseError('Production PUBLIC_URL должен оставаться HTTPS')
            public_result=run('curl','--fail','--silent','--show-error','--retry','3','--max-time','15',public.rstrip('/')+'/api/health')
            try:
                if json.loads(public_result).get('ok') is not True: raise ValueError('not healthy')
            except (ValueError,AttributeError): raise ReleaseError('Публичный HTTPS API health не подтверждён')
            if with_ai and not preserve_ai: self.gate(new,'1')
            self.save('active')
            print('Обновлено. '+('ИИ включён; публикация обработанных фото разрешена.' if with_ai and not preserve_ai else 'Прежнее состояние ИИ сохранено.')+' Backup:',backup,flush=True)
        except BaseException:
            print('Обновление не завершено. Восстанавливаем прежний код/образы; SQLite и фото не откатываются.',file=sys.stderr,flush=True)
            try:
                self.restore(automatic=True)
            except BaseException as rollback_error:
                try: self.save('rollback_failed')
                except OSError: pass
                print('АВТООТКАТ НЕ ПОДТВЕРЖДЁН:',str(rollback_error),file=sys.stderr)
                print('Повторите через сохранённый .git/vitrina-release/operator.py rollback.',file=sys.stderr)
            raise
        # The health checks and backup must finish before the first photo
        # change. Scan failures are reported without rolling back a healthy app.
        if preserve_ai and not private_360:
            print('Проверяем все ракурсы товаров. Магазин уже работает.',flush=True)
            run('docker','exec',new,'node','--import','tsx','scripts/audit-gallery.mjs','--apply',capture=False)

    def load(self):
        self.state=json.loads(self.state_path.read_text())
        self.project=self.state['project'];self.files=self.state['files']

    def restore(self, automatic=False):
        if not self.state: self.load()
        s=self.state
        if s['status']=='rolled_back': print('Откат уже выполнен.');return
        run('docker','image','inspect',s['previous_app_image'])
        if s['previous_bg_running']: run('docker','image','inspect',s['previous_bg_image'])
        if not automatic: self.check_clean()
        # Stop only this project's AI. No down, rm -v or DB/files restoration.
        if self.activated or not automatic:
            bg=self.container('background')
            if bg: run('docker','stop','--time','45',bg)
        run('git','switch','--detach',s['previous_commit'])
        self.runtime(s['previous_app_image'],s['previous_bg_image'] if s['previous_bg_running'] else None,
                     s['previous_ai_url'],s['previous_ai_mode'],s['previous_commit'],s.get('previous_credentials'),s.get('previous_illustration'))
        if self.activated or not automatic:
            if s['previous_bg_running']:
                self.compose(True,'up','-d','--no-deps','--no-build','--pull','never','--force-recreate','background',capture=False)
                self.healthy('background')
            if self.app_changed or not automatic:
                self.compose(s['previous_bg_running'],'up','-d','--no-deps','--no-build','--pull','never','--force-recreate','app',capture=False)
            cid=self.healthy('app')
            self.gate(cid,'restore-null' if s['previous_gate'] is None else s['previous_gate'])
        branch=s.get('previous_branch')
        if branch and run('git','rev-parse',branch)==s['previous_commit']: run('git','switch',branch)
        self.save('rolled_back')
        print('Прежняя версия восстановлена. Все текущие товары и фото сохранены. Backup:',s['backup'],flush=True)

    def disable_saby(self):
        cid,_=self.discover()
        run('docker','exec',cid,'node','-e',SABY_GATE_JS)
        print('СБИС остановлен: автоматические циклы выключены, очередь на паузе. Магазин и ИИ не отключены.')

    def disable(self):
        self.load()
        if self.state['status'] not in ['active','ai_disabled']: raise ReleaseError('Нет активного управляемого релиза')
        cid=self.container('app')
        bg=self.container('background')
        try:
            if not cid: raise ReleaseError('Контейнер app не найден')
            self.gate(cid,'0')
        finally:
            if bg: run('docker','stop','--time','45',bg)
        self.save('ai_disabled')
        print('ИИ выключен без перезапуска app; магазин и фотографии сохранены.')

    def enable(self):
        self.load()
        if self.state['status'] not in ['active','ai_disabled']: raise ReleaseError('Сначала выполните update-ai-internal')
        if not self.state.get('ai_image'): raise ReleaseError('Образ ИИ ещё не подготовлен. Выполните update-ai-internal')
        self.check_clean()
        if run('git','rev-parse','HEAD') != self.state['target']: raise ReleaseError('Checkout не соответствует управляемому релизу; сначала выполните update-ai-internal')
        run(sys.executable,'ai/download-model.py',capture=False)
        try:
            self.compose(True,'up','-d','--no-deps','--no-build','--pull','never','background',capture=False)
            self.healthy('background')
            self.compose(True,'exec','-T','background','python','/service/check_limits.py',capture=False)
            self.gate(self.healthy('app'),'1');self.save('active')
        except BaseException:
            self.disable();raise
        print('Локальный ИИ включён; app не перезапускался.')

    def repair_tiger_gallery(self, target):
        if not target or not re.fullmatch(r'[0-9a-f]{40}',target):
            raise ReleaseError('Для замены фото нужен SHA установленного релиза.')
        state=json.loads(self.state_path.read_text())
        if state['status']!='active' or state['target']!=target or run('git','rev-parse','HEAD')!=target:
            raise ReleaseError('Не подтверждено успешное обновление; фото не менялись.')
        cid,_=self.discover()
        run('docker','exec',cid,'node','scripts/repair-tiger-gallery.mjs','--apply',capture=False)

    def status(self):
        self.discover()
        self.compose(False,'ps',override=False,capture=False)
        ids=run('docker','ps','-q','--filter',f'label=com.docker.compose.project={self.project}').split()
        if ids: run('docker','stats','--no-stream',*ids,capture=False)
        if self.state_path.exists():
            value=json.loads(self.state_path.read_text())
            print('Релиз:',value['status'],'; commit:',value['target'],'; backup:',value['backup'])
            bg=self.container('background')
            if value['status'] in ['active','ai_disabled'] and bg and inspect(bg)['State'].get('Running'):
                self.compose(True,'exec','-T','background','python','/service/check_limits.py',override=False,capture=False)

def interrupted(signum, _frame):
    raise ReleaseError(f'Прервано сигналом {signum}')

def main():
    for name in ['SIGINT','SIGTERM','SIGHUP']:
        signal.signal(getattr(signal,name),interrupted)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['update','update-3','update-ai-internal','disable-ai','enable-ai-internal','disable-saby','rollback','status','repair-tiger-gallery'])
    parser.add_argument('--target',default=None)
    parser.add_argument('--private-360',action='store_true')
    parser.add_argument('--saby-credentials',default=None)
    parser.add_argument('--project',default=os.environ.get('COMPOSE_PROJECT_NAME'))
    args=parser.parse_args()
    try:
        release=Release(args.project)
        if args.private_360 and args.action!='update-3':
            raise ReleaseError('Флаг --private-360 допускается только для update-3')
        if args.action in ['update','update-3','update-ai-internal']:
            if args.action=='update-3' and (not args.target or not re.fullmatch(r'[0-9a-f]{40}',args.target)):
                raise ReleaseError('Для update-3 нужен точный 40-символьный SHA проверенного релиза')
            release.update(args.target,args.action=='update-ai-internal',args.saby_credentials,preserve_ai=args.action=='update-3', private_360=args.private_360)
        elif args.action=='disable-saby': release.disable_saby()
        elif args.action=='disable-ai': release.disable()
        elif args.action=='enable-ai-internal': release.enable()
        elif args.action=='repair-tiger-gallery': release.repair_tiger_gallery(args.target)
        elif args.action=='rollback': release.restore()
        else: release.status()
    except (Exception,KeyboardInterrupt) as error:
        print('ОШИБКА:',str(error),file=sys.stderr)
        print('Тома и SQLite не удалялись. Проверьте status/логи; backup не восстанавливается автоматически поверх текущих данных.',file=sys.stderr)
        return 1
    return 0

if __name__=='__main__': sys.exit(main())
