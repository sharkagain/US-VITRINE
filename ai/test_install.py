import hashlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from ai.check_limits import assess, SHA

spec=importlib.util.spec_from_file_location('download_model',Path(__file__).with_name('download-model.py'))
model=importlib.util.module_from_spec(spec);spec.loader.exec_module(model)

class ModelInstallTests(unittest.TestCase):
    def test_atomic_download_then_cached_no_network(self):
        data=b'local-test-model';digest=hashlib.sha256(data).hexdigest()
        with tempfile.TemporaryDirectory() as root, patch.object(model,'SHA',digest), patch.object(model.urllib.request,'urlopen',return_value=io.BytesIO(data)) as download:
            path=Path(root)/'models/u2netp.onnx'
            model.prepare_model(path);model.prepare_model(path)
            self.assertEqual(download.call_count,1)
            self.assertEqual(path.read_bytes(),data)
            self.assertEqual(path.stat().st_mode & 0o777,0o644)
    def test_cached_install_restores_notices_without_redownload_or_weight_changes(self):
        data=b'cached-synthetic-model';digest=hashlib.sha256(data).hexdigest()
        with tempfile.TemporaryDirectory() as root, patch.object(model,'SHA',digest), patch.object(model.urllib.request,'urlopen') as download:
            path=Path(root)/'u2netp.onnx';path.write_bytes(data)
            model.prepare_model(path)
            notice=path.parent/'MODEL_NOTICE.md'
            self.assertEqual(notice.read_bytes(),Path(model.__file__).with_name('MODEL_NOTICE.md').read_bytes())
            self.assertIn('Apache License',(path.parent/'licenses/U2NET-Apache-2.0.txt').read_text())
            self.assertIn('MIT License',(path.parent/'licenses/rembg-MIT.txt').read_text())
            notice.unlink();model.prepare_model(path)
            self.assertTrue(notice.exists());self.assertEqual(path.read_bytes(),data);download.assert_not_called()

    def test_bad_checksum_does_not_replace_existing_file(self):
        with tempfile.TemporaryDirectory() as root, patch.object(model.urllib.request,'urlopen',return_value=io.BytesIO(b'invalid')):
            path=Path(root)/'u2netp.onnx';path.write_bytes(b'old')
            with self.assertRaises(ValueError):model.prepare_model(path)
            self.assertEqual(path.read_bytes(),b'old')
            self.assertEqual(list(Path(root).iterdir()),[path])
    def test_actual_limits_and_threads_fail_closed(self):
        limits={'memory.max':'536870912','cpu.max':'50000 100000','memory.swap.max':'0'}
        health={'ready':True,'intra_threads':1,'inter_threads':1,'model_sha256':SHA}
        self.assertEqual(assess(limits,health),[])
        for changed in [{'memory.max':'8589934592'},{'cpu.max':'200000 100000'},{'cpu.max':'max 100000'},{'memory.swap.max':'536870912'}]:
            self.assertTrue(assess({**limits,**changed},health))
        self.assertTrue(assess(limits,{**health,'intra_threads':2}))
        self.assertTrue(assess(limits,{**health,'inter_threads':2}))
        self.assertTrue(assess(limits,{**health,'model_sha256':'wrong'}))

if __name__=='__main__':unittest.main()
