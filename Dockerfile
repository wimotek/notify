# syntax=docker/dockerfile:1.7

# ==========================================
# Stage 1: Build pure production Web UI
# ==========================================
FROM --platform=$BUILDPLATFORM node:22-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
COPY web/ ./
RUN npm run build

# ==========================================
# Stage 2: Build static Go binary with go:embed
# ==========================================
FROM --platform=$BUILDPLATFORM golang:1.24-alpine AS go-builder
ARG TARGETOS
ARG TARGETARCH
ARG TARGETVARIANT
WORKDIR /src
COPY go.mod go.sum* ./
COPY . .
COPY --from=web-builder /src/web/dist ./cmd/notify/web/dist
RUN go mod tidy && go mod download
RUN set -eu; \
    OS="${TARGETOS:-$(go env GOOS)}"; \
    ARCH="${TARGETARCH:-$(go env GOARCH)}"; \
    VARIANT="${TARGETVARIANT:-}"; \
    echo "Building notify for ${OS}/${ARCH}${VARIANT:+/${VARIANT}}"; \
    if [ "${ARCH}" = "arm" ] && [ -n "${VARIANT}" ]; then \
      export GOARM="${VARIANT#v}"; \
    fi; \
    CGO_ENABLED=0 GOOS="${OS}" GOARCH="${ARCH}" \
    go build -trimpath -ldflags="-s -w" -o /out/notify ./cmd/notify

# Stage 3: Minimal Hardened Runtime (Pure-Go PUID/GUID drop default 1000:1000, /data RW, /certs RO)
FROM alpine:3.21 AS runtime
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -g 1000 -S notify \
    && adduser -u 1000 -S -G notify -h /home/notify notify \
    && mkdir -p /data/backups /certs \
    && chown -R 1000:1000 /data \
    && chmod 0750 /data \
    && chmod 0555 /certs

COPY --from=go-builder /out/notify /usr/local/bin/notify

ENV PUID=1000 \
    PGID=1000 \
    NOTIFY_DATA_DIR=/data \
    NOTIFY_CERTS_DIR=/certs \
    NOTIFY_HTTP_PORT=8080 \
    NOTIFY_HTTPS_PORT=8443

VOLUME ["/data"]
EXPOSE 8080 8443

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/usr/local/bin/notify", "-healthcheck"]

ENTRYPOINT ["/usr/local/bin/notify"]
