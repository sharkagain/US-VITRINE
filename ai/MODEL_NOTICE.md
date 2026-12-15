# U²-Net Small — provenance and commercial-use gate

Retrieved 15 December 2026. No model is downloaded at startup or per request.

- Binary: [rembg release v0.0.0 / u2netp.onnx](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx), 4,574,861 bytes.
- SHA-256: `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8` (checked at download and service startup).
- Upstream [rembg U2netpSession](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py) advertises MD5 `8e83ca70e441ab06c318d82300c84806`. SHA-256 is authoritative here.
- Original [U-2-Net code](https://github.com/xuebinqin/U-2-Net): Apache-2.0; license copy in `licenses/`. This permits commercial code use subject to its notices.
- [rembg](https://github.com/danielgatis/rembg): MIT; notice retained for the model source/preprocessing reference. The rembg/PyTorch packages are **not installed**.
- ONNX Runtime 1.23.2: MIT; NumPy 2.3.5: BSD-3-Clause; Pillow 12.1.0: HPND/MIT-CMU. All installed dependency versions are frozen in requirements.txt; distribution license notices remain in their packages.

**The release asset has no separate explicit weight-license statement in the inspected source.** The original repository's Apache license and rembg's MIT license do not, on their own, prove that all third-party training data / this converted binary are cleared for commercial distribution. Obtain an asset-specific license clarification before commercial use. The owner has authorized staff-only internal testing on the VPS; the release requires AI_USAGE_MODE=internal-test and blocks new publication of AI-derived images in the commercial catalogue. Internal testing is not a claim of commercial clearance. This implementation is an opt-in, tested local prototype, not a claim of commercial clearance. The shop works without it.

Processing is saliency segmentation only: original foreground RGB is retained, a predicted alpha mask is applied, then optionally composited onto white. No generative fill, recoloring or reconstruction. WebP is re-encoded at quality 92, so it remains lossy. Fine fabric, laces, translucent objects and white-on-white edges can be imperfect; a staff member must inspect and explicitly apply every result. The pre-AI optimized upload is always retained; raw camera originals were not archived by the existing upload pipeline and are not reconstructed here.
