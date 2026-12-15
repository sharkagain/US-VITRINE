"""Fail closed if the actual container cgroup/ONNX limits cannot be verified."""
import json
from pathlib import Path
import urllib.request

SHA = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'

def assess(values, health):
    failures = []
    if values.get('memory.max', '').strip() != str(512 * 1024 * 1024):
        failures.append('memory.max must be exactly 512 MiB')
    try:
        quota, period = map(int, values['cpu.max'].split())
        if quota <= 0 or period <= 0 or 2 * quota != period:
            failures.append('cpu.max must enforce 0.5 CPU')
    except (ValueError, KeyError): failures.append('cpu.max is unavailable/unlimited')
    if values.get('memory.swap.max', '').strip() != '0':
        failures.append('swap must be disabled for AI')
    if health.get('ready') is not True or health.get('intra_threads') != 1 or health.get('inter_threads') != 1:
        failures.append('ONNX must be ready with one intra/inter thread')
    if health.get('model_sha256') != SHA: failures.append('wrong model')
    return failures

def main():
    root = Path('/sys/fs/cgroup')
    values = {name:(root/name).read_text().strip() for name in ['memory.max','cpu.max','memory.swap.max']}
    with urllib.request.urlopen('http://127.0.0.1:9000/health',timeout=5) as response:
        health = json.load(response)
    failures = assess(values, health)
    print(json.dumps({'observed':values,'onnx':health,'verified':not failures,'errors':failures}))
    if failures: raise SystemExit(1)

if __name__ == '__main__': main()
