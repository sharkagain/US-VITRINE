FROM python:3.12-slim-bookworm
WORKDIR /service
ENV OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 MALLOC_ARENA_MAX=2 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY ai/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY --chown=65532:65532 ai/service.py ai/matte.py ai/check_limits.py ai/white_studio.py ./
COPY ai/MODEL_NOTICE.md ./MODEL_NOTICE.md
COPY ai/licenses ./licenses
USER 65532:65532
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:9000/health',timeout=4)"
CMD ["python", "service.py"]
