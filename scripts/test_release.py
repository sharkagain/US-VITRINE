"""Real temporary git history + mocked Docker/curl. Never starts/deploys containers."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('release',Path(__file__).with_name('release.py'))
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
ORIGINAL_RUN=release.run
SOURCE=Path(release.__file__).resolve().read_text()

class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.old_cwd=Path.cwd();self.temporary=tempfile.TemporaryDirectory();self.root=Path(self.temporary.name);os.chdir(self.root)
        for args in [('init','-b','work'),('config','user.email','fixture@example.test'),('config','user.name','Fixture')]:
            subprocess.run(['git',*args],check=True,capture_output=True)
        (self.root/'compose.yaml').write_text('services: {app: {image: old}}\n')
        (self.root/'Caddyfile').write_text('unchanged TLS config\n')
        (self.root/'.gitignore').write_text('.env\nai/models/\n')
        (self.root/'.env').write_text('TELEGRAM_BOT_TOKEN=unchanged-fixture\n')
        subprocess.run(['git','add','.'],check=True);subprocess.run(['git','commit','-qm','old'],check=True)
        self.old=ORIGINAL_RUN('git','rev-parse','HEAD')
        (self.root/'scripts').mkdir();(self.root/'scripts/release.py').write_text(SOURCE);
        (self.root/'ai').mkdir();(self.root/'ai/download-model.py').write_text("from pathlib import Path\np=Path('ai/models/u2netp.onnx');p.parent.mkdir(exist_ok=True);p.write_bytes(b'test-only')\n")
        (self.root/'compose.ai.yaml').write_text('services: {background: {image: ai}}\n')
        subprocess.run(['git','add','.'],check=True);subprocess.run(['git','commit','-qm','new'],check=True)
        self.target=ORIGINAL_RUN('git','rev-parse','HEAD');ORIGINAL_RUN('git','switch','--detach',self.old)
        self.events=[];self.fail=None;self.app_new=False;self.background=False;self.gate=None
        self.fake_mounts=[{'Destination':'/data','Type':'volume','Name':'existing_data'},{'Destination':'/backups','Type':'volume','Name':'existing_backups'}]
        self.patches=[patch.object(release,'run',side_effect=self.command),patch.object(release.shutil,'which',side_effect=lambda name: '/fixture/'+name),patch.object(release.shutil,'disk_usage',return_value=type('Disk',(),{'free':30*1024**3})())]
        for item in self.patches:item.start()
        self.updater=release.Release()
    def tearDown(self):
        self.updater.lock.close()
        for item in reversed(self.patches):item.stop()
        os.chdir(self.old_cwd);self.temporary.cleanup()
    def command(self,*args,**kwargs):
        args=list(map(str,args));self.events.append(args)
        if args[0]=='git' or args[0]==release.sys.executable:return ORIGINAL_RUN(*args,**kwargs)
        if args[0]=='curl':
            if self.fail=='public':return '{"ok":false}'
            return '{"ok":true}'
        self.assertEqual(args[0],'docker')
        if args[1]=='inspect':
            bg=args[-1]=='bg';new=self.app_new and not bg
            illustration=[] if not new else [f'{k}={v}' for k,v in json.loads(self.updater.override.read_text())['services']['app']['environment'].items() if k.startswith('ASTRA_')]
            return json.dumps([{'Image':'sha256:background' if bg else 'sha256:new' if new else 'sha256:old',
                'Config':{'Labels':{'com.docker.compose.project.working_dir':str(self.root),'com.docker.compose.project':'existing_project','com.docker.compose.project.config_files':str(self.root/'compose.yaml')},'Env':['AI_SERVICE_URL=','AI_USAGE_MODE=off','TELEGRAM_BOT_TOKEN=never-stored']+illustration},
                'Mounts':self.fake_mounts,'State':{'Running':True,'Status':'running','Health':{'Status':'healthy'}}}])
        if args[1]=='ps':
            service=next((x for x in args if 'compose.service=' in x),'')
            if 'background' in service:return 'bg' if self.background else ''
            return 'app'
        if args[1]=='exec':
            if 'du' in args:return '1024\t/data'
            if 'test' in args:return ''
            if 'scripts/backup.ts' in args:return '/backups/20261215-test'
            if '-e' in args:
                code=args[args.index('-e')+1]
                if 'PRAGMA user_version' in code:return '3'
                if 'statfsSync' in code:return str(30*1024**3)
                if code==release.GATE_JS:
                    if args[-1]=='read':return json.dumps(self.gate)
                    self.gate=None if args[-1]=='restore-null' else args[-1];return ''
                if 'PUBLIC_URL' in code:return 'https://existing.example.test'
                return ''
        if args[1]=='compose':
            if 'build' in args and self.fail=='build':raise release.ReleaseError('simulated build failure')
            if 'check_limits.py' in ' '.join(args) and self.fail=='limits':raise release.ReleaseError('strict cgroup failed')
            if 'up' in args:
                if args[-1]=='background':self.background=True
                if args[-1]=='app':
                    override=json.loads(self.updater.override.read_text());self.app_new=override['services']['app']['image']!='sha256:old'
            return ''
        if args[1]=='stop':self.background=False
        return ''
    def test_private_rollout_keeps_background_and_public_off(self):
        self.background=True
        self.updater.update(self.target,False,preserve_ai=True,private_360=True)
        app=json.loads(self.updater.override.read_text())['services']['app']
        self.assertEqual(app['environment']['ASTRA_ADMIN_ILLUSTRATIONS'],'1')
        self.assertEqual(app['environment']['ASTRA_BUYER_ILLUSTRATIONS'],'0')
        self.assertEqual(app['build']['args']['VITE_ASTRA_BUYER_ILLUSTRATIONS'],'0')
        self.assertTrue(any(release.VERIFY_BACKUP_JS in cmd for cmd in self.events))
        self.assertFalse(any('background' in cmd and ('up' in cmd or 'build' in cmd) for cmd in self.events))
        self.assertTrue(self.background)
        self.updater.restore()
        env=json.loads(self.updater.override.read_text())['services']['app']['environment']
        self.assertEqual(env['ASTRA_ADMIN_ILLUSTRATIONS'],'0')
        self.assertEqual(env['ASTRA_BUYER_ILLUSTRATIONS'],'0')
    def test_update_disable_without_app_restart_and_manual_rollback(self):
        self.updater.update(self.target)
        self.assertTrue(self.app_new);self.assertEqual(self.gate,'1')
        state=json.loads(self.updater.state_path.read_text())
        self.assertEqual(state['status'],'active');self.assertNotIn('never-stored',json.dumps(state))
        backup=next(i for i,e in enumerate(self.events) if 'scripts/backup.ts' in e)
        checkout=next(i for i,e in enumerate(self.events) if e[:3]==['git','switch','--detach'] and self.target in e)
        self.assertLess(backup,checkout)
        before=sum('up' in e and e[-1]=='app' for e in self.events)
        self.updater.disable();self.assertEqual(self.gate,'0');self.assertFalse(self.background)
        self.assertEqual(before,sum('up' in e and e[-1]=='app' for e in self.events))
        self.updater.enable();self.assertEqual(self.gate,'1');self.assertTrue(self.background)
        self.assertEqual(before,sum('up' in e and e[-1]=='app' for e in self.events))
        self.updater.restore();self.assertFalse(self.app_new);self.assertIsNone(self.gate)
        self.assertEqual(ORIGINAL_RUN('git','rev-parse','HEAD'),self.old)
        self.assertEqual((self.root/'.env').read_text(),'TELEGRAM_BOT_TOKEN=unchanged-fixture\n')
        self.assertTrue((self.updater.directory/'operator.py').exists())
        self.assertFalse((self.root/'scripts/release.py').exists())
        self.assertFalse(any('down' in e or ('volume' in e and 'rm' in e) for e in self.events))
    def test_update_app_only_does_not_download_or_start_ai(self):
        self.updater.update(self.target,with_ai=False)
        self.assertTrue(self.app_new);self.assertFalse(self.background)
        self.assertFalse(any('ai/download-model.py' in e for e in self.events))
        self.assertFalse(any('build' in e and 'background' in e for e in self.events))
        self.assertEqual((self.root/'.env').read_text(),'TELEGRAM_BOT_TOKEN=unchanged-fixture\n')
        self.updater.restore();self.assertFalse(self.app_new)

    def test_update_3_keeps_ai_off_when_background_is_not_running(self):
        self.updater.update(self.target,with_ai=False,preserve_ai=True)
        photos=next(i for i,e in enumerate(self.events) if 'scripts/audit-gallery.mjs' in e)
        public=next(i for i,e in enumerate(self.events) if e[0]=='curl')
        self.assertGreater(photos,public)
        self.assertIn('--apply',self.events[photos])
        self.assertTrue(self.app_new);self.assertFalse(self.background)
        self.assertFalse(any('build' in e and 'background' in e for e in self.events))
        self.assertFalse(any('ai/download-model.py' in e for e in self.events))

    def test_update_3_refreshes_running_ai_without_overwriting_gate_or_mode(self):
        self.background=True;self.gate='0'
        self.updater.update(self.target,with_ai=False,preserve_ai=True)
        self.assertTrue(self.app_new);self.assertTrue(self.background)
        self.assertEqual(self.gate,'0')
        self.assertTrue(any('build' in e and 'background' in e for e in self.events))
        self.assertFalse(any(release.GATE_JS in e and e[-1] != 'read' for e in self.events))
        current=json.loads(self.updater.override.read_text())['services']['app']
        self.assertEqual(current['environment']['AI_USAGE_MODE'],'off')
        self.updater.restore()
        self.assertTrue(self.background);self.assertFalse(self.app_new);self.assertEqual(self.gate,'0')

    def test_saby_secret_mount_is_read_only_and_previous_binding_is_restored(self):
        with tempfile.TemporaryDirectory() as external:
            secret=Path(external)/'saby.json'
            secret.write_text(json.dumps({'app_client_id':'synthetic-id','app_secret':'synthetic-secret','secret_key':'synthetic-key'}))
            secret.chmod(0o600)
            previous=str(Path(external)/'previous.json')
            self.fake_mounts.append({'Destination':'/run/secrets/vitrina-saby.json','Type':'bind','Source':previous})
            original_stat=Path.stat
            def owner_stat(path,*args,**kwargs):
                value=original_stat(path,*args,**kwargs)
                if path==secret:
                    fields=list(value);fields[4]=1000
                    return os.stat_result(fields)
                return value
            with patch.object(Path,'stat',new=owner_stat):
                self.updater.update(self.target,credential_file=str(secret))
            active=json.loads(self.updater.override.read_text())['services']['app']
            self.assertEqual(active['environment']['SABY_CREDENTIAL_FILE'],'/run/secrets/vitrina-saby.json')
            self.assertEqual(active['volumes'],[{'type':'bind','source':str(secret),'target':'/run/secrets/vitrina-saby.json','read_only':True,'bind':{'create_host_path':False}}])
            self.assertNotIn('synthetic-secret',self.updater.state_path.read_text())
            self.assertNotIn('synthetic-key',self.updater.override.read_text())
            self.updater.restore()
            restored=json.loads(self.updater.override.read_text())['services']['app']
            self.assertEqual(restored['volumes'][0]['source'],previous)
            self.assertTrue(restored['volumes'][0]['read_only'])
            self.assertEqual(secret.read_text(),json.dumps({'app_client_id':'synthetic-id','app_secret':'synthetic-secret','secret_key':'synthetic-key'}))
            self.assertEqual((self.root/'.env').read_text(),'TELEGRAM_BOT_TOKEN=unchanged-fixture\n')

    def test_saby_gate_pauses_only_saby_and_preserves_settings(self):
        import sqlite3
        with tempfile.TemporaryDirectory() as root:
            db=sqlite3.connect(str(Path(root)/'store.sqlite'))
            db.execute('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)')
            db.execute('CREATE TABLE saby_runs(id TEXT,status TEXT)')
            db.execute("INSERT INTO saby_runs VALUES('test','running')")
            db.execute("INSERT INTO settings VALUES('manager','unchanged')")
            db.execute("INSERT INTO settings VALUES('ai_internal_enabled','1')");db.commit()
            subprocess.check_call(['node','-e',release.SABY_GATE_JS],env={**os.environ,'DATA_DIR':root},stderr=subprocess.DEVNULL)
            c=json.loads(db.execute("SELECT value FROM settings WHERE key='saby_config'").fetchone()[0]);self.assertFalse(c['enabled']);self.assertTrue(c['paused'])
            self.assertEqual(db.execute("SELECT status FROM saby_runs").fetchone()[0],'paused')
            self.assertEqual(db.execute("SELECT value FROM settings WHERE key='ai_internal_enabled'").fetchone()[0],'1')
            self.assertEqual(db.execute("SELECT value FROM settings WHERE key='manager'").fetchone()[0],'unchanged');db.close()

    def test_dirty_configuration_aborts_without_backup_or_activation(self):
        (self.root/'Caddyfile').write_text('local production changes')
        with self.assertRaises(release.ReleaseError):self.updater.update(self.target)
        self.assertFalse(any('scripts/backup.ts' in e or 'up' in e for e in self.events))
        self.assertEqual((self.root/'Caddyfile').read_text(),'local production changes')

    def test_real_node_gate_changes_only_its_setting(self):
        import sqlite3
        with tempfile.TemporaryDirectory() as root:
            db=sqlite3.connect(str(Path(root)/'store.sqlite'))
            db.execute('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)')
            db.execute("INSERT INTO settings VALUES('manager','unchanged_manager')");db.commit()
            def gate(value):
                return subprocess.check_output(['node','-e',release.GATE_JS,value],env={**os.environ,'DATA_DIR':root},text=True,stderr=subprocess.DEVNULL).strip()
            self.assertEqual(gate('read'),'null')
            gate('1');self.assertEqual(gate('read'),'"1"')
            gate('0');self.assertEqual(gate('read'),'"0"')
            gate('restore-null');self.assertEqual(gate('read'),'null')
            self.assertEqual(db.execute('SELECT key,value FROM settings').fetchall(),[('manager','unchanged_manager')]);db.close()

    def test_bad_limits_roll_back_before_app_replacement(self):
        self.fail='limits'
        with self.assertRaises(release.ReleaseError):self.updater.update(self.target)
        self.assertFalse(self.app_new);self.assertFalse(self.background);self.assertIsNone(self.gate)
        self.assertEqual(ORIGINAL_RUN('git','rev-parse','HEAD'),self.old)
        self.assertEqual(json.loads(self.updater.state_path.read_text())['status'],'rolled_back')
    def test_bad_public_health_rolls_back_running_image(self):
        self.fail='public'
        with self.assertRaises(release.ReleaseError):self.updater.update(self.target)
        self.assertFalse(self.app_new);self.assertFalse(self.background)
        self.assertEqual(ORIGINAL_RUN('git','rev-parse','HEAD'),self.old)
    def test_failed_build_preserves_running_shop(self):
        self.fail='build'
        with self.assertRaises(release.ReleaseError):self.updater.update(self.target)
        self.assertFalse(self.app_new);self.assertFalse(self.background)
        self.assertFalse(any('stop' in e for e in self.events))

class DetachedLauncherTest(unittest.TestCase):
    def test_pins_commit_and_writes_final_status(self):
        launcher=Path(release.__file__).with_name('launch-release.sh').resolve()
        for successful in (True,False):
            with self.subTest(successful=successful), tempfile.TemporaryDirectory() as d:
                repo=Path(d); (repo/'scripts').mkdir()
                (repo/'scripts'/'release.py').write_text(
                    'import sys,time\ntime.sleep(0.1)\nprint(sys.argv[1:])\nsys.exit('+('0' if successful else '17')+')\n')
                def git(*args):
                    return subprocess.check_output(['git',*args],cwd=repo,text=True).strip()
                git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.test')
                git('add','.');git('commit','-qm','fixture')
                sha=git('rev-parse','HEAD')
                result=subprocess.run(['bash',launcher,sha],cwd=repo,check=True,capture_output=True,text=True)
                self.assertIn('Задача запущена',result.stdout)
                job=next((repo/'.git'/'vitrina-release').glob('run.*'))
                deadline=release.time.monotonic()+5
                while (job/'status').read_text().strip()=='running' and release.time.monotonic()<deadline:
                    release.time.sleep(0.05)
                self.assertEqual((job/'status').read_text().strip(),'ok' if successful else 'failed (17)')
                self.assertIn("['update-3', '--target', '"+sha+"']", (job/'update.log').read_text())

if __name__=='__main__':unittest.main()
