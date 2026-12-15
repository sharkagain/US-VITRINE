#!/usr/bin/env python3
"""Owner-run, interactive VPS-only credential installation. Never prints values."""
import argparse
import getpass
import json
import os
from pathlib import Path
import tempfile

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--file',default='/etc/vitrina/saby.json')
    args=p.parse_args()
    target=Path(args.file)
    if not target.is_absolute() or target.is_symlink(): raise SystemExit('Нужен абсолютный путь обычного файла вне репозитория')
    if target.exists() and input('Заменить существующие данные СБИС? [yes/NO] ').strip()!='yes': return
    values={key:getpass.getpass(key+': ').strip() for key in ['app_client_id','app_secret','secret_key']}
    if any(not v or len(v)>4096 for v in values.values()): raise SystemExit('Все три значения обязательны, максимум 4096 символов')
    target.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
    fd,name=tempfile.mkstemp(prefix='.saby-',dir=target.parent)
    try:
        with os.fdopen(fd,'w') as f:
            os.fchmod(f.fileno(),0o600)
            if os.geteuid()==0: os.fchown(f.fileno(),1000,1000)
            json.dump(values,f); f.flush(); os.fsync(f.fileno())
        os.replace(name,target)
    finally:
        if os.path.exists(name): os.unlink(name)
    print('Серверный файл сохранён. Значения не выводились. Перезапустите app через release.py update --saby-credentials '+str(target))
if __name__=='__main__': main()
