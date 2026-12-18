FROM docker.io/library/debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
RUN apt-get update \
    && apt-get install -y --no-install-recommends blender=4.3.2+dfsg-2 python3 python3-numpy coreutils \
    && rm -rf /var/lib/apt/lists/*
COPY render.py /opt/erp4/render.py
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["/usr/bin/timeout", "--signal=KILL", "120s", "/usr/bin/python3", "/opt/erp4/render.py"]
